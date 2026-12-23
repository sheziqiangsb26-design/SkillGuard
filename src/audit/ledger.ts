import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { auditEntrySchema } from '../core/api-contract.ts';
import { getPaths } from '../core/paths.ts';
import { atomicWrite, locked, readOptional } from '../core/storage.ts';
import type { AuditEntry } from '../core/types.ts';

export type AuditEvent = Omit<AuditEntry, 'seq' | 'timestamp' | 'prevHash' | 'entryHash'>;
export interface Verification {
  intact: boolean;
  entries: AuditEntry[];
  tamperedAtSeq?: number;
  reason?: string;
}

const genesis = '0'.repeat(64);
// Strict parsing establishes one fixed field order and rejects unknown fields.
// The digest covers every field except the digest itself.
const signed = auditEntrySchema.omit({ entryHash: true });
function digest(record: Omit<AuditEntry, 'entryHash'>) {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

function checkpoint(entry: AuditEntry) {
  return JSON.stringify({ seq: entry.seq, entryHash: entry.entryHash });
}

function inspect(path: string): Verification {
  const entries: AuditEntry[] = [];
  const fail = (reason: string, tamperedAtSeq = entries.length + 1) =>
    ({ intact: false, tamperedAtSeq, reason, entries });
  const bytes = readOptional(path);
  const head = readOptional(path + '.head');
  if (!bytes && !head) return { intact: true, entries };
  if (!bytes?.length) return fail('Missing ledger');
  let prev = genesis;
  for (let start = 0; start < bytes.length;) {
    const end = bytes.indexOf(10, start);
    if (end < 0) return fail('Incomplete line');
    const raw = bytes.subarray(start, end);
    let entry: AuditEntry;
    try {
      entry = auditEntrySchema.parse(JSON.parse(raw.toString('utf8')));
    } catch { return fail('Invalid JSON or entry fields'); }
    if (!raw.equals(Buffer.from(JSON.stringify(entry)))) return fail('Noncanonical bytes');
    if (entry.seq !== entries.length + 1) return fail('Discontinuous sequence');
    if (entry.prevHash !== prev) return fail('Broken previous hash');
    const { entryHash, ...fields } = entry;
    if (digest(fields) !== entryHash) return fail('Entry hash mismatch');
    entries.push(entry);
    prev = entryHash;
    start = end + 1;
  }
  // A chain alone cannot detect truncation at a record boundary.
  if (!head?.equals(Buffer.from(checkpoint(entries.at(-1)!)))) {
    return fail('Tail checkpoint mismatch');
  }
  return { intact: true, entries };
}

export function verifyLedger(): Verification {
  const { ledger } = getPaths();
  try { return locked(ledger, () => inspect(ledger)); }
  catch { return { intact: false, entries: [], tamperedAtSeq: 1, reason: 'Ledger unavailable or unsafe' }; }
}

export function appendAudit(event: AuditEvent): AuditEntry {
  const { ledger } = getPaths();
  return locked(ledger, () => {
    const state = inspect(ledger);
    if (!state.intact) throw new Error('TAMPERED: ' + state.reason);
    const fields = signed.parse({
      ...event, seq: state.entries.length + 1, timestamp: new Date().toISOString(),
      prevHash: state.entries.at(-1)?.entryHash ?? genesis,
    });
    const entry = { ...fields, entryHash: digest(fields) };
    appendFileSync(ledger, JSON.stringify(entry) + '\n', { mode: 0o600, flush: true });
    atomicWrite(ledger + '.head', checkpoint(entry));
    return entry;
  });
}
