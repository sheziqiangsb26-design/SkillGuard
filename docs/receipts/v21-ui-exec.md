状态：完成（纯 UI 精修，未改动后端/API/测试，未 commit）
变更文件：web/src/components/{Layout,Primitives,StatusBadge,SkillDetailDrawer}.tsx；web/src/views/{Overview,Quarantine,Audit,Canary,Distill}View.tsx；web/src/App.tsx
实测结果：typecheck 与 build 均 0 报错；旧移动导航/216px 侧栏残留 0 处
关键调整：1) 移除 <640px 顶部移动栏，重塑为 max-w 920px 居中便携窗（宽屏 180px 侧栏，≤880px 收窄为 56px 纯图标条+tooltip）；2) 精修多选蒸馏清单、sticky 底栏、4 格探针指纹徽标与双层 OWASP/AST10/ATLAS 标签；3) 全站保持零 AI 解释型小字。
风险/遗留：无，待浏览器实拍核验 1280×800 与 760×800。
