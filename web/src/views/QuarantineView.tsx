import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  Scissors,
  Trash2,
} from 'lucide-react';
import { RatingBadge, ScoreBar } from '../components/StatusBadge';
import { ConfirmModal, EmptyState } from '../components/Primitives';
import type { QuarantineItem } from '../types';

export function QuarantineView({
  items,
  onFetch,
  onApprove,
  onPurge,
  onGoToDistill,
}: {
  items: QuarantineItem[];
  onFetch: (source: string) => Promise<void>;
  onApprove: (id: string, targetDir: string, force?: boolean) => Promise<void>;
  onPurge: (id: string) => Promise<void>;
  onGoToDistill: (skillPath: string) => void;
}) {
  const [source, setSource] = useState('');
  const [targetDir, setTargetDir] = useState('~/.agents/skills');
  const [fetching, setFetching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmApproveItem, setConfirmApproveItem] = useState<QuarantineItem | null>(null);
  const [confirmPurgeItem, setConfirmPurgeItem] = useState<QuarantineItem | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleFetch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = source.trim();
    if (!trimmed) return;
    setFetching(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onFetch(trimmed);
      setSource('');
      setStatusMessage('已安全拉取至隔离区并完成 0 Token 静态体检。');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '拉取失败，请检查路径或网络。');
    } finally {
      setFetching(false);
    }
  };

  const handleApproveClick = async (item: QuarantineItem) => {
    if (item.report.rating === 'danger' || item.report.hits.some((h) => h.isRedline)) {
      setConfirmApproveItem(item);
      return;
    }
    setBusyId(item.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onApprove(item.id, targetDir.trim() || '~/.agents/skills', false);
      setStatusMessage(`已放行 ${item.skillName} 并登记 SHA-256 哈希基线。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '放行失败。');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmForceApprove = async () => {
    if (!confirmApproveItem) return;
    setBusyId(confirmApproveItem.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onApprove(confirmApproveItem.id, targetDir.trim() || '~/.agents/skills', true);
      setStatusMessage(`已强制放行 ${confirmApproveItem.skillName}（force: true）并记录至账本。`);
      setConfirmApproveItem(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '强制放行失败。');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPurge = async () => {
    if (!confirmPurgeItem) return;
    setBusyId(confirmPurgeItem.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await onPurge(confirmPurgeItem.id);
      setStatusMessage(`已彻底粉碎隔离项 ${confirmPurgeItem.skillName}。`);
      setConfirmPurgeItem(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '粉碎失败。');
    } finally {
      setBusyId(null);
    }
  };

  const pendingItems = items.filter((item) => item.status === 'quarantined');
  const archivedItems = items.filter((item) => item.status !== 'quarantined');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">隔离区安全门禁</h1>
        <p className="mt-1 text-sm text-muted">
          所有新拉取的 Skill 必须先进入物理隔离区体检；未放行前绝不会写入正式 Skills 目录。
        </p>
      </div>

      {/* 顶部安全拉取表单 */}
      <form onSubmit={handleFetch} className="sg-surface p-4 space-y-3">
        <div className="text-xs font-medium text-ink">安全拉取新 Skill</div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="粘贴 Git URL / ZIP 链接 / 本地目录路径..."
            className="flex-1 min-w-0 rounded-lg border border-borderline bg-white px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:border-ink"
          />
          <button type="submit" className="sg-btn-primary shrink-0" disabled={fetching || !source.trim()}>
            <Download className="h-4 w-4" />
            {fetching ? '拉取体检中...' : '拉取至隔离区'}
          </button>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs text-muted">
          <label htmlFor="sg-target-dir" className="shrink-0">
            放行目标目录：
          </label>
          <input
            id="sg-target-dir"
            type="text"
            value={targetDir}
            onChange={(e) => setTargetDir(e.target.value)}
            className="w-full sm:w-64 rounded border border-borderline bg-white px-2.5 py-1 text-xs font-mono text-ink focus:outline-none focus:border-ink"
          />
        </div>
      </form>

      {statusMessage ? (
        <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-sm text-[#065F46]">
          {statusMessage}
        </div>
      ) : null}
      {errorMessage ? (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-sm text-[#991B1B]">
          {errorMessage}
        </div>
      ) : null}

      {/* 待审隔离列表 */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">待人工裁决（{pendingItems.length}）</h2>
        </div>

        {pendingItems.length === 0 ? (
          <EmptyState
            icon={<Lock className="h-5 w-5" />}
            title="隔离区当前为空"
            description="在上方粘贴 Git 仓库、压缩包链接或本地路径即可先拉入隔离区进行 0 Token 安检。"
          />
        ) : (
          <div className="space-y-3">
            {pendingItems.map((item) => {
              const redlines = item.report.hits.filter((h) => h.isRedline);
              const isBusy = busyId === item.id;
              return (
                <article
                  key={item.id}
                  className={`sg-card p-5 min-w-0 ${redlines.length > 0 ? 'border-[#FECACA]' : ''}`}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-ink break-words">{item.skillName}</h3>
                      <p className="mt-1 text-xs font-mono text-muted break-all">来源：{item.source}</p>
                      <p className="mt-0.5 text-[11px] font-mono text-muted break-all">SHA-256: {item.sha256}</p>
                    </div>
                    <RatingBadge rating={item.report.rating} size="lg" />
                  </div>

                  <div className="mt-4 flex flex-col sm:flex-row gap-3 sm:gap-6">
                    <ScoreBar label="安全评分" value={item.report.securityScore} />
                    <ScoreBar label="防降智精简度" value={item.report.efficiencyScore} />
                  </div>

                  {/* 标红拦截证据 */}
                  {item.report.hits.length > 0 ? (
                    <div className="mt-4 space-y-2">
                      {item.report.hits.map((hit, idx) => (
                        <div
                          key={`${hit.ruleId}-${idx}`}
                          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3"
                        >
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#991B1B]">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-mono font-semibold">{hit.ruleId}</span>
                            <span className="font-mono opacity-80">{hit.owaspRef}</span>
                            <span className="font-mono opacity-80 break-all">
                              {hit.file}:{hit.line}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#991B1B]">{hit.plainReason}</p>
                          <pre className="mt-1.5 rounded bg-white/80 border border-[#FECACA] px-2.5 py-1.5 text-[11px] font-mono text-[#7F1D1D] whitespace-pre-wrap break-all">
                            {hit.snippet}
                          </pre>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-[#065F46]">未命中危险红线，可安心放行安装或先去工坊精简。</p>
                  )}

                  {/* 三按钮 */}
                  <div className="mt-4 pt-3 border-t border-borderline flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="sg-btn-secondary"
                      disabled={isBusy}
                      onClick={() => handleApproveClick(item)}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      放行安装
                    </button>
                    <button
                      type="button"
                      className="sg-btn-secondary"
                      disabled={isBusy}
                      onClick={() => onGoToDistill(item.report.sourcePath)}
                    >
                      <Scissors className="h-4 w-4" />
                      去瘦身后再装
                    </button>
                    <button
                      type="button"
                      className="sg-btn-danger"
                      disabled={isBusy}
                      onClick={() => setConfirmPurgeItem(item)}
                    >
                      <Trash2 className="h-4 w-4" />
                      彻底粉碎
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 已处理记录 */}
      {archivedItems.length > 0 ? (
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold text-muted">最近已处理（{archivedItems.length}）</h2>
          <div className="sg-card divide-y divide-borderline">
            {archivedItems.map((item) => (
              <div key={item.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <span className="font-medium text-ink">{item.skillName}</span>
                  <span className="ml-2 text-xs font-mono text-muted break-all">
                    {item.status === 'approved' ? item.targetInstallDir || '已放行' : '已销毁'}
                  </span>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    item.status === 'approved'
                      ? 'bg-[#EFF6FF] text-[#1E40AF]'
                      : 'bg-surface text-muted'
                  }`}
                >
                  {item.status === 'approved' ? '已放行安装' : '已彻底粉碎'}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* 危险项放行二次确认 */}
      <ConfirmModal
        open={Boolean(confirmApproveItem)}
        title="确认强制放行危险 Skill？"
        description={`「${confirmApproveItem?.skillName ?? ''}」命中了高危安全红线规则。强行放行将携带 force: true 参数写入正式目录，请确认你已完全理解风险并审阅了拦截证据。`}
        confirmLabel="我已了解风险，强制放行"
        danger
        busy={Boolean(confirmApproveItem && busyId === confirmApproveItem.id)}
        onCancel={() => setConfirmApproveItem(null)}
        onConfirm={handleConfirmForceApprove}
      />

      {/* 彻底粉碎确认 */}
      <ConfirmModal
        open={Boolean(confirmPurgeItem)}
        title="确认彻底粉碎？"
        description={`将物理移除隔离区中的「${confirmPurgeItem?.skillName ?? ''}」及其全部 payload 文件，此操作不可撤销。`}
        confirmLabel="确认粉碎"
        danger
        busy={Boolean(confirmPurgeItem && busyId === confirmPurgeItem.id)}
        onCancel={() => setConfirmPurgeItem(null)}
        onConfirm={handleConfirmPurge}
      />
    </div>
  );
}
