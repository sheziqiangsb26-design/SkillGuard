import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { API_CONTRACT } from '../core/api-contract.ts';
import { API_HOST, API_PORT } from '../server/api.ts';
import { cliArgs } from './launcher.ts';

export const dashboardViews = ['skills', 'quarantine', 'audit', 'canary', 'distill'] as const;
type View = typeof dashboardViews[number];
const idleTimeoutMs = 30 * 60 * 1000;
const dashboardPorts = Array.from({ length: 4339 - API_PORT + 1 }, (_, i) => API_PORT + i);
export const dashboardUrl = (port: number, view: View = 'skills') => `http://${API_HOST}:${port}/#${view}`;

export function openDashboardBrowser(url: string) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/#(?:skills|quarantine|audit|canary|distill)$/.test(url) ||
      Number(url.split(':')[2].split('/')[0]) > 65535) return;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return;
  const args = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] :
    process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
  try { launch(args[0], args.slice(1)); } catch { /* The URL remains usable. */ }
}

function launch(command: string, args: string[]) {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return child;
}

async function healthy(port: number) {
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
      return API_CONTRACT.health.response.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8'))).success;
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

let starting: Promise<number> | undefined;
async function findDashboard() {
  const checked = await Promise.all(dashboardPorts.map(healthy));
  const existing = checked.indexOf(true);
  if (existing >= 0) return dashboardPorts[existing];
  for (const port of dashboardPorts) {
    if (await occupied(port)) continue;
    let unavailable = false;
    const child = launch(process.execPath, cliArgs('ui', '--port', String(port), '--idle-timeout', String(idleTimeoutMs)));
    child.once('error', () => { unavailable = true; });
    child.once('exit', () => { unavailable = true; });
    const deadline = performance.now() + 6000;
    do {
      if (await healthy(port)) return port;
      if (unavailable) break;
      await wait(100);
    } while (performance.now() < deadline);
    if (unavailable && await occupied(port)) continue;
    if (!unavailable) child.kill();
    throw new Error('无法启动 SkillGuard 看板。');
  }
  throw new Error('看板端口 4319–4339 均已占用。');
}

export async function openDashboard(view: View = 'skills', openBrowser = true) {
  const port = await (starting ??= findDashboard().finally(() => { starting = undefined; }));
  const url = dashboardUrl(port, view);
  if (openBrowser) openDashboardBrowser(url);
  return { url, port };
}
