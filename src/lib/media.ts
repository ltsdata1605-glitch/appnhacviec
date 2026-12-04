// Quy tắc chung cho ảnh và video báo cáo (không phụ thuộc trình duyệt, kiểm thử được).

/** Mỗi báo cáo tối đa 2 video (nằm trong tổng số ảnh, video tối đa) */
export const MAX_VIDEOS = 2;
/** Video dài tối đa 60 giây */
export const MAX_VIDEO_SEC = 60;
/** Video quay bằng máy ảnh điện thoại nặng tối đa 100 MB */
export const MAX_VIDEO_MB = 100;
/** Ảnh, video từ máy ảnh điện thoại phải vừa chụp xong (tính theo giờ tạo tệp) */
export const DEVICE_MAX_AGE_MS = 3 * 60000;

export interface MediaLike {
  kind?: 'video';
}

export const isVideo = (p: MediaLike | null | undefined) => p?.kind === 'video';

/** "3 ảnh", "2 ảnh · 1 video", "1 video" */
export function mediaLabel(list: MediaLike[]): string {
  const v = list.filter(isVideo).length;
  const p = list.length - v;
  return [p ? `${p} ảnh` : '', v ? `${v} video` : ''].filter(Boolean).join(' · ') || '0 ảnh';
}

/** 75 → "1:15" */
export function fmtDur(sec: number | undefined): string {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Đuôi tệp theo loại video */
export function videoExt(mime: string | undefined, name = ''): string {
  const m = (mime || '').toLowerCase();
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('webm')) return 'webm';
  if (m.includes('3gpp')) return '3gp';
  if (m.includes('mp4')) return 'mp4';
  const ext = name.toLowerCase().match(/\.(mp4|mov|webm|3gp|m4v)$/)?.[1];
  return ext === 'm4v' ? 'mp4' : ext || 'mp4';
}

/** Loại video chuẩn (bỏ phần codecs), đoán theo đuôi tệp khi máy không cho biết */
export function videoMime(type: string | undefined, name = ''): string {
  const t = (type || '').split(';')[0].trim().toLowerCase();
  if (t.startsWith('video/')) return t;
  const ext = videoExt('', name);
  return ext === 'mov' ? 'video/quicktime' : ext === 'webm' ? 'video/webm' : ext === '3gp' ? 'video/3gpp' : 'video/mp4';
}

/** Tệp từ máy ảnh điện thoại có dùng được không: phải vừa chụp, đúng loại, không quá nặng. Trả lời lý do nếu không. */
export function deviceFileProblem(f: { type: string; size: number; lastModified: number; name?: string }, video: boolean, nowMs: number): string | null {
  const isVid = f.type.startsWith('video/') || (!f.type && /\.(mp4|mov|webm|3gp|m4v)$/i.test(f.name || ''));
  const isImg = f.type.startsWith('image/');
  if (video ? !isVid : !isImg) return video ? 'Tệp này không phải video. Hãy quay video mới.' : 'Tệp này không phải ảnh. Hãy chụp ảnh mới.';
  if (nowMs - f.lastModified > DEVICE_MAX_AGE_MS) return `${video ? 'Video' : 'Ảnh'} này được tạo từ trước. Báo cáo chỉ nhận ${video ? 'video vừa quay' : 'ảnh vừa chụp'}, hãy ${video ? 'quay' : 'chụp'} mới.`;
  if (video && f.size > MAX_VIDEO_MB * 1024 * 1024) return `Video nặng quá ${MAX_VIDEO_MB} MB. Quay ngắn hơn hoặc dùng chế độ Video trong app (nhẹ hơn nhiều).`;
  return null;
}

/** Các mức thu phóng cho nút ống kính: góc rộng (nếu máy có), 1×, 2× */
export function lensStops(min: number, max: number): number[] {
  const out: number[] = [];
  if (min < 0.95) out.push(Math.round(min * 10) / 10);
  if (min <= 1 && max >= 1) out.push(1);
  if (max >= 2) out.push(2);
  return out;
}

/** 0.5 → "0,5×", 1 → "1×" */
export function zoomLabel(z: number): string {
  return `${String(Math.round(z * 10) / 10).replace('.', ',')}×`;
}

/** Ống kính góc siêu rộng theo tên camera (iPhone: "Back Ultra Wide Camera"; tiếng Việt: "siêu rộng") */
export function ultraWideOf<T extends { kind: string; label: string }>(devices: T[]): T | undefined {
  return devices.find(
    (d) => d.kind === 'videoinput' && /ultra|siêu rộng|sieu rong|超广角|超廣角|超広角/i.test(d.label) && !/front|trước|dual|triple|kép|ba camera/i.test(d.label),
  );
}
