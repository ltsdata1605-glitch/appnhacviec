// Ảnh bảng nghỉ theo tuần: mỗi nhân viên một dòng, 7 ngày trong tuần và tổng số ngày nghỉ.
import { LEAVE_KINDS, kindInfo, leaveKindOf, type LeaveWeek, type LeaveWeekRow } from './leaves';
import { fit, font } from './statsExport';
import { stamp, WEEKDAY_SHORT, weekdayOf } from './time';

export interface LeaveWeekReport {
  storeName: string;
  period: string; // "Tuần 28/12 – 03/01/2027"
  scope: string; // "Tất cả nhân viên", "Người có nghỉ", "Người chưa nghỉ"
  week: LeaveWeek;
  /** Các dòng đang xem (đã lọc) */
  rows: LeaveWeekRow[];
  by: string;
  at: number;
}

const GRAY = '#aeaeb2';
const ORANGE = '#c93400';
/** Nền nhạt và chữ đậm cho từng loại nghỉ (đủ tương phản khi in hoặc gửi Zalo) */
const CELL_COLORS: Record<string, [string, string]> = {
  phep: ['#ffe8d6', '#a83a00'],
  busy: ['#e7e6ff', '#3f3cc4'],
  energy: ['#dcf5e4', '#1c6e35'],
  other: ['#ececf0', '#48484a'],
};

export async function leaveWeekImage(r: LeaveWeekReport): Promise<Blob> {
  const W = 1400;
  const pad = 48;
  const rowH = 58;
  const sttW = 60;
  const dayW = 106;
  const sumW = 92;
  const nameW = W - pad * 2 - sttW - dayW * 7 - sumW;
  const { week, rows } = r;
  const groups = [...new Set(rows.map((x) => x.group))];
  const withGroups = groups.length > 1;
  const headTop = 316;
  const tableHead = 86;
  const H = headTop + tableHead + (rows.length + (withGroups ? groups.length : 0) + 1) * rowH + 140;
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
  const inner = W - pad * 2;
  const dayX = (i: number) => pad + sttW + nameW + i * dayW;

  // Tiêu đề
  let y = 78;
  g.fillStyle = '#2a83e9';
  g.font = font(700, 26);
  g.fillText('NHẮC VIỆC · THỐNG KÊ NGHỈ THEO TUẦN', pad, y);
  y += 58;
  g.fillStyle = '#000';
  g.font = font(800, 46);
  g.fillText(r.period, pad, y, inner);
  y += 44;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 27);
  g.fillText(`${r.storeName} · ${r.scope} · ${rows.length} người`, pad, y, inner);

  // Ô tổng quan (tính trên cả siêu thị, không theo bộ lọc)
  const off = week.rows.filter((x) => x.approved).length;
  const boxes: [string, string, string][] = [
    ['Ngày nghỉ', String(week.approved), '#000'],
    ['Người có nghỉ', String(off), '#000'],
    ['Chưa nghỉ ngày nào', String(week.rows.filter((x) => !x.approved && !x.pending).length), '#000'],
    ['Đơn chờ duyệt', String(week.pending), week.pending ? ORANGE : '#000'],
  ];
  y += 26;
  const gap = 14;
  const bw = (inner - gap * (boxes.length - 1)) / boxes.length;
  boxes.forEach(([label, value, color], i) => {
    const x = pad + i * (bw + gap);
    g.fillStyle = '#f2f2f7';
    g.beginPath();
    g.roundRect(x, y, bw, 92, 18);
    g.fill();
    g.fillStyle = '#6c6c70';
    g.font = font(600, 22);
    g.fillText(label, x + 18, y + 34, bw - 36);
    g.fillStyle = color;
    g.font = font(800, 36);
    g.fillText(value, x + 18, y + 76, bw - 36);
  });

  // Đầu bảng
  y = headTop;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 22);
  g.fillText('Nhân viên', pad + sttW + 8, y + 52);
  g.textAlign = 'center';
  g.fillText('STT', pad + sttW / 2, y + 52);
  week.days.forEach((d, i) => {
    const wd = weekdayOf(d) % 7;
    g.fillStyle = wd === 0 ? '#d70015' : '#3a3a3c';
    g.font = font(700, 22);
    g.fillText(WEEKDAY_SHORT[wd], dayX(i) + dayW / 2, y + 36);
    g.font = font(600, 21);
    g.fillText(`${d.slice(8)}/${d.slice(5, 7)}`, dayX(i) + dayW / 2, y + 66);
  });
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 22);
  g.fillText('Tổng', dayX(7) + sumW / 2, y + 52);
  g.textAlign = 'left';
  y += tableHead;

  const line = () => {
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + rowH - 1, inner, 1);
    y += rowH;
  };
  let n = 0;
  let last = '';
  for (const x of rows) {
    if (withGroups && x.group !== last) {
      last = x.group;
      const list = rows.filter((o) => o.group === x.group);
      g.fillStyle = '#e8f1ff';
      g.fillRect(pad, y, inner, rowH);
      g.fillStyle = '#0b4fa8';
      g.font = font(800, 25);
      g.fillText(`${x.group} · ${list.length} người`, pad + 12, y + 38);
      g.textAlign = 'center';
      g.fillText(String(list.reduce((a, o) => a + o.approved, 0)), dayX(7) + sumW / 2, y + 38);
      g.textAlign = 'left';
      line();
    }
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
    g.fillText(fit(g, x.name, nameW - 16), pad + sttW + 8, y + 38);
    g.textAlign = 'center';
    week.days.forEach((d, i) => {
      const l = x.days[d];
      const cx = dayX(i) + dayW / 2;
      if (!l) {
        g.fillStyle = '#d1d1d6';
        g.font = font(500, 22);
        g.fillText('–', cx, y + 38);
        return;
      }
      const kind = leaveKindOf(l);
      const wait = l.status === 'pending';
      const [bg, ink] = CELL_COLORS[kind];
      g.beginPath();
      g.roundRect(dayX(i) + 5, y + 8, dayW - 10, rowH - 17, 10);
      if (wait) {
        g.strokeStyle = '#ff9f0a';
        g.lineWidth = 2;
        g.setLineDash([6, 4]);
        g.stroke();
        g.setLineDash([]);
      } else {
        g.fillStyle = bg;
        g.fill();
      }
      g.fillStyle = wait ? ORANGE : ink;
      g.font = font(700, 21);
      // Lý do khác thì ghi thẳng lý do vào ô (ví dụ: Kick off)
      const text = wait ? 'Chờ' : kind === 'other' && l.reason ? l.reason : kindInfo(kind).cell;
      g.fillText(fit(g, text, dayW - 18), cx, y + 37);
    });
    g.fillStyle = x.approved ? '#000' : GRAY;
    g.font = font(800, 25);
    g.fillText(String(x.approved), dayX(7) + sumW / 2, y + 38);
    g.textAlign = 'left';
    line();
  }

  // Dòng tổng: số người nghỉ mỗi ngày
  const sum = (d: string) => rows.filter((x) => x.days[d]?.status === 'approved').length;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 25);
  g.fillText('Số người nghỉ', pad + sttW + 8, y + 38);
  g.textAlign = 'center';
  week.days.forEach((d, i) => {
    const v = sum(d);
    g.fillStyle = v ? '#000' : GRAY;
    g.fillText(String(v), dayX(i) + dayW / 2, y + 38);
  });
  g.fillStyle = '#000';
  g.fillText(String(rows.reduce((a, x) => a + x.approved, 0)), dayX(7) + sumW / 2, y + 38);
  g.textAlign = 'left';
  y += rowH + 44;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  g.fillText(`${LEAVE_KINDS.filter((x) => x.key !== 'other').map((x) => `${x.cell}: ${x.label}`).join(' · ')} · Chờ: đơn chưa duyệt, chưa tính vào tổng`, pad, y, inner);
  y += 34;
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.by}`, pad, y, inner);

  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}
