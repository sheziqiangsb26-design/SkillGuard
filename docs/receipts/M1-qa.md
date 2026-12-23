状态：PASS
实测：npx tsc --noEmit 0报错；npm test 21/21通过
核查：
1. package.json、tsconfig.json及依赖对齐SPEC；
2. src/core/types.ts 100%对齐SPEC第4节；paths/config跨平台且支持SKILLGUARD_HOME隔离；
3. 16组靶场（3良性+10红队+3防降智）全静态无害，URL仅用example.invalid；
4. 未越界写M2/M3，src/test零个人路径硬编码。
缺陷：无（仅在Windows实测）。
