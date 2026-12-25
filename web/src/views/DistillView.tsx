import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  EmptyStateRow,
  GroupSectionTitle,
  MacModal,
  MacSwitch,
  PageHeader,
  SegmentedControl,
} from '../components/Primitives';
import { PillTag, StatusDot, type DotColor } from '../components/StatusBadge';
import type {
  DistillAnalysis,
  DistillApplyResponse,
  DistillPreviewResponse,
  DistillRuleCard,
  DistillSelection,
  DistillSources,
  OkResponse,
  QuarantineSelection,
  ScanReport,
  SkillLesson,
} from '../types';

type TargetMode = 'agents_md' | 'skill_md';
type DiffMode = 'split' | 'unified';

const TARGET_PATHS: Record<TargetMode, string> = {
  agents_md: './AGENTS.md',
  skill_md: './SKILL.distilled.md',
};

const LESSON_STATUS_META: Record<
  SkillLesson['status'],
  { label: string; dot: DotColor }
> = {
  ready: { label: '待晋升', dot: 'green' },
  tentative: { label: '观察中', dot: 'orange' },
  promoted: { label: '已晋升', dot: 'blue' },
};

interface SplitDiffRow {
  kind: 'hunk' | 'pair';
  header?: string;
  leftLine?: number;
  leftText?: string;
  leftType?: 'context' | 'del' | 'empty';
  rightLine?: number;
  rightText?: string;
  rightType?: 'context' | 'add' | 'empty';
}

function buildSplitDiffRows(diff: string): SplitDiffRow[] {
  const rawLines = diff.split('\n');
  const rows: SplitDiffRow[] = [];
  let leftNo = 1;
  let rightNo = 1;
  let pendingDel: Array<{ num: number; text: string }> = [];
  let pendingAdd: Array<{ num: number; text: string }> = [];

  const flush = () => {
    const count = Math.max(pendingDel.length, pendingAdd.length);
    for (let i = 0; i < count; i += 1) {
      const d = pendingDel[i];
      const a = pendingAdd[i];
      rows.push({
        kind: 'pair',
        leftLine: d?.num,
        leftText: d ? d.text : '',
        leftType: d ? 'del' : 'empty',
        rightLine: a?.num,
        rightText: a ? a.text : '',
        rightType: a ? 'add' : 'empty',
      });
    }
    pendingDel = [];
    pendingAdd = [];
  };

  for (const line of rawLines) {
    if (line.startsWith('@@')) {
      flush();
      const match = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (match) {
        leftNo = Number(match[1]);
        rightNo = Number(match[2]);
      }
      rows.push({ kind: 'hunk', header: line });
      continue;
    }
    if (line.startsWith('---') || line.startsWith('+++')) {
      continue;
    }
    if (line.startsWith('-')) {
      pendingDel.push({ num: leftNo, text: line.slice(1) });
      leftNo += 1;
      continue;
    }
    if (line.startsWith('+')) {
      pendingAdd.push({ num: rightNo, text: line.slice(1) });
      rightNo += 1;
      continue;
    }
    flush();
    const text = line.startsWith(' ') ? line.slice(1) : line;
    rows.push({
      kind: 'pair',
      leftLine: leftNo,
      leftText: text,
      leftType: 'context',
      rightLine: rightNo,
      rightText: text,
      rightType: 'context',
    });
    leftNo += 1;
    rightNo += 1;
  }

  flush();
  return rows;
}

function buildManagedMarkdownPreview(
  cards: DistillRuleCard[],
  targetMode: TargetMode,
): string {
  const groups = new Map<string, string[]>();
  for (const card of cards) {
    const key = card.title?.trim() || '保留规则';
    const list = groups.get(key) ?? [];
    list.push(card.content.trim());
    groups.set(key, list);
  }
  const sections = [...groups.entries()].map(
    ([heading, items]) =>
      `## ${heading}\n${items.map((text) => `- ${text}`).join('\n')}`,
  );
  const body = sections.join('\n\n');
  if (targetMode === 'skill_md') {
    return body || '（尚未勾选任何规则）';
  }
  return [
    '<!-- skillguard:rules:begin -->',
    body || '（尚未勾选任何规则）',
    '<!-- skillguard:rules:end -->',
  ].join('\n');
}

export function DistillView({
  reports,
  initialSkillPath,
  initialQuarantine,
  onAnalyze,
  onListLessons,
  onDeleteLesson,
  onPreview,
  onApply,
  onRollback,
}: {
  reports: ScanReport[];
  initialSkillPath: string | null;
  initialQuarantine: QuarantineSelection | null;
  onAnalyze: (sources: DistillSources) => Promise<DistillAnalysis>;
  onListLessons: () => Promise<SkillLesson[]>;
  onDeleteLesson: (id: string) => Promise<OkResponse>;
  onPreview: (selection: DistillSelection) => Promise<DistillPreviewResponse>;
  onApply: (selection: DistillSelection) => Promise<DistillApplyResponse>;
  onRollback: (backupPath: string) => Promise<void>;
}) {
  const [initialPath] = useState(
    initialQuarantine ? undefined : initialSkillPath ?? undefined,
  );
  const [selectedDirs, setSelectedDirs] = useState(initialPath ? [initialPath] : []);
  const [lessons, setLessons] = useState<SkillLesson[]>([]);
  const [lessonIds, setLessonIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [analysis, setAnalysis] = useState<DistillAnalysis | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const requestId = useRef(0);
  const [error, setError] = useState('');

  const [targetMode, setTargetMode] = useState<TargetMode>('agents_md');
  const [diffMode, setDiffMode] = useState<DiffMode>('split');
  const [previewData, setPreviewData] = useState<
    (DistillPreviewResponse & { selection: DistillSelection }) | null
  >(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const runAnalyze = useCallback(
    async (sources: DistillSources) => {
      const current = ++requestId.current;
      setAnalyzing(true);
      setError('');
      setAnalysis(null);
      setPreviewData(null);
      setPreviewModalOpen(false);
      try {
        const next = await onAnalyze(sources);
        if (current !== requestId.current) return;
        setAnalysis(next);
        setSelectedIds(
          new Set(next.cards.filter((card) => card.bucket === 'keep').map((card) => card.id)),
        );
        setExpandedId(null);
      } catch (err) {
        if (current === requestId.current) {
          setError(err instanceof Error ? err.message : '无法分析所选技能。');
        }
      } finally {
        if (current === requestId.current) setAnalyzing(false);
      }
    },
    [onAnalyze],
  );

  useEffect(() => {
    if (initialQuarantine) void runAnalyze(initialQuarantine);
    else if (initialPath) void runAnalyze({ skillDirs: [initialPath] });
    return () => {
      requestId.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [initialPath, initialQuarantine, runAnalyze]);

  useEffect(() => {
    let active = true;
    void onListLessons().then(
      (rows) => {
        if (active) setLessons(rows);
      },
      (err) => {
        if (active) setError(err instanceof Error ? err.message : '经验库加载失败。');
      },
    );
    return () => {
      active = false;
    };
  }, [onListLessons]);

  const busy = analyzing || previewing || applying || rollingBack || deleting;
  const sources = reports.map((report) => ({
    dir: report.sourcePath,
    name: report.skillName,
  }));
  if (initialPath && !sources.some((item) => item.dir === initialPath)) {
    sources.push({
      dir: initialPath,
      name: initialPath.split(/[\\/]/).at(-1) ?? initialPath,
    });
  }

  const groupedLessons = useMemo(() => {
    const map = new Map<string, SkillLesson[]>();
    for (const lesson of lessons) {
      const list = map.get(lesson.skillName) ?? [];
      list.push(lesson);
      map.set(lesson.skillName, list);
    }
    return [...map.entries()];
  }, [lessons]);

  const splitRows = useMemo(
    () => (previewData ? buildSplitDiffRows(previewData.diff) : []),
    [previewData],
  );

  function toggleSource(dir: string, checked: boolean) {
    setAnalysis(null);
    setPreviewData(null);
    setError('');
    setSelectedDirs((prev) =>
      checked ? [...prev, dir] : prev.filter((item) => item !== dir),
    );
  }

  function toggleLesson(id: string, checked: boolean) {
    setAnalysis(null);
    setPreviewData(null);
    setError('');
    setLessonIds((prev) =>
      checked ? [...prev, id] : prev.filter((value) => value !== id),
    );
  }

  async function deleteLesson(id: string) {
    if (busy) return;
    setDeleting(true);
    setError('');
    try {
      await onDeleteLesson(id);
      if (lessonIds.includes(id)) toggleLesson(id, false);
      setLessons(await onListLessons());
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法删除经验。');
    } finally {
      setDeleting(false);
    }
  }

  const toggleCard = (id: string, next: boolean) => {
    if (busy) return;
    setPreviewData(null);
    setSelectedIds((prev) => {
      const copy = new Set(prev);
      if (next) copy.add(id);
      else copy.delete(id);
      return copy;
    });
  };

  const cards = analysis?.cards ?? [];
  const keepCards = cards.filter((card) => card.bucket === 'keep');
  const bloatCards = cards.filter((card) => card.bucket === 'bloat_degrade');
  const conflictCards = cards.filter((card) => card.bucket === 'conflict');
  const chosenCards = keepCards.filter((card) => selectedIds.has(card.id));
  const selectedTokens =
    chosenCards.length === keepCards.length
      ? analysis?.estimatedTokens ?? 0
      : chosenCards.reduce((sum, card) => sum + card.estimatedTokens, 0);

  const managedPreviewText = useMemo(() => {
    if (!analysis) return '';
    if (
      chosenCards.length === keepCards.length &&
      analysis.managedText.trim().length > 0 &&
      targetMode === 'agents_md'
    ) {
      const trimmed = analysis.managedText.trim();
      if (trimmed.includes('skillguard:rules:begin')) return trimmed;
      return `<!-- skillguard:rules:begin -->\n${trimmed}\n<!-- skillguard:rules:end -->`;
    }
    if (
      chosenCards.length === keepCards.length &&
      analysis.managedText.trim().length > 0 &&
      targetMode === 'skill_md'
    ) {
      return analysis.managedText.trim();
    }
    return buildManagedMarkdownPreview(chosenCards, targetMode);
  }, [analysis, chosenCards, keepCards.length, targetMode]);

  const handleCopyMarkdown = async () => {
    if (!managedPreviewText) return;
    try {
      await navigator.clipboard.writeText(managedPreviewText);
      setCopiedMarkdown(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMarkdown(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch {
      setError('无法复制到剪贴板。');
    }
  };

  const targetPath = TARGET_PATHS[targetMode];
  const sourceSelection: DistillSources = {
    ...(initialQuarantine ?? (selectedDirs.length ? { skillDirs: selectedDirs } : {})),
    ...(lessonIds.length ? { lessonIds } : {}),
  };
  const hasSources = Boolean(
    initialQuarantine || selectedDirs.length || lessonIds.length,
  );

  const handleOpenPreview = async () => {
    if (!analysis || analysis.unsafe || chosenCards.length === 0 || busy) return;
    const selection: DistillSelection = {
      ...sourceSelection,
      targetPath,
      selectedRuleIds: chosenCards.map((card) => card.id),
    };
    setPreviewing(true);
    setError('');
    try {
      const res = await onPreview(selection);
      setPreviewData({ ...res, selection });
      setPreviewModalOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法生成预览。');
    } finally {
      setPreviewing(false);
    }
  };

  const handleConfirmApply = async () => {
    if (!previewData || applying) return;
    setApplying(true);
    setError('');
    try {
      const res = await onApply({
        ...previewData.selection,
        previewHash: previewData.previewHash,
      });
      setLastBackupPath(res.backupPath);
      setPreviewModalOpen(false);
      setPreviewData(null);
      if (previewData.selection.lessonIds) {
        const promoted = previewData.selection.lessonIds;
        setLessons((rows) =>
          rows.map((lesson) =>
            promoted.includes(lesson.id) ? { ...lesson, status: 'promoted' } : lesson,
          ),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法写入规则。');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法回滚规则。');
    } finally {
      setRollingBack(false);
    }
  };

  const backupBaseName = lastBackupPath
    ? lastBackupPath.split(/[\\/]/).at(-1) ?? lastBackupPath
    : '';

  const renderBucket = (
    title: string,
    list: DistillRuleCard[],
    bucket: DistillRuleCard['bucket'],
  ) => (
    <div>
      <GroupSectionTitle
        title={title}
        count={list.length}
        right={
          bucket === 'keep' && list.length > 0 ? (
            <span className="font-mono tabular-nums text-[11px] text-[#0058B0]">
              已选 {chosenCards.length} / {keepCards.length}
            </span>
          ) : null
        }
      />
      <div className="macos-group">
        {list.length === 0 ? (
          <EmptyStateRow text="暂无规则条目" />
        ) : (
          list.map((card) => {
            const checked = selectedIds.has(card.id);
            const expanded = expandedId === card.id;
            const hasSwitch = card.bucket === 'keep' && !card.id.startsWith('lesson-');
            const isDimmed = hasSwitch && !checked;
            const isNonKeep = card.bucket !== 'keep';
            const showCategoryPill =
              Boolean(card.title?.trim()) &&
              card.title.trim() !== card.content.trim() &&
              card.title.trim().length <= 16;

            return (
              <div
                key={card.id}
                className={`macos-row transition-colors ${
                  card.bucket === 'conflict'
                    ? 'bg-[#FFFBF5]/70'
                    : isDimmed
                      ? 'bg-[#FAFAFC]'
                      : 'bg-white'
                }`}
              >
                <div className="px-4 py-3 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {hasSwitch ? (
                      <div className="pt-[2px] shrink-0">
                        <MacSwitch
                          checked={checked}
                          onChange={(next) => toggleCard(card.id, next)}
                        />
                      </div>
                    ) : (
                      <span className="mt-[6px] shrink-0">
                        <StatusDot
                          color={
                            card.bucket === 'conflict'
                              ? 'orange'
                              : card.bucket === 'bloat_degrade'
                                ? 'orange'
                                : 'blue'
                          }
                          size={7}
                        />
                      </span>
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p
                        className={`text-[13.5px] leading-[1.55] break-words ${
                          isDimmed
                            ? 'text-[#86868B] line-through decoration-[#C7C7CC]'
                            : 'text-[#1D1D1F] font-medium'
                        }`}
                      >
                        {card.content}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <PillTag tone="neutral">{card.sourceSkill}</PillTag>
                        {showCategoryPill ? (
                          <PillTag
                            tone={
                              card.bucket === 'conflict'
                                ? 'orange'
                                : card.bucket === 'keep'
                                  ? 'blue'
                                  : 'neutral'
                            }
                          >
                            {card.title}
                          </PillTag>
                        ) : null}
                        {isNonKeep && card.reason ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-[5px] px-1.5 py-[1px] text-[11px] font-medium ${
                              card.bucket === 'conflict'
                                ? 'bg-[#FFF3E0] text-[#B25E00]'
                                : 'bg-[#F2F2F7] text-[#6E6E73]'
                            }`}
                          >
                            {card.bucket === 'conflict' ? (
                              <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
                            ) : null}
                            <span>{card.reason}</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : card.id)}
                    aria-expanded={expanded}
                    aria-label={expanded ? '收起详情' : '展开详情'}
                    className="flex items-center gap-1.5 pt-[2px] shrink-0 text-[#6E6E73] hover:text-[#1D1D1F]"
                  >
                    <span className="font-mono tabular-nums text-[11.5px] whitespace-nowrap">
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
                  <div className="px-4 pb-3 pt-0">
                    <div className="rounded-[8px] bg-[#F5F5F7] border border-black/[0.04] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#6E6E73]">
                      <span className="min-w-0 break-words">
                        {card.reason || card.title}
                      </span>
                      <span className="font-mono text-[11px] text-[#86868B] shrink-0">
                        {card.id}
                      </span>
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
    <div className="flex-1 flex flex-col">
      <PageHeader title="规则瘦身" />

      {/* Skill 来源联动选择 */}
      <div className="macos-group mb-4">
        <div className="p-2 pl-3 flex items-center gap-2">
          {initialQuarantine ? (
            <span className="flex-1 min-w-0 text-[13px] font-mono truncate text-[#1D1D1F]">
              {initialQuarantine.subSkill ?? initialQuarantine.quarantineId}
            </span>
          ) : (
            <details className="group flex-1 min-w-0">
              <summary className="list-none cursor-pointer h-[28px] flex items-center gap-2 text-[13px] font-medium text-[#1D1D1F] select-none">
                <ChevronRight className="h-3.5 w-3.5 text-[#86868B] transition-transform duration-150 group-open:rotate-90 shrink-0" />
                <span className="truncate">选择技能</span>
                <span className="font-mono tabular-nums text-[11px] px-1.5 py-[1px] rounded-full bg-[#EAF3FF] text-[#0058B0] shrink-0">
                  {selectedDirs.length}
                </span>
                {lessonIds.length > 0 ? (
                  <span className="font-mono tabular-nums text-[11px] px-1.5 py-[1px] rounded-full bg-[#EBF9EE] text-[#156E2E] shrink-0">
                    +{lessonIds.length} 经验
                  </span>
                ) : null}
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
                              disabled
                                ? 'opacity-50 cursor-not-allowed'
                                : 'cursor-pointer hover:bg-black/[0.03]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={disabled}
                                onChange={(e) => toggleSource(dir, e.target.checked)}
                                className="h-3.5 w-3.5 rounded accent-[#0071E3] shrink-0"
                              />
                              <span className="font-medium text-[#1D1D1F] truncate">
                                {name}
                              </span>
                            </span>
                            <span className="font-mono text-[11px] text-[#86868B] truncate max-w-[240px]">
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
          )}

          <button
            type="button"
            disabled={busy || !hasSources}
            onClick={() => void runAnalyze(sourceSelection)}
            className="macos-btn-primary shrink-0 self-start"
          >
            {analyzing ? '分析中' : '分析'}
          </button>
        </div>
      </div>

      {/* 实战经验池（按 Skill 分组） */}
      <div className="mb-4">
        <GroupSectionTitle
          title="实战经验池"
          count={lessons.length}
          right={
            lessonIds.length > 0 ? (
              <span className="font-mono tabular-nums text-[11px] text-[#0058B0]">
                已选 {lessonIds.length}
              </span>
            ) : null
          }
        />
        {lessons.length === 0 ? (
          <div className="macos-group">
            <EmptyStateRow text="暂无实战经验" />
          </div>
        ) : (
          <div className="space-y-2.5">
            {groupedLessons.map(([skillName, groupRows]) => {
              const selectedInGroup = groupRows.filter((r) =>
                lessonIds.includes(r.id),
              ).length;
              return (
                <div key={skillName} className="macos-group">
                  <div className="px-4 py-1.5 bg-[#FAFAFC] border-b border-[#E5E5EA] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[12px] font-semibold text-[#1D1D1F] truncate">
                        {skillName}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-[#86868B]">
                        {groupRows.length}
                      </span>
                    </div>
                    {selectedInGroup > 0 ? (
                      <PillTag tone="blue">{`已选 ${selectedInGroup}`}</PillTag>
                    ) : null}
                  </div>

                  {groupRows.map((lesson) => {
                    const checked = lessonIds.includes(lesson.id);
                    const statusMeta = LESSON_STATUS_META[lesson.status];
                    return (
                      <div
                        key={lesson.id}
                        className={`macos-row px-4 py-2.5 flex items-start justify-between gap-3 transition-colors ${
                          checked ? 'bg-[#F2F7FF]/60' : 'hover:bg-black/[0.015]'
                        }`}
                      >
                        <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy}
                            onChange={(e) => toggleLesson(lesson.id, e.target.checked)}
                            className="mt-[3px] h-3.5 w-3.5 rounded accent-[#0071E3] shrink-0"
                          />
                          <span className="min-w-0 flex-1 space-y-1.5">
                            <span className="block text-[13px] font-medium text-[#1D1D1F] leading-[1.5] break-words">
                              {lesson.rule}
                            </span>
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#F2F2F7] px-1.5 py-[1px] text-[11px] font-medium text-[#1D1D1F]">
                                <StatusDot color={statusMeta.dot} size={6} />
                                <span>{statusMeta.label}</span>
                              </span>
                              <span className="inline-flex items-center rounded-full bg-[#EAF3FF] px-2 py-[1px] font-mono tabular-nums text-[10.5px] font-medium text-[#0058B0]">
                                {`复现 ×${lesson.hitCount}`}
                              </span>
                              <PillTag tone={lesson.scope === 'project' ? 'indigo' : 'neutral'}>
                                {lesson.scope === 'project' ? '项目' : '全局'}
                              </PillTag>
                              {lesson.conflict ? (
                                <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#FFF3E0] px-1.5 py-[1px] text-[11px] font-medium text-[#B25E00]">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  <span>冲突</span>
                                </span>
                              ) : null}
                            </span>
                          </span>
                        </label>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void deleteLesson(lesson.id)}
                          aria-label="删除经验"
                          title="删除"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[#86868B] hover:text-[#C41E14] hover:bg-[#FFECEB] transition-colors shrink-0 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {error && !previewModalOpen ? (
        <p
          role="alert"
          className="mb-3 rounded-[8px] bg-[#FFECEB] border border-[#FF3B30]/20 px-3 py-2 text-[12.5px] text-[#C41E14]"
        >
          {error}
        </p>
      ) : null}
      {analysis?.unsafe ? (
        <p
          role="status"
          className="mb-3 rounded-[8px] bg-[#FFF3E0] border border-[#FF9500]/25 px-3 py-2 text-[12.5px] text-[#B25E00]"
        >
          所选技能命中安全红线，请检查证据后再写入。
        </p>
      ) : null}

      {/* 三组规则分桶 */}
      <div className="space-y-4 flex-1">
        {renderBucket('保留', keepCards, 'keep')}
        {renderBucket('建议移除', bloatCards, 'bloat_degrade')}
        {renderBucket('冲突', conflictCards, 'conflict')}

        {/* 实时托管区 Markdown 预览 */}
        {analysis ? (
          <div>
            <GroupSectionTitle
              title="托管区 Markdown 预览"
              right={
                <span className="font-mono tabular-nums text-[11px] text-[#6E6E73]">
                  {selectedTokens} tok
                  {analysis.savedPercent > 0 ? ` · 精简 ${analysis.savedPercent}%` : ''}
                </span>
              }
            />
            <div className="macos-group">
              <div className="px-4 py-2 bg-[#FAFAFC] border-b border-[#E5E5EA] flex items-center justify-between gap-2">
                <span className="font-mono text-[11.5px] text-[#6E6E73] truncate">
                  {targetPath}
                </span>
                <button
                  type="button"
                  disabled={!managedPreviewText}
                  onClick={() => void handleCopyMarkdown()}
                  className="macos-btn-secondary h-[24px] px-2 text-[11.5px]"
                >
                  {copiedMarkdown ? (
                    <>
                      <Check className="h-3 w-3 text-[#156E2E]" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>复制 Markdown</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="m-0 bg-[#F7F7F9] px-4 py-3 font-mono text-[12px] leading-[1.6] text-[#1D1D1F] whitespace-pre-wrap break-words max-h-[260px] overflow-y-auto">
                {managedPreviewText}
              </pre>
            </div>
          </div>
        ) : null}
      </div>

      {/* 底部吸顶审批回滚条 */}
      <div className="sticky bottom-0 z-20 -mx-5 min-[881px]:-mx-6 -mb-5 min-[881px]:-mb-6 mt-4 bg-[#F5F5F7]/94 backdrop-blur-xl border-t border-black/[0.08]">
        <div className="px-5 min-[881px]:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <SegmentedControl<TargetMode>
              value={targetMode}
              onChange={(next) => {
                setTargetMode(next);
                setPreviewData(null);
              }}
              options={[
                { value: 'agents_md', label: 'AGENTS.md' },
                { value: 'skill_md', label: 'SKILL.md' },
              ]}
            />
            <span className="font-mono tabular-nums text-[11.5px] text-[#6E6E73] whitespace-nowrap">
              {chosenCards.length} 规则 · {lessonIds.length} 经验 · {selectedTokens} tok
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lastBackupPath ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRollback()}
                title={`备份：${lastBackupPath}`}
                className="macos-btn-secondary"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>回滚</span>
                {backupBaseName ? (
                  <span className="hidden min-[720px]:inline font-mono text-[10.5px] text-[#86868B] max-w-[96px] truncate">
                    {backupBaseName}
                  </span>
                ) : null}
              </button>
            ) : null}

            <button
              type="button"
              disabled={busy || analysis?.unsafe || chosenCards.length === 0}
              onClick={() => void handleOpenPreview()}
              className="macos-btn-secondary"
            >
              {previewing ? '生成中' : '预览 Diff'}
            </button>

            <button
              type="button"
              disabled={busy || !previewData}
              onClick={() => setPreviewModalOpen(true)}
              className="macos-btn-primary"
            >
              <Check className="h-3.5 w-3.5" />
              <span>确认写入</span>
            </button>
          </div>
        </div>
      </div>

      {/* 双栏 / 统一 Diff 审批弹窗 */}
      <MacModal
        open={Boolean(previewModalOpen && previewData)}
        title={previewData ? previewData.targetPath : '差异预览'}
        onClose={() => {
          if (!applying) setPreviewModalOpen(false);
        }}
        maxWidthClass="max-w-[780px]"
        footer={
          previewData ? (
            <div className="w-full flex items-center justify-between gap-2">
              <span className="font-mono tabular-nums text-[11.5px] text-[#6E6E73]">
                预估 {previewData.estimatedTokens} tok
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => setPreviewModalOpen(false)}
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
                  {applying
                    ? '写入中'
                    : previewData.selection.lessonIds?.length
                      ? '确认晋升并写入'
                      : '确认写入'}
                </button>
              </div>
            </div>
          ) : null
        }
      >
        {previewData ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] text-[#6E6E73]">
                <span>写入前自动备份至本地快照</span>
              </div>
              <SegmentedControl<DiffMode>
                value={diffMode}
                onChange={setDiffMode}
                options={[
                  { value: 'split', label: '双栏' },
                  { value: 'unified', label: '统一' },
                ]}
              />
            </div>

            {error ? (
              <p
                role="alert"
                className="rounded-[7px] bg-[#FFECEB] border border-[#FF3B30]/20 px-2.5 py-1.5 text-[12px] text-[#C41E14]"
              >
                {error}
              </p>
            ) : null}

            {diffMode === 'split' ? (
              <div className="rounded-[8px] border border-[#E5E5EA] overflow-hidden font-mono text-[11.5px] leading-[1.55]">
                <div className="grid grid-cols-2 divide-x divide-[#E5E5EA] bg-[#FAFAFC] border-b border-[#E5E5EA] text-[11px] font-sans font-medium text-[#6E6E73]">
                  <div className="px-3 py-1.5">原内容</div>
                  <div className="px-3 py-1.5">融合后</div>
                </div>
                <div className="max-h-[54vh] overflow-y-auto overflow-x-hidden divide-y divide-[#F0F0F3]">
                  {splitRows.map((row, idx) => {
                    if (row.kind === 'hunk') {
                      return (
                        <div
                          key={idx}
                          className="px-3 py-1 bg-[#F5F5F7] text-[#6E6E73] text-[11px] truncate"
                        >
                          {row.header}
                        </div>
                      );
                    }
                    const leftBg =
                      row.leftType === 'del'
                        ? 'bg-[#FFECEB] text-[#B41910]'
                        : row.leftType === 'empty'
                          ? 'bg-[#F8F8FA] text-[#AEAEB2]'
                          : 'bg-white text-[#1D1D1F]';
                    const rightBg =
                      row.rightType === 'add'
                        ? 'bg-[#EBF9EE] text-[#156E2E]'
                        : row.rightType === 'empty'
                          ? 'bg-[#F8F8FA] text-[#AEAEB2]'
                          : 'bg-white text-[#1D1D1F]';
                    return (
                      <div key={idx} className="grid grid-cols-2 divide-x divide-[#E5E5EA]">
                        <div className={`flex min-w-0 ${leftBg}`}>
                          <span className="w-8 shrink-0 px-1.5 py-0.5 text-right text-[10.5px] text-[#AEAEB2] select-none border-r border-black/[0.04]">
                            {row.leftLine ?? ''}
                          </span>
                          <span className="flex-1 min-w-0 px-2 py-0.5 whitespace-pre-wrap break-all">
                            {row.leftText || ' '}
                          </span>
                        </div>
                        <div className={`flex min-w-0 ${rightBg}`}>
                          <span className="w-8 shrink-0 px-1.5 py-0.5 text-right text-[10.5px] text-[#AEAEB2] select-none border-r border-black/[0.04]">
                            {row.rightLine ?? ''}
                          </span>
                          <span className="flex-1 min-w-0 px-2 py-0.5 whitespace-pre-wrap break-all">
                            {row.rightText || ' '}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="rounded-[8px] border border-[#E5E5EA] overflow-hidden font-mono text-[11.5px] leading-[1.55] max-h-[54vh] overflow-y-auto overflow-x-hidden">
                {previewData.diff.split('\n').map((line, index) => {
                  const isAdd = line.startsWith('+') && !line.startsWith('+++');
                  const isDel = line.startsWith('-') && !line.startsWith('---');
                  const isHunk =
                    line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++');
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
            )}
          </div>
        ) : null}
      </MacModal>
    </div>
  );
}
