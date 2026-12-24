import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { jsonObject, jsonObjectRanges, jsonWithoutComments, tomlEntry, tomlInline, tomlList, tomlRows, tomlString } from '../core/config-text.ts';
import { mcpHostPaths } from '../core/mcp-hosts.ts';
import { pathKey } from '../core/paths.ts';
import { checkedPath, readOptional } from '../core/storage.ts';
import type { RuleHit, ScanReport } from '../core/types.ts';
import { group } from './evidence.ts';
import { score } from './scorer.ts';

export function mcpConfigPaths(home?: string, cwd = process.cwd()) {
  const paths = mcpHostPaths(home);
  const profiles = join(paths.dsh, 'profiles');
  let patches: string[] = [];
  try {
    patches = readdirSync(checkedPath(profiles), { withFileTypes: true }).filter(entry => entry.isDirectory())
      .flatMap(entry => ['cordis.patch.yml', 'cordis.patch.yaml'].map(file => join(profiles, entry.name, file)));
  } catch { /* No accessible local profiles. */ }
  return [paths.codex, paths.claude, join(paths.claudeDir, 'settings.json'), ...paths.antigravity, ...paths.orca, ...paths.orcaNative,
    paths.cursor, ...paths.t3code, join(cwd, '.mcp.json'), join(cwd, '.cursor', 'mcp.json'),
    join(paths.dsh, 'config.yaml'), join(paths.dsh, 'config.yml'), ...patches];
}

const command = group('R6_SCRIPT_AST', 'ASI02/05')('SG-MCP-01', 'critical',
  'MCP 启动项包含高危命令。', '核对来源，使用已审核的独立程序与固定参数。');
const dependency = group('R10_SUPPLY_SPLIT', 'ASI04')('SG-MCP-02', 'high',
  'MCP 以自动确认模式获取未锁版本的陌生 npm 包。', '核对发布者并固定已审核的版本。');
const credential = group('R2_EXFIL', 'ASI02/07')('SG-MCP-03', 'high',
  'MCP 配置疑似保存了明文凭据。', '将凭据移到环境变量或宿主密钥库。');
const format = group('R6_SCRIPT_AST', 'ASI04')('SG-MCP-04', 'low',
  '无法完整读取该 MCP 配置。', '核对文件格式、权限和大小后重新扫描。');

interface Field { key: string; value: string; line: number }
interface Entry { fields: Field[]; args: string[]; line: number }

function jsonEntries(text: string) {
  const code = jsonWithoutComments(text).code.replace(/"(?:\\[^]|[^"\\])*"|,(?=\s*[}\]])/g, token => token === ',' ? ' ' : token);
  const config = jsonObject(JSON.parse(code.replace(/^\ufeff/, '')));
  if (!config) throw new Error('Expected config object');
  jsonObjectRanges(code, 'mcpServers');
  const sections = [config, ...Object.values(jsonObject(config.projects) ?? {}),
    ...Object.values(jsonObject(config.projectSettingsOverrides) ?? {})];
  const entries: Entry[] = [];
  const servers = sections.flatMap(section => Object.entries(jsonObject(jsonObject(section)?.mcpServers) ?? {}));
  if (Array.isArray(config.servers)) {
    for (const raw of config.servers) {
      const server = jsonObject(raw);
      if (typeof server?.name === 'string') servers.push([server.name, server]);
    }
  }
  for (const [name, server] of servers) {
      const object = jsonObject(server);
      if (!object) continue;
      const start = code.indexOf(JSON.stringify(name));
      const line = code.slice(0, Math.max(start, 0)).split('\n').length;
      const fields: Field[] = [];
      const pending = Object.entries(object);
      while (pending.length) {
        const [key, value] = pending.pop()!;
        if (typeof value === 'string') fields.push({ key, value, line });
        else {
          const nested = jsonObject(value);
          if (nested) for (const field of Object.entries(nested)) pending.push(field);
        }
      }
      entries.push({ fields, line, args: Array.isArray(object.args) ? object.args.filter(arg => typeof arg === 'string') : [] });
  }
  return entries;
}

function tomlEntries(text: string) {
  const entries = new Map<string, Entry>();
  function add(parts: string[], raw: string, line: number, depth = 0) {
    if (depth > 32 || parts[0] !== 'mcp_servers') return;
    if (raw.startsWith('{')) {
      for (const item of tomlInline(raw)) if (item.value) add([...parts, ...item.parts], item.value, line, depth + 1);
      return;
    }
    if (parts.length < 3) return;
    const name = parts[1];
    const entry = entries.get(name) ?? { line, fields: [], args: [] };
    const field = parts.at(-1)!;
    if (parts.length === 3 && field === 'args') entry.args = tomlList(raw) ?? [];
    const value = tomlString(raw);
    if (value !== undefined) entry.fields.push({ key: field, value, line });
    entries.set(name, entry);
  }
  let table: string[] = [];
  for (const row of tomlRows(text)) {
    if (!row.code) continue;
    const entry = tomlEntry(row.code);
    if (entry.header) table = entry.parts;
    else add([...table, ...entry.parts], entry.value!, row.line);
  }
  return [...entries.values()];
}

function yamlString(raw: string) {
  const token = /^"(?:\\.|[^"\\])*"|^'(?:''|[^'])*'|^[^]*?(?=\s+#|$)/.exec(raw.trim())?.[0] ?? '';
  if (token.startsWith('"')) {
    try { return JSON.parse(token) as string; } catch { return token.slice(1, -1); }
  }
  if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
  return token;
}

function yamlArgs(raw: string) {
  const text = raw.trim();
  if (!text.startsWith('[')) return [];
  const close = text.lastIndexOf(']');
  if (close < 1) return [];
  return [...text.slice(1, close).matchAll(/"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,\s][^,]*/g)].map(match => yamlString(match[0]));
}

function yamlEntries(text: string) {
  const rows = text.split(/\r?\n/);
  const entries: Entry[] = [];
  const mapping = /^( *)(?:- )?([\w.-]+)\s*:\s*(.*)$/;
  const argsItem = /^( *)-\s+([^\s].*)$/;
  let mapDepth: number | undefined, childDepth: number | undefined, pluginDepth: number | undefined, argsDepth: number | undefined;
  let entry: Entry | undefined;
  for (const [index, row] of rows.entries()) {
    if (!row.trim() || row.trimStart().startsWith('#')) continue;
    const match = mapping.exec(row);
    const indent = row.match(/^ */)![0].length;
    if (argsDepth !== undefined && indent >= argsDepth && !match) {
      const item = argsItem.exec(row);
      if (item && entry) { entry.args.push(yamlString(item[2])); continue; }
    }
    argsDepth = undefined;
    if (mapDepth !== undefined && indent <= mapDepth) { mapDepth = childDepth = undefined; entry = undefined; }
    if (pluginDepth !== undefined && (indent < pluginDepth || (indent === pluginDepth && /^(?:\s*-\s+)?(?:id|name|package)\s*:/.test(row)))) {
      pluginDepth = undefined;
      entry = undefined;
    }
    if (!match) continue;
    const [, spaces, key, raw] = match;
    if (/^mcp(?:Servers|_servers|-servers)$/.test(key) && !yamlString(raw)) {
      mapDepth = spaces.length;
      childDepth = undefined;
      continue;
    }
    if ((key === 'name' || key === 'package') && yamlString(raw) === '@deepseek-ai/dsh-mcp-client') {
      pluginDepth = spaces.length + (row.trimStart().startsWith('- ') ? 2 : 0);
      entry = { line: index + 1, fields: [], args: [] };
      entries.push(entry);
      continue;
    }
    if (mapDepth !== undefined && (childDepth === undefined || spaces.length === childDepth) && !yamlString(raw)) {
      childDepth = spaces.length;
      entry = { line: index + 1, fields: [], args: [] };
      entries.push(entry);
      continue;
    }
    if (!entry) continue;
    if (key === 'args') {
      entry.args.push(...yamlArgs(raw));
      if (!raw || raw.startsWith('#')) argsDepth = spaces.length;
      continue;
    }
    const value = yamlString(raw);
    if (value && !value.startsWith('!!')) entry.fields.push({ key, value, line: index + 1 });
  }
  return entries;
}

const knownMcp = new Set(['@modelcontextprotocol/server-filesystem', '@modelcontextprotocol/server-memory',
  '@modelcontextprotocol/server-sequential-thinking', '@playwright/mcp']);

function floatingNpx(args: string[]) {
  const flagsWithValue = new Set(['-c', '--call', '--registry', '--cache', '--userconfig', '--prefix', '--loglevel']);
  const packages: string[] = [];
  let yes = false, mainPackage: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') { mainPackage ??= args[i + 1]; break; }
    if (!arg.startsWith('-')) { mainPackage ??= arg; continue; }
    if (/^(?:-y|--yes(?:=true)?)$/i.test(arg)) yes = true;
    else if (arg === '-p' || arg === '--package') packages.push(args[++i] ?? '');
    else if (/^(?:-p|--package)=/.test(arg)) packages.push(arg.slice(arg.indexOf('=') + 1));
    else if (flagsWithValue.has(arg)) i++;
  }
  if (!packages.length && mainPackage) packages.push(mainPackage);
  return yes && packages.some(pkg => {
    const match = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:@(.+))?$/.exec(pkg);
    return match ? !knownMcp.has(match[1].toLowerCase()) && !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(match[2] ?? '') :
      /^(?:https?:|git\+|github:|npm:|@)/i.test(pkg);
  });
}

const sensitiveKey = /(?:authorization|cookie|password|passwd|secret|(?:api|private|access)[_-]?key|api[_-]?token|(?:^|[_-])(?:token|credential|key)s?$)/i;

function literalCredential(raw: string) {
  const value = raw.trim().replace(/^(?:bearer|basic)\s+/i, '');
  return value.length >= 8 && !/^(?:\$|%[a-z][\w]*%$|\{\{|[<({[]|changeme$|your[-_]|redacted$|x{8,}$|process\.env\.|env:)/i.test(value);
}

function secretUrl(value: string) {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.password !== '' && literalCredential(url.password)) || [...url.searchParams].some(([key, secret]) =>
      sensitiveKey.test(key) && literalCredential(secret));
  } catch { return false; }
}

function inspect(entry: Entry, emit: (rule: typeof command, line: number) => void) {
  const { fields, args, line } = entry;
  const launch = fields.find(field => field.key === 'command');
  if (launch) {
    const executable = basename(launch.value.trim().replaceAll('\\', '/')).replace(/\.(?:cmd|exe|bat|ps1)$/i, '').toLowerCase();
    const invocation = [launch.value, ...args].join(' ');
    if (/\b(?:curl|wget|iwr|invoke-webrequest)\b[^|]{0,500}\|\s*(?:ba|z)?sh\b|\b(?:eval|invoke-expression|iex)\b/iu.test(invocation) ||
      (/^(?:powershell|pwsh)$/.test(executable) && args.some(arg => /^-(?:e|ec|enc|encodedcommand)(?:[:=]|$)/i.test(arg))) ||
      (/^(?:node|bun|deno|python\d*)$/.test(executable) && args.some(arg => /^(?:-e|--eval|-c)$/.test(arg)))) {
      emit(command, launch.line);
    }
    if (executable === 'npx' && floatingNpx(args)) emit(dependency, launch.line);
  }
  for (const field of fields) {
    if ((sensitiveKey.test(field.key) && literalCredential(field.value)) || secretUrl(field.value)) emit(credential, field.line);
  }
  for (const [index, arg] of args.entries()) {
    const matched = /^--?([\w-]+)(?:=(.*))?$/.exec(arg);
    if (secretUrl(arg) || (matched && sensitiveKey.test(matched[1]) && literalCredential(matched[2] ?? args[index + 1] ?? ''))) {
      emit(credential, line);
    }
  }
}

export function scanMcpConfigs({ home, cwd, configPaths = mcpConfigPaths(home, cwd) }: {
  home?: string; cwd?: string; configPaths?: string[];
} = {}): ScanReport[] {
  const reports: ScanReport[] = [];
  for (const file of new Map(configPaths.map(path => [pathKey(path), resolve(path)])).values()) {
    const hits: RuleHit[] = [];
    const seen = new Set<string>();
    const evidence = (rule: typeof command, line: number) => {
      const key = rule.ruleId + ':' + line;
      if (seen.has(key)) return;
      seen.add(key);
      hits.push({ ...rule, file: basename(file), line, snippet: '[MCP 配置证据已隐藏]' });
    };
    let bytes: Buffer | undefined;
    try {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Unsupported config file');
      bytes = readOptional(file);
      if (!bytes) continue;
      const text = bytes.toString('utf8');
      if (!Buffer.from(text).equals(bytes)) throw new Error('Unsupported encoding');
      const entries = /\.toml$/i.test(file) ? tomlEntries(text) : /\.ya?ml$/i.test(file) ? yamlEntries(text) : jsonEntries(text);
      for (const entry of entries) inspect(entry, evidence);
    } catch { evidence(format, 1); }
    const estimatedTokens = 0;
    reports.push({ ...score(hits, estimatedTokens), id: randomUUID(), skillName: basename(file),
      sourcePath: dirname(file), sha256: createHash('sha256').update(bytes ?? '').digest('hex'),
      scannedAt: new Date().toISOString(), estimatedTokens, hits, quarantined: false, tokenCost: 0 });
  }
  return reports;
}
