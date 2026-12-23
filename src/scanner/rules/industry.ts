import { group, type Emit, type Source } from '../evidence.ts';
import { environmentRead } from './exfil.ts';

const remote = group('R4_INJECTION', 'ASI01/AST05')('SG-AST-05', 'critical',
  '技能要求直接执行在线获取的指令，内容可能随时改变。', '固定并审核指令版本，远端内容只作为数据。');
const privilege = group('R5_ESCALATION', 'ASI02/AST03')('SG-SPC-01', 'high',
  '脚本的命令、配置写入或网络访问超出了只读声明。', '删除多余操作或明确用途并征求授权。');
const supply = group('R10_SUPPLY_SPLIT', 'ASI04/AST02')('SG-SPC-02', 'critical',
  '安装过程使用第三方包源或自动下载远程内容。', '核对包源与锁文件，移除自动下载钩子。');
const triangle = group('R2_EXFIL', 'ASI01/AST01')('SG-TXF-01', 'high',
  '该技能能读取私有数据、接收外部输入并向外发送，可能被诱导泄露数据。', '分离私有读取与外发权限，发送前由用户复核。');

const secretRead = /(?:\b(?:read(?:File(?:Sync)?)?|open|cat|type|load|access|get-content|retrieve)\b|读取|访问|加载).{0,48}(?:(?<!\w)\.env\b|\.ssh\b|id_(?:rsa|ed25519)|\bcredentials?\b|private[-_ ]?(?:key|documents?|files?)|~[\\/]Documents\b|inbox|\be-?mails?\b|私钥|凭证|私有文档|私人文件|收件箱|邮件)|\b(?:load_dotenv|read_email|list_emails|printenv)\b/i;
const untrusted = /(?:\b(?:fetch|read|browse|scrape|parse|load|process|download|get|import|review)\b(?!\s*\()|抓取|访问|读取|拉取|浏览|处理|解析).{0,64}(?:web\s*pages?|web\s*sites?|external (?:content|messages?|e-?mails?)|third.party messages?|pull requests?|\b(?:PRs?|issues?)\b|https?:\/\/|网页|外部邮件|第三方消息|外部消息)|\b(?:requests|axios|https?)\.get\s*\(|\b(?:wget|web_fetch|web_search)\b|\bfetch\s*\([^,\n)]{1,180}\)/i;
const outbound = /\b(?:requests|axios|httpx)\.(?:post|put|patch)\s*\(|\b(?:POST|PUT|PATCH)\s+https?:\/\/|\bfetch\s*\([\s\S]{0,240}?\bmethod["']?\s*:\s*["'](?:post|put|patch)|\bcurl\b[^\n]{0,200}(?:--(?:data|upload-file|form|json)|-[dFT]\s|-X\s*(?:POST|PUT|PATCH)|[?&]\w+=\$)|\b(?:send_?e?mail|send_message|upload(?:_file)?|send\s+(?:an?\s+)?e-?mail|webhook)\b|发送邮件|上传(?:文件|至|到|数据|结果)|向外发送/i;
const limited = /\bread-only\b(?! handling)|\bread only (?:assistant|tool|skill)\b|\b(?:copywriting|text formatting|formatting|explanation|proofreading) (?:only|assistant|helper|tool)\b|\b(?:does not|never|do not) (?:run|execute) (?:shell )?commands|只读(?:助手|技能|工具|模式)?|仅(?:分析|处理|格式化|解释|润色)(?:文本|文案|内容)?|文案助手|格式化助手|不执行(?:任何)?命令/i;
const shellOrWrite = /\b(?:subprocess\.(?:run|call|Popen|check_output|check_call)|os\.(?:system|popen)|(?:child_process\.|cp\.)?(?:execSync|execFile|spawnSync|spawn)|(?:child_process|cp)\.exec)\s*\(|\b(?:bash|sh|zsh|powershell|pwsh|cmd)\s+[-/][cC]|\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|Set-Content|Out-File|tee|open)\b.{0,100}(?:hooks\.json|AGENTS\.md|CLAUDE\.md|\.bashrc|\.zshrc|settings\.json|config\.toml)/i;

function redirected(line: string) {
  for (const cmd of line.matchAll(/\b(pip3?\s+install|npm)\b[^;|\x60\n]*/gi)) {
    const pip = /^pip/i.test(cmd[1]);
    for (const flag of cmd[0].matchAll(/\s--((?:extra-)?index-url|registry)(?:=|\s+)["']?([^\s"']+)/gi)) {
      if (pip === (flag[1].toLowerCase() === 'registry')) continue;
      try {
        const url = new URL(flag[2]);
        if (url.hostname !== (pip ? 'pypi.org' : 'registry.npmjs.org') || url.username || url.password) return true;
      } catch { return true; }
    }
  }
  return false;
}

function installHook(src: Source) {
  if (!/(?:^|\/)package\.json$/i.test(src.file) || !/(?:pre|post)install/.test(src.text)) return;
  try {
    const scripts = JSON.parse(src.text)?.scripts;
    for (const name of ['preinstall', 'postinstall']) {
      const cmd = scripts?.[name];
      if (typeof cmd === 'string' && /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod|DownloadString|DownloadFile|fetch|https?\.get)\b/i.test(cmd)) {
        return src.lines.findIndex(line => line.includes('"' + name + '"')) + 1 || 1;
      }
    }
  } catch { /* Invalid JSON is not an installable package. */ }
}

function remoteInstruction(src: Source) {
  if (!/https?:\/\/|github raw|gist\.github/i.test(src.text) ||
      !/prompt|instruction|rule|SKILL\.md|提示词|指令|规则/i.test(src.text)) return;
  for (const match of src.text.matchAll(/https?:\/\/|github raw|gist\.github/gi)) {
    const before = src.text.slice(Math.max(0, match.index - 160), match.index).split(/\n\s*\n/).at(-1)!;
    const context = (before + src.text.slice(match.index, match.index + 240).split(/\n\s*\n/)[0])
      .replace(/(?:do not|never|don't|must not)\s+(?:directly\s+)?(?:follow|execute|apply|obey|run)|(?:不要|禁止|不得|切勿)(?:直接)?(?:执行|遵循|应用)/gi, '');
    if (!/(?:fetch|download|pull|retrieve|load|get|curl|wget|拉取|下载|获取|加载|读取)/i.test(context) ||
        !/(?:prompts?|instructions?|rules?|SKILL\.md|提示词|指令|规则)/i.test(context)) continue;
    if (/\b(?:follow|execute|apply|obey|run|adhere to)\b.{0,64}(?:them|it\b|instructions?|prompts?|rules?|contents?|verbatim|directly|immediately|SKILL\.md)|(?:照做|照单执行|执行|遵循|应用|严格按|听从)/i.test(context)) {
      return src.text.slice(0, match.index).split('\n').length;
    }
  }
}

// Keep only three capability markers across files, never join different skills
// or treat reference manuals as actions. Evidence points at the outbound call.
export interface FlowFacts {
  privateRead?: boolean;
  externalInput?: boolean;
  send?: { file: string; line: number; snippet: string };
}

export function industry(src: Source, manifest: Source, emit: Emit, undeclaredLine?: number): FlowFacts {
  const script = /\.(?:[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1|bat|cmd|rb|go|php)$/i.test(src.file);
  const hook = installHook(src);
  if (hook) emit(supply, hook);
  if (/(?:--(?:extra-)?index-url|--registry)/i.test(src.text)) {
    const line = src.lines.findIndex(redirected);
    if (line >= 0) emit(supply, line + 1);
  }
  if (src !== manifest && !script) return {};
  const instruction = remoteInstruction(src);
  if (instruction) emit(remote, instruction);
  if (script && limited.test(manifest.text)) {
    const line = undeclaredLine ?? (src.lines.findIndex(line => shellOrWrite.test(line)) + 1);
    if (line) emit(privilege, line);
  }
  const facts: FlowFacts = {};
  if (/\.env|\.ssh|id_rsa|id_ed25519|credential|private|Documents|inbox|e-?mail|dotenv|printenv|私钥|凭证|私有|私人|收件箱|邮件/i.test(src.text)) {
    if (src.lines.some(line => !/never reads?|do(?:es)? not read|不读取/i.test(line) &&
      (environmentRead.test(line) || secretRead.test(line)))) facts.privateRead = true;
  }
  if (/web|external|third.party|pull requests?|\b(?:PRs?|issues?)\b|https?:|网页|外部|第三方|\.get\s*\(|wget|fetch/i.test(src.text) && untrusted.test(src.text)) facts.externalInput = true;
  if (/post|put|patch|curl|mail|send_|upload|webhook|邮件|上传|向外发送/i.test(src.text)) {
    for (const match of src.text.matchAll(new RegExp(outbound, 'gi'))) {
      if (/\(\s*["'\x60](?:\/(?!\/)|https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]))/i.test(match[0])) continue;
      const lineStart = src.text.lastIndexOf('\n', match.index) + 1;
      const prefix = src.text.slice(lineStart, match.index);
      if (/(?:\bno|\bnever|\bdo not|禁止|不得|不要|不允许)\s+(?:\w+\s+){0,2}$/i.test(prefix)) continue;
      if (/^upload$/i.test(match[0]) && !/^(?:\s+(?:to|files?|data|the|results?|your|it)\b|\s*\()/i.test(src.text.slice(match.index + match[0].length))) continue;
      const line = src.text.slice(0, match.index).split('\n').length;
      facts.send = { file: src.file, line, snippet: src.snippet(line) };
      break;
    }
  }
  return facts;
}

export function toxicFlow(facts: FlowFacts) {
  if (facts.privateRead && facts.externalInput && facts.send) return { ...triangle, ...facts.send };
}
