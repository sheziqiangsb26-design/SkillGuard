import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort, workerData } from 'node:worker_threads';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadConfig } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { builtinClassifier, discoverSkillDirs, getPaths, hostLabels, pathKey, realDirectory } from '../core/paths.ts';
import type { RuleHit, ScanReport, Whitelist } from '../core/types.ts';
import { assetKind, hashAsset } from './assets.ts';
import { bloat, estimateTokens, profile, type Profile } from './bloat.ts';
import { source, type Emit, type Source } from './evidence.ts';
import { ast } from './rules/ast.ts';
import { escalation } from './rules/escalation.ts';
import { evasion } from './rules/evasion.ts';
import { exfil, outboundAccess } from './rules/exfil.ts';
import { industry, toxicFlow, type FlowFacts } from './rules/industry.ts';
import { injection } from './rules/injection.ts';
import { malware } from './rules/malware.ts';
import { novel } from './rules/novel.ts';
import { score } from './scorer.ts';

export interface ScanOptions {
  includeBuiltin?: boolean;
  /** Replace automatic discovery with these search roots. */
  roots?: string[];
  home?: string;
  cwd?: string;
  extraDirs?: string[];
  whitelist?: Whitelist | false;
  agentsText?: string;
  /** Compare staged Skills in isolation from other directories. */
  comparePeers?: boolean;
  /** Bound local concurrency. Set to 1 to keep scanning on the caller thread. */
  parallelism?: number;
}

function settings(options: ScanOptions) {
  const config = existsSync(getPaths().config) ? loadConfig() : undefined;
  const cwd = resolve(options.cwd ?? process.cwd());
  const agents = join(cwd, 'AGENTS.md');
  const allow = options.whitelist ?? config?.whitelist;
  return {
    cwd, extraDirs: [...(config?.extraDirs ?? []), ...(options.extraDirs ?? [])],
    agents: options.agentsText ?? (existsSync(agents) && lstatSync(agents).isFile() ? readFileSync(agents, 'utf8') : ''),
    paths: allow ? allow.paths.map(path => resolve(cwd, path)) : [],
    patterns: new Set(allow ? allow.patterns : []),
  };
}

const maxAuditBytes = 512 * 1024;
const excluded = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.next', '.cache']);
const auditable = /\.(?:md|mdx|mdc|txt|[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1|bat|cmd|rb|go|php)$|^(?:hooks|package|mcp)\.json$/i;

function manifestAt(dir: string) {
  const path = join(dir, 'SKILL.md');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) return;
  const bytes = stat.size <= maxAuditBytes ? readFileSync(path) : undefined;
  const manifest = source('SKILL.md', bytes?.toString('utf8') ?? '');
  return { dir, manifest, bytes, scope: profile(manifest) };
}

type Skill = NonNullable<ReturnType<typeof manifestAt>>;

function children(root: string) {
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => join(root, entry.name)).sort();
}

// Only bulk inventory uses metadata for assets. Trust verification and approval
// keep the full byte digest and reject links even when their contents are not audited.
type Inventory = Map<string, { hits: RuleHit[]; facts: FlowFacts; access: ReturnType<typeof outboundAccess> }>;
function inspect(skill: Skill, peers: Profile[], config: ReturnType<typeof settings>,
  inventory?: Inventory, paths?: string[], strictAudit = false) {
  const { dir, manifest, scope } = skill;
  const hash = createHash('sha256');
  const hits: RuleHit[] = [];
  let estimatedTokens = 0;
  const flow: FlowFacts = {};
  const domains = new Set<string>();
  let officialNetwork = false;
  const manifestHash = inventory && skill.bytes ? createHash('sha256').update(skill.bytes).digest('hex') : '';

  function check(src: Source, path: string): FlowFacts {
    const allowed = config.paths.some(parent => {
      const rel = relative(parent, path);
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
    });
    if (allowed) {
      if (src === manifest) estimatedTokens = estimateTokens(src.text);
      return {};
    }
    const seen = new Set<string>();
    let undeclaredLine: number | undefined;
    const emit: Emit = (rule, line) => {
      // Match whole literal lines only. Never interpret user strings as regular expressions.
      if (seen.has(rule.ruleId) || config.patterns.has(src.lines[line - 1])) return;
      seen.add(rule.ruleId);
      if (rule.ruleId === 'SG-SUP-03') undeclaredLine = line;
      hits.push({ ...rule, file: src.file, line, snippet: src.snippet(line) });
    };
    if (src === manifest) estimatedTokens = bloat(src, emit, scope, peers, config.agents);
    for (const checkRule of [malware, exfil, evasion, injection, escalation, ast, novel]) {
      checkRule(src, emit, manifest);
    }
    const facts = industry(src, manifest, emit, undeclaredLine);
    if (facts.send && config.patterns.has(src.lines[facts.send.line - 1])) delete facts.send;
    Object.assign(flow, facts);
    return facts;
  }

  let manifestChecked = false;
  function network(access: ReturnType<typeof outboundAccess>) {
    access.domains.forEach(host => domains.add(host));
    officialNetwork ||= access.officialOnly;
  }
  function walk(folder: string, prefix = '', audit = true, names = readdirSync(folder).sort()) {
    for (const entry of names) {
      const name = entry.slice(entry.lastIndexOf('/') + 1);
      const path = folder + sep + entry;
      const file = prefix + entry;
      const stat = lstatSync(path);
      if (stat.isDirectory()) {
        const descend = audit && !excluded.has(name.toLowerCase());
        if (descend || !inventory) walk(path, file + '/', descend);
        continue;
      }
      if (!stat.isFile()) {
        if (inventory) continue;
        throw new LocalError('技能目录含有不支持的链接（Unsupported link）或特殊文件。');
      }
      const main = file === 'SKILL.md' || (process.platform === 'win32' && file.toUpperCase() === 'SKILL.MD');
      if (main) manifestChecked = true;
      if (assetKind(name)) {
        hash.update(JSON.stringify([file, stat.size]));
        const hit = hashAsset(path, file, stat.size, hash);
        if (hit) hits.push(hit);
        continue;
      }
      if (strictAudit && audit && auditable.test(name) && stat.size > maxAuditBytes) {
        throw new LocalError('待蒸馏技能中存在超过 512 KiB 的可审计文件。');
      }
      if (inventory && (stat.size > maxAuditBytes || !auditable.test(name))) {
        hash.update(JSON.stringify([file, stat.size, 'metadata']));
        continue;
      }
      const bytes = inventory && main && skill.bytes ? skill.bytes : readFileSync(path);
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
      if (main) {
        if (!inventory && skill.bytes && !bytes.equals(skill.bytes)) throw new LocalError('SKILL.md 在扫描期间发生变化。');
        if (skill.bytes) {
          check(manifest, path);
          network(outboundAccess(manifest));
        }
      } else if (audit && bytes.length <= maxAuditBytes && auditable.test(name)) {
        // Reuse findings only for identical bytes, relative path and manifest
        // within one run. Always recheck path-based whitelist decisions.
        if (!inventory || config.paths.length) {
          const src = source(file, bytes.toString('utf8'));
          check(src, path);
          network(outboundAccess(src));
          continue;
        }
        const key = createHash('sha256').update(JSON.stringify([file, manifestHash])).update(bytes).digest('hex');
        const cached = inventory.get(key);
        if (cached) {
          hits.push(...cached.hits.map(hit => ({ ...hit })));
          Object.assign(flow, cached.facts);
          network(cached.access);
        } else {
          const first = hits.length;
          const src = source(file, bytes.toString('utf8'));
          const facts = check(src, path);
          const access = outboundAccess(src);
          inventory.set(key, { hits: hits.slice(first), facts, access });
          network(access);
        }
      }
    }
  }
  walk(dir, '', true, paths);
  return { manifestChecked, sha256: hash.digest('hex'), hits, estimatedTokens, flow, domains: [...domains], officialNetwork };
}

type Inspection = ReturnType<typeof inspect>;
function assemble(skill: Skill, parts: Inspection[]): ScanReport {
  if (!parts.some(p => p.manifestChecked)) throw new LocalError('SKILL.md 在扫描期间消失。');
  const { dir, manifest } = skill;
  const sha256 = parts.length === 1 ? parts[0].sha256 :
    createHash('sha256').update(parts.map(p => p.sha256).join('')).digest('hex');
  const estimatedTokens = parts.reduce((sum, p) => sum + p.estimatedTokens, 0);
  const hits = parts.flatMap(part => part.hits);
  const flow = Object.assign({}, ...parts.map(part => part.flow));
  const toxic = toxicFlow(flow);
  if (toxic) hits.push(toxic);
  const outboundDomains = [...new Set(parts.flatMap(part => part.domains))].sort();
  const result = score(hits, estimatedTokens, parts.some(part => part.officialNetwork));
  if (!skill.bytes) {
    if (result.rating !== 'danger') result.rating = 'caution';
    result.summaryPoints = ['主指令超过 512 KiB，未检查正文。', ...(hits.length ? result.summaryPoints : [])].slice(0, 3);
  }
  return {
    id: randomUUID(), skillName: /^name:\s*(.+)$/im.exec(manifest.text)?.[1].trim() || basename(dir),
    sourcePath: dir, sha256, scannedAt: new Date().toISOString(),
    ...result, estimatedTokens, hits, ...(outboundDomains.length ? { outboundDomains } : {}),
    quarantined: result.rating === 'danger', tokenCost: 0,
  };
}

export function scanSkillDir(skillDir: string, options: ScanOptions = {}, expectedManifest?: Buffer): ScanReport {
  const dir = realpathSync.native(skillDir);
  const skill = manifestAt(dir);
  if (!skill) throw new LocalError('缺少常规 SKILL.md 文件。');
  if (expectedManifest && !skill.bytes?.equals(expectedManifest)) throw new LocalError('SKILL.md 在分析期间发生变化。');
  const config = settings(options);
  // A single scan uses sibling descriptions only for conflict detection.
  const peers: Profile[] = [];
  for (const other of options.comparePeers === false ? [] : children(resolve(dir, '..'))) {
    if (other === dir) continue;
    const peer = manifestAt(other);
    if (peer) peers.push(peer.scope);
  }
  const report = assemble(skill, [inspect(skill, peers, config, undefined, undefined, expectedManifest !== undefined)]);
  report.origin = builtinClassifier(options.home)(dir) ? 'builtin' : 'third_party';
  report.hostLabel = '第三方目录';
  report.host = 'extra';
  return report;
}

// Classify every actual skill target, including directory links under ordinary
// user roots. Only manifest metadata is needed to count hidden skills.
export function inventoryPaths(options: ScanOptions = {}) {
  const config = settings(options);
  const skills = new Map<string, { dir: string; origin: NonNullable<ScanReport['origin']>; hostLabel: string; host: NonNullable<ScanReport['host']> }>();
  const classify = builtinClassifier(options.home);
  const roots = options.roots?.map(path => ({ path, agent: 'extra' as const })) ?? discoverSkillDirs({
    home: options.home, cwd: config.cwd, extraDirs: config.extraDirs, includeBuiltin: options.includeBuiltin,
  });
  for (const root of roots) {
    const path = realpathSync.native(root.path);
    const hostLabel = hostLabels[root.agent];
    function add(dir: string) {
      const builtin = classify(dir);
      if (builtin && !options.includeBuiltin) return false;
      if (!lstatSync(join(dir, 'SKILL.md'), { throwIfNoEntry: false })?.isFile()) return false;
      const key = pathKey(dir);
      if (!skills.has(key)) skills.set(key, { dir, origin: builtin ? 'builtin' : 'third_party', hostLabel, host: root.agent });
      return true;
    }
    if ((classify(path) && !options.includeBuiltin) || add(path)) continue;
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const child = join(path, entry.name);
      const target = entry.isDirectory() ? child : entry.isSymbolicLink() ? realDirectory(child) : undefined;
      if (target) add(target);
    }
  }
  return { entries: [...skills.values()], config };
}

function discover(options: ScanOptions) {
  const { entries, config } = inventoryPaths(options);
  const list = entries.map(({ dir }) => {
    const skill = manifestAt(dir);
    if (!skill) throw new Error('SKILL.md disappeared during scan');
    return skill;
  });
  return { list, config, entries };
}

// Split large packages at directory boundaries instead of making one worker
// scan thousands of files while others sit idle. Use the same ordering and
// digest partitions at every concurrency level. Single/trust scans never split.
function partitions(dir: string) {
  const entries: string[] = [];
  function collect(prefix: string, depth: number) {
    for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
      const file = prefix + entry.name;
      if (entry.isDirectory() && excluded.has(entry.name.toLowerCase())) continue;
      if (entry.isDirectory() && depth < 2) collect(file + '/', depth + 1);
      else entries.push(file);
    }
  }
  collect('', 0);
  if (entries.length < 24) return [entries.sort()];
  const groups: string[][] = Array.from({ length: 8 }, () => []);
  entries.sort().forEach((file, i) => groups[i % groups.length].push(file));
  return groups;
}

interface Batch {
  config: ReturnType<typeof settings>;
  profiles: Profile[];
  targets: { dir: string; index: number; part: number; paths: string[] }[];
}

// Preserve global conflict detection: every thread sees the same profiles and
// replaces its own profile by identity, as in the synchronous implementation.
function scanBatch({ config, profiles, targets }: Batch) {
  const inventory: Inventory = new Map();
  return targets.map(({ dir, index, paths }) => {
    const skill = manifestAt(dir);
    if (!skill) throw new Error('SKILL.md disappeared during scan');
    skill.scope = profiles[index];
    return inspect(skill, profiles, config, inventory, paths);
  });
}

// Keep the synchronous scanner API used by CLI, MCP and REST. Send the
// report through a dedicated port before signalling completion to the caller.
if (!isMainThread && workerData?.skillguardBatch) {
  const { port, ready, skillguardBatch } = workerData;
  try { port.postMessage(scanBatch(skillguardBatch)); }
  catch (error) { port.postMessage(error instanceof Error ? error : new Error(String(error))); }
  finally {
    port.close();
    Atomics.store(ready, 0, 1);
    Atomics.notify(ready, 0);
  }
}

function startBatch(batch: Batch) {
  const { port1, port2 } = new MessageChannel();
  const ready = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Worker(new URL(import.meta.url), {
    workerData: { skillguardBatch: batch, ready, port: port2 }, transferList: [port2],
    execArgv: process.execArgv.filter(arg => arg === '--experimental-strip-types'),
  });
  // Errors during module startup cannot be sent by scanBatch. A bounded wait
  // protects the caller if a worker fails before it can post its message.
  thread.once('error', () => { port1.close(); });
  return {
    collect(): Inspection[] {
      if (Atomics.wait(ready, 0, 0, 30000) === 'timed-out') throw new Error('Inventory batch timeout');
      const result = receiveMessageOnPort(port1)?.message;
      if (result instanceof Error) throw result;
      if (!Array.isArray(result) || result.length !== batch.targets.length) throw new Error('Incomplete inventory');
      return result;
    },
    close() { port1.close(); void thread.terminate(); },
  };
}

export function scanAllInstalledSkills(options: ScanOptions = {}): ScanReport[] {
  const state = discover(options);
  const reports = scanInventory(state, options);
  return reports.map((report, index) => {
    const { origin, hostLabel, host } = state.entries[index];
    return { ...report, origin, hostLabel, host };
  });
}

function scanInventory(state: ReturnType<typeof discover>, options: ScanOptions) {
  const { list, config } = state;
  const requested = Math.min(8, availableParallelism(), options.parallelism ?? 8, Math.floor(list.length / 8));
  const count = isMainThread && Number.isInteger(requested) && requested > 1 ? requested : 1;
  const profiles = list.map(skill => skill.scope);
  const batches: Batch[] = Array.from({ length: count }, () => ({ config, profiles, targets: [] }));
  const groups = new Map<string, number>();
  const parts: Inspection[][] = list.map(() => []);
  list.forEach(({ dir }, index) => {
    const name = basename(dir);
    const first = groups.get(name) ?? groups.size;
    groups.set(name, first);
    partitions(dir).forEach((paths, part) => {
      batches[(first + part) % count].targets.push({ dir, index, part, paths });
    });
  });
  const active = batches.filter(batch => batch.targets.length);
  const jobs: ReturnType<typeof startBatch>[] = [];
  try {
    for (const batch of active.slice(1)) jobs.push(startBatch(batch));
    for (const [i, batch] of active.entries()) {
      const rows = i === 0 ? scanBatch(batch) : jobs[i - 1].collect();
      rows.forEach((result, j) => {
        const { index, part } = batch.targets[j];
        parts[index][part] = result;
      });
    }
    return list.map((skill, index) => assemble(skill, parts[index]));
  } finally {
    for (const job of jobs) job.close();
  }
}

/** Scan the exact synthesized text without inventory, I/O or user allowlists. */
export function scanRuleText(text: string) {
  const manifest = source('AGENTS.md', text);
  const hits: RuleHit[] = [];
  const seen = new Set<string>();
  const emit: Emit = (rule, line) => {
    if (seen.has(rule.ruleId)) return;
    seen.add(rule.ruleId);
    hits.push({ ...rule, file: manifest.file, line, snippet: manifest.snippet(line) });
  };
  for (const check of [malware, exfil, evasion, injection, escalation, ast, novel]) check(manifest, emit, manifest);
  const toxic = toxicFlow(industry(manifest, manifest, emit));
  if (toxic) hits.push(toxic);
  return hits;
}
