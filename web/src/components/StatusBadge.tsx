import type { AuditEntry, CanaryRunResult, RatingLevel, Severity } from '../types';

export type DotColor = 'green' | 'blue' | 'orange' | 'red';

const DOT_HEX: Record<DotColor, string> = {
  green: '#34C759',
  blue: '#007AFF',
  orange: '#FF9500',
  red: '#FF3B30',
};

export function StatusDot({
  color,
  size = 8,
  title,
}: {
  color: DotColor;
  size?: number;
  title?: string;
}) {
  return (
    <span
      className="inline-block rounded-full shrink-0"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        backgroundColor: DOT_HEX[color],
      }}
      title={title}
      aria-hidden={title ? undefined : true}
    />
  );
}

export function ratingToDot(rating: RatingLevel): DotColor {
  switch (rating) {
    case 'excellent':
      return 'green';
    case 'good':
      return 'blue';
    case 'caution':
      return 'orange';
    case 'danger':
      return 'red';
  }
}

export function ratingToLabel(rating: RatingLevel): string {
  switch (rating) {
    case 'excellent':
      return '推荐';
    case 'good':
      return '可用';
    case 'caution':
      return '谨慎';
    case 'danger':
      return '危险';
  }
}

export function severityToDot(severity: Severity): DotColor {
  switch (severity) {
    case 'critical':
      return 'red';
    case 'high':
      return 'orange';
    case 'medium':
      return 'orange';
    case 'low':
      return 'blue';
  }
}

export function canaryStatusToDot(status: CanaryRunResult['status']): DotColor {
  switch (status) {
    case 'baseline_created':
      return 'blue';
    case 'verified':
    case 'normal':
      return 'green';
    case 'drift':
      return 'orange';
    case 'suspected_downgrade':
      return 'red';
  }
}

export function canaryStatusToLabel(status: CanaryRunResult['status']): string {
  switch (status) {
    case 'baseline_created':
      return '已建立基准';
    case 'verified':
      return '与基准一致';
    case 'normal':
      return '能力稳定';
    case 'drift':
      return '有波动';
    case 'suspected_downgrade':
      return '疑似降级';
  }
}

export function decisionToDot(decision: AuditEntry['decision']): DotColor {
  switch (decision) {
    case 'allow':
      return 'green';
    case 'log_only':
      return 'orange';
    case 'block':
      return 'red';
  }
}

export function decisionToLabel(decision: AuditEntry['decision']): string {
  switch (decision) {
    case 'allow':
      return '放行';
    case 'log_only':
      return '记录';
    case 'block':
      return '拦截';
  }
}

export function PillTag({
  children,
  tone = 'neutral',
}: {
  children: string;
  tone?: 'neutral' | 'blue' | 'orange' | 'green' | 'red' | 'indigo';
}) {
  const toneClass =
    tone === 'blue'
      ? 'bg-[#EAF3FF] text-[#0058B0]'
      : tone === 'indigo'
        ? 'bg-[#EFF0FF] text-[#4548A8]'
        : tone === 'orange'
          ? 'bg-[#FFF3E0] text-[#B25E00]'
          : tone === 'green'
            ? 'bg-[#EBF9EE] text-[#156E2E]'
            : tone === 'red'
              ? 'bg-[#FFECEB] text-[#C41E14]'
              : 'bg-[#F2F2F7] text-[#6E6E73]';

  return (
    <span
      className={`inline-flex items-center rounded-[5px] px-1.5 py-[1px] text-[11px] font-medium shrink-0 whitespace-nowrap ${toneClass}`}
    >
      {children}
    </span>
  );
}
