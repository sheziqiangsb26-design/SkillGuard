import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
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

function manifestAt(dir: string) {
  const path = join(dir, 'SKILL.md');
  if (!existsSync(path) || !lstatSync(path).isFile()) return;
  const manifest = source('SKILL.md', readFileSync(path, 'utf8'));
  return { dir, manifest, scope: profile(manifest) };
}

type Skill = NonNullable<ReturnType<typeof manifestAt>>;

function children(root: string) {
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => join(root, entry.name)).sort();
}

function inspect(skill: Skill, peers: Profile[], config: ReturnType<typeof settings>): ScanReport {
  const { dir, manifest, scope } = skill;
  const hash = createHash('sha256');
  const hits: RuleHit[] = [];
  let estimatedTokens = 0;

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
      hits.push({ ...rule, file: src.file, line, snippet: src.safeLines[line - 1].slice(0, 160) });
    };
    if (src === manifest) estimatedTokens = bloat(src, emit, scope, peers, config.agents);
    for (const checkRule of [malware, exfil, evasion, injection, escalation, ast, novel]) {
      checkRule(src, emit, manifest);
    }
  }

  let manifestChecked = false;
  function walk(folder: string) {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const stat = lstatSync(path);
      const file = relative(dir, path).split(sep).join('/');
      if (stat.isDirectory()) { walk(path); continue; }
      if (!stat.isFile()) throw new Error('Unsupported link or special file: ' + file);
      const bytes = readFileSync(path);
      // Length framing prevents a path or file body from changing record boundaries.
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
      if (file === 'SKILL.md' || (process.platform === 'win32' && file.toUpperCase() === 'SKILL.MD')) {
        manifestChecked = true;
        if (bytes.toString('utf8').replace(/\r\n?/g, '\n') !== manifest.text) throw new Error('SKILL.md changed during scan');
        check(manifest, path);
      } else if (!bytes.includes(0) || /\.(?:md|txt|[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1)$/i.test(file)) {
        check(source(file, bytes.toString('utf8')), path);
      }
    }
  }
  walk(dir);
  if (!manifestChecked) throw new Error('SKILL.md disappeared during scan');
  const result = score(hits, estimatedTokens);
  return {
    id: randomUUID(), skillName: /^name:\s*(.+)$/im.exec(manifest.text)?.[1].trim() || basename(dir),
    sourcePath: dir, sha256: hash.digest('hex'), scannedAt: new Date().toISOString(),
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

export function scanAllInstalledSkills(options: ScanOptions = {}): ScanReport[] {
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
  const list = [...skills.values()];
  const peers = list.map(skill => skill.scope);
  return list.map(skill => inspect(skill, peers, config));
}
