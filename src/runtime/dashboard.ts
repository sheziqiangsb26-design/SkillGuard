import { spawn } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { connect } from 'node:net';
import { join, posix, win32 } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { API_CONTRACT } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { dashboardScope, getPaths } from '../core/paths.ts';
import { API_HOST, API_PORT } from '../server/api.ts';
import { cliArgs } from './launcher.ts';

export const dashboardViews = ['skills', 'quarantine', 'audit', 'canary', 'distill'] as const;
export type DashboardView = typeof dashboardViews[number];
export type DashboardMode = 'app' | 'link';
export const dashboardUrlPattern = new RegExp(String.raw`^http://127\.0\.0\.1:([1-9]\d{0,4})/#(?:${dashboardViews.join('|')})$`);
const idleTimeoutMs = 30 * 60 * 1000;
const dashboardPorts = Array.from({ length: 4339 - API_PORT + 1 }, (_, i) => API_PORT + i);
export const dashboardUrl = (port: number, view: DashboardView = 'skills') => `http://${API_HOST}:${port}/#${view}`;

interface AppBrowserOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  isExecutable?: (file: string) => boolean;
}

function isExecutableFile(file: string) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch { return false; }
}

export function resolveAppBrowserCommand(url: string, {
  platform = process.platform, env = process.env, isExecutable = isExecutableFile,
}: AppBrowserOptions = {}): [command: string, ...args: string[]] | undefined {
  const match = dashboardUrlPattern.exec(url);
  if (match?.[0] !== url || Number(match[1]) > 65535) return;

  const appWindow = (file: string): [string, ...string[]] => [file, '--app=' + url, '--window-size=940,700',
    '--new-window', '--user-data-dir=' + join(getPaths().home, 'app-window-profile')];
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
      .filter((root): root is string => !!root && win32.isAbsolute(root));
    const candidates = [
      ['Microsoft', 'Edge', 'msedge.exe'], ['Google', 'Chrome', 'chrome.exe'],
    ].flatMap(([vendor, browser, exe]) => roots.map(root => win32.join(root, vendor, browser, 'Application', exe)));
    const file = candidates.find(isExecutable);
    return file ? appWindow(file) : ['rundll32.exe', 'url.dll,FileProtocolHandler', url];
  }
  if (platform === 'darwin') {
    const file = ['Google Chrome', 'Microsoft Edge']
      .map(name => posix.join('/Applications', name + '.app', 'Contents', 'MacOS', name)).find(isExecutable);
    return file ? appWindow(file) : ['open', url];
  }
  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return;
    const roots = (env.PATH ?? '/usr/local/bin:/usr/bin:/bin').split(posix.delimiter).filter(posix.isAbsolute);
    const file = ['microsoft-edge', 'google-chrome', 'chromium']
      .flatMap(name => roots.map(root => posix.join(root, name))).find(isExecutable);
    if (file) return appWindow(file);
  }
  return ['xdg-open', url];
}

export function openDashboardBrowser(url: string, options?: AppBrowserOptions) {
  const command = resolveAppBrowserCommand(url, options);
  if (command) {
    const [file, ...args] = command;
    const windowsApp = (options?.platform ?? process.platform) === 'win32' && args[0] === '--app=' + url;
    // Windows' SW_HIDE also hides the GUI on a cold start. Use Chromium's bundled app launcher when available.
    const proxy = windowsApp ? file.replace(/\.exe$/i, '_proxy.exe') : undefined;
    const useProxy = proxy !== undefined && (options?.isExecutable ?? isExecutableFile)(proxy);
    try { launch(useProxy ? proxy : file, args, useProxy || !windowsApp); } catch { /* The URL remains usable. */ }
  }
}

function launch(command: string, args: string[], windowsHide = true, cwd?: string) {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide,
    ...(cwd && cwd !== process.cwd() ? { cwd } : {}) });
  child.on('error', () => {});
  child.unref();
  return child;
}

async function healthy(port: number, projectKey: string) {
  try {
    const response = await fetch(`http://${API_HOST}:${port}${API_CONTRACT.health.path}`, {
      redirect: 'error', signal: AbortSignal.timeout(300),
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json') || !response.body) {
      await response.body?.cancel();
      return false;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 2048) return false;
        chunks.push(part.value);
      }
      const health = API_CONTRACT.health.response.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      return health.success && health.data.projectKey === projectKey;
    } finally { await reader.cancel().catch(() => {}); }
  } catch { return false; }
}

function occupied(port: number) {
  return new Promise<boolean>(resolve => {
    const socket = connect(port, API_HOST);
    const finish = (result: boolean) => { socket.destroy(); resolve(result); };
    socket.once('connect', () => finish(true));
    socket.once('error', error => finish((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED'));
    socket.setTimeout(300, () => finish(true));
  });
}

async function findDashboard(ports: readonly number[], cwd: string, projectKey: string) {
  const checked = await Promise.all(ports.map(port => healthy(port, projectKey)));
  const existing = checked.indexOf(true);
  if (existing >= 0) return ports[existing];
  for (const port of ports) {
    if (await occupied(port)) continue;
    let unavailable = false;
    const child = launch(process.execPath, cliArgs('ui', '--port', String(port), '--idle-timeout', String(idleTimeoutMs)), true, cwd);
    child.once('error', () => { unavailable = true; });
    child.once('exit', () => { unavailable = true; });
    const deadline = performance.now() + 6000;
    do {
      if (await healthy(port, projectKey)) return port;
      if (unavailable) break;
      await wait(100);
    } while (performance.now() < deadline);
    if (unavailable && await occupied(port)) continue;
    if (!unavailable) child.kill();
    throw new LocalError('无法启动 SkillGuard 看板。');
  }
  throw new LocalError('可用看板端口均已占用。');
}

export function createDashboardOpener(ports: readonly number[]) {
  const starting = new Map<string, Promise<number>>();
  return async function openDashboard(view: DashboardView = 'skills', openBrowser: boolean | DashboardMode = 'app', cwd = process.cwd()) {
    const projectKey = dashboardScope(cwd);
    let pending = starting.get(projectKey);
    if (!pending) {
      pending = findDashboard(ports, cwd, projectKey).finally(() => { starting.delete(projectKey); });
      starting.set(projectKey, pending);
    }
    const port = await pending;
    const url = dashboardUrl(port, view);
    if (openBrowser === 'app' || openBrowser === true) openDashboardBrowser(url);
    return { url, port };
  };
}

export const openDashboard = createDashboardOpener(dashboardPorts);
