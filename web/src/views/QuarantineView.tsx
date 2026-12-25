import { useState, type FormEvent } from 'react';
import {
  CheckSquare,
  ChevronRight,
  Lock,
  Package,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { EmptyStateRow, GroupSectionTitle, MacModal, PageHeader } from '../components/Primitives';
import { SkillDetailDrawer } from '../components/SkillDetailDrawer';
import { PillTag, StatusDot, ratingToDot } from '../components/StatusBadge';
import type { InstallTarget, QuarantineItem, QuarantineSelection, RatingLevel, ScanReport } from '../types';

type SubSkill = NonNullable<QuarantineItem['subSkills']>[number];
type Approval = { id: string; targetDir?: string; targetDirs?: string[]; force?: boolean; subSkills?: string[] };

const dangerous = (report: ScanReport) =>
  report.rating === 'danger' || report.hits.some((hit) => hit.isRedline);

const BUNDLE_RATING_LABEL: Record<RatingLevel, string> = {
  excellent: '优秀',
  good: '良好',
  caution: '需留意',
  danger: '危险',
};

const BUNDLE_RATING_TONE: Record<RatingLevel, 'green' | 'blue' | 'orange' | 'red'> = {
  excellent: 'green',
  good: 'blue',
  caution: 'orange',
  danger: 'red',
};

export function QuarantineView({
  items,
  targets = [],
  onFetch,
  onApprove,
  onPurge,
  onAddTarget,
  onDeleteTarget,
  onGoToDistill,
}: {
  items: QuarantineItem[];
  targets?: InstallTarget[];
  onFetch: (source: string) => Promise<void>;
  onApprove: (approval: Approval) => Promise<void>;
  onPurge: (id: string) => Promise<void>;
  onAddTarget?: (input: { label: string; path: string }) => Promise<InstallTarget>;
  onDeleteTarget?: (id: string) => Promise<void>;
  onGoToDistill: (source: QuarantineSelection) => void;
}) {
  const [sourceInput, setSourceInput] = useState('');
  const [fetching, setFetching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingTarget, setSavingTarget] = useState(false);
  const [drawer, setDrawer] = useState<{ item: QuarantineItem; sub?: SubSkill } | null>(null);
  const [approval, setApproval] = useState<QuarantineItem | null>(null);
  const [selectedTargetDirs, setSelectedTargetDirs] = useState<string[]>([]);
  const [customDir, setCustomDir] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [showCustomDir, setShowCustomDir] = useState(false);
  const [showAllTargets, setShowAllTargets] = useState(false);
  const [selectedMap, setSelectedMap] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');

  const pending = items.filter((item) => item.status === 'quarantined');
  const bundles = pending.filter((item) => item.kind === 'bundle');
  const singles = pending.filter((item) => item.kind !== 'bundle');

  const getSelected = (item: QuarantineItem): string[] => {
    const valid = new Set(
      (item.subSkills ?? [])
        .filter((sub) => sub.status === 'quarantined' && !dangerous(sub.report))
        .map((sub) => sub.subId),
    );
    return (selectedMap[item.id] ?? []).filter((id) => valid.has(id));
  };

  const setItemSelected = (itemId: string, next: string[]) => {
    setSelectedMap((prev) => ({ ...prev, [itemId]: next }));
  };

  const toggleSubSkill = (item: QuarantineItem, subId: string, checked: boolean) => {
    const current = getSelected(item);
    setItemSelected(
      item.id,
      checked ? [...new Set([...current, subId])] : current.filter((id) => id !== subId),
    );
  };

  const selectAllSafe = (item: QuarantineItem) => {
    const safeIds = (item.subSkills ?? [])
      .filter((sub) => sub.status === 'quarantined' && !dangerous(sub.report))
      .map((sub) => sub.subId);
    setItemSelected(item.id, safeIds);
  };

  const clearSelected = (itemId: string) => {
    setItemSelected(itemId, []);
  };

  const isApprovalBundle = approval?.kind === 'bundle';
  const approvalSelected = approval ? getSelected(approval) : [];
  const force = Boolean(approval && !isApprovalBundle && dangerous(approval.report));
  const resolvedTargetDirs = Array.from(
    new Set([
      ...selectedTargetDirs,
      ...(showCustomDir && customDir.trim() ? [customDir.trim()] : []),
    ]),
  );
  const targetCount = resolvedTargetDirs.length;
  const canApprove = Boolean(
    approval && targetCount > 0 && !busyId && !savingTarget && (!isApprovalBundle || approvalSelected.length > 0),
  );
  const detectedTargets = targets.filter((t) => t.exists || t.custom);
  const undetectedTargets = targets.filter((t) => !t.exists && !t.custom);
  const visibleTargets =
    showAllTargets || detectedTargets.length === 0 ? targets : detectedTargets;
  const report = drawer?.sub?.report ?? drawer?.item.report;
  const drawerSource = drawer && { quarantineId: drawer.item.id, subSkill: drawer.sub?.subId };

  async function fetchSource(event: FormEvent) {
    event.preventDefault();
    const value = sourceInput.trim();
    if (!value || fetching) return;
    setError('');
    setFetching(true);
    try {
      await onFetch(value);
      setSourceInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '拉取失败。');
    } finally {
      setFetching(false);
    }
  }

  function openApproval(item: QuarantineItem) {
    setError('');
    setShowCustomDir(targets.length === 0);
    setShowAllTargets(false);
    setCustomDir('');
    setCustomLabel('');
    const preferred = targets.find((t) => t.exists) ?? targets[0];
    setSelectedTargetDirs(preferred ? [preferred.path] : []);
    setApproval(item);
  }

  function toggleTargetDir(path: string) {
    setSelectedTargetDirs((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  }

  async function saveCustomHost() {
    if (!onAddTarget || savingTarget) return;
    const label = customLabel.trim();
    const path = customDir.trim();
    if (!label || !path) {
      setError('请填写自定义宿主名称和绝对路径。');
      return;
    }
    setError('');
    setSavingTarget(true);
    try {
      const created = await onAddTarget({ label, path });
      setSelectedTargetDirs((prev) => (prev.includes(created.path) ? prev : [...prev, created.path]));
      setCustomLabel('');
      setCustomDir('');
      setShowCustomDir(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存自定义宿主失败。');
    } finally {
      setSavingTarget(false);
    }
  }

  async function removeCustomHost(target: InstallTarget) {
    if (!onDeleteTarget || savingTarget) return;
    setError('');
    setSavingTarget(true);
    try {
      await onDeleteTarget(target.id);
      setSelectedTargetDirs((prev) => prev.filter((p) => p !== target.path));
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除自定义宿主失败。');
    } finally {
      setSavingTarget(false);
    }
  }

  async function install() {
    if (!approval || !canApprove) return;
    setBusyId(approval.id);
    setError('');
    try {
      await onApprove({
        id: approval.id,
        targetDir: resolvedTargetDirs[0],
        targetDirs: resolvedTargetDirs,
        force,
        ...(isApprovalBundle ? { subSkills: approvalSelected } : {}),
      });
      if (isApprovalBundle) {
        clearSelected(approval.id);
      }
      setApproval(null);
      setDrawer(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '安装失败。');
    } finally {
      setBusyId(null);
    }
  }

  async function purgeItem(item: QuarantineItem) {
    setBusyId(item.id);
    setError('');
    try {
      await onPurge(item.id);
      clearSelected(item.id);
      if (drawer?.item.id === item.id) setDrawer(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : '粉碎失败。');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <PageHeader title="隔离区" />

      <form onSubmit={fetchSource} className="macos-group p-2 mb-4 flex items-center gap-2">
        <input
          value={sourceInput}
          onChange={(e) => setSourceInput(e.target.value)}
          placeholder="GitHub HTTPS / ZIP / 本地路径"
          aria-label="拉取来源"
          className="macos-input flex-1 min-w-0"
        />
        <button
          type="submit"
          disabled={fetching || !sourceInput.trim()}
          className="macos-btn-primary shrink-0"
        >
          {fetching ? '体检中' : '拉取体检'}
        </button>
      </form>

      {error && !approval ? (
        <p
          role="alert"
          className="mb-3 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]"
        >
          {error}
        </p>
      ) : null}

      {!pending.length ? (
        <div className="macos-group">
          <EmptyStateRow text="暂无隔离项" />
        </div>
      ) : (
        <div className="space-y-4">
          {/* 多技能合集矩阵选装台 */}
          {bundles.length > 0 ? (
            <div className="space-y-3">
              <GroupSectionTitle title="合集选装" count={bundles.length} />
              {bundles.map((item) => {
                const subSkills = item.subSkills ?? [];
                const safeSubs = subSkills.filter(
                  (sub) => sub.status === 'quarantined' && !dangerous(sub.report),
                );
                const lockedCount = subSkills.filter((sub) => dangerous(sub.report)).length;
                const pickedIds = getSelected(item);
                const busy = busyId === item.id;

                return (
                  <div key={item.id} className="macos-group">
                    {/* 合集标题栏 */}
                    <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-[#E5E5EA] bg-[#FAFAFC]">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] bg-[#EAF3FF] text-[#0071E3] shrink-0">
                          <Package className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[13.5px] font-semibold text-[#1D1D1F] truncate">
                              {item.skillName}
                            </span>
                            <PillTag>{`${subSkills.length} 项`}</PillTag>
                            {lockedCount > 0 ? (
                              <PillTag tone="red">{`${lockedCount} 锁红`}</PillTag>
                            ) : null}
                          </div>
                          <div
                            className="font-mono text-[11px] text-[#86868B] truncate mt-0.5"
                            title={item.source}
                          >
                            {item.source}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void purgeItem(item)}
                        className="macos-btn-danger-ghost shrink-0"
                        title="粉碎整个合集"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>粉碎</span>
                      </button>
                    </div>

                    {/* 快捷批量操作栏 */}
                    <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E5EA] bg-white">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || safeSubs.length === 0}
                          onClick={() => selectAllSafe(item)}
                          className="macos-btn-secondary !h-[25px] !px-2 text-[11.5px]"
                        >
                          <CheckSquare className="h-3 w-3 text-[#0071E3]" />
                          <span>全选安全项</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy || pickedIds.length === 0}
                          onClick={() => clearSelected(item.id)}
                          className="macos-btn-secondary !h-[25px] !px-2 text-[11.5px]"
                        >
                          <Square className="h-3 w-3 text-[#86868B]" />
                          <span>清空</span>
                        </button>
                        <span className="ml-1 font-mono tabular-nums text-[11.5px] text-[#6E6E73]">
                          已选 {pickedIds.length} / {safeSubs.length}
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={busy || pickedIds.length === 0}
                        onClick={() => openApproval(item)}
                        className="macos-btn-primary !h-[26px] !px-3 text-[12px]"
                      >
                        {`安装所选 (${pickedIds.length})`}
                      </button>
                    </div>

                    {/* 子技能矩阵网格 */}
                    <div className="p-3 bg-[#F9F9FB] grid grid-cols-1 min-[640px]:grid-cols-2 gap-2.5">
                      {subSkills.map((sub) => {
                        const isDanger = dangerous(sub.report);
                        const isApproved = sub.status === 'approved';
                        const isPurged = sub.status === 'purged';
                        const disabled = busy || isDanger || isApproved || isPurged;
                        const checked = !disabled && pickedIds.includes(sub.subId);
                        const redlineCount = sub.report.hits.filter((h) => h.isRedline).length;

                        return (
                          <div
                            key={sub.subId}
                            className={`rounded-[10px] border p-3 transition-colors flex flex-col gap-2 ${
                              isDanger
                                ? 'bg-[#FFF6F5] border-[#FF3B30]/28'
                                : checked
                                  ? 'bg-[#F2F7FF] border-[#0071E3]/45 shadow-[0_1px_2px_rgba(0,113,227,0.08)]'
                                  : isApproved
                                    ? 'bg-[#F6FBF7] border-[#34C759]/30'
                                    : isPurged
                                      ? 'bg-[#F2F2F7] border-[#E5E5EA] opacity-65'
                                      : 'bg-white border-black/[0.08] hover:border-black/[0.14]'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              {isDanger ? (
                                <span
                                  className="mt-0.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded-[5px] bg-[#FFECEB] text-[#C41E14] shrink-0"
                                  title="命中红线，已独立锁红"
                                >
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                </span>
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={disabled}
                                  aria-label={`选择 ${sub.name}`}
                                  onChange={(e) => toggleSubSkill(item, sub.subId, e.target.checked)}
                                  className="mt-[3px] h-3.5 w-3.5 rounded accent-[#0071E3] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                                />
                              )}

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setDrawer({ item, sub })}
                                    className={`text-left text-[13px] font-semibold truncate hover:underline ${
                                      isDanger ? 'text-[#9B1C14]' : 'text-[#1D1D1F]'
                                    }`}
                                    title={sub.name}
                                  >
                                    {sub.name}
                                  </button>
                                  <PillTag tone={BUNDLE_RATING_TONE[sub.report.rating]}>
                                    {BUNDLE_RATING_LABEL[sub.report.rating]}
                                  </PillTag>
                                </div>
                                <div
                                  className="mt-0.5 font-mono text-[11px] text-[#86868B] truncate"
                                  title={sub.relPath}
                                >
                                  {sub.relPath}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-black/[0.05]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {isDanger ? (
                                  <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#FFECEB] px-1.5 py-[1px] text-[10.5px] font-medium text-[#C41E14]">
                                    <Lock className="h-2.5 w-2.5" />
                                    <span>{redlineCount > 0 ? `红线 ${redlineCount}` : '已锁定'}</span>
                                  </span>
                                ) : isApproved ? (
                                  <PillTag tone="green">已安装</PillTag>
                                ) : isPurged ? (
                                  <PillTag>已粉碎</PillTag>
                                ) : (
                                  <span className="font-mono tabular-nums text-[11px] text-[#6E6E73]">
                                    {sub.report.securityScore} / {sub.report.efficiencyScore}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {!isDanger && !isPurged ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      onGoToDistill({ quarantineId: item.id, subSkill: sub.subId })
                                    }
                                    className="macos-btn-secondary !h-[22px] !px-2 text-[11px]"
                                  >
                                    瘦身
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => setDrawer({ item, sub })}
                                  className="inline-flex items-center gap-0.5 h-[22px] px-1.5 rounded-[5px] text-[11px] text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.05] transition-colors"
                                >
                                  <span>审查</span>
                                  <ChevronRight className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* 单体隔离项 */}
          {singles.length > 0 ? (
            <div>
              <GroupSectionTitle title="单项隔离" count={singles.length} />
              <div className="macos-group">
                {singles.map((item) => {
                  const isDanger = dangerous(item.report);
                  const busy = busyId === item.id;
                  const redlineCount = item.report.hits.filter((h) => h.isRedline).length;
                  return (
                    <div
                      key={item.id}
                      className="macos-row macos-row-indented px-4 py-2.5 flex items-center justify-between gap-2.5 hover:bg-black/[0.015] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setDrawer({ item })}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <StatusDot color={ratingToDot(item.report.rating)} size={8} />
                        <span className="truncate text-[13.5px] font-medium text-[#1D1D1F] max-w-[190px] shrink-0">
                          {item.skillName}
                        </span>
                        <PillTag tone={BUNDLE_RATING_TONE[item.report.rating]}>
                          {BUNDLE_RATING_LABEL[item.report.rating]}
                        </PillTag>
                        {redlineCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#FFECEB] px-1.5 py-[1px] text-[11px] font-medium text-[#C41E14] shrink-0">
                            <Lock className="h-2.5 w-2.5" />
                            <span>{`红线 ${redlineCount}`}</span>
                          </span>
                        ) : null}
                        <span
                          className="font-mono text-[11.5px] text-[#86868B] truncate min-w-0 flex-1 hidden min-[640px]:inline"
                          title={item.source}
                        >
                          {item.source}
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openApproval(item)}
                          className={
                            isDanger
                              ? 'macos-btn-secondary !h-[26px] !px-2.5 !text-[#C41E14]'
                              : 'macos-btn-secondary !h-[26px] !px-2.5'
                          }
                        >
                          放行
                        </button>
                        {!isDanger ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onGoToDistill({ quarantineId: item.id })}
                            className="macos-btn-secondary !h-[26px] !px-2.5"
                          >
                            瘦身
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void purgeItem(item)}
                          className="macos-btn-danger-ghost"
                        >
                          粉碎
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <SkillDetailDrawer
        report={report ?? null}
        onClose={() => setDrawer(null)}
        onGoToDistill={
          report && !dangerous(report) && drawerSource && (drawer?.item.kind !== 'bundle' || drawer.sub)
            ? () => onGoToDistill(drawerSource)
            : undefined
        }
      />

      <MacModal
        open={Boolean(approval)}
        title={isApprovalBundle ? '确认安装所选子技能' : force ? '强制放行' : '放行技能'}
        onClose={() => {
          if (!busyId) setApproval(null);
        }}
        footer={
          <>
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => setApproval(null)}
              className="macos-btn-secondary"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!canApprove}
              onClick={() => void install()}
              className={force ? 'macos-btn-danger-solid' : 'macos-btn-primary'}
            >
              {busyId
                ? '安装中'
                : targetCount === 0
                  ? '请选择宿主'
                  : force
                    ? `强制安装到 ${targetCount} 个宿主`
                    : `安装到 ${targetCount} 个宿主`}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {force ? (
            <div className="flex items-start gap-2 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>该技能命中安全红线，确认仍要放行安装？</span>
            </div>
          ) : null}

          {isApprovalBundle && approval ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[12px] text-[#6E6E73]">
                <span>已选子技能</span>
                <span className="font-mono tabular-nums">{approvalSelected.length} 项</span>
              </div>
              <ul className="max-h-48 overflow-y-auto rounded-[8px] border border-[#E5E5EA] divide-y divide-[#E5E5EA] bg-[#FAFAFC]">
                {(approval.subSkills ?? []).map((sub) => {
                  const isDanger = dangerous(sub.report);
                  const disabled = sub.status !== 'quarantined' || isDanger;
                  return (
                    <li key={sub.subId} className="px-3 py-2">
                      <label className="flex items-center gap-2 text-[12.5px]">
                        {isDanger ? (
                          <Lock className="h-3.5 w-3.5 text-[#C41E14] shrink-0" />
                        ) : (
                          <input
                            type="checkbox"
                            checked={!disabled && approvalSelected.includes(sub.subId)}
                            disabled={disabled || Boolean(busyId)}
                            onChange={(e) => toggleSubSkill(approval, sub.subId, e.target.checked)}
                            className="h-3.5 w-3.5 rounded accent-[#0071E3] shrink-0"
                          />
                        )}
                        <span
                          className={`min-w-0 flex-1 truncate font-medium ${
                            isDanger ? 'text-[#9B1C14]' : 'text-[#1D1D1F]'
                          }`}
                        >
                          {sub.name}
                        </span>
                        <PillTag tone={isDanger ? 'red' : BUNDLE_RATING_TONE[sub.report.rating]}>
                          {isDanger
                            ? '已锁定'
                            : sub.status === 'approved'
                              ? '已安装'
                              : BUNDLE_RATING_LABEL[sub.report.rating]}
                        </PillTag>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[12px] text-[#6E6E73]">目标宿主</label>
              {targetCount > 0 ? (
                <span className="font-mono tabular-nums text-[11.5px] text-[#0071E3]">
                  {`已选 ${targetCount}`}
                </span>
              ) : null}
            </div>
            {targets.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {visibleTargets.map((target) => {
                  const selected = selectedTargetDirs.includes(target.path);
                  return (
                    <div
                      key={target.id}
                      className={`inline-flex items-center rounded-[7px] border transition-colors ${
                        selected
                          ? 'bg-[#0071E3] border-[#0071E3] text-white'
                          : 'bg-white border-black/[0.12] text-[#1D1D1F] hover:bg-black/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={selected}
                        disabled={Boolean(busyId) || savingTarget}
                        onClick={() => toggleTargetDir(target.path)}
                        title={target.path}
                        className={`inline-flex items-center gap-1.5 h-[28px] text-[12px] font-medium ${
                          target.custom && onDeleteTarget ? 'pl-2.5 pr-1.5' : 'px-2.5'
                        }`}
                      >
                        {selected ? (
                          <CheckSquare className="h-3.5 w-3.5 shrink-0 text-white" />
                        ) : (
                          <Square className="h-3.5 w-3.5 shrink-0 text-[#86868B]" />
                        )}
                        <span>{target.label}</span>
                        {target.exists ? (
                          <span
                            className={`text-[10.5px] font-normal px-1 rounded-[4px] ${
                              selected
                                ? 'bg-white/20 text-white'
                                : 'bg-[#F2F2F7] text-[#6E6E73]'
                            }`}
                          >
                            已装
                          </span>
                        ) : null}
                      </button>
                      {target.custom && onDeleteTarget ? (
                        <button
                          type="button"
                          aria-label={`删除 ${target.label}`}
                          disabled={Boolean(busyId) || savingTarget}
                          onClick={() => void removeCustomHost(target)}
                          className={`inline-flex items-center justify-center h-[28px] w-[22px] rounded-r-[6px] transition-colors ${
                            selected
                              ? 'text-white/80 hover:text-white hover:bg-white/15'
                              : 'text-[#86868B] hover:text-[#C41E14] hover:bg-black/[0.05]'
                          }`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {undetectedTargets.length > 0 && detectedTargets.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllTargets((v) => !v)}
                    className="inline-flex items-center h-[28px] px-2 rounded-[7px] text-[11.5px] text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.04]"
                  >
                    {showAllTargets ? '收起未检测' : `更多 (${undetectedTargets.length})`}
                  </button>
                ) : null}
              </div>
            ) : null}

            {targets.length > 0 && !showCustomDir ? (
              <button
                type="button"
                onClick={() => setShowCustomDir(true)}
                className="text-[11.5px] text-[#0071E3] hover:underline"
              >
                其他目录
              </button>
            ) : (
              <div className="space-y-2 rounded-[8px] border border-[#E5E5EA] bg-[#FAFAFC] p-2.5">
                <input
                  value={customDir}
                  onChange={(e) => setCustomDir(e.target.value)}
                  placeholder="本机技能根目录绝对路径"
                  aria-label="目标安装路径"
                  className="macos-input w-full font-mono text-[12px]"
                />
                {onAddTarget ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={customLabel}
                      onChange={(e) => setCustomLabel(e.target.value)}
                      placeholder="名称（如 我的宿主）"
                      aria-label="自定义宿主名称"
                      className="macos-input flex-1 min-w-[140px] text-[12px]"
                    />
                    <button
                      type="button"
                      disabled={savingTarget || !customLabel.trim() || !customDir.trim()}
                      onClick={() => void saveCustomHost()}
                      className="macos-btn-secondary shrink-0 !h-[30px] text-[12px]"
                    >
                      {savingTarget ? '保存中' : '保存为常用宿主'}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {error ? (
            <p role="alert" className="text-[12.5px] text-[#C41E14]">
              {error}
            </p>
          ) : null}
        </div>
      </MacModal>
    </div>
  );
}
