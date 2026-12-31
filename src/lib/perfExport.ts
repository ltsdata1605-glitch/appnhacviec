// Ảnh bảng Thống kê nhân viên: mỗi dòng một nhân viên (hoặc một ngày), cột theo tính năng đang xem.
import { cellText, cellTone, type Nums, type PerfCol, type PerfGroup } from './perf';
import { fit, font } from './statsExport';
import { stamp } from './time';

export interface PerfReport {
  title: string; // "THỐNG KÊ CÔNG VIỆC"
  period: string; // "Tuần 21/12 – 27/12/2026"
  storeName: string;
  scope: string; // "Tất cả nhân viên", "PG", tên một người
  /** Tiêu đề cột đầu: "Nhân viên" hoặc "Ngày" */
  head: string;
  cols: PerfCol[];
  groups: PerfGroup[];
  total: Nums;
  note: string;
  by: string;
  at: number;
}

const TONE = { none: '#c7c7cc', zero: '#aeaeb2', good: '#248a3d', warn: '#c93400', bad: '#d70015', plain: '#000000' };

/** Chia nhãn cột thành tối đa 3 dòng vừa bề rộng */
function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  for (const w of text.split(' ')) {
    const last = out[out.length - 1];
    if (last !== undefined && g.measureText(`${last} ${w}`).width <= max) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out.slice(0, 3).map((x) => fit(g, x, max));
}

export async function perfImage(r: PerfReport): Promise<Blob> {
  const pad = 48;
  const rowH = 58;
  const sttW = 60;
  const colW = r.cols.map((c) => (c.fmt === 'vnd' ? 156 : 118));
  const colsW = colW.reduce((a, b) => a + b, 0);
  const W = Math.max(1080, pad * 2 + sttW + 340 + colsW);
  const inner = W - pad * 2;
  const nameW = inner - sttW - colsW;
  const people = r.groups.flatMap((x) => x.rows);
  const withGroups = r.groups.length > 1;
  const headTop = 206;
  const tableHead = 104;
  const H = headTop + tableHead + (people.length + (withGroups ? r.groups.length : 0) + 1) * rowH + 118;
  // iPhone giới hạn kích thước ảnh vẽ: danh sách rất dài thì thu nhỏ
  const k = Math.min(1, Math.sqrt(16_000_000 / (W * H)), 16000 / H);
  const cv = document.createElement('canvas');
  cv.width = Math.round(W * k);
  cv.height = Math.round(H * k);
  const g = cv.getContext('2d')!;
  g.scale(k, k);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';
  const colX = (i: number) => pad + sttW + nameW + colW.slice(0, i).reduce((a, b) => a + b, 0);

  let y = 76;
  g.fillStyle = '#2a83e9';
  g.font = font(700, 26);
  g.fillText(`NHẮC VIỆC · ${r.title}`, pad, y, inner);
  y += 56;
  g.fillStyle = '#000';
  g.font = font(800, 46);
  g.fillText(r.period, pad, y, inner);
  y += 42;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 27);
  g.fillText(`${r.storeName} · ${r.scope}`, pad, y, inner);

  y = headTop;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 22);
  g.fillText(r.head, pad + sttW + 8, y + 60);
  g.textAlign = 'center';
  g.fillText('STT', pad + sttW / 2, y + 60);
  g.font = font(700, 20);
  r.cols.forEach((c, i) => {
    const lines = wrap(g, c.label, colW[i] - 12);
    lines.forEach((t, j) => g.fillText(t, colX(i) + colW[i] / 2, y + 60 + (j - (lines.length - 1) / 2) * 26));
  });
  g.textAlign = 'left';
  y += tableHead;

  const cells = (n: Nums, bold: boolean, base?: string) => {
    g.textAlign = 'center';
    r.cols.forEach((c, i) => {
      const v = c.get(n);
      const tone = cellTone(c, v);
      g.fillStyle = tone === 'plain' && base ? base : TONE[tone];
      g.font = font(bold || i === 0 || tone === 'bad' || tone === 'warn' ? 800 : 500, 24);
      g.fillText(fit(g, cellText(c, v), colW[i] - 10), colX(i) + colW[i] / 2, y + 38);
    });
    g.textAlign = 'left';
  };
  const line = () => {
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + rowH - 1, inner, 1);
    y += rowH;
  };

  let n = 0;
  for (const group of r.groups) {
    if (withGroups) {
      g.fillStyle = '#e8f1ff';
      g.fillRect(pad, y, inner, rowH);
      g.fillStyle = '#0b4fa8';
      g.font = font(800, 25);
      g.fillText(fit(g, `${group.label} · ${group.rows.length} người`, sttW + nameW - 20), pad + 12, y + 38);
      cells(group.total, true, '#0b4fa8');
      line();
    }
    for (const x of group.rows) {
      n++;
      g.fillStyle = n % 2 ? '#ffffff' : '#fafafc';
      g.fillRect(pad, y, inner, rowH);
      g.fillStyle = '#8e8e93';
      g.font = font(500, 23);
      g.textAlign = 'center';
      g.fillText(String(n), pad + sttW / 2, y + 38);
      g.textAlign = 'left';
      g.fillStyle = '#000';
      g.font = font(600, 25);
      const name = fit(g, x.name, nameW - 16);
      g.fillText(name, pad + sttW + 8, y + 38);
      if (x.sub) {
        const used = g.measureText(name).width;
        g.fillStyle = '#8e8e93';
        g.font = font(500, 21);
        if (nameW - 16 - used > 60) g.fillText(fit(g, x.sub, nameW - 28 - used), pad + sttW + 18 + used, y + 38);
      }
      cells(x.nums, false);
      line();
    }
  }
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 25);
  g.fillText(r.head === 'Ngày' ? 'Cả kỳ' : withGroups ? 'Cả siêu thị' : 'Cộng', pad + sttW + 8, y + 38);
  cells(r.total, true);
  y += rowH + 42;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  g.fillText(r.note, pad, y, inner);
  y += 34;
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.by}`, pad, y, inner);

  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}

/** Nội dung chữ để dán vào nhóm: chỉ ghi các số khác 0, riêng tỉ lệ và cột đầu luôn ghi */
export function perfText(r: PerfReport): string {
  const line = (n: Nums) =>
    r.cols
      .map((c, i) => ({ c, i, v: c.get(n) }))
      .filter(({ c, i, v }) => v !== null && (v !== 0 || i === 0 || c.key === 'missRate'))
      .map(({ c, v }) => `${c.label.replace(/^% /, 'Tỉ lệ ')} ${cellText(c, v)}`)
      .join(' · ');
  const L = [r.title, `${r.period} · ${r.storeName}`, r.scope];
  const many = r.groups.length > 1;
  L.push('', `${r.head === 'Ngày' ? 'CẢ KỲ' : 'TỔNG'}: ${line(r.total)}`);
  for (const g of r.groups) {
    L.push('');
    if (many) L.push(`${g.label.toUpperCase()} (${g.rows.length} người): ${line(g.total)}`);
    const has = g.rows.filter((x) => Object.keys(x.nums).length);
    has.forEach((x, i) => L.push(`${r.head === 'Ngày' ? '•' : `${i + 1}.`} ${x.name}: ${line(x.nums)}`));
    if (r.head !== 'Ngày' && has.length < g.rows.length) L.push(`(${g.rows.length - has.length} người không có số liệu)`);
  }
  L.push('', `(${r.by} · ${stamp(r.at).slice(0, 16)})`);
  return L.join('\n');
}

/** Máy tính: chép ảnh để dán (Ctrl+V / ⌘V) thẳng vào khung chat LINE, Zalo */
export const canCopyImage = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
/** Truyền ảnh dạng Promise: Safari chỉ cho chép khi gọi ngay trong lúc bấm */
export const copyImage = (blob: Promise<Blob>) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
