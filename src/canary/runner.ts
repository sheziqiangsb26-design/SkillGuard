import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { z } from 'zod';
import { canarySchema } from '../core/api-contract.ts';
import { canaryLabel, loadConfig } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths } from '../core/paths.ts';
import { locked, readOptional } from '../core/storage.ts';
import type { CanaryRunResult } from '../core/types.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { behaviorDrift, behaviorFingerprint, fingerprintPrompts } from './fingerprint.ts';
import { canarySuiteVersion, generateCanaryProbes, type CanaryProbe } from './probes.ts';

interface Completion {
  text: string;
  ttftMs: number;
  outputMs: number;
  completionTokens: number;
  totalTokens?: number;
  responseModel?: string;
  systemFingerprint?: string;
  responseModelChanged?: boolean;
  fingerprintChanged?: boolean;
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
  choices: z.array(z.object({ delta: z.object({ content: z.string().nullish() }).optional(),
    finish_reason: z.string().nullish() })).optional(),
  usage: z.object({ completion_tokens: z.int().nonnegative(), total_tokens: z.int().nonnegative().optional(),
    completion_tokens_details: z.object({ reasoning_tokens: z.int().nonnegative().nullish() }).nullish() }).nullish(),
  model: z.string().nullish(), system_fingerprint: z.string().nullish(),
  error: z.unknown().optional(),
});

const geminiChunk = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() }).optional(),
    finishReason: z.string().optional(),
  })).optional(),
  usageMetadata: z.object({ candidatesTokenCount: z.int().nonnegative().optional(),
    totalTokenCount: z.int().nonnegative().optional() }).optional(),
  modelVersion: z.string().nullish(),
  error: z.unknown().optional(),
});

function metadata(value: string | null | undefined) {
  if (value && /^[a-z\d][a-z\d_.:/-]{0,159}$/i.test(value) && canaryLabel.safeParse(value).success) return value;
}

async function streamCompletion(response: Response, started: number, native: boolean): Promise<Completion> {
  if (!response.ok) throw new LocalError('模型端点请求失败，HTTP ' + response.status);
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new LocalError('模型端点需要支持 SSE 流式响应才能测量首字延迟。');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '', buffer = '', bytes = 0, done = false;
  let finished = false;
  let first: number | undefined, last: number | undefined, tokens: number | undefined, totalTokens: number | undefined;
  let responseModel: string | undefined, systemFingerprint: string | undefined;
  let responseModelChanged = false, fingerprintChanged = false;
  function processEvent(event: string) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { done = true; return; }
    const parsed = JSON.parse(data);
    let content: string | null | undefined;
    let model: string | undefined, fingerprint: string | undefined;
    if (parsed?.error) throw new LocalError('模型端点报告流式请求失败。');
    if (native) {
      const chunk = geminiChunk.parse(parsed);
      const candidate = chunk.candidates?.[0];
      tokens = chunk.usageMetadata?.candidatesTokenCount ?? tokens;
      totalTokens = chunk.usageMetadata?.totalTokenCount ?? totalTokens;
      model = metadata(chunk.modelVersion);
      content = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('');
      finished ||= !!candidate?.finishReason;
    } else {
      const chunk = chunkSchema.parse(parsed);
      if (chunk.usage) tokens = Math.max(0, chunk.usage.completion_tokens - (chunk.usage.completion_tokens_details?.reasoning_tokens ?? 0));
      totalTokens = chunk.usage?.total_tokens ?? totalTokens;
      model = metadata(chunk.model);
      fingerprint = metadata(chunk.system_fingerprint);
      content = chunk.choices?.[0]?.delta?.content;
      finished ||= !!chunk.choices?.[0]?.finish_reason;
    }
    responseModelChanged ||= model !== undefined && responseModel !== undefined && responseModel !== model;
    fingerprintChanged ||= fingerprint !== undefined && systemFingerprint !== undefined && systemFingerprint !== fingerprint;
    responseModel ??= model;
    systemFingerprint ??= fingerprint;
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
      if (bytes > 256 * 1024) throw new LocalError('模型端点返回的数据超出探针限制。');
      buffer += decoder.decode(part.value, { stream: true });
      let separator: RegExpExecArray | null;
      while (!done && (separator = /\r?\n\r?\n/.exec(buffer))) {
        processEvent(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
      }
    }
    if (!done) processEvent(buffer + decoder.decode());
    if (!done && !finished) throw new LocalError('模型端点提前结束流式响应。');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return {
    text, ttftMs: first === undefined ? 0 : first - started,
    outputMs: first === undefined || last === undefined ? 0 : last - first,
    completionTokens: tokens ?? estimateTokens(text), totalTokens, responseModel, systemFingerprint,
    responseModelChanged, fingerprintChanged,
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
    throw new LocalError('模型端点需要使用无内嵌凭据的 HTTP(S) 地址。');
  }
  if (apiKey && endpoint.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
    throw new LocalError('携带 API 密钥的远程模型端点需要使用 HTTPS。');
  }
  const root = endpoint.pathname.replace(/\/+$/, '');
  const native = gemini && !/\/(?:chat\/completions|openai)$/i.test(root);
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (native) {
    const name = model.replace(/^models\//, '');
    if (!/^[\w-][\w.-]*$/.test(name)) throw new LocalError('Gemini 模型名称无效。');
    endpoint.pathname = (root.replace(/\/models(?:\/[^/]+:streamGenerateContent)?$/, '') || '/v1beta') +
      '/models/' + name + ':streamGenerateContent';
    endpoint.searchParams.set('alt', 'sse');
    if (apiKey) headers['x-goog-api-key'] = apiKey;
  } else {
    endpoint.pathname = root.endsWith('/chat/completions') ? root : root + '/chat/completions';
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
  }
  const fetcher = options.fetch ?? globalThis.fetch;
  const baselineKey = createHash('sha256').update(JSON.stringify([options.provider, endpoint.origin, endpoint.pathname])).digest('hex');
  const send = async (prompt: string, maxTokens: number, signal: AbortSignal) => {
    const body = native ? {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: maxTokens },
    } : {
      model, messages: [{ role: 'user', content: prompt }],
      ...(/^(?:gpt-5|o[134])/.test(model) ? { max_completion_tokens: maxTokens } : { temperature: 0, max_tokens: maxTokens }),
      stream: true, stream_options: { include_usage: true },
    };
    const started = performance.now();
    const response = await fetcher(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers, body: JSON.stringify(body),
    });
    return streamCompletion(response, started, native);
  };
  return { send, baselineKey };
}

function readHistory(path: string): CanaryRunResult[] {
  const bytes = readOptional(path);
  if (!bytes) return [];
  const text = bytes.toString('utf8');
  if (text && !text.endsWith('\n')) throw new LocalError('金丝雀历史存在不完整记录。');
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

function timingChange(value: number | undefined, history: number[], ratio: number, difference: number) {
  const measured = history.filter(sample => sample > 0);
  if (!value || !measured.length) return { higher: false, lower: false };
  const typical = median(measured);
  return { higher: value >= Math.max(typical * ratio, typical + difference),
    lower: value <= Math.min(typical / ratio, typical - difference) };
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
    if (!profile) throw new LocalError('未找到指定的金丝雀配置。');
    const apiKey = process.env[profile.apiKeyEnv];
    if (!apiKey) throw new LocalError('请先配置金丝雀所需的密钥环境变量。');
    options = { ...options, modelLabel: profile.model, provider: profile.provider, apiUrl: profile.apiUrl, apiKey };
  }
  const modelLabel = canaryLabel.parse(options.modelLabel ?? process.env.SKILLGUARD_MODEL ?? process.env.OPENAI_MODEL);
  const provider = options.provider ?? (/^(?:models\/)?gemini-/i.test(modelLabel) ? 'gemini' : 'openai');
  const client = options.client;
  const transport = client ? { send: (prompt: string) => client(prompt, modelLabel),
    baselineKey: createHash('sha256').update('client:' + provider).digest('hex') } : makeClient({ ...options, provider }, modelLabel);
  const reasoning = generateCanaryProbes(options.seed);
  const prompts = [...reasoning.map(probe => probe.prompt), ...fingerprintPrompts];
  const replies = new Array<Completion>(prompts.length);
  const abort = new AbortController();
  const started = performance.now();
  const send = (index: number) => transport.send(prompts[index], index < reasoning.length ? 512 : 64, abort.signal);
  replies[0] = await send(0);
  let next = 1;
  async function worker() {
    while (!abort.signal.aborted && next < prompts.length) {
      const index = next++;
      try { replies[index] = await send(index); }
      catch (error) { abort.abort(error); }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  if (abort.signal.aborted) throw abort.signal.reason;
  const durationMs = Math.round(performance.now() - started);
  const probeDetails = reasoning.map((probe, i) => gradeProbe(probe, replies[i].text, replies[i].ttftMs));
  const timed = replies.slice(0, reasoning.length).filter(reply => reply.outputMs > 0);
  const outputMs = timed.reduce((sum, reply) => sum + reply.outputMs, 0);
  const completionTokens = timed.reduce((sum, reply) => sum + reply.completionTokens, 0);
  const tokensPerSec = outputMs ? Math.round(completionTokens * 1000 / outputMs) : 0;
  const responseModels = new Set(replies.map(reply => metadata(reply.responseModel)).filter(Boolean));
  const fingerprints = new Set(replies.map(reply => metadata(reply.systemFingerprint)).filter(Boolean));
  const totalTokens = replies.every(reply => reply.totalTokens !== undefined) ?
    replies.reduce((sum, reply) => sum + (reply.totalTokens ?? 0), 0) : undefined;
  return recordCanary({ modelLabel, mode: 'api', profileName: options.profile, probeDetails, tokensPerSec,
    coldTtftMs: replies[0].ttftMs > 0 ? Math.round(replies[0].ttftMs) : undefined, durationMs, totalTokens,
    baselineKey: transport.baselineKey, ...behaviorFingerprint(replies.slice(reasoning.length).map(reply => reply.text)),
    responseModel: responseModels.values().next().value, systemFingerprint: fingerprints.values().next().value,
    responseModelChanged: responseModels.size > 1 || replies.some(reply => reply.responseModelChanged),
    fingerprintChanged: fingerprints.size > 1 || replies.some(reply => reply.fingerprintChanged),
  });
}

type CanaryMeasurement = Omit<CanaryRunResult, 'runId' | 'timestamp' | 'status' | 'totalScore' | 'avgTtftMs' | 'summary' | 'driftRate'>;

export function recordCanary(input: CanaryMeasurement): CanaryRunResult {
  const { modelLabel, mode, assistedFlag, profileName, probeDetails, tokensPerSec, behaviorSamples,
    suiteVersion = canarySuiteVersion, fingerprintChanged: mixedFingerprint, responseModelChanged: mixedModel, ...measurements } = input;
  const path = getPaths().canaryHistory;
  const correct = (probes: CanaryRunResult['probeDetails']) => probes.filter(probe => probe.passed).length;
  const passed = correct(probeDetails);
  const totalScore = Math.round(100 * passed / probeDetails.length);
  const avgTtftMs = Math.round(probeDetails.reduce((sum, probe) => sum + probe.ttftMs, 0) / probeDetails.length);
  return locked(path, () => {
    const comparable = readHistory(path).filter(run => run.modelLabel === modelLabel &&
      (run.mode ?? 'api') === mode && run.profileName === profileName && run.baselineKey === input.baselineKey &&
      run.suiteVersion === suiteVersion && run.probeDetails.length === probeDetails.length && !run.assistedFlag);
    const baseline = comparable.filter(run => run.status === 'normal').slice(-5);
    const previous = comparable.at(-1);
    const lastModel = baseline.findLast(run => run.responseModel)?.responseModel;
    const lastFingerprint = baseline.findLast(run => run.systemFingerprint)?.systemFingerprint;
    const responseModelChanged = mixedModel || (input.responseModel && lastModel ? input.responseModel !== lastModel : undefined);
    const fingerprintChanged = mixedFingerprint || (input.systemFingerprint && lastFingerprint ? input.systemFingerprint !== lastFingerprint : undefined);
    const differences = behaviorSamples ? baseline.flatMap(run => run.behaviorSamples ?
      [behaviorDrift(behaviorSamples, run.behaviorSamples)] : []) : [];
    const driftRate = differences.length ? median(differences) : undefined;
    const speed = timingChange(tokensPerSec, baseline.map(run => run.tokensPerSec), 1.8, 10);
    const cold = timingChange(input.coldTtftMs, baseline.map(run => run.coldTtftMs ?? 0), 1.8, 50);
    const fingerprintDrift = (driftRate ?? 0) >= 1 / 3;
    const typicalCorrect = baseline.length ? median(baseline.map(run => correct(run.probeDetails))) : undefined;
    const repeatedDrop = typicalCorrect !== undefined && previous !== undefined &&
      typicalCorrect - passed >= 2 && typicalCorrect - correct(previous.probeDetails) >= 2;
    const corroborated = fingerprintDrift || fingerprintChanged;
    const irregular = passed !== probeDetails.length || corroborated || responseModelChanged ||
      speed.higher || speed.lower || cold.higher || cold.lower;
    const status = mode === 'session_blind' ? (passed === probeDetails.length ? 'normal' : 'drift') :
      repeatedDrop && corroborated ? 'suspected_downgrade' : irregular ? 'drift' : 'normal';
    const summaries = {
      normal: 'PASS · 本次探针表现正常。',
      drift: mode === 'session_blind' ? 'DRIFT · 长会话退化，建议新开窗口。' : 'DRIFT · 本次工程题或响应表现有波动。',
      suspected_downgrade: 'DOWNGRADED · 工程题连续两次低于同版正常基线至少两题，且指纹有变化。',
    };
    const available = Object.fromEntries(Object.entries(measurements).filter(([, value]) => value !== undefined));
    const result = canarySchema.parse({
      ...available, runId: randomUUID(), timestamp: new Date().toISOString(), modelLabel, mode, suiteVersion, probeDetails,
      tokensPerSec, status, totalScore, avgTtftMs,
      ...(assistedFlag === undefined ? {} : { assistedFlag }), ...(profileName ? { profileName } : {}),
      ...(behaviorSamples ? { behaviorSamples } : {}),
      ...(responseModelChanged === undefined ? {} : { responseModelChanged }),
      ...(fingerprintChanged === undefined ? {} : { fingerprintChanged }),
      ...(driftRate === undefined ? {} : { driftRate }),
      summary: summaries[status] + (mode === 'session_blind' ?
        (assistedFlag ? '检测到外部辅助，成绩仅供参考。' : '') + '会话盲测不测裸 TTFT 或生成速度。' : ''),
    });
    appendFileSync(path, JSON.stringify(result) + '\n', { mode: 0o600, flush: true });
    return result;
  });
}
