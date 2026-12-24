状态：PASS（未提交）。
变更：重构双层 skill（主文件362 Token，自扫excellent且0命中）；升级setup.ts双件套安装/防覆盖/统一回滚；接入quarantineId免装蒸馏（拒danger/红线）与pruneMissing核销（已修锁重入）；全仓及README统一1.0.0（保留SARIF 2.1.0）；补v10-release.test.ts。
验证：tsc、build、web typecheck/build零报错，npm test 101/101通过。
风险：无。
