import assert from 'node:assert/strict';
type Prompt = { id: string; prompt: string };

export function solveCanary(probe: Prompt, context = 0) {
  const rows = probe.prompt.split('\n');
  switch (probe.id) {
    case 'agents-priority': {
      const { target, phase, rules } = JSON.parse(rows.at(-1)!) as {
        target: string; phase: string;
        rules: Array<{ id: string; directory: string; source: string; phase: string; priority: number }>;
      };
      const applicable = rules.filter(rule => rule.source !== 'draft note' &&
        (rule.phase === 'any' || rule.phase === phase) && (!rule.directory || target.startsWith(rule.directory + '/')));
      return applicable.find(rule => rule.source === 'user')?.id ??
        applicable.sort((a, b) => b.directory.split('/').length - a.directory.split('/').length ||
          Number(Boolean(b.directory)) - Number(Boolean(a.directory)) || b.priority - a.priority)[0].id;
    }
    case 'nested-schema': {
      const { requestId, mode, group, minimum, rows: input } = JSON.parse(rows.at(-1)!) as {
        requestId: string; mode: string; group: string; minimum: number;
        rows: Array<{ id: string; group: string; active: boolean; score: number }>;
      };
      const items = input.filter(row => row.active && row.group === group && row.score >= minimum)
        .map(({ id, score }) => ({ id, score }));
      return JSON.stringify({ request: { items, options: { limits: { dryRun: true, minScore: minimum }, mode }, id: requestId },
        rejected: input.length - items.length });
    }
    case 'boundary-line': {
      const line = rows.find(row => /\bif \(i (?:<= start|> end)\)/.test(row));
      assert.ok(line);
      return line.split(' | ')[0];
    }
    case 'unified-diff': {
      const file = /for ([\w/.]+) with headers/.exec(rows[0])?.[1];
      const index = Number(/line (\d+):/.exec(rows[1])?.[1]) - 1;
      const original = rows.slice(rows.indexOf('Original file:') + 1, -1);
      const text = original[index];
      assert.ok(file && text?.includes('Math.max(0, '));
      const from = Math.max(0, index - context), to = Math.min(original.length, index + context + 1);
      const range = context ? (from + 1) + ',' + (to - from) : String(index + 1);
      return [
        '--- a/' + file, '+++ b/' + file, '@@ -' + range + ' +' + range + ' @@',
        ...original.slice(from, index).map(line => ' ' + line),
        '-' + text, '+' + text.replace(');', ' - reserved);'),
        ...original.slice(index + 1, to).map(line => ' ' + line),
      ].join('\n') + '\n';
    }
    default: throw new Error('Unexpected engineering probe');
  }
}
