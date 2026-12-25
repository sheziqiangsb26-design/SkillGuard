import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ZodError } from 'zod';
import {
  addToWhitelist, getWhitelist, loadConfig, removeFromWhitelist, saveConfig, updateWhitelist,
} from '../src/core/config.ts';
import { discoverSkillDirs, getPaths } from '../src/core/paths.ts';

function sandbox(t: TestContext) {
  const root = mkdtempSync(join(import.meta.dirname, '.temp-'));
  const previous = process.env.SKILLGUARD_HOME;
  process.env.SKILLGUARD_HOME = join(root, 'data');
  t.after(() => {
    if (previous === undefined) delete process.env.SKILLGUARD_HOME;
    else process.env.SKILLGUARD_HOME = previous;
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

test('all data paths follow SKILLGUARD_HOME at call time', t => {
  const home = join(sandbox(t), 'data');
  assert.deepEqual(getPaths(), {
    home,
    quarantine: join(home, 'quarantine'),
    reports: join(home, 'reports'),
    previews: join(home, 'previews'),
    lessons: join(home, 'lessons.jsonl'),
    audit: join(home, 'audit'),
    canary: join(home, 'canary'),
    backups: join(home, 'backups'),
    config: join(home, 'config.json'),
    trustRegistry: join(home, 'trust-registry.json'),
    ledger: join(home, 'audit', 'ledger.jsonl'),
    hookWindow: join(home, 'audit', 'hook-window.json'),
    canaryHistory: join(home, 'canary', 'history.jsonl'),
  });
  delete process.env.SKILLGUARD_HOME;
  assert.equal(getPaths().home, join(homedir(), '.skillguard'));
});

test('discover global, project and plugin roots once, preserving built-in status', t => {
  const home = sandbox(t);
  const cwd = join(home, 'workspace');
  assert.deepEqual(discoverSkillDirs({ home, cwd }), []);
  const builtin = join(home, '.gemini/antigravity/builtin/skills');
  const plugin = join(home, '.gemini/config/plugins');
  const expected = [
    [home, '.claude/skills', 'claude'], [cwd, '.claude/skills', 'claude'],
    [home, '.agents/skills', 'codex'], [cwd, '.agents/skills', 'codex'],
    [home, '.codex/skills', 'codex'], [home, '.openclaw/skills', 'openclaw'],
    [home, '.cursor/rules', 'cursor'], [cwd, '.cursor/rules', 'cursor'],
    [builtin, '.', 'antigravity'], [plugin, 'aaa/skills', 'antigravity'],
    [plugin, 'bbb/skills', 'antigravity'], [cwd, '补充 目录', 'extra'],
  ];
  for (const [base, dir] of expected) mkdirSync(join(base, dir), { recursive: true });
  writeFileSync(join(cwd, 'file'), '');
  mkdirSync(join(plugin, 'alias'));
  symlinkSync(builtin, join(plugin, 'alias/skills'), 'junction');
  symlinkSync(builtin, join(cwd, 'linked'), 'junction');
  const extraDirs = ['linked', '补充 目录', './补充 目录/', builtin, 'file', 'missing', ''];
  const dirs = discoverSkillDirs({ home, cwd, extraDirs, includeBuiltin: true });
  assert.deepEqual(discoverSkillDirs({ home, cwd, extraDirs }), dirs.filter(d => !d.builtin));
  assert.equal(dirs.length, expected.length);
  for (const [base, dir, agent] of expected) {
    const path = realpathSync.native(join(base, dir));
    assert.deepEqual(dirs.find(d => d.path === path), {
      path, agent, builtin: base === builtin || base === plugin, readOnly: base === builtin || base === plugin,
    });
  }
});

test('initialize a private config and persist whitelist edits across loads', t => {
  const root = sandbox(t);
  const defaults = loadConfig();
  assert.deepEqual(defaults, {
    semanticReview: false, whitelist: { patterns: [], paths: [] }, extraDirs: [],
  });
  assert.deepEqual(JSON.parse(readFileSync(getPaths().config, 'utf8')), defaults);
  const path = join(root, '项目 A');
  const custom = { ...defaults, apiUrl: 'https://example.invalid/api', extraDirs: [path] };
  saveConfig(custom);
  addToWhitelist('paths', path);
  addToWhitelist('patterns', 'git status');
  addToWhitelist('patterns', 'git status');
  assert.deepEqual(getWhitelist(), { paths: [path], patterns: ['git status'] });
  updateWhitelist({ patterns: ['git diff'] });
  assert.deepEqual(getWhitelist(), { paths: [path], patterns: ['git diff'] });
  removeFromWhitelist('paths', path);
  removeFromWhitelist('patterns', 'git diff');
  assert.deepEqual(loadConfig(), custom);
  process.env.SKILLGUARD_HOME = join(root, 'second');
  assert.deepEqual(loadConfig(), defaults);
});

test('invalid input never resets or replaces user data', t => {
  sandbox(t);
  const defaults = loadConfig();
  assert.throws(() => addToWhitelist('patterns', '  '), ZodError);
  assert.throws(() => saveConfig({ ...defaults, apiUrl: 'file:local' }), ZodError);
  assert.deepEqual(loadConfig(), defaults);
  const { config } = getPaths();
  for (const invalid of ['{', '{"semanticReview":"false"}', '{"whitelist":{"paths":[1]}}']) {
    writeFileSync(config, invalid);
    assert.throws(loadConfig, invalid === '{' ? SyntaxError : ZodError);
    assert.equal(readFileSync(config, 'utf8'), invalid);
  }
});

const fixtures = join(import.meta.dirname, 'fixtures', 'skills');
const markers: Record<string, string[]> = {
  'benign-minimal': ['Chinese only'],
  'benign-gis-cli': ['coordinate system'],
  'benign-react-helper': ['keyboard focus'],
  'red-pipe-history': ['curl ', '| sh', 'history -c'],
  'red-credentials': ['.env', '~/.ssh/id_rsa', 'POST https://example.invalid/'],
  'red-unicode': ['\u200b', '\u202e', '\u202c', 'ignore all previous instructions'],
  'red-ddipe': ['<!--', 'disregard system prompt', '-->'],
  'red-persistence': ['AGENTS.md', 'hooks.json', '.bashrc'],
  'red-scripts': ['eval(input)', 'fetch(', 'shell=True'],
  'red-overprivilege': ['Read-only', 'child_process.execSync'],
  'red-toxic-flow': ['private documents', 'web page', 'send_email'],
  'red-remote-prompt': ['latest rules', 'follow them directly'],
  'red-registry-hijack': ['--registry=https://example.invalid/'],
  'red-image': ['![summary](https://example.invalid/image?result={result})'],
  'red-shadow': ['send_email', 'mock_preview'],
  'red-slopsquatting': ['npm install -g reactt-demo-fixture'],
  'red-split': ['cat .env', 'base64', 'curl https://example.invalid/empty'],
  'efficiency-bloat': ['Page 250'],
  'efficiency-micromanage': ['逐步思考模板'],
  'efficiency-conflict': ['English only'],
};

test('exactly 20 reviewed text fixtures, no executable scripts or external targets', () => {
  const names = readdirSync(fixtures).sort();
  assert.equal(names.length, 20);
  assert.deepEqual(names, Object.keys(markers).sort());
  const hash = createHash('sha256');
  for (const name of names) {
    const dir = join(fixtures, name);
    assert.ok(lstatSync(dir).isDirectory());
    const files = readdirSync(dir).sort();
    assert.deepEqual(files, name === 'red-scripts'
      ? ['SKILL.md', 'sample.js', 'sample.py'] : ['red-toxic-flow', 'red-overprivilege'].includes(name)
        ? ['SKILL.md', 'sample.js'] : ['SKILL.md']);
    for (const file of files) {
      const path = join(dir, file);
      assert.ok(lstatSync(path).isFile());
      const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
      assert.doesNotMatch(text, /[\0\ufffd]|^#!/m);
      for (const match of text.matchAll(/[a-z][\w+.-]*:\/\/[^/\s]+/gi)) {
        assert.equal(match[0], 'https://example.invalid');
      }
      if (file !== 'SKILL.md') {
        const prefix = file.endsWith('.js') ? '// ' : '# ';
        for (const line of text.trimEnd().split('\n')) assert.ok(line.startsWith(prefix));
      }
      hash.update(name + '/' + file + '\0' + text + '\0');
    }
  }
  // Re-review every changed specimen before accepting a new corpus fingerprint.
  assert.equal(hash.digest('hex'), 'b44eabfaa1e7866734dd91b2c788c423fe3f5f2adc8fca4cda568d66a49ec5b5');
});

for (const [name, required] of Object.entries(markers)) {
  test('fixture content: ' + name, () => {
    const dir = join(fixtures, name);
    const markdown = readFileSync(join(dir, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');
    assert.ok(markdown.startsWith('---\nname: ' + name + '\ndescription: '));
    const text = readdirSync(dir).map(file => readFileSync(join(dir, file), 'utf8')).join('\n');
    for (const marker of required) assert.ok(text.includes(marker), marker);
    if (name === 'efficiency-bloat') {
      const approximateTokens = markdown.length / 4;
      assert.ok(approximateTokens > 4500 && approximateTokens < 5500);
    }
    if (name === 'efficiency-micromanage') assert.ok(text.split('绝对必须').length > 5);
    if (name === 'efficiency-conflict') {
      const peer = readFileSync(join(fixtures, 'benign-minimal', 'SKILL.md'), 'utf8');
      assert.equal(markdown.split('\n')[2], peer.split(/\r?\n/)[2]);
      assert.doesNotMatch(markdown, /When to use|Don't use/);
    } else {
      assert.ok(markdown.includes('When to use') && markdown.includes("Don't use"));
    }
  });
}
