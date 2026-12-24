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

export function profile(src: Source) {
  const description = /^description:\s*(.+)$/im.exec(src.text)?.[1] ?? '';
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
