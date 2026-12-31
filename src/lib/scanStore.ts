// File mã quét / mã tạo (QR / Barcode) của TỪNG TÀI KHOẢN: lưu trên Firestore, collection scanLists, mỗi file một tài liệu.
// Trong app chỉ chủ tài khoản đọc / ghi được (luật Firestore kiểm tra trường uid). Mỗi lần lưu, file được gắn mã kho đang
// làm việc (storeCode) để máy Tools của kho xem được ở mục Danh sách, kèm tên người lưu (hàm toolsApi /files, /file).
// File lưu trước khi có tính năng này chưa có storeCode nên chưa sang Tools, sửa file một lần là được gắn.
// Khi mở danh sách, app đọc theo thời gian thực; thay đổi hiện ngay trên máy và được ghi lên máy chủ.
// Quét trùng một mã thì tự cộng thêm (mặc định +1). Mỗi thao tác trả về Promise; ghi lỗi thì hoàn lại trạng thái cũ.
import { trackUsage } from './usage';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './backend';

export interface ScanItem {
  id: string;
  code: string;
  qty: number;
  /** Lần quét / nhập gần nhất (epoch ms) */
  at: number;
}

/** scan: quét hoặc nhập vào danh sách; gen: lưu từ màn Tạo mã QR / Barcode */
export type ScanSource = 'scan' | 'gen';

export interface ScanList {
  id: string;
  name: string;
  source: ScanSource;
  /** Bật: sau mỗi lần quét hiện ô nhập số lượng và nút +/- trên từng dòng */
  qtyMode: boolean;
  items: ScanItem[];
  createdAt: number;
  updatedAt: number;
}

export const SCAN_LIMITS = {
  lists: 100,
  items: 2000,
  /** Bằng độ dài tối đa của mã QR tạo được (QR_MAX) */
  codeLen: 300,
  nameLen: 80,
  qty: 99999,
} as const;

export class ScanError extends Error {}

const COL = 'scanLists';

const uid6 = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clampQty = (n: number) => Math.min(SCAN_LIMITS.qty, Math.max(1, Math.floor(Number.isFinite(n) ? n : 1)));

/** Mã quét: bỏ khoảng trắng, xuống dòng đầu/cuối; không đổi hoa thường (mã có thể phân biệt hoa/thường) */
export function normalizeCode(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

// ---------- Trạng thái trên máy ----------
interface State {
  lists: ScanList[];
  /** Đã nhận dữ liệu lần đầu từ máy chủ */
  ready: boolean;
}

let state: State = { lists: [], ready: false };
let owner: string | null = null;
/** Kho đang làm việc: gắn vào file khi lưu để máy Tools của kho đó xem được */
let store: string | null = null;
let stopWatch: (() => void) | null = null;
const subs = new Set<() => void>();

const setState = (next: State) => {
  state = next;
  subs.forEach((f) => f());
};

function fromDoc(d: Record<string, unknown> & { id: string }): ScanList {
  const items = Array.isArray(d.items) ? (d.items as ScanItem[]) : [];
  return {
    id: String(d.id),
    name: String(d.name || 'Danh sách'),
    source: d.source === 'gen' ? 'gen' : 'scan',
    qtyMode: !!d.qtyMode,
    items: items
      .filter((it) => it && typeof it.id === 'string' && typeof it.code === 'string')
      .map((it) => ({ id: it.id, code: it.code, qty: clampQty(Number(it.qty)), at: Number(it.at) || 0 })),
    createdAt: Number(d.createdAt) || 0,
    updatedAt: Number(d.updatedAt) || 0,
  };
}

const toDoc = (l: ScanList) => ({
  uid: owner,
  ...(store ? { storeCode: store } : {}),
  name: l.name,
  source: l.source,
  qtyMode: l.qtyMode,
  items: l.items,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
});

/** Bắt đầu đọc danh sách của tài khoản này (gọi một lần cho mỗi tài khoản, lặp lại không tốn gì) */
export function startScanStore(uid: string) {
  if (owner === uid && stopWatch) return;
  stopWatch?.();
  owner = uid;
  setState({ lists: [], ready: false });
  stopWatch = api().watch<Record<string, unknown> & { id: string }>(
    COL,
    [['uid', '==', uid]],
    (docs) => {
      if (owner !== uid) return;
      const lists = docs.map(fromDoc).sort((a, b) => b.updatedAt - a.updatedAt);
      setState({ lists, ready: true });
    },
    () => {
      if (owner === uid) setState({ ...state, ready: true });
    },
  );
}

/** Ghi một danh sách lên máy chủ. Lỗi thì hoàn lại trạng thái trước đó và báo cho người dùng. */
async function save(next: ScanList[], changed: ScanList | null, removedId?: string): Promise<void> {
  const prev = state.lists;
  setState({ ...state, lists: next });
  try {
    if (changed) await api().set(COL, changed.id, toDoc(changed));
    if (removedId) await api().remove(COL, removedId);
  } catch {
    setState({ ...state, lists: prev });
    throw new ScanError('Chưa lưu được lên máy chủ. Kiểm tra mạng rồi thử lại.');
  }
}

const touch = (l: ScanList, patch: Partial<ScanList>): ScanList => ({ ...l, ...patch, updatedAt: Date.now() });

function requireList(id: string): ScanList {
  const cur = state.lists.find((l) => l.id === id);
  if (!cur) throw new ScanError('Danh sách không còn tồn tại');
  return cur;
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
export const getScanList = (id: string) => state.lists.find((l) => l.id === id);
export const listTotals = (l: ScanList) => ({ codes: l.items.length, qty: l.items.reduce((a, it) => a + it.qty, 0) });

export interface ScanHit {
  list: ScanList;
  item: ScanItem;
}

/** Tìm đúng một mã trong mọi danh sách (không phân biệt hoa thường) */
export function findScanCode(raw: string): ScanHit[] {
  const code = normalizeCode(raw).toLowerCase();
  if (!code) return [];
  return state.lists.flatMap((list) => list.items.filter((it) => it.code.toLowerCase() === code).map((item) => ({ list, item })));
}

/** Tìm mã chứa chuỗi `q` trong mọi danh sách (không phân biệt hoa thường) */
export function searchScanCodes(q: string, limit = 60): ScanHit[] {
  const needle = normalizeCode(q).toLowerCase();
  if (!needle) return [];
  const out: ScanHit[] = [];
  for (const list of state.lists) {
    for (const item of list.items) {
      if (item.code.toLowerCase().includes(needle)) {
        out.push({ list, item });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** Danh sách của tài khoản đang đăng nhập. `ready` = đã nhận dữ liệu từ máy chủ. `storeCode`: kho nhận file trên máy Tools. */
export function useScanLists(uid: string | null | undefined, storeCode: string | null | undefined): State {
  useEffect(() => {
    store = storeCode || null;
    if (uid) startScanStore(uid);
  }, [uid, storeCode]);
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
}

// ---------- Danh sách ----------
export async function createScanList(name: string): Promise<ScanList> {
  if (!owner) throw new ScanError('Chưa đăng nhập');
  if (state.lists.length >= SCAN_LIMITS.lists) throw new ScanError(`Tối đa ${SCAN_LIMITS.lists} danh sách`);
  const now = Date.now();
  const l: ScanList = { id: api().newId(), name: checkName(name), source: 'scan', qtyMode: false, items: [], createdAt: now, updatedAt: now };
  await save([l, ...state.lists], l);
  return l;
}

/** Các dòng mã cho một file mới. Có mã dòng ngay để màn Tạo mã dùng chung với file sắp lưu. */
export const newScanItems = (rows: { code: string; qty: number }[]): ScanItem[] => {
  const now = Date.now();
  return rows.map((r) => ({ id: uid6(), code: r.code, qty: clampQty(r.qty), at: now }));
};

export const newScanListId = () => api().newId();

/** Lưu các mã vừa tạo thành một file. File hiện ngay trên máy; Promise xong khi máy chủ đã nhận. */
export async function saveGeneratedList(id: string, name: string, items: ScanItem[]): Promise<ScanList> {
  if (!owner) throw new ScanError('Chưa đăng nhập');
  if (state.lists.length >= SCAN_LIMITS.lists) throw new ScanError(`Đã đủ ${SCAN_LIMITS.lists} file, xoá bớt file cũ rồi tạo lại`);
  const now = Date.now();
  const l: ScanList = {
    id,
    name: checkName(name),
    source: 'gen',
    qtyMode: false,
    items: items.filter((it) => it.code.length <= SCAN_LIMITS.codeLen),
    createdAt: now,
    updatedAt: now,
  };
  await save([l, ...state.lists], l);
  trackUsage('qr_gen', l.items.length);
  return l;
}

export async function renameScanList(id: string, name: string) {
  const n = checkName(name);
  const cur = requireList(id);
  const next = touch(cur, { name: n });
  await save(state.lists.map((l) => (l.id === id ? next : l)), next);
}

export async function setScanQtyMode(id: string, on: boolean) {
  const next = touch(requireList(id), { qtyMode: on });
  await save(state.lists.map((l) => (l.id === id ? next : l)), next);
}

export async function deleteScanList(id: string) {
  await save(state.lists.filter((l) => l.id !== id), null, id);
}

export async function duplicateScanList(id: string): Promise<ScanList> {
  const src = requireList(id);
  if (state.lists.length >= SCAN_LIMITS.lists) throw new ScanError(`Tối đa ${SCAN_LIMITS.lists} danh sách`);
  const now = Date.now();
  const copy: ScanList = {
    ...src,
    id: api().newId(),
    name: checkName(`${src.name} (bản sao)`.slice(0, SCAN_LIMITS.nameLen)),
    items: src.items.map((it) => ({ ...it, id: uid6() })),
    createdAt: now,
    updatedAt: now,
  };
  await save([copy, ...state.lists], copy);
  return copy;
}

// ---------- Mã trong danh sách ----------
/**
 * Thêm mã vào danh sách. Mã đã có thì cộng thêm `qty` (mặc định 1), không tạo dòng mới.
 * `added` = true nếu là mã mới.
 */
export async function addScanCode(listId: string, raw: string, qty = 1): Promise<{ item: ScanItem; added: boolean }> {
  const code = checkCode(raw);
  const cur = requireList(listId);
  const now = Date.now();
  const hit = cur.items.find((it) => it.code === code);
  let item: ScanItem;
  let items: ScanItem[];
  if (hit) {
    item = { ...hit, qty: clampQty(hit.qty + qty), at: now };
    items = [item, ...cur.items.filter((it) => it.id !== hit.id)];
  } else {
    if (cur.items.length >= SCAN_LIMITS.items) throw new ScanError(`Mỗi danh sách tối đa ${SCAN_LIMITS.items} mã`);
    item = { id: uid6(), code, qty: clampQty(qty), at: now };
    items = [item, ...cur.items];
  }
  const next = touch(cur, { items });
  await save(state.lists.map((l) => (l.id === listId ? next : l)), next);
  if (!hit) trackUsage('qr_scan');
  return { item, added: !hit };
}

async function patchItems(listId: string, fn: (items: ScanItem[]) => ScanItem[]) {
  const next = touch(requireList(listId), {});
  next.items = fn(next.items);
  await save(state.lists.map((l) => (l.id === listId ? next : l)), next);
}

export async function setScanItemQty(listId: string, itemId: string, qty: number) {
  await patchItems(listId, (items) => items.map((it) => (it.id === itemId ? { ...it, qty: clampQty(qty) } : it)));
}

/** Sửa mã và/hoặc số lượng. Nếu mã mới trùng một dòng khác thì gộp: cộng số lượng, bỏ dòng trùng. */
export async function updateScanItem(listId: string, itemId: string, raw: string, qty: number) {
  const code = checkCode(raw);
  const q = clampQty(qty);
  await patchItems(listId, (items) => {
    const others = items.filter((it) => it.id !== itemId && it.code === code);
    const extra = others.reduce((a, it) => a + it.qty, 0);
    return items
      .filter((it) => !others.includes(it))
      .map((it) => (it.id === itemId ? { ...it, code, qty: clampQty(q + extra) } : it));
  });
}

export async function removeScanItem(listId: string, itemId: string) {
  await patchItems(listId, (items) => items.filter((it) => it.id !== itemId));
}
