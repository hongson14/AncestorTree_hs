/** Đọc dữ liệu Supabase và ghi các thay đổi đã chọn. Chỉ dùng phía máy chủ. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { coerceRowFromSqlite } from '@/app/api/desktop-db/type-coerce';
import { isLocalFile, summarize, uniqueHandle, type Change } from './plan';
import { SYNC_TABLES, USER_COLUMNS, type Row, type Tables } from './tables';

const PAGE_SIZE = 1000;

/** Supabase chỉ trả tối đa 1.000 dòng mỗi lần nên phải đọc từng trang. */
export async function fetchAllRows(supabase: SupabaseClient, table: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from(table).select('*').order('id').range(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(`Không đọc được bảng ${table}: ${error.message}`);
    if (!data || data.length === 0) return rows;
    rows.push(...data);
  }
}

export async function readWebTables(supabase: SupabaseClient): Promise<Tables> {
  const rows = await Promise.all(SYNC_TABLES.map((table) => fetchAllRows(supabase, table)));
  return Object.fromEntries(SYNC_TABLES.map((table, i) => [table, rows[i]]));
}

function toPostgres(table: string, row: Row): Row {
  const coerced = coerceRowFromSqlite(table, row);
  return Object.fromEntries(Object.entries(coerced).map(([k, v]) => [k, v === '' ? null : v]));
}

function insertPayload(change: Change, usedHandles: Set<string>): Row {
  const row = toPostgres(change.table, change.offlineRow!);
  for (const column of Object.keys(row)) {
    if (USER_COLUMNS.has(column) || column === 'created_at' || column === 'updated_at' || isLocalFile(row[column])) {
      delete row[column];
    }
  }
  if (change.table === 'children') delete row.id;
  if (typeof row.handle === 'string') {
    // Web có thể đã dùng handle này cho người khác.
    if (usedHandles.has(`${change.table}:${row.handle}`)) {
      row.handle = uniqueHandle(row);
    }
    usedHandles.add(`${change.table}:${row.handle}`);
  }
  return row;
}

function explain(error: { code?: string; message: string }): string {
  if (error.code === '23503') return 'người hoặc gia đình liên quan chưa có trên web';
  if (error.code === '23505') return 'bị trùng với dữ liệu đã có trên web';
  return error.message;
}

async function inParallel<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(run));
}

export async function applyChanges(supabase: SupabaseClient, changes: Change[], web: Tables) {
  let applied = 0;
  const errors: string[] = [];
  const fail = (change: Change, error: { code?: string; message: string }) =>
    errors.push(`${summarize(change)}: ${explain(error)}`);

  const usedHandles = new Set(
    ['people', 'families'].flatMap((table) => (web[table] ?? []).map((row) => `${table}:${row.handle}`)),
  );

  // Thêm và sửa trước, để các gia đình trỏ được tới người mới.
  for (const table of SYNC_TABLES) {
    const inserts = changes.filter((c) => c.table === table && c.kind === 'insert');
    for (let i = 0; i < inserts.length; i += 200) {
      const batch = inserts.slice(i, i + 200);
      const payload = batch.map((change) => insertPayload(change, usedHandles));
      const { error } = await supabase.from(table).insert(payload, { defaultToNull: false });
      if (!error) { applied += batch.length; continue; }
      // Cả lô bị từ chối vì một dòng lỗi: thử lại từng dòng.
      for (const [j, change] of batch.entries()) {
        const { error: rowError } = await supabase.from(table).insert(payload[j]);
        if (rowError) fail(change, rowError); else applied += 1;
      }
    }

    await inParallel(changes.filter((c) => c.table === table && c.kind === 'update'), 8, async (change) => {
      const row = toPostgres(table, change.offlineRow!);
      const patch = Object.fromEntries(change.fields.map(({ column }) => [column, row[column] ?? null]));
      const { data, error } = await supabase.from(table).update(patch).eq('id', change.webRow!.id).select('id');
      if (error) fail(change, error);
      else if (!data?.length) fail(change, { message: 'không còn trên web' });
      else applied += 1;
    });
  }

  for (const table of [...SYNC_TABLES].reverse()) {
    await inParallel(changes.filter((c) => c.table === table && c.kind === 'delete'), 8, async (change) => {
      const { error } = await supabase.from(table).delete().eq('id', change.webRow!.id);
      if (error) fail(change, error); else applied += 1;
    });
  }

  return { applied, errors };
}
