import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { fingerprintPrompts } from '../src/canary/fingerprint.ts';
import { canaryProbes } from '../src/canary/probes.ts';
import { defaultSampleCount, loadCanaryHistory, runCanary } from '../src/canary/runner.ts';
import { API_CONTRACT, API_PATHS, type ApiEndpoint, type ApiResponse } from '../src/core/api-contract.ts';
import { getPaths } from '../src/core/paths.ts';
import type { QuarantineItem } from '../src/core/types.ts';
import { analyzeSkill } from '../src/distill/extractor.ts';
import { applyDistill, previewDistill, rollbackDistill } from '../src/distill/writer.ts';
import { createSkillGuardMcpServer, handleToolCall } from '../src/mcp/server.ts';
import { estimateTokens } from '../src/scanner/bloat.ts';
import { scanSkillDir } from '../src/scanner/index.ts';
import { startApiServer } from '../src/server/api.ts';
import { answerCanaryPrompt, firstChoices, secondChoices, solveCanary } from './canary-fixtures.ts';

const fixture = (name: string) => join(import.meta.dirname, 'fixtures', 'skills', name);
const goodSkill = fixture('benign-minimal');
const goodAnswers = canaryProbes.map(probe => solveCanary(probe));
const mockModel = 'test-model';

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(import.meta.dirname, '.m4-'));
  const previous = process.env.SKILLGUARD_HOME;
  process.env.SKILLGUARD_HOME = join(root, 'private');
  t.after(() => {
    if (previous === undefined) delete process.env.SKILLGUARD_HOME;
    else process.env.SKILLGUARD_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function mockClient() {
  return async (prompt: string, model: string) => {
    assert.equal(model, mockModel);
    return { text: answerCanaryPrompt(prompt, goodAnswers), ttftMs: 200, outputMs: 100, completionTokens: 4 };
  };
}

test('MCP negotiates fifteen tools and its companion scans excellent', async t => {
  const root = sandbox(t);
  const report = scanSkillDir(join(import.meta.dirname, '..', 'skill'));
  assert.equal(report.rating, 'excellent');
  assert.ok(report.estimatedTokens < 350);
  const server = createSkillGuardMcpServer({
    scan: { roots: [goodSkill], cwd: root }, canary: { seed: 0, modelLabel: mockModel, client: mockClient() },
  });
  const client = new Client({ name: 'm4-test', version: '1.0.0' });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverSide);
  await client.connect(clientSide);
  const names = ['safe_fetch_skill', 'audit_local_skills', 'check_quarantine',
    'audit_background_actions', 'run_model_canary', 'preview_rule_distill', 'approve_quarantine',
    'purge_quarantine', 'start_session_canary', 'submit_session_canary', 'apply_rule_distill', 'rollback_rule_distill', 'open_dashboard',
    'record_skill_lesson', 'list_skill_lessons'];
  const listed = await client.listTools();
  assert.deepEqual(listed.tools.map(tool => tool.name).sort(), names.sort());
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    if (name === 'start_session_canary') {
      const first = (result.content as Array<{ type: string; text: string }>)[0];
      assert.equal(first.type, 'text');
      const challenge = JSON.parse(first.text);
      assert.deepEqual(challenge, (result.structuredContent as { result: unknown }).result);
      return challenge;
    }
    const summary = (result.structuredContent as { summaryText: string }).summaryText;
    assert.deepEqual(result.content, [{ type: 'text', text: summary }]);
    assert.doesNotMatch(summary, /^快捷/m);
    return (result.structuredContent as { result: unknown }).result;
  }

  const { reportId, ...fetched } = await call('safe_fetch_skill', { source: goodSkill }) as QuarantineItem & { reportId: string };
  assert.match(reportId, /^[\da-f-]{36}$/);
  assert.equal(fetched.status, 'quarantined');
  assert.equal((await call('audit_local_skills', { issuesOnly: false }) as { totalCount: number }).totalCount, 1);
  assert.deepEqual(await call('check_quarantine', { id: fetched.id }), fetched);
  assert.equal((await call('audit_background_actions') as { intact: boolean }).intact, true);
  assert.equal((await call('run_model_canary') as { status: string }).status, 'baseline_created');
  const targetPath = join(root, 'AGENTS.md');
  const preview = await call('preview_rule_distill', { skillDir: goodSkill, targetPath }) as { previewHash: string };
  assert.match(preview.previewHash, /^[a-f0-9]{64}$/);
  assert.equal(existsSync(targetPath), false);
  await call('approve_quarantine', { id: fetched.id, targetDir: join(root, 'approved') });
  await call('purge_quarantine', { id: fetched.id });
  const session = await call('start_session_canary') as { challengeId: string };
  const score = await call('submit_session_canary', { challengeId: session.challengeId, modelLabel: 'test', answers: {} });
  assert.equal((score as { tier: string }).tier, 'Tier-C');
  const recorded = await call('record_skill_lesson', { skillName: 'draft', rule: 'Keep paragraph breaks intact.' });
  assert.ok(recorded);
  assert.equal((await call('list_skill_lessons') as { totalCount: number }).totalCount, 1);
  assert.equal((await handleToolCall('safe_fetch_skill', {})).isError, true);
  assert.equal((await handleToolCall('constructor')).isError, true);
});

test('streamed canaries establish a baseline, detect drift and persist ordered history', async t => {
  sandbox(t);
  let answers = goodAnswers;
  let samples = firstChoices;
  let fingerprint = 'fp_baseline';
  let requests = 0;
  const mockFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://model.invalid/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer mock-key');
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, mockModel);
    assert.equal(request.stream, true);
    requests++;
    const prompt = request.messages[0].content;
    assert.equal(request.max_tokens, canaryProbes.some(probe => prompt === probe.prompt) ? 512 : 4);
    if (fingerprintPrompts.some(row => prompt === row)) assert.equal(request.temperature, 1);
    const encode = new TextEncoder();
    const text = answerCanaryPrompt(prompt, answers, samples);
    const delta = (content: string) => 'data: ' + JSON.stringify({ system_fingerprint: fingerprint,
      choices: [{ delta: { content } }] }) + '\r\n\r\n';
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = encode.encode(delta(text));
        controller.enqueue(bytes.slice(0, 4));
        controller.enqueue(bytes.slice(4));
        controller.enqueue(encode.encode('data: {"choices":[],"usage":{"completion_tokens":4}}\r\n\r\ndata: [DONE]\r\n\r\n'));
        controller.close();
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const budget = canaryProbes.reduce((sum, probe) => sum + estimateTokens(probe.prompt) + 128, 0);
  assert.ok(budget < 5000);
  assert.deepEqual(loadCanaryHistory(), []);
  const run = () => runCanary({ seed: 0, modelLabel: mockModel, apiUrl: 'https://model.invalid/v1/', apiKey: 'mock-key', fetch: mockFetch });
  const baseline = await run();
  assert.equal(baseline.status, 'baseline_created');
  assert.equal(baseline.totalScore, undefined);
  assert.equal(baseline.sampleCount, defaultSampleCount);
  assert.equal(baseline.probeDetails.length, 4);
  assert.ok(baseline.avgTtftMs >= 0);
  assert.equal(baseline.tokensPerSec, 0);
  answers = [...goodAnswers.slice(0, 2), '错误', '错误'];
  const drift = await run();
  assert.equal(drift.status, 'drift');
  answers = goodAnswers.map(() => 'incorrect');
  fingerprint = 'fp_changed';
  samples = secondChoices;
  const downgraded = await run();
  assert.equal(downgraded.status, 'suspected_downgrade');
  assert.equal(downgraded.jsd, 1);
  assert.equal(downgraded.probeDetails.filter(probe => probe.passed).length, 0);
  assert.equal(requests, 3 * (6 + defaultSampleCount));
  assert.deepEqual(loadCanaryHistory(), [baseline, drift, downgraded]);
  const stored = readFileSync(getPaths().canaryHistory, 'utf8');
  assert.equal(stored.trimEnd().split('\n').length, 3);
  assert.ok(!stored.includes('mock-key'));
});

test('distillation classifies rules and preserves exact document bytes through rollback', t => {
  const root = sandbox(t);
  const skill = join(root, 'custom');
  mkdirSync(skill);
  writeFileSync(join(skill, 'SKILL.md'), [
    '---', 'name: custom', 'description: Review one test result.', '---', '',
    '## When to use', 'Review one result.', '', "## Don't use", 'Skip unrelated reviews.', '',
    '## Language', 'Respond in English only.', '', '最终报告只用中文。', '',
    '## Format', 'Always think step by step during the review.', '',
    'Keep reports short.', '',
  ].join('\n'));
  const cards = analyzeSkill(skill);
  assert.deepEqual(new Set(cards.map(card => card.bucket)), new Set(['keep', 'bloat_degrade', 'conflict']));
  assert.ok(cards.every(card => card.estimatedTokens > 0 && card.reason));
  const selected = cards.filter(card => card.bucket === 'keep');
  const target = join(root, 'AGENTS.md');
  const prefix = '\ufeff# 手写规则\r\n\r\n<!-- skillguard:rules:begin -->\r\n';
  const suffix = '<!-- skillguard:rules:end -->\r\n\r\n手写尾注';
  const original = Buffer.from(prefix + '旧规则\r\n' + suffix);
  writeFileSync(target, original);
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const preview = previewDistill(selected, target);
  assert.match(preview.diff, /^--- .*\n\+\+\+ .*\n@@ /);
  assert.match(preview.diff, /-旧规则\r\n/);
  assert.match(preview.diff, /\+Keep reports short\.\r\n/);
  assert.equal(digest(readFileSync(target)), digest(original));

  const applied = applyDistill(selected, target);
  const updated = readFileSync(target, 'utf8');
  assert.ok(updated.startsWith(prefix) && updated.endsWith(suffix));
  assert.ok(!updated.includes('旧规则'));
  assert.deepEqual(readFileSync(applied.backupPath), original);
  assert.equal(previewDistill(selected, target).diff, '');
  assert.deepEqual(rollbackDistill(applied.backupPath), { ok: true });
  assert.equal(digest(readFileSync(target)), digest(original));

  const newSkill = join(root, 'new', 'SKILL.md');
  const created = applyDistill(selected, newSkill);
  assert.match(readFileSync(newSkill, 'utf8'), /^---\nname: custom\n/);
  rollbackDistill(created.backupPath);
  assert.equal(existsSync(newSkill), false);
  const guarded = applyDistill(selected, target);
  const edited = readFileSync(target, 'utf8') + '\r\n用户的新修改';
  writeFileSync(target, edited);
  assert.throws(() => rollbackDistill(guarded.backupPath), /发生变化/);
  assert.equal(readFileSync(target, 'utf8'), edited);
});

test('real HTTP requests validate every method in the frozen REST contract', async t => {
  const root = sandbox(t);
  const webDir = join(root, 'static');
  const server = await startApiServer({
    port: 0, webDir, scan: { roots: [goodSkill] }, canary: { seed: 0, modelLabel: mockModel, client: mockClient() },
  });
  t.after(async () => new Promise<void>((done, reject) => server.close(error => error ? reject(error) : done())));
  const address = server.address() as AddressInfo;
  assert.equal(address.address, '127.0.0.1');
  assert.ok(address.port > 0);
  const origin = 'http://' + address.address + ':' + address.port;
  const covered = new Set<ApiEndpoint>();
  async function call<K extends ApiEndpoint>(key: K, payload?: unknown, id?: string): Promise<ApiResponse<K>> {
    const route = API_CONTRACT[key];
    const url = id ? route.path.replace(':id', encodeURIComponent(id)) : route.path;
    const response = await fetch(origin + url, {
      method: route.method, ...(payload === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      }),
    });
    const data = await response.json();
    assert.equal(response.status, 200, key + ': ' + JSON.stringify(data));
    covered.add(key);
    return route.response.parse(data) as ApiResponse<K>;
  }
  assert.deepEqual(await call('canaryProfiles'), []);
  assert.equal((await call('health')).pid, process.pid);
  assert.ok((await call('targets')).length >= 9);
  const customTarget = await call('addTarget', { label: 'ContractHost', path: join(root, 'contract-host') });
  assert.equal(customTarget.custom, true);
  assert.deepEqual(await call('deleteTarget', undefined, customTarget.id), { ok: true });
  assert.deepEqual(await call('updateCanaryProfiles', []), []);
  assert.equal((await call('watcherStatus')).running, false);
  assert.deepEqual(await call('canaryHistory'), []);
  assert.equal((await call('overview')).totalSkills, 1);
  const scans = await call('scan', {});
  assert.equal(scans.scanned, 1);
  assert.deepEqual(await call('skills'), scans.reports);
  assert.deepEqual(await call('quarantine'), []);
  const item = await call('fetch', { source: goodSkill });
  assert.equal((await call('quarantine'))[0].id, item.id);
  const installed = await call('approve', { id: item.id, targetDir: join(root, 'installed') }, item.id);
  assert.ok(existsSync(join(installed.installedPath, 'SKILL.md')));
  assert.deepEqual(await call('purge', undefined, item.id), { ok: true });
  assert.deepEqual(await call('quarantine'), []);
  assert.equal((await call('audit')).intact, true);
  assert.deepEqual(await call('whitelist'), { patterns: [], paths: [] });
  const whitelist = await call('updateWhitelist', { patterns: ['sample'] });
  assert.deepEqual(await call('whitelist'), whitelist);
  const run = await call('canaryRun', { modelLabel: mockModel });
  assert.deepEqual(await call('canaryHistory'), [run]);
  assert.equal((await call('overview')).lastCanary?.runId, run.runId);
  assert.deepEqual(await call('lessons'), []);
  const lesson = await call('recordLesson', { skillName: 'draft', rule: 'Keep paragraph breaks intact.' });
  assert.equal((await call('lessons'))[0].id, lesson.id);
  assert.match((await call('fromLessons', { lessonIds: [lesson.id] })).managedText, /Keep paragraph breaks intact/);
  assert.deepEqual(await call('deleteLesson', undefined, lesson.id), { ok: true });
  const cards = await call('analyze', { skillDir: goodSkill });
  assert.ok(Array.isArray(cards));
  const targetPath = join(root, 'AGENTS.md');
  writeFileSync(targetPath, '# Existing content');
  assert.match((await call('preview', { cards, targetPath })).diff, /\+<!-- skillguard:rules:begin -->/);
  const { backupPath } = await call('apply', { cards, targetPath });
  assert.deepEqual(await call('rollback', { backupPath }), { ok: true });
  assert.equal(readFileSync(targetPath, 'utf8'), '# Existing content');
  assert.deepEqual([...covered].sort(), Object.keys(API_CONTRACT).sort());

  assert.equal((await fetch(origin + API_PATHS.purge.replace(':id', 'invalid'), { method: 'POST' })).status, 400);
  assert.equal((await fetch(origin + API_PATHS.purge.replace(':id', item.id), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: randomUUID() }),
  })).status, 400);
  assert.equal((await fetch(origin + API_PATHS.scan, {
    method: 'POST', headers: { Origin: 'https://unrelated.invalid' },
  })).status, 403);
  assert.equal((await fetch(origin + '/api/unknown')).status, 404);
  assert.match(await (await fetch(origin + '/')).text(), /构建产物尚未生成/);
  mkdirSync(webDir);
  writeFileSync(join(webDir, 'index.html'), '<title>SPA test</title>');
  writeFileSync(join(webDir, 'main.js'), 'console.log("ready")');
  assert.match(await (await fetch(origin + '/skills/example')).text(), /SPA test/);
  assert.match((await fetch(origin + '/main.js')).headers.get('content-type') ?? '', /javascript/);
  assert.equal((await fetch(origin + '/missing.js')).status, 404);
});

test('CLI help and local commands run through the executable entry point', t => {
  const root = sandbox(t);
  const cli = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const invoke = (...args: string[]) => {
    const output = spawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], { encoding: 'utf8' });
    assert.equal(output.status, 0, output.stderr);
    return output.stdout;
  };
  const help = invoke('--help');
  for (const name of ['scan', 'fetch', 'quarantine', 'audit', 'canary', 'distill', 'hook', 'mcp', 'ui', 'watch']) {
    assert.match(help, new RegExp('^  ' + name + '(?:\\s|$)', 'm'));
  }
  assert.equal(JSON.parse(invoke('scan', goodSkill)).rating, 'excellent');
  const item = JSON.parse(invoke('fetch', goodSkill)) as QuarantineItem;
  assert.equal(JSON.parse(invoke('quarantine', 'list'))[0].id, item.id);
  assert.equal(JSON.parse(invoke('quarantine', 'approve', item.id, join(root, 'installed'))).ok, true);
  assert.equal(JSON.parse(invoke('quarantine', 'purge', item.id)).ok, true);
  assert.deepEqual(JSON.parse(invoke('canary', '--history')), []);
  assert.ok(JSON.parse(invoke('distill', 'analyze', goodSkill)).length > 0);
  const target = join(root, 'SKILL.md');
  assert.match(invoke('distill', 'preview', goodSkill, target), /^--- \/dev\/null/);
  const applied = JSON.parse(invoke('distill', 'apply', goodSkill, target));
  assert.equal(JSON.parse(invoke('distill', 'rollback', applied.backupPath)).ok, true);
  const hooks = join(root, 'hooks.json');
  assert.equal(JSON.parse(invoke('hook', 'install', hooks)).changed, true);
  const uninstalled = JSON.parse(invoke('hook', 'uninstall', hooks));
  assert.equal(uninstalled.changed, true);
  assert.equal(JSON.parse(invoke('hook', 'rollback', uninstalled.backupPath)).ok, true);
  assert.equal(JSON.parse(invoke('hook', 'check', 'pwd')).decision, 'allow');
  assert.equal(JSON.parse(invoke('audit')).entries.length, 1);
});

test('the CLI MCP entry point speaks stdio without extra output', async t => {
  const root = sandbox(t);
  const built = join(import.meta.dirname, '..', 'dist', 'cli.js');
  const runtime = existsSync(built) ? [built] :
    ['--experimental-strip-types', join(import.meta.dirname, '..', 'src', 'cli.ts')];
  const transport = new StdioClientTransport({
    command: process.execPath, args: [...runtime, 'mcp'],
    env: { SKILLGUARD_HOME: join(root, 'private') }, stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-smoke', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(transport, { timeout: 5000 });
  assert.equal((await client.listTools()).tools.length, 15);
});
