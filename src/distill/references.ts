import { lstatSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { LocalError } from '../core/local-error.ts';
import { checkedPath, readOptional, within } from '../core/storage.ts';
import { estimateTokens } from '../scanner/bloat.ts';
import { scanRuleText } from '../scanner/index.ts';

export const maxReferenceBytes = 256 * 1024;
const rootFolder = /^(?:references|static)\//i;
const markdownFile = /\.md$/i;
const localPath = /^(?:\.{1,2}[\\/]|(?:[\p{L}\p{N}_.-]+[\\/])+)[^:]*$/u;
const bareFile = /^[\p{L}\p{N}_.-]+\.(?:md|mdx|txt|py|r|js|ts|json|ya?ml|toml|css|pdf|sh)$/iu;
const tokens = /[^\s"'\x60<>()\[\]{};,=]+/gu;

function pathToken(token: string) {
  return token.replace(/^[*!]+|[。．，、；：.!]+$/gu, '')
    .replace(/%(2e|2f|5c)/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\/g, '/').replace(/[#?].*$/, '');
}

export function hasLocalReference(line: string) {
  return [...line.matchAll(tokens)].some(match => {
    const path = pathToken(match[0]);
    const offset = match.index ?? 0;
    return localPath.test(path) || (bareFile.test(path) && /\]\(\s*<?$/.test(line.slice(0, offset)));
  });
}

function isInvalidLocalRef(ref: string): boolean {
  if (/[<>*?:|"{}]/.test(ref)) return true;
  const parts = ref.split('/');
  for (const part of parts) {
    if (!part) return true;
    if (part !== '.' && part !== '..' && /[. ]$/.test(part)) return true;
  }
  return false;
}

function referencePaths(path: string, dir: string, text: string) {
  const paths = new Set<string>();
  let fence = '';
  for (const line of text.replace(/<!--[^]*?(?:-->|$)/g, '').split(/\r\n?|\n/)) {
    const marker = /^\s{0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      continue;
    }
    if (fence) continue;
    for (const match of line.matchAll(tokens)) {
      const ref = pathToken(match[0]);
      if (!markdownFile.test(ref) || !(localPath.test(ref) || (path !== resolve(dir, 'SKILL.md') && bareFile.test(ref)))) continue;
      if (isAbsolute(ref)) throw new LocalError('蒸馏参考文件必须位于当前技能目录内。');
      if (isInvalidLocalRef(ref)) continue;
      const target = resolve(rootFolder.test(ref) ? dir : dirname(path), ref);
      if (!within(dir, target)) throw new LocalError('蒸馏参考文件路径越界。');
      if (rootFolder.test(relative(dir, target).split(sep).join('/'))) paths.add(target);
    }
  }
  return paths;
}

const numberLiteral = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const stringLiteral = '["\'][\\p{L}\\p{N} _.,-]{1,60}["\']';
const tuple = '[\\[(]' + numberLiteral + '(?:\\s*,\\s*' + numberLiteral + '){1,4}[\\])]';
const literal = '(?:' + [numberLiteral, stringLiteral, tuple, 'true|false|True|False|TRUE|FALSE'].join('|') + ')';
const pythonKeys = 'font\\.(?:size|family)|axes\\.(?:labelsize|titlesize|linewidth)|legend\\.fontsize|' +
  'xtick\\.labelsize|ytick\\.labelsize|figure\\.(?:dpi|figsize)|savefig\\.(?:dpi|format|transparent)|pdf\\.fonttype|svg\\.fonttype';
const python = new RegExp('(?:^|[^\\p{L}\\p{N}_.])["\']?(' + pythonKeys +
  ')["\']?\\]?\\s*(?:=(?!=)|:)\\s*(' + literal + ')(?=\\s*(?:[,})#]|$))', 'giu');
const rCall = /\b(theme_classic|theme_minimal|theme_bw|ggsave)\s*\(([^)]{0,512})\)/gi;
const rValue = new RegExp('(?:^|,)\\s*(base_size|base_family|base_line_size|base_rect_size|dpi|width|height|units)\\s*=(?!=)\\s*(' +
  literal + ')(?=\\s*(?:,|$))', 'giu');
const rTheme = /\b(theme_classic|theme_minimal|theme_bw)\s*\(\s*\)/gi;
const plain = new RegExp('^\\s*(?:[-*+]\\s+)?(?:' + numberLiteral + '\\b\\s*)?' +
  '(dpi|font_size|font-size|base_size|字号|分辨率)\\s*[:：=]\\s*(' + literal + ')(?:\\s*(?:dpi|pt|px))?\\s*$', 'iu');

export interface ReferenceRule {
  id: string;
  content: string;
  reason: string;
}

function engineeringRules(text: string, relPath: string, referencedUnder: string) {
  const rows: ReferenceRule[] = [];
  let condition = referencedUnder;
  function add(key: string, value: string, index: number) {
    const setting = key + (value ? ' = ' + value : '');
    const content = (condition ? '适用于“' + condition + '”：' : '') + '\x60' + setting + '\x60。';
    if (!scanRuleText(content).length) rows.push({ id: relPath + ':' + (index + 1) + ':' + rows.length, content,
      reason: '引用资料中的字面量参数（' + relPath + ' 第 ' + (index + 1) + ' 行）。' });
  }
  let fence = '';
  const lines = text.replace(/<!--[^]*?(?:-->|$)/g, comment => comment.replace(/[^\r\n]/g, ''))
    .split(/\r\n?|\n/);
  for (const [index, line] of lines.entries()) {
    const marker = /^\s{0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line);
    const applicable = /^(?:适用条件|适用场景|用于|仅在|当|when\b|for\b|applies to\b)/iu.test(line.trim());
    if (!fence && (heading || applicable)) {
      const label = (heading?.[1] ?? line).trim().replace(/[：:。]$/u, '');
      if (label.length <= 48 && !hasLocalReference(label) && !scanRuleText(label).length) condition = label;
    }
    for (const [, key, value] of line.matchAll(python)) add(key, value, index);
    const rExpression = /^\s*(?:[-*+]\s+)?(?:theme_classic|theme_minimal|theme_bw|ggsave)\s*\([^)]*$/i.test(line)
      ? lines.slice(index, index + 12).join('\n').slice(0, 512) : line;
    for (const [, call, args] of rExpression.matchAll(rCall)) {
      const allowed = call.toLowerCase() === 'ggsave' ? /^(?:dpi|width|height|units)$/i : /^base_/i;
      for (const [, key, value] of args.matchAll(rValue)) if (allowed.test(key)) add(call + ': ' + key, value, index);
    }
    for (const [, call] of line.matchAll(rTheme)) add(call + '()', '', index);
    const simple = plain.exec(line);
    if (simple) add(simple[1], simple[2], index);
  }
  return rows;
}

export function readReferenceRules(dir: string, manifest: string, budget: number) {
  const pending = [{ path: resolve(dir, 'SKILL.md'), text: manifest, depth: 0 }];
  const visited = new Set(pending.map(file => file.path));
  const files: { path: string; bytes: Buffer }[] = [];
  const rules: ReferenceRule[] = [];
  let bytes = 0, sourceTokens = 0;
  for (const { path, text, depth } of pending) {
    if (depth === 2) continue;
    for (const candidate of referencePaths(path, dir, text)) {
      if (visited.has(candidate)) continue;
      visited.add(candidate);
      const target = checkedPath(candidate);
      const stat = lstatSync(target, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!stat.isFile()) throw new LocalError('蒸馏参考路径必须是常规 Markdown 文件。');
      if (stat.size > budget - bytes) continue;
      const data = readOptional(target)!;
      const value = data.toString('utf8');
      if (!data.equals(Buffer.from(value)) || value.includes('\0')) continue;
      if (bytes + data.length > budget) continue;
      bytes += data.length;
      sourceTokens += estimateTokens(value);
      files.push({ path: target, bytes: data });
      const relPath = relative(dir, target).split(sep).join('/');
      const heading = /^(?:#{1,6})\s+([^\r\n]+)$/m.exec(text)?.[1] ?? '';
      const context = heading.length <= 48 && !hasLocalReference(heading) && !scanRuleText(heading).length ? heading.trim() : '';
      for (const rule of engineeringRules(value, relPath, context)) {
        rules.push(rule);
        if (rules.length > 4096) throw new LocalError('工程参数过多，请减少所选参考资料。');
      }
      pending.push({ path: target, text: value, depth: depth + 1 });
    }
  }
  return { rules, bytes, sourceTokens, files };
}
