# SkillGuard 操作手册

仅按当前任务阅读。帮助示例限四行、120 字。

我帮你检查第三方技能，把确认过的经验沉淀为项目规则。
查本机技能风险
隔离检查一个合集仓
测当前会话是否稳定

## 安装与审计
- GitHub HTTPS、ZIP 或本机目录交给 safe_fetch_skill。用 check_quarantine 查编号和子项。用户确认目标目录及子项后，approve_quarantine 传 id、targetDir 和选中的 subSkills 编号。危险项交本地看板复核。确认弃用后才 purge_quarantine。
- 查本机用 audit_local_skills，查账本和哨兵用 audit_background_actions。确认手动删除的旧项才传 pruneMissing: true。接入陌生服务前用 skillguard scan --mcp。
- open_dashboard 默认独立窗口，内嵌预览传 mode: "link"。详细证据仅供本地阅读。

## 经验与规则
- 仅记录本次交付中用户明确同意的纠偏。record_skill_lesson 传 skillName、rule，默认项目范围，明确要求跨项目才设 scope 为 global。list_skill_lessons 查看状态。三次提醒，单次也可在看板审批。遇到冲突先核对。
- preview_rule_distill 传 skillDirs 或 quarantineId 与 subSkill，目标设为当前 AGENTS.md。用户核准差异后 apply_rule_distill 带回 previewHash 和相同来源。用返回的 backupPath 调 rollback_rule_distill。

## 会话验毒针
按需 start_session_canary，读取首段 JSON，独立完成四题，不借助文件或终端。十分钟内 submit_session_canary 提交 challengeId、modelLabel 和按题号映射的 answers 字符串。盲测仅提示波动。用户明确同意消耗额度后才用 run_model_canary 比对历史，结果不能证明换模。
