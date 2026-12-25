状态：已修复 `bundle.ts` 两类跨子树误杀（未提交，未改动扫描红线规则）。
变更：`src/quarantine/bundle.ts`、`src/quarantine/manager.ts`（传入 `bundleRoot`）；`test/v10-redesign.test.ts` 已含对应正反例回归测试。
实测：`tsc --noEmit`、`npm run build`、`npm test` 120/120 通过（0 失败）。隔离 `SKILLGUARD_HOME` 实跑 `ppt-master-main.zip` 成功入隔离区（EXIT_CODE=0），临时目录已清理。
重要发现：该实包当前评级为 `danger`（`securityScore: 0`，`efficiencyScore: 92`），并非 `good`，且输出 45 个 `outboundDomains`；命中含 `scripts/tests/test_audit_r3_sources.py`、`scripts/tests/test_web_to_md_security.py` 的 `SG-EXF-02`/`SG-EXF-03` 红线及 `formula_parser.py`、`requirements.txt`、`backend_zhipu.py` 等告警，未越权放宽扫描红线。
