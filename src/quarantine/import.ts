import { execFile, spawn, type SpawnOptionsWithoutStdio } from 'node:child_process';
import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { openPromise } from 'yauzl';
import { LocalError } from '../core/local-error.ts';
import { checkedPath, ensureDir, within } from '../core/storage.ts';
import { assetKind, isStaticFile } from '../scanner/assets.ts';

const maxBytes = 64 * 1024 * 1024;
const maxEntryBytes = 16 * 1024 * 1024;
const maxEntries = 32_768;
export const maxPackageDepth = 32;

export function packageBudget() {
  let entries = 0, nonStatic = 0, bytes = 0;
  return {
    entry() {
      if (++entries > maxEntries) throw new LocalError('导入项超过 32768 个。');
    },
    bytes(size: number) {
      if (!Number.isSafeInteger(size) || size < 0 || size > maxEntryBytes) throw new LocalError('单文件大小超过 16 MiB 或无效。');
      if ((bytes += size) > maxBytes) throw new LocalError('导入内容超过 64 MiB。');
    },
    file(isStatic: boolean) {
      if (!isStatic && ++nonStatic > 4096) throw new LocalError('非静态文件超过 4096 个。');
    },
  };
}

export function safeName(name: string) {
  if (!name || name.length > 240 || /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[. ]$/u.test(name) ||
      /^(?:\.git|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new LocalError('文件名不安全。');
  }
  return name;
}

export function copyTree(source: string, target: string, omitGit = false) {
  if (within(source, target) || within(target, source)) throw new LocalError('源目录和目标目录重叠。');
  checkedPath(source);
  checkedPath(target);
  checkDisk(dirname(target));
  const budget = packageBudget();
  function visit(dir: string, out: string, depth: number) {
    if (depth > maxPackageDepth) throw new LocalError('目录嵌套超过上限。');
    mkdirSync(out, { mode: 0o700 });
    const names = new Set<string>();
    for (const name of readdirSync(dir)) {
      if (omitGit && depth === 0 && name.toLowerCase() === '.git') {
        if (lstatSync(join(dir, name)).isSymbolicLink()) throw new LocalError('拒绝导入符号链接或特殊文件（link）。');
        continue;
      }
      const from = join(dir, safeName(name));
      const to = join(out, name);
      const key = name.normalize('NFC').toLowerCase();
      if (names.has(key)) throw new LocalError('同一目录存在跨平台重名文件。');
      names.add(key);
      budget.entry();
      const stat = lstatSync(from);
      if (stat.isDirectory()) visit(from, to, depth + 1);
      else {
        if (!stat.isFile() || stat.nlink !== 1) throw new LocalError('拒绝导入符号链接或特殊文件（link）。');
        budget.bytes(stat.size);
        budget.file(isStaticFile(name, from));
        copyFileSync(from, to, constants.COPYFILE_EXCL);
      }
    }
  }
  visit(source, target, 0);
}

async function extract(archive: string, payload: string) {
  if (lstatSync(archive).size > maxBytes) throw new LocalError('ZIP 文件超过 64 MiB。');
  const zip = await openPromise(archive, { strictFileNames: true, validateEntrySizes: true })
    .catch(() => { throw new LocalError('无法打开 ZIP 归档。'); });
  try {
    if (zip.entryCount > maxEntries) throw new LocalError('ZIP 导入项超过 32768 个。');
    checkDisk(dirname(payload));
    mkdirSync(payload, { mode: 0o700 });
    const seen = new Set<string>();
    const paths = new Map<string, { path: string; directory: boolean }>();
    const budget = packageBudget();
    let uncompressed = 0, compressed = 0;
    for await (const entry of zip.eachEntry()) {
      const folder = entry.fileName.endsWith('/');
      const parts = entry.fileName.replace(/\/$/, '').split('/').map(safeName);
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (entry.isEncrypted() || (kind && kind !== (folder ? 0x4000 : 0x8000)) ||
          parts.length > maxPackageDepth + Number(!folder) ||
          (folder && (entry.uncompressedSize !== 0 || entry.compressedSize > 16))) throw new LocalError('ZIP 含有不安全条目。');
      budget.bytes(entry.uncompressedSize);
      uncompressed += entry.uncompressedSize;
      compressed += entry.compressedSize;
      if (!Number.isSafeInteger(entry.compressedSize) || entry.compressedSize < 0 || compressed > maxBytes ||
          entry.uncompressedSize > Math.max(1024 * 1024, entry.compressedSize * 200) ||
          uncompressed > Math.max(1024 * 1024, compressed * 200)) throw new LocalError('ZIP 压缩比或压缩大小超过安全上限。');
      const file = join(payload, ...parts);
      const key = file.normalize('NFC').toLowerCase();
      if (!within(payload, file) || seen.has(key)) throw new LocalError('ZIP 路径越界或重复。');
      seen.add(key);
      let path = payload;
      for (const [index, part] of parts.entries()) {
        path = join(path, part);
        const directory = folder || index < parts.length - 1;
        const key = path.normalize('NFC').toLowerCase();
        const known = paths.get(key);
        if (known && (known.path !== path || known.directory !== directory)) {
          throw new LocalError('ZIP 目录存在跨平台重名或文件类型冲突。');
        }
        if (!known) {
          budget.entry();
          paths.set(key, { path, directory });
        }
      }
      ensureDir(folder ? file : dirname(file));
      if (folder) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const data: Buffer[] = [];
      let length = 0, crc = 0;
      for await (const chunk of stream) {
        if ((length += chunk.length) > entry.uncompressedSize) throw new LocalError('ZIP 条目超出声明大小。');
        crc = crc32(chunk, crc);
        data.push(chunk);
      }
      if (length !== entry.uncompressedSize || crc !== entry.crc32) throw new LocalError('ZIP 条目校验失败。');
      writeFileSync(file, Buffer.concat(data), { flag: 'wx', mode: 0o600 });
      budget.file(isStaticFile(parts.at(-1)!, file));
    }
  } catch (error) {
    if (error instanceof LocalError || (error as NodeJS.ErrnoException).code === 'ENOSPC') throw error;
    throw new LocalError('ZIP 归档读取或提取失败。');
  } finally { zip.close(); }
}

const maxGitMetadata = 16 * 1024 * 1024;

function checkDisk(cwd: string) {
  const volume = statfsSync(cwd, { bigint: true });
  if (volume.bavail * volume.bsize < BigInt(2 * maxBytes)) {
    throw new LocalError('隔离区剩余空间不足，已停止导入。');
  }
}

function checkGitFiles(cwd: string) {
  checkDisk(cwd);
  let count = 0, bytes = 0;
  function check(path: string, depth: number) {
    if (++count > maxEntries || depth > maxPackageDepth) throw new LocalError('Git 暂存项超过上限。');
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) check(join(path, name), depth + 1);
    } else if (!stat.isFile() || (bytes += stat.size) > maxBytes) {
      throw new LocalError('Git 裸仓库超过 64 MiB 或包含不支持的文件。');
    }
  }
  const archive = join(cwd, 'repository.zip');
  if ((lstatSync(archive, { throwIfNoEntry: false })?.size ?? 0) > maxBytes) {
    throw new LocalError('Git ZIP 归档超过 64 MiB。');
  }
  check(join(cwd, 'repository.git'), 0);
}

function git(args: string[], options: SpawnOptionsWithoutStdio & { cwd: string }, failure: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const windows = process.platform === 'win32';
    const child = spawn('git', args, { ...options, detached: !windows, stdio: ['ignore', 'pipe', 'ignore'] });
    const output: Buffer[] = [];
    let reason: Error | undefined, bytes = 0;
    function stop(error: Error) {
      if (reason) return;
      reason = error;
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (windows) {
        execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true },
          err => { if (err) child.kill('SIGKILL'); });
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }
    const timer = setTimeout(() => stop(new LocalError('Git 导入超时。')), 60_000);
    const monitor = setInterval(() => {
      try { checkGitFiles(options.cwd); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          stop(error instanceof LocalError ? error : new LocalError('无法核验 Git 暂存空间。'));
        }
      }
    }, 50);
    child.stdout.on('data', (chunk: Buffer) => {
      if ((bytes += chunk.length) > maxGitMetadata) stop(new LocalError('Git 目录清单超过上限。'));
      else output.push(chunk);
    });
    child.once('error', error => {
      reason ??= new LocalError((error as NodeJS.ErrnoException).code === 'ENOENT' ? '找不到 Git 可执行文件。' : failure);
    });
    child.once('close', code => {
      clearTimeout(timer);
      clearInterval(monitor);
      if (reason || code !== 0) return reject(reason ?? new LocalError(failure));
      try {
        checkGitFiles(options.cwd);
        resolve(Buffer.concat(output));
      } catch (error) { reject(error); }
    });
  });
}

function checkGitTree(data: Buffer) {
  const text = data.toString('utf8');
  if (!Buffer.from(text).equals(data)) throw new LocalError('Git 目录清单包含非 UTF-8 文件名。');
  const entries = text.split('\0').slice(0, -1);
  const budget = packageBudget();
  for (const entry of entries) {
    budget.entry();
    const row = /^(\d+) (blob|tree) [a-f0-9]+\s+(\d+|-)\t([^]+)$/.exec(entry);
    if (!row || !['040000', '100644', '100755'].includes(row[1])) {
      throw new LocalError('Git 仓库含有符号链接、子模块或不支持的对象。');
    }
    const parts = row[4].split('/');
    if (parts.length > maxPackageDepth + Number(row[2] === 'blob')) throw new LocalError('Git 目录嵌套超过上限。');
    parts.forEach(safeName);
    if (row[2] === 'blob') {
      budget.bytes(Number(row[3]));
      budget.file(Boolean(assetKind(parts.at(-1)!)));
    }
  }
}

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
  const options = { cwd, env, windowsHide: true };
  checkDisk(cwd);
  try {
    await git(['-c', 'http.followRedirects=false', '-c', 'credential.helper=',
      'clone', '--bare', '--depth=1', '--single-branch', '--no-tags', '--template=',
      '--', url.href, repo], options, 'Git 拉取失败，请确认仓库地址和访问权限。');
    checkGitTree(await git(['--git-dir', repo, 'ls-tree', '-r', '-t', '-l', '-z', 'HEAD'], options, 'Git 目录清单读取失败。'));
    await git(['--git-dir', repo, 'archive', '--format=zip', '--output', archive, 'HEAD'], options, 'Git 归档生成失败。');
    await extract(archive, payload);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(archive, { force: true });
  }
}

export async function importSource(source: string, payload: string) {
  if (!source.trim() || /^[-\s]|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(source)) throw new LocalError('来源地址或路径无效。');
  if (/^https:\/\//i.test(source)) {
    const url = URL.parse(source);
    if (!url || url.username || url.password || url.search || url.hash || /[\\\s]/.test(source)) {
      throw new LocalError('Git URL 必须是无凭据、查询参数和片段的 HTTPS 地址。');
    }
    await importGit(url, payload);
    return 'git';
  }
  const drivePath = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(source);
  if ((!drivePath && /^[a-z][\w+.-]*:/i.test(source)) || /^[\\/]{2}/.test(source)) {
    throw new LocalError('来源仅支持本机目录、ZIP 和 HTTPS Git 仓库。');
  }
  const local = checkedPath(source);
  const stat = lstatSync(local);
  if (stat.isDirectory()) {
    copyTree(local, payload, true);
    return 'directory';
  }
  if (!stat.isFile() || !/\.zip$/i.test(local)) throw new LocalError('来源需要是技能目录或 ZIP 文件。');
  await extract(local, payload);
  return 'zip';
}
