import { join } from 'node:path';
import { checkedPath, readOptional } from '../core/storage.ts';
import type { DistillRuleCard } from '../core/types.ts';
import { estimateTokens, profile } from '../scanner/bloat.ts';
import { source } from '../scanner/evidence.ts';
import { scanSkillDir, type ScanOptions } from '../scanner/index.ts';

function splitRules(text: string) {
  const lines = text.split(/\r\n?|\n/);
  const end = /^\ufeff?---[ \t]*$/.test(lines[0]) ? lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line)) : -1;
  const blocks: { start: number; end: number; content: string; title: string }[] = [];
  let pending: string[] = [], start = 0, title = '规则', fence = '';
  function flush() {
    const content = pending.join('\n').trim();
    if (content) blocks.push({ start: start + 1, end: start + pending.length, content, title });
    pending = [];
  }
  for (let i = end + 1; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line);
    if (!fence && (!line.trim() || heading)) flush();
    if (heading && !fence) title = heading[1].trim();
    if (line.trim() || fence) {
      if (!pending.length) start = i;
      pending.push(line);
    }
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
  }
  flush();
  return { blocks, frontmatterEnd: end + 1 };
}

export function analyzeSkill(skillDir: string, options: ScanOptions = {}): DistillRuleCard[] {
  const dir = checkedPath(skillDir);
  const manifestPath = join(dir, 'SKILL.md');
  const manifest = readOptional(manifestPath);
  if (!manifest) throw new Error('找不到 SKILL.md。');
  const text = manifest.toString('utf8');
  const report = scanSkillDir(dir, { ...options, whitelist: false });
  if (!readOptional(manifestPath)?.equals(manifest)) throw new Error('SKILL.md 在分析期间发生变化。');
  const { blocks, frontmatterEnd } = splitRules(text);
  const hits = report.hits.filter(hit => hit.file.toUpperCase() === 'SKILL.MD');
  const overBudget = hits.some(hit => hit.ruleId === 'SG-BLT-01');
  const scopeConflict = hits.find(hit => hit.ruleId === 'SG-BLT-03');
  const languageClash = new Set(blocks.map(block => profile(source('SKILL.md', block.content)).language)
    .filter(value => value !== undefined)).size > 1;
  const seen = new Set<string>();
  const cards = blocks.map(({ start, end, content, title }): DistillRuleCard => {
    const localHits = hits.filter(hit => start <= hit.line && hit.line <= end);
    const conflict = (scopeConflict || languageClash) && profile(source('SKILL.md', content)).language;
    const unsafe = localHits.find(hit => hit.category !== 'R7_BLOAT');
    const rigid = localHits.find(hit => hit.ruleId === 'SG-BLT-02');
    const estimatedTokens = estimateTokens(content);
    const duplicate = seen.has(content);
    seen.add(content);
    const card = { id: 'rule-' + start, sourceSkill: report.skillName, title, content, estimatedTokens };
    if (unsafe) return { ...card, bucket: 'conflict', reason: unsafe.plainReason };
    if (conflict) return { ...card, bucket: 'conflict', reason: '这条规则的语言要求可能与其他指令冲突。' };
    if (rigid) return { ...card, bucket: 'bloat_degrade', reason: rigid.plainReason };
    if (duplicate) return { ...card, bucket: 'bloat_degrade', reason: '前面已有同样的内容，可以合并。' };
    if (overBudget && (estimatedTokens > 250 || /(?:examples?|示例|样例)/i.test(title))) {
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
  return cards;
}
