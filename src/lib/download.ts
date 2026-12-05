// Tải ảnh, tệp đính kèm về máy.
// iPhone: mở bảng chia sẻ để chọn "Lưu hình ảnh" (vào Ảnh) hoặc "Lưu vào Tệp".
// Laptop: tải thẳng về thư mục Tải về.
// Kho ảnh Firebase được máy chủ mở CORS cho địa chỉ app (functions: ensureStorageCors), nên không cần máy chủ trung gian.

const cache = new Map<string, Promise<Blob>>();

export function fetchBlob(url: string): Promise<Blob> {
  let p = cache.get(url);
  if (!p) {
    // Không lấy bản đã lưu tạm khi hiện ảnh (<img> tải không kèm CORS): Safari dùng lại bản đó thì bị chặn đọc
    p = fetch(url, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.blob();
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

const touchDevice = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

type ShareNav = Navigator & { canShare?: (d: ShareData) => boolean };

/** Lưu một hoặc nhiều tệp. Bị huỷ trả về 'cancelled'. iPhone chặn vì quá lâu sau lần chạm thì ném lỗi NotAllowedError. */
export async function saveFiles(files: File[]): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = navigator as ShareNav;
  if (touchDevice() && nav.share && nav.canShare?.({ files })) {
    try {
      await nav.share({ files });
      return 'shared';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
      throw e;
    }
  }
  for (const f of files) {
    const u = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = u;
    a.download = f.name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 10_000);
    if (files.length > 1) await new Promise((r) => setTimeout(r, 350));
  }
  return 'downloaded';
}

export interface RemoteFile {
  url: string;
  name: string;
  type?: string;
}

/** Tên tệp an toàn, có đuôi đúng loại */
export function fileNameOf(f: RemoteFile, blob: Blob): string {
  const base = (f.name || 'tep').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  if (/\.[a-z0-9]{2,5}$/i.test(base)) return base;
  const ext = (blob.type || f.type || '').split('/')[1]?.replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '');
  return ext ? `${base}.${ext}` : base;
}

export async function toFiles(list: RemoteFile[]): Promise<File[]> {
  return Promise.all(
    list.map(async (f) => {
      const blob = await fetchBlob(f.url);
      return new File([blob], fileNameOf(f, blob), { type: blob.type || f.type || 'application/octet-stream' });
    }),
  );
}
