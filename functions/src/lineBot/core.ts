/**
 * Bot LINE Kho — phần THUẦN (không gọi Firebase, không gọi LINE) để kiểm thử trực tiếp: tests/linebot.unit.cjs
 *
 * Nguyên tắc (docs/BOT-LINE.md):
 *  - Chỉ dùng gói miễn phí: mọi phản hồi là REPLY (không tính hạn mức). Push là tính năng đặc biệt, mặc định tắt.
 *  - Không tag tên: bot luôn LIỆT KÊ TÊN bằng chữ.
 *  - Ba trạng thái mỗi người nhận: chưa phản hồi · đã đọc (bấm nút) · đã trả lời (nhắn tin / trả lời trong app).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// ───────────────────────── Thời gian (giờ Việt Nam) ─────────────────────────
const VN = 7 * 3600000;
const MIN = 60000;
export const hhmm = (ms: number) => new Date(ms + VN).toISOString().slice(11, 16);
export const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
export function vnMinutesOf(ms: number): number {
  const d = new Date(ms + VN);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
/** Mốc ms của giờ hh:mm hôm nay (giờ VN) */
export function todayAt(now: number, h: number, m: number): number {
  const d = new Date(now + VN);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - VN;
}
/** "10:38", "10:38 mai", "10:38 · 14/12" */
export function deadlineText(deadline: number, now: number): string {
  const day = vnDay(deadline);
  if (day === vnDay(now)) return hhmm(deadline);
  if (day === vnDay(now + 86400000)) return `${hhmm(deadline)} mai`;
  return `${hhmm(deadline)} · ${day.slice(8)}/${day.slice(5, 7)}`;
}
/** "còn 12 phút", "còn 1 giờ 5 phút", "quá hạn 3 phút" */
export function remainText(deadline: number, now: number): string {
  const diff = deadline - now;
  const mins = Math.max(1, Math.round(Math.abs(diff) / MIN));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const span = h ? `${h} giờ${m ? ` ${m} phút` : ''}` : `${m} phút`;
  return diff >= 0 ? `còn ${span}` : `quá hạn ${span}`;
}
/** "60p", "2 giờ", "1 giờ 30p" — độ dài hạn để hiện trên thẻ */
export function durationText(ms: number): string {
  const mins = Math.max(1, Math.round(ms / MIN));
  if (mins < 60) return `${mins}p`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} giờ ${m}p` : `${h} giờ`;
}
export function isQuiet(minutes: number, start = '22:00', end = '06:00'): boolean {
  const hm = (s: string) => {
    const [h, m] = s.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const s = hm(start);
  const e = hm(end);
  return s > e ? minutes >= s || minutes < e : minutes >= s && minutes < e;
}

// ───────────────────────── Chữ ─────────────────────────
/** Bỏ dấu, chữ thường, gộp khoảng trắng: "Yêu  Cầu" → "yeu cau" */
export function fold(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}
/** So tên: bỏ dấu, bỏ @ đầu, bỏ khoảng trắng và ký tự nối */
export const nameKey = (s: string) => fold(String(s || '').replace(/^@+/, '')).replace(/[\s_\-.]+/g, '');
export function clip(text: string, max: number): string {
  const t = String(text || '').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// ───────────────────────── Mã ─────────────────────────
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bỏ I, O, 0, 1 cho dễ đọc
export function newCode(len = 4): string {
  let out = '';
  for (const b of randomBytes(len)) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}
export const CODE_RE = /^[A-HJ-NP-Z2-9]{4,8}$/;
export const normCode = (s: string) => String(s || '').trim().toUpperCase().replace(/^#/, '');
/** Mã liên kết tài khoản: 6 chữ số */
export function newLinkCode(): string {
  const n = randomBytes(4).readUInt32BE(0) % 1000000;
  return String(n).padStart(6, '0');
}

// ───────────────────────── Chữ ký webhook ─────────────────────────
export function verifySignature(secret: string, body: Buffer | string, signature: string | undefined): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(signature, 'base64');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ───────────────────────── Tag trong tin của người dùng ─────────────────────────
export interface Mentionee {
  index: number;
  length: number;
  type?: 'user' | 'all';
  userId?: string;
  isSelf?: boolean;
}
/** Bỏ đoạn tag ra khỏi tin (vị trí theo UTF-16 như LINE đếm). Trả chữ còn lại và danh sách người được tag. */
export function splitMentions(text: string, mentionees: Mentionee[] = []): { text: string; people: { userId?: string; name: string }[]; all: boolean } {
  const list = [...mentionees].filter((m) => Number.isInteger(m.index) && m.length > 0).sort((a, b) => b.index - a.index);
  let out = String(text || '');
  const people: { userId?: string; name: string }[] = [];
  let all = false;
  for (const m of list) {
    const raw = out.slice(m.index, m.index + m.length);
    out = out.slice(0, m.index) + ' ' + out.slice(m.index + m.length);
    if (m.isSelf) continue; // tag chính bot
    if (m.type === 'all') {
      all = true;
      continue;
    }
    people.unshift({ userId: m.userId, name: raw.replace(/^@+/, '').trim() });
  }
  return { text: out, people, all };
}

// ───────────────────────── Hạn ─────────────────────────
const MAX_SPAN = 7 * 24 * 60 * MIN;
/**
 * Một từ có phải hạn không, nếu có thì trả mốc ms.
 * 60 · 60p · 90phut · 2h · 2g · 2gio · 17:00 · 17h30 · hetngay
 */
export function parseDeadline(token: string, now: number): number | null {
  const t = fold(token).replace(/\s+/g, '');
  if (!t) return null;
  let m = /^(\d{1,4})(p|ph|phut|m|min|')?$/.exec(t);
  if (m) {
    const mins = Number(m[1]);
    // Số trần nhỏ hơn 5 ("kho 2") là một phần tiêu đề, không phải hạn; viết rõ "2p" thì vẫn nhận
    const min = m[2] ? 1 : 5;
    return mins >= min && mins * MIN <= MAX_SPAN ? now + mins * MIN : null;
  }
  m = /^(\d{1,3})(h|g|gio|tieng)$/.exec(t);
  if (m) {
    const hrs = Number(m[1]);
    return hrs >= 1 && hrs * 60 * MIN <= MAX_SPAN ? now + hrs * 60 * MIN : null;
  }
  m = /^(\d{1,2})[:h](\d{2})$/.exec(t);
  if (m) {
    const h = Number(m[1]);
    const mm = Number(m[2]);
    if (h > 23 || mm > 59) return null;
    let at = todayAt(now, h, mm);
    if (at <= now) at += 86400000; // giờ hôm nay đã qua: hiểu là ngày mai
    return at;
  }
  if (t === 'hetngay' || t === 'cuoingay' || t === 'eod') return endOfDay(now);
  return null;
}
/** Hết ngày = 22:00 hôm nay; đã quá 21:00 thì lùi thành 60 phút nữa */
export function endOfDay(now: number): number {
  const at = todayAt(now, 22, 0);
  return at - now >= 60 * MIN ? at : now + 60 * MIN;
}

// ───────────────────────── Lệnh ─────────────────────────
export type Command =
  | { kind: 'request'; mode: 'reply' | 'ack'; title: string; body: string; deadline: number | null }
  | { kind: 'send'; code: string }
  | { kind: 'list' }
  | { kind: 'progress'; code: string | null }
  | { kind: 'nudge'; code: string | null }
  | { kind: 'close'; code: string | null }
  | { kind: 'task'; title: string; deadline: number | null }
  | { kind: 'approval'; body: string }
  | { kind: 'note'; body: string }
  | { kind: 'noteList' }
  | { kind: 'link'; code: string | null }
  | { kind: 'join' }
  | { kind: 'flush' }
  | { kind: 'id' }
  | { kind: 'help' };

const PREFIX = /^\s*[./!#]\s*/;

/** Tách dòng đầu (lệnh + tiêu đề + hạn) và phần nội dung (các dòng sau, bỏ dòng trống) */
function headAndBody(text: string): { head: string; body: string } {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const head = lines.shift() || '';
  return { head, body: lines.filter(Boolean).join('\n') };
}

/** Tiêu đề + hạn: từ cuối dòng đầu là hạn nếu đúng mẫu */
function titleAndDeadline(rest: string, now: number): { title: string; deadline: number | null } {
  const words = rest.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    const d = parseDeadline(words[words.length - 1], now);
    if (d !== null) return { title: words.slice(0, -1).join(' '), deadline: d };
  }
  return { title: words.join(' '), deadline: null };
}

/**
 * Nhận diện lệnh. `text` là tin đã bỏ phần tag (xem splitMentions). Trả null nếu không phải lệnh của bot.
 * Tiền tố / . ! # đều được; không phân biệt hoa thường, có dấu hay không dấu.
 */
export function parseCommand(text: string, now: number): Command | null {
  if (!PREFIX.test(text)) return null;
  const { head, body } = headAndBody(String(text).replace(PREFIX, ''));
  const words = head.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  // Từ khoá có thể viết rời: "yêu cầu", "xác nhận", "xin phép", "liên kết", "tiến độ", "tham gia"
  const two = fold(words.slice(0, 2).join(''));
  const one = fold(words[0]);
  let key = one;
  let restWords = words.slice(1);
  const joined = ['yeucau', 'xacnhan', 'xinphep', 'lienket', 'tiendo', 'thamgia', 'huongdan', 'giaoviec'];
  if (joined.includes(two) && !joined.includes(one)) {
    key = two;
    restWords = words.slice(2);
  }
  const rest = restWords.join(' ').trim();
  const firstArg = restWords[0] ? normCode(restWords[0]) : '';
  const codeArg = CODE_RE.test(firstArg) ? firstArg : null;

  switch (key) {
    case 'yeucau':
    case 'yc': {
      const td = titleAndDeadline(rest, now);
      if (!td.title && !body) return null;
      return { kind: 'request', mode: 'reply', title: td.title || clip(body, 60), body: td.title ? body : '', deadline: td.deadline };
    }
    case 'xacnhan': {
      const td = titleAndDeadline(rest, now);
      if (!td.title && !body) return null;
      return { kind: 'request', mode: 'ack', title: td.title || clip(body, 60), body: td.title ? body : '', deadline: td.deadline ?? endOfDay(now) };
    }
    case 'gui':
      return codeArg ? { kind: 'send', code: codeArg } : null;
    case 'ds':
    case 'danhsach':
      return { kind: 'list' };
    case 'tiendo':
    case 'td':
      return { kind: 'progress', code: codeArg };
    case 'nhac':
      return { kind: 'nudge', code: codeArg };
    case 'dong':
      return { kind: 'close', code: codeArg };
    case 'viec':
    case 'giaoviec': {
      const td = titleAndDeadline(rest, now);
      const title = td.title || clip(body, 120);
      return title ? { kind: 'task', title, deadline: td.deadline } : null;
    }
    case 'xinphep': {
      const all = [rest, body].filter(Boolean).join('\n').trim();
      return all ? { kind: 'approval', body: all } : null;
    }
    case 'ghi': {
      if (/^ds$/i.test(rest) && !body) return { kind: 'noteList' };
      const all = [rest, body].filter(Boolean).join('\n').trim();
      return all ? { kind: 'note', body: all } : null;
    }
    case 'lienket': {
      if (!restWords.length && !body) return { kind: 'link', code: null }; // chưa có mã: bot gửi nút liên kết
      const code = (restWords[0] || '').replace(/\D/g, '');
      return code.length === 6 ? { kind: 'link', code } : null;
    }
    case 'thamgia':
      return { kind: 'join' };
    case 'xong':
    case 'doc':
      return { kind: 'flush' };
    case 'id':
    case 'groupid':
    case 'lineid':
      return { kind: 'id' };
    case 'hd':
    case 'help':
    case 'huongdan':
      return { kind: 'help' };
    default:
      return null;
  }
}

// ───────────────────────── Yêu cầu có hạn ─────────────────────────
export interface Target {
  /** lineUserId; "n:<tên>" khi chỉ biết tên (LINE không gửi kèm mã người được tag) */
  key: string;
  name: string;
  uid?: string | null; // tài khoản app đã liên kết
}
export interface Answer {
  name: string;
  read?: number; // bấm "Xác nhận đã đọc"
  replied?: number; // nhắn trả lời
  text?: string;
  late?: boolean;
  via?: 'line' | 'app';
  uid?: string | null;
}
export type RequestStatus = 'draft' | 'open' | 'closed' | 'cancelled';
export interface RequestDoc {
  id: string;
  code: string;
  storeCode: string;
  groupId: string;
  groupName?: string;
  mode: 'reply' | 'ack';
  title: string;
  body: string;
  /** Hạn tuyệt đối; bản nháp hẹn theo độ dài thì dùng durationMin, tính hạn khi gửi */
  deadline: number;
  durationMin?: number | null;
  openedAt?: number;
  createdAt: number;
  createdByKey: string; // lineUserId hoặc "uid:<uid>"
  createdByName: string;
  createdByUid?: string | null;
  targets: Target[];
  targetUids: string[];
  /** Không biết trước người nhận: ai trong nhóm phản hồi cũng được ghi nhận */
  openAudience?: boolean;
  answers: Record<string, Answer>;
  status: RequestStatus;
  cardMessageIds?: string[];
  push?: boolean; // tạo kèm nhắc push đặc biệt (chỉ chạy khi bot và nhóm cũng bật)
  reminded?: { appBefore?: number; appAfter?: number; nudgeBefore?: number; nudgeAfter?: number; pushBefore?: number; pushSkip?: string };
  closedAt?: number | null;
  closedByName?: string | null;
}

/** Firestore không cho dấu chấm, dấu gạch chéo trong tên trường; mã LINE an toàn, còn "n:<tên>" thì làm sạch */
export const answerKey = (key: string) => key.replace(/[.\/\[\]*`~]/g, '_');

/** Người gửi tin ứng với người nhận nào của yêu cầu (theo mã LINE, hoặc theo tên khi chỉ biết tên) */
export function matchTarget(req: Pick<RequestDoc, 'targets'>, senderKey: string, senderName: string): Target | null {
  const byKey = req.targets.find((t) => t.key === senderKey);
  if (byKey) return byKey;
  const nk = nameKey(senderName);
  if (!nk) return null;
  return req.targets.find((t) => t.key.startsWith('n:') && nameKey(t.name) === nk) || null;
}

export type Status = 'pending' | 'read' | 'replied';
export function statusOf(req: Pick<RequestDoc, 'answers' | 'mode'>, key: string): Status {
  const a = req.answers?.[answerKey(key)];
  if (!a) return 'pending';
  if (a.replied || (req.mode === 'ack' && a.read)) return 'replied';
  return a.read ? 'read' : 'pending';
}

export interface Progress {
  replied: string[];
  read: string[];
  pending: string[];
  total: number;
  done: number; // đã hoàn thành theo loại yêu cầu (trả lời; với loại chỉ xác nhận: đã bấm)
}
export function progressOf(req: Pick<RequestDoc, 'answers' | 'mode' | 'targets' | 'openAudience'>): Progress {
  const replied: string[] = [];
  const read: string[] = [];
  const pending: string[] = [];
  const seen = new Set<string>();
  for (const t of req.targets) {
    seen.add(answerKey(t.key));
    const st = statusOf(req, t.key);
    (st === 'replied' ? replied : st === 'read' ? read : pending).push(t.name);
  }
  // Người ngoài danh sách đã phản hồi (yêu cầu không biết trước người nhận)
  for (const [k, a] of Object.entries(req.answers || {})) {
    if (seen.has(k)) continue;
    if (a.replied || (req.mode === 'ack' && a.read)) replied.push(a.name);
    else if (a.read) read.push(a.name);
  }
  const total = req.openAudience ? replied.length + read.length + pending.length : req.targets.length;
  return { replied, read, pending, total, done: replied.length };
}

/** Ghi "đã đọc". Trả bản ghi mới, hoặc null nếu không phải người nhận / đã đọc rồi. */
export function applyRead(
  req: Pick<RequestDoc, 'targets' | 'answers' | 'openAudience' | 'deadline'>,
  senderKey: string,
  senderName: string,
  now: number,
  via: 'line' | 'app' = 'line',
): { key: string; target: Target; answer: Answer } | null {
  const t = matchTarget(req, senderKey, senderName) || (req.openAudience ? { key: senderKey, name: senderName } : null);
  if (!t) return null;
  const k = answerKey(t.key);
  const cur = req.answers?.[k];
  if (cur?.read) return null;
  return { key: k, target: t, answer: { ...(cur || {}), name: t.name || senderName, read: now, via, ...(now > req.deadline && !cur ? { late: true } : {}) } };
}

/** Ghi "đã trả lời" kèm nội dung. Người đã trả lời rồi thì nội dung mới nối thêm (tối đa 500 ký tự). */
export function applyReply(
  req: Pick<RequestDoc, 'targets' | 'answers' | 'openAudience' | 'deadline'>,
  senderKey: string,
  senderName: string,
  text: string,
  now: number,
  via: 'line' | 'app' = 'line',
): { key: string; target: Target; answer: Answer } | null {
  const t = matchTarget(req, senderKey, senderName) || (req.openAudience ? { key: senderKey, name: senderName } : null);
  if (!t) return null;
  const k = answerKey(t.key);
  const cur = req.answers?.[k];
  const clean = clip(text, 300);
  const merged = cur?.text ? clip(`${cur.text}\n${clean}`, 500) : clean;
  return {
    key: k,
    target: t,
    answer: { ...(cur || {}), name: t.name || senderName, read: cur?.read || now, replied: cur?.replied || now, text: merged, via, late: cur?.replied ? cur.late : now > req.deadline },
  };
}

/**
 * Tin nhắn thường trong nhóm là câu trả lời cho yêu cầu nào:
 *  1. Trích dẫn thẻ yêu cầu → đúng yêu cầu đó.
 *  2. Ngược lại: yêu cầu mở gần nhất (loại cần trả lời) mà người này là người nhận và chưa trả lời.
 */
export function pickRequestForReply(
  open: Pick<RequestDoc, 'id' | 'mode' | 'targets' | 'answers' | 'openAudience' | 'cardMessageIds' | 'openedAt' | 'createdAt' | 'createdByKey'>[],
  senderKey: string,
  senderName: string,
  quotedMessageId?: string | null,
): string | null {
  if (quotedMessageId) {
    const q = open.find((r) => r.cardMessageIds?.includes(quotedMessageId));
    if (q && q.createdByKey !== senderKey) return q.id;
  }
  const cands = open
    .filter((r) => r.mode === 'reply' && r.createdByKey !== senderKey)
    .filter((r) => {
      const t = matchTarget(r, senderKey, senderName);
      if (t) return statusOf(r, t.key) !== 'replied';
      return !!r.openAudience && !r.answers?.[answerKey(senderKey)]?.replied;
    })
    // Người có tên trong danh sách được ưu tiên hơn yêu cầu không biết trước người nhận
    .sort((a, b) => Number(!!a.openAudience) - Number(!!b.openAudience) || (b.openedAt || b.createdAt) - (a.openedAt || a.createdAt));
  return cands[0]?.id || null;
}

// ───────────────────────── Nhắc ─────────────────────────
/** Nhắc trước hạn khi còn 25% thời gian, trong khoảng 5–15 phút */
export function leadMs(openedAt: number, deadline: number): number {
  const span = Math.max(0, deadline - openedAt);
  return Math.min(15 * MIN, Math.max(5 * MIN, Math.round(span * 0.25)));
}
export function phaseOf(req: Pick<RequestDoc, 'deadline' | 'openedAt' | 'createdAt'>, now: number): 'early' | 'before' | 'after' {
  if (now >= req.deadline) return 'after';
  return now >= req.deadline - leadMs(req.openedAt || req.createdAt, req.deadline) ? 'before' : 'early';
}

/** Danh sách tên, mỗi người một dòng "- Tên" (như ảnh mẫu). Quá nhiều thì rút gọn. */
export function nameLines(names: string[], max = 40): string {
  const shown = names.slice(0, max).map((n) => `- ${clip(n, 40)}`);
  if (names.length > max) shown.push(`… và ${names.length - max} người khác`);
  return shown.join('\n');
}
export const nameList = (names: string[], max = 40) =>
  names.length ? names.slice(0, max).map((n) => clip(n, 30)).join(', ') + (names.length > max ? ` … +${names.length - max}` : '') : '—';

/** Lời nhắc liệt kê người chưa phản hồi. null nếu ai cũng đã phản hồi. */
export function nudgeText(req: Pick<RequestDoc, 'title' | 'code' | 'deadline' | 'answers' | 'mode' | 'targets' | 'openAudience'>, now: number): string | null {
  const p = progressOf(req);
  const waiting = req.mode === 'ack' ? p.pending : [...p.read, ...p.pending];
  if (!waiting.length) return null;
  const over = now >= req.deadline;
  const head = over
    ? `⌛ ĐÃ HẾT HẠN (${clip(req.title, 60)} - Hạn: ${hhmm(req.deadline)}):`
    : `⏰ NHẮC NHỞ SẮP HẾT GIỜ (${clip(req.title, 60)} - Hạn: ${hhmm(req.deadline)}):`;
  const what = req.mode === 'ack' ? 'xác nhận' : 'phản hồi';
  return [
    head,
    `Vẫn chưa thấy ${waiting.length}/${p.total} người sau ${what}:`,
    nameLines(waiting),
    over ? '👉 Vui lòng phản hồi ngay!' : '👉 Vui lòng phản hồi gấp!',
    `(mã ${req.code})`,
  ].join('\n');
}

/** Tiến độ đầy đủ theo 3 trạng thái */
export function progressText(req: Pick<RequestDoc, 'title' | 'code' | 'deadline' | 'answers' | 'mode' | 'targets' | 'openAudience' | 'status'>, now: number): string {
  const p = progressOf(req);
  const state = req.status === 'open' ? `⏱ Hạn ${deadlineText(req.deadline, now)} · ${remainText(req.deadline, now)}` : req.status === 'cancelled' ? '🚫 Đã huỷ' : `🔒 Đã đóng · hạn ${deadlineText(req.deadline, now)}`;
  const lines = [`📊 TIẾN ĐỘ: ${clip(req.title, 80)} (mã ${req.code})`, state, `Hoàn thành ${p.done}/${p.total}`];
  if (req.mode === 'ack') {
    lines.push(`✅ Đã xác nhận (${p.replied.length}): ${nameList(p.replied)}`);
    lines.push(`⏳ Chưa xác nhận (${p.pending.length}): ${nameList(p.pending)}`);
  } else {
    lines.push(`✅ Đã trả lời (${p.replied.length}): ${nameList(p.replied)}`);
    lines.push(`👁 Đã đọc, chưa trả lời (${p.read.length}): ${nameList(p.read)}`);
    lines.push(`⏳ Chưa phản hồi (${p.pending.length}): ${nameList(p.pending)}`);
  }
  return lines.join('\n');
}

export function listText(reqs: Pick<RequestDoc, 'title' | 'code' | 'deadline' | 'answers' | 'mode' | 'targets' | 'openAudience'>[], now: number): string {
  if (!reqs.length) return '📋 Nhóm chưa có yêu cầu nào đang mở.';
  const rows = reqs.slice(0, 10).map((r, i) => {
    const p = progressOf(r);
    return `${i + 1}. ${clip(r.title, 50)} · ${p.done}/${p.total} · hạn ${hhmm(r.deadline)} (mã ${r.code})`;
  });
  return ['📋 YÊU CẦU ĐANG MỞ', ...rows, '', 'Gõ /tiendo <mã> để xem tên từng người, /nhac <mã> để nhắc.'].join('\n');
}

// ───────────────────────── Push đặc biệt ─────────────────────────
export interface Quota {
  limit: number | null; // null: không đọc được (coi như không đủ)
  used: number | null;
}
/**
 * Có được push không. Mặc định từ chối. Chỉ cho phép khi:
 *  bot bật + nhóm bật + yêu cầu bật + ngoài giờ yên lặng + còn hạn mức ≥ số người trong nhóm + dự trữ.
 */
export function pushDecision(o: {
  botEnabled: boolean;
  groupEnabled: boolean;
  requestEnabled: boolean;
  quiet: boolean;
  quota: Quota;
  recipients: number | null;
  reserve: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!o.botEnabled) return { ok: false, reason: 'Bot chưa bật push đặc biệt' };
  if (!o.groupEnabled) return { ok: false, reason: 'Nhóm chưa bật push đặc biệt' };
  if (!o.requestEnabled) return { ok: false, reason: 'Yêu cầu không chọn push' };
  if (o.quiet) return { ok: false, reason: 'Đang giờ yên lặng' };
  if (o.quota.limit === null || o.quota.used === null) return { ok: false, reason: 'Không đọc được hạn mức' };
  if (!o.recipients || o.recipients < 1) return { ok: false, reason: 'Không biết số thành viên nhóm' };
  const left = o.quota.limit - o.quota.used;
  if (left < o.recipients + Math.max(0, o.reserve)) return { ok: false, reason: `Hạn mức còn ${left}, cần ${o.recipients} + dự trữ ${o.reserve}` };
  return { ok: true };
}

// ───────────────────────── Cấu hình nhóm ─────────────────────────
export interface GroupFeatures {
  requests: boolean; // /yeucau, /gui, /ds, /tiendo, /nhac, /dong
  ack: boolean; // /xacnhan
  tasks: boolean; // /viec
  approvals: boolean; // /xinphep
  notes: boolean; // /ghi
  nudge: boolean; // nhắc ghép khi có người nhắn gần/quá hạn
  managersOnly: boolean; // chỉ quản lý (đã liên kết) được tạo yêu cầu
  capture: boolean; // Tự thu: bot lưu tin của nhóm để AI lọc thành nháp triển khai (mặc định tắt)
  tagOnly: boolean; // chỉ trò chuyện / khen khi được tag bot (lệnh, PMH, từ khoá, thẻ yêu cầu vẫn chạy)
  praise: boolean; // khen ghi nhận khi có người báo kết quả bán hàng (chữ hoặc ảnh) + gọi "bot ơi …"
  pmhStock: boolean; // "tk": thẻ tồn kho PMH
  pmhIssue: boolean; // xin mã: chạm thẻ tồn kho, form xin PMH, "cp", lệnh DUYỆT
  pmhCancel: boolean; // "huy <mã>": trả mã về kho
  pmhLookup: boolean; // dán 1 mã: tra đã dùng chưa
  pmhFilter: boolean; // lọc mã đứng tên mình từ tin chuyển tiếp ("lọc …" trong nhóm), "csd"
  keywords: boolean; // Chat BOT: trả lời theo thư viện từ khoá
  tagGroups: boolean; // /nhom, @tên-nhóm
}
export const DEFAULT_FEATURES: GroupFeatures = { requests: true, ack: true, tasks: true, approvals: true, notes: true, nudge: true, managersOnly: false, praise: true, pmhStock: true, pmhIssue: true, pmhCancel: true, pmhLookup: true, pmhFilter: true, keywords: true, tagGroups: true, capture: false, tagOnly: true };
export const withDefaults = (f?: Partial<GroupFeatures> | null): GroupFeatures => ({ ...DEFAULT_FEATURES, ...(f || {}) });
export function featureOf(cmd: Command): keyof GroupFeatures | null {
  switch (cmd.kind) {
    case 'request':
      return cmd.mode === 'ack' ? 'ack' : 'requests';
    case 'send':
    case 'list':
    case 'progress':
    case 'nudge':
    case 'close':
      return 'requests';
    case 'task':
      return 'tasks';
    case 'approval':
      return 'approvals';
    case 'note':
    case 'noteList':
      return 'notes';
    default:
      return null;
  }
}

// ───────────────────────── Thẻ Flex ─────────────────────────
export const COLORS = {
  request: { header: '#0A84FF', soft: '#EAF3FF', ink: '#0B2545' },
  ack: { header: '#5E5CE6', soft: '#EFEFFF', ink: '#1E1B4B' },
  approval: { header: '#BF5AF2', soft: '#F7EEFF', ink: '#3B0A57' },
  task: { header: '#30A46C', soft: '#EAF7EF', ink: '#0F3D24' },
} as const;

/** Dữ liệu nút bấm (tối đa 300 ký tự theo LINE) */
export type Postback = { a: 'read'; r: string } | { a: 'prog'; r: string } | { a: 'apr'; id: string; d: 'ok' | 'no' };
export function parsePostback(data: string): Postback | null {
  try {
    const p = JSON.parse(String(data || ''));
    if ((p?.a === 'read' || p?.a === 'prog') && typeof p.r === 'string' && p.r.length <= 40) return { a: p.a, r: p.r };
    if (p?.a === 'apr' && typeof p.id === 'string' && p.id.length <= 40 && (p.d === 'ok' || p.d === 'no')) return { a: 'apr', id: p.id, d: p.d };
  } catch {
    /* không phải nút của bot */
  }
  return null;
}

const text = (t: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: t || ' ', wrap: true, ...extra });
const row = (icon: string, value: string, color = '#334155') => ({
  type: 'box',
  layout: 'baseline',
  spacing: 'sm',
  contents: [text(icon, { flex: 0, size: 'sm' }), text(value, { size: 'sm', color, flex: 1 })],
});
const button = (label: string, data: string, displayText: string, style: 'primary' | 'secondary', color?: string) => ({
  type: 'button',
  style,
  height: 'sm',
  ...(color ? { color } : {}),
  action: { type: 'postback', label: clip(label, 20), data, displayText: clip(displayText, 300) },
});

/** Thẻ yêu cầu gửi vào nhóm: tiêu đề, hạn, số người, nút Đã đọc & Tiến độ */
export function requestFlex(req: Pick<RequestDoc, 'id' | 'code' | 'mode' | 'title' | 'body' | 'deadline' | 'openedAt' | 'targets' | 'openAudience' | 'createdByName'>, now: number) {
  const c = req.mode === 'ack' ? COLORS.ack : COLORS.request;
  const span = durationText(req.deadline - (req.openedAt || now));
  const who = req.openAudience || !req.targets.length ? 'mọi người trong nhóm' : `${req.targets.length} người`;
  const hint = req.mode === 'ack' ? '👇 Bấm nút để xác nhận đã nhận!' : '💬 Bấm Đã đọc & trả lời bằng tin nhắn!';
  const names = !req.openAudience && req.targets.length ? `Cần phản hồi: ${nameList(req.targets.map((t) => t.name), 25)}` : '';
  return {
    type: 'flex',
    altText: clip(`📌 ${req.title} · Hạn ${hhmm(req.deadline)} · ${hint}`, 390),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'horizontal',
        backgroundColor: c.header,
        paddingAll: '12px',
        contents: [
          text(`📌 ${clip(req.title, 80)}`, { color: '#FFFFFF', weight: 'bold', size: 'md', flex: 1 }),
          text(req.code, { color: '#FFFFFF', size: 'xs', flex: 0, align: 'end', gravity: 'center' }),
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '12px',
        contents: [
          row('⏱️', `Hạn: ${span} (đến ${deadlineText(req.deadline, now)}) · ${who}`, c.ink),
          row('💬', hint, c.ink),
          ...(req.body ? [{ type: 'box', layout: 'vertical', backgroundColor: c.soft, cornerRadius: 'md', paddingAll: '8px', contents: [text(clip(req.body, 900), { size: 'sm', color: c.ink })] }] : []),
          ...(names ? [text(names, { size: 'xs', color: '#64748B' })] : []),
          text(`Người tạo: ${clip(req.createdByName, 40)}`, { size: 'xxs', color: '#94A3B8' }),
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '12px',
        contents: [
          button(req.mode === 'ack' ? '✅ Đã nhận' : '👁 Xác nhận đã đọc', JSON.stringify({ a: 'read', r: req.id }), req.mode === 'ack' ? `✅ Đã nhận (${req.code})` : `👁 Đã đọc (${req.code})`, 'primary', c.header),
          button('📊 Tiến độ', JSON.stringify({ a: 'prog', r: req.id }), `📊 Tiến độ ${req.code}`, 'secondary'),
        ],
      },
    },
  };
}

export interface ApprovalDoc {
  id: string;
  code: string;
  storeCode: string;
  groupId: string;
  body: string;
  requesterKey: string;
  requesterName: string;
  requesterUid?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  decidedByName?: string | null;
  decidedByUid?: string | null;
  decidedAt?: number | null;
  log: { at: number; who: string; action: string }[];
  createdAt: number;
}

export function approvalFlex(a: Pick<ApprovalDoc, 'id' | 'code' | 'body' | 'requesterName'>) {
  const c = COLORS.approval;
  return {
    type: 'flex',
    altText: clip(`📝 Xin duyệt: ${a.body}`, 390),
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'horizontal',
        backgroundColor: c.header,
        paddingAll: '12px',
        contents: [text('📝 XIN DUYỆT', { color: '#FFFFFF', weight: 'bold', size: 'md', flex: 1 }), text(a.code, { color: '#FFFFFF', size: 'xs', flex: 0, align: 'end', gravity: 'center' })],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '12px',
        contents: [
          row('👤', a.requesterName, c.ink),
          { type: 'box', layout: 'vertical', backgroundColor: c.soft, cornerRadius: 'md', paddingAll: '8px', contents: [text(clip(a.body, 900), { size: 'sm', color: c.ink, weight: 'bold' })] },
          text('Chỉ quản lý của kho (đã liên kết tài khoản app) được duyệt.', { size: 'xxs', color: '#94A3B8' }),
        ],
      },
      footer: {
        type: 'box',
        layout: 'horizontal',
        spacing: 'sm',
        paddingAll: '12px',
        contents: [
          button('Duyệt', JSON.stringify({ a: 'apr', id: a.id, d: 'ok' }), `✅ Duyệt ${a.code}`, 'primary', c.header),
          button('Từ chối', JSON.stringify({ a: 'apr', id: a.id, d: 'no' }), `❌ Từ chối ${a.code}`, 'secondary'),
        ],
      },
    },
  };
}

/** Chuyển trạng thái duyệt: chỉ "pending" mới quyết được; không tự duyệt cho mình */
export function decide(a: Pick<ApprovalDoc, 'status' | 'requesterKey' | 'requesterUid'>, deciderKey: string, deciderUid: string | null, d: 'ok' | 'no'):
  | { ok: true; status: 'approved' | 'rejected' }
  | { ok: false; reason: 'already' | 'self' } {
  if (a.status !== 'pending') return { ok: false, reason: 'already' };
  if (a.requesterKey === deciderKey || (!!deciderUid && a.requesterUid === deciderUid)) return { ok: false, reason: 'self' };
  return { ok: true, status: d === 'ok' ? 'approved' : 'rejected' };
}

// ───────────────────────── Hướng dẫn ─────────────────────────
export const HELP_TEXT = [
  '🤖 BOT LINE KHO — LỆNH',
  '',
  '📌 Yêu cầu có hạn',
  '/yeucau <tiêu đề> [hạn] @người…',
  '  hạn: 60 · 90p · 2h · 17:00 · hetngay (mặc định 60 phút)',
  '/xacnhan <nội dung> [hạn] — chỉ cần bấm Đã nhận',
  '/ds — yêu cầu đang mở',
  '/tiendo [mã] — ai đã/chưa phản hồi',
  '/nhac [mã] — liệt kê người chưa phản hồi',
  '/dong [mã] — đóng sớm',
  '',
  '🧩 Làm việc nhóm',
  '/viec <việc> [hạn] [@một người] — tạo việc trong app Nhắc việc',
  '/xinphep <nội dung> — xin quản lý duyệt',
  '/ghi <nội dung> · /ghi ds — ghi nhanh',
  '',
  '📥 Triển khai (quản lý)',
  'Chuyển tiếp tin triển khai (chữ, ảnh, PDF) cho bot trong chat riêng.',
  '/xong — đọc ngay, không chờ 2 phút. Nháp hiện trong app: Bot LINE › Triển khai',
  '',
  '🤖 Trợ lý (nói tự nhiên)',
  'Trong chat riêng cứ nhắn bình thường: “nhắc tôi 15h gọi khách”, “mai em xin nghỉ”, “ca của tôi tuần này”, “việc của tôi”.',
  'Trong nhóm: tag @bot để hỏi, nhờ việc hay báo doanh thu (bot chỉ trò chuyện khi được tag) 🎉',
  '',
  '🎁 PMH / Coupon',
  'Dán mã đơn hàng vào chat riêng, chạm loại PMH là có mã từ admintnb.com (khi kho đã bật); thêm tên hãng sau mã đơn để lọc',
  'Lấy sai loại: huy <MĐH> rồi chọn lại · csd — PMH chưa sử dụng, gửi mã đơn để lấy',
  'pmh — bảng các loại PMH và số phiếu còn · hd — cách lấy PMH từng bước (chat riêng) · hdpmh — kèm lệnh Coupon',
  'tk — tồn kho, chạm sản phẩm để nhận mã · cp — cú pháp xin mã',
  'Form: “📝 FORM MẪU LẤY PMH / Loại PMH: … / MĐH Áp dụng: …”',
  'huy <mã|MĐH> — trả mã · dán 1 mã — tra đã dùng chưa',
  'Chat riêng: chuyển tiếp tin gộp phát mã để lọc mã của bạn · csd · /tenloc',
  'Người duyệt: DUYỆT · DUYỆT <MĐH>',
  '',
  '👥 Nhóm vai trò',
  '/nhom vao <tên> · /nhom ra <tên> · /nhom ds — gọi cả nhóm: @tên-nhóm nội dung',
  '',
  '🔗 Khác',
  '/lienket — liên kết tài khoản app, chỉ một lần (chat riêng: bấm “Liên kết ngay” rồi gửi tin đã điền sẵn)',
  '/thamgia — báo bot biết bạn ở trong nhóm',
  '/id — mã nhóm / mã người dùng',
  '',
  'Tiền tố / . ! # đều được. Bot chỉ tag khi bạn gọi nhóm vai trò (@tên-nhóm).',
].join('\n');

/** Giới hạn tin văn bản của LINE: 5.000 ký tự */
export const lineText = (t: string) => ({ type: 'text', text: clip(t, 4900) || ' ' });

/**
 * Thẻ liên kết tài khoản: một nút mở app, app tạo mã rồi mở lại chat này với tin "/lienket <mã>" điền sẵn.
 * `resume`: gửi tin đó xong bot làm tiếp luôn việc vừa nhắn. Nút chỉ mở app, không kèm thông tin riêng nên ai bấm cũng chỉ liên kết được cho chính mình.
 */
export function linkFlex(p: { url: string; title: string; resume?: string }): unknown {
  const step = (n: string, title: string, body: string) => ({
    type: 'box',
    layout: 'horizontal',
    margin: 'lg',
    spacing: 'md',
    contents: [
      { type: 'box', layout: 'vertical', width: '24px', height: '24px', flex: 0, cornerRadius: '12px', backgroundColor: '#047857', justifyContent: 'center', contents: [text(n, { size: 'xs', weight: 'bold', color: '#FFFFFF', align: 'center' })] },
      { type: 'box', layout: 'vertical', flex: 1, contents: [text(title, { size: 'sm', weight: 'bold', color: '#0F172A' }), text(body, { size: 'xs', color: '#475569', margin: 'xs' })] },
    ],
  });
  return {
    type: 'flex',
    altText: `${p.title}: bấm Liên kết ngay`,
    contents: {
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#047857',
        paddingAll: '12px',
        contents: [text(`🔗 ${p.title}`, { color: '#FFFFFF', weight: 'bold', size: 'md' }), text('Chỉ làm một lần', { color: '#ECFDF5', size: 'xs', margin: 'xs' })],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '14px',
        paddingTop: '4px',
        contents: [
          step('1', 'Bấm Liên kết ngay', 'App Nhắc việc mở ra. Nếu app hỏi thì đăng nhập đúng Google bạn đang dùng.'),
          step('2', 'Bấm Mở LINE và gửi', 'LINE quay lại đây, tin đã điền sẵn.'),
          step('3', 'Bấm nút gửi', p.resume || 'Bot tự liên kết, không cần gõ gì thêm.'),
        ],
      },
      footer: { type: 'box', layout: 'vertical', paddingAll: '12px', contents: [{ type: 'button', style: 'primary', color: '#06C755', height: 'sm', action: { type: 'uri', label: 'Liên kết ngay', uri: p.url } }] },
    },
  };
}

/** Tiện cho thông báo app: "10:38 · còn 12 phút" */
export function appDueLine(deadline: number, now: number): string {
  return `Hạn ${deadlineText(deadline, now)} · ${remainText(deadline, now)}`;
}

