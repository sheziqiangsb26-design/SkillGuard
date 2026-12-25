import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Scissors } from 'lucide-react';
import { inferHostLabel } from '../api/client';
import type { ScanReport } from '../types';
import {
  EmptyStateRow,
  GroupSectionTitle,
  SlideDrawer,
  ThinScoreBar,
} from './Primitives';
import {
  PillTag,
  StatusDot,
  ratingToDot,
  ratingToLabel,
  severityToDot,
} from './StatusBadge';

export function SkillDetailDrawer({
  report,
  onClose,
  onGoToDistill,
  extraFooterActions,
}: {
  report: ScanReport | null;
  onClose: () => void;
  onGoToDistill?: (sourcePath: string) => void;
  extraFooterActions?: ReactNode;
}) {
  const [evidenceOpen, setEvidenceOpen] = useState(true);

  if (!report) return null;

  const host = inferHostLabel(report);

  return (
    <SlideDrawer
      open={Boolean(report)}
      title={report.skillName}
      headerExtra={<StatusDot color={ratingToDot(report.rating)} size={9} />}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-between gap-2">
          {onGoToDistill ? <button
            type="button"
            onClick={() => {
              onClose();
              onGoToDistill(report.sourcePath);
            }}
            className="macos-btn-secondary"
          >
            <Scissors className="h-3.5 w-3.5" />
            <span>规则瘦身</span>
          </button> : null}
          {extraFooterActions ? (
            <div className="flex items-center gap-2">{extraFooterActions}</div>
          ) : null}
        </div>
      }
    >
      {/* 评分与元信息分组 */}
      <div className="macos-group p-3.5 space-y-3">
        <div className="flex items-center justify-between text-[12px]">
          <div className="flex items-center gap-2">
            <StatusDot color={ratingToDot(report.rating)} size={8} />
            <span className="font-medium text-[#1D1D1F]">{ratingToLabel(report.rating)}</span>
            <PillTag>{host}</PillTag>
          </div>
          <span className="font-mono tabular-nums text-[#6E6E73]">
            {report.estimatedTokens.toLocaleString()} tok
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <ThinScoreBar
            label="安全分"
            score={report.securityScore}
            danger={report.rating === 'danger'}
          />
          <ThinScoreBar
            label="精简分"
            score={report.efficiencyScore}
          />
        </div>

        <div className="pt-2 border-t border-[#E5E5EA] space-y-1 text-[11px] text-[#6E6E73] font-mono">
          {report.outboundDomains?.length ? (
            <div className="break-words">外联域名 {report.outboundDomains.join('、')}</div>
          ) : null}
          <div className="truncate" title={report.sourcePath}>
            {report.sourcePath}
          </div>
          <div className="truncate text-[#86868B]">
            sha256:{report.sha256.slice(0, 16)}
          </div>
        </div>
      </div>

      {/* 摘要点分组 */}
      <div>
        <GroupSectionTitle title="摘要" count={report.summaryPoints.length} />
        <div className="macos-group">
          {report.summaryPoints.length === 0 ? (
            <EmptyStateRow text="暂无摘要" />
          ) : (
            report.summaryPoints.map((pt, index) => (
              <div
                key={`${report.id}-pt-${index}`}
                className="macos-row px-3.5 py-2.5 text-[13px] text-[#1D1D1F] leading-snug"
              >
                {pt}
              </div>
            ))
          )}
        </div>
      </div>

      {/* 可折叠技术证据分组 */}
      <div>
        <button
          type="button"
          onClick={() => setEvidenceOpen((v) => !v)}
          className="w-full flex items-center justify-between px-1 mb-1.5 text-[12px] font-medium text-[#6E6E73] hover:text-[#1D1D1F]"
        >
          <span className="flex items-center gap-1">
            {evidenceOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            <span>技术证据</span>
            <span className="font-mono tabular-nums text-[11px] text-[#86868B]">
              {report.hits.length}
            </span>
          </span>
        </button>

        {evidenceOpen ? (
          <div className="macos-group">
            {report.hits.length === 0 ? (
              <EmptyStateRow text="暂无命中证据" />
            ) : (
              report.hits.map((hit, idx) => (
                <div
                  key={`${hit.ruleId}-${hit.file}-${hit.line}-${idx}`}
                  className="macos-row p-3.5 space-y-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 shrink-0">
                        <StatusDot color={severityToDot(hit.severity)} size={7} />
                        <span className="font-mono text-[12px] font-semibold text-[#1D1D1F]">
                          {hit.ruleId}
                        </span>
                      </div>
                      <span
                        className="font-mono tabular-nums text-[11px] text-[#6E6E73] truncate min-w-0"
                        title={`${hit.file}:${hit.line}`}
                      >
                        {hit.file}:{hit.line}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PillTag tone="blue">{hit.owaspRef}</PillTag>
                      {hit.astRef ? <PillTag tone="indigo">{hit.astRef}</PillTag> : null}
                      {hit.atlasRef ? <PillTag tone="orange">{hit.atlasRef}</PillTag> : null}
                    </div>
                  </div>
                  <div className="text-[12.5px] text-[#1D1D1F] leading-snug">
                    {hit.plainReason}
                  </div>
                  {hit.snippet ? (
                    <pre className="rounded-[7px] bg-[#F5F5F7] border border-black/[0.05] px-2.5 py-2 font-mono text-[11px] text-[#1D1D1F] overflow-x-auto whitespace-pre-wrap break-all">
                      {hit.snippet}
                    </pre>
                  ) : null}
                </div>
              ))
            )}
          </div>
        ) : null}
      </div>
    </SlideDrawer>
  );
}
