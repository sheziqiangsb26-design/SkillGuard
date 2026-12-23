import { useEffect, useState } from 'react';
import {
  Check,
  FileDiff,
  RotateCcw,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { EmptyState } from '../components/Primitives';
import type {
  DistillApplyResponse,
  DistillPreviewResponse,
  DistillRuleCard,
  ScanReport,
} from '../types';

const BUCKET_META: Record<
  DistillRuleCard['bucket'],
  { title: string; subtitle: string; badgeBg: string; badgeText: string }
> = {
  keep: {
    title: '保留精华',
    subtitle: '精简可执行、无副作用',
    badgeBg: '#ECFDF5',
    badgeText: '#065F46',
  },
  bloat_degrade: {
    title: '疑似降智建议删',
    subtitle: '冗余铺垫或过度微操',
    badgeBg: '#FFFBEB',
    badgeText: '#92400E',
  },
  conflict: {
    title: '冲突项',
    subtitle: '需人工确认统一口径',
    badgeBg: '#FEF2F2',
    badgeText: '#991B1B',
  },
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
  const [selectedSkillPath, setSelectedSkillPath] = useState(
    initialSkillPath || reports.find((r) => r.rating === 'caution')?.sourcePath || reports[0]?.sourcePath || '',
  );
  const [targetType, setTargetType] = useState<'agents_md' | 'new_skill'>('agents_md');
  const [customTargetPath, setCustomTargetPath] = useState('AGENTS.md');
  const [cards, setCards] = useState<DistillRuleCard[]>([]);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [preview, setPreview] = useState<DistillPreviewResponse | null>(null);
  const [applied, setApplied] = useState<DistillApplyResponse | null>(null);
  const [rolledBack, setRolledBack] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSkillPath) {
      setSelectedSkillPath(initialSkillPath);
    }
  }, [initialSkillPath]);

  useEffect(() => {
    if (targetType === 'agents_md') {
      setCustomTargetPath('AGENTS.md');
    } else {
      const name = selectedSkillPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'refined-skill';
      setCustomTargetPath(`~/.agents/skills/${name}-lite/SKILL.md`);
    }
    setPreview(null);
  }, [targetType, selectedSkillPath]);

  const handleAnalyze = async () => {
    if (!selectedSkillPath.trim()) return;
    setAnalyzing(true);
    setError(null);
    setPreview(null);
    setApplied(null);
    setRolledBack(false);
    try {
      const result = await onAnalyze(selectedSkillPath.trim());
      setCards(result);
      // 默认只勾选“保留精华”
      const initialChecked: Record<string, boolean> = {};
      for (const card of result) {
        initialChecked[card.id] = card.bucket === 'keep';
      }
      setCheckedIds(initialChecked);
    } catch (err) {
      setError(err instanceof Error ? err.message : '拆解规则卡片失败。');
    } finally {
      setAnalyzing(false);
    }
  };

  const selectedCards = cards.filter((c) => checkedIds[c.id]);
  const selectedTokens = selectedCards.reduce((sum, c) => sum + c.estimatedTokens, 0);

  const handlePreview = async () => {
    if (selectedCards.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onPreview(selectedCards, customTargetPath.trim() || 'AGENTS.md');
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成 Diff 预览失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (selectedCards.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onApply(selectedCards, customTargetPath.trim() || 'AGENTS.md');
      setApplied(result);
      setRolledBack(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '落盘写入失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!applied) return;
    setBusy(true);
    setError(null);
    try {
      await onRollback(applied.backupPath);
      setRolledBack(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '回滚失败。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">规则瘦身与自定义工坊</h1>
        <p className="mt-1 text-sm text-muted">
          把臃肿旧 Skill 拆解为三栏卡片，勾选精华后通过托管区块无损写入 <span className="font-mono text-ink">AGENTS.md</span> 或导出极简新 <span className="font-mono text-ink">SKILL.md</span>。
        </p>
      </div>

      {/* 步骤 1：选择 Skill 与目标 */}
      <section className="sg-surface p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <select
            value={selectedSkillPath}
            onChange={(e) => setSelectedSkillPath(e.target.value)}
            className="flex-1 min-w-0 rounded-lg border border-borderline bg-white px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
          >
            {reports.length === 0 ? <option value="">暂无可选 Skill</option> : null}
            {reports.map((r) => (
              <option key={r.id} value={r.sourcePath}>
                {r.skillName}（约 {r.estimatedTokens} Tokens）
              </option>
            ))}
          </select>
          <button
            type="button"
            className="sg-btn-primary shrink-0"
            disabled={analyzing || !selectedSkillPath}
            onClick={handleAnalyze}
          >
            <Scissors className="h-4 w-4" />
            {analyzing ? '正在拆解卡片...' : '拆解为三栏卡片'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2 border-t border-borderline text-xs">
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTargetType('agents_md')}
              className={`rounded-full px-3 py-1 border transition-colors ${
                targetType === 'agents_md'
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-muted border-borderline hover:text-ink'
              }`}
            >
              无损写 AGENTS.md 托管块
            </button>
            <button
              type="button"
              onClick={() => setTargetType('new_skill')}
              className={`rounded-full px-3 py-1 border transition-colors ${
                targetType === 'new_skill'
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-muted border-borderline hover:text-ink'
              }`}
            >
              导出极简新 SKILL.md
            </button>
          </div>
          <input
            type="text"
            value={customTargetPath}
            onChange={(e) => setCustomTargetPath(e.target.value)}
            className="flex-1 min-w-0 rounded border border-borderline bg-white px-2.5 py-1 font-mono text-xs text-ink focus:outline-none focus:border-ink"
          />
        </div>
      </section>

      {error ? (
        <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-sm text-[#991B1B]">
          {error}
        </div>
      ) : null}

      {/* 步骤 2：三栏勾选卡片 */}
      {cards.length === 0 ? (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" />}
          title="尚未拆解规则卡片"
          description="选择一个旧或臃肿的 Skill，点击「拆解为三栏卡片」，即可可视化筛选保留精华并预览红绿 Diff。"
        />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {(['keep', 'bloat_degrade', 'conflict'] as const).map((bucket) => {
              const meta = BUCKET_META[bucket];
              const bucketCards = cards.filter((c) => c.bucket === bucket);
              return (
                <div key={bucket} className="sg-card p-4 flex flex-col gap-3 min-w-0">
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-borderline">
                    <div className="min-w-0">
                      <span
                        className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium"
                        style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                      >
                        {meta.title}
                      </span>
                      <p className="mt-1 text-[11px] text-muted">{meta.subtitle}</p>
                    </div>
                    <span className="font-mono text-xs text-muted shrink-0">{bucketCards.length}</span>
                  </div>

                  {bucketCards.length === 0 ? (
                    <p className="text-xs text-muted py-4 text-center">该栏暂无条款</p>
                  ) : (
                    <div className="space-y-2.5">
                      {bucketCards.map((card) => {
                        const checked = Boolean(checkedIds[card.id]);
                        return (
                          <label
                            key={card.id}
                            className={`block cursor-pointer rounded-lg border p-3 transition-colors ${
                              checked
                                ? 'border-ink bg-white'
                                : 'border-borderline bg-surface/60 hover:bg-surface'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setCheckedIds((prev) => ({ ...prev, [card.id]: e.target.checked }))
                                }
                                className="mt-0.5 rounded border-gray-300 text-ink focus:ring-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <span className="text-xs font-semibold text-ink break-words">{card.title}</span>
                                  <span className="text-[11px] font-mono text-muted shrink-0">
                                    {card.estimatedTokens}t
                                  </span>
                                </div>
                                <p className="mt-1 text-xs text-ink/90 leading-relaxed break-words">{card.content}</p>
                                <p className="mt-1.5 text-[11px] text-muted leading-relaxed">{card.reason}</p>
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 底部操作条 */}
          <div className="sg-surface p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-xs text-muted">
              已勾选 <span className="font-mono font-semibold text-ink">{selectedCards.length}</span> 条 · 预计{' '}
              <span className="font-mono font-semibold text-ink">{selectedTokens.toLocaleString()}</span> Tokens
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="sg-btn-secondary"
                disabled={busy || selectedCards.length === 0}
                onClick={handlePreview}
              >
                <FileDiff className="h-4 w-4" />
                生成 Unified Diff 预览
              </button>
              <button
                type="button"
                className="sg-btn-primary"
                disabled={busy || selectedCards.length === 0}
                onClick={handleApply}
              >
                <Check className="h-4 w-4" />
                自动备份并确认落盘
              </button>
            </div>
          </div>
        </>
      )}

      {/* 红绿 Unified Diff 预览面板 */}
      {preview ? (
        <section className="sg-card overflow-hidden">
          <div className="px-4 py-2.5 bg-surface border-b border-borderline flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-medium text-ink break-all">Diff 预览：{preview.targetPath}</span>
            <span className="font-mono text-muted">预计托管块 {preview.estimatedTokens} Tokens</span>
          </div>
          <div className="p-3 font-mono text-xs leading-relaxed space-y-0.5 bg-white">
            {preview.diff.split('\n').map((line, idx) => {
              let cls = 'text-muted px-2 py-0.5 rounded whitespace-pre-wrap break-all';
              if (line.startsWith('+') && !line.startsWith('+++')) {
                cls = 'bg-[#ECFDF5] text-[#065F46] px-2 py-0.5 rounded whitespace-pre-wrap break-all';
              } else if (line.startsWith('-') && !line.startsWith('---')) {
                cls = 'bg-[#FEF2F2] text-[#991B1B] px-2 py-0.5 rounded whitespace-pre-wrap break-all';
              } else if (line.startsWith('@@')) {
                cls = 'bg-[#EFF6FF] text-[#1E40AF] px-2 py-0.5 rounded whitespace-pre-wrap break-all';
              }
              return (
                <div key={idx} className={cls}>
                  {line || ' '}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* 落盘成功与一键回滚 */}
      {applied ? (
        <div
          className={`rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            rolledBack
              ? 'border-borderline bg-surface text-ink'
              : 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
          }`}
        >
          <div className="min-w-0 text-sm">
            <div className="font-semibold">
              {rolledBack ? '已按备份一键回滚完成' : '已自动备份并无损写入托管区块'}
            </div>
            <div className="mt-1 text-xs font-mono break-all">
              目标：{applied.targetPath} · 备份：{applied.backupPath}
            </div>
          </div>
          {!rolledBack ? (
            <button
              type="button"
              className="sg-btn-secondary shrink-0"
              disabled={busy}
              onClick={handleRollback}
            >
              <RotateCcw className="h-4 w-4" />
              一键回滚
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
