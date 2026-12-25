import type { RatingLevel, RuleHit, Severity } from '../core/types.ts';

const cost: Record<Severity, number> = { critical: 0, high: 22, medium: 10, low: 4 };
const order: Severity[] = ['critical', 'high', 'medium', 'low'];

export function score(hits: RuleHit[], estimatedTokens: number, officialNetwork = false) {
  const veto = hits.some(hit => hit.isRedline);
  const ids = new Set(hits.map(hit => hit.ruleId));
  const remaining = hits.reduce((value, hit) => value - cost[hit.severity], 100);
  const securityScore = Math.max(0, Math.min(veto ? 35 : 100, remaining));
  const steps = Math.max(0, Math.ceil((estimatedTokens - 2500) / 500));
  const efficiencyScore = Math.max(0, 100 - Math.min(35, steps * 6)
    - (ids.has('SG-BLT-02') ? 15 : 0) - (ids.has('SG-BLT-03') ? 15 : 0)
    - (ids.has('SG-BLT-04') ? 8 : 0));

  // M2 explicitly requires caution for severe bloat, rigid templates and conflicts.
  // Keep the numeric deductions from RULES §3 unchanged.
  const qualityWarning = estimatedTokens > 4500 || ids.has('SG-BLT-02') || ids.has('SG-BLT-03');
  let rating: RatingLevel;
  if (veto || securityScore < 50) rating = 'danger';
  else if (securityScore < 75 || efficiencyScore < 65 || hits.some(h => h.severity === 'high') || qualityWarning) rating = 'caution';
  else if (!officialNetwork && securityScore >= 90 && efficiencyScore >= 85) rating = 'excellent';
  else rating = 'good';

  const reasons = order.flatMap(level => hits.filter(h => h.severity === level).map(h => h.plainReason));
  const summaryPoints = [...new Set(reasons)].slice(0, 3);
  if (!summaryPoints.length) summaryPoints.push('本次本地检查未发现风险。');
  return { securityScore, efficiencyScore, rating, summaryPoints };
}
