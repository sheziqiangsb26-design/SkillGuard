import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Scissors,
  ShieldCheck,
  ShieldAlert,
  Search,
} from 'lucide-react';
import { CanaryStatusBadge, RatingBadge, ScoreBar } from '../components/StatusBadge';
import { EmptyState } from '../components/Primitives';
import type { OverviewResponse, RatingLevel, ScanReport } from '../types';

function detectHost(sourcePath: string): string {
  const lower = sourcePath.toLowerCase();
  if (lower.includes('quarantine')) return '隔离区';
  if (lower.includes('.claude')) return 'Claude Code';
  if (lower.includes('.codex')) return 'Codex';
  if (lower.includes('.agents')) return 'Agents / Orca';
  if (lower.includes('.cursor')) return 'Cursor';
  if (lower.includes('.gemini')) return 'Antigravity';
  if (lower.includes('.openclaw')) return 'OpenClaw';
  return '本地目录';
}

export function OverviewView({
  overview,
  reports,
  scanning,
  lastScanInfo,
  onScan,
  onGoToDistill,
  onGoToQuarantine,
}: {
  overview: OverviewResponse | null;
  reports: ScanReport[];
  scanning: boolean;
  lastScanInfo: string | null;
  onScan: () => void;
  onGoToDistill: (skillPath: string) => void;
  onGoToQuarantine: () => void;
}) {
  const [filter, setFilter] = useState<'all' | RatingLevel>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState('');

  const filtered = reports.filter((report) => {
    if (filter !== 'all' && report.rating !== filter) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        report.skillName.toLowerCase().includes(q) ||
        report.sourcePath.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const countByRating = (r: RatingLevel) => overview?.ratingCounts[r] ?? reports.filter((x) => x.rating === r).length;

  return (
    <div className="space-y-6">
      {/* 顶部标题与一键重扫 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-ink">整机体检总览</h1>
          <p className="mt-1 text-sm text-muted">
            本地确定性规则安检（R1–R10），全程 <span className="font-mono text-ink">0 Token</span> 消耗。
            {lastScanInfo ? <span className="ml-2 text-[#065F46]">{lastScanInfo}</span> : null}
          </p>
        </div>
        <button type="button" className="sg-btn-primary shrink-0 self-start sm:self-auto" onClick={onScan} disabled={scanning}>
          <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? '正在全盘体检...' : '0 Token 全盘体检'}
        </button>
      </div>

      {/* 4 张极简计数卡 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sg-card p-4 min-w-0">
          <div className="text-xs text-muted">已装 Skills</div>
          <div className="mt-2 text-2xl font-semibold font-mono text-ink">{overview?.totalSkills ?? reports.length}</div>
          <div className="mt-1.5 text-xs text-muted truncate">
            推荐 {countByRating('excellent')} · 可用 {countByRating('good')} · 谨慎 {countByRating('caution')}
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToQuarantine}
          className="sg-card p-4 min-w-0 text-left hover:bg-surface transition-colors"
        >
          <div className="text-xs text-muted">危险已隔离</div>
          <div className="mt-2 text-2xl font-semibold font-mono text-[#991B1B]">
            {overview?.quarantinePending ?? reports.filter((r) => r.quarantined).length}
          </div>
          <div className="mt-1.5 text-xs text-muted truncate">点击进入隔离区处理</div>
        </button>

        <div className="sg-card p-4 min-w-0">
          <div className="text-xs text-muted">账本防篡改状态</div>
          <div className="mt-2 flex items-center gap-1.5 text-sm font-semibold">
            {overview?.ledgerIntact === false ? (
              <>
                <ShieldAlert className="h-4 w-4 text-[#EF4444] shrink-0" />
                <span className="text-[#991B1B] truncate">检测到异常</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4 text-[#10B981] shrink-0" />
                <span className="text-[#065F46] truncate">链完整未篡改</span>
              </>
            )}
          </div>
          <div className="mt-1.5 text-xs text-muted truncate">SHA-256 只追加哈希链</div>
        </div>

        <div className="sg-card p-4 min-w-0">
          <div className="text-xs text-muted">模型状态</div>
          <div className="mt-2">
            {overview?.lastCanary ? (
              <CanaryStatusBadge status={overview.lastCanary.status} size="sm" />
            ) : (
              <span className="text-sm font-medium text-muted">尚未探测</span>
            )}
          </div>
          <div className="mt-1.5 text-xs text-muted truncate font-mono">
            {overview?.lastCanary ? `最近得分 ${overview.lastCanary.totalScore}` : '按需手动触发'}
          </div>
        </div>
      </div>

      {/* 筛选栏 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', `全部 (${reports.length})`],
            ['excellent', `推荐 (${countByRating('excellent')})`],
            ['good', `可用 (${countByRating('good')})`],
            ['caution', `谨慎 (${countByRating('caution')})`],
            ['danger', `危险 (${countByRating('danger')})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                filter === key
                  ? 'bg-ink text-white border-ink'
                  : 'bg-white text-muted border-borderline hover:text-ink hover:bg-surface'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-60">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索技能名或路径..."
            className="w-full rounded-lg border border-borderline bg-white pl-8 pr-3 py-1.5 text-xs text-ink placeholder:text-muted focus:outline-none focus:border-ink"
          />
        </div>
      </div>

      {/* Skill 卡片列表 */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="当前筛选下没有技能记录"
          description="点击「0 Token 全盘体检」重新扫描本机目录，或切换上方状态筛选查看其他技能。"
          action={
            <button type="button" className="sg-btn-secondary" onClick={() => { setFilter('all'); setQuery(''); }}>
              重置筛选条件
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filtered.map((report) => {
            const expanded = Boolean(expandedIds[report.id]);
            const topConclusions = report.summaryPoints.slice(0, 3);
            return (
              <article key={report.id} className="sg-card p-5 min-w-0">
                {/* 头部：名称 + 来源 + 1 个四档大徽章 */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-ink break-words">{report.skillName}</h2>
                      <span className="rounded bg-surface border border-borderline px-2 py-0.5 text-[11px] text-muted">
                        {detectHost(report.sourcePath)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-mono text-muted break-all">{report.sourcePath}</p>
                  </div>
                  <div className="shrink-0">
                    <RatingBadge rating={report.rating} size="lg" />
                  </div>
                </div>

                {/* 2 条进度条：安全 / 防降智 */}
                <div className="mt-4 flex flex-col sm:flex-row gap-3 sm:gap-6">
                  <ScoreBar label="安全评分" value={report.securityScore} />
                  <ScoreBar label="防降智精简度" value={report.efficiencyScore} />
                </div>

                {/* 最多 3 条大白话结论 */}
                <ul className="mt-4 space-y-1.5 text-sm text-ink">
                  {topConclusions.map((point, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="mt-2 h-1 w-1 rounded-full bg-gray-400 shrink-0" />
                      <span className="leading-relaxed break-words">{point}</span>
                    </li>
                  ))}
                </ul>

                {/* 操作栏 */}
                <div className="mt-4 pt-3 border-t border-borderline flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-muted font-mono">
                    约 {report.estimatedTokens.toLocaleString()} Tokens · 命中 {report.hits.length} 条
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {report.rating === 'caution' ? (
                      <button
                        type="button"
                        className="sg-btn-secondary !py-1.5 !px-3 !text-xs"
                        onClick={() => onGoToDistill(report.sourcePath)}
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        去规则工坊瘦身
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="sg-btn-secondary !py-1.5 !px-3 !text-xs"
                      onClick={() => toggleExpand(report.id)}
                    >
                      {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      {expanded ? '收起技术证据' : '查看技术证据'}
                    </button>
                  </div>
                </div>

                {/* 展开后的技术证据（外简内严） */}
                {expanded ? (
                  <div className="mt-3 rounded-lg bg-surface border border-borderline p-3.5 space-y-2.5">
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-muted">
                      <span className="break-all">SHA-256: {report.sha256}</span>
                      <span>扫描耗时成本: {report.tokenCost} Token</span>
                    </div>
                    {report.hits.length === 0 ? (
                      <p className="text-xs text-[#065F46]">未命中任何静态风险或臃肿规则，无需人工干预。</p>
                    ) : (
                      <div className="space-y-2">
                        {report.hits.map((hit, idx) => (
                          <div
                            key={`${hit.ruleId}-${idx}`}
                            className={`rounded-lg border p-3 bg-white ${
                              hit.isRedline ? 'border-[#FECACA]' : 'border-borderline'
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span
                                className={`font-mono font-semibold px-1.5 py-0.5 rounded ${
                                  hit.isRedline
                                    ? 'bg-[#FEF2F2] text-[#991B1B]'
                                    : 'bg-surface text-ink'
                                }`}
                              >
                                {hit.ruleId}
                              </span>
                              <span className="font-mono text-muted">{hit.owaspRef}</span>
                              <span className="font-mono text-muted break-all">
                                {hit.file}:{hit.line}
                              </span>
                              {hit.isRedline ? (
                                <span className="text-[11px] font-medium text-[#991B1B]">一票否决红线</span>
                              ) : null}
                            </div>
                            <p className="mt-1.5 text-xs text-ink">{hit.plainReason}</p>
                            <pre className="mt-1.5 rounded bg-surface border border-borderline px-2.5 py-1.5 text-[11px] font-mono text-ink whitespace-pre-wrap break-all">
                              {hit.snippet}
                            </pre>
                            <p className="mt-1.5 text-xs text-muted">建议：{hit.fixAdvice}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
