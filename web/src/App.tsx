import { useCallback, useEffect, useState } from 'react';
import {
  apiClient,
  getApiState,
  setApiMode,
  subscribeApiState,
} from './api/client';
import { AppLayout } from './components/Layout';
import { AuditView } from './views/AuditView';
import { CanaryView } from './views/CanaryView';
import { DistillView } from './views/DistillView';
import { OverviewView } from './views/OverviewView';
import { QuarantineView } from './views/QuarantineView';
import type {
  AuditResponse,
  CanaryProfile,
  CanaryRunResult,
  InstallTarget,
  OverviewResponse,
  QuarantineItem,
  QuarantineSelection,
  ScanReport,
  ViewKey,
  WatcherStatusResponse,
  Whitelist,
} from './types';

const views: ViewKey[] = ['skills', 'quarantine', 'audit', 'canary', 'distill'];
const readView = () => views.find(view => window.location.hash === `#${view}`) ?? 'skills';

export function App() {
  const [activeView, setActiveView] = useState(readView);
  const [apiState, setApiState] = useState(() => getApiState());
  const [includeBuiltin, setIncludeBuiltin] = useState(false);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [reports, setReports] = useState<ScanReport[]>([]);
  const [installTargets, setInstallTargets] = useState<InstallTarget[]>([]);
  const [quarantine, setQuarantine] = useState<QuarantineItem[]>([]);
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [watcher, setWatcher] = useState<WatcherStatusResponse | null>(null);
  const [whitelist, setWhitelist] = useState<Whitelist>({ patterns: [], paths: [] });
  const [canaryProfiles, setCanaryProfiles] = useState<CanaryProfile[]>([]);
  const [canaryHistory, setCanaryHistory] = useState<CanaryRunResult[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [runningCanary, setRunningCanary] = useState(false);
  const [distillTargetSkill, setDistillTargetSkill] = useState<string | null>(null);
  const [distillQuarantine, setDistillQuarantine] = useState<QuarantineSelection | null>(null);

  const loadAll = useCallback(async (withBuiltin: boolean) => {
    const [ov, sk, qt, au, wt, wl, cp, ch, tg] = await Promise.all([
      apiClient.getOverview(withBuiltin),
      apiClient.getSkills(withBuiltin),
      apiClient.getQuarantine(),
      apiClient.getAudit(),
      apiClient.getWatcherStatus(),
      apiClient.getWhitelist(),
      apiClient.getCanaryProfiles(),
      apiClient.getCanaryHistory(),
      apiClient.getTargets(),
    ]);
    setOverview(ov);
    setReports(sk);
    setQuarantine(qt);
    setAudit(au);
    setWatcher(wt);
    setWhitelist(wl);
    setCanaryProfiles(cp);
    setCanaryHistory(ch);
    setInstallTargets(tg);
    setLoading(false);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeApiState((next) => setApiState(next));
    void loadAll(includeBuiltin).then(() => setLoadError(''), error => setLoadError(error.message));
    return unsubscribe;
  }, [loadAll, includeBuiltin]);

  useEffect(() => {
    const change = () => setActiveView(readView());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  function selectView(view: ViewKey) {
    if (window.location.hash !== `#${view}`) window.location.hash = view;
    setActiveView(view);
  }

  const handleToggleConnectionMode = () => {
    const nextMode = apiState.usingMock && apiState.mode === 'mock' ? 'auto' : apiState.usingMock ? 'auto' : 'mock';
    setApiMode(nextMode);
    void loadAll(includeBuiltin).then(() => setLoadError(''), error => setLoadError(error.message));
  };

  const handleToggleIncludeBuiltin = (next: boolean) => {
    setIncludeBuiltin(next);
  };

  const handleScan = async () => {
    setScanning(true);
    try {
      const result = await apiClient.runScan(includeBuiltin);
      setReports(result.reports);
      setOverview(await apiClient.getOverview(includeBuiltin));
    } finally {
      setScanning(false);
    }
  };

  const handleFetchQuarantine = async (source: string) => {
    await apiClient.fetchToQuarantine(source);
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(includeBuiltin),
      apiClient.getOverview(includeBuiltin),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handleApproveQuarantine = async (input: Parameters<typeof apiClient.approveQuarantine>[0]) => {
    await apiClient.approveQuarantine(input);
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(includeBuiltin),
      apiClient.getOverview(includeBuiltin),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handlePurgeQuarantine = async (id: string) => {
    await apiClient.purgeQuarantine(id);
    const [qt, sk, ov] = await Promise.all([
      apiClient.getQuarantine(),
      apiClient.getSkills(includeBuiltin),
      apiClient.getOverview(includeBuiltin),
    ]);
    setQuarantine(qt);
    setReports(sk);
    setOverview(ov);
  };

  const handleAddTarget = async (input: { label: string; path: string }) => {
    const created = await apiClient.addTarget(input);
    setInstallTargets(await apiClient.getTargets());
    return created;
  };

  const handleDeleteTarget = async (id: string) => {
    await apiClient.deleteTarget(id);
    setInstallTargets(await apiClient.getTargets());
  };

  const handleUpdateWhitelist = async (next: Partial<Whitelist>) => {
    const updated = await apiClient.updateWhitelist(next);
    setWhitelist(updated);
  };

  const handleSaveProfiles = async (next: CanaryProfile[]) => {
    const saved = await apiClient.saveCanaryProfiles(next);
    setCanaryProfiles(saved);
  };

  const handleRunCanary = async (profiles: string[]) => {
    setRunningCanary(true);
    try {
      for (const profile of profiles.length ? profiles : [undefined]) {
        const run = await apiClient.runCanary({ profile });
        setCanaryHistory(history => [...history, run]);
        setOverview(overview => overview && { ...overview, lastCanary: run });
      }
    } finally {
      setRunningCanary(false);
    }
  };

  const handleGoToDistill = (skillPath: string) => {
    setDistillTargetSkill(skillPath);
    setDistillQuarantine(null);
    selectView('distill');
  };

  const handleDistillQuarantine = (source: QuarantineSelection) => {
    setDistillTargetSkill(null);
    setDistillQuarantine(source);
    selectView('distill');
  };

  const quarantinePending = quarantine.filter((q) => q.status === 'quarantined').length;

  return (
    <AppLayout
      activeView={activeView}
      onSelectView={selectView}
      quarantinePending={quarantinePending}
      usingMock={apiState.usingMock}
      onToggleConnectionMode={handleToggleConnectionMode}
    >
      {loadError ? (
        <p
          role="alert"
          className="rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]"
        >
          {loadError}
        </p>
      ) : loading ? null : activeView === 'skills' ? (
        <OverviewView
          overview={overview}
          reports={reports}
          includeBuiltin={includeBuiltin}
          scanning={scanning}
          onToggleIncludeBuiltin={handleToggleIncludeBuiltin}
          onScan={handleScan}
          onGoToDistill={handleGoToDistill}
        />
      ) : activeView === 'quarantine' ? (
        <QuarantineView
          items={quarantine}
          targets={installTargets}
          onFetch={handleFetchQuarantine}
          onApprove={handleApproveQuarantine}
          onPurge={handlePurgeQuarantine}
          onAddTarget={handleAddTarget}
          onDeleteTarget={handleDeleteTarget}
          onGoToDistill={handleDistillQuarantine}
        />
      ) : activeView === 'audit' ? (
        <AuditView
          audit={audit}
          watcher={watcher}
          whitelist={whitelist}
          onUpdateWhitelist={handleUpdateWhitelist}
        />
      ) : activeView === 'canary' ? (
        <CanaryView
          profiles={canaryProfiles}
          history={canaryHistory}
          running={runningCanary}
          onSaveProfiles={handleSaveProfiles}
          onRun={handleRunCanary}
        />
      ) : (
        <DistillView
          key={[distillTargetSkill, distillQuarantine?.quarantineId, distillQuarantine?.subSkill, apiState.usingMock].join('/')}
          reports={reports}
          initialSkillPath={distillTargetSkill}
          initialQuarantine={distillQuarantine}
          onAnalyze={apiClient.analyzeDistill}
          onListLessons={apiClient.listLessons}
          onDeleteLesson={apiClient.deleteLesson}
          onPreview={apiClient.previewDistill}
          onApply={apiClient.applyDistill}
          onRollback={async (backupPath) => {
            await apiClient.rollbackDistill(backupPath);
          }}
        />
      )}
    </AppLayout>
  );
}

export default App;
