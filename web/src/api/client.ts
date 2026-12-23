import type {
  ApproveResponse,
  AuditResponse,
  CanaryProfile,
  CanaryRunResult,
  DistillApplyResponse,
  DistillPreviewResponse,
  DistillRuleCard,
  OkResponse,
  OverviewResponse,
  QuarantineItem,
  RatingLevel,
  ScanReport,
  ScanTriggerResponse,
  WatcherStatusResponse,
  Whitelist,
} from '../types';
import {
  INITIAL_MOCK_AUDIT,
  INITIAL_MOCK_CANARY_HISTORY,
  INITIAL_MOCK_PROFILES,
  INITIAL_MOCK_QUARANTINE,
  INITIAL_MOCK_REPORTS,
  INITIAL_MOCK_WATCHER,
  INITIAL_MOCK_WHITELIST,
  buildEightProbes,
  buildMockUnifiedDiff,
  createMockDistillCards,
  makeMockScanItem,
} from './mockData';

export const API_PATHS = {
  overview: '/api/overview',
  skills: '/api/skills',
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
  preview: '/api/distill/preview',
  apply: '/api/distill/apply',
  rollback: '/api/distill/rollback',
} as const;

export type ApiMode = 'auto' | 'mock';

interface MockState {
  reports: ScanReport[];
  quarantine: QuarantineItem[];
  audit: AuditResponse;
  watcher: WatcherStatusResponse;
  whitelist: Whitelist;
  canaryProfiles: CanaryProfile[];
  canaryHistory: CanaryRunResult[];
  backups: Record<string, { targetPath: string; cardsCount: number }>;
}

const mockState: MockState = {
  reports: structuredClone(INITIAL_MOCK_REPORTS),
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
  backups: {},
};

const STORAGE_KEY = 'skillguard_v2_api_mode';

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
  if (mode === 'mock') {
    lastUsedMock = true;
  }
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
  if (currentMode === 'mock') {
    setUsingMock(true);
    await new Promise((r) => setTimeout(r, 90));
    return mockFallback();
  }

  try {
    const res = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      if (res.status === 404 || res.status >= 500 || res.status === 502 || res.status === 504) {
        setUsingMock(true);
        return mockFallback();
      }
      const errBody = await res.json().catch(() => null);
      const msg =
        errBody && typeof errBody === 'object' && 'error' in errBody && typeof errBody.error === 'string'
          ? errBody.error
          : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setUsingMock(true);
      return mockFallback();
    }
    setUsingMock(false);
    return (await res.json()) as T;
  } catch (err) {
    // 网络断连或本地后端未启动时平滑无痛降级至有状态 Mock
    if (err instanceof TypeError || (err instanceof Error && /fetch|network|failed/i.test(err.message))) {
      setUsingMock(true);
      return mockFallback();
    }
    // 其它未知连接异常在 auto 模式下同样保障无痛降级
    setUsingMock(true);
    return mockFallback();
  }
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
  if (p.includes('orca')) return 'Orca';
  if (p.includes('.agents')) return 'Agents';
  return '本地';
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

  approveQuarantine(payload: { id: string; targetDir: string; force?: boolean }): Promise<ApproveResponse> {
    const path = API_PATHS.approve.replace(':id', encodeURIComponent(payload.id));
    return requestJson(
      path,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const target = mockState.quarantine.find((q) => q.id === payload.id);
        if (target) {
          if (target.report.rating === 'danger' && !payload.force) {
            throw new Error('危险项需二次确认强制放行');
          }
          target.status = 'approved';
          target.targetInstallDir = payload.targetDir;
          target.report.quarantined = false;
          target.report.hostLabel = '本地';
          const idx = mockState.reports.findIndex((r) => r.id === target.report.id);
          if (idx >= 0) {
            mockState.reports[idx] = { ...target.report, quarantined: false, hostLabel: '本地' };
          }
        }
        return {
          ok: true,
          installedPath: `${payload.targetDir.replace(/\/$/, '')}/${target?.skillName ?? payload.id}`,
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

  async saveCanaryProfiles(profiles: CanaryProfile[]): Promise<CanaryProfile[]> {
    const fallback = () => {
      mockState.canaryProfiles = structuredClone(profiles);
      return structuredClone(mockState.canaryProfiles);
    };

    if (currentMode === 'mock') {
      setUsingMock(true);
      await new Promise((r) => setTimeout(r, 80));
      return fallback();
    }

    try {
      let res = await fetch(API_PATHS.canaryProfiles, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profiles),
      });
      // 兼容后端可能接收 { profiles } 包装对象的 schema
      if (res.status === 400) {
        res = await fetch(API_PATHS.canaryProfiles, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profiles }),
        });
      }
      if (!res.ok) {
        setUsingMock(true);
        return fallback();
      }
      setUsingMock(false);
      const data: unknown = await res.json();
      if (Array.isArray(data)) return data as CanaryProfile[];
      if (data && typeof data === 'object' && 'profiles' in data && Array.isArray((data as { profiles: unknown }).profiles)) {
        return (data as { profiles: CanaryProfile[] }).profiles;
      }
      return fallback();
    } catch {
      setUsingMock(true);
      return fallback();
    }
  },

  runCanary(options?: { modelLabel?: string; profile?: CanaryProfile }): Promise<CanaryRunResult> {
    const payload: { modelLabel?: string; profile?: CanaryProfile } = {};
    if (options?.modelLabel) payload.modelLabel = options.modelLabel;
    if (options?.profile) payload.profile = options.profile;

    return requestJson(
      API_PATHS.canaryRun,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const profile = options?.profile;
        const label = profile ? profile.model : options?.modelLabel || 'session-current';
        const runId = `canary-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${Math.floor(Math.random() * 90 + 10)}`;

        const score = profile
          ? profile.provider === 'gemini'
            ? 94
            : 96
          : 82;
        const status: CanaryRunResult['status'] =
          score >= 85 ? 'normal' : score >= 70 ? 'drift' : 'suspected_downgrade';

        const result: CanaryRunResult = {
          runId,
          timestamp: now.toISOString(),
          modelLabel: label,
          profileName: profile?.name ?? (options?.modelLabel || '当前会话'),
          mode: profile ? 'api' : 'session_blind',
          assistedFlag: false,
          status,
          totalScore: score,
          avgTtftMs: profile ? (profile.provider === 'gemini' ? 575 : 635) : 960,
          tokensPerSec: profile ? (profile.provider === 'gemini' ? 88.4 : 75.6) : 52.3,
          summary:
            status === 'normal'
              ? '8 题探测通过，推理与格式约束稳定'
              : status === 'drift'
                ? '长文召回与结构约束出现轻度波动'
                : '多项核心逻辑失分，疑似模型降级',
          probeDetails: buildEightProbes(score),
        };
        mockState.canaryHistory.unshift(result);
        return result;
      },
    );
  },

  analyzeDistill(skillDir: string): Promise<DistillRuleCard[]> {
    return requestJson(
      API_PATHS.analyze,
      { method: 'POST', body: JSON.stringify({ skillDir }) },
      () => {
        const name = skillDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || skillDir;
        return createMockDistillCards(name);
      },
    );
  },

  previewDistill(payload: { cards: DistillRuleCard[]; targetPath: string }): Promise<DistillPreviewResponse> {
    return requestJson(
      API_PATHS.preview,
      { method: 'POST', body: JSON.stringify(payload) },
      () => ({
        diff: buildMockUnifiedDiff(payload.cards, payload.targetPath),
        targetPath: payload.targetPath,
        estimatedTokens: payload.cards.reduce((sum, c) => sum + c.estimatedTokens, 0),
      }),
    );
  },

  applyDistill(payload: { cards: DistillRuleCard[]; targetPath: string }): Promise<DistillApplyResponse> {
    return requestJson(
      API_PATHS.apply,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        const backupPath = `~/.skillguard/backups/${stamp}`;
        mockState.backups[backupPath] = {
          targetPath: payload.targetPath,
          cardsCount: payload.cards.length,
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
