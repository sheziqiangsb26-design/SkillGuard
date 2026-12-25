---
name: skillguard
description: 本机技能体检、第三方技能安检、对话纠偏蒸馏与模型探针。
---

## 何时使用
- “查本机技能” → audit_local_skills，给一句结论和 reportId。
- “安检这个技能或链接” → safe_fetch_skill，先隔离，安装另行确认。
- “把刚才改出来的私人定制或偏好蒸馏出来” → 提炼 draftRules 与 skillName，调 preview_rule_distill 直出 Markdown 与可点击 `.md` 预览链接；用户满意后再调 apply_rule_distill 落盘。
- “把 A + B 两个 Skill 合并蒸馏给我看” → 传 skillDirs 调 preview_rule_distill；中文用户蒸馏英文技能时同回合附中文审阅对照与 `.md` 链接并保留英文 previewHash，确认后默认落盘英文版（指定中文除外）。
- “测当前模型真身或有无降智” → start_session_canary，独立答题后提交。API 探针仅按需运行。

## 退出条件
日常交付无需主动询问记录经验。仅在用户明确要求打开看板时调用 open_dashboard。细节见 references/playbooks.md。
