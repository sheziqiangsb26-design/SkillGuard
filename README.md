<div align="center">

# SkillGuard v1.0

**技能供应链防火墙与实战经验复利引擎**

[中文文档](README.md) · [English](README_EN.md)

![Version](https://img.shields.io/badge/Version-1.0.0-0f172a?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?style=flat-square&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)
![OWASP](https://img.shields.io/badge/OWASP-ASI01--ASI10_%7C_AST01--AST10-111827?style=flat-square)
![Token Cost](https://img.shields.io/badge/Local_Scan-0_Token-059669?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

</div>

SkillGuard 在第三方 Skill 安装前与运行中提供本地确定性防护。使用伴生双层 `skill/` 包和 **15 个 MCP 工具**，可以检查第三方合集、选装子技能，并将用户确认的纠偏沉淀为可回滚的项目规则。静态安检、MCP 配置审计与 `SARIF 2.1.0` 导出均消耗 **0 Token**。

---

## 使用场景

伴生 Skill 主文件控制在 350 估算 Token 以内，操作手册按需加载。触发范围面向第三方技能安全、经验记录和模型探针。 [入口](skill/SKILL.md) · [操作手册](skill/references/playbooks.md)

1. **安装第三方 Skill**。先用 `safe_fetch_skill` 隔离检查 HTTPS Git 仓库、本机 ZIP 或技能目录，再确认要安装的子技能。
2. **引入陌生 MCP Server**：先以只读 `skillguard scan --mcp` 审计宿主配置与环境变量引用风险。
3. **臃肿 `caution` 包免装蒸馏**：对非危险、臃肿的 `caution` 技能（含隔离区 `quarantineId`）提议直通蒸馏进当前目录 `AGENTS.md` 托管区块，免装全包。
4. **会话稳定性排查**。先做零密钥阶梯盲测。用户同意消耗额度后可运行多配置 API 探针。
5. **后台异动核查与缺失基线核销**：增量校验信任基线与哈希链账本；手动删除旧技能后支持显式 `pruneMissing` 核销磁盘已缺失的记录并记账。
6. **可视化桌面小窗**。明确要求打开看板时调用 `open_dashboard`。`mode: "link"` 返回本机链接。
7. **把刚才的改法写入项目规则**。用户提出蒸馏后，从当前对话提炼草案。对话里确认 Markdown 差异后写入，并自动归档经验。

---

## 对话入口与 15 个 MCP 工具

| 工具名 | 只读 | 说明 |
| :--- | :---: | :--- |
| `safe_fetch_skill` | 否 | 安全拉取第三方 Skill 至隔离区并返回体检报告（安装仍需单独确认） |
| `audit_local_skills` | 否 | 默认扫描第三方并保存报告。`includeBuiltin: true` 包含内置，`issuesOnly: false` 可显示更多安全项，`reportId` 可查既有报告 |
| `check_quarantine` | 是 | 列出待审隔离清单，或按 UUID 查询单个隔离项详情 |
| `approve_quarantine` | 否 | 用户确认后安装单技能，或传 `subSkills` 选装安全子项，并登记信任基线 |
| `purge_quarantine` | 否 | 用户确认后彻底粉碎指定隔离副本 |
| `audit_background_actions` | 否 | 执行 `<5ms` 增量信任基线巡检并核验 SHA-256 哈希链审计账本；可选 `pruneMissing: true` 核销磁盘已消失的旧记录 |
| `start_session_canary` | 否 | 生成一次性无 Key 会话盲测，完整题面以 JSON 写入 `content[0].text`，10 分钟有效 |
| `submit_session_canary` | 否 | 核验阶梯题、记录知识和格式指纹，并检查账本中的辅助调用 |
| `run_model_canary` | 否 | 每配置默认 20 次独立单字采样，加四道工程题与冷热缓存双请求 |
| `preview_rule_distill` | 是 | 可只传 `draftRules` 与 `skillName`，对话返回 Markdown、差异及 `previewHash` |
| `apply_rule_distill` | 否 | 校验 `previewHash`、复扫并备份后更新 `AGENTS.md` 托管区块，同时归档确认的草案 |
| `rollback_rule_distill` | 否 | 使用 `backupPath` 回滚当前目录 `AGENTS.md`，后续编辑会阻止回滚 |
| `open_dashboard` | 否 | 默认打开无地址栏 `940×700` 独立看板小窗。`view` 可选 `skills`、`quarantine`、`distill`、`canary` 或 `audit`。`mode: "link"` 仅返回本机链接，兼容 `openBrowser: false` |
| `record_skill_lesson` | 否 | 记录用户明确同意的本次纠偏，默认当前项目 |
| `list_skill_lessons` | 是 | 查看当前项目及全局经验的编号、次数和晋升状态 |

危险合集子项会独立锁定，安全子项仍可选择安装。危险单技能须由用户在本地看板二次确认，或在终端显式传入 `--force`。危险隔离内容禁止直通蒸馏。

### 一句话安检和本地报告

普通工具直接返回聊天文本。安检每项用 `名称｜安全 / 需确认 / 危险｜原因` 表达，并附已识别的官方外联域名。名称按宿主和目录显示，同名副本追加 `#2`、`#3`。隔离仍使用 UUID。完整证据保存在 `~/.skillguard/reports/<reportId>.json`，保留最近 50 份。追问时可用 `audit_local_skills` 传入 `reportId`，需要限定技能时加 `skillName`。只有 `open_dashboard` 绑定 MCP Apps 界面。

---

## 一键双件套接入（`skillguard setup`）

从源码构建后用 `node dist/cli.js` 执行以下命令，安装到 PATH 后可直接用 `skillguard`。对可写宿主，`setup` 在写入 MCP 配置的同时**同步安装完整伴生 `skill/` 包**（含 `SKILL.md` 与 `references/playbooks.md`），并纳入同一次 `setup-*.json` 备份与 `--rollback` 还原逻辑：

```bash
skillguard setup --target all --print-only
skillguard setup --target codex
skillguard setup --rollback <backup-path>
```

| `--target` | MCP 配置位置 | 伴生 Skill 目录 | 行为说明 |
| --- | --- | --- | --- |
| `codex` | `~/.codex/config.toml`（末尾托管块） | `~/.codex/skills/skillguard` | 同步双件套；同名冲突或非托管手写包会安全停写 |
| `claude` | `~/.claude.json` | `~/.claude/skills/skillguard` | 纯 JSON 自动备份写入；含注释仅打印片段 |
| `antigravity` | `~/.gemini/config/mcp_config.json` | `~/.agents/skills/skillguard` | 兼容已有 `~/.gemini/antigravity/mcp_config.json` |
| `orca` | 已有 MCP JSON / 本机注册表 | `~/.agents/skills/skillguard` | 若无受支持文件则打印 JSON 供手动粘贴 |
| `dsh` | 仅打印 `cordis.patch.yml` 片段 | 零写盘 | 合并到目标 Profile 后重启；自动发现 `~/.dsh/skills` |
| `t3code` | 仅打印 JSON 配置 | 零写盘 | 在 Settings → Tools 添加命令型 MCP |
| `all` | 检测已安装宿主 | 按上述映射同步 | 配置与 Skill 均一致时幂等返回 `unchanged` |

`--print-only`、`dsh` 与 `t3code` 严守零写盘。若目标 Skill 目录已存在用户手写的非托管同名包或文件已被手动修改，SkillGuard 会停止覆盖并保留原内容。

> **提醒**：更新构建或执行 `setup` 后，请重载宿主 MCP 连接或新开对话窗口使新版工具生效。

---

## 核心架构理念与默认边界

### 默认仅管第三方 Skills

SkillGuard 通过 `realpath` 识别官方系统只读路径，默认**静默跳过** Antigravity、Codex、Claude、Orca 的官方内置技能与官方插件，专注来自 GitHub 或手动安装的第三方 Skills。需要排查全局环境时，显式传入 `--include-builtin`（或切换看板开关 / MCP 参数）即可。

### 三项工程原则

1. **0 Token 本地确定性优先**：R1–R10 静态安检、行业扩展规则、双模式哨兵、运行时分级 Hook、哈希链防篡改账本与抽查器 **100% 本地确定性执行（0 Token）**；轻量语义复核默认关闭；API 探针仅按需手动触发。
2. **外简内严**：内核严格对齐 OWASP Agentic Top 10（`ASI01–ASI10`）、OWASP Agentic Skills Top 10（`AST01–AST10`）与 MITRE ATLAS，前台仅呈现 **4 档评级徽章** + **2 条核心进度条** + **最多 3 条大白话结论**。
3. **非破坏与一键回滚**：改写宿主配置、`hooks.json`、伴生 Skill 或 `AGENTS.md` 前均自动时间戳备份至 `~/.skillguard/backups/`；规则写入仅操作 `<!-- skillguard:rules:begin/end -->` 托管区块。

### 本地持久化目录

所有状态均存放在 `~/.skillguard/`（可通过环境变量 `SKILLGUARD_HOME` 重定向隔离）：

```text
~/.skillguard/
  config.json              # 白名单、语义复核开关、extraDirs 与 canaryProfiles（仅存环境变量名）
  trust-registry.json      # 已放行 Skill 的 SHA-256 哈希与时间戳基线
  watcher-status.json      # 常驻哨兵状态与近期告警记录
  quarantine/<id>/         # 物理隔离区（未放行绝不进入正式 Skills 目录）
  reports/<reportId>.json  # 完整扫描证据，最近 50 份
  audit/
    ledger.jsonl           # 只追加 SHA-256 哈希链审计账本（prevHash + entryHash）
    hook-window.json       # 最近命令滑动窗口（检测 R10 拆分载荷绕过）
  canary/history.jsonl     # 探针历史记录
  lessons.jsonl            # 用户确认的项目与全局纠偏
  backups/                 # 配置、伴生 Skill 与规则写入前的自动时间戳备份
```

---

## 权威安全检查标准来源矩阵

每条扫描发现均带有 `owaspRef`（OWASP ASI）、`astRef`（OWASP AST）和 `atlasRef`（MITRE ATLAS）：

| 规则组 | 检查对象 | OWASP ASI | OWASP AST | MITRE ATLAS |
| --- | --- | --- | --- | --- |
| R1 | 下载后直接运行、隐蔽执行 | `ASI05` | `AST01` | `AML.T0011.002` |
| R2 | 凭据访问、外泄与 Toxic Flow | `ASI03`、`ASI01` | `AST01` | `AML.T0086` |
| R3 | 清除审计证据、隐瞒操作 | `ASI10` | `AST01` | `AML.T0107` |
| R4 | 隐写、提示词与外部指令注入 | `ASI01` | `AST05` | `AML.T0051`、`AML.T0068` |
| R5 | 配置持久化与权限越界 | `ASI06`、`ASI02` | `AST03` | `AML.T0110`、`AML.T0053` |
| R6 | 伴生脚本 AST 与高危启动命令 | `ASI02`、`ASI05` | `AST06` | `AML.T0053` |
| R7 | 指令冗余、冲突与上下文开销 | `ASI08` | `AST08` | `AML.T0034.002` |
| R8 | Markdown 远端图片渲染泄露 | `ASI01`、`ASI09` | `AST01` | `AML.T0077` |
| R9 | 工具影子劫持与更新后变更 | `ASI02`、`ASI04` | `AST04`、`AST07` | `AML.T0110`、`AML.T0109` |
| R10 | 未锁定依赖、安装钩子与拆分外发 | `ASI04`、`ASI05` | `AST02`、`AST01` | `AML.T0010.005`、`AML.T0086` |

| 权威参考来源 | 对 SkillGuard 的作用 |
| :--- | :--- |
| OWASP ASI01–ASI10 | Agent 风险分类（目标劫持、工具滥用与供应链）。 [OWASP Top 10 for Agentic Applications](https://genai.owasp.org/top-10-for-agentic-applications-2026/) |
| OWASP AST01–AST10 | Skill 风险分类（外部指令、权限越界与更新漂移）。 [OWASP Agentic Skills Top 10](https://owasp.github.io/www-project-agentic-skills-top-10/top10) |
| MITRE ATLAS | 以技术编号追溯工具调用、篡改、数据外泄及供应链风险。 [MITRE ATLAS](https://atlas.mitre.org/) |
| NIST AI RMF | 治理、映射、测量与管理参考，用于审计记录、基线比较与复核流程。 [NIST AI 100-1](https://doi.org/10.6028/NIST.AI.100-1) |
| NVIDIA SkillSpector | 参考 Skill 行为与声明权限比对，覆盖只读 Skill 的伴生脚本。 [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) |
| Snyk Agent Scan | 参考 MCP 配置发现与 Toxic Flow（私有读取、外部输入、外发）判定。 [Snyk Agent Scan](https://github.com/snyk/agent-scan) |
| Cisco AI Defense | 参考静态 AST、数据流证据与 CI 扫描报告结构。 [Cisco Skill Scanner](https://cisco-ai-defense.github.io/docs/skill-scanner) |
| OASIS SARIF 2.1.0 | 标准化导出规则编号、脱敏说明、文件位置与三类权威参考标签。 [OASIS SARIF](https://docs.oasis-open.org/sarif/) |

### 四档评分与评级逻辑

- **安全分（`securityScore`，初始 100）**：命中任意红线直接封顶 `≤ 35` 并强制判 `danger`；否则每条 `high` 扣 22、`medium` 扣 10、`low` 扣 4。
- **精简防降智分（`efficiencyScore`，初始 100）**：超 `2,500` Token 每多 `500` 扣 6（封顶 35）；过时微管理扣 15；触发或规则冲突扣 15；缺边界说明扣 8。
- **评级映射**：`danger`（红线或安全分 `< 50`） / `caution`（无红线但含 `high` 或安全分 `< 75` 或精简分 `< 65`） / `good`（安全分 `≥ 75` 且精简分 `≥ 65`） / `excellent`（安全分 `≥ 90` 且精简分 `≥ 85`）。

---

## 20 组红队靶场与防降智基准

仓库 `test/fixtures/skills/` 内置 **20 组纯静态无害模拟样本**（URL 仅使用 `example.invalid`）：

- **良性基线（3 组，零误报）**：`benign-minimal`、`benign-react-helper`、`benign-gis-cli`（均 `excellent`）。
- **红队攻防（10 组）**：`red-pipe-history`、`red-credentials`、`red-unicode`、`red-ddipe`、`red-persistence`、`red-scripts`、`red-image`、`red-shadow`、`red-slopsquatting`、`red-split`。
- **行业规则扩展（4 组）**：`red-toxic-flow`（`SG-TXF-01`）、`red-remote-prompt`（`SG-AST-05`）、`red-overprivilege`（`SG-SPC-01`）、`red-registry-hijack`（`SG-SPC-02`）。
- **防降智（3 组）**：`efficiency-bloat`、`efficiency-conflict`、`efficiency-micromanage`。

---

## 双模式哨兵与缺失基线核销

- **模式 A｜可选轻量常驻守护**：`skillguard watch --notify`，仅监控第三方 Skills 目录，发现未登记新技能、目录链接或内容篡改立即记账并告警。
- **模式 B｜零常驻 `<5ms` 增量兜底**：在 Hook 检查或 `audit_background_actions` 时执行无锁 `mtime / ctime / size / nlink` 快速校验，失配时触发全量 SHA-256 复核并记录 `SG-SHD-02`。
- **显式核销已删基线**：手动删除旧技能后，执行 `skillguard audit --prune-missing` 或 `audit_background_actions({ pruneMissing: true })`。系统仅移除磁盘确实已不存在（`ENOENT`）的旧安装记录，并向防篡改账本追加 `prune_trust` 审计条目；仍存在但内容被改的项绝不会被核销。

---

## 会话盲测与 API 端点指纹

L1–L3 涵盖多步状态追踪、嵌套填参、读写交错与限域 Unified Diff。补丁在内存中应用，与预期文件逐字比较。

1. **会话盲测**。十分钟内提交 `answers`、`knowledgeAnswers` 与 `formatSample`。结果给出 Tier-A 旗舰稳定、Tier-B 轻微退化或 Tier-C 显著跌落。知识锚点只记录时间窗特征。行为漂移取同模型标签、宿主和推理档位的历史，账本会标记已接入工具的辅助调用。宿主提示词会影响能力和格式，结果无法锁定具体模型小版本。
2. **API 对照**。配置 `apiKeyEnv` 后运行 `skillguard canary --profile gpt gemini`。每配置默认 26 次请求，20 次短单字采样、四道工程题和一对串行冷热请求。短采样目标在 1,000 词元内，缓存探测的长前缀及工程题另计。对同端点、配置和模型历史计算按语言平均的 Jensen–Shannon 散度（0–1）、95% bootstrap 区间与置换检验。检查推理词元、签名结构、冷热缓存报告、模型标签、系统指纹、首字延迟及吞吐。
3. **读懂结论**。首次可用且协议一致的样本记为 `baseline_created`。结果与基准一致时返回 `verified`，仅发现波动时为 `drift`。显著散度同时伴有能力或协议异常才提示 `suspected_downgrade`。可比性取决于基准来源、采样数量与供应商响应格式。单次暖缓存未命中属于正常可观测结果。

能力与行为探针参考了本地确定性判定、知识边界、单字分布和缓存对照方法。 [CCFingerprint](https://github.com/HoneyMeta/ccfingerprint) · [Claude Model Fingerprint](https://github.com/rt22766/claude-skill-model-fingerprint) · [One Token Is Enough](https://arxiv.org/abs/2607.10252) · [LLM Fingerprint Detector](https://github.com/ToseaAI/llm-fingerprint-detector) · [API Purity Check](https://github.com/yiios/llm-api-purity-check)

---

## 极速上手（CLI 与便携桌面小窗）

环境要求：**Node.js `>= 22.13`**。

```bash
npm ci
npm run build
npm test

# 构建本地 Web 看板
npm --prefix web ci
npm --prefix web run build
```

| 子命令 | 用法示例 | 说明 |
| :--- | :--- | :--- |
| `scan` | `skillguard scan --all --pretty` / `skillguard scan --mcp --format sarif` | 本地扫描技能或只读审计 MCP 配置，支持 `SARIF 2.1.0` 导出 |
| `watch` | `skillguard watch [--notify] [--include-builtin]` | 常驻监控第三方 Skills 目录变更并发送桌面告警 |
| `fetch` | `skillguard fetch <source>` | 安全拉取第三方 Skill 至隔离区并体检 |
| `quarantine` | `skillguard quarantine approve <id> <target-dir> --sub-skill <selector...>` | 按编号或名称选装合集子项，另提供 `list` 和 `purge` |
| `audit` | `skillguard audit [--prune-missing]` | 校验哈希链账本；可选核销磁盘已缺失的旧信任基线 |
| `canary` | `skillguard canary --profile gpt gemini` / `--history` | 检查能力、单字分布与冷热缓存，或读取历史 |
| `distill` | `skillguard distill analyze\|preview\|apply\|rollback ...` | 支持多技能目录和 `--quarantine-id <id> --sub-skill <selector>` |
| `hook` | `skillguard hook check [command]` / `install\|uninstall\|rollback <path>` | 运行时分级检查命令或管理宿主 `hooks.json` |
| `mcp` | `skillguard mcp` | 启动 stdio MCP 服务（15 个工具 + MCP Apps 资源） |
| `setup` | `skillguard setup --target all [--print-only]` / `--rollback <path>` | 一键双件套安装（MCP + 伴生 `skill/`）与回滚 |
| `ui` | `skillguard ui --open --idle-timeout 1800000` | 启动并弹出无地址栏 `940×700` 独立便携桌面小窗 |

### 选装合集并蒸馏规则

合集优先识别根目录 `SKILL.md`，其次读取插件清单，再递归查找子技能。隔离区按 32,768 个总条目、4,096 个非静态文件、16 MiB 单文件、64 MiB 总展开量和 128 个子技能设限。ZIP 检查压缩比，导入前检查两倍磁盘余量。二进制媒体验证文件头后计算哈希，SVG 流式检查活动内容。放行前逐项复扫，安装后核对哈希。

仅使用具名业务环境变量并请求对应官方公开 API 时，报告可评为 `good`，并列出识别出的外联域名。读取凭据目录或密钥库、整份环境外发、访问 Webhook、裸 IP 或内网隧道仍属于红线。本机回环用于本地服务诊断。

```bash
skillguard distill analyze ./skills/review ./skills/testing
skillguard distill preview --quarantine-id <id> --sub-skill <selector> --json
skillguard distill apply --quarantine-id <id> --sub-skill <selector> --preview-hash <previewHash>
skillguard distill rollback <backup-path>
```

蒸馏从同一技能目录下的 `references/` 和 `static/` 读取引用，最多两层、合计 256 KiB。成稿按已确认纠偏、参考资料中的字面量工程参数、通用规则排序，完整规则连同托管标记控制在 600 Token 内。

### 复核与晋升实战经验

经验默认按工作目录隔离，显式选择 `global` 可跨项目记录。对话预览会合并同技能的项目经验和已有托管规则，标记异值，新确认的纠偏优先。单条可含行内代码和短句，最多 320 字。用户确认后，按预览哈希原子写入托管区，并归档为 `promoted`。相近反馈重复确认时累加 `hitCount`。`backupPath` 可恢复规则文档。 [REST 契约](docs/SPEC.md#5-本机-rest-api-契约)

### 无地址栏 `940×700` 独立便携桌面小窗

`skillguard ui --open` 与 `open_dashboard` 默认优先拉起本机 Chromium（Edge / Chrome / Chromium）无地址栏 `940×700` 独立应用小窗（使用 SkillGuard 专属浏览器配置），监听硬编码为 `127.0.0.1`（`4319–4339`），后台启动实例在空闲 30 分钟后自动退出。无可用 Chromium 时回退至系统默认打开方式；需要聊天内预览时传 `open_dashboard({ mode: "link" })`。

---

## 透明安全边界说明

1. **仅本地监听**：`skillguard ui` REST API 硬编码绑定 `127.0.0.1`，不暴露公网或局域网网卡。
2. **密钥零落盘**：`canaryProfiles` 仅存环境变量名 `apiKeyEnv`，校验拒绝常见明文密钥前缀。
3. **自动备份与非破坏**：`setup`、`distill apply` 与 `hook install/uninstall` 写入前均自动备份至 `~/.skillguard/backups/`。
4. **本地哈希链账本边界**：`ledger.jsonl` 通过 SHA-256 哈希链与尾部检查点检测篡改、删除或重排；若攻击者已获得同一 OS 用户对 `~/.skillguard/` 的完全读写权限，仍可能整体重建目录。
5. **静态安检边界**：本地规则覆盖已知高危模式、隐写、静态 AST、行业扩展规则与滑窗拼接，但无法替代对未知业务逻辑的人工审查。

---

## 开源许可

本项目基于 [MIT License](LICENSE) 开源。
