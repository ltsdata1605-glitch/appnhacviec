// Kỳ thống kê: ngày, tuần (Thứ Hai – Chủ nhật), tháng, năm.
import { addDays, dm, dmy, monthRange, weekRange, weekdayName } from './time';

export type Period = 'day' | 'week' | 'month' | 'year';

export function periodOf(kind: Period, anchor: string): { from: string; to: string } {
  if (kind === 'day') return { from: anchor, to: anchor };
  if (kind === 'week') return weekRange(anchor);
  if (kind === 'month') return monthRange(anchor.slice(0, 7));
  const y = anchor.slice(0, 4);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** Ngày mốc của kỳ trước / kỳ sau */
export function shiftPeriod(kind: Period, anchor: string, n: number): string {
  const { from } = periodOf(kind, anchor);
  if (kind === 'day') return addDays(anchor, n);
  if (kind === 'week') return addDays(from, n * 7);
  if (kind === 'year') return `${Number(from.slice(0, 4)) + n}-01-01`;
  const [y, m] = from.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** Tiêu đề trên màn hình */
export function periodTitle(kind: Period, from: string, to: string, today: string): string {
  if (kind === 'day') {
    if (from === today) return `Hôm nay · ${weekdayName(from)} ${dm(from)}`;
    if (from === addDays(today, -1)) return `Hôm qua · ${weekdayName(from)} ${dm(from)}`;
    return `${weekdayName(from)}, ${dmy(from)}`;
  }
  if (kind === 'week') return weekRange(today).from === from ? `Tuần này · ${dm(from)} – ${dm(to)}` : `Tuần ${dm(from)} – ${dm(to)}`;
  if (kind === 'month') return `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}`;
  return `Năm ${from.slice(0, 4)}`;
}

/** Tên kỳ trong báo cáo gửi đi (đủ ngày tháng năm) */
export function periodName(kind: Period, from: string, to: string): string {
  if (kind === 'day') return `Ngày ${dmy(from)} (${weekdayName(from)})`;
  if (kind === 'week') return `Tuần ${dm(from)} – ${dmy(to)}`;
  if (kind === 'month') return `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}`;
  return `Năm ${from.slice(0, 4)}`;
}

/** Khoảng ngày tự chọn dài nhất, để không phải tải quá nhiều dữ liệu */
export const MAX_RANGE_DAYS = 92;
export interface DayRange {
  from: string;
  to: string;
}
/** Khoảng ngày sau khi đổi một đầu: đúng thứ tự, không quá hôm nay, không dài quá mức cho phép */
export function fixRange(r: DayRange, changed: 'from' | 'to', today: string): DayRange {
  let { from, to } = r;
  if (from > today) from = today;
  if (to > today) to = today;
  if (from > to) {
    if (changed === 'from') to = from;
    else from = to;
  }
  if (changed === 'from' && addDays(from, MAX_RANGE_DAYS - 1) < to) to = addDays(from, MAX_RANGE_DAYS - 1);
  if (changed === 'to' && addDays(to, 1 - MAX_RANGE_DAYS) > from) from = addDays(to, 1 - MAX_RANGE_DAYS);
  return { from, to };
}
export const rangeName = ({ from, to }: DayRange) => (from === to ? periodName('day', from, to) : `${from.slice(0, 4) === to.slice(0, 4) ? dm(from) : dmy(from)} – ${dmy(to)}`);
