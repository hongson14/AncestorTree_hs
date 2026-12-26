/**
 * Hiển thị cha mẹ của một người, kèm nút thêm và gỡ cho người có quyền sửa.
 */
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search, UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePersonRelations } from '@/hooks/use-families';
import { useCreatePerson, useSearchPeople } from '@/hooks/use-people';
import { removeParent, setParent, type ParentRole } from '@/lib/parents';
import type { Person } from '@/types';

const ROLES: Record<ParentRole, { label: string; gender: 1 | 2 }> = {
  father: { label: 'cha', gender: 1 },
  mother: { label: 'mẹ', gender: 2 },
};

function makeHandle(name: string) {
  const slug = name.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  return `${slug}-${Date.now()}`;
}

const messageOf = (err: unknown) => (err as { message?: string })?.message || 'Lỗi khi lưu';

interface ParentsSectionProps {
  person: Person;
  canEdit: boolean;
}

export function ParentsSection({ person, canEdit }: ParentsSectionProps) {
  const queryClient = useQueryClient();
  const { data: relations } = usePersonRelations(person.id);
  const createPerson = useCreatePerson();
  const [dialog, setDialog] = useState<{ action: 'add' | 'remove'; role: ParentRole } | null>(null);
  const [withSiblings, setWithSiblings] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [generation, setGeneration] = useState(1);
  const [isLiving, setIsLiving] = useState(true);
  const { data: results, isFetching } = useSearchPeople(query);

  if (!relations) return null;

  const parentFamily = relations.parentFamily;
  const siblings = parentFamily?.siblings ?? [];
  if (!parentFamily && !canEdit) {
    return <p className="text-sm text-muted-foreground">Chưa có thông tin cha/mẹ</p>;
  }

  const open = (action: 'add' | 'remove', role: ParentRole) => {
    setDialog({ action, role });
    setWithSiblings(false);
    setQuery('');
    setName('');
    setGeneration(Math.max(1, person.generation - 1));
    setIsLiving(person.is_living);
  };

  const save = async (task: () => Promise<void>, success: string) => {
    setIsSaving(true);
    try {
      await task();
      toast.success(success);
      setDialog(null);
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      // Kể cả khi lỗi giữa chừng cũng tải lại để thấy đúng dữ liệu hiện có.
      await queryClient.invalidateQueries();
      setIsSaving(false);
    }
  };

  const role = dialog ? ROLES[dialog.role] : null;
  const change = dialog && {
    personId: person.id,
    role: dialog.role,
    family: parentFamily?.family ?? null,
    siblingIds: withSiblings ? siblings.map((s) => s.id) : [],
  };

  const attach = (parent: Pick<Person, 'id' | 'generation' | 'display_name'>) => async () => {
    await setParent({ ...change!, parentId: parent.id });
    if (parent.generation + 1 !== person.generation) {
      toast.warning(
        `Kiểm tra lại số đời: ${parent.display_name} đời ${parent.generation}, ${person.display_name} đời ${person.generation}`,
        { duration: 10_000 },
      );
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !role) return;
    save(async () => {
      const parent = await createPerson.mutateAsync({
        handle: makeHandle(name),
        display_name: name.trim(),
        gender: role.gender,
        generation,
        is_living: isLiving,
        is_patrilineal: role.gender === 1,
        privacy_level: 0,
      });
      await attach(parent)();
    }, `Đã thêm ${role.label}`);
  };

  const current = dialog && parentFamily?.[dialog.role];
  const otherParent = dialog && parentFamily?.[dialog.role === 'father' ? 'mother' : 'father'];
  const candidates = (results ?? []).filter(
    (p) => p.id !== person.id && p.gender === role?.gender && !siblings.some((s) => s.id === p.id),
  );

  const siblingOption = siblings.length > 0 && role && (
    <label className="flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm">
      <input
        type="checkbox" className="mt-0.5" checked={withSiblings} disabled={isSaving}
        onChange={(e) => setWithSiblings(e.target.checked)}
      />
      <span>
        {dialog?.action === 'add' ? 'Thêm' : 'Gỡ'} cho cả {siblings.length} anh/chị/em:{' '}
        <span className="text-muted-foreground">{siblings.map((s) => s.display_name).join(', ')}</span>
      </span>
    </label>
  );

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(['father', 'mother'] as const).map((key) => {
        const parent = parentFamily?.[key];
        const { label } = ROLES[key];
        return (
          <div key={key}>
            <div className="mb-1 flex min-h-6 items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
              {canEdit && (parent ? (
                <Button
                  type="button" variant="ghost" size="sm"
                  className="h-6 px-2 text-xs text-destructive hover:text-destructive"
                  onClick={() => open('remove', key)}
                >
                  <UserMinus className="mr-1 h-3 w-3" />
                  Gỡ {label}
                </Button>
              ) : (
                <Button
                  type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs"
                  onClick={() => open('add', key)}
                >
                  <Plus className="mr-1 h-3 w-3" />
                  Thêm {label}
                </Button>
              ))}
            </div>
            {parent ? (
              <Link href={`/people/${parent.id}`} className="block rounded-md px-2 py-1 text-sm hover:bg-muted">
                {parent.display_name}
                <span className="text-xs text-muted-foreground"> (đời {parent.generation})</span>
                {!parent.is_living && <span className="text-xs text-muted-foreground"> †</span>}
              </Link>
            ) : (
              <p className="px-2 text-sm text-muted-foreground">Chưa rõ</p>
            )}
          </div>
        );
      })}

      <Dialog open={dialog !== null} onOpenChange={(value) => !value && !isSaving && setDialog(null)}>
        <DialogContent className="max-w-md">
          {dialog?.action === 'remove' && role && (
            <>
              <DialogHeader>
                <DialogTitle>Gỡ {role.label}: {current?.display_name}</DialogTitle>
                <DialogDescription>
                  Chỉ gỡ quan hệ, không xóa hồ sơ của ai.
                  {otherParent && ` ${otherParent.display_name} vẫn là ${dialog.role === 'father' ? 'mẹ' : 'cha'} của ${person.display_name}.`}
                </DialogDescription>
              </DialogHeader>
              {siblingOption}
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialog(null)} disabled={isSaving}>Hủy</Button>
                <Button
                  variant="destructive" disabled={isSaving}
                  onClick={() => save(() => removeParent(change!), `Đã gỡ ${role.label}`)}
                >
                  {isSaving ? 'Đang gỡ...' : `Gỡ ${role.label}`}
                </Button>
              </DialogFooter>
            </>
          )}

          {dialog?.action === 'add' && role && (
            <>
              <DialogHeader>
                <DialogTitle>Thêm {role.label} cho {person.display_name}</DialogTitle>
                <DialogDescription>
                  Nếu {role.label} đã có trong gia phả, hãy chọn người có sẵn để không bị nhập hai lần.
                </DialogDescription>
              </DialogHeader>
              {siblingOption}
              <Tabs defaultValue="existing">
                <TabsList className="w-full">
                  <TabsTrigger value="existing" className="flex-1">Chọn có sẵn</TabsTrigger>
                  <TabsTrigger value="new" className="flex-1">Tạo mới</TabsTrigger>
                </TabsList>
                <TabsContent value="existing" className="mt-4 space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      className="pl-9" placeholder="Tìm theo tên, ít nhất 2 ký tự" value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  {query.length >= 2 && !isFetching && candidates.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Không tìm thấy {role.gender === 1 ? 'người nam' : 'người nữ'} nào có tên này
                    </p>
                  )}
                  <div className="max-h-48 space-y-1 overflow-y-auto">
                    {candidates.map((p) => (
                      <button
                        key={p.id} type="button" disabled={isSaving}
                        onClick={() => save(attach(p), `Đã thêm ${role.label}`)}
                        className="w-full rounded-md px-3 py-2 text-left hover:bg-muted disabled:opacity-50"
                      >
                        <span className="block text-sm font-medium">{p.display_name}</span>
                        <span className="text-xs text-muted-foreground">
                          Đời {p.generation}{p.birth_year ? `, sinh ${p.birth_year}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </TabsContent>
                <TabsContent value="new" className="mt-4">
                  <form onSubmit={handleCreate} className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="parent-name">Tên *</Label>
                      <Input id="parent-name" value={name} onChange={(e) => setName(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="parent-generation">Đời</Label>
                      <Input
                        id="parent-generation" type="number" min={1} value={generation}
                        onChange={(e) => setGeneration(Number(e.target.value))}
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" checked={isLiving} onChange={(e) => setIsLiving(e.target.checked)} />
                      Còn sống
                    </label>
                    <Button type="submit" className="w-full" disabled={isSaving || !name.trim()}>
                      {isSaving ? 'Đang lưu...' : 'Lưu'}
                    </Button>
                  </form>
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
