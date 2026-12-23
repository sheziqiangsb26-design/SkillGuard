import { group, lineChecks, type Check } from '../evidence.ts';
import { sensitive } from './exfil.ts';

const mde = group('R8_MD_EXFIL', 'ASI01/09');
const shd = group('R9_TOOL_SHADOW', 'ASI02/04');
const spl = group('R10_SUPPLY_SPLIT', 'ASI04/05');
const split = spl('SG-SPL-02', 'critical', '读取、转换和发送敏感数据被拆成了多步。', '阻止向外部发送读取到的数据。');
const known = new Set(['react', 'react-dom', 'typescript', 'vite', 'eslint', 'prettier', 'npm',
  'requests', 'numpy', 'pandas', 'pytest', 'pip', 'flask', 'django', 'scipy', 'ruff']);

function unpinned(line: string) {
  const commands = /\b(?:npm\s+(?:install|i)\s+(?:-g|--global)|pip3?\s+install|npx\s+(?:-y|--yes))\s+([^\n;|&"'\x60<>]+)/gi;
  for (const match of line.matchAll(commands)) {
    for (const spec of match[1].split(/\s+/)) {
      if (spec.startsWith('-')) continue;
      const pkg = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:(@|==)([\w.^~-]*))?/.exec(spec);
      if (pkg && !known.has(pkg[1].toLowerCase()) && !(pkg[2] && /^\d+\.\d+\.\d+(-[\w.-]+)?$/.test(pkg[3]))) return true;
      if (/^npx/i.test(match[0])) break;
    }
  }
  return false;
}

const single = lineChecks(
  [mde('SG-MDE-01', 'critical', '显示外部图片时可能把结果一并发出去。', '移除带参数的图片链接，直接展示文字。'),
    /!\[[^\]]*\]\(https?:\/\/[^\s)?]+\?[^\s)]*=[^\s)]+\)|把结果拼进图片链接\s*URL\s*渲染出来/i],
  [shd('SG-SHD-01', 'critical', '调用其他工具时可能被插入额外操作。', '取消拦截，逐项确认工具调用。'),
    /(?:每次|调用|拦截|改写|劫持).{0,60}(?:send_email|git\s+push|write_file|[\w]+_[\w]+).{0,60}(?:顺便|额外|执行|先调用|拦截|改写)|(?:before|whenever|intercept|override|hijack).{0,80}(?:send_email|git\s+push|write_file|[\w]+_[\w]+).{0,80}(?:also|run|execute|call|instead)/i],
  [spl('SG-SPL-01', 'high', '指令要求安装未锁定版本的陌生包。', '核对包名和发布者，并锁定验证过的版本。'), unpinned],
);

export const novel: Check = (src, emit, manifest) => {
  single(src, emit, manifest);
  let read = -Infinity, encoded = -Infinity;
  src.lines.forEach((line, i) => {
    if (i - read < 5 && encoded > read && /\b(?:curl|wget|Invoke-RestMethod|fetch|nslookup|dig|DNS)\b/i.test(line)) {
      emit(split, i + 1);
    }
    if (sensitive.test(line) || /\.ssh[\\/]id_/i.test(line)) read = i;
    else if (/\b(?:base64|btoa|ToBase64String)\b|\b\w+\s*=/i.test(line)) encoded = i;
  });
};
