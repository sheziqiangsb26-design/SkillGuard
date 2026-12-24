import { fileURLToPath } from 'node:url';

const source = import.meta.url.endsWith('.ts');
const cli = fileURLToPath(new URL(source ? '../cli.ts' : '../cli.js', import.meta.url));

export function cliArgs(...args: string[]) {
  return [...(source ? ['--experimental-strip-types'] : []), cli, ...args];
}
