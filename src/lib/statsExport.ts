// Xuất thống kê báo cáo 8NTTT: nội dung chữ để gửi Zalo và ảnh bảng theo từng nhân viên.
import { ontimeRate, submittedOf, issueScore, type StatCounts, type StatTotals } from './reports';
import { stamp } from './time';

export interface StatsRow {
  name: string;
  group: string;
  s: StatCounts;
}

export interface StatsGroup extends StatTotals {
  label: string;
}

export interface StatsReport {
  title?: string; // mặc định 'ĐÁNH GIÁ BÁO CÁO 8NTTT'
  storeName: string;
  period: string; // "Tuần 30/11 – 06/12/2026"
  note: string; // "Tính đến 05/12/2026" hoặc khoảng ngày
  scope: string; // "Cả siêu thị" hoặc tên nhóm
  total: StatTotals;
  groups: StatsGroup[]; // nhiều nhóm thì chia bảng theo nhóm
  rows: StatsRow[];
  by: string;
  at: number;
}

const hasIssue = (s: StatCounts) => s.missing > 0 || s.fails > 0 || s.late > 0;
/** Làm tốt: có phải báo cáo, nộp đủ, đúng giờ, không bị chấm Không đạt */
const isGood = (s: StatCounts) => s.required > 0 && !hasIssue(s);

function issueLine(s: StatCounts): string {
  const parts: string[] = [];
  if (s.missing) parts.push(`không báo cáo ${s.missing} lượt${s.missingDays && s.missingDays !== s.missing ? ` (${s.missingDays} ngày)` : ''}`);
  if (s.late) parts.push(`trễ ${s.late}`);
  if (s.fails) parts.push(`không đạt ${s.fails} lần`);
  return parts.join(', ');
}

/** Nội dung đánh giá để dán vào Zalo */
export function reportStatsText(r: StatsReport): string {
  const t = r.total;
  const L: string[] = [];
  L.push(r.title || 'ĐÁNH GIÁ BÁO CÁO 8NTTT');
  L.push(`${r.period} (${r.note.charAt(0).toLowerCase()}${r.note.slice(1)})`);
  L.push(`${r.storeName} · ${r.scope} · ${t.people} người`);
  L.push('');
  L.push('TỔNG QUAN');
  L.push(`• Đã nộp: ${submittedOf(t)}/${t.required} lượt (đúng giờ ${t.ontime}, trễ ${t.late})`);
  L.push(`• Không báo cáo: ${t.missing} lượt`);
  L.push(`• Chấm Đạt: ${t.passed} · Không đạt phải làm lại: ${t.fails} lần${t.unreviewed ? ` · Chờ chấm: ${t.unreviewed}` : ''}`);
  L.push(`• Tỷ lệ đúng giờ: ${ontimeRate(t)}%`);
  if (t.unfixed) L.push(`• Không đạt mà không chụp lại: ${t.unfixed} báo cáo`);
  if (t.leave) L.push(`• Off Phép: ${t.leave} lượt`);
  if (r.groups.length > 1) {
    L.push('');
    L.push('THEO NHÓM');
    for (const g of r.groups)
      L.push(`• ${g.label} (${g.people} người): nộp ${submittedOf(g)}/${g.required} · trễ ${g.late} · không BC ${g.missing} · không đạt ${g.fails} · đúng giờ ${ontimeRate(g)}%`);
  }
  const bad = r.rows.filter((x) => hasIssue(x.s)).sort((a, b) => issueScore(b.s) - issueScore(a.s));
  const good = r.rows.filter((x) => isGood(x.s));
  const withGroup = r.groups.length > 1;
  if (bad.length) {
    L.push('');
    L.push(`CẦN KHẮC PHỤC (${bad.length} người)`);
    bad.forEach((x, i) => L.push(`${i + 1}. ${x.name}${withGroup ? ` · ${x.group}` : ''}: ${issueLine(x.s)}`));
  }
  if (good.length) {
    L.push('');
    L.push(`LÀM TỐT (${good.length} người): đủ báo cáo, đúng giờ, không lỗi`);
    L.push(good.map((x) => x.name).join(', '));
  }
  if (!bad.length && t.required) {
    L.push('');
    L.push('Tất cả đều báo cáo đủ, đúng giờ, không lỗi.');
  }
  L.push('');
  L.push(`(${r.by} · ${stamp(r.at).slice(0, 16)})`);
  return L.join('\n');
}

// ---------------- Ảnh bảng thống kê ----------------
type Col = { key: string; label: [string, string?]; w: number; get: (s: StatCounts) => number; color?: (v: number, s: StatCounts) => string; suffix?: string };

const GRAY = '#aeaeb2';
const RED = '#d70015';
const ORANGE = '#c93400';
const GREEN = '#248a3d';
const rateColor = (v: number) => (v >= 90 ? GREEN : v >= 70 ? ORANGE : RED);

const COLS: Col[] = [
  { key: 'required', label: ['Phải', 'nộp'], w: 96, get: (s) => s.required },
  { key: 'sent', label: ['Đã', 'nộp'], w: 96, get: (s) => submittedOf(s) },
  { key: 'ontime', label: ['Đúng', 'giờ'], w: 96, get: (s) => s.ontime },
  { key: 'late', label: ['Trễ'], w: 90, get: (s) => s.late, color: (v) => (v ? ORANGE : GRAY) },
  { key: 'missing', label: ['Không', 'báo cáo'], w: 112, get: (s) => s.missing, color: (v) => (v ? RED : GRAY) },
  { key: 'passed', label: ['Đạt'], w: 90, get: (s) => s.passed, color: (v) => (v ? GREEN : GRAY) },
  { key: 'fails', label: ['Không', 'đạt'], w: 96, get: (s) => s.fails, color: (v) => (v ? RED : GRAY) },
  { key: 'unreviewed', label: ['Chờ', 'chấm'], w: 96, get: (s) => s.unreviewed, color: (v) => (v ? '#8944ab' : GRAY) },
  { key: 'leave', label: ['Off', 'Phép'], w: 90, get: (s) => s.leave, color: (v) => (v ? '#3a3a3c' : GRAY) },
  { key: 'rate', label: ['Đúng', 'giờ %'], w: 110, get: (s) => ontimeRate(s), color: (v, s) => (s.required ? rateColor(v) : GRAY), suffix: '%' },
];

export const font = (w: number, s: number) => `${w} ${s}px -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`;

/** Cắt bớt chữ cho vừa bề rộng ô */
export function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Thứ tự dòng trong ảnh: chia theo nhóm (khi xem cả siêu thị), trong nhóm người nhiều lỗi trước */
export function imageLines(r: StatsReport): ({ kind: 'group'; g: StatsGroup } | { kind: 'row'; x: StatsRow; n: number })[] {
  const out: ({ kind: 'group'; g: StatsGroup } | { kind: 'row'; x: StatsRow; n: number })[] = [];
  let n = 0;
  if (r.groups.length > 1) {
    for (const g of r.groups) {
      out.push({ kind: 'group', g });
      for (const x of r.rows.filter((y) => y.group === g.label)) out.push({ kind: 'row', x, n: ++n });
    }
  } else r.rows.forEach((x) => out.push({ kind: 'row', x, n: ++n }));
  return out;
}

export async function reportStatsImage(r: StatsReport): Promise<Blob> {
  const W = 1600;
  const pad = 56;
  const rowH = 60;
  const numW = COLS.reduce((a, c) => a + c.w, 0);
  const sttW = 64;
  const nameW = W - pad * 2 - sttW - numW;
  const lines = imageLines(r);
  const headTop = 330;
  const tableHead = 84;
  const H = headTop + tableHead + lines.length * rowH + rowH + 150;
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

  // Tiêu đề
  let y = 84;
  g.fillStyle = '#2a83e9';
  g.font = font(700, 26);
  g.fillText(`NHẮC VIỆC · ${r.title || 'ĐÁNH GIÁ BÁO CÁO 8NTTT'}`, pad, y);
  y += 62;
  g.fillStyle = '#000';
  g.font = font(800, 48);
  g.fillText(r.period, pad, y, W - pad * 2);
  y += 46;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 28);
  g.fillText(`${r.storeName} · ${r.scope} · ${r.total.people} người · ${r.note}`, pad, y, W - pad * 2);

  // Ô tổng quan
  const t = r.total;
  const boxes: [string, string, string][] = [
    ['Đã nộp', `${submittedOf(t)}/${t.required}`, '#000'],
    ['Đúng giờ', `${ontimeRate(t)}%`, t.required ? rateColor(ontimeRate(t)) : '#000'],
    ['Nộp trễ', String(t.late), t.late ? ORANGE : '#000'],
    ['Không báo cáo', String(t.missing), t.missing ? RED : '#000'],
    ['Chấm Đạt', String(t.passed), t.passed ? GREEN : '#000'],
    ['Không đạt', String(t.fails), t.fails ? RED : '#000'],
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
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 22);
  g.textAlign = 'center';
  g.fillText('STT', pad + sttW / 2, y + 50);
  g.textAlign = 'left';
  g.fillText('Nhân viên', pad + sttW + 8, y + 50);
  let x = pad + sttW + nameW;
  g.textAlign = 'center';
  for (const c of COLS) {
    const [a, b] = c.label;
    if (b) {
      g.fillText(a, x + c.w / 2, y + 36);
      g.fillText(b, x + c.w / 2, y + 64);
    } else g.fillText(a, x + c.w / 2, y + 50);
    x += c.w;
  }
  g.textAlign = 'left';
  y += tableHead;

  const nums = (s: StatCounts, yy: number, bold: boolean) => {
    let xx = pad + sttW + nameW;
    g.textAlign = 'center';
    for (const c of COLS) {
      const v = c.get(s);
      g.fillStyle = c.color ? c.color(v, s) : v ? '#000' : GRAY;
      g.font = font(bold ? 800 : 600, 26);
      g.fillText(`${v}${c.suffix || ''}`, xx + c.w / 2, yy + 39);
      xx += c.w;
    }
    g.textAlign = 'left';
  };

  let zebra = false;
  for (const ln of lines) {
    if (ln.kind === 'group') {
      g.fillStyle = '#e8f1ff';
      g.fillRect(pad, y, W - pad * 2, rowH);
      g.fillStyle = '#0b4fa8';
      g.font = font(800, 26);
      g.fillText(fit(g, `${ln.g.label} · ${ln.g.people} người`, sttW + nameW - 16), pad + 12, y + 39);
      nums(ln.g, y, true);
      zebra = false;
    } else {
      const s = ln.x.s;
      if (s.missing) g.fillStyle = '#fff1f0';
      else g.fillStyle = zebra ? '#fafafc' : '#ffffff';
      g.fillRect(pad, y, W - pad * 2, rowH);
      zebra = !zebra;
      g.fillStyle = '#8e8e93';
      g.font = font(500, 24);
      g.textAlign = 'center';
      g.fillText(String(ln.n), pad + sttW / 2, y + 39);
      g.textAlign = 'left';
      g.fillStyle = '#000';
      g.font = font(600, 26);
      g.fillText(fit(g, ln.x.name, nameW - 16), pad + sttW + 8, y + 39);
      nums(s, y, false);
    }
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + rowH - 1, W - pad * 2, 1);
    y += rowH;
  }
  // Dòng tổng
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, W - pad * 2, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 26);
  g.fillText('Tổng cộng', pad + sttW + 8, y + 39);
  nums(t, y, true);
  y += rowH + 46;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  g.fillText('Lượt = khu vực × ngày. Không đạt: số lần bị chấm Không đạt phải chụp lại. Đúng giờ %: số lượt nộp đúng giờ trên số lượt phải nộp.', pad, y, W - pad * 2);
  y += 36;
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.by}`, pad, y, W - pad * 2);

  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}
