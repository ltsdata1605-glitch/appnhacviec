// Đánh dấu lỗi trên ảnh báo cáo 8NTTT: khoanh ô vuông, tròn, mũi tên và ghi chú lỗi.
// Bấm Lưu: tạo ảnh lỗi (ảnh gốc + vùng khoanh + khung ghi khu vực, nhân viên, giờ, ghi chú), lưu chồng lên
// ảnh trong báo cáo (ảnh gốc vẫn giữ để sửa lại) và lưu về máy.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../ui/Icon';
import { useUI } from '../../ui/Overlay';
import { useActor } from '../shared';
import { fetchBlob, saveFiles } from '../../lib/download';
import { resolveSrc } from '../../lib/image';
import { drawShapes, renderMarked } from '../../lib/markRender';
import { MARK_COLORS, markFileName, roundShape, tinyShape } from '../../lib/marks';
import { removeReportMark, saveReportMark } from '../../lib/actions';
import { now, stamp } from '../../lib/time';
import type { MarkShape, Report } from '../../lib/types';

type Tool = MarkShape['t'];
const TOOLS: { t: Tool; icon: string; label: string }[] = [
  { t: 'rect', icon: 'square', label: 'Ô vuông' },
  { t: 'ellipse', icon: 'circle', label: 'Tròn' },
  { t: 'arrow', icon: 'arrowUpRight', label: 'Mũi tên' },
];
const COLOR_NAME: Record<string, string> = { '#ff3b30': 'Đỏ', '#ffd60a': 'Vàng', '#ffffff': 'Trắng' };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function MarkEditor({ report, index, onClose }: { report: Report; index: number; onClose: () => void }) {
  const ui = useUI();
  const actor = useActor();
  const photo = report.photos[index];
  const existing = report.marks?.[String(index)];
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [shapes, setShapes] = useState<MarkShape[]>(() => existing?.shapes || []);
  const [note, setNote] = useState(existing?.note || '');
  const [tool, setTool] = useState<Tool>('rect');
  const [color, setColor] = useState<string>(MARK_COLORS[0]);
  const [draft, setDraft] = useState<MarkShape | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [avail, setAvail] = useState({ w: 0, h: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<number | null>(null);

  // Nền là ảnh gốc bản nét (không phải ảnh lỗi cũ) để sửa lại không bị vẽ chồng hai lần
  useEffect(() => {
    let alive = true;
    setLoadError(false);
    fetchBlob(resolveSrc(photo.url))
      .then((b) => createImageBitmap(b))
      .then((bmp) => (alive ? setImg(bmp) : bmp.close?.()))
      .catch((e) => {
        console.error('Không tải được ảnh gốc', e);
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [photo.url, attempt]);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fit = () => setAvail({ w: el.clientWidth, h: el.clientHeight });
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const disp = (() => {
    if (!img || avail.w < 40 || avail.h < 40) return null;
    const k = Math.min((avail.w - 16) / img.width, (avail.h - 16) / img.height);
    return { w: Math.round(img.width * k), h: Math.round(img.height * k) };
  })();

  useEffect(() => {
    const c = canvas.current;
    if (!c || !img || !disp) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const cw = Math.round(disp.w * dpr);
    const ch = Math.round(disp.h * dpr);
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(img, 0, 0, disp.w, disp.h);
    drawShapes(ctx, draft ? [...shapes, draft] : shapes, disp.w, disp.h);
  }, [img, disp?.w, disp?.h, shapes, draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };
  const down = (e: React.PointerEvent) => {
    if (busy || pointer.current !== null) return;
    pointer.current = e.pointerId;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = at(e);
    setDraft({ t: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, c: color });
  };
  const move = (e: React.PointerEvent) => {
    if (e.pointerId !== pointer.current) return;
    const p = at(e);
    setDraft((d) => d && { ...d, x2: p.x, y2: p.y });
  };
  const up = (e: React.PointerEvent) => {
    if (e.pointerId !== pointer.current) return;
    pointer.current = null;
    const d = draft;
    setDraft(null);
    if (d && !tinyShape(d)) setShapes((s) => [...s, roundShape(d)]);
  };

  const remove = async () => {
    if (!existing) return;
    const ok = await ui.confirm('Bỏ ảnh lỗi?', 'Báo cáo sẽ hiện lại ảnh gốc của nhân viên.', 'Bỏ ảnh lỗi', true);
    if (!ok) return;
    setBusy(true);
    try {
      await removeReportMark(report, index);
      ui.toast({ text: 'Đã bỏ ảnh lỗi', icon: 'trash' });
      onClose();
    } catch {
      setErr('Chưa bỏ được, kiểm tra mạng rồi thử lại.');
      setBusy(false);
    }
  };

  const save = async () => {
    if (!img || busy) return;
    if (!shapes.length && !note.trim()) {
      setErr('Khoanh vùng lỗi trên ảnh hoặc ghi chú lỗi trước khi lưu.');
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      const out = await renderMarked(img, img.width, img.height, shapes, {
        area: report.areaName,
        user: report.userName,
        store: report.storeCode,
        captured: stamp(photo.capturedAt),
        reviewer: actor.name,
        reviewed: stamp(now()),
        note,
      });
      const file = new File([out.blob], markFileName(report.areaName, report.userName, report.date, index), { type: 'image/jpeg' });
      // Lưu về máy ngay trong lần chạm này (iPhone chỉ cho mở bảng lưu ảnh ngay sau khi chạm), song song tải lên báo cáo
      const toDevice = saveFiles([file]).catch(() => 'blocked' as const);
      await saveReportMark(report, index, out, shapes, note, actor);
      let r = await toDevice;
      if (r === 'blocked') {
        const again = await ui.confirm('Đã lưu ảnh lỗi vào báo cáo', 'Bấm Lưu để lưu thêm ảnh lỗi về máy.', 'Lưu');
        r = again ? await saveFiles([file]).catch(() => 'cancelled' as const) : 'cancelled';
      }
      ui.toast({ text: r === 'cancelled' ? 'Đã lưu ảnh lỗi vào báo cáo' : 'Đã lưu ảnh lỗi vào báo cáo và máy', icon: 'check', color: 'green' });
      onClose();
    } catch (e) {
      console.error(e);
      setErr('Chưa lưu được ảnh lỗi. Kiểm tra mạng rồi thử lại.');
      setBusy(false);
    }
  };

  return createPortal(
    <div className="mark-ed" role="dialog" aria-label="Đánh dấu lỗi">
      <div className="mark-top">
        <button className="glass-btn icon" onClick={onClose} disabled={busy} aria-label="Huỷ đánh dấu">
          <Icon name="xmark" size={20} stroke={2.4} />
        </button>
        <div className="center grow" style={{ minWidth: 0 }}>
          <div className="t-headline ellipsis">Đánh dấu lỗi · Ảnh {index + 1}</div>
          <div className="t-foot mark-sub ellipsis">
            {report.areaName} · {report.userName}
          </div>
        </div>
        <button className="glass-btn mark-save" onClick={save} disabled={!img || busy}>
          {busy ? <span className="spinner" style={{ borderColor: 'rgba(255,255,255,0.3)', borderTopColor: '#fff' }} /> : 'Lưu'}
        </button>
      </div>

      <div className="mark-stage" ref={stage}>
        {disp ? (
          <canvas
            ref={canvas}
            className="mark-canvas"
            style={{ width: disp.w, height: disp.h }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            aria-label="Vùng ảnh: kéo để khoanh lỗi"
          />
        ) : loadError ? (
          <div className="center" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
            <div className="t-callout">Chưa tải được ảnh gốc. Kiểm tra mạng rồi thử lại.</div>
            <button className="glass-btn mark-retry" onClick={() => setAttempt((n) => n + 1)}>
              Thử lại
            </button>
          </div>
        ) : (
          <span className="spinner" style={{ borderColor: 'rgba(255,255,255,0.2)', borderTopColor: '#fff' }} />
        )}
        {img && !shapes.length && !draft && <div className="mark-hint">Chọn hình bên dưới rồi kéo trên ảnh để khoanh chỗ lỗi</div>}
      </div>

      <div className="mark-tools">
        <div className="mark-row">
          <div className="mark-seg" role="radiogroup" aria-label="Hình">
            {TOOLS.map((x) => (
              <button key={x.t} role="radio" aria-checked={tool === x.t} className={tool === x.t ? 'on' : ''} onClick={() => setTool(x.t)} aria-label={x.label}>
                <Icon name={x.icon} size={20} stroke={2.2} />
                <span>{x.label}</span>
              </button>
            ))}
          </div>
          <div className="mark-colors" role="radiogroup" aria-label="Màu">
            {MARK_COLORS.map((c) => (
              <button key={c} role="radio" aria-checked={color === c} aria-label={`Màu ${COLOR_NAME[c]}`} className={color === c ? 'on' : ''} style={{ background: c }} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="mark-row">
          <textarea className="mark-note" rows={2} placeholder="Ghi chú lỗi (ví dụ: 1. còn bụi mặt kính, 2. thiếu bảng giá)" value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
          <div className="mark-acts">
            <button className="glass-btn icon" onClick={() => setShapes((s) => s.slice(0, -1))} disabled={!shapes.length || busy} aria-label="Hoàn tác">
              <Icon name="undo" size={20} stroke={2.2} />
            </button>
            {existing ? (
              <button className="glass-btn icon" onClick={remove} disabled={busy} aria-label="Bỏ ảnh lỗi">
                <Icon name="trash" size={19} stroke={2.1} />
              </button>
            ) : (
              <button className="glass-btn icon" onClick={() => setShapes([])} disabled={!shapes.length || busy} aria-label="Xoá hết hình">
                <Icon name="trash" size={19} stroke={2.1} />
              </button>
            )}
          </div>
        </div>
        {err && <div className="mark-err">{err}</div>}
      </div>
    </div>,
    document.body,
  );
}
