/**
 * Tự kiểm tra ảnh điểm danh — phần logic thuần (không đụng Firebase), kiểm thử ở tests/photoRead.unit.cjs.
 * Nhận chữ máy đọc được trong ảnh, trả lời: ngày mua có phải hôm nay, có tên người gửi không, mã đơn là gì.
 */

// ───────────────────────── Cấu hình và kết quả (giống src/lib/rollcall.ts) ─────────────────────────
export type CheckKind = 'date' | 'dup' | 'name';
export const CHECK_KINDS: CheckKind[] = ['date', 'dup', 'name'];
export type CheckConfig = Partial<Record<CheckKind, boolean>> | null | undefined;

export interface PhotoCheck {
  /** Máy chủ đang kiểm tra (lúc bắt đầu) */
  run?: number;
  at?: number;
  /** ok: đúng ngày gửi · wrong: ngày khác (seen) · none: không thấy ngày mua */
  date?: 'ok' | 'wrong' | 'none';
  seen?: string;
  /** ok: có tên người gửi · other: thấy tên đồng nghiệp (who) · none: không thấy tên */
  name?: 'ok' | 'other' | 'none';
  who?: string;
  /** dup: trùng ảnh của dupName gửi lúc dupAt ở điểm danh dupTitle */
  dup?: 'ok' | 'dup';
  dupUid?: string;
  dupName?: string;
  dupAt?: number;
  dupTitle?: string;
  /** Không mở được ảnh để kiểm tra */
  error?: boolean;
}

export interface CheckedPhoto {
  path?: string;
  item?: string;
  capturedAt?: number;
}
export interface CheckedProgress {
  photos?: CheckedPhoto[];
  photosPurged?: boolean;
  checks?: Record<string, PhotoCheck>;
  accepted?: Record<string, unknown>;
}

export const checksOn = (c: CheckConfig): CheckKind[] => CHECK_KINDS.filter((k) => c?.[k]);

/** Mã của một ảnh: tên tệp không có đuôi (mỗi ảnh một tên riêng trong thư mục của người gửi) */
export const photoKey = (p: CheckedPhoto) => (p.path || '').split('/').pop()!.replace(/\.[a-z0-9]+$/i, '').replace(/[.~*/[\]]/g, '_');

/** Còn mục đang bật mà chưa có kết quả */
export const needsCheck = (c: CheckConfig, r?: PhotoCheck) => !r?.error && checksOn(c).some((k) => !r?.[k]);

export type PhotoState = 'ok' | 'bad' | 'checking';
export function photoState(c: CheckConfig, p: CheckedProgress, photo: CheckedPhoto): PhotoState {
  const on = checksOn(c);
  if (!on.length) return 'ok';
  const key = photoKey(photo);
  if (p.accepted?.[key]) return 'ok';
  const r = p.checks?.[key];
  if (r?.error || (r && on.some((k) => r[k] && r[k] !== 'ok'))) return 'bad';
  // Ảnh đã dọn theo thời hạn lưu mà chưa từng kiểm tra: không còn gì để kiểm tra
  if (needsCheck(c, r)) return p.photosPurged ? 'ok' : 'checking';
  return 'ok';
}

// ───────────────────────── Chữ ─────────────────────────
export const foldText = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

const letters = (s: string) => foldText(s).replace(/[^a-z]+/g, ' ').trim();

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Bỏ dấu giờ do chính app đóng trên ảnh (giờ, "Người chụp: …", "Kho …"): ảnh lưu từ app rồi gửi lại
 * mang sẵn tên và giờ trong dấu cũ, không phải thông tin của hoá đơn.
 */
export function dropStamps(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const drop = new Set<number>();
  lines.forEach((l, i) => {
    const f = foldText(l);
    if (/ng\S{0,3}\s*chup\s*:/.test(f)) {
      drop.add(i);
      if (i > 0 && /\d{1,2}:\d{2}/.test(lines[i - 1])) drop.add(i - 1);
      if (lines[i + 1] && /^kho\b/.test(foldText(lines[i + 1]))) drop.add(i + 1);
    }
    if (/nhac viec\s*\S?\s*(anh|may anh|video)/.test(f)) drop.add(i);
  });
  return lines.filter((_, i) => !drop.has(i));
}

// ───────────────────────── Ngày mua ─────────────────────────
/** buy: có nhãn mua / đặt / thanh toán… · plain: không nhãn · ship: việc sau khi mua (giao, nhận hàng, hoàn thành, cập nhật), ngày in (hoá đơn cũ in lại hôm nay) */
export interface DateHit {
  date: string;
  kind: 'buy' | 'plain' | 'ship';
  /** Chỉ có ngày/tháng, năm do máy suy ra */
  short?: boolean;
}

const p2 = (n: number) => String(n).padStart(2, '0');
function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2015 || y > 2099 || m < 1 || m > 12 || d < 1) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${p2(m)}-${p2(d)}`;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = `(${MONTHS.join('|')})[a-z]*\\.?`;
const YEAR = '(20\\d{2})(?=\\D|$|\\d{2}:)';
/** Ngày không bao giờ là ngày mua: hạn dùng, bảo hành, ngày sinh, thời gian khuyến mãi */
const NEVER = /het han|han (su dung|dung|thanh toan|doi)|\bhsd\b|\bnsx\b|bao hanh|\bbh\b|sinh|hieu luc|ap dung|doi tra|\b(den|toi)( het)?( ngay)?\s*:?\s*$|\bexp|valid|until|birth/;
const SHIP =
  /giao(?! dich)|nhan hang|ngay nhan|da nhan|lay hang|du kien|deliver|ship|hoan (thanh|tat)|cap nhat|danh gia|xac nhan|complet|receiv|updat|(ngay|gio|thoi gian) in\b|\bin (lai|luc|ngay)|\bin\s*:|print/;
const BUY = /mua|dat|thanh toan|giao dich|ban hang|ngay ban|xuat|lap|hoa don|phieu|bill|order|purchas|paid|payment|date|time|ngay|thoi gian|luc|\btao\b/;

export function findDates(lines: string[], today: string): DateHit[] {
  const out: DateHit[] = [];
  const thisYear = Number(today.slice(0, 4));
  let above = '';
  for (const raw of lines) {
    const f = foldText(raw)
      // Chữ O, l đọc nhầm trong cụm ngày
      .replace(/[\doil|]{1,2}\s?\/\s?[\doil|]{1,2}\s?\/\s?[\doil|]{2,4}/g, (m) => m.replace(/o/g, '0').replace(/[il|]/g, '1').replace(/\s/g, ''))
      // Giờ dính liền ngày: "14:2030/12/2026"
      .replace(/(\d{1,2}:\d{2}(?::\d{2})?)(?=\d{1,2}[/-]\d{1,2}[/-])/g, '$1 ');
    const hits: { i: number; end: number; date: string | null; short?: boolean }[] = [];
    const add = (re: RegExp, get: (m: RegExpExecArray) => { date: string | null; short?: boolean }) => {
      for (let m = re.exec(f); m; m = re.exec(f)) {
        const i = m.index;
        const end = i + m[0].length;
        if (hits.some((h) => i < h.end && end > h.i)) continue;
        hits.push({ i, end, ...get(m) });
      }
    };
    const short = (d: number, m: number) => {
      const guess = ymd(thisYear, m, d);
      return { date: guess && guess > today ? ymd(thisYear - 1, m, d) : guess, short: true };
    };
    add(new RegExp(`(?<![\\d/.-])(20\\d{2})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)`, 'g'), (m) => ({ date: ymd(+m[1], +m[2], +m[3]) }));
    add(new RegExp(`(?<![\\d/.-])(\\d{1,2})\\s?[-/.]\\s?(\\d{1,2})\\s?[-/.]\\s?${YEAR}`, 'g'), (m) => ({ date: ymd(+m[3], +m[2], +m[1]) }));
    add(/(?<![\d/.-])(\d{1,2})[-/](\d{1,2})[-/](\d{2})(?![\d/.-])/g, (m) => ({ date: ymd(+m[3], +m[2], +m[1]) }));
    add(new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:thang|thg|th|t)\\.?\\s*(\\d{1,2})\\s*(?:,|nam|/|-)?\\s*${YEAR}`, 'g'), (m) => ({ date: ymd(+m[3], +m[2], +m[1]) }));
    add(new RegExp(`(?<!\\d)(\\d{1,2})\\s+${MON},?\\s*${YEAR}`, 'g'), (m) => ({ date: ymd(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]) }));
    add(new RegExp(`\\b${MON}\\s+(\\d{1,2}),?\\s+${YEAR}`, 'g'), (m) => ({ date: ymd(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]) }));
    add(/(?<!\d)(\d{1,2})\s*(?:thang|thg)\.?\s*(\d{1,2})(?!\d)/g, (m) => short(+m[1], +m[2]));
    add(/(?<![\d/.,-])(\d{1,2})\/(\d{1,2})(?![\d/.,-])/g, (m) => short(+m[1], +m[2]));

    let from = 0;
    for (const h of hits.sort((a, b) => a.i - b.i)) {
      const own = f.slice(from, h.i);
      from = h.end;
      if (!h.date) continue;
      // Nhãn nằm trước ngày; dòng chỉ có ngày thì nhãn là dòng ngay trên ("Ngày mua" xuống dòng "30/12/2026")
      const label = /[a-z]{2}/.test(own) ? own : `${above} ${own}`;
      if (NEVER.test(label)) continue;
      const kind = SHIP.test(label) ? 'ship' : BUY.test(label) ? 'buy' : 'plain';
      // Chỉ có ngày/tháng: phải có nhãn hoặc giờ đi kèm, tránh nhầm "1/2", "24/7"
      if (h.short && kind === 'plain' && !/\d{1,2}:\d{2}/.test(f)) continue;
      out.push({ date: h.date, kind, ...(h.short ? { short: true } : {}) });
    }
    above = hits.length ? '' : f.slice(0, 40);
  }
  return out;
}

/**
 * So ngày mua trong ảnh với ngày gửi. Có ngày mang nhãn mua / đặt / thanh toán thì chỉ xét các ngày đó;
 * không có thì xét ngày không nhãn, cuối cùng mới tới ngày giao / nhận hàng, ngày in.
 */
export function checkDate(lines: string[], day: string): Pick<PhotoCheck, 'date' | 'seen'> {
  const all = findDates(lines, day);
  const tier = (['buy', 'plain', 'ship'] as const).map((k) => all.filter((d) => d.kind === k)).find((x) => x.length);
  if (!tier) return { date: 'none' };
  if (tier.some((d) => d.date === day)) return { date: 'ok' };
  const past = tier.filter((d) => d.date < day).sort((a, b) => b.date.localeCompare(a.date));
  return { date: 'wrong', seen: (past[0] || tier[0]).date };
}

// ───────────────────────── Vùng chữ và chiều của chữ ─────────────────────────
/**
 * Điểm thuộc nét chữ, từ ảnh xám đã san đều ánh sáng (nền sáng, chữ tối). Nét chữ mảnh: hai bên, hoặc trên dưới, đều sáng trong vài điểm.
 * Viền giấy, bóng đổ, mảng tối trong hình thì rộng, không tính.
 */
export function inkMask(g: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const R = Math.max(4, Math.round(w / 130));
  const lit = (i: number, step: number, room: number) => {
    for (let k = 1; k <= Math.min(R, room); k++) if (g[i + step * k] > 210) return true;
    return false;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (g[i] >= 185) continue;
      if ((lit(i, -1, x) && lit(i, 1, w - 1 - x)) || (lit(i, -w, y) && lit(i, w, h - 1 - y))) out[i] = 1;
    }
  return out;
}

/**
 * Chữ nghiêng bao nhiêu độ (theo chiều kim đồng hồ) và có nằm ngang (ảnh xoay 90°) không.
 * Chiếu các điểm chữ theo từng góc: đúng góc thì các dòng chữ tách hẳn khỏi khoảng trống giữa dòng.
 */
export function textTilt(mask: Uint8Array, w: number, h: number): { angle: number; side: boolean } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      xs.push(i % w);
      ys.push(Math.floor(i / w));
    }
  if (xs.length < 200) return { angle: 0, side: false };
  const step = Math.max(1, Math.floor(xs.length / 40000));
  const size = Math.ceil(Math.hypot(w, h)) * 2 + 4;
  const bins = new Float64Array(size);
  const score = (deg: number, side: boolean) => {
    const a = (deg * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    bins.fill(0);
    for (let i = 0; i < xs.length; i += step) bins[Math.round((side ? xs[i] * c + ys[i] * s : ys[i] * c - xs[i] * s) + size / 2)]++;
    let sum = 0;
    for (let i = 1; i < size; i++) sum += (bins[i] - bins[i - 1]) ** 2;
    return sum;
  };
  const best = (side: boolean) => {
    let top = { deg: 0, v: score(0, side) };
    const test = (deg: number) => {
      const v = score(deg, side);
      if (v > top.v) top = { deg, v };
    };
    for (let d = -20; d <= 20; d++) test(d);
    const near = top.deg;
    for (const d of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) test(near + d);
    return top;
  };
  const [flat, side] = [best(false), best(true)];
  return side.v > flat.v * 1.15 ? { angle: side.deg, side: true } : { angle: flat.deg, side: false };
}

/** Khung bao vùng có chữ (chừa lề), theo tỉ lệ 0–1 của ảnh; không thấy chữ thì cả ảnh */
export function textBox(mask: Uint8Array, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const cell = Math.max(6, Math.round(w / 60));
  const [cols, rows] = [Math.ceil(w / cell), Math.ceil(h / cell)];
  const n = new Uint32Array(cols * rows);
  for (let i = 0; i < mask.length; i++) if (mask[i]) n[Math.floor(Math.floor(i / w) / cell) * cols + Math.floor((i % w) / cell)]++;
  let [x0, y0, x1, y1] = [cols, rows, -1, -1];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (n[r * cols + c] > cell * cell * 0.06) {
        x0 = Math.min(x0, c);
        x1 = Math.max(x1, c);
        y0 = Math.min(y0, r);
        y1 = Math.max(y1, r);
      }
  if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1 };
  const [l, t] = [Math.max(0, ((x0 - 1.5) * cell) / w), Math.max(0, ((y0 - 1.5) * cell) / h)];
  return { x: l, y: t, w: Math.min(1, ((x1 + 2.5) * cell) / w) - l, h: Math.min(1, ((y1 + 2.5) * cell) / h) - t };
}

// ───────────────────────── Tên người gửi ─────────────────────────
/** Có tên này trong ảnh không. fuzzy: cho sai 1 chữ cái do máy đọc nhầm, nhưng tên gọi (chữ cuối) phải đúng. */
export function hasName(lines: string[], fullName: string, fuzzy = false): boolean {
  const name = letters(fullName).split(' ').filter(Boolean);
  if (!name.length) return false;
  const joined = name.join('');
  const rows = lines.map((l) => letters(l).split(' ').filter(Boolean));
  const flat = rows.flat();
  for (let i = 0; i + name.length <= flat.length; i++) if (name.every((w, k) => flat[i + k] === w)) return true;
  if (name.length < 2) return false;
  for (const row of rows) {
    // Máy đọc dính chữ: "NGUYENTHI LAN"
    if (joined.length >= 8 && row.join('').includes(joined)) return true;
    // Đảo họ tên: "Lan Nguyễn Thị"
    if (row.length <= name.length + 4) {
      const left = [...row];
      if (name.every((w) => (left.includes(w) ? (left.splice(left.indexOf(w), 1), true) : false))) return true;
    }
  }
  if (!fuzzy || joined.length < 8) return false;
  const last = name[name.length - 1];
  const max = joined.length >= 14 ? 2 : 1;
  for (let i = 0; i < flat.length; i++)
    if (flat[i] === last)
      for (const n of [name.length - 1, name.length, name.length + 1])
        if (n >= 1 && i - n + 1 >= 0 && levenshtein(flat.slice(i - n + 1, i + 1).join(''), joined) <= max) return true;
  return false;
}

export function checkName(lines: string[], fullName: string, others: string[]): Pick<PhotoCheck, 'name' | 'who'> {
  if (hasName(lines, fullName)) return { name: 'ok' };
  const mine = letters(fullName);
  const who = others.find((n) => letters(n) !== mine && letters(n).includes(' ') && hasName(lines, n));
  // Thấy đúng tên đồng nghiệp thì không châm chước sai chữ (Lê Hoàng Nam / Lê Hoành Nam cùng kho)
  if (hasName(lines, fullName, true) && !(who && levenshtein(letters(who), mine) <= 3)) return { name: 'ok' };
  return who ? { name: 'other', who } : { name: 'none' };
}

// ───────────────────────── Mã đơn hàng, số hoá đơn ─────────────────────────
const CODE_LABEL =
  /(?:\b(?:ma|so)\s*(?:don hang|don|dh|hoa don|hd|giao dich|gd|phieu|chung tu|ct|van don|tham chieu|order|bill|px)\b|\bdon hang\b(?:\s*so)?|\bhoa don\s*so\b|\border\b(?:\s*(?:id|no|code|number))?|\bbill\s*(?:no|id)?\b|\binvoice\b(?:\s*(?:no|id))?|\btransaction\b(?:\s*id)?|#)\s*[.:#]*\s*/g;

/** Mã riêng của từng đơn, đứng sau nhãn "Mã đơn hàng", "Số phiếu", "Mã giao dịch"… (mã số thuế, số điện thoại không tính) */
export function findCodes(lines: string[]): string[] {
  const out = new Set<string>();
  const take = (s: string) => {
    const m = /^\s*[:#.]*\s*([a-z0-9](?:[a-z0-9]|[-._/](?=[a-z0-9])){5,39})/.exec(s);
    if (!m || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(m[1])) return false;
    const code = m[1].replace(/[^a-z0-9]/g, '').toUpperCase();
    if ((code.match(/\d/g) || []).length < 5 || code.length > 32) return false;
    out.add(code);
    return true;
  };
  lines.forEach((l, i) => {
    const f = foldText(l);
    CODE_LABEL.lastIndex = 0;
    for (let m = CODE_LABEL.exec(f); m; m = CODE_LABEL.exec(f)) {
      const rest = f.slice(m.index + m[0].length);
      if (!take(rest) && !rest.trim() && lines[i + 1]) take(foldText(lines[i + 1]));
    }
  });
  return [...out].slice(0, 5);
}

/** Dãy số trong ảnh theo thứ tự đọc: xếp hạng ảnh nào giống nhất trước khi so kỹ từng điểm ảnh */
export const digitsOf = (lines: string[]) => lines.join(' ').replace(/\D+/g, '').slice(0, 160);

// ───────────────────────── Ảnh trùng ─────────────────────────
/** Ảnh thu về ô FP_N × FP_N điểm xám: lọc nhanh ảnh có thể trùng. Không đủ để kết luận (xem isSamePicture). */
export const FP_N = 24;

export function looksAlike(a: Uint8Array, b: Uint8Array): number | null {
  if (a.length !== b.length || !a.length) return null;
  let off = 0;
  for (let i = 0; i < a.length; i++) off += a[i] - b[i];
  off /= a.length;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i] - off);
    if (d > 14) return null;
    sum += d;
  }
  const mean = sum / a.length;
  return mean <= 2.5 ? mean : null;
}

/**
 * Hai ảnh xám cùng cỡ có đúng là một tấm không. Màn hình đơn hàng của hai người chỉ khác vài chữ số, nên xét ô khác nhau nhất
 * chứ không xét trung bình cả ảnh: nén lại qua Zalo chỉ làm nhiễu nhẹ mọi ô, đổi một chữ số làm ô đó lệch hẳn.
 */
export const CMP_W = 640;
const CELL = 8;
export function worstCell(a: Uint8Array, b: Uint8Array, w: number, h: number): number {
  let off = 0;
  for (let i = 0; i < a.length; i++) off += a[i] - b[i];
  off /= a.length || 1;
  let worst = 0;
  for (let y = 0; y + CELL <= h; y += CELL / 2)
    for (let x = 0; x + CELL <= w; x += CELL / 2) {
      let s = 0;
      for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) s += Math.abs(a[(y + j) * w + x + i] - b[(y + j) * w + x + i] - off);
      worst = Math.max(worst, s / (CELL * CELL));
    }
  return worst;
}
export const SAME_MAX = 26;

/** Mã đọc được của hai ảnh khác hẳn nhau: chắc chắn là hai đơn khác nhau (cho lệch 2 ký tự do máy đọc nhầm) */
export const codesDiffer = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && !a.some((x) => b.some((y) => levenshtein(x, y) <= 2));
