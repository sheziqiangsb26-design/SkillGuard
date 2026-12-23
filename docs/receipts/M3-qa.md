状态：PASS
实测：tsc 0报错；npm test 50/50通过（16组22.6ms，0误报）
复验：
1. 新增绕过回归（PS编码前缀、路径折叠、分步暂存、阻断不污染滑窗）全通过；
2. api-contract.ts中canaryHistory响应已确认为z.array(canarySchema)；
3. 全仓库src与test零个人路径硬编码。
缺陷：无。
