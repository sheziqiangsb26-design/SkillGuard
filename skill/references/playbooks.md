# SkillGuard 操作手册

按当前任务查阅。对话用简短结论，详细证据保留在本机。

## 安装与审计
- HTTPS Git、ZIP 或本机目录交给 safe_fetch_skill。check_quarantine 用于查询隔离 UUID 与子项。确认安装目标和子项后，再用 approve_quarantine 提交对应编号。确认弃用后才用 purge_quarantine。
- 用 audit_local_skills 查本机，按需传 reportId 和 skillName 复查已有报告。用 audit_background_actions 查账本与哨兵。确认路径在磁盘已缺失时才传 pruneMissing: true。
- 用 skillguard scan --mcp 审计陌生服务配置。
- 用户明确要求打开看板时才调用 open_dashboard。默认打开独立小窗，mode: "link" 返回本机链接。

## 经验与规则
- 用户提出蒸馏时，从当前对话提炼真实纠偏和偏好。preview_rule_distill 可仅传 skillName 与 draftRules，在对话中展示托管区草案、差异和异值冲突。
- 用户确认后用相同参数和 previewHash 调 apply_rule_distill，备份、写入 AGENTS.md 并归档已确认的规则。单次确认即可。backupPath 可交给 rollback_rule_distill。
- 既有技能蒸馏也可传 skillDirs，或传 quarantineId 与 subSkill 选择非危险子项。明确要求单独记经验时可用 record_skill_lesson。项目范围为默认值。

## 模型探针
用 start_session_canary 读取完整 JSON。独立作答，十分钟内用 submit_session_canary 提交 answers、knowledgeAnswers 与 formatSample。填写已知的 host 和 reasoningEffort，便于比较同宿主同档位历史。报告说明能力档位、行为漂移和知识锚点。run_model_canary 需用户同意使用模型额度，默认采样 20 次并测冷热缓存。结论是比对信号，具体小版本仍无法确认。
