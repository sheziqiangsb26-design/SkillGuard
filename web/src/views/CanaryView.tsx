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
  type DotColor,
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

const TIER_META: Record<
  NonNullable<CanaryRunResult['tier']>,
  { label: string; dot: DotColor; bg: string; text: string; border: string }
> = {
  'Tier-A': {
    label: 'Tier-A 旗舰稳定',
    dot: 'green',
    bg: 'bg-[#EBF9EE]',
    text: 'text-[#156E2E]',
    border: 'border-[#34C759]/25',
  },
  'Tier-B': {
    label: 'Tier-B 轻微退化',
    dot: 'orange',
    bg: 'bg-[#FFF3E0]',
    text: 'text-[#B25E00]',
    border: 'border-[#FF9500]/25',
  },
  'Tier-C': {
    label: 'Tier-C 显著跌落',
    dot: 'red',
    bg: 'bg-[#FFECEB]',
    text: 'text-[#C41E14]',
    border: 'border-[#FF3B30]/25',
  },
};

const API_VERDICT_META: Record<
  CanaryRunResult['status'],
  { label: string; dot: DotColor; bg: string; text: string; border: string }
> = {
  baseline_created: {
    label: '已建立基线',
    dot: 'blue',
    bg: 'bg-[#EAF3FF]',
    text: 'text-[#0058B0]',
    border: 'border-[#0071E3]/25',
  },
  verified: {
    label: '与基线一致',
    dot: 'green',
    bg: 'bg-[#EBF9EE]',
    text: 'text-[#156E2E]',
    border: 'border-[#34C759]/25',
  },
  normal: {
    label: '与基线一致',
    dot: 'green',
    bg: 'bg-[#EBF9EE]',
    text: 'text-[#156E2E]',
    border: 'border-[#34C759]/25',
  },
  drift: {
    label: '轻微波动',
    dot: 'orange',
    bg: 'bg-[#FFF3E0]',
    text: 'text-[#B25E00]',
    border: 'border-[#FF9500]/25',
  },
  suspected_downgrade: {
    label: '疑似偷换或降级',
    dot: 'red',
    bg: 'bg-[#FFECEB]',
    text: 'text-[#C41E14]',
    border: 'border-[#FF3B30]/25',
  },
};

const CACHE_LABELS = {
  hit: '命中',
  miss: '未命中',
  unreported: '未报告',
  inconsistent: '报告矛盾',
} as const;

const ANCHOR_META = {
  recognized: { label: '已识别', tone: 'green' as const },
  uncertain: { label: '不确定', tone: 'orange' as const },
  other: { label: '不匹配', tone: 'red' as const },
  missing: { label: '未答', tone: 'neutral' as const },
};

const SIGNAL_LABELS = {
  ability: '能力',
  reasoning: '推理签名',
  cache: '缓存对照',
  model: '返回模型',
  system_fingerprint: '系统指纹',
  ttft: '首字延迟',
  tps: '生成速度',
  sample_quality: '有效样本',
} as const;

function getVerdictMeta(run: CanaryRunResult) {
  if (run.mode === 'session_blind' && run.tier) {
    return TIER_META[run.tier];
  }
  return API_VERDICT_META[run.status];
}

function CompactVerdictBadge({ run }: { run: CanaryRunResult }) {
  const meta = getVerdictMeta(run);
  const label = run.mode === 'session_blind' && run.tier ? run.tier : meta.label;
  return <PillTag tone={meta.dot}>{label}</PillTag>;
}

function jsdTone(jsd?: number): { bar: string; text: string } {
  if (jsd === undefined) return { bar: '#AEAEB2', text: 'text-[#6E6E73]' };
  if (jsd < 0.2) return { bar: '#34C759', text: 'text-[#156E2E]' };
  if (jsd < 0.4) return { bar: '#FF9500', text: 'text-[#B25E00]' };
  return { bar: '#FF3B30', text: 'text-[#C41E14]' };
}

function driftTone(rate?: number): DotColor {
  if (rate === undefined) return 'blue';
  if (rate <= 0.15) return 'green';
  if (rate <= 0.4) return 'orange';
  return 'red';
}

function formatMs(value?: number): string {
  return value === undefined ? '—' : `${Math.round(value)} ms`;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(5, 16);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function SessionBlindCard({
  run,
  compact = false,
}: {
  run: CanaryRunResult;
  compact?: boolean;
}) {
  const meta = run.tier ? TIER_META[run.tier] : API_VERDICT_META[run.status];
  const passedCount = run.probeDetails.filter((p) => p.passed).length;
  const syntax = run.syntaxFingerprint;
  const driftLabel =
    run.driftRate === undefined ? '暂无基线' : run.driftRate.toFixed(2);

  return (
    <div className="macos-group overflow-hidden">
      {/* 主视觉：能力档位 + 漂移状态 */}
      <div className="p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1 text-[14px] font-semibold tracking-tight ${meta.bg} ${meta.text} ${meta.border}`}
            >
              <StatusDot color={meta.dot} size={8} />
              <span>{meta.label}</span>
            </span>
            <PillTag tone="neutral">零 Key 会话探针</PillTag>
            {run.host ? <PillTag tone="blue">{run.host}</PillTag> : null}
            {run.reasoningEffort ? (
              <PillTag tone="indigo">{run.reasoningEffort}</PillTag>
            ) : null}
          </div>
          <p className="text-[12.5px] text-[#6E6E73] leading-relaxed break-words">
            {run.summary}
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="text-right">
            <div className="text-[11px] text-[#86868B]">漂移度</div>
            <div className="mt-0.5 flex items-center justify-end gap-1.5">
              <StatusDot color={driftTone(run.driftRate)} size={7} />
              <span className="font-mono tabular-nums text-[15px] font-semibold text-[#1D1D1F]">
                {driftLabel}
              </span>
            </div>
          </div>
          {!compact ? (
            <div className="text-right">
              <div className="text-[11px] text-[#86868B]">采样时间</div>
              <div className="mt-0.5 font-mono tabular-nums text-[12px] text-[#6E6E73]">
                {formatShortTime(run.timestamp)}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* L1 / L2 / L3 阶梯能力题 + 知识时间窗锚点 + 格式签名 */}
      <div className="border-t border-[#E5E5EA] bg-[#FAFAFC] px-4 py-3 space-y-3">
        {/* 阶梯能力题结果 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-medium text-[#6E6E73]">阶梯能力题</span>
            <span className="font-mono tabular-nums text-[#86868B]">
              {passedCount}/{run.probeDetails.length} 通过
            </span>
          </div>
          <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-2 min-[720px]:grid-cols-4'}`}>
            {run.probeDetails.map((probe) => (
              <div
                key={probe.probeId}
                className={`rounded-[8px] border px-2.5 py-2 flex items-center justify-between gap-2 ${
                  probe.passed
                    ? 'bg-white border-black/[0.07]'
                    : 'bg-[#FFF6F5] border-[#FF3B30]/25'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {probe.passed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#34C759] shrink-0" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-[#FF3B30] shrink-0" />
                  )}
                  <span className="text-[12px] font-medium text-[#1D1D1F] truncate">
                    {probe.level ? `${probe.level} ` : ''}
                    {probe.name}
                  </span>
                </div>
                <span
                  className={`font-mono text-[10.5px] shrink-0 ${
                    probe.passed ? 'text-[#156E2E]' : 'text-[#C41E14]'
                  }`}
                >
                  {probe.passed ? '过' : '败'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 知识时间窗锚点 & 格式签名胶囊 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E5EA]/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#86868B] mr-0.5">时间窗</span>
            {run.knowledgeAnchors?.length ? (
              run.knowledgeAnchors.map((anchor) => {
                const info = ANCHOR_META[anchor.outcome];
                return (
                  <PillTag key={anchor.window} tone={info.tone}>
                    {`${anchor.window} ${info.label}`}
                  </PillTag>
                );
              })
            ) : (
              <span className="text-[11.5px] text-[#86868B]">未记录</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#86868B] mr-0.5">格式签名</span>
            {syntax ? (
              <>
                <span className="rounded-[5px] bg-white border border-black/[0.08] px-1.5 py-[1px] font-mono text-[10.5px] text-[#1D1D1F]">
                  quotes:{syntax.quotes}
                </span>
                <span className="rounded-[5px] bg-white border border-black/[0.08] px-1.5 py-[1px] font-mono text-[10.5px] text-[#1D1D1F]">
                  fences:{syntax.fences}
                </span>
                <span className="rounded-[5px] bg-white border border-black/[0.08] px-1.5 py-[1px] font-mono text-[10.5px] text-[#1D1D1F]">
                  punct:{syntax.punctuation}
                </span>
              </>
            ) : (
              <span className="text-[11.5px] text-[#86868B]">未记录</span>
            )}
            {run.assistedFlag ? (
              <PillTag tone="red">发现辅助调用</PillTag>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function ApiVerifyCard({
  run,
  compact = false,
}: {
  run: CanaryRunResult;
  compact?: boolean;
}) {
  const meta = API_VERDICT_META[run.status];
  const jsd = run.jsd;
  const tone = jsdTone(jsd);
  const clampedJsdPct =
    jsd === undefined ? 0 : Math.max(2, Math.min(100, Math.round(jsd * 100)));

  const reasoningLabel =
    run.thinkingSignature === 'present'
      ? run.reasoningTokens !== undefined
        ? `有签名 · ${run.reasoningTokens} tok`
        : '签名有效'
      : run.thinkingSignature === 'invalid'
        ? '签名异常'
        : run.reasoningTokens !== undefined
          ? `${run.reasoningTokens} tok`
          : '未报告';

  const cacheStatus = run.cache ? CACHE_LABELS[run.cache.status] : '未记录';
  const cacheSub =
    run.cache &&
    (run.cache.coldCachedTokens !== undefined ||
      run.cache.warmCachedTokens !== undefined)
      ? `冷 ${run.cache.coldCachedTokens ?? '—'} / 热 ${run.cache.warmCachedTokens ?? '—'}`
      : '—';

  const fingerprintValue = run.systemFingerprint ?? '未返回';
  const fingerprintSub = run.fingerprintChanged ? '与基线不同' : run.systemFingerprint ? '一致' : '—';

  const ttftValue =
    run.coldTtftMs !== undefined
      ? formatMs(run.coldTtftMs)
      : formatMs(run.avgTtftMs || undefined);
  const tpsSub =
    run.tokensPerSec > 0 ? `${run.tokensPerSec.toFixed(1)} tok/s` : '—';

  const passedCount = run.probeDetails.filter((p) => p.passed).length;

  return (
    <div className="macos-group overflow-hidden">
      {/* 主视觉：裁决徽章 + 模型名 */}
      <div className="p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-2 rounded-[8px] border px-3 py-1 text-[14px] font-semibold tracking-tight ${meta.bg} ${meta.text} ${meta.border}`}
            >
              <StatusDot color={meta.dot} size={8} />
              <span>{meta.label}</span>
            </span>
            <PillTag tone="neutral">API 验纯</PillTag>
            <span className="font-mono text-[13px] font-semibold text-[#1D1D1F] truncate">
              {run.profileName || run.modelLabel}
            </span>
            {run.responseModelChanged ? (
              <PillTag tone="red">{`返回 ${run.responseModel ?? '变更'}`}</PillTag>
            ) : null}
          </div>
          <p className="text-[12.5px] text-[#6E6E73] leading-relaxed break-words">
            {run.summary}
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0 text-right">
          <div>
            <div className="text-[11px] text-[#86868B]">工程题</div>
            <div className="mt-0.5 font-mono tabular-nums text-[13.5px] font-semibold text-[#1D1D1F]">
              {passedCount}/{run.probeDetails.length}
            </div>
          </div>
          {!compact ? (
            <div>
              <div className="text-[11px] text-[#86868B]">采样时间</div>
              <div className="mt-0.5 font-mono tabular-nums text-[12px] text-[#6E6E73]">
                {formatShortTime(run.timestamp)}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* 20 次短采样 D_JS 散度主进度条 */}
      <div className="px-4 py-3 border-t border-[#E5E5EA] bg-[#FAFAFC] space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[12px] font-medium text-[#6E6E73]">
              D<sub>JS</sub> 散度
            </span>
            <span className={`font-mono tabular-nums text-[18px] font-semibold leading-none ${tone.text}`}>
              {jsd === undefined ? '—' : jsd.toFixed(3)}
            </span>
            {run.confidenceInterval ? (
              <span className="font-mono tabular-nums text-[11px] text-[#86868B]">
                95% [{run.confidenceInterval[0].toFixed(2)}, {run.confidenceInterval[1].toFixed(2)}]
              </span>
            ) : null}
          </div>
          <div className="font-mono tabular-nums text-[11.5px] text-[#6E6E73] whitespace-nowrap">
            有效样本 {run.validSampleCount ?? '—'}/{run.sampleCount ?? 20}
            {run.pValue !== undefined ? ` · p=${run.pValue.toFixed(3)}` : ''}
          </div>
        </div>

        <div className="h-[5px] w-full rounded-full bg-[#E5E5EA] overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${clampedJsdPct}%`,
              backgroundColor: tone.bar,
            }}
          />
        </div>
      </div>

      {/* 四联纯度核验行 */}
      <div
        className={`grid divide-y divide-[#E5E5EA] min-[640px]:divide-y-0 min-[640px]:divide-x border-t border-[#E5E5EA] bg-white ${
          compact ? 'grid-cols-2' : 'grid-cols-2 min-[640px]:grid-cols-4'
        }`}
      >
        <div className="px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] text-[#86868B]">推理签名</div>
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
            <StatusDot
              color={
                run.thinkingSignature === 'invalid'
                  ? 'red'
                  : run.thinkingSignature === 'present'
                    ? 'green'
                    : 'blue'
              }
              size={6}
            />
            <span className="font-mono text-[12px] font-medium text-[#1D1D1F] truncate">
              {reasoningLabel}
            </span>
          </div>
        </div>

        <div className="px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] text-[#86868B]">冷热缓存</div>
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
            <StatusDot
              color={
                run.cache?.status === 'inconsistent'
                  ? 'red'
                  : run.cache?.status === 'hit'
                    ? 'green'
                    : 'orange'
              }
              size={6}
            />
            <span className="text-[12px] font-medium text-[#1D1D1F] truncate">
              {cacheStatus}
            </span>
          </div>
          <div className="font-mono tabular-nums text-[10.5px] text-[#86868B] truncate mt-0.5">
            {cacheSub}
          </div>
        </div>

        <div className="px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] text-[#86868B]">系统指纹</div>
          <div className="mt-0.5 font-mono text-[12px] font-medium text-[#1D1D1F] truncate">
            {fingerprintValue}
          </div>
          <div
            className={`text-[10.5px] truncate mt-0.5 ${
              run.fingerprintChanged ? 'text-[#C41E14]' : 'text-[#86868B]'
            }`}
          >
            {fingerprintSub}
          </div>
        </div>

        <div className="px-3.5 py-2.5 min-w-0">
          <div className="text-[11px] text-[#86868B]">TTFT · TPS</div>
          <div className="mt-0.5 font-mono tabular-nums text-[12px] font-medium text-[#1D1D1F] truncate">
            {ttftValue}
          </div>
          <div className="font-mono tabular-nums text-[10.5px] text-[#86868B] truncate mt-0.5">
            {tpsSub}
            {run.cache?.warmTtftMs !== undefined
              ? ` · 热 ${Math.round(run.cache.warmTtftMs)}ms`
              : ''}
          </div>
        </div>
      </div>

      {/* 异常信号胶囊 */}
      {run.signals?.length ? (
        <div className="px-4 py-2 border-t border-[#E5E5EA] bg-[#FFF8F6] flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-[#C41E14] mr-0.5">
            异常信号
          </span>
          {run.signals.map((signal) => (
            <PillTag key={signal} tone="red">
              {SIGNAL_LABELS[signal]}
            </PillTag>
          ))}
        </div>
      ) : null}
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
        compact
          ? 'grid-cols-1 min-[380px]:grid-cols-2'
          : 'grid-cols-1 min-[600px]:grid-cols-2'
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
                {probe.level ? `${probe.level} · ` : ''}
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
            <div
              className="text-[11.5px] text-[#6E6E73] leading-snug truncate"
              title={probe.reason}
            >
              {probe.reason}
            </div>
          ) : null}
        </div>
      ))}
    </div>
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

  return (
    <div>
      <PageHeader
        title="模型真身"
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
              <span>{running ? '采样中' : '运行探针'}</span>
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

      {activeRun ? (
        <div className="space-y-4 mb-4">
          {activeRun.mode === 'session_blind' ? (
            <SessionBlindCard run={activeRun} />
          ) : (
            <>
              <ApiVerifyCard run={activeRun} />
              <div>
                <GroupSectionTitle
                  title="工程压测题"
                  count={activeRun.probeDetails.length}
                />
                <EngineeringProbesGrid run={activeRun} />
              </div>
            </>
          )}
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
              <div className="macos-row h-[34px] px-4 bg-[#FAFAFC] grid grid-cols-[minmax(0,1fr)_104px_62px_16px] min-[640px]:grid-cols-[minmax(0,1.25fr)_116px_68px_56px_64px_16px] items-center gap-2 text-[11px] font-medium text-[#86868B] whitespace-nowrap">
                <span>模型 / 方式</span>
                <span>裁决</span>
                <span className="text-right">散度 / 漂移</span>
                <span className="hidden min-[640px]:block text-right">题数</span>
                <span className="hidden min-[640px]:block text-right">冷启</span>
                <span />
              </div>

              {orderedHistory.map((run) => {
                const modeText = run.mode === 'session_blind' ? '会话' : 'API';
                const passedCount = run.probeDetails.filter((p) => p.passed).length;
                const metricText =
                  run.mode === 'session_blind'
                    ? run.driftRate === undefined
                      ? '—'
                      : run.driftRate.toFixed(2)
                    : run.jsd === undefined
                      ? '—'
                      : run.jsd.toFixed(3);
                return (
                  <button
                    key={run.runId}
                    type="button"
                    onClick={() => setSelectedRun(run)}
                    className="macos-row macos-row-indented w-full h-[50px] px-4 grid grid-cols-[minmax(0,1fr)_104px_62px_16px] min-[640px]:grid-cols-[minmax(0,1.25fr)_116px_68px_56px_64px_16px] items-center gap-2 text-left hover:bg-black/[0.025] transition-colors whitespace-nowrap"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <StatusDot color={canaryStatusToDot(run.status)} size={8} />
                      <span className="font-mono text-[12.5px] font-medium text-[#1D1D1F] truncate">
                        {run.profileName || run.modelLabel}
                      </span>
                      <PillTag>{modeText}</PillTag>
                    </span>

                    <span className="min-w-0 truncate">
                      <CompactVerdictBadge run={run} />
                    </span>

                    <span className="font-mono tabular-nums text-[12px] text-[#1D1D1F] text-right">
                      {metricText}
                    </span>

                    <span className="hidden min-[640px]:block font-mono tabular-nums text-[12px] text-[#6E6E73] text-right">
                      {passedCount}/{run.probeDetails.length}
                    </span>

                    <span className="hidden min-[640px]:block font-mono tabular-nums text-[12px] text-[#6E6E73] text-right">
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
          selectedRun.mode === 'session_blind' ? (
            <SessionBlindCard run={selectedRun} compact />
          ) : (
            <>
              <ApiVerifyCard run={selectedRun} compact />
              <div>
                <GroupSectionTitle
                  title="工程压测题"
                  count={selectedRun.probeDetails.length}
                />
                <EngineeringProbesGrid run={selectedRun} compact />
              </div>
            </>
          )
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
