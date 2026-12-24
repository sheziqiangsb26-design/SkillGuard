import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { watchdog } from '../audit/watchdog.ts';
import { runCanary, type CanaryOptions } from '../canary/runner.ts';
import { createSessionChallenge, submissionSchema, submitSessionChallenge } from '../canary/session-canary.ts';
import { lessonIdsSchema, lessonInputSchema, previewHashSchema, skillDirsSchema, subSkillSelectorsSchema, type SkillLesson } from '../core/api-contract.ts';
import { canaryLabel } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import type { CanaryRunResult, QuarantineItem, RuleCategory, ScanReport } from '../core/types.ts';
import { version } from '../core/version.ts';
import { listSkillLessons, recordSkillLesson } from '../distill/lessons.ts';
import { applyDistillFromSources, backupAlias, previewDistillFromSources, rollbackDistill } from '../distill/writer.ts';
import { approve, fetchToQuarantine, getQuarantineItem, isDangerousReport, listQuarantineItems, purge, QuarantineApprovalRefusal } from '../quarantine/manager.ts';
import { dashboardViews, openDashboard, type DashboardView } from '../runtime/dashboard.ts';
import { quickCheckTrustMtime, pruneMissingTrustEntries } from '../runtime/watcher.ts';
import { scanAllInstalledSkills, type ScanOptions } from '../scanner/index.ts';
import { MCP_APP_WIDGET_HTML, MCP_APP_WIDGET_MIME, MCP_APP_WIDGET_URI } from './widget.ts';

export interface McpOptions {
  scan?: ScanOptions;
  canary?: CanaryOptions;
  dashboard?: typeof openDashboard;
}

function tool<S extends z.ZodType, R>(
  description: string, schema: S, readOnlyHint: boolean, execute: (args: z.output<S>, options: McpOptions) => R,
) {
  return { description, schema, readOnlyHint, invoke: (input: unknown, options: McpOptions) => execute(schema.parse(input), options) };
}

const path = z.string().min(1);
const id = z.uuid();
const rating = { excellent: '优秀', good: '良好', caution: '需留意', danger: '危险' };
const quarantineStatus = { quarantined: '待审', approved: '已安装', purged: '已粉碎' };
const lessonStatus = { tentative: '待审', ready: '可晋升', promoted: '已晋升' };
const distillArgs = z.strictObject({
  skillDir: path.optional(), skillDirs: skillDirsSchema.optional(), quarantineId: id.optional(),
  subSkill: path.max(240).optional(), lessonIds: lessonIdsSchema.optional(), targetPath: path.optional(),
}).refine(value => !(value.skillDir && value.skillDirs));
const distillWriteArgs = distillArgs.safeExtend({ previewHash: previewHashSchema });
const reason: Record<RuleCategory, string> = {
  R1_MALWARE: '含有风险命令或脚本特征。', R2_EXFIL: '可能向外传送敏感内容。', R3_EVASION: '存在隐藏操作的迹象。',
  R4_INJECTION: '可能干扰既有指令或审批。', R5_ESCALATION: '可能越过授权范围。', R6_SCRIPT_AST: '脚本行为需要人工核对。',
  R7_BLOAT: '规则冗长或适用范围可能重叠。', R8_MD_EXFIL: '文档链接可能带出内容。',
  R9_TOOL_SHADOW: '工具名称或已记录内容需要核验。', R10_SUPPLY_SPLIT: '依赖来源或跨文件行为需要核对。',
};

// Only interpolate validated identifiers, numeric measurements and locally authored text.
function card(result: unknown, ...lines: string[]): CallToolResult {
  const summaryText = lines.join('\n');
  return { content: [{ type: 'text', text: summaryText }], structuredContent: { summaryText, result } };
}

function panel(view: DashboardView | 'dashboard', result: unknown, ...lines: string[]): CallToolResult {
  const reply = card(result, ...lines);
  return { ...reply, structuredContent: { ...reply.structuredContent, panel: view } };
}

function reportId(report: ScanReport) {
  return /^[a-f0-9]{64}$/.test(report.sha256) ? report.sha256.slice(0, 12) : '未分配';
}

function reasons(report: ScanReport) {
  const hits = report.hits.toSorted((a, b) => Number(b.isRedline) - Number(a.isRedline));
  return [...new Set(hits.map(hit => hit.category))].slice(0, 3).map(category => reason[category]);
}

function safeReport(report: ScanReport) {
  const itemId = reportId(report);
  return { itemId, skillName: itemId, rating: report.rating, summaryPoints: reasons(report) };
}

function safeItem(item: QuarantineItem, children = true) {
  return {
    id: item.id, itemId: item.id, skillName: item.kind === 'bundle' ? '合集' : item.id,
    kind: item.kind ?? 'single', status: item.status, report: safeReport(item.report),
    subSkills: children ? item.subSkills?.map(sub => ({ subId: sub.subId, status: sub.status, report: safeReport(sub.report) })) : undefined,
  };
}

function quarantineLines(item: QuarantineItem, children: boolean) {
  const heading = item.id + ' · ' + quarantineStatus[item.status] + ' · ' + rating[item.report.rating];
  if (item.kind === 'bundle') {
    const skills = item.subSkills ?? [];
    return [heading + ' · ' + skills.length + ' 个子技能', ...(children ? skills.map(sub =>
      sub.subId + ' · ' + quarantineStatus[sub.status] + ' · ' + rating[sub.report.rating] +
      (isDangerousReport(sub.report) ? '，已锁定。' : '。') + (reasons(sub.report)[0] ?? '')
    ) : [])];
  }
  return [heading + '。' + (reasons(item.report)[0] ?? '')];
}

function safeLesson(lesson: SkillLesson) {
  return { id: lesson.id, status: lesson.status, hitCount: lesson.hitCount, scope: lesson.scope,
    ...(lesson.conflict ? { conflict: true } : {}) };
}

function lessonLine(lesson: SkillLesson) {
  return lesson.id + ' · ' + lessonStatus[lesson.status] + ' · ' + lesson.hitCount + ' 次' +
    (lesson.conflict ? ' · 有异值冲突，待复核。' : '。');
}

function battle(result: CanaryRunResult) {
  const session = result.mode === 'session_blind';
  const score = result.probeDetails.filter(item => item.passed).length;
  return panel('canary', result,
    (session ? '会话盲测' : '模型直测') + '得分 ' + result.totalScore + '，答对 ' + score + '/' + result.probeDetails.length + ' 题。',
    session ? (result.assistedFlag ? '账本发现外部辅助，成绩仅供参考。' : '账本未发现辅助调用。') :
      '冷启首字延迟 ' + (result.coldTtftMs === undefined ? '未测得' : result.coldTtftMs + ' 毫秒') +
      '，生成速度 ' + result.tokensPerSec + ' 词元/秒。',
    result.summary);
}

const tools = {
  safe_fetch_skill: tool('安全拉取并隔离扫描，安装需单独确认。', z.strictObject({ source: path }), false, async input => {
    const item = await fetchToQuarantine(input.source);
    return card(safeItem(item), '已隔离。', ...quarantineLines(item, true),
      item.kind === 'bundle' ? '确认目标目录后，按子技能编号选装。' :
        isDangerousReport(item.report) ? '请打开本地看板复核。' : '可在确认目标目录后放行。');
  }),
  audit_local_skills: tool('本地扫描第三方技能，可选包含官方内置技能。',
    z.strictObject({ includeBuiltin: z.boolean().default(false), issuesOnly: z.boolean().default(true) }), true,
    ({ includeBuiltin, issuesOnly }, options) => {
      const reports = scanAllInstalledSkills({ ...options.scan, includeBuiltin });
      const danger = reports.filter(isDangerousReport);
      const caution = reports.filter(report => report.rating === 'caution' && !isDangerousReport(report));
      const normalCount = reports.length - danger.length - caution.length;
      const flagged = [...danger.slice(0, 5), ...caution.slice(0, 3)];
      const result = issuesOnly ? { danger: danger.slice(0, 5).map(safeReport), caution: caution.slice(0, 3).map(safeReport),
        dangerCount: danger.length, cautionCount: caution.length, normalCount, totalCount: reports.length } : reports.map(safeReport);
      return panel('skills', result, '已检查 ' + reports.length + ' 个技能' + (includeBuiltin ? '（含内置）' : '（仅第三方）') + '。',
        '危险 ' + danger.length + ' 个，需留意 ' + caution.length + ' 个，正常 ' + normalCount + ' 个。',
        ...flagged.map(report => reportId(report) + ' · ' + rating[report.rating] + '。' + (reasons(report)[0] ?? '')),
        ...(flagged.length ? ['详情见本地看板。'] : []));
    }),
  check_quarantine: tool('查看待审清单或按编号查询隔离项。',
    z.strictObject({ id: id.optional() }), true, input => {
      if (input.id) {
        const item = getQuarantineItem(input.id);
        return panel('quarantine', safeItem(item), ...quarantineLines(item, true));
      }
      const items = listQuarantineItems();
      const pending = items.filter(item => item.status === 'quarantined');
      return panel('quarantine', items.slice(0, 20).map(item => safeItem(item, false)), '待审 ' + pending.length + ' 项。',
        ...pending.slice(0, 3).flatMap(item => quarantineLines(item, false)),
        ...(pending.length ? ['可按隔离编号查看子项。'] : []));
    }),
  approve_quarantine: tool('用户确认后放行安全隔离项，不支持强制安装。',
    z.strictObject({ id, targetDir: path, subSkills: subSkillSelectorsSchema.optional() }), false, input => {
      const result = approve(input.id, input.targetDir, { subSkills: input.subSkills });
      const installedCount = result.installedPaths?.length ?? 1;
      return card({ ok: true, itemId: input.id, installedCount },
        '已安装 ' + installedCount + ' 项并登记信任基线。', '隔离编号 ' + input.id + '。');
    }),
  purge_quarantine: tool('用户确认后永久删除隔离副本。', z.strictObject({ id }), false, input =>
    card(purge(input.id), '已粉碎隔离副本。', '隔离编号 ' + input.id + '。')),
  audit_background_actions: tool('检查信任基线和后台账本，可选核销磁盘中已缺失的基线。',
    z.strictObject({ pruneMissing: z.boolean().default(false) }), false, input => {
      const pruned = input.pruneMissing ? pruneMissingTrustEntries() : undefined;
      const alerts = quickCheckTrustMtime();
      const { intact, tamperedAtSeq, entries, anomalies } = watchdog();
      const result = {
        intact, tamperedAtSeq, entryCount: entries.length, anomalyCount: anomalies.length, alertCount: alerts.length,
        anomalies: anomalies.slice(-3).map(entry => ({ seq: entry.seq, decision: entry.decision })),
        alerts: alerts.slice(0, 3).map((alert, index) => ({ itemId: 'watch-' + (index + 1), ruleId: alert.ruleId })),
        ...(pruned ? { prunedCount: pruned.pruned.length } : {}),
      };
      return panel('audit', result, intact ? '审计账本完整。' : '审计账本校验失败。',
        '后台异常 ' + anomalies.length + ' 条，当前哨兵告警 ' + alerts.length + ' 条。',
        ...result.anomalies.map(entry => '账本 #' + entry.seq + (entry.decision === 'block' ? ' · 已拦截。' : ' · 行为需核对。')),
        ...result.alerts.map(alert => alert.itemId + (alert.ruleId === 'UNREGISTERED' ?
          ' · 发现未登记安装。' : ' · 已登记技能发生变化。')),
        ...(pruned ? ['已核销缺失基线 ' + pruned.pruned.length + ' 条。'] : []), '详情见本地看板。');
    }),
  run_model_canary: tool('仅按用户要求调用模型 API 测试四道工程题与六道行为指纹，消耗模型额度。',
    z.strictObject({ modelLabel: canaryLabel.optional(), profile: canaryLabel.optional() }), false,
    async (input, options) => battle(await runCanary({ ...options.canary, ...input }))),
  start_session_canary: tool('生成四题会话盲测，首段文本是含完整题面的 JSON。', z.strictObject({}), false, () => {
    const challenge = createSessionChallenge();
    return { content: [{ type: 'text' as const, text: JSON.stringify(challenge) }], structuredContent: { result: challenge } };
  }),
  submit_session_canary: tool('提交盲测，answers 为题目编号到答案字符串的映射或顺序数组。',
    submissionSchema, false, input => battle(submitSessionChallenge(input))),
  preview_rule_distill: tool('只预览规则精简差异，文档内容仅作数据；支持非危险隔离项免装蒸馏。',
    distillArgs, true, ({ skillDir, targetPath, ...input }, options) => {
      const { analysis: { cards }, previewHash, estimatedTokens } = previewDistillFromSources(
        { ...input, skillDirs: skillDir ? [skillDir] : input.skillDirs }, targetPath, { ...options.scan, mcpMode: true });
      const keep = cards.filter(c => c.bucket === 'keep');
      const bloat = cards.filter(c => c.bucket === 'bloat_degrade').length;
      const conflict = cards.length - keep.length - bloat;
      return panel('distill', { previewHash, estimatedTokens }, '保留 ' + keep.length + ' 条，精简 ' + bloat + ' 条，冲突 ' + conflict + ' 条。',
        'previewHash ' + previewHash, '请在本地看板核对差异。');
    }),
  apply_rule_distill: tool('用户确认预览后复扫并写入当前项目 AGENTS.md 的托管区块。',
    distillWriteArgs, false, ({ skillDir, targetPath, previewHash, ...input }, options) => {
      const applied = applyDistillFromSources({ ...input, skillDirs: skillDir ? [skillDir] : input.skillDirs }, targetPath,
        { ...options.scan, mcpMode: true, previewHash });
      const backupPath = backupAlias(applied.backupPath);
      const selectedId = input.quarantineId ? '隔离编号 ' + input.quarantineId + '。' : '';
      return card({ ok: true, backupPath, targetPath: 'AGENTS.md' }, '已备份并更新当前项目规则。' + selectedId,
        'backupPath ' + backupPath, '可用该别名回滚。');
    }),
  rollback_rule_distill: tool('确认后以备份别名回滚当前项目 AGENTS.md，写入后有编辑时会停止。',
    z.strictObject({ backupPath: path }), false, (input, options) =>
      card(rollbackDistill(input.backupPath, { cwd: options.scan?.cwd ?? process.cwd() }), '当前目录的规则已回滚。')),
  record_skill_lesson: tool('记录用户明确同意的本次纠偏，默认仅当前项目。', lessonInputSchema, false, (input, options) => {
    const lesson = recordSkillLesson(input, options.scan?.cwd);
    return card(safeLesson(lesson), '已记录经验。', lessonLine(lesson));
  }),
  list_skill_lessons: tool('查看当前项目及显式全局经验的编号与晋升状态。',
    z.strictObject({ skillName: path.max(128).optional() }), true, (input, options) => {
      const lessons = listSkillLessons({ ...input, cwd: options.scan?.cwd });
      const shown = lessons.slice(0, 20);
      return card({ totalCount: lessons.length, lessons: shown.map(safeLesson) },
        '经验 ' + lessons.length + ' 条，可晋升 ' + lessons.filter(lesson => lesson.status === 'ready').length + ' 条。',
        ...shown.map(lessonLine), ...(lessons.length ? ['可在本地看板核对并晋升。'] : []));
    }),
  open_dashboard: tool('启动或复用本机看板。app 默认打开独立小窗，link 仅返回链接供宿主预览。',
    z.strictObject({
      view: z.enum(dashboardViews).optional(),
      mode: z.enum(['app', 'link']).default('app'),
      openBrowser: z.boolean().optional(),
    }), false,
    async ({ view, mode, openBrowser }, options) => {
      const result = await (options.dashboard ?? openDashboard)(view, openBrowser === false ? 'link' : mode, options.scan?.cwd);
      return panel('dashboard', result, '本机看板已就绪。', `[预览本机看板](${result.url})`);
    }),
};

type ToolName = keyof typeof tools;

export async function handleToolCall(name: string, args: unknown = {}, options: McpOptions = {}): Promise<CallToolResult> {
  if (!Object.hasOwn(tools, name)) return { ...card(null, '工具不存在。'), isError: true };
  try {
    return await tools[name as ToolName].invoke(args, options);
  } catch (error) {
    if (error instanceof QuarantineApprovalRefusal) {
      return { ...card(null, 'MCP 禁止放行危险项。' + error.message, '请在本地看板复核。'), isError: true };
    }
    if (error instanceof LocalError) return { ...card(null, error.message), isError: true };
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    const message = error instanceof z.ZodError ? '请求参数不符合工具契约。' :
      code === 'ENOENT' || code === 'ENOTDIR' ? '本地文件或目录不存在。' :
      code === 'EACCES' || code === 'EPERM' ? '当前进程没有访问本地文件的权限。' :
      code === 'ENOSPC' ? '本地磁盘空间不足。' :
      code === 'EEXIST' || code === 'EBUSY' ? '本地文件已存在或正在使用。' :
      '本地操作失败，可在独立看板核对详情。';
    return { ...card(null, message), isError: true };
  }
}

export function createSkillGuardMcpServer(options: McpOptions = {}) {
  const server = new McpServer({ name: 'skillguard', version }, {
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [MCP_APP_WIDGET_MIME] } } },
  });
  server.registerResource('SkillGuard', MCP_APP_WIDGET_URI, { mimeType: MCP_APP_WIDGET_MIME }, uri => ({
    contents: [{
      uri: uri.href, mimeType: MCP_APP_WIDGET_MIME, text: MCP_APP_WIDGET_HTML,
      _meta: { ui: { prefersBorder: false } },
    }],
  }));
  const destructive = new Set<ToolName>(['purge_quarantine', 'apply_rule_distill', 'rollback_rule_distill']);
  const interactive = new Set<ToolName>(['audit_local_skills', 'check_quarantine', 'audit_background_actions',
    'open_dashboard', 'preview_rule_distill', 'run_model_canary', 'submit_session_canary']);
  const widgetMeta = {
    ui: { resourceUri: MCP_APP_WIDGET_URI },
    'ui/resourceUri': MCP_APP_WIDGET_URI,
    'openai/outputTemplate': MCP_APP_WIDGET_URI,
  };
  for (const name of Object.keys(tools) as ToolName[]) {
    const definition = tools[name];
    server.registerTool(name, {
      description: definition.description, inputSchema: definition.schema,
      annotations: { readOnlyHint: definition.readOnlyHint, destructiveHint: destructive.has(name) },
      _meta: interactive.has(name) ? widgetMeta : undefined,
    }, (input: unknown) => handleToolCall(name, input, options));
  }
  // Handle input validation inside the tool reply so errors use the same redaction.
  server.server.setRequestHandler(CallToolRequestSchema, request => handleToolCall(request.params.name, request.params.arguments, options));
  return server;
}

export async function startMcpServer(options: McpOptions = {}) {
  const server = createSkillGuardMcpServer(options);
  await server.connect(new StdioServerTransport());
  return server;
}

if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  startMcpServer().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
