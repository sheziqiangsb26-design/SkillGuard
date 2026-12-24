import { useCallback, useEffect, useRef, useState } from 'react';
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
  DistillAnalysis,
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
  onAnalyze: (skillDirs: string[]) => Promise<DistillAnalysis>;
  onPreview: (cards: DistillRuleCard[], targetPath: string) => Promise<DistillPreviewResponse>;
  onApply: (cards: DistillRuleCard[], targetPath: string) => Promise<DistillApplyResponse>;
  onRollback: (backupPath: string) => Promise<void>;
}) {
  const [initialPath] = useState(initialSkillPath ?? reports[0]?.sourcePath);
  const [selectedDirs, setSelectedDirs] = useState(initialPath ? [initialPath] : []);
  const [analysis, setAnalysis] = useState<DistillAnalysis | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const requestId = useRef(0);
  const [error, setError] = useState('');

  const [targetMode, setTargetMode] = useState<TargetMode>('agents_md');
  const [previewData, setPreviewData] = useState<(DistillPreviewResponse & { cards: DistillRuleCard[] }) | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);

  const runAnalyze = useCallback(async (dirs: string[]) => {
    if (!dirs.length) return;
    const current = ++requestId.current;
    setAnalyzing(true);
    setError('');
    setAnalysis(null);
    try {
      const next = await onAnalyze(dirs);
      if (current !== requestId.current) return;
      setAnalysis(next);
      setSelectedIds(new Set(next.cards.filter(card => card.bucket === 'keep').map(card => card.id)));
      setExpandedId(null);
    } catch (error) {
      if (current === requestId.current) setError(error instanceof Error ? error.message : '无法分析所选技能。');
    } finally {
      if (current === requestId.current) setAnalyzing(false);
    }
  }, [onAnalyze]);

  useEffect(() => {
    if (initialPath) void runAnalyze([initialPath]);
    return () => { requestId.current++; };
  }, [initialPath, runAnalyze]);

  const busy = analyzing || previewing || applying || rollingBack;
  const sources = reports.map(report => ({ dir: report.sourcePath, name: report.skillName }));
  if (initialPath && !sources.some(item => item.dir === initialPath)) {
    sources.push({ dir: initialPath, name: initialPath.split(/[\\/]/).at(-1) ?? initialPath });
  }

  function toggleSource(dir: string, checked: boolean) {
    setAnalysis(null);
    setError('');
    setSelectedDirs(prev => checked ? [...prev, dir] : prev.filter(item => item !== dir));
  }

  const toggleCard = (id: string, next: boolean) => {
    if (busy) return;
    setSelectedIds((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  };

  const cards = analysis?.cards ?? [];
  const keepCards = cards.filter(card => card.bucket === 'keep');
  const bloatCards = cards.filter(card => card.bucket === 'bloat_degrade');
  const conflictCards = cards.filter(card => card.bucket === 'conflict');
  const chosenCards = keepCards.filter(card => selectedIds.has(card.id));
  const selectedTokens = chosenCards.length === keepCards.length ? analysis?.estimatedTokens ?? 0 :
    chosenCards.reduce((sum, card) => sum + card.estimatedTokens, 0);

  const targetPath = TARGET_PATHS[targetMode];

  const handleOpenPreview = async () => {
    if (!analysis || chosenCards.length === 0 || busy) return;
    const selectedLines = new Set(chosenCards.map(card => `- ${card.content}`));
    const content = analysis.managedText.split('\n').filter(line => !line.startsWith('- ') || selectedLines.has(line)).join('\n');
    const selection = [{ ...chosenCards[0], content, estimatedTokens: selectedTokens }];
    setPreviewing(true);
    setError('');
    try {
      const res = await onPreview(selection, targetPath);
      setPreviewData({ ...res, cards: selection });
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法生成预览。');
    } finally {
      setPreviewing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!previewData || applying) return;
    setApplying(true);
    setError('');
    try {
      const res = await onApply(previewData.cards, previewData.targetPath);
      setLastBackupPath(res.backupPath);
      setPreviewData(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法写入规则。');
    } finally {
      setApplying(false);
    }
  };

  const handleRollback = async () => {
    if (!lastBackupPath || busy) return;
    setRollingBack(true);
    setError('');
    try {
      await onRollback(lastBackupPath);
      setLastBackupPath(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法回滚规则。');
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
                <div className="h-[50px] px-4 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {card.bucket === 'keep' ? <div className="shrink-0">
                      <MacSwitch
                        checked={checked}
                        onChange={(next) => toggleCard(card.id, next)}
                      />
                    </div> : null}
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : card.id)}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                    >
                      <span className="text-[13.5px] font-medium text-[#1D1D1F] truncate">
                        {card.title} · {card.sourceSkill}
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
                    {card.bucket !== 'keep' ? (
                      <span className="inline-block rounded-[6px] bg-[#FFF3E0] px-2 py-0.5 text-[11.5px] text-[#B25E00]">
                        {card.reason}
                      </span>
                    ) : null}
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
    <div className="flex-1 flex flex-col">
      <PageHeader title="规则瘦身" />

      <div className="macos-group mb-4">
        <div className="p-2 pl-3 flex items-center gap-2">
          <details className="group flex-1 min-w-0">
            <summary className="list-none cursor-pointer h-[28px] flex items-center gap-2 text-[13px] font-medium text-[#1D1D1F] select-none">
              <ChevronRight className="h-3.5 w-3.5 text-[#86868B] transition-transform duration-150 group-open:rotate-90 shrink-0" />
              <span className="truncate">选择技能</span>
              <span className="font-mono tabular-nums text-[11px] px-1.5 py-[1px] rounded-full bg-[#F2F2F7] text-[#6E6E73] shrink-0">
                {selectedDirs.length}
              </span>
            </summary>
            <div className="mt-2 -ml-3 -mr-2 border-t border-[#E5E5EA] bg-[#FAFAFC]">
              {sources.length === 0 ? (
                <EmptyStateRow text="暂无技能" />
              ) : (
                <ul className="max-h-48 overflow-y-auto divide-y divide-[#E5E5EA]">
                  {sources.map(({ dir, name }) => {
                    const checked = selectedDirs.includes(dir);
                    const disabled = busy || (selectedDirs.length >= 128 && !checked);
                    return (
                      <li key={dir}>
                        <label
                          title={dir}
                          className={`flex items-center justify-between gap-2.5 px-3.5 py-2 text-[12.5px] transition-colors ${
                            disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-black/[0.03]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={(event) => toggleSource(dir, event.target.checked)}
                              className="h-3.5 w-3.5 rounded accent-[#0071E3] shrink-0"
                            />
                            <span className="font-medium text-[#1D1D1F] truncate">{name}</span>
                          </span>
                          <span className="font-mono text-[11px] text-[#86868B] truncate max-w-[260px]">
                            {dir}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </details>

          <button
            type="button"
            disabled={busy || !selectedDirs.length}
            onClick={() => void runAnalyze(selectedDirs)}
            className="macos-btn-primary shrink-0 self-start"
          >
            {analyzing ? '分析中' : '分析'}
          </button>
        </div>
      </div>

      {error && !previewData ? (
        <p role="alert" className="mb-3 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]">
          {error}
        </p>
      ) : null}
      {analysis?.unsafe ? (
        <p role="status" className="mb-3 rounded-[8px] bg-[#FFF3E0] border border-[#FF9500]/25 px-3 py-2 text-[12.5px] text-[#B25E00]">
          所选技能命中安全红线，请检查证据后再写入。
        </p>
      ) : null}

      {/* 三个简洁分组列表 */}
      <div className="space-y-4 flex-1">
        {renderBucket('保留', keepCards)}
        {renderBucket('建议移除', bloatCards)}
        {renderBucket('冲突', conflictCards)}
      </div>

      {/* 底部粘性极简操作条（严格对齐便携窗口右侧主内容区） */}
      <div className="sticky bottom-0 z-20 -mx-5 min-[881px]:-mx-6 -mb-5 min-[881px]:-mb-6 mt-4 bg-[#F5F5F7]/92 backdrop-blur-xl border-t border-black/[0.08]">
        <div className="px-5 min-[881px]:px-6 py-2.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <SegmentedControl<TargetMode>
              value={targetMode}
              onChange={setTargetMode}
              options={[
                { value: 'agents_md', label: 'AGENTS.md' },
                { value: 'skill_md', label: 'SKILL.md' },
              ]}
            />
            <span className="font-mono tabular-nums text-[12px] text-[#6E6E73] shrink-0">
              {selectedTokens} tok
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {lastBackupPath ? (
              <>
                <span
                  className="font-mono text-[11px] text-[#6E6E73] truncate max-w-[140px]"
                  title={lastBackupPath}
                >
                  {lastBackupPath}
                </span>
                <button
                  type="button"
                  disabled={busy}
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
              disabled={busy || chosenCards.length === 0}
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
        onClose={() => { if (!applying) setPreviewData(null); }}
        maxWidthClass="max-w-[640px]"
        footer={
          previewData ? (
            <>
              <button
                type="button"
                disabled={applying}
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
            {error ? (
              <p role="alert" className="m-2 rounded-[7px] bg-[#FFECEB] border border-[#FF3B30]/20 px-2.5 py-1.5 text-[12px] text-[#C41E14] font-sans">
                {error}
              </p>
            ) : null}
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
