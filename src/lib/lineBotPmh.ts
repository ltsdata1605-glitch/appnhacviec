// PMH / Coupon, Chat BOT từ khoá, Admin bot, lịch gửi, nhóm vai trò của Bot LINE (functions/src/lineBot/coupons.ts, extras.ts).
// Mọi thao tác ghi đi qua hàm máy chủ linePmhAdmin (quản lý / phó quản lý của kho).
import { api } from './backend';
import { cleanProduct } from './couponName';
import type { UserProfile } from './types';

export type CouponStatus = 'UNUSED' | 'SENT' | 'USED';
export interface LineCoupon {
  id: string;
  storeCode: string;
  code: string;
  type: string;
  productName: string;
  syntax?: string;
  status: CouponStatus;
  expiryDate?: string;
  orderId?: string;
  warehouse?: string;
  recipient?: string;
  /** LINE userId người nhận / uid app (khi LINE đã liên kết app) */
  recipientKey?: string;
  recipientUid?: string | null;
  cardIndex?: number;
  sentAt?: number;
  /** Đang giữ chờ người xin bấm "Nhận mã" trên LINE (quá 15 phút thì tự hoàn về kho) */
  holdUntil?: number;
  confirmed?: boolean;
  usedAt?: number;
  usedBy?: string;
  importBatchId?: string;
  createdAt?: number;
  updatedAt?: number;
}
export interface LineCouponReq {
  id: string;
  storeCode: string;
  product: string;
  orderId?: string;
  warehouse?: string;
  requesterName: string;
  status: 'pending' | 'approved' | 'rejected';
  code?: string;
  decidedByName?: string;
  createdAt: number;
}
export interface LineFiltered {
  id: string;
  storeCode: string;
  code: string;
  productName: string;
  category: string;
  recipient: string;
  orderId?: string | null;
  cardIndex?: number;
  status: 'UNUSED' | 'USED';
  byName: string;
  month: string;
  filteredAt: number;
  usedAt?: number;
  usedBy?: string;
}
export interface PmhConfig {
  autoApprove: boolean;
  approveCommand: string;
  syntaxTemplate: string;
  lowStock: number;
  autoRevokeMin: number;
  /** Cho lấy mã (tk, chạm sản phẩm, form) ngay trong nhóm; tắt (mặc định) thì chỉ chat riêng 1:1 với bot */
  groupClaim: boolean;
}
export const PMH_DEFAULTS: PmhConfig = { autoApprove: true, approveCommand: 'DUYỆT', syntaxTemplate: '', lowStock: 3, autoRevokeMin: 0, groupClaim: false };

export type BotAdminRole = 'full' | 'approve' | 'view';
export const ROLE_LABEL: Record<BotAdminRole, string> = { full: 'Toàn quyền', approve: 'Duyệt đơn', view: 'Chỉ xem' };
export interface LineBotAdmin {
  id: string;
  storeCode: string;
  lineUserId: string;
  name: string;
  role: BotAdminRole;
  note?: string;
  active: boolean;
  updatedAt?: number;
}
export interface LineKeyword {
  id: string;
  storeCode: string;
  keyword: string;
  matchType: 'EXACT' | 'CONTAINS';
  replyText: string;
  imageUrls?: string[];
  active: boolean;
  updatedAt?: number;
}
export type Repeat = 'DAILY' | 'WEEKDAYS' | 'CUSTOM' | 'ONCE';
export const REPEAT_LABEL: Record<Repeat, string> = { DAILY: 'Hằng ngày', WEEKDAYS: 'Thứ 2 – Thứ 6', CUSTOM: 'Chọn thứ', ONCE: 'Một lần' };
export interface LineSchedule {
  id: string;
  storeCode: string;
  name: string;
  time: string;
  repeat: Repeat;
  days?: number[];
  date?: string;
  targetAll: boolean;
  groupIds?: string[];
  text: string;
  active: boolean;
  lastRunAt?: number;
  lastResult?: string;
  lastOk?: boolean;
}
export interface LineTagGroup {
  id: string;
  storeCode: string;
  slug: string;
  name: string;
  members: Record<string, string>;
  updatedAt?: number;
}

// ───────── Loại mã (giống máy chủ, đủ để hiển thị) ─────────
const CAT_ORDER = ['Event', 'Giờ Vàng', 'Honor', 'Vivo', 'Samsung', 'Apple', 'Oppo', 'Xiaomi'];
export function categoryName(c: Pick<LineCoupon, 'type' | 'productName' | 'syntax'>): string {
  const t = (c.type || '').toLowerCase().trim();
  const pick = (s: string) => {
    if (s.includes('giờ vàng') || s.includes('gio vang') || s.includes('gvgs') || s.startsWith('gv')) return 'Giờ Vàng';
    if (s.includes('honor')) return 'Honor';
    if (s.includes('vivo')) return 'Vivo';
    if (s.includes('samsung') || s.includes('galaxy')) return 'Samsung';
    if (s.includes('apple') || s.includes('iphone') || s.includes('ipad')) return 'Apple';
    if (s.includes('oppo') || s.includes('reno')) return 'Oppo';
    if (s.includes('xiaomi') || s.includes('redmi')) return 'Xiaomi';
    return null;
  };
  if (t && !['event', 'pmh', 'khac', 'khác'].includes(t)) return pick(t) || (t.includes('event') ? 'Event' : c.type.trim());
  return pick([c.productName, c.syntax, c.type].filter(Boolean).join(' ').toLowerCase()) || 'Event';
}
export const catRank = (name: string) => {
  const i = CAT_ORDER.indexOf(name);
  return i < 0 ? 99 : i;
};
export function vnToday(now: number): string {
  const d = new Date(now + 7 * 3600000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
export const isExpired = (c: Pick<LineCoupon, 'expiryDate'>, now: number) => !!c.expiryDate && c.expiryDate < vnToday(now);
/** Chủ nhật của tuần chứa ngày `date` (tuần tính từ thứ 2; ngày đó là Chủ nhật thì chính nó) */
export function sundayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}
/** PMH Event và Giờ Vàng chạy theo tuần: không ghi hạn thì dùng đến hết Chủ nhật */
export const isWeeklyPmh = (c: Pick<LineCoupon, 'type' | 'productName' | 'syntax'>) => ['Event', 'Giờ Vàng'].includes(categoryName(c));
export const pmhLabel = (n?: number | null) => (n && n > 0 ? String(Math.floor(n)).padStart(4, '0') : '');
export const displayDate = (s?: string) => {
  const p = (s || '').split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s || '';
};

// ───────── Nạp mã: dán danh sách (chép từ Dashboard YCX: dạng bảng Excel hoặc "…: MÃ") ─────────
export interface ImportItem {
  code: string;
  type: string;
  productName: string;
  syntax: string;
  expiryDate?: string;
}
function cleanModel(tok: string): string {
  let s = tok.replace(/^[^\w]+|[^\w]+$/g, '').replace(/\([A-Za-z0-9]+\)$/, '');
  const stripped = s.replace(/^[A-Za-z]{1,3}-/, '');
  if (stripped.length >= 4) s = stripped;
  return s.replace(/-[A-Za-z]{1,2}$/, '');
}
/** Cú pháp ngắn của sản phẩm: mã model dài nhất (VD "SHD4607"), không có thì cả tên */
export function productSyntax(name: string): string {
  const clean = (name || '').trim();
  if (!clean) return '';
  const cands = clean
    .replace(/[()[\]{}]/g, ' ')
    .split(/[\s,]+/)
    .map(cleanModel)
    .filter((t) => !/^\d+(\.\d+)?[lmkgwc]$/i.test(t) && !/^\d+(cm|lit|w)$/i.test(t) && /[A-Za-z]/.test(t) && /\d/.test(t) && t.length >= 4 && t.length <= 25);
  return cands.sort((a, b) => b.length - a.length)[0] || clean;
}
function guessType(def: string, product: string): string {
  if (def !== 'Event' && def !== 'PMH') return def;
  const p = product.toLowerCase();
  if (p.includes('vivo')) return 'Vivo';
  if (p.includes('honor')) return 'Honor';
  if (p.includes('samsung') || p.includes('galaxy')) return 'Samsung';
  if (p.includes('apple') || p.includes('iphone') || p.includes('ipad')) return 'Apple';
  if (p.includes('oppo') || p.includes('reno')) return 'Oppo';
  if (p.includes('xiaomi') || p.includes('redmi')) return 'Xiaomi';
  return def;
}
const dmy = (s: string) => {
  const m = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? s.trim() : undefined;
};
/**
 * Đọc danh sách mã dán vào:
 *  - Bảng (dán từ Excel, cách nhau bằng Tab): Mã | Sản phẩm | Loại | Hạn dd/mm/yyyy | Cú pháp
 *  - Dòng chữ: "Phiếu … dùng cho sản phẩm Bếp ABC (hạn 31/12/2026): MÃ123" hoặc "MÃ123, …"
 * Hạn của từng mã: hạn người nạp chọn (defaultExpiry) → hạn ghi rõ trong dòng (cột Hạn, "hạn/đến 31/12/2026")
 * → Event / Giờ Vàng: hết Chủ nhật tuần này, kể cả tin phát từ tuần trước (tin ghi ngày của tuần sau thì Chủ nhật tuần đó)
 * → loại khác: ngày trong dòng.
 */
export function parseCouponList(text: string, defaultType = 'Event', defaultExpiry?: string, today = vnToday(Date.now())): { items: ImportItem[]; duplicates: string[] } {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const items: ImportItem[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const push = (code: string, rawProduct: string, type: string, expiry?: string, syntax?: string, lineDate?: string) => {
    const product = cleanProduct(rawProduct);
    const up = code.toUpperCase();
    if (seen.has(up)) {
      duplicates.push(up);
      return;
    }
    seen.add(up);
    const it = { code: up, productName: product, type: guessType(type || defaultType, product), syntax: syntax || productSyntax(product) || product };
    items.push({ ...it, expiryDate: defaultExpiry || expiry || (isWeeklyPmh(it) ? sundayOf(lineDate && lineDate > today ? lineDate : today) : lineDate) });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || /^(?:[-━═=_*~]{3,}|\[.+\])$/.test(line)) continue;
    if (line.includes('\t')) {
      const p = line.split('\t').map((x) => x.trim());
      const first = p[0] || '';
      if (/^(mã|ma|code|tiêu đề)/i.test(first)) continue; // dòng tiêu đề
      if (/^[A-Za-z0-9_-]{3,40}$/.test(first)) {
        push(first, p[1] || '', p[2] || defaultType, p[3] ? dmy(p[3]) : undefined, p[4] || '');
        continue;
      }
    }
    const expiry = dmy(line.match(/(?:hạn|hsd|đến|tới|hết)[^\d:]{0,20}(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i)?.[1] || '');
    const lineDate = dmy(line.match(/(?:ngày\s+)?\d{1,2}[/-]\d{1,2}[/-]\d{4}/i)?.[0] || '');
    const product = line.match(/(?:dùng cho|cho sp|cho sản phẩm|sản phẩm)\s+([^:\r\n]+?)(?::|$)/i)?.[1]?.trim() || '';
    let code = '';
    const colon = line.lastIndexOf(':');
    if (colon !== -1) {
      const after = line.slice(colon + 1).trim();
      if (after) code = after.match(/^([A-Za-z0-9_-]{4,40})/)?.[1] || '';
      else if (lines[i + 1] && !lines[i + 1].includes(':')) {
        code = lines[i + 1].match(/^([A-Za-z0-9_-]{4,40})/)?.[1] || '';
        if (code) i++;
      }
    }
    if (!code) {
      const first = line.split(/[,\t|]/)[0].trim();
      if (/^[A-Za-z0-9_-]{3,40}$/.test(first)) code = first;
    }
    if (code.length >= 3) push(code, product, defaultType, expiry, undefined, lineDate);
  }
  return { items, duplicates };
}

/** Tìm theo mã PMH: gõ một phần mã, hoặc dán nhiều mã / cả tin phát mã. Mã khớp hoàn toàn lên đầu. */
export function findByCode<T extends Pick<LineCoupon, 'code'>>(list: T[], query: string): T[] {
  const q = query.trim().toUpperCase();
  if (q.length < 2) return [];
  const words = new Set(q.split(/[^A-Z0-9_-]+/).filter((w) => w.length >= 3));
  const exact = list.filter((c) => words.has(c.code.toUpperCase()));
  return [...exact, ...list.filter((c) => !words.has(c.code.toUpperCase()) && c.code.toUpperCase().includes(q))];
}

// ───────── Gọi máy chủ ─────────
export const call = <T = { ok: boolean }>(storeCode: string, op: string, data: Record<string, unknown> = {}) => api().call<T>('linePmhAdmin', { storeCode, op, ...data });
export const importCoupons = (sc: string, items: ImportItem[]) => call<{ ok: boolean; added: number; skipped: number }>(sc, 'couponsImport', { items });
export const updateCoupons = (sc: string, ids: string[], patch: Partial<Pick<LineCoupon, 'type' | 'productName' | 'syntax' | 'expiryDate' | 'status'>>) => call<{ ok: boolean; count?: number }>(sc, 'couponsUpdate', { ids, patch });
export const deleteCoupons = (sc: string, ids: string[]) => call(sc, 'couponsDelete', { ids });
export const decideCouponReqs = (sc: string, ids: string[], decision: 'ok' | 'no') => call<{ ok: boolean; approved?: string[] }>(sc, 'couponReqDecide', { ids, decision });
export const deleteFiltered = (sc: string, ids: string[]) => call(sc, 'filteredDelete', { ids });
export const savePmhConfig = (sc: string, config: Partial<PmhConfig>) => call(sc, 'configSave', { config });
export const saveBotAdmin = (sc: string, a: Pick<LineBotAdmin, 'lineUserId' | 'name' | 'role' | 'active'> & { note?: string }) => call(sc, 'adminSave', a);
export const deleteBotAdmin = (sc: string, lineUserId: string) => call(sc, 'adminDelete', { lineUserId });
export const saveKeyword = (sc: string, k: Partial<LineKeyword>) => call<{ ok: boolean; id: string }>(sc, 'keywordSave', k as Record<string, unknown>);
export const deleteKeyword = (sc: string, id: string) => call(sc, 'keywordDelete', { id });
export const saveSchedule = (sc: string, s: Partial<LineSchedule>) => call<{ ok: boolean; id: string }>(sc, 'scheduleSave', s as Record<string, unknown>);
export const deleteSchedule = (sc: string, id: string) => call(sc, 'scheduleDelete', { id });
export const deleteTagGroup = (sc: string, slug: string) => call(sc, 'tagGroupDelete', { slug });
export const uploadLineImage = (sc: string, blob: Blob) => api().upload(`lineMedia/${sc}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`, blob, 'image/jpeg');

/**
 * Người nhận mã → Nhân viên AIO trong app. Ưu tiên User lấy từ tên LINE "Mã kho_Tên_User" hoặc "Mã kho-Tên-User"
 * (vd 910_DUY_140138, 910-DUY-140138, CTH_910_SƠN_21707: phần sau dấu _ hoặc - cuối) khớp User nội bộ trong hồ sơ app;
 * không đọc được User thì dùng tài khoản LINE đã liên kết.
 */
export function couponStaff(members: UserProfile[], lineMembers: { lineUserId: string; uid?: string | null }[]): (c: LineCoupon) => UserProfile | undefined {
  const norm = (v: string) => {
    const x = v.normalize('NFC').trim().toLowerCase();
    return /^\d+$/.test(x) ? x.replace(/^0+(?=\d)/, '') : x;
  };
  const byCode = new Map(members.filter((m) => m.userCode?.trim()).map((m) => [norm(m.userCode as string), m]));
  const byUid = new Map(members.map((m) => [m.uid || m.id, m]));
  const linked = new Map(lineMembers.filter((m) => m.uid).map((m) => [m.lineUserId, m.uid as string]));
  const codeOf = (name?: string) => {
    const parts = (name || '').split(/[-_‐–—]/).map((x) => x.trim()).filter(Boolean);
    return parts.length >= 2 ? norm(parts[parts.length - 1]) : '';
  };
  return (c) => {
    let u: UserProfile | undefined;
    for (const name of [c.recipient, c.usedBy]) {
      const code = codeOf(name);
      if (code && (u = byCode.get(code))) break;
    }
    if (!u) {
      const uid = c.recipientUid || (c.recipientKey ? linked.get(c.recipientKey) : undefined);
      u = uid ? byUid.get(uid) : undefined;
    }
    return u?.role === 'staff' ? u : undefined;
  };
}
