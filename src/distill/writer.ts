import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, ensureDir, locked, readOptional, within } from '../core/storage.ts';
import type { DistillRuleCard } from '../core/types.ts';
import { analyzeSkills, distillSelection } from './extractor.ts';
import { scanRuleText, type ScanOptions } from '../scanner/index.ts';
import { estimateTokens } from '../scanner/bloat.ts';

const begin = '<!-- skillguard:rules:begin -->';
const end = '<!-- skillguard:rules:end -->';
const payloadName = 'distill-original';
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
    throw new Error('请选择 SkillGuard 数据目录之外的文本规则文档。');
  }
  return target;
}

function prepare(cards: DistillRuleCard[], target: string, original: Buffer | undefined) {
  const text = original?.toString('utf8') ?? '';
  if (original && (!original.equals(Buffer.from(text)) || text.includes('\0'))) {
    throw new Error('目标文档需要使用 UTF-8 文本格式。');
  }
  const eol = text.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  const content = cards.map(card => card.content.trim()).filter(Boolean).join('\n\n');
  if (content.includes(begin) || content.includes(end)) throw new Error('规则卡片不能包含托管标记。');
  const body = content.replace(/\r\n?|\n/g, eol);
  let output: string;
  if (!original && basename(target).toLowerCase() === 'skill.md') {
    const name = cards[0]?.sourceSkill.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '').slice(0, 48).replace(/-$/, '') || 'distilled-skill';
    output = ['---', 'name: ' + name, 'description: Selected rules for ' + name + '.', '---', '', body]
      .join(eol).trimEnd() + eol;
  } else {
    const opening = [...text.matchAll(/^\ufeff?[ \t]*<!-- skillguard:rules:begin -->[ \t]*(?:\r\n|\n|\r|$)/gm)];
    const closing = [...text.matchAll(/^[ \t]*<!-- skillguard:rules:end -->[ \t]*(?=\r\n|\n|\r|$)/gm)];
    if (text.includes(begin) || text.includes(end)) {
      if (opening.length !== 1 || closing.length !== 1 ||
          text.indexOf(begin) !== text.lastIndexOf(begin) || text.indexOf(end) !== text.lastIndexOf(end) ||
          opening[0].index + opening[0][0].length > closing[0].index) {
        throw new Error('托管区块标记有误，请检查起止位置。');
      }
      output = text.slice(0, opening[0].index + opening[0][0].length) +
        (body ? body + eol : '') + text.slice(closing[0].index);
    } else {
      const separator = text && text !== '\ufeff' && !/[\r\n]$/.test(text) ? eol : '';
      output = text + separator + [begin, ...(body ? [body] : []), end, ''].join(eol);
    }
  }
  return { output, estimatedTokens: estimateTokens(content) };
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

export function previewDistill(cards: DistillRuleCard[], targetPath: string) {
  const target = targetFile(targetPath);
  const original = readOptional(target);
  const { output, estimatedTokens } = prepare(cards, target, original);
  return { diff: unifiedDiff(target, original?.toString('utf8'), output), targetPath: target, estimatedTokens };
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

export function applyDistill(cards: DistillRuleCard[], targetPath: string) {
  const target = targetFile(targetPath);
  return locked(target, () => {
    const original = readOptional(target);
    const next = Buffer.from(prepare(cards, target, original).output);
    const { backupPath, mode } = backup(target, original, next);
    const current = readOptional(target);
    if (original ? !current?.equals(original) : current !== undefined) {
      throw new Error('目标文件在写入前发生变化，已保留当前内容。');
    }
    if (!original?.equals(next)) atomicWrite(target, next, mode);
    return { ok: true as const, backupPath, targetPath: target };
  });
}

function managedTarget(cwd: string, path?: string) {
  const root = checkedPath(cwd);
  const allowed = checkedPath(join(root, 'AGENTS.md'));
  const target = checkedPath(path ?? allowed);
  if (!within(allowed, target) || !within(target, allowed)) {
    throw new DistillRefusal('MCP 仅能修改当前工作目录的 AGENTS.md。');
  }
  return target;
}

export class DistillRefusal extends Error {}

export function rollbackDistill(backupPath: string, scope?: { cwd: string }) {
  const path = checkedPath(backupPath);
  const folder = dirname(path);
  if (dirname(folder) !== checkedPath(getPaths().backups) || basename(path) !== payloadName ||
      !/^\d{8}-\d{6}(?:-\d+)?$/.test(basename(folder))) throw new Error('无效的规则备份路径。');
  const bytes = readOptional(path);
  const meta = metadata.parse(JSON.parse(readOptional(join(folder, 'distill-meta.json'))?.toString('utf8') ?? 'null'));
  if (!bytes || digest(bytes) !== meta.originalHash) throw new Error('规则备份内容不完整。');
  const target = targetFile(scope ? managedTarget(scope.cwd, meta.target) : meta.target);
  return locked(target, () => {
    const current = readOptional(target);
    const original = meta.existed ? bytes : undefined;
    if (current ? original?.equals(current) : !original) return { ok: true as const };
    if ((current ? digest(current) : null) !== meta.writtenHash) {
      throw new Error('目标文件在写入后发生变化，已保留当前内容。');
    }
    backup(target, current, original);
    const latest = readOptional(target);
    if (current ? !latest?.equals(current) : latest !== undefined) {
      throw new Error('目标文件在回滚期间发生变化，已保留当前内容。');
    }
    if (original) atomicWrite(target, original, meta.mode);
    else if (current) unlinkSync(target);
    return { ok: true as const };
  });
}

export function applyManagedDistillFromSkills(skillDirs: string[], targetPath?: string,
  options: ScanOptions & { mcpMode?: boolean } = {}) {
  const cwd = options.cwd ?? process.cwd();
  const target = options.mcpMode ? managedTarget(cwd, targetPath) : checkedPath(targetPath ?? join(cwd, 'AGENTS.md'));
  const result = analyzeSkills(skillDirs, options);
  const selection = distillSelection(result);
  if (options.mcpMode && (result.unsafe || result.cards.some(card => card.bucket === 'conflict') ||
    scanRuleText(result.managedText).some(hit => hit.category !== 'R7_BLOAT'))) {
    throw new DistillRefusal('源技能存在冲突或红线，或合成规则未通过二次安检。请在本地看板或 CLI 复核。');
  }
  if (!selection.length) throw new DistillRefusal('没有可保留的规则。');
  return applyDistill(selection, target);
}
