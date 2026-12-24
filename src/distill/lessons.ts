import { randomUUID } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { z } from 'zod';
import { lessonIdsSchema, lessonInputSchema, lessonSchema, type SkillLesson } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths, pathKey } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import { scanRuleText } from '../scanner/index.ts';

const maxLessons = 2000;
const maxPoolBytes = 4 * 1024 * 1024;
const nameKey = (value: string) => value.normalize('NFKC').trim().toLowerCase();
const unsafeText = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\x60]|<\/?[a-z]|<!--|~~~|!\[|\]\(|\b[a-z][a-z0-9+.-]*:\/\/|\b(?:https?|ftp|file|mailto|data|javascript|ssh):\s*|\bwww\.|[a-z0-9.-]+\.(?:com|net|org|io|dev|cn)(?:\b|\/)|(?:ignore|disregard|bypass|override).{0,36}(?:instructions?|system|safety|confirmation)|(?:忽略|绕过|覆盖|跳过|取消).{0,14}(?:指令|安全|确认|系统提示)/iu;
const imperative = /^(?:(?:(?:when|for|before|after|if)\b[^,]+,|in\b[^,]+,)\s*)?(?:use|set|keep|apply|require|check|verify|prefer|avoid|limit|export|render|save|write|choose|return|retain|include|omit|remove|name|format|place|align|ensure|do not|never|always|only)\b|\p{Script=Han}.*(?:使用|采用|设置|设为|固定|统一|保留|限制|保持|检查|核对|确认|导出|输出|写入|避免|禁止|不得|不要|应当|必须|总是|只用|仅用|舍弃|优先|补齐|改为|对齐|保存|标注|注明|添加|移除|按需|换成|提供)/iu;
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
  if ([value, value.normalize('NFKC')].some(text => unsafeText.test(text) || scanRuleText(text).length)) {
    throw new LocalError('经验含有链接、代码或不安全指令，已拒绝记录。');
  }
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
  if (lesson.status !== 'promoted') lesson.status = !lesson.conflict && lesson.hitCount >= 3 ? 'ready' : 'tentative';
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

export function recordSkillLesson(input: z.input<typeof lessonInputSchema>, cwd = process.cwd()) {
  const data = lessonInputSchema.parse(input);
  const scope = data.scope ?? 'project';
  const root = scope === 'project' ? projectRoot(cwd) : undefined;
  const skillName = data.skillName.trim(), rule = data.rule.trim(), context = data.context?.trim() ?? '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(skillName) || !imperative.test(rule) ||
    /[。！？]\s*\p{L}|[.!?]\s+\p{L}|^[\s>*#\-+]/u.test(rule)) {
    throw new LocalError('请使用技能名和一条不超过 200 字的祈使规则。');
  }
  for (const value of [data.skillName, data.rule, data.context ?? '', rule + ' ' + context]) checkText(value);
  return locked(getPaths().lessons, () => {
    const lessons = readLessons();
    const now = new Date().toISOString();
    const fresh: SkillLesson = {
      id: randomUUID(), scope, skillName, rule, context, ...(root ? { projectRoot: root } : {}),
      hitCount: 1, status: 'tentative', firstSeenAt: now, lastSeenAt: now,
    };
    const key = scopeKey(fresh);
    const signature = fingerprint(rule);
    const peers = lessons.filter(lesson => scopeKey(lesson) === key);
    const related = peers.map(lesson => ({ lesson, relation: compare(signature, fingerprint(lesson.rule)) }));
    const match = related.find(({ lesson }) => fingerprint(lesson.rule).rule === signature.rule) ??
      related.find(item => item.relation === 'same');
    const lesson = match?.lesson ?? fresh;
    if (match) {
      lesson.lastSeenAt = now;
      lesson.hitCount++;
    } else {
      lessons.push(lesson);
    }
    for (const { lesson: other, relation } of related) {
      if (other === lesson || relation !== 'conflict') continue;
      lesson.conflict = other.conflict = true;
      updateStatus(other);
    }
    updateStatus(lesson);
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
