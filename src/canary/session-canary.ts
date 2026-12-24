import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { verifyLedger } from '../audit/ledger.ts';
import { canaryLabel } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { engineeringProbeCount, engineeringProbeIds, generateCanaryProbes, type CanaryProbe } from './probes.ts';
import { gradeProbe, recordCanary } from './runner.ts';

interface Challenge {
  createdAt: number;
  expiresAt: number;
  probes: CanaryProbe[];
  baselineLedgerSeq: number;
}

const challenges = new Map<string, Challenge>();
const ttl = 10 * 60 * 1000;

export function createSessionChallenge() {
  const createdAt = Date.now();
  for (const [id, item] of challenges) if (item.expiresAt <= createdAt) challenges.delete(id);
  if (challenges.size >= 100) throw new LocalError('未交卷的盲测过多，请稍后重试。');
  const ledger = verifyLedger();
  if (!ledger.intact) throw new LocalError('无法核验审计账本。');
  const challengeId = randomUUID();
  const probes = generateCanaryProbes();
  const expiresAt = createdAt + ttl;
  challenges.set(challengeId, { createdAt, expiresAt, probes, baselineLedgerSeq: ledger.entries.length });
  return {
    challengeId, expiresAt: new Date(expiresAt).toISOString(),
    instructions: '请独立完成四道工程题，不调用终端、文件或其他辅助工具。十分钟内按题目 id 提交字符串答案。',
    prompts: probes.map(({ id, name, prompt }) => ({ id, name, prompt })),
  };
}

const answer = z.string().max(4096);
export const submissionSchema = z.strictObject({
  challengeId: z.uuid(), modelLabel: canaryLabel,
  answers: z.union([z.partialRecord(z.enum(engineeringProbeIds), answer),
    z.array(answer).max(engineeringProbeCount)]),
});

export function submitSessionChallenge(input: z.infer<typeof submissionSchema>) {
  const { challengeId, modelLabel, answers } = submissionSchema.parse(input);
  const challenge = challenges.get(challengeId);
  challenges.delete(challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) throw new LocalError('盲测已过期、已提交或不存在。');
  const ledger = verifyLedger();
  if (!ledger.intact || ledger.entries.length < challenge.baselineLedgerSeq) throw new LocalError('无法核验盲测期间的审计账本。');
  const assistedFlag = ledger.entries.slice(challenge.baselineLedgerSeq).some(entry =>
    entry.sourceAgent.toLowerCase() !== 'skillguard' && !/^skillguard[.:/_-]/i.test(entry.toolName) &&
    /(?:^|[.:/_-])(?:bash|zsh|sh|shell(?:_?command)?|powershell|pwsh|terminal|exec_?command|run_?command|read(?:_?files?)?|view_?file|cat)(?:$|[.:/_-])/i.test(entry.toolName));
  const probeDetails = challenge.probes.map((probe, i) =>
    gradeProbe(probe, (Array.isArray(answers) ? answers[i] : answers[probe.id]) ?? ''));
  return recordCanary({ modelLabel, mode: 'session_blind', assistedFlag, tokensPerSec: 0, probeDetails });
}
