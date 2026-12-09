// Danh sách mã quét (QR / Barcode) lưu trên máy này (localStorage): tên, các mã, số lượng.
// Quét trùng một mã thì tự cộng thêm (mặc định +1). Mọi thao tác đều trả về danh sách mới, không sửa trực tiếp.
import { useSyncExternalStore } from 'react';

export interface ScanItem {
  id: string;
  code: string;
  qty: number;
  /** Lần quét / nhập gần nhất (epoch ms) */
  at: number;
}

export interface ScanList {
  id: string;
  name: string;
  /** Bật: sau mỗi lần quét hiện ô nhập số lượng và nút +/- trên từng dòng */
  qtyMode: boolean;
  items: ScanItem[];
  createdAt: number;
  updatedAt: number;
}

export const SCAN_LIMITS = {
  lists: 100,
  items: 2000,
  codeLen: 200,
  nameLen: 80,
  qty: 99999,
} as const;

export class ScanError extends Error {}

const KEY = 'scan.lists.v1';
const subs = new Set<() => void>();

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clampQty = (n: number) => Math.min(SCAN_LIMITS.qty, Math.max(1, Math.floor(Number.isFinite(n) ? n : 1)));

/** Mã quét: bỏ khoảng trắng, xuống dòng đầu/cuối; không đổi hoa thường (mã có thể phân biệt hoa/thường) */
export function normalizeCode(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

function parse(raw: string | null): ScanList[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v
      .filter((l) => l && typeof l.id === 'string' && Array.isArray(l.items))
      .map((l) => ({
        id: l.id,
        name: String(l.name || 'Danh sách'),
        qtyMode: !!l.qtyMode,
        items: l.items
          .filter((it: ScanItem) => it && typeof it.id === 'string' && typeof it.code === 'string')
          .map((it: ScanItem) => ({ id: it.id, code: it.code, qty: clampQty(Number(it.qty)), at: Number(it.at) || 0 })),
        createdAt: Number(l.createdAt) || 0,
        updatedAt: Number(l.updatedAt) || 0,
      }));
  } catch {
    return [];
  }
}

let lists: ScanList[] = (() => {
  try {
    return parse(localStorage.getItem(KEY));
  } catch {
    return [];
  }
})();

function commit(next: ScanList[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    throw new ScanError('Bộ nhớ máy đã đầy, hãy xuất Excel rồi xoá bớt danh sách.');
  }
  lists = next;
  subs.forEach((f) => f());
}

const touch = (l: ScanList, patch: Partial<ScanList>): ScanList => ({ ...l, ...patch, updatedAt: Date.now() });

function mapList(id: string, fn: (l: ScanList) => ScanList) {
  const cur = lists.find((l) => l.id === id);
  if (!cur) throw new ScanError('Danh sách không còn tồn tại');
  commit(lists.map((l) => (l.id === id ? fn(l) : l)));
}

function checkName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (!n) throw new ScanError('Tên danh sách không được để trống');
  if (n.length > SCAN_LIMITS.nameLen) throw new ScanError(`Tên tối đa ${SCAN_LIMITS.nameLen} ký tự`);
  return n;
}

function checkCode(raw: string): string {
  const c = normalizeCode(raw);
  if (!c) throw new ScanError('Mã trống');
  if (c.length > SCAN_LIMITS.codeLen) throw new ScanError(`Mã tối đa ${SCAN_LIMITS.codeLen} ký tự`);
  return c;
}

// ---------- Đọc ----------
export const getScanLists = () => lists;
export const getScanList = (id: string) => lists.find((l) => l.id === id);
export const listTotals = (l: ScanList) => ({ codes: l.items.length, qty: l.items.reduce((a, it) => a + it.qty, 0) });

/** Danh sách và số liệu tự cập nhật khi có thay đổi */
export function useScanLists(): ScanList[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => lists,
  );
}

// ---------- Danh sách ----------
export function createScanList(name: string): ScanList {
  if (lists.length >= SCAN_LIMITS.lists) throw new ScanError(`Tối đa ${SCAN_LIMITS.lists} danh sách`);
  const now = Date.now();
  const l: ScanList = { id: uid(), name: checkName(name), qtyMode: false, items: [], createdAt: now, updatedAt: now };
  commit([l, ...lists]);
  return l;
}

export function renameScanList(id: string, name: string) {
  const n = checkName(name);
  mapList(id, (l) => touch(l, { name: n }));
}

export function setScanQtyMode(id: string, on: boolean) {
  mapList(id, (l) => touch(l, { qtyMode: on }));
}

export function deleteScanList(id: string) {
  commit(lists.filter((l) => l.id !== id));
}

export function duplicateScanList(id: string): ScanList {
  const src = getScanList(id);
  if (!src) throw new ScanError('Danh sách không còn tồn tại');
  if (lists.length >= SCAN_LIMITS.lists) throw new ScanError(`Tối đa ${SCAN_LIMITS.lists} danh sách`);
  const now = Date.now();
  const copy: ScanList = {
    ...src,
    id: uid(),
    name: checkName(`${src.name} (bản sao)`.slice(0, SCAN_LIMITS.nameLen)),
    items: src.items.map((it) => ({ ...it, id: uid() })),
    createdAt: now,
    updatedAt: now,
  };
  commit([copy, ...lists]);
  return copy;
}

// ---------- Mã trong danh sách ----------
/**
 * Thêm mã vào danh sách. Mã đã có thì cộng thêm `qty` (mặc định 1), không tạo dòng mới.
 * Trả về dòng vừa thêm / vừa cộng, và `added` = true nếu là mã mới.
 */
export function addScanCode(listId: string, raw: string, qty = 1): { item: ScanItem; added: boolean } {
  const code = checkCode(raw);
  const cur = getScanList(listId);
  if (!cur) throw new ScanError('Danh sách không còn tồn tại');
  const now = Date.now();
  const hit = cur.items.find((it) => it.code === code);
  if (hit) {
    const item = { ...hit, qty: clampQty(hit.qty + qty), at: now };
    mapList(listId, (l) => touch(l, { items: [item, ...l.items.filter((it) => it.id !== hit.id)] }));
    return { item, added: false };
  }
  if (cur.items.length >= SCAN_LIMITS.items) throw new ScanError(`Mỗi danh sách tối đa ${SCAN_LIMITS.items} mã`);
  const item: ScanItem = { id: uid(), code, qty: clampQty(qty), at: now };
  mapList(listId, (l) => touch(l, { items: [item, ...l.items] }));
  return { item, added: true };
}

export function setScanItemQty(listId: string, itemId: string, qty: number) {
  mapList(listId, (l) => touch(l, { items: l.items.map((it) => (it.id === itemId ? { ...it, qty: clampQty(qty) } : it)) }));
}

export function bumpScanItem(listId: string, itemId: string, delta: number) {
  const it = getScanList(listId)?.items.find((x) => x.id === itemId);
  if (it) setScanItemQty(listId, itemId, it.qty + delta);
}

/** Sửa mã và/hoặc số lượng. Nếu mã mới trùng một dòng khác thì gộp: cộng số lượng, bỏ dòng trùng. */
export function updateScanItem(listId: string, itemId: string, raw: string, qty: number) {
  const code = checkCode(raw);
  const q = clampQty(qty);
  mapList(listId, (l) => {
    const others = l.items.filter((it) => it.id !== itemId && it.code === code);
    const extra = others.reduce((a, it) => a + it.qty, 0);
    const items = l.items
      .filter((it) => !others.includes(it))
      .map((it) => (it.id === itemId ? { ...it, code, qty: clampQty(q + extra) } : it));
    return touch(l, { items });
  });
}

export function removeScanItem(listId: string, itemId: string) {
  mapList(listId, (l) => touch(l, { items: l.items.filter((it) => it.id !== itemId) }));
}
