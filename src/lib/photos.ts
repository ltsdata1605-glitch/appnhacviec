// Tải ảnh, video chụp lên song song: tối đa 2 mục cùng lúc (mỗi mục tải tệp lớn rồi ảnh nhỏ / ảnh bìa).
// Không mở quá nhiều kết nối cùng lúc để việc tải ổn định trên mạng di động.
import { api } from './backend';
import { videoExt } from './media';
import type { Shot } from './image';
import type { Photo } from './types';

// Tệp đã tải lên xong (theo nội dung): gửi lại sau khi mạng chập chờn thì không tải lại từ đầu
const uploaded = new WeakMap<Blob, Promise<{ path: string; url: string }>>();
function uploadOnce(path: string, blob: Blob, type: string, onProgress?: (sent: number) => void): Promise<{ path: string; url: string }> {
  let p = uploaded.get(blob);
  if (!p) {
    p = api()
      .upload(path, blob, type, onProgress && blob.size > 2 * 1024 * 1024 ? (sent) => onProgress(sent) : undefined)
      .then((url) => ({ path, url }));
    uploaded.set(blob, p);
    p.catch(() => uploaded.delete(blob));
  }
  return p;
}

/** Tiến độ tính theo dung lượng (video nặng hơn ảnh nhiều lần) */
export async function uploadShots(shots: Shot[], baseOf: (shot: Shot, index: number) => string, onProgress?: (pct: number) => void): Promise<Photo[]> {
  const total = shots.reduce((n, sh) => n + sh.blob.size + sh.thumb.size, 0) || 1;
  const sent = new Map<Blob, number>();
  const report = () => {
    let n = 0;
    sent.forEach((v) => (n += v));
    onProgress?.(Math.min(100, Math.round((n / total) * 100)));
  };
  const put = async (path: string, blob: Blob, type: string) => {
    const r = await uploadOnce(path, blob, type, (b) => {
      sent.set(blob, b);
      report();
    });
    sent.set(blob, blob.size);
    report();
    return r;
  };
  const one = async (sh: Shot, i: number): Promise<Photo> => {
    const base = baseOf(sh, i);
    const vid = sh.kind === 'video';
    const full = vid ? await put(`${base}.${videoExt(sh.mime)}`, sh.blob, sh.mime || 'video/mp4') : await put(`${base}.jpg`, sh.blob, 'image/jpeg');
    const thumb = await put(`${base}_t.jpg`, sh.thumb, 'image/jpeg');
    const photo: Photo = { url: full.url, thumbUrl: thumb.url, path: full.path, thumbPath: thumb.path, capturedAt: sh.capturedAt, hash: sh.hash, w: sh.w, h: sh.h };
    if (vid) Object.assign(photo, { kind: 'video', mime: sh.mime || 'video/mp4', dur: Math.round((sh.dur || 0) * 10) / 10 });
    if (sh.device) photo.device = true;
    return photo;
  };
  const out: Photo[] = new Array(shots.length);
  let next = 0;
  const worker = async () => {
    while (next < shots.length) {
      const i = next++;
      out[i] = await one(shots[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, shots.length) }, worker));
  return out;
}
