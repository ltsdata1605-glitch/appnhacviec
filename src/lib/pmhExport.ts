// Ảnh báo cáo nhanh mã PMH, theo mục đang xem ở Thống kê nhận mã:
//  - Theo sản phẩm: Sản phẩm | Đã sử dụng | Tồn kho, tồn nhiều lên đầu.
//  - Theo nhân viên: Nhân viên | Sản phẩm đã nhận | Tổng, nhận nhiều lên đầu.
import { stamp } from './time';

export interface PmhStockRow {
  name: string;
  category: string;
  used: number; // đã dùng trong khoảng thời gian đang xem
  stock: number; // mã còn trong kho, chưa hết hạn
}

export interface PmhStockReport {
  storeName: string;
  period: string; // "Hôm nay", "7 ngày"…
  scope: string; // "Tất cả loại" hoặc tên loại
  rows: PmhStockRow[];
  lowStock: number;
  by: string;
  at: number;
}

/** Tồn nhiều trước; cùng tồn thì dùng nhiều trước, rồi theo tên */
export const sortByStock = (rows: PmhStockRow[]) =>
  [...rows].sort((a, b) => b.stock - a.stock || b.used - a.used || a.name.localeCompare(b.name, 'vi'));

const font = (w: number, s: number) => `${w} ${s}px -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`;
const GRAY = '#aeaeb2';
const RED = '#d70015';
const ORANGE = '#c93400';
const GREEN = '#248a3d';
const BLUE = '#2a83e9';

function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

export async function pmhStockImage(r: PmhStockReport): Promise<Blob> {
  const rows = sortByStock(r.rows);
  const W = 1200;
  const pad = 56;
  const rowH = 64;
  const sttW = 64;
  const usedW = 190;
  const stockW = 190;
  const nameW = W - pad * 2 - sttW - usedW - stockW;
  const headTop = 352;
  const tableHead = 72;
  const H = headTop + tableHead + Math.max(rows.length, 1) * rowH + rowH + 140;
  const k = Math.min(1, Math.sqrt(16_000_000 / (W * H)), 16000 / H);
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * k);
  cv.height = Math.round(H * k);
  const g = cv.getContext('2d')!;
  g.scale(k, k);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  // Tiêu đề
  let y = 84;
  g.fillStyle = BLUE;
  g.font = font(700, 26);
  g.fillText('NHẮC VIỆC · BÁO CÁO MÃ PMH', pad, y);
  y += 62;
  g.fillStyle = '#000';
  g.font = font(800, 48);
  g.fillText(`Tồn kho mã PMH · ${r.period}`, pad, y, W - pad * 2);
  y += 46;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 28);
  g.fillText(`${r.storeName} · ${r.scope} · ${rows.length} sản phẩm`, pad, y, W - pad * 2);

  // Ô tổng quan
  const stock = rows.reduce((a, x) => a + x.stock, 0);
  const used = rows.reduce((a, x) => a + x.used, 0);
  const out = rows.filter((x) => x.stock === 0).length;
  const low = rows.filter((x) => x.stock > 0 && x.stock < r.lowStock).length;
  const boxes: [string, string, string][] = [
    ['Tổng tồn kho', String(stock), stock ? GREEN : '#000'],
    [`Đã sử dụng (${r.period.toLowerCase()})`, String(used), used ? BLUE : '#000'],
    ['Sắp hết', String(low), low ? ORANGE : '#000'],
    ['Hết mã', String(out), out ? RED : '#000'],
  ];
  y += 30;
  const gap = 14;
  const bw = (W - pad * 2 - gap * (boxes.length - 1)) / boxes.length;
  boxes.forEach(([label, value, color], i) => {
    const x = pad + i * (bw + gap);
    g.fillStyle = '#f2f2f7';
    g.beginPath();
    g.roundRect(x, y, bw, 100, 18);
    g.fill();
    g.fillStyle = '#6c6c70';
    g.font = font(600, 22);
    g.fillText(label, x + 18, y + 36, bw - 36);
    g.fillStyle = color;
    g.font = font(800, 38);
    g.fillText(value, x + 18, y + 82, bw - 36);
  });

  // Đầu bảng
  y = headTop;
  const usedX = pad + sttW + nameW;
  const stockX = usedX + usedW;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 24);
  g.textAlign = 'center';
  g.fillText('STT', pad + sttW / 2, y + 45);
  g.fillText('Đã sử dụng', usedX + usedW / 2, y + 45);
  g.fillText('Tồn kho ↓', stockX + stockW / 2, y + 45);
  g.textAlign = 'left';
  g.fillText('Sản phẩm', pad + sttW + 8, y + 45);
  y += tableHead;

  const stockColor = (n: number) => (n === 0 ? RED : n < r.lowStock ? ORANGE : GREEN);
  if (!rows.length) {
    g.fillStyle = '#8e8e93';
    g.font = font(500, 26);
    g.textAlign = 'center';
    g.fillText('Chưa có sản phẩm nào', W / 2, y + 41);
    g.textAlign = 'left';
    y += rowH;
  }
  rows.forEach((x, i) => {
    g.fillStyle = x.stock === 0 ? '#fff1f0' : i % 2 ? '#fafafc' : '#ffffff';
    g.fillRect(pad, y, W - pad * 2, rowH);
    g.fillStyle = '#8e8e93';
    g.font = font(500, 24);
    g.textAlign = 'center';
    g.fillText(String(i + 1), pad + sttW / 2, y + 41);
    g.textAlign = 'left';
    g.fillStyle = '#000';
    g.font = font(600, 26);
    const name = fit(g, x.name, nameW - 24);
    g.fillText(name, pad + sttW + 8, y + 41);
    if (x.category && x.category !== x.name) {
      const nw = g.measureText(name).width;
      g.fillStyle = '#8e8e93';
      g.font = font(500, 20);
      const rest = nameW - 24 - nw - 14;
      if (rest > 60) g.fillText(fit(g, x.category, rest), pad + sttW + 8 + nw + 14, y + 41);
    }
    g.textAlign = 'center';
    g.fillStyle = x.used ? '#000' : GRAY;
    g.font = font(600, 28);
    g.fillText(String(x.used), usedX + usedW / 2, y + 42);
    g.fillStyle = stockColor(x.stock);
    g.font = font(800, 30);
    g.fillText(String(x.stock), stockX + stockW / 2, y + 43);
    g.textAlign = 'left';
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + rowH - 1, W - pad * 2, 1);
    y += rowH;
  });
  // Dòng tổng
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 26);
  g.fillText('Tổng cộng', pad + sttW + 8, y + 41);
  g.textAlign = 'center';
  g.font = font(800, 28);
  g.fillText(String(used), usedX + usedW / 2, y + 42);
  g.fillText(String(stock), stockX + stockW / 2, y + 42);
  g.textAlign = 'left';
  y += rowH + 46;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  g.fillText(`Tồn kho: mã còn trong kho, chưa cấp, chưa hết hạn (tại lúc lập). Sắp hết: dưới ${r.lowStock} mã. Xếp theo tồn kho giảm dần.`, pad, y, W - pad * 2);
  y += 36;
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.by}`, pad, y, W - pad * 2);

  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}

export interface PmhStaffReport {
  storeName: string;
  period: string;
  scope: string;
  rows: { name: string; total: number; products: { name: string; n: number }[] }[]; // đã xếp thứ tự
  by: string;
  at: number;
}

/** Ngắt dòng theo từ; từ dài hơn cả dòng thì rút gọn bằng … */
function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width <= max) {
      line = next;
      continue;
    }
    if (line) out.push(line);
    line = fit(g, word, max);
  }
  if (line) out.push(line);
  return out;
}

export async function pmhStaffImage(r: PmhStaffReport): Promise<Blob> {
  const W = 1200;
  const pad = 56;
  const sttW = 64;
  const staffW = 330;
  const totalW = 130;
  const prodW = W - pad * 2 - sttW - staffW - totalW;
  const headTop = 352;
  const tableHead = 72;
  const rowH = 64; // dòng tổng, dòng trống
  const lineH = 36;
  const itemGap = 8;
  const padY = 16;
  const nameFont = font(700, 26);
  const prodFont = font(500, 25);

  // Đo trước để biết chiều cao từng dòng (tên sản phẩm hiện đủ, không cắt)
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d')!;
  const rows = r.rows.map((x) => {
    g.font = nameFont;
    const name = wrap(g, x.name, staffW - 32);
    g.font = prodFont;
    const items = x.products.map((p) => wrap(g, p.n > 1 ? `${p.name} ×${p.n}` : p.name, prodW - 24));
    const prodH = items.reduce((a, l) => a + l.length * lineH, 0) + Math.max(items.length - 1, 0) * itemGap;
    return { ...x, name, items, h: Math.max(prodH, name.length * lineH) + padY * 2 };
  });
  const H = headTop + tableHead + (rows.length ? rows.reduce((a, x) => a + x.h, 0) : rowH) + rowH + 140;
  const k = Math.min(1, Math.sqrt(16_000_000 / (W * H)), 16000 / H);
  cv.width = Math.round(W * k);
  cv.height = Math.round(H * k);
  g.scale(k, k);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  // Tiêu đề
  let y = 84;
  g.fillStyle = BLUE;
  g.font = font(700, 26);
  g.fillText('NHẮC VIỆC · BÁO CÁO MÃ PMH', pad, y);
  y += 62;
  g.fillStyle = '#000';
  g.font = font(800, 48);
  g.fillText(`Nhân viên nhận mã PMH · ${r.period}`, pad, y, W - pad * 2);
  y += 46;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 28);
  g.fillText(`${r.storeName} · ${r.scope} · ${rows.length} nhân viên`, pad, y, W - pad * 2);

  // Ô tổng quan: cùng số với màn hình
  const total = rows.reduce((a, x) => a + x.total, 0);
  const boxes: [string, number, string][] = [
    ['Mã đã nhận', total, BLUE],
    ['Nhân viên', rows.length, GREEN],
    ['Sản phẩm', new Set(r.rows.flatMap((x) => x.products.map((p) => p.name))).size, '#8944ab'],
  ];
  y += 30;
  const gap = 14;
  const bw = (W - pad * 2 - gap * (boxes.length - 1)) / boxes.length;
  boxes.forEach(([label, value, color], i) => {
    const x = pad + i * (bw + gap);
    g.fillStyle = '#f2f2f7';
    g.beginPath();
    g.roundRect(x, y, bw, 100, 18);
    g.fill();
    g.fillStyle = '#6c6c70';
    g.font = font(600, 22);
    g.fillText(label, x + 18, y + 36, bw - 36);
    g.fillStyle = value ? color : '#000';
    g.font = font(800, 38);
    g.fillText(String(value), x + 18, y + 82, bw - 36);
  });

  // Đầu bảng
  y = headTop;
  const staffX = pad + sttW + 8;
  const prodX = pad + sttW + staffW;
  const totalX = prodX + prodW + totalW / 2;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 24);
  g.fillText('Nhân viên', staffX, y + 45);
  g.fillText('Sản phẩm', prodX, y + 45);
  g.textAlign = 'center';
  g.fillText('STT', pad + sttW / 2, y + 45);
  g.fillText('Tổng ↓', totalX, y + 45);
  y += tableHead;

  if (!rows.length) {
    g.fillStyle = '#8e8e93';
    g.font = font(500, 26);
    g.fillText('Chưa có nhân viên AIO nhận mã', W / 2, y + 41);
    y += rowH;
  }
  rows.forEach((x, i) => {
    g.fillStyle = i % 2 ? '#fafafc' : '#ffffff';
    g.fillRect(pad, y, W - pad * 2, x.h);
    const base = y + padY + 27;
    g.textAlign = 'center';
    g.fillStyle = '#8e8e93';
    g.font = font(500, 24);
    g.fillText(String(i + 1), pad + sttW / 2, base);
    g.fillStyle = BLUE;
    g.font = font(800, 30);
    g.fillText(String(x.total), totalX, base);
    g.textAlign = 'left';
    g.fillStyle = '#000';
    g.font = nameFont;
    x.name.forEach((l, j) => g.fillText(l, staffX, base + j * lineH));
    g.fillStyle = '#3a3a3c';
    g.font = prodFont;
    let py = base;
    for (const lines of x.items) {
      for (const l of lines) {
        g.fillText(l, prodX, py);
        py += lineH;
      }
      py += itemGap;
    }
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + x.h - 1, W - pad * 2, 1);
    y += x.h;
  });

  // Dòng tổng
  g.textAlign = 'left';
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 26);
  g.fillText('Tổng cộng', staffX, y + 41);
  g.textAlign = 'center';
  g.font = font(800, 28);
  g.fillText(String(total), totalX, y + 42);
  g.textAlign = 'left';
  y += rowH + 46;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  g.fillText('Chỉ tính Nhân viên AIO, mã đã bấm "Nhận mã". Xếp theo tổng mã giảm dần.', pad, y, W - pad * 2);
  y += 36;
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.by}`, pad, y, W - pad * 2);

  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}
