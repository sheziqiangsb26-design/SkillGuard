import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { getPaths } from './paths.ts';
import type { SkillGuardConfig, Whitelist } from './types.ts';

// Preserve literal spaces in patterns and paths. Never turn whitespace into a wildcard.
const entry = z.string().regex(/\S/).refine(value => !value.includes('\0'));
const entries = z.array(entry).default([]).transform(values => [...new Set(values)]);
const whitelistSchema = z.strictObject({ patterns: entries, paths: entries });
const configSchema = z.strictObject({
  whitelist: whitelistSchema.prefault({}),
  semanticReview: z.boolean().default(false),
  apiUrl: z.url({ protocol: /^https?$/ }).optional(),
  extraDirs: entries,
});

function serialize(config: SkillGuardConfig) {
  return JSON.stringify(config, null, 2) + '\n';
}

export function loadConfig(): SkillGuardConfig {
  const { home, config } = getPaths();
  let text: string;
  try {
    text = readFileSync(config, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const defaults = configSchema.parse({});
    try {
      writeFileSync(config, serialize(defaults), { flag: 'wx', mode: 0o600 });
      return defaults;
    } catch (creationError) {
      if ((creationError as NodeJS.ErrnoException).code !== 'EEXIST') throw creationError;
      text = readFileSync(config, 'utf8');
    }
  }
  // Invalid user data must surface as an error without resetting the file.
  return configSchema.parse(JSON.parse(text));
}

export function saveConfig(input: SkillGuardConfig): SkillGuardConfig {
  const validated = configSchema.parse(input);
  const { home, config } = getPaths();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const temp = config + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, serialize(validated), { flag: 'wx', mode: 0o600 });
    renameSync(temp, config);
  } finally {
    rmSync(temp, { force: true });
  }
  return validated;
}

export function getWhitelist(): Whitelist {
  return loadConfig().whitelist;
}

export function updateWhitelist(changes: Partial<Whitelist>): Whitelist {
  const config = loadConfig();
  config.whitelist = whitelistSchema.parse({ ...config.whitelist, ...changes });
  return saveConfig(config).whitelist;
}

export function addToWhitelist(key: keyof Whitelist, value: string): Whitelist {
  const config = loadConfig();
  config.whitelist[key].push(entry.parse(value));
  return saveConfig(config).whitelist;
}

export function removeFromWhitelist(key: keyof Whitelist, value: string): Whitelist {
  const config = loadConfig();
  config.whitelist[key] = config.whitelist[key].filter(item => item !== value);
  return saveConfig(config).whitelist;
}
