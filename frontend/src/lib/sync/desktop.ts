/** Đọc dữ liệu SQLite và lưu "bản gốc" để sau này biết offline đã sửa gì. */
import type { Database } from 'sql.js';
import { SYNC_TABLES, type Row, type Tables } from './tables';
import type { Manifest } from './manifest';

export function readTable(db: Database, table: string): Row[] {
  const result = db.exec(`SELECT * FROM "${table}"`);
  if (result.length === 0) return [];
  const { columns, values } = result[0];
  return values.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}

export function readSyncTables(db: Database): Tables {
  return Object.fromEntries(SYNC_TABLES.map((table) => [table, readTable(db, table)]));
}

function ensureTable(db: Database) {
  db.run('CREATE TABLE IF NOT EXISTS _sync_base (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)');
}

export function loadBase(db: Database): NonNullable<Manifest['base']> | null {
  ensureTable(db);
  const result = db.exec('SELECT data FROM _sync_base WHERE id = 1');
  return result.length > 0 ? JSON.parse(String(result[0].values[0][0])) : null;
}

export function saveBase(db: Database, base: Manifest['base']) {
  ensureTable(db);
  db.run('DELETE FROM _sync_base');
  if (base) db.run('INSERT INTO _sync_base (id, data) VALUES (1, ?)', [JSON.stringify(base)]);
}
