import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { SkillLesson } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, ensureDir, locked, readOptional, within } from '../core/storage.ts';
import type { DistillRuleCard } from '../core/types.ts';
import { getQuarantinePayloadForDistill } from '../quarantine/manager.ts';
import { inventoryPaths, scanRuleText, type ScanOptions } from '../scanner/index.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { analyzeSkills, distillLimit, distillSelection, managedBegin as begin, managedEnd as end,
  mergeConversationRules } from './extractor.ts';
import { cleanDraft, draftLessons, equivalentRules, selectSkillLessons, withDraftPromotion, withLessonPromotion } from './lessons.ts';

const payloadName = 'distill-original';
const stampPattern = /^\d{8}-\d{6}(?:-\d+)?$/;
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const metadata = z.strictObject({
  target: z.string().refine(isAbsolute), existed: z.boolean(), mode: z.int().min(0).max(0o777),
  originalHash: digestSchema, writtenHash: digestSchema.nullable(),
});
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

function targetFile(path: string) {
  const target = checkedPath(path);
  const ext = extname(target).toLowerCase();
  if (within(getPaths().home, target) ||
      !(/^\.(?:md|markdown|mdx|txt|adoc|rst)$/.test(ext) || /^README$/i.test(basename(target)))) {
    throw new LocalError('请选择 SkillGuard 数据目录之外的文本规则文档。');
  }
  return target;
}

function managedBlock(text: string) {
  if (!text.includes(begin) && !text.includes(end)) return;
  const opening = [...text.matchAll(/^\ufeff?[ \t]*<!-- skillguard:rules:begin -->[ \t]*(?:\r\n|\n|\r|$)/gm)];
  const closing = [...text.matchAll(/^[ \t]*<!-- skillguard:rules:end -->[ \t]*(?=\r\n|\n|\r|$)/gm)];
  if (opening.length !== 1 || closing.length !== 1 ||
      text.indexOf(begin) !== text.lastIndexOf(begin) || text.indexOf(end) !== text.lastIndexOf(end) ||
      opening[0].index + opening[0][0].length > closing[0].index) {
    throw new LocalError('托管区块标记有误，请检查起止位置。');
  }
  const start = opening[0].index + opening[0][0].length, finish = closing[0].index;
  return { start, finish, body: text.slice(start, finish).replace(/\r\n?/g, '\n').trim() };
}

const managed = (content: string) => [begin, ...(content ? [content] : []), end, ''].join('\n');

function prepare(cards: DistillRuleCard[], target: string, original: Buffer | undefined, conversation = false) {
  const text = original?.toString('utf8') ?? '';
  if (original && (!original.equals(Buffer.from(text)) || text.includes('\0'))) throw new LocalError('目标文档需要使用 UTF-8 文本格式。');
  const eol = text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const content = cards.map(card => card.content.trim()).filter(Boolean).join('\n\n');
  const managedMarkdown = managed(content);
  const estimatedTokens = estimateTokens(managedMarkdown);
  if (content.includes(begin) || content.includes(end)) throw new LocalError('规则卡片不能包含托管标记。');
  if (estimatedTokens > distillLimit) {
    throw new DistillRefusal('托管规则连同标记超过 600 词元预算。');
  }
  if (scanRuleText(content).some(hit => conversation ? hit.isRedline : hit.category !== 'R7_BLOAT')) {
    throw new DistillRefusal('合成规则未通过二次安检。');
  }
  const body = content.replace(/\r\n?|\n/g, eol);
  const previous = managedBlock(text);
  let output: string;
  if (!original && basename(target).toLowerCase() === 'skill.md') {
    const name = cards[0]?.sourceSkill.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '').slice(0, 48).replace(/-$/, '') || 'distilled-skill';
    output = ['---', 'name: ' + name, 'description: Selected rules for ' + name + '.', '---', '', body]
      .join(eol).trimEnd() + eol;
  } else {
    if (previous) {
      output = text.slice(0, previous.start) + (body ? body + eol : '') + text.slice(previous.finish);
    } else {
      const separator = text && text !== '\ufeff' && !/[\r\n]$/.test(text) ? eol : '';
      output = text + separator + [begin, ...(body ? [body] : []), end, ''].join(eol);
    }
  }
  const before = previous && managed(scanRuleText(previous.body).some(hit => hit.isRedline) ? '[旧规则含红线，已隐藏]' : previous.body);
  return { output, estimatedTokens, managedMarkdown, reviewDiff: unifiedDiff(basename(target), before, managedMarkdown) };
}

function unifiedDiff(path: string, original: string | undefined, output: string) {
  if (original === output) return '';
  const before = original?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const after = output.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let prefix = 0, suffix = 0;
  const length = Math.min(before.length, after.length);
  while (prefix < length && before[prefix] === after[prefix]) prefix++;
  while (prefix + suffix < length && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  const start = Math.max(0, prefix - 3);
  const oldEnd = before.length - suffix, newEnd = after.length - suffix;
  const context = Math.min(3, suffix);
  const range = (count: number) => count === 1 ? String(start + 1) : (count ? start + 1 : start) + ',' + count;
  const label = JSON.stringify(path);
  const rows = [
    '--- ' + (original === undefined ? '/dev/null' : label) + '\n', '+++ ' + label + '\n',
    '@@ -' + range(oldEnd + context - start) + ' +' + range(newEnd + context - start) + ' @@\n',
  ];
  function add(lines: string[], marker: string) {
    for (const line of lines) rows.push(marker + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n'));
  }
  add(before.slice(start, prefix), ' ');
  add(before.slice(prefix, oldEnd), '-');
  add(after.slice(prefix, newEnd), '+');
  add(before.slice(oldEnd, oldEnd + context), ' ');
  return rows.join('');
}

function planHash(target: string, original: Buffer | undefined, output: string, sourceHash?: string) {
  return digest(Buffer.from(JSON.stringify([target, original ? digest(original) : null, output, sourceHash ?? null])));
}

function previewSelection(target: string, original: Buffer | undefined, { cards, sourceHash, conversation }: Selection) {
  const { output, ...preview } = prepare(cards, target, original, conversation);
  return { ...preview, diff: unifiedDiff(target, original?.toString('utf8'), output), targetPath: target,
    previewHash: planHash(target, original, output, sourceHash) };
}

export function previewDistill(cards: DistillRuleCard[], targetPath: string, sourceHash?: string) {
  const target = targetFile(targetPath);
  const { diff, estimatedTokens, previewHash } = previewSelection(target, readOptional(target), { cards, sourceHash });
  return { diff, targetPath: target, estimatedTokens, previewHash };
}

function backup(target: string, original: Buffer | undefined, written: Buffer | undefined) {
  const root = ensureDir(getPaths().backups);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  let folder = join(root, stamp);
  for (let n = 1; ; n++) {
    try { mkdirSync(folder, { mode: 0o700 }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      folder = join(root, stamp + '-' + n);
    }
  }
  const backupPath = join(folder, payloadName);
  const bytes = original ?? Buffer.alloc(0);
  const mode = original ? lstatSync(target).mode & 0o777 : 0o600;
  writeFileSync(backupPath, bytes, { flag: 'wx', mode: 0o600, flush: true });
  atomicWrite(join(folder, 'distill-meta.json'), JSON.stringify({
    target, existed: original !== undefined, mode, originalHash: digest(bytes),
    writtenHash: written ? digest(written) : null,
  }));
  return { backupPath, mode };
}

interface Selection {
  cards: DistillRuleCard[];
  sourceHash?: string;
  conversation?: boolean;
}

function writeSelection(targetPath: string, selection: (original: Buffer | undefined) => Selection, previewHash?: string, commit?: () => void) {
  const target = targetFile(targetPath);
  return locked(target, () => {
    const original = readOptional(target);
    const { cards, sourceHash, conversation } = selection(original);
    const { output } = prepare(cards, target, original, conversation);
    if (previewHash !== undefined && planHash(target, original, output, sourceHash) !== previewHash) {
      throw new DistillRefusal('来源或目标已变化，请重新生成预览并确认。');
    }
    const next = Buffer.from(output);
    const { backupPath, mode } = backup(target, original, next);
    const current = readOptional(target);
    if (original ? !current?.equals(original) : current !== undefined) {
      throw new LocalError('目标文件在写入前发生变化，已保留当前内容。');
    }
    const changed = !original?.equals(next);
    if (changed) atomicWrite(target, next, mode);
    try { commit?.(); }
    catch (error) {
      if (changed && readOptional(target)?.equals(next)) {
        if (original) atomicWrite(target, original, mode);
        else unlinkSync(target);
      }
      throw error;
    }
    return { ok: true as const, backupPath, targetPath: target };
  });
}

export function applyDistill(cards: DistillRuleCard[], targetPath: string, previewHash?: string) {
  return writeSelection(targetPath, () => ({ cards }), previewHash);
}

const maxPreviewFiles = 50;

export function savePreviewFile(previewHash: string, managedMarkdown: string): string {
  const dir = ensureDir(getPaths().previews);
  const filePath = join(dir, 'distill-' + previewHash.slice(0, 8) + '.md');
  atomicWrite(filePath, managedMarkdown);
  const files = readdirSync(dir)
    .filter(name => /^distill-[a-f0-9]{8}\.md$/i.test(name))
    .map(name => {
      const full = join(dir, name);
      try { return { full, mtimeMs: statSync(full).mtimeMs }; }
      catch { return undefined; }
    })
    .filter((entry): entry is { full: string; mtimeMs: number } => Boolean(entry))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const stale of files.slice(maxPreviewFiles)) {
    rmSync(stale.full, { force: true });
  }
  return filePath;
}

const allowedTargetNames = new Set(['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'SKILL.distilled.md']);
const forbiddenSegments = new Set([
  '.git', '.ssh', 'node_modules', 'windows', 'program files', 'program files (x86)', 'appdata',
]);
const forbiddenPosixPrefixes = ['/etc', '/usr', '/system'];

function isForbiddenTarget(target: string) {
  if (within(getPaths().home, target)) return true;
  const parent = dirname(target);
  const root = parse(target).root;
  if (parent === root || target === root) return true;
  const segments = parent.split(sep).map(part => part.toLowerCase());
  if (segments.some(part => forbiddenSegments.has(part))) return true;
  if (process.platform !== 'win32') {
    const lowerParent = parent.toLowerCase();
    if (forbiddenPosixPrefixes.some(prefix => lowerParent === prefix || lowerParent.startsWith(prefix + '/'))) return true;
  }
  return false;
}

function projectTarget(cwd: string, path?: string) {
  if (path?.split(/[\\/]/).includes('..')) throw new LocalError('规则目标不能包含上级目录。');
  return checkedPath(path && isAbsolute(path) ? path : join(cwd, path ?? 'AGENTS.md'));
}

function managedTarget(cwd: string, path?: string) {
  const raw = path?.trim() ? path.trim() : 'AGENTS.md';
  if (raw.includes('\0') || raw.split(/[\\/]/).includes('..')) {
    throw new LocalError('规则目标不能包含上级目录或空字符。');
  }
  const candidate = resolve(isAbsolute(raw) ? raw : join(cwd, raw));
  const fileName = basename(candidate);
  const matchedName = [...allowedTargetNames].find(name => name.toLowerCase() === fileName.toLowerCase());
  if (!matchedName) {
    throw new DistillRefusal('目标文件名仅允许 AGENTS.md、GEMINI.md、CLAUDE.md 或 SKILL.distilled.md。');
  }
  const parentRaw = dirname(candidate);
  const parent = existsSync(parentRaw) ? realpathSync.native(parentRaw) : resolve(parentRaw);
  const target = join(parent, fileName);
  if (isForbiddenTarget(target)) {
    throw new DistillRefusal('目标路径位于受保护目录，拒绝写入。');
  }
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat && (stat.isSymbolicLink() || stat.nlink > 1 || !stat.isFile())) {
    throw new LocalError('目标文件必须是普通文件（Unsafe link）。');
  }
  return target;
}

export class DistillRefusal extends LocalError {}

export function backupAlias(path: string) {
  const folder = basename(dirname(path));
  if (basename(path) !== payloadName || !stampPattern.test(folder)) throw new LocalError('无效的规则备份路径。');
  return 'backup:' + folder;
}

export function rollbackDistill(backupPath: string, scope?: { cwd: string }) {
  const alias = /^backup:(\d{8}-\d{6}(?:-\d+)?)$/.exec(backupPath);
  const path = checkedPath(alias ? join(getPaths().backups, alias[1], payloadName) : backupPath);
  const folder = dirname(path);
  if (dirname(folder) !== checkedPath(getPaths().backups) || basename(path) !== payloadName ||
      !stampPattern.test(basename(folder))) throw new LocalError('无效的规则备份路径。');
  const bytes = readOptional(path);
  const meta = metadata.parse(JSON.parse(readOptional(join(folder, 'distill-meta.json'))?.toString('utf8') ?? 'null'));
  if (!bytes || digest(bytes) !== meta.originalHash) throw new LocalError('规则备份内容不完整。');
  const target = targetFile(scope ? managedTarget(scope.cwd, meta.target) : meta.target);
  return locked(target, () => {
    const current = readOptional(target);
    const original = meta.existed ? bytes : undefined;
    if (current ? original?.equals(current) : !original) return { ok: true as const };
    if ((current ? digest(current) : null) !== meta.writtenHash) {
      throw new LocalError('目标文件在写入后发生变化，已保留当前内容。');
    }
    backup(target, current, original);
    const latest = readOptional(target);
    if (current ? !latest?.equals(current) : latest !== undefined) {
      throw new LocalError('目标文件在回滚期间发生变化，已保留当前内容。');
    }
    if (original) atomicWrite(target, original, meta.mode);
    else if (current) unlinkSync(target);
    return { ok: true as const };
  });
}

export interface DistillSources {
  skillDirs?: string[];
  quarantineId?: string;
  subSkill?: string;
  lessonIds?: string[];
  selectedRuleIds?: string[];
  skillName?: string;
  draftRules?: string[];
}

interface DistillOptions extends ScanOptions {
  mcpMode?: boolean;
}

export function analyzeDistillSources(input: DistillSources, options: DistillOptions = {}, confirmed?: SkillLesson[]) {
  if ((input.quarantineId && input.skillDirs) || (!input.quarantineId && input.subSkill !== undefined)) {
    throw new LocalError('请选择技能目录或隔离项，子技能仅适用于合集。');
  }
  const lessons = confirmed ?? (input.lessonIds ? selectSkillLessons(input.lessonIds, options.cwd) : []);
  if (!input.quarantineId) return analyzeSkills(input.skillDirs ?? [], { ...options, lessons });
  const { payloadPath, report } = getQuarantinePayloadForDistill(input.quarantineId, input.subSkill);
  return analyzeSkills([payloadPath], { ...options, comparePeers: false, lessons, expectedHashes: new Map([[payloadPath, report.sha256]]) });
}

function checkedSelection(result: ReturnType<typeof analyzeDistillSources>, input: DistillSources, strict: boolean) {
  if (result.unsafe || (strict && result.cards.some(card => card.bucket === 'conflict'))) {
    throw new DistillRefusal('源技能存在冲突或红线，或合成规则未通过二次安检。请在本地看板复核。');
  }
  const selection = distillSelection(result, input.selectedRuleIds);
  if (!selection.length) throw new DistillRefusal('没有可保留的规则。');
  if (input.lessonIds?.some(id => !result.cards.some(card => card.id === 'lesson-' + id && card.bucket === 'keep' &&
    (input.selectedRuleIds === undefined || input.selectedRuleIds.includes(card.id))))) {
    throw new DistillRefusal('有已选经验未进入规则，请减少选择后重新预览。');
  }
  return selection;
}

function matchInstalledSkillByName(skillName: string, options: DistillOptions): string | undefined {
  const wanted = skillName.trim().normalize('NFKC').toLowerCase();
  const shortWanted = wanted.split('/').filter(Boolean).at(-1) ?? wanted;
  if (!shortWanted) return undefined;
  let entries: ReturnType<typeof inventoryPaths>['entries'];
  try {
    entries = inventoryPaths({ ...options, includeBuiltin: false }).entries;
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const dirName = basename(entry.dir).normalize('NFKC').toLowerCase();
    const composite = `${entry.host}/${dirName}`;
    if (composite === wanted || dirName === wanted || dirName === shortWanted) {
      return entry.dir;
    }
  }
  return undefined;
}

function conversationSelection(input: DistillSources, draft: ReturnType<typeof cleanDraft>,
  pool: ReturnType<typeof draftLessons>, original: Buffer | undefined, options: DistillOptions) {
  const current = managedBlock(original?.toString('utf8') ?? '')?.body ?? '';
  let sourceInput: DistillSources | undefined;
  let autoMatched = false;
  if (input.skillDirs || input.quarantineId || input.subSkill !== undefined) {
    sourceInput = input;
  } else {
    const matched = matchInstalledSkillByName(draft.skillName, options);
    if (matched) {
      sourceInput = { ...input, skillDirs: [matched] };
      autoMatched = true;
    }
  }
  const analysis = sourceInput ? analyzeDistillSources(sourceInput, options, pool.selected) : undefined;
  if (analysis?.unsafe && !autoMatched) throw new DistillRefusal('源技能含红线，已停止合并。');
  const skillRules = !analysis || analysis.unsafe
    ? []
    : analysis.cards.filter(card => card.bucket === 'keep' && !card.id.startsWith('lesson-')).map(card => card.content);
  const { managedText, conflicts, retained, unresolved } = mergeConversationRules(current, draft.rules,
    [...pool.selected, ...pool.history].map(lesson => lesson.rule), skillRules);
  const sourceHash = digest(Buffer.from(JSON.stringify([draft, analysis?.sourceHash, pool])));
  const selection = { conversation: true, sourceHash, cards: [{
    id: 'conversation', sourceSkill: draft.skillName, bucket: 'keep' as const, title: '用户确认的纠偏',
    content: managedText, estimatedTokens: estimateTokens(managedText), reason: '来自当前对话和当前项目。',
  }] };
  return { selection, conflicts, unresolved, retained };
}

export function previewDistillFromSources(input: DistillSources, targetPath?: string, options: DistillOptions = {}) {
  const cwd = options.cwd ?? process.cwd();
  const explicitTarget = Boolean(targetPath?.trim());
  let target: string;
  let original: Buffer | undefined;
  let purePreview = false;
  if (options.mcpMode || input.draftRules) {
    try {
      target = managedTarget(cwd, targetPath);
      original = readOptional(target);
    } catch (error) {
      if (!explicitTarget && error instanceof DistillRefusal) {
        target = resolve(cwd, 'AGENTS.md');
        original = undefined;
        purePreview = true;
      } else {
        throw error;
      }
    }
  } else {
    target = projectTarget(cwd, targetPath);
    original = readOptional(target);
  }
  if (input.draftRules) {
    const draft = cleanDraft(input.skillName ?? '', input.draftRules);
    const { selection, conflicts, unresolved } = conversationSelection(input, draft,
      draftLessons(cwd, draft.skillName, input.lessonIds), original, options);
    const preview = previewSelection(target, original, selection);
    const previewFilePath = savePreviewFile(preview.previewHash, preview.managedMarkdown);
    return { ...preview, previewFilePath, conflicts, unresolved };
  }
  const analysis = analyzeDistillSources(input, options);
  const cards = checkedSelection(analysis, input, false);
  const preview = previewSelection(purePreview ? target : targetFile(target), original, { cards, sourceHash: analysis.sourceHash });
  const previewFilePath = savePreviewFile(preview.previewHash, preview.managedMarkdown);
  return { ...preview, previewFilePath, analysis, conflicts: [],
    unresolved: analysis.cards.some(card => card.bucket === 'conflict') };
}

export function applyDistillFromSources(input: DistillSources, targetPath?: string,
  options: DistillOptions & { previewHash?: string } = {}) {
  const cwd = options.cwd ?? process.cwd();
  const target = options.mcpMode || input.draftRules ? managedTarget(cwd, targetPath) : projectTarget(cwd, targetPath);
  if (input.draftRules) {
    if (!options.previewHash) throw new DistillRefusal('经验晋升需要先确认规则预览。');
    const draft = cleanDraft(input.skillName ?? '', input.draftRules);
    return withDraftPromotion(draft, cwd, input.lessonIds, (pool, commit) => writeSelection(target, original => {
      const plan = conversationSelection(input, draft, pool, original, options);
      if (plan.unresolved) throw new DistillRefusal('草案中同一设置存在异值，请选择一条后重新预览。');
      if (pool.selected.some(lesson => !plan.retained.some(rule => equivalentRules(rule, lesson.rule)))) {
        throw new DistillRefusal('有已选经验未进入规则，请调整选择后重新预览。');
      }
      return plan.selection;
    }, options.previewHash, commit));
  }
  function apply(lessons?: SkillLesson[], commit?: () => void) {
    return writeSelection(target, () => {
      const result = analyzeDistillSources(input, options, lessons);
      const cards = checkedSelection(result, input, Boolean(options.mcpMode));
      return { cards, sourceHash: result.sourceHash };
    }, options.previewHash, commit);
  }
  if (input.lessonIds) {
    if (!options.previewHash) throw new DistillRefusal('经验晋升需要先确认规则预览。');
    return withLessonPromotion(input.lessonIds, cwd, apply);
  }
  return apply();
}

export function applyManagedDistillFromSkills(skillDirs: string[], targetPath?: string,
  options: DistillOptions = {}) {
  return applyDistillFromSources({ skillDirs }, targetPath, options);
}
