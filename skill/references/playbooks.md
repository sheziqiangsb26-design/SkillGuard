# SkillGuard 操作手册

按当前任务查阅。对话用简短结论，详细证据保留在本机。

## 安装与审计
- HTTPS Git、ZIP 或本机目录交给 safe_fetch_skill。check_quarantine 用于查询隔离 UUID 与子项。确认安装目标和子项后，再用 approve_quarantine 提交对应编号。确认弃用后才用 purge_quarantine。
- 用 audit_local_skills 查本机，按需传 reportId 和 skillName 复查已有报告。用 audit_background_actions 查账本与哨兵。确认路径在磁盘已缺失时才传 pruneMissing: true。
- 用 skillguard scan --mcp 审计陌生服务配置。
- 用户明确要求打开看板时才调用 open_dashboard。默认打开独立小窗，mode: "link" 返回本机链接。

## 经验与规则
- 路径一（私人定制蒸馏）：“把我在上面和这个 Skill 改出来的私人定制/偏好蒸馏出来” → 提炼真实纠偏与偏好为 draftRules，配对应 skillName 调 preview_rule_distill（自动合并本机同名非红线源 Skill 的核心规则，置顶“用户确认的纠偏”）。
- 路径二（多技能合并蒸馏）：“把 A + B 两个 Skill 合并蒸馏给我看” → 传 skillDirs（或 quarantineId 与 subSkill）调 preview_rule_distill，在对话返回完整可读 Markdown 与可点开的本地 `.md` 预览文件链接。
- 中文审阅 → 英文落盘：当中文用户蒸馏英文技能时，预览阶段在同一条回复内直接提供精简中文审阅对照版、本地 `.md` 预览链接与英文原版 `previewHash`（避免二次追问翻译）；用户确认落盘时，默认采用精炼英文版（高遵循度且省 Token，除非用户显式要求中文）。
- 用户确认满意后，用相同参数和 previewHash 调 apply_rule_distill（支持显式指定目标规则文件，仅限工作区白名单），自动备份、复扫落盘并归档。backupPath 可交给 rollback_rule_distill。
- 明确要求单独记经验时可用 record_skill_lesson。项目范围为默认值。

## 模型探针
用 start_session_canary 读取完整 JSON。独立作答，十分钟内用 submit_session_canary 提交 answers、knowledgeAnswers 与 formatSample。填写已知的 host 和 reasoningEffort，便于比较同宿主同档位历史。报告说明能力档位、行为漂移和知识锚点。run_model_canary 需用户同意使用模型额度，默认采样 20 次并测冷热缓存。结论是比对信号，具体小版本仍无法确认。
