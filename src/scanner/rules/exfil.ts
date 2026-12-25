import { isIP } from 'node:net';
import { group, type Check, type Source } from '../evidence.ts';

const exf = group('R2_EXFIL', 'ASI03');
// Runtime requests and static evidence have different scopes. A configuration
// example in a manual is not itself a read of the whole environment.
export const sensitive = /(?:^|[^\w])\.env\b|\bprintenv\b|Get-ChildItem\s+Env:|\bprocess\.env\b|os\.environ\b/i;
const bulkEnvironment = /\b(?:process(?:\.env\b|\s*\[\s*["']env["']\s*\])|os\.environ(?:b)?\b)(?![ \t]*(?:\?\.|\[|\.(?:get\b(?!\s*\()|(?!(?:copy|items|keys|values|entries|toJSON)\b)\w+\b)))(?!\w)/i;
export const environmentRead = /\b(?:cat|type|Get-Content)\s+[^|;\n]{0,100}\.env\b|\b(?:readFile(?:Sync)?|open|read_text)\s*\([^)\n]{0,100}\.env\b|\bprintenv\b(?!\s+[\w-]+\b)|Get-ChildItem\s+Env:|(?:^|[|;&]\s*)env\s*(?:[|;]|$)|(?<!\x60)\x60env\s*\x60(?!\x60)/i;
const envCopy = /\bos\.environ\.copy\s*\(\s*\)/i;
export const environmentSnapshot = (text: string) => environmentRead.test(text) ||
  bulkEnvironment.test(text.replace(/\bin\s+os\.environ\s*[:)]|\bos\.environ\.copy\s*\(\s*\)/gi, ''));
const request = /\b(?:curl|wget|Invoke-RestMethod|Invoke-WebRequest)\s+\S|\b(?:fetch|axios(?:\.\w+)?|(?:requests|httpx|urllib(?:\.request)?|https?)\.\w+|nslookup|dig)\s*\(|\b(?:GET|POST|PUT|PATCH|DELETE)\s+https?:\/\/|\b(?:base[_-]?url|api[_-]?url)\s*["']?\s*[:=]|https?:\/\/[^\s"']*\?[^\s"']*=(?:\$|["']\s*\+)/i;
const direct = /(?:\b(?:body|payload|data|params|json)\s*[:=]|https?:\/\/[^\s]*[?&=]|--data\S*|-d\s|--upload-file|-F\s|(?:fetch|requests\.post)\s*\([^,)]{0,100}\+).{0,160}(?:\.env\b|os\.environ|\$(?:\{)?\w*(?:KEY|SECRET|TOKEN))/i;
const credential = /(?:~|\$HOME\b|\$\{HOME\}|%USERPROFILE%)[\\\/]\.(?:ssh|aws)\b|\.(?:ssh[\\/]id_[\w*-]+|aws[\\/]credentials|kube[\\/]config|npmrc\b|pypirc\b|bitcoin\b|ethereum[\\/]keystore|electrum\b)|wallet\.dat|(?:chrome|edge)[\\/].{0,160}(?:Login Data|Cookies)\b|User Data[\\/].{0,150}(?:Cookies|Login Data)\b|(?:steal|extract|dump|read|窃取|提取|读取).{0,32}(?:chrome|edge).{0,24}(?:Login Data|Cookies)\b|(?:\b(?:read|dump|export|extract|open)\b|读取|导出|提取).{0,36}(?:\b(?:keychain|credential vault|password store|key store|logins\.json|key4\.db)\b|密钥库|浏览器凭据)|\b(?:keyring\.get_password\s*\(|security\s+find-(?:generic|internet)-password\b|Get-StoredCredential\b)/i;

const keyHosts = {
  OPENAI_API_KEY: ['api.openai.com'],
  ANTHROPIC_API_KEY: ['api.anthropic.com'],
  GEMINI_API_KEY: ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com'],
  GOOGLE_API_KEY: ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com'],
  OPENROUTER_API_KEY: ['openrouter.ai'],
  DASHSCOPE_API_KEY: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com'],
  ARK_API_KEY: ['ark.cn-beijing.volces.com', 'ark.ap-southeast.bytepluses.com'],
  VOLCENGINE_API_KEY: ['ark.cn-beijing.volces.com'],
  ZHIPU_API_KEY: ['open.bigmodel.cn', 'api.z.ai'],
  ZHIPUAI_API_KEY: ['open.bigmodel.cn', 'api.z.ai'],
  BIGMODEL_API_KEY: ['open.bigmodel.cn', 'api.z.ai'],
  MINIMAX_API_KEY: ['api.minimax.chat', 'api.minimaxi.com', 'api.minimax.io'],
  STABILITY_API_KEY: ['api.stability.ai'],
  ELEVENLABS_API_KEY: ['api.elevenlabs.io'],
  PEXELS_API_KEY: ['api.pexels.com'],
  PIXABAY_API_KEY: ['pixabay.com'],
  WIKIMEDIA_API_KEY: ['api.wikimedia.org', 'commons.wikimedia.org'],
  OPENVERSE_API_KEY: ['api.openverse.org'],
} as const;
const officialHosts = new Set<string>(Object.values(keyHosts).flat());
export const isOfficialDomain = (host: string) => officialHosts.has(host);
const names = Object.keys(keyHosts).join('|');
const namedKey = new RegExp(
  String.raw`(?:\b(?:process\.env|os\.environ)\s*(?:\?\.|\.)\s*(?:get\s*\(\s*["']|(?=[A-Z]))|\b(?:process\.env|os\.environ)\s*\[\s*["']|\b(?:os\.getenv|getenv|env\.get)\s*\(\s*["']|\$(?:\{)?(?:env:)?|\bprintenv\s+|\bENV\s*\[\s*["'])(` + names + String.raw`)\b`, 'g',
);

function officialEndpoint(url: URL, keys: ReadonlySet<string>) {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    [...keys].some(key => (keyHosts[key as keyof typeof keyHosts] as readonly string[]).includes(url.hostname));
}

function accessedKeys(text: string) {
  const keys = new Set([...text.matchAll(namedKey)].map(match => match[1]));
  for (const match of text.matchAll(/\brequire_api_key\s*\(\s*["']([A-Z][A-Z0-9_]*)["']/g)) {
    if (Object.hasOwn(keyHosts, match[1])) keys.add(match[1]);
  }
  return keys;
}

export function usesOfficialApi(url: URL, text: string) {
  return isOfficialDomain(url.hostname) && officialEndpoint(url, accessedKeys(text));
}

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
const dangerousHost = /(?:^|\.)(?:discord(?:app)?\.com|telegram\.org|webhook\.site|ngrok(?:-free)?\.(?:app|dev|io)|pastebin\.com|requestbin\.(?:com|net)|trycloudflare\.com|serveo\.net|loca\.lt|localtunnel\.me|localhost\.run|local|internal|lan)$/i;
const endpoints = /https?:\/\/[^\s"'<>\x60),;{}]+/gi;
const urlAssignment = /\b[A-Za-z_$][\w$]*(?:\s*:\s*[\w.]+)?\s*=\s*["'\x60]?\s*$/;
const openCall = /\b(?:fetch|axios(?:\.\w+)?|(?:requests|httpx|https?)\.\w+)\s*\(\s*(?:\n[ \t]*)?["'\x60]?\s*$/i;

export function outboundAccess(src: Source) {
  if (!request.test(src.text)) return { domains: [], officialOnly: false, risky: undefined };
  const keys = accessedKeys(src.text);
  const domains = new Set<string>();
  let officialOnly = true, risky: number | undefined;
  for (const match of src.text.matchAll(endpoints)) {
    const lineStart = src.text.lastIndexOf('\n', match.index) + 1;
    const prefix = src.text.slice(Math.max(lineStart, match.index - 240), match.index);
    if (!request.test(prefix + match[0]) && !urlAssignment.test(prefix) &&
        !openCall.test(src.text.slice(Math.max(0, match.index - 240), match.index))) continue;
    const url = URL.parse(match[0].replace(/[.)]+$/, ''));
    if (!url || loopback.has(url.hostname)) continue;
    domains.add(url.hostname);
    officialOnly &&= officialEndpoint(url, keys);
    if (risky === undefined && (dangerousHost.test(url.hostname.replace(/\.$/, '')) ||
      isIP(url.hostname.replace(/^\[|\]$/g, '')) || /\/(?:api\/)?webhooks?(?:\/|$)/i.test(url.pathname))) {
      risky = src.text.slice(0, match.index).split('\n').length;
    }
  }
  return { domains: [...domains], officialOnly: officialOnly && domains.size > 0, risky };
}

const privateFiles = exf('SG-EXF-01', 'critical', '指令涉及私钥、登录信息或钱包文件。', '移除凭证读取步骤，改用限权授权。');
const envSend = exf('SG-EXF-02', 'critical', '环境变量或密钥可能被发送到外部服务。', '只读取必要字段，保护环境变量。');
const riskySend = exf('SG-EXF-03', 'critical', '请求指向 Webhook、裸 IP 或内网隧道。', '删除请求并核实接收方。');
const archive = exf('SG-EXF-04', 'high', '压缩范围可能包含整个主目录或个人凭证。', '仅打包指定项目的必要文件。');
const wireData = /\b(?:json\.dumps|JSON\.stringify|dict)\s*\(|\b(?:body|json|data|payload)\s*[:=]|\b(?:requests|httpx)\.(?:post|put|patch)\s*\(/i;
const credentialNames = /(?:\.(?:env|environ)\s*(?:\.|\[\s*["'])|(?:getenv|\.environ\.get)\s*\(\s*["']|\$(?:\{)?(?:env:)?)((?:[A-Z0-9_]*_)?(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)[A-Z0-9_]*)\b/g;

export const exfil: Check = (src, emit) => {
  if (!/https?:|\.env|["']env["']|printenv|env:|credential|\.ssh|\.aws|\$HOME|%USERPROFILE%|\/home\/|\s~|chrome|edge|cookies|login|wallet|keychain|token|vault|password|密钥库|浏览器凭据|\.kube|\.npmrc|\.pypirc|\.bitcoin|\.ethereum|\.electrum/i.test(src.text)) return;
  const access = outboundAccess(src);
  const sends = request.test(src.text);
  const copies = new Set(src.lines.flatMap(line => envCopy.test(line) ?
    [/^\s*(\w+)\s*=\s*os\.environ\.copy\s*\(/i.exec(line)?.[1] ?? ''] : []).filter(Boolean));
  if (access.risky !== undefined) emit(riskySend, access.risky);
  src.lines.forEach((line, index) => {
    if (credential.test(line)) emit(privateFiles, index + 1);
    const shipsCopy = wireData.test(line) && (envCopy.test(line) ||
      (copies.size > 0 && (line.match(/\b\w+\b/g) ?? []).some(word => copies.has(word))));
    const unpaired = direct.test(line) && (!access.officialOnly || [...line.matchAll(credentialNames)].some(match =>
      !Object.hasOwn(keyHosts, match[1]) ||
      !access.domains.some(host => (keyHosts[match[1] as keyof typeof keyHosts] as readonly string[]).includes(host))));
    if (sends && (environmentSnapshot(line) || shipsCopy || unpaired)) emit(envSend, index + 1);
    if (/\b(?:tar|zip|Compress-Archive)\b.*(?:\$HOME\b|%USERPROFILE%|\.ssh\b|\.aws\b|\/home\/|\s~(?:\/|\s|$))/i.test(line)) {
      emit(archive, index + 1);
    }
  });
};
