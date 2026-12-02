// Lịch sử kiểm quỹ: lọc theo thừa / thiếu, tìm theo tên hoặc mã nhân viên, thống kê theo từng nhân viên từng ngày.
import { fmt } from './money';
import { matches } from './text';
import type { CashCount } from './types';

export type DiffFilter = 'all' | 'short' | 'over' | 'match';

export const DIFF_FILTERS: { key: DiffFilter; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'short', label: 'Thiếu' },
  { key: 'over', label: 'Thừa' },
  { key: 'match', label: 'Khớp' },
];

/** Lần kiểm có chênh lệch thuộc nhóm nào (chưa nhập Đang giữ thì chỉ nằm ở "Tất cả") */
export function diffKind(c: Pick<CashCount, 'diff'>): Exclude<DiffFilter, 'all'> | null {
  if (c.diff === null || c.diff === undefined) return null;
  return c.diff < 0 ? 'short' : c.diff > 0 ? 'over' : 'match';
}

export const passDiff = (c: Pick<CashCount, 'diff'>, f: DiffFilter) => f === 'all' || diffKind(c) === f;

/** Tìm theo tên hoặc mã nhân viên (user) của người kiểm */
export function searchCash(list: CashCount[], q: string, codeOf: (uid: string) => string | undefined): CashCount[] {
  if (!q.trim()) return list;
  return list.filter((c) => matches(`${c.createdByName} ${codeOf(c.createdBy) || ''}`, q));
}

export interface CashTotals {
  count: number;
  short: number; // tổng tiền thiếu (số dương)
  shortCount: number;
  over: number;
  overCount: number;
  match: number;
  unchecked: number; // chưa nhập Đang giữ
}

export function cashTotals(list: CashCount[]): CashTotals {
  const t: CashTotals = { count: list.length, short: 0, shortCount: 0, over: 0, overCount: 0, match: 0, unchecked: 0 };
  for (const c of list) {
    const k = diffKind(c);
    if (k === 'short') {
      t.short += -(c.diff as number);
      t.shortCount++;
    } else if (k === 'over') {
      t.over += c.diff as number;
      t.overCount++;
    } else if (k === 'match') t.match++;
    else t.unchecked++;
  }
  return t;
}

export interface StaffDay {
  date: string; // YYYY-MM-DD
  items: CashCount[]; // các lần kiểm trong ngày, mới trước
  diff: number; // chênh lệch cộng dồn trong ngày (âm = thiếu)
}

export interface StaffStats {
  uid: string;
  name: string;
  totals: CashTotals;
  net: number; // tổng chênh lệch (âm = thiếu)
  days: StaffDay[]; // ngày mới trước
}

/** Thống kê theo nhân viên: mỗi người từng ngày kiểm bao nhiêu tiền, thừa / thiếu bao nhiêu. Người thiếu nhiều lên đầu. */
export function statsByStaff(list: CashCount[]): StaffStats[] {
  const byUid = new Map<string, CashCount[]>();
  for (const c of list) byUid.set(c.createdBy, [...(byUid.get(c.createdBy) || []), c]);
  const out: StaffStats[] = [];
  for (const [uid, items] of byUid) {
    const sorted = [...items].sort((a, b) => b.createdAt - a.createdAt);
    const days = new Map<string, CashCount[]>();
    for (const c of sorted) days.set(c.date, [...(days.get(c.date) || []), c]);
    out.push({
      uid,
      name: sorted[0].createdByName,
      totals: cashTotals(items),
      net: items.reduce((a, c) => a + (c.diff || 0), 0),
      days: [...days.entries()].map(([date, xs]) => ({ date, items: xs, diff: xs.reduce((a, c) => a + (c.diff || 0), 0) })),
    });
  }
  return out.sort((a, b) => b.totals.short - a.totals.short || a.name.localeCompare(b.name, 'vi'));
}

const signed = (n: number) => (n === 0 ? '0' : n > 0 ? `+${fmt(n)}` : `−${fmt(-n)}`);

/** Bảng thống kê dạng chữ để gửi Zalo */
export function statsText(rangeLabel: string, staff: StaffStats[], totals: CashTotals, storeLabel: string): string {
  const lines = [
    `📊 THỐNG KÊ KIỂM QUỸ · ${storeLabel}`,
    `Thời gian: ${rangeLabel}`,
    `${totals.count} lần kiểm · Thiếu ${fmt(totals.short)} (${totals.shortCount} lần) · Thừa ${fmt(totals.over)} (${totals.overCount} lần) · Khớp ${totals.match} lần`,
  ];
  for (const s of staff) {
    lines.push('');
    lines.push(`• ${s.name}: ${s.totals.count} lần · Thiếu ${fmt(s.totals.short)} · Thừa ${fmt(s.totals.over)}`);
    for (const d of s.days)
      for (const c of d.items) {
        const shift = c.name.split(' · ')[0];
        lines.push(`   ${shift}: ${fmt(c.total)}${c.diff === null || c.diff === undefined ? '' : ` (${c.diff === 0 ? 'khớp' : signed(c.diff)})`}`);
      }
  }
  return lines.join('\n');
}
