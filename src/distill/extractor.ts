import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pathKey } from '../core/paths.ts';
import { checkedPath, readOptional } from '../core/storage.ts';
import type { DistillRuleCard } from '../core/types.ts';
import { estimateTokens, languageRequirements } from '../scanner/bloat.ts';
import { scanSkillDir, type ScanOptions } from '../scanner/index.ts';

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

function inspectSkill(skillDir: string, options: ScanOptions, batch = false) {
  const dir = checkedPath(skillDir);
  const manifestPath = join(dir, 'SKILL.md');
  const stat = lstatSync(manifestPath, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > maxSourceBytes) throw new Error('SKILL.md 缺失或超过 512 KiB。');
  const manifest = readOptional(manifestPath);
  if (!manifest || manifest.length > maxSourceBytes) throw new Error('无法读取 SKILL.md。');
  const text = manifest.toString('utf8');
  if (!Buffer.from(text).equals(manifest) || text.includes('\0')) throw new Error('SKILL.md 需要使用 UTF-8 文本格式。');
  const report = scanSkillDir(dir, { ...options, whitelist: false }, manifest);
  if (!readOptional(manifestPath)?.equals(manifest)) throw new Error('SKILL.md 在分析期间发生变化。');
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
    const description = text.split(/\r\n?|\n/)[scopeConflict.line - 1] ?? '';
    cards.unshift({
      id: 'scope', sourceSkill: report.skillName, bucket: 'conflict', title: '适用范围',
      content: description.replace(/^description:\s*/i, ''), estimatedTokens: estimateTokens(description),
      reason: '触发范围可能与其他 Skill 重叠，请先明确适用条件。',
    });
  }
  return { cards, examples, sourceTokens: estimateTokens(text), bytes: manifest.length,
    redline: report.hits.some(hit => hit.isRedline) };
}

export function analyzeSkill(skillDir: string, options: ScanOptions = {}): DistillRuleCard[] {
  return inspectSkill(skillDir, options).cards;
}

export const distillSections = ['触发边界', '核心铁律', '执行步骤', '验收门禁'] as const;
export const distillLimit = 600;

function sectionFor(title: string, sentence: string): number {
  if (/验收|核验|验证|检查清单|测试|\b(?:tests?|verify|verification|acceptance|gates?)\b/i.test(title)) return 3;
  if (/适用|范围|触发|边界|退出|停止|\b(?:scope|trigger|when to|conditions?)\b|\bdon['’]t use\b/i.test(title)) return 0;
  if (/流程|执行|操作|步骤|\b(?:workflow|procedure|steps?|usage)\b/i.test(title)) return 2;
  if (/^(?:仅在|当|停止|不适用|(?:use only|stop|skip|when)\b)/iu.test(sentence)) return 0;
  return 1;
}

function grams(text: string) {
  const chars = [...text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')];
  return new Set(chars.length < 3 ? [chars.join('')] : chars.slice(2).map((_, i) => chars.slice(i, i + 3).join('')));
}

function similar(left: Set<string>, right: Set<string>) {
  if (Math.min(left.size, right.size) < 0.65 * Math.max(left.size, right.size)) return false;
  let shared = 0;
  for (const key of left) if (right.has(key)) shared++;
  return shared / (left.size + right.size - shared) >= 0.65;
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
    for (const sentence of body.split(/(?<=[。！？；])|(?<=[.?!;])\s+/u)) {
      if (/[\p{L}\p{N}]/u.test(sentence)) result.push(sentence.trim());
    }
  }
  return result;
}

export function analyzeSkills(skillDirs: string[], options: ScanOptions = {}) {
  if (!skillDirs.length || skillDirs.length > 128) throw new Error('请选择 1 至 128 个 Skill。');
  const cards: DistillRuleCard[] = [];
  const groups: DistillRuleCard[][] = distillSections.map(() => []);
  let sourceTokens = 0, sourceBytes = 0;
  let unsafe = false;
  const dirs = new Map(skillDirs.map(dir => {
    const absolute = checkedPath(dir);
    return [pathKey(absolute), absolute];
  }));
  for (const [index, dir] of [...dirs.values()].entries()) {
    const inspection = inspectSkill(dir, options, true);
    sourceTokens += inspection.sourceTokens;
    sourceBytes += inspection.bytes;
    if (sourceBytes > maxSourceBytes) throw new Error('所选 SKILL.md 合计超过 512 KiB。');
    unsafe ||= inspection.redline;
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
          groups[section].push(candidate);
        }
      }
      if (cards.length > 4096) throw new Error('规则条目超过批量分析上限，请减少所选 Skill。');
    }
  }
  const candidates = cards.filter(card => card.bucket === 'keep');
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
  const retained: Set<string>[] = [];
  const selected = distillSections.map(() => [] as DistillRuleCard[]);
  // UTF-8 bytes bound byte-level tokenizers conservatively, even after CRLF conversion.
  let bytes = Buffer.byteLength(renderDistillSections([]).replaceAll('\n', '\r\n'));
  for (let row = 0; row < Math.max(...groups.map(group => group.length)); row++) {
    for (const [section, group] of groups.entries()) {
      const card = group[row];
      if (card?.bucket !== 'keep') continue;
      const cost = Buffer.byteLength('\r\n- ' + card.content);
      const key = cost + bytes <= distillLimit ? grams(card.content) : undefined;
      const duplicate = key !== undefined && retained.some(previous => similar(previous, key));
      if (duplicate || !key) {
        card.bucket = 'bloat_degrade';
        card.reason = duplicate ? '与已保留句子相似。' : '已达到 600 词元的保守上限。';
        continue;
      }
      retained.push(key);
      selected[section].push(card);
      bytes += cost;
    }
  }
  const managedText = renderDistillSections(selected.flat());
  const estimatedTokens = estimateTokens(managedText);
  return { cards, managedText, sourceTokens, estimatedTokens, unsafe,
    savedPercent: sourceTokens ? Math.max(0, Math.round(100 * (sourceTokens - estimatedTokens) / sourceTokens)) : 0 };
}

function renderDistillSections(cards: DistillRuleCard[]) {
  return distillSections.map(title => '## ' + title + cards.filter(card => card.title === title)
    .map(card => '\n- ' + card.content).join('')).join('\n\n');
}

export function distillSelection(result: ReturnType<typeof analyzeSkills>): DistillRuleCard[] {
  const first = result.cards.find(card => card.bucket === 'keep');
  return first ? [{ ...first, content: result.managedText, estimatedTokens: result.estimatedTokens }] : [];
}
