import type { ReactNode } from 'react';
import {
  Activity,
  FileSearch,
  Lock,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { ApiMode } from '../api/client';
import type { ViewKey } from '../types';

export interface NavItem {
  key: ViewKey;
  label: string;
  shortLabel: string;
  icon: ReactNode;
  badge?: number;
}

export function AppLayout({
  activeView,
  onSelectView,
  quarantinePending,
  apiMode,
  usingMock,
  onToggleApiMode,
  children,
}: {
  activeView: ViewKey;
  onSelectView: (view: ViewKey) => void;
  quarantinePending: number;
  apiMode: ApiMode;
  usingMock: boolean;
  onToggleApiMode: (mode: ApiMode) => void;
  children: ReactNode;
}) {
  const navItems: NavItem[] = [
    { key: 'overview', label: '整机体检总览', shortLabel: '总览', icon: <ShieldCheck className="h-4 w-4 shrink-0" /> },
    {
      key: 'quarantine',
      label: '隔离区门禁',
      shortLabel: '隔离区',
      icon: <Lock className="h-4 w-4 shrink-0" />,
      badge: quarantinePending > 0 ? quarantinePending : undefined,
    },
    { key: 'audit', label: '防篡改账本', shortLabel: '账本', icon: <FileSearch className="h-4 w-4 shrink-0" /> },
    { key: 'canary', label: '金丝雀探针', shortLabel: '探针', icon: <Activity className="h-4 w-4 shrink-0" /> },
    { key: 'distill', label: '规则瘦身工坊', shortLabel: '工坊', icon: <Scissors className="h-4 w-4 shrink-0" /> },
  ];

  return (
    <div className="min-h-screen w-full bg-white text-ink flex flex-col md:flex-row">
      {/* 桌面端左侧 220px 极简固定导航栏 */}
      <aside className="hidden md:flex md:w-[220px] md:shrink-0 md:flex-col md:fixed md:inset-y-0 md:left-0 bg-surface border-r border-borderline">
        <div className="px-5 py-5 border-b border-borderline">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-ink text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-ink leading-none">SkillGuard</div>
              <div className="mt-1 text-[11px] text-muted leading-none">本地 0 Token 安检</div>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="主导航">
          {navItems.map((item) => {
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm transition-colors ${
                  active
                    ? 'bg-white text-ink font-medium border border-borderline shadow-[0_1px_2px_rgba(17,24,39,0.04)]'
                    : 'text-muted hover:text-ink hover:bg-white/70 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined ? (
                  <span className="rounded-full bg-[#FEF2F2] text-[#991B1B] px-1.5 py-0.5 text-[11px] font-mono font-medium shrink-0">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* 数据源模式切换（方便并行期演示与真实 API 联调） */}
        <div className="p-3 border-t border-borderline">
          <div className="rounded-lg bg-white border border-borderline p-2.5">
            <div className="flex items-center justify-between text-[11px] text-muted mb-2">
              <span className="flex items-center gap-1">
                <Sparkles className="h-3 w-3" />
                数据源
              </span>
              <span className={`font-mono font-medium ${usingMock ? 'text-[#92400E]' : 'text-[#065F46]'}`}>
                {usingMock ? 'MOCK' : 'LIVE'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(['auto', 'mock', 'live'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onToggleApiMode(m)}
                  className={`rounded py-1 text-[11px] font-medium transition-colors ${
                    apiMode === m
                      ? 'bg-ink text-white'
                      : 'bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {m === 'auto' ? '自动' : m === 'mock' ? '演示' : '实时'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* 移动端顶部简洁 Header + 可换行/等分 Tab 栏（零横向溢出） */}
      <header className="md:hidden sticky top-0 z-30 bg-surface border-b border-borderline">
        <div className="flex items-center justify-between px-3.5 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-6 w-6 rounded-md bg-ink text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-semibold text-ink">SkillGuard</span>
          </div>
          <button
            type="button"
            onClick={() => onToggleApiMode(apiMode === 'mock' ? 'auto' : 'mock')}
            className="rounded-full border border-borderline bg-white px-2.5 py-0.5 text-[11px] font-mono text-muted"
            title="点击切换演示/自动模式"
          >
            {usingMock ? 'MOCK' : 'LIVE'}
          </button>
        </div>
        <nav className="grid grid-cols-5 border-t border-borderline bg-white" aria-label="移动导航">
          {navItems.map((item) => {
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                className={`relative flex flex-col items-center justify-center gap-1 py-2 text-[11px] border-b-2 transition-colors ${
                  active ? 'border-ink text-ink font-medium' : 'border-transparent text-muted'
                }`}
              >
                {item.icon}
                <span className="truncate max-w-full px-0.5">{item.shortLabel}</span>
                {item.badge !== undefined ? (
                  <span className="absolute top-1 right-2 h-2 w-2 rounded-full bg-[#EF4444]" />
                ) : null}
              </button>
            );
          })}
        </nav>
      </header>

      {/* 右侧主内容区（最大宽 1180px） */}
      <main className="flex-1 md:pl-[220px] min-w-0">
        <div className="mx-auto w-full max-w-[1180px] px-4 py-5 md:px-8 md:py-7">{children}</div>
      </main>
    </div>
  );
}
