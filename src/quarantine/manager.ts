import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join, parse } from 'node:path';
import { z } from 'zod';
import { quarantineItemSchema } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths, pathKey } from '../core/paths.ts';
import { atomicWrite, checkedPath, ensureDir, locked, readOptional, within } from '../core/storage.ts';
import type { QuarantineItem, RuleHit, ScanReport, SubSkill } from '../core/types.ts';
import { scanSkillDir } from '../scanner/index.ts';
import { assetKind, hashAsset, isStaticFile } from '../scanner/assets.ts';
import { checkBundleDependencies, discoverBundle, hasManifest, skillPath } from './bundle.ts';
import { copyTree, importSource, maxPackageDepth, packageBudget, safeName } from './import.ts';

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
function treeSnapshot(path: string, assetHits?: RuleHit[]) {
  const hash = createHash('sha256');
  const stamps: z.infer<typeof stamp>[] = [];
  const budget = packageBudget();
  function visit(path: string, file: string) {
    const stat = lstatSync(path);
    const directory = stat.isDirectory();
    if (!directory && (!stat.isFile() || stat.nlink > 1)) throw new LocalError('安装目录含有不安全链接（link）。');
    if (file) budget.entry();
    if (file.split('/').length > maxPackageDepth + Number(!directory)) throw new LocalError('安装目录的深度超过上限。');
    stamps.push({ path: file, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, size: stat.size, directory });
    if (directory) {
      for (const name of readdirSync(path).sort()) visit(join(path, name), file ? file + '/' + name : name);
    } else {
      budget.bytes(stat.size);
      budget.file(isStaticFile(file, path));
      if (assetHits && assetKind(file)) {
        hash.update(JSON.stringify([file, stat.size]));
        const hit = hashAsset(path, file, stat.size, hash);
        if (hit) assetHits.push(hit);
        return;
      }
      const bytes = readFileSync(path);
      if (bytes.length !== stat.size) throw new LocalError('文件在校验期间发生变化。');
      hash.update(JSON.stringify([file, bytes.length])).update(bytes);
    }
  }
  visit(checkedPath(path), '');
  return { sha256: hash.digest('hex'), stamps };
}

export function trustSnapshot(installedPath: string) {
  const snapshot = treeSnapshot(installedPath);
  if (!snapshot.stamps.some(s => s.path.toUpperCase() === 'SKILL.MD' && !s.directory)) throw new LocalError('缺少 SKILL.md。');
  return snapshot;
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
  if (!data) throw new LocalError('隔离项不存在。');
  const item = quarantineItemSchema.parse(JSON.parse(data.toString('utf8')));
  if (item.id !== id || item.sha256 !== item.report.sha256 || (item.kind === 'bundle') !== Boolean(item.subSkills)) {
    throw new LocalError('隔离项元数据不一致。');
  }
  const skills = item.subSkills ?? [];
  if (new Set(skills.map(skill => skill.subId)).size !== skills.length ||
      new Set(skills.map(skill => canonicalName(skill.relPath))).size !== skills.length ||
      skills.some(skill => skill.report.skillName !== skill.name)) {
    throw new LocalError('合集子技能元数据不一致。');
  }
  return item;
}

export function listQuarantineItems() {
  const root = ensureDir(getPaths().quarantine);
  return readdirSync(root).sort().filter(id => z.uuid().safeParse(id).success &&
    existsSync(join(itemDir(id), 'meta.json'))).map(getQuarantineItem);
}

function scan(path: string, bundled = false) {
  const dir = checkedPath(path);
  if (!hasManifest(dir)) throw new LocalError('缺少常规 SKILL.md 文件。');
  const snapshot = trustSnapshot(dir);
  const report = scanSkillDir(dir, { whitelist: false, agentsText: '', comparePeers: !bundled });
  if (report.sha256 !== snapshot.sha256) throw new LocalError('隔离区载荷在扫描期间发生变化（changed）。');
  return report;
}

const canonicalName = (name: string) => name.normalize('NFKC').trim().toLowerCase();
const ratings = ['danger', 'caution', 'good', 'excellent'] as const;
export const isDangerousReport = (report: ScanReport) =>
  report.rating === 'danger' || report.hits.some(hit => hit.isRedline);

function bundleReport(id: string, payload: string, sha256: string, skills: SubSkill[], sharedHits: RuleHit[]): ScanReport {
  const worst = skills.reduce((a, b) => ratings.indexOf(a.report.rating) <= ratings.indexOf(b.report.rating) ? a : b).report;
  const securityScore = Math.min(...skills.map(skill => skill.report.securityScore));
  return {
    id, sha256, skillName: '合集', sourcePath: payload, scannedAt: new Date().toISOString(),
    rating: sharedHits.length ? 'danger' : worst.rating, securityScore: sharedHits.length ? Math.min(35, securityScore) : securityScore,
    efficiencyScore: Math.min(...skills.map(skill => skill.report.efficiencyScore)),
    estimatedTokens: skills.reduce((sum, skill) => sum + skill.report.estimatedTokens, 0),
    hits: [...sharedHits, ...skills.flatMap(skill => skill.report.hits.map(hit => ({ ...hit, file: skill.relPath + '/' + hit.file })))],
    outboundDomains: [...new Set(skills.flatMap(skill => skill.report.outboundDomains ?? []))].sort(),
    summaryPoints: sharedHits.length ? [...new Set(sharedHits.map(hit => hit.plainReason))].slice(0, 3) : worst.summaryPoints,
    quarantined: true, tokenCost: 0,
  };
}

export async function fetchToQuarantine(source: string): Promise<QuarantineItem> {
  const id = randomUUID();
  ensureDir(getPaths().quarantine);
  const dir = itemDir(id);
  const payload = join(dir, 'payload');
  mkdirSync(dir, { mode: 0o700 });
  try {
    const format = await importSource(source, payload);
    if (!hasManifest(payload) && format === 'zip' &&
      !['.claude-plugin', 'plugin.json', 'skills.json'].some(path => existsSync(join(payload, path)))) {
      const names = readdirSync(payload);
      if (names.length === 1 && lstatSync(join(payload, names[0])).isDirectory() &&
        (hasManifest(join(payload, names[0])) || ['.claude-plugin', 'plugin.json', 'skills.json']
          .some(path => existsSync(join(payload, names[0], path))))) {
        const wrapper = join(dir, 'wrapper');
        renameSync(payload, wrapper);
        renameSync(join(wrapper, names[0]), payload);
        rmSync(wrapper, { recursive: true });
      }
    }
    const base = { id, source, createdAt: new Date().toISOString(), status: 'quarantined' as const };
    let item: QuarantineItem;
    if (hasManifest(payload)) {
      const report = scan(payload);
      item = { ...base, kind: 'single', sha256: report.sha256, skillName: report.skillName, report };
    } else {
      const assetHits: RuleHit[] = [];
      const sha256 = treeSnapshot(payload, assetHits).sha256;
      const subSkills = discoverBundle(payload).map(({ dir, relPath }): SubSkill => {
        checkBundleDependencies(dir, payload);
        const report = scan(dir, true);
        return { subId: randomUUID(), name: report.skillName, relPath, report, status: 'quarantined' };
      });
      if (treeSnapshot(payload).sha256 !== sha256) throw new LocalError('合集载荷在扫描期间发生变化（changed）。');
      const sharedHits = assetHits.filter(hit => !subSkills.some(skill => hit.file.startsWith(skill.relPath + '/')));
      const report = bundleReport(id, payload, sha256, subSkills, sharedHits);
      item = { ...base, kind: 'bundle', sha256, skillName: report.skillName, report, subSkills };
    }
    save(item);
    return item;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function findSubSkill(item: QuarantineItem, selection: string | undefined) {
  const skills = item.subSkills ?? [];
  const byId = skills.find(skill => skill.subId === selection);
  if (byId) return byId;
  const names = skills.filter(skill => canonicalName(skill.name) === canonicalName(selection ?? ''));
  if (names.length > 1) throw new LocalError('合集内有同名子技能，请指定 UUID。');
  if (!names.length) throw new LocalError('请提供合集内有效的子技能编号或名称。');
  return names[0];
}

function verifiedSkill(payload: string, expected: ScanReport, sub?: SubSkill) {
  const directory = sub ? skillPath(payload, sub.relPath) : checkedPath(payload);
  const report = scan(directory, Boolean(sub));
  if (report.sha256 !== expected.sha256 || report.skillName !== expected.skillName) {
    throw new LocalError('隔离区载荷已发生变化（changed）。');
  }
  if (sub) checkBundleDependencies(directory, payload);
  return { directory, report, dangerous: isDangerousReport(report) || isDangerousReport(expected) };
}

export class QuarantineApprovalRefusal extends LocalError {}

// targetDir / options.targetDirs are approved Skills roots. Keep each sub-skill's own trust baseline.
export function approve(
  id: string,
  targetDir: string | undefined,
  options: { force?: boolean; subSkills?: string[]; targetDirs?: string[] } = {},
) {
  const { home, trustRegistry } = getPaths();
  return locked(trustRegistry, () => {
    const item = getQuarantineItem(id);
    if (item.status !== 'quarantined') throw new LocalError('隔离项已处理。');
    const payload = join(itemDir(id), 'payload');
    const isBundle = item.kind === 'bundle';
    if (isBundle && !options.subSkills?.length) throw new LocalError('请明确选择要安装的合集子技能。');
    if (!isBundle && options.subSkills !== undefined) throw new LocalError('单技能不接受子技能选项。');
    const selected = [...new Set(options.subSkills?.map(key => findSubSkill(item, key)) ?? [undefined])];
    if (selected.some(skill => skill && skill.status !== 'quarantined')) throw new LocalError('选中的子技能已处理。');
    const sources = selected.map(sub => verifiedSkill(payload, sub?.report ?? item.report, sub));
    if (sources.some(source => source.dangerous) && (isBundle || options.force !== true)) {
      throw new QuarantineApprovalRefusal(isBundle ? '危险子技能已独立锁定，无法放行。' : '危险技能需要本地人工确认并指定 --force。');
    }
    const rawTargets = [...(options.targetDirs ?? []), ...(targetDir?.trim() ? [targetDir] : [])]
      .map(dir => dir.trim())
      .filter(Boolean);
    if (!rawTargets.length) throw new LocalError('请至少指定一个目标安装目录。');
    const targets: string[] = [];
    const seenTargets = new Set<string>();
    for (const rawTarget of rawTargets) {
      if (!isAbsolute(rawTarget) || /^[\\/]{2}/.test(rawTarget)) {
        throw new LocalError('安装目标必须是本机技能目录的绝对路径。');
      }
      const target = checkedPath(rawTarget);
      if (target === parse(target).root || within(home, target) || target.split(/[\\/]/).some(s => /^(?:\.git|\.ssh|startup)$/i.test(s))) {
        throw new LocalError('安装目标目录不安全。');
      }
      const key = pathKey(target);
      if (!seenTargets.has(key)) {
        seenTargets.add(key);
        targets.push(target);
      }
    }
    const previous = readTrustRegistry();
    const planned: Array<{
      target: string;
      source: (typeof sources)[number];
      sub?: SubSkill;
      installedPath: string;
      stagingPath: string;
    }> = [];
    for (const target of targets) {
      const occupiedNames = new Set(existsSync(target) ? readdirSync(target).map(canonicalName) : []);
      for (const [i, source] of sources.entries()) {
        const name = safeName(source.report.skillName);
        if (name.startsWith('.') || /^(?:hooks|startup|authorized_keys)$/i.test(name)) {
          throw new LocalError('技能名称不适合直接安装。');
        }
        const path = checkedPath(join(target, name));
        const key = canonicalName(name);
        if (within(home, path) || occupiedNames.has(key) || existsSync(path)) {
          throw new LocalError('安装目标已存在或不可用。');
        }
        occupiedNames.add(key);
        if (previous.some(entry => pathKey(entry.installedPath) === pathKey(path))) {
          throw new LocalError('安装目标已有信任记录。');
        }
        planned.push({
          target,
          source,
          sub: selected[i],
          installedPath: path,
          stagingPath: join(target, '.skillguard-' + randomUUID()),
        });
      }
    }
    for (const target of targets) ensureDir(target);
    const approvedAt = new Date().toISOString();
    const created: string[] = [];
    let persisted = false;
    const existingRegistry = existsSync(trustRegistry);
    try {
      for (const plan of planned) {
        copyTree(plan.source.directory, plan.stagingPath);
        if (trustSnapshot(plan.stagingPath).sha256 !== plan.source.report.sha256) {
          throw new LocalError('暂存副本哈希与扫描结果不一致。');
        }
      }
      const entries = planned.map((plan): TrustEntry => {
        if (lstatSync(plan.installedPath, { throwIfNoEntry: false })) {
          throw new LocalError('安装目标已被占用。');
        }
        renameSync(plan.stagingPath, plan.installedPath);
        created.push(plan.installedPath);
        const snapshot = trustSnapshot(plan.installedPath);
        if (snapshot.sha256 !== plan.source.report.sha256) {
          throw new LocalError('安装副本哈希与扫描结果不一致。');
        }
        return { installedPath: plan.installedPath, id: plan.sub?.subId ?? id, approvedAt, ...snapshot };
      });
      persist([...previous, ...entries]);
      persisted = true;
      const subSkills = item.subSkills?.map(skill => selected.includes(skill) ? { ...skill, status: 'approved' as const } : skill);
      const status = subSkills?.some(skill => skill.status === 'quarantined') ? 'quarantined' : 'approved';
      const installedPaths = planned.map(plan => plan.installedPath);
      save(isBundle ? { ...item, status, subSkills } : { ...item, status, targetInstallDir: installedPaths[0] });
      return {
        ok: true as const,
        installedPath: installedPaths[0],
        ...(isBundle || targets.length > 1 ? { installedPaths } : {}),
      };
    } catch (error) {
      for (const path of created.reverse()) rmSync(path, { recursive: true, force: true });
      if (persisted) {
        if (existingRegistry) persist(previous);
        else rmSync(trustRegistry, { force: true });
      }
      throw error;
    } finally {
      for (const plan of planned) rmSync(plan.stagingPath, { recursive: true, force: true });
    }
  });
}

export class QuarantineDistillRefusal extends LocalError {}

// Resolve a non-danger quarantine item's payload for direct rule distillation without installing.
export function getQuarantinePayloadForDistill(id: string, subSkill?: string) {
  const item = getQuarantineItem(id);
  const sub = item.kind === 'bundle' ? findSubSkill(item, subSkill) : undefined;
  if (!sub && subSkill !== undefined) throw new QuarantineDistillRefusal('单技能不接受子技能选项。');
  if (sub?.status === 'purged') throw new QuarantineDistillRefusal('该子技能已粉碎。');
  const { directory: payloadPath, report, dangerous } = verifiedSkill(join(itemDir(id), 'payload'), sub?.report ?? item.report, sub);
  if (dangerous) {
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
