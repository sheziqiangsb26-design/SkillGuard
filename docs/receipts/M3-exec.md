状态：M3 第 1 轮修复完成
变更：hook-guard、malware、api-contract、runtime.test
实测：npx tsc --noEmit 通过，npm test 50/50，构建通过，良性 3 组零误报
风险：待 APEX 复审
