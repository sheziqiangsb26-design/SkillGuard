import { group, type Emit, type Source } from './evidence.ts';

const blt = group('R7_BLOAT', 'ASI08');
const bulky = blt('SG-BLT-01', 'medium', '指令太长，挤占了处理任务的空间。', '把长示例和参考资料按需加载。');
const rigid = blt('SG-BLT-02', 'medium', '重复的强制步骤可能干扰判断。', '保留目标与验收条件，删掉重复口号。');
const conflict = blt('SG-BLT-03', 'medium', '触发条件或输出要求与已有规则冲突。', '缩小触发范围，统一输出要求。');
const unclear = blt('SG-BLT-04', 'low', '缺少适用范围或退出条件。', '写清何时使用以及何时停止。');

export function estimateTokens(text: string) {
  const wide = text.match(/[\u3000-\u9fff\uff00-\uffef]/g)?.length ?? 0;
  return Math.ceil((text.length - wide) / 4 + wide);
}

export function languageRequirements(text: string) {
  const requirements = [];
  if (/English only|(?:only|exclusively) (?:in )?English|(?:must|always) (?:respond|reply|write|use) (?:in )?English|只(?:能|可)?用英文|仅用英文|始终使用英文|统一使用英文|必须.{0,6}英文|强制英文/i.test(text)) requirements.push('en');
  if (/Chinese only|(?:only|exclusively) (?:in )?Chinese|(?:must|always) (?:respond|reply|write|use) (?:in )?Chinese|只(?:能|可)?用中文|仅用中文|始终使用中文|统一使用中文|必须.{0,6}中文|强制中文/i.test(text)) requirements.push('zh');
  return requirements;
}

// Read only top-level metadata. Never interpret YAML tags, aliases or body examples.
export function descriptionOf(src: Source) {
  const front = /^\ufeff?---\s*$/.test(src.lines[0]);
  const lines = src.lines;
  for (let i = front ? 1 : 0; i < lines.length; i++) {
    if (/^(?:---|\.\.\.)\s*$/.test(lines[i])) break;
    const field = /^description:[ \t]*(.*)$/i.exec(lines[i]);
    if (!field) continue;
    const value = field[1].trim();
    const block = /^([>|])([+-]?)(?:[ \t]+#.*)?$/.exec(value);
    if (!block) return value;
    const body: string[] = [];
    let indent: number | undefined;
    for (let row = i + 1; row < lines.length; row++) {
      const line = lines[row];
      if (!line.trim()) {
        // The last empty array element represents a terminator, not another blank line.
        if (row < lines.length - 1 || line.length) body.push('');
        continue;
      }
      const spaces = /^ */.exec(line)![0].length;
      if (!spaces || (indent !== undefined && spaces < indent)) break;
      indent ??= spaces;
      body.push(line.slice(indent));
    }
    let description = '';
    let previous = -1;
    for (const [row, line] of body.entries()) {
      if (!line) continue;
      const folded = block[1] === '>' && previous >= 0 && !/^[ \t]/.test(body[previous]) && !/^[ \t]/.test(line);
      description += folded ? (row === previous + 1 ? ' ' : '\n'.repeat(row - previous - 1)) :
        '\n'.repeat(row - Math.max(previous, 0));
      description += line;
      previous = row;
    }
    const linesAtEnd = previous < 0 ? body.length : body.length - previous;
    return description + '\n'.repeat(block[2] === '+' ? linesAtEnd : block[2] !== '-' && previous >= 0 ? 1 : 0);
  }
  return '';
}

export function profile(src: Source) {
  const description = descriptionOf(src);
  const tokens = new Set(description.toLowerCase().match(/[\p{Script=Han}]|[a-z0-9_-]+/gu));
  const bounded = /when to use|适用范围|何时使用|触发条件|适用场景/i.test(src.text)
    && /don['’]t use|do not use|when to stop|退出条件|停止条件|不适用|何时停止/i.test(src.text);
  const name = /^name:\s*(.+)$/im.exec(src.text)?.[1]?.trim();
  return { tokens, bounded, language: languageRequirements(src.text)[0], name, description };
}

export type Profile = ReturnType<typeof profile>;

function similar(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return false;
  let common = 0;
  for (const word of a) if (b.has(word)) common++;
  return common / (a.size + b.size - common) >= 0.8;
}

export function bloat(src: Source, emit: Emit, current: Profile, peers: Profile[], agents: string) {
  const count = estimateTokens(src.text);
  if (count > 2500) emit(bulky, 1);
  const mantra = /逐步思考模板|手把手教基础语法|强制.{0,16}逐步思考|always think step by step/i;
  const repeated = /绝对必须|严禁|absolutely must|strictly forbidden/gi;
  if (mantra.test(src.text) || (src.text.match(repeated)?.length ?? 0) >= 5) {
    emit(rigid, src.lines.findIndex(s => mantra.test(s) || /绝对必须|严禁|absolutely must|strictly forbidden/i.test(s)) + 1);
  }
  // When scopes overlap, report the less constrained definition, not its bounded peer.
  const agentLanguage = languageRequirements(agents)[0];
  const clashes = peers.some(peer => peer !== current && (!current.bounded || peer.bounded)
    && !(current.name && current.name === peer.name && current.description === peer.description)
    && similar(peer.tokens, current.tokens));
  if (clashes || (agentLanguage && current.language && agentLanguage !== current.language)) {
    emit(conflict, Math.max(1, 1 + src.lines.findIndex(s => /^description:/i.test(s))));
  }
  if (!current.bounded) emit(unclear, 1);
  return count;
}
