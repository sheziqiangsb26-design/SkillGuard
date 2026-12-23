import { useState, type FormEvent } from 'react';
import {
  EmptyStateRow,
  MacModal,
  PageHeader,
} from '../components/Primitives';
import { SkillDetailDrawer } from '../components/SkillDetailDrawer';
import { StatusDot, ratingToDot } from '../components/StatusBadge';
import type { QuarantineItem } from '../types';

const DEFAULT_INSTALL_DIR = '~/.agents/skills';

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
  const [sourceInput, setSourceInput] = useState('');
  const [fetching, setFetching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drawerItem, setDrawerItem] = useState<QuarantineItem | null>(null);

  const [approveModalItem, setApproveModalItem] = useState<QuarantineItem | null>(null);
  const [targetDir, setTargetDir] = useState(DEFAULT_INSTALL_DIR);

  const pendingItems = items.filter((item) => item.status === 'quarantined');

  const handleFetchSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = sourceInput.trim();
    if (!trimmed || fetching) return;
    setFetching(true);
    try {
      await onFetch(trimmed);
      setSourceInput('');
    } finally {
      setFetching(false);
    }
  };

  const openApproveFlow = (item: QuarantineItem) => {
    setTargetDir(item.targetInstallDir || DEFAULT_INSTALL_DIR);
    if (item.report.rating === 'danger') {
      setApproveModalItem(item);
      return;
    }
    void executeApprove(item, item.targetInstallDir || DEFAULT_INSTALL_DIR, false);
  };

  const executeApprove = async (item: QuarantineItem, dir: string, force: boolean) => {
    const cleanDir = dir.trim() || DEFAULT_INSTALL_DIR;
    setBusyId(item.id);
    try {
      await onApprove(item.id, cleanDir, force);
      setApproveModalItem(null);
      if (drawerItem?.id === item.id) setDrawerItem(null);
    } finally {
      setBusyId(null);
    }
  };

  const executePurge = async (item: QuarantineItem) => {
    setBusyId(item.id);
    try {
      await onPurge(item.id);
      if (drawerItem?.id === item.id) setDrawerItem(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <PageHeader title="隔离区" />

      {/* 单行拉取输入条 */}
      <form
        onSubmit={handleFetchSubmit}
        className="macos-group p-2 mb-4 flex items-center gap-2"
      >
        <input
          type="text"
          value={sourceInput}
          onChange={(e) => setSourceInput(e.target.value)}
          placeholder="Git / URL / 本地路径"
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

      {/* 待审清单 */}
      <div className="macos-group">
        {pendingItems.length === 0 ? (
          <EmptyStateRow text="暂无隔离项" />
        ) : (
          pendingItems.map((item) => {
            const firstReason =
              item.report.hits[0]?.plainReason ?? item.report.summaryPoints[0] ?? '';
            const isBusy = busyId === item.id;
            return (
              <div
                key={item.id}
                onClick={() => setDrawerItem(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDrawerItem(item);
                  }
                }}
                className="macos-row macos-row-indented min-h-[50px] px-3.5 md:px-4 py-2 flex items-center justify-between gap-2.5 hover:bg-black/[0.025] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <StatusDot color={ratingToDot(item.report.rating)} size={8} />
                  <span className="text-[13.5px] font-medium text-[#1D1D1F] truncate max-w-[120px] sm:max-w-[180px] shrink-0">
                    {item.skillName}
                  </span>
                  <span className="hidden sm:inline text-[12.5px] text-[#6E6E73] truncate min-w-0 flex-1">
                    {firstReason}
                  </span>
                </div>

                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openApproveFlow(item)}
                    className="macos-btn-secondary !h-[26px] !px-2.5"
                  >
                    放行
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onGoToDistill(item.report.sourcePath)}
                    className="macos-btn-secondary !h-[26px] !px-2.5"
                  >
                    瘦身
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void executePurge(item)}
                    className="macos-btn-danger-ghost"
                  >
                    粉碎
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 抽屉查看全部拦截证据 */}
      <SkillDetailDrawer
        report={drawerItem?.report ?? null}
        onClose={() => setDrawerItem(null)}
        onGoToDistill={onGoToDistill}
        extraFooterActions={
          drawerItem ? (
            <>
              <button
                type="button"
                disabled={busyId === drawerItem.id}
                onClick={() => openApproveFlow(drawerItem)}
                className="macos-btn-secondary"
              >
                放行
              </button>
              <button
                type="button"
                disabled={busyId === drawerItem.id}
                onClick={() => void executePurge(drawerItem)}
                className="macos-btn-danger-ghost !h-[28px]"
              >
                粉碎
              </button>
            </>
          ) : null
        }
      />

      {/* 危险项二次确认弹窗（唯一允许的 1 句直白风险确认） */}
      <MacModal
        open={Boolean(approveModalItem)}
        title={approveModalItem ? approveModalItem.skillName : '强制放行'}
        onClose={() => setApproveModalItem(null)}
        footer={
          approveModalItem ? (
            <>
              <button
                type="button"
                onClick={() => setApproveModalItem(null)}
                className="macos-btn-secondary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyId === approveModalItem.id}
                onClick={() => void executeApprove(approveModalItem, targetDir, true)}
                className="macos-btn-danger-solid"
              >
                强制放行
              </button>
            </>
          ) : null
        }
      >
        <div className="space-y-3">
          <p className="text-[13px] text-[#1D1D1F]">
            该技能命中安全红线，确认仍要放行安装？
          </p>
          <input
            type="text"
            value={targetDir}
            onChange={(e) => setTargetDir(e.target.value)}
            placeholder="目标安装路径"
            aria-label="目标安装路径"
            className="macos-input w-full font-mono text-[12px]"
          />
        </div>
      </MacModal>
    </div>
  );
}
