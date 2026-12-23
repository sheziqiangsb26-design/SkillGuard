import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { z } from 'zod';
import { canarySchema } from '../core/api-contract.ts';
import { canaryLabel, loadConfig } from '../core/config.ts';
import { getPaths } from '../core/paths.ts';
import { locked, readOptional } from '../core/storage.ts';
import type { CanaryRunResult } from '../core/types.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { generateCanaryProbes, type CanaryProbe } from './probes.ts';

interface Completion {
  text: string;
  ttftMs: number;
  outputMs: number;
  completionTokens: number;
}

export interface CanaryOptions {
  modelLabel?: string;
  profile?: string;
  provider?: 'openai' | 'gemini';
  seed?: number | string;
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

const geminiChunk = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() }).optional(),
    finishReason: z.string().optional(),
  })).optional(),
  usageMetadata: z.object({ candidatesTokenCount: z.int().nonnegative().optional() }).optional(),
  error: z.unknown().optional(),
});

async function streamCompletion(response: Response, started: number, native: boolean): Promise<Completion> {
  if (!response.ok) throw new Error('模型端点请求失败，HTTP ' + response.status);
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('模型端点需要支持 SSE 流式响应 才能测量首字延迟。');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', buffer = '', bytes = 0, done = false;
  let finished = false;
  let first: number | undefined, last: number | undefined, tokens: number | undefined;
  function processEvent(event: string) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { done = true; return; }
    const parsed = JSON.parse(data);
    let content: string | null | undefined;
    if (parsed.error) throw new Error('模型端点报告流式请求失败。');
    if (native) {
      const chunk = geminiChunk.parse(parsed);
      const candidate = chunk.candidates?.[0];
      tokens = chunk.usageMetadata?.candidatesTokenCount ?? tokens;
      content = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
      finished ||= !!candidate?.finishReason;
    } else {
      const chunk = chunkSchema.parse(parsed);
      tokens = chunk.usage?.completion_tokens ?? tokens;
      content = chunk.choices?.[0]?.delta.content;
    }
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
    if (!done && !finished) throw new Error('模型端点提前结束流式响应。');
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

function makeClient(options: CanaryOptions, model: string) {
  const gemini = options.provider === 'gemini';
  const base = options.apiUrl ?? process.env.SKILLGUARD_API_URL ?? loadConfig().apiUrl ??
    (gemini ? 'https://generativelanguage.googleapis.com/v1beta' : process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1');
  const apiKey = options.apiKey ?? process.env.SKILLGUARD_API_KEY ??
    (gemini ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY);
  const endpoint = new URL(base);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('模型端点需要使用无内嵌凭据的 HTTP(S) 地址。');
  }
  if (apiKey && endpoint.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
    throw new Error('携带 API 密钥的远程模型端点需要使用 HTTPS。');
  }
  const root = endpoint.pathname.replace(/\/+$/, '');
  const native = gemini && !/\/(?:chat\/completions|openai)$/i.test(root);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (native) {
    const name = model.replace(/^models\//, '');
    if (!/^[\w-][\w.-]*$/.test(name)) throw new Error('Gemini 模型名称无效。');
    endpoint.pathname = (root.replace(/\/models(?:\/[^/]+:streamGenerateContent)?$/, '') || '/v1beta') +
      '/models/' + name + ':streamGenerateContent';
    endpoint.searchParams.set('alt', 'sse');
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else {
    endpoint.pathname = root.endsWith('/chat/completions') ? root : root + '/chat/completions';
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  }
  const send = options.fetch ?? globalThis.fetch;
  return async (prompt: string) => {
    const body = native ? {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 128 },
    } : {
      model, messages: [{ role: 'user', content: prompt }],
      ...(/^(?:gpt-5|o[134])/.test(model) ? { max_completion_tokens: 128 } : { temperature: 0, max_tokens: 128 }),
      stream: true, stream_options: { include_usage: true },
    };
    const started = performance.now();
    const response = await send(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000), headers, body: JSON.stringify(body),
    });
    return streamCompletion(response, started, native);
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

export function gradeProbe(probe: CanaryProbe, answer: string, ttftMs = 0) {
  const passed = probe.grade(answer);
  return {
    probeId: probe.id, name: probe.name, passed, score: passed ? 1 : 0,
    ttftMs, reason: passed ? '符合题目要求。' : '答案或格式与预期不符。',
  };
}

export async function runCanary(options: CanaryOptions = {}): Promise<CanaryRunResult> {
  if (options.profile !== undefined) {
    const profile = loadConfig().canaryProfiles?.find(item => item.name === options.profile);
    if (!profile) throw new Error('未找到指定的金丝雀配置。');
    const apiKey = process.env[profile.apiKeyEnv];
    if (!apiKey) throw new Error('请先配置金丝雀所需的密钥环境变量。');
    options = { ...options, modelLabel: profile.model, provider: profile.provider, apiUrl: profile.apiUrl, apiKey };
  }
  const modelLabel = canaryLabel.parse(options.modelLabel ?? process.env.SKILLGUARD_MODEL ?? process.env.OPENAI_MODEL);
  const client = options.client ?? makeClient({
    ...options, provider: options.provider ?? (/^(?:models\/)?gemini-/i.test(modelLabel) ? 'gemini' : 'openai'),
  }, modelLabel);
  const probeDetails: CanaryRunResult['probeDetails'] = [];
  let outputMs = 0, completionTokens = 0;
  for (const probe of generateCanaryProbes(options.seed)) {
    const reply = await client(probe.prompt, modelLabel);
    probeDetails.push(gradeProbe(probe, reply.text, reply.ttftMs));
    if (reply.outputMs > 0) {
      outputMs += reply.outputMs;
      completionTokens += reply.completionTokens;
    }
  }
  const tokensPerSec = outputMs ? Math.round(completionTokens * 1000 / outputMs) : 0;
  return recordCanary({ modelLabel, mode: 'api', profileName: options.profile, probeDetails, tokensPerSec });
}

export function recordCanary(input: Pick<CanaryRunResult, 'modelLabel' | 'mode' | 'assistedFlag' | 'profileName' | 'probeDetails' | 'tokensPerSec'>): CanaryRunResult {
  const { modelLabel, mode, assistedFlag, profileName, probeDetails, tokensPerSec } = input;
  const path = getPaths().canaryHistory;
  const totalScore = Math.round(100 * probeDetails.filter(probe => probe.passed).length / probeDetails.length);
  const avgTtftMs = Math.round(probeDetails.reduce((sum, probe) => sum + probe.ttftMs, 0) / probeDetails.length);
  return locked(path, () => {
    const baseline = readHistory(path).filter(run => run.modelLabel === modelLabel &&
      (run.mode ?? 'api') === mode && run.profileName === profileName && !run.assistedFlag && run.status === 'normal').slice(-5);
    const status = statusFor(totalScore, avgTtftMs, tokensPerSec, baseline);
    const summaries = {
      normal: '本次探针表现正常。',
      drift: '本次答题或响应表现有波动，可手动复测。',
      suspected_downgrade: '本次探针答错多道题，当前模型能力可能下降。',
    };
    const result = canarySchema.parse({
      runId: randomUUID(), timestamp: new Date().toISOString(), modelLabel, status, totalScore,
      avgTtftMs, tokensPerSec, mode, ...(profileName ? { profileName } : {}),
      ...(mode === 'session_blind' ? { assistedFlag } : {}),
      summary: summaries[status] + (mode === 'session_blind' ?
        (assistedFlag ? '检测到外部辅助，成绩仅供参考。' : '') + '会话盲测不测裸 TTFT 或生成速度。' : ''),
      probeDetails,
    });
    appendFileSync(path, JSON.stringify(result) + '\n', { mode: 0o600, flush: true });
    return result;
  });
}
