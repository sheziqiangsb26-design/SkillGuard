export function jsonWithoutComments(text: string) {
  let commented = false;
  const code = text.replace(/"(?:\\[^]|[^"\\])*"|\/\/[^\r\n]*|\/\*[^]*?(?:\*\/|$)/g, token => {
    if (token.startsWith('"')) return token;
    commented = true;
    return token.replace(/[^\r\n]/g, ' ');
  });
  return { code, commented };
}

export function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

/** Locate a JSON member without reserializing unrelated values or accepting duplicate keys. */
export function jsonObjectRanges(text: string, member: string) {
  type Range = { kind: 'object' | 'array'; keys: Set<string>; start: number; end: number; member?: string };
  const stack: Range[] = [];
  const colon = /\s*:/y;
  let root: Range | undefined, nested: Range | undefined;
  for (const token of text.matchAll(/"(?:\\[^]|[^"\\])*"|[{}\[\]]/g)) {
    const [value] = token;
    if (value === '{' || value === '[') {
      const range: Range = { kind: value === '{' ? 'object' : 'array', keys: new Set(), start: token.index, end: 0 };
      if (!stack.length) root = range;
      else if (stack.length === 1 && root?.member === member) nested = range;
      if (root) root.member = undefined;
      stack.push(range);
    } else if (value === '}' || value === ']') {
      const range = stack.pop();
      if (range) range.end = token.index;
    } else {
      const range = stack.at(-1);
      colon.lastIndex = token.index + value.length;
      if (range?.kind === 'object' && colon.test(text)) {
        const key: string = JSON.parse(value);
        if (range.keys.has(key)) throw new Error('JSON 配置存在重复键。');
        range.keys.add(key);
        range.member = key;
      }
    }
  }
  if (root?.kind !== 'object') throw new Error('配置需要是 JSON 对象。');
  return { root, nested };
}

interface TomlRow { code: string; comment: string; start: number; end: number; line: number }

function stringEnd(text: string, start: number) {
  const quote = text[start];
  const multiline = text.startsWith(quote.repeat(3), start);
  let i = start + (multiline ? 3 : 1);
  while (i < text.length) {
    if (text[i] === quote && (!multiline || text.startsWith(quote.repeat(3), i))) {
      if (!multiline) return i + 1;
      i += 3;
      while (text[i] === quote) i++;
      return i;
    }
    if (!multiline && /[\r\n]/.test(text[i])) break;
    i += quote === '"' && text[i] === '\\' ? 2 : 1;
  }
  throw new Error('配置包含未闭合的 TOML 字符串。');
}

/** Read TOML statements and their spans. Quoted strings and array comments stay inert. */
export function tomlRows(text: string) {
  const rows: TomlRow[] = [];
  const brackets: string[] = [];
  let start = text.charCodeAt(0) === 0xfeff ? 1 : 0, chunk = start;
  let line = 1, startLine = 1, code = '', comment = '';
  function finish(end: number) {
    if (code.trim() || comment) rows.push({ code: code.trim(), comment, start, end, line: startLine });
    code = comment = '';
    start = chunk = end;
    startLine = line;
  }
  for (let i = start; i < text.length;) {
    const char = text[i];
    if (char === '"' || char === "'") {
      const last = stringEnd(text, i);
      line += (text.slice(i, last).match(/\n/g) ?? []).length;
      i = last;
    } else if (char === '#') {
      code += text.slice(chunk, i);
      const newline = text.indexOf('\n', i);
      const end = newline === -1 ? text.length : newline;
      if (!brackets.length) comment = text.slice(i, end).trimEnd();
      i = chunk = end;
    } else if (char === '\n') {
      line++;
      if (!brackets.length) {
        code += text.slice(chunk, i);
        finish(i + 1);
      }
      i++;
    } else {
      if (char === '[' || char === '{') brackets.push(char === '[' ? ']' : '}');
      if ((char === ']' || char === '}') && brackets.pop() !== char) throw new Error('TOML 括号不匹配。');
      i++;
    }
  }
  if (brackets.length) throw new Error('TOML 包含未闭合的数组或表。');
  code += text.slice(chunk);
  finish(text.length);
  return rows;
}

const key = /(?:[a-z\d_-]+|"(?:\\.|[^"\\])*"|'[^']*')/iy;

export function tomlString(raw: string): string | undefined {
  const quote = raw[0];
  if (quote !== '"' && quote !== "'") return;
  if (stringEnd(raw, 0) !== raw.length) return;
  if (raw.startsWith(quote.repeat(3))) {
    let value = raw.slice(3, -3).replace(/^\r?\n/, '');
    if (quote === '"') value = value.replace(/\\[ \t]*\r?\n\s*/g, '');
    return quote === "'" ? value : decodeToml(value);
  }
  return quote === "'" ? raw.slice(1, -1) : decodeToml(raw.slice(1, -1));
}

function decodeToml(value: string) {
  return value.replace(/\\(?:U([\da-fA-F]{8})|u([\da-fA-F]{4})|(["\\btnfre])|([^]))/g, (_, wide, narrow, simple, invalid) => {
    if (invalid) throw new Error('无法识别 TOML 转义字符。');
    if (wide || narrow) return String.fromCodePoint(Number.parseInt(wide ?? narrow, 16));
    return ({ '"': '"', '\\': '\\', b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b' } as Record<string, string>)[simple];
  });
}

export function tomlEntry(code: string) {
  const header = code.startsWith('[');
  const arrayTable = code.startsWith('[[');
  const body = header ? code.slice(arrayTable ? 2 : 1) : code;
  const parts: string[] = [];
  let i = 0;
  while (i < body.length) {
    while (/\s/.test(body[i] ?? '')) i++;
    key.lastIndex = i;
    const match = key.exec(body);
    if (!match) break;
    parts.push(tomlString(match[0]) ?? match[0]);
    i = key.lastIndex;
    while (/\s/.test(body[i] ?? '')) i++;
    if (body[i] !== '.') break;
    i++;
    if (!body.slice(i).trim() || /^[\s]*[=\]]/.test(body.slice(i))) throw new Error('无效的 TOML 点分键。');
  }
  const tail = body.slice(i);
  if (parts.length && header && tail === (arrayTable ? ']]' : ']')) return { parts, header, arrayTable };
  if (parts.length && !header && tail.startsWith('=') && tail.slice(1).trim()) {
    return { parts, header, arrayTable, value: tail.slice(1).trim() };
  }
  throw new Error('无法安全识别 TOML 配置行。');
}

export function tomlList(raw: string) {
  if (!raw.startsWith('[') || !raw.endsWith(']')) return;
  const values: string[] = [];
  for (let i = 1; i < raw.length - 1;) {
    if (/\s|,/.test(raw[i])) { i++; continue; }
    if (raw[i] !== '"' && raw[i] !== "'") return;
    const next = stringEnd(raw, i);
    values.push(tomlString(raw.slice(i, next))!);
    i = next;
  }
  return values;
}

export function tomlInline(raw: string) {
  if (!raw.startsWith('{') || !raw.endsWith('}')) return [];
  const items: ReturnType<typeof tomlEntry>[] = [];
  let start = 1, depth = 0;
  for (let i = 1; i < raw.length; i++) {
    const char = raw[i];
    if (char === '"' || char === "'") { i = stringEnd(raw, i) - 1; continue; }
    if (depth === 0 && (char === ',' || i === raw.length - 1)) {
      const field = raw.slice(start, i).trim();
      if (field) items.push(tomlEntry(field));
      start = i + 1;
    }
    if (char === '[' || char === '{') depth++;
    if (char === ']' || char === '}') depth--;
  }
  return items;
}
