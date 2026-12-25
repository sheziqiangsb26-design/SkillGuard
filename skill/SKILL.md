---
name: skillguard
description: 本机技能体检、第三方技能安检、对话纠偏蒸馏与模型探针。
---

## 何时使用
- “查本机技能” → audit_local_skills，给一句结论和 reportId。
- “安检这个技能或链接” → safe_fetch_skill，先隔离，安装另行确认。
- “把刚才的改法或偏好写入 AGENTS.md” → 提炼 draftRules 和 skillName，用 preview_rule_distill 在对话展示 Markdown。用户确认后用 apply_rule_distill 写入并归档。
- “测当前模型真身或有无降智” → start_session_canary，独立答题后提交。API 探针仅按需运行。

## 退出条件
日常交付无需主动询问记录经验。仅在用户明确要求打开看板时调用 open_dashboard。细节见 references/playbooks.md。
