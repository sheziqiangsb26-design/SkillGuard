import { existsSync, realpathSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { watchdog } from '../audit/watchdog.ts';
import { runCanary, type CanaryOptions } from '../canary/runner.ts';
import { createSessionChallenge, sessionScope, submissionSchema, submitSessionChallenge } from '../canary/session-canary.ts';
import { canarySampleCount, draftRulesSchema, lessonIdsSchema, lessonInputSchema, previewHashSchema, skillDirsSchema, subSkillSelectorsSchema, type SkillLesson } from '../core/api-contract.ts';
import { canaryLabel, loadConfig } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { discoverInstallTargets } from '../core/paths.ts';
import type { CanaryRunResult, QuarantineItem, ScanReport } from '../core/types.ts';
import { version } from '../core/version.ts';
import { listSkillLessons, recordSkillLesson } from '../distill/lessons.ts';
import { applyDistillFromSources, backupAlias, previewDistillFromSources, rollbackDistill } from '../distill/writer.ts';
import { approve, fetchToQuarantine, getQuarantineItem, isDangerousReport, listQuarantineItems, purge, QuarantineApprovalRefusal } from '../quarantine/manager.ts';
import { dashboardViews, openDashboard } from '../runtime/dashboard.ts';
import { quickCheckTrustMtime, pruneMissingTrustEntries } from '../runtime/watcher.ts';
import { scanAllInstalledSkills, scanRuleText, type ScanOptions } from '../scanner/index.ts';
import { readScanReport, saveScanReport } from '../scanner/reports.ts';
import { isOfficialDomain } from '../scanner/rules/exfil.ts';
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
const rating = { excellent: '安全', good: '安全', caution: '需确认', danger: '危险' };
const quarantineStatus = { quarantined: '待审', approved: '已安装', purged: '已粉碎' };
const lessonStatus = { tentative: '待审', ready: '可晋升', promoted: '已晋升' };
const distillArgs = z.strictObject({
  skillDir: path.optional(), skillDirs: skillDirsSchema.optional(), quarantineId: id.optional(),
  subSkill: path.max(240).optional(), lessonIds: lessonIdsSchema.optional(), targetPath: path.optional(),
  draftRules: draftRulesSchema.optional(), skillName: path.max(128).optional(),
}).refine(value => !(value.skillDir && value.skillDirs) && Boolean(value.draftRules) === Boolean(value.skillName));
const distillWriteArgs = distillArgs.safeExtend({ previewHash: previewHashSchema });
function toFileUrl(filePath: string) {
  return pathToFileURL(filePath).href;
}

function reply(result: unknown, ...lines: string[]): CallToolResult {
  const summaryText = lines.join('\n');
  return { content: [{ type: 'text', text: summaryText }], structuredContent: { summaryText, result } };
}

const displayPattern = /^[\p{L}\p{N}._/-]{1,80}$/u;
function displayNames(paths: string[]) {
  const used = new Map<string, number>();
  return paths.map((path, index) => {
    const safe = path.normalize('NFC');
    if (!displayPattern.test(safe) || safe.split('/').some(part => !part || part === '.' || part === '..')) return 'skill-' + (index + 1);
    const key = safe.normalize('NFKC').toLowerCase();
    const copy = (used.get(key) ?? 0) + 1;
    used.set(key, copy);
    return copy === 1 ? safe : safe + '#' + copy;
  });
}

type NamedReport = { name: string; report: ScanReport };
function auditLine({ name, report }: NamedReport) {
  const domains = report.outboundDomains?.filter(isOfficialDomain) ?? [];
  const reason = (report.hits.find(hit => hit.isRedline)?.plainReason ?? report.summaryPoints[0] ?? '已完成本地检查。');
  return name + '｜' + rating[isDangerousReport(report) ? 'danger' : report.rating] + '｜' +
    (domains.length ? reason.replace(/。$/, '') + '（外联 ' + domains.join('、') + '）。' : reason);
}

function safeReport({ name, report }: NamedReport) {
  return { itemId: report.id, skillName: name, rating: report.rating, summaryPoints: report.summaryPoints,
    outboundDomains: report.outboundDomains?.filter(isOfficialDomain) };
}

function quarantineReports(item: QuarantineItem) {
  const url = /^https:\/\//i.test(item.source) ? URL.parse(item.source) : null;
  const original = basename(url?.pathname ?? item.source);
  const ext = extname(original).toLowerCase();
  const folder = ['.zip', '.git'].includes(ext) ? original.slice(0, -ext.length) : original;
  const skills = item.subSkills ?? [];
  const [name, ...subNames] = displayNames(['extra/' + folder, ...skills.map(skill => 'extra/' + skill.relPath)]);
  return { root: { name, report: item.report },
    children: skills.map(({ report }, index) => ({ name: subNames[index], report })) };
}

function safeItem(item: QuarantineItem, reports: ReturnType<typeof quarantineReports>, children = true) {
  return {
    id: item.id, itemId: item.id, skillName: reports.root.name,
    kind: item.kind ?? 'single', status: item.status, report: safeReport(reports.root),
    subSkills: children ? item.subSkills?.map((sub, index) =>
      ({ subId: sub.subId, status: sub.status, report: safeReport(reports.children[index]) })) : undefined,
  };
}

function quarantineLine(item: QuarantineItem, name: string) {
  return name + ' · ' + quarantineStatus[item.status] + ' · ' + item.id;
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
  if (result.mode === 'session_blind') return reply(result, result.summary);
  const comparison = result.jsd === undefined ? '' : '｜JSD ' + result.jsd.toFixed(3) +
    '，95% 区间 [' + result.confidenceInterval!.map(value => value.toFixed(3)).join(', ') + ']';
  return reply(result, result.status + '｜' + result.summary,
    '有效单字 ' + result.validSampleCount + '/' + result.sampleCount + comparison,
    ...(result.cache?.status === 'inconsistent' ? ['冷热缓存报告存在矛盾。'] : []));
}

const tools = {
  safe_fetch_skill: tool('安全拉取并隔离扫描，安装需单独确认。', z.strictObject({ source: path }), false, async input => {
    const item = await fetchToQuarantine(input.source);
    const reports = quarantineReports(item);
    const reportId = saveScanReport([reports.root, ...reports.children]);
    return reply({ ...safeItem(item, reports), reportId }, auditLine(reports.root),
      ...reports.children.slice(0, 5).map(auditLine), 'reportId ' + reportId);
  }),
  audit_local_skills: tool('本地安检。传 reportId 可查询历史报告，传 skillName 可限定其中的技能。',
    z.strictObject({ includeBuiltin: z.boolean().default(false), issuesOnly: z.boolean().default(true),
      reportId: id.optional(), skillName: path.max(90).optional() }).refine(value => !value.skillName || value.reportId), false,
    ({ includeBuiltin, issuesOnly, reportId, skillName }, options) => {
      if (reportId) {
        const rows = readScanReport(reportId).reports.filter(row => skillName === undefined || skillName === row.name);
        if (!rows.length) throw new LocalError('报告中没有匹配的技能。');
        const findings = rows.slice(0, 8).map(row => ({ ...safeReport(row), findings: row.report.hits.slice(0, 16)
          .map(({ ruleId, line, plainReason, fixAdvice }) => ({ ruleId, line, plainReason, fixAdvice })) }));
        return reply({ reportId, findings, totalCount: rows.length }, ...rows.slice(0, 8).map(auditLine),
          ...findings.flatMap(row => row.findings.map(hit => row.skillName + ' · ' + hit.ruleId + ' · ' + hit.fixAdvice)),
          'reportId ' + reportId);
      }
      const scanned = scanAllInstalledSkills({ ...options.scan, includeBuiltin });
      const names = displayNames(scanned.map(report => (report.host ?? 'extra') + '/' + basename(report.sourcePath)));
      const reports = scanned.map((report, index) => ({ name: names[index], report }));
      const saved = saveScanReport(reports);
      const danger = reports.filter(({ report }) => isDangerousReport(report));
      const caution = reports.filter(({ report }) => report.rating === 'caution');
      const normal = reports.filter(({ report }) => !isDangerousReport(report) && report.rating !== 'caution');
      const safe = issuesOnly && danger.length + caution.length ? normal.filter(({ report }) => report.outboundDomains?.some(isOfficialDomain)) : normal;
      const shown = [...danger.slice(0, 5), ...caution.slice(0, 3), ...safe].slice(0, 8);
      return reply({ reportId: saved, danger: danger.slice(0, 5).map(safeReport), caution: caution.slice(0, 3).map(safeReport),
        safety: shown.filter(row => normal.includes(row)).map(safeReport), dangerCount: danger.length,
        cautionCount: caution.length, normalCount: normal.length, totalCount: reports.length },
      ...(shown.length ? shown.map(auditLine) : ['本机技能｜安全｜当前范围内没有可检查的技能。']), 'reportId ' + saved);
    }),
  check_quarantine: tool('查看待审清单或按编号查询隔离项。',
    z.strictObject({ id: id.optional() }), true, input => {
      if (input.id) {
        const item = getQuarantineItem(input.id);
        const reports = quarantineReports(item);
        return reply(safeItem(item, reports), quarantineLine(item, reports.root.name), auditLine(reports.root),
          ...reports.children.slice(0, 8).map((row, i) => auditLine(row) + ' ' + item.subSkills![i].subId));
      }
      const items = listQuarantineItems();
      const pending = items.filter(item => item.status === 'quarantined');
      return reply(items.slice(0, 20).map(item => safeItem(item, quarantineReports(item), false)), '待审 ' + pending.length + ' 项。',
        ...pending.slice(0, 3).map(item => quarantineLine(item, quarantineReports(item).root.name)),
        ...(pending.length ? ['可按隔离编号查看子项。'] : []));
    }),
  approve_quarantine: tool('用户确认后放行安全隔离项，支持传 host 或 hosts（antigravity/codex/claude/orca/cursor/windsurf/dsh/workbuddy/openclaw 或自定义宿主）免填路径，不支持强制安装。',
    z.strictObject({
      id,
      host: z.string().min(1).max(64).optional(),
      hosts: z.array(z.string().min(1).max(64)).min(1).max(32).optional(),
      targetDir: path.optional(),
      subSkills: subSkillSelectorsSchema.optional(),
    }).refine(value => Boolean(value.host) || Boolean(value.hosts?.length) || Boolean(value.targetDir), { message: '请指定 host、hosts 或 targetDir。' }), false, input => {
      const allTargets = discoverInstallTargets(undefined, loadConfig().customTargets);
      const resolveHost = (name: string) => {
        const lower = name.trim().toLowerCase();
        const match = allTargets.find(target => target.id.toLowerCase() === lower || target.label.toLowerCase() === lower);
        if (!match) throw new LocalError('未找到指定宿主安装目录：' + name);
        return match.path;
      };
      const targetDirs = [
        ...(input.hosts?.map(resolveHost) ?? []),
        ...(input.host ? [resolveHost(input.host)] : []),
      ];
      const result = approve(input.id, input.targetDir, {
        subSkills: input.subSkills,
        ...(targetDirs.length ? { targetDirs } : {}),
      });
      const installedCount = result.installedPaths?.length ?? 1;
      return reply({ ok: true, itemId: input.id, installedCount, ...(input.targetDir ? { targetDir: input.targetDir } : {}), ...(result.installedPaths ? { installedPaths: result.installedPaths } : {}) },
        '已安装 ' + installedCount + ' 项并登记信任基线。', '隔离编号 ' + input.id + '。');
    }),
  purge_quarantine: tool('用户确认后永久删除隔离副本。', z.strictObject({ id }), false, input =>
    reply(purge(input.id), '已粉碎隔离副本。', '隔离编号 ' + input.id + '。')),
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
      return reply(result, intact ? '审计账本完整。' : '审计账本校验失败。',
        '后台异常 ' + anomalies.length + ' 条，当前哨兵告警 ' + alerts.length + ' 条。',
        ...result.anomalies.map(entry => '账本 #' + entry.seq + (entry.decision === 'block' ? ' · 已拦截。' : ' · 行为需核对。')),
        ...result.alerts.map(alert => alert.itemId + (alert.ruleId === 'UNREGISTERED' ?
          ' · 发现未登记安装。' : ' · 已登记技能发生变化。')),
        ...(pruned ? ['已核销缺失基线 ' + pruned.pruned.length + ' 条。'] : []), '详情见本地看板。');
    }),
  run_model_canary: tool('仅按需测试 API 端点。默认 20 次短样本，另测阶梯能力和冷热缓存，消耗模型额度。',
    z.strictObject({ modelLabel: canaryLabel.optional(), profile: canaryLabel.optional(), sampleCount: canarySampleCount.optional() }), false,
    async (input, options) => battle(await runCanary({ ...options.canary, ...input }))),
  start_session_canary: tool('生成无 Key 会话盲测。首段文本为完整题面 JSON，可传宿主和推理档位。', sessionScope, false, input => {
    const challenge = createSessionChallenge(input);
    return { content: [{ type: 'text' as const, text: JSON.stringify(challenge) }], structuredContent: { result: challenge } };
  }),
  submit_session_canary: tool('提交盲测，answers 为题目编号到答案字符串的映射或顺序数组。',
    submissionSchema, false, input => battle(submitSessionChallenge(input))),
  preview_rule_distill: tool('在对话预览托管规则草案、可点击本地 Markdown 预览文件与差异。可仅传 draftRules 与 skillName；也支持非危险隔离项。中文用户蒸馏英文技能时，同回合附精简中文审阅对照并保留英文原版 previewHash，确认后默认落盘精炼英文版（除非用户指定写中文）。',
    distillArgs, true, ({ skillDir, targetPath, ...input }, options) => {
      const { previewHash, previewFilePath, targetPath: resolvedTarget, estimatedTokens, managedMarkdown, reviewDiff, conflicts, unresolved } =
        previewDistillFromSources(
          { ...input, skillDirs: skillDir ? [skillDir] : input.skillDirs }, targetPath, { ...options.scan, mcpMode: true });
      const safeRule = (rule: string) => scanRuleText(rule).some(hit => hit.isRedline) ? '[旧规则含红线，已隐藏]' : rule;
      const shownConflicts = conflicts.toSorted((a, b) => Number(b.unresolved) - Number(a.unresolved)).slice(0, 10)
        .map(({ kept, other, unresolved }) => ({ kept: safeRule(kept), other: safeRule(other), unresolved }));
      const fence = '\x60'.repeat(Math.max(3, ...[...reviewDiff.matchAll(/\x60+/g)].map(match => match[0].length + 1)));
      const previewLink = `[打开预览文档](${toFileUrl(previewFilePath)})`;
      return reply({ previewHash, previewFilePath, targetPath: resolvedTarget, estimatedTokens, managedMarkdown, diff: reviewDiff,
        conflicts: shownConflicts, conflictCount: conflicts.length, unresolved },
      previewLink, '', '### 托管区草案', '', managedMarkdown.trimEnd(), '', '### 差异', '',
      ...(reviewDiff ? [fence + 'diff', reviewDiff.trimEnd(), fence] : ['托管区内容一致。']),
      ...shownConflicts.map(conflict => (conflict.unresolved ? '待选择｜' : '异值｜保留 ') + conflict.kept + ' ↔ ' + conflict.other),
      ...(unresolved ? ['有冲突待选择，确认前请重新预览。'] : []), '', 'previewHash ' + previewHash);
    }),
  apply_rule_distill: tool('用户确认预览后复扫并写入目标规则文件的托管区块。',
    distillWriteArgs, false, ({ skillDir, targetPath, previewHash, ...input }, options) => {
      const applied = applyDistillFromSources({ ...input, skillDirs: skillDir ? [skillDir] : input.skillDirs }, targetPath,
        { ...options.scan, mcpMode: true, previewHash });
      const backupPath = backupAlias(applied.backupPath);
      const selectedId = input.quarantineId ? '隔离编号 ' + input.quarantineId + '。' : '';
      return reply({ ok: true, backupPath, targetPath: applied.targetPath },
        (input.draftRules ? '已更新目标规则，并归档本次确认的经验。' : '已备份并更新目标规则。') + selectedId,
        'targetPath ' + applied.targetPath,
        'backupPath ' + backupPath, '可用该别名回滚。');
    }),
  rollback_rule_distill: tool('确认后以备份别名回滚当前项目 AGENTS.md，写入后有编辑时会停止。',
    z.strictObject({ backupPath: path }), false, (input, options) =>
      reply(rollbackDistill(input.backupPath, { cwd: options.scan?.cwd ?? process.cwd() }), '当前目录的规则已回滚。')),
  record_skill_lesson: tool('记录用户明确同意的本次纠偏，默认仅当前项目。', lessonInputSchema, false, (input, options) => {
    const lesson = recordSkillLesson(input, options.scan?.cwd);
    return reply(safeLesson(lesson), '已记录经验。', lessonLine(lesson));
  }),
  list_skill_lessons: tool('查看当前项目及显式全局经验的编号与晋升状态。',
    z.strictObject({ skillName: path.max(128).optional() }), true, (input, options) => {
      const lessons = listSkillLessons({ ...input, cwd: options.scan?.cwd });
      const shown = lessons.slice(0, 20);
      return reply({ totalCount: lessons.length, lessons: shown.map(safeLesson) },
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
      const response = reply(result, '本机看板已就绪。', `[预览本机看板](${result.url})`);
      return { ...response, structuredContent: { ...response.structuredContent, panel: 'dashboard' } };
    }),
};

type ToolName = keyof typeof tools;

export async function handleToolCall(name: string, args: unknown = {}, options: McpOptions = {}): Promise<CallToolResult> {
  if (!Object.hasOwn(tools, name)) return { ...reply(null, '工具不存在。'), isError: true };
  try {
    return await tools[name as ToolName].invoke(args, options);
  } catch (error) {
    if (error instanceof QuarantineApprovalRefusal) {
      return { ...reply(null, 'MCP 禁止放行危险项。' + error.message, '请在本地看板复核。'), isError: true };
    }
    if (error instanceof LocalError) return { ...reply(null, error.message), isError: true };
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    const message = error instanceof z.ZodError ? '请求参数不符合工具契约。' :
      code === 'ENOENT' || code === 'ENOTDIR' ? '本地文件或目录不存在。' :
      code === 'EACCES' || code === 'EPERM' ? '当前进程没有访问本地文件的权限。' :
      code === 'ENOSPC' ? '本地磁盘空间不足。' :
      code === 'EEXIST' || code === 'EBUSY' ? '本地文件已存在或正在使用。' :
      '本地操作失败，可在独立看板核对详情。';
    return { ...reply(null, message), isError: true };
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
      _meta: name === 'open_dashboard' ? widgetMeta : undefined,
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
