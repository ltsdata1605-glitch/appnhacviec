// Lịch lặp lại cho điểm danh và bài test CTKM: hằng ngày, hằng tuần (chọn thứ), hằng tháng (chọn ngày).
// Mỗi kỳ máy chủ tạo một bản ghi mới (copy từ bản gốc). Bản sao trong functions/src/repeat.ts dùng cùng quy tắc.
import { weekdayOf } from './time';

export type RepeatType = 'daily' | 'weekly' | 'monthly';

/** time = giờ hạn chót của mỗi kỳ (HH:mm, giờ Việt Nam) */
export interface Repeat {
  type: RepeatType;
  days?: number[]; // weekly: 1 = T2 … 7 = CN; monthly: ngày trong tháng 1–31
  time: string;
}

/** Máy chủ tạo kỳ mới từ mốc này trong ngày (tránh giờ yên lặng 22:00–06:00) */
export const REPEAT_SEND_TIME = '07:00';

const WEEK_NAMES = ['', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/** Kỳ này có cần tạo bản ghi vào ngày `date` không */
export function repeatDueOn(r: Repeat | null | undefined, date: string): boolean {
  if (!r) return false;
  if (r.type === 'daily') return true;
  if (r.type === 'weekly') return (r.days || []).includes(weekdayOf(date));
  return (r.days || []).includes(Number(date.slice(8)));
}

export function repeatText(r: Repeat | null | undefined): string {
  if (!r) return 'Không lặp lại';
  if (r.type === 'daily') return `Hằng ngày · hạn ${r.time}`;
  if (r.type === 'weekly') return `Hằng tuần ${[...(r.days || [])].sort().map((d) => WEEK_NAMES[d]).join(', ')} · hạn ${r.time}`;
  return `Hằng tháng ngày ${[...(r.days || [])].sort((a, b) => a - b).join(', ')} · hạn ${r.time}`;
}

/** Lỗi cần sửa trước khi lưu (chuỗi rỗng nếu hợp lệ) */
export function repeatProblem(r: Repeat | null | undefined): string {
  if (!r) return '';
  if (!/^\d{2}:\d{2}$/.test(r.time)) return 'Chọn giờ hạn chót';
  if (r.type !== 'daily' && !(r.days || []).length) return r.type === 'weekly' ? 'Chọn ít nhất một thứ trong tuần' : 'Chọn ít nhất một ngày trong tháng';
  return '';
}
