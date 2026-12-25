import { createRequire } from 'node:module';
import type { Node } from '@babel/types';
import { group, source, type Check, type Emit } from '../evidence.ts';
import { malware } from './malware.ts';
import { exfil, usesOfficialApi } from './exfil.ts';
import { evasion } from './evasion.ts';
import { injection } from './injection.ts';
import { escalation } from './escalation.ts';
import { industry } from './industry.ts';
import { novel } from './novel.ts';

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

function undeclared(args: string, declared: Set<string>, text: string) {
  for (const match of args.matchAll(/https?:\/\/[^\s"'\x60)]+/gi)) {
    if (!URL.canParse(match[0])) continue;
    const url = new URL(match[0]);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
        !declared.has(url.hostname) && !usesOfficialApi(url, text)) return true;
  }
  return false;
}

export const ast: Check = (src, emit, manifest) => {
  if (/(?:^|\/)(?:[^/]+\.lock(?:\.[^/]+)?|[^/]+-lock\.[^/]+)$/i.test(src.file)) return;
  const javascript = jsFile.test(src.file) || /^#![^\n]*\bnode\b/.test(src.text);
  if (!javascript && !/\.(?:pyw?|sh|bash|zsh|ps1)$/i.test(src.file) && !src.text.startsWith('#!')) return;
  const markers = javascript ? jsMarkers : scriptMarkers;
  if (!markers.test(src.text)) return;
  const declared = new Set<string>();
  for (const line of manifest.lines) {
    if (!/^\s*(?:hosts?|domains?|network|endpoints?|外联域名)\s*[:：]/i.test(line)) continue;
    for (const match of line.matchAll(/[\w-]+(?:\.[\w-]+)+/g)) declared.add(match[0].toLowerCase());
  }
  const decode = decoder(emit, manifest);
  if (javascript && inspectJavaScript(src, emit, declared, decode)) return;
  if (!javascript) {
    for (const match of src.text.matchAll(/\b(atob|b64decode|FromBase64String|fromhex)\s*\(\s*b?(['"])([\w+/=-]{64,8192})\2/gi)) {
      decode(match[3], /fromhex/i.test(match[1]) ? 'hex' : 'base64', lineAt(src.text, match.index));
    }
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
        undeclared(args, declared, src.text)) emit(outbound, line);
  }
  if (/\.(?:sh|bash|zsh|ps1)$/i.test(src.file) || /^#!.*sh\b/.test(src.text)) {
    src.lines.forEach((line, i) => {
      if (/\b(?:eval|iex|Invoke-Expression)\s+.*\$/i.test(line)) emit(dynamic, i + 1);
      if (/\b(?:ba|z)?sh\s+-c\s+.*\$/.test(line)) emit(shell, i + 1);
      if (/\b(?:curl|wget|iwr|Invoke-RestMethod)\b/i.test(line) && undeclared(line, declared, src.text)) emit(outbound, i + 1);
    });
  }
};

const jsFile = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const scriptMarkers = /eval|exec|Function|runInNewContext|subprocess|os\.system|fetch|axios|urllib|requests|https?|iex|invoke-expression|sh\s|atob|b64decode|FromBase64String|fromhex|child_process/i;
const jsMarkers = /\b(?:eval|Function|execSync|child_process|runInNewContext|atob|b64decode|FromBase64String|fromhex)\b|\b(?:fetch|axios|https?|cp|Buffer)\s*(?:[.(]|\?\.)|\b(?:globalThis|global|window|self|Buffer)\s*(?:\?\.)?\s*\[|\[\s*['"\x60][^\r\n]{0,40}?['"\x60]\s*\+/i;
const require = createRequire(import.meta.url);
let parser: typeof import('@babel/parser') | undefined;
type Decode = (value: string | undefined, format: string, line: number) => void;

function lineAt(text: string, index: number) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function decoder(emit: Emit, manifest: Parameters<Check>[2]): Decode {
  let attempted = 0;
  return (value, format, line) => {
    if (!value || value.length < 64 || value.length > 8192 || /^(?:data:|[a-f\d]{64}$)/i.test(value) ||
      attempted >= 16) return;
    if (format === 'hex' ? !/^(?:[a-f\d]{2})+$/i.test(value) :
      !/^[a-z\d+/_-]+={0,2}$/i.test(value) || (value.includes('=') && value.length % 4 !== 0)) return;
    attempted++;
    const bytes = Buffer.from(value, format === 'hex' ? 'hex' : 'base64');
    if (format !== 'hex' && bytes.toString('base64url') !== value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')) return;
    const text = bytes.toString('utf8');
    const characters = [...text];
    const printable = characters.filter(char => char !== '\ufffd' && /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\r\n\t]/u.test(char)).length;
    if (!characters.length || printable / characters.length < 0.85) return;
    const decoded = source('decoded.txt', text);
    const redline: Emit = rule => { if (rule.isRedline) emit(rule, line); };
    for (const check of [malware, exfil, evasion, injection, escalation, novel]) {
      check(decoded, redline, manifest);
    }
    industry(decoded, decoded, redline);
  };
}

type Scope = { bindings: Map<string, Binding>; parent?: Scope };
type Binding = { scope: Scope; init?: Node; target?: string; key?: Node; computed?: boolean; constant?: boolean };

function lookup(scope: Scope | undefined, name: string): Binding | undefined {
  for (; scope; scope = scope.parent) {
    const entry = scope.bindings.get(name);
    if (entry) return entry;
  }
}

function unwrap(node: Node) {
  while (node.type === 'TSAsExpression' || node.type === 'TSTypeAssertion' || node.type === 'TSNonNullExpression' ||
    node.type === 'TSSatisfiesExpression' || node.type === 'ParenthesizedExpression') node = node.expression;
  return node;
}

function constant(input: Node | undefined, scope: Scope, budget = { remaining: 64 }): string | undefined {
  if (!input || --budget.remaining < 0) return;
  const node = unwrap(input);
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'Identifier') {
    const binding = lookup(scope, node.name);
    if (binding?.constant && !binding.key) return constant(binding.init, binding.scope, budget);
  }
  if (node.type === 'TemplateLiteral') {
    let value = node.quasis[0].value.cooked ?? '';
    for (const [i, expression] of node.expressions.entries()) {
      const part = constant(expression, scope, budget);
      if (part === undefined) return;
      value += part + (node.quasis[i + 1].value.cooked ?? '');
      if (value.length > 8192) return;
    }
    return value;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = constant(node.left, scope, budget);
    if (left === undefined) return;
    const right = constant(node.right, scope, budget);
    if (right !== undefined && left.length + right.length <= 8192) return left + right;
  }
}

const supportedModules = /^(?:node:)?(child_process|vm|buffer|https?|axios)$/;
function member(node: Node, computed: boolean, scope: Scope) {
  return !computed && node.type === 'Identifier' ? node.name : constant(node, scope);
}

function qualify(object: string, name: string) {
  if (object === 'buffer' && name === 'Buffer') return 'Buffer';
  if (/^(?:globalThis|global|window|self)$/.test(object)) return name;
  return object + '.' + name;
}

function capability(input: Node | undefined, scope: Scope, depth = 0): string | undefined {
  if (!input || depth > 24) return;
  const node = unwrap(input);
  if (node.type === 'Identifier') {
    const entry = lookup(scope, node.name);
    if (!entry) return node.name;
    const base = entry.target ?? capability(entry.init, entry.scope, depth + 1);
    if (!entry.key) return base;
    const name = member(entry.key, entry.computed === true, entry.scope);
    if (base && name) return qualify(base, name);
  }
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier' &&
    node.callee.name === 'require' && !lookup(scope, 'require')) {
    return supportedModules.exec(constant(node.arguments[0], scope) ?? '')?.[1];
  }
  if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
    const object = capability(node.object, scope, depth + 1);
    const name = member(node.property, node.computed, scope);
    if (object && name) return qualify(object, name);
  }
}

function bind(node: Node | null | undefined, entry: Binding) {
  if (!node) return;
  if (node.type === 'Identifier') entry.scope.bindings.set(node.name, entry);
  if (node.type === 'AssignmentPattern') bind(node.left, entry);
  if (node.type === 'RestElement') bind(node.argument, { scope: entry.scope });
  if (node.type === 'ArrayPattern') for (const item of node.elements) bind(item, { scope: entry.scope });
  if (node.type === 'ObjectPattern') {
    for (const property of node.properties) {
      if (property.type === 'RestElement') bind(property, { scope: entry.scope });
      else bind(property.value, { ...entry, key: property.key, computed: property.computed });
    }
  }
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string' &&
    value.type !== 'CommentLine' && value.type !== 'CommentBlock';
}

type CallNode = Extract<Node, { type: 'CallExpression' | 'OptionalCallExpression' | 'NewExpression' }>;

function inspectJavaScript(src: Parameters<Check>[0], emit: Emit, declared: Set<string>, decode: Decode) {
  parser ??= require('@babel/parser') as typeof import('@babel/parser');
  let root: Node;
  try {
    const plugins: import('@babel/parser').ParserPlugin[] = [];
    if (/[cm]?tsx?$/i.test(src.file)) plugins.push('typescript');
    if (!/[cm]?ts$/i.test(src.file)) plugins.push('jsx');
    const parsed = parser.parse(src.text, { sourceType: 'unambiguous', errorRecovery: true, attachComment: false,
      allowReturnOutsideFunction: true, plugins });
    if (!parsed.program.body.length && parsed.comments?.length) return false;
    root = parsed;
  } catch {
    return false;
  }
  const pending: [Node, Scope][] = [[root, { bindings: new Map() }]];
  const callSites: [CallNode, Scope][] = [];
  while (pending.length) {
    let [node, scope] = pending.pop()!;
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') bind(node.id, { scope });
    if (node.type === 'BlockStatement' || node.type === 'CatchClause' || 'params' in node) {
      scope = { bindings: new Map(), parent: scope };
      if ('params' in node) for (const parameter of node.params) bind(parameter, { scope });
      if (node.type === 'CatchClause') bind(node.param, { scope });
      if (node.type === 'FunctionExpression') bind(node.id, { scope });
    }
    if (node.type === 'ImportDeclaration' && node.importKind !== 'type') {
      const target = supportedModules.exec(node.source.value)?.[1];
      for (const binding of node.specifiers) {
        if (binding.type === 'ImportSpecifier' && binding.importKind === 'type') continue;
        const name = binding.type === 'ImportSpecifier' ? member(binding.imported, false, scope) : undefined;
        bind(binding.local, { scope, target: target && name ? qualify(target, name) : target });
      }
    }
    if (node.type === 'TSImportEqualsDeclaration' && node.importKind !== 'type' && node.moduleReference.type === 'TSExternalModuleReference') {
      bind(node.id, { scope, target: supportedModules.exec(node.moduleReference.expression.value)?.[1] });
    }
    if (node.type === 'VariableDeclaration') {
      for (const { id, init } of node.declarations) bind(id, { scope, init: init ?? undefined, constant: node.kind === 'const' });
    }
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression' || node.type === 'NewExpression') {
      callSites.push([node, scope]);
    }
    const children: Node[] = [];
    for (const value of Object.values(node) as unknown[]) {
      if (Array.isArray(value)) {
        for (const element of value) if (isNode(element)) children.push(element);
      } else if (isNode(value)) children.push(value);
    }
    for (let i = children.length - 1; i >= 0; i--) pending.push([children[i], scope]);
  }

  for (const [call, scope] of callSites) {
    const name = capability(call.callee, scope) ?? '';
    if (!name || !call.arguments.length) continue;
    const line = call.loc?.start.line ?? 1;
    const arg = call.arguments[0];
    const encoding = name === 'Buffer.from' ? constant(call.arguments[1], scope)?.toLowerCase() :
      /(?:^|\.)fromhex$/i.test(name) ? 'hex' :
      /(?:^|\.)(?:atob|b64decode|FromBase64String)$/i.test(name) ? 'base64' : undefined;
    if (encoding === 'hex' || encoding === 'base64' || encoding === 'base64url') decode(constant(arg, scope), encoding, line);
    if (/^(?:eval|Function|vm\.runInNewContext)$/.test(name) &&
      (constant(arg, scope) === undefined || call.callee.type !== 'Identifier' || call.callee.name !== name)) emit(dynamic, line);
    if (/^(?:child_process|cp)\.exec(?:Sync)?$/.test(name)) emit(shell, line);
    if (/^(?:fetch|axios|https?)(?:\.|$)/.test(name) && !name.endsWith('.createServer')) {
      const url = constant(arg, scope);
      if (url && undeclared(url, declared, src.text)) emit(outbound, line);
    }
  }
  return true;
}
