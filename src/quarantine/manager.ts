import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { z } from 'zod';
import { quarantineItemSchema } from '../core/api-contract.ts';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, ensureDir, locked, readOptional, within } from '../core/storage.ts';
import type { QuarantineItem } from '../core/types.ts';
import { scanSkillDir } from '../scanner/index.ts';
import { copyTree, importSource, safeName } from './import.ts';

const stamp = z.strictObject({
  path: z.string().refine(path => !isAbsolute(path) && !path.split(/[\\/]/).includes('..')),
  mtimeMs: z.number(), ctimeMs: z.number(), size: z.number(), directory: z.boolean(),
});
const registrySchema = z.array(z.strictObject({
  installedPath: z.string().refine(isAbsolute), sha256: z.string().regex(/^[0-9a-f]{64}$/),
  approvedAt: z.iso.datetime(), id: z.uuid(),
  stamps: z.array(stamp).optional(),
}));

export type TrustEntry = z.infer<typeof registrySchema>[number];

// Same ordered full-byte digest as a single scan, without rule execution or
// reading unrelated siblings. Directory stamps also detect new children.
export function trustSnapshot(installedPath: string) {
  const hash = createHash('sha256');
  const stamps: z.infer<typeof stamp>[] = [];
  function visit(path: string, file: string) {
    const stat = lstatSync(path);
    const directory = stat.isDirectory();
    if (!directory && (!stat.isFile() || stat.nlink > 1)) throw new Error('Unsafe installation link');
    stamps.push({ path: file, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, directory });
    if (directory) {
      for (const name of readdirSync(path).sort()) visit(join(path, name), file ? file + '/' + name : name);
    } else {
      const bytes = readFileSync(path);
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
    }
  }
  visit(checkedPath(installedPath), '');
  if (!stamps.some(s => s.path.toUpperCase() === 'SKILL.MD' && !s.directory)) throw new Error('Missing manifest');
  return { sha256: hash.digest('hex'), stamps };
}

export function readTrustRegistry(): TrustEntry[] {
  const data = readOptional(getPaths().trustRegistry);
  return data ? registrySchema.parse(JSON.parse(data.toString('utf8'))) : [];
}

function persist(entries: TrustEntry[]) {
  atomicWrite(getPaths().trustRegistry, JSON.stringify(registrySchema.parse(entries)));
}

export function persistTrustRegistryUnlocked(entries: TrustEntry[]) {
  persist(entries);
}

export function writeTrustRegistry(entries: TrustEntry[], options: { refreshOnly?: boolean } = {}) {
  locked(getPaths().trustRegistry, () => {
    if (!options.refreshOnly) return persist(entries);
    const current = readTrustRegistry();
    for (const record of current) {
      const match = entries.find(e => e.id === record.id && e.sha256 === record.sha256 && e.installedPath === record.installedPath);
      if (match?.stamps) record.stamps = match.stamps;
    }
    persist(current);
  });
}

function itemDir(id: string) {
  return checkedPath(join(getPaths().quarantine, z.uuid().parse(id)));
}

function save(item: QuarantineItem) {
  atomicWrite(join(itemDir(item.id), 'meta.json'), JSON.stringify(quarantineItemSchema.parse(item)));
}

export function getQuarantineItem(id: string): QuarantineItem {
  const data = readOptional(join(itemDir(id), 'meta.json'));
  if (!data) throw new Error('Unknown quarantine item');
  const item = quarantineItemSchema.parse(JSON.parse(data.toString('utf8')));
  if (item.id !== id || item.sha256 !== item.report.sha256) throw new Error('Invalid quarantine metadata');
  return item;
}

export function listQuarantineItems() {
  const root = ensureDir(getPaths().quarantine);
  return readdirSync(root).sort().filter(id => z.uuid().safeParse(id).success &&
    existsSync(join(itemDir(id), 'meta.json'))).map(getQuarantineItem);
}

function scan(path: string) {
  return scanSkillDir(checkedPath(path), { whitelist: false });
}

export async function fetchToQuarantine(source: string): Promise<QuarantineItem> {
  const id = randomUUID();
  ensureDir(getPaths().quarantine);
  const dir = itemDir(id);
  const payload = join(dir, 'payload');
  mkdirSync(dir, { mode: 0o700 });
  try {
    await importSource(source, payload);
    // Archives commonly contain a single wrapper directory.
    if (!existsSync(join(payload, 'SKILL.md'))) {
      const names = readdirSync(payload);
      if (names.length !== 1 || !lstatSync(join(payload, names[0])).isDirectory()) throw new Error('Missing SKILL.md');
      const wrapper = join(dir, 'wrapper');
      renameSync(payload, wrapper);
      renameSync(join(wrapper, names[0]), payload);
      rmSync(wrapper, { recursive: true });
    }
    const report = scan(payload);
    const item: QuarantineItem = {
      id, source, createdAt: new Date().toISOString(), sha256: report.sha256,
      skillName: report.skillName, status: 'quarantined', report,
    };
    save(item);
    return item;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

// targetDir is the approved Skills root. Never overwrite an existing installation.
export function approve(id: string, targetDir: string, options: { force?: boolean } = {}) {
  const { home, trustRegistry } = getPaths();
  return locked(trustRegistry, () => {
    const item = getQuarantineItem(id);
    if (item.status !== 'quarantined') throw new Error('Item already approved');
    const payload = join(itemDir(id), 'payload');
    const report = scan(payload);
    if (report.sha256 !== item.sha256 || item.skillName !== report.skillName) throw new Error('Payload changed');
    if ([report, item.report].some(r => r.rating === 'danger' || r.hits.some(hit => hit.isRedline)) && options.force !== true) {
      throw new Error('Dangerous skill requires force: true');
    }
    if (!isAbsolute(targetDir) || /^[\\/]{2}/.test(targetDir)) throw new Error('Expected absolute local Skills root');
    const target = checkedPath(targetDir);
    if (target === parse(target).root || within(home, target) || target.split(/[\\/]/).some(s => /^(?:\.git|\.ssh|startup)$/i.test(s))) {
      throw new Error('Unsafe install root');
    }
    const name = safeName(report.skillName);
    if (name.startsWith('.') || /^(?:hooks|startup|authorized_keys)$/i.test(name)) throw new Error('Unsafe skill name');
    const installedPath = checkedPath(join(target, name));
    if (within(home, installedPath) || existsSync(installedPath)) throw new Error('Install target unavailable');
    const previous = readTrustRegistry();
    if (previous.some(entry => resolve(entry.installedPath) === installedPath)) throw new Error('Existing trust record');
    ensureDir(target);
    const baseline = { installedPath, sha256: report.sha256, approvedAt: new Date().toISOString(), id };
    // The registry lock serializes approval, cleanup and reconciliation. Only
    // remove a directory that this transaction created exclusively.
    let created = false;
    try {
      const staging = join(target, '.skillguard-' + randomUUID());
      try {
        copyTree(payload, staging);
        if (trustSnapshot(staging).sha256 !== baseline.sha256) throw new Error('Installation changed');
        if (lstatSync(installedPath, { throwIfNoEntry: false })) throw new Error('Target exists');
        renameSync(staging, installedPath);
        created = true;
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
      const snapshot = trustSnapshot(installedPath);
      if (snapshot.sha256 !== baseline.sha256) throw new Error('Installation changed');
      persist([...previous, { ...baseline, stamps: snapshot.stamps }]);
      save({ ...item, status: 'approved', targetInstallDir: installedPath });
      return { ok: true as const, installedPath };
    } catch (error) {
      if (created) rmSync(installedPath, { recursive: true, force: true });
      persist(previous);
      throw error;
    }
  });
}

export class QuarantineDistillRefusal extends Error {}

// Resolve a non-danger quarantine item's payload for direct rule distillation without installing.
export function getQuarantinePayloadForDistill(id: string) {
  const item = getQuarantineItem(id);
  const payloadPath = checkedPath(join(itemDir(id), 'payload'));
  const report = scan(payloadPath);
  if (report.sha256 !== item.sha256 || report.skillName !== item.skillName) {
    throw new QuarantineDistillRefusal('隔离区载荷已发生变化，已拒绝蒸馏。');
  }
  if ([report, item.report].some(r => r.rating === 'danger' || r.hits.some(hit => hit.isRedline))) {
    throw new QuarantineDistillRefusal('危险或命中红线的隔离项严禁直通蒸馏。');
  }
  return { item, payloadPath, report };
}

export function purge(id: string) {
  return locked(getPaths().trustRegistry, () => {
    getQuarantineItem(id);
    rmSync(itemDir(id), { recursive: true });
    return { ok: true as const };
  });
}
