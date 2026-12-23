import { useMemo, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  EmptyStateRow,
  GroupSectionTitle,
  PageHeader,
  SegmentedControl,
} from '../components/Primitives';
import {
  PillTag,
  StatusDot,
  decisionToDot,
  severityToDot,
} from '../components/StatusBadge';
import type { AuditResponse, WatcherStatusResponse, Whitelist } from '../types';

type AuditTab = 'blocked' | 'silent' | 'all' | 'whitelist';

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function AuditView({
  audit,
  watcher,
  whitelist,
  onUpdateWhitelist,
}: {
  audit: AuditResponse | null;
  watcher: WatcherStatusResponse | null;
  whitelist: Whitelist;
  onUpdateWhitelist: (next: Partial<Whitelist>) => Promise<void>;
}) {
  const [tab, setTab] = useState<AuditTab>('blocked');
  const [showAlerts, setShowAlerts] = useState(false);
  const [patternInput, setPatternInput] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [savingWl, setSavingWl] = useState(false);

  const entries = useMemo(() => {
    const list = audit?.entries ?? [];
    return [...list].sort((a, b) => b.seq - a.seq);
  }, [audit]);

  const blockedEntries = useMemo(
    () => entries.filter((e) => e.decision === 'block'),
    [entries],
  );

  const silentEntries = useMemo(() => {
    const fromAnomalies = (audit?.anomalies ?? []).filter((e) => e.silentFlag);
    if (fromAnomalies.length > 0) {
      return [...fromAnomalies].sort((a, b) => b.seq - a.seq);
    }
    return entries.filter((e) => e.silentFlag);
  }, [audit, entries]);

  const visibleEntries =
    tab === 'blocked' ? blockedEntries : tab === 'silent' ? silentEntries : entries;

  const intact = audit?.intact ?? true;
  const alerts = watcher?.alerts ?? [];

  const handleQuickAddPattern = async (cmd: string) => {
    const clean = cmd.split('#')[0]?.trim() || cmd.trim();
    if (!clean || whitelist.patterns.includes(clean)) return;
    setSavingWl(true);
    try {
      await onUpdateWhitelist({ patterns: [...whitelist.patterns, clean] });
    } finally {
      setSavingWl(false);
    }
  };

  const handleAddPattern = async (e: FormEvent) => {
    e.preventDefault();
    const clean = patternInput.trim();
    if (!clean || savingWl) return;
    setSavingWl(true);
    try {
      await onUpdateWhitelist({ patterns: [...whitelist.patterns, clean] });
      setPatternInput('');
    } finally {
      setSavingWl(false);
    }
  };

  const handleRemovePattern = async (target: string) => {
    setSavingWl(true);
    try {
      await onUpdateWhitelist({
        patterns: whitelist.patterns.filter((p) => p !== target),
      });
    } finally {
      setSavingWl(false);
    }
  };

  const handleAddPath = async (e: FormEvent) => {
    e.preventDefault();
    const clean = pathInput.trim();
    if (!clean || savingWl) return;
    setSavingWl(true);
    try {
      await onUpdateWhitelist({ paths: [...whitelist.paths, clean] });
      setPathInput('');
    } finally {
      setSavingWl(false);
    }
  };

  const handleRemovePath = async (target: string) => {
    setSavingWl(true);
    try {
      await onUpdateWhitelist({
        paths: whitelist.paths.filter((p) => p !== target),
      });
    } finally {
      setSavingWl(false);
    }
  };

  return (
    <div>
      <PageHeader title="哨兵与账本" />

      {/* 顶部 1 行状态分组 */}
      <div className="macos-group mb-4">
        <div className="macos-row h-[46px] px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <StatusDot color={intact ? 'green' : 'red'} size={8} />
            <span className="text-[13px] font-medium text-[#1D1D1F] truncate">
              {intact
                ? '哈希链完整'
                : `检测到篡改${audit?.tamperedAtSeq ? ` #${audit.tamperedAtSeq}` : ''}`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => alerts.length > 0 && setShowAlerts((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[13px] text-[#6E6E73] hover:text-[#1D1D1F] shrink-0"
          >
            <StatusDot color={alerts.length > 0 ? 'orange' : 'green'} size={7} />
            <span>哨兵告警</span>
            <span className="font-mono tabular-nums font-medium text-[#1D1D1F]">
              {alerts.length}
            </span>
            {alerts.length > 0 ? (
              showAlerts ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#86868B]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#86868B]" />
              )
            ) : null}
          </button>
        </div>

        {showAlerts && alerts.length > 0
          ? alerts.map((al, i) => (
              <div
                key={`${al.path}-${al.ruleId}-${i}`}
                className="macos-row h-[44px] px-4 flex items-center justify-between gap-2.5 bg-[#FAFAFC]"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <StatusDot color={severityToDot(al.severity)} size={7} />
                  <PillTag>{al.ruleId}</PillTag>
                  <span className="font-mono text-[12px] text-[#1D1D1F] truncate">
                    {al.path}
                  </span>
                </div>
                <span className="hidden sm:inline text-[12px] text-[#6E6E73] truncate max-w-[220px]">
                  {al.reason}
                </span>
              </div>
            ))
          : null}
      </div>

      {/* Segmented Control */}
      <div className="mb-3">
        <SegmentedControl<AuditTab>
          value={tab}
          onChange={setTab}
          fullWidthOnMobile
          options={[
            { value: 'blocked', label: '红线拦截', count: blockedEntries.length },
            { value: 'silent', label: '隐匿异常', count: silentEntries.length },
            { value: 'all', label: '全部记录', count: entries.length },
            {
              value: 'whitelist',
              label: '白名单',
              count: whitelist.patterns.length + whitelist.paths.length,
            },
          ]}
        />
      </div>

      {tab !== 'whitelist' ? (
        <div className="macos-group">
          {visibleEntries.length === 0 ? (
            <EmptyStateRow text={tab === 'all' ? '暂无审计记录' : '暂无异常记录'} />
          ) : (
            visibleEntries.map((entry) => {
              const cleanCmd =
                entry.commandOrTarget.split('#')[0]?.trim() || entry.commandOrTarget.trim();
              const whitelisted = whitelist.patterns.includes(cleanCmd);
              return (
                <div
                  key={entry.seq}
                  className="macos-row macos-row-indented h-[50px] px-3.5 md:px-4 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <StatusDot color={decisionToDot(entry.decision)} size={8} />
                    <span className="font-mono tabular-nums text-[11.5px] text-[#6E6E73] shrink-0">
                      {formatShortTime(entry.timestamp)}
                    </span>
                    <PillTag>{entry.toolName}</PillTag>
                    <span
                      className="font-mono text-[12px] text-[#1D1D1F] truncate min-w-0 flex-1"
                      title={entry.commandOrTarget}
                    >
                      {entry.commandOrTarget}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {entry.matchedRuleIds[0] ? (
                      <span className="hidden md:inline font-mono text-[11px] text-[#86868B]">
                        {entry.matchedRuleIds[0]}
                      </span>
                    ) : null}
                    {entry.decision === 'block' ? (
                      <button
                        type="button"
                        disabled={savingWl || whitelisted}
                        onClick={() => void handleQuickAddPattern(entry.commandOrTarget)}
                        className="macos-btn-secondary !h-[26px] !px-2.5"
                      >
                        {whitelisted ? '已加白' : '加白名单'}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* 命令特征 patterns */}
          <div>
            <GroupSectionTitle title="命令特征" count={whitelist.patterns.length} />
            <div className="macos-group">
              <form
                onSubmit={handleAddPattern}
                className="macos-row p-2 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={patternInput}
                  onChange={(e) => setPatternInput(e.target.value)}
                  placeholder="命令前缀或匹配串"
                  aria-label="新增命令白名单"
                  className="macos-input flex-1 min-w-0 font-mono text-[12px]"
                />
                <button
                  type="submit"
                  disabled={savingWl || !patternInput.trim()}
                  className="macos-btn-primary shrink-0"
                >
                  添加
                </button>
              </form>
              {whitelist.patterns.length === 0 ? (
                <div className="macos-row">
                  <EmptyStateRow text="暂无白名单项" />
                </div>
              ) : (
                whitelist.patterns.map((pat) => (
                  <div
                    key={pat}
                    className="macos-row h-[46px] px-4 flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[12.5px] text-[#1D1D1F] truncate">
                      {pat}
                    </span>
                    <button
                      type="button"
                      disabled={savingWl}
                      onClick={() => void handleRemovePattern(pat)}
                      className="macos-btn-danger-ghost"
                    >
                      移除
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 信任路径 paths */}
          <div>
            <GroupSectionTitle title="信任路径" count={whitelist.paths.length} />
            <div className="macos-group">
              <form
                onSubmit={handleAddPath}
                className="macos-row p-2 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={pathInput}
                  onChange={(e) => setPathInput(e.target.value)}
                  placeholder="目录路径"
                  aria-label="新增路径白名单"
                  className="macos-input flex-1 min-w-0 font-mono text-[12px]"
                />
                <button
                  type="submit"
                  disabled={savingWl || !pathInput.trim()}
                  className="macos-btn-primary shrink-0"
                >
                  添加
                </button>
              </form>
              {whitelist.paths.length === 0 ? (
                <div className="macos-row">
                  <EmptyStateRow text="暂无白名单项" />
                </div>
              ) : (
                whitelist.paths.map((p) => (
                  <div
                    key={p}
                    className="macos-row h-[46px] px-4 flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[12.5px] text-[#1D1D1F] truncate">
                      {p}
                    </span>
                    <button
                      type="button"
                      disabled={savingWl}
                      onClick={() => void handleRemovePath(p)}
                      className="macos-btn-danger-ghost"
                    >
                      移除
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
