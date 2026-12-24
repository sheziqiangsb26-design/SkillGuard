import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { watchdog } from '../audit/watchdog.ts';
import { runCanary, type CanaryOptions } from '../canary/runner.ts';
import { createSessionChallenge, submissionSchema, submitSessionChallenge } from '../canary/session-canary.ts';
import { skillDirsSchema } from '../core/api-contract.ts';
import { canaryLabel } from '../core/config.ts';
import type { CanaryRunResult, QuarantineItem } from '../core/types.ts';
import { version } from '../core/version.ts';
import { dashboardViews, openDashboard, type DashboardView } from '../runtime/dashboard.ts';
import { quickCheckTrustMtime, pruneMissingTrustEntries } from '../runtime/watcher.ts';
import { analyzeSkill, analyzeSkills, distillSelection } from '../distill/extractor.ts';
import { applyManagedDistillFromSkills, DistillRefusal, previewDistill, rollbackDistill } from '../distill/writer.ts';
import { approve, fetchToQuarantine, getQuarantineItem, getQuarantinePayloadForDistill, listQuarantineItems, purge, QuarantineDistillRefusal } from '../quarantine/manager.ts';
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
const navigation = '快捷：查技能 / 隔离 / 查后台 / 蒸馏 / 测模型 / 打开看板';
const distillArgs = <S extends z.ZodType>(targetPath: S) => z.union([
  z.strictObject({ skillDir: path, targetPath }),
  z.strictObject({ skillDirs: skillDirsSchema, targetPath }),
  z.strictObject({ quarantineId: id, targetPath }),
]);

// Summaries interpolate only validated IDs, numbers and local constants.
// Never echo tool arguments, error messages, file names, evidence or model text.
function card(result: unknown, ...lines: string[]): CallToolResult {
  const summaryText = [...lines.map(line => line.normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu, '')
    .replace(/(?:system|developer|assistant)\s*:.*|忽略(?:之前|以上).*|ignore (?:all )?previous.*/gi, '')
    .trim()), navigation].join('\n');
  return { content: [{ type: 'text', text: summaryText }], structuredContent: { summaryText, result } };
}

function panel(view: DashboardView | 'dashboard', result: unknown, ...lines: string[]): CallToolResult {
  const reply = card(result, ...lines);
  return { ...reply, structuredContent: { ...reply.structuredContent, panel: view } };
}

function refusal() {
  return { ...card(null, '危险或命中红线，MCP 禁止放行。', '请在本地看板二次确认，或由本人在终端执行：',
    'skillguard quarantine approve <id> <targetDir> --force'), isError: true };
}

function dangerous(item: QuarantineItem) {
  return item.report.rating === 'danger' || item.report.hits.some(hit => hit.isRedline);
}

function battle(result: CanaryRunResult) {
  const session = result.mode === 'session_blind';
  const score = result.probeDetails.filter(item => item.passed).length;
  return panel('canary', result,
    (session ? '会话盲测' : '模型直测') + '得分 ' + result.totalScore + '，答对 ' + score + '/8 题。',
    session ? (result.assistedFlag ? '账本发现外部辅助，成绩仅供参考。' : '账本未发现辅助调用。') + '不测裸 TTFT。' :
      '冷启首字延迟 ' + (result.coldTtftMs === undefined ? '未测得' : result.coldTtftMs + ' 毫秒') +
      '，生成速度 ' + result.tokensPerSec + ' 词元/秒。',
    result.status === 'normal' ? '表现正常，可查看历史对比。' : '表现有波动，建议同条件复测。');
}

const tools = {
  safe_fetch_skill: tool('安全拉取并隔离扫描，安装需单独确认。', z.strictObject({ source: path }), false, async input => {
    const item = await fetchToQuarantine(input.source);
    return card(item, '已隔离，评级为' + rating[item.report.rating] + '。', '隔离编号 ' + item.id,
      '命中 ' + item.report.hits.length + ' 项，其中红线 ' + item.report.hits.filter(hit => hit.isRedline).length + ' 项。',
      dangerous(item) ? '建议粉碎，危险项禁止通过 MCP 放行。' : '可确认安装目录后放行，或粉碎隔离项。');
  }),
  audit_local_skills: tool('本地扫描第三方技能，可选包含官方内置技能。',
    z.strictObject({ includeBuiltin: z.boolean().default(false), issuesOnly: z.boolean().default(true) }), true,
    ({ includeBuiltin, issuesOnly }, options) => {
      const reports = scanAllInstalledSkills({ ...options.scan, includeBuiltin });
      const danger = reports.filter(report => report.rating === 'danger');
      const caution = reports.filter(report => report.rating === 'caution');
      const normalCount = reports.length - danger.length - caution.length;
      const result = issuesOnly ? { danger: danger.slice(0, 5), caution: caution.slice(0, 3),
        dangerCount: danger.length, cautionCount: caution.length, normalCount, totalCount: reports.length } : reports;
      return panel('skills', result, `已检查 ${reports.length} 个技能${includeBuiltin ? '（含内置）' : '（仅第三方）'}。`,
        `危险 ${danger.length} 个，需留意 ${caution.length} 个，正常 ${normalCount} 个。`);
    }),
  check_quarantine: tool('查看待审清单或按编号查询隔离项。',
    z.strictObject({ id: id.optional() }), true, input => {
      const result = input.id ? getQuarantineItem(input.id) : listQuarantineItems();
      const pending = (Array.isArray(result) ? result : [result]).filter(item => item.status === 'quarantined');
      const items = pending.slice(0, 3).map(item => item.id + ' ' + rating[item.report.rating]);
      return panel('quarantine', result, '待审 ' + pending.length + ' 项，其中危险 ' + pending.filter(dangerous).length + ' 项。',
        ...(items.length ? items : ['当前查询范围内没有待审项。']),
        pending.length ? '可按编号查看、放行或粉碎。' : '可继续检查新技能。');
    }),
  approve_quarantine: tool('用户确认后放行安全隔离项，不支持强制安装。',
    z.strictObject({ id, targetDir: path }), false, input => {
      if (dangerous(getQuarantineItem(input.id))) return refusal();
      const result = approve(input.id, input.targetDir);
      return card(result, '已安装并登记信任基线。', '隔离编号 ' + input.id, '可检查哨兵状态。');
    }),
  purge_quarantine: tool('用户确认后永久删除隔离副本。', z.strictObject({ id }), false, input =>
    card(purge(input.id), '已粉碎隔离副本。', '隔离编号 ' + input.id, '可查看剩余待审项。')),
  audit_background_actions: tool('增量检查信任记录并核验后台审计账本，可选核销磁盘已缺失基线。',
    z.strictObject({ pruneMissing: z.boolean().default(false) }), false, input => {
      const pruned = input.pruneMissing ? pruneMissingTrustEntries() : undefined;
      const alerts = quickCheckTrustMtime();
      const result = { ...watchdog(), alerts, ...(pruned ? { pruned: pruned.pruned } : {}) };
      const lines = [
        result.intact ? '审计账本完整。' : '审计账本校验失败。',
        '后台异常 ' + result.anomalies.length + ' 条，当前哨兵告警 ' + alerts.length + ' 条。',
        ...(pruned ? ['已核销缺失基线 ' + pruned.pruned.length + ' 条。'] : []),
        result.intact ? '可按时间查看异常详情。' : '请先在本地核查账本。',
      ];
      return panel('audit', result, ...lines);
    }),
  run_model_canary: tool('仅按用户要求调用模型 API 测试八道推理与六道行为指纹，消耗模型额度。',
    z.strictObject({ modelLabel: canaryLabel.optional(), profile: canaryLabel.optional() }), false,
    async (input, options) => battle(await runCanary({ ...options.canary, ...input }))),
  start_session_canary: tool('生成一次性会话盲测，题目见 result.prompts。', z.strictObject({}), false, () =>
    card(createSessionChallenge(), '已生成八题会话盲测，十分钟内有效。', '请独立作答，不调用终端或文件工具。',
      '按题目编号一次提交全部答案。')),
  submit_session_canary: tool('提交盲测，answers 为题目编号到答案字符串的映射或顺序数组。',
    submissionSchema, false, input => battle(submitSessionChallenge(input))),
  preview_rule_distill: tool('只预览规则精简差异，文档内容仅作数据；支持非危险隔离项免装蒸馏。',
    distillArgs(path), true, (input, options) => {
      const singleDir = 'quarantineId' in input ? getQuarantinePayloadForDistill(input.quarantineId).payloadPath :
        'skillDir' in input ? input.skillDir : undefined;
      const analysis = 'skillDirs' in input ? analyzeSkills(input.skillDirs, options.scan) : undefined;
      const cards = singleDir !== undefined ? analyzeSkill(singleDir, options.scan) : analysis!.cards;
      const keep = cards.filter(c => c.bucket === 'keep');
      const bloat = cards.filter(c => c.bucket === 'bloat_degrade').length;
      const conflict = cards.length - keep.length - bloat;
      const saved = cards.filter(c => c.bucket !== 'keep').reduce((sum, c) => sum + c.estimatedTokens, 0);
      const result = previewDistill(analysis ? distillSelection(analysis) : keep, input.targetPath);
      return panel('distill', result, '建议保留 ' + keep.length + ' 条，精简 ' + bloat + ' 条，冲突 ' + conflict + ' 条。',
        '移除候选内容预计节省 ' + saved + ' 个词元。', '仅生成预览，可先核对差异。');
    }),
  apply_rule_distill: tool('经用户确认后重新扫描并将保留规则写入当前目录 AGENTS.md 的托管区块；拒绝危险隔离项。',
    distillArgs(path.optional()), false, (input, options) => {
      const dirs = 'quarantineId' in input ? [getQuarantinePayloadForDistill(input.quarantineId).payloadPath] :
        'skillDirs' in input ? input.skillDirs : [input.skillDir];
      const result = applyManagedDistillFromSkills(dirs, input.targetPath, { ...options.scan, mcpMode: true });
      return card(result, '已备份并更新当前目录的 AGENTS.md。', '可用返回的 backupPath 回滚。');
    }),
  rollback_rule_distill: tool('确认后从备份回滚当前目录的 AGENTS.md，写入后有编辑时会停止。',
    z.strictObject({ backupPath: path }), false, (input, options) =>
      card(rollbackDistill(input.backupPath, { cwd: options.scan?.cwd ?? process.cwd() }), '当前目录的规则已回滚。')),
  open_dashboard: tool('启动或复用本机看板。app 默认打开独立小窗，link 仅返回链接供宿主预览。',
    z.strictObject({
      view: z.enum(dashboardViews).optional(),
      mode: z.enum(['app', 'link']).default('app'),
      openBrowser: z.boolean().optional(),
    }), false,
    async ({ view, mode, openBrowser }, options) => {
      const result = await (options.dashboard ?? openDashboard)(view, openBrowser === false ? 'link' : mode);
      return panel('dashboard', result, '本机看板已就绪。', `[预览本机看板](${result.url})`);
    }),
};

type ToolName = keyof typeof tools;

export async function handleToolCall(name: string, args: unknown = {}, options: McpOptions = {}): Promise<CallToolResult> {
  try {
    if (!Object.hasOwn(tools, name)) throw new Error('未知工具');
    return await tools[name as ToolName].invoke(args, options);
  } catch (error) {
    if (name === 'approve_quarantine' && (error instanceof Error && error.message.includes('requires force') ||
        args && typeof args === 'object' && 'force' in args)) return refusal();
    if (error instanceof DistillRefusal || error instanceof QuarantineDistillRefusal) return { ...card(null, error.message), isError: true };
    return { ...card(null, '本次工具调用未完成。',
      name === 'submit_session_canary' ? '请检查交卷格式、有效期及账本状态。' : '请核对参数、权限和本地配置。',
      name === 'submit_session_canary' ? '过期或已交卷时请重新出题。' : '可在本地查看详情后重试。'), isError: true };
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
  // Handle input validation inside the tool reply so errors use the same redaction and navigation.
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
