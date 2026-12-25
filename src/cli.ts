#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, InvalidArgumentError, Option } from 'commander';
import { z } from 'zod';
import { watchdog } from './audit/watchdog.ts';
import { loadCanaryHistory, runCanary } from './canary/runner.ts';
import { distillCardSchema } from './core/api-contract.ts';
import { version } from './core/version.ts';
import { analyzeSkill, analyzeSkills } from './distill/extractor.ts';
import { analyzeDistillSources, applyDistill, applyDistillFromSources, previewDistill, previewDistillFromSources, rollbackDistill } from './distill/writer.ts';
import { approve, fetchToQuarantine, getQuarantinePayloadForDistill, listQuarantineItems, purge } from './quarantine/manager.ts';
import { guardCommand } from './runtime/hook-guard.ts';
import { pruneMissingTrustEntries, startWatchDaemon } from './runtime/watcher.ts';
import { installHook, rollbackHook, uninstallHook } from './runtime/hook-installer.ts';
import { dashboardUrl, openDashboardBrowser } from './runtime/dashboard.ts';
import { mcpReloadNotice, runSetup, setupTargets, type SetupOptions } from './runtime/setup.ts';
import { scanAllInstalledSkills, scanSkillDir } from './scanner/index.ts';
import { scanMcpConfigs } from './scanner/mcp-config.ts';
import { toSarif } from './scanner/sarif.ts';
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

function milliseconds(value: string) {
  const number = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(number) || number < 1 || number > 2 ** 31 - 1) {
    throw new InvalidArgumentError('空闲超时需要是有效的正整数毫秒值。');
  }
  return number;
}

interface DistillCliOptions {
  cards?: string;
  target?: string;
  quarantineId?: string;
  subSkill?: string;
  previewHash?: string;
  json?: boolean;
}

function distillInput(args: string[], { cards: cardsFile, target: requested, quarantineId, subSkill }: DistillCliOptions) {
  const dirs = [...args];
  if ((subSkill && !quarantineId) || (quarantineId && (dirs.length || cardsFile))) {
    throw new Error('请选择技能目录、规则卡片或隔离项。子技能仅适用于合集。');
  }
  if (!dirs.length && !cardsFile && !quarantineId) throw new Error('请指定至少一个 Skill 目录或 --quarantine-id。');
  const last = dirs.at(-1);
  const positionalTarget = !quarantineId && dirs.length > 1 && last !== undefined &&
    /(?:\.(?:md|markdown|mdx|txt|adoc|rst)$|(?:^|[\\/])README$)/i.test(last) &&
    !existsSync(join(last, 'SKILL.md'));
  const target = requested ?? (positionalTarget ? dirs.pop()! : './AGENTS.md');
  const cards = cardsFile ? z.array(distillCardSchema).parse(JSON.parse(readFileSync(cardsFile, 'utf8'))) : undefined;
  return { cards, target, sources: quarantineId ? { quarantineId, subSkill } : { skillDirs: dirs } };
}

export function createCli() {
  const cli = new Command()
    .name('skillguard')
    .description('本地 Agent Skill 安检、隔离与审核')
    .version(version);

  cli.command('scan [skill-dir]').description('扫描指定 Skill 或自动发现的本机 Skills')
    .option('--all', '扫描已发现的第三方 Skills')
    .option('--include-builtin', '包含官方内置技能')
    .option('--json', '输出 JSON（默认）')
    .option('--pretty', '输出分级摘要')
    .addOption(new Option('--format <format>', '输出格式').choices(['json', 'pretty', 'sarif']))
    .option('--mcp', '只读审计本机 MCP 配置')
    .option('--extra-dir <dirs...>', '补充本机 Skill 搜索根目录')
    .action((skillDir, options) => {
      if (options.mcp && (skillDir || options.all || options.includeBuiltin || options.extraDir)) {
        throw new Error('--mcp 单独选择 MCP 配置审计范围。');
      }
      const reports = options.mcp ? scanMcpConfigs() : skillDir && !options.all ? scanSkillDir(skillDir) :
        scanAllInstalledSkills({ extraDirs: options.extraDir, includeBuiltin: options.includeBuiltin });
      const format = options.format ?? (options.pretty && !options.json ? 'pretty' : 'json');
      const list = Array.isArray(reports) ? reports : [reports];
      if (format === 'sarif') return print(toSarif(list));
      if (format === 'json') return print(reports);
      for (const item of list) {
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
    .option('--force', '人工批准被判危险的单技能')
    .option('--sub-skill <selector...>', '选装合集子技能，接受编号或名称')
    .action((id, targetDir, options) => print(approve(id, targetDir, { force: options.force, subSkills: options.subSkill })));
  quarantine.command('purge <id>').description('删除指定隔离项').action(id => print(purge(id)));

  cli.command('audit').description('核验本地审计账本并查看异常')
    .option('--prune-missing', '核销磁盘上已不存在的旧信任基线')
    .action(options => {
      if (!options.pruneMissing) return print(watchdog());
      const pruned = pruneMissingTrustEntries();
      print({ ...watchdog(), pruned: pruned.pruned });
    });
  cli.command('canary').description('手动运行模型端点能力、缓存和单字指纹检测')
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
  distill.command('analyze [skill-dirs...]').description('分析一个或多个 Skill 的规则卡片')
    .option('--quarantine-id <id>', '从隔离区指定非危险项进行分析')
    .option('--sub-skill <selector>', '指定合集子技能编号或名称')
    .action((dirs: string[], options: DistillCliOptions) => {
      if (options.subSkill) return print(analyzeDistillSources({ ...options, ...(dirs.length ? { skillDirs: dirs } : {}) }));
      if (options.quarantineId) {
        if (dirs.length) throw new Error('请选择技能目录或隔离项。');
        return print(analyzeSkill(getQuarantinePayloadForDistill(options.quarantineId).payloadPath, { comparePeers: false }));
      }
      if (!dirs.length) throw new Error('请指定至少一个 Skill 目录或 --quarantine-id。');
      return print(dirs.length === 1 ? analyzeSkill(dirs[0]) : analyzeSkills(dirs));
    });
  distill.command('preview [skill-dirs...]').description('输出 Unified Diff 预览')
    .option('--target <path>', '目标文档，默认为当前目录的 AGENTS.md')
    .option('--cards <file>', '已选规则卡片的 JSON 文件')
    .option('--quarantine-id <id>', '从隔离区指定非危险项进行免装蒸馏预览')
    .option('--sub-skill <selector>', '指定合集子技能编号或名称')
    .option('--json', '返回差异和预览哈希')
    .action((dirs: string[], options: DistillCliOptions) => {
      const { cards, target, sources } = distillInput(dirs, options);
      const preview = cards ? previewDistill(cards, target) : previewDistillFromSources(sources, target);
      if (options.json) {
        const { diff, targetPath, estimatedTokens, previewHash } = preview;
        return print({ diff, targetPath, estimatedTokens, previewHash });
      }
      process.stdout.write(preview.diff);
    });
  distill.command('apply [skill-dirs...]').description('备份后应用规则')
    .option('--target <path>', '目标文档，默认为当前目录的 AGENTS.md')
    .option('--cards <file>', '已选规则卡片的 JSON 文件')
    .option('--quarantine-id <id>', '从隔离区指定非危险项进行免装蒸馏写入')
    .option('--sub-skill <selector>', '指定合集子技能编号或名称')
    .option('--preview-hash <hash>', '验证已确认的预览哈希')
    .action((dirs: string[], options: DistillCliOptions) => {
      const { cards, target, sources } = distillInput(dirs, options);
      print(cards ? applyDistill(cards, target, options.previewHash) :
        applyDistillFromSources(sources, target, { previewHash: options.previewHash }));
    });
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
  cli.command('setup').description('安装或打印宿主 MCP 配置')
    .addOption(new Option('--target <host>', '目标宿主').choices(setupTargets).default('all'))
    .option('--print-only', '仅输出配置片段')
    .option('--rollback <path>', '从 setup 备份回滚')
    .action((options: SetupOptions) => {
      const result = runSetup(options);
      print(result);
      if (!options.printOnly && Array.isArray(result) && result.some(row => row.status === 'configured')) {
        console.error(mcpReloadNotice);
      }
      if (Array.isArray(result) && result.some(row => row.status === 'blocked')) process.exitCode = 1;
    });
  cli.command('ui').description('启动本机看板和 REST API')
    .option('--port <port>', '监听端口', portNumber, API_PORT)
    .option('--open', '打开 940×700 独立看板小窗')
    .option('--idle-timeout <ms>', '空闲多久后退出（毫秒）', milliseconds)
    .action(async options => {
      const server = await startApiServer({ port: options.port, idleTimeoutMs: options.idleTimeout });
      const port = (server.address() as AddressInfo).port;
      console.log('http://' + API_HOST + ':' + port);
      if (options.open) openDashboardBrowser(dashboardUrl(port));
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
