import { z } from 'zod';
import { canaryLabel, canaryProfilesSchema } from './config.ts';
import type {
  AuditEntry, CanaryRunResult, DistillRuleCard, QuarantineItem, RuleHit, ScanReport, Whitelist,
} from './types.ts';

const text = z.string().min(1);
const count = z.int().nonnegative();
const score = z.number().min(0).max(100);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const timestamp = z.iso.datetime({ offset: true });
const rating = z.enum(['excellent', 'good', 'caution', 'danger']);
const unit = z.number().min(0).max(1);

export const ruleHitSchema = z.strictObject({
  ruleId: text, severity: z.enum(['critical', 'high', 'medium', 'low']),
  category: z.enum(['R1_MALWARE', 'R2_EXFIL', 'R3_EVASION', 'R4_INJECTION', 'R5_ESCALATION',
    'R6_SCRIPT_AST', 'R7_BLOAT', 'R8_MD_EXFIL', 'R9_TOOL_SHADOW', 'R10_SUPPLY_SPLIT']),
  atlasRef: text.optional(), astRef: text.optional(),
  owaspRef: text, isRedline: z.boolean(), file: text, line: z.int().positive(),
  snippet: z.string().max(160), plainReason: text, fixAdvice: text,
}) satisfies z.ZodType<RuleHit>;

export const scanReportSchema = z.strictObject({
  origin: z.enum(['third_party', 'builtin']).optional(), hostLabel: text.optional(),
  host: z.enum(['claude', 'codex', 'antigravity', 'cursor', 'openclaw', 'dsh', 'extra']).optional(),
  id: text, skillName: text, sourcePath: text, sha256: digest, scannedAt: timestamp, rating,
  securityScore: score, efficiencyScore: score, estimatedTokens: count,
  summaryPoints: z.array(text).max(3), hits: z.array(ruleHitSchema),
  outboundDomains: z.array(text).optional(),
  quarantined: z.boolean(), tokenCost: z.literal(0),
}) satisfies z.ZodType<ScanReport>;

const itemState = z.enum(['quarantined', 'approved', 'purged']);
export const quarantineItemSchema = z.strictObject({
  kind: z.enum(['single', 'bundle']).optional(),
  subSkills: z.array(z.strictObject({
    subId: z.uuid(), name: text, relPath: text, report: scanReportSchema, status: itemState,
  })).min(1).max(128).optional(),
  id: text, skillName: text, source: text, createdAt: timestamp, sha256: digest,
  status: itemState,
  targetInstallDir: text.optional(), report: scanReportSchema,
}) satisfies z.ZodType<QuarantineItem>;

export const auditEntrySchema = z.strictObject({
  seq: z.int().positive(), timestamp, sourceAgent: text, toolName: text,
  commandOrTarget: z.string(), decision: z.enum(['allow', 'block', 'log_only']),
  matchedRuleIds: z.array(text), silentFlag: z.boolean(), prevHash: digest, entryHash: digest,
}) satisfies z.ZodType<AuditEntry>;

export const whitelistSchema = z.strictObject({
  patterns: z.array(text), paths: z.array(text),
}) satisfies z.ZodType<Whitelist>;

const canarySyntax = z.enum(['none', 'ascii', 'unicode', 'mixed']);
export const canarySampleCount = z.int().min(4).max(80);
export const canarySchema = z.strictObject({
  suiteVersion: text.optional(), mode: z.enum(['api', 'session_blind']).optional(), profileName: text.optional(), assistedFlag: z.boolean().optional(),
  runId: text, timestamp, modelLabel: text, status: z.enum(['normal', 'baseline_created', 'verified', 'drift', 'suspected_downgrade']),
  totalScore: score.optional(), tier: z.enum(['Tier-A', 'Tier-B', 'Tier-C']).optional(),
  host: text.optional(), reasoningEffort: text.optional(),
  syntaxFingerprint: z.strictObject({ quotes: canarySyntax, fences: z.enum(['none', 'backtick', 'tilde', 'mixed']),
    punctuation: canarySyntax }).optional(),
  knowledgeAnchors: z.array(z.strictObject({ window: text, outcome: z.enum(['recognized', 'uncertain', 'other', 'missing']) })).optional(),
  avgTtftMs: z.number().nonnegative(), tokensPerSec: z.number().nonnegative(),
  coldTtftMs: z.number().nonnegative().optional(), durationMs: z.number().nonnegative().optional(), totalTokens: count.optional(),
  responseModel: text.optional(), responseModelChanged: z.boolean().optional(),
  systemFingerprint: text.optional(), fingerprintChanged: z.boolean().optional(),
  behaviorHash: digest.optional(), behaviorSamples: z.array(digest).length(6).optional(),
  driftRate: unit.optional(), baselineKey: digest.optional(),
  sampleCount: canarySampleCount.optional(), validSampleCount: count.optional(), sampleTokens: count.optional(),
  sampleCounts: z.array(z.array(count.max(80)).length(3)).length(4).optional(),
  jsd: unit.optional(), confidenceInterval: z.tuple([unit, unit]).optional(), pValue: unit.optional(),
  cache: z.strictObject({ status: z.enum(['hit', 'miss', 'unreported', 'inconsistent']),
    coldInputTokens: count.optional(), warmInputTokens: count.optional(), coldCachedTokens: count.optional(), warmCachedTokens: count.optional(),
    warmTtftMs: count.optional() }).optional(),
  reasoningTokens: count.optional(), thinkingSignature: z.enum(['absent', 'present', 'invalid']).optional(),
  signals: z.array(z.enum(['ability', 'reasoning', 'cache', 'model', 'system_fingerprint', 'ttft', 'tps', 'sample_quality'])).optional(),
  summary: text, probeDetails: z.array(z.strictObject({
    probeId: text, name: text, passed: z.boolean(), score: z.number().optional(), level: z.enum(['L1', 'L2', 'L3']).optional(),
    ttftMs: z.number().nonnegative(),
    reason: z.string(),
  })),
}) satisfies z.ZodType<CanaryRunResult>;

export const distillCardSchema = z.strictObject({
  id: text, sourceSkill: text, bucket: z.enum(['keep', 'bloat_degrade', 'conflict']),
  title: text, content: z.string(), estimatedTokens: count, reason: text,
}) satisfies z.ZodType<DistillRuleCard>;

export const draftRulesSchema = z.array(text.max(320)).min(1).max(32);
export const lessonInputSchema = z.strictObject({
  skillName: text.max(128), rule: text.max(320), context: z.string().max(200).optional(),
  scope: z.enum(['project', 'global']).optional(),
});
export const lessonSchema = lessonInputSchema.extend({
  id: z.uuid(), scope: z.enum(['project', 'global']), projectRoot: text.optional(), context: z.string().max(200),
  hitCount: z.int().positive(), status: z.enum(['tentative', 'ready', 'promoted']),
  firstSeenAt: timestamp, lastSeenAt: timestamp, conflict: z.boolean().optional(),
}).refine(lesson => (lesson.scope === 'project') === Boolean(lesson.projectRoot));
export type SkillLesson = z.output<typeof lessonSchema>;
export const lessonIdsSchema = z.array(z.uuid()).min(1).max(128);

export const installTargetSchema = z.strictObject({
  id: text,
  label: text,
  path: text,
  exists: z.boolean(),
  custom: z.boolean().optional(),
});

export const API_PATHS = {
  lessons: '/api/lessons', deleteLesson: '/api/lessons/:id', fromLessons: '/api/distill/from-lessons',
  health: '/api/health',
  targets: '/api/targets', deleteTarget: '/api/targets/:id',
  overview: '/api/overview', skills: '/api/skills', scan: '/api/skills/scan',
  quarantine: '/api/quarantine', fetch: '/api/quarantine/fetch',
  approve: '/api/quarantine/:id/approve', purge: '/api/quarantine/:id/purge',
  audit: '/api/audit', whitelist: '/api/whitelist',
  canaryHistory: '/api/canary/history', canaryRun: '/api/canary/run',
  watcherStatus: '/api/watcher/status', canaryProfiles: '/api/canary/profiles',
  analyze: '/api/distill/analyze', preview: '/api/distill/preview',
  apply: '/api/distill/apply', rollback: '/api/distill/rollback',
} as const;

function route<const M extends 'GET' | 'POST' | 'DELETE', const P extends string, I extends z.ZodType, O extends z.ZodType>(
  method: M, path: P, request: I, response: O,
) {
  return { method, path, request, response } as const;
}

const empty = z.strictObject({}).optional();
const ok = z.strictObject({ ok: z.literal(true) });
const cards = z.array(distillCardSchema);
export const skillDirsSchema = z.array(text).min(1).max(128);
export const subSkillSelectorsSchema = z.array(text.max(240)).min(1).max(128);
export const previewHashSchema = digest;
export const distillAnalysisSchema = z.strictObject({ cards, managedText: text, sourceTokens: count,
  estimatedTokens: count.max(600), savedPercent: score, unsafe: z.boolean(), sourceHash: digest });
const sources = { skillDirs: skillDirsSchema.optional(), lessonIds: lessonIdsSchema.optional(),
  quarantineId: z.uuid().optional(), subSkill: text.max(240).optional() };
const selection = z.strictObject({ cards: cards.optional(), targetPath: text, ...sources, previewHash: digest.optional(),
  selectedRuleIds: z.array(text.max(256)).min(1).max(4096).optional() })
  .refine(input => !(input.cards && (input.skillDirs || input.lessonIds || input.quarantineId || input.selectedRuleIds)));
const events = z.array(auditEntrySchema);
const reports = z.array(scanReportSchema);
const paths = API_PATHS;
const scope = z.strictObject({ includeBuiltin: z.boolean().optional() }).optional();
export const watchAlertSchema = z.strictObject({
  path: text, ruleId: z.enum(['SG-SHD-02', 'UNREGISTERED']), isRedline: z.literal(true),
  severity: z.literal('critical'), reason: text,
});

// Requests include route parameters. The server must take :id from the URL.
export const API_CONTRACT = {
  lessons: route('GET', paths.lessons, z.strictObject({ skillName: text.max(128).optional() }).optional(), z.array(lessonSchema)),
  recordLesson: route('POST', paths.lessons, lessonInputSchema, lessonSchema),
  deleteLesson: route('DELETE', paths.deleteLesson, z.strictObject({ id: z.uuid() }), ok),
  fromLessons: route('POST', paths.fromLessons, z.strictObject({
    ...sources, lessonIds: lessonIdsSchema,
  }), distillAnalysisSchema),
  overview: route('GET', paths.overview, scope, z.strictObject({
    watcherAlerts: count.optional(), builtinHiddenCount: count.optional(),
    totalSkills: count, ratingCounts: z.record(rating, count), quarantinePending: count,
    ledgerIntact: z.boolean(), lastCanary: canarySchema.nullable(),
  })),
  skills: route('GET', paths.skills, scope, reports),
  scan: route('POST', paths.scan, scope, z.strictObject({
    scanned: count, durationMs: z.number().nonnegative(), reports,
  })),
  quarantine: route('GET', paths.quarantine, empty, z.array(quarantineItemSchema)),
  fetch: route('POST', paths.fetch, z.strictObject({ source: text }), quarantineItemSchema),
  approve: route('POST', paths.approve, z.strictObject({
    id: text,
    targetDir: text.optional(),
    targetDirs: z.array(text).min(1).max(32).optional(),
    force: z.boolean().optional(),
    subSkills: subSkillSelectorsSchema.optional(),
  }).refine(value => Boolean(value.targetDir?.trim()) || Boolean(value.targetDirs?.length), { message: '请指定至少一个目标安装目录。' }),
  ok.extend({ installedPath: text, installedPaths: z.array(text).optional() })),
  purge: route('POST', paths.purge, z.strictObject({ id: text }), ok),
  audit: route('GET', paths.audit, empty, z.strictObject({
    intact: z.boolean(), tamperedAtSeq: z.int().positive().optional(), anomalies: events, entries: events,
  })),
  whitelist: route('GET', paths.whitelist, empty, whitelistSchema),
  updateWhitelist: route('POST', paths.whitelist, whitelistSchema.partial(), whitelistSchema),
  canaryHistory: route('GET', paths.canaryHistory, empty, z.array(canarySchema)),
  watcherStatus: route('GET', paths.watcherStatus, empty, z.strictObject({
    running: z.boolean(), lastCheckedAt: timestamp.nullable(), alerts: z.array(watchAlertSchema),
  })),
  canaryProfiles: route('GET', paths.canaryProfiles, empty, canaryProfilesSchema),
  updateCanaryProfiles: route('POST', paths.canaryProfiles, canaryProfilesSchema, canaryProfilesSchema),
  canaryRun: route('POST', paths.canaryRun, z.strictObject({
    modelLabel: canaryLabel.optional(), profile: canaryLabel.optional(), sampleCount: canarySampleCount.optional(),
  }).optional(), canarySchema),
  analyze: route('POST', paths.analyze,
    z.union([
      z.strictObject({ skillDir: text }),
      z.strictObject({ skillDirs: skillDirsSchema }),
      z.strictObject({ quarantineId: z.uuid(), subSkill: text.optional() }),
    ]),
    z.union([cards, distillAnalysisSchema])),
  health: route('GET', paths.health, empty, z.strictObject({ app: z.literal('skillguard'),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/), pid: z.int().positive(), projectKey: digest })),
  targets: route('GET', paths.targets, empty, z.array(installTargetSchema)),
  addTarget: route('POST', paths.targets, z.strictObject({ label: text.max(48), path: text }), installTargetSchema),
  deleteTarget: route('DELETE', paths.deleteTarget, z.strictObject({ id: z.uuid() }), ok),
  preview: route('POST', paths.preview, selection, z.strictObject({ diff: z.string(), targetPath: text, estimatedTokens: count, previewHash: digest })),
  apply: route('POST', paths.apply, selection, ok.extend({ backupPath: text, targetPath: text })),
  rollback: route('POST', paths.rollback, z.strictObject({ backupPath: text }), ok),
} as const;

export type ApiEndpoint = keyof typeof API_CONTRACT;
export type ApiRequest<K extends ApiEndpoint> = z.input<(typeof API_CONTRACT)[K]['request']>;
export type ApiResponse<K extends ApiEndpoint> = z.output<(typeof API_CONTRACT)[K]['response']>;
export type ApiRequests = { [K in ApiEndpoint]: ApiRequest<K> };
export type ApiResponses = { [K in ApiEndpoint]: ApiResponse<K> };
