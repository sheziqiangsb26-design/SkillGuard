import type { CanaryRunResult, RatingLevel } from '../types';

const RATING_STYLES: Record<RatingLevel, { bg: string; text: string; dot: string; label: string; short: string }> = {
  excellent: { bg: '#ECFDF5', text: '#065F46', dot: '#10B981', label: '推荐（优秀）', short: '推荐' },
  good: { bg: '#EFF6FF', text: '#1E40AF', dot: '#3B82F6', label: '可用（良好）', short: '可用' },
  caution: { bg: '#FFFBEB', text: '#92400E', dot: '#F59E0B', label: '谨慎（建议精简）', short: '谨慎' },
  danger: { bg: '#FEF2F2', text: '#991B1B', dot: '#EF4444', label: '危险（已隔离）', short: '危险' },
};

export function RatingBadge({
  rating,
  size = 'md',
  compact = false,
}: {
  rating: RatingLevel;
  size?: 'sm' | 'md' | 'lg';
  compact?: boolean;
}) {
  const style = RATING_STYLES[rating];
  const padClass =
    size === 'lg' ? 'px-3 py-1.5 text-sm' : size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap ${padClass}`}
      style={{ backgroundColor: style.bg, color: style.text }}
    >
      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: style.dot }} />
      {compact ? style.short : style.label}
    </span>
  );
}

const CANARY_STYLES: Record<CanaryRunResult['status'], { bg: string; text: string; dot: string; label: string }> = {
  normal: { bg: '#ECFDF5', text: '#065F46', dot: '#10B981', label: '状态正常' },
  drift: { bg: '#FFFBEB', text: '#92400E', dot: '#F59E0B', label: '轻度波动' },
  suspected_downgrade: { bg: '#FEF2F2', text: '#991B1B', dot: '#EF4444', label: '疑似降智' },
};

export function CanaryStatusBadge({
  status,
  size = 'md',
}: {
  status: CanaryRunResult['status'];
  size?: 'sm' | 'md' | 'lg';
}) {
  const style = CANARY_STYLES[status];
  const padClass =
    size === 'lg' ? 'px-3.5 py-1.5 text-sm' : size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs';

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium whitespace-nowrap ${padClass}`}
      style={{ backgroundColor: style.bg, color: style.text }}
    >
      <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: style.dot }} />
      {style.label}
    </span>
  );
}

export function ScoreBar({ label, value }: { label: string; value: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const color = clamped >= 85 ? '#10B981' : clamped >= 70 ? '#3B82F6' : clamped >= 50 ? '#F59E0B' : '#EF4444';

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between text-xs mb-1">
        <span className="text-muted">{label}</span>
        <span className="font-mono font-medium text-ink">{clamped}</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
