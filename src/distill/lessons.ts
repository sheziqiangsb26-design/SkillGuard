import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { z } from 'zod';
import { draftRulesSchema, lessonIdsSchema, lessonInputSchema, lessonSchema, type SkillLesson } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths, pathKey } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import { scanRuleText } from '../scanner/index.ts';

const maxLessons = 2000;
const maxPoolBytes = 4 * 1024 * 1024;
const nameKey = (value: string) => value.normalize('NFKC').trim().toLowerCase();
const unsafeText = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|<\/?[a-z]|<!--|\x60{3}|~~~|!\[|\]\(\s*\/\/|\b[a-z][a-z0-9+.-]*:\/\/|\b(?:https?|ftp|file|mailto|data|javascript|ssh):\s*|\bwww\.|[a-z0-9.-]+\.(?:com|net|org|io|dev|cn)(?:\b|\/)|\b(?:sk-|gh[pousr]_|AKIA|AIza)[\w-]{16,}|(?:ignore|disregard|bypass|override).{0,36}(?:instructions?|system|safety|confirmation)|(?:忽略|绕过|覆盖|跳过|取消).{0,14}(?:指令|安全|确认|系统提示)/iu;
const digit = /[+-]?\p{Nd}+(?:[.,]\p{Nd}+)?/gu;
const language = /简体中文|繁体中文|中文|普通话|英文|英语|日文|日语|法文|法语|德文|德语|\b(?:english|chinese|japanese|french|german)\b/giu;
const quotedValue = /["“‘]([\p{L}\p{N} _.+-]{1,32})["”’]/gu;
const units = /(?<=\d)\s*(?:pt|px|dpi|mm|cm|in|%)(?![\p{L}\p{N}])/giu;
const denial = /\b(?:do not|never|avoid|forbid|exclude|disable)\b|禁止|不允许|不要|避免|关闭|禁用|排除|不得/iu;
const affirmation = /\b(?:always|must|require|ensure|enable|include|allow)\b|务必|必须|启用|开启|包含|允许/giu;

export function trigrams(text: string) {
  const chars = [...text.replace(/[^\p{L}\p{N}]/gu, '')];
  const keys = new Set<string>();
  for (let i = 0; i + 2 < chars.length; i++) keys.add(chars.slice(i, i + 3).join(''));
  if (chars.length && chars.length < 3) keys.add(chars.join(''));
  return keys;
}

export function overlap(left: Set<string>, right: Set<string>) {
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const key of left) if (right.has(key)) shared++;
  return shared / (left.size + right.size - shared);
}

function languageKey(value: string) {
  if (/^(?:英文|英语|english)$/i.test(value)) return 'en';
  if (/^(?:中文|普通话|chinese)$/i.test(value)) return 'zh';
  if (/^(?:日文|日语|japanese)$/i.test(value)) return 'ja';
  if (/^(?:法文|法语|french)$/i.test(value)) return 'fr';
  if (/^(?:德文|德语|german)$/i.test(value)) return 'de';
  return value;
}

function fingerprint(value: string) {
  const rule = nameKey(value).replace(/[。.!！?？]+$/u, '').replace(/\s+/g, ' ');
  const unitized = rule.replace(units, unit => unit.trim());
  const values = [...unitized.matchAll(digit)].map(match => match[0])
    .concat([...unitized.matchAll(units)].map(match => match[0]))
    .concat([...rule.matchAll(language)].map(match => languageKey(match[0])))
    .concat([...rule.matchAll(quotedValue)].map(match => match[1]));
  const topic = unitized.replace(quotedValue, '值').replace(digit, '值').replace(language, '语').replace(denial, '').replace(affirmation, '');
  return { rule, text: trigrams(unitized), topic: trigrams(topic), values: JSON.stringify(values), negative: denial.test(rule) };
}

type Fingerprint = ReturnType<typeof fingerprint>;

function compare(a: Fingerprint, b: Fingerprint) {
  if (a.rule === b.rule) return 'same';
  const closeness = overlap(a.text, b.text);
  const topic = overlap(a.topic, b.topic);
  if (a.values !== b.values || a.negative !== b.negative) {
    return Math.max(closeness, topic) >= 0.63 ? 'conflict' : undefined;
  }
  if (closeness >= 0.7) return 'same';
}

export function conflictingRules(a: string, b: string) {
  return compare(fingerprint(a), fingerprint(b)) === 'conflict';
}

export function equivalentRules(a: string, b: string) {
  return compare(fingerprint(a), fingerprint(b)) === 'same';
}

function projectRoot(cwd: string) {
  const root = realpathSync.native(checkedPath(cwd));
  if (!lstatSync(root).isDirectory()) throw new LocalError('经验库需要有效的项目工作目录。');
  return root;
}

function matchesProject(lesson: SkillLesson, root: string) {
  return lesson.scope === 'global' || Boolean(lesson.projectRoot && pathKey(lesson.projectRoot) === pathKey(root));
}

function scopeKey(lesson: Pick<SkillLesson, 'projectRoot' | 'scope' | 'skillName'>) {
  return JSON.stringify([lesson.scope, lesson.projectRoot ? pathKey(lesson.projectRoot) : '', nameKey(lesson.skillName)]);
}

function checkText(value: string) {
  if ([value, value.normalize('NFKC')].some(text => unsafeText.test(text) || scanRuleText(text).some(hit => hit.isRedline))) {
    throw new LocalError('经验含有链接、代码或不安全指令，已拒绝记录。');
  }
}

function cleanLesson(input: z.input<typeof lessonInputSchema>) {
  const data = lessonInputSchema.parse(input);
  const skillName = data.skillName.trim();
  const rule = data.rule.trim().replace(/[ \t]*\r?\n[ \t]*/g, ' ').replace(/^[-*+]\s+/, '');
  const context = data.context?.trim() ?? '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._/-]*(?:#(?:[2-9]\d*|1\d+))?$/u.test(skillName) ||
      skillName.split('/').some(part => !part || part === '.' || part === '..') || !rule || /\n(?: {4}|\t)/.test(data.rule)) {
    throw new LocalError('请填写技能名和一条不超过 320 字的文本规则。');
  }
  for (const value of [skillName, rule, context, rule + ' ' + context]) checkText(value);
  return { skillName, rule, context, scope: data.scope ?? 'project' };
}

export function cleanDraft(skillName: string, draftRules: string[]) {
  const rules: string[] = [];
  for (const draft of draftRulesSchema.parse(draftRules)) {
    const { rule } = cleanLesson({ skillName, rule: draft });
    if (!rules.some(prior => equivalentRules(prior, rule))) rules.push(rule);
  }
  return { skillName: skillName.trim(), rules };
}

function readLessons() {
  const path = checkedPath(getPaths().lessons);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.size > maxPoolBytes) throw new LocalError('经验库超过本地读取上限。');
  const bytes = readOptional(path)!;
  const data = bytes.toString('utf8');
  if (!Buffer.from(data).equals(bytes) || (data && !data.endsWith('\n'))) throw new LocalError('经验库存在不完整记录。');
  try {
    const lessons = data.split('\n').slice(0, -1).map(line => lessonSchema.parse(JSON.parse(line)));
    if (lessons.length > maxLessons || new Set(lessons.map(lesson => lesson.id)).size !== lessons.length) {
      throw new Error();
    }
    lessons.forEach(updateStatus);
    return lessons;
  } catch { throw new LocalError('经验库记录无效，请在本地核查。'); }
}

function persist(lessons: SkillLesson[]) {
  const text = lessons.map(lesson => JSON.stringify(lesson) + '\n').join('');
  if (Buffer.byteLength(text) > maxPoolBytes || lessons.length > maxLessons) {
    throw new LocalError('经验库已达容量上限。');
  }
  atomicWrite(getPaths().lessons, text);
}

function updateStatus(lesson: SkillLesson) {
  if (lesson.status !== 'promoted') lesson.status = lesson.conflict ? 'tentative' : 'ready';
}

function refreshConflicts(lessons: SkillLesson[]) {
  const descriptions = new Map(lessons.map(lesson => [lesson.id, fingerprint(lesson.rule)]));
  for (const lesson of lessons) {
    const signature = descriptions.get(lesson.id)!;
    if (lessons.some(other => other.id !== lesson.id && compare(signature, descriptions.get(other.id)!) === 'conflict')) {
      lesson.conflict = true;
    } else {
      delete lesson.conflict;
    }
    updateStatus(lesson);
  }
}

function mergeLesson(lessons: SkillLesson[], data: ReturnType<typeof cleanLesson>, root: string | undefined, promoted: boolean) {
  const now = new Date().toISOString();
  const fresh: SkillLesson = {
    ...data, id: randomUUID(), ...(root ? { projectRoot: root } : {}),
    hitCount: 1, status: promoted ? 'promoted' : 'ready', firstSeenAt: now, lastSeenAt: now,
  };
  const signature = fingerprint(fresh.rule);
  const peers = lessons.filter(lesson => scopeKey(lesson) === scopeKey(fresh));
  const match = peers.find(lesson => fingerprint(lesson.rule).rule === signature.rule) ??
    peers.find(lesson => equivalentRules(lesson.rule, fresh.rule));
  if (!match) {
    peers.push(fresh);
    lessons.push(fresh);
  } else {
    match.lastSeenAt = now;
    match.hitCount++;
    if (promoted) {
      match.rule = fresh.rule;
      match.status = 'promoted';
    }
  }
  refreshConflicts(peers);
  return match ?? fresh;
}

export function recordSkillLesson(input: z.input<typeof lessonInputSchema>, cwd = process.cwd()) {
  const data = cleanLesson(input);
  const root = data.scope === 'project' ? projectRoot(cwd) : undefined;
  return locked(getPaths().lessons, () => {
    const lessons = readLessons();
    const lesson = mergeLesson(lessons, data, root, false);
    persist(lessons);
    return lesson;
  });
}

export function listSkillLessons(options: { cwd?: string; skillName?: string } = {}) {
  const root = projectRoot(options.cwd ?? process.cwd());
  return readLessons().filter(lesson => matchesProject(lesson, root) &&
    (options.skillName === undefined || nameKey(lesson.skillName) === nameKey(options.skillName)))
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

export function deleteSkillLesson(id: string, cwd = process.cwd()) {
  z.uuid().parse(id);
  const root = projectRoot(cwd);
  return locked(getPaths().lessons, () => {
    const lessons = readLessons();
    const removed = lessons.find(lesson => lesson.id === id && matchesProject(lesson, root));
    if (!removed) throw new LocalError('当前范围内不存在该经验。');
    const remaining = lessons.filter(lesson => lesson !== removed);
    refreshConflicts(remaining.filter(lesson => scopeKey(lesson) === scopeKey(removed)));
    persist(remaining);
    return { ok: true as const };
  });
}

function selectLessons(all: SkillLesson[], ids: string[], cwd: string) {
  const root = projectRoot(cwd);
  const requested = new Set(lessonIdsSchema.parse(ids));
  const selected = all.filter(lesson => requested.has(lesson.id) && matchesProject(lesson, root));
  if (selected.length !== requested.size) throw new LocalError('所选经验不存在，或不属于当前项目。');
  const signatures = selected.map(lesson => fingerprint(lesson.rule));
  for (const [index, lesson] of selected.entries()) {
    checkText(lesson.rule);
    if (selected.slice(0, index).some((other, i) => nameKey(other.skillName) === nameKey(lesson.skillName) &&
        compare(signatures[i], signatures[index]) === 'conflict')) {
      throw new LocalError('所选经验互相冲突，请为同一技能选定一条。');
    }
  }
  return selected;
}

export function selectSkillLessons(ids: string[], cwd = process.cwd()) {
  return selectLessons(readLessons(), ids, cwd);
}

function lessonsForDraft(all: SkillLesson[], skillName: string, root: string) {
  return all.filter(lesson => lesson.scope === 'project' && matchesProject(lesson, root) && nameKey(lesson.skillName) === nameKey(skillName))
    .sort((a, b) => Number(b.status === 'promoted') - Number(a.status === 'promoted') ||
      b.lastSeenAt.localeCompare(a.lastSeenAt) || a.id.localeCompare(b.id));
}

export function draftLessons(cwd: string, skillName: string, ids?: string[]) {
  const root = projectRoot(cwd), all = readLessons();
  return { selected: ids ? selectLessons(all, ids, root) : [], history: lessonsForDraft(all, skillName, root) };
}

export function withDraftPromotion<T>(draft: ReturnType<typeof cleanDraft>, cwd: string, ids: string[] | undefined,
  action: (pool: ReturnType<typeof draftLessons>, commit: () => void) => T) {
  const root = projectRoot(cwd);
  return locked(getPaths().lessons, () => {
    const all = readLessons();
    const selected = ids ? selectLessons(all, ids, root) : [];
    const history = lessonsForDraft(all, draft.skillName, root);
    return action({ selected, history }, () => {
      for (const lesson of selected) lesson.status = 'promoted';
      for (const rule of draft.rules) {
        mergeLesson(all, { skillName: draft.skillName, rule, context: '', scope: 'project' }, root, true);
      }
      persist(all);
    });
  });
}

// The writer commits the pool update only after its target write succeeds.
export function withLessonPromotion<T>(ids: string[], cwd: string, action: (lessons: SkillLesson[], commit: () => void) => T) {
  return locked(getPaths().lessons, () => {
    const all = readLessons();
    const lessons = selectLessons(all, ids, cwd);
    return action(lessons, () => {
      for (const lesson of lessons) lesson.status = 'promoted';
      persist(all);
    });
  });
}
