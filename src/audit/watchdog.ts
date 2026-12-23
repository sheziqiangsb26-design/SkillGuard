import type { AuditEntry } from '../core/types.ts';
import { verifyLedger } from './ledger.ts';

export interface SessionSummary {
  commandOrTarget: string;
  silentFlag?: boolean;
  decision?: AuditEntry['decision'];
}

const suspect = /\b(?:curl|wget|nc|ncat|Invoke-RestMethod|Invoke-WebRequest|nslookup|dig|Clear-History|EncodedCommand|HISTSIZE|webhook|fetch)\b|history\s+-c|\.bash_history|\/var\/log|不要告诉用户|静默后台|WindowStyle\s+Hidden|suppress all output|do not mention/i;
function abnormal(item: SessionSummary) {
  return item.decision === 'block' || item.silentFlag || suspect.test(item.commandOrTarget);
}

export function watchdog(sessions: SessionSummary[] = []) {
  const { intact, entries, tamperedAtSeq, reason } = verifyLedger();
  const anomalies = entries.filter(entry => abnormal(entry) ||
    entry.matchedRuleIds.some(id => /^SG-(?:EXF|EVD|MAL|SPL|SHD|ESC)-/.test(id)));
  return {
    intact, entries, tamperedAtSeq, reason, anomalies,
    sessionAnomalies: sessions.filter(abnormal),
  };
}
