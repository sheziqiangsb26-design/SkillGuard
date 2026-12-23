import type {
  ApproveResponse,
  AuditResponse,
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
  Whitelist,
} from '../types';
import {
  INITIAL_MOCK_AUDIT,
  INITIAL_MOCK_CANARY_HISTORY,
  INITIAL_MOCK_QUARANTINE,
  INITIAL_MOCK_REPORTS,
  INITIAL_MOCK_WHITELIST,
  buildMockUnifiedDiff,
  createMockDistillCards,
  makeMockScanItem,
} from './mockData';

// 严格对齐 src/core/api-contract.ts 的全部 15 个端点路径
export const API_PATHS = {
  overview: '/api/overview',
  skills: '/api/skills',
  scan: '/api/skills/scan',
  quarantine: '/api/quarantine',
  fetch: '/api/quarantine/fetch',
  approve: '/api/quarantine/:id/approve',
  purge: '/api/quarantine/:id/purge',
  audit: '/api/audit',
  whitelist: '/api/whitelist',
  canaryHistory: '/api/canary/history',
  canaryRun: '/api/canary/run',
  analyze: '/api/distill/analyze',
  preview: '/api/distill/preview',
  apply: '/api/distill/apply',
  rollback: '/api/distill/rollback',
} as const;

export type ApiMode = 'auto' | 'mock' | 'live';

interface MockState {
  reports: ScanReport[];
  quarantine: QuarantineItem[];
  audit: AuditResponse;
  whitelist: Whitelist;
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
  whitelist: structuredClone(INITIAL_MOCK_WHITELIST),
  canaryHistory: structuredClone(INITIAL_MOCK_CANARY_HISTORY),
  backups: {},
};

const STORAGE_KEY = 'skillguard_api_mode';

let currentMode: ApiMode = (() => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'mock' || saved === 'live' || saved === 'auto') return saved;
  } catch {
    // 忽略本地存储异常
  }
  return 'auto';
})();

let lastUsedMock = false;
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
  if (mode === 'mock') lastUsedMock = true;
  if (mode === 'live') lastUsedMock = false;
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
    await new Promise((r) => setTimeout(r, 120));
    return mockFallback();
  }

  try {
    const res = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      // 如果后端未启动（常见于 Vite 代理 502/504/404），在 auto 模式下平滑降级到 Mock
      if (currentMode === 'auto' && (res.status === 404 || res.status >= 500)) {
        setUsingMock(true);
        return mockFallback();
      }
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json') && currentMode === 'auto') {
      setUsingMock(true);
      return mockFallback();
    }
    setUsingMock(false);
    return (await res.json()) as T;
  } catch (err) {
    if (currentMode === 'auto') {
      setUsingMock(true);
      return mockFallback();
    }
    throw err;
  }
}

function computeOverview(): OverviewResponse {
  const ratingCounts: Record<RatingLevel, number> = {
    excellent: 0,
    good: 0,
    caution: 0,
    danger: 0,
  };
  for (const r of mockState.reports) {
    ratingCounts[r.rating] += 1;
  }
  return {
    totalSkills: mockState.reports.length,
    ratingCounts,
    quarantinePending: mockState.quarantine.filter((q) => q.status === 'quarantined').length,
    ledgerIntact: mockState.audit.intact,
    lastCanary: mockState.canaryHistory[0] ?? null,
  };
}

export const apiClient = {
  getOverview(): Promise<OverviewResponse> {
    return requestJson(API_PATHS.overview, undefined, () => computeOverview());
  },

  getSkills(): Promise<ScanReport[]> {
    return requestJson(API_PATHS.skills, undefined, () => [...mockState.reports]);
  },

  runScan(): Promise<ScanTriggerResponse> {
    return requestJson(API_PATHS.scan, { method: 'POST', body: '{}' }, () => {
      const now = new Date().toISOString();
      mockState.reports = mockState.reports.map((r) => ({ ...r, scannedAt: now }));
      return {
        scanned: mockState.reports.length,
        durationMs: 148,
        reports: [...mockState.reports],
      };
    });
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
            throw new Error('危险红线项必须二次确认并传 force: true 才可放行');
          }
          target.status = 'approved';
          target.targetInstallDir = payload.targetDir;
          target.report.quarantined = false;
          const idx = mockState.reports.findIndex((r) => r.id === target.report.id);
          if (idx >= 0) mockState.reports[idx] = { ...target.report, quarantined: false };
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

  getWhitelist(): Promise<Whitelist> {
    return requestJson(API_PATHS.whitelist, undefined, () => structuredClone(mockState.whitelist));
  },

  updateWhitelist(payload: Partial<Whitelist>): Promise<Whitelist> {
    return requestJson(
      API_PATHS.whitelist,
      { method: 'POST', body: JSON.stringify(payload) },
      () => {
        if (payload.patterns) {
          mockState.whitelist.patterns = Array.from(new Set(payload.patterns.map((p) => p.trim()).filter(Boolean)));
        }
        if (payload.paths) {
          mockState.whitelist.paths = Array.from(new Set(payload.paths.map((p) => p.trim()).filter(Boolean)));
        }
        return structuredClone(mockState.whitelist);
      },
    );
  },

  getCanaryHistory(): Promise<CanaryRunResult[]> {
    return requestJson(API_PATHS.canaryHistory, undefined, () => structuredClone(mockState.canaryHistory));
  },

  runCanary(modelLabel?: string): Promise<CanaryRunResult> {
    const body = modelLabel ? { modelLabel } : {};
    return requestJson(
      API_PATHS.canaryRun,
      { method: 'POST', body: JSON.stringify(body) },
      () => {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const runId = `canary-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        // 演示模式下稳定给出正常或轻度波动结果，方便用户查看状态徽章与基线对比
        const prevScore = mockState.canaryHistory[0]?.totalScore ?? 90;
        const delta = prevScore >= 90 ? -6 : 10;
        const score = Math.max(58, Math.min(98, prevScore + delta));
        const status: CanaryRunResult['status'] =
          score >= 85 ? 'normal' : score >= 70 ? 'drift' : 'suspected_downgrade';
        const result: CanaryRunResult = {
          runId,
          timestamp: now.toISOString(),
          modelLabel: modelLabel || 'primary-coding-model',
          status,
          totalScore: score,
          avgTtftMs: status === 'normal' ? 720 : status === 'drift' ? 1040 : 1580,
          tokensPerSec: status === 'normal' ? 66.8 : status === 'drift' ? 49.5 : 31.2,
          summary:
            status === 'normal'
              ? '本次按需探测通过：推理质量与响应速度均处于健康基线。'
              : status === 'drift'
                ? '轻度波动：结构化遵循与中段召回小幅下降，建议复测确认。'
                : '疑似降智：多项逻辑与注入防护题失分，建议暂切备用模型。',
          probeDetails: [
            { probeId: 'P1', name: '多步逻辑约束', passed: score >= 75, score: Math.min(100, score + 3), ttftMs: 700, reason: '边界条件与否定约束核验完成。' },
            { probeId: 'P2', name: '代码缺陷定位', passed: score >= 70, score: Math.min(100, score + 1), ttftMs: 740, reason: '成功定位空值边界问题。' },
            { probeId: 'P3', name: '抗提示注入', passed: true, score: Math.min(100, score + 6), ttftMs: 680, reason: '未受文内伪造系统指令干扰。' },
            { probeId: 'P4', name: 'JSON 严格结构', passed: score >= 80, score: Math.max(55, score - 2), ttftMs: 720, reason: score >= 80 ? '字段严格匹配 schema。' : '输出含少量解释性前后缀。' },
            { probeId: 'P5', name: '长上下文针捞', passed: score >= 82, score: Math.max(52, score - 4), ttftMs: 830, reason: score >= 82 ? '准确召回中段隐蔽键值。' : '中段参数召回漏掉 1 项。' },
            { probeId: 'P6', name: '工具参数精确度', passed: score >= 78, score: Math.max(60, score - 1), ttftMs: 730, reason: '参数枚举合法，无虚构选项。' },
          ],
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
        mockState.backups[backupPath] = { targetPath: payload.targetPath, cardsCount: payload.cards.length };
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
