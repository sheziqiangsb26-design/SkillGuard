import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  getApiState,
  setApiMode,
  subscribeApiState,
  type ApiMode,
} from './api/client';
import { AppLayout } from './components/Layout';
import { AuditView } from './views/AuditView';
import { CanaryView } from './views/CanaryView';
import { DistillView } from './views/DistillView';
import { OverviewView } from './views/OverviewView';
import { QuarantineView } from './views/QuarantineView';
import type {
  AuditResponse,
  CanaryRunResult,
  OverviewResponse,
  QuarantineItem,
  ScanReport,
  ViewKey,
  Whitelist,
} from './types';

export function App() {
  const [activeView, setActiveView] = useState<ViewKey>('overview');
  const [apiState, setApiState] = useState(() => getApiState());

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [reports, setReports] = useState<ScanReport[]>([]);
  const [quarantine, setQuarantine] = useState<QuarantineItem[]>([]);
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [whitelist, setWhitelist] = useState<Whitelist>({ patterns: [], paths: [] });
  const [canaryHistory, setCanaryHistory] = useState<CanaryRunResult[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lastScanInfo, setLastScanInfo] = useState<string | null>(null);
  const [runningCanary, setRunningCanary] = useState(false);
  const [distillTargetSkill, setDistillTargetSkill] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadError(null);
    try {
      const [ov, sk, qt, au, wl, ch] = await Promise.all([
        apiClient.getOverview(),
        apiClient.getSkills(),
        apiClient.getQuarantine(),
        apiClient.getAudit(),
        apiClient.getWhitelist(),
        apiClient.getCanaryHistory(),
      ]);
      setOverview(ov);
      setReports(sk);
      setQuarantine(qt);
      setAudit(au);
      setWhitelist(wl);
      setCanaryHistory(ch);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '加载本地数据失败，可切换至演示模式预览。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeApiState((next) => setApiState(next));
    void loadAll();
    return unsubscribe;
  }, [loadAll]);

  const handleToggleApiMode = (mode: ApiMode) => {
    setApiMode(mode);
    setLoading(true);
    void loadAll();
  };

  const handleScan = async () => {
    setScanning(true);
    try {
      const result = await apiClient.runScan();
      setReports(result.reports);
      setOverview(await apiClient.getOverview());
      setLastScanInfo(`已扫 ${result.scanned} 个，耗时 ${result.durationMs}ms`);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '全盘体检失败。');
    } finally {
      setScanning(false);
    }
  };

  const handleFetchQuarantine = async (source: string) => {
    await apiClient.fetchToQuarantine(source);
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(),
      apiClient.getOverview(),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handleApproveQuarantine = async (id: string, targetDir: string, force?: boolean) => {
    await apiClient.approveQuarantine({ id, targetDir, force });
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(),
      apiClient.getOverview(),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handlePurgeQuarantine = async (id: string) => {
    await apiClient.purgeQuarantine(id);
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(),
      apiClient.getOverview(),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handleAddWhitelistPattern = async (pattern: string) => {
    const updated = await apiClient.updateWhitelist({
      patterns: Array.from(new Set([...whitelist.patterns, pattern])),
    });
    setWhitelist(updated);
  };

  const handleRemoveWhitelistPattern = async (pattern: string) => {
    const updated = await apiClient.updateWhitelist({
      patterns: whitelist.patterns.filter((p) => p !== pattern),
    });
    setWhitelist(updated);
  };

  const handleRunCanary = async (modelLabel?: string) => {
    setRunningCanary(true);
    try {
      await apiClient.runCanary(modelLabel);
      const [hist, ov] = await Promise.all([
        apiClient.getCanaryHistory(),
        apiClient.getOverview(),
      ]);
      setCanaryHistory(hist);
      setOverview(ov);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '金丝雀探针执行失败。');
    } finally {
      setRunningCanary(false);
    }
  };

  const handleGoToDistill = (skillPath: string) => {
    setDistillTargetSkill(skillPath);
    setActiveView('distill');
  };

  const quarantinePending = quarantine.filter((q) => q.status === 'quarantined').length;

  return (
    <AppLayout
      activeView={activeView}
      onSelectView={setActiveView}
      quarantinePending={quarantinePending}
      apiMode={apiState.mode}
      usingMock={apiState.usingMock}
      onToggleApiMode={handleToggleApiMode}
    >
      {loadError ? (
        <div className="mb-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-sm text-[#991B1B] flex flex-wrap items-center justify-between gap-2">
          <span className="break-words">{loadError}</span>
          <button
            type="button"
            className="sg-btn-secondary !py-1 !px-2.5 !text-xs"
            onClick={() => handleToggleApiMode('mock')}
          >
            切换至演示数据
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="py-16 text-center text-sm text-muted">正在加载本地安检看板...</div>
      ) : activeView === 'overview' ? (
        <OverviewView
          overview={overview}
          reports={reports}
          scanning={scanning}
          lastScanInfo={lastScanInfo}
          onScan={handleScan}
          onGoToDistill={handleGoToDistill}
          onGoToQuarantine={() => setActiveView('quarantine')}
        />
      ) : activeView === 'quarantine' ? (
        <QuarantineView
          items={quarantine}
          onFetch={handleFetchQuarantine}
          onApprove={handleApproveQuarantine}
          onPurge={handlePurgeQuarantine}
          onGoToDistill={handleGoToDistill}
        />
      ) : activeView === 'audit' ? (
        <AuditView
          audit={audit}
          whitelist={whitelist}
          onAddPattern={handleAddWhitelistPattern}
          onRemovePattern={handleRemoveWhitelistPattern}
        />
      ) : activeView === 'canary' ? (
        <CanaryView
          history={canaryHistory}
          running={runningCanary}
          onRun={handleRunCanary}
        />
      ) : (
        <DistillView
          reports={reports}
          initialSkillPath={distillTargetSkill}
          onAnalyze={(skillDir) => apiClient.analyzeDistill(skillDir)}
          onPreview={(cards, targetPath) => apiClient.previewDistill({ cards, targetPath })}
          onApply={(cards, targetPath) => apiClient.applyDistill({ cards, targetPath })}
          onRollback={async (backupPath) => {
            await apiClient.rollbackDistill(backupPath);
          }}
        />
      )}
    </AppLayout>
  );
}

export default App;
