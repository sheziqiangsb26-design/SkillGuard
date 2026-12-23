import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { z } from 'zod';
import { canarySchema } from '../core/api-contract.ts';
import { loadConfig } from '../core/config.ts';
import { getPaths } from '../core/paths.ts';
import { locked, readOptional } from '../core/storage.ts';
import type { CanaryRunResult } from '../core/types.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { canaryProbes } from './probes.ts';

interface Completion {
  text: string;
  ttftMs: number;
  outputMs: number;
  completionTokens: number;
}

export interface CanaryOptions {
  modelLabel?: string;
  apiUrl?: string;
  apiKey?: string;
  fetch?: typeof fetch;
  client?: (prompt: string, model: string) => Promise<Completion>;
}

const chunkSchema = z.object({
  choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }) })).optional(),
  usage: z.object({ completion_tokens: z.int().nonnegative() }).nullish(),
  error: z.unknown().optional(),
});

async function streamCompletion(response: Response, started: number): Promise<Completion> {
  if (!response.ok) throw new Error('模型端点请求失败，HTTP ' + response.status);
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('模型端点需要支持流式 Chat Completions 才能测量首字延迟。');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', buffer = '', bytes = 0, done = false;
  let first: number | undefined, last: number | undefined, tokens: number | undefined;
  function processEvent(event: string) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { done = true; return; }
    const chunk = chunkSchema.parse(JSON.parse(data));
    if (chunk.error) throw new Error('模型端点报告流式请求失败。');
    tokens = chunk.usage?.completion_tokens ?? tokens;
    const content = chunk.choices?.[0]?.delta.content;
    if (content) {
      last = performance.now();
      first ??= last;
      text += content;
    }
  }
  try {
    while (!done) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > 256 * 1024) throw new Error('模型端点返回的数据超出探针限制。');
      buffer += decoder.decode(part.value, { stream: true });
      let separator: RegExpExecArray | null;
      while (!done && (separator = /\r?\n\r?\n/.exec(buffer))) {
        processEvent(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
      }
    }
    if (!done) processEvent(buffer + decoder.decode());
    if (!done) throw new Error('模型端点提前结束流式响应。');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return {
    text, ttftMs: (first ?? performance.now()) - started,
    outputMs: first === undefined || last === undefined ? 0 : last - first,
    completionTokens: tokens ?? estimateTokens(text),
  };
}

function makeClient(options: CanaryOptions) {
  const base = options.apiUrl ?? process.env.SKILLGUARD_API_URL ?? loadConfig().apiUrl ?? process.env.OPENAI_BASE_URL;
  const apiKey = options.apiKey ?? process.env.SKILLGUARD_API_KEY ?? process.env.OPENAI_API_KEY;
  if (!base) throw new Error('请配置 SkillGuard apiUrl 或 SKILLGUARD_API_URL。');
  const endpoint = new URL(base);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('模型端点需要使用无内嵌凭据的 HTTP(S) 地址。');
  }
  if (apiKey && endpoint.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
    throw new Error('携带 API 密钥的远程模型端点需要使用 HTTPS。');
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');
  if (!endpoint.pathname.endsWith('/chat/completions')) endpoint.pathname += '/chat/completions';
  const send = options.fetch ?? globalThis.fetch;
  return async (prompt: string, model: string) => {
    const started = performance.now();
    const response = await send(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
      body: JSON.stringify({
        model, messages: [{ role: 'user', content: prompt }], temperature: 0,
        max_tokens: 128, stream: true, stream_options: { include_usage: true },
      }),
    });
    return streamCompletion(response, started);
  };
}

function readHistory(path: string): CanaryRunResult[] {
  const bytes = readOptional(path);
  if (!bytes) return [];
  const text = bytes.toString('utf8');
  if (text && !text.endsWith('\n')) throw new Error('金丝雀历史存在不完整记录。');
  return text.split('\n').slice(0, -1).map(line => canarySchema.parse(JSON.parse(line)));
}

export function loadCanaryHistory(): CanaryRunResult[] {
  const path = getPaths().canaryHistory;
  return locked(path, () => readHistory(path));
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

function statusFor(score: number, ttft: number, speed: number, baseline: CanaryRunResult[]) {
  const scoreDrop = baseline.length ? median(baseline.map(run => run.totalScore)) - score : 0;
  if (score <= 50 || scoreDrop >= 30) return 'suspected_downgrade';
  if (score < 83 || scoreDrop >= 15) return 'drift';
  if (baseline.length) {
    const typicalTtft = median(baseline.map(run => run.avgTtftMs));
    const typicalSpeed = median(baseline.map(run => run.tokensPerSec));
    if (ttft > Math.max(typicalTtft * 2, typicalTtft + 250) ||
      (speed > 0 && typicalSpeed > 0 && speed < typicalSpeed / 2)) return 'drift';
  }
  return 'normal';
}

export async function runCanary(options: CanaryOptions = {}): Promise<CanaryRunResult> {
  const modelLabel = options.modelLabel ?? process.env.SKILLGUARD_MODEL ?? process.env.OPENAI_MODEL;
  if (!modelLabel?.trim()) throw new Error('请指定模型名称或设置 SKILLGUARD_MODEL。');
  const client = options.client ?? makeClient(options);
  const path = getPaths().canaryHistory;
  const probeDetails: CanaryRunResult['probeDetails'] = [];
  let outputMs = 0, completionTokens = 0;
  for (const probe of canaryProbes) {
    const reply = await client(probe.prompt, modelLabel);
    const passed = probe.grade(reply.text);
    probeDetails.push({
      probeId: probe.id, name: probe.name, passed, score: passed ? 1 : 0,
      ttftMs: reply.ttftMs, reason: passed ? '符合题目要求。' : '答案或格式与预期不符。',
    });
    if (reply.outputMs > 0) {
      outputMs += reply.outputMs;
      completionTokens += reply.completionTokens;
    }
  }
  const totalScore = Math.round(100 * probeDetails.filter(probe => probe.passed).length / probeDetails.length);
  const avgTtftMs = Math.round(probeDetails.reduce((sum, probe) => sum + probe.ttftMs, 0) / probeDetails.length);
  const tokensPerSec = outputMs ? Math.round(completionTokens * 1000 / outputMs) : 0;
  return locked(path, () => {
    const baseline = readHistory(path).filter(run => run.modelLabel === modelLabel && run.status === 'normal').slice(-5);
    const status = statusFor(totalScore, avgTtftMs, tokensPerSec, baseline);
    const summaries = {
      normal: '本次探针表现正常。',
      drift: '本次答题或响应表现有波动，可手动复测。',
      suspected_downgrade: '本次探针答错多道题，当前模型能力可能下降。',
    };
    const result = canarySchema.parse({
      runId: randomUUID(), timestamp: new Date().toISOString(), modelLabel, status, totalScore,
      avgTtftMs, tokensPerSec, summary: summaries[status], probeDetails,
    });
    appendFileSync(path, JSON.stringify(result) + '\n', { mode: 0o600, flush: true });
    return result;
  });
}
