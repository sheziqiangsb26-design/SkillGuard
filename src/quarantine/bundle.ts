import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { LocalError } from '../core/local-error.ts';
import { checkedPath, readOptional, within } from '../core/storage.ts';
import { safeName } from './import.ts';

const descriptors = ['.claude-plugin/plugin.json', 'plugin.json', 'skills.json'];
const excluded = new Set(['.git', 'node_modules']);
const dependencyFile = /\.(?:mdx?|mdc|txt|[cm]?[jt]sx?|pyw?|sh|bash|zsh|ps1|bat|cmd|rb|go|rs|php|r|json|ya?ml|toml|ini|html|css)$/i;
const scanLimit = 128;

export function hasManifest(dir: string) {
  return lstatSync(join(dir, 'SKILL.md'), { throwIfNoEntry: false })?.isFile() === true;
}

export function skillPath(root: string, relPath: string) {
  const parts = relPath.split('/');
  if (parts.some(part => excluded.has(part.toLowerCase()))) throw new LocalError('合集技能路径无效。');
  const path = checkedPath(join(root, ...parts.map(safeName)));
  if (path === root || !within(root, path)) throw new LocalError('合集技能路径越界。');
  return path;
}

function declaredSkills(root: string) {
  for (const file of descriptors) {
    const path = join(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.size > 256 * 1024) throw new LocalError('合集清单必须是 256 KiB 以内的 JSON 文件。');
    let data: unknown;
    try { data = JSON.parse(readOptional(path)!.toString('utf8')); }
    catch { throw new LocalError('合集清单不是有效的 JSON。'); }
    const list = Array.isArray(data) ? data :
      data && typeof data === 'object' && 'skills' in data ? data.skills : undefined;
    if (list === undefined) continue;
    const entries = typeof list === 'string' ? [list] : list;
    if (!Array.isArray(entries) || entries.length > scanLimit) throw new LocalError('合集清单的技能列表无效或超过 128 项。');
    if (!entries.length) continue;
    return entries.map((entry: unknown) => {
      const path = typeof entry === 'string' ? entry :
        entry && typeof entry === 'object' && 'path' in entry ? entry.path : undefined;
      if (typeof path !== 'string') throw new LocalError('合集清单缺少本地技能路径。');
      return path.replace(/^(?:\.\/)+|\/+$/g, '').replace(/\/SKILL\.md$/i, '');
    });
  }
}

export function discoverBundle(root: string) {
  const found = new Set<string>();
  const visited = new Set<string>();
  function walk(dir: string) {
    if (visited.has(dir)) return;
    visited.add(dir);
    if (hasManifest(dir)) {
      found.add(dir);
      if (found.size > scanLimit) throw new LocalError('合集子技能超过 128 项。');
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !excluded.has(entry.name.toLowerCase())) walk(join(dir, entry.name));
    }
  }
  const declared = declaredSkills(root);
  if (declared) for (const relPath of declared) {
    const dir = skillPath(root, relPath);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new LocalError('合集清单指向不存在的技能目录。');
    walk(dir);
    if (![...found].some(skill => within(dir, skill))) throw new LocalError('合集清单中的技能目录缺少 SKILL.md。');
  }
  else walk(root);
  if (!found.size) throw new LocalError('没有找到 SKILL.md。');
  // A parent Skill must never install the independent payload of a child Skill.
  const dirs = [...found].sort();
  if (dirs.some(dir => dirs.some(other => other !== dir && within(other, dir)))) {
    throw new LocalError('合集技能根目录互相嵌套，无法单独隔离。');
  }
  return dirs.map(dir => ({ dir, relPath: relative(root, dir).split(sep).join('/') }));
}

const repoMetaDoc = /^(?:docs\/.*\.md|(?:README[^/]*|SPONSORS[^/]*|CHANGELOG[^/]*|CONTRIBUTING[^/]*|SECURITY[^/]*)\.md|LICENSE(?:\.[^/]+)?)$/i;
const auxiliaryDoc = /^(?:scripts\/)?docs\/.+\.(?:mdx?|txt)$/i;
const auxiliaryTest = /^(?:scripts\/)?tests?\/.+$/i;

export function checkBundleDependencies(dir: string, bundleRoot?: string) {
  function walk(folder: string) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (dependencyFile.test(entry.name)) {
        const relFile = relative(dir, path).split(sep).join('/');
        const isAuxiliary = auxiliaryDoc.test(relFile) || auxiliaryTest.test(relFile);
        const text = readOptional(path)!.toString('utf8');
        for (const match of text.matchAll(/[^\s"'\x60<>()\[\]{};,=]+/gu)) {
          const dependency = match[0].replace(/%(2e|2f|5c)/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
            .replace(/\\+/g, '/').replace(/[?#].*$/, '');
          if (dependency.includes('://') || !dependency.split('/').includes('..')) continue;
          const normalized = dependency.replace(/^\/+(?=\.\.(?:\/|$))/, '');
          const target = resolve(dirname(path), normalized);
          if (within(dir, target)) continue;
          if (bundleRoot && within(bundleRoot, target)) {
            const relTarget = relative(bundleRoot, target).split(sep).join('/');
            if (isAuxiliary || repoMetaDoc.test(relTarget)) continue;
          }
          throw new LocalError('合集子技能引用了自身目录以外的文件。');
        }
      }
    }
  }
  walk(dir);
}
