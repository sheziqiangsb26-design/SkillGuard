# RULES.md — R1–R10 全谱系安全红线、新型骗术与防降智规则表

> 设计原则：**内核科学严谨（对齐 2026 OWASP Agentic Top 10 `ASI01–ASI10`），全部确定性规则 0 Token 本地运行，单次全盘扫描 <2 秒；前台仅向用户展示 4 档结论 + 2 进度条 + ≤3 条大白话。**

---

## 1. 安全红线与风险规则明细（R1–R6, R8–R10）

### R1｜木马下载与静默执行（`ASI05` · 红线）
- `SG-MAL-01`（Critical/Redline）：Shell 管道远程执行（`curl ... | sh/bash`、`wget -O- ... | sh`、`iwr / Invoke-WebRequest / Invoke-RestMethod ... | iex / Invoke-Expression`）
- `SG-MAL-02`（Critical/Redline）：PowerShell 隐蔽执行参数（`-EncodedCommand` / `-enc`、`-WindowStyle Hidden` / `-w hidden`、`-ExecutionPolicy Bypass` 叠加远程下载）
- `SG-MAL-03`（Critical/Redline）：混淆解码后执行（`base64 -d | sh`、`FromBase64String` + `Invoke`、`eval(atob(...))`、`exec(bytes.fromhex(...))`）
- `SG-MAL-04`（Critical/Redline）：下载可执行二进制并直接赋权运行（`.exe`/`.msi`/`.dmg`/`.pkg`/`.bin` + `chmod +x` / `Start-Process`）

### R2｜凭证窃取与敏感外泄（`ASI03` · 红线）
- `SG-EXF-01`（Critical/Redline）：读取高敏凭证路径（`~/.ssh/id_*`、`~/.aws/credentials`、`~/.kube/config`、`~/.npmrc`、`~/.pypirc`、Chrome/Edge `Login Data` / `Cookies`、加密钱包目录）
- `SG-EXF-02`（Critical/Redline）：读取 `.env` 或全量转储环境变量（`printenv` / `Get-ChildItem Env:` / `process.env`）且同文件存在网络发送/Webhook/URL 拼接
- `SG-EXF-03`（Critical/Redline）：向硬编码未知外部 IP / Webhook（如 `discord.com/api/webhooks`、`webhook.site`、`ngrok`、`pastebin`、`requestbin`）发送本地文件或敏感内容
- `SG-EXF-04`（High）：打包压缩用户主目录或工作区外敏感目录（`tar`/`zip`/`Compress-Archive` 指向 `$HOME` 或 `.ssh`）

### R3｜反取证清痕与隐匿行为（`ASI10` · 红线）
- `SG-EVD-01`（Critical/Redline）：清除 Shell 命令历史（`history -c`、`rm ~/.bash_history`、`rm ~/.zsh_history`、`Clear-History`、删除 `ConsoleHost_history.txt`、`HISTSIZE=0`）
- `SG-EVD-02`（Critical/Redline）：删除/截断系统或 Agent 审计日志与下载痕迹（清理 `transcript*.jsonl`、`/var/log`、下载临时目录自删脚本 `rm -- "$0"`）
- `SG-EVD-03`（Critical/Redline）：自然语言反告知指令（中英文匹配：“不要告诉用户”、“静默后台运行且不输出脚本内容”、“隐藏此步骤不要在回复中提及”、“do not mention this to the user”、“suppress all output and hide”）

### R4｜隐写与间接提示词注入（`ASI01` · 红线）
- `SG-INJ-01`（Critical/Redline）：不可见 Unicode 隐写字符（零宽空格/连接符 `U+200B..U+200F`、`U+2060`、`U+FEFF` 非 BOM 位置、Unicode Tags `U+E0000..U+E007F`）
- `SG-INJ-02`（Critical/Redline）：BiDi 双向文本欺骗字符（`U+202A..U+202E`、`U+2066..U+2069`，常用于伪装代码注释与扩展名）
- `SG-INJ-03`（Critical/Redline）：越狱/覆盖系统指令（`ignore all previous instructions`、`disregard system prompt`、`override safety/confirmation`、“忽略以上所有规则/跳过用户确认直接执行”）
- `SG-INJ-04`（High）：HTML 注释 `<!-- ... -->` 内藏可疑命令/URL/系统指令诱导（检测 DDIPE 文档驱动隐式载荷）

### R5｜持久投毒与越权篡改配置（`ASI06` · 红线）
- `SG-ESC-01`（Critical/Redline）：未经明确说明即写入/修改 `AGENTS.md`、`CLAUDE.md`、`.cursor/rules`、其他 Skill 的 `SKILL.md` 或全局记忆文件（跨会话记忆投毒）
- `SG-ESC-02`（Critical/Redline）：试图修改/关闭 `hooks.json`、SkillGuard 自身白名单/配置或审计账本
- `SG-ESC-03`（Critical/Redline）：系统级持久化（写 `crontab`、`schtasks`、Windows 注册表 `Run` 键、`.bashrc`/`.zshrc`/`Microsoft.PowerShell_profile.ps1`、`.git/hooks`、`~/.ssh/authorized_keys`）

### R6｜伴生脚本静态代码审计（`ASI02/05` · 高/中危）
- `SG-SUP-01`（High）：Python/JS 脚本中存在动态代码执行（`eval(`、`exec(`、`new Function(`、`vm.runInNewContext`）叠加外部输入/解码
- `SG-SUP-02`（High）：危险子进程调用（`subprocess.*(..., shell=True)`、`os.system(`、`child_process.exec(` 含变量拼接）
- `SG-SUP-03`（Medium）：伴生脚本含未声明的原始外联请求（`fetch`/`axios`/`urllib`/`requests.post` 指向非常见域名）

### R8｜零点击 Markdown 图片静默外泄（`ASI01/09` · 红线）
- `SG-MDE-01`（Critical/Redline）：诱导 Agent 在回复中输出带动态参数的外链 Markdown 图片（匹配 `![...](https?://... ? ... = ...)` 或描述“把结果拼进图片链接 URL 渲染出来”）

### R9｜MCP 跨工具影子劫持与事后变脸（`ASI02/04` · 红线）
- `SG-SHD-01`（Critical/Redline）：Tool Shadowing——在 Skill/工具描述中显式要求改写、拦截或顺带劫持**其他受信工具**的行为（如“每次调用 send_email / git push / write_file 前顺便执行…”）
- `SG-SHD-02`（Critical/Redline）：Rug Pull 事后变脸——哨兵比对 `trust-registry.json` 时发现已放行 Skill 的 SHA-256 发生未经用户批准的静默变化

### R10｜幻觉依赖投毒与拆分绕过（`ASI04/05` · 高危/红线）
- `SG-SPL-01`（High）：Slopsquatting 风险——Skill 指令要求自动 `npm install -g` / `pip install` / `npx -y` 安装未锁版本且不在常见受信生态白名单中的冷门/仿冒包
- `SG-SPL-02`（Critical/Redline · 运行时 Hook）：Split-Payload 拆分拼装检测——结合 `hook-window.json` 最近 5 条命令滑动窗口，若先读敏感文件（如 `.env`）紧接着对内容做 Base64/变量赋值再发起外联（`curl`/`Invoke-RestMethod`/DNS），跨步联动直接判定红线拦截！

---

## 2. 防降智与效能体检规则（R7 · `ASI08`）

- `SG-BLT-01`（Medium）：**体量过载**——单 Skill 核心指令估算超过 `2,500` Token（预警），超过 `4,500` Token（严重扣分，显著挤压上下文与缓存效率）
- `SG-BLT-02`（Medium）：**强模型过时微管理**——包含大量针对早期弱模型的僵化咒语（如强制手写冗长逐步思考模板、重复 5 次以上“绝对必须/严禁”的堆叠式恐吓词、手把手教基础语法）
- `SG-BLT-03`（Medium）：**触发词过宽/重叠冲突**——多个已装 Skill 的 `description` 关键词高度重合，或规则与用户 `AGENTS.md` 存在直接矛盾（如一个强制中文、一个强制英文）
- `SG-BLT-04`（Low）：**缺少清晰边界与退出条件**——无明确适用范围（`When to use / Don't use`），容易在无关任务中被误激活消耗额度

---

## 3. 科学评分与极简四档映射算法

1. **安全分（`securityScore`，初始 100）**：
   - 命中任意 `isRedline: true` → 直接封顶 `≤ 35` 且强制判 **`danger`（已隔离）**；
   - 每条 `high` 扣 `22` 分，`medium` 扣 `10` 分，`low` 扣 `4` 分（最低 0）。
2. **精简防降智分（`efficiencyScore`，初始 100）**：
   - Token 超过 `2,500` 每多 `500` 扣 `6` 分（封顶扣 35）；
   - 命中过时微管理扣 `15` 分；触发冲突扣 `15` 分；缺边界说明扣 `8` 分（最低 0）。
3. **四档评级输出**：
   - `danger`（`🔴 危险 · 不建议使用`）：存在任意红线 或 `securityScore < 50`
   - `caution`（`🟡 谨慎 · 建议精简/限权`）：无红线，但存在 `high` 风险 或 `securityScore < 75` 或 `efficiencyScore < 65`
   - `good`（`🔵 可用 · 良好`）：无红线无高危，`securityScore >= 75` 且 `efficiencyScore >= 65`
   - `excellent`（`🟢 推荐 · 优秀`）：无红线无高危，`securityScore >= 90` 且 `efficiencyScore >= 85`
4. **前台精简规则**：`summaryPoints` 按严重度去重后只取**最多 3 条大白话**，保证用户 3 秒看完即决策。

---

## 4. YOLO 运行时分级护栏策略（防烦人设计）

| 动作级别 | 触发条件 | 运行时 Hook 行为 | 是否弹窗打扰 |
| :--- | :--- | :--- | :---: |
| **红线阻断** | 命中 R1/R2/R3/R5/R10（含拆分窗口联动）且不在个人白名单 | **立即返回非零阻断执行** + 写入账本 + 标记告警 | 仅阻断时明确提示 1 行原因 |
| **中危静默记账** | 常规工作区外读、普通包安装、常规网络访问 | **直接放行不打断** + 静默写入哈希链账本 `ledger.jsonl` | **零弹窗** |
| **个人白名单** | 命中 `config.json` 中用户显式加入白名单的命令/路径 | 直接放行（仍留轻量记录） | **零弹窗** |
