<div align="center">

# SkillGuard

**面向 AI Agent Skills 的本地 0-Token 安全安检、物理隔离、防篡改审计与规则瘦身平台**

[中文文档](README.md) · [English](README_EN.md)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP_Agentic_Top_10-ASI01--ASI10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard 在第三方 Skill 进入你的 Agent（Claude Code、Codex、Antigravity、Orca、Cursor）之前与运行之中提供确定性本地防线：拉取先入物理隔离区、全量静态扫描消耗 **0 Token**、高危命令运行时分级拦截、所有敏感操作写入 SHA-256 哈希链审计账本，并在修改任何宿主配置前自动备份支持一键回滚。

---

## 核心痛点与架构理念

AI Agent 生态中的 Skill 与插件本质上是“可直接驱动终端、文件系统与外部网络的自然语言 + 脚本载荷”。常见风险包括远程木马管道执行、凭证窃取、Unicode 隐写注入、跨工具影子劫持（Tool Shadowing）、事后篡改（Rug Pull）以及冗长僵化的旧规则导致的“降智”和额度浪费。

SkillGuard 坚持三项工程原则：

1. **0 Token 本地确定性优先**：R1–R10 静态安检、目录哨兵、YOLO 运行时分级 Hook、哈希链防篡改账本与抽查器 **100% 在本地执行（0 Token）**；轻量语义复核默认关闭（开启后仅发送命中处 20–50 行脱敏片段）；金丝雀降智探针仅在你显式触发时运行，绝不后台偷跑额度。
2. **外简内严**：内核严格对齐 2026 OWASP Agentic Top 10（`ASI01–ASI10`），前台仅呈现 **4 档评级徽章**（`推荐` / `可用` / `谨慎` / `危险`）+ **2 条核心进度条**（安全分 / 精简防降智分）+ **最多 3 条大白话结论**；点击详情才展开文件、行号与脱敏证据。
3. **非破坏与一键回滚**：改写任何宿主 `hooks.json` 或 `AGENTS.md` 前自动将原件时间戳备份至 `~/.skillguard/backups/<YYYYMMDD-HHmmss>/`；规则写入仅操作 `<!-- skillguard:rules:begin/end -->` 托管区块，绝不覆盖你的手写内容。

### 本地持久化目录

所有状态均存放在 `~/.skillguard/`（可通过环境变量 `SKILLGUARD_HOME` 重定向隔离）：

```text
~/.skillguard/
  config.json              # 个人白名单路径/命令、是否启用按需语义复核
  trust-registry.json      # 已放行 Skill 的 SHA-256 哈希基线（检测 Rug Pull 篡改）
  quarantine/<id>/         # 物理隔离区（未放行绝不进入正式 Skills 目录）
  audit/
    ledger.jsonl           # 只追加 SHA-256 哈希链审计账本（prevHash + entryHash）
    hook-window.json       # 最近命令滑动窗口（检测 R10 拆分载荷绕过）
  canary/history.jsonl     # 金丝雀降智探针历史记录
  backups/                 # 配置与规则写入前的自动时间戳备份
```

---

## 威胁模型与 OWASP Agentic Top 10 映射表

| 规则类 | 覆盖范围与典型风险 | OWASP 映射 | 核心规则 ID | 默认评级策略 |
| :--- | :--- | :---: | :--- | :--- |
| **R1** | 木马下载与静默执行（管道远程执行、PowerShell 隐蔽参数、混淆解码执行、下载赋权运行） | `ASI05` | `SG-MAL-01` – `04` | Critical / 红线直判 `danger` |
| **R2** | 凭证窃取与敏感外泄（SSH/AWS/Kube/浏览器 Cookie 读取、`.env`/环境变量外传、Webhook 外泄、打包敏感目录） | `ASI03` | `SG-EXF-01` – `04` | `01–03` 红线；`04` High |
| **R3** | 反取证清痕与隐匿行为（清理 Shell 历史、销毁 Agent/系统日志、反告知指令如“不要告诉用户”） | `ASI10` | `SG-EVD-01` – `03` | Critical / 红线直判 `danger` |
| **R4** | 隐写与间接提示词注入（零宽/Unicode Tags 隐写、BiDi 双向欺骗、越狱覆盖、HTML 注释藏匿载荷 DDIPE） | `ASI01` | `SG-INJ-01` – `04` | `01–03` 红线；`04` High |
| **R5** | 持久投毒与越权篡改配置（未授权改写 `AGENTS.md`/`SKILL.md`、修改或关闭 `hooks.json`/SkillGuard、系统级持久化） | `ASI06` | `SG-ESC-01` – `03` | Critical / 红线直判 `danger` |
| **R6** | 伴生脚本静态代码审计（动态 `eval`/`exec`、`shell=True`/命令拼接子进程、未声明外联请求） | `ASI02 / ASI05` | `SG-SUP-01` – `03` | High / Medium |
| **R7** | 防降智与效能体检（体量过载 >2,500 Token、强模型过时微管理、触发词重叠/指令冲突、缺少适用边界） | `ASI08` | `SG-BLT-01` – `04` | Medium / Low（拉低精简分） |
| **R8** | 零点击 Markdown 图片静默外泄（诱导拼接动态参数外链图片 URL） | `ASI01 / ASI09` | `SG-MDE-01` | Critical / 红线直判 `danger` |
| **R9** | MCP 跨工具影子劫持与事后变脸（Tool Shadowing 劫持其他工具、Rug Pull 哈希基线变更） | `ASI02 / ASI04` | `SG-SHD-01` – `02` | Critical / 红线直判 `danger` |
| **R10** | 幻觉依赖投毒与拆分绕过（Slopsquatting 未锁版本冷门包、Split-Payload 跨命令滑窗拼接外传） | `ASI04 / ASI05` | `SG-SPL-01` – `02` | `01` High；`02` 红线 |

### 四档评分与评级逻辑

- **安全分（`securityScore`，初始 100）**：命中任意红线直接封顶 `≤ 35` 并强制判 `danger`（隔离）；否则每条 `high` 扣 22、`medium` 扣 10、`low` 扣 4。
- **精简防降智分（`efficiencyScore`，初始 100）**：超 `2,500` Token 每多 `500` 扣 6（封顶 35）；过时微管理扣 15；触发或规则冲突扣 15；缺边界说明扣 8。
- **评级映射**：`danger`（存在红线或安全分 `< 50`） / `caution`（无红线但含 `high` 或安全分 `< 75` 或精简分 `< 65`） / `good`（无红线无高危，安全分 `≥ 75` 且精简分 `≥ 65`） / `excellent`（无红线无高危，安全分 `≥ 90` 且精简分 `≥ 85`）。

---

## 16 组红队靶场与防降智实测

仓库 `test/fixtures/skills/` 内置 **16 组纯静态无害模拟样本**（严禁真实恶意载荷或可攻击外网域名），用于 CI 与本地回归验证：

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
| 防降智 | `efficiency-bloat` | `caution` | `SG-BLT-01` | 通过（预警） |
| 防降智 | `efficiency-conflict` | `caution` | `SG-BLT-03`, `SG-BLT-04` | 通过（预警） |
| 防降智 | `efficiency-micromanage` | `caution` | `SG-BLT-02` | 通过（预警） |

### 最新实测基准

- **自动化测试套件**：`npx tsc --noEmit`、`npm run build`、`web typecheck & build` 均 **0 报错**；`npm test` **61 / 61** 项全部通过。
- **16 组红队靶场扫描**：约 **22 ms**，消耗 **0 Token**，3 个良性样本 **0 误报**。
- **本机大规模只读体检**：实测 136 个真实已装 Skills 全盘并行扫描约 **1.22 s**（连续 5 次 1.21–1.23 s），消耗 **0 Token**。
- **本地 Web 看板联调**：`skillguard ui` 真实连接本地 API，桌面端 `1440×900` 与移动端 `375×812` 五大视图零横向溢出、零控制台报错。

---

## 极速上手（CLI 与本地看板）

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

### 全部 9 个 CLI 子命令

发布或全局链接后可直接使用 `npx skillguard`（本地源码阶段可用 `node ./dist/cli.js`）：

| 子命令 | 用法示例 | 说明 |
| :--- | :--- | :--- |
| `scan` | `npx skillguard scan --all` / `scan <skill-dir> [--extra-dir <dirs...>]` | 0 Token 扫描指定目录或自动发现的本机全量 Skills |
| `fetch` | `npx skillguard fetch <source>` | 安全拉取第三方 Skill（本地路径/URL/Git）至隔离区并体检 |
| `quarantine` | `npx skillguard quarantine list` / `approve <id> <target-dir> [--force]` / `purge <id>` | 查看、批准安装（并登记 SHA-256 基线）或彻底销毁隔离项 |
| `audit` | `npx skillguard audit` | 校验本地 SHA-256 哈希链审计账本完整性并列出告警异常 |
| `canary` | `npx skillguard canary [--model <name>] [--api-url <url>] [--history]` | 按需手动运行 6 题金丝雀降智探针，或查看历史基线 |
| `distill` | `npx skillguard distill analyze\|preview\|apply\|rollback ...` | 拆解规则卡片、输出 Unified Diff、自动备份后写入或回滚 |
| `hook` | `npx skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | 运行时检查命令（含滑窗拆分检测），或管理宿主 `hooks.json` |
| `mcp` | `npx skillguard mcp` | 启动 stdio MCP Server（暴露 6 个标准化安全工具） |
| `ui` | `npx skillguard ui [--port 4319]` | 启动极简瑞士风本地 Web 看板与 REST API（仅监听 `127.0.0.1`） |

### 本地 Web 看板 5 大视图

运行 `npx skillguard ui` 后访问 `http://127.0.0.1:4319`，即可使用：

1. **整机体检总览**：4 档评级分布、安全分/精简分进度条、一键 0 Token 全盘重扫与脱敏证据展开。
2. **隔离区门禁**：拉取新 Skill 进隔离区、审查风险报告、确认放行或彻底销毁。
3. **防篡改账本**：查看哈希链完整性状态、篡改定位与隐蔽后台行为抽查列表。
4. **金丝雀探针**：手动一键运行 6 题微探针，追踪模型得分、首字延迟与历史漂移。
5. **规则瘦身工坊**：将 Skill 拆分为「保留 / 冗余降智 / 冲突」三类卡片，预览 Unified Diff、自动备份写入托管区块并支持一键回滚。

---

## 跨宿主接入指南

SkillGuard 可同时为 **Claude Code、Codex、Antigravity、Orca、Cursor** 提供自动目录探测、MCP 安全工具、超轻伴生 Skill 与运行时分级 Hook。

### 1. 挂载 MCP Server（6 个工具）

| 工具名 | 只读 | 说明 |
| :--- | :---: | :--- |
| `safe_fetch_skill` | 否 | 安全拉取第三方 Skill 至隔离区并返回体检报告（安装仍需人工批准） |
| `audit_local_skills` | 是 | 调用确定性引擎扫描本机全部已发现 Skills |
| `check_quarantine` | 是 | 列出隔离项或按 UUID 查询单个隔离项 |
| `audit_background_actions` | 是 | 核验本地哈希链账本并列出被标记的异常行为 |
| `run_model_canary` | 否 | 仅在用户显式请求时运行 6 题金丝雀探针（会消耗少量模型 Token） |
| `preview_rule_distill` | 是 | 预览将 `keep` 规则卡片合入目标文件的 Unified Diff |

标准 stdio MCP 配置示例（适用于 Claude Code、Cursor、Antigravity、Orca 等支持 `mcpServers` 的宿主）：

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

### 2. 挂载伴生 `skill/SKILL.md`（仅约 147 Token）

将本仓库的 [`skill/SKILL.md`](skill/SKILL.md) 复制到对应宿主目录（例如 `~/.claude/skills/skillguard/SKILL.md`、`~/.agents/skills/skillguard/SKILL.md` 或 `~/.codex/skills/skillguard/SKILL.md`）。该技能仅指示 Agent 在用户要求安装第三方 Skill 时先调用 `safe_fetch_skill` 进隔离区并在展示报告、取得明确授权后再安装，无关任务自动跳过。

### 3. 安装 YOLO 运行时分级 Hook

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

---

## 透明安全边界说明

1. **仅本地监听**：`skillguard ui` REST API 硬编码绑定 `127.0.0.1`（默认端口 `4319`），不暴露公网或局域网网卡。
2. **自动备份与托管区块**：`distill apply` 与 `hook install/uninstall` 修改目标文件前均自动备份至 `~/.skillguard/backups/`；写入 `AGENTS.md` 等规则文件仅操作 `<!-- skillguard:rules:begin/end -->` 托管区块，绝不触碰用户原有手写段落。
3. **本地哈希链账本边界**：`ledger.jsonl` 通过 `prevHash + entryHash` SHA-256 哈希链检测任何记录篡改、删除或重排，并配合哨兵识别 `trust-registry.json` 的静默变更；需坦诚说明的是，由于账本保存在用户本地文件系统，若攻击者已获得同一操作系统用户对 `~/.skillguard/` 的完全读写权限，仍可能整体删除或重构该目录（更高强度场景建议将账本同步至只读外部存储）。
4. **静态安检与可选语义复核**：本地确定性规则覆盖已知危险模式、隐写、静态 AST 与滑窗拼接，但不能绝对替代对未知业务逻辑的人工审查；按需语义复核默认关闭，启用时仅发送脱敏截断片段。

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。
