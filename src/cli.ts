#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Command, InvalidArgumentError } from 'commander';
import { z } from 'zod';
import { watchdog } from './audit/watchdog.ts';
import { loadCanaryHistory, runCanary } from './canary/runner.ts';
import { distillCardSchema } from './core/api-contract.ts';
import { analyzeSkill } from './distill/extractor.ts';
import { applyDistill, previewDistill, rollbackDistill } from './distill/writer.ts';
import { approve, fetchToQuarantine, listQuarantineItems, purge } from './quarantine/manager.ts';
import { guardCommand } from './runtime/hook-guard.ts';
import { startWatchDaemon } from './runtime/watcher.ts';
import { installHook, rollbackHook, uninstallHook } from './runtime/hook-installer.ts';
import { scanAllInstalledSkills, scanSkillDir } from './scanner/index.ts';
import { API_HOST, API_PORT, startApiServer } from './server/api.ts';

function print(result: unknown) {
  console.log(JSON.stringify(result, null, 2));
}

function portNumber(value: string) {
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port > 65535) {
    throw new InvalidArgumentError('端口需要是 0 到 65535 的整数。');
  }
  return port;
}

function selectedCards(skillDir: string, cardsFile?: string) {
  return cardsFile ? z.array(distillCardSchema).parse(JSON.parse(readFileSync(cardsFile, 'utf8'))) :
    analyzeSkill(skillDir).filter(card => card.bucket === 'keep');
}

export function createCli() {
  const cli = new Command()
    .name('skillguard')
    .description('本地 Agent Skill 安检、隔离与审核')
    .version('0.1.0');

  cli.command('scan [skill-dir]').description('扫描指定 Skill 或自动发现的本机 Skills')
    .option('--all', '扫描已发现的第三方 Skills')
    .option('--include-builtin', '包含官方内置技能')
    .option('--json', '输出 JSON（默认）')
    .option('--pretty', '输出分级摘要')
    .option('--extra-dir <dirs...>', '补充本机 Skill 搜索根目录')
    .action((skillDir, options) => {
      const reports = skillDir && !options.all ? scanSkillDir(skillDir) :
        scanAllInstalledSkills({ extraDirs: options.extraDir, includeBuiltin: options.includeBuiltin });
      if (!options.pretty || options.json) return print(reports);
      for (const item of Array.isArray(reports) ? reports : [reports]) {
        console.log(item.rating, JSON.stringify(item.skillName), item.summaryPoints.join(' '));
      }
    });
  cli.command('watch').description('常驻监控第三方技能安装和内容变化')
    .option('--include-builtin', '包含官方内置技能')
    .option('--notify', '尝试发送桌面通知')
    .action(options => {
      const watcher = startWatchDaemon(options);
      watcher.on('error', error => console.error('哨兵检查失败', error));
      watcher.once('ready', () => console.error('SkillGuard 哨兵运行中'));
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void watcher.close());
    });
  cli.command('fetch <source>').description('安全拉取到隔离区并扫描')
    .action(async source => print(await fetchToQuarantine(source)));

  const quarantine = cli.command('quarantine').description('管理隔离项');
  quarantine.command('list').description('列出隔离项').action(() => print(listQuarantineItems()));
  quarantine.command('approve <id> <target-dir>').description('批准安装指定隔离项')
    .option('--force', '明确批准安装被判危险的隔离项')
    .action((id, targetDir, options) => print(approve(id, targetDir, { force: options.force })));
  quarantine.command('purge <id>').description('删除指定隔离项').action(id => print(purge(id)));

  cli.command('audit').description('核验本地审计账本并查看异常').action(() => print(watchdog()));
  cli.command('canary').description('手动运行八题模型探针')
    .option('--profile <name...>', '依次测试一个或多个模型配置')
    .option('--model <model>', '模型名称')
    .option('--api-url <url>', 'OpenAI 兼容端点')
    .option('--history', '读取本地历史')
    .action(async options => {
      if (options.history) return print(loadCanaryHistory());
      if (!options.profile) return print(await runCanary({ modelLabel: options.model, apiUrl: options.apiUrl }));
      const results = [];
      for (const profile of options.profile) results.push(await runCanary({ profile }));
      print(results.length === 1 ? results[0] : results);
    });

  const distill = cli.command('distill').description('分析、预览、写入或回滚规则');
  distill.command('analyze <skill-dir>').description('分析规则卡片').action(dir => print(analyzeSkill(dir)));
  distill.command('preview <skill-dir> <target>').description('输出 Unified Diff 预览')
    .option('--cards <file>', '已选规则卡片的 JSON 文件')
    .action((dir, target, options) => {
      process.stdout.write(previewDistill(selectedCards(dir, options.cards), target).diff);
    });
  distill.command('apply <skill-dir> <target>').description('备份后应用规则')
    .option('--cards <file>', '已选规则卡片的 JSON 文件')
    .action((dir, target, options) => print(applyDistill(selectedCards(dir, options.cards), target)));
  distill.command('rollback <backup-path>').description('从备份回滚规则')
    .action(path => print(rollbackDistill(path)));

  const hook = cli.command('hook').description('检查命令或管理宿主 Hook');
  hook.command('check [command]').description('检查命令，省略参数时从标准输入读取文本')
    .action(command => {
      const input = command ?? readFileSync(0, 'utf8').trimEnd();
      if (!input.trim()) throw new Error('请提供需要检查的命令。');
      const result = guardCommand(input);
      print(result);
      process.exitCode = result.exitCode;
    });
  hook.command('install <hooks-json>').description('备份并安装 Hook').action(path => print(installHook(path)));
  hook.command('uninstall <hooks-json>').description('备份并卸载 Hook').action(path => print(uninstallHook(path)));
  hook.command('rollback <backup-path>').description('从备份回滚 Hook').action(path => print(rollbackHook(path)));

  cli.command('mcp').description('启动 stdio MCP 服务').action(async () => {
    const { startMcpServer } = await import('./mcp/server.ts');
    await startMcpServer();
  });
  cli.command('ui').description('启动本机看板和 REST API')
    .option('--port <port>', '监听端口', portNumber, API_PORT)
    .action(async options => {
      const server = await startApiServer({ port: options.port });
      console.log('http://' + API_HOST + ':' + (server.address() as AddressInfo).port);
    });
  return cli;
}

if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  createCli().parseAsync().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
