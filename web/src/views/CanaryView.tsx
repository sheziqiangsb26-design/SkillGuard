import { useState } from 'react';
import { Activity, Info, Play } from 'lucide-react';
import { CanaryStatusBadge, ScoreBar } from '../components/StatusBadge';
import { EmptyState } from '../components/Primitives';
import type { CanaryRunResult } from '../types';

export function CanaryView({
  history,
  running,
  onRun,
}: {
  history: CanaryRunResult[];
  running: boolean;
  onRun: (modelLabel?: string) => Promise<void>;
}) {
  const [modelLabel, setModelLabel] = useState('');
  const latest = history[0] ?? null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">模型智商金丝雀探针</h1>
        <p className="mt-1 text-sm text-muted">
          用 6 道固定基准题快速检测当前模型是否出现暗中降智、延迟骤增或指令遵循退化。
        </p>
      </div>

      {/* 顶部醒目省 Token 声明 */}
      <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 flex items-start gap-2.5 text-sm text-[#1E40AF]">
        <Info className="h-4 w-4 mt-0.5 shrink-0" />
        <p className="leading-relaxed">
          <strong>按需手动运行，单次约 3K–5K Token，绝不后台偷跑。</strong>
          未点击运行按钮前，金丝雀探针消耗严格为 0 Token。
        </p>
      </div>

      {/* 触发栏 */}
      <div className="sg-surface p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <input
          type="text"
          value={modelLabel}
          onChange={(e) => setModelLabel(e.target.value)}
          placeholder="可选：模型标签（默认使用宿主当前配置）"
          className="flex-1 min-w-0 rounded-lg border border-borderline bg-white px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:border-ink"
        />
        <button
          type="button"
          className="sg-btn-primary shrink-0"
          disabled={running}
          onClick={() => onRun(modelLabel.trim() || undefined)}
        >
          <Play className={`h-4 w-4 ${running ? 'animate-pulse' : ''}`} />
          {running ? '正在执行 6 题探测...' : '手动运行金丝雀探针'}
        </button>
      </div>

      {!latest ? (
        <EmptyState
          icon={<Activity className="h-5 w-5" />}
          title="尚未运行过金丝雀探针"
          description="点击上方「手动运行金丝雀探针」建立第一条模型质量基线，后续可随时一键对照是否波动。"
        />
      ) : (
        <>
          {/* 最新结果概览 */}
          <section className="sg-card p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <CanaryStatusBadge status={latest.status} size="lg" />
                  <span className="text-xs font-mono text-muted">{latest.modelLabel}</span>
                </div>
                <p className="mt-2 text-sm text-ink leading-relaxed">{latest.summary}</p>
              </div>
              <div className="flex gap-5 shrink-0">
                <div>
                  <div className="text-[11px] text-muted">综合得分</div>
                  <div className="text-2xl font-semibold font-mono text-ink">{latest.totalScore}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">首字 TTFT</div>
                  <div className="text-lg font-semibold font-mono text-ink">{Math.round(latest.avgTtftMs)}ms</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted">吞吐速度</div>
                  <div className="text-lg font-semibold font-mono text-ink">{latest.tokensPerSec.toFixed(1)}/s</div>
                </div>
              </div>
            </div>

            {/* 6 题得分条 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-4 border-t border-borderline">
              {latest.probeDetails.map((probe) => (
                <div key={probe.probeId} className="rounded-lg bg-surface border border-borderline p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-ink">
                      <span className="font-mono text-muted mr-1.5">{probe.probeId}</span>
                      {probe.name}
                    </span>
                    <span
                      className={`font-medium shrink-0 ${
                        probe.passed ? 'text-[#065F46]' : 'text-[#991B1B]'
                      }`}
                    >
                      {probe.passed ? '通过' : '失分'}
                    </span>
                  </div>
                  <ScoreBar label={`TTFT ${Math.round(probe.ttftMs)}ms`} value={probe.score} />
                  <p className="text-xs text-muted leading-relaxed">{probe.reason}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 历史基线对照表 */}
          <section className="space-y-2.5">
            <h2 className="text-sm font-semibold text-ink">历史基线对照（{history.length}）</h2>
            <div className="sg-card overflow-hidden">
              <div className="divide-y divide-borderline">
                {history.map((item) => (
                  <div
                    key={item.runId}
                    className="px-4 py-3 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:items-center text-xs"
                  >
                    <div className="sm:col-span-3 font-mono text-muted truncate">
                      {new Date(item.timestamp).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </div>
                    <div className="sm:col-span-3 font-mono text-ink truncate">{item.modelLabel}</div>
                    <div className="sm:col-span-2">
                      <CanaryStatusBadge status={item.status} size="sm" />
                    </div>
                    <div className="sm:col-span-4 flex flex-wrap sm:justify-end gap-x-4 gap-y-1 font-mono text-ink">
                      <span>分 {item.totalScore}</span>
                      <span>TTFT {Math.round(item.avgTtftMs)}ms</span>
                      <span>{item.tokensPerSec.toFixed(1)} tok/s</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
