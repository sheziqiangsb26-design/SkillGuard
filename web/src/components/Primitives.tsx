import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { StatusDot, type DotColor } from './StatusBadge';

export function PageHeader({
  title,
  actions,
}: {
  title: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <h1 className="text-[20px] font-semibold tracking-tight text-[#1D1D1F] leading-tight">
        {title}
      </h1>
      {actions ? <div className="flex items-center gap-2.5 shrink-0">{actions}</div> : null}
    </div>
  );
}

export interface MetricItem {
  label: string;
  value: string | number;
  dot?: DotColor;
}

export function MetricStrip({ items }: { items: [MetricItem, MetricItem, MetricItem, MetricItem] }) {
  return (
    <div className="macos-group grid grid-cols-4 divide-x divide-[#E5E5EA] mb-4">
      {items.map((item) => (
        <div key={item.label} className="px-3 py-2.5 md:px-4 md:py-3 min-w-0">
          <div className="text-[11px] md:text-[12px] text-[#6E6E73] truncate">{item.label}</div>
          <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
            {item.dot ? <StatusDot color={item.dot} size={7} /> : null}
            <span className="font-mono tabular-nums text-[15px] md:text-[18px] font-semibold text-[#1D1D1F] truncate">
              {item.value}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  fullWidthOnMobile = false,
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (next: T) => void;
  fullWidthOnMobile?: boolean;
}) {
  return (
    <div
      className={`inline-flex items-center rounded-[8px] bg-[#E3E3E8]/85 p-[2px] max-w-full overflow-x-auto no-scrollbar ${
        fullWidthOnMobile ? 'w-full sm:w-auto' : ''
      }`}
      role="tablist"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 rounded-[6px] px-2.5 py-1 text-[12px] leading-none transition-all whitespace-nowrap ${
              active
                ? 'bg-white text-[#1D1D1F] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_0.5px_rgba(0,0,0,0.04)]'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined ? (
              <span className="font-mono tabular-nums text-[11px] text-[#86868B]">{opt.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function MacSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
      {label ? <span className="text-[12px] text-[#6E6E73]">{label}</span> : null}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label || '开关'}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-[20px] w-[34px] shrink-0 items-center rounded-full transition-colors duration-150 ${
          checked ? 'bg-[#0071E3]' : 'bg-[#D1D1D6]'
        }`}
      >
        <span
          className={`inline-block h-[16px] w-[16px] transform rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-transform duration-150 ${
            checked ? 'translate-x-[16px]' : 'translate-x-[2px]'
          }`}
        />
      </button>
    </label>
  );
}

export function GroupSectionTitle({
  title,
  count,
  right,
}: {
  title: string;
  count?: number;
  right?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-1 mb-1.5">
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6E6E73]">
        <span>{title}</span>
        {count !== undefined ? (
          <span className="font-mono tabular-nums text-[11px] text-[#86868B]">{count}</span>
        ) : null}
      </div>
      {right ? <div>{right}</div> : null}
    </div>
  );
}

export function EmptyStateRow({ text }: { text: string }) {
  return (
    <div className="py-10 px-4 text-center text-[13px] text-[#86868B]">{text}</div>
  );
}

export function ThinScoreBar({
  label,
  score,
  danger = false,
}: {
  label: string;
  score: number;
  danger?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-[#6E6E73]">{label}</span>
        <span className="font-mono tabular-nums font-medium text-[#1D1D1F]">{clamped}</span>
      </div>
      <div className="h-[3px] w-full rounded-full bg-[#E5E5EA] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-200"
          style={{
            width: `${clamped}%`,
            backgroundColor: danger ? '#FF3B30' : '#1D1D1F',
          }}
        />
      </div>
    </div>
  );
}

export function SlideDrawer({
  open,
  title,
  headerExtra,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  headerExtra?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/20 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="relative z-10 flex h-full w-full md:w-[440px] md:max-w-[92vw] flex-col bg-[#F5F5F7] md:border-l md:border-black/[0.08] shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 bg-white/85 backdrop-blur-md border-b border-black/[0.07]">
          <div className="flex items-center gap-2 min-w-0">
            {headerExtra}
            <h2 className="text-[15px] font-semibold text-[#1D1D1F] truncate">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.05] text-[#6E6E73] hover:bg-black/[0.09] hover:text-[#1D1D1F] transition-colors shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-4">{children}</div>
        {footer ? (
          <div className="px-4 py-3 bg-white/90 backdrop-blur-md border-t border-black/[0.07]">
            {footer}
          </div>
        ) : null}
      </aside>
    </div>
  );
}

export function MacModal({
  open,
  title,
  onClose,
  maxWidthClass = 'max-w-[400px]',
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className={`relative z-10 w-full ${maxWidthClass} rounded-xl bg-white border border-black/[0.08] shadow-xl overflow-hidden flex flex-col max-h-[86vh]`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E5EA]">
          <h3 className="text-[14px] font-semibold text-[#1D1D1F] truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[#86868B] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto text-[13px] text-[#1D1D1F]">{children}</div>
        {footer ? (
          <div className="flex items-center justify-end gap-2 px-4 py-2.5 bg-[#F5F5F7]/70 border-t border-[#E5E5EA]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
