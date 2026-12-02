// Tải ảnh chụp lên song song: tối đa 2 ảnh cùng lúc (mỗi ảnh tải ảnh lớn rồi ảnh nhỏ).
// Không mở quá nhiều kết nối cùng lúc để việc tải ổn định trên mạng di động.
import { api } from './backend';
import type { Shot } from './image';
import type { Photo } from './types';

// Ảnh đã tải lên xong (theo nội dung ảnh): gửi lại sau khi mạng chập chờn thì không tải lại từ đầu
const uploaded = new WeakMap<Blob, Promise<{ path: string; url: string }>>();
function uploadOnce(path: string, blob: Blob): Promise<{ path: string; url: string }> {
  let p = uploaded.get(blob);
  if (!p) {
    p = api()
      .upload(path, blob, 'image/jpeg')
      .then((url) => ({ path, url }));
    uploaded.set(blob, p);
    p.catch(() => uploaded.delete(blob));
  }
  return p;
}

export async function uploadShots(shots: Shot[], baseOf: (shot: Shot, index: number) => string, onProgress?: (pct: number) => void): Promise<Photo[]> {
  const total = shots.length * 2;
  let done = 0;
  const tick = <T,>(v: T) => {
    done++;
    onProgress?.(Math.round((done / total) * 100));
    return v;
  };
  const one = async (sh: Shot, i: number): Promise<Photo> => {
    const base = baseOf(sh, i);
    const full = tick(await uploadOnce(`${base}.jpg`, sh.blob));
    const thumb = tick(await uploadOnce(`${base}_t.jpg`, sh.thumb));
    return { url: full.url, thumbUrl: thumb.url, path: full.path, thumbPath: thumb.path, capturedAt: sh.capturedAt, hash: sh.hash, w: sh.w, h: sh.h };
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
