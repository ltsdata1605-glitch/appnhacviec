/**
 * Lấy mã PMH từ admintnb.com qua bot LINE (lõi thuần ở pmhWebCore.ts, hướng dẫn ở docs/BOT-LINE.md).
 *
 *  linePmhWeb/{kho}            cấu hình + tình trạng máy + bảng tồn mới nhất (quản lý đọc)
 *  linePmhWebReqs/{kho_MĐH}    mỗi mã đơn một yêu cầu: chống lấy trùng, có tên người xin (quản lý đọc)
 *  linePmhWebReturns/{…}       mỗi lần huỷ một phiếu đã lấy: phiếu chưa sử dụng, đưa cho đơn khác hoặc gửi admin hoàn (quản lý đọc)
 *  linePmhWebDevices/{băm}     máy đã ghép nối, chỉ lưu dạng băm của khoá (chỉ máy chủ)
 *  linePmhWebPairings/{mã}     mã ghép nối 10 phút, dùng một lần (chỉ máy chủ)
 *
 * Trong chat riêng (webChat, webTap): dán mã đơn → chạm loại PMH → mã về bằng tin trả lời miễn phí.
 * Hai bên gọi pmhWebApi:
 *  - Form LIFF của nhân viên (/liff/*): xác thực bằng ID token của LINE, chỉ người đã /lienket và đang hoạt động ở kho.
 *  - Script trên máy đã đăng nhập admintnb.com (/pair, /sync, /result): xác thực bằng khoá riêng của máy.
 * Máy chủ không bao giờ gọi admintnb.com và không giữ mật khẩu hay cookie của trang đó.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, type Transaction } from 'firebase-admin/firestore';
import { HttpsError, onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { clip, lineText, linkFlex, pushDecision } from './core';
import { getQuota, pushGuarded, replyOk, showLoading } from './line';
import { PMH_HELP, vnTime } from './pmh';
import {
  LEASE_MS,
  LIFF_RE,
  MAX_ATTEMPTS,
  MAX_WAIT_PER_USER,
  MAX_WAIT_STORE,
  OFFLINE_MS,
  ORDER_RE,
  QUIET_ETA_SEC,
  REPLY_MS,
  VIEW_GRACE_MS,
  boardFlex,
  clampGap,
  cleanOrder,
  cleanResult,
  cleanStock,
  codeFlex,
  expiryEnd,
  findByKey,
  findItem,
  guideFlex,
  heldFlex,
  heldStock,
  isPmhOpen,
  isWaiting,
  itemKey,
  liffChannel,
  orderTypo,
  outcomeOf,
  parseCancelOrder,
  parseClaimText,
  parseGuide,
  parseOrderText,
  parsePick,
  pickFlex,
  planQueue,
  pollMs,
  queuePlace,
  shortLabel,
  streakStop,
  usableHeld,
  waitText,
  webReqId,
  type WebGroup,
  type WebStatus,
} from './pmhWebCore';
import { REGION, STORE_RE, botChatUrl, fs, isManagerUser, linkPageUrl, loadBot, loadSecrets, loadStore, loadUser, memberDocId, notifyApp, type AppUser, type MemberDoc } from './store';

type Data = Record<string, unknown>;
type Upd = FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>;
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');
const DEVICE_LINK = 'linebot:pmhweb';

export interface WebDevice {
  id: string;
  name: string;
  at: number;
  /** ready = form đang mở và đã đăng nhập; login, loading, busy (có người đang dùng form), cooldown, off (đã tạm tắt trên máy) */
  state: string;
  hidden?: boolean;
  version?: string;
}
export interface WebState {
  storeCode: string;
  enabled?: boolean;
  liffId?: string;
  gapSec?: number;
  allowPg?: boolean;
  paused?: boolean;
  pauseReason?: string;
  pausedAt?: number;
  failStreak?: number;
  lastStartAt?: number;
  device?: WebDevice | null;
  stock?: WebGroup[];
  stockAt?: number;
  /** Lần gần nhất có người dán mã đơn: máy hỏi việc dày hơn một lúc */
  hotAt?: number;
}
export interface WebReq {
  storeCode: string;
  orderId: string;
  group: string;
  name: string;
  requesterKey: string;
  requesterUid: string;
  requesterName: string;
  status: WebStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  leaseUntil?: number;
  attempts?: number;
  doneAt?: number;
  code?: string;
  reused?: boolean;
  /** Hạn của phiếu ghi trên trang, dd/MM */
  expiry?: string;
  /** Mã lấy từ phiếu chưa sử dụng: đơn đã dùng để lấy phiếu đó trên trang */
  siteOrderId?: string;
  error?: string;
  /** Lần gần nhất form của người xin còn mở (không có: yêu cầu gửi từ chat) */
  viewerAt?: number;
  /** Mã trả lời của lần chạm chọn loại, còn hạn thì kết quả về chat miễn phí */
  replyToken?: string;
  replyUntil?: number;
  /** Kết quả chưa đến tay người xin */
  undelivered?: boolean;
  deliveredBy?: 'form' | 'chat' | 'push' | 'app';
  /** Các lần lấy hỏng trước của cùng mã đơn */
  tries?: { at: number; by: string; name: string; error: string }[];
}

/** Một phiếu đã lấy rồi huỷ. Phiếu đó được đưa cho đơn khác rồi lại huỷ thì là một dòng mới. */
export interface WebReturn {
  storeCode: string;
  code: string;
  group: string;
  name: string;
  expiry: string;
  expiresAt: number | null;
  reused?: boolean;
  /** unused = đang chờ đơn khác; used = đã đưa cho đơn khác; returned = đã gửi admin hoàn, bot không đưa ra nữa */
  status: 'unused' | 'used' | 'returned';
  orderId: string;
  /** Đơn đứng tên phiếu này trên admintnb.com */
  siteOrderId: string;
  requesterUid: string;
  requesterName: string;
  takenAt: number;
  cancelledAt: number;
  cancelledByName: string;
  updatedAt: number;
  usedOrderId?: string;
  usedByName?: string;
  usedAt?: number;
  returnedAt?: number;
  returnedByName?: string;
}

const stateRef = (sc: string) => fs().doc(`linePmhWeb/${sc}`);
const reqRef = (id: string) => fs().doc(`linePmhWebReqs/${id}`);
const waitingQuery = (sc: string) => fs().collection('linePmhWebReqs').where('storeCode', '==', sc).where('status', 'in', ['queued', 'running']);
const returns = () => fs().collection('linePmhWebReturns');
const heldQuery = (sc: string) => returns().where('storeCode', '==', sc).where('status', '==', 'unused').limit(300);
const loadHeld = async (sc: string) => (await heldQuery(sc).get()).docs.map((d) => d.data() as WebReturn);
const loadState = async (sc: string) => ((await stateRef(sc).get()).data() as WebState | undefined) || null;
const isOnline = (s: WebState | null, now: number) => !!s?.device && now - s.device.at < OFFLINE_MS;
const isOpen = (s: WebState | null): s is WebState & { liffId: string } => !!s?.enabled && LIFF_RE.test(s.liffId || '');

async function managerUids(sc: string): Promise<string[]> {
  const snap = await fs().collection('users').where('storeCode', '==', sc).where('status', '==', 'active').limit(300).get();
  return snap.docs.filter((d) => isManagerUser({ uid: d.id, ...(d.data() as object) } as AppUser, sc)).map((d) => d.id);
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code = '',
  ) {
    super(message);
  }
}

// ═════════════════════════ Trong chat LINE ═════════════════════════
interface ChatCtx {
  storeCode: string;
  now: number;
}
interface ChatSender {
  key: string;
  name: string;
  member: MemberDoc;
}
const cardOf = (r: WebReq, now: number) => codeFlex({ name: r.name, code: r.code || '', orderId: r.orderId, time: vnTime(r.doneAt || now, now), reused: r.reused });
const failText = (r: WebReq) => lineText(`❌ Chưa lấy được PMH cho đơn ${r.orderId}: ${r.error || 'lỗi không rõ'}.`);
const takenText = (r: WebReq) => (r.status === 'done' ? `Đơn này đã lấy PMH rồi (${r.requesterName}).` : `${r.requesterName} đang lấy PMH cho đơn này.`);
/** Vì sao lúc này chưa nhận yêu cầu được (null: nhận được) */
function blocked(s: WebState, now: number): ApiError | null {
  if (s.paused) return new ApiError(409, 'Đang tạm dừng lấy mã. Quản lý đã được báo.', 'paused');
  if (!isOnline(s, now)) return new ApiError(409, 'Máy lấy mã đang tắt. Báo quản lý mở máy rồi gửi lại.', 'offline');
  if (s.device?.state === 'login') return new ApiError(409, 'Máy lấy mã chưa đăng nhập admintnb.com. Quản lý đã được báo.', 'offline');
  return null;
}

/**
 * Tin chữ: mã đơn (chọn loại ngay trong chat), "huy <MĐH>" (lấy nhầm loại), "pmh" (bảng phiếu của trang, lần đầu có hướng dẫn gửi trước),
 * "hd" (hướng dẫn từng bước), "Nhận PMH <MĐH>" (form tự gửi khi có mã).
 * Trả null khi không phải các tin này, hoặc kho chưa bật tính năng (khi đó "pmh" vẫn là hướng dẫn PMH như cũ).
 */
export async function webChat(ctx: ChatCtx, inGroup: boolean, me: ChatSender, raw: string): Promise<unknown[] | null> {
  const claim = parseClaimText(raw);
  const cancel = parseCancelOrder(raw);
  const paste = claim || cancel ? null : parseOrderText(raw);
  const typo = claim || cancel || paste ? null : orderTypo(raw);
  const guide = parseGuide(raw);
  if (!claim && !cancel && !paste && !typo && !guide && !isPmhOpen(raw)) return null;
  // Trong nhóm, mã đơn trần là chuyện của nhóm: bot im lặng. Hướng dẫn từng bước chỉ có ở chat riêng.
  if (inGroup && (paste || typo || guide)) return null;
  const state = await loadState(ctx.storeCode);
  if (!isOpen(state)) return null;
  if (cancel && !inGroup) return cancelTaken(ctx, state, me, cancel);
  if (inGroup) {
    if (cancel) {
      const r = (await reqRef(webReqId(ctx.storeCode, cancel)).get()).data() as WebReq | undefined;
      return r && (r.status === 'done' || isWaiting(r.status)) ? [lineText(`@${me.name}\nHuỷ PMH của đơn này trong chat riêng với bot.`)] : null;
    }
    const bot = await loadBot(ctx.storeCode).catch(() => null);
    const link = bot?.basicId ? `\n👉 ${botChatUrl(bot.basicId, 'pmh')}` : '';
    return [lineText(`@${me.name}\nLấy PMH trong chat riêng với ${bot?.botName || 'bot'}: dán mã đơn hàng vào đó.${link}`)];
  }
  if (claim) {
    const ref = reqRef(webReqId(ctx.storeCode, claim));
    const r = (await ref.get()).data() as WebReq | undefined;
    if (!r || r.requesterKey !== me.key) return [lineText('Không tìm thấy mã đơn này trong các yêu cầu của bạn. Dán lại mã đơn để lấy PMH.')];
    if (isWaiting(r.status)) return [lineText('⏳ Đơn này đang chờ lấy mã.')];
    if (r.status !== 'done') return [failText(r)];
    await ref.update({ undelivered: false, deliveredBy: 'chat' });
    return [cardOf(r, ctx.now)];
  }
  const allowed = await allowedUser(ctx.storeCode, me.member, state);
  if (guide) return [...(guide === 'all' ? [lineText(PMH_HELP)] : []), ...(me.member.uid ? [] : [linkCard()]), await guideCard(ctx, state, me, allowed)];
  if (!me.member.uid) {
    // Lần đầu xin PMH: đưa nút liên kết, nhớ tin này để liên kết xong làm tiếp luôn
    await fs().doc(`lineMembers/${memberDocId(ctx.storeCode, me.key)}`).set({ pmhWait: { text: clip(raw, 300), at: ctx.now } }, { merge: true });
    return [linkCard(paste ? 'Bot tự liên kết rồi mời chọn loại PMH cho đơn vừa gửi.' : 'Bot tự liên kết rồi gửi bảng PMH, không cần nhắn lại.')];
  }
  if (!allowed.user) return [lineText(allowed.reason)];
  if (typo) return [lineText(typo)];
  if (paste) return choose(ctx, state, me, paste);
  // Kết quả đã có mà người xin chưa nhận (đóng form sớm): đưa ngay trong lần trả lời này, miễn phí
  const pending = await fs().collection('linePmhWebReqs').where('storeCode', '==', ctx.storeCode).where('requesterKey', '==', me.key).where('undelivered', '==', true).limit(4).get();
  const out: unknown[] = [];
  for (const d of pending.docs) {
    const r = d.data() as WebReq;
    out.push(r.status === 'done' ? cardOf(r, ctx.now) : failText(r));
    await d.ref.update({ undelivered: false, deliveredBy: 'chat' });
  }
  // Trang ngừng tự làm mới khi tab nằm dưới nền: lúc đó số liệu chỉ chắc tới lần đổi gần nhất
  const d = state.device;
  const asOf = Math.max(state.stockAt || 0, d && !d.hidden && d.state !== 'login' && d.state !== 'loading' ? d.at : 0);
  // Lần đầu: hướng dẫn trước, bảng phiếu sau
  const first = !me.member.pmhGuideAt;
  return [...(first ? [await guideCard(ctx, state, me, allowed)] : []), boardFlex({ stock: state.stock, asOf: vnTime(asOf, ctx.now), note: blocked(state, ctx.now)?.message, first }), ...out].slice(0, 5);
}

const linkCard = (resume?: string) => linkFlex({ url: linkPageUrl(), title: 'Liên kết để lấy PMH', resume });
/** Vừa liên kết xong: làm tiếp tin PMH người đó nhắn lúc chưa liên kết (trong 30 phút) */
const WAIT_MS = 30 * 60000;
export async function webAfterLink(ctx: ChatCtx, me: ChatSender): Promise<unknown[]> {
  const w = me.member.pmhWait;
  if (!w?.text || ctx.now - w.at > WAIT_MS) return [];
  return (await webChat(ctx, false, me, w.text)) || [];
}

/** Thẻ hướng dẫn. Người đã lấy được PMH xem rồi thì "pmh" lần sau chỉ còn bảng phiếu; chưa liên kết thì vẫn nhắc cho tới khi liên kết. */
async function guideCard(ctx: ChatCtx, state: WebState, me: ChatSender, allowed: { user: AppUser | null; reason: string }): Promise<unknown> {
  const linked = !!me.member.uid;
  if (allowed.user && !me.member.pmhGuideAt) await fs().doc(`lineMembers/${memberDocId(ctx.storeCode, me.key)}`).set({ pmhGuideAt: ctx.now }, { merge: true });
  return guideFlex({ storeCode: ctx.storeCode, now: ctx.now, gapSec: clampGap(state.gapSec), linked, note: linked ? allowed.reason : '' });
}
/** "/hd" trong chat riêng: lần đầu kèm thẻ hướng dẫn lấy PMH (rỗng: kho chưa bật, đã xem rồi, hoặc không được lấy) */
export async function webFirstGuide(ctx: ChatCtx, me: ChatSender): Promise<unknown[]> {
  if (me.member.pmhGuideAt) return [];
  const state = await loadState(ctx.storeCode);
  if (!isOpen(state)) return [];
  const allowed = await allowedUser(ctx.storeCode, me.member, state);
  return allowed.user || !me.member.uid ? [...(me.member.uid ? [] : [linkCard()]), await guideCard(ctx, state, me, allowed)] : [];
}

/** Vừa dán mã đơn: đơn đã có yêu cầu thì trả lời theo yêu cầu đó, chưa có thì hiện các loại PMH để chạm */
async function choose(ctx: ChatCtx, state: WebState, me: ChatSender, p: { orderId: string; words: string; skip?: { group: string; name: string } }): Promise<unknown[]> {
  const sc = ctx.storeCode;
  const id = webReqId(sc, p.orderId);
  const [cur, last, rows] = await Promise.all([
    reqRef(id).get(),
    fs().collection('linePmhWebReqs').where('storeCode', '==', sc).where('requesterKey', '==', me.key).orderBy('createdAt', 'desc').limit(10).get(),
    loadHeld(sc),
  ]);
  const r = cur.data() as WebReq | undefined;
  if (r && (r.status === 'done' || isWaiting(r.status))) {
    if (r.requesterKey !== me.key) return [lineText(`❌ ${takenText(r)}`)];
    if (r.status === 'done') {
      if (r.undelivered) await cur.ref.update({ undelivered: false, deliveredBy: 'chat' });
      return [cardOf(r, ctx.now)];
    }
    const rows = (await waitingQuery(sc).get()).docs.map((d) => ({ ...(d.data() as WebReq), id: d.id }));
    return [lineText(queuedText(r, queuePlace(rows, id, { now: ctx.now, gapSec: clampGap(state.gapSec), lastStartAt: state.lastStartAt })))];
  }
  // Phiếu vừa huỷ vì sai loại thì không mời lại ngay
  const held = heldStock(rows.filter((x) => x.group !== p.skip?.group || x.name !== p.skip.name), ctx.now);
  const no = blocked(state, ctx.now);
  if (no && !held.length) return [lineText(`❌ ${no.message}`)];
  const recent = last.docs.map((d) => d.data() as WebReq).filter((x) => x.status === 'done').map((x) => itemKey(x.group, x.name));
  const flex = pickFlex({ storeCode: sc, orderId: p.orderId, stock: no ? null : state.stock, held, words: p.words, recent, ...(no ? { note: `${no.message} Lúc này chỉ lấy được phiếu chưa sử dụng.` } : {}) });
  if (!flex) return [lineText(state.stock?.length ? '📭 Trang đang hết phiếu ở mọi loại PMH.' : 'Chưa có danh sách loại PMH. Máy lấy mã sẽ gửi lên khi mở trang, thử lại sau một phút.')];
  if (!no) await stateRef(sc).set({ hotAt: ctx.now }, { merge: true });
  return [flex];
}

/**
 * "huy <MĐH>": lấy nhầm loại. Chưa lấy thì bỏ khỏi hàng; đã có mã thì phiếu chuyển sang chưa sử dụng để đơn khác dùng,
 * rồi mời chọn loại đúng cho chính đơn này. Trả null khi đơn không lấy PMH ở đây (phần Coupon của kho tìm tiếp).
 */
async function cancelTaken(ctx: ChatCtx, state: WebState, me: ChatSender, orderId: string): Promise<unknown[] | null> {
  const { storeCode: sc, now } = ctx;
  const id = webReqId(sc, orderId);
  const cur = (await reqRef(id).get()).data() as WebReq | undefined;
  if (!cur) return null;
  if (cur.status !== 'done' && !isWaiting(cur.status)) {
    const other = await fs().collection('lineCoupons').where('storeCode', '==', sc).where('orderId', '==', orderId).limit(1).get();
    if (!other.empty) return null;
    return [lineText(cur.status === 'cancelled' ? 'Đơn này đã huỷ rồi. Gửi lại mã đơn để lấy PMH mới.' : 'Đơn này chưa lấy được PMH nên không cần huỷ. Gửi lại mã đơn để lấy.')];
  }
  const a = await allowedUser(sc, me.member, state);
  if (!a.user) return [lineText(a.reason)];
  const mine = cur.requesterKey === me.key;
  if (!mine && !isManagerUser(a.user, sc)) return [lineText(`⛔ PMH của đơn này do ${cur.requesterName} lấy. Chỉ người đó hoặc quản lý huỷ được.`)];
  const by = a.user.fullName || me.name;

  const r = await fs().runTransaction(async (tx) => {
    const d = (await tx.get(reqRef(id))).data() as WebReq | undefined;
    if (!d || d.requesterKey !== cur.requesterKey || (d.status !== 'queued' && !(d.status === 'done' && d.code))) return null;
    if (d.status === 'done') {
      const takenAt = d.doneAt || now;
      const expiry = d.expiry ?? findItem(state.stock, d.group, d.name)?.expiry ?? '';
      const row: WebReturn = {
        storeCode: sc,
        code: d.code!,
        group: d.group,
        name: d.name,
        expiry,
        expiresAt: expiryEnd(expiry, takenAt),
        reused: !!d.reused,
        status: 'unused',
        orderId,
        siteOrderId: d.siteOrderId || orderId,
        requesterUid: d.requesterUid,
        requesterName: d.requesterName,
        takenAt,
        cancelledAt: now,
        cancelledByName: by,
        updatedAt: now,
      };
      tx.set(returns().doc(`${id}_${now}`), row);
    }
    tx.update(reqRef(id), {
      status: 'cancelled',
      error: `Đã huỷ bởi ${by}`,
      doneAt: now,
      updatedAt: now,
      undelivered: false,
      deliveredBy: 'chat',
      code: FieldValue.delete(),
      siteOrderId: FieldValue.delete(),
      replyToken: FieldValue.delete(),
      replyUntil: FieldValue.delete(),
    });
    return d;
  });
  if (!r) return [lineText('⏳ Máy đang lấy mã cho đơn này. Có mã rồi thì nhắn huỷ lại.')];
  const label = shortLabel(r.name);
  const text = r.status === 'done' ? `✅ Đã huỷ ${label} của đơn ${orderId}.\nMã ${r.code} chuyển sang chưa sử dụng, đừng dùng mã này nữa.` : `✅ Đã huỷ yêu cầu ${label} của đơn ${orderId}. Máy chưa lấy mã nào.`;
  if (!mine) {
    await notifyApp([r.requesterUid], sc, { title: '↩️ PMH đã bị huỷ', body: `${by} đã huỷ ${label} của MĐH ${orderId}.${r.code ? ` Đừng dùng mã ${r.code}.` : ''}`, level: 'high' });
    return [lineText(text)];
  }
  const next = await choose(ctx, state, me, { orderId, words: '', skip: { group: r.group, name: r.name } });
  return [lineText((next[0] as { type?: string }).type === 'flex' ? `${text}\nChọn loại đúng bên dưới.` : text), ...next];
}

/** "csd": các loại PMH chưa sử dụng của kho và số lượng (null: không có, hoặc người này không được lấy PMH) */
export async function webUnused(ctx: ChatCtx, me: ChatSender): Promise<{ flex: unknown; total: number } | null> {
  const state = await loadState(ctx.storeCode);
  if (!isOpen(state) || !(await allowedUser(ctx.storeCode, me.member, state)).user) return null;
  const held = heldStock(await loadHeld(ctx.storeCode), ctx.now);
  const flex = heldFlex(held);
  return flex ? { flex, total: held.reduce((n, g) => n + g.items.reduce((k, it) => k + (it.stock || 0), 0), 0) } : null;
}
const queuedText = (r: WebReq, at: { place: number; etaSec: number } | null) =>
  !at || r.status === 'running'
    ? `⏳ Đang lấy ${shortLabel(r.name)} cho đơn ${r.orderId}.`
    : `⏳ Đã nhận: ${shortLabel(r.name)}\nMĐH ${r.orderId}\n${at.place > 1 ? `Thứ ${at.place} trong hàng, ${waitText(at.etaSec)}` : `Sắp đến lượt, ${waitText(at.etaSec)}`}. Có mã bot gửi vào đây.`;

/**
 * Chạm một loại PMH trên thẻ chọn. Trả null nếu không phải nút này.
 * Sắp đến lượt thì không nhắn gì (LINE hiện "đang soạn"), giữ mã trả lời để đưa mã về miễn phí; còn lâu thì báo thứ tự.
 */
export async function webTap(ctx: ChatCtx & { token: string }, inGroup: boolean, me: ChatSender, data: string, replyToken: string): Promise<unknown[] | null> {
  const p = parsePick(data);
  if (!p) return null;
  if (inGroup) return []; // mã chỉ trả trong chat riêng
  try {
    const state = await loadState(ctx.storeCode);
    // Loại đã hết trên trang vẫn có thể còn phiếu chưa sử dụng
    const item = findByKey(state?.stock, p.key) || findByKey(heldStock(await loadHeld(ctx.storeCode), ctx.now), p.key);
    if (state && isOpen(state) && !item) throw new ApiError(400, 'Loại PMH này không còn trên trang. Dán lại mã đơn để chọn loại khác.', 'item');
    const q = await enqueue({ sc: ctx.storeCode, state, key: me.key, member: me.member, orderId: p.orderId, group: item?.group || '', name: item?.name || '', now: ctx.now, replyToken });
    if (q.row.status === 'done') {
      await reqRef(q.id).update({ undelivered: false, deliveredBy: 'chat' });
      return [cardOf(q.row, ctx.now)];
    }
    if (q.row.name !== item?.name || q.row.group !== item?.group) return [lineText(`⏳ Đơn ${p.orderId} đang lấy ${shortLabel(q.row.name)}, không đổi loại được nữa.`)];
    if (q.row.replyToken !== replyToken) return [lineText(queuedText(q.row, q.at))];
    await showLoading(ctx.token, me.key);
    return [];
  } catch (e) {
    if (e instanceof ApiError) return [lineText(`❌ ${e.message}`)];
    throw e;
  }
}

/** Người được lấy mã: đã liên kết app, đang hoạt động ở đúng kho (PG chỉ khi quản lý cho phép) */
async function allowedUser(sc: string, member: Pick<MemberDoc, 'uid'> | null | undefined, state: WebState): Promise<{ user: AppUser | null; reason: string }> {
  const link = '🔗 Cần liên kết tài khoản app trước khi lấy PMH (chỉ một lần). Nhắn “pmh” trong chat riêng với bot rồi bấm “Liên kết ngay”.';
  if (!member?.uid) return { user: null, reason: link };
  const u = await loadUser(member.uid);
  if (!u || u.status !== 'active' || u.storeCode !== sc) return { user: null, reason: '⛔ Tài khoản app của bạn không hoạt động ở kho này.' };
  if (u.role === 'pg' && !state.allowPg) return { user: null, reason: '⛔ Kho chưa mở lấy PMH cho PG. Nhờ quản lý bật trong app.' };
  return { user: u, reason: '' };
}

// ═════════════════════════ Trả kết quả ═════════════════════════
/**
 * Báo kết quả cho người không mở form. Còn hạn mã trả lời thì trả lời ngay trong chat (miễn phí);
 * quá hạn thì mã gửi vào chat riêng (1 tin), lỗi hoặc hết hạn mức thì báo qua app (miễn phí).
 */
async function deliver(id: string, now: number): Promise<void> {
  const ref = reqRef(id);
  // Đánh dấu trước khi gửi: hai lượt chạy cùng lúc không gửi trùng
  const r = await fs().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as WebReq | undefined;
    if (!d?.undelivered) return null;
    tx.update(ref, { undelivered: false, deliveredBy: d.status === 'done' ? 'push' : 'app', replyToken: FieldValue.delete(), replyUntil: FieldValue.delete() });
    return d;
  });
  if (!r) return;
  const sec = await loadSecrets(r.storeCode);
  if (sec && r.replyToken && (r.replyUntil || 0) > Date.now() && (await replyOk(sec.token, r.replyToken, [r.status === 'done' ? cardOf(r, now) : failText(r)]))) {
    await ref.update({ deliveredBy: 'chat' });
    return;
  }
  let sent = false;
  if (r.status === 'done') {
    if (sec) {
      const [bot, quota] = await Promise.all([loadBot(r.storeCode), getQuota(sec.token)]);
      const ok = pushDecision({ botEnabled: true, groupEnabled: true, requestEnabled: true, quiet: false, quota, recipients: 1, reserve: bot?.quotaReserve ?? 50 });
      if (ok.ok)
        sent = await pushGuarded(sec.token, r.requesterKey, [cardOf(r, now)])
          .then(() => true)
          .catch((e) => {
            logger.warn('[pmhWeb] gửi mã vào chat lỗi', { storeCode: r.storeCode, message: (e as Error).message });
            return false;
          });
    }
  }
  if (sent) return;
  if (r.status === 'done') await ref.update({ deliveredBy: 'app' });
  await notifyApp([r.requesterUid], r.storeCode, {
    title: r.status === 'done' ? `🎁 Mã PMH: ${r.code}` : '❌ Chưa lấy được PMH',
    body: r.status === 'done' ? `${r.name} · MĐH ${r.orderId}` : `MĐH ${r.orderId}: ${r.error || 'yêu cầu quá hạn'}`,
    level: 'high',
  });
}

/** Chưa có mã mà yêu cầu phải chờ thêm: nói cho người đang đợi trong chat biết, khi mã trả lời còn hạn */
async function tellDelay(id: string, r: WebReq, why: string): Promise<void> {
  if (!r.replyToken || (r.replyUntil || 0) <= Date.now()) return;
  const sec = await loadSecrets(r.storeCode);
  if (sec) await replyOk(sec.token, r.replyToken, [lineText(`⏳ ${why} Yêu cầu của đơn ${r.orderId} vẫn giữ trong hàng, có mã bot gửi vào đây.`)]);
  await reqRef(id).update({ replyToken: FieldValue.delete(), replyUntil: FieldValue.delete() });
}

/** Các kết quả mà form của người xin không còn mở để nhận */
export async function deliverLate(sc: string, now: number): Promise<void> {
  const snap = await fs().collection('linePmhWebReqs').where('storeCode', '==', sc).where('undelivered', '==', true).limit(20).get();
  for (const d of snap.docs) {
    const r = d.data() as WebReq;
    if (now - (r.doneAt || 0) < VIEW_GRACE_MS && now - (r.viewerAt || 0) < VIEW_GRACE_MS) continue;
    await deliver(d.id, now).catch((e) => logger.warn('[pmhWeb] báo kết quả lỗi', { id: d.id, message: (e as Error).message }));
  }
}

async function pauseNotice(sc: string, reason: string) {
  await notifyApp(await managerUids(sc), sc, { title: '⏸ Đã dừng lấy mã PMH', body: `${reason} Kiểm tra trang admintnb.com trên máy rồi bấm Chạy tiếp trong app.`, link: DEVICE_LINK, level: 'high' });
}

/** Giữ yêu cầu và phiếu đã huỷ bao lâu để thống kê */
const KEEP_MS = 90 * 86400000;
/** Lịch 5 phút: máy tắt thì vẫn báo kết quả, bỏ yêu cầu chờ quá lâu; dọn dữ liệu cũ */
export async function webTick(now: number): Promise<void> {
  const open = await fs().collection('linePmhWeb').where('enabled', '==', true).limit(1000).get();
  for (const d of open.docs) {
    const sc = d.id;
    const rows = await waitingQuery(sc).get();
    if (rows.size) await advance(sc, now, false);
    await deliverLate(sc, now);
  }
  const [codes, old, gone] = await Promise.all([
    fs().collection('linePmhWebPairings').where('expiresAt', '<', now).limit(200).get(),
    fs().collection('linePmhWebReqs').where('updatedAt', '<', now - KEEP_MS).limit(200).get(),
    returns().where('updatedAt', '<', now - KEEP_MS).limit(100).get(),
  ]);
  if (codes.size + old.size + gone.size) {
    const b = fs().batch();
    [...codes.docs, ...old.docs, ...gone.docs].forEach((x) => b.delete(x.ref));
    await b.commit();
  }
}

// ═════════════════════════ Hàng đợi ═════════════════════════
interface Job {
  id: string;
  group: string;
  name: string;
  orderId: string;
  store: string;
}
/** Xét hàng đợi một lượt; canRun = máy đang sẵn sàng nhận việc. Giao dịch: không bao giờ giao hai việc cùng lúc. */
async function advance(sc: string, now: number, canRun: boolean): Promise<{ job: Job | null; waiting: number; state: WebState }> {
  return fs().runTransaction(async (tx) => {
    const state = ((await tx.get(stateRef(sc))).data() as WebState | undefined) || { storeCode: sc };
    const snap = await tx.get(waitingQuery(sc));
    const rows = snap.docs.map((d) => ({ ...(d.data() as WebReq), id: d.id }));
    const gapSec = clampGap(state.gapSec);
    const plan = planQueue(rows, { now, gapSec, lastStartAt: state.lastStartAt, canRun: canRun && !!state.enabled && !state.paused });
    for (const id of plan.expire) tx.update(reqRef(id), { status: 'expired', error: 'Chờ quá 60 phút, yêu cầu đã bỏ', doneAt: now, updatedAt: now, undelivered: true });
    for (const id of plan.fail) tx.update(reqRef(id), { status: 'error', error: 'Máy lấy mã không phản hồi', doneAt: now, updatedAt: now, undelivered: true });
    for (const id of plan.requeue) tx.update(reqRef(id), { status: 'queued', updatedAt: now });
    let job: Job | null = null;
    if (plan.next) {
      const r = rows.find((x) => x.id === plan.next)!;
      tx.update(reqRef(r.id), { status: 'running', startedAt: now, leaseUntil: now + LEASE_MS, attempts: (r.attempts || 0) + 1, updatedAt: now });
      tx.set(stateRef(sc), { lastStartAt: now }, { merge: true });
      job = { id: r.id, group: r.group, name: r.name, orderId: r.orderId, store: sc };
    }
    return { job, waiting: rows.length - plan.expire.length - plan.fail.length, state };
  });
}

// ═════════════════════════ Máy lấy mã (script Tampermonkey) ═════════════════════════
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_RE = new RegExp(`^[${PAIR_ALPHABET}]{8}$`);
const PAIR_TTL_MS = 10 * 60000;
const TOKEN_RE = /^[A-Za-z0-9_-]{30,80}$/;

interface Req {
  method: string;
  path: string;
  query?: Data;
  body?: unknown;
  get(name: string): string | undefined;
}
/** Form gửi JSON dạng text/plain ở lượt đầu để trình duyệt khỏi hỏi trước (CORS preflight), đỡ một vòng mạng */
const bodyOf = (req: Req): Data => {
  let b: unknown = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      return {};
    }
  }
  return b && typeof b === 'object' ? (b as Data) : {};
};
const bearer = (req: Req) => {
  const h = req.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
};

async function deviceStore(req: Req): Promise<{ id: string; sc: string }> {
  const token = bearer(req);
  if (!TOKEN_RE.test(token)) throw new ApiError(401, 'Máy chưa ghép nối', 'unpaired');
  const id = sha256(token);
  const s = await fs().doc(`linePmhWebDevices/${id}`).get();
  if (!s.exists) throw new ApiError(401, 'Máy đã bị thu hồi, ghép nối lại', 'unpaired');
  return { id, sc: String(s.get('storeCode')) };
}

async function pair(req: Req) {
  const b = bodyOf(req);
  const code = String(b.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!PAIR_RE.test(code)) throw new ApiError(400, 'Mã ghép nối gồm 8 ký tự');
  const token = randomBytes(32).toString('base64url');
  const id = sha256(token);
  const ref = fs().doc(`linePmhWebPairings/${code}`);
  const now = Date.now();
  const sc = await fs().runTransaction(async (tx) => {
    const p = await tx.get(ref);
    if (!p.exists || Number(p.get('expiresAt')) < now) throw new ApiError(404, 'Mã ghép nối không đúng hoặc đã hết hạn. Tạo mã mới trong app Nhắc việc.');
    const kho = String(p.get('storeCode'));
    // Mỗi kho một máy: hai máy cùng lấy sẽ gửi vào trang dày gấp đôi
    const old = ((await tx.get(stateRef(kho))).data() as WebState | undefined)?.device?.id;
    tx.delete(ref);
    if (old) tx.delete(fs().doc(`linePmhWebDevices/${old}`));
    const name = str(b.device, 80) || 'Máy lấy mã';
    tx.set(fs().doc(`linePmhWebDevices/${id}`), { storeCode: kho, name, createdAt: now, pairedByName: str(p.get('createdByName'), 80) });
    tx.set(stateRef(kho), { storeCode: kho, device: { id, name, at: now, state: 'loading' } }, { merge: true });
    return kho;
  });
  return { token, store: sc, storeName: (await loadStore(sc))?.name || '' };
}

const DEVICE_STATES = ['ready', 'login', 'loading', 'busy', 'cooldown', 'off'];
/** Máy hỏi việc: báo tình trạng, gửi bảng tồn khi có đổi, nhận tối đa một yêu cầu */
async function sync(req: Req) {
  const { id, sc } = await deviceStore(req);
  const now = Date.now();
  const b = bodyOf(req);
  const st = DEVICE_STATES.includes(String(b.state)) ? String(b.state) : 'loading';
  const stock = cleanStock(b.stock);
  const { job, waiting, state } = await advance(sc, now, st === 'ready');
  const d = state.device;
  const next: WebDevice = { id, name: d?.name || 'Máy lấy mã', at: now, state: st, hidden: b.hidden === true, version: str(b.version, 20) };
  // Chỉ ghi khi có gì đổi hoặc mỗi 45 giây (máy hỏi rất thường xuyên)
  if (stock || !d || d.id !== id || d.state !== st || !!d.hidden !== next.hidden || d.version !== next.version || now - d.at > 45000)
    await stateRef(sc).set({ storeCode: sc, device: next, ...(stock ? { stock, stockAt: now } : {}) }, { merge: true });
  // Máy vừa mất đăng nhập: báo quản lý một lần
  if (st === 'login' && d?.state !== 'login' && state.enabled)
    await notifyApp(await managerUids(sc), sc, { title: '🔑 Máy lấy mã PMH chưa đăng nhập', body: 'Trang admintnb.com trên máy đang yêu cầu đăng nhập. Đăng nhập lại để tiếp tục lấy mã.', link: DEVICE_LINK, level: 'high' });
  await deliverLate(sc, now);
  return {
    job,
    waiting,
    enabled: !!state.enabled,
    paused: !!state.paused,
    pauseReason: state.pauseReason || '',
    gapSec: clampGap(state.gapSec),
    needStock: !stock && !state.stock,
    pollMs: pollMs(now, waiting, state.hotAt),
  };
}

/** Máy trả kết quả một yêu cầu. Gửi lại nhiều lần cũng chỉ ghi một lần. */
async function result(req: Req) {
  const { sc } = await deviceStore(req);
  const b = bodyOf(req);
  const id = str(b.id, 80);
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(id)) throw new ApiError(400, 'Thiếu mã yêu cầu');
  const now = Date.now();
  const r = cleanResult(b);
  const end = await fs().runTransaction(async (tx): Promise<{ row?: WebReq; final?: boolean; pause?: string }> => {
    const [cur, st] = [await tx.get(reqRef(id)), await tx.get(stateRef(sc))];
    const q = cur.data() as WebReq | undefined;
    if (!q || q.storeCode !== sc) throw new ApiError(404, 'Không có yêu cầu này');
    if (q.status === 'done') return {};
    const state = (st.data() as WebState | undefined) || { storeCode: sc };
    // Mã này đã từng lấy rồi huỷ. Trang trả lại mã cũ của đơn: không phải loại vừa chọn, có khi đơn khác đang dùng → không đưa ra.
    const known = r.ok ? (await tx.get(returns().where('storeCode', '==', sc).where('code', '==', r.code).limit(20))).docs : [];
    const stale = r.reused && known.length > 0;
    if (stale) r.message = `Trang trả lại mã cũ của đơn này (${shortLabel(String(known[0].get('name')))}), chưa cấp loại mới. Nhờ quản lý gửi admin hoàn mã cũ rồi lấy lại`;
    const kind = stale ? 'order' : outcomeOf(r);
    if (kind === 'done') {
      // Trang cấp mới đúng mã mà kho còn giữ: admin đã hoàn mã đó, không đưa cho đơn khác nữa
      for (const d of known) if (d.get('status') === 'unused') tx.update(d.ref, { status: 'returned', returnedAt: now, returnedByName: 'admintnb.com', updatedAt: now });
      // Nhận cả khi yêu cầu đã bị coi là hỏng hay quá hạn: mã đã cấp thì phải đến tay người xin
      tx.update(cur.ref, { status: 'done', code: r.code, reused: r.reused, error: '', doneAt: now, updatedAt: now, undelivered: true });
      tx.set(stateRef(sc), { failStreak: 0 }, { merge: true });
      return { row: q, final: true };
    }
    if (q.status !== 'running') return {};
    const streak = (state.failStreak || 0) + 1;
    let reason = '';
    let final = false;
    if (kind === 'stop') {
      reason = `Trang báo: “${r.message}”.`;
      // Chưa phải lỗi của đơn: trả về hàng, không tính lượt thử
      tx.update(cur.ref, { status: 'queued', attempts: Math.max(0, (q.attempts || 1) - 1), updatedAt: now });
    } else {
      if (kind === 'retry' && (q.attempts || 0) < MAX_ATTEMPTS) tx.update(cur.ref, { status: 'queued', updatedAt: now });
      else {
        tx.update(cur.ref, { status: 'error', error: r.message, doneAt: now, updatedAt: now, undelivered: true });
        final = true;
      }
      if (streakStop(kind as 'retry' | 'order', streak)) reason = `${streak} lần lấy mã liên tiếp không thành công (lần cuối: “${r.message}”).`;
    }
    tx.set(stateRef(sc), { failStreak: reason ? 0 : streak, ...(reason ? { paused: true, pauseReason: reason, pausedAt: now } : {}) }, { merge: true });
    return { row: q, final, pause: reason };
  });
  if (end.pause) await pauseNotice(sc, end.pause);
  // Yêu cầu từ chat: người xin đang đợi, đưa kết quả ngay. Từ form: chờ form tự nhận, đóng rồi thì deliverLate lo.
  if (end.row && (!end.row.viewerAt || end.row.replyToken)) {
    if (end.final) await deliver(id, now);
    else await tellDelay(id, end.row, end.pause ? 'Đang tạm dừng lấy mã, quản lý đã được báo.' : 'Trang chưa trả mã, sẽ thử lại sau ít phút.');
  }
  return { ok: true };
}

// ═════════════════════════ Form LIFF của nhân viên ═════════════════════════
const TICKET_MS = 3 * 3600000;
const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(`pmh-form:${payload}`).digest('base64url');
const makeTicket = (secret: string, sc: string, key: string, now: number) => {
  const p = Buffer.from(JSON.stringify({ s: sc, u: key, e: now + TICKET_MS })).toString('base64url');
  return `${p}.${sign(secret, p)}`;
};
const REOPEN = 'Phiên đã hết hạn. Đóng form rồi mở lại từ chat với bot.';
async function viewer(req: Req, now: number): Promise<{ sc: string; key: string }> {
  const [p, sig] = bearer(req).split('.');
  if (!p || !sig) throw new ApiError(401, REOPEN, 'reopen');
  let d: { s?: string; u?: string; e?: number };
  try {
    d = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
  } catch {
    throw new ApiError(401, REOPEN, 'reopen');
  }
  if (!d.s || !STORE_RE.test(d.s) || !d.u || !(Number(d.e) > now)) throw new ApiError(401, REOPEN, 'reopen');
  const sec = await loadSecrets(d.s);
  const want = Buffer.from(sec ? sign(sec.secret, p) : '');
  const got = Buffer.from(sig);
  if (!sec || want.length !== got.length || !timingSafeEqual(want, got)) throw new ApiError(401, REOPEN, 'reopen');
  return { sc: d.s, key: d.u };
}

/** Hỏi LINE xem ID token có thật và cấp cho đúng kênh của kho không; trả LINE userId */
async function verifyIdToken(idToken: string, channelId: string): Promise<string> {
  const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString(),
    signal: AbortSignal.timeout(10000),
  });
  const d = (await res.json().catch(() => ({}))) as { sub?: string };
  if (!res.ok || !d.sub) throw new ApiError(401, REOPEN, 'reopen');
  return d.sub;
}

/** Kết quả đã nằm trong chat của người xin: form không hiện lại */
const inChat = (r: WebReq) => !isWaiting(r.status) && !r.undelivered && (r.deliveredBy === 'chat' || r.deliveredBy === 'push');
const rowOut = (id: string, r: WebReq) => ({
  id,
  orderId: r.orderId,
  name: r.name,
  status: r.status,
  code: r.status === 'done' ? r.code : '',
  reused: !!r.reused,
  error: r.status === 'done' ? '' : r.error || '',
  createdAt: r.createdAt,
  doneAt: r.doneAt || 0,
  inChat: inChat(r),
});
const stateOut = (s: WebState, now: number) => ({
  online: isOnline(s, now),
  paused: !!s.paused,
  deviceState: s.device?.state || '',
  gapSec: clampGap(s.gapSec),
  stock: s.stock || [],
  stockAt: s.stockAt || 0,
});

/** Thông tin công khai để form khởi động LIFF (LIFF ID không phải bí mật) */
async function liffConfig(req: Req) {
  const sc = str(req.query?.s, 20);
  const s = STORE_RE.test(sc) ? await loadState(sc) : null;
  if (!isOpen(s)) throw new ApiError(404, 'Kho chưa bật lấy PMH qua bot.');
  return { liffId: s.liffId };
}

async function liffStart(req: Req) {
  const b = bodyOf(req);
  const sc = str(b.s, 20);
  const now = Date.now();
  if (!STORE_RE.test(sc)) throw new ApiError(404, 'Kho chưa bật lấy PMH qua bot.');
  // Đọc song song: mỗi lượt đọc nối đuôi là form mở chậm thêm một nhịp
  const [s, sec, shop] = await Promise.all([loadState(sc), loadSecrets(sc), loadStore(sc)]);
  if (!isOpen(s) || !sec) throw new ApiError(404, 'Kho chưa bật lấy PMH qua bot.');
  const key = await verifyIdToken(str(b.idToken, 4000), liffChannel(s.liffId));
  const member = (await fs().doc(`lineMembers/${memberDocId(sc, key)}`).get()).data() as MemberDoc | undefined;
  // Khác Provider thì LINE cấp mã người dùng khác, bot không nhận ra ai: nói rõ để quản lý kiểm tra đúng chỗ
  if (!member) throw new ApiError(403, 'Bot chưa nhận ra tài khoản LINE này. Dán mã đơn hàng cho bot trong chat riêng để lấy PMH, hoặc báo quản lý: kênh LINE Login phải cùng Provider với bot.', 'not-allowed');
  const [a, mine] = await Promise.all([
    allowedUser(sc, member, s),
    fs().collection('linePmhWebReqs').where('storeCode', '==', sc).where('requesterKey', '==', key).where('createdAt', '>', now - 86400000).orderBy('createdAt', 'desc').limit(15).get(),
  ]);
  if (!a.user) throw new ApiError(403, a.reason, 'not-allowed');
  // Kết quả có lúc form đang đóng: form nhận rồi nhắn vào chat, không tốn tin
  for (const d of mine.docs) if (d.get('undelivered')) await d.ref.update({ undelivered: false, deliveredBy: 'form', viewerAt: now });
  return {
    ticket: makeTicket(sec.secret, sc, key, now),
    me: a.user.fullName || member?.lineName || 'Bạn',
    store: sc,
    storeName: shop?.name || '',
    mine: mine.docs.filter((d) => !inChat(d.data() as WebReq)).map((d) => ({ ...rowOut(d.id, d.data() as WebReq), fresh: !!d.get('undelivered') })),
    ...stateOut(s, now),
  };
}

async function liffSend(req: Req) {
  const now = Date.now();
  const v = await viewer(req, now);
  const b = bodyOf(req);
  const [state, member] = await Promise.all([loadState(v.sc), fs().doc(`lineMembers/${memberDocId(v.sc, v.key)}`).get()]);
  const q = await enqueue({ sc: v.sc, state, key: v.key, member: member.data() as MemberDoc | undefined, orderId: cleanOrder(b.orderId), group: str(b.group, 80), name: str(b.name, 200), now });
  return { req: rowOut(q.id, q.row), already: !q.fresh };
}

/** Đưa một yêu cầu vào hàng đợi, dùng chung cho form và chat (chat có replyToken) */
async function enqueue(p: {
  sc: string;
  state: WebState | null;
  key: string;
  member: MemberDoc | undefined;
  orderId: string;
  group: string;
  name: string;
  now: number;
  replyToken?: string;
}): Promise<{ id: string; row: WebReq; fresh: boolean; at: { place: number; etaSec: number } | null }> {
  const { sc, state: s, key, orderId, group, name, now } = p;
  if (!ORDER_RE.test(orderId)) throw new ApiError(400, 'Mã đơn hàng phải có 5 số + SO + 11 số.', 'order');
  if (!isOpen(s)) throw new ApiError(409, 'Kho đang tắt lấy PMH qua bot.');
  const a = await allowedUser(sc, p.member, s);
  if (!a.user) throw new ApiError(403, a.reason, 'not-allowed');
  const user = a.user;
  const id = webReqId(sc, orderId);
  const blank = (cur: WebReq | undefined) => ({
    storeCode: sc,
    orderId,
    group,
    name,
    requesterKey: key,
    requesterUid: user.uid,
    requesterName: user.fullName || p.member?.lineName || 'Nhân viên',
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    undelivered: false,
    tries: [...(cur?.tries || []), ...(cur ? [{ at: cur.updatedAt, by: cur.requesterName, name: cur.name, error: cur.error || cur.status }] : [])].slice(-5),
  });

  // Kho còn phiếu chưa sử dụng đúng loại: đưa ngay, không lấy thêm trên trang (kể cả khi máy đang tắt)
  const fit = (rows: (WebReturn & { id?: string })[]) => usableHeld(rows.filter((x) => x.group === group && x.name === name), now)[0];
  if (fit(await loadHeld(sc))) {
    const row = await fs().runTransaction(async (tx): Promise<WebReq | null> => {
      const cur = (await tx.get(reqRef(id))).data() as WebReq | undefined;
      const h = fit((await tx.get(heldQuery(sc))).docs.map((d) => ({ ...(d.data() as WebReturn), id: d.id })));
      if (!h || (cur && (cur.status === 'done' || cur.status === 'running' || (cur.status === 'queued' && cur.requesterKey !== key)))) return null;
      const next: WebReq = { ...blank(cur), status: 'done', code: h.code, expiry: h.expiry, siteOrderId: h.siteOrderId, doneAt: now, deliveredBy: p.replyToken ? 'chat' : 'form' };
      tx.set(reqRef(id), next);
      tx.update(returns().doc(h.id!), { status: 'used', usedOrderId: orderId, usedByName: next.requesterName, usedAt: now, updatedAt: now });
      return next;
    });
    if (row) return { id, row, fresh: true, at: null };
  }

  const no = blocked(s, now);
  if (no) throw no;
  const item = findItem(s.stock, group, name);
  if (!item) throw new ApiError(400, 'Loại PMH này không còn trên trang. Chọn lại.', 'item');
  if (!item.ok) throw new ApiError(400, `Loại PMH này không lấy được: ${item.note || 'hết phiếu'}.`, 'item');

  return fs().runTransaction(async (tx: Transaction) => {
    const cur = (await tx.get(reqRef(id))).data() as WebReq | undefined;
    const line = (await tx.get(waitingQuery(sc))).docs.map((d) => ({ ...(d.data() as WebReq), id: d.id }));
    const place = (rows: (WebReq & { id: string })[]) => queuePlace(rows, id, { now, gapSec: clampGap(s.gapSec), lastStartAt: s.lastStartAt });
    // Sắp có mã: giữ mã trả lời để đưa kết quả về chat miễn phí
    const hold = (at: { etaSec: number } | null) => (p.replyToken && at && at.etaSec <= QUIET_ETA_SEC ? { replyToken: p.replyToken, replyUntil: now + REPLY_MS } : {});
    if (cur && (isWaiting(cur.status) || cur.status === 'done')) {
      // Mỗi mã đơn chỉ một PMH: đúng quy định của trang
      if (cur.requesterKey !== key) throw new ApiError(409, takenText(cur), 'duplicate');
      if (cur.status === 'done' || !p.replyToken) return { id, row: cur, fresh: false, at: null };
      // Chạm nhầm loại mà máy chưa lấy: đổi được. Máy đang lấy rồi thì giữ nguyên loại cũ.
      const at = place(line);
      const swap = cur.status === 'queued' ? { group, name, expiry: item.expiry } : {};
      const same = cur.status === 'queued' || (cur.group === group && cur.name === name);
      const patch = { ...swap, ...(same ? hold(at) : {}), updatedAt: now };
      tx.update(reqRef(id), patch);
      return { id, row: { ...cur, ...patch }, fresh: false, at };
    }
    if (line.length >= MAX_WAIT_STORE) throw new ApiError(429, 'Hàng đợi đang đầy. Chờ vài phút rồi gửi lại.', 'full');
    if (line.filter((r) => r.requesterKey === key).length >= MAX_WAIT_PER_USER) throw new ApiError(429, `Bạn đang có ${MAX_WAIT_PER_USER} yêu cầu chờ. Đợi xong rồi gửi tiếp.`, 'full');
    const next: WebReq = { ...blank(cur), status: 'queued', expiry: item.expiry };
    const at = place([...line, { ...next, id }]);
    const row: WebReq = { ...next, ...(p.replyToken ? hold(at) : { viewerAt: now }) };
    tx.set(reqRef(id), row);
    return { id, row, fresh: true, at };
  });
}

/** Form hỏi tiến độ các yêu cầu đang chờ của mình */
async function liffState(req: Req) {
  const now = Date.now();
  const v = await viewer(req, now);
  const b = bodyOf(req);
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => x.startsWith(`${v.sc}_`) && /^[A-Za-z0-9_-]{3,80}$/.test(x)).slice(0, 5);
  const s = await loadState(v.sc);
  if (!isOpen(s)) throw new ApiError(409, 'Kho đang tắt lấy PMH qua bot.');
  const docs = ids.length ? await fs().getAll(...ids.map(reqRef)) : [];
  const mine = docs.filter((d) => d.exists && d.get('requesterKey') === v.key).map((d) => ({ id: d.id, ref: d.ref, r: d.data() as WebReq }));
  const rows = mine.some((m) => isWaiting(m.r.status)) ? (await waitingQuery(v.sc).get()).docs.map((d) => ({ ...(d.data() as WebReq), id: d.id })) : [];
  for (const m of mine) {
    if (m.r.undelivered) await m.ref.update({ undelivered: false, deliveredBy: 'form', viewerAt: now });
    else if (isWaiting(m.r.status) && now - (m.r.viewerAt || 0) > 10000) await m.ref.update({ viewerAt: now });
  }
  return {
    // fresh = lần đầu form thấy kết quả này: form nhắn một tin vào chat để bot trả thẻ mã (miễn phí)
    reqs: mine.map((m) => ({ ...rowOut(m.id, m.r), fresh: !!m.r.undelivered, ...(queuePlace(rows, m.id, { now, gapSec: clampGap(s.gapSec), lastStartAt: s.lastStartAt }) || {}) })),
    ...stateOut(s, now),
  };
}

async function cancelReq(id: string, by: string, allow: (r: WebReq) => boolean) {
  await fs().runTransaction(async (tx) => {
    const d = await tx.get(reqRef(id));
    const r = d.data() as WebReq | undefined;
    if (!r || !allow(r)) throw new ApiError(404, 'Không có yêu cầu này');
    if (r.status !== 'queued') throw new ApiError(409, r.status === 'running' ? 'Máy đang lấy mã này, không huỷ được nữa.' : 'Yêu cầu đã xong.');
    const now = Date.now();
    tx.update(d.ref, { status: 'cancelled', error: `Đã huỷ bởi ${by}`, doneAt: now, updatedAt: now });
  });
}
async function liffCancel(req: Req) {
  const v = await viewer(req, Date.now());
  await cancelReq(str(bodyOf(req).id, 80), 'người xin', (r) => r.storeCode === v.sc && r.requesterKey === v.key);
  return { ok: true };
}

const ROUTES: Record<string, (req: Req) => Promise<unknown>> = {
  'POST /pair': pair,
  'POST /sync': sync,
  'POST /result': result,
  'GET /liff/config': liffConfig,
  'POST /liff/start': liffStart,
  'POST /liff/send': liffSend,
  'POST /liff/state': liffState,
  'POST /liff/cancel': liffCancel,
};

// cors: form nằm ở tên miền của app, hàm ở cloudfunctions.net. Không dùng cookie nên mở được cho mọi nguồn.
export const pmhWebApi = onRequest({ ...REGION, cors: true, maxInstances: 20 }, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const r = req as unknown as Req;
  const route = ROUTES[`${r.method} ${r.path.replace(/\/+$/, '')}`];
  try {
    if (!route) throw new ApiError(404, 'Không có đường dẫn này');
    res.json(await route(r));
  } catch (e) {
    if (e instanceof ApiError) return void res.status(e.status).json({ error: e.message, code: e.code });
    logger.error('[pmhWeb] lỗi', { path: r.path, message: (e as Error).message });
    res.status(500).json({ error: 'Máy chủ lỗi, thử lại sau.' });
  }
});

// ═════════════════════════ Quản lý (gọi từ app, qua linePmhAdmin) ═════════════════════════
/** Trả null nếu không phải thao tác của phần này */
export async function webAdmin(op: string, data: Data, me: { storeCode: string; name: string; uid: string }, now: number): Promise<Data | null> {
  const sc = me.storeCode;
  switch (op) {
    case 'webSave': {
      const cur = await loadState(sc);
      const patch: Data = { storeCode: sc, updatedAt: now, updatedByName: me.name };
      if (typeof data.liffId === 'string') {
        // Dán cả đường dẫn liff.line.me/… cũng được
        const id = data.liffId.trim().replace(/^https?:\/\/(?:mini)?liff\.line\.me\//i, '').replace(/[/?#].*$/, '');
        if (id && !LIFF_RE.test(id)) throw new HttpsError('invalid-argument', 'LIFF ID có dạng 1234567890-AbCdEfGh');
        patch.liffId = id;
      }
      if (data.gapSec !== undefined) patch.gapSec = clampGap(data.gapSec);
      if (typeof data.allowPg === 'boolean') patch.allowPg = data.allowPg;
      if (typeof data.enabled === 'boolean') {
        if (data.enabled && !LIFF_RE.test(String(patch.liffId ?? cur?.liffId ?? ''))) throw new HttpsError('failed-precondition', 'Nhập LIFF ID trước khi bật');
        patch.enabled = data.enabled;
      }
      await stateRef(sc).set(patch, { merge: true });
      return { ok: true };
    }
    case 'webPair': {
      let raw = '';
      for (const byte of randomBytes(8)) raw += PAIR_ALPHABET[byte % PAIR_ALPHABET.length];
      const expiresAt = now + PAIR_TTL_MS;
      await fs().doc(`linePmhWebPairings/${raw}`).set({ storeCode: sc, createdBy: me.uid, createdByName: me.name, createdAt: now, expiresAt });
      return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt };
    }
    case 'webRevoke': {
      const id = (await loadState(sc))?.device?.id;
      const b = fs().batch();
      if (id) b.delete(fs().doc(`linePmhWebDevices/${id}`));
      b.set(stateRef(sc), { storeCode: sc, device: null }, { merge: true });
      await b.commit();
      return { ok: true };
    }
    case 'webPause': {
      await stateRef(sc).set({ paused: true, pauseReason: `${me.name} tạm dừng.`, pausedAt: now }, { merge: true });
      return { ok: true };
    }
    case 'webResume': {
      // Chờ đủ một nhịp rồi mới lấy tiếp, kể cả khi vừa bị trang chặn
      await stateRef(sc).set({ paused: false, pauseReason: FieldValue.delete(), pausedAt: FieldValue.delete(), failStreak: 0, lastStartAt: now } as Upd, { merge: true });
      return { ok: true };
    }
    case 'webReturn': {
      // Đã gửi admin hoàn: bot không đưa các phiếu này ra nữa. back: đưa lại vào chưa sử dụng.
      const ids = (Array.isArray(data.ids) ? data.ids : []).map((x) => str(x, 120)).filter((x) => /^[A-Za-z0-9_-]{3,120}$/.test(x)).slice(0, 200);
      const [from, to] = data.back === true ? ['returned', 'unused'] : ['unused', 'returned'];
      if (!ids.length) throw new HttpsError('invalid-argument', 'Chưa chọn phiếu nào');
      const n = await fs().runTransaction(async (tx) => {
        const docs = (await tx.getAll(...ids.map((x) => returns().doc(x)))).filter((d) => d.get('storeCode') === sc && d.get('status') === from);
        for (const d of docs) tx.update(d.ref, { status: to, updatedAt: now, ...(to === 'returned' ? { returnedAt: now, returnedByName: me.name } : { returnedAt: FieldValue.delete(), returnedByName: FieldValue.delete() }) });
        return docs.length;
      });
      return { changed: n, skipped: ids.length - n };
    }
    case 'webCancel': {
      try {
        await cancelReq(str(data.id, 80), me.name, (r) => r.storeCode === sc);
      } catch (e) {
        if (e instanceof ApiError) throw new HttpsError('failed-precondition', e.message);
        throw e;
      }
      await reqRef(str(data.id, 80)).update({ undelivered: true });
      return { ok: true };
    }
  }
  return null;
}
