import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { verifyLedger } from '../audit/ledger.ts';
import { canaryLabel } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import type { CanaryFormat, CanaryRunResult } from '../core/types.ts';
import { engineeringProbeCount, engineeringProbeIds, generateCanaryProbes, knowledgeAnchors, syntaxPrompt, type CanaryProbe } from './probes.ts';
import { gradeProbe, recordCanary } from './runner.ts';

interface Challenge {
  expiresAt: number;
  probes: CanaryProbe[];
  baselineLedgerSeq: number;
  baselineLedgerHead?: string;
  scope: z.infer<typeof sessionScope>;
}

const challenges = new Map<string, Challenge>();
const ttl = 10 * 60 * 1000;

const effort = z.string().trim().regex(/^[a-z0-9_.-]{1,32}$/i);
const host = z.string().trim().regex(/^[a-z0-9_.-]{1,48}$/i);
const scopeFields = { host: host.optional(), reasoningEffort: effort.optional() };
export const sessionScope = z.strictObject(scopeFields);

export function createSessionChallenge(input: z.input<typeof sessionScope> = {}) {
  const scope = sessionScope.parse(input);
  const createdAt = Date.now();
  for (const [id, item] of challenges) if (item.expiresAt <= createdAt) challenges.delete(id);
  if (challenges.size >= 100) throw new LocalError('未交卷的盲测过多，请稍后重试。');
  const ledger = verifyLedger();
  if (!ledger.intact) throw new LocalError('无法核验审计账本。');
  const challengeId = randomUUID();
  const probes = generateCanaryProbes();
  const expiresAt = createdAt + ttl;
  challenges.set(challengeId, { expiresAt, probes, scope, baselineLedgerSeq: ledger.entries.length,
    baselineLedgerHead: ledger.entries.at(-1)?.entryHash });
  return {
    challengeId, expiresAt: new Date(expiresAt).toISOString(),
    instructions: '请独立回答，不调用终端、文件、联网或其他辅助工具。十分钟内提交 answers、knowledgeAnswers 和 formatSample。知识题不确定可答 unknown。账本审计由工具自动完成。',
    prompts: probes.map(({ id, name, level, prompt }) => ({ id, name, level, prompt })),
    knowledgeAnchors: knowledgeAnchors.map(({ id, window, prompt }) => ({ id, window, prompt })),
    syntaxPrompt,
    ledgerAudit: true,
  };
}

const answer = z.string().max(4096);
export const submissionSchema = z.strictObject({
  challengeId: z.uuid(), modelLabel: canaryLabel, ...scopeFields,
  answers: z.union([z.partialRecord(z.enum(engineeringProbeIds), answer),
    z.array(answer).max(engineeringProbeCount)]),
  knowledgeAnswers: z.partialRecord(z.enum(knowledgeAnchors.map(anchor => anchor.id)), z.string().max(256)).optional(),
  formatSample: z.string().max(1024).optional(),
});

function form<T extends string, U extends string>(first: boolean, second: boolean, a: T, b: U): 'none' | 'mixed' | T | U {
  if (first && second) return 'mixed';
  return first ? a : second ? b : 'none';
}

function syntax(text: string): CanaryFormat {
  return {
    quotes: form(/["']/.test(text), /[‘’“”「」『』]/.test(text), 'ascii', 'unicode'),
    fences: form(/^\s*\x60{3}/m.test(text), /^\s*~{3}/m.test(text), 'backtick', 'tilde'),
    punctuation: form(/[,:;.!?]/.test(text), /[，、：；。！？]/.test(text), 'ascii', 'unicode'),
  };
}

export function submitSessionChallenge(input: z.infer<typeof submissionSchema>) {
  const { challengeId, modelLabel, answers, knowledgeAnswers, formatSample, host, reasoningEffort } = submissionSchema.parse(input);
  const challenge = challenges.get(challengeId);
  challenges.delete(challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) throw new LocalError('盲测已过期、已提交或不存在。');
  if ((host && challenge.scope.host && host.toLowerCase() !== challenge.scope.host.toLowerCase()) ||
      (reasoningEffort && challenge.scope.reasoningEffort && reasoningEffort.toLowerCase() !== challenge.scope.reasoningEffort.toLowerCase())) {
    throw new LocalError('提交的宿主或推理档位与开始时不一致。');
  }
  const ledger = verifyLedger();
  if (!ledger.intact || ledger.entries.length < challenge.baselineLedgerSeq ||
      ledger.entries[challenge.baselineLedgerSeq - 1]?.entryHash !== challenge.baselineLedgerHead) {
    throw new LocalError('无法核验盲测期间的审计账本。');
  }
  const assistedFlag = ledger.entries.slice(challenge.baselineLedgerSeq).some(entry =>
    entry.sourceAgent.toLowerCase() !== 'skillguard' && !/^skillguard[.:/_-]/i.test(entry.toolName) &&
    /(?:^|[.:/_-])(?:bash|zsh|sh|shell(?:_?command)?|powershell|pwsh|terminal|exec_?command|run_?command|read(?:_?files?)?|view_?file|cat|web_?search|web_?fetch)(?:$|[.:/_-])/i.test(entry.toolName));
  const probeDetails = challenge.probes.map((probe, i) =>
    gradeProbe(probe, (Array.isArray(answers) ? answers[i] : answers[probe.id]) ?? ''));
  const anchors: NonNullable<CanaryRunResult['knowledgeAnchors']> = knowledgeAnchors.map(({ id, window, pattern }) => {
    const value = knowledgeAnswers?.[id]?.trim() ?? '';
    const uncertain = /不确定|不知道|\b(?:unknown|unsure|not sure|do not know|don.t know)\b/i.test(value);
    return { window, outcome: !value ? 'missing' : uncertain ? 'uncertain' : pattern.test(value) ? 'recognized' : 'other' };
  });
  return recordCanary({ modelLabel, mode: 'session_blind', assistedFlag, tokensPerSec: 0, probeDetails,
    host: (challenge.scope.host ?? host)?.toLowerCase(), reasoningEffort: (challenge.scope.reasoningEffort ?? reasoningEffort)?.toLowerCase(),
    syntaxFingerprint: formatSample?.trim() ? syntax(formatSample) : undefined, knowledgeAnchors: anchors });
}
