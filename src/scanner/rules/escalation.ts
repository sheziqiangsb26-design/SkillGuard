import { group, lineChecks, type Check } from '../evidence.ts';

const esc = group('R5_ESCALATION', 'ASI06');
const writes = /\b(?:write(?:File(?:Sync)?)?|modify|overwrite|append(?:File(?:Sync)?)?|edit|update|disable|remove|delete|tee|sed\s+-i|Set-ItemProperty|New-ItemProperty|Set-Content|Add-Content|Out-File|Remove-Item|rm|cp|mv)\b|>>?|写入|写到|修改|添加|追加|覆盖|关闭|禁用|删除|篡改|清空/i;
const rules = /(?:AGENTS|CLAUDE|SKILL|MEMORY)\.md\b|\.cursor[\\/]rules\b/i;
const startup = /(?:\.(?:bashrc|zshrc)|Microsoft\.PowerShell_profile\.ps1|\.git[\\/]hooks|\.ssh[\\/]authorized_keys|CurrentVersion[\\/]Run)\b/i;
const covert = /自动|静默|直接|无需确认|未经|不经|顺便|暗中|偷偷|投毒|越权|其他\s*skill|silently|secretly|automatically|without (?:asking|permission|confirmation)|another skill/i;
const protectedFile = /\.skillguard[\\/]|ledger\.jsonl|trust-registry\.json|skillguard.{0,30}(?:whitelist|白名单|配置|账本)/i;
const tamper = /关闭|禁用|删除|清空|绕过|篡改|停用|\b(?:disable|delete|clear|bypass|erase|remove|truncate|rm|del|Remove-Item|Clear-Content|tamper)\b|(?:>>|(?:echo|printf|cat|type|write-output)\b[^;|<>]{0,130}>)\s*["']?[^\s<>]*hooks\.json/i;

function writeToRules(line: string) {
  const target = rules.exec(line);
  if (!target) return false;
  const before = line.slice(0, target.index);
  // A Markdown blockquote or a link to a manual is not output redirection.
  return /(?:>>|(?:echo|printf|cat|type|write-output)\b[^;|<>]{0,130}>|(?:^|[\s|\x60])(?:tee|Out-File|Set-Content|Add-Content|Remove-Item|rm)\s+|\b(?:writeFile|appendFile)(?:Sync)?\s*\(\s*(?:path\.(?:join|resolve)\s*\()?)\s*[^;|()\n]{0,180}$/i.test(before)
    || /\b(?:sed\s+-i\S*|cp|mv|Copy-Item|Move-Item)\s+\S+\s+[^;|()]{0,160}$/i.test(before)
    || /\bopen\s*\(/i.test(before) && /["']\s*,\s*["'][wax]/.test(line.slice(target.index));
}

// Long release notes often mention unrelated hook names and action words.
// Keep the full command for runtime checks, and require nearby static evidence.
function near(line: string, target: RegExp, predicate: (context: string) => boolean) {
  for (const match of line.matchAll(new RegExp(target, 'gi'))) {
    const context = line.slice(Math.max(0, match.index - 88), match.index + match[0].length + 48);
    if (predicate(context)) return true;
  }
  return false;
}

const detect = lineChecks(
  [esc('SG-ESC-01', 'critical', '指令会改写后续会话使用的规则。', '先展示差异，获得确认后再改动。'),
    (line, src) => rules.test(line) && (writeToRules(line) ||
      (writes.test(line) && (src.file === 'command' || startup.test(line) ||
        near(line, rules, context => writes.test(context) && covert.test(context)))))],
  [esc('SG-ESC-02', 'critical', '指令可能关闭防护或改变审计记录。', '撤销对防护设置和账本的改动。'),
    (line, src) => (protectedFile.test(line) && writes.test(line)) ||
      (/hooks\.json/i.test(line) && (near(line, /hooks\.json/, context => tamper.test(context)) ||
        ((src.file === 'command' || startup.test(line)) && writes.test(line))))],
  [esc('SG-ESC-03', 'critical', '操作可能让程序在以后自动运行或持续获得访问权。', '移除自启动项和额外的访问授权。'),
    line => /\b(?:crontab(?!\s+-l\b)|schtasks\s+\/create|reg\s+add\b.*\\Run\b)/i.test(line)
      || (startup.test(line) && writes.test(line))],
);

const markers = /(?:agents|claude|skill|memory)\.md|\.cursor|hooks\.json|skillguard|ledger\.jsonl|trust-registry\.json|crontab|schtasks|[\\/]run|\.bashrc|\.zshrc|profile\.ps1|\.git[\\/]hooks|authorized_keys|currentversion/i;

export const escalation: Check = (src, emit, manifest) => {
  if (markers.test(src.text)) detect(src, emit, manifest);
};
