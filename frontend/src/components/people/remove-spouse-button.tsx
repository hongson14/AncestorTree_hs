/**
 * Nút gỡ một vợ/chồng nhập nhầm khỏi mục "Quan hệ gia đình".
 * Chỉ gỡ quan hệ, không xóa hồ sơ của ai. Nếu gia đình này đã có con thì
 * phải chọn chuyển các con sang đâu, để không ai bị mất chỗ trên cây.
 */
'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/lib/supabase';
import type { PersonRelations } from '@/types';

type FamilyEntry = PersonRelations['ownFamilies'][0];

const KEEP_UNKNOWN = 'unknown';

async function removeSpouse(familyId: string, spouseColumn: 'father_id' | 'mother_id', target: string) {
  const { data: links, error } = await supabase
    .from('children').select('person_id').eq('family_id', familyId);
  if (error) throw error;

  if (links && links.length > 0) {
    if (!target) throw new Error('Gia đình này có con, hãy chọn nơi chuyển các con');
    if (target === KEEP_UNKNOWN) {
      const { error: clearError } = await supabase
        .from('families').update({ [spouseColumn]: null }).eq('id', familyId);
      if (clearError) throw clearError;
      return;
    }
    const { data: already, error: alreadyError } = await supabase
      .from('children').select('person_id').eq('family_id', target);
    if (alreadyError) throw alreadyError;
    const inTarget = new Set((already ?? []).map((row) => row.person_id));
    for (const { person_id } of links) {
      if (inTarget.has(person_id)) continue;
      const { data: moved, error: moveError } = await supabase
        .from('children').update({ family_id: target })
        .eq('family_id', familyId).eq('person_id', person_id)
        .select('person_id');
      if (moveError) throw moveError;
      // Xóa gia đình sẽ xóa luôn liên kết con còn sót, nên dừng nếu chưa chuyển được.
      if (!moved?.length) throw new Error('Không chuyển được các con, chưa gỡ gì');
    }
  }

  const { error: deleteError } = await supabase.from('families').delete().eq('id', familyId);
  if (deleteError) throw deleteError;
}

interface RemoveSpouseButtonProps {
  entry: FamilyEntry;
  otherFamilies: FamilyEntry[];
  personGender: 1 | 2;
  onDone: () => void;
}

export function RemoveSpouseButton({ entry, otherFamilies, personGender, onDone }: RemoveSpouseButtonProps) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const label = personGender === 1 ? 'vợ' : 'chồng';
  const spouseName = entry.spouse?.display_name ?? 'Chưa rõ';
  const childCount = entry.children.length;

  const options = [
    ...otherFamilies.map((other) => ({
      value: other.family.id,
      text: `Chuyển sang gia đình với ${other.spouse?.display_name ?? `${label} chưa rõ tên`}`,
    })),
    ...(entry.spouse ? [{ value: KEEP_UNKNOWN, text: `Giữ nguyên các con, ghi ${label} là "Chưa rõ"` }] : []),
  ];

  // Dòng "Chưa rõ" có con mà không còn gia đình khác thì không có gì để gỡ.
  if (childCount > 0 && options.length === 0) return null;

  const handleConfirm = async () => {
    setIsSaving(true);
    try {
      await removeSpouse(entry.family.id, personGender === 1 ? 'mother_id' : 'father_id', target);
      toast.success(`Đã gỡ ${label}`);
      setOpen(false);
      await queryClient.invalidateQueries();
      onDone();
    } catch (err) {
      toast.error((err as { message?: string })?.message || 'Lỗi khi gỡ');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-2 text-xs text-destructive hover:text-destructive"
        onClick={() => { setTarget(''); setOpen(true); }}
      >
        <UserMinus className="mr-1 h-3 w-3" />
        Gỡ {label}
      </Button>

      <Dialog open={open} onOpenChange={(value) => !isSaving && setOpen(value)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Gỡ {label}: {spouseName}</DialogTitle>
            <DialogDescription>
              Chỉ gỡ quan hệ vợ chồng. Hồ sơ của mọi người vẫn còn trong mục Thành viên.
            </DialogDescription>
          </DialogHeader>

          {childCount > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">
                Gia đình này có {childCount} con. Các con sẽ:
              </legend>
              {options.map((option) => (
                <label key={option.value} className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
                  <input
                    type="radio"
                    name="remove-spouse-target"
                    className="mt-0.5"
                    checked={target === option.value}
                    onChange={() => setTarget(option.value)}
                  />
                  {option.text}
                </label>
              ))}
            </fieldset>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={isSaving}>Hủy</Button>
            <Button
              variant="destructive"
              onClick={handleConfirm}
              disabled={isSaving || (childCount > 0 && !target)}
            >
              {isSaving ? 'Đang gỡ...' : `Gỡ ${label}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
