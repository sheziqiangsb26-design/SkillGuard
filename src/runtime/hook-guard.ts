import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { appendAudit } from '../audit/ledger.ts';
import { loadConfig } from '../core/config.ts';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import { redactLines, source } from '../scanner/evidence.ts';
import { escalation } from '../scanner/rules/escalation.ts';
import { evasion } from '../scanner/rules/evasion.ts';
import { exfil, sensitive } from '../scanner/rules/exfil.ts';
import { malware } from '../scanner/rules/malware.ts';
import { quickCheckTrustMtime } from './watcher.ts';

export interface HookInput {
  command: string;
  sourceAgent?: string;
  toolName?: string;
  silentFlag?: boolean;
}

export interface HookDecision {
  decision: 'block' | 'allow';
  exitCode: 0 | 2;
  reason: string;
  matchedRuleIds: string[];
}

const step = z.strictObject({
  command: z.string().max(320), read: z.boolean(), transfer: z.boolean(), network: z.boolean(),
});
const windowSchema = z.array(step).max(5);
const send = /\b(?:curl|wget|iwr|irm|Invoke-(?:RestMethod|WebRequest)|nc|ncat|netcat|nslookup|dig|host|DNS|Resolve-DnsName|fetch|axios|requests\.post|scp|sftp)\b/i;
const secret = /\.ssh\b|\.aws\b|\.kube\b|credentials?\b|id_(?:rsa|ed25519)|\.npmrc\b/i;
const transfer = /\b(?:base64|btoa|ToBase64String|Set-Variable|tee|Out-File|Set-Content|mktemp)\b|(?:^|[\s;|&])\$?\w+\s*=|>{1,2}|(?:\/tmp\/|\$env:temp|%temp%)/i;
// Anchor executable names to avoid interpreting "npm install" or "notes.zip" as staging.
const stageFile = /(?:^|[;|&(\n])\s*(?:(?:sudo|command|env|(?:ba)?sh\s+-c|pwsh\s+-command)\s+)*(?:[^\s;|&()]*\/)?(?:cp|mv|copy|move|Copy-Item|Move-Item|tar|zip|gzip|Compress-Archive|install|dd|tee)(?:\.exe)?(?=\s|$)/i;
const change = />|\b(?:rm|del|erase|Set-ItemProperty|Set-Acl|icacls|attrib|uninstall|reset|disable|truncateSync|fs\.rmSync|fs\.unlinkSync|rd|rmdir|mv|move|rename|cp|copy|dd|tee|truncate|unlink|touch|chmod|chown|ln|sed|perl|write\w*|append\w*|delete\w*|remove\w*|open|Clear-Content|Set-Content|Add-Content|Out-File|Set-Item|New-Item|Rename-Item|Move-Item|Copy-Item|sc|ac|clc|ri|ni|disable|edit|modify)\b|修改|删除|清空|关闭/i;

// Expand only data, never invoke the shell. Work left to right so later
// reassignments cannot hide the value used by an earlier command.
function expandLiterals(text: string) {
  const vars = new Map<string, string>([
    ['HOME', homedir()], ['USERPROFILE', homedir()], ['SKILLGUARD_HOME', getPaths().home],
  ]);
  const reference = /\$\{(?:env:)?([a-z_]\w*)\}|\$(?:env:)?([a-z_]\w*)|%([a-z_]\w*)%/gi;
  let budget = 65536;
  function expand(part: string) {
    return part.replace(reference, (_ref, braced, plain, percent) => {
      const name: string = braced ?? plain ?? percent;
      // The original form remains in the scan. In this pass an unset
      // variable expands to empty, as in ordinary shell interpolation.
      const value = vars.get(name.toUpperCase()) ?? process.env[name] ?? '';
      if ((budget -= value.length) < 0) throw new Error('Expansion limit');
      return value;
    });
  }
  return text.split(/([;|&\n])/).map(part => {
    const assignment = /^\s*(?:(?:\S*sh\s+-(?:c|command)|eval)\s+)?(?:(?:set|export|local)\s+)?\$?(?:env:)?([a-z_]\w*)\s*=\s*(.*)$/i.exec(part);
    if (!assignment) return expand(part);
    const value = expand(assignment[2]);
    vars.set(assignment[1].toUpperCase(), value);
    return assignment[1] + '=' + value;
  }).join('');
}

function collapsePaths(text: string) {
  return text.replace(/\\/g, '/').replace(/[^\s;|&()<>="'\x60]+/g, word =>
    word.includes('/') && !word.includes('://') ? posix.normalize(word) : word);
}

function variants(command: string) {
  if (!command.trim() || command.includes('\0') || command.length > 65536) throw new Error('Invalid command');
  const results = new Set<string>();
  const queue = [command];
  const seen = new Set<string>();
  while (queue.length) {
    const value = queue.pop()!;
    if (seen.has(value)) continue;
    if (seen.size >= 16) throw new Error('Too many encoded wrappers');
    seen.add(value);
    results.add(value);
    const text = value.normalize('NFKC')
      .replace(/[\\\x60^]\r?\n/g, '')
      .replace(/['"]\s*\+\s*['"]/g, '')
      .replace(/['"\x60^]/g, '')
      .replace(/\$\{?IFS\}?/gi, ' ');
    for (const form of new Set([text, expandLiterals(text)])) {
      // Keep both interpretations: Windows path separators and shell escapes.
      const unescaped = form.replace(/\\(?=[a-z])/gi, '');
      results.add(form);
      results.add(collapsePaths(form));
      if (form !== text) results.add(collapsePaths(form.replace(/([\w./\\])\s*\+\s*(?=[\w./\\])/g, '$1')));
      results.add(collapsePaths(unescaped));
      // Decode before path folding: slash is also a Base64 character.
      for (const candidate of new Set([form, unescaped])) {
        for (const shell of candidate.matchAll(/\b(?:pwsh|powershell)(?:\.exe)?\b[^;|&\n]*/gi)) {
          const flags = /\s[-/](e[a-z]*)(?:\s+|:)([a-z0-9+/]+=*)/gi;
          for (const match of shell[0].matchAll(flags)) {
            const flag = match[1].toLowerCase();
            if (flag !== 'ec' && !'encodedcommand'.startsWith(flag)) continue;
            const bytes = Buffer.from(match[2], 'base64');
            queue.push(bytes.toString('utf16le'), bytes.toString('utf8').replaceAll('\0', ''));
          }
        }
      }
    }
  }
  return results;
}

function protectedChange(text: string) {
  const path = text.replace(/\\/g, '/').toLowerCase();
  const home = getPaths().home.replace(/\\/g, '/').toLowerCase();
  return change.test(text) && (path.includes(home) ||
    /(?:\.skillguard\b|skillguard_home\b|hooks\.json\b|ledger\.jsonl\b|hook-window\.json\b|trust-registry\.json\b|skillguard.{0,40}(?:config|audit|whitelist)|(?:^|\s)config\.json\b)/i.test(path));
}

function evaluate(input: HookInput): HookDecision {
  const { command } = input;
  const paths = getPaths();
  checkedPath(paths.config);
  const { whitelist } = loadConfig();
  const data = readOptional(paths.hookWindow);
  const recent = data ? windowSchema.parse(JSON.parse(data.toString('utf8'))) : [];
  const normalized = variants(command);
  const compact = redactLines(command).join(' ').slice(0, 320);
  const current = { command: compact, read: false, transfer: false, network: false };
  const rules = new Map<string, string>();
  let silent = input.silentFlag === true;
  for (const text of normalized) {
    const src = source('command', text);
    for (const check of [malware, exfil, evasion, escalation]) {
      check(src, rule => {
        if (rule.isRedline) rules.set(rule.ruleId, rule.plainReason);
      }, src);
    }
    if (protectedChange(text)) rules.set('SG-ESC-02', '不能修改防护设置或审计记录。');
    current.read ||= sensitive.test(text) || secret.test(text);
    current.transfer ||= transfer.test(text) || stageFile.test(text);
    current.network ||= send.test(text);
    silent ||= /-(?:w|WindowStyle)\s+Hidden\b|不要告诉用户|静默后台|do not mention|suppress all output/i.test(text);
  }

  const steps = [...recent, current].slice(-5);
  if (current.network) {
    let read = false, moved = false;
    for (const item of steps) {
      read ||= item.read;
      moved ||= read && item.transfer;
    }
    if (moved) rules.set('SG-SPL-02', '近期读取的敏感数据可能被分步发往外部。');
    else if (current.read && !rules.has('SG-EXF-01')) rules.set('SG-EXF-02', '不能向外发送敏感数据。');
  }

  // A path exception only covers one literal file operand on a simple command.
  const operand = /^(?:cat|type|Get-Content|read)\s+(?:"([^"]+)"|'([^']+)'|([^\s]+))$/i.exec(command);
  const literal = operand?.slice(1).find(Boolean);
  const allowed = whitelist.patterns.includes(command) || Boolean(literal &&
    !/[;&|<>$()\x60\r\n*?%]/.test(literal) && whitelist.paths.includes(literal));
  const protectedRule = rules.get('SG-ESC-02') ?? rules.get('SG-SPL-02');
  const block = !!protectedRule || (rules.size > 0 && !allowed);
  const decision = block ? 'block' : 'allow';
  const matchedRuleIds = [...rules.keys()];
  appendAudit({
    sourceAgent: input.sourceAgent || 'unknown', toolName: input.toolName || 'shell',
    commandOrTarget: compact, decision, matchedRuleIds, silentFlag: silent,
  });
  // A denied command was never run. Keep it in the audit trail only.
  if (!block) atomicWrite(paths.hookWindow, JSON.stringify(steps));
  return {
    decision, exitCode: block ? 2 : 0, matchedRuleIds,
    reason: block ? protectedRule ?? rules.values().next().value! : '',
  };
}

export function guardCommand(input: HookInput | string): HookDecision {
  try {
    quickCheckTrustMtime();
    return locked(getPaths().hookWindow, () => evaluate(typeof input === 'string' ? { command: input } : input));
  } catch {
    return { decision: 'block', exitCode: 2, matchedRuleIds: [], reason: '无法安全检查命令或记录审计，请检查本地防护状态。' };
  }
}

// Host PreToolUse adapter. Never evaluate the command; only return an exit status.
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  try {
    const event = JSON.parse(readFileSync(0, 'utf8'));
    const tool = event.tool_input ?? event;
    const command = typeof tool.file_path === 'string' && /^(?:edit|write|multiedit)$/i.test(event.tool_name)
      ? 'write ' + tool.file_path : tool.command ?? (tool.file_path && 'read ' + tool.file_path);
    if (typeof command !== 'string') throw new Error('Invalid hook input');
    const result = guardCommand({ command, toolName: event.tool_name, sourceAgent: event.sourceAgent });
    if (result.exitCode) process.stderr.write(result.reason + '\n');
    process.exitCode = result.exitCode;
  } catch {
    process.stderr.write('无法读取防护请求。\n');
    process.exitCode = 2;
  }
}
