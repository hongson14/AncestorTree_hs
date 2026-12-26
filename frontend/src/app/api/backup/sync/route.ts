/**
 * Làm việc song song giữa bản web và bản offline.
 *   Offline, GET:  đếm số chỗ đã sửa mà chưa đưa lên web.
 *   Offline, POST: kiểm tra nạp file web này vào thì có mất chỗ nào chưa đưa lên không.
 *   Web, POST:     xem trước (action=preview) hoặc gộp (action=apply) file từ bản offline.
 * Quyền truy cập do src/proxy.ts kiểm tra: /api/backup chỉ dành cho admin và editor.
 */
import { NextRequest, NextResponse } from 'next/server';
import { readManifest } from '@/lib/sync/manifest';
import { buildPlan, isDemoData, selectChanges, summarize, type Change } from '@/lib/sync/plan';

export const maxDuration = 60;

const isDesktop = () =>
  process.env.DESKTOP_MODE === 'true' || process.env.NEXT_PUBLIC_DESKTOP_MODE === 'true';

const forClient = ({ key, table, kind, label, fields, conflict, reason }: Change) =>
  ({ key, table, kind, label, fields, conflict, reason });

function failure(err: unknown, status = 400) {
  return NextResponse.json({ error: err instanceof Error ? err.message : 'Có lỗi xảy ra' }, { status });
}

export async function GET() {
  if (!isDesktop()) return NextResponse.json({ error: 'Chỉ dùng ở bản offline' }, { status: 404 });
  try {
    const { getDatabase } = await import('../../desktop-db/sqlite-db');
    const { loadBase, readSyncTables } = await import('@/lib/sync/desktop');
    const db = await getDatabase();
    const base = loadBase(db);
    if (!base) return NextResponse.json({ base_at: null, pending: [] });
    const plan = buildPlan(base.tables, readSyncTables(db), base.tables);
    return NextResponse.json({ base_at: base.exported_at, pending: plan.changes.map(summarize) });
  } catch (err) {
    return failure(err, 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new Error('Không tìm thấy file');
    const manifest = readManifest(Buffer.from(await file.arrayBuffer()));

    if (isDesktop()) {
      const { getDatabase } = await import('../../desktop-db/sqlite-db');
      const { loadBase, readSyncTables } = await import('@/lib/sync/desktop');
      const db = await getDatabase();
      const current = readSyncTables(db);
      const base = loadBase(db);
      if (!base && isDemoData(current)) return NextResponse.json({ mode: manifest.mode, lost: [] });
      const plan = buildPlan(base?.tables ?? null, current, manifest.tables);
      const changes = plan.changes.filter((c) => base || c.table !== 'clan_settings');
      return NextResponse.json({ mode: manifest.mode, lost: changes.map(summarize) });
    }

    if (manifest.mode !== 'desktop') {
      throw new Error('Đây là file xuất từ web. Mục này cần file xuất từ bản offline');
    }
    if (isDemoData(manifest.tables)) {
      throw new Error('File này chỉ có dữ liệu mẫu. Hãy nạp dữ liệu web vào bản offline trước');
    }

    const { createServiceRoleClient } = await import('@/lib/supabase');
    const { applyChanges, readWebTables } = await import('@/lib/sync/web');
    const supabase = createServiceRoleClient();
    const web = await readWebTables(supabase);
    const plan = buildPlan(manifest.base?.tables ?? null, manifest.tables, web);

    if (form.get('action') !== 'apply') {
      return NextResponse.json({
        has_base: plan.hasBase, base_at: manifest.base?.exported_at ?? null, exported_at: manifest.exported_at,
        notices: plan.notices, changes: plan.changes.map(forClient),
      });
    }

    const choices = JSON.parse(String(form.get('choices') ?? '{}'));
    // Chỉ làm những mục người dùng đã thấy ở bước xem trước.
    const seen = new Set(Object.keys(choices));
    const selected = selectChanges(plan, choices).filter((c) => seen.has(c.key));
    return NextResponse.json(await applyChanges(supabase, selected, web));
  } catch (err) {
    return failure(err);
  }
}
