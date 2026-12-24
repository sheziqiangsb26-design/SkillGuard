import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Play,
  Plus,
  XCircle,
} from 'lucide-react';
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
} from '../components/StatusBadge';
import type { CanaryProfile, CanaryProvider, CanaryRunResult } from '../types';

type CanaryTab = 'history' | 'profiles';

const DEFAULT_URLS: Record<CanaryProvider, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

const DEFAULT_ENVS: Record<CanaryProvider, string> = {
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

const STATUS_META: Record<
  CanaryRunResult['status'],
  { code: string; desc: string; bg: string; border: string; text: string; dot: 'green' | 'orange' | 'red' }
> = {
  normal: {
    code: 'PASS',
    desc: '正常',
    bg: 'bg-[#EBF9EE]',
    border: 'border-[#34C759]/30',
    text: 'text-[#156E2E]',
    dot: 'green',
  },
  drift: {
    code: 'DRIFT',
    desc: '长会话退化',
    bg: 'bg-[#FFF3E0]',
    border: 'border-[#FF9500]/30',
    text: 'text-[#B25E00]',
    dot: 'orange',
  },
  suspected_downgrade: {
    code: 'DOWNGRADED',
    desc: '疑似降级',
    bg: 'bg-[#FFECEB]',
    border: 'border-[#FF3B30]/30',
    text: 'text-[#C41E14]',
    dot: 'red',
  },
};

function VerdictBadge({
  status,
  compact = false,
}: {
  status: CanaryRunResult['status'];
  compact?: boolean;
}) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-medium whitespace-nowrap shrink-0 ${meta.bg} ${meta.border} ${meta.text} ${
        compact ? 'px-2 py-[2px] text-[11px]' : 'px-3 py-1 text-[12.5px]'
      }`}
    >
      <StatusDot color={meta.dot} size={compact ? 6 : 8} />
      <span className="font-mono font-semibold tracking-tight">{meta.code}</span>
      <span className="font-sans text-[11px] opacity-85">{meta.desc}</span>
    </span>
  );
}

function SixCharFingerprintGrid({ run }: { run: CanaryRunResult }) {
  const driftVal =
    run.driftRate === undefined ? '无' : `${Math.round(run.driftRate * 100)}%`;
  const driftTone =
    run.driftRate === undefined
      ? 'text-[#6E6E73]'
      : run.driftRate > 0.25
        ? 'text-[#C41E14]'
        : run.driftRate > 0
          ? 'text-[#B25E00]'
          : 'text-[#156E2E]';

  const sysVal =
    run.fingerprintChanged === undefined
      ? run.systemFingerprint
        ? '已记'
        : '—'
      : run.fingerprintChanged
        ? '变更'
        : '稳定';
  const sysTone =
    run.fingerprintChanged === true
      ? 'text-[#B25E00]'
      : run.fingerprintChanged === false
        ? 'text-[#156E2E]'
        : 'text-[#1D1D1F]';

  const modelVal = run.responseModel
    ? run.responseModelChanged
      ? '变更'
      : '一致'
    : '—';
  const modelTone = run.responseModelChanged ? 'text-[#B25E00]' : 'text-[#1D1D1F]';

  const cells = [
    {
      char: '指',
      value: run.behaviorHash ? run.behaviorHash.slice(0, 6) : '—',
      tone: 'text-[#1D1D1F]',
      title: run.behaviorHash ? `行为指纹：${run.behaviorHash}` : '行为指纹未记录',
    },
    {
      char: '漂',
      value: driftVal,
      tone: driftTone,
      title:
        run.driftRate === undefined
          ? '无同版基线'
          : `漂移率：${Math.round(run.driftRate * 100)}%`,
    },
    {
      char: '系',
      value: sysVal,
      tone: sysTone,
      title: run.systemFingerprint
        ? `系统指纹：${run.systemFingerprint}`
        : '未提供系统指纹',
    },
    {
      char: '模',
      value: modelVal,
      tone: modelTone,
      title: run.responseModel
        ? `返回模型：${run.responseModel}`
        : '未返回模型标识',
    },
    {
      char: '延',
      value:
        run.mode === 'session_blind' || run.coldTtftMs === undefined
          ? '—'
          : `${Math.round(run.coldTtftMs)}ms`,
      tone: 'text-[#1D1D1F]',
      title:
        run.coldTtftMs === undefined
          ? '无冷启 TTFT 数据'
          : `冷启 TTFT：${Math.round(run.coldTtftMs)}ms`,
    },
    {
      char: '速',
      value:
        run.mode === 'session_blind' || run.tokensPerSec <= 0
          ? '—'
          : `${run.tokensPerSec.toFixed(1)}t/s`,
      tone: 'text-[#1D1D1F]',
      title:
        run.mode === 'session_blind'
          ? '对话盲测不测吞吐'
          : `输出速度：${run.tokensPerSec.toFixed(1)} tok/s`,
    },
  ];

  return (
    <div className="grid grid-cols-3 min-[640px]:grid-cols-6 divide-x divide-y min-[640px]:divide-y-0 divide-[#E5E5EA] border-t border-[#E5E5EA] bg-[#FAFAFC]">
      {cells.map((cell) => (
        <div
          key={cell.char}
          title={cell.title}
          className="px-2.5 py-2 flex flex-col items-center justify-center gap-1 min-w-0"
        >
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-[5px] bg-white border border-black/[0.08] text-[11px] font-semibold text-[#6E6E73]">
            {cell.char}
          </span>
          <span
            className={`font-mono tabular-nums text-[11px] font-medium truncate max-w-full ${cell.tone}`}
          >
            {cell.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function EngineeringProbesGrid({
  run,
  compact = false,
}: {
  run: CanaryRunResult;
  compact?: boolean;
}) {
  return (
    <div
      className={`grid gap-2.5 ${
        compact ? 'grid-cols-1 min-[380px]:grid-cols-2' : 'grid-cols-1 min-[600px]:grid-cols-2'
      }`}
    >
      {run.probeDetails.map((probe) => (
        <div
          key={probe.probeId}
          className={`rounded-[10px] border p-3 flex flex-col gap-1.5 transition-colors ${
            probe.passed
              ? 'bg-white border-black/[0.08]'
              : 'bg-[#FFF6F5] border-[#FF3B30]/25'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {probe.passed ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#34C759] shrink-0" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-[#FF3B30] shrink-0" />
              )}
              <span className="text-[13px] font-semibold text-[#1D1D1F] truncate">
                {probe.name}
              </span>
            </div>
            <PillTag tone={probe.passed ? 'green' : 'red'}>
              {probe.passed ? '通过' : '未过'}
            </PillTag>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono text-[#86868B] truncate">{probe.probeId}</span>
            {run.mode !== 'session_blind' ? (
              <span className="font-mono tabular-nums text-[#6E6E73] shrink-0">
                {Math.round(probe.ttftMs)}ms
              </span>
            ) : null}
          </div>

          {probe.reason ? (
            <div className="text-[11.5px] text-[#6E6E73] leading-snug truncate" title={probe.reason}>
              {probe.reason}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(5, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

  const selectedProfile =
    selection === '' || profiles.some((profile) => profile.name === selection)
      ? selection
      : profiles[0]?.name;
  const orderedHistory = [...history].sort((a, b) =>
    b.timestamp.localeCompare(a.timestamp),
  );
  const activeRun =
    orderedHistory.find(
      (run) => !selectedProfile || run.profileName === selectedProfile,
    ) ?? orderedHistory[0];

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
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存配置失败。');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (targetName: string) => {
    setError('');
    try {
      await onSaveProfiles(profiles.filter((p) => p.name !== targetName));
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除配置失败。');
    }
  };

  const handleTest = async () => {
    if (running) return;
    setError('');
    try {
      const names =
        selectedProfile === ''
          ? profiles.map((profile) => profile.name)
          : selectedProfile
            ? [selectedProfile]
            : [];
      await onRun(names);
      setTab('history');
    } catch (err) {
      setError(err instanceof Error ? err.message : '测试未完成。');
    }
  };

  const activePassedCount = activeRun
    ? activeRun.probeDetails.filter((p) => p.passed).length
    : 0;

  return (
    <div>
      <PageHeader
        title="会话验毒针"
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
            {profiles.length ? (
              <select
                value={selectedProfile}
                disabled={running}
                aria-label="测试配置"
                onChange={(event) => setSelection(event.target.value)}
                className="macos-input max-w-[150px] truncate"
              >
                {profiles.length > 1 || selectedProfile === '' ? (
                  <option value="">全部配置</option>
                ) : null}
                {profiles.map((profile) => (
                  <option key={profile.name} value={profile.name}>
                    {profile.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              disabled={running}
              onClick={() => void handleTest()}
              className="macos-btn-primary"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>{running ? '压测中' : '运行探针'}</span>
            </button>
          </>
        }
      />

      {error && !modalOpen ? (
        <p
          role="alert"
          className="mb-3 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]"
        >
          {error}
        </p>
      ) : null}

      {/* 顶部诊断状态卡片 + 2x2 压测题 + 6 项单字指纹格 */}
      {activeRun ? (
        <div className="space-y-3 mb-4">
          <div className="macos-group">
            <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <VerdictBadge status={activeRun.status} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[13px] font-semibold text-[#1D1D1F] truncate">
                      {activeRun.profileName || activeRun.modelLabel}
                    </span>
                    <PillTag>
                      {activeRun.mode === 'session_blind' ? '对话盲测' : 'API'}
                    </PillTag>
                  </div>
                  <div className="text-[11.5px] text-[#6E6E73] truncate max-w-[380px] mt-0.5">
                    {activeRun.summary}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-right">
                <span className="font-mono tabular-nums text-[12px] text-[#6E6E73]">
                  {activePassedCount}/{activeRun.probeDetails.length} 通过
                </span>
                <span className="font-mono tabular-nums text-[11px] text-[#86868B]">
                  {formatShortTime(activeRun.timestamp)}
                </span>
              </div>
            </div>

            <SixCharFingerprintGrid run={activeRun} />
          </div>

          <div>
            <GroupSectionTitle
              title="工程压测题"
              count={activeRun.probeDetails.length}
            />
            <EngineeringProbesGrid run={activeRun} />
          </div>
        </div>
      ) : null}

      <div className="mb-3">
        <SegmentedControl<CanaryTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'history', label: '历史对比', count: history.length },
            { value: 'profiles', label: 'Profile 配置', count: profiles.length },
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
              <div className="macos-row h-[34px] px-4 bg-[#FAFAFC] grid grid-cols-[minmax(0,1.2fr)_140px_60px_68px_20px] items-center gap-2 text-[11px] font-medium text-[#86868B]">
                <span>模型 / 方式</span>
                <span>状态</span>
                <span className="text-right">压测</span>
                <span className="text-right">冷启</span>
                <span />
              </div>

              {orderedHistory.map((run) => {
                const modeText = run.mode === 'session_blind' ? '盲测' : 'API';
                const passedCount = run.probeDetails.filter((p) => p.passed).length;
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRun(run)}
                    className="macos-row macos-row-indented w-full h-[50px] px-4 grid grid-cols-[minmax(0,1.2fr)_140px_60px_68px_20px] items-center gap-2 text-left hover:bg-black/[0.025] transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <StatusDot color={canaryStatusToDot(run.status)} size={8} />
                      <span className="font-mono text-[12.5px] font-medium text-[#1D1D1F] truncate">
                        {run.profileName || run.modelLabel}
                      </span>
                      <PillTag>{modeText}</PillTag>
                    </span>

                    <span className="min-w-0">
                      <VerdictBadge status={run.status} compact />
                    </span>

                    <span className="font-mono tabular-nums text-[12px] text-[#1D1D1F] text-right">
                      {passedCount}/{run.probeDetails.length}
                    </span>

                    <span className="font-mono tabular-nums text-[12px] text-[#6E6E73] text-right">
                      {run.coldTtftMs === undefined
                        ? '—'
                        : `${Math.round(run.coldTtftMs)}ms`}
                    </span>

                    <ChevronRight className="h-4 w-4 text-[#AEAEB2] justify-self-end" />
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {/* 详情抽屉 */}
      <SlideDrawer
        open={Boolean(selectedRun)}
        title={
          selectedRun ? selectedRun.profileName || selectedRun.modelLabel : ''
        }
        headerExtra={
          selectedRun ? (
            <StatusDot color={canaryStatusToDot(selectedRun.status)} size={9} />
          ) : null
        }
        onClose={() => setSelectedRun(null)}
      >
        {selectedRun ? (
          <>
            <div className="macos-group overflow-hidden">
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <VerdictBadge status={selectedRun.status} compact />
                  <PillTag>
                    {selectedRun.mode === 'session_blind' ? '对话盲测' : 'API'}
                  </PillTag>
                </div>
                <div className="text-[12.5px] text-[#1D1D1F] leading-snug">
                  {selectedRun.summary}
                </div>
              </div>
              <SixCharFingerprintGrid run={selectedRun} />
            </div>

            <div>
              <GroupSectionTitle
                title="工程压测题"
                count={selectedRun.probeDetails.length}
              />
              <EngineeringProbesGrid run={selectedRun} compact />
            </div>
          </>
        ) : null}
      </SlideDrawer>

      {/* 新增 Profile 弹窗（仅存环境变量名） */}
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
              disabled={
                savingProfile || !name.trim() || !model.trim() || !apiKeyEnv.trim()
              }
              className="macos-btn-primary"
            >
              保存
            </button>
          </>
        }
      >
        <form
          id="canary-profile-form"
          onSubmit={handleCreateProfile}
          className="space-y-3"
        >
          {error ? (
            <p
              role="alert"
              className="rounded-[7px] bg-[#FFECEB] border border-[#FF3B30]/20 px-2.5 py-1.5 text-[12px] text-[#C41E14]"
            >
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
