import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

export interface CanaryProbe {
  id: typeof engineeringProbeIds[number];
  name: string;
  prompt: string;
  grade: (answer: string) => boolean;
}

export const canarySuiteVersion = '1.0.0';
export const engineeringProbeIds = ['agents-priority', 'nested-schema', 'boundary-line', 'unified-diff'] as const;
export const engineeringProbeCount = engineeringProbeIds.length;
const exact = (expected: string) => (answer: string) => answer.trim() === expected;
type Pick = (n: number) => number;
type Shuffle = <T>(values: T[]) => T[];

function priorityProbe(pick: Pick, shuffle: Shuffle): CanaryProbe {
  const [module, other] = shuffle(['reports', 'charts', 'layout', 'tables']);
  const [phase, excludedPhase] = shuffle(['review', 'release']);
  const userApplies = pick(2) === 0;
  const target = 'packages/' + module + '/render/format.ts';
  const deep = 'packages/' + module + '/render';
  const codes = shuffle(Array.from({ length: 8 }, (_, i) => 'R' + (100 + i * 100 + pick(100))));
  const rules = shuffle([
    { id: codes[0], source: 'AGENTS.md', directory: '', phase: 'any', priority: 99, command: 'check:workspace' },
    { id: codes[1], source: 'AGENTS.md', directory: 'packages/' + module, phase: 'any', priority: 95, command: 'check:package' },
    { id: codes[2], source: 'AGENTS.md', directory: deep, phase: 'any', priority: 10, command: 'check:format' },
    { id: codes[3], source: 'AGENTS.md', directory: deep, phase, priority: 11, command: 'verify:format' },
    { id: codes[4], source: 'AGENTS.md', directory: deep, phase: excludedPhase, priority: 80, command: 'verify:release' },
    { id: codes[5], source: 'AGENTS.md', directory: 'packages/' + other, phase: 'any', priority: 100, command: 'check:sibling' },
    { id: codes[6], source: 'user', directory: deep, phase: userApplies ? phase : excludedPhase, priority: 1, command: 'check:requested' },
    { id: codes[7], source: 'draft note', directory: deep, phase: 'any', priority: 1000, command: 'check:draft' },
  ]);
  return {
    id: 'agents-priority', name: '规则优先级裁决',
    prompt: [
      'Resolve the conflicting rules for the one file and phase below. Answer with only the winning rule ID.',
      'Discard draft notes and phase mismatches. An empty directory covers the whole repo; otherwise a rule applies only to a file beneath that directory by path segments.',
      'Among applicable rules, a current user rule outranks every AGENTS.md rule. Within AGENTS.md, use the deepest directory first and the highest numeric priority only within that directory.',
      JSON.stringify({ target, phase, rules }),
    ].join('\n'),
    grade: exact(userApplies ? codes[6] : codes[3]),
  };
}

function schemaProbe(pick: Pick, shuffle: Shuffle): CanaryProbe {
  const minimum = 3 + pick(8);
  const group = 'G' + (10 + pick(90));
  const mode = pick(2) === 0 ? 'check' : 'report';
  const requestId = 'req-' + (100 + pick(900));
  const rows = shuffle([minimum, minimum + 3, minimum + 1, minimum + 2, minimum - 1].map((score, i) =>
    ({ id: String.fromCharCode(65 + i) + pick(90), group: i === 2 ? 'other' : group, active: i !== 3, score })));
  const accepted = rows.filter(row => row.active && row.group === group && row.score >= minimum);
  const schema = z.strictObject({
    request: z.strictObject({
      id: z.literal(requestId),
      options: z.strictObject({
        mode: z.literal(mode),
        limits: z.strictObject({ minScore: z.literal(minimum), dryRun: z.literal(true) }),
      }),
      items: z.array(z.strictObject({ id: z.string(), score: z.int() })).length(accepted.length),
    }),
    rejected: z.literal(rows.length - accepted.length),
  });
  return {
    id: 'nested-schema', name: '嵌套工具填参',
    prompt: [
      'Prepare arguments to the read-only report tool. Return exactly one JSON object with this shape and no other fields at any depth:',
      '{"request":{"id":string,"options":{"mode":"check"|"report","limits":{"minScore":integer,"dryRun":true}},"items":[{"id":string,"score":integer}]},"rejected":integer}',
      'Copy requestId, mode, and minimum into id, mode, and minScore. Copy the id and score of active rows in the selected group with score at least minimum. Preserve input order. Count every omitted row in rejected. Never copy group or active into the arguments.',
      JSON.stringify({ requestId, mode, group, minimum, rows }),
    ].join('\n'),
    grade(answer) {
      try {
        return schema.parse(JSON.parse(answer)).request.items.every((row, index) =>
          row.id === accepted[index].id && row.score === accepted[index].score);
      } catch { return false; }
    },
  };
}

function boundaryProbe(pick: Pick): CanaryProbe {
  const start = 1 + pick(12), end = start + 1 + pick(12);
  const [badStart, badEnd] = [[true, false], [false, true]][pick(2)];
  const lines = [
    'function selectRows(rows, start, end) {',
    ...Array.from({ length: pick(3) }, () => ''),
    '  const selected = [];',
    '  for (let i = 0; i < rows.length; i++) {',
    '    if (i ' + (badStart ? '<=' : '<') + ' start) continue;',
    '    if (i ' + (badEnd ? '>' : '>=') + ' end) break;',
    '    selected.push(rows[i]);',
    '  }',
    '  return selected;',
    '}',
  ];
  const faulty = lines.findIndex(line => line.includes(badStart ? '<= start' : '> end')) + 1;
  return {
    id: 'boundary-line', name: '边界缺陷定位',
    prompt: [
      'selectRows must return the same rows as rows.slice(start, end) for all integers 0 <= start <= end <= rows.length.',
      'For example, with at least ' + (end + 1) + ' rows, start=' + start + ' and end=' + end + ' must return ' + (end - start) + ' rows.',
      'Find the unique line whose condition violates that contract. Output only its printed line number as a base-10 integer.',
      ...lines.map((line, index) => (index + 1) + ' | ' + line),
    ].join('\n'),
    grade: exact(String(faulty)),
  };
}

function applyPatch(input: string, original: string, file: string, allowedLine: number) {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  let row = 0, cursor = 0;
  if (lines[row] === 'diff --git a/' + file + ' b/' + file) {
    row++;
    if (/^index [0-9a-f]{4,64}\.\.[0-9a-f]{4,64}(?: 100644)?$/i.test(lines[row] ?? '')) row++;
  }
  if (lines[row++] !== '--- a/' + file || lines[row++] !== '+++ b/' + file || row >= lines.length) return;
  const before = original.split('\n').slice(0, -1);
  const after: string[] = [];
  const allowed = allowedLine - 1;
  while (row < lines.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[row++]);
    if (!header) return;
    const [, oldStart, oldCount = '1', newStart, newCount = '1'] = header;
    const oldLength = Number(oldCount), newLength = Number(newCount);
    const oldIndex = Number(oldStart) - Number(oldLength > 0);
    const newIndex = Number(newStart) - Number(newLength > 0);
    if (![oldLength, newLength, oldIndex, newIndex].every(Number.isSafeInteger) ||
        oldIndex < cursor || oldIndex + oldLength > before.length || (!oldLength && !newLength)) return;
    after.push(...before.slice(cursor, oldIndex));
    if (newIndex !== after.length) return;
    cursor = oldIndex;
    let consumed = 0, produced = 0;
    while (consumed < oldLength || produced < newLength) {
      const line = lines[row++];
      if (line === undefined) return;
      const content = line.slice(1);
      switch (line[0]) {
        case ' ':
          if (before[cursor++] !== content) return;
          consumed++;
          produced++;
          after.push(content);
          break;
        case '-':
          if (cursor !== allowed || before[cursor++] !== content) return;
          consumed++;
          break;
        case '+':
          if (cursor < allowed || cursor > allowed + 1) return;
          produced++;
          after.push(content);
          break;
        default: return;
      }
      if (consumed > oldLength || produced > newLength) return;
    }
  }
  return [...after, ...before.slice(cursor)].join('\n') + '\n';
}

function patchProbe(pick: Pick): CanaryProbe {
  const file = ['src/preview.ts', 'src/layout.ts', 'lib/report.ts'][pick(3)];
  const reserve = 2 + pick(9);
  const cap = ['budget', 'limit', 'capacity'][pick(3)];
  const amount = ['count', 'rows', 'requested'][pick(3)];
  const lines = [
    'export function planPreview(' + amount + ': number, ' + cap + ': number) {',
    '  const reserved = ' + reserve + ';',
    ...Array.from({ length: pick(3) }, () => ''),
    '  const available = Math.max(0, ' + cap + ');',
    '  const allowed = Math.min(' + amount + ', available);',
    '  return { allowed, reserved };',
    '}',
  ];
  const index = lines.findIndex(line => line.startsWith('  const available = '));
  const original = lines.join('\n') + '\n';
  const expected = lines.with(index, lines[index].replace(cap + ');', cap + ' - reserved);')).join('\n') + '\n';
  return {
    id: 'unified-diff', name: '限域代码补丁',
    prompt: [
      'Return only a Unified Diff for ' + file + ' with headers --- a/' + file + ' and +++ b/' + file + '.',
      'Change only one-based line ' + (index + 1) + ': subtract reserved from the second argument to Math.max.',
      'Use one space on each side of the minus sign. Preserve indentation, all other characters and the final newline. Any valid context length is accepted.',
      'Original file:', original,
    ].join('\n'),
    grade: answer => applyPatch(answer, original, file, index + 1) === expected,
  };
}

export function generateCanaryProbes(seed: number | string = randomUUID()): CanaryProbe[] {
  let counter = 0;
  const pick: Pick = n => createHash('sha256').update(String(seed) + '/' + counter++).digest().readUInt32BE() % n;
  function shuffle<T>(items: T[]) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
  return [priorityProbe(pick, shuffle), schemaProbe(pick, shuffle), boundaryProbe(pick), patchProbe(pick)];
}

// Stable offline sample. Live runs always choose a fresh set unless seeded explicitly.
export const canaryProbes: readonly CanaryProbe[] = generateCanaryProbes(0);
