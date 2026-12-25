import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { jsonObject, jsonObjectRanges, jsonWithoutComments, tomlEntry, tomlList, tomlRows, tomlString } from '../core/config-text.ts';
import { mcpHostPaths } from '../core/mcp-hosts.ts';
import { getPaths, pathKey } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional, within } from '../core/storage.ts';
import { cliArgs } from './launcher.ts';

export const setupTargets = ['codex', 'claude', 'antigravity', 'orca', 'dsh', 't3code', 'all'] as const;
type Target = typeof setupTargets[number];
type Host = Exclude<Target, 'all'>;
type WritableHost = Exclude<Host, 'dsh' | 't3code'>;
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
const managedMarkerFile = '.skillguard-managed.json';
const skillSourceRoot = fileURLToPath(new URL('../../skill/', import.meta.url));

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
const managedManifestSchema = z.strictObject({
  managedBy: z.literal('skillguard'),
  files: z.record(z.string().min(1), sha),
});
const skillFileBackupSchema = z.strictObject({
  path: z.string().refine(isAbsolute),
  mode: z.int().min(0).max(0o777),
  before: z.string().nullable(),
  originalHash: sha.nullable(),
  writtenHash: sha.nullable(),
});
const backupMeta = z.strictObject({
  target: z.string().refine(isAbsolute).optional(),
  mode: z.int().min(0).max(0o777).optional(),
  before: z.string().nullable().optional(),
  originalHash: sha.nullable().optional(),
  writtenHash: sha.nullable().optional(),
  skillDir: z.string().refine(isAbsolute).optional(),
  skillFiles: z.array(skillFileBackupSchema).optional(),
});
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function readConfig(path: string) {
  const stat = lstatSync(checkedPath(path), { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.size > maxConfigBytes)) throw new SetupBlocked('配置文件类型或大小超出安全写入范围。');
  return readOptional(path);
}

function collectFiles(root: string, prefix = ''): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      for (const [childRel, bytes] of collectFiles(full, rel)) files.set(childRel, bytes);
    } else if (entry.isFile()) {
      files.set(rel, readFileSync(full));
    } else {
      throw new SetupBlocked('Skill 目录包含不受支持的文件类型。');
    }
  }
  return files;
}

function loadSkillBundle(): Map<string, Buffer> {
  const root = checkedPath(skillSourceRoot);
  const files = collectFiles(root);
  if (!files.has('SKILL.md')) throw new SetupBlocked('找不到伴生 skill/SKILL.md 源包。');
  const hashes: Record<string, string> = {};
  for (const [rel, bytes] of files) hashes[rel] = digest(bytes);
  files.set(managedMarkerFile, Buffer.from(JSON.stringify({ managedBy: 'skillguard', files: hashes }, null, 2) + '\n'));
  return files;
}

interface SkillSyncPlan {
  skillDir: string;
  unchanged: boolean;
  writes: Array<{ path: string; rel: string; before: Buffer | undefined; after: Buffer | undefined; mode: number }>;
}

function planSkillSync(skillDirRaw: string): SkillSyncPlan {
  const skillDir = checkedPath(skillDirRaw);
  const desired = loadSkillBundle();
  const stat = lstatSync(skillDir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new SetupBlocked('目标 Skill 路径不是普通目录，已跳过覆盖。');
  const existing = stat ? collectFiles(skillDir) : new Map<string, Buffer>();
  if (existing.size > 0) {
    const markerBytes = existing.get(managedMarkerFile);
    if (!markerBytes) {
      // 允许“无标记但内容与当前源包完全一致”的幂等场景，其余一律视为用户手写非托管包并拒写
      const desiredWithoutMarker = new Map([...desired].filter(([rel]) => rel !== managedMarkerFile));
      const identical = existing.size === desiredWithoutMarker.size &&
        [...desiredWithoutMarker].every(([rel, bytes]) => existing.get(rel)?.equals(bytes));
      if (identical) return { skillDir, unchanged: true, writes: [] };
      throw new SetupBlocked('目标 Skill 目录已存在非托管同名技能，原内容保留。');
    }
    let marker: z.infer<typeof managedManifestSchema>;
    try { marker = managedManifestSchema.parse(JSON.parse(markerBytes.toString('utf8'))); }
    catch { throw new SetupBlocked('目标 Skill 目录托管标记无效，原内容保留。'); }
    for (const [rel, expectedHash] of Object.entries(marker.files)) {
      const current = existing.get(rel);
      if (!current || digest(current) !== expectedHash) {
        throw new SetupBlocked('目标 Skill 目录中的受管文件已变更，原内容保留。');
      }
    }
    for (const rel of existing.keys()) {
      if (rel !== managedMarkerFile && !Object.hasOwn(marker.files, rel)) {
        throw new SetupBlocked('目标 Skill 目录存在非托管文件，原内容保留。');
      }
    }
  }
  const allKeys = [...new Set([...existing.keys(), ...desired.keys()])].sort();
  const writes: SkillSyncPlan['writes'] = [];
  for (const rel of allKeys) {
    const before = existing.get(rel);
    const after = desired.get(rel);
    if (before && after && before.equals(after)) continue;
    const path = checkedPath(join(skillDir, ...rel.split('/')));
    const mode = before ? lstatSync(path).mode & 0o777 : 0o600;
    writes.push({ path, rel, before, after, mode });
  }
  return { skillDir, unchanged: writes.length === 0, writes };
}

function pruneEmptyDirs(dir: string, stopAt: string) {
  let current = resolve(dir);
  const stop = resolve(stopAt);
  while (within(stop, current) && pathKey(current) !== pathKey(dirname(stop))) {
    try {
      const entries = readdirSync(current);
      if (entries.length > 0) break;
      rmdirSync(current);
    } catch { break; }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function restore(rollback: string, backupDir: string, writable: string[], allowedSkillDirs: string[]) {
  const backup = checkedPath(rollback);
  if (pathKey(dirname(backup)) !== pathKey(backupDir) || !/^setup-[\w.-]+\.json$/.test(basename(backup))) {
    throw new Error('无效的 setup 备份路径。');
  }
  let meta: z.infer<typeof backupMeta>;
  try { meta = backupMeta.parse(JSON.parse(readOptional(backup)?.toString('utf8') ?? 'null')); }
  catch { throw new Error('setup 备份格式无效。'); }

  const hasConfig = meta.target !== undefined;
  if (hasConfig && (meta.mode === undefined || meta.before === undefined || meta.originalHash === undefined || meta.writtenHash === undefined)) {
    throw new Error('setup 备份格式无效。');
  }
  if (!hasConfig && !meta.skillFiles?.length) {
    throw new Error('setup 备份格式无效。');
  }

  let configPath: string | undefined;
  if (hasConfig) {
    configPath = checkedPath(meta.target!);
    if (!writable.some(candidate => pathKey(candidate) === pathKey(configPath!))) {
      throw new Error('备份目标不属于受支持的宿主配置。');
    }
  }

  const skillDir = meta.skillDir ? checkedPath(meta.skillDir) : undefined;
  const skillFiles = meta.skillFiles ?? [];
  if (skillFiles.length > 0) {
    if (!skillDir || !allowedSkillDirs.some(candidate => pathKey(candidate) === pathKey(skillDir))) {
      throw new Error('备份目标不属于受支持的 Skill 目录。');
    }
    for (const entry of skillFiles) {
      const filePath = checkedPath(entry.path);
      if (!within(skillDir, filePath) || pathKey(filePath) === pathKey(skillDir)) {
        throw new Error('备份中的 Skill 文件路径超出受管范围。');
      }
    }
  }

  const runRestore = () => {
    if (configPath) {
      const current = readConfig(configPath);
      const original = meta.before === null ? undefined : Buffer.from(meta.before!, 'base64');
      if ((original ? digest(original) : null) !== meta.originalHash) throw new Error('备份校验失败。');
      const alreadyOriginal = current ? Boolean(original?.equals(current)) : !original;
      if (!alreadyOriginal && (!current || digest(current) !== meta.writtenHash)) {
        throw new Error('配置已变化，当前内容保留。');
      }
    }
    for (const entry of skillFiles) {
      const current = readOptional(entry.path);
      const original = entry.before === null ? undefined : Buffer.from(entry.before, 'base64');
      if ((original ? digest(original) : null) !== entry.originalHash) throw new Error('Skill 备份校验失败。');
      const alreadyOriginal = current ? Boolean(original?.equals(current)) : !original;
      if (!alreadyOriginal && (current ? digest(current) : null) !== entry.writtenHash) {
        throw new Error('Skill 文件已变化，当前内容保留。');
      }
    }
    if (configPath) {
      const original = meta.before === null ? undefined : Buffer.from(meta.before!, 'base64');
      const current = readConfig(configPath);
      const alreadyOriginal = current ? Boolean(original?.equals(current)) : !original;
      if (!alreadyOriginal) {
        if (original) atomicWrite(configPath, original, meta.mode!);
        else unlinkSync(configPath);
      }
    }
    for (const entry of skillFiles) {
      const original = entry.before === null ? undefined : Buffer.from(entry.before, 'base64');
      const current = readOptional(entry.path);
      const alreadyOriginal = current ? Boolean(original?.equals(current)) : !original;
      if (!alreadyOriginal) {
        if (original) atomicWrite(entry.path, original, entry.mode);
        else if (current) unlinkSync(entry.path);
      }
    }
    if (skillDir) {
      for (const entry of skillFiles) pruneEmptyDirs(dirname(entry.path), skillDir);
      pruneEmptyDirs(skillDir, skillDir);
    }
    return { ok: true as const };
  };

  return configPath ? locked(configPath, runRestore) : runRestore();
}

function configure(name: WritableHost, target: string, skillDir: string, config: string, backupDir: string) {
  try {
    const path = checkedPath(target);
    return locked(path, () => {
      const before = readConfig(path);
      const text = before?.toString('utf8') ?? '';
      if (before && !Buffer.from(text).equals(before)) throw new SetupBlocked('配置需要使用 UTF-8。');
      const next = name === 'codex' ? configureToml(text) : name === 'orca' && basename(path) === 'bot-tools.json' ?
        configureOrca(text) : configureJson(text);
      if (next === undefined) return { target: name, status: 'print-only' as const, config, reason: '检测到 JSONC 注释。' };
      const skillPlan = planSkillSync(skillDir);
      const configChanged = next !== text;
      if (!configChanged && skillPlan.unchanged) return { target: name, status: 'unchanged' as const };
      const backupPath = join(backupDir, 'setup-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.json');
      const mode = before ? lstatSync(path).mode & 0o777 : 0o600;
      const written = Buffer.from(next);
      const meta: z.infer<typeof backupMeta> = {};
      if (configChanged) {
        meta.target = path;
        meta.mode = mode;
        meta.before = before?.toString('base64') ?? null;
        meta.originalHash = before ? digest(before) : null;
        meta.writtenHash = digest(written);
      }
      if (!skillPlan.unchanged) {
        meta.skillDir = skillPlan.skillDir;
        meta.skillFiles = skillPlan.writes.map(item => ({
          path: item.path,
          mode: item.mode,
          before: item.before?.toString('base64') ?? null,
          originalHash: item.before ? digest(item.before) : null,
          writtenHash: item.after ? digest(item.after) : null,
        }));
      }
      atomicWrite(backupPath, JSON.stringify(meta));
      if (configChanged) {
        const current = readConfig(path);
        if (before ? !current?.equals(before) : current !== undefined) throw new SetupBlocked('配置在写入期间变化。');
        atomicWrite(path, written, mode);
      }
      if (!skillPlan.unchanged) {
        for (const item of skillPlan.writes) {
          if (item.after) atomicWrite(item.path, item.after, item.mode);
          else if (existsSync(item.path)) unlinkSync(item.path);
        }
      }
      return { target: name, status: 'configured' as const, backupPath };
    });
  } catch (error) {
    return { target: name, status: 'blocked' as const, config,
      reason: error instanceof SetupBlocked ? error.message : '无法安全更新配置，请核对文件格式及权限。' };
  }
}

export const mcpReloadNotice = '更新构建或执行 setup 后，请重载宿主 MCP 连接或新开对话窗口使新版工具生效。';

export function runSetup({ target = 'all', printOnly, rollback, home }: SetupOptions = {}) {
  const paths = mcpHostPaths(home);
  const baseHome = home ?? homedir();
  const skillDirs: Record<WritableHost, string> = {
    codex: join(dirname(paths.codex), 'skills', 'skillguard'),
    claude: join(paths.claudeDir, 'skills', 'skillguard'),
    antigravity: join(baseHome, '.agents', 'skills', 'skillguard'),
    orca: join(baseHome, '.agents', 'skills', 'skillguard'),
  };
  const backupDir = checkedPath(home === undefined ? getPaths().backups : join(home, '.skillguard', 'backups'));
  if (rollback) {
    if (printOnly) throw new Error('--rollback 与 --print-only 需要分开执行。');
    return restore(
      rollback,
      backupDir,
      [paths.codex, paths.claude, ...paths.antigravity, ...paths.orca, ...paths.orcaNative],
      [...new Set(Object.values(skillDirs))],
    );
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
    return configure(name, path, skillDirs[name], config, backupDir);
  });
}
