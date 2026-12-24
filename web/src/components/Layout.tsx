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
      icon: <Shield className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'quarantine',
      label: '隔离区',
      icon: <Lock className="h-[15px] w-[15px] shrink-0" />,
      badge: quarantinePending > 0 ? quarantinePending : undefined,
    },
    {
      key: 'audit',
      label: '哨兵与账本',
      icon: <FileText className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'canary',
      label: '模型探针',
      icon: <Activity className="h-[15px] w-[15px] shrink-0" />,
    },
    {
      key: 'distill',
      label: '规则瘦身',
      icon: <Scissors className="h-[15px] w-[15px] shrink-0" />,
    },
  ];

  const statusLabel = usingMock ? '演示' : '在线';

  return (
    <div className="min-h-screen w-full bg-[#F5F5F7] text-[#1D1D1F] flex items-center justify-center p-0 min-[940px]:p-5">
      <div className="w-full h-screen min-[940px]:h-[calc(100vh-40px)] min-[940px]:max-h-[820px] min-[940px]:max-w-[920px] flex overflow-hidden bg-[#F5F5F7] min-[940px]:rounded-[14px] min-[940px]:border min-[940px]:border-black/[0.09] min-[940px]:shadow-[0_14px_40px_rgba(0,0,0,0.07),0_1px_3px_rgba(0,0,0,0.04)]">
        {/* 桌面便携侧栏：宽屏 180px，半屏/嵌窗（≤880px）自动收窄为 56px 纯图标条 */}
        <aside
          className="w-[56px] min-[881px]:w-[180px] shrink-0 flex flex-col backdrop-blur-xl transition-[width] duration-150 select-none"
          style={{
            backgroundColor: 'rgba(236, 236, 238, 0.88)',
            borderRight: '1px solid rgba(0, 0, 0, 0.08)',
          }}
        >
          <div className="px-0 min-[881px]:px-3.5 pt-4 pb-3 flex items-center justify-center min-[881px]:justify-start gap-2">
            <div
              className="h-6 w-6 rounded-[6px] bg-[#1D1D1F] text-white flex items-center justify-center shrink-0"
              title="SkillGuard"
            >
              <Shield className="h-3.5 w-3.5" />
            </div>
            <span className="hidden min-[881px]:inline text-[14px] font-semibold tracking-tight text-[#1D1D1F] truncate">
              SkillGuard
            </span>
          </div>

          <nav className="flex-1 px-2 py-1.5 space-y-1 min-[881px]:space-y-0.5" aria-label="主导航">
            {navItems.map((item) => {
              const active = activeView === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectView(item.key)}
                  className={`relative w-full h-[36px] min-[881px]:h-[32px] flex items-center justify-center min-[881px]:justify-between gap-2 rounded-[7px] px-0 min-[881px]:px-2.5 text-[13px] transition-colors ${
                    active
                      ? 'bg-[#0071E3] text-white font-medium shadow-[0_1px_2px_rgba(0,113,227,0.28)]'
                      : 'text-[#1D1D1F] hover:bg-black/[0.045]'
                  }`}
                >
                  <span className="flex items-center justify-center min-[881px]:justify-start gap-2 min-w-0">
                    <span className={active ? 'text-white' : 'text-[#6E6E73]'}>{item.icon}</span>
                    <span className="hidden min-[881px]:inline truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined ? (
                    <>
                      <span
                        className={`hidden min-[881px]:inline font-mono tabular-nums text-[11px] px-1.5 py-[1px] rounded-full shrink-0 ${
                          active
                            ? 'bg-white/22 text-white'
                            : 'bg-black/[0.07] text-[#6E6E73]'
                        }`}
                      >
                        {item.badge}
                      </span>
                      <span
                        className={`min-[881px]:hidden absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                          active ? 'bg-white' : 'bg-[#FF3B30]'
                        }`}
                      />
                    </>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* 侧栏底部极简连接状态切换 */}
          <div className="px-2 min-[881px]:px-3 py-3 border-t border-black/[0.06] flex justify-center min-[881px]:justify-start">
            <button
              type="button"
              onClick={onToggleConnectionMode}
              title={`当前：${statusLabel}`}
              aria-label={`当前：${statusLabel}，点击切换`}
              className="inline-flex items-center justify-center gap-2 rounded-[6px] h-[28px] w-[36px] min-[881px]:w-auto min-[881px]:px-2 text-[12px] text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-black/[0.045] transition-colors"
            >
              <StatusDot color={usingMock ? 'orange' : 'green'} size={7} />
              <span className="hidden min-[881px]:inline">{statusLabel}</span>
            </button>
          </div>
        </aside>

        {/* 右侧主内容区（独立滚动，sticky 底栏可精准对齐） */}
        <main className="flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden flex flex-col">
          <div className="flex-1 w-full px-5 py-5 min-[881px]:px-6 min-[881px]:py-6 flex flex-col">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
