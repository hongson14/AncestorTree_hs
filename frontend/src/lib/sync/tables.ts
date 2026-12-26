/**
 * Danh sách bảng và cột dùng chung cho sao lưu, khôi phục và gộp dữ liệu
 * giữa bản web (Supabase) và bản offline (SQLite).
 */
export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

/** Thứ tự thêm an toàn với khóa ngoại; khi xóa thì đi ngược lại. */
export const SYNC_TABLES = [
  'people', 'families', 'children', 'events', 'media', 'achievements',
  'fund_transactions', 'scholarships', 'clan_articles',
  'cau_duong_pools', 'cau_duong_assignments', 'clan_documents', 'clan_settings',
] as const;
export type SyncTable = (typeof SYNC_TABLES)[number];

export const TABLE_LABELS: Record<SyncTable, string> = {
  people: 'Thành viên',
  families: 'Gia đình',
  children: 'Con cái',
  events: 'Sự kiện',
  media: 'Hình ảnh',
  achievements: 'Vinh danh',
  fund_transactions: 'Giao dịch quỹ',
  scholarships: 'Học bổng',
  clan_articles: 'Hương ước',
  cau_duong_pools: 'Nhóm cầu đương',
  cau_duong_assignments: 'Lịch cầu đương',
  clan_documents: 'Tài liệu',
  clan_settings: 'Thông tin dòng họ',
};

/** Cột trỏ tới tài khoản đăng nhập: hai bản có tài khoản khác nhau nên không gộp. */
export const USER_COLUMNS = new Set([
  'created_by', 'approved_by', 'author_id', 'uploaded_by', 'updated_by', 'reviewed_by',
]);

/** Cột không đem ra so sánh. */
export const IGNORED_COLUMNS = new Set([
  ...USER_COLUMNS, 'id', 'created_at', 'updated_at', 'login_config',
]);

/** Các cột trỏ sang bảng khác, để không xóa nhầm thứ web đang dùng. */
export const REFERENCES: Array<{ table: SyncTable; column: string; target: SyncTable }> = [
  { table: 'families', column: 'father_id', target: 'people' },
  { table: 'families', column: 'mother_id', target: 'people' },
  { table: 'children', column: 'family_id', target: 'families' },
  { table: 'children', column: 'person_id', target: 'people' },
  { table: 'events', column: 'person_id', target: 'people' },
  { table: 'media', column: 'person_id', target: 'people' },
  { table: 'achievements', column: 'person_id', target: 'people' },
  { table: 'fund_transactions', column: 'donor_person_id', target: 'people' },
  { table: 'fund_transactions', column: 'recipient_id', target: 'people' },
  { table: 'scholarships', column: 'person_id', target: 'people' },
  { table: 'cau_duong_pools', column: 'ancestor_id', target: 'people' },
  { table: 'cau_duong_assignments', column: 'pool_id', target: 'cau_duong_pools' },
  { table: 'cau_duong_assignments', column: 'host_person_id', target: 'people' },
  { table: 'cau_duong_assignments', column: 'actual_host_person_id', target: 'people' },
  { table: 'clan_documents', column: 'person_id', target: 'people' },
];

const COLUMN_LABELS: Record<string, string> = {
  handle: 'Handle', display_name: 'Tên hiển thị', first_name: 'Tên', middle_name: 'Tên đệm',
  surname: 'Họ', pen_name: 'Tên tự', taboo_name: 'Tên húy', gender: 'Giới tính',
  generation: 'Đời', chi: 'Chi', birth_date: 'Ngày sinh', birth_year: 'Năm sinh',
  birth_place: 'Nơi sinh', death_date: 'Ngày mất', death_year: 'Năm mất',
  death_place: 'Nơi mất', death_lunar: 'Ngày giỗ (Âm)', is_living: 'Còn sống',
  is_patrilineal: 'Chính tộc', phone: 'Điện thoại', email: 'Email', address: 'Địa chỉ',
  hometown: 'Quê quán', occupation: 'Nghề nghiệp', biography: 'Tiểu sử', notes: 'Ghi chú',
  avatar_url: 'Ảnh đại diện', privacy_level: 'Quyền riêng tư', father_id: 'Chồng/Cha',
  mother_id: 'Vợ/Mẹ', person_id: 'Thành viên', family_id: 'Gia đình', sort_order: 'Thứ tự',
  marriage_date: 'Ngày cưới', title: 'Tiêu đề', content: 'Nội dung', description: 'Mô tả',
  category: 'Loại', amount: 'Số tiền', clan_name: 'Tên dòng họ (ngắn)',
  clan_full_name: 'Tên dòng họ (đầy đủ)', clan_origin: 'Quê gốc', clan_patriarch: 'Thủy tổ',
};
export const columnLabel = (column: string) => COLUMN_LABELS[column] ?? column;
