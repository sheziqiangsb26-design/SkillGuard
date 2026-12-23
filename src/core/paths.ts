import { readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { SkillDirectory } from './types.ts';

export function getPaths() {
  const home = resolve(process.env.SKILLGUARD_HOME || join(homedir(), '.skillguard'));
  const audit = join(home, 'audit');
  const canary = join(home, 'canary');
  return {
    home, audit, canary,
    quarantine: join(home, 'quarantine'),
    backups: join(home, 'backups'),
    config: join(home, 'config.json'),
    trustRegistry: join(home, 'trust-registry.json'),
    ledger: join(audit, 'ledger.jsonl'),
    hookWindow: join(audit, 'hook-window.json'),
    canaryHistory: join(canary, 'history.jsonl'),
  };
}

interface DiscoveryOptions {
  home?: string;
  cwd?: string;
  extraDirs?: readonly string[];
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

// Return existing search roots, not individual skills. A built-in alias stays read-only.
export function discoverSkillDirs({
  home = homedir(), cwd = process.cwd(), extraDirs = [],
}: DiscoveryOptions = {}): SkillDirectory[] {
  const roots = new Map<string, SkillDirectory>();
  function add(agent: SkillDirectory['agent'], dir: string, builtin = false) {
    const path = optionalDirectory(() =>
      statSync(dir).isDirectory() ? realpathSync.native(dir) : undefined
    );
    if (!path) return;
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    if (!roots.has(key)) roots.set(key, { agent, path, builtin, readOnly: builtin });
  }

  const gemini = join(home, '.gemini');
  add('antigravity', join(gemini, 'antigravity', 'builtin', 'skills'), true);
  const plugins = join(gemini, 'config', 'plugins');
  const names = optionalDirectory(() => readdirSync(plugins).sort()) ?? [];
  for (const name of names) add('antigravity', join(plugins, name, 'skills'));
  for (const base of [home, cwd]) {
    add('claude', join(base, '.claude', 'skills'));
    add('codex', join(base, '.agents', 'skills'));
    add('cursor', join(base, '.cursor', 'rules'));
  }
  add('codex', join(home, '.codex', 'skills'));
  add('openclaw', join(home, '.openclaw', 'skills'));
  for (const dir of extraDirs) {
    if (dir.trim()) add('extra', resolve(cwd, dir));
  }
  return [...roots.values()];
}
