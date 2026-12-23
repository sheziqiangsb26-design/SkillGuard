import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import {
  EmptyStateRow,
  GroupSectionTitle,
  MacModal,
  MacSwitch,
  PageHeader,
  SegmentedControl,
} from '../components/Primitives';
import type {
  DistillApplyResponse,
  DistillPreviewResponse,
  DistillRuleCard,
  ScanReport,
} from '../types';

type TargetMode = 'agents_md' | 'skill_md';

const TARGET_PATHS: Record<TargetMode, string> = {
  agents_md: './AGENTS.md',
  skill_md: './SKILL.distilled.md',
};

export function DistillView({
  reports,
  initialSkillPath,
  onAnalyze,
  onPreview,
  onApply,
  onRollback,
}: {
  reports: ScanReport[];
  initialSkillPath: string | null;
  onAnalyze: (skillDir: string) => Promise<DistillRuleCard[]>;
  onPreview: (cards: DistillRuleCard[], targetPath: string) => Promise<DistillPreviewResponse>;
  onApply: (cards: DistillRuleCard[], targetPath: string) => Promise<DistillApplyResponse>;
  onRollback: (backupPath: string) => Promise<void>;
}) {
  const defaultPath = useMemo(() => {
    if (initialSkillPath) return initialSkillPath;
    const cautionFirst = reports.find((r) => r.rating === 'caution');
    return cautionFirst?.sourcePath ?? reports[0]?.sourcePath ?? '';
  }, [initialSkillPath, reports]);

  const [selectedSkillDir, setSelectedSkillDir] = useState(defaultPath);
  const [cards, setCards] = useState<DistillRuleCard[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  const [targetMode, setTargetMode] = useState<TargetMode>('agents_md');
  const [previewData, setPreviewData] = useState<DistillPreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const runAnalyze = useCallback(
    async (dir: string) => {
      if (!dir) return;
      setAnalyzing(true);
      try {
        const list = await onAnalyze(dir);
        setCards(list);
        // 默认仅勾选「保留」分组
        setSelectedIds(new Set(list.filter((c) => c.bucket === 'keep').map((c) => c.id)));
        setExpandedId(null);
      } finally {
        setAnalyzing(false);
      }
    },
    [onAnalyze],
  );

  useEffect(() => {
    if (defaultPath) {
      setSelectedSkillDir(defaultPath);
      void runAnalyze(defaultPath);
    }
  }, [defaultPath, runAnalyze]);

  const toggleCard = (id: string, next: boolean) => {
    setSelectedIds((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  };

  const keepCards = useMemo(() => cards.filter((c) => c.bucket === 'keep'), [cards]);
  const bloatCards = useMemo(() => cards.filter((c) => c.bucket === 'bloat_degrade'), [cards]);
  const conflictCards = useMemo(() => cards.filter((c) => c.bucket === 'conflict'), [cards]);

  const chosenCards = useMemo(
    () => cards.filter((c) => selectedIds.has(c.id)),
    [cards, selectedIds],
  );

  const selectedTokens = useMemo(
    () => chosenCards.reduce((sum, c) => sum + c.estimatedTokens, 0),
    [chosenCards],
  );

  const targetPath = TARGET_PATHS[targetMode];

  const handleOpenPreview = async () => {
    if (chosenCards.length === 0 || previewing) return;
    setPreviewing(true);
    try {
      const res = await onPreview(chosenCards, targetPath);
      setPreviewData(res);
    } finally {
      setPreviewing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!previewData || applying) return;
    setApplying(true);
    try {
      const res = await onApply(chosenCards, targetPath);
      setLastBackupPath(res.backupPath);
      setPreviewData(null);
    } finally {
      setApplying(false);
    }
  };

  const handleRollback = async () => {
    if (!lastBackupPath || rollingBack) return;
    setRollingBack(true);
    try {
      await onRollback(lastBackupPath);
      setLastBackupPath(null);
    } finally {
      setRollingBack(false);
    }
  };

  const renderBucket = (title: string, list: DistillRuleCard[]) => (
    <div>
      <GroupSectionTitle title={title} count={list.length} />
      <div className="macos-group">
        {list.length === 0 ? (
          <EmptyStateRow text="暂无规则条目" />
        ) : (
          list.map((card) => {
            const checked = selectedIds.has(card.id);
            const expanded = expandedId === card.id;
            return (
              <div key={card.id} className="macos-row">
                <div className="h-[50px] px-3.5 md:px-4 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div onClick={(e) => e.stopPropagation()} className="shrink-0">
                      <MacSwitch
                        checked={checked}
                        onChange={(next) => toggleCard(card.id, next)}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : card.id)}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                    >
                      <span className="text-[13.5px] font-medium text-[#1D1D1F] truncate">
                        {card.title}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : card.id)}
                    className="flex items-center gap-2 shrink-0 text-[#6E6E73] hover:text-[#1D1D1F]"
                  >
                    <span className="font-mono tabular-nums text-[12px]">
                      {card.estimatedTokens} tok
                    </span>
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-[#AEAEB2]" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-[#AEAEB2]" />
                    )}
                  </button>
                </div>

                {expanded ? (
                  <div className="px-4 pb-3 pt-0.5 space-y-1.5">
                    <div className="rounded-[8px] bg-[#F5F5F7] px-3 py-2 text-[12.5px] text-[#1D1D1F] leading-relaxed">
                      {card.content}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="pb-20">
      <PageHeader title="规则瘦身" />

      {/* Skill 下拉选择行 + 分析按钮 */}
      <div className="macos-group p-2 mb-4 flex items-center gap-2">
        <select
          value={selectedSkillDir}
          onChange={(e) => setSelectedSkillDir(e.target.value)}
          aria-label="选择技能"
          className="macos-input flex-1 min-w-0 bg-white"
        >
          {reports.length === 0 ? <option value="">暂无技能</option> : null}
          {reports.map((r) => (
            <option key={r.id} value={r.sourcePath}>
              {r.skillName} ({r.estimatedTokens} tok)
            </option>
          ))}
          {selectedSkillDir && !reports.some((r) => r.sourcePath === selectedSkillDir) ? (
            <option value={selectedSkillDir}>{selectedSkillDir}</option>
          ) : null}
        </select>

        <button
          type="button"
          disabled={analyzing || !selectedSkillDir}
          onClick={() => void runAnalyze(selectedSkillDir)}
          className="macos-btn-primary shrink-0"
        >
          {analyzing ? '分析中' : '分析'}
        </button>
      </div>

      {/* 三个简洁分组列表 */}
      <div className="space-y-4">
        {renderBucket('保留', keepCards)}
        {renderBucket('建议移除', bloatCards)}
        {renderBucket('冲突', conflictCards)}
      </div>

      {/* 底部固定极简操作条 */}
      <div className="fixed bottom-0 left-0 md:left-[216px] right-0 z-20 bg-[#F5F5F7]/90 backdrop-blur-xl border-t border-black/[0.08]">
        <div className="mx-auto max-w-[880px] px-3.5 md:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <SegmentedControl<TargetMode>
              value={targetMode}
              onChange={setTargetMode}
              options={[
                { value: 'agents_md', label: 'AGENTS.md' },
                { value: 'skill_md', label: 'SKILL.md' },
              ]}
            />
            <span className="font-mono tabular-nums text-[12px] text-[#6E6E73]">
              {selectedTokens} tok
            </span>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {lastBackupPath ? (
              <>
                <span
                  className="hidden sm:inline font-mono text-[11px] text-[#6E6E73] truncate max-w-[190px]"
                  title={lastBackupPath}
                >
                  {lastBackupPath}
                </span>
                <button
                  type="button"
                  disabled={rollingBack}
                  onClick={() => void handleRollback()}
                  className="macos-btn-secondary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>撤销回滚</span>
                </button>
              </>
            ) : null}

            <button
              type="button"
              disabled={previewing || chosenCards.length === 0}
              onClick={() => void handleOpenPreview()}
              className="macos-btn-primary"
            >
              {previewing ? '生成中' : '预览差异'}
            </button>
          </div>
        </div>
      </div>

      {/* 红绿 Unified Diff 弹窗 */}
      <MacModal
        open={Boolean(previewData)}
        title={previewData ? previewData.targetPath : '差异预览'}
        onClose={() => setPreviewData(null)}
        maxWidthClass="max-w-[640px]"
        footer={
          previewData ? (
            <>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="macos-btn-secondary"
              >
                取消
              </button>
              <button
                type="button"
                disabled={applying}
                onClick={() => void handleConfirmApply()}
                className="macos-btn-primary"
              >
                {applying ? '写入中' : '确认写入'}
              </button>
            </>
          ) : null
        }
      >
        {previewData ? (
          <div className="rounded-[8px] border border-[#E5E5EA] overflow-hidden font-mono text-[11.5px] leading-relaxed">
            {previewData.diff.split('\n').map((line, index) => {
              const isAdd = line.startsWith('+') && !line.startsWith('+++');
              const isDel = line.startsWith('-') && !line.startsWith('---');
              const isHunk = line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++');
              const cls = isAdd
                ? 'bg-[#EBF9EE] text-[#156E2E]'
                : isDel
                  ? 'bg-[#FFECEB] text-[#C41E14]'
                  : isHunk
                    ? 'bg-[#F5F5F7] text-[#6E6E73]'
                    : 'bg-white text-[#1D1D1F]';
              return (
                <div key={index} className={`px-3 py-0.5 whitespace-pre-wrap break-all ${cls}`}>
                  {line || ' '}
                </div>
              );
            })}
          </div>
        ) : null}
      </MacModal>
    </div>
  );
}
