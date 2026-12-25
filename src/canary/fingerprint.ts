import { createHash } from 'node:crypto';

export const fingerprintPrompts = [
  'Choose A, B or C. Output one letter.',
  '春、夏、秋，选一个字。',
  'あ、い、うから一文字選んで。',
  'Elige M, N u O. Solo una letra.',
] as const;
const symbols = [['a', 'b', 'c'], ['春', '夏', '秋'], ['あ', 'い', 'う'], ['m', 'n', 'o']];

export function collectSamples(answers: readonly string[]) {
  const sampleCounts = symbols.map(() => [0, 0, 0]);
  let validSampleCount = 0;
  for (const [index, answer] of answers.entries()) {
    const cell = index % symbols.length;
    const choice = symbols[cell].indexOf(answer.normalize('NFKC').trim().toLowerCase());
    if (choice < 0) continue;
    sampleCounts[cell][choice]++;
    validSampleCount++;
  }
  return { sampleCounts, validSampleCount };
}

const sum = (values: readonly number[]) => values.reduce((total, count) => total + count, 0);
export function jensenShannon(left: readonly number[], right: readonly number[]) {
  const n = sum(left), m = sum(right);
  let divergence = 0;
  for (const [index, count] of left.entries()) {
    const p = count / n, q = right[index] / m;
    const mean = (p + q) / 2;
    if (p) divergence += p * Math.log2(p / mean);
    if (q) divergence += q * Math.log2(q / mean);
  }
  return Math.min(1, Math.max(0, divergence / 2));
}

function meanJsd(left: number[][], right: number[][]) {
  return left.reduce((total, counts, index) => total + jensenShannon(counts, right[index]), 0) / left.length;
}

function expand(counts: number[]) {
  return counts.flatMap((count, index) => Array<number>(count).fill(index));
}

function counts(values: number[]) {
  const result = [0, 0, 0];
  for (const index of values) result[index]++;
  return result;
}

export function compareSamples(sample: number[][], references: number[][][]) {
  const baseline = sample.map((cell, i) => cell.map((_, j) => references.reduce((total, run) => total + run[i][j], 0)));
  if (sample.some(cell => !sum(cell)) || baseline.some(cell => !sum(cell))) return;
  const jsd = meanJsd(sample, baseline);
  let state = createHash('sha256').update(JSON.stringify([sample, baseline])).digest().readUInt32LE();
  function pick(size: number) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 0x100000000 * size);
  }
  const current = sample.map(expand), reference = baseline.map(expand);
  function resample(rows: number[][]) {
    return rows.map(row => counts(row.map(() => row[pick(row.length)])));
  }
  const bootstrap = Array.from({ length: 499 }, () => meanJsd(resample(current), resample(reference))).sort((a, b) => a - b);
  const confidenceInterval: [number, number] = [bootstrap[12], bootstrap[486]];

  // Under the equal-distribution null, labels are exchangeable within each language.
  let extreme = 1;
  for (let iteration = 0; iteration < 499; iteration++) {
    let distance = 0;
    for (const [index, row] of current.entries()) {
      const pooled = [...row, ...reference[index]];
      for (let i = 0; i < row.length; i++) {
        const j = i + pick(pooled.length - i);
        [pooled[i], pooled[j]] = [pooled[j], pooled[i]];
      }
      distance += jensenShannon(counts(pooled.slice(0, row.length)), counts(pooled.slice(row.length)));
    }
    if (distance / current.length >= jsd - 1e-12) extreme++;
  }
  return { jsd, confidenceInterval, pValue: extreme / 500 };
}
