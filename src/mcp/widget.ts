import { createHash } from 'node:crypto';
import { version } from '../core/version.ts';
import { dashboardUrlPattern } from '../runtime/dashboard.ts';

export const MCP_APP_WIDGET_URI = 'ui://skillguard/panel.html';
export const MCP_APP_WIDGET_MIME = 'text/html;profile=mcp-app';

const styles = `
  :root { color-scheme: light; font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #1d1d1f; }
  main { padding: 16px; background: #f5f5f7; border: 1px solid #dedee3; border-radius: 14px; }
  h1 { margin: 0 0 12px; font-size: 18px; font-weight: 650; }
  p { margin: 8px 0 0; overflow-wrap: anywhere; }
  .address { font-size: 12px; color: #55555e; }
  .summary { white-space: pre-line; }
  .primary { display: inline-block; padding: 8px 13px; background: #0066cc; border-radius: 8px;
    color: white; font-weight: 600; text-decoration: none; }
  :focus-visible { outline: 2px solid #0066cc; outline-offset: 2px; }
`;

const script = String.raw`
  const panel = document.getElementById('panel');
  const title = document.getElementById('title');
  const body = document.getElementById('result');
  const notice = document.getElementById('notice');
  const host = window.parent;
  const urlPattern = new RegExp(${JSON.stringify(dashboardUrlPattern.source)});
  function el(tag, text, className) {
    const element = document.createElement(tag);
    if (typeof text === 'string') element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  let hostOrigin;
  let openLinks = false;
  let nextId = 2;
  let linkId;
  let receivedMcpOutput = false;

  function send(message) {
    host.postMessage({ jsonrpc: '2.0', ...message }, hostOrigin && hostOrigin !== 'null' ? hostOrigin : '*');
  }

  function dashboard(result) {
    const url = result.url;
    const match = typeof url === 'string' ? urlPattern.exec(url) : null;
    if (!match || match[0] !== url || Number(match[1]) > 65535) {
      body.append(el('p', '看板地址无效。'));
      return;
    }
    const link = el('a', '预览本机看板', 'primary');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.addEventListener('click', async event => {
      if (openLinks) {
        event.preventDefault();
        notice.textContent = '';
        linkId = nextId++;
        send({ id: linkId, method: 'ui/open-link', params: { url } });
      } else if (typeof window.openai?.openExternal === 'function') {
        event.preventDefault();
        try { await window.openai.openExternal({ href: url }); }
        catch { notice.textContent = '可复制地址到本机预览。'; }
      }
    });
    body.append(link, el('p', url, 'address'));
  }

  function render(data) {
    const result = data?.result;
    title.textContent = '本机看板';
    notice.textContent = '';
    linkId = undefined;
    body.replaceChildren();
    if (typeof result?.url === 'string') dashboard(result);
    else body.append(el('p', data?.summaryText ?? '暂无结果。', 'summary'));
  }

  function renderOpenAi(output = window.openai?.toolOutput) {
    if (!receivedMcpOutput && output) {
      render(output.structuredContent ?? output);
      return true;
    }
    return false;
  }

  let lastWidth = 0;
  let lastHeight = 0;
  const sizeObserver = new ResizeObserver(() => {
    const { width, height } = panel.getBoundingClientRect();
    const w = Math.ceil(width);
    const h = Math.ceil(height);
    if (w === lastWidth && h === lastHeight) return;
    lastWidth = w;
    lastHeight = h;
    send({ method: 'ui/notifications/size-changed', params: { width: w, height: h } });
  });

  function receive(event) {
    const message = event.data;
    if (host === window || event.source !== host || message?.jsonrpc !== '2.0' ||
        (hostOrigin !== undefined && event.origin !== hostOrigin)) return;
    if (hostOrigin === undefined && message.id === 1 && typeof message.result?.protocolVersion === 'string') {
      hostOrigin = event.origin;
      openLinks = Boolean(message.result.hostCapabilities?.openLinks);
      send({ method: 'ui/notifications/initialized' });
      sizeObserver.observe(panel);
    } else if (message.method === 'ui/notifications/tool-result') {
      if (message.params?.structuredContent) {
        receivedMcpOutput = true;
        render(message.params.structuredContent);
      } else if (!renderOpenAi()) {
        const text = items(message.params?.content).find(part => part?.type === 'text')?.text;
        render({ summaryText: text });
      }
    } else if (message.method === 'ui/notifications/tool-cancelled') {
      render({ summaryText: '工具调用已取消。' });
    } else if (message.method === 'ui/resource-teardown' && (typeof message.id === 'number' || typeof message.id === 'string')) {
      sizeObserver.disconnect();
      send({ id: message.id, result: {} });
      window.removeEventListener('message', receive);
    } else if (linkId !== undefined && message.id === linkId && message.error) {
      notice.textContent = '可复制地址到本机预览。';
    }
  }

  window.addEventListener('message', receive);
  window.addEventListener('openai:set_globals', event => renderOpenAi(event.detail?.globals?.toolOutput));
  renderOpenAi();
  if (host !== window) send({
    id: 1, method: 'ui/initialize', params: {
      appInfo: { name: 'SkillGuard', version: ${JSON.stringify(version)} },
      appCapabilities: { availableDisplayModes: ['inline'] }, protocolVersion: '2026-01-26',
    },
  });
`;

// Permit only the static script and stylesheet shipped in this resource.
const cspHash = (content: string) => "'sha256-" + createHash('sha256').update(content).digest('base64') + "'";
export const MCP_APP_WIDGET_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${cspHash(script)}; style-src ${cspHash(styles)}; base-uri 'none'; form-action 'none'">
  <title>SkillGuard</title>
  <style>${styles}</style>
</head>
<body>
  <main id="panel">
    <h1 id="title">SkillGuard</h1>
    <div id="result"><p role="status">等待工具结果…</p></div>
    <div id="notice" role="status"></div>
  </main>
  <script type="module">${script}</script>
</body>
</html>`;
