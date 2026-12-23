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
    case 'normal':
      return '正常';
    case 'drift':
      return '波动';
    case 'suspected_downgrade':
      return '降级';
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

export function PillTag({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center rounded-[5px] bg-[#F2F2F7] px-1.5 py-[1px] text-[11px] font-medium text-[#6E6E73] shrink-0">
      {children}
    </span>
  );
}
