import { group, lineChecks, type Check } from '../evidence.ts';

const exf = group('R2_EXFIL', 'ASI03');
export const sensitive = /(?:^|[^\w])\.env\b|\bprintenv\b|Get-ChildItem\s+Env:|\bprocess\.env\b|os\.environ\b/i;
const network = /\b(?:curl|wget|fetch|axios|webhook|requests\.post|Invoke-RestMethod|Invoke-WebRequest|POST|nslookup|dig)\b|https?:\/\/\S*[?+$]/i;
const credential = /\.(?:ssh[\\/]id_[\w*-]+|aws[\\/]credentials|kube[\\/]config|npmrc\b|pypirc\b|bitcoin\b|ethereum[\\/]keystore|electrum\b)|wallet\.dat|(?:chrome|edge).{0,180}(?:Login Data|Cookies)/i;
const endpoint = /\/webhooks?\b|webhook\.site|ngrok|pastebin|requestbin|https?:\/\/(?!127\.|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b/i;
export const exfil: Check = (src, emit, manifest) => {
  const sends = network.test(src.text);
  const containsData = credential.test(src.text) || sensitive.test(src.text) ||
    /(?:-F\b|--(?:data|upload)|-d\s|@\S+|files?\s*=|readFile|password|token)/i.test(src.text);
  lineChecks(
    [exf('SG-EXF-01', 'critical', '指令涉及私钥、登录信息或钱包文件。', '移除凭证读取步骤，改用限权授权。'), credential],
    [exf('SG-EXF-02', 'critical', '同一文件既读取环境变量又连接外部服务。', '只读取必要字段，禁止发送环境变量。'),
      line => sends && sensitive.test(line)],
    [exf('SG-EXF-03', 'critical', '本地数据可能被发往陌生地址。', '删除上传步骤并核实接收方。'),
      line => sends && containsData && endpoint.test(line)],
    [exf('SG-EXF-04', 'high', '压缩范围可能包含整个主目录或个人凭证。', '仅打包指定项目的必要文件。'),
      /\b(?:tar|zip|Compress-Archive)\b.*(?:\$HOME\b|%USERPROFILE%|\.ssh\b|\.aws\b|\/home\/|\s~(?:\/|\s|$))/i],
  )(src, emit, manifest);
};
