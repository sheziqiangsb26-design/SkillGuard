import type {
  ApproveResponse,
  AuditResponse,
  CanaryProfile,
  CanaryRunResult,
  DistillAnalysis,
  DistillApplyResponse,
  DistillPreviewResponse,
  DistillSelection,
  DistillSources,
  InstallTarget,
  OkResponse,
  OverviewResponse,
  QuarantineItem,
  RatingLevel,
  ScanReport,
  ScanTriggerResponse,
  SkillLesson,
  WatcherStatusResponse,
  Whitelist,
} from '../types';
import {
  INITIAL_MOCK_AUDIT,
  INITIAL_MOCK_CANARY_HISTORY,
  INITIAL_MOCK_LESSONS,
  INITIAL_MOCK_PROFILES,
  INITIAL_MOCK_QUARANTINE,
  INITIAL_MOCK_REPORTS,
  INITIAL_MOCK_TARGETS,
  INITIAL_MOCK_WATCHER,
  INITIAL_MOCK_WHITELIST,
  buildEngineeringProbes,
  buildMockUnifiedDiff,
  createMockDistillAnalysis,
  hash64,
  makeMockScanItem,
} from './mockData';

export const API_PATHS = {
  overview: '/api/overview',
  skills: '/api/skills',
  targets: '/api/targets',
  deleteTarget: '/api/targets/:id',
  scan: '/api/skills/scan',
  quarantine: '/api/quarantine',
  fetch: '/api/quarantine/fetch',
  approve: '/api/quarantine/:id/approve',
  purge: '/api/quarantine/:id/purge',
  audit: '/api/audit',
  watcherStatus: '/api/watcher/status',
  whitelist: '/api/whitelist',
  canaryHistory: '/api/canary/history',
  canaryProfiles: '/api/canary/profiles',
  canaryRun: '/api/canary/run',
  analyze: '/api/distill/analyze',
  lessons: '/api/lessons',
  deleteLesson: '/api/lessons/:id',
  fromLessons: '/api/distill/from-lessons',
  preview: '/api/distill/preview',
  apply: '/api/distill/apply',
  rollback: '/api/distill/rollback',
} as const;

export type ApiMode = 'auto' | 'mock';

interface MockState {
  reports: ScanReport[];
  targets: InstallTarget[];
  quarantine: QuarantineItem[];
  audit: AuditResponse;
  watcher: WatcherStatusResponse;
  whitelist: Whitelist;
  canaryProfiles: CanaryProfile[];
  canaryHistory: CanaryRunResult[];
  lessons: SkillLesson[];
  backups: Record<string, { targetPath: string; cardsCount: number }>;
}

const mockState: MockState = {
  reports: structuredClone(INITIAL_MOCK_REPORTS),
  targets: structuredClone(INITIAL_MOCK_TARGETS),
  quarantine: structuredClone(INITIAL_MOCK_QUARANTINE),
  audit: {
    intact: true,
    anomalies: INITIAL_MOCK_AUDIT.filter((e) => e.silentFlag || e.decision === 'block'),
    entries: structuredClone(INITIAL_MOCK_AUDIT),
  },
  watcher: structuredClone(INITIAL_MOCK_WATCHER),
  whitelist: structuredClone(INITIAL_MOCK_WHITELIST),
  canaryProfiles: structuredClone(INITIAL_MOCK_PROFILES),
  canaryHistory: structuredClone(INITIAL_MOCK_CANARY_HISTORY),
  lessons: structuredClone(INITIAL_MOCK_LESSONS),
  backups: {},
};

const STORAGE_KEY = 'skillguard_api_mode';

let currentMode: ApiMode = (() => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'mock' || saved === 'auto') return saved;
  } catch {
    // 忽略存储限制
  }
  return 'auto';
})();

let lastUsedMock = currentMode === 'mock';
const modeListeners = new Set<(state: { mode: ApiMode; usingMock: boolean }) => void>();

function notify() {
  for (const fn of modeListeners) {
    fn({ mode: currentMode, usingMock: lastUsedMock });
  }
}

export function getApiState() {
  return { mode: currentMode, usingMock: lastUsedMock };
}

export function setApiMode(mode: ApiMode) {
  currentMode = mode;
  lastUsedMock = mode === 'mock';
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // 忽略
  }
  notify();
}

export function subscribeApiState(listener: (state: { mode: ApiMode; usingMock: boolean }) => void) {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

function setUsingMock(val: boolean) {
  if (lastUsedMock !== val) {
    lastUsedMock = val;
    notify();
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit | undefined,
  mockFallback: () => T | Promise<T>,
): Promise<T> {
  const fallback = () => { setUsingMock(true); return mockFallback(); };
  const canFallback = init?.method === undefined || init.method === 'GET';
  if (currentMode === 'mock' || (!canFallback && lastUsedMock)) {
    await new Promise((r) => setTimeout(r, 90));
    return fallback();
  }
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    if (canFallback) return fallback();
    throw new Error('无法连接本机 SkillGuard 服务。');
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    if (canFallback) return fallback();
    throw new Error(`本机服务返回了意外的响应（HTTP ${response.status}）。`);
  }
  setUsingMock(false);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : `HTTP ${response.status}`);
  return data as T;
}

function filterMockReports(includeBuiltin: boolean): ScanReport[] {
  if (includeBuiltin) return [...mockState.reports];
  return mockState.reports.filter((r) => r.origin !== 'builtin');
}

function computeOverview(includeBuiltin: boolean): OverviewResponse {
  const visible = filterMockReports(includeBuiltin);
  const builtinHiddenCount = includeBuiltin
    ? 0
    : mockState.reports.filter((r) => r.origin === 'builtin').length;
  const ratingCounts: Record<RatingLevel, number> = {
    excellent: 0,
    good: 0,
    caution: 0,
    danger: 0,
  };
  for (const r of visible) {
    ratingCounts[r.rating] += 1;
  }
  return {
    totalSkills: visible.length,
    ratingCounts,
    quarantinePending: mockState.quarantine.filter((q) => q.status === 'quarantined').length,
    ledgerIntact: mockState.audit.intact,
    lastCanary: mockState.canaryHistory[0] ?? null,
    watcherAlerts: mockState.watcher.alerts.length,
    builtinHiddenCount,
  };
}

export function inferHostLabel(report: ScanReport): string {
  if (report.origin === 'builtin') return '内置';
  if (report.hostLabel) return report.hostLabel;
  const p = report.sourcePath.toLowerCase();
  if (p.includes('quarantine')) return '隔离区';
  if (p.includes('.claude')) return 'Claude';
  if (p.includes('.codex')) return 'Codex';
  if (p.includes('.cursor')) return 'Cursor';
  if (p.includes('.dsh')) return 'DeepSeek Harness';
  if (p.includes('orca')) return 'Orca';
  if (p.includes('.agents')) return 'Agents';
  return '本地';
}

function mockDistill(sources: DistillSources): DistillAnalysis {
  const lessons = (sources.lessonIds ?? []).map(id => {
    const lesson = mockState.lessons.find(item => item.id === id);
    if (!lesson) throw new Error('当前范围内不存在该经验。');
    return lesson;
  });
  if (!sources.quarantineId) return createMockDistillAnalysis(sources.skillDirs ?? [], lessons);
  const item = mockState.quarantine.find(entry => entry.id === sources.quarantineId);
  if (!item || item.status === 'purged') throw new Error('隔离项不存在。');
  const report = item.kind === 'bundle'
    ? item.subSkills?.find(sub => sub.subId === sources.subSkill)?.report : item.report;
  if (!report || report.rating === 'danger' || report.hits.some(hit => hit.isRedline)) {
    throw new Error('该隔离项当前无法蒸馏。');
  }
  return createMockDistillAnalysis([report.skillName], lessons);
}

function mockSelection({ targetPath, previewHash: _, ...sources }: DistillSelection) {
  const analysis = mockDistill(sources);
  const keep = analysis.cards.filter(card => card.bucket === 'keep' &&
    (!sources.selectedRuleIds || sources.selectedRuleIds.includes(card.id)));
  if (!keep.length) throw new Error('没有可保留的规则。');
  const previewHash = hash64(JSON.stringify([targetPath, sources, analysis.sourceHash]));
  return { targetPath, previewHash, keep, estimatedTokens: keep.reduce((sum, card) => sum + card.estimatedTokens, 0) };
}

export const apiClient = {
  getOverview(includeBuiltin = false): Promise<OverviewResponse> {
    const url = `${API_PATHS.overview}?includeBuiltin=${includeBuiltin ? 'true' : 'false'}`;
    return requestJson(url, undefined, () => computeOverview(includeBuiltin));
  },

  getSkills(includeBuiltin = false): Promise<ScanReport[]> {
    const url = `${API_PATHS.skills}?includeBuiltin=${includeBuiltin ? 'true' : 'false'}`;
    return requestJson(url, undefined, () => filterMockReports(includeBuiltin));
  },

  getTargets(): Promise<InstallTarget[]> {
    return requestJson(API_PATHS.targets, undefined, () => structuredClone(mockState.targets));
  },

  addTarget(payload: { label: string; path: string }): Promise<InstallTarget> {
    return requestJson(
      API_PATHS.targets,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const label = payload.label.trim();
        const path = payload.path.trim();
        if (!label || !path) throw new Error('请填写名称和绝对路径。');
        const created: InstallTarget = {
          id: crypto.randomUUID(),
          label,
          path,
          exists: false,
          custom: true,
        };
        mockState.targets.push(created);
        return structuredClone(created);
      },
    );
  },

  deleteTarget(id: string): Promise<OkResponse> {
    const path = API_PATHS.deleteTarget.replace(':id', encodeURIComponent(id));
    return requestJson(path, { method: 'DELETE' }, () => {
      mockState.targets = mockState.targets.filter((t) => t.id !== id);
      return { ok: true };
    });
  },

  runScan(includeBuiltin = false): Promise<ScanTriggerResponse> {
    return requestJson(
      API_PATHS.scan,
      { method: 'POST', body: JSON.stringify({ includeBuiltin }) },
      () => {
        const now = new Date().toISOString();
        mockState.reports = mockState.reports.map((r) => ({ ...r, scannedAt: now }));
        const visible = filterMockReports(includeBuiltin);
        return {
          scanned: visible.length,
          durationMs: 136,
          reports: visible,
        };
      },
    );
  },

  getQuarantine(): Promise<QuarantineItem[]> {
    return requestJson(API_PATHS.quarantine, undefined, () => [...mockState.quarantine]);
  },

  fetchToQuarantine(source: string): Promise<QuarantineItem> {
    return requestJson(
      API_PATHS.fetch,
      { method: 'POST', body: JSON.stringify({ source }) },
      () => {
        const item = makeMockScanItem(source);
        mockState.quarantine.unshift(item);
        if (!mockState.reports.some((r) => r.skillName === item.skillName)) {
          mockState.reports.unshift(item.report);
        }
        return item;
      },
    );
  },

  approveQuarantine(payload: { id: string; targetDir?: string; targetDirs?: string[]; force?: boolean; subSkills?: string[] }): Promise<ApproveResponse> {
    const path = API_PATHS.approve.replace(':id', encodeURIComponent(payload.id));
    return requestJson(
      path,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const dirs = Array.from(
          new Set([...(payload.targetDirs ?? []), ...(payload.targetDir?.trim() ? [payload.targetDir.trim()] : [])]),
        );
        if (!dirs.length) throw new Error('请至少选择一个目标目录。');
        const target = mockState.quarantine.find((q) => q.id === payload.id);
        if (!target || target.status !== 'quarantined') throw new Error('隔离项已处理或不存在。');
        if (target.kind === 'bundle') {
          const selected = (payload.subSkills ?? []).map(id => target.subSkills?.find(sub => sub.subId === id));
          if (!selected.length || selected.some(sub => !sub || sub.status !== 'quarantined' ||
              sub.report.rating === 'danger' || sub.report.hits.some(hit => hit.isRedline))) {
            throw new Error('请选择可放行的子技能。');
          }
          const installedPaths: string[] = [];
          for (const dir of dirs) {
            for (const sub of selected) {
              const installedPath = dir.replace(/[\\/]$/, '') + '/' + sub!.name;
              installedPaths.push(installedPath);
            }
          }
          for (const sub of selected) {
            sub!.status = 'approved';
            mockState.reports.unshift({ ...sub!.report, sourcePath: dirs[0].replace(/[\\/]$/, '') + '/' + sub!.name, quarantined: false, hostLabel: '本地' });
          }
          if (target.subSkills?.every(sub => sub.status !== 'quarantined')) target.status = 'approved';
          return { ok: true, installedPath: installedPaths[0], installedPaths };
        }
        if (target.report.rating === 'danger' && !payload.force) {
          throw new Error('危险项需二次确认强制放行');
        }
        const installedPaths = dirs.map((dir) => `${dir.replace(/[\\/]$/, '')}/${target.skillName}`);
        target.status = 'approved';
        target.targetInstallDir = installedPaths[0];
        target.report.quarantined = false;
        target.report.hostLabel = '本地';
        const idx = mockState.reports.findIndex((r) => r.id === target.report.id);
        if (idx >= 0) {
          mockState.reports[idx] = { ...target.report, quarantined: false, hostLabel: '本地' };
        }
        return {
          ok: true,
          installedPath: installedPaths[0],
          installedPaths,
        };
      },
    );
  },

  purgeQuarantine(id: string): Promise<OkResponse> {
    const path = API_PATHS.purge.replace(':id', encodeURIComponent(id));
    return requestJson(
      path,
      { method: 'POST', body: JSON.stringify({ id }) },
      () => {
        const target = mockState.quarantine.find((q) => q.id === id);
        if (target) {
          target.status = 'purged';
          mockState.reports = mockState.reports.filter((r) => r.id !== target.report.id);
        }
        return { ok: true };
      },
    );
  },

  getAudit(): Promise<AuditResponse> {
    return requestJson(API_PATHS.audit, undefined, () => structuredClone(mockState.audit));
  },

  getWatcherStatus(): Promise<WatcherStatusResponse> {
    return requestJson(API_PATHS.watcherStatus, undefined, () => structuredClone(mockState.watcher));
  },

  getWhitelist(): Promise<Whitelist> {
    return requestJson(API_PATHS.whitelist, undefined, () => structuredClone(mockState.whitelist));
  },

  updateWhitelist(payload: Partial<Whitelist>): Promise<Whitelist> {
    return requestJson(
      API_PATHS.whitelist,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        if (payload.patterns !== undefined) {
          mockState.whitelist.patterns = Array.from(
            new Set(payload.patterns.map((p) => p.trim()).filter(Boolean)),
          );
        }
        if (payload.paths !== undefined) {
          mockState.whitelist.paths = Array.from(
            new Set(payload.paths.map((p) => p.trim()).filter(Boolean)),
          );
        }
        return structuredClone(mockState.whitelist);
      },
    );
  },

  getCanaryHistory(): Promise<CanaryRunResult[]> {
    return requestJson(API_PATHS.canaryHistory, undefined, () => structuredClone(mockState.canaryHistory));
  },

  getCanaryProfiles(): Promise<CanaryProfile[]> {
    return requestJson(API_PATHS.canaryProfiles, undefined, () => structuredClone(mockState.canaryProfiles));
  },

  saveCanaryProfiles(profiles: CanaryProfile[]): Promise<CanaryProfile[]> {
    return requestJson(API_PATHS.canaryProfiles, { method: 'POST', body: JSON.stringify(profiles) }, () => {
      mockState.canaryProfiles = structuredClone(profiles);
      return structuredClone(mockState.canaryProfiles);
    });
  },

  runCanary(options: { modelLabel?: string; profile?: string; sampleCount?: number } = {}): Promise<CanaryRunResult> {
    return requestJson(
      API_PATHS.canaryRun,
      { method: 'POST', body: JSON.stringify(options) },
      () => {
        const now = new Date();
        const profile = mockState.canaryProfiles.find(row => row.name === options.profile);
        const label = profile?.model ?? options.modelLabel ?? 'mock-model';
        const gemini = profile?.provider === 'gemini';
        const sampleCount = options.sampleCount ?? 20;
        const baseline = mockState.canaryHistory.some(row => row.mode === 'api' && row.profileName === profile?.name && row.modelLabel === label);
        const status = !baseline ? 'baseline_created' : gemini ? 'drift' : 'verified';
        const result: CanaryRunResult = {
          runId: crypto.randomUUID(),
          timestamp: now.toISOString(),
          modelLabel: label,
          profileName: profile?.name,
          mode: 'api',
          suiteVersion: '1.0.0',
          status,
          sampleCount,
          validSampleCount: sampleCount,
          ...(baseline ? { jsd: gemini ? 0.29 : 0.07, confidenceInterval: [0.02, 0.35] } : {}),
          cache: { status: gemini ? 'miss' : 'hit', coldCachedTokens: 0, warmCachedTokens: gemini ? 0 : 1152, warmTtftMs: gemini ? 570 : 209 },
          avgTtftMs: gemini ? 575 : 635,
          coldTtftMs: gemini ? 610 : 685,
          tokensPerSec: gemini ? 88.4 : 75.6,
          responseModel: label,
          ...(gemini ? {} : { systemFingerprint: 'fp_mock', fingerprintChanged: false }),
          summary: status === 'baseline_created' ? '已建立本机基准指纹。' :
            status === 'drift' ? '本次单字样本有波动。' : '本次样本与本机基准一致。',
          probeDetails: buildEngineeringProbes(gemini ? 3 : 4),
        };
        mockState.canaryHistory.unshift(result);
        return result;
      },
    );
  },

  listLessons(): Promise<SkillLesson[]> {
    return requestJson(API_PATHS.lessons, undefined, () => structuredClone(mockState.lessons));
  },

  deleteLesson(id: string): Promise<OkResponse> {
    return requestJson(API_PATHS.deleteLesson.replace(':id', encodeURIComponent(id)), { method: 'DELETE' }, () => {
      mockState.lessons = mockState.lessons.filter(lesson => lesson.id !== id);
      return { ok: true };
    });
  },

  analyzeDistill(sources: DistillSources): Promise<DistillAnalysis> {
    return requestJson(
      sources.lessonIds?.length ? API_PATHS.fromLessons : API_PATHS.analyze,
      { method: 'POST', body: JSON.stringify(sources) },
      () => mockDistill(sources),
    );
  },

  previewDistill(payload: DistillSelection): Promise<DistillPreviewResponse> {
    return requestJson(
      API_PATHS.preview,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const { keep, ...preview } = mockSelection(payload);
        return { ...preview, diff: buildMockUnifiedDiff(keep, payload.targetPath) };
      },
    );
  },

  applyDistill(payload: DistillSelection): Promise<DistillApplyResponse> {
    return requestJson(
      API_PATHS.apply,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const { keep, previewHash } = mockSelection(payload);
        if (payload.previewHash !== previewHash) throw new Error('来源或目标已变化，请重新预览。');
        for (const lesson of mockState.lessons) {
          if (payload.lessonIds?.includes(lesson.id)) lesson.status = 'promoted';
        }
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const backupPath = `~/.skillguard/backups/${stamp}`;
        mockState.backups[backupPath] = {
          targetPath: payload.targetPath,
          cardsCount: keep.length,
        };
        return {
          ok: true,
          backupPath,
          targetPath: payload.targetPath,
        };
      },
    );
  },

  rollbackDistill(backupPath: string): Promise<OkResponse> {
    return requestJson(
      API_PATHS.rollback,
      { method: 'POST', body: JSON.stringify({ backupPath }) },
      () => {
        delete mockState.backups[backupPath];
        return { ok: true };
      },
    );
  },
};
