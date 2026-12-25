import { randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { LocalError } from './local-error.ts';

export function within(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}

// Inspect the actual directory entries, including dangling links and Windows junctions.
export function checkedPath(path: string) {
  if (!path.trim() || path.includes('\0') || path.split(/[\\/]/).includes('..')) throw new LocalError('本地路径为空或包含上级目录。');
  if (process.platform === 'win32') {
    const local = path.replace(/^[a-z]:[\\/]/i, '');
    if (/^[\\/]{2}/.test(path) || /[:*?"<>|]/.test(local) ||
        local.split(/[\\/]/).some(p => p !== '.' && /[. ]$/.test(p))) throw new LocalError('Windows 本地路径格式无效。');
  }
  const full = resolve(path);
  for (let p = full;; p = dirname(p)) {
    const stat = lstatSync(p, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) throw new LocalError('路径含有符号链接或硬链接（Unsafe link）。');
    if (p === dirname(p)) break;
  }
  return full;
}

// Resolve legitimate parent-chain directory junctions/symlinks (e.g. Windows
// .codex symlinked elsewhere) while still validating the resolved root and
// keeping inner-package traversal strictly lstat-based.
export function resolveBoundaryRoot(dir: string): string {
  if (!dir.trim() || dir.includes('\0') || dir.split(/[\\/]/).includes('..')) {
    throw new LocalError('本地路径为空或包含上级目录。');
  }
  const full = resolve(dir);
  if (existsSync(full)) return checkedPath(realpathSync.native(full));
  const tail: string[] = [];
  let current = full;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    tail.unshift(basename(current));
    current = parent;
  }
  const base = existsSync(current) ? realpathSync.native(current) : current;
  return checkedPath(tail.length ? join(base, ...tail) : base);
}

export function ensureDir(path: string) {
  mkdirSync(checkedPath(path), { recursive: true, mode: 0o700 });
  return checkedPath(path);
}

export function readOptional(path: string) {
  const stat = lstatSync(checkedPath(path), { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isFile()) throw new LocalError('目标需要是常规文件。');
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
