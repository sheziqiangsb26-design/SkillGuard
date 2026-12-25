import { createHash } from 'node:crypto';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, parse, resolve, sep } from 'node:path';
import type { CustomTarget, SkillDirectory } from './types.ts';

export function getPaths() {
  const home = resolve(process.env.SKILLGUARD_HOME || join(homedir(), '.skillguard'));
  const audit = join(home, 'audit');
  const canary = join(home, 'canary');
  return {
    home, audit, canary,
    quarantine: join(home, 'quarantine'),
    reports: join(home, 'reports'),
    previews: join(home, 'previews'),
    lessons: join(home, 'lessons.jsonl'),
    backups: join(home, 'backups'),
    config: join(home, 'config.json'),
    trustRegistry: join(home, 'trust-registry.json'),
    ledger: join(audit, 'ledger.jsonl'),
    hookWindow: join(audit, 'hook-window.json'),
    canaryHistory: join(canary, 'history.jsonl'),
  };
}

export interface DiscoveryOptions {
  includeBuiltin?: boolean;
  home?: string;
  cwd?: string;
  extraDirs?: readonly string[];
}

export function dashboardScope(cwd: string) {
  return createHash('sha256').update(JSON.stringify([pathKey(realpathSync.native(cwd)), pathKey(getPaths().home)])).digest('hex');
}

function optionalDirectory<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(code)) {
      return undefined;
    }
    throw error;
  }
}

export const hostLabels = {
  codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity',
  cursor: 'Cursor', openclaw: 'OpenClaw', dsh: 'DeepSeek Harness', extra: '第三方目录',
};

export function pathKey(path: string) {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
}

export function realDirectory(dir: string) {
  return optionalDirectory(() => statSync(dir).isDirectory() ? realpathSync.native(dir) : undefined);
}

// The argument to the returned predicate must be the resolved target. Never
// promote the destination of a link *at* an official root to an official root.
export function builtinClassifier(home = homedir()) {
  const base = realDirectory(home) ?? resolve(home);
  const codex = realDirectory(join(base, '.codex')) ?? join(base, '.codex');
  const roots = [
    join(base, '.gemini/antigravity/builtin/skills'), join(codex, 'skills/.system'),
    join(base, '.claude/skills/.system'), join(base, 'AppData/Local/Programs/orca'),
    join(base, 'AppData/Roaming/orca/builtin/skills'),
  ];
  if (process.platform === 'win32') {
    for (const name of ['Program Files', 'Program Files (x86)']) roots.push(join(parse(base).root, name));
    for (const dir of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) if (dir) roots.push(resolve(dir));
  } else roots.push('/Applications');
  const prefixes = roots.map(pathKey);
  const plugins = pathKey(join(base, '.gemini/config/plugins')) + sep;
  const sessions = pathKey(join(base, 'AppData/Roaming/orca/agy-sessions')) + sep;
  return (realPath: string) => {
    const key = pathKey(realPath);
    if (prefixes.some(root => key === root || key.startsWith(root + sep))) return true;
    if (key.startsWith(plugins)) {
      const [plugin, skills] = key.slice(plugins.length).split(sep);
      return skills === 'skills' && !/^migrated(?:[-_]|$)/i.test(plugin);
    }
    if (!key.startsWith(sessions)) return false;
    const [, builtin, folder] = key.slice(sessions.length).split(sep);
    return builtin === 'builtin' && folder === 'skills';
  };
}

export function discoverSkillDirs({
  home = homedir(), cwd = process.cwd(), extraDirs = [], includeBuiltin = false,
}: DiscoveryOptions = {}): SkillDirectory[] {
  const roots = new Map<string, SkillDirectory>();
  const classify = builtinClassifier(home);
  function add(agent: SkillDirectory['agent'], dir: string) {
    const path = realDirectory(dir);
    if (!path) return;
    const builtin = classify(path);
    if (builtin && !includeBuiltin) return;
    const key = pathKey(path);
    if (!roots.has(key)) roots.set(key, { agent, path, builtin, readOnly: builtin });
  }

  const gemini = join(home, '.gemini');
  add('antigravity', join(gemini, 'antigravity/builtin/skills'));
  add('antigravity', join(gemini, 'config/skills'));
  const plugins = join(gemini, 'config/plugins');
  for (const name of optionalDirectory(() => readdirSync(plugins).sort()) ?? []) {
    add('antigravity', join(plugins, name, 'skills'));
  }
  const orca = join(home, 'AppData/Roaming/orca');
  add('antigravity', join(orca, 'builtin/skills'));
  const sessions = join(orca, 'agy-sessions');
  for (const name of optionalDirectory(() => readdirSync(sessions).sort()) ?? []) {
    add('antigravity', join(sessions, name, 'builtin/skills'));
  }
  for (const base of [home, cwd]) {
    add('claude', join(base, '.claude', 'skills'));
    add('codex', join(base, '.agents', 'skills'));
    add('cursor', join(base, '.cursor', 'rules'));
  }
  add('codex', join(home, '.codex', 'skills'));
  add('codex', join(home, '.codex/skills/.system'));
  add('claude', join(home, '.claude/skills/.system'));
  add('openclaw', join(home, '.openclaw', 'skills'));
  add('dsh', join(home, '.dsh', 'skills'));
  for (const dir of extraDirs) if (dir.trim()) add('extra', resolve(cwd, dir));
  return [...roots.values()];
}

export interface InstallTarget {
  id: string;
  label: string;
  path: string;
  exists: boolean;
  custom?: boolean;
}

function resolveTargetCandidate(dir: string): { path: string; exists: boolean } {
  const real = realDirectory(dir);
  if (real) return { path: real, exists: true };
  const resolved = resolve(dir);
  const parent = resolve(resolved, '..');
  const realParent = realDirectory(parent);
  if (realParent) {
    const leaf = resolved.slice(parent.length).replace(/^[\\/]+/, '');
    return { path: leaf ? join(realParent, leaf) : realParent, exists: false };
  }
  return { path: resolved, exists: false };
}

export function discoverInstallTargets(home = homedir(), customTargets: readonly CustomTarget[] = []): InstallTarget[] {
  const candidates: Array<{ id: string; label: string; dir: string; custom?: boolean }> = [
    { id: 'antigravity', label: 'Antigravity', dir: join(home, '.gemini', 'config', 'skills') },
    { id: 'codex', label: 'Codex', dir: join(home, '.codex', 'skills') },
    { id: 'claude', label: 'Claude', dir: join(home, '.claude', 'skills') },
    { id: 'orca', label: 'Orca', dir: join(home, '.agents', 'skills') },
    { id: 'cursor', label: 'Cursor', dir: join(home, '.cursor', 'rules') },
    { id: 'windsurf', label: 'Windsurf', dir: join(home, '.codeium', 'windsurf', 'memories') },
    { id: 'dsh', label: 'DeepSeek Harness', dir: join(home, '.dsh', 'skills') },
    { id: 'workbuddy', label: 'WorkBuddy', dir: join(home, '.workbuddy', 'skills') },
    { id: 'openclaw', label: 'OpenClaw', dir: join(home, '.openclaw', 'skills') },
  ];
  const result: InstallTarget[] = candidates.map(({ id, label, dir }) => ({
    id,
    label,
    ...resolveTargetCandidate(dir),
  }));
  const seen = new Set(result.map(item => pathKey(item.path)));
  for (const custom of customTargets) {
    const resolved = resolveTargetCandidate(custom.path);
    if (seen.has(pathKey(resolved.path))) continue;
    seen.add(pathKey(resolved.path));
    result.push({
      id: custom.id,
      label: custom.label,
      ...resolved,
      custom: true,
    });
  }
  return result;
}
