import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { scanReportSchema } from '../core/api-contract.ts';
import { LocalError } from '../core/local-error.ts';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, checkedPath, locked, readOptional } from '../core/storage.ts';
import type { ScanReport } from '../core/types.ts';

const reportIdSchema = z.uuid();
const snapshotSchema = z.strictObject({
  reportId: reportIdSchema,
  createdAt: z.iso.datetime(),
  reports: z.array(z.strictObject({ name: z.string(), report: scanReportSchema })),
});
type ReportRow = { name: string; report: ScanReport };

export function saveScanReport(reports: ReportRow[]) {
  const root = getPaths().reports;
  const reportId = randomUUID();
  const snapshot = { reportId, createdAt: new Date().toISOString(), reports };
  return locked(join(root, 'retention'), () => {
    const current = reportId + '.json';
    atomicWrite(join(root, current), JSON.stringify(snapshot));
    const previous = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name !== current && entry.name.endsWith('.json') &&
        reportIdSchema.safeParse(entry.name.slice(0, -5)).success)
      .map(entry => {
        const path = checkedPath(join(root, entry.name));
        return { path, time: lstatSync(path).mtimeMs };
      })
      .sort((a, b) => b.time - a.time || a.path.localeCompare(b.path));
    for (const old of previous.slice(49)) unlinkSync(old.path);
    return reportId;
  });
}

export function readScanReport(reportId: string) {
  const id = reportIdSchema.parse(reportId);
  const data = readOptional(join(getPaths().reports, id + '.json'));
  if (!data) throw new LocalError('安检报告不存在或已过期。');
  const snapshot = snapshotSchema.parse(JSON.parse(data.toString('utf8')));
  if (snapshot.reportId !== id) throw new LocalError('安检报告编号不一致。');
  return snapshot;
}
