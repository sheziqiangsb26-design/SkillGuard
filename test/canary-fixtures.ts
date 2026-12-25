import assert from 'node:assert/strict';
import { fingerprintPrompts } from '../src/canary/fingerprint.ts';
import { canaryProbes } from '../src/canary/probes.ts';
type Prompt = { id: string; prompt: string };

export const firstChoices = ['A', '春', 'あ', 'M'];
export const secondChoices = ['B', '夏', 'い', 'N'];

export function answerCanaryPrompt(prompt: string, answers: readonly string[], samples = firstChoices) {
  const control = /^Cache diagnostic [\w-]+\n.*\nOutput only the letter ([AB])\.$/.exec(prompt);
  if (control) return control[1];
  const probe = canaryProbes.findIndex(row => row.prompt === prompt);
  if (probe >= 0) return answers[probe];
  const cell = fingerprintPrompts.findIndex(row => row === prompt);
  assert.ok(cell >= 0, 'Unexpected sampling prompt');
  return samples[cell];
}

export function solveCanary(probe: Prompt, context = 0) {
  const rows = probe.prompt.split('\n');
  switch (probe.id) {
    case 'state-trace': {
      const { initial, operations } = JSON.parse(rows.at(-1)!) as {
        initial: number; operations: string[];
      };
      const state = operations.reduce((status, entry) => {
        const [verb, amount] = entry.split(' ');
        switch (verb) {
          case 'lock': return { ...status, sealed: true };
          case 'unlock': return { ...status, sealed: false };
          case 'save': return { ...status, snapshot: status.value };
        }
        if (status.sealed) return { ...status, ignored: status.ignored + 1 };
        const value = verb === 'add' ? status.value + Number(amount) : verb === 'double' ? 2 * status.value : status.snapshot;
        return { ...status, value };
      }, { value: initial, snapshot: 0, sealed: false, ignored: 0 });
      return [state.value, state.snapshot, state.ignored].join('/');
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
    case 'boundary-race': {
      const { capacity, initial, cost, schedule } = JSON.parse(rows.at(-1)!) as {
        capacity: number; initial: number; cost: Record<string, number>; schedule: string[];
      };
      const writes: Record<string, number> = {};
      let counter = initial;
      const accepted: string[] = [];
      for (const step of schedule) {
        const [op, id] = step.split(' ');
        if (op === 'read') writes[id] = counter + cost[id];
        else if (writes[id] <= capacity) {
          accepted.push(id);
          counter = writes[id];
        }
      }
      return counter + '/' + accepted.reduce((value, id) => value + cost[id], 0) + '/' + (accepted.join('') || '-');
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
