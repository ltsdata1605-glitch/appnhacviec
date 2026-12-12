// Ghi chú bán hàng theo mã sản phẩm: cả kho cùng xem & bổ sung (điểm nhấn để tư vấn, khuyến mãi, tồn, trưng bày, câu khách hay hỏi).
// Một mã một ghi chú: productNotes/{kho}_{MÃ}. Bot LINE tra được bằng “sp <mã>”.
import { api } from './backend';
import { now } from './time';
import type { Actor } from './actions';

export interface ProductNote {
  id: string;
  storeCode: string;
  code: string;
  name: string;
  pitch: string; // điểm nhấn để tư vấn
  gift: string; // khuyến mãi / quà tặng
  stock: string; // tồn, hàng về
  display: string; // trưng bày
  faq: string; // khách hay hỏi
  pinned: boolean; // ghim lên đầu (đang đẩy bán)
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  updatedBy: string;
  updatedByName: string;
}

export const NOTE_LIMITS = { code: 30, name: 120, pitch: 1500, gift: 500, stock: 200, display: 300, faq: 1500 } as const;
export type NoteText = Pick<ProductNote, 'name' | 'pitch' | 'gift' | 'stock' | 'display' | 'faq'>;

/** Mã sản phẩm chuẩn: chữ in hoa, bỏ khoảng trắng và ký tự lạ (giống Bot LINE) */
export function productKey(s: string): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, NOTE_LIMITS.code);
}
export const noteId = (storeCode: string, code: string) => `${storeCode}_${productKey(code)}`;

export class NoteError extends Error {}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

/** Tìm theo mã, tên, nội dung (không dấu). Ghim lên trước, rồi mới sửa gần nhất. */
export function searchNotes(list: ProductNote[], q: string): ProductNote[] {
  const k = fold(q.trim());
  const hit = k ? list.filter((n) => fold(`${n.code} ${n.name} ${n.pitch} ${n.gift} ${n.faq}`).includes(k)) : list;
  return [...hit].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
}

export async function saveNote(storeCode: string, code: string, text: NoteText, pinned: boolean, by: Actor, existing: ProductNote | null): Promise<string> {
  const key = productKey(code);
  if (key.length < 3) throw new NoteError('Mã sản phẩm cần ít nhất 3 ký tự (chữ, số, - _ .)');
  const clean = Object.fromEntries(Object.entries(text).map(([k, v]) => [k, String(v || '').trim().slice(0, NOTE_LIMITS[k as keyof NoteText])])) as NoteText;
  if (!clean.name && !clean.pitch && !clean.gift && !clean.stock && !clean.display && !clean.faq) throw new NoteError('Nhập ít nhất một nội dung');
  const t = now();
  const id = noteId(storeCode, key);
  await api().set('productNotes', id, {
    storeCode,
    code: key,
    ...clean,
    pinned,
    createdAt: existing?.createdAt || t,
    createdBy: existing?.createdBy || by.uid,
    updatedAt: t,
    updatedBy: by.uid,
    updatedByName: by.name,
  });
  return id;
}

export const deleteNote = (id: string) => api().remove('productNotes', id);
