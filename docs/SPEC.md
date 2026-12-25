# SPEC.md — SkillGuard 全栈 TypeScript 架构与接口契约

## 1. 技术栈与运行要求
- **运行时**：Node.js `>= 22.13`（原生 ESM、`node:test`、内置 `fetch`、`node:crypto`）
- **语言**：TypeScript 5.x（`strict: true`，前后端共享 `src/core/types.ts`）
- **核心依赖（保持极简）**：
  - 后端/CLI：`@modelcontextprotocol/sdk`、`commander`、`chokidar`、`zod`
  - 前端看板（`web/`）：`react`、`react-dom`、`vite`、`tailwindcss`、`lucide-react`
- **分发入口**：`package.json` 暴露 `bin: { "skillguard": "./dist/cli.js" }`，支持开源用户 `npx skillguard` 直接启动。

## 2. 本地持久化目录结构（`~/.skillguard/`）
全部放在用户主目录 `~/.skillguard/`（通过 `SKILLGUARD_HOME` 环境变量可在测试中隔离重定向，绝不污染真实主机！）：
```text
~/.skillguard/
  config.json                 # 用户配置（白名单路径/命令、是否启用按需语义复核、自定义 API）
  trust-registry.json         # 已放行 Skill 的 SHA-256 哈希基线（用于抓 Rug Pull 篡改）
  quarantine/
    <item-id>/
      meta.json               # 来源 URL/路径、下载时间、SHA-256、扫描报告摘要
      payload/                # 被物理隔离的 Skill 文件（未放行绝不进正式 Skills 目录）
  audit/
    ledger.jsonl              # 只追加哈希链防篡改审计账本（prevHash + entryHash）
    hook-window.json          # 最近 N 条命令滑动窗口（用于检测 R10 拆分载荷绕过）
  canary/
    history.jsonl             # 会话能力档位、端点指纹、缓存与耗时
  reports/<reportId>.json     # 安检扫描证据，保留最近 50 份
  backups/
    <YYYYMMDD-HHmmss>/        # 每次改写 AGENTS.md / hooks.json 前的自动原件备份
```

## 3. 跨平台本机 Skills 自动发现目录（只读扫描，绝不写死个人路径）
`src/core/paths.ts` 按平台自动探测并去重（支持 `--extra-dir` 补充）：
- Claude Code：`~/.claude/skills`、`./.claude/skills`
- Codex / Orca：`~/.agents/skills`、`~/.codex/skills`、`./.agents/skills`
- Antigravity：`~/.gemini/config/plugins/*/skills/*`、`~/.gemini/antigravity/builtin/skills/*`（区分内置只读 vs 第三方）
- Cursor / OpenClaw：`~/.cursor/rules`、`./.cursor/rules`、`~/.openclaw/skills`

## 4. 核心共享 TypeScript 接口（`src/core/types.ts` 唯一真相源）

```ts
export type RatingLevel = 'excellent' | 'good' | 'caution' | 'danger';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type RuleCategory =
  | 'R1_MALWARE' | 'R2_EXFIL' | 'R3_EVASION' | 'R4_INJECTION'
  | 'R5_ESCALATION' | 'R6_SCRIPT_AST' | 'R7_BLOAT'
  | 'R8_MD_EXFIL' | 'R9_TOOL_SHADOW' | 'R10_SUPPLY_SPLIT';

export interface RuleHit {
  ruleId: string;           // 如 "SG-MAL-01"
  category: RuleCategory;
  owaspRef: string;         // 如 "ASI05"
  severity: Severity;
  isRedline: boolean;       // true 时一票否决直接判 danger
  file: string;             // 相对 Skill 根目录路径
  line: number;
  snippet: string;          // 脱敏截断代码/文本片段（≤160 字符）
  plainReason: string;      // 给普通用户看的一句大白话
  fixAdvice: string;        // 一句可操作建议
}

export interface ScanReport {
  id: string;
  skillName: string;
  sourcePath: string;
  sha256: string;
  scannedAt: string;
  rating: RatingLevel;      // excellent | good | caution | danger
  securityScore: number;    // 0-100
  efficiencyScore: number;  // 0-100（防降智/精简度）
  estimatedTokens: number;
  summaryPoints: string[];  // 最多 3 条给用户看的大白话核心结论
  hits: RuleHit[];
  quarantined: boolean;
  tokenCost: number;        // 本地确定性扫描恒为 0
}

export interface QuarantineItem {
  id: string;
  skillName: string;
  source: string;
  createdAt: string;
  sha256: string;
  status: 'quarantined' | 'approved' | 'purged';
  targetInstallDir?: string;
  report: ScanReport;
}

export interface AuditEntry {
  seq: number;
  timestamp: string;
  sourceAgent: string;      // claude | codex | antigravity | unknown
  toolName: string;
  commandOrTarget: string;
  decision: 'allow' | 'block' | 'log_only';
  matchedRuleIds: string[];
  silentFlag: boolean;      // 是否命中“未通知/隐匿执行”特征
  prevHash: string;
  entryHash: string;        // sha256(seq + timestamp + payload + prevHash)
}

export interface CanaryRunResult {
  runId: string;
  timestamp: string;
  modelLabel: string;
  status: 'normal' | 'baseline_created' | 'verified' | 'drift' | 'suspected_downgrade';
  tier?: 'Tier-A' | 'Tier-B' | 'Tier-C';
  jsd?: number;
  confidenceInterval?: [number, number];
  avgTtftMs: number;
  tokensPerSec: number;
  summary: string;          // 1 句直白结论
  probeDetails: Array<{
    probeId: string;
    name: string;
    passed: boolean;
    level?: 'L1' | 'L2' | 'L3';
    ttftMs: number;
    reason: string;
  }>;
}

export interface DistillRuleCard {
  id: string;
  sourceSkill: string;
  bucket: 'keep' | 'bloat_degrade' | 'conflict';
  title: string;
  content: string;
  estimatedTokens: number;
  reason: string;
}
```

## 5. 本机 REST API 契约

监听 `127.0.0.1`，默认端口 `4319`。以 `src/core/api-contract.ts` 的请求和响应校验为准。

| 方法与路径 | 说明 | 返回数据结构 |
| :--- | :--- | :--- |
| `GET /api/overview` | 仪表盘总览计数（整机 Skill 数、4 档分布、隔离区待审数、账本完整性状态） | `{ totalSkills, ratingCounts, quarantinePending, ledgerIntact, lastCanary }` |
| `GET /api/skills` | 获取本机已扫描全部 Skills 列表 | `ScanReport[]` |
| `POST /api/skills/scan` | 触发一次全机本地 0-Token 重扫 | `{ scanned: number, durationMs: number, reports: ScanReport[] }` |
| `GET /api/quarantine` | 获取隔离区列表 | `QuarantineItem[]` |
| `POST /api/quarantine/fetch` | 安全拉取新 Skill（本地路径/URL/Git）到隔离区并体检 | `QuarantineItem` |
| `POST /api/quarantine/:id/approve` | 安装单技能，或按 `subSkills` 选装合集子项，并逐项登记哈希 | `{ ok: true, installedPath, installedPaths? }` |
| `POST /api/quarantine/:id/purge` | 彻底销毁隔离项 | `{ ok: true }` |
| `GET /api/audit` | 获取防篡改账本、哈希链完整性校验与后台隐蔽行为抽查结果 | `{ intact: boolean, tamperedAtSeq?: number, anomalies: AuditEntry[], entries: AuditEntry[] }` |
| `GET /api/whitelist` & `POST /api/whitelist` | 查看/添加个人白名单规则（防止误报打扰） | `{ patterns: string[], paths: string[] }` |
| `GET /api/health` | 确认本机服务进程、版本和项目作用域 | `{ app, version, pid, projectKey }` |
| `GET /api/targets` | 探测本机常见宿主 Skills 根目录并合并自定义宿主 | `Array<{ id, label, path, exists, custom? }>` |
| `POST /api/targets` & `DELETE /api/targets/:id` | 保存或删除自定义宿主目录（拒存敏感路径） | `InstallTarget` / `{ ok: true }` |
| `GET /api/watcher/status` | 查看本机目录哨兵 | `{ running, lastCheckedAt, alerts }` |
| `GET /api/canary/profiles` & `POST /api/canary/profiles` | 查看和保存模型配置 | `CanaryProfile[]` |
| `GET /api/canary/history` & `POST /api/canary/run` | 查看历史或手动运行阶梯能力题、冷热缓存双请求与默认 20 次独立单字采样 | `CanaryRunResult[]` 或 `CanaryRunResult` |
| `GET /api/lessons` & `POST /api/lessons` | 查看当前项目和全局经验，或记录一条用户确认的纠偏 | `SkillLesson[]` 或 `SkillLesson` |
| `DELETE /api/lessons/:id` | 删除当前项目可见的一条经验 | `{ ok: true }` |
| `POST /api/distill/from-lessons` | 按 `lessonIds` 分析晋升候选，可带技能目录或隔离项 | `DistillAnalysis` |
| `POST /api/distill/analyze` | 分析单个技能、多个技能或指定隔离子项 | `DistillRuleCard[]` 或 `DistillAnalysis` |
| `POST /api/distill/preview` | 重算并生成 Unified Diff | `{ diff, targetPath, estimatedTokens, previewHash }` |
| `POST /api/distill/apply` | 按预览哈希复扫来源，备份并写入托管区块 | `{ ok: true, backupPath, targetPath }` |
| `POST /api/distill/rollback` | 按 `backupPath` 一键回滚 | `{ ok: true }` |
