状态：PASS
变更文件：`web/src/views/DistillView.tsx`、`web/src/views/CanaryView.tsx`
实测：`npm.cmd --prefix web run typecheck` 与 `build` 均 0 报错（`dist` 产物 264.11 kB，1.74s）。
要点：规则页默认空选，直出正文、来源/分类/tok 与实时托管 Markdown 预览复制；探针页去除百分制主视觉，区分 Tier 档位卡与 API D_JS 散度进度条及四联核验行。
遗留：工作区含上一棒未提交改动，本棒未改后端或提交。
