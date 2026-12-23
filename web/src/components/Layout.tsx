import type { ReactNode } from 'react';
import {
  Activity,
  FileText,
  Lock,
  Scissors,
  Shield,
} from 'lucide-react';
import type { ViewKey } from '../types';
import { StatusDot } from './StatusBadge';

interface NavItem {
  key: ViewKey;
  label: string;
  mobileLabel: string;
  icon: ReactNode;
  badge?: number;
}

export function AppLayout({
  activeView,
  onSelectView,
  quarantinePending,
  usingMock,
  onToggleConnectionMode,
  children,
}: {
  activeView: ViewKey;
  onSelectView: (view: ViewKey) => void;
  quarantinePending: number;
  usingMock: boolean;
  onToggleConnectionMode: () => void;
  children: ReactNode;
}) {
  const navItems: NavItem[] = [
    {
      key: 'skills',
      label: '第三方技能',
      mobileLabel: '技能',
      icon: <Shield className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'quarantine',
      label: '隔离区',
      mobileLabel: '隔离区',
      icon: <Lock className="h-[15px] w-[15px] shrink-0" />,
      badge: quarantinePending > 0 ? quarantinePending : undefined,
    },
    {
      key: 'audit',
      label: '哨兵与账本',
      mobileLabel: '哨兵',
      icon: <FileText className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'canary',
      label: '模型探针',
      mobileLabel: '探针',
      icon: <Activity className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'distill',
      label: '规则瘦身',
      mobileLabel: '瘦身',
      icon: <Scissors className="h-[15px] w-[15px] shrink-0" />,
    },
  ];

  return (
    <div className="min-h-screen w-full bg-[#F5F5F7] text-[#1D1D1F] flex flex-col md:flex-row">
      {/* 桌面端 216px macOS 系统设置风侧栏 */}
      <aside
        className="hidden md:flex md:w-[216px] md:shrink-0 md:flex-col md:fixed md:inset-y-0 md:left-0 backdrop-blur-xl"
        style={{
          backgroundColor: 'rgba(236, 236, 238, 0.85)',
          borderRight: '1px solid rgba(0, 0, 0, 0.08)',
        }}
      >
        <div className="px-4 pt-5 pb-3 flex items-center gap-2">
          <div className="h-6 w-6 rounded-[6px] bg-[#1D1D1F] text-white flex items-center justify-center shrink-0">
            <Shield className="h-3.5 w-3.5" />
          </div>
          <span className="text-[14px] font-semibold tracking-tight text-[#1D1D1F]">
            SkillGuard
          </span>
        </div>

        <nav className="flex-1 px-2.5 py-2 space-y-0.5" aria-label="主导航">
          {navItems.map((item) => {
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                className={`w-full h-[32px] flex items-center justify-between gap-2 rounded-[7px] px-2.5 text-[13px] transition-colors ${
                  active
                    ? 'bg-[#0071E3] text-white font-medium'
                    : 'text-[#1D1D1F] hover:bg-black/[0.045]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className={active ? 'text-white' : 'text-[#6E6E73]'}>{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined ? (
                  <span
                    className={`font-mono tabular-nums text-[11px] px-1.5 py-[1px] rounded-full shrink-0 ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-black/[0.06] text-[#6E6E73]'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* 侧栏底部：仅放 1 个极简状态圆点切换 在线 / 演示 */}
        <div className="px-3.5 py-3 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={onToggleConnectionMode}
            className="inline-flex items-center gap-2 rounded-[6px] px-2 py-1 text-[12px] text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.045] transition-colors"
          >
            <StatusDot color={usingMock ? 'orange' : 'green'} size={7} />
            <span>{usingMock ? '演示' : '在线'}</span>
          </button>
        </div>
      </aside>

      {/* 移动端顶部紧致 Segmented 导航（无侧栏、零横向溢出） */}
      <header
        className="md:hidden sticky top-0 z-30 backdrop-blur-xl px-3.5 pt-2.5 pb-2"
        style={{
          backgroundColor: 'rgba(245, 245, 247, 0.92)',
          borderBottom: '1px solid rgba(0, 0, 0, 0.07)',
        }}
      >
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <div className="h-5 w-5 rounded-[5px] bg-[#1D1D1F] text-white flex items-center justify-center shrink-0">
              <Shield className="h-3 w-3" />
            </div>
            <span className="text-[14px] font-semibold tracking-tight text-[#1D1D1F]">
              SkillGuard
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleConnectionMode}
            className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] px-2.5 py-0.5 text-[11px] text-[#6E6E73]"
          >
            <StatusDot color={usingMock ? 'orange' : 'green'} size={6} />
            <span>{usingMock ? '演示' : '在线'}</span>
          </button>
        </div>

        <nav
          className="flex items-center rounded-[8px] bg-[#E3E3E8]/85 p-[2px] overflow-x-auto no-scrollbar"
          aria-label="移动导航"
        >
          {navItems.map((item) => {
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 rounded-[6px] py-1.5 px-1.5 text-[12px] leading-none transition-all whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#1D1D1F] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                    : 'text-[#6E6E73]'
                }`}
              >
                <span>{item.mobileLabel}</span>
                {item.badge !== undefined ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#FF3B30] shrink-0" />
                ) : null}
              </button>
            );
          })}
        </nav>
      </header>

      {/* 主内容区（最大宽度 880px 居中） */}
      <main className="flex-1 md:pl-[216px] min-w-0">
        <div className="mx-auto w-full max-w-[880px] px-3.5 py-4 md:px-8 md:py-7">
          {children}
        </div>
      </main>
    </div>
  );
}
