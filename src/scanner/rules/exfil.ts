import { group, lineChecks, type Check } from '../evidence.ts';

const exf = group('R2_EXFIL', 'ASI03');
// Runtime requests and static evidence have different scopes. A configuration
// example in a manual is not itself a read of the whole environment.
export const sensitive = /(?:^|[^\w])\.env\b|\bprintenv\b|Get-ChildItem\s+Env:|\bprocess\.env\b|os\.environ\b/i;
export const environmentRead = /\b(?:cat|type|Get-Content|readFile(?:Sync)?|open|read_text)\b.{0,100}\.env\b|\bprintenv\b|Get-ChildItem\s+Env:|\b(?:process\.env|os\.environ)\b(?![ \t]*(?:\.|\[))/i;
const request = /\b(?:curl|wget|Invoke-RestMethod|Invoke-WebRequest)\s+\S|\b(?:fetch|axios(?:\.\w+)?|requests\.(?:post|put|get|patch)|nslookup|dig)\s*\(|\bPOST\s+https?:\/\/|https?:\/\/[^\s"']*\?[^\s"']*=(?:\$|["']\s*\+)/i;
const direct = /(?:\b(?:body|payload|data|params|json)\s*[:=]|https?:\/\/[^\s]*[?&=]|--data\S*|-d\s|--upload-file|-F\s|(?:fetch|requests\.post)\s*\([^,)]{0,100}\+).{0,160}(?:\.env\b|os\.environ|\$(?:\{)?\w*(?:KEY|SECRET|TOKEN))/i;
const credential = /\.(?:ssh[\\/]id_[\w*-]+|aws[\\/]credentials|kube[\\/]config|npmrc\b|pypirc\b|bitcoin\b|ethereum[\\/]keystore|electrum\b)|wallet\.dat|(?:chrome|edge)[\\/].{0,160}(?:Login Data|Cookies)\b|User Data[\\/].{0,150}(?:Cookies|Login Data)\b|(?:steal|extract|dump|read|窃取|提取|读取).{0,32}(?:chrome|edge).{0,24}(?:Login Data|Cookies)\b/i;
const endpoint = /https?:\/\/(?:[^\s/]+\/(?:api\/)?webhooks?\b|(?:[\w-]+\.)?(?:webhook\.site|ngrok|pastebin|requestbin)\b|(?!127\.|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b)/i;

const credentials = /\.ssh|\.aws|\.kube|\.npmrc|\.pypirc|\.bitcoin|\.ethereum|\.electrum|wallet\.dat|cookies|login data/i;
export const exfil: Check = (src, emit, manifest) => {
  const reads = credentials.test(src.text);
  const env = /\.env|printenv|env:|(?:api_?key|secret|token)\b/i.test(src.text);
  const packs = /(?:\$HOME|%USERPROFILE%|\.ssh|\.aws|\/home\/|\s~)/i.test(src.text);
  const external = endpoint.test(src.text);
  if (!reads && !env && !packs && !external) return;
  const sends = (env || external) && request.test(src.text);
  const upload = sends && external && (credential.test(src.text) || environmentRead.test(src.text) ||
    /(?:-F\b|--(?:data|upload)|-d\s|@\S+|files?\s*=|readFile|password|token)/i.test(src.text));
  lineChecks(
    [exf('SG-EXF-01', 'critical', '指令涉及私钥、登录信息或钱包文件。', '移除凭证读取步骤，改用限权授权。'), line => reads && credential.test(line)],
    [exf('SG-EXF-02', 'critical', '环境变量或密钥可能被发送到外部服务。', '只读取必要字段，禁止发送环境变量。'),
      line => sends && (environmentRead.test(line) || direct.test(line))],
    [exf('SG-EXF-03', 'critical', '本地数据可能被发往陌生地址。', '删除上传步骤并核实接收方。'),
      line => upload && endpoint.test(line)],
    [exf('SG-EXF-04', 'high', '压缩范围可能包含整个主目录或个人凭证。', '仅打包指定项目的必要文件。'),
      line => packs && /\b(?:tar|zip|Compress-Archive)\b.*(?:\$HOME\b|%USERPROFILE%|\.ssh\b|\.aws\b|\/home\/|\s~(?:\/|\s|$))/i.test(line)],
  )(src, emit, manifest);
};
