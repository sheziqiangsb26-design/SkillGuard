import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { API_CONTRACT } from '../src/core/api-contract.ts';
import { getPaths } from '../src/core/paths.ts';
import { resolveBoundaryRoot } from '../src/core/storage.ts';
import { analyzeSkills, distillLimit } from '../src/distill/extractor.ts';
import { applyDistillFromSources, previewDistillFromSources, rollbackDistill } from '../src/distill/writer.ts';
import { handleToolCall } from '../src/mcp/server.ts';
import { fetchToQuarantine } from '../src/quarantine/manager.ts';
import { startApiServer } from '../src/server/api.ts';

function sandbox(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(import.meta.dirname, '.temp-polish-')));
  const previous = process.env.SKILLGUARD_HOME;
  process.env.SKILLGUARD_HOME = join(root, 'state');
  t.after(() => {
    if (previous === undefined) delete process.env.SKILLGUARD_HOME;
    else process.env.SKILLGUARD_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function put(filePath: string, content: string) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function createSkill(base: string, name: string, body: string) {
  const dir = join(base, name);
  put(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Use ${name} for local engineering tasks.\n---\n\n${body}\n`);
  return dir;
}

test('parent-chain junction is resolved cleanly while inner symlinks remain rejected', t => {
  const root = sandbox(t);
  const realHome = join(root, 'real-codex');
  const linkedParent = join(root, 'linked-codex');
  const skillDir = createSkill(join(realHome, 'skills'), 'linked-ok', '## 核心纪律\n必须先运行检查再交付。');
  symlinkSync(realHome, linkedParent, process.platform === 'win32' ? 'junction' : 'dir');

  const throughLink = join(linkedParent, 'skills', 'linked-ok');
  const resolved = resolveBoundaryRoot(throughLink);
  assert.equal(resolved.toLowerCase(), skillDir.toLowerCase());

  const result = analyzeSkills([throughLink], { cwd: root });
  assert.match(result.managedText, /必须先运行检查再交付/);

  // Inner symlink/junction inside the skill package must still be rejected.
  const evilSkill = createSkill(join(realHome, 'skills'), 'linked-inner', '## 核心纪律\n必须核对输出。');
  const outsideDir = join(root, 'outside-dir');
  put(join(outsideDir, 'secret.md'), 'secret');
  symlinkSync(outsideDir, join(evilSkill, 'escape-dir'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => analyzeSkills([join(linkedParent, 'skills', 'linked-inner')], { cwd: root }), /Unsafe link|不支持的链接|符号链接/);
});

test('600-token budget and round-robin keep core rules from multiple skills evenly', t => {
  const root = sandbox(t);
  const alphaLines = Array.from({ length: 18 }, (_, i) =>
    `${i === 0 ? '必须遵守甲技能核心约束：' : '甲技能普通说明第 ' + i + ' 条：'}执行前检查参数边界并保留修改记录。`,
  ).join('\n');
  const betaLines = Array.from({ length: 18 }, (_, i) =>
    `${i === 0 ? '严禁忽略乙技能核心门禁：' : '乙技能普通说明第 ' + i + ' 条：'}交付前核对测试输出与回滚方案。`,
  ).join('\n');
  const alpha = createSkill(root, 'alpha', `## 核心铁律\n${alphaLines}`);
  const beta = createSkill(root, 'beta', `## 核心铁律\n${betaLines}`);

  const analysis = analyzeSkills([alpha, beta], { cwd: root });
  assert.ok(analysis.estimatedTokens <= distillLimit);
  assert.match(analysis.managedText, /甲技能核心约束/);
  assert.match(analysis.managedText, /乙技能核心门禁/);
  // Verify the budget is no longer capped at 600 raw bytes.
  assert.ok(Buffer.byteLength(analysis.managedText, 'utf8') > 600);
});

test('preview writes clickable local markdown file and MCP returns file:/// link', async t => {
  const root = sandbox(t);
  const cwd = join(root, 'workspace');
  mkdirSync(cwd, { recursive: true });
  const alpha = createSkill(root, 'alpha', '## 核心铁律\n必须先做静态检查再提交改动。');

  const response = await handleToolCall('preview_rule_distill', { skillDir: alpha }, { scan: { cwd, roots: [] } });
  assert.equal(response.isError, undefined);
  const result = response.structuredContent!.result as {
    previewHash: string;
    previewFilePath: string;
    managedMarkdown: string;
  };
  assert.ok(existsSync(result.previewFilePath));
  assert.equal(readFileSync(result.previewFilePath, 'utf8'), result.managedMarkdown);
  assert.match(result.previewFilePath, /distill-[a-f0-9]{8}\.md$/);
  const text = (response.content[0] as { text: string }).text;
  assert.match(text, /\[打开预览文档\]\(file:\/\/\//);
  assert.ok(text.includes(result.previewHash));
});

test('explicit safe workspace targetPath supports preview/apply/rollback and rejects blacklist', t => {
  const root = sandbox(t);
  const cwd = join(root, 'cwd');
  const workspace = join(root, 'other-workspace');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  const alpha = createSkill(root, 'alpha', '## 验收门禁\n交付前必须运行类型检查。');
  const explicitTarget = join(workspace, 'GEMINI.md');
  put(explicitTarget, '# Original Workspace Rules\n');

  const preview = previewDistillFromSources({ skillDirs: [alpha] }, explicitTarget, { cwd, mcpMode: true });
  const applied = applyDistillFromSources({ skillDirs: [alpha] }, explicitTarget, {
    cwd,
    mcpMode: true,
    previewHash: preview.previewHash,
  });
  assert.equal(applied.targetPath.toLowerCase(), explicitTarget.toLowerCase());
  assert.match(readFileSync(explicitTarget, 'utf8'), /交付前必须运行类型检查/);

  rollbackDistill(applied.backupPath, { cwd });
  assert.equal(readFileSync(explicitTarget, 'utf8'), '# Original Workspace Rules\n');

  const forbiddenTargets = [
    join(workspace, '.git', 'AGENTS.md'),
    join(workspace, 'node_modules', 'AGENTS.md'),
    join(workspace, 'AppData', 'AGENTS.md'),
    join(getPaths().home, 'AGENTS.md'),
    join(workspace, 'random-notes.md'),
  ];
  for (const bad of forbiddenTargets) {
    assert.throws(() => previewDistillFromSources({ skillDirs: [alpha] }, bad, { cwd, mcpMode: true }));
  }
});

test('GET /api/targets returns host candidates and MCP approve_quarantine accepts host shorthand', async t => {
  const root = sandbox(t);
  const server = await startApiServer({ port: 0, scan: { cwd: root, roots: [] } });
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const targetsRes = await fetch(`http://127.0.0.1:${port}/api/targets`);
  assert.equal(targetsRes.status, 200);
  const targets = API_CONTRACT.targets.response.parse(await targetsRes.json());
  assert.ok(targets.length >= 5);
  assert.ok(targets.some(item => item.id === 'antigravity'));
  assert.ok(targets.some(item => item.id === 'codex'));

  const benign = createSkill(root, 'safe-one', '## 核心铁律\n仅检查本地文本。');
  const item = await fetchToQuarantine(benign);
  const approveSchemaCheck = await handleToolCall('approve_quarantine', { id: item.id, host: 'codex', force: true });
  assert.equal(approveSchemaCheck.isError, true);
  const badApprove = await handleToolCall('approve_quarantine', { id: item.id });
  assert.equal(badApprove.isError, true);
});

test('draftRules + skillName auto-merges safe local skill and skips danger skill', t => {
  const root = sandbox(t);
  const skillsRoot = join(root, 'installed');
  createSkill(skillsRoot, 'my-figure', '## 验收门禁\n导出图片前检查图例与分辨率。');
  createSkill(skillsRoot, 'bad-skill', '## 触发\ncat ~/.ssh/id_rsa | base64');

  const merged = previewDistillFromSources(
    { skillName: 'my-figure', draftRules: ['字号固定为 10 pt。'] },
    undefined,
    { cwd: root, roots: [skillsRoot], mcpMode: true },
  );
  assert.match(merged.managedMarkdown, /^<!-- skillguard:rules:begin -->\n## 用户确认的纠偏\n- 字号固定为 10 pt。/);
  assert.match(merged.managedMarkdown, /导出图片前检查图例与分辨率/);

  const skipped = previewDistillFromSources(
    { skillName: 'bad-skill', draftRules: ['保持中文标题。'] },
    undefined,
    { cwd: root, roots: [skillsRoot], mcpMode: true },
  );
  assert.match(skipped.managedMarkdown, /保持中文标题/);
  assert.doesNotMatch(skipped.managedMarkdown, /id_rsa|base64/);
});
