import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, parse, sep } from 'node:path';
import { z } from 'zod';
import { LocalError } from './local-error.ts';
import { getPaths, pathKey } from './paths.ts';
import { locked, resolveBoundaryRoot, within } from './storage.ts';
import type { CanaryProfile, CustomTarget, SkillGuardConfig, Whitelist } from './types.ts';

export const canaryLabel = z.string().trim().min(1).max(160)
  .refine(value => !/sk-[\w-]{6,}|AIza[\w-]+|[\p{Cc}\p{Cf}]/u.test(value), '请勿填写密钥或控制字符。');
export const canaryProfileSchema = z.strictObject({
  name: canaryLabel, provider: z.enum(['openai', 'gemini']), model: canaryLabel,
  apiKeyEnv: z.string().regex(/^[A-Z_][A-Z0-9_]*$/),
  apiUrl: z.url({ protocol: /^https?$/ }).refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash && !/sk-|AIza/.test(value);
  }, '请填写不含凭据和查询参数的 API 基础地址。'),
}) satisfies z.ZodType<CanaryProfile>;
export const canaryProfilesSchema = z.array(canaryProfileSchema)
  .refine(items => new Set(items.map(item => item.name)).size === items.length, '配置名称重复。');

export const customTargetLabel = z.string().trim().min(1).max(48)
  .refine(value => !/[\p{Cc}\p{Cf}]/u.test(value), '请勿填写控制字符。');
export const customTargetSchema = z.strictObject({
  id: z.uuid(),
  label: customTargetLabel,
  path: z.string().trim().min(1).refine(value => !value.includes('\0') && isAbsolute(value) && !value.split(/[\\/]/).includes('..'), '请填写有效的本机绝对路径。'),
}) satisfies z.ZodType<CustomTarget>;
export const customTargetsSchema = z.array(customTargetSchema).max(32)
  .refine(items => new Set(items.map(item => item.id)).size === items.length, '自定义宿主编号重复。');

const sensitiveTargetSegments = new Set([
  '.git', '.ssh', 'startup', 'windows', 'program files', 'program files (x86)',
]);
const sensitivePosixPrefixes = ['/etc', '/usr', '/system'];

export function validateCustomTargetPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || !isAbsolute(trimmed) || /^[\\/]{2}/.test(trimmed) || trimmed.split(/[\\/]/).includes('..')) {
    throw new LocalError('自定义宿主目录必须是本机绝对路径，且不能包含上级目录。');
  }
  const normalized = resolveBoundaryRoot(trimmed);
  const { home } = getPaths();
  if (normalized === parse(normalized).root || within(home, normalized)) {
    throw new LocalError('自定义宿主目录不能是磁盘根目录或 SkillGuard 数据目录。');
  }
  const segments = normalized.split(sep).map(part => part.toLowerCase());
  if (segments.some(part => sensitiveTargetSegments.has(part))) {
    throw new LocalError('自定义宿主目录位于敏感系统路径，拒绝保存。');
  }
  if (process.platform !== 'win32') {
    const lower = normalized.toLowerCase();
    if (sensitivePosixPrefixes.some(prefix => lower === prefix || lower.startsWith(prefix + '/'))) {
      throw new LocalError('自定义宿主目录位于敏感系统路径，拒绝保存。');
    }
  }
  return normalized;
}

// Preserve literal spaces in patterns and paths. Never turn whitespace into a wildcard.
const entry = z.string().regex(/\S/).refine(value => !value.includes('\0'));
const entries = z.array(entry).default([]).transform(values => [...new Set(values)]);
const whitelistSchema = z.strictObject({ patterns: entries, paths: entries });
const configSchema = z.strictObject({
  whitelist: whitelistSchema.prefault({}),
  semanticReview: z.boolean().default(false),
  apiUrl: z.url({ protocol: /^https?$/ }).optional(),
  extraDirs: entries,
  canaryProfiles: canaryProfilesSchema.optional(),
  customTargets: customTargetsSchema.optional(),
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

export function addCustomTarget(input: { label: string; path: string }): CustomTarget {
  const label = customTargetLabel.parse(input.label);
  const path = validateCustomTargetPath(input.path);
  return locked(getPaths().config, () => {
    const config = loadConfig();
    const current = config.customTargets ?? [];
    if (current.some(item => pathKey(item.path) === pathKey(path))) {
      throw new LocalError('该自定义宿主目录已存在。');
    }
    const target: CustomTarget = { id: randomUUID(), label, path };
    config.customTargets = [...current, target];
    saveConfig(config);
    return target;
  });
}

export function removeCustomTarget(id: string): void {
  const validId = z.uuid().parse(id);
  locked(getPaths().config, () => {
    const config = loadConfig();
    const current = config.customTargets ?? [];
    const next = current.filter(item => item.id !== validId);
    if (next.length === current.length) throw new LocalError('未找到指定的自定义宿主。');
    config.customTargets = next;
    saveConfig(config);
  });
}
