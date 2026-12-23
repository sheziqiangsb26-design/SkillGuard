import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { watch } from 'chokidar';
import { appendAudit } from '../audit/ledger.ts';
import { loadConfig } from '../core/config.ts';
import { discoverSkillDirs, getPaths } from '../core/paths.ts';
import { checkedPath, locked } from '../core/storage.ts';
import { readTrustRegistry, type TrustEntry } from '../quarantine/manager.ts';
import { scanSkillDir } from '../scanner/index.ts';

export interface WatchAlert {
  path: string;
  ruleId: 'SG-SHD-02' | 'UNREGISTERED';
  isRedline: true;
  severity: 'critical';
  reason: string;
}

function alert(path: string, ruleId: WatchAlert['ruleId'], reason: string): WatchAlert {
  appendAudit({
    sourceAgent: 'skillguard', toolName: 'watcher', commandOrTarget: path,
    decision: 'block', matchedRuleIds: [ruleId], silentFlag: false,
  });
  return { path, ruleId, isRedline: true, severity: 'critical', reason };
}

function verify(records: TrustEntry[]) {
  const alerts: WatchAlert[] = [];
  for (const { installedPath, sha256 } of records) {
    let current: string | undefined;
    try { current = scanSkillDir(checkedPath(installedPath), { whitelist: false }).sha256; }
    catch { /* Missing, unreadable and linked installations are not trustworthy. */ }
    if (current !== sha256) alerts.push(alert(installedPath, 'SG-SHD-02',
      current ? '已放行的技能内容发生变化。' : '已放行的技能已消失或无法安全读取。'));
  }
  return alerts;
}

export function checkTrustRegistry() {
  return locked(getPaths().trustRegistry, () => verify(readTrustRegistry()));
}

function defaults() {
  const { extraDirs } = loadConfig();
  return discoverSkillDirs({ extraDirs }).map(dir => dir.path);
}

function key(path: string) {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
}

export function reconcileSkillsDirs(roots: string[] = defaults()) {
  return locked(getPaths().trustRegistry, () => {
    const records = readTrustRegistry();
    const alerts = verify(records);
    const known = new Set(records.map(r => key(r.installedPath)));
    function inspect(path: string, link = false) {
      if (known.has(key(path))) return;
      if (!link && !lstatSync(join(path, 'SKILL.md'), { throwIfNoEntry: false })) return;
      known.add(key(path));
      alerts.push(alert(path, 'UNREGISTERED', '发现未经放行的技能或目录链接，请先隔离检查。'));
    }
    for (const root of roots) {
      if (!existsSync(checkedPath(root))) continue;
      inspect(root);
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory() || entry.isSymbolicLink()) inspect(join(root, entry.name), entry.isSymbolicLink());
      }
    }
    return alerts;
  });
}

export function watchSkillsDirs(roots: string[] = defaults(), onAlert?: (alert: WatchAlert) => void) {
  const watcher = watch(roots, { followSymlinks: false, ignoreInitial: true, awaitWriteFinish: {
    stabilityThreshold: 120, pollInterval: 40,
  } });
  function reconcile() {
    try {
      for (const item of reconcileSkillsDirs(roots)) onAlert?.(item);
    } catch (error) {
      watcher.emit('error', error instanceof Error ? error : new Error(String(error)));
    }
  }
  watcher.on('ready', reconcile).on('all', reconcile);
  return watcher;
}
