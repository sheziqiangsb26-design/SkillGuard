# AGENTS.md — SkillGuard 多智能体协作铁律（Orca 五档金字塔省额度版）

本文件位于 `D:\Orca\skillguard`（Orca 工作区显示名：`skillguard-oss`），是所有 Agent 共同遵守的唯一全局规则。**严禁在对话中重复粘贴本文件或大段源码。**

---

## 1. 五档金字塔角色与模型分工（严守额度红线）

| 角色代号 | 指定 Agent 与模型 | 额度占比 | 职责与严格边界 |
| :--- | :--- | :---: | :--- |
| **`APEX-Carbon`** | **Antigravity · Carbon** *(休眠待命)* | `< 5%` | **平时禁止启动！** 仅在以下场景由大脑唤醒：① `M3` 安全攻防架构终审（Hook 防绕过、Split-Payload 滑窗、哈希链账本防篡改）；② 任一模块连续 2 轮修复失败触发熔断时的顶层裁决。 |
| **`BRAIN-Neon`** | **Antigravity · Neon** | `~15%` | 常驻大脑：维护 `SPEC.md`/`RULES.md`/`TASKS.md`，派发工单，在 `M3` 通过后宣布冻结前后端 API 契约并启动 `M4/M5` 双轨并行，负责各里程碑 `git commit` 与 `M6` 终审。**不直接写常规业务代码。** |
| **`EXEC-Ultra`** | **Codex · GPT-6.3 Ultra** | `~25%` | 攻坚核心安全底座：`M1`（类型契约 + 16 组无害红队靶场）、`M2`（R1–R10 扫描/AST/隐写/防降智引擎）、`M3`（隔离区、目录哨兵、分级 Hook、哈希链防篡改账本与抽查器）。 |
| **`EXEC-Core`** | **Codex · GPT-6.2** | `~15%` | 承接标准后端与工具层：`M4`（MCP Server、伴生 `SKILL.md`、金丝雀降智探针、规则瘦身写入与回滚、本地 REST API 与 CLI）。 |
| **`EXEC-Helium`** | **Antigravity · Helium** | `~25%` | 承接高性价比前端与文档：`M5`（在独立子 Worktree `ui-dashboard` 与 `M4` 并行开发极简瑞士风 React 看板 `web/`）与 `M6`（中英双语开源 README、安全说明与 CI 文档）。 |
| **`QA-Hydrogen`** | **Antigravity · Hydrogen** | `~15%` | 铁面监督与红队测试员：每单完成后运行 `npx tsc --noEmit && npm test`、16 组红队靶场回归与 Orca 内置浏览器（`1440×900` & `375×812`）验证，输出 `≤150 字` 客观审核单。 |

---

## 2. Orca 混合拓扑与自动闭环监督协议

1. **拓扑纪律**：
   - `M1 → M2 → M3` 在主分支 `main` **严格串行**，每关 QA PASS 后立刻 `git commit` 留快照；
   - `M3` 通过并冻结 `src/core/api-contract.ts` 后，允许创建 **1 个独立子 Worktree**（`--name ui-dashboard --parent-worktree active`）让 `EXEC-Helium` 在 `web/` 目录独立开发 `M5`，与此同时 `EXEC-Core` 在 `main` 的 `src/` 目录开发 `M4`（严禁双方跨目录互改，确保零合并冲突！）；
   - `M4` 与 `M5` 各自 PASS 后合流，由 `QA-Hydrogen` 跑全链路集成与 Orca 内置浏览器双端验收。
2. **三方握手流转（禁止手动搬运）**：
   - 派单：`orca.exe orchestration send --to <HANDLE> --type dispatch --subject "Mx" --body-file "docs/tickets/Mx.md" --json`；
   - 交棒：执行手完工后将 `≤150 字` 回执写入 `docs/receipts/Mx-exec.md`，通过 `orca.exe orchestration send` 交 `QA-Hydrogen`；
   - 验收：`QA-Hydrogen` 写入 `docs/receipts/Mx-qa.md`（`PASS` 报 `BRAIN-Neon` 放行并提交；`FAIL` 打回对应执行手）。
3. **Windows 通信铁律 & 2 轮熔断**：
   - Windows 下统一使用 `orca.exe`（禁用 `orca.cmd`、禁用 `<<` heredoc、禁用 `terminal send` 给 Agent 发消息）；
   - 所有回执 **严禁贴源码**，严格 `≤150 字`（状态 / 变更文件 / 实测命令结果 / 缺陷或风险）；
   - 同一缺陷最多修复 **2 轮**；第 2 轮仍未过立即标记 `BLOCKED` 升级 `BRAIN-Neon`，极难安全/架构难题再唤醒 `APEX-Carbon`。

---

## 3. 产品核心工程红线（不可违背）
1. **给用户极度省 Token（第一铁律）**：静态安检（R1–R10）、目录哨兵、运行时分级 Hook、哈希链防篡改账本与抽查器 **100% 本地确定性实现（0 Token）**；轻量语义复核默认关闭且仅传命中 20–50 行片段；金丝雀探针默认仅按需一键触发，严禁后台定时偷烧用户额度。
2. **外简内严**：内核检测严格对齐 OWASP Agentic Top 10（`ASI01–ASI10`），前台仅呈现 **4 档徽章 + 2 条进度条 + 最多 3 条大白话结论**（点开详情才展开技术证据）。
3. **非破坏与可回滚**：修改任何宿主 `hooks.json` 或 `AGENTS.md` 前必须自动时间戳备份至 `~/.skillguard/backups/`；写入 `AGENTS.md` 仅允许操作 `<!-- skillguard:rules:begin/end -->` 托管区块，绝不覆盖用户手写内容。
4. **靶场样本绝对无害**：`test/fixtures/skills/` 中用于测试木马/窃密/清痕检测的样本均为**纯静态文本特征模拟件**，严禁包含任何真实恶意载荷、真实外网攻击域名或可执行破坏脚本。
5. **跨平台纯净代码**：全部路径使用 `node:path` 与 `node:os`，兼容 Windows PowerShell、macOS 与 Linux，严禁硬编码个人盘符（如 `D:\` 或 `C:\Users\szq20`）进开源源码！

---

<!-- vibe-coding:baseline:begin -->
# Vibe Coding 质量闭环基线
1. **自进化 Harness（动笔前）**：先对齐项目规则、架构红线与踩坑日志；遇纠偏、返工或失败，当轮将防呆规则沉淀回规则区。
2. **分级 AI CR（改码后）**：纯文档或单文件≤30行微调由主Agent自检；跨文件、>30行逻辑、契约、安全或UI变更，必派只读子Agent多视角审Diff，按`严重度(P0-P2)×置信度(≥80%)`提报，主Agent核源码去误报并修至`file:line`。
3. **本地CI+真机+Owner终审（交付前）**：必过编译/类型/单测；**禁黑盒交付**（CLI/API跑真实边界，UI启真服务双端实测）；关键变更附 **Owner验收单**（改动模块、真机证据、风险与回滚）。
<!-- vibe-coding:baseline:end -->
