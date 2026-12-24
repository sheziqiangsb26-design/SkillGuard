import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { watch } from 'chokidar';
import { z } from 'zod';
import { appendAudit } from '../audit/ledger.ts';
import { watchAlertSchema } from '../core/api-contract.ts';
import { loadConfig } from '../core/config.ts';
import { builtinClassifier, discoverSkillDirs, getPaths, pathKey, realDirectory } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import { persistTrustRegistryUnlocked, readTrustRegistry, trustSnapshot, writeTrustRegistry, type TrustEntry } from '../quarantine/manager.ts';

export type WatchAlert = z.infer<typeof watchAlertSchema>;
interface WatchOptions {
  includeBuiltin?: boolean;
  home?: string;
  roots?: string[];
  notify?: boolean;
  onAlert?: (alert: WatchAlert) => void;
}

const statusSchema = z.object({
  pid: z.int().positive().nullable(), lastCheckedAt: z.iso.datetime(), alerts: z.array(watchAlertSchema),
});
const statusPath = () => join(getPaths().home, 'watcher-status.json');
let stateHome = '';
let lastCheckedAt: string | null = null;
let recent: WatchAlert[] = [];

function syncHome() {
  if (stateHome === getPaths().home) return;
  stateHome = getPaths().home;
  lastCheckedAt = null;
  recent = [];
}

function remember(alerts: WatchAlert[]) {
  syncHome();
  lastCheckedAt = new Date().toISOString();
  for (const alert of alerts) {
    recent = recent.filter(entry => entry.path !== alert.path || entry.ruleId !== alert.ruleId);
    recent.push(alert);
  }
  recent = recent.slice(-100);
  return alerts;
}

// The dashboard and the watch command normally run in different processes.
export function getWatcherStatus() {
  syncHome();
  let running = false;
  let checked = lastCheckedAt;
  const alerts = new Map(recent.map(alert => [alert.ruleId + alert.path, alert]));
  try {
    const bytes = readOptional(statusPath());
    if (bytes) {
      const status = statusSchema.parse(JSON.parse(bytes.toString('utf8')));
      if (!checked || checked < status.lastCheckedAt) checked = status.lastCheckedAt;
      for (const alert of status.alerts) alerts.set(alert.ruleId + alert.path, alert);
      if (status.pid) { process.kill(status.pid, 0); running = true; }
    }
  } catch { /* Missing process or stale status. The audit log remains authoritative. */ }
  return { running, lastCheckedAt: checked, alerts: [...alerts.values()].slice(-100) };
}

function alert(path: string, ruleId: WatchAlert['ruleId'], reason: string): WatchAlert {
  appendAudit({
    sourceAgent: 'skillguard', toolName: 'watcher', commandOrTarget: path,
    decision: 'block', matchedRuleIds: [ruleId], silentFlag: false,
  });
  return { path, ruleId, isRedline: true, severity: 'critical', reason };
}

function unchanged({ installedPath, stamps }: TrustEntry) {
  if (!stamps?.length) return false;
  try {
    checkedPath(installedPath);
    let manifest = false;
    for (const stamp of stamps) {
      const stat = lstatSync(join(installedPath, stamp.path), { throwIfNoEntry: false });
      if (!stat || stat.mtimeMs !== stamp.mtimeMs || stat.ctimeMs !== stamp.ctimeMs || stat.size !== stamp.size ||
          (stamp.directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)) return false;
      if (!stamp.directory && stamp.path.toUpperCase() === 'SKILL.MD') manifest = true;
    }
    return manifest;
  } catch { return false; }
}

function verify(records: TrustEntry[], options: WatchOptions, quick = false) {
  const alerts: WatchAlert[] = [];
  const builtin = builtinClassifier(options.home);
  let refreshed = false;
  for (const record of records) {
    const { installedPath, sha256 } = record;
    if (!options.includeBuiltin && builtin(installedPath)) continue;
    if (quick && unchanged(record)) continue;
    let current: ReturnType<typeof trustSnapshot> | undefined;
    try { current = trustSnapshot(installedPath); }
    catch { /* Missing, unreadable and linked installations are not trustworthy. */ }
    if (current?.sha256 !== sha256) {
      alerts.push(alert(installedPath, 'SG-SHD-02',
        current ? '已放行的技能内容发生变化。' : '已放行的技能已消失或无法安全读取。'));
    } else if (quick) {
      record.stamps = current.stamps;
      refreshed = true;
    }
  }
  return { alerts, refreshed };
}

export function checkTrustRegistry(options: WatchOptions = {}) {
  return locked(getPaths().trustRegistry, () => remember(verify(readTrustRegistry(), options).alerts));
}

export function pruneMissingTrustEntries() {
  return locked(getPaths().trustRegistry, () => {
    const records = readTrustRegistry();
    const kept: TrustEntry[] = [];
    const removed: TrustEntry[] = [];
    for (const record of records) {
      let missing = false;
      try {
        missing = lstatSync(record.installedPath, { throwIfNoEntry: false }) === undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') missing = true;
      }
      if (missing) removed.push(record);
      else kept.push(record);
    }
    if (removed.length > 0) {
      persistTrustRegistryUnlocked(kept);
      appendAudit({
        sourceAgent: 'skillguard',
        toolName: 'prune_trust',
        commandOrTarget: `trust-registry:${removed.length}`,
        decision: 'allow',
        matchedRuleIds: ['PRUNE_MISSING'],
        silentFlag: false,
      });
    }
    return {
      pruned: removed.map(entry => ({ id: entry.id, installedPath: entry.installedPath, approvedAt: entry.approvedAt })),
      remaining: kept.length,
    };
  });
}

export function quickCheckTrustMtime(options: WatchOptions = {}) {
  const { trustRegistry } = getPaths();
  // Atomic registry replacements allow lock-free reads on the common path.
  // Never wait on an ongoing installation from the command hook.
  if (existsSync(trustRegistry + '.lock')) return remember([]);
  const records = readTrustRegistry();
  if (!records.length) return remember([]);
  const { alerts, refreshed } = verify(records, options, true);
  if (refreshed) {
    // Update timestamps only after a full matching digest. Never overwrite
    // other approvals or a new baseline from a concurrent installer.
    writeTrustRegistry(records, { refreshOnly: true });
  }
  return remember(alerts);
}

function defaults(options: WatchOptions) {
  const { extraDirs } = loadConfig();
  return discoverSkillDirs({ extraDirs, includeBuiltin: options.includeBuiltin, home: options.home }).map(dir => dir.path);
}

function reconcile(roots: string[], options: WatchOptions, knownAlerts = new Set<string>(), quick = false) {
  const builtin = builtinClassifier(options.home);
  const records = readTrustRegistry();
  const alerts = quick ? quickCheckTrustMtime(options) : verify(records, options).alerts;
  const known = new Set(records.map(r => pathKey(r.installedPath)));
  const seen = new Set<string>();
  function inspect(path: string, link = false) {
    const key = pathKey(path);
    const real = link ? realDirectory(path) : path;
    if (known.has(key) || (real && !options.includeBuiltin && builtin(real))) return;
    if (!link && !lstatSync(join(path, 'SKILL.md'), { throwIfNoEntry: false })) return;
    seen.add(key);
    if (!knownAlerts.has(key)) alerts.push(alert(path, 'UNREGISTERED', '发现未经放行的技能或目录链接，请先隔离检查。'));
    known.add(key);
  }
  for (const dir of roots) {
    const root = realDirectory(dir);
    if (!root || (!options.includeBuiltin && builtin(root))) continue;
    inspect(root);
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isSymbolicLink()) inspect(join(root, entry.name), entry.isSymbolicLink());
    }
  }
  knownAlerts.clear();
  for (const key of seen) knownAlerts.add(key);
  return remember(alerts);
}

export function reconcileSkillsDirs(roots?: string[], options: WatchOptions = {}) {
  return locked(getPaths().trustRegistry, () => reconcile(roots ?? defaults(options), options));
}

export function watchSkillsDirs(roots?: string[], onAlert?: (alert: WatchAlert) => void, options: WatchOptions = {}) {
  const builtin = builtinClassifier(options.home);
  const targets = (roots ?? defaults(options)).map(dir => realDirectory(dir) ?? dir)
    .filter(dir => options.includeBuiltin || !builtin(dir));
  const watcher = watch(targets, {
    ignored: path => !options.includeBuiltin && builtin(path),
    followSymlinks: false, ignoreInitial: true, awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
  });
  const known = new Set<string>();
  function check(initial: boolean) {
    try {
      if (existsSync(getPaths().trustRegistry + '.lock')) {
        setTimeout(() => { if (!watcher.closed) check(initial); }, 100).unref();
        return;
      }
      for (const item of reconcile(targets, options, known, !initial)) onAlert?.(item);
    } catch (error) {
      watcher.emit('error', error instanceof Error ? error : new Error(String(error)));
    }
  }
  watcher.on('ready', () => check(true)).on('all', () => check(false));
  return watcher;
}

function notify() {
  // No skill-controlled strings enter the notification command.
  try {
    const child = process.platform === 'darwin'
      ? spawn('osascript', ['-e', 'display notification "请查看技能安全告警" with title "SkillGuard"'])
      : process.platform === 'win32'
        ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          "Add-Type -AssemblyName System.Windows.Forms; $n=New-Object Windows.Forms.NotifyIcon; $n.Icon=[Drawing.SystemIcons]::Warning; $n.Visible=$true; $n.ShowBalloonTip(3000,'SkillGuard','请查看技能安全告警',[Windows.Forms.ToolTipIcon]::Warning); Start-Sleep 4; $n.Dispose()"],
          { windowsHide: true, stdio: 'ignore' })
        : spawn('notify-send', ['SkillGuard', '请查看技能安全告警'], { stdio: 'ignore' });
    child.on('error', () => {}).unref();
  } catch { /* Notifications are optional. */ }
}

export function startWatchDaemon(options: WatchOptions = {}) {
  let lastNotification = 0;
  const watcher = watchSkillsDirs(options.roots, item => {
    console.error('[SkillGuard] ' + item.ruleId + ' ' + item.reason + ' ' + JSON.stringify(item.path));
    if (options.notify && Date.now() - lastNotification > 5000) {
      lastNotification = Date.now();
      notify();
    }
    options.onAlert?.(item);
  }, options);
  const path = statusPath();
  function publish() {
    if (lastCheckedAt) atomicWrite(path, JSON.stringify({ pid: process.pid, lastCheckedAt, alerts: recent }));
  }
  watcher.on('ready', publish).on('all', publish);
  const close = watcher.close.bind(watcher);
  watcher.close = async () => {
    await close();
    const data = readOptional(path);
    if (data && JSON.parse(data.toString('utf8')).pid === process.pid) {
      atomicWrite(path, JSON.stringify({ pid: null, lastCheckedAt, alerts: recent }));
    }
  };
  return watcher;
}
