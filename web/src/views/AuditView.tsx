import { useState } from 'react';
import {
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { EmptyState } from '../components/Primitives';
import type { AuditEntry, AuditResponse, Whitelist } from '../types';

type AuditFilter = 'blocked' | 'silent' | 'all';

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AuditView({
  audit,
  whitelist,
  onAddPattern,
  onRemovePattern,
}: {
  audit: AuditResponse | null;
  whitelist: Whitelist;
  onAddPattern: (pattern: string) => Promise<void>;
  onRemovePattern: (pattern: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [newPattern, setNewPattern] = useState('');
  const [busyPattern, setBusyPattern] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const entries = audit?.entries ?? [];
  const filtered: AuditEntry[] = entries.filter((entry) => {
    if (filter === 'blocked') return entry.decision === 'block';
    if (filter === 'silent') return entry.silentFlag;
    return true;
  });

  const blockedCount = entries.filter((e) => e.decision === 'block').length;
  const silentCount = entries.filter((e) => e.silentFlag).length;

  const handleQuickWhitelist = async (command: string) => {
    const clean = command.split('#')[0]?.trim() || command.trim();
    if (!clean) return;
    setBusyPattern(clean);
    setFeedback(null);
    try {
      await onAddPattern(clean);
      setFeedback(`已将「${clean}」加入个人白名单。`);
    } finally {
      setBusyPattern(null);
    }
  };

  const handleManualAdd = async () => {
    const clean = newPattern.trim();
    if (!clean) return;
    setBusyPattern(clean);
    setFeedback(null);
    try {
      await onAddPattern(clean);
      setNewPattern('');
      setFeedback(`已新增白名单规则「${clean}」。`);
    } finally {
      setBusyPattern(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">后台抽查与防篡改账本</h1>
        <p className="mt-1 text-sm text-muted">
          所有拦截与敏感调用均按 SHA-256 哈希链只追加记录，防止静默删改与掩盖痕迹。
        </p>
      </div>

      {/* 醒目哈希链完整性徽章 */}
      <div
        className={`rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
          audit?.intact === false
            ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
            : 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
        }`}
      >
        <div className="flex items-center gap-2.5">
          {audit?.intact === false ? (
            <ShieldAlert className="h-5 w-5 shrink-0" />
          ) : (
            <ShieldCheck className="h-5 w-5 shrink-0" />
          )}
          <div>
            <div className="text-sm font-semibold">
              {audit?.intact === false ? '🔴 检测到日志篡改' : '链完整未篡改'}
            </div>
            <div className="text-xs opacity-90">
              {audit?.intact === false
                ? `哈希链在第 #${audit.tamperedAtSeq ?? '?'} 条记录处校验断裂，请立即排查本机变更。`
                : `已校验全部 ${entries.length} 条记录，prevHash 与 entryHash 首尾咬合一致。`}
            </div>
          </div>
        </div>
        <span className="text-xs font-mono opacity-80 shrink-0">
          异常抽查：{audit?.anomalies.length ?? silentCount} 条
        </span>
      </div>

      {feedback ? (
        <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2 text-sm text-[#1E40AF]">
          {feedback}
        </div>
      ) : null}

      {/* 一键切换筛选 */}
      <div className="flex flex-wrap gap-1.5">
        {([
          ['blocked', `被拦红线 (${blockedCount})`],
          ['silent', `后台隐匿异常 (${silentCount})`],
          ['all', `全部记录 (${entries.length})`],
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

      {/* 账本记录列表 */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="当前分类下暂无记录"
          description="切换至「全部记录」查看完整的只追加哈希链审计日志。"
        />
      ) : (
        <div className="sg-card divide-y divide-borderline">
          {filtered.map((entry) => {
            const cleanCmd = entry.commandOrTarget.split('#')[0]?.trim() || entry.commandOrTarget.trim();
            const alreadyWhitelisted = whitelist.patterns.includes(cleanCmd);
            return (
              <div key={entry.seq} className="p-4 min-w-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-ink">#{entry.seq}</span>
                    <span className="text-muted font-mono">{formatTime(entry.timestamp)}</span>
                    <span className="rounded bg-surface border border-borderline px-1.5 py-0.5 font-mono text-ink">
                      {entry.sourceAgent}
                    </span>
                    <span className="font-mono text-muted">{entry.toolName}</span>
                    {entry.decision === 'block' ? (
                      <span className="rounded-full bg-[#FEF2F2] text-[#991B1B] px-2 py-0.5 font-medium">
                        已拦截
                      </span>
                    ) : (
                      <span className="rounded-full bg-[#ECFDF5] text-[#065F46] px-2 py-0.5 font-medium">
                        放行
                      </span>
                    )}
                    {entry.silentFlag ? (
                      <span className="rounded-full bg-[#FFFBEB] text-[#92400E] px-2 py-0.5 font-medium">
                        隐匿异常
                      </span>
                    ) : null}
                  </div>
                  {entry.decision === 'block' ? (
                    <button
                      type="button"
                      className="sg-btn-secondary !py-1 !px-2.5 !text-xs"
                      disabled={alreadyWhitelisted || busyPattern === cleanCmd}
                      onClick={() => handleQuickWhitelist(entry.commandOrTarget)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {alreadyWhitelisted ? '已在白名单' : '加入个人白名单'}
                    </button>
                  ) : null}
                </div>

                <pre className="rounded bg-surface border border-borderline px-3 py-2 text-xs font-mono text-ink whitespace-pre-wrap break-all">
                  {entry.commandOrTarget}
                </pre>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-muted">
                  {entry.matchedRuleIds.length > 0 ? (
                    <span>命中：{entry.matchedRuleIds.join(', ')}</span>
                  ) : null}
                  <span className="break-all">prev: {entry.prevHash.slice(0, 12)}…</span>
                  <span className="break-all">hash: {entry.entryHash.slice(0, 12)}…</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 个人白名单管理 */}
      <section className="sg-surface p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">个人白名单（防止常用命令误报）</h2>
          <p className="text-xs text-muted mt-0.5">命中白名单的本地命令与目录将在后续扫描与拦截中跳过告警。</p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            placeholder="输入要放行的命令特征，例如 npm run lint"
            className="flex-1 min-w-0 rounded-lg border border-borderline bg-white px-3 py-1.5 text-sm text-ink placeholder:text-muted focus:outline-none focus:border-ink"
          />
          <button
            type="button"
            className="sg-btn-primary shrink-0"
            disabled={!newPattern.trim() || Boolean(busyPattern)}
            onClick={handleManualAdd}
          >
            <Plus className="h-4 w-4" />
            添加白名单
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {whitelist.patterns.length === 0 ? (
            <span className="text-xs text-muted">暂无命令白名单。</span>
          ) : (
            whitelist.patterns.map((pattern) => (
              <span
                key={pattern}
                className="inline-flex items-center gap-1.5 rounded-full bg-white border border-borderline px-3 py-1 text-xs font-mono text-ink"
              >
                <span className="break-all">{pattern}</span>
                <button
                  type="button"
                  onClick={() => onRemovePattern(pattern)}
                  className="text-muted hover:text-[#991B1B]"
                  aria-label={`移除白名单 ${pattern}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))
          )}
        </div>

        {whitelist.paths.length > 0 ? (
          <div className="pt-2 border-t border-borderline text-xs text-muted">
            受信任路径：
            <span className="font-mono ml-1 break-all">{whitelist.paths.join(' · ')}</span>
          </div>
        ) : null}
      </section>
    </div>
  );
}
