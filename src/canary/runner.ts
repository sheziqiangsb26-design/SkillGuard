import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { z } from 'zod';
import { canarySampleCount, canarySchema } from '../core/api-contract.ts';
import { canaryLabel, loadConfig } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths } from '../core/paths.ts';
import { locked, readOptional } from '../core/storage.ts';
import type { CanaryCache, CanaryRunResult, CanarySignal, CanaryTier } from '../core/types.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { collectSamples, compareSamples, fingerprintPrompts } from './fingerprint.ts';
import { canarySuiteVersion, generateCanaryProbes, type CanaryProbe } from './probes.ts';

interface Completion {
  text: string;
  ttftMs: number;
  outputMs: number;
  completionTokens: number;
  totalTokens?: number;
  inputTokens?: number;
  cachedTokens?: number;
  cacheUsageInvalid?: boolean;
  reasoningTokens?: number;
  reasoningInvalid?: boolean;
  thinkingSignature?: CanaryRunResult['thinkingSignature'];
  responseModel?: string;
  systemFingerprint?: string;
  responseModelChanged?: boolean;
  fingerprintChanged?: boolean;
}

type RequestKind = 'engineering' | 'sample' | 'cache_cold' | 'cache_warm';
export const defaultSampleCount = 20;

export interface CanaryOptions {
  modelLabel?: string;
  profile?: string;
  provider?: 'openai' | 'gemini';
  seed?: number | string;
  apiUrl?: string;
  apiKey?: string;
  sampleCount?: number;
  fetch?: typeof fetch;
  client?: (prompt: string, model: string, kind: RequestKind) => Promise<Completion>;
}

const chunkSchema = z.object({
  choices: z.array(z.object({ delta: z.object({ content: z.string().nullish(), thinking_signature: z.unknown().optional(),
    reasoning_details: z.unknown().optional() }).optional(),
    finish_reason: z.string().nullish() })).optional(),
  usage: z.object({ completion_tokens: z.int().nonnegative().optional(), total_tokens: z.int().nonnegative().optional(),
    prompt_tokens: z.int().nonnegative().optional(), prompt_tokens_details: z.object({ cached_tokens: z.unknown().optional() }).nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: z.unknown().optional() }).nullish() }).nullish(),
  model: z.string().nullish(), system_fingerprint: z.string().nullish(),
  error: z.unknown().optional(),
});

const geminiChunk = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional(),
      thoughtSignature: z.unknown().optional() })).optional() }).optional(),
    finishReason: z.string().optional(),
  })).optional(),
  usageMetadata: z.object({ candidatesTokenCount: z.int().nonnegative().optional(),
    totalTokenCount: z.int().nonnegative().optional(), promptTokenCount: z.int().nonnegative().optional(),
    thoughtsTokenCount: z.unknown().optional(), cachedContentTokenCount: z.unknown().optional() }).optional(),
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
  let inputTokens: number | undefined, cachedTokens: number | undefined, reasoningTokens: number | undefined;
  let cacheUsageInvalid = false, reasoningInvalid = false;
  let thinkingSignature: Completion['thinkingSignature'] = 'absent';
  let responseModel: string | undefined, systemFingerprint: string | undefined;
  let responseModelChanged = false, fingerprintChanged = false;
  function signature(value: unknown) {
    if (value == null || thinkingSignature === 'invalid') return;
    thinkingSignature = typeof value === 'string' && value.length >= 8 && value.length % 4 !== 1 &&
      /^[\da-z+/_-]+={0,2}$/i.test(value) ? 'present' : 'invalid';
  }
  function usage(cached: unknown, reasoning: unknown, completion?: number) {
    if (cached != null) {
      if (typeof cached !== 'number' || !Number.isSafeInteger(cached) || cached < 0) cacheUsageInvalid = true;
      else cachedTokens = cached;
    }
    if (reasoning != null) {
      if (typeof reasoning !== 'number' || !Number.isSafeInteger(reasoning) || reasoning < 0 ||
          (completion !== undefined && reasoning > completion)) reasoningInvalid = true;
      else reasoningTokens = reasoning;
    }
  }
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
      inputTokens = chunk.usageMetadata?.promptTokenCount ?? inputTokens;
      usage(chunk.usageMetadata?.cachedContentTokenCount, chunk.usageMetadata?.thoughtsTokenCount);
      model = metadata(chunk.modelVersion);
      const parts = candidate?.content?.parts ?? [];
      parts.forEach(part => signature(part.thoughtSignature));
      content = parts.filter(part => !part.thought).map(part => part.text ?? '').join('');
      finished ||= !!candidate?.finishReason;
    } else {
      const chunk = chunkSchema.parse(parsed);
      const completion = chunk.usage?.completion_tokens;
      usage(chunk.usage?.prompt_tokens_details?.cached_tokens, chunk.usage?.completion_tokens_details?.reasoning_tokens, completion);
      if (completion !== undefined) tokens = Math.max(0, completion - (reasoningTokens ?? 0));
      totalTokens = chunk.usage?.total_tokens ?? totalTokens;
      inputTokens = chunk.usage?.prompt_tokens ?? inputTokens;
      model = metadata(chunk.model);
      fingerprint = metadata(chunk.system_fingerprint);
      const delta = chunk.choices?.[0]?.delta;
      signature(delta?.thinking_signature);
      if (Array.isArray(delta?.reasoning_details)) {
        for (const detail of delta.reasoning_details) {
          if (detail && typeof detail === 'object') signature(detail.signature);
        }
      }
      content = delta?.content;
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
    inputTokens, cachedTokens, cacheUsageInvalid, reasoningTokens, reasoningInvalid, thinkingSignature,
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
  const baselineKey = createHash('sha256').update(JSON.stringify([options.provider, endpoint.origin, endpoint.pathname, endpoint.search])).digest('hex');
  const send = async (prompt: string, kind: RequestKind, signal: AbortSignal) => {
    const short = kind !== 'engineering';
    const stochastic = kind === 'sample';
    const largeReasoningModel = /^(?:gpt-5|o[134](?:-|$))/i.test(model);
    const geminiFlash = /^(?:models\/)?gemini-2\.5-flash/i.test(model);
    const modernGemini = /^(?:models\/)?gemini-(?:[34](?:\.|-)|helium\b)/i.test(model);
    const minimalGemini = /^(?:models\/)?gemini-(?:helium\b|3-flash|3\.[156]-flash)/i.test(model);
    const maxTokens = short ? (largeReasoningModel || modernGemini ? 24 : 4) : 512;
    const body = native ? {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: stochastic ? 1 : 0, maxOutputTokens: maxTokens,
        ...(short && geminiFlash ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        ...(short && modernGemini ? { thinkingConfig: { thinkingLevel: minimalGemini ? 'MINIMAL' : 'LOW' } } : {}) },
    } : {
      model, messages: [{ role: 'user', content: prompt }],
      ...(largeReasoningModel ? { max_completion_tokens: maxTokens } : { temperature: stochastic ? 1 : 0, max_tokens: maxTokens }),
      ...(short && /^gpt-5(?:-mini|-nano)?$/.test(model) ? { reasoning_effort: 'minimal' } : {}),
      ...(short && /^gpt-5\.[1-9]\d*(?:-(?:mini|nano))?$/.test(model) ? { reasoning_effort: 'none' } : {}),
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
    probeId: probe.id, name: probe.name, level: probe.level, passed,
    ttftMs, reason: passed ? '符合题目要求。' : '答案或格式与预期不符。',
  };
}

function cacheCheck(cold: Completion, warm: Completion): CanaryCache {
  const exceedsInput = (reply: Completion) => reply.cachedTokens !== undefined &&
    reply.cachedTokens > (reply.inputTokens ?? reply.totalTokens ?? Infinity);
  const inconsistent = cold.cacheUsageInvalid || warm.cacheUsageInvalid || exceedsInput(cold) || exceedsInput(warm) ||
    (cold.cachedTokens ?? 0) > 0 || ((warm.cachedTokens ?? 0) > 0 && cold.text.trim() === 'A' && warm.text.trim() === 'A');
  return {
    status: inconsistent ? 'inconsistent' : warm.cachedTokens === undefined ? 'unreported' : warm.cachedTokens > 0 ? 'hit' : 'miss',
    ...(cold.inputTokens === undefined ? {} : { coldInputTokens: cold.inputTokens }),
    ...(warm.inputTokens === undefined ? {} : { warmInputTokens: warm.inputTokens }),
    ...(cold.cachedTokens === undefined ? {} : { coldCachedTokens: cold.cachedTokens }),
    ...(warm.cachedTokens === undefined ? {} : { warmCachedTokens: warm.cachedTokens }),
    ...(warm.ttftMs > 0 ? { warmTtftMs: Math.round(warm.ttftMs) } : {}),
  };
}

function cachePrefix(provider: 'gemini' | 'openai') {
  // A fresh prefix defeats shared reuse on the control. Change only the final
  // question on the second request so a replay of the full cold reply is observable.
  return 'Cache diagnostic ' + randomUUID() + '\nReference words:' +
    ' river stone.'.repeat(provider === 'gemini' ? 1500 : 400) + '\nOutput only the letter ';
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
  const sampleCount = canarySampleCount.parse(options.sampleCount ?? defaultSampleCount);
  const client = options.client;
  const transport = client ? { send: (prompt: string, kind: RequestKind) => client(prompt, modelLabel, kind),
    baselineKey: createHash('sha256').update('client:' + provider).digest('hex') } : makeClient({ ...options, provider }, modelLabel);
  const reasoning = generateCanaryProbes(options.seed);
  const prompts = [...reasoning.map(probe => probe.prompt),
    ...Array.from({ length: sampleCount }, (_, i) => fingerprintPrompts[i % fingerprintPrompts.length])];
  const replies = new Array<Completion>(prompts.length);
  const abort = new AbortController();
  const started = performance.now();
  const prefix = cachePrefix(provider);
  const cold = await transport.send(prefix + 'A.', 'cache_cold', abort.signal);
  const warm = await transport.send(prefix + 'B.', 'cache_warm', abort.signal);
  let next = 0;
  async function worker() {
    while (!abort.signal.aborted && next < prompts.length) {
      const index = next++;
      try { replies[index] = await transport.send(prompts[index], index < reasoning.length ? 'engineering' : 'sample', abort.signal); }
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
  const all = [cold, warm, ...replies];
  const responseModels = new Set(all.map(reply => metadata(reply.responseModel)).filter(Boolean));
  const fingerprints = new Set(all.map(reply => metadata(reply.systemFingerprint)).filter(Boolean));
  const totalTokens = all.every(reply => reply.totalTokens !== undefined) ?
    all.reduce((sum, reply) => sum + (reply.totalTokens ?? 0), 0) : undefined;
  const engineeringReplies = replies.slice(0, reasoning.length);
  const reasoningTokens = engineeringReplies.flatMap(reply => reply.reasoningTokens === undefined ? [] : [reply.reasoningTokens]);
  const samples = replies.slice(reasoning.length);
  const sampleTokens = samples.reduce((sum, reply, index) => sum +
    (reply.totalTokens ?? (estimateTokens(prompts[reasoning.length + index]) + 8 + reply.completionTokens)), 0);
  const thinkingSignature = all.some(reply => reply.thinkingSignature === 'invalid') ? 'invalid' :
    all.some(reply => reply.thinkingSignature === 'present') ? 'present' : 'absent';
  return recordCanary({ modelLabel, mode: 'api', profileName: options.profile, probeDetails, tokensPerSec,
    coldTtftMs: cold.ttftMs > 0 ? Math.round(cold.ttftMs) : undefined, durationMs, totalTokens,
    baselineKey: transport.baselineKey, ...collectSamples(samples.map(reply => reply.text)), sampleCount, sampleTokens,
    cache: cacheCheck(cold, warm), thinkingSignature,
    reasoningTokens: reasoningTokens.length ? reasoningTokens.reduce((sum, count) => sum + count, 0) : undefined,
    signals: all.some(reply => reply.reasoningInvalid) ? ['reasoning'] : [],
    responseModel: responseModels.values().next().value, systemFingerprint: fingerprints.values().next().value,
    responseModelChanged: responseModels.size > 1 || all.some(reply => reply.responseModelChanged),
    fingerprintChanged: fingerprints.size > 1 || all.some(reply => reply.fingerprintChanged),
  });
}

type CanaryMeasurement = Omit<CanaryRunResult, 'runId' | 'timestamp' | 'status' | 'totalScore' | 'avgTtftMs' | 'summary'>;
const correct = (probes: CanaryRunResult['probeDetails']) => probes.filter(probe => probe.passed).length;
const sessionTiers: Record<CanaryTier, string> = {
  'Tier-A': 'Tier-A 旗舰稳定', 'Tier-B': 'Tier-B 轻微退化', 'Tier-C': 'Tier-C 显著跌落',
};
const anchorStates = { recognized: '已识别', uncertain: '不确定', other: '答复不匹配', missing: '未答' };

function sessionDiagnosis(input: CanaryMeasurement, historical: CanaryRunResult[]) {
  const prior = input.host && input.reasoningEffort ? historical.filter(row =>
    row.host === input.host && row.reasoningEffort === input.reasoningEffort && !row.assistedFlag).slice(-5) : [];
  const passed = correct(input.probeDetails);
  const fall = prior.length ? median(prior.map(row => correct(row.probeDetails))) - passed : 0;
  const tier: CanaryTier = passed === input.probeDetails.length ? 'Tier-A' :
    passed * 2 <= input.probeDetails.length || fall >= 2 || input.probeDetails.some(probe => probe.level === 'L1' && !probe.passed) ?
      'Tier-C' : 'Tier-B';
  const current = input.syntaxFingerprint;
  const formatBaseline = prior.flatMap(row => row.syntaxFingerprint ? [row.syntaxFingerprint] : []);
  const driftRate = current && formatBaseline.length ? median(formatBaseline.map(row =>
    [row.quotes !== current.quotes, row.fences !== current.fences, row.punctuation !== current.punctuation].filter(Boolean).length / 3)) : undefined;
  const drift = driftRate === undefined ? '行为漂移度暂无同宿主同档位样本' : '行为漂移度 ' + driftRate.toFixed(2);
  const anchors = input.knowledgeAnchors?.map(anchor => anchor.window + ' ' + anchorStates[anchor.outcome]).join('、') || '知识锚点未提交';
  return { status: tier === 'Tier-A' && !input.assistedFlag && (driftRate ?? 0) < 2 / 3 ? 'normal' : 'drift',
    tier, driftRate, summary: sessionTiers[tier] + '｜' + drift + '｜' + anchors +
    '。' + (input.assistedFlag ? '账本发现辅助调用，本次仅供参考。' : '账本已覆盖接入的工具。') +
    '宿主提示词会影响表现，结论无法确认具体小版本。' } as const;
}

function hasSamples(run: CanaryMeasurement | CanaryRunResult): run is (typeof run) & { sampleCounts: number[][] } {
  return Boolean(run.sampleCount && run.sampleCounts && run.validSampleCount !== undefined &&
    run.validSampleCount >= run.sampleCount * 0.8 &&
    run.sampleCounts.flat().reduce((total, count) => total + count, 0) === run.validSampleCount &&
    run.validSampleCount <= run.sampleCount && run.sampleCounts.every(cell => cell.some(Boolean)));
}

function apiDiagnosis(input: CanaryMeasurement, comparable: CanaryRunResult[]) {
  const first = comparable.find(run => run.status === 'baseline_created' && hasSamples(run));
  const baseline = [...(first ? [first] : []), ...comparable.filter(run => run.status === 'verified' && hasSamples(run)).slice(-4)];
  const lastModel = baseline.findLast(run => run.responseModel)?.responseModel;
  const lastFingerprint = baseline.findLast(run => run.systemFingerprint)?.systemFingerprint;
  const responseModelChanged = Boolean(input.responseModelChanged || (input.responseModel && lastModel && input.responseModel !== lastModel));
  const fingerprintChanged = Boolean(input.fingerprintChanged ||
    (lastFingerprint && input.systemFingerprint !== lastFingerprint));
  const signals = new Set<CanarySignal>(input.signals);
  const enoughSamples = hasSamples(input);
  if (!enoughSamples) signals.add('sample_quality');
  if (input.cache?.status === 'inconsistent') signals.add('cache');
  if (input.thinkingSignature === 'invalid' ||
      (baseline.some(run => run.thinkingSignature === 'present') && input.thinkingSignature !== 'present') ||
      (baseline.length && baseline.every(run => (run.reasoningTokens ?? 0) > 0) && !input.reasoningTokens)) signals.add('reasoning');
  if (responseModelChanged) signals.add('model');
  if (fingerprintChanged) signals.add('system_fingerprint');
  if (baseline.length ? correct(input.probeDetails) < median(baseline.map(run => correct(run.probeDetails))) :
    correct(input.probeDetails) < input.probeDetails.length) signals.add('ability');
  const cold = timingChange(input.coldTtftMs, baseline.map(run => run.coldTtftMs ?? 0), 1.8, 50);
  const speed = timingChange(input.tokensPerSec, baseline.map(run => run.tokensPerSec), 1.8, 10);
  if (cold.higher || cold.lower) signals.add('ttft');
  if (speed.higher || speed.lower) signals.add('tps');
  const comparison = enoughSamples && baseline.length ?
    compareSamples(input.sampleCounts, baseline.map(run => run.sampleCounts!)) : undefined;
  const significant = comparison && comparison.jsd >= 0.35 && comparison.confidenceInterval[0] >= 0.25 && comparison.pValue <= 0.05;
  const status = !enoughSamples ? 'drift' : !baseline.length ?
    (signals.has('cache') || signals.has('reasoning') || signals.has('model') || signals.has('system_fingerprint') ? 'drift' : 'baseline_created') :
    significant && signals.size ? 'suspected_downgrade' : signals.size || (comparison?.jsd ?? 0) > 0.25 ? 'drift' : 'verified';
  const summaries = {
    baseline_created: '已建立本机基准指纹，后续可用同配置复测。',
    verified: '本次样本与本机基准一致。',
    drift: !enoughSamples ? '有效单字样本不足，本次无法判定。' :
      !baseline.length ? '响应协议存在异常，本次未建立可信基准。' : '单字分布或协议指标有波动，复测可进一步确认。',
    suspected_downgrade: '单字分布显著偏离基准，并伴有能力或协议异常，疑似偷换或降级。',
  };
  return { ...comparison, status, summary: summaries[status], signals: [...signals], responseModelChanged, fingerprintChanged };
}

export function recordCanary(input: CanaryMeasurement): CanaryRunResult {
  const { modelLabel, mode, profileName, probeDetails, suiteVersion = canarySuiteVersion } = input;
  const path = getPaths().canaryHistory;
  const avgTtftMs = Math.round(probeDetails.reduce((sum, probe) => sum + probe.ttftMs, 0) / Math.max(1, probeDetails.length));
  return locked(path, () => {
    const comparable = readHistory(path).filter(run => run.modelLabel === modelLabel &&
      (run.mode ?? 'api') === mode && run.profileName === profileName && run.baselineKey === input.baselineKey &&
      run.suiteVersion === suiteVersion && run.probeDetails.map(probe => probe.probeId).join() === probeDetails.map(probe => probe.probeId).join());
    const diagnosis = mode === 'session_blind' ? sessionDiagnosis(input, comparable) : apiDiagnosis(input, comparable);
    const record = { ...input, ...diagnosis, runId: randomUUID(), timestamp: new Date().toISOString(), suiteVersion, avgTtftMs };
    const result = canarySchema.parse(Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)));
    appendFileSync(path, JSON.stringify(result) + '\n', { mode: 0o600, flush: true });
    return result;
  });
}
