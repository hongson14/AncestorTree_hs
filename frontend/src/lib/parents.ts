/**
 * Thêm, gỡ cha hoặc mẹ cho người đã có trong gia phả.
 * Quan hệ cha mẹ nằm ở bảng children (con thuộc gia đình nào), nên đổi cha mẹ
 * nghĩa là chuyển người con sang gia đình có đúng cặp cha mẹ mới.
 */
import { supabase } from '@/lib/supabase';
import type { Family } from '@/types';

export type ParentRole = 'father' | 'mother';

interface ParentPair { father_id: string | null; mother_id: string | null }

const pairOf = (family: Family | null): ParentPair => ({
  father_id: family?.father_id ?? null,
  mother_id: family?.mother_id ?? null,
});

async function findFamily({ father_id, mother_id }: ParentPair): Promise<string | null> {
  let query = supabase.from('families').select('id');
  query = father_id ? query.eq('father_id', father_id) : query.is('father_id', null);
  query = mother_id ? query.eq('mother_id', mother_id) : query.is('mother_id', null);
  const { data, error } = await query.limit(1);
  if (error) throw error;
  return data?.[0]?.id ?? null;
}

async function createFamily(pair: ParentPair): Promise<string> {
  const handle = `fam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const { data, error } = await supabase
    .from('families')
    .insert({ handle, sort_order: 0, ...pair })
    .select()
    .single();
  if (error) throw error;
  return data.id;
}

async function childRows(familyId: string) {
  const { data, error } = await supabase
    .from('children').select('person_id, sort_order').eq('family_id', familyId);
  if (error) throw error;
  return (data ?? []) as { person_id: string; sort_order: number }[];
}

/** Đọc theo từng nhóm 100 mã để địa chỉ truy vấn không quá dài. */
async function idsIn(table: string, select: string, column: string, ids: string[]): Promise<string[]> {
  const found: string[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from(table).select(select).in(column, ids.slice(i, i + 100));
    if (error) throw error;
    found.push(...((data ?? []) as unknown as Record<string, string>[]).map((row) => row[select]));
  }
  return found;
}

/** Cha/mẹ không được là con cháu của chính người đó, nếu không cây sẽ bị vòng. */
async function isDescendant(ancestorId: string, candidateId: string): Promise<boolean> {
  const seen = new Set([ancestorId]);
  let level = [ancestorId];
  while (level.length > 0) {
    const families = [
      ...await idsIn('families', 'id', 'father_id', level),
      ...await idsIn('families', 'id', 'mother_id', level),
    ];
    const children = await idsIn('children', 'person_id', 'family_id', families);
    level = [...new Set(children)].filter((id) => !seen.has(id));
    if (level.includes(candidateId)) return true;
    level.forEach((id) => seen.add(id));
  }
  return false;
}

async function moveChildren(fromId: string | null, toId: string | null, personIds: string[]) {
  const inTarget = toId ? await childRows(toId) : [];
  const present = new Set(inTarget.map((row) => row.person_id));
  let nextOrder = inTarget.reduce((max, row) => Math.max(max, row.sort_order), -1) + 1;

  for (const personId of personIds) {
    if (toId && !present.has(personId)) {
      const { error } = await supabase
        .from('children').insert({ family_id: toId, person_id: personId, sort_order: nextOrder });
      if (error) throw error;
      nextOrder += 1;
    }
    if (fromId) {
      const { error } = await supabase
        .from('children').delete().eq('family_id', fromId).eq('person_id', personId);
      if (error) throw error;
    }
  }
}

/** Gia đình không còn con và thiếu một bên cha mẹ chỉ là phần thừa, xóa cho gọn. */
async function removeIfEmpty(family: Family) {
  if (family.father_id && family.mother_id) return;
  if ((await childRows(family.id)).length > 0) return;
  const { error } = await supabase.from('families').delete().eq('id', family.id);
  if (error) throw error;
}

interface ParentChange {
  personId: string;
  role: ParentRole;
  /** Gia đình cha mẹ hiện tại, null nếu chưa có. */
  family: Family | null;
  /** Anh chị em cùng áp dụng thay đổi này. */
  siblingIds: string[];
}

export async function setParent({ personId, role, family, siblingIds, parentId }: ParentChange & { parentId: string }) {
  if (parentId === personId) throw new Error('Không thể chọn chính người này');
  for (const id of [personId, ...siblingIds]) {
    if (parentId === id || await isDescendant(id, parentId)) {
      throw new Error('Người được chọn là con cháu của người này, không thể làm cha/mẹ');
    }
  }

  const column = role === 'father' ? 'father_id' : 'mother_id';
  const pair = { ...pairOf(family), [column]: parentId };
  const personIds = [personId, ...siblingIds];
  const target = await findFamily(pair);

  if (family && !target) {
    const everyone = (await childRows(family.id)).every((row) => personIds.includes(row.person_id));
    if (everyone) {
      // Cả nhà cùng thêm cha/mẹ còn thiếu: điền thẳng vào gia đình đang có.
      const { data, error } = await supabase
        .from('families').update({ [column]: parentId }).eq('id', family.id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Không có quyền sửa gia đình này');
      return;
    }
  }

  await moveChildren(family?.id ?? null, target ?? await createFamily(pair), personIds);
  if (family) await removeIfEmpty(family);
}

export async function removeParent({ personId, role, family, siblingIds }: ParentChange) {
  if (!family) return;
  const pair = { ...pairOf(family), [role === 'father' ? 'father_id' : 'mother_id']: null };
  const target = pair.father_id || pair.mother_id
    ? (await findFamily(pair)) ?? await createFamily(pair)
    : null;
  await moveChildren(family.id, target, [personId, ...siblingIds]);
  await removeIfEmpty(family);
}
