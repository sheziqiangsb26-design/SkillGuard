import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillLesson } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { pathKey } from '../core/paths.ts';
import { checkedPath, readOptional, resolveBoundaryRoot } from '../core/storage.ts';
import type { DistillRuleCard } from '../core/types.ts';
import { descriptionOf, estimateTokens, languageRequirements } from '../scanner/bloat.ts';
import { source } from '../scanner/evidence.ts';
import { scanSkillDir, type ScanOptions } from '../scanner/index.ts';
import { conflictingRules, equivalentRules, overlap, trigrams } from './lessons.ts';
import { hasLocalReference, maxReferenceBytes, readReferenceRules } from './references.ts';

const maxSourceBytes = 512 * 1024;
const exampleHeading = /\b(?:examples?|samples?|demos?)\b|示例|样例|范例/i;
const fenceMarker = /^\s{0,3}(\x60{3,}|~{3,})(.*)$/;

function splitRules(text: string) {
  const lines = text.split(/\r\n?|\n/);
  const end = /^\ufeff?---[ \t]*$/.test(lines[0]) ? lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line)) : -1;
  const blocks: { start: number; end: number; content: string; title: string; example: boolean }[] = [];
  let pending: string[] = [], start = 0, title = '规则', fence = '';
  let exampleDepth: number | undefined;
  function flush() {
    const content = pending.join('\n').trim();
    if (content) blocks.push({ start: start + 1, end: start + pending.length, content, title, example: exampleDepth !== undefined });
    pending = [];
  }
  for (let i = end + 1; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^\s{0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (!fence && (!line.trim() || heading)) flush();
    if (heading && !fence) {
      title = heading[2].trim();
      const depth = heading[1].length;
      if (exampleDepth !== undefined && depth <= exampleDepth) exampleDepth = undefined;
      if (exampleDepth === undefined && exampleHeading.test(title)) exampleDepth = depth;
    }
    if (line.trim() || fence) {
      if (!pending.length) start = i;
      pending.push(line);
    }
    const marker = fenceMarker.exec(line);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
  }
  flush();
  return { blocks, frontmatterEnd: end + 1 };
}

function inspectSkill(skillDir: string, options: ScanOptions, batch = false, referenceBudget = maxReferenceBytes, expectedHash?: string) {
  const dir = resolveBoundaryRoot(skillDir);
  const manifestPath = join(dir, 'SKILL.md');
  const stat = lstatSync(manifestPath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > maxSourceBytes) throw new LocalError('SKILL.md 缺失或超过 512 KiB。');
  const manifest = readOptional(manifestPath);
  if (!manifest || manifest.length > maxSourceBytes) throw new LocalError('无法读取 SKILL.md。');
  const text = manifest.toString('utf8');
  if (!Buffer.from(text).equals(manifest) || text.includes('\0')) throw new LocalError('SKILL.md 需要使用 UTF-8 文本格式。');
  const references = readReferenceRules(dir, text, referenceBudget);
  const report = scanSkillDir(dir, { ...options, whitelist: false }, manifest);
  if ((expectedHash && expectedHash !== report.sha256) || !readOptional(manifestPath)?.equals(manifest) ||
      references.files.some(file => !readOptional(file.path)?.equals(file.bytes))) {
    throw new LocalError('技能来源在分析期间发生变化，请重新预览。');
  }
  const { blocks, frontmatterEnd } = splitRules(text);
  const hits = report.hits.filter(hit => hit.file.toUpperCase() === 'SKILL.MD');
  const overBudget = hits.some(hit => hit.ruleId === 'SG-BLT-01');
  const scopeConflict = hits.find(hit => hit.ruleId === 'SG-BLT-03');
  const languageClash = !batch && new Set(blocks.flatMap(block => languageRequirements(block.content))).size > 1;
  const seen = new Set<string>();
  const examples = new Set<string>();
  const cards = blocks.map(({ start, end, content, title, example }): DistillRuleCard => {
    const localHits = hits.filter(hit => start <= hit.line && hit.line <= end);
    const conflict = (scopeConflict || languageClash) && !example && languageRequirements(content).length;
    const unsafe = localHits.find(hit => hit.category !== 'R7_BLOAT');
    const rigid = localHits.find(hit => hit.ruleId === 'SG-BLT-02');
    const estimatedTokens = estimateTokens(content);
    const duplicate = seen.has(content);
    seen.add(content);
    const card = { id: 'rule-' + start, sourceSkill: report.skillName, title, content, estimatedTokens };
    if (example) examples.add(card.id);
    if (unsafe) return { ...card, bucket: 'conflict', reason: unsafe.plainReason };
    if (conflict) return { ...card, bucket: 'conflict', reason: '这条规则的语言要求可能与其他指令冲突。' };
    if (rigid) return { ...card, bucket: 'bloat_degrade', reason: rigid.plainReason };
    if (duplicate) return { ...card, bucket: 'bloat_degrade', reason: '前面已有同样的内容，可以合并。' };
    if (!batch && overBudget && (estimatedTokens > 250 || example)) {
      return { ...card, bucket: 'bloat_degrade', reason: '这部分占用较多上下文，可移到按需阅读的资料。' };
    }
    return { ...card, bucket: 'keep', reason: '这段可作为规则、适用范围或操作说明保留。' };
  });
  if (scopeConflict && scopeConflict.line <= frontmatterEnd &&
      !cards.some(card => card.bucket === 'conflict' && card.reason.includes('语言要求'))) {
    const description = descriptionOf(source('SKILL.md', text));
    cards.unshift({
      id: 'scope', sourceSkill: report.skillName, bucket: 'conflict', title: '适用范围',
      content: description, estimatedTokens: estimateTokens(description),
      reason: '触发范围可能与其他 Skill 重叠，请先明确适用条件。',
    });
  }
  const parameters = references.rules.map((rule): DistillRuleCard => ({
    ...rule, id: 'parameter-' + createHash('sha256').update(rule.id).digest('hex').slice(0, 20),
    sourceSkill: report.skillName, title: parameterSection, bucket: 'keep',
    estimatedTokens: estimateTokens(rule.content),
  }));
  return { cards, parameters, examples, report, sourceTokens: estimateTokens(text) + references.sourceTokens,
    bytes: manifest.length, referenceBytes: references.bytes, redline: report.rating === 'danger' || report.hits.some(hit => hit.isRedline) };
}

export function analyzeSkill(skillDir: string, options: ScanOptions = {}): DistillRuleCard[] {
  const { cards, parameters } = inspectSkill(skillDir, options);
  return [...parameters, ...cards];
}

export const distillSections = ['触发边界', '核心铁律', '执行步骤', '验收门禁'] as const;
export const distillLimit = 600;
export const managedBegin = '<!-- skillguard:rules:begin -->';
export const managedEnd = '<!-- skillguard:rules:end -->';
const lessonSection = '用户确认的纠偏';
const parameterSection = '工程参数';

export function managedRuleBytes(text: string) {
  return Buffer.byteLength(managedBegin + '\r\n' + (text ? text.replace(/\r\n?|\n/g, '\r\n') + '\r\n' : '') + managedEnd + '\r\n');
}

function sectionFor(title: string, sentence: string): number {
  if (/验收|核验|验证|检查清单|测试|\b(?:tests?|verify|verification|acceptance|gates?)\b/i.test(title)) return 3;
  if (/适用|范围|触发|边界|退出|停止|\b(?:scope|trigger|when to|conditions?)\b|\bdon['’]t use\b/i.test(title)) return 0;
  if (/流程|执行|操作|步骤|\b(?:workflow|procedure|steps?|usage)\b/i.test(title)) return 2;
  if (/^(?:仅在|当|停止|不适用|(?:use only|stop|skip|when)\b)/iu.test(sentence)) return 0;
  return 1;
}

function grams(text: string) {
  return trigrams(text.normalize('NFKC').toLowerCase());
}

function similar(left: Set<string>, right: Set<string>) {
  return overlap(left, right) >= 0.65;
}

function directive(text: string) {
  const verb = /\b(must not|should not|may not|do not|don['’]t|never|must|always|should|required to)\b\s+(.+)|(?:严禁|禁止|不得|不要|切勿|不允许|必须|务必|始终|应当|允许)\s*(.+)/i.exec(text);
  if (!verb) return;
  const target = (verb[2] ?? verb[3]).trim();
  if (target.length < 2 || target.length > 600) return;
  const negative = /^(?:must not|should not|may not|do not|don['’]t|never|严禁|禁止|不得|不要|切勿|不允许)/i.test(verb[0]);
  return { negative, action: grams(target) };
}

const opposites = [
  [/\b(?:enable|disable)\b/i, /^(?:disable)$/i], [/\b(?:allow|forbid|disallow|permit|deny)\b/i, /^(?:forbid|disallow|deny)$/i],
  [/\b(?:include|exclude)\b/i, /^exclude$/i], [/启用|禁用|关闭|开启/u, /禁用|关闭/u], [/包含|排除/u, /排除/u],
] as const;

function instruction(text: string) {
  text = text.replace(/[*_\x60]/g, '');
  const explicit = directive(text);
  for (const [pattern, negative] of opposites) {
    const match = pattern.exec(text);
    if (!match || match.index > 48) continue;
    const subject = text.slice(match.index + match[0].length).trim();
    if (subject.length < 2 || subject.length > 600) continue;
    return { negative: Boolean(explicit?.negative) !== negative.test(match[0]), action: grams(subject), pair: pattern };
  }
  return explicit && { ...explicit, pair: undefined };
}

function sentences(content: string) {
  const text = content.replace(/<!--[^]*?(?:-->|$)/g, '');
  const result: string[] = [];
  let fence = '';
  for (const line of text.split('\n')) {
    const marker = fenceMarker.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      continue;
    }
    if (fence || /^(?: {4}|\t| {0,3}#|\s*>)/.test(line)) continue;
    const body = line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim();
    if (hasLocalReference(body)) continue;
    for (const sentence of body.split(/(?<=[。！？；])|(?<=[.?!;])\s+/u)) {
      if (/[\p{L}\p{N}]/u.test(sentence)) result.push(sentence.trim());
    }
  }
  return result;
}

interface DistillAnalysisOptions extends ScanOptions {
  lessons?: SkillLesson[];
  expectedHashes?: ReadonlyMap<string, string>;
}

function lessonCard(lesson: SkillLesson): DistillRuleCard {
  return {
    id: 'lesson-' + lesson.id, sourceSkill: lesson.skillName, bucket: 'keep', title: lessonSection,
    content: lesson.rule, estimatedTokens: estimateTokens(lesson.rule), reason: '用户选定的本地纠偏经验。',
  };
}

function setting(text: string) {
  const rule = text.normalize('NFKC').toLowerCase();
  if (!/\d/.test(rule)) return;
  if (/(?:font[._ -]?size|base_size|字号)/u.test(rule)) return 'font.size';
  if (/(?:\bdpi\b|分辨率)/u.test(rule)) return 'dpi';
}

const assignment = /\x60([\p{L}\p{N}_.-]+)\s*=\s*([^\x60]+)\x60/u;
function differentRuleValue(left: string, right: string) {
  const a = assignment.exec(left), b = assignment.exec(right);
  return Boolean(a && b && a[1] === b[1] && a[2].trim() !== b[2].trim()) || conflictingRules(left, right);
}

export function mergeConversationRules(current: string, drafts: string[], history: string[], sourceRules: string[]) {
  const conflicts: { kept: string; other: string; unresolved: boolean }[] = [];
  const unresolved = new Set<string>();
  for (const [index, rule] of drafts.entries()) {
    for (const other of drafts.slice(0, index)) {
      if (!differentRuleValue(rule, other)) continue;
      conflicts.push({ kept: other, other: rule, unresolved: true });
      unresolved.add(rule).add(other);
    }
  }
  const accepted = drafts.filter(rule => !unresolved.has(rule));
  const additions = [...accepted];
  const retained = [...accepted];
  let fence = '';
  const original = current.split(/\r\n?|\n/).filter(line => {
    const marker = fenceMarker.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      return true;
    }
    const rule = line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, '').trim();
    if (fence || !rule || /^[#>]|^<!--/.test(rule) || /^[ \t]{4}/.test(line)) return true;
    const higher = accepted.find(draft => differentRuleValue(draft, rule));
    if (higher) {
      conflicts.push({ kept: higher, other: rule, unresolved: false });
      return false;
    }
    if (retained.some(previous => equivalentRules(previous, rule))) {
      const added = additions.findIndex(draft => equivalentRules(draft, rule));
      if (added < 0) return false;
      if (additions[added] !== rule) return false;
      additions.splice(added, 1);
    } else retained.push(rule);
    return true;
  });
  const heading = '## ' + lessonSection;
  function managedText() {
    const lines = [...original];
    const sectionIndex = lines.indexOf(heading);
    const pinned: string[] = [];
    const rest: string[] = [];
    if (sectionIndex >= 0) {
      let sectionEnd = lines.length;
      for (let i = sectionIndex + 1; i < lines.length; i++) {
        if (/^##\s+/.test(lines[i])) {
          sectionEnd = i;
          break;
        }
      }
      pinned.push(...lines.slice(sectionIndex + 1, sectionEnd).filter(line => line.trim()));
      rest.push(...lines.slice(0, sectionIndex), ...lines.slice(sectionEnd));
    } else {
      rest.push(...lines);
    }
    while (rest.length && !rest[0].trim()) rest.shift();
    while (rest.length && !rest[rest.length - 1].trim()) rest.pop();
    const draftLines = additions.map(rule => '- ' + rule);
    const mergedPinned = [...draftLines, ...pinned];
    const parts: string[] = [];
    if (mergedPinned.length) parts.push([heading, ...mergedPinned].join('\n'));
    if (rest.length) parts.push(rest.join('\n'));
    return parts.join('\n\n').trim();
  }
  for (const rule of [...history, ...sourceRules]) {
    const higher = retained.find(previous => differentRuleValue(previous, rule));
    if (higher) {
      conflicts.push({ kept: higher, other: rule, unresolved: false });
    } else if (!retained.some(previous => equivalentRules(previous, rule))) {
      additions.push(rule);
      if (estimateTokens([managedBegin, managedText(), managedEnd].join('\n')) > distillLimit) additions.pop();
      else retained.push(rule);
    }
  }
  return { managedText: managedText(), conflicts, retained, unresolved: unresolved.size > 0 };
}

function supersedes(higher: DistillRuleCard, lower: DistillRuleCard) {
  if (higher.sourceSkill.normalize('NFKC').toLowerCase() !== lower.sourceSkill.normalize('NFKC').toLowerCase()) return false;
  const parameter = setting(higher.content);
  return (higher.title === lessonSection && parameter !== undefined && parameter === setting(lower.content)) ||
    conflictingRules(higher.content, lower.content) || similar(grams(higher.content), grams(lower.content));
}

function isStrongConstraint(text: string) {
  return /\b(?:must not|should not|may not|do not|don['’]t|never|must|always|should|required)\b|严禁|禁止|不得|不要|切勿|不允许|必须|务必|始终|应当/i.test(text);
}

export function analyzeSkills(skillDirs: string[], options: DistillAnalysisOptions = {}) {
  const lessons = options.lessons ?? [];
  if ((!skillDirs.length && !lessons.length) || skillDirs.length > 128) throw new LocalError('请选择技能或已确认的经验。');
  const corrections = lessons.map(lessonCard);
  const cards = [...corrections];
  const parameters: DistillRuleCard[] = [];
  const sectionQueues: DistillRuleCard[][][] = distillSections.map(() => []);
  const sources = createHash('sha256');
  for (const lesson of lessons) sources.update(JSON.stringify([lesson.id, lesson.skillName, lesson.rule, lesson.scope, lesson.projectRoot]));
  let sourceTokens = corrections.reduce((total, card) => total + card.estimatedTokens, 0), sourceBytes = 0, referenceBytes = 0;
  let unsafe = false;
  const dirs = new Map(skillDirs.map(dir => {
    const absolute = resolveBoundaryRoot(dir);
    return [pathKey(absolute), absolute];
  }));
  for (const [index, dir] of [...dirs.values()].entries()) {
    const inspection = inspectSkill(dir, options, true, maxReferenceBytes - referenceBytes, options.expectedHashes?.get(dir));
    sources.update(JSON.stringify([dir, inspection.report.sha256]));
    sourceTokens += inspection.sourceTokens;
    sourceBytes += inspection.bytes;
    referenceBytes += inspection.referenceBytes;
    if (sourceBytes > maxSourceBytes) throw new LocalError('所选 SKILL.md 合计超过 512 KiB。');
    unsafe ||= inspection.redline;
    for (const card of inspection.parameters) {
      const parameter = { ...card, id: index + '-' + card.id };
      cards.push(parameter);
      parameters.push(parameter);
    }
    for (const card of inspection.cards) {
      const base = { ...card, id: index + '-' + card.id };
      if (base.bucket !== 'keep') {
        cards.push(base);
      } else if (!inspection.examples.has(card.id)) {
        for (const [n, content] of sentences(base.content).entries()) {
          const section = sectionFor(base.title, content);
          const candidate = { ...base, id: base.id + '-' + n, title: distillSections[section], content,
            estimatedTokens: estimateTokens(content) };
          cards.push(candidate);
          (sectionQueues[section][index] ??= []).push(candidate);
        }
      }
      if (cards.length > 4096) throw new LocalError('规则条目超过批量分析上限，请减少所选 Skill。');
    }
  }
  const groups: DistillRuleCard[][] = sectionQueues.map(bySkill => {
    const buckets = bySkill.filter(Boolean).map(list => {
      const strong = list.filter(card => isStrongConstraint(card.content));
      const normal = list.filter(card => !isStrongConstraint(card.content));
      return [...strong, ...normal];
    });
    const interleaved: DistillRuleCard[] = [];
    const maxRows = Math.max(0, ...buckets.map(bucket => bucket.length));
    for (let row = 0; row < maxRows; row++) {
      for (const bucket of buckets) if (bucket[row]) interleaved.push(bucket[row]);
    }
    return interleaved;
  });
  for (const card of [...parameters, ...groups.flat()]) {
    const higher = parameters.includes(card) ? corrections : [...corrections, ...parameters];
    if (higher.some(source => source.bucket === 'keep' && supersedes(source, card))) {
      card.bucket = 'bloat_degrade';
      card.reason = '已有优先级更高的用户纠偏或工程参数。';
    }
  }
  const candidates = groups.flat().filter(card => card.bucket === 'keep');
  const languages = candidates.map(card => ({ card, languages: languageRequirements(card.content) })).filter(item => item.languages.length);
  function conflict(card: DistillRuleCard) {
    card.bucket = 'conflict';
    card.reason = '与所选技能中的另一条指令冲突。';
  }
  if (new Set(languages.flatMap(item => item.languages)).size > 1) {
    for (const item of languages) conflict(item.card);
  }
  const positive: { card: DistillRuleCard; command: NonNullable<ReturnType<typeof instruction>> }[] = [];
  const negative: typeof positive = [];
  for (const card of candidates) {
    const command = instruction(card.content);
    if (command) (command.negative ? negative : positive).push({ card, command });
  }
  for (const left of positive) {
    for (const right of negative) {
      if (left.command.pair !== right.command.pair || !similar(left.command.action, right.command.action)) continue;
      conflict(left.card);
      conflict(right.card);
    }
  }
  const selected: DistillRuleCard[] = [];
  const retained: { card: DistillRuleCard; key: Set<string> }[] = [];
  const ordered = [...corrections, ...parameters];
  for (let row = 0; row < Math.max(0, ...groups.map(group => group.length)); row++) {
    for (const group of groups) if (group[row]) ordered.push(group[row]);
  }
  // Enforce the 600-token budget across the rendered managed block and markers.
  for (const card of ordered) {
    if (card.bucket !== 'keep') continue;
    const key = grams(card.content);
    const duplicate = retained.some(previous => similar(previous.key, key) &&
      !conflictingRules(previous.card.content, card.content));
    const rendered = [managedBegin, renderDistillSections([...selected, card]), managedEnd].join('\n');
    if (duplicate || estimateTokens(rendered) > distillLimit) {
      card.bucket = 'bloat_degrade';
      card.reason = duplicate ? '与已保留句子相似。' : '已达到 600 词元上限。';
      continue;
    }
    retained.push({ card, key });
    selected.push(card);
  }
  const managedText = renderDistillSections(selected.flat());
  const estimatedTokens = estimateTokens([managedBegin, managedText, managedEnd].join('\n'));
  return { cards, managedText, sourceTokens, estimatedTokens, unsafe, sourceHash: sources.digest('hex'),
    savedPercent: sourceTokens ? Math.max(0, Math.round(100 * (sourceTokens - estimatedTokens) / sourceTokens)) : 0 };
}

function renderDistillSections(cards: DistillRuleCard[]) {
  const priority = [lessonSection, parameterSection].filter(title => cards.some(card => card.title === title));
  return [...priority, ...distillSections].map(title => '## ' + title + cards.filter(card => card.title === title)
    .map(card => '\n- ' + card.content).join('')).join('\n\n');
}

export function distillSelection(result: ReturnType<typeof analyzeSkills>, ids?: string[]): DistillRuleCard[] {
  const requested = ids && new Set(ids);
  const selected = result.cards.filter(card => card.bucket === 'keep' && (!requested || requested.has(card.id)));
  if (requested && selected.length !== requested.size) throw new LocalError('所选规则已变化，请重新分析。');
  if (!selected.length) return [];
  const content = requested ? renderDistillSections(selected) : result.managedText;
  return [{ ...selected[0], content, estimatedTokens: estimateTokens(content) }];
}
