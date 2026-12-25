import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { watchdog } from '../audit/watchdog.ts';
import { loadCanaryHistory, runCanary, type CanaryOptions } from '../canary/runner.ts';
import { API_CONTRACT, type ApiEndpoint, type ApiRequest, type ApiResponse } from '../core/api-contract.ts';
import { addCustomTarget, getWhitelist, loadConfig, removeCustomTarget, saveConfig, updateWhitelist } from '../core/config.ts';
import { LocalError } from '../core/local-error.ts';
import { dashboardScope, discoverInstallTargets } from '../core/paths.ts';
import { within } from '../core/storage.ts';
import type { QuarantineItem, ScanReport } from '../core/types.ts';
import { version } from '../core/version.ts';
import { analyzeSkill, analyzeSkills } from '../distill/extractor.ts';
import { deleteSkillLesson, listSkillLessons, recordSkillLesson } from '../distill/lessons.ts';
import { analyzeDistillSources, applyDistill, applyDistillFromSources, previewDistill, previewDistillFromSources, rollbackDistill } from '../distill/writer.ts';
import { approve, fetchToQuarantine, listQuarantineItems, purge } from '../quarantine/manager.ts';
import { inventoryPaths, scanAllInstalledSkills, type ScanOptions } from '../scanner/index.ts';
import { getWatcherStatus } from '../runtime/watcher.ts';

export const API_HOST = '127.0.0.1';
export const API_PORT = 4319;
const maxBody = 1024 * 1024;
const defaultWebDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.woff2', 'font/woff2'], ['.ico', 'image/x-icon'],
]);

export interface ApiOptions {
  port?: number;
  idleTimeoutMs?: number;
  webDir?: string;
  scan?: ScanOptions;
  canary?: CanaryOptions;
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type DomainResponses = {
  skills: ScanReport[];
  scan: Omit<ApiResponse<'scan'>, 'reports'> & { reports: ScanReport[] };
  quarantine: QuarantineItem[];
  fetch: QuarantineItem;
};
type HandlerResult<K extends ApiEndpoint> = K extends keyof DomainResponses ? DomainResponses[K] : ApiResponse<K>;
type Handlers = { [K in ApiEndpoint]: (input: ApiRequest<K>) => HandlerResult<K> | Promise<HandlerResult<K>> };
function makeHandlers(options: ApiOptions): Handlers {
  const cache = new Map<boolean, ScanReport[]>();
  let hidden: number | undefined;
  const cwd = options.scan?.cwd ?? process.cwd();
  const projectKey = dashboardScope(cwd);
  function invalidate() {
    cache.clear();
    hidden = undefined;
  }
  function skills(input?: { includeBuiltin?: boolean }) {
    const includeBuiltin = input?.includeBuiltin === true;
    if (!cache.has(includeBuiltin)) cache.set(includeBuiltin, scanAllInstalledSkills({ ...options.scan, includeBuiltin }));
    return cache.get(includeBuiltin)!;
  }
  return {
    lessons: input => listSkillLessons({ ...input, cwd }),
    recordLesson: input => recordSkillLesson(input, cwd),
    deleteLesson: input => deleteSkillLesson(input.id, cwd),
    fromLessons: input => analyzeDistillSources(input, options.scan),
    overview: input => {
      const all = skills(input);
      const builtinHiddenCount = input?.includeBuiltin ? 0 :
        (hidden ??= inventoryPaths({ ...options.scan, includeBuiltin: true }).entries.filter(item => item.origin === 'builtin').length);
      const ratingCounts = { excellent: 0, good: 0, caution: 0, danger: 0 };
      for (const report of all) ratingCounts[report.rating]++;
      return {
        totalSkills: all.length, ratingCounts, builtinHiddenCount, watcherAlerts: getWatcherStatus().alerts.length,
        quarantinePending: listQuarantineItems().filter(item => item.status === 'quarantined').length,
        ledgerIntact: watchdog().intact, lastCanary: loadCanaryHistory().at(-1) ?? null,
      };
    },
    skills,
    scan: input => {
      const started = performance.now();
      invalidate();
      const reports = skills(input);
      return { scanned: reports.length, durationMs: performance.now() - started, reports };
    },
    quarantine: listQuarantineItems,
    fetch: input => fetchToQuarantine(input.source),
    approve: input => {
      const result = approve(input.id, input.targetDir, { force: input.force, subSkills: input.subSkills, targetDirs: input.targetDirs });
      invalidate();
      return result;
    },
    purge: input => purge(input.id),
    audit: () => {
      const { intact, entries, tamperedAtSeq, anomalies } = watchdog();
      return { intact, entries, tamperedAtSeq, anomalies };
    },
    whitelist: getWhitelist,
    updateWhitelist: changes => {
      const whitelist = updateWhitelist(changes);
      invalidate();
      return whitelist;
    },
    canaryHistory: loadCanaryHistory,
    watcherStatus: getWatcherStatus,
    canaryProfiles: () => loadConfig().canaryProfiles ?? [],
    updateCanaryProfiles: profiles => saveConfig({ ...loadConfig(), canaryProfiles: profiles }).canaryProfiles!,
    canaryRun: input => runCanary({ ...options.canary, ...input }),
    health: () => ({ app: 'skillguard', version, pid: process.pid, projectKey }),
    targets: () => discoverInstallTargets(undefined, loadConfig().customTargets),
    addTarget: input => {
      const created = addCustomTarget(input);
      return discoverInstallTargets(undefined, loadConfig().customTargets).find(item => item.id === created.id) ?? {
        ...created,
        exists: false,
        custom: true,
      };
    },
    deleteTarget: input => {
      removeCustomTarget(input.id);
      return { ok: true as const };
    },
    analyze: input => 'quarantineId' in input ? analyzeDistillSources(input, options.scan) :
      'skillDir' in input ? analyzeSkill(input.skillDir, options.scan) : analyzeSkills(input.skillDirs, options.scan),
    preview: input => {
      if (input.skillDirs || input.quarantineId || input.lessonIds || input.subSkill) {
        const { targetPath, diff, estimatedTokens, previewHash } = previewDistillFromSources(input, input.targetPath, options.scan);
        return { targetPath, diff, estimatedTokens, previewHash };
      }
      if (!input.cards) throw new LocalError('请选择规则卡片或规则来源。');
      return previewDistill(input.cards, input.targetPath);
    },
    apply: input => {
      if (input.skillDirs || input.quarantineId || input.lessonIds || input.subSkill) {
        if (!input.previewHash) throw new LocalError('请先确认规则预览。');
        return applyDistillFromSources(input, input.targetPath, { ...options.scan, previewHash: input.previewHash });
      }
      if (!input.cards) throw new LocalError('请选择规则卡片或规则来源。');
      return applyDistill(input.cards, input.targetPath, input.previewHash);
    },
    rollback: input => rollbackDistill(input.backupPath),
  };
}

function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

async function body(request: IncomingMessage): Promise<unknown> {
  const buffers: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBody) throw new HttpError(413, '请求正文过大。');
    buffers.push(chunk);
  }
  if (!length) return;
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
    throw new HttpError(415, '请求正文需要使用 application/json。');
  }
  try { return JSON.parse(Buffer.concat(buffers).toString('utf8')); }
  catch { throw new HttpError(400, '请求正文不是有效 JSON。'); }
}

const routes = (Object.keys(API_CONTRACT) as ApiEndpoint[]).map(key => ({
  key, method: API_CONTRACT[key].method,
  pattern: new RegExp('^' + API_CONTRACT[key].path.replace(':id', '([^/]+)') + '$'),
}));

async function runRoute<K extends ApiEndpoint>(key: K, handlers: Handlers, raw: unknown) {
  const route = API_CONTRACT[key];
  const parsed = route.request.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, '请求参数不符合接口契约。');
  let result: HandlerResult<K>;
  try {
    result = await handlers[key](parsed.data as ApiRequest<K>);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : '本地操作失败。');
  }
  const output = route.response.safeParse(result);
  if (!output.success) throw new HttpError(500, '服务返回的数据不符合接口契约。');
  return output.data;
}

async function staticFile(root: string, path: string) {
  try {
    const file = await realpath(path);
    if (!within(root, file) || !(await stat(file)).isFile()) return;
    return await readFile(file);
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  }
}

async function serveWeb(request: IncomingMessage, response: ServerResponse, webDir: string, pathname: string) {
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, '页面仅支持 GET 和 HEAD。');
  const decoded = decodeURIComponent(pathname);
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').includes('..')) {
    throw new HttpError(400, '页面路径无效。');
  }
  const root = await realpath(webDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  let data: Buffer | undefined;
  let file = decoded;
  if (root) {
    data = await staticFile(root, join(root, decoded));
    if (!data && !extname(decoded)) {
      file = 'index.html';
      data = await staticFile(root, join(root, file));
    }
  }
  if (!data) {
    if (root && extname(decoded)) throw new HttpError(404, '找不到静态资源。');
    file = 'index.html';
    data = Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>SkillGuard</title>' +
      '<h1>SkillGuard 本地服务已启动</h1><p>看板构建产物尚未生成。构建前端后即可使用这里的页面。</p></html>');
  }
  response.writeHead(200, { 'Content-Type': types.get(extname(file)) ?? 'application/octet-stream' });
  response.end(request.method === 'HEAD' ? undefined : data);
}

function createApiServer(options: ApiOptions) {
  const handlers = makeHandlers(options);
  const webDir = resolve(options.webDir ?? defaultWebDir);
  return createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const host = API_HOST + ':' + request.socket.localPort;
      const origin = 'http://' + host;
      if (request.headers.host !== host || (request.headers.origin !== undefined && request.headers.origin !== origin)) {
        throw new HttpError(403, '只接受本机看板的同源请求。');
      }
      if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw new HttpError(400, '请求地址无效。');
      const { pathname, searchParams } = new URL(request.url, origin);
      if (pathname !== '/api' && !pathname.startsWith('/api/')) {
        await serveWeb(request, response, webDir, pathname);
        return;
      }
      let found = false;
      for (const route of routes) {
        const match = route.pattern.exec(pathname);
        if (!match) continue;
        found = true;
        if (request.method !== route.method) continue;
        let input = route.method !== 'GET' ? await body(request) : undefined;
        if (route.key === 'overview' || route.key === 'skills') {
          input = { includeBuiltin: searchParams.get('includeBuiltin') === 'true' };
        }
        if (route.key === 'lessons' && searchParams.has('skillName')) input = { skillName: searchParams.get('skillName') };
        if (match[1] !== undefined) {
          const id = decodeURIComponent(match[1]);
          if (!z.uuid().safeParse(id).success) throw new HttpError(400, '资源编号无效。');
          if (input !== undefined && (typeof input !== 'object' || input === null || Array.isArray(input))) {
            throw new HttpError(400, '请求正文需要是 JSON 对象。');
          }
          if (input && 'id' in input && input.id !== id) {
            throw new HttpError(400, '请求正文中的编号与 URL 不一致。');
          }
          input = { ...(input ?? {}), id };
        }
        json(response, 200, await runRoute(route.key, handlers, input));
        return;
      }
      throw new HttpError(found ? 405 : 404, found ? '请求方法不受支持。' : '找不到接口。');
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === 413) response.setHeader('Connection', 'close');
        json(response, error.status, { error: error.message });
      } else if (error instanceof URIError) json(response, 400, { error: '请求地址编码有误。' });
      else json(response, 500, { error: '本地服务处理请求时发生错误。' });
    }
  });
}

export async function startApiServer(options: ApiOptions = {}) {
  const { idleTimeoutMs } = options;
  if (idleTimeoutMs !== undefined && (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs < 1 || idleTimeoutMs > 2 ** 31 - 1)) {
    throw new Error('空闲超时需要是有效的正整数毫秒值。');
  }
  const server = createApiServer(options);
  await new Promise<void>((ready, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? API_PORT, API_HOST, () => {
      server.off('error', reject);
      ready();
    });
  });
  if (idleTimeoutMs !== undefined) {
    let active = 0;
    let idle: NodeJS.Timeout | undefined;
    const schedule = () => { idle = setTimeout(() => server.close(), idleTimeoutMs); };
    server.prependListener('request', (_request, response) => {
      clearTimeout(idle);
      active++;
      response.once('close', () => {
        if (--active === 0 && server.listening) schedule();
      });
    });
    server.once('close', () => clearTimeout(idle));
    schedule();
  }
  return server;
}
