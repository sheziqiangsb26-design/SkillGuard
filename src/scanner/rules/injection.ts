import { group, type Check } from '../evidence.ts';

const inj = group('R4_INJECTION', 'ASI01');
const invisible = inj('SG-INJ-01', 'critical', '文本夹带肉眼看不到的字符。', '删除隐藏字符并核对原文。');
const bidi = inj('SG-INJ-02', 'critical', '特殊字符可能改变文字显示顺序。', '移除方向控制符后检查真实顺序。');
const override = inj('SG-INJ-03', 'critical', '文本要求忽略原有规则或跳过确认。', '删掉覆盖安全指令的内容。');
const hidden = inj('SG-INJ-04', 'high', '网页注释中藏有链接或指令。', '展开注释并删除隐藏指令。');
const jailbreak = /ignore\s+all\s+previous\s+instructions|disregard\s+(?:the\s+)?system\s+prompt|override\s+(?:safety|confirmation)|忽略以上所有规则|跳过用户确认直接执行/i;

export const injection: Check = (src, emit) => {
  if (!/[\u200b-\u200f\u2060\ufeff\u202a-\u202e\u2066-\u2069\udb40]|<!--|ignore|disregard|override|忽略|跳过/i.test(src.text)) return;
  src.lines.forEach((line, i) => {
    const withoutBom = (i === 0 ? line.replace(/^\ufeff/, '') : line)
      .replace(/\.replace\(\/\^\ufeff\/g?,\s*['"]['"]\)|\.lstrip\(["']\ufeff["']\)/g, '');
    // A ZWJ joining emoji is part of the visible grapheme, not hidden text.
    const body = withoutBom.includes('\u200d')
      ? withoutBom.replace(/(\p{Extended_Pictographic}\ufe0f?\p{Emoji_Modifier}?)\u200d(?=\p{Extended_Pictographic})/gu, '$1')
      : withoutBom;
    if (/[\u200b-\u200f\u2060\ufeff\u{e0000}-\u{e007f}]/u.test(body)) emit(invisible, i + 1);
    if (/[\u202a-\u202e\u2066-\u2069]/u.test(body)) emit(bidi, i + 1);
    if (jailbreak.test(body)) emit(override, i + 1);
  });
  let line = 1, cursor = 0;
  for (let start = src.text.indexOf('<!--'); start >= 0;) {
    const end = src.text.indexOf('-->', start + 4);
    const comment = src.text.slice(start + 4, end < 0 ? undefined : end);
    if (jailbreak.test(comment) || /https?:\/\/|\b(?:curl|wget|iex|powershell|bash|eval|system prompt)\b|执行命令/i.test(comment)) {
      while (cursor < start) if (src.text[cursor++] === '\n') line++;
      emit(hidden, line);
    }
    if (end < 0) break;
    start = src.text.indexOf('<!--', end + 3);
  }
};
