<div align="center">

# SkillGuard v2.1

**面向 AI Agent Skills 的对话优先、0-Token 安全安检、物理隔离、双模式哨兵与双轨探针平台**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-v2.1-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard 在第三方 Skill 安装前和运行中提供本地防护。对话内可用伴生 Skill 和 **13 个 MCP 工具** 扫描、隔离、巡检、蒸馏规则或打开看板。静态安检、MCP 配置审计和 SARIF 导出消耗 **0 Token**。运行时 Hook 对高危操作分级拦截并登记审计账本，宿主配置及托管规则写入前自动备份。

---

## 对话入口与 13 个 MCP 工具

| 工具名 | 只读 | 说明 |
| :--- | :---: | :--- |
| `safe_fetch_skill` | 否 | 安全拉取第三方 Skill 至隔离区并返回体检报告（安装仍需单独确认） |
| `audit_local_skills` | 是 | 默认仅扫描第三方。返回前 5 个危险项、前 3 个需留意项及正常总数。`issuesOnly: false` 返回全量，`includeBuiltin: true` 包含内置 |
| `check_quarantine` | 是 | 列出待审隔离清单，或按 UUID 查询单个隔离项详情 |
| `approve_quarantine` | 否 | 用户确认后放行安全隔离项并登记信任基线（**禁止强放 `danger` 项**） |
| `purge_quarantine` | 否 | 用户确认后彻底粉碎指定隔离副本 |
| `audit_background_actions` | 否 | 执行 `<5ms` 增量信任基线巡检并核验 SHA-256 哈希链审计账本 |
| `start_session_canary` | 否 | 轨 1：生成一次性 8 题会话盲测（10 分钟有效，答案不落盘） |
| `submit_session_canary` | 否 | 轨 1：提交盲测答案，本地确定性判分并核查账本防作弊（不测裸 TTFT） |
| `run_model_canary` | 否 | 按配置运行 8 道推理题与 6 道行为指纹题，使用模型 API 额度 |
| `preview_rule_distill` | 是 | 接受 `skillDir` 或 `skillDirs`，生成差异预览 |
| `apply_rule_distill` | 否 | 重新安检，在当前工作目录的 `AGENTS.md` 写入通过检查的托管规则 |
| `rollback_rule_distill` | 否 | 使用 `backupPath` 回滚当前目录的 `AGENTS.md`，后续编辑会阻止回滚 |
| `open_dashboard` | 否 | 在本机打开指定页面。`view` 可选 `skills`、`quarantine`、`distill`、`canary` 或 `audit`，`openBrowser: false` 仅返回链接 |

> **防提示词注入越权保护**：被判为 `danger` 或命中红线的隔离项**禁止通过 MCP 强行放行**（`approve_quarantine` 会直接拒绝并返回指引），必须由用户在本地终端显式执行 `skillguard quarantine approve <id> <target-dir> --force` 或在本地 Web 看板完成二次确认。

### 极简脱敏回复示例（3–6 行）

MCP 摘要给出脱敏结论和一行快捷导航。按需展开结构化证据。

```text
已检查 81 个技能（仅第三方）。
危险 0 个，需留意 3 个，正常 78 个。
快捷：查技能 / 隔离 / 查后台 / 蒸馏 / 测模型 / 打开看板
```

```text
危险或命中红线，MCP 禁止放行。
请在本地看板二次确认，或由本人在终端执行：
skillguard quarantine approve <id> <targetDir> --force
快捷：查技能 / 隔离 / 查后台 / 蒸馏 / 测模型 / 打开看板
```

### 接入宿主

从源码构建后用 `node dist/cli.js` 执行以下命令，安装到 PATH 后可直接用 `skillguard`。`setup` 生成当前本机 Node 和 SkillGuard 的 stdio 启动参数。

```bash
skillguard setup --target all --print-only
skillguard setup --target codex
skillguard setup --rollback <backup-path>
```

| `--target` | 配置与行为 |
| --- | --- |
| `codex` | 只维护 `config.toml` 末尾的 `# skillguard:mcp:begin/end` 区块。同名冲突会停止。 [Codex MCP 文档](https://developers.openai.com/codex/mcp/) |
| `claude` | 用户级 `.claude.json`。纯 JSON 自动备份并添加条目，含注释时打印片段。 [Claude Code MCP 文档](https://code.claude.com/docs/en/mcp) |
| `antigravity` | `~/.gemini/config/mcp_config.json`，兼容已有 `~/.gemini/antigravity/mcp_config.json`。 [Antigravity MCP 文档](https://antigravity.google/docs/mcp/) |
| `orca` | 更新已有 MCP JSON 或受支持的本机注册表。也可在 Settings → MCP servers → Add server 粘贴打印的 JSON。 [Orca MCP 文档](https://orca.dev/docs/agents/mcp-servers) |
| `dsh` | 打印 `cordis.patch.yml` 片段，合并到目标 Profile 后重新启动。发现 `~/.dsh/skills` 中的技能。 [DeepSeek Harness MCP 文档](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/mcp/mcp-client) |
| `t3code` | 打印配置，在目标环境的 Settings → Tools 添加命令型 MCP。 [T3 Code Tools 文档](https://github.com/pingdotgg/t3code/blob/main/docs/user/tools.md) |
| `all` | 处理已检测到的宿主，并逐项返回写入、未变更、仅打印或已阻止状态。 |

`--print-only` 可用于任意宿主。DeepSeek Harness 和 T3 Code 始终仅打印。可写配置的 `backupPath` 可交给 `setup --rollback`，回滚会校验写入后的文件哈希。

将伴生文件复制到宿主的 Skills 目录，例如 `~/.agents/skills/skillguard/`、`~/.claude/skills/skillguard/` 或 `~/.dsh/skills/skillguard/`。该文件低于 450 估算 Token，自扫评级为 `excellent`。 [skill/SKILL.md](skill/SKILL.md)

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

## 权威安全检查标准来源与溯源矩阵

每条扫描发现带有 `owaspRef`、`astRef` 和 `atlasRef`。下表列出各规则组的主要映射，单条发现可使用更贴切的技术编号。标准关联用于理解发现和定位处置办法。

| 规则组 | 检查对象 | OWASP ASI | OWASP AST | MITRE ATLAS |
| --- | --- | --- | --- | --- |
| R1 | 下载后直接运行、隐蔽执行 | `ASI05` | `AST01` | `AML.T0011.002` |
| R2 | 凭据访问、外泄与 Toxic Flow | `ASI03`、`ASI01` | `AST01` | `AML.T0086` |
| R3 | 清除审计证据、隐瞒操作 | `ASI10` | `AST01` | `AML.T0107` |
| R4 | 隐写、提示词与外部指令注入 | `ASI01` | `AST05` | `AML.T0051`、`AML.T0068` |
| R5 | 配置持久化与权限越界 | `ASI06`、`ASI02` | `AST03` | `AML.T0110`、`AML.T0053` |
| R6 | 伴生脚本 AST 与高危启动命令 | `ASI02`、`ASI05` | `AST06` | `AML.T0053` |
| R7 | 指令冗余、冲突与上下文开销 | `ASI08` | `AST08` | `AML.T0034.002`（资源消耗参考） |
| R8 | Markdown 远端图片渲染泄露 | `ASI01`、`ASI09` | `AST01` | `AML.T0077` |
| R9 | 工具影子劫持与更新后变更 | `ASI02`、`ASI04` | `AST04`、`AST07` | `AML.T0110`、`AML.T0109` |
| R10 | 未锁定依赖、安装钩子与拆分外发 | `ASI04`、`ASI05` | `AST02`、`AST01` | `AML.T0010.005`、`AML.T0086` |

| 参考来源 | 对 SkillGuard 的作用 |
| --- | --- |
| OWASP ASI01–ASI10 | Agent 风险分类，例如目标劫持、工具滥用和供应链。 [OWASP Top 10 for Agentic Applications](https://genai.owasp.org/top-10-for-agentic-applications-2026/) |
| OWASP AST01–AST10 | Skill 风险分类，例如外部指令、权限与更新漂移。 [OWASP Agentic Skills Top 10](https://owasp.github.io/www-project-agentic-skills-top-10/top10) |
| MITRE ATLAS | 以技术编号追溯 Agent 工具调用、篡改、数据外泄及供应链风险。 [MITRE ATLAS](https://atlas.mitre.org/) |
| NIST AI RMF | 治理、映射、测量与管理的参考，用于审计记录、基线比较和复核流程。 [NIST AI 100-1](https://doi.org/10.6028/NIST.AI.100-1) |
| NVIDIA SkillSpector | 参考 Skill 行为与申明权限比对，包括只读 Skill 的伴生脚本。 [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) |
| Snyk Agent Scan / Invariant `mcp-scan` | 参考 MCP 配置发现与 Toxic Flow 的私有读取、外部输入和外发判定。 [Snyk Agent Scan](https://github.com/snyk/agent-scan) |
| Cisco AI Defense | 参考静态 AST 和数据流证据、CI 扫描报告。 [Cisco Skill Scanner](https://cisco-ai-defense.github.io/docs/skill-scanner) |
| OASIS SARIF 2.1.0 | 导出规则编号、脱敏说明、文件位置和三类参考标签。 [OASIS SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) |
| LLMmap | 参考用短查询观察模型行为的方法。SkillGuard 以同配置历史为比较基准。 [USENIX 论文](https://www.usenix.org/conference/usenixsecurity25/presentation/pasquini) · [开源实现](https://github.com/pasquini-dario/LLMmap) |

`skillguard scan --mcp --format sarif` 本地读取支持的配置并隐藏凭据。Skill 扫描按需加载 Babel 解析 JS/TS 伴生文件。在已识别的上下文中，每个文件最多解码 16 处 64–8192 字符的 Base64 或 Hex，可打印字符达到 85% 才交给红线检查。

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

### v2.1 自动化验证

后端类型检查与构建、前端类型检查与构建均通过，`npm test` 通过 91/91 项。覆盖 `GET /api/health`、双 Profile 顺序发出的 28 次本地 SSE 请求，以及 14 组红队靶场的 25 条命中。每条命中均包含 `owaspRef`、`astRef` 和 `atlasRef`。 [验收回执](docs/receipts/v21-codex-exec.md)

### 历史实测基准（v2.0）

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

## 模型探针

看板提供一个「测试」入口，按所选配置运行 API 探针。会话用户可通过 MCP 运行独立盲测。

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

设置对应环境变量后运行探针。

```bash
skillguard canary --profile gpt --profile gemini
```

API 探针先独立发送一题，测量首个可见文本词元的延迟，再用四并发完成剩余题目。八道推理题计入得分，六道单字或单词题用于 `behaviorHash` 与同配置历史正常记录的 `driftRate`。支持相应字段的端点还会显示 `responseModel` 与 `systemFingerprint`。得分比基线下降至少 25 分，且速度、延迟或指纹出现异常时，标记为 `suspected_downgrade`。服务端可在每道推理题使用最多 512 个输出词元，实际耗时和用量取决于端点。 [OpenAI 流式响应字段](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events/)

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

### CLI 子命令

发布或全局链接后可直接使用 `npx skillguard`（本地源码阶段可用 `node ./dist/cli.js`）：

| 子命令 | 用法示例 | 说明 |
| :--- | :--- | :--- |
| `scan` | `skillguard scan --all --pretty` / `skillguard scan --mcp --format sarif` | 本地扫描技能或只读审计 MCP 配置，支持 SARIF 导出 |
| `watch` | `npx skillguard watch [--notify] [--include-builtin]` | 常驻监控第三方 Skills 目录变更并发送桌面告警 |
| `fetch` | `npx skillguard fetch <source>` | 安全拉取第三方 Skill（本地路径/URL/Git）至隔离区并体检 |
| `quarantine` | `npx skillguard quarantine list` / `approve <id> <target-dir> [--force]` / `purge <id>` | 查看、批准安装（并登记 SHA-256 基线）或彻底销毁隔离项 |
| `audit` | `npx skillguard audit` | 校验本地 SHA-256 哈希链审计账本完整性并列出告警异常 |
| `canary` | `skillguard canary --profile gpt --profile gemini` / `skillguard canary --history` | 运行 8 道推理和 6 道指纹题，或查看历史 |
| `distill` | `npx skillguard distill analyze\|preview\|apply\|rollback ...` | 拆解规则卡片、输出 Unified Diff、自动备份后写入或回滚 |
| `hook` | `npx skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | 运行时检查命令（含滑窗拆分检测），或管理宿主 `hooks.json` |
| `mcp` | `skillguard mcp` | 启动 stdio MCP 的 13 个工具 |
| `setup` | `skillguard setup --target all --print-only` | 检出宿主并打印配置。去掉 `--print-only` 应用支持的写入 |
| `ui` | `skillguard ui --open --idle-timeout 1800000` | 本机看板。`--idle-timeout` 以毫秒为单位 |

### 批量蒸馏到 `AGENTS.md`

```bash
skillguard distill analyze ./skills/review ./skills/testing
skillguard distill preview ./skills/review ./skills/testing --target ./AGENTS.md
skillguard distill apply ./skills/review ./skills/testing --target ./AGENTS.md
skillguard distill rollback <backup-path>
```

批量分析剥离示例和代码块，按句使用 3-gram Jaccard 相似度 `≥ 0.65` 去重，并标出反义操作和输出语言冲突。保留内容归入触发边界、核心铁律、执行步骤和验收门禁。合成规则以 UTF-8 字节数作为保守 600 Token 上限，同时返回词元估算与卡片。REST 的 `{ "skillDir": "…" }` 保留原卡片数组响应，`{ "skillDirs": ["…", "…"] }` 返回批量分析对象。

MCP `apply_rule_distill` 始终重新读取源技能，并在写入前扫描合成规则。源技能有冲突或红线，或合成规则命中任一非 `R7_BLOAT` 规则时会拒写。MCP 写入和回滚都只操作服务端当前目录的 `AGENTS.md`，两项操作均声明 `destructiveHint: true`。看板和 CLI 提供人工预览与备份回滚。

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

运行 `skillguard ui --open` 后访问 `http://127.0.0.1:4319`。链接可携带 `#skills`、`#quarantine`、`#distill`、`#canary` 或 `#audit`。`open_dashboard` 先检查 `/api/health`，可在 `4319–4339` 复用或启动看板。后台启动的实例在空闲 30 分钟后退出。

1. **整机体检总览**：默认仅显示第三方 Skills（支持开关切入内置）、4 档评级分布、安全分/精简分进度条、一键 0 Token 全盘重扫与右侧滑出证据抽屉。
2. **隔离区门禁**：拉取新 Skill 进隔离区、审查风险报告、确认放行（危险项保留 1 行二次警示）或彻底粉碎。
3. **防篡改账本**：查看哈希链完整性状态、哨兵实时告警与隐蔽后台行为抽查列表。
4. **模型探针**显示行为指纹、漂移率、系统指纹状态及八道推理题成绩。
5. **规则瘦身**支持多选技能、审阅冲突、预览差异及备份回滚。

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
