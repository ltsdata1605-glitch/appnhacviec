// Hẹn giờ gửi: việc, điểm danh, đợt kiểm kê, bài test, bài thư viện lưu trước, đến giờ mới hiện và báo người nhận.
// Người tạo và quản lý vẫn thấy (kèm giờ gửi và thời gian còn lại) để theo dõi, sửa hoặc gửi ngay.
import { addDays, now, vnAt, vnDate, vnTime, WEEKDAY_SHORT } from './time';

/** Còn đang hẹn (chưa tới giờ gửi) */
export const isPending = (at: number | null | undefined, t = now()): at is number => !!at && at > t;

/** "18:00 hôm nay", "07:00 sáng mai", "18:00 · T4 10/12" */
export function sendAtText(at: number, t = now()): string {
  const d = vnDate(at);
  const hm = vnTime(at);
  if (d === vnDate(t)) return `${hm} hôm nay`;
  if (d === addDays(vnDate(t), 1)) return `${hm} ngày mai`;
  const wd = WEEKDAY_SHORT[new Date(vnAt(d, '12:00')).getUTCDay()];
  return `${hm} · ${wd} ${d.slice(8)}/${d.slice(5, 7)}`;
}

/** Thời gian còn lại tới giờ gửi: "còn 25 phút", "còn 3 giờ 15 phút", "còn 2 ngày 3 giờ" */
export function untilText(at: number, t = now()): string {
  const diff = at - t;
  if (diff <= 0) return 'đang gửi';
  const min = Math.ceil(diff / 60000);
  if (min < 1) return 'còn dưới 1 phút';
  if (min < 60) return `còn ${min} phút`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `còn ${h} giờ ${m} phút` : `còn ${h} giờ`;
  const days = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `còn ${days} ngày ${rh} giờ` : `còn ${days} ngày`;
}

/**
 * Giờ gửi gợi ý khi vừa bật "Hẹn giờ gửi":
 * - Hạn chót ở ngày sau: 07:00 ngày hạn (nếu hạn trước 07:00 thì 1 giờ trước hạn)
 * - Còn lại: đầu giờ kế tiếp, cách lúc này ít nhất 30 phút (và trước hạn chót)
 */
export function defaultSendAt(dueAt?: number | null, t = now()): number {
  const nextHour = Math.ceil((t + 30 * 60000) / 3600000) * 3600000;
  if (dueAt && vnDate(dueAt) > vnDate(t)) {
    const morning = vnAt(vnDate(dueAt), '07:00');
    const at = morning < dueAt ? morning : dueAt - 3600000;
    return Math.max(at, nextHour);
  }
  if (dueAt && nextHour >= dueAt) return Math.max(t + 5 * 60000, Math.floor((t + (dueAt - t) / 2) / 300000) * 300000);
  return nextHour;
}

/** Lỗi của giờ gửi đã chọn (null = hợp lệ) */
export function sendAtProblem(at: number | null | undefined, dueAt?: number | null, t = now(), dueWord = 'hạn chót'): string | null {
  if (!at) return null;
  if (at <= t + 60000) return 'Giờ gửi đã qua: chọn giờ muộn hơn bây giờ';
  if (dueAt && at > dueAt) return `Giờ gửi phải trước ${dueWord}`;
  return null;
}

/** Mốc hẹn gần nhất còn chờ trong các danh sách (để app tự hiện đúng giờ) */
export function nextPendingAt(times: (number | null | undefined)[], t = now()): number | null {
  let best: number | null = null;
  for (const x of times) if (x && x > t && (best === null || x < best)) best = x;
  return best;
}

/**
 * Nhân bản: hạn của bản gốc còn ở phía trước thì giữ nguyên; đã qua thì dời sang ngày gần nhất cùng giờ
 * (hôm nay nếu còn ít nhất 30 phút, không thì ngày mai).
 */
export function rollForward(at: number, t = now()): number {
  if (at > t + 30 * 60000) return at;
  const hm = vnTime(at);
  const today = vnAt(vnDate(t), hm);
  return today > t + 30 * 60000 ? today : vnAt(addDays(vnDate(t), 1), hm);
}
