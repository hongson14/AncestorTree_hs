/**
 * So ba bản để biết cần đưa gì từ bản offline lên web:
 *   base    = dữ liệu web lúc nạp vào máy
 *   offline = dữ liệu trên máy sau khi sửa
 *   web     = dữ liệu web hiện tại
 * Chỉ những gì offline đã sửa so với base mới được đưa lên. Chỗ nào web cũng
 * sửa khác đi thì đánh dấu xung đột để người dùng chọn, không tự ghi đè.
 */
import {
  IGNORED_COLUMNS, REFERENCES, SYNC_TABLES, TABLE_LABELS, columnLabel,
  type Row, type SyncTable, type Tables,
} from './tables';

export interface FieldChange {
  column: string;
  label: string;
  web: string;
  offline: string;
}

export interface Change {
  key: string;
  table: SyncTable;
  kind: 'insert' | 'update' | 'delete';
  label: string;
  fields: FieldChange[];
  conflict: boolean;
  reason?: string;
  offlineRow?: Row;
  webRow?: Row;
}

export interface Plan {
  hasBase: boolean;
  changes: Change[];
  notices: string[];
}

/** Handle thay thế khi web đã dùng handle đó cho người khác. */
export const uniqueHandle = (row: Row) => `${String(row.handle).slice(0, 41)}-${String(row.id).slice(0, 8)}`;

export function rowKey(table: SyncTable, row: Row): string {
  if (table === 'children') return `${row.family_id}/${row.person_id}`;
  if (table === 'clan_settings') return 'singleton';
  return String(row.id);
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

/** SQLite lưu 0/1 và chuỗi JSON, Postgres trả true/false và đối tượng: quy về một dạng. */
export function normalize(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'object') return JSON.stringify(sortKeys(value));
  const text = String(value).replace(/\r\n/g, '\n');
  if (/^[[{]/.test(text)) {
    try { return JSON.stringify(sortKeys(JSON.parse(text))); } catch { return text; }
  }
  if (TIMESTAMP.test(text)) {
    const iso = text.replace(' ', 'T');
    const time = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`);
    if (!Number.isNaN(time)) return new Date(time).toISOString();
  }
  if (/^-?\d+\.\d+$/.test(text)) return String(Number(text));
  return text;
}

/** Ảnh/tài liệu thêm ở bản offline chỉ nằm trên máy, web không mở được. */
export const isLocalFile = (value: unknown) =>
  typeof value === 'string' && /^(https?:\/\/(127\.0\.0\.1|localhost)[^/]*)?\/api\/media\//.test(value);

function index(table: SyncTable, rows: Row[] | undefined): Map<string, Row> {
  return new Map((rows ?? []).map((row) => [rowKey(table, row), row]));
}

/** Dữ liệu mẫu đi kèm phần mềm, không bao giờ được đưa lên web. */
export function isDemoData(tables: Tables): boolean {
  const people = tables.people ?? [];
  return people.length > 0 && people.every((p) => /^bbbbbbbb-\d{4}-4000-b000-/.test(String(p.id)));
}

export function buildPlan(base: Tables | null, offline: Tables, web: Tables): Plan {
  const changes: Change[] = [];
  const notices = new Set<string>();

  const people = new Map<string, Row>();
  const families = new Map<string, Row>();
  for (const source of [base ?? {}, web, offline]) {
    for (const p of source.people ?? []) people.set(String(p.id), p);
    for (const f of source.families ?? []) families.set(String(f.id), f);
  }
  const personName = (id: unknown) =>
    id ? String(people.get(String(id))?.display_name ?? 'không rõ') : 'chưa rõ';
  const familyName = (id: unknown) => {
    const family = families.get(String(id));
    return family ? `${personName(family.father_id)} và ${personName(family.mother_id)}` : 'không rõ';
  };
  const labelOf = (table: SyncTable, row: Row): string => {
    if (table === 'people') return `${row.display_name} (đời ${row.generation ?? '?'})`;
    if (table === 'families') return familyName(row.id);
    if (table === 'children') return `${personName(row.person_id)}, con của ${familyName(row.family_id)}`;
    if (table === 'clan_settings') return String(row.clan_full_name ?? '');
    if (table === 'cau_duong_assignments') return `Năm ${row.year}`;
    return String(row.title ?? row.name ?? row.description ?? row.reason ?? row.donor_name ?? row.id);
  };
  const show = (column: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '(trống)';
    if (/^(father_id|mother_id|person_id|ancestor_id|recipient_id|.*_person_id)$/.test(column)) return personName(value);
    if (column === 'gender') return Number(value) === 1 ? 'Nam' : 'Nữ';
    if (column.startsWith('is_')) return normalize(value) === '1' ? 'Có' : 'Không';
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
  };

  const maps = new Map<SyncTable, { B: Map<string, Row>; O: Map<string, Row>; W: Map<string, Row> }>();

  for (const table of SYNC_TABLES) {
    // File cũ có thể thiếu bảng này: coi như không có gì để gộp.
    if (!offline[table] || !web[table]) continue;
    const B = index(table, base?.[table]);
    const O = index(table, offline[table]);
    const W = index(table, web[table]);
    maps.set(table, { B, O, W });

    const field = (column: string, webRow: Row | undefined, offlineRow: Row): FieldChange => ({
      column, label: columnLabel(column), web: show(column, webRow?.[column]), offline: show(column, offlineRow[column]),
    });

    for (const [key, o] of O) {
      const b = B.get(key);
      const w = W.get(key);
      const comparable = Object.keys(o).filter((column) => {
        if (IGNORED_COLUMNS.has(column)) return false;
        if (isLocalFile(o[column])) {
          if (!b || normalize(b[column]) !== normalize(o[column])) {
            notices.add('Ảnh và tài liệu thêm ở bản offline không tự lên web, cần tải lên lại trên web.');
          }
          return false;
        }
        return !(w && !(column in w));
      });
      const common = { table, label: labelOf(table, o), offlineRow: o, webRow: w };
      const id = `${table}:${key}`;

      if (!w) {
        if ((table === 'media' && isLocalFile(o.url)) || (table === 'clan_documents' && isLocalFile(o.file_url))) continue;
        if (!b) {
          changes.push({ ...common, key: `${id}:insert`, kind: 'insert', fields: [], conflict: false });
        } else {
          const edited = comparable.filter((c) => c in b && normalize(o[c]) !== normalize(b[c]));
          if (edited.length > 0) {
            changes.push({
              ...common, key: `${id}:insert`, kind: 'insert', conflict: true,
              fields: edited.map((c) => field(c, undefined, o)),
              reason: 'Đã bị xóa trên web, nhưng bản offline có sửa',
            });
          }
        }
        continue;
      }

      const clean: string[] = [];
      const clash: string[] = [];
      for (const column of comparable) {
        const offlineValue = normalize(o[column]);
        const webValue = normalize(w[column]);
        if (offlineValue === webValue) continue;
        // Handle bị trùng đã được tự đổi lúc gộp, không phải là khác nhau.
        if (column === 'handle' && w.handle === uniqueHandle(o)) continue;
        if (b && column in b) {
          const baseValue = normalize(b[column]);
          if (offlineValue === baseValue) continue; // chỉ web sửa: giữ web
          (webValue === baseValue ? clean : clash).push(column);
        } else {
          clash.push(column);
        }
      }
      if (clean.length > 0) {
        changes.push({
          ...common, key: `${id}:update`, kind: 'update', conflict: false, fields: clean.map((c) => field(c, w, o)),
        });
      }
      if (clash.length > 0) {
        changes.push({
          ...common, key: `${id}:conflict`, kind: 'update', conflict: true, fields: clash.map((c) => field(c, w, o)),
          reason: b ? 'Cả hai bản cùng sửa chỗ này' : 'Hai bản đang khác nhau',
        });
      }
    }

    if (!base || table === 'clan_settings') continue;
    for (const [key, b] of B) {
      if (O.has(key)) continue;
      const w = W.get(key);
      if (!w) continue;
      const webEdited = Object.keys(b).some(
        (c) => !IGNORED_COLUMNS.has(c) && c in w && normalize(w[c]) !== normalize(b[c]),
      );
      changes.push({
        key: `${table}:${key}:delete`, table, kind: 'delete', label: labelOf(table, w), fields: [], webRow: w,
        conflict: webEdited, reason: webEdited ? 'Offline đã xóa, nhưng web vừa sửa' : undefined,
      });
    }
  }

  // Không tự xóa người/gia đình mà web vừa gắn thêm dữ liệu vào.
  for (let changed = true; changed;) {
    changed = false;
    const deleting = new Set(changes.filter((c) => c.kind === 'delete' && !c.conflict).map((c) => c.key));
    for (const change of changes) {
      if (change.kind !== 'delete' || change.conflict) continue;
      const used = REFERENCES.filter((r) => r.target === change.table).some(({ table, column }) => {
        const m = maps.get(table);
        if (!m) return false;
        return [...m.W].some(([key, w]) =>
          w[column] === change.webRow?.id
          && !deleting.has(`${table}:${key}:delete`)
          && !(m.B.has(key) && m.O.has(key)));
      });
      if (used) {
        change.conflict = true;
        change.reason = 'Offline đã xóa, nhưng web còn dữ liệu gắn với mục này';
        changed = true;
      }
    }
  }

  // Cùng một người được nhập ở cả hai bên sẽ có hai mã khác nhau.
  const baseIds = new Set((base?.people ?? []).map((p) => String(p.id)));
  const offlineIds = new Set((offline.people ?? []).map((p) => String(p.id)));
  const same = (p: Row) => `${String(p.display_name).trim().toLowerCase()}|${p.generation}`;
  const webOnly = new Set(
    (web.people ?? []).filter((p) => !baseIds.has(String(p.id)) && !offlineIds.has(String(p.id))).map(same),
  );
  for (const change of changes) {
    if (change.table === 'people' && change.kind === 'insert' && !change.conflict && webOnly.has(same(change.offlineRow!))) {
      change.conflict = true;
      change.reason = 'Web cũng vừa có người trùng tên và đời, có thể là một người nhập hai lần';
    }
  }

  return { hasBase: base !== null, changes, notices: [...notices] };
}

/** Mặc định: thay đổi rõ ràng thì đưa lên, chỗ xung đột thì giữ bản web. */
export function selectChanges(plan: Plan, choices: Record<string, 'web' | 'offline'>): Change[] {
  return plan.changes.filter((c) => (choices[c.key] ?? (c.conflict ? 'web' : 'offline')) === 'offline');
}

export const summarize = (change: Change) => `${TABLE_LABELS[change.table]}: ${change.label}`;
