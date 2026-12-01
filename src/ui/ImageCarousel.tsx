// Ảnh xem ngay trong bài (không cần bấm mở): vuốt ngang để xem ảnh khác, chạm để phóng to, có nút tải về máy.
import { useRef, useState } from 'react';
import { useUI } from './Overlay';
import { Icon } from './Icon';
import { Img } from './controls';
import { saveFiles, toFiles, type RemoteFile } from '../lib/download';

/** Tải một hoặc nhiều tệp về máy, báo đang tải / đã tải; iPhone chặn vì tải lâu thì hỏi lại để lưu bằng một lần chạm mới */
export function useDownload() {
  const ui = useUI();
  return async (list: RemoteFile[]) => {
    if (!list.length) return;
    const many = list.length > 1;
    const slow = window.setTimeout(() => ui.toast({ text: many ? `Đang tải ${list.length} tệp…` : 'Đang tải…', icon: 'download' }), 400);
    let files: File[];
    try {
      files = await toFiles(list);
    } catch {
      window.clearTimeout(slow);
      ui.alert({ title: 'Chưa tải được', message: 'Kiểm tra kết nối mạng rồi thử lại.' });
      return;
    }
    window.clearTimeout(slow);
    const done = (r: string) => {
      if (r === 'downloaded') ui.toast({ text: many ? `Đã tải ${list.length} tệp về máy` : 'Đã tải về máy', icon: 'check', color: 'green' });
    };
    try {
      done(await saveFiles(files));
    } catch {
      const ok = await ui.confirm(many ? `Đã tải xong ${list.length} tệp` : `Đã tải xong ${files[0].name}`, 'Bấm Lưu để chọn nơi lưu trên máy.', 'Lưu');
      if (!ok) return;
      try {
        done(await saveFiles(files));
      } catch {
        ui.alert({ title: 'Chưa lưu được', message: 'Thử lại, hoặc mở ảnh rồi chạm giữ để lưu.' });
      }
    }
  };
}

export function ImageCarousel({ images, onOpen, onSave }: { images: RemoteFile[]; onOpen: (i: number) => void; onSave: (i: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [i, setI] = useState(0);
  const n = images.length;

  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    const slide = el.firstElementChild as HTMLElement | null;
    if (!slide) return;
    const step = slide.offsetWidth + 10;
    const k = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2 ? n - 1 : Math.round(el.scrollLeft / step);
    if (k !== i) setI(Math.max(0, Math.min(n - 1, k)));
  };

  const go = (k: number) => {
    const el = track.current;
    const slide = el?.children[k] as HTMLElement | undefined;
    if (el && slide) el.scrollTo({ left: slide.offsetLeft - parseFloat(getComputedStyle(el).paddingLeft || '0'), behavior: 'smooth' });
  };

  return (
    <div className="ic">
      <div className={`ic-track${n > 1 ? ' multi' : ''}`} ref={track} onScroll={onScroll}>
        {images.map((a, k) => (
          <div className="ic-slide" key={`${a.url}-${k}`}>
            <button type="button" className="ic-img" onClick={() => onOpen(k)} aria-label={`Xem ảnh ${k + 1}: ${a.name}`}>
              <Img src={a.url} alt={a.name} />
            </button>
          </div>
        ))}
      </div>
      <div className="ic-bar">
        <span className="ic-count tnum">{n > 1 ? `${i + 1} / ${n}` : a11yName(images[0])}</span>
        <span className="ic-dots" aria-hidden="true">
          {n > 1 && n <= 12 && images.map((_, k) => <i key={k} className={k === i ? 'on' : ''} onClick={() => go(k)} />)}
        </span>
        <button type="button" className="btn sm gray ic-save" onClick={() => onSave(i)} aria-label="Tải ảnh về máy">
          <Icon name="download" size={16} stroke={2.2} />
          Tải ảnh
        </button>
      </div>
    </div>
  );
}

const a11yName = (a?: RemoteFile) => a?.name || '';
