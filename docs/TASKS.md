# TASKS.md — SkillGuard（`skillguard-oss`）Orca 五档多 Agent 执行看板

> 仓库：`D:\Orca\skillguard`（分支 `main` ｜ Orca 显示名：`skillguard-oss`）
> 环境：Node.js 22.23.4 / npm 10.9.9 / Git 2.56.1
> 拓扑：**M1–M3 主干串行打底 → 契约冻结 → M4 后端 (`main`) 与 M5 前端 (`ui-dashboard` 子 Worktree) 双轨并行 → QA 统一合流 → M6 开源发布**

---

## 里程碑进度表

| 阶段 | 主执行模型 | 监督验收 | 顶层审查/兜底 | 分支 / 目录边界 | 工单路径 | 状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **M0：规范与契约底座** | `BRAIN-Neon` | 用户批准 | — | `main` (`docs/`, `AGENTS.md`) | — | **DONE** |
| **M1：脚手架 + 16 组红队靶场** | `EXEC-Ultra` (`GPT-6.3 Ultra`) | `QA-Hydrogen` | 熔断才叫 `APEX-Carbon` | `main` (`package.json`, `src/core/`, `test/fixtures/`) | `docs/tickets/M1.md` | **DONE** |
| **M2：R1–R10 扫描与防降智评级** | `EXEC-Ultra` (`GPT-6.3 Ultra`) | `QA-Hydrogen` | 熔断才叫 `APEX-Carbon` | `main` (`src/scanner/`) | `docs/tickets/M2.md` | **DONE** |
| **M3：隔离区/哨兵/分级Hook/账本** | `EXEC-Ultra` (`GPT-6.3 Ultra`) | `QA-Hydrogen` | **`APEX-Carbon` 专项安全复核** | `main` (`src/quarantine/`, `src/runtime/`, `src/audit/`) | `docs/tickets/M3.md` | **DONE** |
| **M4：MCP/金丝雀探针/瘦身/API/CLI** | `EXEC-Core` (`GPT-6.2`) | `QA-Hydrogen` | `BRAIN-Neon` 协调 | `main` (`src/mcp/`, `src/canary/`, `src/distill/`, `src/server/`, `src/cli.ts`, `skill/`) | `docs/tickets/M4.md` | `IN_PROGRESS` |
| **M5：极简瑞士风本地 Web 看板** *(与 M4 并行)* | **`EXEC-Helium`** (`Gemini Helium`) | `QA-Hydrogen` | `BRAIN-Neon` 验收 | 子 Worktree `ui-dashboard` (**仅改 `web/`**) | `docs/tickets/M5.md` | `IN_PROGRESS` |
| **M6：合流回归 + 中英双语开源包** | `EXEC-Helium` + `QA-Hydrogen` | `BRAIN-Neon` 终审 | — | `main` (`README*.md`, `LICENSE`, `.github/`) | `docs/tickets/M6.md` | `TODO` |

---

## M4 / M5 双轨并行启动命令参考（M3 PASS 后由大脑执行）
```powershell
# 1. 在 main 派发 M4 给 EXEC-Core (GPT-6.2)
orca.exe orchestration send --to "<EXEC_CORE_HANDLE>" --type dispatch --subject "M4: MCP/Canary/Distill/CLI" --body-file "docs/tickets/M4.md" --json

# 2. 为 EXEC-Helium 创建独立子 Worktree 开发 web/ 看板（与 M4 零文件冲突）
orca.exe worktree create --name ui-dashboard --parent-worktree active --agent antigravity --prompt "阅读 AGENTS.md、docs/UI_DESIGN_SYSTEM.md、docs/SPEC.md 与 docs/tickets/M5.md，仅在 web/ 目录内并行完成 M5 看板，完成后写入 docs/receipts/M5-exec.md 并通知 QA-Hydrogen。" --json
```
