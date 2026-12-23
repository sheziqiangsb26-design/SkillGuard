import { useMemo, useState } from 'react';
import { ChevronRight, RefreshCw, Search } from 'lucide-react';
import { inferHostLabel } from '../api/client';
import {
  EmptyStateRow,
  MacSwitch,
  MetricStrip,
  PageHeader,
  SegmentedControl,
} from '../components/Primitives';
import { SkillDetailDrawer } from '../components/SkillDetailDrawer';
import {
  PillTag,
  StatusDot,
  canaryStatusToDot,
  ratingToDot,
} from '../components/StatusBadge';
import type { OverviewResponse, RatingLevel, ScanReport } from '../types';

type FilterKey = 'all' | RatingLevel;

export function OverviewView({
  overview,
  reports,
  includeBuiltin,
  scanning,
  onToggleIncludeBuiltin,
  onScan,
  onGoToDistill,
}: {
  overview: OverviewResponse | null;
  reports: ScanReport[];
  includeBuiltin: boolean;
  scanning: boolean;
  onToggleIncludeBuiltin: (next: boolean) => void;
  onScan: () => void;
  onGoToDistill: (skillPath: string) => void;
}) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [selectedReport, setSelectedReport] = useState<ScanReport | null>(null);

  const counts = useMemo(() => {
    const map: Record<RatingLevel, number> = {
      excellent: 0,
      good: 0,
      caution: 0,
      danger: 0,
    };
    for (const r of reports) {
      map[r.rating] += 1;
    }
    return map;
  }, [reports]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reports.filter((item) => {
      if (filter !== 'all' && item.rating !== filter) return false;
      if (!q) return true;
      return (
        item.skillName.toLowerCase().includes(q) ||
        item.sourcePath.toLowerCase().includes(q) ||
        (item.hostLabel?.toLowerCase().includes(q) ?? false) ||
        (item.summaryPoints[0]?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [reports, filter, query]);

  const totalCount = overview?.totalSkills ?? reports.length;
  const dangerCount = overview?.ratingCounts?.danger ?? counts.danger;
  const ledgerOk = overview?.ledgerIntact ?? true;
  const lastCanary = overview?.lastCanary ?? null;

  return (
    <div>
      <PageHeader
        title="第三方技能"
        actions={
          <>
            <MacSwitch
              label="含内置"
              checked={includeBuiltin}
              onChange={onToggleIncludeBuiltin}
            />
            <button
              type="button"
              onClick={onScan}
              disabled={scanning}
              className="macos-btn-primary"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
              <span>扫描</span>
            </button>
          </>
        }
      />

      <MetricStrip
        items={[
          { label: '总数', value: totalCount },
          {
            label: '危险',
            value: dangerCount,
            dot: dangerCount > 0 ? 'red' : 'green',
          },
          {
            label: '账本',
            value: ledgerOk ? '完整' : '异常',
            dot: ledgerOk ? 'green' : 'red',
          },
          {
            label: '模型',
            value: lastCanary ? lastCanary.totalScore : '—',
            dot: lastCanary ? canaryStatusToDot(lastCanary.status) : undefined,
          },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3">
        <SegmentedControl<FilterKey>
          value={filter}
          onChange={setFilter}
          fullWidthOnMobile
          options={[
            { value: 'all', label: '全部', count: reports.length },
            { value: 'excellent', label: '推荐', count: counts.excellent },
            { value: 'good', label: '可用', count: counts.good },
            { value: 'caution', label: '谨慎', count: counts.caution },
            { value: 'danger', label: '危险', count: counts.danger },
          ]}
        />

        <div className="relative w-full sm:w-[200px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#86868B]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索"
            aria-label="搜索技能"
            className="macos-input w-full pl-8 pr-2.5"
          />
        </div>
      </div>

      <div className="macos-group">
        {filtered.length === 0 ? (
          <EmptyStateRow text={reports.length === 0 ? '暂无技能记录' : '暂无匹配项'} />
        ) : (
          filtered.map((item) => {
            const host = inferHostLabel(item);
            const summary = item.summaryPoints[0] ?? '';
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedReport(item)}
                className="macos-row macos-row-indented w-full h-[50px] px-3.5 md:px-4 flex items-center justify-between gap-2.5 text-left hover:bg-black/[0.025] active:bg-black/[0.04] transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <StatusDot color={ratingToDot(item.rating)} size={8} />
                  <span className="text-[13.5px] font-medium text-[#1D1D1F] truncate max-w-[128px] sm:max-w-[200px] shrink-0">
                    {item.skillName}
                  </span>
                  <PillTag>{host}</PillTag>
                  <span className="hidden sm:inline text-[12.5px] text-[#6E6E73] truncate min-w-0 flex-1">
                    {summary}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono tabular-nums text-[12px] text-[#6E6E73]">
                    {item.securityScore} / {item.efficiencyScore}
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#AEAEB2]" />
                </div>
              </button>
            );
          })
        )}
      </div>

      <SkillDetailDrawer
        report={selectedReport}
        onClose={() => setSelectedReport(null)}
        onGoToDistill={onGoToDistill}
      />
    </div>
  );
}
