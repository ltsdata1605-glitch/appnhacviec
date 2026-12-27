// Xuất thống kê thực hiện (Điểm danh, Test CTKM, Giao việc, Kiểm kê): ảnh bảng và nội dung chữ để gửi nhóm LINE, Zalo.
import { avgPct, doneOf, judgedOf, missRate, type DutyCounts, type DutyGroup, type DutyKind, type DutyRow } from './dutyStats';
import { stamp } from './time';

export const DUTY_META: Record<DutyKind, { title: string; header: string; file: string; unit: string; ontime: string; missed: string; missRate: string }> = {
  rollcall: { title: 'Thống kê điểm danh', header: 'THỐNG KÊ ĐIỂM DANH', file: 'thong-ke-diem-danh', unit: 'điểm danh', ontime: 'Đúng hẹn', missed: 'Không hoàn tất', missRate: 'Không thực hiện' },
  quiz: { title: 'Thống kê Test CTKM', header: 'THỐNG KÊ TEST CTKM', file: 'thong-ke-test-ctkm', unit: 'bài test', ontime: 'Đã làm', missed: 'Không làm', missRate: 'Không thực hiện' },
  task: { title: 'Thống kê công việc', header: 'THỐNG KÊ CÔNG VIỆC', file: 'thong-ke-cong-viec', unit: 'việc', ontime: 'Đúng hạn', missed: 'Không hoàn tất', missRate: 'Không thực hiện' },
  inventory: { title: 'Thống kê kiểm kê', header: 'THỐNG KÊ KIỂM KÊ', file: 'thong-ke-kiem-ke', unit: 'khu vực', ontime: 'Đúng hạn', missed: 'Không hoàn tất', missRate: 'Không thực hiện' },
};

export interface DutyReport {
  kind: DutyKind;
  by: 'staff' | 'group';
  storeName: string;
  period: string;
  scope: string; // "Tất cả nhóm" hoặc tên nhóm
  total: DutyCounts;
  groups: DutyGroup[];
  rows: DutyRow[];
  author: string;
  at: number;
}

const RED = '#d70015';
const ORANGE = '#c93400';
const GREEN = '#248a3d';
const GRAY = '#aeaeb2';
const BLUE = '#2a83e9';
const pctText = (v: number | null) => (v === null ? '–' : `${v}%`);
const rateColor = (v: number | null) => (v === null ? GRAY : v === 0 ? GREEN : v <= 20 ? ORANGE : RED);

type Col = { label: [string, string?]; w: number; text: (c: DutyCounts) => string; color: (c: DutyCounts) => string };
const num = (label: Col['label'], get: (c: DutyCounts) => number, on = '#000', w = 122): Col => ({ label, w, text: (c) => String(get(c)), color: (c) => (get(c) ? on : GRAY) });

/** Các cột của bảng (dùng cho ảnh) */
export function dutyCols(kind: DutyKind): Col[] {
  const miss: Col = { label: ['Không', 'thực hiện'], w: 138, text: (c) => pctText(missRate(c)), color: (c) => rateColor(missRate(c)) };
  if (kind === 'quiz')
    return [
      num(['Được', 'giao'], (c) => c.total, '#000', 104),
      num(['Đã', 'làm'], doneOf, '#000', 96),
      num(['Đạt'], (c) => c.passed, GREEN, 96),
      num(['Không', 'đạt'], (c) => c.failed, ORANGE, 104),
      num(['Không', 'làm'], (c) => c.missed, RED, 104),
      num(['Chưa', 'đến hạn'], (c) => c.open, BLUE, 116),
      { label: ['Điểm', 'TB'], w: 104, text: (c) => pctText(avgPct(c)), color: (c) => (avgPct(c) === null ? GRAY : '#000') },
      miss,
    ];
  return [
    num(['Được', 'giao'], (c) => c.total),
    num([DUTY_META[kind].ontime], (c) => c.ontime, GREEN, 134),
    num(['Trễ'], (c) => c.late, ORANGE, 104),
    num(['Không', 'hoàn tất'], (c) => c.missed, RED, 130),
    num(['Chưa', 'đến hạn'], (c) => c.open, BLUE),
    miss,
  ];
}

/** Ghi chú cách tính, dùng cho cả màn hình và ảnh */
export function dutyNote(kind: DutyKind): string {
  const rate = 'Tỉ lệ không thực hiện = số lượt không thực hiện trên số lượt đã có kết quả (không tính lượt chưa đến hạn).';
  if (kind === 'quiz') return `Không làm: đã hết hạn hoặc bài đã kết thúc mà chưa làm. ${rate}`;
  const late = 'Không hoàn tất: đã quá hạn hoặc đã đóng mà chưa xong.';
  if (kind === 'rollcall') return `${late} ${rate} Người nghỉ phép ngày hạn chót không tính.`;
  if (kind === 'task') return `Không hoàn tất: đã quá hạn mà chưa xong. Việc giao chung (một người làm là xong) chỉ tính cho người đã làm. ${rate}`;
  return `${late} Mỗi khu vực là một lượt của từng người phụ trách. ${rate}`;
}

function line(kind: DutyKind, c: DutyCounts): string {
  const m = DUTY_META[kind];
  const bits =
    kind === 'quiz'
      ? [`đã làm ${doneOf(c)}/${c.total}`, `đạt ${c.passed}`, c.failed ? `không đạt ${c.failed}` : '', `không làm ${c.missed}`, avgPct(c) !== null ? `điểm TB ${avgPct(c)}%` : '']
      : [`${c.total} ${m.unit}`, `${m.ontime.toLowerCase()} ${c.ontime}`, `trễ ${c.late}`, `không hoàn tất ${c.missed}`];
  if (c.open) bits.push(`chưa đến hạn ${c.open}`);
  if (judgedOf(c)) bits.push(`không thực hiện ${missRate(c)}%`);
  return bits.filter(Boolean).join(' · ');
}

/** Nội dung chữ để dán vào nhóm */
export function dutyText(r: DutyReport): string {
  const L = [`${DUTY_META[r.kind].header} · ${r.period.toUpperCase()}`, `${r.storeName} · ${r.scope}`, '', `TỔNG: ${line(r.kind, r.total)}`];
  if (r.groups.length > 1 || r.by === 'group') {
    L.push('', 'THEO NHÓM');
    for (const g of r.groups) {
      L.push(`• ${g.label} (${g.people} người): ${line(r.kind, g.c)}`);
      if (r.by === 'group') for (const s of g.subs) L.push(`   - ${s.label} (${s.people}): ${line(r.kind, s.c)}`);
    }
  }
  if (r.by === 'staff')
    for (const g of r.groups) {
      L.push('', g.label.toUpperCase());
      r.rows.filter((x) => x.role === g.role).forEach((x, i) => L.push(`${i + 1}. ${x.name}: ${line(r.kind, x.c)}`));
    }
  L.push('', `(${r.author} · ${stamp(r.at).slice(0, 16)})`);
  return L.join('\n');
}

export type DutyLine = { type: 'group' | 'sub' | 'row'; label: string; note?: string; n?: number; c: DutyCounts };

/** Thứ tự dòng trong ảnh: chia theo nhóm AIO, PG, Quản lý; xem theo nhân viên thì có từng người trong nhóm */
export function dutyLines(r: Pick<DutyReport, 'by' | 'groups' | 'rows'>): DutyLine[] {
  const out: DutyLine[] = [];
  let n = 0;
  for (const g of r.groups) {
    out.push({ type: 'group', label: `${g.label} · ${g.people} người`, c: g.c });
    if (r.by === 'staff') for (const x of r.rows.filter((y) => y.role === g.role)) out.push({ type: 'row', label: x.name, note: x.role === 'pg' ? x.group : undefined, n: ++n, c: x.c });
    else for (const s of g.subs) out.push({ type: 'sub', label: s.label, note: `${s.people} người`, c: s.c });
  }
  return out;
}

const font = (w: number, s: number) => `${w} ${s}px -apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`;

function fit(g: CanvasRenderingContext2D, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(' ')) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && g.measureText(next).width > max) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

export async function dutyImage(r: DutyReport): Promise<Blob> {
  const meta = DUTY_META[r.kind];
  const COLS = dutyCols(r.kind);
  const lines = dutyLines(r);
  const W = 1360;
  const pad = 56;
  const inner = W - pad * 2;
  const rowH = 64;
  const sttW = r.by === 'staff' ? 64 : 0;
  const nameW = inner - sttW - COLS.reduce((a, c) => a + c.w, 0);
  const headTop = 352;
  const tableHead = 84;
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d')!;
  g.font = font(500, 22);
  const notes = wrap(g, dutyNote(r.kind), inner);
  const H = headTop + tableHead + Math.max(lines.length, 1) * rowH + rowH + 46 + notes.length * 32 + 60;
  // iPhone giới hạn kích thước ảnh vẽ: danh sách rất dài thì thu nhỏ
  const k = Math.min(1, Math.sqrt(16_000_000 / (W * H)), 16000 / H);
  cv.width = Math.round(W * k);
  cv.height = Math.round(H * k);
  g.scale(k, k);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  let y = 84;
  g.fillStyle = BLUE;
  g.font = font(700, 26);
  g.fillText(`NHẮC VIỆC · ${meta.header}`, pad, y);
  y += 62;
  g.fillStyle = '#000';
  g.font = font(800, 48);
  g.fillText(`${r.by === 'staff' ? 'Theo nhân viên' : 'Theo nhóm'} · ${r.period}`, pad, y, inner);
  y += 46;
  g.fillStyle = '#6c6c70';
  g.font = font(500, 28);
  g.fillText(`${r.storeName} · ${r.scope} · ${r.groups.reduce((a, x) => a + x.people, 0)} người`, pad, y, inner);

  const t = r.total;
  const rate = missRate(t);
  const boxes: [string, string, string][] =
    r.kind === 'quiz'
      ? [
          ['Đã làm', `${doneOf(t)}/${t.total}`, '#000'],
          ['Đạt', String(t.passed), t.passed ? GREEN : '#000'],
          ['Không đạt', String(t.failed), t.failed ? ORANGE : '#000'],
          [meta.missed, String(t.missed), t.missed ? RED : '#000'],
          [meta.missRate, pctText(rate), rateColor(rate)],
        ]
      : [
          ['Được giao', String(t.total), '#000'],
          [meta.ontime, String(t.ontime), t.ontime ? GREEN : '#000'],
          ['Trễ', String(t.late), t.late ? ORANGE : '#000'],
          [meta.missed, String(t.missed), t.missed ? RED : '#000'],
          [meta.missRate, pctText(rate), rateColor(rate)],
        ];
  y += 30;
  const gap = 14;
  const bw = (inner - gap * (boxes.length - 1)) / boxes.length;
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

  y = headTop;
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, tableHead);
  g.fillStyle = '#3a3a3c';
  g.font = font(700, 22);
  g.fillText(r.by === 'staff' ? 'Nhân viên' : 'Nhóm', pad + sttW + 12, y + 50);
  g.textAlign = 'center';
  if (sttW) g.fillText('STT', pad + sttW / 2, y + 50);
  let x = pad + sttW + nameW;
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

  const nums = (c: DutyCounts, bold: boolean) => {
    let xx = pad + sttW + nameW;
    g.textAlign = 'center';
    g.font = font(bold ? 800 : 600, 27);
    for (const col of COLS) {
      g.fillStyle = col.color(c);
      g.fillText(col.text(c), xx + col.w / 2, y + 42);
      xx += col.w;
    }
    g.textAlign = 'left';
  };
  if (!lines.length) {
    g.fillStyle = '#8e8e93';
    g.font = font(500, 26);
    g.textAlign = 'center';
    g.fillText('Chưa có dữ liệu trong khoảng này', W / 2, y + 41);
    g.textAlign = 'left';
    y += rowH;
  }
  let zebra = false;
  for (const ln of lines) {
    const head = ln.type === 'group';
    g.fillStyle = head ? '#e8f1ff' : ln.c.missed ? '#fff1f0' : zebra ? '#fafafc' : '#ffffff';
    g.fillRect(pad, y, inner, rowH);
    zebra = head ? false : !zebra;
    if (head) {
      g.fillStyle = '#0b4fa8';
      g.font = font(800, 26);
      g.fillText(fit(g, ln.label, sttW + nameW - 20), pad + 12, y + 41);
    } else {
      if (ln.n) {
        g.fillStyle = '#8e8e93';
        g.font = font(500, 24);
        g.textAlign = 'center';
        g.fillText(String(ln.n), pad + sttW / 2, y + 41);
        g.textAlign = 'left';
      }
      const lx = pad + (sttW || 24) + 12;
      const max = nameW - 24 - (sttW ? 0 : 24);
      g.fillStyle = '#000';
      g.font = font(600, 26);
      const name = fit(g, ln.label, max);
      const nw = g.measureText(name).width;
      g.fillText(name, lx, y + (ln.note ? 30 : 41));
      if (ln.note) {
        g.fillStyle = '#8e8e93';
        g.font = font(500, 19);
        g.fillText(fit(g, ln.note, Math.max(max, nw)), lx, y + 54);
      }
    }
    nums(ln.c, head);
    g.fillStyle = '#e5e5ea';
    g.fillRect(pad, y + rowH - 1, inner, 1);
    y += rowH;
  }
  g.fillStyle = '#f2f2f7';
  g.fillRect(pad, y, inner, rowH);
  g.fillStyle = '#000';
  g.font = font(800, 26);
  g.fillText('Tổng cộng', pad + sttW + 12, y + 41);
  nums(t, true);
  y += rowH + 46;

  g.fillStyle = '#6c6c70';
  g.font = font(500, 22);
  for (const l of notes) {
    g.fillText(l, pad, y);
    y += 32;
  }
  g.fillText(`Lập lúc ${stamp(r.at).slice(0, 16)} · ${r.author}`, pad, y + 4, inner);
  return await new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/png'));
}

/** Máy tính: chép ảnh vào bộ nhớ tạm để dán (⌘V / Ctrl+V) thẳng vào khung chat LINE, Zalo */
export const canCopyImage = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
/** Truyền ảnh dạng Promise: Safari chỉ cho chép khi gọi ngay trong lúc bấm */
export const copyImage = (blob: Promise<Blob>) => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
