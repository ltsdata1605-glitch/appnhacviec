/**
 * Trợ lý 1-1 của Bot LINE + khen ghi nhận khi nhân viên báo kết quả bán hàng (chữ hoặc ảnh).
 *
 * Quyền riêng tư: chỉ đọc tin/ảnh để trả lời ngay; KHÔNG lưu nội dung tin nhắn hay hình ảnh.
 * Chỉ lưu bộ đếm theo ngày (linePraise) để giới hạn số lần khen / số ảnh đọc, và những thứ người dùng
 * chủ động nhờ tạo (nhắc việc, đơn xin nghỉ) — giống như tạo trong app.
 */
import { logger } from 'firebase-functions/v2';
import { clip, deadlineText, vnDay } from './core';
import { messageContent } from './line';
import {
  ASSISTANT_HELP,
  addDays,
  dayLabel,
  findSales,
  greetText,
  mondayOf,
  moneyText,
  praiseText,
  productKey,
  seedOf,
  thanksText,
  understand,
  unknownText,
  type Intent,
  type SalesHit,
} from './nlu';
import { readImageText } from './ocr';
import { fs, isManagerUser, loadUser, notifyApp, type AppUser, type MemberDoc } from './store';

const VN = 7 * 3600000;
export interface ACtx {
  storeCode: string;
  token: string;
  now: number;
}
export interface ASender {
  key: string;
  name: string;
  member: MemberDoc;
}
const hourOf = (ms: number) => new Date(ms + VN).getUTCHours();
export const LINK_HINT = '🔗 Để mình làm được việc này, bạn cần liên kết tài khoản app trước: trong app vào Hồ sơ › Liên kết LINE lấy mã 6 số, rồi nhắn cho mình “/lienket <mã>”.';

export async function appUser(ctx: ACtx, me: ASender): Promise<AppUser | null> {
  const u = await loadUser(me.member.uid);
  return u && u.status === 'active' && u.storeCode === ctx.storeCode ? u : null;
}

/** Trả lời một câu nói tự nhiên (chat riêng, hoặc gọi “bot ơi …” trong nhóm) */
export async function answer(ctx: ACtx, me: ASender, text: string, inGroup: boolean): Promise<string> {
  const intent = understand(text, ctx.now);
  const seed = seedOf(`${me.key}|${text}|${Math.floor(ctx.now / 60000)}`);
  try {
    return await handle(ctx, me, intent, seed, inGroup);
  } catch (e) {
    logger.error('[lineBot] trợ lý lỗi', { storeCode: ctx.storeCode, kind: intent.kind, message: (e as Error).message });
    return 'Ui, mình đang gặp trục trặc nhỏ, bạn thử lại sau ít phút nhé 🙏';
  }
}

async function handle(ctx: ACtx, me: ASender, intent: Intent, seed: number, inGroup: boolean): Promise<string> {
  switch (intent.kind) {
    case 'greet':
      return greetText(me.name, hourOf(ctx.now), seed);
    case 'thanks':
      return thanksText(seed);
    case 'help':
      return ASSISTANT_HELP;
    case 'unknown':
      return unknownText(seed);
    case 'sales': {
      const p = await praiseFor(ctx, me, { amount: intent.amount, pct: intent.pct, source: 'text' }, false);
      return p || `👍 Đã thấy số ${moneyText(intent.amount)} của bạn. Cố lên nhé!`;
    }
    case 'remindAsk':
      return `⏰ Bạn muốn mình nhắc lúc mấy giờ${intent.title ? ` cho việc “${clip(intent.title, 60)}”` : ''}?\nVí dụ: “nhắc tôi 15h gọi khách”, “30 phút nữa nhắc kiểm kho”, “nhắc tôi 9h sáng mai họp”.`;
    case 'leaveAsk':
      return '🌴 Bạn muốn nghỉ ngày nào? Ví dụ: “mai em xin nghỉ vì đi khám”, “xin off thứ 7”, “xin nghỉ 20/12 do về quê”.';
    case 'product':
      return productAnswer(ctx, intent.code);
  }
  const u = await appUser(ctx, me);
  if (!u) return LINK_HINT;
  switch (intent.kind) {
    case 'remind':
      return remind(ctx, u, intent.title, intent.at, intent.exact);
    case 'leave':
      return requestLeave(ctx, u, intent.date, intent.reason);
    case 'myTasks':
      return myTasks(ctx, u, inGroup);
    case 'myShift':
      return myShift(ctx, u, intent.date, intent.week);
  }
  return unknownText(seed);
}

// ───────────────────────── Nhắc việc cho chính mình ─────────────────────────
export async function remind(ctx: ACtx, u: AppUser, title: string, at: number, exact: boolean): Promise<string> {
  const ref = fs().collection('tasks').doc();
  const name = u.fullName || 'Nhân viên';
  await ref.set({
    storeCode: ctx.storeCode,
    title: clip(title, 200),
    note: 'Nhắc việc tạo từ trợ lý LINE.',
    label: null,
    showAt: null,
    priority: 'normal',
    dueAt: at,
    remindBefore: null,
    checklist: [],
    requirePhoto: false,
    requireApproval: false,
    completionMode: 'any',
    status: 'open',
    activity: [{ type: 'created', uid: u.uid, name, at: ctx.now, note: 'Từ trợ lý LINE' }],
    seenBy: {},
    completions: {},
    createdBy: u.uid,
    createdByName: name,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    templateId: null,
    reminded: {},
    mentions: [],
    source: 'line',
    selfReminder: true,
    shared: false,
    scope: 'personal',
    assigneeUid: u.uid,
    assigneeName: name,
    groupId: null,
    role: null,
    roles: null,
    department: null,
    brand: null,
  });
  const when = deadlineText(at, ctx.now);
  return `⏰ Ok! Mình sẽ nhắc bạn lúc ${when}${exact ? '' : ' (giờ mặc định của buổi)'}:\n“${clip(title, 120)}”\n📲 Lời nhắc hiện qua thông báo app Nhắc việc, đã thêm vào danh sách việc của bạn.`;
}

// ───────────────────────── Xin nghỉ ─────────────────────────
export async function requestLeave(ctx: ACtx, u: AppUser, date: string, reason: string): Promise<string> {
  const id = `${ctx.storeCode}_${u.uid}_${date}`;
  const ref = fs().doc(`leaves/${id}`);
  const cur = await ref.get();
  const dd = `${date.slice(8)}/${date.slice(5, 7)}`;
  if (cur.exists) {
    const st = (cur.data() as { status?: string }).status;
    return `🌴 Bạn đã có đơn nghỉ ngày ${dd} rồi (${st === 'approved' ? 'đã duyệt' : st === 'rejected' ? 'không được duyệt' : 'đang chờ duyệt'}).`;
  }
  const name = u.fullName || 'Nhân viên';
  await ref.set({
    storeCode: ctx.storeCode,
    uid: u.uid,
    userName: name,
    date,
    reason: clip(reason, 200),
    kind: 'phep',
    substituteUid: null,
    substituteName: null,
    status: 'pending',
    createdBy: u.uid,
    createdAt: ctx.now,
    source: 'line',
  });
  const managers = await fs().collection('users').where('storeCode', '==', ctx.storeCode).where('status', '==', 'active').get();
  const uids = managers.docs.map((d) => ({ ...(d.data() as AppUser), uid: d.id })).filter((x) => isManagerUser(x, ctx.storeCode) && x.uid !== u.uid).map((x) => x.uid);
  await notifyApp(uids, ctx.storeCode, { title: 'Xin nghỉ', body: `${name} xin nghỉ ngày ${dd}${reason ? ` · ${clip(reason, 120)}` : ''} (qua LINE)`, link: `user:${u.uid}` });
  return `🌴 Đã gửi đơn xin nghỉ ${dayLabel(date)}${reason ? `\n📝 Lý do: ${clip(reason, 120)}` : ''}\n⏳ Đang chờ quản lý duyệt — có kết quả app sẽ báo bạn nhé.`;
}

// ───────────────────────── Việc của tôi ─────────────────────────
interface TaskLite {
  id: string;
  title: string;
  dueAt?: number | null;
  showAt?: number | null;
  scope?: string;
  completions?: Record<string, unknown>;
  completionMode?: string;
}
export async function myTasks(ctx: ACtx, u: AppUser, inGroup: boolean): Promise<string> {
  const col = fs().collection('tasks');
  const [mine, store] = await Promise.all([
    col.where('storeCode', '==', ctx.storeCode).where('assigneeUid', '==', u.uid).where('status', '==', 'open').limit(40).get(),
    col.where('storeCode', '==', ctx.storeCode).where('scope', '==', 'store').where('status', '==', 'open').limit(40).get(),
  ]);
  const list: TaskLite[] = [...mine.docs, ...store.docs]
    .map((d) => ({ ...(d.data() as TaskLite), id: d.id }))
    .filter((t) => !(t.showAt && t.showAt > ctx.now) && !t.completions?.[u.uid]);
  const seen = new Set<string>();
  const uniq = list.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  uniq.sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity));
  const n = (u.fullName || '').split(/\s+/).pop() || 'bạn';
  if (!uniq.length) return `✅ ${n} không còn việc nào đang mở. Tuyệt vời! 🎉`;
  const rows = uniq.slice(0, 8).map((t, i) => {
    const due = t.dueAt ? (t.dueAt < ctx.now ? ` · ⚠️ quá hạn ${deadlineText(t.dueAt, ctx.now)}` : ` · hạn ${deadlineText(t.dueAt, ctx.now)}`) : '';
    return `${i + 1}. ${clip(t.title, 70)}${due}`;
  });
  const more = uniq.length > 8 ? `\n… và ${uniq.length - 8} việc khác` : '';
  return `📋 ${inGroup ? `Việc của ${n}` : 'Việc của bạn'} đang mở (${uniq.length}):\n${rows.join('\n')}${more}\n\nMở app Nhắc việc để đánh dấu xong nhé.`;
}

// ───────────────────────── Ca làm ─────────────────────────
export interface ShiftDef {
  key: string;
  name: string;
  start?: string;
  end?: string;
  off?: boolean;
}
export const DEFAULT_SHIFTS: ShiftDef[] = [
  { key: 'S', name: 'Ca sáng', start: '07:30', end: '15:00' },
  { key: 'C', name: 'Ca chiều', start: '14:30', end: '22:00' },
  { key: 'HC', name: 'Hành chính', start: '08:00', end: '17:00' },
  { key: 'OFF', name: 'Nghỉ (OFF)', off: true },
];
const shiftLine = (s: ShiftDef | undefined) => (!s ? 'chưa xếp ca' : s.off ? '🌴 Nghỉ' : `${s.name}${s.start ? ` ${s.start}–${s.end}` : ''}`);

export async function myShift(ctx: ACtx, u: AppUser, date: string, week: boolean): Promise<string> {
  const mon = mondayOf(date);
  const [wk, cfg] = await Promise.all([fs().doc(`shiftWeeks/${ctx.storeCode}_${mon}`).get(), fs().doc(`shiftConfigs/${ctx.storeCode}`).get()]);
  const w = wk.data() as { status?: string; plan?: Record<string, Record<string, string>> } | undefined;
  if (!w || w.status !== 'published') return `🗓 Lịch phân ca tuần ${dayLabel(mon).split(' · ')[1]} chưa được quản lý công bố. Có lịch app sẽ báo bạn nhé.`;
  const defs = ((cfg.data() as { shifts?: ShiftDef[] } | undefined)?.shifts || DEFAULT_SHIFTS) as ShiftDef[];
  const byKey = new Map(defs.map((s) => [s.key, s]));
  const mine = w.plan?.[u.uid] || {};
  if (!week) return `🗓 ${dayLabel(date)}: ${shiftLine(byKey.get(mine[date]))}`;
  const rows = Array.from({ length: 7 }, (_, i) => addDays(mon, i)).map((d) => `${d === vnDay(ctx.now) ? '👉 ' : ''}${dayLabel(d)}: ${shiftLine(byKey.get(mine[d]))}`);
  return `🗓 Ca làm tuần ${dayLabel(mon).split(' · ')[1]} – ${dayLabel(addDays(mon, 6)).split(' · ')[1]}\n${rows.join('\n')}`;
}

// ───────────────────────── Ghi chú sản phẩm ─────────────────────────
export async function productAnswer(ctx: ACtx, raw: string): Promise<string> {
  const code = productKey(raw);
  if (code.length < 3) return '🏷 Mã sản phẩm chưa đúng. Ví dụ: “sp 123456”.';
  const snap = await fs().doc(`productNotes/${ctx.storeCode}_${code}`).get();
  if (!snap.exists) return `🏷 Chưa có ghi chú bán hàng cho mã ${code}. Bạn có thể thêm trong app: Trang chủ › Ghi chú SP.`;
  const n = snap.data() as { name?: string; gift?: string; stock?: string; display?: string; pitch?: string; faq?: string; updatedByName?: string; updatedAt?: number };
  const L = [`🏷 ${code}${n.name ? ` · ${clip(n.name, 80)}` : ''}`];
  if (n.pitch) L.push(`💬 Điểm nhấn: ${clip(n.pitch, 600)}`);
  if (n.gift) L.push(`🎁 Khuyến mãi: ${clip(n.gift, 300)}`);
  if (n.stock) L.push(`📦 Tồn/hàng: ${clip(n.stock, 200)}`);
  if (n.display) L.push(`🖼 Trưng bày: ${clip(n.display, 200)}`);
  if (n.faq) L.push(`❓ Khách hay hỏi: ${clip(n.faq, 600)}`);
  if (n.updatedAt) L.push(`— cập nhật ${deadlineText(n.updatedAt, ctx.now)}${n.updatedByName ? ` bởi ${n.updatedByName}` : ''}`);
  return L.join('\n');
}

// ───────────────────────── Khen ghi nhận ─────────────────────────
const PRAISE_PER_USER = 6;
const PRAISE_GAP_MS = 3 * 60000;
const OCR_PER_USER = 8;
const OCR_PER_STORE = 60;

interface PraiseLog {
  storeCode: string;
  day: string;
  count?: number;
  by?: Record<string, { n: number; last: number }>;
  ocr?: number;
  ocrBy?: Record<string, number>;
}
const logRef = (storeCode: string, day: string) => fs().doc(`linePraise/${storeCode}_${day}`);
const safeKey = (k: string) => k.replace(/[.\/\[\]*`~]/g, '_');

/** Lời khen cho một báo cáo bán hàng. null nếu đã khen người này quá nhiều / quá dày trong ngày. */
export async function praiseFor(ctx: ACtx, me: ASender, hit: SalesHit, fromImage: boolean): Promise<string | null> {
  const day = vnDay(ctx.now);
  const ref = logRef(ctx.storeCode, day);
  const k = safeKey(me.key);
  const slot = await fs().runTransaction(async (tx) => {
    const cur = ((await tx.get(ref)).data() as PraiseLog | undefined) || { storeCode: ctx.storeCode, day };
    const mine = cur.by?.[k] || { n: 0, last: 0 };
    if (mine.n >= PRAISE_PER_USER || ctx.now - mine.last < PRAISE_GAP_MS) return null;
    const first = !cur.count;
    tx.set(ref, { storeCode: ctx.storeCode, day, count: (cur.count || 0) + 1, by: { [k]: { n: mine.n + 1, last: ctx.now } }, expireAt: ctx.now + 3 * 86400000 }, { merge: true });
    return { first, nth: mine.n + 1 };
  });
  if (!slot) return null;
  let rank: number | null = null;
  if (me.member.uid) {
    const ym = day.slice(0, 7);
    const r = (await fs().doc(`salesRanks/${ctx.storeCode}_${ym}`).get().catch(() => null))?.data() as { ranks?: Record<string, number> } | undefined;
    rank = r?.ranks?.[me.member.uid] || null;
  }
  return praiseText({ name: me.name, amount: hit.amount, pct: hit.pct, first: slot.first, nth: slot.nth, rank, fromImage, hour: hourOf(ctx.now), seed: seedOf(`${me.key}|${hit.amount}|${ctx.now}`) });
}

/** Tin chữ trong nhóm có phải báo cáo bán hàng không */
export const salesInText = (text: string) => findSales(text);

/**
 * Ảnh trong nhóm: đọc chữ (trong máy chủ), nếu là báo cáo bán hàng thì trả lời khen.
 * Giới hạn: 7h–23h, mỗi người 8 ảnh/ngày, mỗi kho 60 ảnh/ngày. Ảnh không phải báo cáo thì im lặng.
 */
export async function praiseImage(ctx: ACtx, me: ASender, messageId: string): Promise<string | null> {
  const h = hourOf(ctx.now);
  if (h < 7 || h >= 23) return null;
  const day = vnDay(ctx.now);
  const ref = logRef(ctx.storeCode, day);
  const k = safeKey(me.key);
  const ok = await fs().runTransaction(async (tx) => {
    const cur = ((await tx.get(ref)).data() as PraiseLog | undefined) || { storeCode: ctx.storeCode, day };
    const used = cur.ocrBy?.[k] || 0;
    if (used >= OCR_PER_USER || (cur.ocr || 0) >= OCR_PER_STORE) return false;
    // Người này vừa được khen trong 3 phút: ảnh thứ hai của cùng báo cáo, khỏi đọc
    const mine = cur.by?.[k];
    if (mine && ctx.now - mine.last < PRAISE_GAP_MS) return false;
    tx.set(ref, { storeCode: ctx.storeCode, day, ocr: (cur.ocr || 0) + 1, ocrBy: { [k]: used + 1 }, expireAt: ctx.now + 3 * 86400000 }, { merge: true });
    return true;
  });
  if (!ok) return null;
  const img = await messageContent(ctx.token, messageId);
  if (!img) return null;
  const started = Date.now();
  const text = await readImageText(img);
  logger.info('[lineBot] đọc ảnh', { storeCode: ctx.storeCode, ms: Date.now() - started, chars: text.length });
  const hit = findSales(text);
  if (!hit) return null;
  return praiseFor(ctx, me, hit, true);
}

