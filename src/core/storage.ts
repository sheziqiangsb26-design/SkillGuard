import { randomUUID } from 'node:crypto';
import {
  lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export function within(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

// Inspect the actual directory entries, including dangling links and Windows junctions.
export function checkedPath(path: string) {
  if (!path.trim() || path.includes('\0') || path.split(/[\\/]/).includes('..')) throw new Error('Unsafe path');
  if (process.platform === 'win32') {
    const local = path.replace(/^[a-z]:[\\/]/i, '');
    if (/^[\\/]{2}/.test(path) || /[:*?"<>|]/.test(local) ||
        local.split(/[\\/]/).some(p => p !== '.' && /[. ]$/.test(p))) throw new Error('Unsafe Windows path');
  }
  const full = resolve(path);
  for (let p = full;; p = dirname(p)) {
    const stat = lstatSync(p, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) throw new Error('Unsafe link: ' + p);
    if (p === dirname(p)) break;
  }
  return full;
}

export function ensureDir(path: string) {
  mkdirSync(checkedPath(path), { recursive: true, mode: 0o700 });
  return checkedPath(path);
}

export function readOptional(path: string) {
  const stat = lstatSync(checkedPath(path), { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new Error('Expected regular file');
  return readFileSync(path);
}

export function atomicWrite(path: string, data: string | Buffer, mode = 0o600) {
  ensureDir(dirname(path));
  checkedPath(path);
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, data, { mode, flag: 'wx', flush: true });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

// Short, synchronous critical sections across hook processes. A stale lock fails closed.
export function locked<T>(path: string, action: () => T): T {
  ensureDir(dirname(path));
  const lock = checkedPath(path + '.lock');
  const deadline = Date.now() + 5000;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try { mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || Date.now() >= deadline) throw error;
      Atomics.wait(pause, 0, 0, 10);
    }
  }
  try { return action(); } finally { rmdirSync(lock); }
}
