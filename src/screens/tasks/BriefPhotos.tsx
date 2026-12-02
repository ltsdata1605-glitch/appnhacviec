// Ảnh mô tả khi giao việc: chụp chỗ cần xử lý hoặc chọn ảnh có sẵn, xem trước, tải lên lúc bấm Giao.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../ui/Icon';
import { useUI } from '../../ui/Overlay';
import { compressImageFile } from '../../lib/image';
import { api } from '../../lib/backend';
import { now } from '../../lib/time';
import type { Photo } from '../../lib/types';

export const MAX_BRIEF = 6;

export interface BriefItem {
  key: string;
  blob: Blob;
  thumb: Blob;
  preview: string; // object URL để xem trước
  photo?: Photo; // đã tải lên (bấm Giao lại khi mạng chậm thì không tải lại)
}

/** Tải các ảnh chưa lên; ảnh đã lên giữ nguyên. Đường dẫn theo quy tắc lưu trữ tasks/{kho}/{việc}/{người}/… */
export async function uploadBrief(items: BriefItem[], storeCode: string, taskKey: string, uid: string): Promise<Photo[]> {
  const out: Photo[] = [];
  for (const [i, it] of items.entries()) {
    if (!it.photo) {
      const at = now();
      const base = `tasks/${storeCode}/${taskKey}/${uid}/brief_${at}_${i}`;
      const url = await api().upload(`${base}.jpg`, it.blob, 'image/jpeg');
      const thumbUrl = await api().upload(`${base}_t.jpg`, it.thumb, 'image/jpeg');
      it.photo = { url, thumbUrl, path: `${base}.jpg`, thumbPath: `${base}_t.jpg`, capturedAt: at };
    }
    out.push(it.photo);
  }
  return out;
}

export function BriefPicker({ items, onChange }: { items: BriefItem[]; onChange: (v: BriefItem[]) => void }) {
  const ui = useUI();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(items);
  latest.current = items;
  // Giải phóng ảnh xem trước khi đóng trình soạn
  useEffect(() => () => latest.current.forEach((x) => URL.revokeObjectURL(x.preview)), []);

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = MAX_BRIEF - items.length;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length > room) ui.toast({ text: `Tối đa ${MAX_BRIEF} ảnh`, icon: 'photo', color: 'orange' });
    setBusy(true);
    try {
      const added: BriefItem[] = [];
      for (const f of list.slice(0, room)) {
        const { blob, thumb } = await compressImageFile(f, 1600);
        added.push({ key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, blob, thumb, preview: URL.createObjectURL(thumb) });
      }
      onChange([...items, ...added]);
    } catch {
      ui.alert({ title: 'Không đọc được ảnh', message: 'Thử chọn ảnh khác.' });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const remove = (k: string) => {
    const it = items.find((x) => x.key === k);
    if (it) URL.revokeObjectURL(it.preview);
    onChange(items.filter((x) => x.key !== k));
  };

  return (
    <div className="brief-pick">
      {items.map((x) => (
        <div key={x.key} className="brief-th">
          <img src={x.preview} alt="Ảnh mô tả" />
          <button className="brief-x" onClick={() => remove(x.key)} aria-label="Bỏ ảnh">
            <Icon name="xmark" size={12} stroke={3} />
          </button>
        </div>
      ))}
      {items.length < MAX_BRIEF && (
        <button className="brief-add" onClick={() => input.current?.click()} disabled={busy} aria-label="Thêm ảnh mô tả">
          {busy ? <span className="spinner" style={{ width: 18, height: 18 }} /> : <Icon name="camera" size={22} stroke={2} />}
          <span>{items.length ? 'Thêm' : 'Chụp / chọn ảnh'}</span>
        </button>
      )}
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => add(e.target.files)} />
    </div>
  );
}
