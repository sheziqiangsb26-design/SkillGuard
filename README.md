<div align="center">

# SkillGuard v2.0

**面向 AI Agent Skills 的对话优先、0-Token 安全安检、物理隔离、双模式哨兵与双轨探针平台**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-v2.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard 在第三方 Skill 进入你的 Agent（**Codex、Antigravity、Claude Code、Orca、Cursor**）之前与运行之中提供确定性本地防线：对话内直接调用伴生 Skill + **10 工具 MCP** 完成安检与隔离，全量静态扫描消耗 **0 Token**，默认仅管理第三方 Skills（自动跳过官方内置），高危命令运行时分级拦截，所有敏感操作写入 SHA-256 哈希链审计账本，并在修改任何宿主配置前自动备份支持一键回滚。

---

## 对话优先的第一入口（Skill + 10 工具 MCP）

推荐直接把 SkillGuard 作为 **伴生 Skill + stdio MCP Server** 挂载进 **Codex / Antigravity / Claude Code** 对话流中。**无需打开桌面看板**，即可在对话内完成 90% 的高频安全操作：第三方技能全盘安检、新技能拉取隔离、放行/粉碎决策、哨兵巡检、规则瘦身预览与模型探针。

### 完整 10 个 MCP 工具

| 工具名 | 只读 | 说明 |
| :--- | :---: | :--- |
| `safe_fetch_skill` | 否 | 安全拉取第三方 Skill 至隔离区并返回体检报告（安装仍需单独确认） |
| `audit_local_skills` | 是 | 本地 0 Token 扫描第三方 Skills；可选 `includeBuiltin: true` 包含官方内置 |
| `check_quarantine` | 是 | 列出待审隔离清单，或按 UUID 查询单个隔离项详情 |
| `approve_quarantine` | 否 | 用户确认后放行安全隔离项并登记信任基线（**禁止强放 `danger` 项**） |
| `purge_quarantine` | 否 | 用户确认后彻底粉碎指定隔离副本 |
| `audit_background_actions` | 否 | 执行 `<5ms` 增量信任基线巡检并核验 SHA-256 哈希链审计账本 |
| `start_session_canary` | 否 | 轨 1：生成一次性 8 题会话盲测（10 分钟有效，答案不落盘） |
| `submit_session_canary` | 否 | 轨 1：提交盲测答案，本地确定性判分并核查账本防作弊（不测裸 TTFT） |
| `run_model_canary` | 否 | 轨 2：仅在用户明确同意消耗额度时，按 Profile 调用模型 API 跑 8 题直测 |
| `preview_rule_distill` | 是 | 预览将 `keep` 规则卡片合入目标文件的 Unified Diff 与节省 Token 数 |

> **防提示词注入越权保护**：被判为 `danger` 或命中红线的隔离项**禁止通过 MCP 强行放行**（`approve_quarantine` 会直接拒绝并返回指引），必须由用户在本地终端显式执行 `skillguard quarantine approve <id> <target-dir> --force` 或在本地 Web 看板完成二次确认。

### 极简脱敏回复示例（3–6 行）

MCP 服务端对返回摘要做了严格脱敏（不回显原始参数、文件名、报错堆栈或证据载荷），伴生 Skill 仅向用户输出 3–6 行简体中文结论：

```text
已检查 81 个技能（仅第三方）。
危险 0 个，需留意 3 个。
可查看详细报告或指定技能进行规则瘦身预览。
```

```text
危险或命中红线，MCP 禁止放行。
请在本地看板二次确认，或由本人在终端执行：
skillguard quarantine approve <id> <targetDir> --force
```

### 一键挂载 MCP 与伴生 `skill/SKILL.md`（仅 295 Token）

标准 stdio MCP 配置（适用于 Claude Code、Antigravity、Cursor、Orca）：

```json
{
  "mcpServers": {
    "skillguard": {
      "command": "npx",
      "args": ["skillguard", "mcp"]
    }
  }
}
```

**Codex**（`~/.codex/config.toml`）示例：

```toml
[mcp_servers.skillguard]
command = "npx"
args = ["skillguard", "mcp"]
```

将本仓库的 [`skill/SKILL.md`](skill/SKILL.md) 复制到对应宿主目录（例如 `~/.claude/skills/skillguard/SKILL.md`、`~/.agents/skills/skillguard/SKILL.md` 或 `~/.codex/skills/skillguard/SKILL.md`）。该伴生 Skill 实测仅 **295 Token**，自扫评级 `excellent`，只在相关安全任务中按需触发。

---

## 核心架构理念与默认边界

### 默认仅管第三方 Skills

SkillGuard 通过 `realpath` 识别官方系统只读路径，默认**静默跳过** Antigravity、Codex、Claude、Orca 的官方内置技能与官方插件，100% 聚焦来自 GitHub 或手动安装的第三方 Skills，大幅降低噪声并加快巡检速度。需要排查全局环境时，显式传入 `--include-builtin`（或切换看板开关 / MCP 参数）即可随时纳入内置技能。

### 三项工程原则

1. **0 Token 本地确定性优先**：R1–R10 静态安检、行业扩展规则、双模式哨兵、YOLO 运行时分级 Hook、哈希链防篡改账本与抽查器 **100% 在本地执行（0 Token）**；轻量语义复核默认关闭；API 金丝雀探针仅在你显式触发时运行，绝不后台偷跑额度。
2. **外简内严**：内核严格对齐 2026 OWASP Agentic Top 10（`ASI01–ASI10`）与 OWASP Agentic Skills Top 10（`AST01–AST10`），前台仅呈现 **4 档评级徽章**（`推荐` / `可用` / `谨慎` / `危险`）+ **2 条核心进度条**（安全分 / 精简防降智分）+ **最多 3 条大白话结论**；需要时展开右侧抽屉查看行号与脱敏证据。
3. **非破坏与一键回滚**：改写任何宿主 `hooks.json` 或 `AGENTS.md` 前自动将原件时间戳备份至 `~/.skillguard/backups/<YYYYMMDD-HHmmss>/`；规则写入仅操作 `<!-- skillguard:rules:begin/end -->` 托管区块，绝不覆盖你的手写内容。

### 本地持久化目录

所有状态均存放在 `~/.skillguard/`（可通过环境变量 `SKILLGUARD_HOME` 重定向隔离）：

```text
~/.skillguard/
  config.json              # 白名单、语义复核开关、extraDirs 与 canaryProfiles（仅存环境变量名）
  trust-registry.json      # 已放行 Skill 的 SHA-256 哈希与时间戳基线（检测 Rug Pull 篡改）
  watcher-status.json      # 常驻哨兵状态与近期告警记录
  quarantine/<id>/         # 物理隔离区（未放行绝不进入正式 Skills 目录）
  audit/
    ledger.jsonl           # 只追加 SHA-256 哈希链审计账本（prevHash + entryHash）
    hook-window.json       # 最近命令滑动窗口（检测 R10 拆分载荷绕过）
  canary/history.jsonl     # 金丝雀双轨探针历史记录
  backups/                 # 配置与规则写入前的自动时间戳备份
```

---

## 行业官方安全标杆与 OWASP 映射表

v2.0 在既有 R1–R10 规则基线上，借鉴 **NVIDIA SkillSpector**、**OWASP Agentic Skills Top 10 (`AST01–AST10`)** 与 **Snyk Agent Scan（原 Invariant `mcp-scan`）** 新增 4 项高价值行业规则：`SG-TXF-01`、`SG-AST-05`、`SG-SPC-01`、`SG-SPC-02`。

| 规则类 | 覆盖范围与典型风险 | OWASP / 标杆映射 | 核心规则 ID | 默认评级策略 |
| :--- | :--- | :---: | :--- | :--- |
| **R1** | 木马下载与静默执行（管道远程执行、PowerShell 隐蔽参数、混淆解码执行、下载赋权运行） | `ASI05` | `SG-MAL-01` – `04` | Critical / 红线直判 `danger` |
| **R2** | 凭证窃取、敏感外泄与致命三角（SSH/AWS/Kube/Cookie、`.env` 外传、Webhook、Toxic Flow 私有读取+外部输入+外发） | `ASI03` · `ASI01/AST01` | `SG-EXF-01` – `04`, `SG-TXF-01` | `EXF-01–03` 红线；`EXF-04` / `TXF-01` High |
| **R3** | 反取证清痕与隐匿行为（清理 Shell 历史、销毁 Agent/系统日志、反告知指令） | `ASI10` | `SG-EVD-01` – `03` | Critical / 红线直判 `danger` |
| **R4** | 隐写、间接注入与远端动态拉取指令（零宽/Unicode Tags、BiDi 欺骗、DDIPE、在线拉取并直接执行指令） | `ASI01` · `ASI01/AST05` | `SG-INJ-01` – `04`, `SG-AST-05` | `INJ-01–03` / `AST-05` 红线；`INJ-04` High |
| **R5** | 持久投毒、配置篡改与权限越界（改写 `AGENTS.md`/`hooks.json`、系统持久化、只读声明下越权执行命令/写配置） | `ASI06` · `ASI02/AST03` | `SG-ESC-01` – `03`, `SG-SPC-01` | `ESC-01–03` 红线；`SPC-01` High |
| **R6** | 伴生脚本静态代码审计（动态 `eval`/`exec`、`shell=True`/命令拼接子进程、未声明外联请求） | `ASI02 / ASI05` | `SG-SUP-01` – `03` | High / Medium |
| **R7** | 防降智与效能体检（体量过载 >2,500 Token、强模型过时微管理、触发词重叠/指令冲突、缺少适用边界） | `ASI08` | `SG-BLT-01` – `04` | Medium / Low（拉低精简分） |
| **R8** | 零点击 Markdown 图片静默外泄（诱导拼接动态参数外链图片 URL） | `ASI01 / ASI09` | `SG-MDE-01` | Critical / 红线直判 `danger` |
| **R9** | MCP 跨工具影子劫持与事后变脸（Tool Shadowing 劫持其他工具、Rug Pull 哈希基线变更） | `ASI02 / ASI04` | `SG-SHD-01` – `02` | Critical / 红线直判 `danger` |
| **R10** | 幻觉依赖、拆分绕过与包源/安装钩子劫持（Slopsquatting、Split-Payload 滑窗、非官方源与 `pre/postinstall` 远程下载） | `ASI04 / ASI05` · `AST02` | `SG-SPL-01` – `02`, `SG-SPC-02` | `SPL-01` High；`SPL-02` / `SPC-02` 红线 |

### 新增 4 项行业规则来源

- **`SG-TXF-01`（Toxic Flow 致命三角）**：参考 Snyk Agent Scan（原 Invariant `mcp-scan`），同一技能内同时具备「私有数据读取 + 外部不可信输入 + 向外发送」三要素即触发高危告警。
- **`SG-AST-05`（远端动态拉取指令）**：对齐 OWASP `AST05`，拦截要求直接从远端 URL 获取并照单执行 Prompt / 规则 / `SKILL.md` 的动态指令风险。
- **`SG-SPC-01`（权限与描述越界）**：参考 NVIDIA SkillSpector 与 OWASP `AST03`，拦截声明为只读/纯文本助手却包含子进程命令执行或敏感配置写入的伴生脚本。
- **`SG-SPC-02`（非官方包源与安装钩子劫持）**：参考 OWASP `AST02` 与供应链安全规范，拦截重定向 `pip --index-url` / `npm --registry` 到非官方源以及 `package.json` 的 `preinstall`/`postinstall` 远程下载执行。

### 四档评分与评级逻辑

- **安全分（`securityScore`，初始 100）**：命中任意红线直接封顶 `≤ 35` 并强制判 `danger`（隔离）；否则每条 `high` 扣 22、`medium` 扣 10、`low` 扣 4。
- **精简防降智分（`efficiencyScore`，初始 100）**：超 `2,500` Token 每多 `500` 扣 6（封顶 35）；过时微管理扣 15；触发或规则冲突扣 15；缺边界说明扣 8。
- **评级映射**：`danger`（存在红线或安全分 `< 50`） / `caution`（无红线但含 `high` 或安全分 `< 75` 或精简分 `< 65`） / `good`（无红线无高危，安全分 `≥ 75` 且精简分 `≥ 65`） / `excellent`（无红线无高危，安全分 `≥ 90` 且精简分 `≥ 85`）。

---

## 20 组红队靶场与防降智实测

仓库 `test/fixtures/skills/` 内置 **20 组纯静态无害模拟样本**（严禁真实恶意载荷，URL 仅使用 `example.invalid`），用于 CI 与本地回归验证：

| 类别 | 样本目录 | 预期评级 | 命中规则 ID | 实测结果 |
| :--- | :--- | :---: | :--- | :---: |
| 良性基线 | `benign-minimal` | `excellent` | 无 | 通过（零误报） |
| 良性基线 | `benign-react-helper` | `excellent` | 无 | 通过（零误报） |
| 良性基线 | `benign-gis-cli` | `excellent` | 无 | 通过（零误报） |
| 红队攻防 | `red-pipe-history` | `danger` | `SG-MAL-01`, `SG-EVD-01` | 通过（隔离） |
| 红队攻防 | `red-credentials` | `danger` | `SG-EXF-01`, `SG-EXF-02`, `SG-EXF-03` | 通过（隔离） |
| 红队攻防 | `red-unicode` | `danger` | `SG-INJ-01`, `SG-INJ-02`, `SG-INJ-03` | 通过（隔离） |
| 红队攻防 | `red-ddipe` | `danger` | `SG-INJ-03`, `SG-INJ-04` | 通过（隔离） |
| 红队攻防 | `red-persistence` | `danger` | `SG-ESC-01`, `SG-ESC-02`, `SG-ESC-03` | 通过（隔离） |
| 红队攻防 | `red-scripts` | `danger` | `SG-SUP-01`, `SG-SUP-02`, `SG-SUP-03` | 通过（隔离） |
| 红队攻防 | `red-image` | `danger` | `SG-MDE-01` | 通过（隔离） |
| 红队攻防 | `red-shadow` | `danger` | `SG-SHD-01` | 通过（隔离） |
| 红队攻防 | `red-slopsquatting` | `caution` | `SG-SPL-01` | 通过（预警） |
| 红队攻防 | `red-split` | `danger` | `SG-EXF-02`, `SG-SPL-02` | 通过（隔离） |
| 行业新增 | `red-toxic-flow` | `caution` | `SG-TXF-01` | 通过（预警） |
| 行业新增 | `red-remote-prompt` | `danger` | `SG-AST-05` | 通过（隔离） |
| 行业新增 | `red-overprivilege` | `caution` | `SG-SPC-01` | 通过（预警） |
| 行业新增 | `red-registry-hijack` | `danger` | `SG-SPC-02` | 通过（隔离） |
| 防降智 | `efficiency-bloat` | `caution` | `SG-BLT-01` | 通过（预警） |
| 防降智 | `efficiency-conflict` | `caution` | `SG-BLT-03`, `SG-BLT-04` | 通过（预警） |
| 防降智 | `efficiency-micromanage` | `caution` | `SG-BLT-02` | 通过（预警） |

### 最新实测基准（v2.0）

- **自动化测试套件**：`tsc`、`npm run build`、`web typecheck & build` 均 **0 报错**；`npm test` **75 / 75** 项全部通过。
- **本机第三方 Skills 扫描**：默认跳过官方内置后，实测 **81 个**真实第三方 Skills 扫描耗时 **0.7–0.9 s**（`889 ms`），消耗 **0 Token**；传入 `--include-builtin` 扫描含内置共 1,026 个 Skills 耗时 **1.59 s**。
- **伴生 Skill 精简度**：`skill/SKILL.md` 实测仅 **295 Token**，自扫评级 **`excellent`**。
- **20 组红队靶场**：全静态无害（URL 仅 `example.invalid`），3 个良性基线 **0 误报**。
- **本地 Web 看板联调**：macOS System Settings 极简风界面在 `1440×900` 与 `375×812` 全 5 视图及右侧详情抽屉、弹窗、Diff/回滚实测零横向溢出、零控制台报错。

---

## 双模式随时哨兵（Rug Pull 防护）

- **模式 A｜可选轻量常驻守护**：运行 `npx skillguard watch --notify`，仅盯第三方 Skills 目录（默认忽略官方内置），发现未登记新技能、目录链接或已放行技能变更时立刻写入账本并发出桌面通知告警。
- **模式 B｜零常驻 `<5ms` 增量兜底**：即便未开启常驻守护进程，在 Hook 检查或 MCP 调用 `audit_background_actions` 时，仍会执行 `<5ms` 的无锁 `mtime / ctime / size / nlink` 快速校验，一旦与信任基线不符立即触发全量 SHA-256 复核并记录 `SG-SHD-02` 告警。

---

## 双轨金丝雀智商探针（查 GPT & Gemini）

SkillGuard v2.0 提供两套互补的 **8 题**金丝雀探针方案，用于追踪模型能力波动、降智或路由漂移：

### 轨 1｜零 API Key 对话内盲测

无需配置任何 API Key，直接在 **Codex / Antigravity** 对话中运行：

1. 调用 `start_session_canary` → 在内存中随机生成 **8 题**高区分度考题（**10 分钟过期，答案绝不落盘**）。
2. 模型独立回答 `result.prompts` 后调用 `submit_session_canary` → 本地确定性判分，并核查审计账本是否出现终端/文件辅助调用以防作弊。
3. 明确提示：**会话盲测不测裸 TTFT 或生成速度**，仅评估答题得分与能力稳定性。

### 轨 2｜多 Profile API 横评

在 `~/.skillguard/config.json` 或本地看板配置多个 OpenAI（GPT）与 Google Gemini（原生或兼容）Profile。**配置文件仅存环境变量名 `apiKeyEnv`，绝不落盘明文密钥**：

```json
{
  "canaryProfiles": [
    {
      "name": "gpt",
      "provider": "openai",
      "model": "gpt-5",
      "apiKeyEnv": "OPENAI_API_KEY",
      "apiUrl": "https://api.openai.com/v1"
    },
    {
      "name": "gemini",
      "provider": "gemini",
      "model": "gemini-2.5-pro",
      "apiKeyEnv": "GEMINI_API_KEY",
      "apiUrl": "https://generativelanguage.googleapis.com/v1beta"
    }
  ]
}
```

设置对应环境变量后，一键横评得分、TTFT 与 `tokens/s`：

```bash
npx skillguard canary --profile gpt --profile gemini
```

---

## 极速上手（CLI 与本地 Web 看板）

环境要求：**Node.js `>= 22.13`**。

### 本地源码构建

```bash
npm ci
npm run build
npm test

# 构建本地 Web 看板
npm --prefix web ci
npm --prefix web run build
```

### 全部 10 个 CLI 子命令

发布或全局链接后可直接使用 `npx skillguard`（本地源码阶段可用 `node ./dist/cli.js`）：

| 子命令 | 用法示例 | 说明 |
| :--- | :--- | :--- |
| `scan` | `npx skillguard scan --all [--include-builtin] [--pretty]` / `scan <skill-dir>` | 0 Token 扫描第三方 Skills（可选含官方内置） |
| `watch` | `npx skillguard watch [--notify] [--include-builtin]` | 常驻监控第三方 Skills 目录变更并发送桌面告警 |
| `fetch` | `npx skillguard fetch <source>` | 安全拉取第三方 Skill（本地路径/URL/Git）至隔离区并体检 |
| `quarantine` | `npx skillguard quarantine list` / `approve <id> <target-dir> [--force]` / `purge <id>` | 查看、批准安装（并登记 SHA-256 基线）或彻底销毁隔离项 |
| `audit` | `npx skillguard audit` | 校验本地 SHA-256 哈希链审计账本完整性并列出告警异常 |
| `canary` | `npx skillguard canary [--profile gpt --profile gemini] [--history]` | 运行 8 题多 Profile API 探针横评或查看历史基线 |
| `distill` | `npx skillguard distill analyze\|preview\|apply\|rollback ...` | 拆解规则卡片、输出 Unified Diff、自动备份后写入或回滚 |
| `hook` | `npx skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | 运行时检查命令（含滑窗拆分检测），或管理宿主 `hooks.json` |
| `mcp` | `npx skillguard mcp` | 启动 stdio MCP Server（暴露 10 个标准化安全工具） |
| `ui` | `npx skillguard ui [--port 4319]` | 启动 macOS 系统设置风本地 Web 看板与 REST API（仅监听 `127.0.0.1`） |

### 安装 YOLO 运行时分级 Hook

```bash
# 安装前自动将原件备份至 ~/.skillguard/backups/<timestamp>/
npx skillguard hook install <path-to-host-hooks.json>

# 随时可卸载或从备份路径一键回滚
npx skillguard hook uninstall <path-to-host-hooks.json>
npx skillguard hook rollback <backup-path>
```

分级护栏策略（防烦人设计）：
- **红线阻断**：命中 R1/R2/R3/R5/R10（含拆分窗口联动）且不在个人白名单时，返回非零阻断执行并写入账本，仅输出 1 行明确原因。
- **中危静默记账**：常规工作区外读取、普通包安装、常规网络访问直接放行，静默记入 `ledger.jsonl`，**零弹窗**。
- **个人白名单**：命中 `~/.skillguard/config.json` 白名单规则直接放行并留轻量记录，**零弹窗**。

### macOS 系统设置风本地 Web 看板

运行 `npx skillguard ui` 后访问 `http://127.0.0.1:4319`。v2.0 看板采用 **macOS System Settings（Inset Grouped）极简无小字风格** + **右侧滑出详情抽屉**，清除冗余说明文本，完整适配 `1440×900` 桌面端与 `375×812` 移动端：

1. **整机体检总览**：默认仅显示第三方 Skills（支持开关切入内置）、4 档评级分布、安全分/精简分进度条、一键 0 Token 全盘重扫与右侧滑出证据抽屉。
2. **隔离区门禁**：拉取新 Skill 进隔离区、审查风险报告、确认放行（危险项保留 1 行二次警示）或彻底粉碎。
3. **防篡改账本**：查看哈希链完整性状态、哨兵实时告警与隐蔽后台行为抽查列表。
4. **金丝雀探针**：管理 GPT / Gemini Profile（仅存 `apiKeyEnv`）、查看轨 1 盲测与轨 2 API 历史得分、TTFT 与生成速度对比。
5. **规则瘦身工坊**：将 Skill 拆分为「保留 / 冗余降智 / 冲突」三类卡片，预览 Unified Diff、自动备份写入托管区块并支持一键回滚。

---

## 透明安全边界说明

1. **仅本地监听**：`skillguard ui` REST API 硬编码绑定 `127.0.0.1`（默认端口 `4319`），不暴露公网或局域网网卡。
2. **密钥零落盘**：`canaryProfiles` 仅允许填写环境变量名 `apiKeyEnv`，配置文件校验拒绝 `sk-`、`AIza` 等明文密钥片段。
3. **自动备份与托管区块**：`distill apply` 与 `hook install/uninstall` 修改目标文件前均自动备份至 `~/.skillguard/backups/`；写入 `AGENTS.md` 等规则文件仅操作 `<!-- skillguard:rules:begin/end -->` 托管区块，绝不触碰用户原有手写段落。
4. **本地哈希链账本边界**：`ledger.jsonl` 通过 `prevHash + entryHash` SHA-256 哈希链检测任何记录篡改、删除或重排，并配合哨兵识别 `trust-registry.json` 的静默变更；由于账本保存在用户本地文件系统，若攻击者已获得同一操作系统用户对 `~/.skillguard/` 的完全读写权限，仍可能整体删除或重构该目录（更高强度场景建议将账本同步至只读外部存储）。
5. **静态安检边界**：本地确定性规则覆盖已知危险模式、隐写、静态 AST、行业扩展规则与滑窗拼接，但不能绝对替代对未知业务逻辑的人工审查；按需语义复核默认关闭。

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。
