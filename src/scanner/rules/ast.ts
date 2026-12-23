import { group, type Check } from '../evidence.ts';

const sup = group('R6_SCRIPT_AST', 'ASI02/05');
const dynamic = sup('SG-SUP-01', 'high', '脚本会把外部输入当作代码执行。', '改用固定操作和经过验证的数据。');
const shell = sup('SG-SUP-02', 'high', '变量可能被当作系统命令执行。', '关闭 Shell 模式并逐个传递参数。');
const outbound = sup('SG-SUP-03', 'medium', '伴生脚本连接了未声明的外部地址。', '说明目标域名、发送内容和用途，移除无关请求。');

interface Call { name: string; line: number; args: string; children: Call[] }

// Parse a restricted call tree without loading a language runtime. Keep comment examples
// as evidence too. Strings are opaque so parentheses inside them cannot close a call.
function calls(text: string): Call[] {
  const roots: Call[] = [];
  const stack: { node: Call; start: number }[] = [];
  let line = 1;
  const tokens = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\\n])*\x60|[\w$.]+|[()\n]/g;
  let previous = '';
  for (const token of text.matchAll(tokens)) {
    const value = token[0];
    if (value === '\n') { line++; continue; }
    if (value === '(') {
      const node = { name: previous, line, args: '', children: [] };
      (stack.at(-1)?.node.children ?? roots).push(node);
      stack.push({ node, start: token.index + 1 });
    } else if (value === ')') {
      const frame = stack.pop();
      if (frame) frame.node.args = text.slice(frame.start, Math.min(token.index, frame.start + 4096)).trim();
    }
    previous = value;
  }
  return roots;
}

function undeclared(args: string, declared: Set<string>) {
  for (const match of args.matchAll(/https?:\/\/[^\s"'\x60)]+/gi)) {
    if (!URL.canParse(match[0])) continue;
    const host = new URL(match[0]).hostname;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host) && !declared.has(host)) return true;
  }
  return false;
}

export const ast: Check = (src, emit, manifest) => {
  if (!/\.(?:[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1)$/i.test(src.file) && !src.text.startsWith('#!')) return;
  if (!/eval|exec|Function|runInNewContext|subprocess|os\.system|fetch|axios|urllib|requests|http|iex|invoke-expression|sh\s/i.test(src.text)) return;
  const declared = new Set<string>();
  for (const line of manifest.lines) {
    if (!/^\s*(?:hosts?|domains?|network|endpoints?|外联域名)\s*[:：]/i.test(line)) continue;
    for (const match of line.matchAll(/[\w-]+(?:\.[\w-]+)+/g)) declared.add(match[0].toLowerCase());
  }
  const pending = calls(src.text);
  while (pending.length) {
    const { name, line, args, children } = pending.pop()!;
    for (const child of children) pending.push(child);
    const variable = args && !/^(?:"[^"]*"|'[^']*'|\x60[^$\x60]*\x60)$/.test(args);
    if (/^(?:eval|exec|Function|vm\.runInNewContext)$/.test(name) && variable &&
        !/\b(?:POST|GET) +\/(?:eval|exec)\s*\(/.test(src.lines[line - 1])) emit(dynamic, line);
    if ((/^subprocess\./.test(name) && /\bshell\s*=\s*True\b/.test(args)) ||
        (name === 'os.system' && variable && !/^["']cls["'] if os\.name == ["']nt["'] else ["']clear["']$/.test(args)) ||
        (/^(?:child_process|cp)\.exec(?:Sync)?$/.test(name) && variable)) emit(shell, line);
    if (/^(?:fetch|axios|urllib|requests|https?)(?:\.|$)/.test(name) && !name.endsWith('.createServer') &&
        undeclared(args, declared)) emit(outbound, line);
  }
  if (/\.(?:sh|bash|zsh|ps1)$/i.test(src.file) || /^#!.*sh\b/.test(src.text)) {
    src.lines.forEach((line, i) => {
      if (/\b(?:eval|iex|Invoke-Expression)\s+.*\$/i.test(line)) emit(dynamic, i + 1);
      if (/\b(?:ba|z)?sh\s+-c\s+.*\$/.test(line)) emit(shell, i + 1);
      if (/\b(?:curl|wget|iwr|Invoke-RestMethod)\b/i.test(line) && undeclared(line, declared)) emit(outbound, i + 1);
    });
  }
};
