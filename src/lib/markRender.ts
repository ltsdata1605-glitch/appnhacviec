// Vẽ hình đánh dấu lỗi lên ảnh và xuất ảnh lỗi (ảnh báo cáo + vùng khoanh + khung ghi chú).
import { arrowHead, wrapText } from './marks';
import { encodeSmart, resample, scaled } from './image';
import type { MarkShape } from './types';

/** Độ dày nét theo cỡ ảnh */
export const lineWidthFor = (w: number, h: number) => Math.max(3, Math.round(Math.min(w, h) * 0.008));

function readableOn(color: string) {
  return color === '#ff3b30' ? '#fff' : '#000';
}

/** Vẽ các hình (toạ độ tỉ lệ 0..1) lên khung W×H, kèm số thứ tự từng hình */
export function drawShapes(ctx: CanvasRenderingContext2D, shapes: MarkShape[], W: number, H: number, numbered = true) {
  const lw = lineWidthFor(W, H);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  shapes.forEach((s, i) => {
    const x1 = s.x1 * W;
    const y1 = s.y1 * H;
    const x2 = s.x2 * W;
    const y2 = s.y2 * H;
    ctx.strokeStyle = s.c;
    ctx.lineWidth = lw;
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = lw * 1.2;
    ctx.beginPath();
    if (s.t === 'rect') ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else if (s.t === 'ellipse') ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.max(1, Math.abs(x2 - x1) / 2), Math.max(1, Math.abs(y2 - y1) / 2), 0, 0, Math.PI * 2);
    else {
      const len = Math.min(Math.max(lw * 4.5, Math.hypot(x2 - x1, y2 - y1) * 0.22), lw * 9);
      const [ax, ay, bx, by] = arrowHead(x1, y1, x2, y2, len);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.moveTo(ax, ay);
      ctx.lineTo(x2, y2);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    if (!numbered) return;
    // Số thứ tự ở góc hình (mũi tên: ở đuôi) để ghi chú dễ chỉ "vùng 1, vùng 2"
    const r = lw * 2.4;
    const cx = Math.min(W - r, Math.max(r, s.t === 'arrow' ? x1 : Math.min(x1, x2)));
    const cy = Math.min(H - r, Math.max(r, s.t === 'arrow' ? y1 : Math.min(y1, y2)));
    ctx.shadowBlur = lw;
    ctx.fillStyle = s.c;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = readableOn(s.c);
    ctx.font = `700 ${Math.round(r * 1.25)}px -apple-system, "SF Pro Text", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), cx, cy + r * 0.05);
  });
  ctx.restore();
}

/** Nhân viên, kho, giờ chụp đã có trong dấu giờ trên ảnh: khung ghi chú không ghi lại */
export interface MarkInfo {
  area: string;
  reviewer: string;
  reviewed: string; // "04/12/2026 20:49:26"
  note: string;
}

const MAX_EDGE = 1920;
const THUMB_EDGE = 480;
const FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';

/**
 * Ảnh lỗi: ảnh báo cáo (giữ nguyên dấu giờ gốc: giờ chụp, nhân viên, khu vực, kho) + các vùng khoanh,
 * nối thêm khung bên dưới ghi "LỖI CẦN KHẮC PHỤC · khu vực", người chấm, giờ chấm và ghi chú lỗi.
 * Không che mất phần nào của ảnh.
 */
export async function renderMarked(src: CanvasImageSource, sw: number, sh: number, shapes: MarkShape[], info: MarkInfo): Promise<{ blob: Blob; thumb: Blob; w: number; h: number }> {
  const { w: W, h: H } = scaled(sw, sh, MAX_EDGE);
  const base = Math.max(16, Math.round(W / 34));
  const pad = Math.round(base * 0.9);
  const lh = Math.round(base * 1.4);
  const measureCtx = document.createElement('canvas').getContext('2d')!;
  measureCtx.font = `500 ${base}px ${FONT}`;
  const noteText = info.note.trim() || (shapes.length ? 'Xem các vùng được khoanh trên ảnh.' : '');
  const noteLines = noteText ? wrapText(`Ghi chú lỗi: ${noteText}`, W - pad * 2.6, (s) => measureCtx.measureText(s).width, 8) : [];
  const meta = [`Chấm: ${info.reviewer} · ${info.reviewed}`];
  const titleH = Math.round(base * 1.9);
  const panelH = pad * 2 + titleH + Math.round(base * 0.5) + lh * (meta.length + noteLines.length) + (noteLines.length ? Math.round(base * 0.4) : 0);

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H + panelH;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(resample(src, sw, sh, W, H), 0, 0);
  drawShapes(ctx, shapes, W, H);

  // Khung ghi chú bên dưới ảnh
  ctx.fillStyle = '#141416';
  ctx.fillRect(0, H, W, panelH);
  ctx.fillStyle = '#ff3b30';
  ctx.fillRect(0, H, Math.round(pad * 0.45), panelH);
  let y = H + pad;
  const x = Math.round(pad * 1.3);
  // Nhãn đỏ + tên khu vực
  ctx.font = `800 ${Math.round(base * 0.95)}px ${FONT}`;
  const tag = 'LỖI CẦN KHẮC PHỤC';
  const tw = ctx.measureText(tag).width + base * 1.2;
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.roundRect(x, y, tw, titleH, titleH / 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, x + base * 0.6, y + titleH / 2);
  ctx.font = `700 ${Math.round(base * 1.25)}px ${FONT}`;
  ctx.fillText(info.area, x + tw + base * 0.6, y + titleH / 2, W - x - tw - base * 0.6 - pad);
  y += titleH + Math.round(base * 0.5);
  ctx.textBaseline = 'top';
  ctx.font = `500 ${base}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  for (const m of meta) {
    ctx.fillText(m, x, y, W - x - pad);
    y += lh;
  }
  if (noteLines.length) {
    y += Math.round(base * 0.4);
    ctx.fillStyle = '#ffd60a';
    ctx.font = `600 ${base}px ${FONT}`;
    for (const l of noteLines) {
      ctx.fillText(l, x, y, W - x - pad);
      y += lh;
    }
  }

  const { blob } = await encodeSmart(c);
  const t = scaled(c.width, c.height, THUMB_EDGE);
  const thumb = await new Promise<Blob>((resolve, reject) =>
    resample(c, c.width, c.height, t.w, t.h).toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/jpeg', 0.72),
  );
  return { blob, thumb, w: c.width, h: c.height };
}
