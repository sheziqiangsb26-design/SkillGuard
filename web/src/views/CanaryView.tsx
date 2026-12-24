import { useState, type FormEvent } from 'react';
import { ChevronRight, Play, Plus } from 'lucide-react';
import {
  EmptyStateRow,
  GroupSectionTitle,
  MacModal,
  PageHeader,
  SegmentedControl,
  SlideDrawer,
} from '../components/Primitives';
import {
  PillTag,
  StatusDot,
  canaryStatusToDot,
  canaryStatusToLabel,
} from '../components/StatusBadge';
import type { CanaryProfile, CanaryProvider, CanaryRunResult } from '../types';

type CanaryTab = 'profiles' | 'history';

const DEFAULT_URLS: Record<CanaryProvider, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

const DEFAULT_ENVS: Record<CanaryProvider, string> = {
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

function FingerprintFields({ run }: { run: CanaryRunResult }) {
  if (run.mode === 'session_blind') return null;
  const fingerprintStatus =
    run.fingerprintChanged === undefined
      ? run.systemFingerprint
        ? '已记录'
        : '未提供'
      : run.fingerprintChanged
        ? '已变更'
        : '稳定';
  const fingerprintTone =
    run.fingerprintChanged === true
      ? 'orange'
      : run.fingerprintChanged === false
        ? 'green'
        : run.systemFingerprint
          ? 'blue'
          : 'neutral';
  const driftText =
    run.driftRate === undefined ? '无基线' : `${Math.round(run.driftRate * 100)}%`;
  const driftTone =
    run.driftRate === undefined
      ? 'neutral'
      : run.driftRate > 0.25
        ? 'red'
        : run.driftRate > 0
          ? 'orange'
          : 'green';

  return (
    <dl className="grid grid-cols-2 min-[881px]:grid-cols-4 divide-x divide-y min-[881px]:divide-y-0 divide-[#E5E5EA] text-[12px]">
      <div className="px-3.5 py-2.5 min-w-0">
        <dt className="text-[11px] text-[#6E6E73]">行为指纹</dt>
        <dd
          title={run.behaviorHash}
          className="mt-1 truncate font-mono text-[12px] font-medium text-[#1D1D1F]"
        >
          {run.behaviorHash?.slice(0, 12) ?? '未记录'}
        </dd>
      </div>
      <div className="px-3.5 py-2.5 min-w-0">
        <dt className="text-[11px] text-[#6E6E73]">漂移率</dt>
        <dd className="mt-1 flex items-center gap-1.5 min-w-0">
          <PillTag tone={driftTone}>{driftText}</PillTag>
        </dd>
      </div>
      <div className="px-3.5 py-2.5 min-w-0">
        <dt className="text-[11px] text-[#6E6E73]">系统指纹</dt>
        <dd
          title={run.systemFingerprint}
          className="mt-1 flex items-center gap-1.5 min-w-0"
        >
          <PillTag tone={fingerprintTone}>{fingerprintStatus}</PillTag>
          {run.systemFingerprint ? (
            <span className="truncate font-mono text-[11px] text-[#6E6E73]">
              {run.systemFingerprint}
            </span>
          ) : null}
        </dd>
      </div>
      <div className="px-3.5 py-2.5 min-w-0">
        <dt className="text-[11px] text-[#6E6E73]">返回模型</dt>
        <dd
          title={run.responseModel}
          className="mt-1 flex items-center gap-1.5 min-w-0"
        >
          <span className="truncate font-mono text-[12px] text-[#1D1D1F]">
            {run.responseModel ?? '—'}
          </span>
          {run.responseModelChanged ? <PillTag tone="orange">已变更</PillTag> : null}
        </dd>
      </div>
    </dl>
  );
}

export function CanaryView({
  profiles,
  history,
  running,
  onSaveProfiles,
  onRun,
}: {
  profiles: CanaryProfile[];
  history: CanaryRunResult[];
  running: boolean;
  onSaveProfiles: (next: CanaryProfile[]) => Promise<void>;
  onRun: (profiles: string[]) => Promise<void>;
}) {
  const [tab, setTab] = useState<CanaryTab>('history');
  const [selectedRun, setSelectedRun] = useState<CanaryRunResult | null>(null);
  const [selection, setSelection] = useState<string>();
  const [error, setError] = useState('');
  const selectedProfile = selection === '' || profiles.some(profile => profile.name === selection) ? selection : profiles[0]?.name;
  const orderedHistory = [...history].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const latest = orderedHistory.find(run => run.mode !== 'session_blind' && (!selectedProfile || run.profileName === selectedProfile));

  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<CanaryProvider>('openai');
  const [apiUrl, setApiUrl] = useState(DEFAULT_URLS.openai);
  const [model, setModel] = useState('');
  const [apiKeyEnv, setApiKeyEnv] = useState(DEFAULT_ENVS.openai);
  const [savingProfile, setSavingProfile] = useState(false);

  const handleProviderChange = (next: CanaryProvider) => {
    setProvider(next);
    setApiUrl(DEFAULT_URLS[next]);
    setApiKeyEnv(DEFAULT_ENVS[next]);
  };

  const handleCreateProfile = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanModel = model.trim();
    const cleanUrl = apiUrl.trim() || DEFAULT_URLS[provider];
    // 强制规范化为环境变量名（大写字母+数字+下划线），杜绝明文密钥落盘
    const sanitizedEnv = apiKeyEnv
      .trim()
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .toUpperCase();

    if (!cleanName || !cleanModel || !sanitizedEnv || savingProfile) return;
    if (/^(SK_|SK-|AIZA)/i.test(apiKeyEnv.trim())) return;

    setSavingProfile(true);
    setError('');
    try {
      const next: CanaryProfile[] = [
        ...profiles.filter((p) => p.name !== cleanName),
        {
          name: cleanName,
          provider,
          apiUrl: cleanUrl,
          model: cleanModel,
          apiKeyEnv: sanitizedEnv,
        },
      ];
      await onSaveProfiles(next);
      setModalOpen(false);
      setName('');
      setModel('');
      setSelection(cleanName);
      setTab('profiles');
    } catch (error) {
      setError(error instanceof Error ? error.message : '保存配置失败。');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (targetName: string) => {
    setError('');
    try { await onSaveProfiles(profiles.filter(p => p.name !== targetName)); }
    catch (error) { setError(error instanceof Error ? error.message : '删除配置失败。'); }
  };

  const handleTest = async () => {
    if (running) return;
    setError('');
    try {
      const names = selectedProfile === '' ? profiles.map(profile => profile.name) : selectedProfile ? [selectedProfile] : [];
      await onRun(names);
      setTab('history');
    } catch (error) {
      setError(error instanceof Error ? error.message : '测试未完成。');
    }
  };

  return (
    <div>
      <PageHeader
        title="模型探针"
        actions={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="macos-btn-secondary"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增配置</span>
            </button>
            {profiles.length ? <select value={selectedProfile} disabled={running}
              aria-label="测试配置" onChange={event => setSelection(event.target.value)} className="macos-input max-w-[150px] truncate">
              {profiles.length > 1 || selectedProfile === '' ? <option value="">全部配置</option> : null}
              {profiles.map(profile => <option key={profile.name} value={profile.name}>{profile.name}</option>)}
            </select> : null}
            <button
              type="button"
              disabled={running}
              onClick={() => void handleTest()}
              className="macos-btn-primary"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{running ? '测试中' : '测试'}</span>
            </button>
          </>
        }
      />

      {error && !modalOpen ? (
        <p role="alert" className="mb-3 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]">
          {error}
        </p>
      ) : null}
      {latest ? <div className="macos-group mb-3"><FingerprintFields run={latest} /></div> : null}

      <div className="mb-3">
        <SegmentedControl<CanaryTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'profiles', label: 'Profile 配置', count: profiles.length },
            { value: 'history', label: '历史记录', count: history.length },
          ]}
        />
      </div>

      {tab === 'profiles' ? (
        <div className="macos-group">
          {profiles.length === 0 ? (
            <EmptyStateRow text="暂无探针配置" />
          ) : (
            profiles.map((prof) => (
                <div
                  key={prof.name}
                  className="macos-row h-[50px] px-4 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className="text-[13.5px] font-medium text-[#1D1D1F] truncate max-w-[170px] shrink-0">
                      {prof.name}
                    </span>
                    <PillTag>{prof.provider === 'openai' ? 'OpenAI' : 'Gemini'}</PillTag>
                    <span className="font-mono text-[12px] text-[#6E6E73] truncate">
                      {prof.model}
                    </span>
                    <span className="font-mono text-[11px] text-[#86868B] truncate shrink-0">
                      ${prof.apiKeyEnv}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={running || savingProfile}
                      onClick={() => void handleDeleteProfile(prof.name)}
                      className="macos-btn-danger-ghost"
                    >
                      删除
                    </button>
                  </div>
                </div>
            ))
          )}
        </div>
      ) : (
        <div className="macos-group">
          {history.length === 0 ? (
            <EmptyStateRow text="暂无历史记录" />
          ) : (
            <>
              {/* 紧凑表头 */}
              <div className="macos-row h-[34px] px-4 bg-[#FAFAFC] grid grid-cols-[minmax(0,1.4fr)_72px_48px_72px_78px_20px] items-center gap-2 text-[11px] font-medium text-[#86868B]">
                <span>模型</span>
                <span>方式</span>
                <span className="text-right">得分</span>
                <span className="text-right">冷启 TTFT</span>
                <span className="text-right">速度</span>
                <span />
              </div>

              {orderedHistory.map((run) => {
                const modeText = run.mode === 'session_blind' ? '对话盲测' : 'API';
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRun(run)}
                    className="macos-row macos-row-indented w-full h-[50px] px-4 grid grid-cols-[minmax(0,1.4fr)_72px_48px_72px_78px_20px] items-center gap-2 text-left hover:bg-black/[0.025] transition-colors"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <StatusDot color={canaryStatusToDot(run.status)} size={8} />
                      <span className="font-mono text-[13px] font-medium text-[#1D1D1F] truncate">
                        {run.profileName || run.modelLabel}
                      </span>
                    </span>

                    <span>
                      <PillTag>{modeText}</PillTag>
                    </span>

                    <span className="font-mono tabular-nums text-[13px] font-semibold text-[#1D1D1F] text-right">
                      {run.totalScore}
                    </span>

                    <span className="font-mono tabular-nums text-[12px] text-[#6E6E73] text-right">
                      {run.coldTtftMs === undefined ? '—' : `${Math.round(run.coldTtftMs)}ms`}
                    </span>

                    <span className="font-mono tabular-nums text-[12px] text-[#6E6E73] text-right">
                      {run.mode === 'session_blind' ? '—' : `${run.tokensPerSec.toFixed(1)} tok/s`}
                    </span>

                    <ChevronRight className="h-4 w-4 text-[#AEAEB2] justify-self-end" />
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {/* 右侧抽屉：8 题逐题对错点阵与原因 */}
      <SlideDrawer
        open={Boolean(selectedRun)}
        title={selectedRun ? selectedRun.profileName || selectedRun.modelLabel : ''}
        headerExtra={
          selectedRun ? <StatusDot color={canaryStatusToDot(selectedRun.status)} size={9} /> : null
        }
        onClose={() => setSelectedRun(null)}
      >
        {selectedRun ? (
          <>
            <div className="macos-group p-3.5 space-y-3">
              <div className="flex items-center justify-between text-[12.5px]">
                <div className="flex items-center gap-2">
                  <StatusDot color={canaryStatusToDot(selectedRun.status)} size={8} />
                  <span className="font-medium text-[#1D1D1F]">
                    {canaryStatusToLabel(selectedRun.status)}
                  </span>
                  <PillTag>{selectedRun.mode === 'session_blind' ? '对话盲测' : 'API'}</PillTag>
                </div>
                <span className="font-mono tabular-nums text-[13px] font-semibold text-[#1D1D1F]">
                  {selectedRun.totalScore} 分
                </span>
              </div>

              {selectedRun.mode !== 'session_blind' ? <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E5E5EA] text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#6E6E73]">冷启 TTFT</span>
                  <span className="font-mono tabular-nums text-[#1D1D1F]">
                    {selectedRun.coldTtftMs === undefined ? '—' : `${Math.round(selectedRun.coldTtftMs)}ms`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6E6E73]">速度</span>
                  <span className="font-mono tabular-nums text-[#1D1D1F]">
                    {selectedRun.tokensPerSec.toFixed(1)} tok/s
                  </span>
                </div>
              </div> : null}

              <div className="pt-2 border-t border-[#E5E5EA] -mx-3.5 -mb-3.5">
                <FingerprintFields run={selectedRun} />
              </div>

              {/* 8 题对错点阵 */}
              <div className="pt-2 border-t border-[#E5E5EA]">
                <div className="grid grid-cols-8 gap-1.5">
                  {selectedRun.probeDetails.map((probe) => (
                    <div
                      key={probe.probeId}
                      className="flex flex-col items-center justify-center rounded-[6px] bg-[#F5F5F7] py-1.5 gap-1"
                    >
                      <StatusDot color={probe.passed ? 'green' : 'red'} size={7} />
                      <span className="font-mono text-[10px] text-[#6E6E73]">
                        {probe.probeId}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <GroupSectionTitle title="逐题结果" count={selectedRun.probeDetails.length} />
              <div className="macos-group">
                {selectedRun.probeDetails.map((probe) => (
                  <div
                    key={probe.probeId}
                    className="macos-row macos-row-indented px-3.5 py-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <StatusDot color={probe.passed ? 'green' : 'red'} size={7} />
                        <span className="font-mono text-[12px] text-[#6E6E73]">
                          {probe.probeId}
                        </span>
                        <span className="text-[13px] font-medium text-[#1D1D1F] truncate">
                          {probe.name}
                        </span>
                      </div>
                      {selectedRun.mode !== 'session_blind' ? <span className="font-mono tabular-nums text-[11px] text-[#6E6E73] shrink-0">
                        {Math.round(probe.ttftMs)}ms
                      </span> : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </SlideDrawer>

      {/* 新增 Profile 弹窗（仅存环境变量名，严禁明文 API Key） */}
      <MacModal
        open={modalOpen}
        title="新增配置"
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="macos-btn-secondary"
            >
              取消
            </button>
            <button
              type="submit"
              form="canary-profile-form"
              disabled={savingProfile || !name.trim() || !model.trim() || !apiKeyEnv.trim()}
              className="macos-btn-primary"
            >
              保存
            </button>
          </>
        }
      >
        <form id="canary-profile-form" onSubmit={handleCreateProfile} className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-[7px] bg-[#FFECEB] border border-[#FF3B30]/20 px-2.5 py-1.5 text-[12px] text-[#C41E14]">
              {error}
            </p>
          ) : null}
          <div className="space-y-1">
            <label className="block text-[12px] text-[#6E6E73]">名称</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="GPT-5.4 主力"
              required
              className="macos-input w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[12px] text-[#6E6E73]">服务商</label>
            <SegmentedControl<CanaryProvider>
              value={provider}
              onChange={handleProviderChange}
              options={[
                { value: 'openai', label: 'OpenAI' },
                { value: 'gemini', label: 'Gemini' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[12px] text-[#6E6E73]">接口地址</label>
            <input
              type="text"
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
              required
              className="macos-input w-full font-mono text-[12px]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[12px] text-[#6E6E73]">模型</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={provider === 'openai' ? 'gpt-5.4' : 'gemini-3.1-pro'}
              required
              className="macos-input w-full font-mono text-[12px]"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[12px] text-[#6E6E73]">环境变量名</label>
            <input
              type="text"
              value={apiKeyEnv}
              onChange={(e) => setApiKeyEnv(e.target.value)}
              placeholder="OPENAI_API_KEY"
              required
              className="macos-input w-full font-mono text-[12px]"
            />
          </div>
        </form>
      </MacModal>
    </div>
  );
}
