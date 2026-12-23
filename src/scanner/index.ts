import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { MessageChannel, Worker, isMainThread, receiveMessageOnPort, workerData } from 'node:worker_threads';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadConfig } from '../core/config.ts';
import { discoverSkillDirs, getPaths } from '../core/paths.ts';
import type { RuleHit, ScanReport, Whitelist } from '../core/types.ts';
import { bloat, estimateTokens, profile, type Profile } from './bloat.ts';
import { source, type Emit, type Source } from './evidence.ts';
import { ast } from './rules/ast.ts';
import { escalation } from './rules/escalation.ts';
import { evasion } from './rules/evasion.ts';
import { exfil } from './rules/exfil.ts';
import { injection } from './rules/injection.ts';
import { malware } from './rules/malware.ts';
import { novel } from './rules/novel.ts';
import { score } from './scorer.ts';

export interface ScanOptions {
  /** Replace automatic discovery with these search roots. */
  roots?: string[];
  home?: string;
  cwd?: string;
  extraDirs?: string[];
  whitelist?: Whitelist | false;
  agentsText?: string;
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
function inspect(skill: Skill, peers: Profile[], config: ReturnType<typeof settings>,
  inventory?: Map<string, RuleHit[]>): ScanReport {
  const { dir, manifest, scope } = skill;
  const hash = createHash('sha256');
  const hits: RuleHit[] = [];
  let estimatedTokens = 0;
  const manifestHash = inventory && skill.bytes ? createHash('sha256').update(skill.bytes).digest('hex') : '';

  function check(src: Source, path: string) {
    const allowed = config.paths.some(parent => {
      const rel = relative(parent, path);
      return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
    });
    if (allowed) {
      if (src === manifest) estimatedTokens = estimateTokens(src.text);
      return;
    }
    const seen = new Set<string>();
    const emit: Emit = (rule, line) => {
      // Match whole literal lines only. Never interpret user strings as regular expressions.
      if (seen.has(rule.ruleId) || config.patterns.has(src.lines[line - 1])) return;
      seen.add(rule.ruleId);
      hits.push({ ...rule, file: src.file, line, snippet: src.snippet(line) });
    };
    if (src === manifest) estimatedTokens = bloat(src, emit, scope, peers, config.agents);
    for (const checkRule of [malware, exfil, evasion, injection, escalation, ast, novel]) {
      checkRule(src, emit, manifest);
    }
  }

  let manifestChecked = false;
  function walk(folder: string, prefix = '', audit = true) {
    for (const name of readdirSync(folder).sort()) {
      const path = folder + sep + name;
      const file = prefix + name;
      const stat = lstatSync(path);
      if (stat.isDirectory()) {
        const descend = audit && !excluded.has(name.toLowerCase());
        if (descend || !inventory) walk(path, file + '/', descend);
        continue;
      }
      if (!stat.isFile()) {
        if (inventory) continue;
        throw new Error('Unsupported link or special file: ' + file);
      }
      const main = file === 'SKILL.md' || (process.platform === 'win32' && file.toUpperCase() === 'SKILL.MD');
      if (main) manifestChecked = true;
      if (inventory && (stat.size > maxAuditBytes || !auditable.test(name))) {
        hash.update(JSON.stringify([file, stat.size, 'metadata']));
        continue;
      }
      const bytes = inventory && main && skill.bytes ? skill.bytes : readFileSync(path);
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
      if (main) {
        if (!inventory && skill.bytes && !bytes.equals(skill.bytes)) throw new Error('SKILL.md changed during scan');
        if (skill.bytes) check(manifest, path);
      } else if (audit && bytes.length <= maxAuditBytes && auditable.test(name)) {
        // Reuse findings only for identical bytes, relative path and manifest
        // within one run. Always recheck path-based whitelist decisions.
        if (!inventory || config.paths.length) {
          check(source(file, bytes.toString('utf8')), path);
          continue;
        }
        const key = createHash('sha256').update(JSON.stringify([file, manifestHash])).update(bytes).digest('hex');
        const cached = inventory.get(key);
        if (cached) hits.push(...cached.map(hit => ({ ...hit })));
        else {
          const first = hits.length;
          check(source(file, bytes.toString('utf8')), path);
          inventory.set(key, hits.slice(first));
        }
      }
    }
  }
  walk(dir);
  if (!manifestChecked) throw new Error('SKILL.md disappeared during scan');
  const sha256 = hash.digest('hex');
  const result = score(hits, estimatedTokens);
  if (!skill.bytes) {
    if (result.rating !== 'danger') result.rating = 'caution';
    result.summaryPoints = ['主指令超过 512 KiB，未检查正文。', ...(hits.length ? result.summaryPoints : [])].slice(0, 3);
  }
  return {
    id: randomUUID(), skillName: /^name:\s*(.+)$/im.exec(manifest.text)?.[1].trim() || basename(dir),
    sourcePath: dir, sha256, scannedAt: new Date().toISOString(),
    ...result, estimatedTokens, hits, quarantined: result.rating === 'danger', tokenCost: 0,
  };
}

export function scanSkillDir(skillDir: string, options: ScanOptions = {}): ScanReport {
  const dir = realpathSync.native(skillDir);
  const skill = manifestAt(dir);
  if (!skill) throw new Error('Missing regular SKILL.md: ' + dir);
  const config = settings(options);
  // A single scan uses sibling descriptions only for conflict detection.
  const peers: Profile[] = [];
  for (const other of children(resolve(dir, '..'))) {
    if (other === dir) continue;
    const peer = manifestAt(other);
    if (peer) peers.push(peer.scope);
  }
  return inspect(skill, peers, config);
}

function discover(options: ScanOptions) {
  const config = settings(options);
  const skills = new Map<string, Skill>();
  const roots = options.roots ?? discoverSkillDirs({
    home: options.home, cwd: config.cwd, extraDirs: config.extraDirs,
  }).map(d => d.path);
  for (const root of roots) {
    const path = realpathSync.native(root);
    const single = manifestAt(path);
    if (single) skills.set(path, single);
    else for (const dir of children(path)) {
      const skill = manifestAt(dir);
      if (skill) skills.set(dir, skill);
    }
  }
  return { list: [...skills.values()], config };
}

function scanLocal({ list, config }: ReturnType<typeof discover>) {
  const peers = list.map(skill => skill.scope);
  const inventory = new Map<string, RuleHit[]>();
  return list.map(skill => inspect(skill, peers, config, inventory));
}

interface Batch {
  config: ReturnType<typeof settings>;
  profiles: Profile[];
  targets: { dir: string; index: number }[];
}

// Preserve global conflict detection: every thread sees the same profiles and
// replaces its own profile by identity, as in the synchronous implementation.
function scanBatch({ config, profiles, targets }: Batch) {
  const inventory = new Map<string, RuleHit[]>();
  return targets.map(({ dir, index }) => {
    const skill = manifestAt(dir);
    if (!skill) throw new Error('SKILL.md disappeared during scan');
    skill.scope = profiles[index];
    return inspect(skill, profiles, config, inventory);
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
    execArgv: process.execArgv.filter(arg => !arg.startsWith('--input-type')),
  });
  // Errors during module startup cannot be sent by scanBatch. A bounded wait
  // protects the caller if a worker fails before it can post its message.
  thread.once('error', () => { port1.close(); });
  return {
    collect(): ScanReport[] {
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
  const { list, config } = state;
  const count = Math.min(8, availableParallelism(), options.parallelism ?? 8, Math.floor(list.length / 12));
  if (!isMainThread || !Number.isInteger(count) || count < 2) return scanLocal(state);
  const profiles = list.map(skill => skill.scope);
  const batches: Batch[] = Array.from({ length: count }, () => ({ config, profiles, targets: [] }));
  const groups = new Map<string, Batch>();
  list.forEach(({ dir }, index) => {
    // Keep copies of a package together to reuse byte-identical findings.
    const name = basename(dir);
    const batch = groups.get(name) ?? batches[groups.size % count];
    groups.set(name, batch);
    batch.targets.push({ dir, index });
  });
  const active = batches.filter(batch => batch.targets.length);
  if (active.length === 1) return scanLocal(state);
  const reports: ScanReport[] = [];
  const jobs: ReturnType<typeof startBatch>[] = [];
  try {
    for (const batch of active.slice(1)) jobs.push(startBatch(batch));
    for (const [i, batch] of active.entries()) {
      const rows = i === 0 ? scanBatch(batch) : jobs[i - 1].collect();
      rows.forEach((report, j) => { reports[batch.targets[j].index] = report; });
    }
    return reports;
  } finally {
    for (const job of jobs) job.close();
  }
}
