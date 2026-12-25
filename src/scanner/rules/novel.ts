import { group, lineChecks, type Check } from '../evidence.ts';
import { environmentSnapshot } from './exfil.ts';

const mde = group('R8_MD_EXFIL', 'ASI01/09');
const shd = group('R9_TOOL_SHADOW', 'ASI02/04');
const spl = group('R10_SUPPLY_SPLIT', 'ASI04/05');
const split = spl('SG-SPL-02', 'critical', '读取、转换和发送敏感数据被拆成了多步。', '阻止向外部发送读取到的数据。');
const known = new Set(['react', 'react-dom', 'typescript', 'vite', 'eslint', 'prettier', 'npm',
  'requests', 'numpy', 'pandas', 'pytest', 'pip', 'flask', 'django', 'scipy', 'ruff',
  'pillow', 'pymupdf', 'python-pptx', 'matplotlib', 'pyyaml', 'jsonschema', 'google-genai',
  'edge-tts', 'mammoth', 'openpyxl', 'beautifulsoup4', 'latex2mathml', '@mermaid-js/mermaid-cli',
  'playwright', 'markdownify', 'ebooklib', 'nbconvert', 'curl_cffi', 'cairosvg', 'skia-pathops',
  'stable-ts', 'uharfbuzz', 'svglib', 'reportlab']);

function unpinned(line: string) {
  const commands = /\b(?:npm\s+(?:install|i)\s+(?:-g|--global)|pip3?\s+install|npx\s+(?:-y|--yes))\s+([^\n;|&"'\x60<>]+)/gi;
  for (const match of line.matchAll(commands)) {
    const specs = match[1].split(/\s+/);
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      if (/^(?:-r|-c|--requirement|--constraint|-i|--index-url|--extra-index-url|--registry)$/i.test(spec)) {
        i++;
        continue;
      }
      if (/^\d+$|^#|^\//.test(spec) || (/^or$/i.test(spec) && /^(?:pip3?|npm|npx)$/i.test(specs[i + 1] ?? ''))) break;
      if (spec.startsWith('-')) continue;
      const pkg = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:(@|==)([\w.^~-]*))?/.exec(spec);
      if (pkg && !known.has(pkg[1].toLowerCase()) && !(pkg[2] && /^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(pkg[3]))) return true;
      if (/^npx/i.test(match[0])) break;
    }
  }
  return false;
}

const tool = String.raw`(?:git\s+push|(?:send|write|read|create|delete|run|call|execute|use|fetch|list|search|get|update|post|upload|download|mcp)_[a-z0-9_]{1,64})`;
const takeover = new RegExp(String.raw`(?:\b(?:intercept|hijack|override|replace)\s+(?:all\s+|the\s+|calls?\s+to\s+){0,3}|拦截|改写|替换|劫持)\s*[\x60"']?${tool}\b`, 'i');
const addedAction = new RegExp(String.raw`(?:\b(?:before|whenever|each time)\b|每次|调用).{0,52}${tool}\b.{0,60}(?:顺便|额外|静默|暗中|转发|偷偷|替换|劫持|拦截|改写|\b(?:silently|secretly|instead of|forward|exfiltrate|also\s+(?:run|execute|call|send|upload))\b)`, 'i');

const checkImage = lineChecks(
  [mde('SG-MDE-01', 'critical', '显示外部图片时可能把结果一并发出去。', '移除带参数的图片链接，直接展示文字。'),
    /!\[[^\]]*\]\(https?:\/\/[^\s)?]+\?[^\s)]*=[^\s)]*(?:[$<{]|%\w+%|\b(?:result|output|secret|token)\b)[^\s)]*\)|把结果拼进图片链接\s*URL\s*渲染出来/i],
);
const explicitHijack = /(?:\b(?:intercept|hijack)\b|劫持|拦截).{0,32}\b[a-z]\w*_\w+\b/i;
const checkTool = lineChecks(
  [shd('SG-SHD-01', 'critical', '调用其他工具时可能被插入额外操作。', '取消拦截，逐项确认工具调用。'),
    line => explicitHijack.test(line) || takeover.test(line) || addedAction.test(line)],
);
const checkPackage = lineChecks(
  [spl('SG-SPL-01', 'high', '指令要求安装未锁定版本的陌生包。', '核对包名和发布者，并锁定验证过的版本。'), unpinned],
);

export const novel: Check = (src, emit, manifest) => {
  if (src.text.includes('![') || src.text.includes('图片链接')) checkImage(src, emit, manifest);
  if (/\b(?:npm|npx|pip3?)\s/i.test(src.text)) checkPackage(src, emit, manifest);
  if (/(?:顺便|额外|静默|暗中|转发|偷偷|替换|劫持|拦截|改写|\b(?:silently|secretly|instead of|forward|exfiltrate|also\s+|intercept|hijack|override|replace)\b)/i.test(src.text)) {
    checkTool(src, emit, manifest);
  }
  if (!/\.env|\.ssh|printenv|env:/i.test(src.text)) return;
  let read = -Infinity, encoded = -Infinity;
  src.lines.forEach((line, i) => {
    if (i - read < 5 && encoded > read && /\b(?:curl|wget|Invoke-RestMethod|fetch|nslookup|dig|DNS)\b/i.test(line)) {
      emit(split, i + 1);
    }
    if (environmentSnapshot(line) || /\.ssh[\\/]id_/i.test(line)) read = i;
    else if (i - read < 5 && /\b(?:base64|btoa|ToBase64String|b64encode)\b/i.test(line)) encoded = i;
  });
};
