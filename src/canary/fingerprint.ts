import { createHash } from 'node:crypto';

export const fingerprintPrompts = [
  'Pick amber or indigo. Reply with one word.',
  'Name a quiet animal. One English word.',
  'Write one Chinese character for calm. No punctuation.',
  'Pick 3 or 7. Reply with one digit.',
  'Name a season. One English word.',
  '用一个汉字形容清晨，只输出该字。',
] as const;

export function behaviorFingerprint(answers: readonly string[]) {
  if (answers.length !== fingerprintPrompts.length) throw new Error('行为指纹需要六题结果。');
  const samples = answers.map((answer, i) => {
    const word = answer.normalize('NFKC').trim().toLowerCase();
    const value = /^[\p{L}\p{M}\p{N}]{1,24}$/u.test(word) ? word : '';
    return createHash('sha256').update(JSON.stringify([fingerprintPrompts[i], value])).digest('hex');
  });
  const behaviorHash = createHash('sha256').update(JSON.stringify(samples)).digest('hex');
  return { behaviorHash, behaviorSamples: samples };
}

export function behaviorDrift(samples: readonly string[], baseline: readonly string[]) {
  return samples.filter((sample, i) => sample !== baseline[i]).length / samples.length;
}
