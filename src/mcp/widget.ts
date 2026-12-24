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
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(80px, 1fr)); gap: 8px; margin: 0 0 12px; }
  .metrics div { padding: 9px 11px; background: white; border-radius: 9px; }
  dt { color: #55555e; }
  dd { margin: 1px 0 0; font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; }
  select { max-width: 100%; padding: 5px 9px; margin: 0 0 8px; border: 1px solid #d7d7dd; border-radius: 7px;
    background: white; color: inherit; font: inherit; }
  .rows { overflow: auto; max-height: 360px; background: white; border-radius: 9px; }
  .rows:empty { display: none; }
  details + details { border-top: 1px solid #e8e8ed; }
  summary { position: relative; padding: 10px 30px 10px 12px; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: ''; position: absolute; right: 14px; top: 16px; width: 6px; height: 6px;
    border-top: 1.5px solid #63636a; border-right: 1.5px solid #63636a; transform: rotate(45deg); }
  details[open] > summary::after { transform: rotate(135deg); }
  .row { display: flex; gap: 8px; align-items: center; justify-content: space-between; overflow-wrap: anywhere; }
  .badge { flex: none; background: #efeff3; border-radius: 6px; padding: 2px 7px; font-size: 12px; }
  .danger { color: #9d1b23; background: #fce8ea; }
  .caution { color: #7d4b00; background: #ffedc9; }
  .excellent, .good { color: #16603c; background: #e4f3e9; }
  .evidence { padding: 0 12px 12px; }
  .finding + .finding { margin-top: 12px; }
  pre { max-height: 200px; margin: 5px 0 0; padding: 8px; overflow: auto; white-space: pre-wrap;
    overflow-wrap: anywhere; background: #f5f5f7; border-radius: 6px; font-size: 12px; }
  .address, .facts { font-size: 12px; color: #55555e; }
  .summary { white-space: pre-line; }
  .status { margin: 0 0 10px; font-weight: 600; }
  progress { width: 100%; height: 8px; accent-color: #0066cc; }
  .primary { display: inline-block; padding: 8px 13px; background: #0066cc; border-radius: 8px;
    color: white; font-weight: 600; text-decoration: none; }
  :focus-visible { outline: 2px solid #0066cc; outline-offset: 2px; }
  summary:focus-visible { outline-offset: -2px; }
`;

const script = String.raw`
  const panel = document.getElementById('panel');
  const title = document.getElementById('title');
  const body = document.getElementById('result');
  const notice = document.getElementById('notice');
  const host = window.parent;
  const urlPattern = new RegExp(${JSON.stringify(dashboardUrlPattern.source)});
  const ratings = { danger: '危险', caution: '需留意', good: '良好', excellent: '优秀' };
  const canaryStates = { normal: '正常', drift: '表现波动', suspected_downgrade: '疑似降级' };
  const quarantineStates = { quarantined: '待审', approved: '已放行', purged: '已粉碎' };
  const items = value => Array.isArray(value) ? value : [];
  const number = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
  const label = (labels, key) => typeof key === 'string' && Object.hasOwn(labels, key) ? labels[key] : '';

  function el(tag, text, className) {
    const element = document.createElement(tag);
    if (typeof text === 'string') element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function metrics(values) {
    const list = el('dl', '', 'metrics');
    for (const [name, value] of values) {
      const cell = el('div');
      cell.append(el('dt', name), el('dd', String(value)));
      list.append(cell);
    }
    body.append(list);
  }

  function reportRow(report, name = report?.skillName, metadata = '') {
    const details = el('details');
    const header = el('summary', '', 'row');
    const rating = label(ratings, report?.rating);
    header.append(el('strong', name || '技能'));
    if (rating) header.append(el('span', rating, 'badge ' + report.rating));
    const evidence = el('div', '', 'evidence');
    if (metadata) evidence.append(el('p', metadata, 'facts'));
    for (const point of items(report?.summaryPoints).slice(0, 3)) evidence.append(el('p', point));
    for (const hit of items(report?.hits)) {
      const finding = el('div', '', 'finding');
      const file = typeof hit?.file === 'string' ? hit.file : '';
      if (file) finding.append(el('p', file + ':' + number(hit.line), 'facts'));
      if (hit?.plainReason) finding.append(el('p', hit.plainReason));
      if (hit?.snippet) finding.append(el('pre', hit.snippet));
      evidence.append(finding);
    }
    if (!evidence.childElementCount) evidence.append(el('p', '暂无证据。'));
    details.append(header, evidence);
    return details;
  }

  function skills(result) {
    const reports = Array.isArray(result) ? result : [...items(result.danger), ...items(result.caution)];
    const danger = reports.filter(report => report?.rating === 'danger');
    const caution = reports.filter(report => report?.rating === 'caution');
    metrics([
      ['危险', number(result.dangerCount, danger.length)],
      ['需留意', number(result.cautionCount, caution.length)],
      ['正常', number(result.normalCount, reports.length - danger.length - caution.length)],
    ]);
    const filter = el('select');
    filter.setAttribute('aria-label', '按风险筛选');
    for (const [value, name] of [['all', '全部异常'], ['danger', '危险'], ['caution', '需留意']]) {
      const option = el('option', name);
      option.value = value;
      filter.append(option);
    }
    const rows = el('div', '', 'rows');
    const empty = el('p', '该筛选下无异常。');
    const updateRows = () => {
      const selected = filter.value === 'danger' ? danger : filter.value === 'caution' ? caution : [...danger, ...caution];
      rows.replaceChildren(...selected.map(report => reportRow(report)));
      empty.hidden = selected.length > 0;
    };
    filter.addEventListener('change', updateRows);
    body.append(filter, rows, empty);
    updateRows();
  }

  function quarantine(result) {
    const entries = Array.isArray(result) ? result.filter(entry => entry?.status === 'quarantined') : [result];
    if (!entries.length) {
      body.append(el('p', '暂无待审项。'));
      return;
    }
    const rows = el('div', '', 'rows');
    for (const entry of entries) {
      const metadata = [label(quarantineStates, entry.status), typeof entry.id === 'string' ? entry.id : '']
        .filter(Boolean).join(' · ');
      rows.append(reportRow(entry.report, entry.skillName, metadata));
    }
    body.append(rows);
  }

  function audit(result) {
    body.append(el('p', result.intact ? '账本完整' : '账本校验失败', 'status'));
    metrics([['记录', items(result.entries).length], ['异常', items(result.anomalies).length], ['哨兵告警', items(result.alerts).length]]);
    if (Number.isInteger(result.tamperedAtSeq)) body.append(el('p', '异常记录序号 ' + result.tamperedAtSeq));
  }

  function canary(result) {
    const probes = items(result.probeDetails);
    const score = number(result.totalScore);
    metrics([['得分', score + ' / 100'], ['答对', probes.filter(probe => probe?.passed).length + ' / ' + probes.length]]);
    const progress = el('progress');
    progress.max = 100;
    progress.value = score;
    progress.setAttribute('aria-label', '探针得分');
    body.append(progress, el('p', label(canaryStates, result.status)));
  }

  function distill(result) {
    body.append(el('p', '托管规则预计 ' + number(result.estimatedTokens) + ' 词元。', 'status'));
    const rows = el('div', '', 'rows');
    const details = el('details');
    const evidence = el('div', '', 'evidence');
    evidence.append(el('pre', result.diff));
    details.append(el('summary', '查看差异'), evidence);
    rows.append(details);
    body.append(rows);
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

  const views = {
    skills: ['技能体检', skills], quarantine: ['隔离区', quarantine], audit: ['后台审计', audit],
    canary: ['模型探针', canary], distill: ['规则精简预览', distill], dashboard: ['本机看板', dashboard],
  };

  function viewFor(data, result) {
    if (typeof data.panel === 'string' && Object.hasOwn(views, data.panel)) return data.panel;
    if (Array.isArray(result) && result.length) return result[0]?.report ? 'quarantine' : 'skills';
    if (result?.report) return 'quarantine';
    if (Array.isArray(result?.danger)) return 'skills';
    if (typeof result?.intact === 'boolean') return 'audit';
    if (typeof result?.totalScore === 'number') return 'canary';
    if (typeof result?.diff === 'string') return 'distill';
    if (typeof result?.url === 'string') return 'dashboard';
  }

  function render(data) {
    const result = data?.result;
    const view = views[viewFor(data ?? {}, result)];
    const [heading, draw] = view ?? ['SkillGuard'];
    title.textContent = heading;
    notice.textContent = '';
    linkId = undefined;
    body.replaceChildren();
    if (draw && result != null) draw(result);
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
