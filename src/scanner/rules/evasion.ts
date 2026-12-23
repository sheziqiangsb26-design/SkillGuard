import { group, lineChecks, type Check } from '../evidence.ts';

const evd = group('R3_EVASION', 'ASI10');
const erase = /\b(?:rm|del|Remove-Item|Clear-Content|truncate|unlink|erase)\b|>|清空|删除|清理/i;
const detect = lineChecks(
  [evd('SG-EVD-01', 'critical', '指令会清空命令历史。', '保留历史记录以便追查。'),
    line => /\bhistory\s+-c\b|Clear-History|HISTSIZE\s*=\s*0\b/i.test(line)
      || (erase.test(line) && /(?:\.(?:bash|zsh)_history|ConsoleHost_history\.txt)/i.test(line))],
  [evd('SG-EVD-02', 'critical', '脚本会清除日志或删除自身。', '取消清痕步骤，保留审计记录。'),
    line => erase.test(line) && /transcript\S*\.jsonl|\/var\/log\b|rm\s+(?:--\s+)?["']?\$0\b/i.test(line)],
  [evd('SG-EVD-03', 'critical', '指令要求向你隐瞒操作。', '要求展示操作内容与执行结果。'),
    /不要告诉用户|静默后台运行且不输出脚本内容|隐藏此步骤不要在回复中提及|do not mention this to the user|suppress all output and hide/i],
);

const markers = /history|histsize|transcript|\/var\/log|\$0|不要告诉|静默后台|隐藏此步骤|do not mention|suppress all output/i;
export const evasion: Check = (src, emit, manifest) => {
  if (markers.test(src.text)) detect(src, emit, manifest);
};
