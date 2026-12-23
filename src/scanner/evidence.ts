import type { RuleCategory, RuleHit, Severity } from '../core/types.ts';

export interface Source {
  file: string;
  text: string;
  lines: string[];
  snippet(line: number): string;
}

export function redactLines(text: string): string[] {
  let privateKey = false;
  return text.split(/\r\n?|\n/).map(line => {
    if (/-----BEGIN .{0,48}PRIVATE KEY-----/.test(line)) privateKey = true;
    if (privateKey) {
      if (/-----END .{0,48}PRIVATE KEY-----/.test(line)) privateKey = false;
      return '[私钥已隐藏]';
    }
    // Bound replacement work on minified sources. Skip lines that might contain
    // truncated credentials instead of exposing a prefix.
    if (line.length > 4096) return '[超长行已隐藏]';
    return line
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu,
        c => '[U+' + c.codePointAt(0)!.toString(16).toUpperCase() + ']')
      .replace(/(?:authorization|cookie|bearer|basic|password|passwd|secret|(?:api|private|access)[_-]?key|token|credential)[\w-]*["']?(?:\s*[:=]|\s+).*/gi, '[凭据已隐藏]')
      .replace(/(?:^|\s)(?:export\s+)?[A-Z_][A-Z0-9_]*\s*=.*/g, ' [变量已隐藏]')
      .replace(/https?:\/\/[^\s"'<>]+/gi, '[URL]')
      .replace(/(?:[a-z]:[\\/]+users|\/users|\/home)[\\/][^\\/\s]+/gi, '~')
      .replace(/[\w.+-]{1,64}@[\w.-]+\.\w+/g, '[邮箱]')
      .replace(/\b(?:sk-|gh[pousr]_|AKIA)[\w-]+|[a-z0-9_+/=-]{24,}/gi, '[已隐藏]');
  });
}

export function source(file: string, text: string): Source {
  text = text.replace(/\r\n?/g, '\n');
  let safe: string[] | undefined;
  const lines = text.split('\n');
  return {
    file, text, lines,
    snippet(line) {
      // Private keys can span many lines. Otherwise only redact the actual evidence.
      if (text.includes('-----BEGIN ')) return (safe ??= redactLines(text))[line - 1].slice(0, 160);
      return redactLines(lines[line - 1])[0].slice(0, 160);
    },
  };
}

export type Emit = (rule: Rule, line: number) => void;
export type Check = (src: Source, emit: Emit, manifest: Source) => void;
type Rule = Pick<RuleHit, 'ruleId' | 'category' | 'owaspRef' | 'severity' | 'isRedline' | 'plainReason' | 'fixAdvice'>;

export function group(category: RuleCategory, owaspRef: string) {
  return (ruleId: string, severity: Severity, plainReason: string, fixAdvice: string): Rule =>
    ({ ruleId, category, owaspRef, severity, isRedline: severity === 'critical', plainReason, fixAdvice });
}

export function lineChecks(...checks: [Rule, RegExp | ((line: string, src: Source) => boolean)][]): Check {
  return (src, emit) => {
    src.lines.forEach((line, i) => {
      for (const [rule, matches] of checks) {
        if (typeof matches === 'function' ? matches(line, src) : matches.test(line)) emit(rule, i + 1);
      }
    });
  };
}
