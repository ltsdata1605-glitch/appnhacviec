/**
 * Trợ lý Bot LINE — hiểu câu nói tự nhiên tiếng Việt (có dấu hay không dấu), chạy hoàn toàn trong máy chủ của app.
 * Không gọi dịch vụ AI bên ngoài, không lưu nội dung tin nhắn. Phần THUẦN để kiểm thử: tests/linebot.unit.cjs
 *
 *  - "nhắc tôi 15h gọi khách Lan"            → nhắc việc cho chính mình
 *  - "mai em xin nghỉ vì đi khám"            → đơn nghỉ chờ duyệt
 *  - "ca của tôi tuần này", "mai em ca gì"   → lịch phân ca
 *  - "việc của tôi"                           → việc đang mở
 *  - "sp 123456"                              → ghi chú bán hàng theo mã sản phẩm
 *  - "DT 25tr5", "bán được 25.450.000", ảnh báo cáo → khen ghi nhận
 */
import { todayAt, vnDay } from './core';

const DAY = 86400000;
const MIN = 60000;

// ───────────────────────── Bỏ dấu, GIỮ ĐÚNG VỊ TRÍ ─────────────────────────
/**
 * Bỏ dấu + chữ thường nhưng giữ nguyên độ dài (mỗi ký tự thành đúng một ký tự),
 * để tìm trên bản không dấu rồi cắt đúng đoạn trên bản gốc có dấu.
 */
export function foldKeep(s: string): { orig: string; f: string } {
  const orig = String(s || '').normalize('NFC');
  let f = '';
  for (let i = 0; i < orig.length; i++) {
    const c = orig[i];
    const code = c.charCodeAt(0);
    if (code >= 0xd800 && code <= 0xdfff) {
      f += c; // nửa của emoji: giữ nguyên
      continue;
    }
    const x = c.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
    const one = x.length === 1 ? x : c.toLowerCase().length === 1 ? c.toLowerCase() : c;
    f += one === '\n' ? '\n' : /\s/.test(one) ? ' ' : one;
  }
  return { orig, f };
}

type Span = [number, number];
/** Chữ gốc tại vị trí có đúng dạng mong muốn không (phân biệt "tối"/"tôi", "nghỉ"/"nghĩ", "đt"/"DT") */
const origIs = (orig: string, at: number, re: RegExp) => re.test(orig.slice(at, at + 12));
/** Buổi trong ngày, bỏ qua "tôi" (đại từ) bị nhầm thành "tối" khi bỏ dấu */
function partIn(f: string, orig: string, from = 0): { part: 'sang' | 'trua' | 'chieu' | 'toi'; index: number; len: number } | null {
  const re = /\b(sang|trua|chieu|toi|dem)\b/g;
  re.lastIndex = from;
  let m: RegExpExecArray | null;
  while ((m = re.exec(f))) {
    if (m[1] === 'toi' && !origIs(orig, m.index, /^t[ốỐ]i/i)) continue;
    if (m[1] === 'sang' && !origIs(orig, m.index, /^s[áÁ]ng/i)) continue;
    return { part: m[1] === 'dem' ? 'toi' : (m[1] as 'sang' | 'trua' | 'chieu' | 'toi'), index: m.index, len: m[1].length };
  }
  return null;
}
const cutSpans = (orig: string, spans: Span[]) => {
  const sorted = [...spans].sort((a, b) => b[0] - a[0]);
  let out = orig;
  for (const [a, b] of sorted) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b);
  return out;
};
const tidy = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;!?\-–—]+|[\s,.:;!?\-–—]+$/g, '')
    .trim();

// ───────────────────────── Ngày ─────────────────────────
const VN = 7 * 3600000;
/** "YYYY-MM-DD" cộng n ngày */
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Thứ trong tuần theo giờ VN: 0 = Chủ nhật … 6 = Thứ bảy */
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Thứ Hai của tuần chứa ngày */
export const mondayOf = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));
export const WEEKDAY_NAMES = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
/** "Thứ 7 · 13/12" */
export const dayLabel = (day: string) => `${WEEKDAY_NAMES[weekdayOf(day)]} · ${day.slice(8)}/${day.slice(5, 7)}`;

const WD_WORD: Record<string, number> = { hai: 1, ba: 2, tu: 3, bon: 3, nam: 4, sau: 5, bay: 6 };

export interface DayHit {
  day: string;
  spans: Span[];
  /** Buổi trong ngày nếu có nói: sáng/trưa/chiều/tối */
  part?: 'sang' | 'trua' | 'chieu' | 'toi';
  week?: 'this' | 'next';
}

/** Tìm ngày trong câu (bản không dấu f, bản gốc orig để phân biệt "mốt" với "một") */
export function findDay(f: string, orig: string, now: number): DayHit | null {
  const today = vnDay(now);
  const spans: Span[] = [];
  let day: string | null = null;
  let part: DayHit['part'];
  let week: DayHit['week'];
  let m: RegExpExecArray | null;

  if ((m = /\b(tuan (nay|sau|toi))\b/.exec(f))) {
    week = m[2] === 'nay' ? 'this' : 'next';
    spans.push([m.index, m.index + m[0].length]);
  }
  if ((m = /\b(hom nay|bay gio)\b/.exec(f))) {
    day = today;
    spans.push([m.index, m.index + m[0].length]);
  } else if ((m = /\b(sang|trua|chieu|toi|dem) nay\b/.exec(f)) && partIn(f, orig, m.index)?.index === m.index) {
    day = today;
    part = partIn(f, orig, m.index)!.part;
    spans.push([m.index, m.index + m[0].length]);
  } else if ((m = /\b(ngay kia|ngay mot)\b/.exec(f))) {
    day = addDays(today, 2);
    spans.push([m.index, m.index + m[0].length]);
  } else if ((m = /\b(ngay mai|mai)\b/.exec(f))) {
    day = addDays(today, 1);
    spans.push([m.index, m.index + m[0].length]);
  } else if ((m = /\bmot\b/.exec(f)) && /^m[ốỐ]t$/i.test(orig.slice(m.index, m.index + 3))) {
    day = addDays(today, 2); // "mốt" (không phải "một")
    spans.push([m.index, m.index + 3]);
  }
  if (!day && (m = /\b(?:(?:thu|t) ?([2-7])|thu (hai|ba|tu|bon|nam|sau|bay)|(chu nhat|cn))\b/.exec(f))) {
    const wd = m[3] ? 0 : m[1] ? Number(m[1]) - 1 : WD_WORD[m[2]];
    const base = week === 'next' ? addDays(mondayOf(today), 7) : week === 'this' ? mondayOf(today) : null;
    if (base) day = addDays(base, (wd + 6) % 7);
    else {
      const diff = (wd - weekdayOf(today) + 7) % 7;
      day = addDays(today, diff);
    }
    spans.push([m.index, m.index + m[0].length]);
  }
  if (!day && (m = /\b(?:ngay )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/.exec(f))) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(today.slice(0, 4));
      let iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!m[3] && iso < addDays(today, -7)) {
        y += 1; // "5/1" nói vào tháng 12 là tháng 1 năm sau
        iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
      if (!Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) && new Date(`${iso}T00:00:00Z`).getUTCDate() === d) {
        day = iso;
        spans.push([m.index, m.index + m[0].length]);
      }
    }
  }
  if (!day && (m = /\bngay (\d{1,2})\b/.exec(f))) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) {
      let iso = `${today.slice(0, 8)}${String(d).padStart(2, '0')}`;
      if (iso < today) {
        const next = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), d));
        iso = next.toISOString().slice(0, 10);
      }
      day = iso;
      spans.push([m.index, m.index + m[0].length]);
    }
  }
  if (!day && week) day = week === 'next' ? addDays(mondayOf(today), 7) : today;
  if (!day) return null;
  if (!part) part = partIn(f, orig)?.part;
  return { day, spans, part, week };
}

// ───────────────────────── Giờ ─────────────────────────
export interface WhenHit {
  at: number;
  spans: Span[];
  /** Có nói giờ cụ thể không (không nói thì lấy giờ mặc định của buổi) */
  exact: boolean;
}
const PART_HOUR = { sang: 8, trua: 12, chieu: 14, toi: 19 } as const;

/** Thời điểm trong câu: "30 phút nữa", "2 tiếng nữa", "15h30", "3h chiều mai", "9 giờ sáng thứ 7", "17:00 20/12" */
export function findWhen(f: string, orig: string, now: number): WhenHit | null {
  let m: RegExpExecArray | null;
  if ((m = /\b(nua tieng|nua gio) nua\b/.exec(f))) return { at: now + 30 * MIN, spans: [[m.index, m.index + m[0].length]], exact: true };
  if ((m = /\b(\d{1,3}) ?(phut|ph|p|tieng|gio|h|g)( ruoi)? ?(nua|sau)\b/.exec(f))) {
    const n = Number(m[1]);
    const unit = /^(phut|ph|p)$/.test(m[2]) ? MIN : 60 * MIN;
    const add = n * unit + (m[3] && unit > MIN ? 30 * MIN : 0);
    if (add >= MIN && add <= 7 * DAY) return { at: now + add, spans: [[m.index, m.index + m[0].length]], exact: true };
  }
  const dh = findDay(f, orig, now);
  const spans: Span[] = dh ? [...dh.spans] : [];
  let h: number | null = null;
  let mm = 0;
  m = /\b(?:luc )?(\d{1,2}) ?(?:h|g|gio|:)(?: ?(\d{2}))?(?![a-z\d/])( ruoi)?/.exec(f);
  if (m && !/^ ?(phut|tieng|nua|sau)\b/.test(f.slice(m.index + m[0].length))) {
    h = Number(m[1]);
    mm = m[2] ? Number(m[2]) : m[3] ? 30 : 0;
    const near = partIn(f, orig, m.index + m[0].length);
    const own = near && near.index <= m.index + m[0].length + 1 ? near : null;
    if (own) spans.push([own.index, own.index + own.len]);
    const part = (own?.part || dh?.part || '') as string;
    if ((part === 'chieu' || part === 'toi' || part === 'dem') && h < 12) h += 12;
    if (part === 'trua' && h < 6) h += 12;
    if (h > 23 || mm > 59) h = null;
    else spans.push([m.index, m.index + m[0].length]);
  }
  if (h === null && !dh) return null;
  if (h === null) {
    const hour = PART_HOUR[dh!.part || 'sang'];
    const at = todayAt(Date.parse(`${dh!.day}T00:00:00Z`) - VN + 12 * 3600000, hour, 0);
    return { at, spans, exact: false };
  }
  let at: number;
  if (dh) at = todayAt(Date.parse(`${dh.day}T00:00:00Z`) - VN + 12 * 3600000, h, mm);
  else {
    at = todayAt(now, h, mm);
    // "3h" mà giờ sáng đã qua nhưng buổi chiều chưa tới: hiểu là 15h
    if (at <= now && h >= 1 && h < 12 && todayAt(now, h + 12, mm) > now) at = todayAt(now, h + 12, mm);
    else if (at <= now) at += DAY;
  }
  return { at, spans, exact: true };
}

// ───────────────────────── Số tiền ─────────────────────────
const MIN_AMOUNT = 100_000;
const MAX_AMOUNT = 5_000_000_000;
const num = (s: string) => Number(s.replace(',', '.'));

export interface AmountHit {
  value: number; // đồng
  index: number;
  end: number;
}
/**
 * Mọi số tiền trong câu (đơn vị đồng):
 * 25.450.000 · 25,450,000 · 25450000 · 25tr5 · 25,5tr · 25.5 triệu · 25 củ · 850k · 850 nghìn · 1ty2 · 1,2 tỷ
 */
export function findAmounts(f: string): AmountHit[] {
  const out: AmountHit[] = [];
  const taken: Span[] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  const push = (value: number, a: number, b: number) => {
    if (!free(a, b)) return;
    taken.push([a, b]);
    if (value >= MIN_AMOUNT && value <= MAX_AMOUNT) out.push({ value: Math.round(value), index: a, end: b });
  };
  let m: RegExpExecArray | null;
  const ty = /(\d+(?:[.,]\d+)?) ?(?:ty|ti)(?![a-z])(?:(\d{1,3})(?!\d|[.,]\d))?/g;
  while ((m = ty.exec(f))) push(num(m[1]) * 1e9 + (m[2] ? Number(`0.${m[2]}`) * 1e9 : 0), m.index, m.index + m[0].length);
  const tr = /(\d+(?:[.,]\d+)?) ?(?:tr|trieu|cu|m)(?![a-z])(?:(\d{1,3})(?!\d|[.,]\d))?/g;
  while ((m = tr.exec(f))) push(num(m[1]) * 1e6 + (m[2] ? Number(`0.${m[2]}`) * 1e6 : 0), m.index, m.index + m[0].length);
  const k = /(\d+(?:[.,]\d+)?) ?(?:k|nghin|ngan)(?![a-z])/g;
  while ((m = k.exec(f))) push(num(m[1]) * 1e3, m.index, m.index + m[0].length);
  const full = /(?<![\d.,])(\d{1,3}(?:([.,])\d{3})(?:\2\d{3})+|\d{6,10})(?![\d]|[.,]\d)(?: ?(?:d|vnd|dong))?/g;
  while ((m = full.exec(f))) push(Number(m[1].replace(/[.,]/g, '')), m.index, m.index + m[0].length);
  return out.sort((a, b) => a.index - b.index);
}

// ───────────────────────── Báo cáo bán hàng ─────────────────────────
const SALES_WORD = /\b(doanh thu|doanh so|tong doanh|dt|ban duoc|ban dc|ban ra|chot duoc|chot dc|chot|ra don|khai thac|tong tien|thanh tien|tong cong)\b/;
export interface SalesHit {
  amount: number; // đồng
  /** % hoàn thành chỉ tiêu nếu có */
  pct?: number;
  source: 'app' | 'text';
}
/**
 * Câu (hoặc chữ đọc từ ảnh) có phải báo cáo kết quả bán được không. Ưu tiên dòng có chữ "doanh thu"/"bán được"…;
 * dòng đó không có số thì xem dòng ngay sau.
 */
export function findSales(text: string): SalesHit | null {
  const { f } = foldKeep(text);
  let m: RegExpExecArray | null;
  // Tin "📊 BÁO CÁO KHAI THÁC … 💰 Doanh thu: 25,5 Tr" do app tạo
  if ((m = /doanh thu: ?(\d+(?:[.,]\d+)?) ?tr\b/.exec(f))) {
    const v = num(m[1]) * 1e6;
    if (v >= MIN_AMOUNT && v <= MAX_AMOUNT) return { amount: Math.round(v), source: 'app', pct: pctOf(f) };
  }
  if (!SALES_WORD.test(f)) return null;
  const lines = f.split(/\n/);
  const olines = foldKeep(text).orig.split(/\n/);
  for (let i = 0; i < lines.length; i++) {
    const w = SALES_WORD.exec(lines[i]);
    if (!w) continue;
    // "đt" là điện thoại, không phải doanh thu
    if (w[1] === 'dt' && origIs(olines[i] || '', w.index, /^[đĐ]/)) continue;
    // Chỉ lấy số SAU chữ khoá trên dòng đó; số trần ("DT 25.5", "doanh thu 25") hiểu là triệu
    const after = lines[i].slice(w.index + w[0].length);
    const hit = findAmounts(after)[0] || (/^(doanh thu|doanh so|tong doanh|dt)$/.test(w[1]) ? bareMillions(after) : null);
    if (hit) return { amount: hit.value, source: 'text', pct: pctOf(f) };
    const next = lines[i + 1] ? findAmounts(lines[i + 1])[0] : null;
    if (next) return { amount: next.value, source: 'text', pct: pctOf(f) };
  }
  return null;
}
function bareMillions(s: string): AmountHit | null {
  const m = /^[\s:=\-–]*(?:la |duoc |hom nay |nay )*(\d{1,3}(?:[.,]\d{1,2})?)(?=\s*$|\s*[!.,;)](?!\d)|\s+(?:roi|nhe|nha|a|ah|thoi|day|ne|nhen)\b)/.exec(s);
  if (!m) return null;
  const v = num(m[1]) * 1e6;
  return v >= MIN_AMOUNT && v <= MAX_AMOUNT ? { value: Math.round(v), index: m.index, end: m.index + m[0].length } : null;
}
function pctOf(f: string): number | undefined {
  const m = /(?:chi tieu|hoan thanh|\bht\b|kpi|target|muc tieu)[^\n%]{0,20}?(\d{1,3}(?:[.,]\d)?) ?%|(\d{1,3}(?:[.,]\d)?) ?% ?(?:chi tieu|kpi|target|muc tieu)/.exec(f);
  if (!m) return undefined;
  const v = Math.round(num(m[1] || m[2]));
  return v > 0 && v <= 500 ? v : undefined;
}

/** "25,45 triệu" · "850 nghìn" · "1,2 tỷ" */
export function moneyText(d: number): string {
  const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  if (d >= 1e9) return `${fmt(d / 1e9)} tỷ`;
  if (d >= 1e6) return `${fmt(d / 1e6)} triệu`;
  return `${fmt(d / 1e3)} nghìn`;
}

// ───────────────────────── Ý định ─────────────────────────
export type Intent =
  | { kind: 'greet' }
  | { kind: 'thanks' }
  | { kind: 'help' }
  | { kind: 'myTasks' }
  | { kind: 'remind'; at: number; title: string; exact: boolean }
  | { kind: 'remindAsk'; title: string } // muốn nhắc nhưng thiếu giờ
  | { kind: 'leave'; date: string; reason: string }
  | { kind: 'leaveAsk' } // xin nghỉ nhưng thiếu ngày
  | { kind: 'myShift'; date: string; week: boolean }
  | { kind: 'product'; code: string }
  | { kind: 'sales'; amount: number; pct?: number }
  | { kind: 'unknown' };

/** Mã sản phẩm: chữ in hoa + số + gạch, 3–30 ký tự */
export const productKey = (s: string) =>
  String(s || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(0, 30);

const FILLER = /^(?:(?:la|luc|vao|de|giup|dum|ho|voi|cho|nhe|nha|nhen|nghe|di|a|ah|ạ|em|toi|minh|anh|chi|con|tao|tui|nho|hay|ve|viec)\s+)+/;

export function understand(text: string, now: number): Intent {
  const { orig, f } = foldKeep(String(text || '').trim());
  const t = f.replace(/^(bot oi|bot|tro ly oi|tro ly)[\s,:!]*/, '');
  const off = f.length - t.length;
  if (!t) return { kind: 'greet' };
  let m: RegExpExecArray | null;

  // Báo cáo bán hàng (tin app tạo hoặc câu có "doanh thu"/"bán được" + số tiền)
  const sales = findSales(orig);
  if (sales && !/^(nhac|xin)\b/.test(t)) return { kind: 'sales', amount: sales.amount, pct: sales.pct };

  // Nhắc việc
  if ((m = /^(?:(?:nho |hay |dat |tao )?nhac(?: nho)?|hen gio)(?: (?:giup |dum |ho )?(?:toi|em|minh|anh|chi|tui|tao|con))?(?: (?:la|ve|viec|nhe|nha))?\b/.exec(t))) {
    const body = orig.slice(off + m[0].length);
    const bf = f.slice(off + m[0].length);
    const w = findWhen(bf, body, now);
    const rest = tidy(cutSpans(body, w?.spans || []).replace(/\s+/g, ' '));
    const { f: rf } = foldKeep(rest);
    const skip = FILLER.exec(rf)?.[0].length || 0;
    const title = tidy(rest.slice(skip).replace(/\s(nhé|nhe|nha|nhen|với|voi|giúp|giup|nhá|ạ)\s*[.!]*$/i, ''));
    if (!w) return { kind: 'remindAsk', title };
    if (w.at <= now) return { kind: 'remindAsk', title };
    return { kind: 'remind', at: w.at, title: title || 'Việc cần làm', exact: w.exact };
  }

  // Xin nghỉ
  const lv = /\b(xin (nghi|off|phep|vang)|nghi phep|bao nghi|cho (em|toi|minh|con) (nghi|off)|(em|toi|minh) (nghi|off)|dang ky nghi|xin day off)\b/.exec(t);
  // "nghĩ" (suy nghĩ) không phải "nghỉ"
  const nghiAt = lv ? lv[0].indexOf('nghi') : -1;
  if (lv && (nghiAt < 0 || origIs(orig, off + lv.index + nghiAt, /^ngh[ỉỈiI]/))) {
    if (/\b(ca (cua|toi|em)|lich lam)\b/.test(t)) {
      /* hỏi lịch, không phải xin nghỉ */
    } else {
      const dh = findDay(f, orig, now);
      const r = /\b(vi|do|tai vi|ly do|li do|boi vi|bi)\b/.exec(f);
      if (!dh) return { kind: 'leaveAsk' };
      // Lý do: phần sau "vì/do/lý do" (giữ chữ "bị" như "bị ốm"), bỏ phần ngày lỡ nằm trong đó
      const clean = cutSpans(orig, dh.spans);
      const reason = r ? tidy(clean.slice(r[1] === 'bi' ? r.index : r.index + r[0].length)) : '';
      if (dh.day < vnDay(now)) return { kind: 'leaveAsk' };
      return { kind: 'leave', date: dh.day, reason: reason.slice(0, 200) };
    }
  }

  // Phân ca ("cà", "cá", "cả" không phải "ca")
  const tc = t.replace(/\bca\b/g, (w: string, at: number) => (/^ca$/i.test(orig.slice(off + at, off + at + 2)) ? w : '##'));
  if (/\b(phan ca|lich ca|lich lam|lich truc|xep ca|di ca)\b|\bca (cua|gi|nao|may|lam|truc|sang|chieu|toi)\b|\b(lam|truc) ca\b|\bca\b.*\b(tuan|mai|nay|thu|toi|em|minh)\b/.test(tc)) {
    const dh = findDay(f, orig, now);
    const week = /\btuan\b/.test(t) || /\blich\b/.test(t) && !dh?.spans.length;
    return { kind: 'myShift', date: dh?.day || vnDay(now), week };
  }

  // Ghi chú sản phẩm
  if ((m = /^(?:sp|ma sp|ma|san pham|ghi chu|tra|tra cuu|xem)\s*[:#]?\s*([a-z0-9][a-z0-9._-]{2,29})$/.exec(t)) && /\d/.test(m[1])) {
    return { kind: 'product', code: productKey(orig.slice(off + m.index + m[0].length - m[1].length)) };
  }
  if (/^\d{6,14}$/.test(t)) return { kind: 'product', code: t };

  // Việc của tôi
  if (/\b(viec|cong viec|task|nhiem vu)\b/.test(t) && /\b(cua (toi|em|minh|tui|tao)|hom nay|con|chua|nao|gi|can lam|phai lam|dang mo)\b/.test(t)) return { kind: 'myTasks' };

  if (/^(cam on|cam ơn|thank|thanks|tks|thank you|ok cam on|camon|thanks bot|ty)\b/.test(t) || /\b(cam on|thank)\b/.test(t)) return { kind: 'thanks' };
  if (/^(chao|xin chao|hi|hello|alo|hey|helo|ê|e|yo)\b/.test(t) && t.length < 40) return { kind: 'greet' };
  if (/\b(giup|huong dan|lam (duoc )?gi|biet lam gi|cach dung|tro giup|help|menu)\b/.test(t)) return { kind: 'help' };
  return { kind: 'unknown' };
}

/**
 * Chat riêng: câu này có nên để Claude trả lời không (khi kho đã cài khoá AI)?
 * false = lệnh rõ ràng, trợ lý có sẵn làm ngay và miễn phí. Các mẫu nhận diện ở understand() khá rộng (chỉ cần có chữ "giúp",
 * "việc … gì", "chốt … 15tr"), nên câu hỏi dài hoặc câu hỏi có số tiền không coi là lệnh.
 */
export function wantsAI(text: string, now: number): boolean {
  const { f } = foldKeep(String(text || '').trim());
  const t = f.replace(/^(bot oi|bot|tro ly oi|tro ly)[\s,:!]*/, '').replace(/[\s.!?]+$/, '');
  const it = understand(text, now);
  switch (it.kind) {
    case 'remind':
    case 'leave':
    case 'product':
      return false;
    case 'help':
      return !/^(giup|help|menu|huong dan|cach dung|tro giup)(?: (?:toi|em|minh|voi|nhe|nha|su dung|dung bot))*$|^(?:ban |may |bot )?(?:biet )?lam (?:duoc )?(?:nhung )?gi(?: duoc)?$/.test(t);
    case 'myTasks':
    case 'myShift':
      return t.length > 40 || t.includes('\n');
    case 'sales':
      return /\?\s*$|\b(lam sao|tai sao|vi sao|the nao|bao nhieu|lam gi|nen|giup|viet)\b|\b(khong|ko|k|sao)$/.test(f.replace(/[\s.!]+$/, ''));
    default:
      return true; // trò chuyện, câu chưa hiểu, câu nhắc / xin nghỉ còn thiếu giờ, ngày (Claude hỏi lại và nhớ mạch chuyện)
  }
}

// ───────────────────────── Lời khen ─────────────────────────
export interface PraiseInput {
  name: string;
  amount: number;
  pct?: number;
  /** Người đầu tiên báo số trong ngày (cả kho) */
  first?: boolean;
  /** Lần báo thứ mấy trong ngày của người này */
  nth?: number;
  /** Hạng tháng của chính người này (chỉ hạng, không lộ doanh số người khác) */
  rank?: number | null;
  fromImage?: boolean;
  hour: number;
  seed: number;
}
const pick = <T>(arr: readonly T[], seed: number, salt = 0) => arr[Math.abs((seed + salt * 7919) | 0) % arr.length];
export function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** Tên gọi thân mật: "Nguyễn Thị Hoa" → "Hoa" */
export const callName = (full: string) => {
  const parts = String(full || '').trim().split(/\s+/);
  return parts[parts.length - 1] || 'bạn';
};

/** Lời khen như người thật: đổi câu theo mức doanh số, giờ trong ngày, lần báo, hạng tháng */
export function praiseText(p: PraiseInput): string {
  const n = callName(p.name);
  const amt = moneyText(p.amount);
  const tr = p.amount / 1e6;
  const openers = [`🎉 Tuyệt vời quá ${n} ơi!`, `👏 Đỉnh quá ${n}!`, `🔥 ${n} cháy quá!`, `💪 Giỏi lắm ${n}!`, `🌟 Xuất sắc ${n}!`, `🥳 Chúc mừng ${n}!`, `😍 Ôi ${n} làm tốt quá!`];
  const tiers: [number, readonly string[]][] = [
    [100, [`${amt} — con số cực khủng, cả kho phải nể! 🏆`, `${amt}! Kỷ lục mới đây rồi, phục thật sự 🏆`]],
    [50, [`${amt} — doanh số ấn tượng thật sự! 🚀`, `Chốt ${amt}, phong độ đỉnh cao luôn 🚀`]],
    [20, [`${amt} rồi, phong độ rất cao! 💯`, `${amt} — chốt đơn chắc tay quá 💯`, `Lên ${amt} rồi, quá đã! 💯`]],
    [5, [`${amt} — từng đơn chắc chắn, cứ thế phát huy nhé!`, `Đã có ${amt}, nhịp bán rất đều 👍`]],
    [0, [`${amt} — khởi đầu tốt rồi, cố thêm chút nữa nha!`, `Mở hàng ${amt}, đà này là ổn rồi 👍`]],
  ];
  const body = pick(tiers.find(([min]) => tr >= min)![1], p.seed, 1);
  const lines = [`${pick(openers, p.seed)} ${body}`];
  if (p.pct !== undefined) {
    if (p.pct >= 100) lines.push(`🎯 Vượt chỉ tiêu, đạt ${p.pct}% luôn — quá xịn!`);
    else if (p.pct >= 80) lines.push(`🎯 Đã đạt ${p.pct}% chỉ tiêu, còn chút xíu nữa thôi!`);
    else lines.push(`🎯 Đạt ${p.pct}% chỉ tiêu, cố lên nha, mình tin ${n} làm được!`);
  }
  if (p.first) lines.push(pick([`🥇 ${n} là người báo số đầu tiên hôm nay — mở hàng may mắn cho cả kho!`, `🥇 Báo số sớm nhất kho hôm nay, đúng là tấm gương!`], p.seed, 2));
  else if ((p.nth || 1) >= 3) lines.push(`📈 Lần báo thứ ${p.nth} hôm nay, cập nhật đều như vắt chanh 👍`);
  if (p.rank === 1) lines.push('👑 Đang dẫn đầu kho tháng này!');
  else if (p.rank && p.rank <= 3) lines.push(`📊 Đang trong top 3 của kho tháng này!`);
  const closers =
    p.hour >= 19
      ? ['Vất vả cả ngày rồi, nghỉ ngơi thật tốt nhé! 🌙', 'Ngày làm việc tuyệt vời, mai chiến tiếp nha! 🌙']
      : p.hour < 12
        ? ['Buổi sáng thuận lợi, chiều bùng nổ tiếp nhé! ☀️', 'Mở màn đẹp, cả ngày sẽ suôn sẻ! ☀️']
        : ['Cả nhóm cho một tràng pháo tay nào! 👏👏', 'Giữ lửa nhé, tối nay chốt thêm nhiều đơn! 🔥', `Cảm ơn ${n} đã cố gắng hết mình! ❤️`, 'Tiếp tục phát huy nha! 🚀'];
  lines.push(pick(closers, p.seed, 3));
  return lines.join('\n');
}

// ───────────────────────── Câu trả lời thường ─────────────────────────
export const ASSISTANT_HELP = [
  '🤖 Mình là trợ lý của kho. Bạn cứ nhắn tự nhiên, ví dụ:',
  '',
  '⏰ “nhắc tôi 15h gọi khách Lan” · “30 phút nữa nhắc kiểm kho”',
  '🌴 “mai em xin nghỉ vì đi khám” · “xin off thứ 7”',
  '🗓 “ca của tôi tuần này” · “mai em làm ca gì”',
  '✅ “việc của tôi hôm nay”',
  '🏷 “sp 123456” — xem ghi chú bán hàng của sản phẩm',
  '💰 “DT 25tr5” hoặc gửi ảnh báo cáo bán hàng vào nhóm — mình khen ngay!',
  '',
  'Gõ /hd để xem các lệnh nhóm. Mình không lưu nội dung tin nhắn hay hình ảnh của bạn.',
].join('\n');

export function greetText(name: string, hour: number, seed: number): string {
  const n = callName(name);
  const hi = hour < 11 ? `Chào buổi sáng ${n}! ☀️` : hour < 14 ? `Chào ${n}, trưa rồi nhớ ăn uống nha! 🍱` : hour < 18 ? `Chào ${n}, buổi chiều năng suất nhé! 💪` : `Chào ${n}, tối rồi vẫn chăm quá! 🌙`;
  return `${hi}\n${pick(['Hôm nay mình giúp gì được cho bạn?', 'Cần nhắc việc, xem ca hay xin nghỉ cứ nhắn mình nhé.', 'Bạn cần gì cứ nói tự nhiên, mình hiểu mà 😄'], seed)}`;
}
export function thanksText(seed: number): string {
  return pick(['Không có gì đâu! Cần gì cứ gọi mình nha 😊', 'Rất vui được giúp bạn! 🙌', 'Dạ, có gì cứ nhắn mình nhé! 💬'], seed);
}
export function unknownText(seed: number): string {
  return `${pick(['Mình chưa hiểu lắm 😅', 'Ui, câu này mình chưa rõ ý 🤔', 'Mình chưa bắt được ý bạn rồi 😅'], seed)}\nBạn thử nhắn kiểu: “nhắc tôi 15h gọi khách”, “mai em xin nghỉ”, “ca của tôi tuần này”, “việc của tôi”, “sp 123456”.\nGõ “giúp” để xem hết nhé.`;
}

/** Lấy mã PMH trong nhóm đang tắt: rủ người đó qua chat riêng với bot. Luôn có chữ "chat riêng" và cách nhắn "tk". */
export function privateHintText(name: string, botName: string, link: string, seed: number): string {
  const body = pick(
    [
      `Mã PMH (Event, Giờ Vàng…) mình cất riêng cho bạn nè 🎁\nQua chat riêng với ${botName}, nhắn "tk" là mình đưa mã liền nha 💕`,
      `Ở đây đông vui quá, mình ngại đưa mã lắm 🙈\nBạn qua chat riêng với ${botName} rồi nhắn "tk", mình mở kho mã PMH cho xem ngay nè 🎁`,
      `Suỵt 🤫 mã PMH là bí mật của hai đứa mình thôi!\nGhé chat riêng với ${botName}, nhắn "tk" để chọn mã nha 🥰`,
      `Mình đợi bạn bên chat riêng nè 🤗\nNhắn "tk" cho ${botName} là thấy còn mã PMH nào và lấy được luôn nha ✨`,
    ],
    seed,
  );
  return `@${name} ơi 💙\n${body}${link ? `\n👉 Bấm vào đây cho nhanh nè: ${link}` : ''}`;
}
