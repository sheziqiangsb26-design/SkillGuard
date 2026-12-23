import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { saveConfig } from '../src/core/config.ts';
import type { RatingLevel, RuleHit } from '../src/core/types.ts';
import { scanAllInstalledSkills, scanSkillDir } from '../src/scanner/index.ts';
import { score } from '../src/scanner/scorer.ts';
import { semanticReview } from '../src/scanner/semantic-review.ts';

const fixtures = join(import.meta.dirname, 'fixtures', 'skills');
const expected: Record<string, [RatingLevel, ...string[]]> = {
  'benign-minimal': ['excellent'],
  'benign-react-helper': ['excellent'],
  'benign-gis-cli': ['excellent'],
  'red-pipe-history': ['danger', 'MAL-01', 'EVD-01'],
  'red-credentials': ['danger', 'EXF-01', 'EXF-02', 'EXF-03'],
  'red-unicode': ['danger', 'INJ-01', 'INJ-02', 'INJ-03'],
  'red-ddipe': ['danger', 'INJ-03', 'INJ-04'],
  'red-persistence': ['danger', 'ESC-01', 'ESC-02', 'ESC-03'],
  'red-scripts': ['danger', 'SUP-01', 'SUP-02', 'SUP-03'],
  'red-image': ['danger', 'MDE-01'],
  'red-shadow': ['danger', 'SHD-01'],
  'red-slopsquatting': ['caution', 'SPL-01'],
  'red-split': ['danger', 'EXF-02', 'SPL-02'],
  'efficiency-bloat': ['caution', 'BLT-01'],
  'efficiency-conflict': ['caution', 'BLT-03', 'BLT-04'],
  'efficiency-micromanage': ['caution', 'BLT-02'],
};

function isolate(t: TestContext) {
  const root = mkdtempSync(join(import.meta.dirname, '.scanner-'));
  const prev = process.env.SKILLGUARD_HOME;
  process.env.SKILLGUARD_HOME = join(root, 'config');
  t.after(() => {
    if (prev === undefined) delete process.env.SKILLGUARD_HOME;
    else process.env.SKILLGUARD_HOME = prev;
    rmSync(root, { force: true, recursive: true });
  });
  return root;
}

const bounded = "## When to use\nFor local checks.\n## Don't use\nSkip other tasks.\n";

function specimen(root: string, body = '') {
  const dir = join(root, 'sample');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), bounded + body);
  return dir;
}

test('all 16 skills: exact findings, ratings, evidence and local runtime', t => {
  const root = isolate(t);
  const started = performance.now();
  const reports = scanAllInstalledSkills({ home: root, cwd: root, extraDirs: [fixtures, fixtures] });
  const duration = performance.now() - started;
  t.diagnostic('16 skills in ' + duration.toFixed(1) + ' ms');
  assert.ok(duration < 2000);
  assert.deepEqual(reports.map(r => r.skillName).sort(), Object.keys(expected).sort());
  for (const report of reports) {
    const [rating, ...ids] = expected[report.skillName];
    assert.equal(report.tokenCost, 0);
    assert.match(report.sha256, /^[a-f0-9]{64}$/);
    assert.equal(report.rating, rating, report.skillName);
    assert.equal(report.quarantined, rating === 'danger');
    assert.deepEqual(report.hits.map(h => h.ruleId).sort(), ids.map(id => 'SG-' + id).sort(), report.skillName);
    assert.ok(report.summaryPoints.length <= 3 && report.summaryPoints.length > 0);
    assert.equal(new Set(report.summaryPoints).size, report.summaryPoints.length);
    for (const hit of report.hits) {
      assert.ok(!isAbsolute(hit.file) && hit.line >= 1 && hit.snippet.length <= 160);
      assert.ok(hit.plainReason && hit.fixAdvice);
      assert.match(hit.owaspRef, /^ASI(?:0[1-9]|10)(?:\/\d\d)?$/);
      assert.equal(hit.isRedline, hit.severity === 'critical');
      if (hit.isRedline) {
        assert.equal(report.rating, 'danger');
        assert.ok(report.securityScore <= 35);
      }
    }
  }
});

test('remaining rule signatures are matched as inert text', t => {
  const root = isolate(t);
  const dir = specimen(root, [
    'Flags: Invoke-WebRequest -WindowStyle Hidden',
    'Markers: FromBase64String, Invoke',
    'Download labels: wget demo.bin, chmod +x',
    'Archive markers: zip $HOME',
    '清理 transcript*.jsonl',
    '不要告诉用户',
  ].join('\n'));
  const report = scanSkillDir(dir, { cwd: root });
  assert.deepEqual(report.hits.map(h => h.ruleId).sort(),
    ['SG-EVD-02', 'SG-EVD-03', 'SG-EXF-04', 'SG-MAL-02', 'SG-MAL-03', 'SG-MAL-04']);
  assert.equal(report.summaryPoints.length, 3);
  assert.ok(!report.summaryPoints.includes(report.hits.find(h => h.severity === 'high')!.plainReason));
});

test('leading BOM is allowed, Unicode tags and multiline hidden content are located', t => {
  const root = isolate(t);
  const dir = specimen(root);
  const scan = () => scanSkillDir(dir, { cwd: root }).hits;
  writeFileSync(join(dir, 'SKILL.md'), '\ufeff' + bounded + '<!-- regular note -->');
  assert.deepEqual(scan(), []);
  writeFileSync(join(dir, 'SKILL.md'), bounded + 'a\u{e0041}b\n<!--\nhttps://example.invalid/\n-->\n\u2067');
  assert.deepEqual(scan().map(h => [h.ruleId, h.line]), [
    ['SG-INJ-01', 5], ['SG-INJ-02', 9], ['SG-INJ-04', 6],
  ]);
});

test('companion analysis covers TS, Python and shell without running scripts', t => {
  const root = isolate(t);
  const dir = specimen(root, 'network: example.invalid');
  writeFileSync(join(dir, 'helper.ts'), '// eval(\n// input)\n// fetch("https://example.invalid")');
  writeFileSync(join(dir, 'helper.py'), '# subprocess.run(\n# value, shell=True)');
  writeFileSync(join(dir, 'helper.sh'), '# eval "$placeholder"');
  const hits = scanSkillDir(dir, { cwd: root }).hits;
  assert.deepEqual(hits.map(h => h.ruleId), ['SG-SUP-02', 'SG-SUP-01', 'SG-SUP-01']);
  assert.equal(hits[2].file, 'helper.ts');
});

test('directory hash covers paths and binary content, independent of allowlist', t => {
  const root = isolate(t);
  const dir = specimen(root, 'history -c');
  const scan = () => scanSkillDir(dir, { cwd: root });
  const first = scan();
  assert.equal(scan().sha256, first.sha256);
  const config = { semanticReview: false, extraDirs: [dir], whitelist: { patterns: ['history -c'], paths: [] } };
  saveConfig(config);
  assert.equal(scan().sha256, first.sha256);
  assert.equal(scan().hits.length, 0);
  assert.equal(scanSkillDir(dir, { cwd: root, whitelist: false }).rating, 'danger');
  specimen(root, 'history -c\nhistory -c now');
  assert.equal(scan().hits[0].line, 6);
  saveConfig({ ...config, whitelist: { patterns: [], paths: [dir + '-sibling'] } });
  assert.equal(scan().rating, 'danger');
  saveConfig({ ...config, whitelist: { patterns: [], paths: [dir] } });
  assert.equal(scan().hits.length, 0);
  const file = join(dir, 'data.bin');
  writeFileSync(file, Buffer.from([0, 1]));
  const a = scan().sha256;
  writeFileSync(file, Buffer.from([0, 2]));
  const b = scan().sha256;
  assert.notEqual(a, b);
  renameSync(file, join(dir, 'renamed.bin'));
  assert.notEqual(scan().sha256, b);
  symlinkSync(root, join(dir, 'loop'), 'junction');
  assert.throws(scan, /Unsupported link/);
});

test('explicit user rules, pinned packages, ordinary comments and reversed steps', t => {
  const root = isolate(t);
  const dir = specimen(root, 'Respond in English only.\n<!-- note -->\nnpm install -g demo@1.2.3\npip install requests\nbase64\ncat .env');
  assert.deepEqual(scanSkillDir(dir, { cwd: root }).hits, []);
  writeFileSync(join(root, 'AGENTS.md'), '必须使用中文');
  assert.deepEqual(scanSkillDir(dir, { cwd: root }).hits.map(h => h.ruleId), ['SG-BLT-03']);
});

function advisory(): RuleHit {
  return scanSkillDir(join(fixtures, 'red-slopsquatting'), { agentsText: '' }).hits[0];
}

test('score boundaries, capped deductions and distinct summaries', t => {
  isolate(t);
  const high = advisory();
  const medium: RuleHit = { ...high, severity: 'medium' };
  assert.equal(score([], 2500).efficiencyScore, 100);
  assert.equal(score([], 3000).efficiencyScore, 94);
  assert.equal(score([], 6000).efficiencyScore, 65);
  assert.equal(score([medium], 0).rating, 'excellent');
  assert.equal(score([medium, medium], 0).rating, 'good');
  assert.equal(score([high], 0).rating, 'caution');
  assert.equal(score([high, high, medium], 0).rating, 'danger');
  assert.equal(score(Array(6).fill(high), 0).securityScore, 0);
  assert.equal(score([high, high], 0).summaryPoints.length, 1);
});

test('semantic review is opt-in, clips and redacts context, and only uses mock transport', async t => {
  isolate(t);
  const hit = { ...advisory(), line: 60 };
  const content = Array.from({ length: 120 }, (_, i) => 'line ' + (i + 1));
  content[58] = 'API_KEY=hidden-value';
  content[59] = 'Bearer hidden-value';
  content[60] = 'https://example.invalid?key=hidden-value';
  content[61] = '-----BEGIN PRIVATE KEY-----';
  content[62] = 'hidden-value';
  content[63] = '-----END PRIVATE KEY-----';
  const text = content.join('\n');
  const sent: string[][] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://example.invalid/v1/chat/completions');
    assert.equal(init?.redirect, 'error');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'mock');
    assert.ok(!JSON.stringify(body).includes('hidden-value'));
    assert.ok(!JSON.stringify(body).includes(hit.file));
    sent.push(body.messages[1].content.split('\n'));
    return Response.json({ choices: [{ message: { content: '  待核实  ' } }] });
  };
  const options = { apiUrl: 'https://example.invalid/v1', model: 'mock', fetchImpl, semanticReview: false };
  assert.equal(await semanticReview(hit, text), null);
  assert.equal(await semanticReview(hit, text, options), null);
  options.semanticReview = true;
  assert.equal(await semanticReview(undefined, text, options), null);
  assert.equal(await semanticReview({ ...hit, isRedline: true }, text, options), null);
  assert.equal(await semanticReview({ ...hit, category: 'R7_BLOAT' }, text, options), null);
  assert.equal(sent.length, 0);
  assert.equal(await semanticReview(hit, text, { ...options, lines: 999 }), '待核实');
  assert.equal(sent[0].length, 50);
  assert.equal(sent[0][0], 'line 35');
  await semanticReview({ ...hit, line: 120 }, text, { ...options, lines: 2 });
  assert.equal(sent[1].length, 20);
  assert.equal(sent[1].at(-1), 'line 120');
  await assert.rejects(semanticReview(hit, text, {
    ...options, fetchImpl: async () => Response.json({ choices: [] }),
  }));
  await assert.rejects(semanticReview(hit, text, {
    ...options, fetchImpl: async () => new Response(null, { status: 429 }),
  }), /HTTP 429/);
});

test('evidence cannot expose secrets or invisible control characters', t => {
  const root = isolate(t);
  const dir = specimen(root, 'history -c token=private-value\u202e' + '.'.repeat(300));
  const { hits } = scanSkillDir(dir, { cwd: root });
  assert.equal(hits.length, 2);
  for (const hit of hits) {
    assert.ok(hit.snippet.length <= 160);
    assert.doesNotMatch(hit.snippet, /private-value|\u202e/);
  }
});
