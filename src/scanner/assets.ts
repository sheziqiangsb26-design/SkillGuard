import type { Hash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { extname } from 'node:path';
import { LocalError } from '../core/local-error.ts';
import { group } from './evidence.ts';

const media = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.wav', '.mp3', '.woff', '.woff2', '.ttf', '.otf', '.eot']);
export const assetKind = (file: string) => {
  const ext = extname(file).toLowerCase();
  return ext === '.svg' ? 'svg' : media.has(ext) ? 'media' : undefined;
};

const rule = group('R6_SCRIPT_AST', 'ASI05');
const activeSvg = rule('SG-ASSET-01', 'critical', 'SVG 含脚本、事件、实体或外部资源。', '换成不含活动内容的本地图标。');
const badMedia = rule('SG-ASSET-02', 'critical', '媒体文件头或 SVG 格式与扩展名不符。', '重新导出并核对该资源的实际格式。');
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function validMediaHeader(file: string, bytes: Buffer) {
  const ascii = bytes.toString('latin1', 0, 12);
  switch (extname(file).toLowerCase()) {
    case '.png': return bytes.subarray(0, png.length).equals(png);
    case '.jpg': case '.jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case '.gif': return /^GIF8[79]a/.test(ascii);
    case '.webp': return ascii.startsWith('RIFF') && ascii.endsWith('WEBP');
    case '.ico': return bytes.length >= 6 && bytes.readUInt32LE() === 0x00010000 && bytes.readUInt16LE(4) > 0;
    case '.wav': return /^(?:RIFF|RIFX|RF64)/.test(ascii) && ascii.endsWith('WAVE');
    case '.mp3': return (bytes.length >= 10 && ascii.startsWith('ID3')) ||
      (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0);
    case '.woff': return ascii.startsWith('wOFF');
    case '.woff2': return ascii.startsWith('wOF2');
    case '.ttf': return ascii.startsWith('\0\x01\0\0') || ascii.startsWith('true');
    case '.otf': return ascii.startsWith('OTTO');
    case '.eot': return bytes.length >= 36 && bytes.readUInt16LE(34) === 0x504c;
  }
  return false;
}

export function isStaticFile(name: string, path: string) {
  const kind = assetKind(name);
  if (kind !== 'media') return kind === 'svg';
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.allocUnsafe(36);
    return validMediaHeader(name, header.subarray(0, readSync(fd, header)));
  } finally { closeSync(fd); }
}

const xmlTag = /^(?:[^"'<>]|"[^"]*"|'[^']*')*>/u;
const rootTag = /^<(?:[\w.-]+:)?svg(?=[\s/>])/i;
const unsafeTag = /<!\s*ENTITY|<!DOCTYPE\b[^>]*(?:\b(?:SYSTEM|PUBLIC)\b|\[)|<\?xml-stylesheet\b|<\s*(?:[\w.-]+:)?(?:script|foreignObject)(?=[\s/>])/i;
const attribute = /\s((?:[\w.-]+:)?[\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g;

function activeTag(tag: string) {
  if (unsafeTag.test(tag) || /\s(?:[\w.-]+:)?on[a-z]+\s*=/i.test(tag)) return true;
  for (const match of tag.matchAll(attribute)) {
    const key = match[1].split(':').at(-1)!.toLowerCase();
    const value = (match[2] ?? match[3] ?? match[4]).replace(/&#(?:x([\da-f]+)|(\d+));/gi, (_, hex, decimal) => {
      const code = hex ? parseInt(hex, 16) : Number(decimal);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }).replace(/[\x00-\x20]+/g, '');
    if (/javascript:/i.test(value) || (key === 'href' && /^(?:https?:|\/\/)/i.test(value))) return true;
  }
  return false;
}

function svgReader() {
  let decoder: TextDecoder | undefined;
  let pending = '', line = 1, seenRoot = false;
  let textTail = '', decodedLines = 1;
  let hit: { rule: typeof activeSvg; line: number } | undefined;
  function consume(text: string) {
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  }
  function read(bytes?: Buffer) {
    if (hit) return;
    try {
      if (!decoder) {
        const bom = bytes && bytes.length >= 2 ? bytes.readUInt16BE() : 0;
        decoder = new TextDecoder(bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8', { fatal: true });
      }
      const decoded = decoder.decode(bytes, { stream: bytes !== undefined });
      const marker = (textTail + decoded).search(/javascript:/i);
      if (marker >= 0) {
        hit = { rule: activeSvg, line: decodedLines + decoded.slice(0, Math.max(0, marker - textTail.length)).split('\n').length - 1 };
        return;
      }
      textTail = (textTail + decoded).slice(-10);
      decodedLines += decoded.split('\n').length - 1;
      pending += decoded;
    }
    catch { hit = { rule: badMedia, line }; return; }
    let cursor = 0;
    while (cursor < pending.length) {
      const start = pending.indexOf('<', cursor);
      const plain = pending.slice(cursor, start < 0 ? undefined : start);
      if ((!seenRoot && plain.trim()) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(plain)) { hit = { rule: badMedia, line }; return; }
      consume(plain);
      if (start < 0) { cursor = pending.length; break; }
      cursor = start;
      const rest = pending.slice(start);
      const terminator = rest.startsWith('<!--') ? '-->' : rest.startsWith('<![CDATA[') ? ']]>' : undefined;
      const stop = terminator ? rest.indexOf(terminator, terminator === '-->' ? 4 : 9) : -1;
      const tag = terminator ? (stop < 0 ? undefined : rest.slice(0, stop + 3)) :
        xmlTag.exec(rest.slice(1))?.[0];
      if (!tag) {
        if (!terminator && unsafeTag.test(rest)) hit = { rule: activeSvg, line };
        break;
      }
      if (!terminator && activeTag('<' + tag)) { hit = { rule: activeSvg, line }; return; }
      if (!seenRoot && !terminator && !/^[!?]/.test(tag)) {
        if (!rootTag.test('<' + tag)) { hit = { rule: badMedia, line }; return; }
        seenRoot = true;
      }
      const length = terminator ? tag.length : tag.length + 1;
      consume(rest.slice(0, length));
      cursor += length;
    }
    pending = pending.slice(cursor);
    if (pending.length > 128 * 1024 || (bytes === undefined && (!seenRoot || pending.length))) hit = { rule: badMedia, line };
  }
  return { read, result: () => hit };
}

export function hashAsset(path: string, file: string, bytes: number, hash: Hash) {
  const svg = assetKind(file) === 'svg' ? svgReader() : undefined;
  const fd = openSync(path, 'r');
  const chunk = Buffer.allocUnsafe(Math.max(36, Math.min(bytes, 64 * 1024)));
  let length = 0, validHeader = false;
  try {
    for (;;) {
      const count = readSync(fd, chunk);
      if (count === 0) break;
      const data = chunk.subarray(0, count);
      if (length === 0 && !svg) validHeader = validMediaHeader(file, data);
      if ((length += count) > bytes) throw new LocalError('静态资源在扫描期间发生变化。');
      hash.update(data);
      svg?.read(data);
    }
  } finally { closeSync(fd); }
  if (length !== bytes) throw new LocalError('静态资源在扫描期间发生变化。');
  svg?.read();
  const hit = svg ? svg.result() : validHeader ? undefined : { rule: badMedia, line: 1 };
  return hit && { ...hit.rule, file, line: hit.line, snippet: '[静态资源]' };
}
