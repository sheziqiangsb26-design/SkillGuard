import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, ensureDir, locked, readOptional, within } from '../core/storage.ts';

const record = z.record(z.string(), z.unknown());
const metadata = z.strictObject({
  target: z.string(), existed: z.boolean(), mode: z.number(), sha256: z.string(),
});
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

function validate(path: string) {
  const target = checkedPath(path);
  if (basename(target) !== 'hooks.json' || within(getPaths().home, target)) throw new Error('Expected host hooks.json');
  return target;
}

function backup(target: string, original?: Buffer) {
  const root = ensureDir(getPaths().backups);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  let dir = join(root, stamp);
  for (let n = 1; ; n++) {
    try { mkdirSync(dir, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      dir = join(root, stamp + '-' + n);
    }
  }
  const backupPath = join(dir, 'hooks.json');
  const bytes = original ?? Buffer.alloc(0);
  const mode = original ? lstatSync(target).mode & 0o777 : 0o600;
  writeFileSync(backupPath, bytes, { mode: 0o600, flag: 'wx', flush: true });
  atomicWrite(join(dir, 'hooks-meta.json'), JSON.stringify({
    target, mode, existed: !!original, sha256: digest(bytes),
  }));
  return { backupPath, mode };
}

function command() {
  const file = fileURLToPath(import.meta.url);
  const script = join(dirname(file), 'hook-guard' + extname(file));
  const runtime = process.execPath;
  if (/["\x60$%!\r\n]/.test(runtime + script)) throw new Error('Unsafe hook executable path');
  return '"' + runtime + '" ' + (script.endsWith('.ts') ? '--experimental-strip-types ' : '') + '"' + script + '"';
}

function change(path: string, install: boolean) {
  const target = validate(path);
  return locked(target, () => {
    const original = readOptional(target);
    const config = original ? record.parse(JSON.parse(original.toString('utf8').replace(/^\ufeff/, ''))) : {};
    const hooks = config.hooks === undefined ? {} : record.parse(config.hooks);
    const groups = hooks.PreToolUse === undefined ? [] : z.array(record).parse(hooks.PreToolUse);
    const cmd = command();
    const other = groups.filter(group => {
      const children = group.hooks;
      return !(['Bash|Shell|PowerShell|Write|Edit|MultiEdit', 'Bash|Shell|PowerShell|Write|Edit|MultiEdit|Read'].includes(String(group.matcher)) &&
        Array.isArray(children) && children.length === 1 && children[0]?.type === 'command' && children[0]?.command === cmd);
    });
    if (install) other.push({
      matcher: 'Bash|Shell|PowerShell|Write|Edit|MultiEdit|Read', hooks: [{ type: 'command', command: cmd }],
    });
    if (!install && other.length === groups.length) return { changed: false, backupPath: undefined };
    const { backupPath, mode } = backup(target, original);
    const next = { ...config, hooks: { ...hooks, PreToolUse: other } };
    atomicWrite(target, JSON.stringify(next, null, 2) + '\n', mode);
    return { changed: true, backupPath };
  });
}

export function installHook(path: string) { return change(path, true); }
export function uninstallHook(path: string) { return change(path, false); }

export function rollbackHook(backupPath: string) {
  const file = checkedPath(backupPath);
  const dir = dirname(file);
  if (dirname(dir) !== resolve(getPaths().backups) || !/^\d{8}-\d{6}(?:-\d+)?$/.test(basename(dir))
    || basename(file) !== 'hooks.json') throw new Error('Invalid backup path');
  const saved = readOptional(file);
  const meta = metadata.parse(JSON.parse(readOptional(join(dir, 'hooks-meta.json'))?.toString('utf8') ?? 'null'));
  if (!saved || digest(saved) !== meta.sha256) throw new Error('Invalid backup content');
  const target = validate(meta.target);
  return locked(target, () => {
    const current = readOptional(target);
    const undo = backup(target, current);
    if (meta.existed) atomicWrite(target, saved, meta.mode);
    else rmSync(target, { force: true });
    return { ok: true as const, targetPath: target, backupPath: undo.backupPath };
  });
}
