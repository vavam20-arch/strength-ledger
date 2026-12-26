// Native exports use an explicit format, unlike earlier-app imports.
import { TABLES, type Table, type SyncedRecord } from './sync/merge.ts';
export interface Backup { app: 'Strength Ledger'; format: 1; exportedAt: string; tables: Record<Table, SyncedRecord[]> }
export function parseBackup(text: string): Backup {
  const input = JSON.parse(text) as Backup;
  if (input?.app !== 'Strength Ledger' || input.format !== 1 || !input.tables || typeof input.exportedAt !== 'string') throw new Error('Choose a Strength Ledger export (format 1).');
  for (const table of TABLES) {
    const rows = input.tables[table];
    if (!Array.isArray(rows)) throw new Error(`Backup is missing ${table}.`);
    const ids = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) || !row._v || typeof row._v !== 'object' || Array.isArray(row._v) || Object.values(row._v).some((v) => typeof v !== 'string')) throw new Error(`Invalid or duplicate record in ${table}.`);
      ids.add(row.id);
      if (table === 'sets' && (typeof row.sessionId !== 'string' || typeof row.exerciseId !== 'string' || typeof row.weight !== 'number' || !Number.isFinite(row.weight) || typeof row.reps !== 'number' || !Number.isFinite(row.reps) || typeof row.performedDate !== 'string')) throw new Error('Invalid set in backup.');
    }
  }
  return input;
}
export const backupCounts = (backup: Backup): Array<{ table: Table; count: number }> => TABLES.map((table) => ({ table, count: backup.tables[table].length }));
