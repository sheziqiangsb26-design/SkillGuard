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
type Rule = Pick<RuleHit, 'ruleId' | 'category' | 'owaspRef' | 'astRef' | 'atlasRef' | 'severity' | 'isRedline' | 'plainReason' | 'fixAdvice'>;

export function group(category: RuleCategory, owaspRef: string) {
  return (ruleId: string, severity: Severity, plainReason: string, fixAdvice: string): Rule =>
    ({ ruleId, category, owaspRef, ...authorityRefs({ ruleId, category, owaspRef }),
      severity, isRedline: severity === 'critical', plainReason, fixAdvice });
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

const authority: Record<RuleCategory, readonly [astRef: string, atlasRef: string]> = {
  R1_MALWARE: ['AST01', 'AML.T0011.002'],
  R2_EXFIL: ['AST01', 'AML.T0086'],
  R3_EVASION: ['AST01', 'AML.T0107'],
  R4_INJECTION: ['AST05', 'AML.T0051'],
  R5_ESCALATION: ['AST03', 'AML.T0110'],
  R6_SCRIPT_AST: ['AST06', 'AML.T0053'],
  R7_BLOAT: ['AST08', 'AML.T0034.002'],
  R8_MD_EXFIL: ['AST01', 'AML.T0077'],
  R9_TOOL_SHADOW: ['AST04', 'AML.T0110'],
  R10_SUPPLY_SPLIT: ['AST02', 'AML.T0010.005'],
};

const authorityOverrides: Record<string, readonly [astRef: string, atlasRef: string]> = {
  'SG-INJ-01': ['AST05', 'AML.T0068'],
  'SG-INJ-02': ['AST05', 'AML.T0068'],
  'SG-SHD-02': ['AST07', 'AML.T0109'],
  'SG-SPL-02': ['AST01', 'AML.T0086'],
  'SG-SPC-01': ['AST03', 'AML.T0053'],
  'SG-MCP-03': ['AST04', 'AML.T0083'],
};

export function authorityRefs(hit: Pick<RuleHit, 'ruleId' | 'category' | 'owaspRef' | 'astRef' | 'atlasRef'>) {
  const [ast, atlas] = authorityOverrides[hit.ruleId] ?? authority[hit.category];
  return { astRef: hit.astRef ?? /AST\d{2}/.exec(hit.owaspRef)?.[0] ?? ast, atlasRef: hit.atlasRef ?? atlas };
}
