状态：PASS
实测：
1. 构建与测试：tsc/build 0报错；npm test 61/61通过（16组靶场21.8ms，零漏报零误报）。
2. 本机136个Skills只读扫描：耗时1.19s（<2s），tokenCost=0；推荐27/可用5/谨慎91/危险13。
3. 误报校准：agy-customizations/run-workflow/figma-*全无danger；剩余13个danger均系curl管道、未锁包、隐写字符或脚本exec等真实特征。
4. 路径卫生：src/web/test/skill零个人路径与密钥。
