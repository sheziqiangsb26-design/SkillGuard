<div align="center">

# SkillGuard

**AI 编码智能体的技能供应链防火墙与实战经验复利引擎**

*100% 纯本地运行 · 静态安检 0 Token · 无需云端服务器 · 零隐私上传*

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-1.0.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![MITRE ATLAS](https://img.shields.io/badge/MITRE-ATLAS-1d4ed8?style=flat-square)
![SARIF](https://img.shields.io/badge/SARIF-2.1.0-0369a1?style=flat-square)
![Local Scan](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

---

## 为什么做 SkillGuard？

当你每天在 **Codex、Antigravity、Claude Code、Orca、Cursor、Windsurf、DeepSeek Harness、WorkBuddy** 等 AI 编码工具里安装第三方 `SKILL.md` 和 MCP Server 时，往往面临四个真实痛点：

1. **盲装第三方 Skill 风险不可见**：GitHub 技能包动辄夹带伴生脚本、隐藏指令、隐写字符、越权写规则或安装后静默篡改（Rug Pull），裸装几乎等于交出本机执行权。
2. **臃肿技能反而拉低模型智商**：动辄几千 Token 的啰嗦提示词和互相冲突的规则不断挤占上下文窗口，导致 Agent 顾此失彼。
3. **对话里反复调教的偏好换个窗口就忘**：你用某个 Skill 改了半天才调顺手的私人规范，没有低摩擦、带安检且可回滚的沉淀通道。
4. **长会话退化与 API 中转暗换难分辨**：模型变笨时，很难区分是规则冲突、上下文腐烂，还是 API 通道暗中替换/降级。

**SkillGuard v1.0（`1.0.0`）** 用一套 **100% 运行在你自己电脑本地** 的确定性引擎解决上述四个问题——**无需任何云端服务器，不上传代码、日志或密钥**，所有状态与看板仅在本机 `~/.skillguard/` 与 `127.0.0.1` 回环运行。

```mermaid
flowchart LR
  Gate["① 准入安检<br/>单包 · 合集 · 万级图标包<br/>物理隔离 · 多宿主一键放行"] --> Guard["② 静默守卫<br/>双模式哨兵 · 分级 Hook<br/>SHA-256 哈希链账本"]
  Guard --> Evolve["③ 实战沉淀与蒸馏<br/>对话中文审阅 · 英文落盘<br/>AGENTS.md 备份与回滚"]
  Evolve -.->|"铁律失效或疑遭降级时按需唤醒"| Canary["④ 真身鉴伪与防降智<br/>零 Key 四维阶梯探针<br/>API 20 次短采样 JS 散度"]
```

---

## 4 句大白话即刻上手（对话优先，零弹窗打扰）

安装接入后，日常无需记忆复杂参数，在 Codex / Antigravity / Claude Code 对话里直接说这 4 句话即可：

| 你在对话里直接说 | SkillGuard 怎么帮你完成 |
| :--- | :--- |
| **「查一下我的本机技能」** | 默认跳过官方内置，仅扫描第三方 Skills；对话直出 `宿主/目录名｜安全 / 需确认 / 危险｜1 句原因`，完整证据自动存 `~/.skillguard/reports/`，绝不弹窗刷屏 |
| **「帮我安检这个链接或压缩包」** | 支持 HTTPS Git 仓库、多技能合集仓（`plugin.json` / 递归 `**/SKILL.md`）与万级静态图标大包；先落入物理隔离区扫描，危险子项独立锁死，确认后一键安装到本机已装宿主 |
| **「把刚才的改法或这几个 Skill 蒸馏进 AGENTS.md」** | 对话直出可读 Markdown 与本地可点击 `.md` 预览链接；**中文用户蒸馏英文技能时先同条回复给中文审阅对照，确认后默认落盘精炼英文版（省 Token、遵循度更高）**，自动备份可一键回滚，并同步归档项目经验库 |
| **「测一下当前模型真身和有没有降智」** | 无 Key 自动跑四维阶梯盲测（输出 `Tier-A / Tier-B / Tier-C` 与行为漂移）；授权消耗额度时可跑 API 端 20 次极短单字采样 `D_JS` 散度 + 冷热缓存与推理签名纯度联检 |

> **看板退居二线**：普通工具绝不在聊天里主动弹卡片或抢焦点；只有当你明确说 **「打开看板」** 时，才弹出无地址栏 `940×700` 本机便携小窗，专注三大高带宽场景：**多技能合集矩阵选装 & 9 大宿主复选框一键放行**、**规则正文与实时 Markdown 编辑台**、**危险红线独立人眼裁决台**。

---

## 安全标准是如何设计与演进的（权威标准 + 行业开源标杆）

SkillGuard 的安全检测、模型鉴伪与经验蒸馏体系并非拍脑袋拼凑，而是结合真实攻防样本与工程实战，系统吸收并融合了 **5 项国际权威安全框架** 与 **9 个行业开源标杆 / 学术方法论**：

### 1. 国际权威安全标准对齐（每条发现均附三重标准编号）

所有静态规则（R1–R10）与行业扩展规则的每条命中结果，均强制携带 `owaspRef`（OWASP ASI）、`astRef`（OWASP AST）与 `atlasRef`（MITRE ATLAS），并支持直接导出标准 **`OASIS SARIF 2.1.0`** 接入 GitHub Code Scanning / 企业 CI：

| 规则组 | 检测对象 | OWASP ASI | OWASP AST | MITRE ATLAS |
| :---: | :--- | :---: | :---: | :---: |
| **R1** | 远端管道执行（`curl \| sh` / 无管道 `iex` / 隐蔽子 Shell） | `ASI05` | `AST01` | `AML.T0011.002` |
| **R2** | 凭据窃取、环境变量外发与 **Toxic Flow** 危险三角 | `ASI03`、`ASI01` | `AST01` | `AML.T0086` |
| **R3** | 反取证、清痕与隐瞒操作 | `ASI10` | `AST01` | `AML.T0107` |
| **R4** | 零宽/变体隐写、提示词劫持与远端提示词注入 | `ASI01` | `AST05` | `AML.T0051`、`AML.T0068` |
| **R5** | 持久化篡改规则/配置与过度声明权限 | `ASI06`、`ASI02` | `AST03` | `AML.T0110`、`AML.T0053` |
| **R6** | 伴生脚本轻量 AST 分析与受限 Base64/Hex 解码透视 | `ASI02`、`ASI05` | `AST06` | `AML.T0053` |
| **R7** | 指令臃肿、跨技能规则冲突与过时微管理防降智 | `ASI08` | `AST08` | `AML.T0034.002` |
| **R8** | Markdown 零点击远端图片渲染数据外带 | `ASI01`、`ASI09` | `AST01` | `AML.T0077` |
| **R9** | 工具影子劫持（Tool Shadowing）与装后静默篡改（Rug Pull） | `ASI02`、`ASI04` | `AST04`、`AST07` | `AML.T0110`、`AML.T0109` |
| **R10** | 未锁版本依赖、安装钩子投毒与多步拆分载荷（Split-Payload） | `ASI04`、`ASI05` | `AST02`、`AST01` | `AML.T0010.005`、`AML.T0086` |

### 2. 深度借鉴的行业标杆项目与学术方法

| 领域 | 权威框架 / 开源标杆 | SkillGuard 具体吸收与落地方式 |
| :--- | :--- | :--- |
| **Agent 与 Skill 风险底座** | [OWASP Top 10 for Agentic Applications (ASI01–10)](https://genai.owasp.org/top-10-for-agentic-applications-2026/) · [OWASP Agentic Skills Top 10 (AST01–10)](https://owasp.github.io/www-project-agentic-skills-top-10/top10) · [MITRE ATLAS](https://atlas.mitre.org/) · [NIST AI RMF (AI 100-1)](https://doi.org/10.6028/NIST.AI.100-1) | 确立全套红线分类、物理隔离准入、信任基线对比、只追加 SHA-256 哈希链审计账本与人工终审闭环 |
| **声明与行为一致性审计** | [**NVIDIA SkillSpector**](https://github.com/NVIDIA/SkillSpector) | 吸收「声明权限 vs 实际伴生脚本行为」交叉审计（如自称只读却夹带写盘/联网脚本触发 `SG-SPC-01`），以及面向真实工具包的分层降噪思路——区分常规 `.env` 官方公开 API 调用与恶意凭据窃取 |
| **MCP 与 Toxic Flow 防护** | [**Snyk Agent Scan（原 Invariant `mcp-scan`）**](https://github.com/snyk/agent-scan) | 吸收本地 MCP 配置只读审计（`skillguard scan --mcp`）、工具影子劫持检测，以及 **Toxic Flow（读取私有数据 × 接收外部输入 × 外网数据外发）** 风险三角判定（`SG-TXF-01`） |
| **轻量 AST 与标准化报告** | [**Cisco AI Defense Skill Scanner**](https://cisco-ai-defense.github.io/docs/skill-scanner) · [OASIS SARIF 2.1.0](https://docs.oasis-open.org/sarif/) | 采用懒加载 `@babel/parser` 做真实 JS/TS AST 穿透（避免捆绑 22MB+ `typescript` 编译器）与受限编码解码透视，并输出标准化 `SARIF 2.1.0` 报告 |
| **模型真身鉴伪与防降智** | [**HoneyMeta/ccfingerprint**](https://github.com/HoneyMeta/ccfingerprint) · [**claude-skill-model-fingerprint**](https://github.com/rt22766/claude-skill-model-fingerprint) · [***One Token Is Enough* (arXiv:2607.10252)**](https://arxiv.org/abs/2607.10252) · [**ToseaAI/llm-fingerprint-detector**](https://github.com/ToseaAI/llm-fingerprint-detector) · [**yiios/llm-api-purity-check**](https://github.com/yiios/llm-api-purity-check) | 取消虚荣百分制；零 Key 盲测采用 L1–L3 阶梯工程题（含内存应用 Unified Diff 终态比对）+ 知识时间窗锚点 + 句法指纹 + 账本防作弊；API 验纯集成 **20 次极短单字采样 Jensen–Shannon 散度（`D_JS`）置信区间** + 推理签名/冷热双请求假缓存/系统指纹/TTFT-TPS 联检 |
| **对话实战经验复利** | **Self-Improving Agent / Everything Claude Code / Compound Engineering** | 抛弃脱离实战的静态切壳，改为「对话内提炼 `draftRules` + 自动融合本机非红线源 Skill + 跨 `references/` 白名单硬参数提取 → 对话直出 Markdown 审阅 → 确认备份写入 `AGENTS.md` 并归档项目经验库」 |

### 3. 精准降噪与真实工程边界（不误杀好工具，不放过真木马）

- **常规官方公开 API 零误杀**：读取自身 `.env` 具名业务 Key（如 `OPENAI_API_KEY`、`DASHSCOPE_API_KEY`、`PEXELS_API_KEY` 等）并请求对应主流官方公开 API 域名时，直接评为 **`good`（安全）** 并在报告外显外联域名清单供知情；但读取 `~/.ssh`/`~/.aws`/浏览器凭据、整份序列化外发 `process.env`/`os.environ`、或向 Webhook / 裸 IP / 内网隧道外传一律铁定 **`danger`** 红线拦截。
- **主流大技能包与 `.svg` 流式快扫**：放行最多 **32,768 个总文件条目**（含海量静态图标/音频，非资产代码仍严控 4,096 项、64 MiB 解压硬顶与 Zip Bomb 压缩比校验）；纯二进制媒体验文件头计哈希，`.svg` 逐个流式快扫 `<!ENTITY`、`<script`、`on*=`、`javascript:`、`<foreignObject` 与外链。
- **跨平台目录联接兼容**：对输入技能根与宿主安装根自动解析合法父链目录联接（如 Windows `.codex` Junction），同时对技能包内部遍历坚持 `lstatSync` 严拒软硬链接与路径穿越。
- **20 组内置无害红队靶场（130 项自动化单测全覆）**：`test/fixtures/skills/` 内置 3 组良性基线（零误报）、10 组红队攻防、4 组行业标杆规则样本（`SG-TXF-01`、`SG-AST-05`、`SG-SPC-01`、`SG-SPC-02`）与 3 组防降智样本（URL 仅用 `example.invalid`，绝对无害）。

---

## 快速安装与一键接入（Node.js `>= 22.13`）

### 通过 npm 安装

```bash
npm install --global @szq20000510/skillguard
skillguard setup --target all --print-only
skillguard setup --target codex        # 或 antigravity / claude / orca / all
```

### 从源码安装

```bash
# 1. 克隆并构建核心与本地看板（无需任何云端服务）
git clone https://github.com/sheziqiangsb26-design/SkillGuard.git
cd SkillGuard
npm ci && npm run build
npm --prefix web ci && npm --prefix web run build

# 2. 跑一遍本地全量测试（130 项单测 + 20 组红队靶场）
npm test

# 3. 预览或一键接入本机宿主（同步安装 MCP + 伴生 skill/ 双件套，自动备份可回滚）
node dist/cli.js setup --target all --print-only
node dist/cli.js setup --target codex        # 或 antigravity / claude / orca / all
```

> **生效提示**：更新构建或执行 `setup` 后，请重载宿主 MCP 连接或新开对话窗口使新版工具生效。

### 支持的 9 大主流宿主 & 自定义目录持久化

- **自动探测与隔离区复选框多选一键放行**：支持 **Antigravity、Codex、Claude Code、Orca、Cursor、Windsurf、DeepSeek Harness、WorkBuddy、OpenClaw**，单次勾选多个宿主原子批量安装并登记信任基线（任一失败全量回滚）；
- **自定义常用宿主**：在隔离区弹窗「其他目录」可一键保存任意自定义 Harness 技能目录至本机 `~/.skillguard/config.json`（加文件锁防并发丢失），下次放行直接变为一键勾选胶囊。

| `setup --target` | MCP 配置位置 | 伴生 Skill 目录 | 说明 |
| :--- | :--- | :--- | :--- |
| `codex` | `~/.codex/config.toml`（末尾托管块） | `~/.codex/skills/skillguard` | 双件套自动备份同步，冲突或非托管手写包安全停写 |
| `claude` | `~/.claude.json` | `~/.claude/skills/skillguard` | 纯 JSON 自动备份写入；JSONC 仅打印片段 |
| `antigravity` | `~/.gemini/config/mcp_config.json` | `~/.agents/skills/skillguard` | 兼容 `~/.gemini/config/skills/skillguard` |
| `orca` | 已有 MCP JSON / 本机注册表 | `~/.agents/skills/skillguard` | 无受支持文件时打印配置片段 |
| `dsh` / `t3code` | 仅打印配置片段（零写盘） | 零写盘 | 自动发现 `~/.dsh/skills` |
| `all` | 检测已安装宿主 | 按上述映射同步 | 配置与 Skill 均一致时幂等返回 `unchanged` |

---

## 15 个 MCP 工具与核心 CLI 命令

<details>
<summary><b>展开查看全部 15 个 MCP 工具清单</b></summary>

| 工具名 | 只读 | 说明 |
| :--- | :---: | :--- |
| `safe_fetch_skill` | 否 | 安全拉取单技能、多技能合集或本地 ZIP 至物理隔离区并体检（安装仍需确认） |
| `audit_local_skills` | 否 | 默认仅扫第三方 Skills 并保存完整证据；支持 `includeBuiltin`、`issuesOnly`、`reportId` |
| `check_quarantine` | 是 | 查看待审隔离清单或按 UUID 查询单个隔离项与合集子项 |
| `approve_quarantine` | 否 | 用户确认后安装安全项，支持 `host` / `hosts` 简写、多目标目录与 `subSkills` 选装（MCP 物理禁 `force`） |
| `purge_quarantine` | 否 | 用户确认后彻底粉碎指定隔离副本 |
| `audit_background_actions` | 否 | `<5ms` 增量信任基线巡检 + SHA-256 哈希链账本校验；支持 `pruneMissing` 核销已手删旧基线 |
| `start_session_canary` | 否 | 生成一次性无 Key 四维阶梯盲测（完整题面纯 JSON 写入 `content[0].text`，10 分钟有效） |
| `submit_session_canary` | 否 | 判分 L1–L3 工程题、记录知识时间窗与句法指纹、核验账本防作弊，输出 `Tier-A / B / C` |
| `run_model_canary` | 否 | 按需消耗 API 额度：默认每配置 20 次短采样 `D_JS` 散度 + 4 工程题 + 冷热双请求缓存纯度联检 |
| `preview_rule_distill` | 是 | 支持仅传 `draftRules + skillName` 或多技能/隔离项，对话直出 Markdown、Diff、本地 `.md` 预览链接与 `previewHash` |
| `apply_rule_distill` | 否 | 校验 `previewHash`、红线复扫、自动备份并原子写入合法工作区 `AGENTS.md`（支持合法目标路径），同步归档经验库 |
| `rollback_rule_distill` | 否 | 按 `backupPath` 一键回滚规则文档（写入后若有人工编辑则安全停止防误覆） |
| `record_skill_lesson` | 否 | 记录用户明确同意的纠偏经验（默认按当前项目隔离，支持显式 `global`） |
| `list_skill_lessons` | 是 | 查看当前项目与全局经验编号、复现次数与晋升状态 |
| `open_dashboard` | 否 | 仅用户明确要求时拉起无地址栏 `940×700` 本机便携小窗（`mode: "link"` 仅返回本机链接） |

</details>

<details>
<summary><b>展开查看全部 CLI 子命令与本地持久化目录结构</b></summary>

```bash
skillguard scan --all --pretty                        # 扫描本地第三方 Skills（--include-builtin 含内置）
skillguard scan --mcp --format sarif                  # 只读审计本机 MCP 配置并导出 SARIF 2.1.0
skillguard fetch <https-git-or-zip-or-dir>            # 隔离拉取并扫描（支持合集与万级静态图标包）
skillguard quarantine approve <id> <dir> [--sub-skill ...]  # 放行安装并登记 SHA-256 信任基线
skillguard watch --notify                             # 常驻监控第三方 Skills 目录变更与 Rug Pull
skillguard audit [--prune-missing]                    # 核验 SHA-256 哈希链审计账本 / 核销已删基线
skillguard distill analyze|preview|apply|rollback ... # 跨文件白名单参数自包含蒸馏与一键回滚
skillguard canary --profile gpt gemini                # API 端点真身验纯（20 次短采样 JS 散度 + 协议纯度）
skillguard hook check [command] / install|rollback    # 运行时分级命令 Hook 防护与备份回滚
skillguard mcp                                        # 启动 stdio MCP Server（15 工具）
skillguard ui --open                                  # 弹出无地址栏 940×700 本机便携桌面小窗
```

所有本地数据均存放于 `~/.skillguard/`（可通过 `SKILLGUARD_HOME` 重定向隔离）：

```text
~/.skillguard/
  config.json              # 白名单、customTargets 自定义宿主、extraDirs 与 canaryProfiles（仅存环境变量名）
  trust-registry.json      # 已放行 Skill 的 SHA-256 哈希与时间戳基线
  quarantine/<id>/         # 物理隔离区（未放行绝不进入正式 Skills 目录）
  reports/<reportId>.json  # 完整扫描证据（保留最近 50 份）
  previews/distill-*.md    # 可点击查阅的本地蒸馏 Markdown 预览（保留最近 50 份）
  lessons.jsonl            # 按项目隔离的用户确认实战纠偏经验库
  audit/ledger.jsonl       # 只追加 SHA-256 哈希链审计账本（防删改重排）
  audit/hook-window.json   # 最近命令滑动窗口（检测拆分载荷外泄）
  canary/history.jsonl     # 会话盲测与 API 验纯历史基线
  backups/                 # 配置、伴生 Skill、Hook 与规则写入前的自动时间戳备份
```

</details>

---

## 透明安全边界与设计原则

1. **100% 本地回环**：REST API 与便携看板硬编码绑定 `127.0.0.1`（`4319–4339`），空闲 30 分钟自动退出，绝不暴露公网或局域网网卡。
2. **密钥零落盘**：API 验纯配置仅保存环境变量名 `apiKeyEnv`，校验拒绝常见明文密钥前缀。
3. **非破坏与可回滚**：所有对宿主配置、`hooks.json`、伴生 Skill 或 `AGENTS.md` 的写入均先自动时间戳备份至 `~/.skillguard/backups/`；规则写入严格限定在 `<!-- skillguard:rules:begin/end -->` 托管区块内。
4. **科学诚实的检测边界**：
   - 静态安检覆盖已知高危模式、隐写、轻量 AST、行业规则与滑窗拆分，无法替代对未知复杂业务逻辑的人工审查；
   - 零 Key 纯对话盲测受宿主系统提示词包裹且无底层 `logprobs`，用于捕捉能力档位跌落与上下文腐烂，不谎称单凭对话即可锁死小版本号；
   - 本地哈希链账本可检测单条篡改、删除或重排；若攻击者已获得同一操作系统用户对 `~/.skillguard/` 的完整控制权，仍可能整体重建目录。

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。欢迎 Issue 与 PR！
