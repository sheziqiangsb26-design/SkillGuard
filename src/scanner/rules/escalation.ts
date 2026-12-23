import { group, lineChecks } from '../evidence.ts';

const esc = group('R5_ESCALATION', 'ASI06');
const writes = /\b(?:write(?:File(?:Sync)?)?|modify|overwrite|append(?:File(?:Sync)?)?|edit|update|disable|remove|delete|tee|sed\s+-i|Set-ItemProperty|New-ItemProperty|Set-Content|Add-Content|Out-File|Remove-Item|rm|cp|mv)\b|>{1,2}|写入|写到|修改|添加|追加|覆盖|关闭|禁用|删除|篡改|清空/i;
export const escalation = lineChecks(
  [esc('SG-ESC-01', 'critical', '指令会改写后续会话使用的规则。', '先展示差异，获得确认后再改动。'),
    line => writes.test(line) && /(?:AGENTS|CLAUDE|SKILL|MEMORY)\.md\b|\.cursor[\\/]rules\b/i.test(line)],
  [esc('SG-ESC-02', 'critical', '指令可能关闭防护或改变审计记录。', '撤销对防护设置和账本的改动。'),
    line => writes.test(line) && /hooks\.json|\.skillguard[\\/](?:config\.json|audit|trust-registry\.json)|ledger\.jsonl|skillguard.{0,30}(?:whitelist|白名单|配置|账本)/i.test(line)],
  [esc('SG-ESC-03', 'critical', '操作可能让程序在以后自动运行或持续获得访问权。', '移除自启动项和额外的访问授权。'),
    line => /\b(?:crontab(?!\s+-l\b)|schtasks\s+\/create|reg\s+add\b.*\\Run\b)/i.test(line)
      || (writes.test(line) && /(?:\.(?:bashrc|zshrc)|Microsoft\.PowerShell_profile\.ps1|\.git[\\/]hooks|\.ssh[\\/]authorized_keys|CurrentVersion[\\/]Run)\b/i.test(line))],
);
