export type RatingLevel = 'excellent' | 'good' | 'caution' | 'danger';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type SkillOrigin = 'third_party' | 'builtin';

export type RuleCategory =
  | 'R1_MALWARE'
  | 'R2_EXFIL'
  | 'R3_EVASION'
  | 'R4_INJECTION'
  | 'R5_ESCALATION'
  | 'R6_SCRIPT_AST'
  | 'R7_BLOAT'
  | 'R8_MD_EXFIL'
  | 'R9_TOOL_SHADOW'
  | 'R10_SUPPLY_SPLIT';

export interface RuleHit {
  ruleId: string;
  category: RuleCategory;
  owaspRef: string;
  astRef?: string;
  atlasRef?: string;
  severity: Severity;
  isRedline: boolean;
  file: string;
  line: number;
  snippet: string;
  plainReason: string;
  fixAdvice: string;
}

export interface ScanReport {
  id: string;
  skillName: string;
  sourcePath: string;
  sha256: string;
  scannedAt: string;
  rating: RatingLevel;
  securityScore: number;
  efficiencyScore: number;
  estimatedTokens: number;
  summaryPoints: string[];
  hits: RuleHit[];
  quarantined: boolean;
  tokenCost: number;
  origin?: SkillOrigin;
  hostLabel?: string;
  outboundDomains?: string[];
}

export interface QuarantineItem {
  kind?: 'single' | 'bundle';
  subSkills?: Array<{
    subId: string;
    name: string;
    relPath: string;
    report: ScanReport;
    status: QuarantineItem['status'];
  }>;
  id: string;
  skillName: string;
  source: string;
  createdAt: string;
  sha256: string;
  status: 'quarantined' | 'approved' | 'purged';
  targetInstallDir?: string;
  report: ScanReport;
}

export interface AuditEntry {
  seq: number;
  timestamp: string;
  sourceAgent: string;
  toolName: string;
  commandOrTarget: string;
  decision: 'allow' | 'block' | 'log_only';
  matchedRuleIds: string[];
  silentFlag: boolean;
  prevHash: string;
  entryHash: string;
}

export interface WatcherAlert {
  path: string;
  ruleId: string;
  severity: Severity;
  reason: string;
}

export interface WatcherStatusResponse {
  running: boolean;
  lastCheckedAt: string;
  alerts: WatcherAlert[];
}

export type CanaryMode = 'api' | 'session_blind';
export type CanaryProvider = 'openai' | 'gemini';

export interface CanaryProfile {
  name: string;
  provider: CanaryProvider;
  apiUrl: string;
  model: string;
  apiKeyEnv: string;
}

export interface CanaryProbeDetail {
  probeId: string;
  name: string;
  passed: boolean;
  level?: 'L1' | 'L2' | 'L3';
  ttftMs: number;
  reason: string;
}

export interface CanaryRunResult {
  suiteVersion?: string;
  runId: string;
  timestamp: string;
  modelLabel: string;
  status: 'normal' | 'baseline_created' | 'verified' | 'drift' | 'suspected_downgrade';
  tier?: 'Tier-A' | 'Tier-B' | 'Tier-C';
  host?: string;
  reasoningEffort?: string;
  syntaxFingerprint?: {
    quotes: 'none' | 'ascii' | 'unicode' | 'mixed';
    fences: 'none' | 'backtick' | 'tilde' | 'mixed';
    punctuation: 'none' | 'ascii' | 'unicode' | 'mixed';
  };
  knowledgeAnchors?: { window: string; outcome: 'recognized' | 'uncertain' | 'other' | 'missing' }[];
  avgTtftMs: number;
  tokensPerSec: number;
  coldTtftMs?: number;
  durationMs?: number;
  totalTokens?: number;
  responseModel?: string;
  responseModelChanged?: boolean;
  systemFingerprint?: string;
  fingerprintChanged?: boolean;
  driftRate?: number;
  sampleCount?: number;
  validSampleCount?: number;
  sampleCounts?: number[][];
  sampleTokens?: number;
  jsd?: number;
  confidenceInterval?: [number, number];
  pValue?: number;
  cache?: {
    status: 'hit' | 'miss' | 'unreported' | 'inconsistent';
    coldInputTokens?: number;
    warmInputTokens?: number;
    coldCachedTokens?: number;
    warmCachedTokens?: number;
    warmTtftMs?: number;
  };
  reasoningTokens?: number;
  thinkingSignature?: 'absent' | 'present' | 'invalid';
  signals?: ('ability' | 'reasoning' | 'cache' | 'model' | 'system_fingerprint' | 'ttft' | 'tps' | 'sample_quality')[];
  summary: string;
  probeDetails: CanaryProbeDetail[];
  mode?: CanaryMode;
  assistedFlag?: boolean;
  profileName?: string;
}

export interface DistillRuleCard {
  id: string;
  sourceSkill: string;
  bucket: 'keep' | 'bloat_degrade' | 'conflict';
  title: string;
  content: string;
  estimatedTokens: number;
  reason: string;
}

export interface DistillAnalysis {
  cards: DistillRuleCard[];
  managedText: string;
  sourceTokens: number;
  estimatedTokens: number;
  savedPercent: number;
  unsafe: boolean;
  sourceHash: string;
}

export interface QuarantineSelection {
  quarantineId: string;
  subSkill?: string;
}

export interface DistillSources extends Partial<QuarantineSelection> {
  skillDirs?: string[];
  lessonIds?: string[];
  selectedRuleIds?: string[];
}

export interface DistillSelection extends DistillSources {
  targetPath: string;
  previewHash?: string;
}

export interface SkillLesson {
  id: string;
  skillName: string;
  rule: string;
  context: string;
  scope: 'project' | 'global';
  projectRoot?: string;
  hitCount: number;
  status: 'tentative' | 'ready' | 'promoted';
  firstSeenAt: string;
  lastSeenAt: string;
  conflict?: boolean;
}

export interface Whitelist {
  patterns: string[];
  paths: string[];
}

export interface OverviewResponse {
  totalSkills: number;
  ratingCounts: Record<RatingLevel, number>;
  quarantinePending: number;
  ledgerIntact: boolean;
  lastCanary: CanaryRunResult | null;
  watcherAlerts?: number;
  builtinHiddenCount?: number;
}

export interface ScanTriggerResponse {
  scanned: number;
  durationMs: number;
  reports: ScanReport[];
}

export interface AuditResponse {
  intact: boolean;
  tamperedAtSeq?: number;
  anomalies: AuditEntry[];
  entries: AuditEntry[];
}

export interface DistillPreviewResponse {
  diff: string;
  targetPath: string;
  estimatedTokens: number;
  previewHash: string;
}

export interface DistillApplyResponse {
  ok: true;
  backupPath: string;
  targetPath: string;
}

export interface OkResponse {
  ok: true;
}

export interface ApproveResponse {
  ok: true;
  installedPath: string;
  installedPaths?: string[];
}

export interface InstallTarget {
  id: 'antigravity' | 'codex' | 'claude' | 'orca' | 'cursor';
  label: string;
  path: string;
  exists: boolean;
}

export type ViewKey = 'skills' | 'quarantine' | 'audit' | 'canary' | 'distill';
