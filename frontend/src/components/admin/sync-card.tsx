/**
 * Khung làm việc song song giữa bản web và bản offline.
 * Offline: cho biết còn bao nhiêu chỗ chưa đưa lên web và xuất file.
 * Web: xem trước rồi gộp các thay đổi trong file offline, không xóa dữ liệu web.
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, GitMerge, RefreshCw, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { Change } from '@/lib/sync/plan';
import { TABLE_LABELS } from '@/lib/sync/tables';

const isDesktop = process.env.NEXT_PUBLIC_DESKTOP_MODE === 'true';

type PreviewChange = Omit<Change, 'offlineRow' | 'webRow'>;
type Choice = 'web' | 'offline';

interface Preview {
  has_base: boolean;
  base_at: string | null;
  notices: string[];
  changes: PreviewChange[];
}

interface SyncCardProps {
  onExport: () => void;
  exporting: boolean;
}

const KINDS = {
  insert: { label: 'Thêm', className: 'bg-emerald-100 text-emerald-800' },
  update: { label: 'Sửa', className: 'bg-blue-100 text-blue-800' },
  delete: { label: 'Xóa', className: 'bg-red-100 text-red-800' },
} as const;

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

async function readJson(res: Response) {
  if (res.status === 413) throw new Error('File quá lớn. Hãy xuất lại bằng nút "Xuất file để gộp lên web"');
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'Máy chủ không phản hồi, hãy thử lại');
  return data;
}

function CardFrame({ title, description, children }: {
  title: string; description: string; children: React.ReactNode;
}) {
  return (
    <div className="space-y-4 rounded-xl border-2 border-sky-300 p-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-sky-100">
          <GitMerge className="h-5 w-5 text-sky-700" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

function OfflineCard({ onExport, exporting }: SyncCardProps) {
  const [status, setStatus] = useState<{ base_at: string | null; pending: string[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/backup/sync').then(readJson).then(setStatus).catch((err) => setError(err.message));
  }, []);

  return (
    <CardFrame
      title="Đưa phần sửa offline lên web"
      description="Xuất file ở đây, rồi mở trang này trên web và dùng khung Gộp."
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {status && !status.base_at && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Bản này chưa nạp dữ liệu web lần nào. Hãy xuất file trên web rồi nạp vào ở khung bên dưới trước khi sửa.
        </p>
      )}
      {status?.base_at && (
        <div className="space-y-1 text-sm">
          <p>Dữ liệu web nạp lần cuối: <strong>{formatTime(status.base_at)}</strong></p>
          <p>Đã sửa kể từ lúc đó: <strong>{status.pending.length} chỗ</strong></p>
          {status.pending.length > 0 && (
            <ul className="max-h-40 list-disc overflow-y-auto pl-5 text-muted-foreground">
              {status.pending.map((item, i) => <li key={i}>{item}</li>)}
            </ul>
          )}
        </div>
      )}
      <Button className="w-full" onClick={onExport} disabled={exporting}>
        <Download className="mr-2 h-4 w-4" />
        Xuất file để gộp lên web
      </Button>
    </CardFrame>
  );
}

function ChangeItem({ change, choice, onChoose }: {
  change: PreviewChange; choice: Choice; onChoose: (choice: Choice) => void;
}) {
  const kind = KINDS[change.kind];
  const acceptLabel = { insert: 'Thêm lên web', update: 'Lấy bản offline', delete: 'Xóa trên web' }[change.kind];
  const keepLabel = change.kind === 'insert' ? 'Bỏ qua' : 'Giữ bản web';

  return (
    <li className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge className={kind.className}>{kind.label}</Badge>
        <span className="text-muted-foreground">{TABLE_LABELS[change.table]}</span>
        <span className="font-medium">{change.label}</span>
      </div>
      {change.reason && <p className="text-amber-800">{change.reason}</p>}
      {change.fields.map((field) => (
        <p key={field.column} className="break-words text-muted-foreground">
          {field.label}: web <strong className="text-foreground">{field.web}</strong>, offline{' '}
          <strong className="text-foreground">{field.offline}</strong>
        </p>
      ))}
      <div className="flex flex-wrap gap-4">
        {([['offline', acceptLabel], ['web', keepLabel]] as const).map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-1.5">
            <input type="radio" name={change.key} checked={choice === value} onChange={() => onChoose(value)} />
            {label}
          </label>
        ))}
      </div>
    </li>
  );
}

function WebCard() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ applied: number; errors: string[] } | null>(null);

  const send = async (selected: File, extra: Record<string, string>) => {
    const form = new FormData();
    form.append('file', selected);
    for (const [key, value] of Object.entries(extra)) form.append(key, value);
    return readJson(await fetch('/api/backup/sync', { method: 'POST', body: form }));
  };

  const handleFile = async (selected: File) => {
    setBusy(true);
    setPreview(null);
    setResult(null);
    try {
      const data: Preview = await send(selected, { action: 'preview' });
      setFile(selected);
      setPreview(data);
      setChoices(Object.fromEntries(data.changes.map((c) => [c.key, c.conflict ? 'web' : 'offline'])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không đọc được file');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (!file) return;
    setBusy(true);
    try {
      // Luôn giữ một bản web trước khi gộp để có đường lùi.
      const backup = await fetch('/api/backup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!backup.ok) throw new Error('Không sao lưu được web nên chưa gộp gì');
      const url = URL.createObjectURL(await backup.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `giapha-web-truoc-khi-gop-${new Date().toLocaleString('sv-SE').slice(0, 16).replace(' ', '-').replace(':', 'h')}.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);

      setResult(await send(file, { action: 'apply', choices: JSON.stringify(choices) }));
      setPreview(null);
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gộp thất bại');
    } finally {
      setBusy(false);
    }
  };

  const conflicts = preview?.changes.filter((c) => c.conflict) ?? [];
  const clean = preview?.changes.filter((c) => !c.conflict) ?? [];
  const selectedCount = preview?.changes.filter((c) => choices[c.key] === 'offline').length ?? 0;

  const list = (title: string, items: PreviewChange[]) => items.length > 0 && (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title} ({items.length})</h3>
      <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
        {items.map((change) => (
          <ChangeItem
            key={change.key}
            change={change}
            choice={choices[change.key]}
            onChoose={(choice) => setChoices((prev) => ({ ...prev, [change.key]: choice }))}
          />
        ))}
      </ul>
    </div>
  );

  return (
    <CardFrame
      title="Gộp dữ liệu từ bản offline"
      description="Chỉ đưa lên những chỗ đã sửa offline. Dữ liệu khác trên web được giữ nguyên."
    >
      <input
        ref={inputRef}
        type="file"
        accept=".zip"
        className="sr-only"
        aria-label="File từ bản offline"
        disabled={busy}
        onChange={(e) => {
          const selected = e.target.files?.[0];
          if (selected) handleFile(selected);
          e.target.value = '';
        }}
      />
      <Button variant="outline" className="w-full" disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
        {busy ? 'Đang xử lý…' : 'Chọn file giapha-offline'}
      </Button>

      {preview && (
        <div className="space-y-4">
          {!preview.has_base && (
            <p className="flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle className="h-4 w-4 flex-shrink-0" />
              File này không có bản gốc để so, nên không biết bên nào sửa sau và không phát hiện được mục đã xóa.
              Hãy xem kỹ từng mục.
            </p>
          )}
          {preview.notices.map((notice) => (
            <p key={notice} className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>
          ))}
          {preview.changes.length === 0 && <p className="text-sm">Web đã có đủ mọi thay đổi trong file này.</p>}
          {list('Cần chọn', conflicts)}
          {list('Sẽ đưa lên web', clean)}
          {preview.changes.length > 0 && (
            <div className="flex gap-2">
              <Button className="flex-1" onClick={handleApply} disabled={busy || selectedCount === 0}>
                Gộp {selectedCount} mục vào web
              </Button>
              <Button variant="outline" onClick={() => setPreview(null)} disabled={busy}>Hủy</Button>
            </div>
          )}
        </div>
      )}

      {result && (
        <div className="space-y-2 rounded-lg border p-4 text-sm">
          <p className="flex items-center gap-2 font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4" /> Đã gộp {result.applied} mục vào web
          </p>
          {result.errors.length > 0 && (
            <div className="text-amber-900">
              <p className="font-medium">{result.errors.length} mục chưa gộp được:</p>
              <ul className="list-disc pl-5">{result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}
          <p>
            Bước cuối: bấm <strong>Xuất sao lưu</strong> ở trên, rồi nạp file đó vào bản offline để hai bên giống nhau.
          </p>
        </div>
      )}
    </CardFrame>
  );
}

export function SyncCard(props: SyncCardProps) {
  return isDesktop ? <OfflineCard {...props} /> : <WebCard />;
}
