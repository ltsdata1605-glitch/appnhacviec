// Tự kiểm tra ảnh điểm danh: đúng ngày mua, không trùng ảnh, đúng tên người gửi. Máy chủ đọc ảnh và ghi kết quả
// (functions/src/photoCheck.ts), app chỉ hiện kết quả. Cách tính ảnh đạt / chưa đạt giống functions/src/photoRead.ts.
import type { IconName } from '../ui/Icon';
import { vnDate, vnTime } from './time';
import type { Photo, PhotoCheck, PhotoCheckKind, Rollcall, RollcallProgress } from './types';

export const PHOTO_CHECKS: { key: PhotoCheckKind; label: string; sub: string; icon: IconName; color: string }[] = [
  { key: 'date', label: 'Đúng ngày mua', sub: 'Ngày mua trong ảnh phải là ngày gửi ảnh, chặn hình cũ', icon: 'calendar', color: 'orange' },
  { key: 'dup', label: 'Không trùng ảnh', sub: 'Ảnh chưa ai trong kho gửi, chặn lấy hình của người khác', icon: 'copy', color: 'pink' },
  { key: 'name', label: 'Đúng tên người gửi', sub: 'Trong ảnh có họ tên giống tên đăng ký trên app', icon: 'person', color: 'indigo' },
];

type Rc = Pick<Rollcall, 'photoCheck'>;
type Prog = Pick<RollcallProgress, 'photos' | 'photosPurged' | 'checks' | 'accepted'>;

export const checksOn = (rc: Rc): PhotoCheckKind[] => PHOTO_CHECKS.map((c) => c.key).filter((k) => rc.photoCheck?.[k]);

/** Mã của một ảnh trong checks / accepted: tên tệp không có đuôi */
export const photoKey = (p: Pick<Photo, 'path'>) => (p.path || '').split('/').pop()!.replace(/\.[a-z0-9]+$/i, '').replace(/[.~*/[\]]/g, '_');

export type PhotoState = 'ok' | 'bad' | 'checking';
/** Ảnh có được tính không. Không bật mục kiểm tra nào thì ảnh nào cũng tính. */
export function photoState(rc: Rc, prog: Prog | null | undefined, photo: Photo): PhotoState {
  const on = checksOn(rc);
  if (!on.length) return 'ok';
  const key = photoKey(photo);
  if (prog?.accepted?.[key]) return 'ok';
  const r = prog?.checks?.[key];
  if (r?.error || (r && on.some((k) => r[k] && r[k] !== 'ok'))) return 'bad';
  if (on.some((k) => !r?.[k])) return prog?.photosPurged ? 'ok' : 'checking';
  return 'ok';
}

/** Ảnh được tính: đạt mọi mục đang bật, hoặc được người phụ trách chấp nhận */
export const okPhotos = (rc: Rc, prog?: Prog | null): Photo[] => (prog?.photos || []).filter((p) => photoState(rc, prog, p) === 'ok');

/**
 * Tiến độ chỉ còn ảnh được tính, để đếm số ảnh tối thiểu (không bật mục kiểm tra nào thì giữ nguyên).
 * sure = false: coi ảnh đang kiểm tra là sẽ đạt, chỉ bỏ ảnh chưa đạt (để biết người này còn phải gửi thêm mấy ảnh).
 */
export function countedOf<T extends Prog>(rc: Rc, mine: T | null | undefined, sure = true): T | null | undefined {
  if (!mine || !checksOn(rc).length) return mine;
  const all = mine.photos || [];
  const photos = sure ? okPhotos(rc, mine) : all.filter((p) => photoState(rc, mine, p) !== 'bad');
  // Ảnh đã dọn theo thời hạn lưu được coi là đủ, trừ khi trong đó có ảnh chưa đạt
  return { ...mine, photos, photosPurged: !!mine.photosPurged && photos.length === all.length };
}

const dm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
/** Ảnh sai chỗ nào, mỗi lỗi một câu */
export function photoProblems(rc: Rc, r: PhotoCheck | undefined, uid: string, name: string): string[] {
  if (!r) return [];
  if (r.error) return ['Máy chủ không mở được ảnh'];
  const on = checksOn(rc);
  const out: string[] = [];
  if (on.includes('date') && r.date === 'wrong') out.push(`Ngày mua trong ảnh là ${dm(r.seen || '')}, không phải ngày gửi`);
  if (on.includes('date') && r.date === 'none') out.push('Không thấy ngày mua');
  if (on.includes('dup') && r.dup === 'dup') {
    const at = r.dupAt ? ` lúc ${vnTime(r.dupAt)} ${dm(vnDate(r.dupAt)).slice(0, 5)}` : '';
    out.push(`Trùng ảnh ${r.dupUid === uid ? 'đã gửi trước đó' : `${r.dupName || 'người khác'} đã gửi`}${at}${r.dupTitle ? ` · ${r.dupTitle}` : ''}`);
  }
  if (on.includes('name') && r.name && r.name !== 'ok') out.push(`Không thấy tên ${name}${r.name === 'other' && r.who ? `, trong ảnh là tên ${r.who}` : ''}`);
  return out;
}

/** Quá chừng này chưa có kết quả thì cho bấm "Kiểm tra lại" */
const STUCK_MS = 3 * 60000;
export const isStuck = (prog: Prog, photo: Photo, at: number) => at - Math.max(photo.capturedAt, prog.checks?.[photoKey(photo)]?.run || 0) > STUCK_MS;

/** Câu dặn người điểm danh ảnh phải có gì */
export function checkRule(rc: Rc, name: string): string {
  const on = checksOn(rc);
  const see = [...(on.includes('date') ? ['ngày mua là hôm nay'] : []), ...(on.includes('name') ? [`tên ${name}`] : [])];
  const parts = [...(see.length ? [`Ảnh phải thấy rõ ${see.join(' và ')}`] : []), ...(on.includes('dup') ? [see.length ? 'không dùng lại ảnh đã gửi hoặc ảnh của người khác' : 'Không dùng lại ảnh đã gửi hoặc ảnh của người khác'] : [])];
  return `${parts.join('; ')}.`;
}
