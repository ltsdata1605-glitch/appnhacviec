// Thống kê PMH lấy từ admintnb.com: đã dùng, lấy sai, phiếu chưa sử dụng và file Excel gửi admin (docs/BOT-LINE.md).
import { buildXlsx } from './xlsx';
import { dmy, vnDate, vnTime } from './time';
import type { PmhWebReq } from './pmhWeb';

/** Một lần huỷ phiếu đã lấy (khớp WebReturn ở functions/src/lineBot/pmhWeb.ts) */
export interface PmhWebReturn {
  id: string;
  storeCode: string;
  code: string;
  group: string;
  name: string;
  expiry: string;
  expiresAt: number | null;
  reused?: boolean;
  /** unused = đang chờ đơn khác; used = đã đưa cho đơn khác; returned = đã gửi admin hoàn */
  status: 'unused' | 'used' | 'returned';
  orderId: string;
  siteOrderId: string;
  requesterUid: string;
  requesterName: string;
  takenAt: number;
  cancelledAt: number;
  cancelledByName: string;
  usedOrderId?: string;
  usedByName?: string;
  usedAt?: number;
  returnedAt?: number;
  returnedByName?: string;
}

/** "PMH 1.500.000Đ Mua Xiaomi 18 Pro 5G" → "1,5 triệu · Xiaomi 18 Pro 5G" (khớp shortLabel ở máy chủ) */
export function typeLabel(name: string): string {
  const m = name.normalize('NFC').match(/^PMH\s+(\d{1,3}(?:\.\d{3})+)\s*đ\s+(?:mua\s+)?(.+)$/i);
  if (!m) return name;
  const n = Number(m[1].replace(/\./g, ''));
  return `${n >= 1e6 ? `${String(n / 1e6).replace('.', ',')} triệu` : `${n / 1000}K`} · ${m[2]}`;
}

export interface TypeRow {
  key: string;
  group: string;
  name: string;
  used: number;
  wrong: number;
  /** Phiếu chưa sử dụng lúc này */
  left: number;
}
export interface StaffRow {
  uid: string;
  name: string;
  used: PmhWebReq[];
  wrong: PmhWebReturn[];
  types: TypeRow[];
}
const byUse = (a: TypeRow, b: TypeRow) => b.used - a.used || b.wrong - a.wrong || b.left - a.left || a.name.localeCompare(b.name, 'vi');

/** used: yêu cầu đã có mã và không huỷ; wrong: các lần huỷ; unused: phiếu đang chưa sử dụng */
export function typeStats(used: PmhWebReq[], wrong: PmhWebReturn[], unused: PmhWebReturn[] = []): TypeRow[] {
  const m = new Map<string, TypeRow>();
  const add = (x: { group: string; name: string }, field: 'used' | 'wrong' | 'left') => {
    const key = `${x.group}|${x.name}`;
    let r = m.get(key);
    if (!r) m.set(key, (r = { key, group: x.group, name: x.name, used: 0, wrong: 0, left: 0 }));
    r[field]++;
  };
  used.forEach((x) => add(x, 'used'));
  wrong.forEach((x) => add(x, 'wrong'));
  unused.forEach((x) => add(x, 'left'));
  return [...m.values()].sort(byUse);
}

/** Lấy sai tính cho người đã chọn sai loại, không tính cho người bấm huỷ */
export function staffStats(used: PmhWebReq[], wrong: PmhWebReturn[]): StaffRow[] {
  const m = new Map<string, StaffRow>();
  const of = (x: { requesterUid?: string; requesterName: string }) => {
    const uid = x.requesterUid || x.requesterName;
    let r = m.get(uid);
    if (!r) m.set(uid, (r = { uid, name: x.requesterName || 'Nhân viên', used: [], wrong: [], types: [] }));
    return r;
  };
  used.forEach((x) => of(x).used.push(x));
  wrong.forEach((x) => of(x).wrong.push(x));
  return [...m.values()]
    .map((r) => ({ ...r, types: typeStats(r.used, r.wrong) }))
    .sort((a, b) => b.used.length - a.used.length || b.wrong.length - a.wrong.length || a.name.localeCompare(b.name, 'vi'));
}

export const isPast = (r: Pick<PmhWebReturn, 'expiresAt'>, now: number) => !!r.expiresAt && r.expiresAt < now;
const at = (t: number) => `${vnTime(t)} ${dmy(vnDate(t))}`;

/** Excel danh sách PMH chưa sử dụng để admin hoàn về kho. Cột MĐH là đơn đứng tên phiếu trên admintnb.com. */
export function unusedWorkbook(rows: PmhWebReturn[], storeCode: string, now: number): { bytes: Uint8Array; fileName: string } {
  const head = ['STT', 'Mã kho', 'Nhóm', 'Loại PMH', 'Mã PMH', 'Hạn dùng', 'MĐH đã lấy phiếu', 'Nhân viên lấy', 'Lấy lúc', 'Người huỷ', 'Huỷ lúc', 'Ghi chú'];
  const note = (r: PmhWebReturn) =>
    [isPast(r, now) ? 'Hết hạn' : '', r.reused ? 'Trang báo mã cấp từ trước, kiểm tra lại loại' : '', r.siteOrderId !== r.orderId ? `Huỷ lần sau ở đơn ${r.orderId}` : ''].filter(Boolean).join('. ');
  return {
    bytes: buildXlsx([
      {
        name: 'PMH chưa sử dụng',
        header: true,
        rows: [
          head,
          ...rows.map((r, i) => [String(i + 1), storeCode, r.group, r.name, r.code, r.expiresAt ? dmy(vnDate(r.expiresAt)) : r.expiry, r.siteOrderId, r.requesterName, at(r.takenAt), r.cancelledByName, at(r.cancelledAt), note(r)]),
        ],
        widths: [6, 9, 22, 42, 20, 13, 23, 22, 18, 22, 18, 30],
        numberCols: [0],
      },
    ]),
    fileName: `PMH-chua-su-dung-${storeCode}-${vnDate(now)}.xlsx`,
  };
}
