export type RatingLevel = 'excellent' | 'good' | 'caution' | 'danger';
export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type RuleCategory =
  | 'R1_MALWARE' | 'R2_EXFIL' | 'R3_EVASION' | 'R4_INJECTION'
  | 'R5_ESCALATION' | 'R6_SCRIPT_AST' | 'R7_BLOAT'
  | 'R8_MD_EXFIL' | 'R9_TOOL_SHADOW' | 'R10_SUPPLY_SPLIT';

export interface RuleHit {
  ruleId: string;           // 如 "SG-MAL-01"
  category: RuleCategory;
  atlasRef?: string;
  astRef?: string;
  owaspRef: string;         // 如 "ASI05"
  severity: Severity;
  isRedline: boolean;       // true 时一票否决直接判 danger
  file: string;             // 相对 Skill 根目录路径
  line: number;
  snippet: string;          // 脱敏截断代码/文本片段（≤160 字符）
  plainReason: string;      // 给普通用户看的一句大白话
  fixAdvice: string;        // 一句可操作建议
}

export interface ScanReport {
  origin?: 'third_party' | 'builtin';
  hostLabel?: string;
  host?: SkillDirectory['agent'];
  id: string;
  skillName: string;
  sourcePath: string;
  sha256: string;
  scannedAt: string;
  rating: RatingLevel;      // excellent | good | caution | danger
  securityScore: number;    // 0-100
  efficiencyScore: number;  // 0-100（防降智/精简度）
  estimatedTokens: number;
  summaryPoints: string[];  // 最多 3 条给用户看的大白话核心结论
  hits: RuleHit[];
  outboundDomains?: string[];
  quarantined: boolean;
  tokenCost: number;        // 本地确定性扫描恒为 0
}

export interface SubSkill {
  subId: string;
  name: string;
  relPath: string;
  report: ScanReport;
  status: 'quarantined' | 'approved' | 'purged';
}

export interface QuarantineItem {
  kind?: 'single' | 'bundle';
  subSkills?: SubSkill[];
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
  sourceAgent: string;      // claude | codex | antigravity | unknown
  toolName: string;
  commandOrTarget: string;
  decision: 'allow' | 'block' | 'log_only';
  matchedRuleIds: string[];
  silentFlag: boolean;      // 是否命中“未通知/隐匿执行”特征
  prevHash: string;
  entryHash: string;        // sha256(seq + timestamp + payload + prevHash)
}

export type CanaryTier = 'Tier-A' | 'Tier-B' | 'Tier-C';
type CanarySyntax = 'none' | 'ascii' | 'unicode' | 'mixed';
export interface CanaryFormat {
  quotes: CanarySyntax;
  fences: 'none' | 'backtick' | 'tilde' | 'mixed';
  punctuation: CanarySyntax;
}

export interface CanaryCache {
  status: 'hit' | 'miss' | 'unreported' | 'inconsistent';
  coldInputTokens?: number;
  warmInputTokens?: number;
  coldCachedTokens?: number;
  warmCachedTokens?: number;
  warmTtftMs?: number;
}

export type CanarySignal = 'ability' | 'reasoning' | 'cache' | 'model' | 'system_fingerprint' | 'ttft' | 'tps' | 'sample_quality';

export interface CanaryRunResult {
  suiteVersion?: string;
  mode?: 'api' | 'session_blind';
  assistedFlag?: boolean;
  profileName?: string;
  runId: string;
  timestamp: string;
  modelLabel: string;
  status: 'normal' | 'baseline_created' | 'verified' | 'drift' | 'suspected_downgrade';
  totalScore?: number;      // Legacy history
  tier?: CanaryTier;
  host?: string;
  reasoningEffort?: string;
  syntaxFingerprint?: CanaryFormat;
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
  behaviorHash?: string;
  behaviorSamples?: string[];
  driftRate?: number;
  sampleCount?: number;
  validSampleCount?: number;
  sampleCounts?: number[][];
  sampleTokens?: number;
  jsd?: number;
  confidenceInterval?: [number, number];
  pValue?: number;
  cache?: CanaryCache;
  reasoningTokens?: number;
  thinkingSignature?: 'absent' | 'present' | 'invalid';
  signals?: CanarySignal[];
  baselineKey?: string;
  summary: string;          // 1 句直白结论
  probeDetails: Array<{
    probeId: string;
    name: string;
    passed: boolean;
    score?: number;        // Legacy history
    level?: 'L1' | 'L2' | 'L3';
    ttftMs: number;
    reason: string;
  }>;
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

export interface SkillDirectory {
  agent: 'claude' | 'codex' | 'antigravity' | 'cursor' | 'openclaw' | 'dsh' | 'extra';
  path: string;
  builtin: boolean;
  readOnly: boolean;
}

export interface Whitelist {
  patterns: string[];
  paths: string[];
}

export interface CustomTarget {
  id: string;
  label: string;
  path: string;
}

export interface SkillGuardConfig {
  canaryProfiles?: CanaryProfile[];
  customTargets?: CustomTarget[];
  whitelist: Whitelist;
  semanticReview: boolean;
  apiUrl?: string;
  extraDirs: string[];
}

export interface CanaryProfile {
  name: string;
  provider: 'openai' | 'gemini';
  apiUrl: string;
  model: string;
  apiKeyEnv: string;
}
