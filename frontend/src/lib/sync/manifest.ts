/** Đọc và kiểm tra file sao lưu .zip. Chỉ dùng phía máy chủ. */
import AdmZip from 'adm-zip';
import type { Tables } from './tables';

export interface Manifest {
  version: string;
  mode?: 'web' | 'desktop';
  exported_at?: string;
  tables: Tables;
  /** Chỉ có ở file từ bản offline: dữ liệu web lúc nạp vào máy. */
  base?: { exported_at: string; tables: Tables } | null;
}

export function readManifest(buffer: Buffer): Manifest {
  let manifest: Manifest;
  try {
    const entry = new AdmZip(buffer).getEntry('manifest.json');
    if (!entry) throw new Error();
    manifest = JSON.parse(entry.getData().toString('utf-8'));
  } catch {
    throw new Error('File không hợp lệ. Hãy chọn đúng file .zip do phần mềm xuất ra');
  }
  if (!manifest.version || !manifest.tables) throw new Error('File sao lưu không đúng định dạng');
  return manifest;
}
