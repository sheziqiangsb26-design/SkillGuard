import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { jsonObject, jsonObjectRanges, jsonWithoutComments, tomlEntry, tomlList, tomlRows, tomlString } from '../core/config-text.ts';
import { mcpHostPaths } from '../core/mcp-hosts.ts';
import { getPaths, pathKey } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import { cliArgs } from './launcher.ts';

export const setupTargets = ['codex', 'claude', 'antigravity', 'orca', 'dsh', 't3code', 'all'] as const;
type Target = typeof setupTargets[number];
type Host = Exclude<Target, 'all'>;
export interface SetupOptions { target?: Target; printOnly?: boolean; rollback?: string; home?: string }

const launch = { command: process.execPath, args: cliArgs('mcp') };
const json = JSON.stringify({ mcpServers: { skillguard: launch } }, null, 2);
const begin = '# skillguard:mcp:begin';
const end = '# skillguard:mcp:end';
const toml = ['[mcp_servers.skillguard]', 'command = ' + JSON.stringify(launch.command),
  'args = ' + JSON.stringify(launch.args)].join('\n');
const yaml = ['- insert:', '    - id: mcp-skillguard', "      name: '@deepseek-ai/dsh-mcp-client'", '      config:',
  '        serverName: skillguard', '        transport: stdio', '        toolLoading: on-demand',
  '        command: ' + JSON.stringify(launch.command), '        args: ' + JSON.stringify(launch.args),
  '        cwd: !!js process.cwd()'].join('\n');
const maxConfigBytes = 1024 * 1024;

class SetupBlocked extends Error {}

function configureToml(text: string) {
  const rows = tomlRows(text);
  const starts = rows.filter(row => !row.code && row.comment === begin);
  const ends = rows.filter(row => !row.code && row.comment === end);
  if (starts.length !== ends.length || starts.length > 1 || (starts.length &&
    (starts[0].start >= ends[0].start || text.slice(ends[0].end).trim()))) {
    throw new SetupBlocked('Codex 托管区块须成对出现，且位于文件末尾。');
  }
  const existing = starts[0];
  if (existing) {
    const managed = rows.filter(row => row.code && row.start > existing.start && row.start < ends[0].start)
      .map(row => tomlEntry(row.code));
    const [table, command, args] = managed;
    if (managed.length !== 3 || !table.header || table.arrayTable || table.parts.join('.') !== 'mcp_servers.skillguard' ||
      command.header || command.parts.join('.') !== 'command' || tomlString(command.value!) === undefined ||
      args.header || args.parts.join('.') !== 'args' || !tomlList(args.value!)) {
      throw new SetupBlocked('Codex 托管区块已变更，请手动核对。');
    }
  }
  let table: string[] = [];
  for (const row of rows) {
    if (!row.code || (existing && row.start >= existing.start)) continue;
    const entry = tomlEntry(row.code);
    if (entry.header) table = entry.parts;
    const path = entry.header ? table : [...table, ...entry.parts];
    if (path[0] === 'mcp_servers' && (path[1] === 'skillguard' ||
      (path.length === 1 && (!entry.header || entry.arrayTable)))) {
      throw new SetupBlocked('Codex 已定义同名 MCP 或不兼容的 mcp_servers 根表。');
    }
  }
  const prefix = existing ? text.slice(0, existing.start) : text;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const separator = prefix && prefix !== '\ufeff' && !prefix.endsWith('\n') ? eol : '';
  return prefix + separator + [begin, ...toml.split('\n'), end, ''].join(eol);
}

function configureJson(text: string) {
  if (jsonWithoutComments(text).commented) return;
  if (text.trim() === '') return text + json + '\n';
  const parsed = jsonObject(JSON.parse(text.replace(/^\ufeff/, '')));
  if (!parsed) throw new SetupBlocked('JSON 配置需要是对象。');
  const servers = jsonObject(parsed.mcpServers);
  if (Object.hasOwn(parsed, 'mcpServers') && !servers) throw new SetupBlocked('mcpServers 需要是 JSON 对象。');
  const { root, nested } = jsonObjectRanges(text, 'mcpServers');
  if (servers && Object.hasOwn(servers, 'skillguard')) {
    if (isDeepStrictEqual(servers.skillguard, launch)) return text;
    throw new SetupBlocked('宿主已定义同名 MCP，原配置保留。');
  }
  const range = nested ?? root;
  const key = nested ? 'skillguard' : 'mcpServers';
  const value = nested ? launch : { skillguard: launch };
  return insertJson(text, range, range.keys.size > 0, value, key, nested ? 2 : 1);
}

function insertJson(text: string, range: { start: number; end: number }, hasEntries: boolean, value: unknown,
  key: string | undefined, depth: number) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = '  '.repeat(depth);
  const padding = /\s*$/.exec(text.slice(range.start + 1, range.end))![0];
  const pos = range.end - padding.length;
  const separator = hasEntries ? ',' : '';
  const suffix = padding.includes('\n') ? '' : eol + '  '.repeat(depth - 1);
  const rows = JSON.stringify(value, null, 2).split('\n').join(eol + indent);
  return text.slice(0, pos) + separator + eol + indent + (key ? JSON.stringify(key) + ': ' : '') + rows + suffix + text.slice(pos);
}

function configureOrca(text: string) {
  if (jsonWithoutComments(text).commented) return;
  const entry = () => ({ name: 'skillguard', ...launch, id: randomUUID(), workspaces: { later: true, on: [], off: [] } });
  if (!text.trim()) return JSON.stringify({ servers: [entry()] }, null, 2) + '\n';
  const parsed = jsonObject(JSON.parse(text));
  const servers = z.array(z.object({ name: z.string().min(1) }).passthrough()).safeParse(parsed?.servers);
  if (!servers.success || new Set(servers.data.map(server => server.name)).size !== servers.data.length) {
    throw new SetupBlocked('无法安全识别 Orca MCP 注册表。');
  }
  const { nested } = jsonObjectRanges(text, 'servers');
  if (nested?.kind !== 'array') throw new SetupBlocked('Orca MCP 注册表需要 servers 数组。');
  const existing = servers.data.find(server => server.name === 'skillguard');
  if (existing) {
    if (existing.command === launch.command && isDeepStrictEqual(existing.args, launch.args)) return text;
    throw new SetupBlocked('Orca 已定义同名 MCP，原配置保留。');
  }
  return insertJson(text, nested, servers.data.length > 0, entry(), undefined, 2);
}

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const backupMeta = z.strictObject({
  target: z.string().refine(isAbsolute), mode: z.int().min(0).max(0o777), before: z.string().nullable(),
  originalHash: sha.nullable(), writtenHash: sha,
});
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function readConfig(path: string) {
  const stat = lstatSync(checkedPath(path), { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.size > maxConfigBytes)) throw new SetupBlocked('配置文件类型或大小超出安全写入范围。');
  return readOptional(path);
}

function restore(rollback: string, backupDir: string, writable: string[]) {
  const backup = checkedPath(rollback);
  if (pathKey(dirname(backup)) !== pathKey(backupDir) || !/^setup-[\w.-]+\.json$/.test(basename(backup))) {
    throw new Error('无效的 setup 备份路径。');
  }
  let meta: z.infer<typeof backupMeta>;
  try { meta = backupMeta.parse(JSON.parse(readOptional(backup)?.toString('utf8') ?? 'null')); }
  catch { throw new Error('setup 备份格式无效。'); }
  const path = checkedPath(meta.target);
  if (!writable.some(candidate => pathKey(candidate) === pathKey(path))) throw new Error('备份目标不属于受支持的宿主配置。');
  return locked(path, () => {
    const current = readConfig(path);
    const original = meta.before === null ? undefined : Buffer.from(meta.before, 'base64');
    if ((original ? digest(original) : null) !== meta.originalHash) throw new Error('备份校验失败。');
    if (current ? original?.equals(current) : !original) return { ok: true as const };
    if (!current || digest(current) !== meta.writtenHash) throw new Error('配置已变化，当前内容保留。');
    if (original) atomicWrite(path, original, meta.mode);
    else unlinkSync(path);
    return { ok: true as const };
  });
}

function configure(name: Host, target: string, config: string, backupDir: string) {
  try {
    const path = checkedPath(target);
    return locked(path, () => {
      const before = readConfig(path);
      const text = before?.toString('utf8') ?? '';
      if (before && !Buffer.from(text).equals(before)) throw new SetupBlocked('配置需要使用 UTF-8。');
      const next = name === 'codex' ? configureToml(text) : name === 'orca' && basename(path) === 'bot-tools.json' ?
        configureOrca(text) : configureJson(text);
      if (next === undefined) return { target: name, status: 'print-only' as const, config, reason: '检测到 JSONC 注释。' };
      if (next === text) return { target: name, status: 'unchanged' as const };
      const backupPath = join(backupDir, 'setup-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.json');
      const mode = before ? lstatSync(path).mode & 0o777 : 0o600;
      const written = Buffer.from(next);
      atomicWrite(backupPath, JSON.stringify({ target: path, mode, before: before?.toString('base64') ?? null,
        originalHash: before ? digest(before) : null, writtenHash: digest(written) }));
      const current = readConfig(path);
      if (before ? !current?.equals(before) : current !== undefined) throw new SetupBlocked('配置在写入期间变化。');
      atomicWrite(path, written, mode);
      return { target: name, status: 'configured' as const, backupPath };
    });
  } catch (error) {
    return { target: name, status: 'blocked' as const, config,
      reason: error instanceof SetupBlocked ? error.message : '无法安全更新配置，请核对文件格式及权限。' };
  }
}

export function runSetup({ target = 'all', printOnly, rollback, home }: SetupOptions = {}) {
  const paths = mcpHostPaths(home);
  const backupDir = checkedPath(home === undefined ? getPaths().backups : join(home, '.skillguard', 'backups'));
  if (rollback) {
    if (printOnly) throw new Error('--rollback 与 --print-only 需要分开执行。');
    return restore(rollback, backupDir, [paths.codex, paths.claude, ...paths.antigravity, ...paths.orca, ...paths.orcaNative]);
  }
  const selected = {
    codex: paths.codex, claude: paths.claude,
    antigravity: paths.antigravity.find(existsSync) ?? paths.antigravity.find(path => existsSync(dirname(path))) ?? paths.antigravity[0],
    orca: paths.orcaNative.find(existsSync) ?? paths.orca.find(existsSync) ??
      paths.orcaNative.find((_, index) => existsSync(join(paths.orcaRoots[index], 'orca-profile-index.json'))),
  };
  const installed: Record<Host, boolean> = {
    codex: existsSync(dirname(paths.codex)), claude: existsSync(paths.claude) || existsSync(paths.claudeDir),
    antigravity: paths.antigravity.some(path => existsSync(dirname(path))), orca: paths.orcaRoots.some(existsSync),
    dsh: existsSync(paths.dsh), t3code: paths.t3Roots.some(existsSync),
  };
  const targets = target === 'all' ? setupTargets.filter((name): name is Host => name !== 'all' && installed[name]) : [target];
  return targets.map(name => {
    if (name === 'dsh') return { target: name, status: 'print-only' as const, config: yaml,
      instruction: '将片段合并到所用 Profile 的 cordis.patch.yml。' };
    if (name === 't3code') return { target: name, status: 'print-only' as const, config: json,
      instruction: '在 Settings → Tools 添加命令型 MCP 服务。' };
    const config = name === 'codex' ? toml : json;
    const path = selected[name];
    if (name === 'orca' && !path) return { target: name, status: 'print-only' as const, config,
      instruction: '在 Orca 的 Settings → MCP servers → Add server 粘贴 JSON。' };
    if (printOnly || !path) return { target: name, status: 'print-only' as const, config };
    return configure(name, path, config, backupDir);
  });
}
