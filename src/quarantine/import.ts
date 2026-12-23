import { execFile } from 'node:child_process';
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { crc32 } from 'node:zlib';
import { openPromise } from 'yauzl';
import { checkedPath, ensureDir, within } from '../core/storage.ts';

const maxBytes = 64 * 1024 * 1024;
const maxFiles = 4096;
const maxDepth = 32;

export function safeName(name: string) {
  if (!name || name.length > 240 || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) ||
      /^(?:\.git|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error('Unsafe file name');
  }
  return name;
}

export function copyTree(source: string, target: string, omitGit = false) {
  if (within(source, target) || within(target, source)) throw new Error('Overlapping directories');
  checkedPath(source);
  checkedPath(target);
  let size = 0, count = 0;
  function visit(dir: string, out: string, depth: number) {
    if (depth > maxDepth) throw new Error('Directory nesting limit');
    mkdirSync(out, { mode: 0o700 });
    for (const name of readdirSync(dir)) {
      if (omitGit && depth === 0 && name === '.git') continue;
      const from = join(dir, safeName(name));
      const to = join(out, name);
      if (++count > maxFiles) throw new Error('Too many entries');
      const stat = lstatSync(from);
      if (stat.isDirectory()) visit(from, to, depth + 1);
      else {
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe link or special file');
        if ((size += stat.size) > maxBytes) throw new Error('Size limit exceeded');
        copyFileSync(from, to, constants.COPYFILE_EXCL);
      }
    }
  }
  visit(source, target, 0);
}

async function extract(archive: string, payload: string) {
  if (lstatSync(archive).size > maxBytes) throw new Error('Archive too large');
  const zip = await openPromise(archive, { strictFileNames: true, validateEntrySizes: true });
  try {
    if (zip.entryCount > maxFiles) throw new Error('Too many ZIP entries');
    mkdirSync(payload, { mode: 0o700 });
    const seen = new Set<string>();
    let size = 0;
    for await (const entry of zip.eachEntry()) {
      const folder = entry.fileName.endsWith('/');
      const parts = entry.fileName.replace(/\/$/, '').split('/').map(safeName);
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (entry.isEncrypted() || (kind && kind !== (folder ? 0x4000 : 0x8000)) ||
          parts.length > maxDepth || !Number.isSafeInteger(entry.uncompressedSize) ||
          (size += entry.uncompressedSize) > maxBytes) throw new Error('Unsafe ZIP entry');
      const file = join(payload, ...parts);
      const key = file.normalize('NFC').toLowerCase();
      if (!within(payload, file) || seen.has(key)) throw new Error('Unsafe ZIP path');
      seen.add(key);
      ensureDir(folder ? file : dirname(file));
      if (folder) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const data: Buffer[] = [];
      let length = 0, crc = 0;
      for await (const chunk of stream) {
        if ((length += chunk.length) > entry.uncompressedSize) throw new Error('ZIP overflow');
        crc = crc32(chunk, crc);
        data.push(chunk);
      }
      if (length !== entry.uncompressedSize || crc !== entry.crc32) throw new Error('ZIP checksum mismatch');
      writeFileSync(file, Buffer.concat(data), { flag: 'wx', mode: 0o600 });
    }
  } finally { zip.close(); }
}

const run = promisify(execFile);
async function importGit(url: URL, payload: string) {
  const cwd = dirname(payload);
  const repo = join(cwd, 'repository.git');
  const archive = join(cwd, 'repository.zip');
  // No checkout, hooks, recursive submodules, local transports or inherited Git config.
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    HOME: cwd, XDG_CONFIG_HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'https', GIT_LFS_SKIP_SMUDGE: '1',
  };
  const options = { cwd, env, windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 };
  try {
    await run('git', ['-c', 'http.followRedirects=false', '-c', 'credential.helper=',
      'clone', '--bare', '--depth=1', '--single-branch', '--no-tags', '--template=',
      '--', url.href, repo], options);
    await run('git', ['--git-dir', repo, 'archive', '--format=zip', '--output', archive, 'HEAD'], options);
    await extract(archive, payload);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(archive, { force: true });
  }
}

export async function importSource(source: string, payload: string) {
  if (!source.trim() || /^[-\s]|[\x00-\x1f]/.test(source)) throw new Error('Invalid source');
  if (/^https:\/\//i.test(source)) {
    const url = new URL(source);
    if (url.username || url.password || url.search || url.hash || /[\\\s]/.test(source)) throw new Error('Invalid Git URL');
    return importGit(url, payload);
  }
  const drivePath = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(source);
  if ((!drivePath && /^[a-z][\w+.-]*:/i.test(source)) || /^[\\/]{2}/.test(source)) {
    throw new Error('Unsupported source protocol');
  }
  const local = checkedPath(source);
  const stat = lstatSync(local);
  if (stat.isDirectory()) return copyTree(local, payload, true);
  if (!stat.isFile() || !/\.zip$/i.test(local)) throw new Error('Expected skill directory or ZIP');
  return extract(local, payload);
}
