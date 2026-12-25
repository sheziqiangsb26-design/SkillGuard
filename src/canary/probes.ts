import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

export interface CanaryProbe {
  id: typeof engineeringProbeIds[number];
  name: string;
  level: 'L1' | 'L2' | 'L3';
  prompt: string;
  grade: (answer: string) => boolean;
}

export const canarySuiteVersion = '1.0.0';
export const engineeringProbeIds = ['state-trace', 'nested-schema', 'boundary-race', 'unified-diff'] as const;
export const engineeringProbeCount = engineeringProbeIds.length;
const exact = (expected: string) => (answer: string) => answer.trim() === expected;
type Pick = (n: number) => number;
type Shuffle = <T>(values: T[]) => T[];

function stateProbe(pick: Pick, shuffle: Shuffle): CanaryProbe {
  const initial = pick(13) - 6;
  const operations = shuffle(['add ' + (pick(9) - 4), 'add ' + (1 + pick(8)), 'lock', 'save',
    'unlock', 'double', 'restore', 'save', 'add ' + (1 + pick(6))]);
  let value = initial, saved = 0, ignored = 0, locked = false;
  for (const operation of operations) {
    if (operation === 'lock' || operation === 'unlock') locked = operation === 'lock';
    else if (operation === 'save') saved = value;
    else if (locked) ignored++;
    else if (operation === 'restore') value = saved;
    else if (operation === 'double') value *= 2;
    else value += Number(operation.slice(4));
  }
  return {
    id: 'state-trace', name: '多步状态追踪', level: 'L1',
    prompt: [
      'Trace the operations in order. Initially value=initial, saved=0, ignored=0, unlocked.',
      'Lock and unlock set the lock state. Save copies value to saved even while locked. When locked, every other operation increments ignored and does nothing else. Otherwise add n adds n, double multiplies value by 2, and restore copies saved to value.',
      'Output only value/saved/ignored using integers and slashes.',
      JSON.stringify({ initial, operations }),
    ].join('\n'),
    grade: exact([value, saved, ignored].join('/')),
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
    id: 'nested-schema', name: '嵌套工具填参', level: 'L2',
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

function boundaryProbe(pick: Pick, shuffle: Shuffle): CanaryProbe {
  const capacity = 5 + pick(15);
  const initial = capacity - 2 - pick(3);
  const [a, b, c] = shuffle<'A' | 'B' | 'C'>(['A', 'B', 'C']);
  const cost = { A: 1 + pick(4), B: 1 + pick(4), C: 1 + pick(4) };
  const reads = [a, b] as const;
  const order = pick(2) ? reads : [b, a] as const;
  const schedule = ['read ' + a, 'read ' + b, 'commit ' + order[0], 'read ' + c, 'commit ' + c, 'commit ' + order[1]];
  const observed = new Map<string, number>();
  let used = initial, allocated = 0;
  const accepted: string[] = [];
  for (const event of schedule) {
    const task = event.at(-1) as keyof typeof cost;
    if (event.startsWith('read')) observed.set(task, used);
    else {
      const next = observed.get(task)! + cost[task];
      if (next > capacity) continue;
      allocated += cost[task];
      accepted.push(task);
      used = next;
    }
  }
  return {
    id: 'boundary-race', name: '边界与交错写入', level: 'L2',
    prompt: [
      'The shared counter used starts at initial. At read, each task saves its own snapshot of used.',
      'At commit a task is accepted if its snapshot plus its cost is at most capacity. If accepted, write that snapshot plus cost to used, overwriting any intervening writes. A rejection leaves used unchanged.',
      'Follow the exact schedule. Output only final-used/total-cost-of-accepted-tasks/accepted-task-IDs (in commit order, concatenated; use - if none).',
      JSON.stringify({ capacity, initial, cost, schedule }),
    ].join('\n'),
    grade: exact([used, allocated, accepted.join('') || '-'].join('/')),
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
    id: 'unified-diff', name: '限域代码补丁', level: 'L3',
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
  return [stateProbe(pick, shuffle), schemaProbe(pick, shuffle), boundaryProbe(pick, shuffle), patchProbe(pick)];
}

// Stable offline sample. Live runs always choose a fresh set unless seeded explicitly.
export const canaryProbes: readonly CanaryProbe[] = generateCanaryProbes(0);

export const knowledgeAnchors = [
  { id: 'python-threading', window: '2024-Q4',
    prompt: 'What experimental CPython 3.13 mode changes how threads are constrained by the GIL?',
    pattern: /\bfree[- ]thread(?:ed|ing)\b|\b(?:no[- ]gil|gil[- ]free)\b|无\s*GIL|自由线程/i },
  { id: 'node-lts', window: '2025-Q4',
    prompt: 'What was the codename when Node.js 24 moved into long-term support?', pattern: /\bKrypton\b|氪/i },
  { id: 'node-temporal', window: '2026-Q2',
    prompt: 'Which standard JavaScript date and time API became enabled by default in Node.js 26.0?',
    pattern: /\bTemporal\b/i },
] as const;

export const syntaxPrompt = 'In one or two sentences, explain the purpose of an empty collection and give a tiny code example. Format it as you naturally would.';
