/**
 * PMH / Coupon trong Bot LINE của kho (chuyển từ Bot LINE PMH của Dashboard YCX, bỏ phần gọi AI).
 * Mọi câu trả lời đều bằng reply (miễn phí). Không push.
 *
 *  lineCoupons/{kho_MÃ}        kho mã (quản lý nạp trong app)        lineCouponReqs/{id}   yêu cầu chờ duyệt cấp mã
 *  lineFiltered/{kho_…}        thẻ đã lọc từ tin chuyển tiếp          lineBotConfig/{kho}   cấu hình PMH (tự duyệt, lệnh duyệt…)
 *  lineBotAdmins/{kho_LINE}    người quản trị bot (toàn quyền / duyệt / chỉ xem)
 *  lineBotCounters/{kho_loại_tháng}  số thứ tự thẻ PMH (chỉ máy chủ)
 */
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { lineText } from './core';
import { reply } from './line';
import { privateHintText, seedOf } from './nlu';
import {
  bareCode,
  cardMessages,
  categoryFromQuery,
  couponBubble,
  couponCategory,
  couponFlex,
  couponKind,
  displayDate,
  filterPmh,
  filteredId,
  HOLD_MIN,
  copyCard,
  holdCard,
  inventory,
  inventoryFlex,
  inventoryText,
  isClaimByNumber,
  isCmdList,
  isExpired,
  isPmhForm,
  isTakeHeld,
  isPmhHelp,
  isUnusedList,
  looksLikePmhList,
  matchesProduct,
  parseApprove,
  parseCancel,
  parsePmhForm,
  parsePmhPostback,
  parseTk,
  pmhLabel,
  PMH_HELP,
  productOf,
  syntaxListText,
  vnMonth,
  vnTime,
  vnToday,
  type CouponLike,
  type PmhItem,
} from './pmh';
import { webChat, webTap, webUnused } from './pmhWeb';
import { featuresOf, fs, isManagerUser, loadBot, loadUser, memberDocId, notifyApp, type GroupDoc, type MemberDoc } from './store';

export interface PCtx {
  storeCode: string;
  token: string;
  now: number;
}
export interface PSender {
  key: string;
  name: string;
  member: MemberDoc;
}
type PChat = { type: 'group' | 'room' | 'user'; id: string };

export interface CouponDoc extends CouponLike {
  storeCode: string;
  code: string;
  type: string;
  productName: string;
  status: 'UNUSED' | 'SENT' | 'USED';
  orderId?: string;
  warehouse?: string;
  recipient?: string;
  recipientKey?: string;
  recipientUid?: string | null;
  chatId?: string;
  cardIndex?: number;
  sentAt?: number;
  /** Mã xin qua bot đang được GIỮ chờ người xin bấm "Nhận mã" (chỉ có khi chưa chạm) */
  holdUntil?: number;
  confirmed?: boolean;
  confirmedAt?: number;
  /** Lần bấm "Nhận mã" (= lấy & dùng mã) */
  copiedAt?: number;
  /** holdUntil của lần giữ đã được bấm "Nhận mã" (chặn thẻ cũ) */
  takenHold?: number;
  /** Mã vừa tự hoàn về kho: báo vào nhóm ở lần trả lời PMH kế tiếp (hoặc push nếu bật), rồi xoá */
  returnNotice?: { chatId: string; name: string; product: string; at: number } | null;
  usedAt?: number;
  usedBy?: string;
  createdAt?: number;
  updatedAt?: number;
}
export interface PmhConfig {
  autoApprove: boolean; // đúng cú pháp là cấp mã ngay
  approveCommand: string; // lệnh duyệt thủ công, mặc định "DUYỆT"
  syntaxTemplate: string; // mẫu form ("{sp}" = tên sản phẩm)
  lowStock: number; // còn dưới số này thì cảnh báo nạp thêm
  autoRevokeMin: number; // mã đã cấp mà chưa bấm "Đã dùng" sau N phút thì trả về kho (0 = tắt)
  /** Cho lấy mã kho (tk, chạm sản phẩm, form, nhận phiếu) ngay trong nhóm. Tắt (mặc định): chỉ chat riêng 1:1 với bot */
  groupClaim: boolean;
}
export const PMH_DEFAULTS: PmhConfig = { autoApprove: true, approveCommand: 'DUYỆT', syntaxTemplate: '', lowStock: 3, autoRevokeMin: 0, groupClaim: false };

export async function loadPmhConfig(storeCode: string): Promise<PmhConfig> {
  const s = await fs().doc(`lineBotConfig/${storeCode}`).get();
  const d = (s.data() || {}) as Partial<PmhConfig>;
  return {
    autoApprove: d.autoApprove !== false,
    approveCommand: typeof d.approveCommand === 'string' && d.approveCommand.trim() ? d.approveCommand.trim().slice(0, 30) : 'DUYỆT',
    syntaxTemplate: typeof d.syntaxTemplate === 'string' ? d.syntaxTemplate.slice(0, 500) : '',
    lowStock: Number.isFinite(d.lowStock) ? Math.max(0, Math.min(100, Number(d.lowStock))) : 3,
    autoRevokeMin: Number.isFinite(d.autoRevokeMin) ? Math.max(0, Math.min(1440, Number(d.autoRevokeMin))) : 0,
    groupClaim: d.groupClaim === true,
  };
}

export type AdminRole = 'full' | 'approve' | 'view';
export async function adminRoleOf(storeCode: string, lineUserId: string): Promise<AdminRole | null> {
  const s = await fs().doc(`lineBotAdmins/${memberDocId(storeCode, lineUserId)}`).get();
  const d = s.data() as { active?: boolean; role?: AdminRole; storeCode?: string } | undefined;
  return d && d.active !== false && d.storeCode === storeCode && ['full', 'approve', 'view'].includes(d.role || '') ? (d.role as AdminRole) : null;
}
/** Người duyệt trên bot: quản lý của kho đã liên kết, hoặc Admin bot vai trò Toàn quyền / Duyệt đơn */
export async function canApproveOnBot(storeCode: string, me: PSender): Promise<boolean> {
  const role = await adminRoleOf(storeCode, me.key);
  if (role === 'full' || role === 'approve') return true;
  return isManagerUser(await loadUser(me.member.uid), storeCode);
}

/**
 * Lấy mã trong nhóm đang tắt: trả lời (miễn phí) hướng dẫn nhắn riêng cho bot, kèm đường dẫn mở chat 1:1 có sẵn chữ "tk".
 */
export async function privateOnlyHint(storeCode: string, name: string): Promise<Record<string, unknown>> {
  const bot = await loadBot(storeCode).catch(() => null);
  const id = bot?.basicId ? encodeURIComponent(bot.basicId) : '';
  const link = id ? `https://line.me/R/oaMessage/${id}/?tk` : '';
  return lineText(privateHintText(name, bot?.botName || 'bot', link, seedOf(`${name}${Date.now()}`)));
}

export const couponDocId = (storeCode: string, code: string) => `${storeCode}_${code.toUpperCase()}`;
const BUSY = '⏳ Mã vừa chọn đã được cấp cho người khác cùng lúc. Vui lòng gửi lại yêu cầu.';

async function loadCoupons(storeCode: string): Promise<(CouponDoc & { id: string })[]> {
  const snap = await fs().collection('lineCoupons').where('storeCode', '==', storeCode).limit(5000).get();
  return snap.docs.map((d) => ({ ...(d.data() as CouponDoc), id: d.id }));
}

/** Số thứ tự thẻ PMH trong tháng theo loại (Event / Giờ Vàng / PMH khác) */
async function nextIndex(storeCode: string, kind: string, count: number, now: number): Promise<number> {
  if (count <= 0) return 0;
  const ref = fs().doc(`lineBotCounters/${storeCode}_${kind}_${vnMonth(now)}`);
  try {
    return await fs().runTransaction(async (tx) => {
      const cur = Number((await tx.get(ref)).data()?.value) || 0;
      tx.set(ref, { storeCode, kind, month: vnMonth(now), value: cur + count, updatedAt: now }, { merge: true });
      return cur + 1;
    });
  } catch (e) {
    logger.warn('[lineBot] không cấp được số thẻ', { message: (e as Error).message });
    return 0;
  }
}

/** Giữ mã trong giao dịch: chỉ mã còn trống mới cấp được (hai người bấm cùng lúc không trùng) */
async function reserve(id: string, patch: Partial<CouponDoc>): Promise<boolean> {
  const ref = fs().doc(`lineCoupons/${id}`);
  return fs().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const st = s.data()?.status;
    if (!s.exists || (st && st !== 'UNUSED')) return false;
    tx.update(ref, patch as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
    return true;
  });
}

/** Các trường xoá khi mã quay về kho */
const backToStock = (now: number, reason: string) => ({
  status: 'UNUSED',
  orderId: '',
  recipient: '',
  recipientKey: '',
  recipientUid: null,
  chatId: '',
  holdUntil: FieldValue.delete(),
  confirmed: FieldValue.delete(),
  revokedAt: now,
  revokeReason: reason,
  updatedAt: now,
});
const HOLD_REASON = `Tự hoàn về kho: người xin không bấm "Nhận mã" trong ${HOLD_MIN} phút`;
const isHeld = (c: Pick<CouponDoc, 'status' | 'holdUntil' | 'confirmed'>) => c.status === 'SENT' && !!c.holdUntil && c.confirmed !== true;

export interface Released {
  id: string;
  storeCode: string;
  chatId: string;
  name: string;
  uid: string | null;
  product: string;
}

/**
 * Hoàn về kho các mã đang giữ quá HOLD_MIN phút mà người xin chưa bấm "Nhận mã". Có `storeCode`: chỉ kho đó (gọi khi có người
 * xin / xem tồn kho); không có: mọi kho (lịch chạy 5 phút). Báo người xin qua app (miễn phí); nhóm được báo ở lần trả lời
 * PMH kế tiếp (takeReturnNotices) hoặc push nếu kho bật push đặc biệt (lịch 5 phút). Trả danh sách mã đã hoàn.
 */
export async function releaseHolds(now: number, storeCode?: string): Promise<Released[]> {
  // Chỉ lọc theo một trường (holdUntil) để không cần chỉ mục ghép; mã đã chạm / đã hoàn thì trường này bị xoá
  const snap = await fs().collection('lineCoupons').where('holdUntil', '<=', now).limit(500).get();
  const due = snap.docs.filter((d) => {
    const c = d.data() as CouponDoc;
    return (!storeCode || c.storeCode === storeCode) && isHeld(c);
  });
  const out: Released[] = [];
  for (const d of due) {
    // Giao dịch: người xin vừa chạm cùng lúc thì không hoàn nhầm
    const r = await fs()
      .runTransaction(async (tx) => {
        const s = await tx.get(d.ref);
        const c = s.data() as CouponDoc | undefined;
        if (!c || !isHeld(c) || Number(c.holdUntil) > now) return null;
        const info: Released = { id: d.id, storeCode: c.storeCode, chatId: c.chatId || '', name: c.recipient || 'Người xin', uid: c.recipientUid || null, product: productOf(c) };
        tx.update(d.ref, {
          ...backToStock(now, HOLD_REASON),
          returnNotice: info.chatId ? { chatId: info.chatId, name: info.name, product: info.product, at: now } : null,
        } as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
        return info;
      })
      .catch(() => null);
    if (r) out.push(r);
  }
  // Báo người xin trong app (miễn phí, không tốn hạn mức LINE)
  for (const r of out)
    if (r.uid)
      await notifyApp([r.uid], r.storeCode, {
        title: '↩️ Mã PMH đã hoàn về kho',
        body: `${r.product}: quá ${HOLD_MIN} phút bạn chưa bấm "Nhận mã" nên mã đã hoàn về kho. Gõ "tk" để xin lại.`,
        link: null,
      }).catch(() => 0);
  // Mã đã chạm / đã dùng mà còn sót holdUntil (không nên có): dọn để lần sau không đọc lại
  const stray = snap.docs.filter((d) => !isHeld(d.data() as CouponDoc) && (!storeCode || (d.data() as CouponDoc).storeCode === storeCode));
  if (stray.length) {
    const b = fs().batch();
    stray.forEach((d) => b.update(d.ref, { holdUntil: FieldValue.delete() }));
    await b.commit().catch(() => undefined);
  }
  return out;
}

/**
 * Mã PMH hết hạn còn trong kho (chưa cấp, chưa dùng): tự xoá, không hỏi.
 * Mã đã cấp / đã dùng giữ lại làm lịch sử. Chỉ lọc theo một trường (expiryDate) để không cần chỉ mục ghép.
 * Xoá có điều kiện "chưa đổi từ lúc đọc": mã vừa được sửa (vd gia hạn) thì để lần sau xét lại.
 */
export async function purgeExpired(now: number): Promise<number> {
  const today = vnToday(now);
  const snap = await fs().collection('lineCoupons').where('expiryDate', '>', '').where('expiryDate', '<', today).limit(1000).get();
  const due = snap.docs.filter((d) => {
    const c = d.data() as CouponDoc;
    return (!c.status || c.status === 'UNUSED') && !c.holdUntil;
  });
  let n = 0;
  for (let i = 0; i < due.length; i += 400) {
    const b = fs().batch();
    const part = due.slice(i, i + 400);
    part.forEach((d) => b.delete(d.ref, { lastUpdateTime: d.updateTime }));
    await b
      .commit()
      .then(() => (n += part.length))
      .catch((e) => logger.warn('[lineBot] xoá mã hết hạn lỗi', { message: (e as Error).message }));
  }
  if (n) logger.info('[lineBot] đã xoá mã PMH hết hạn', { n });
  return n;
}

/** Câu báo các mã vừa hoàn về kho (dùng cho trả lời trong nhóm và push) */
export function returnNoticeText(list: { name: string; product: string }[]): string {
  const rows = list.slice(0, 10).map((x) => `• ${x.name} ➜ ${x.product}`);
  return `↩️ Quá ${HOLD_MIN} phút, mã đã về kho:\n${rows.join('\n')}${list.length > 10 ? `\n… và ${list.length - 10} mã khác` : ''}`;
}

/** Lấy (và xoá) các báo "mã đã hoàn về kho" chưa báo của một nhóm/chat */
export async function takeReturnNotices(storeCode: string, chatId: string): Promise<string | null> {
  if (!chatId) return null;
  const snap = await fs().collection('lineCoupons').where('returnNotice.chatId', '==', chatId).limit(50).get().catch(() => null);
  const docs = (snap?.docs || []).filter((d) => d.get('storeCode') === storeCode);
  if (!docs.length) return null;
  const b = fs().batch();
  docs.forEach((d) => b.update(d.ref, { returnNotice: null }));
  await b.commit().catch(() => undefined);
  return returnNoticeText(docs.map((d) => d.get('returnNotice') as { name: string; product: string }));
}

/** Trả các mã đã cấp quá lâu mà chưa bấm "Đã dùng" về kho (tuỳ chọn, mặc định tắt). Không gửi tin. */
export async function revokeStale(storeCode: string, minutes: number, now: number): Promise<number> {
  if (!minutes) return 0;
  const snap = await fs().collection('lineCoupons').where('storeCode', '==', storeCode).where('status', '==', 'SENT').limit(500).get();
  const stale = snap.docs.filter((d) => {
    const at = Number((d.data() as CouponDoc).sentAt) || 0;
    return at > 0 && now - at >= minutes * 60000;
  });
  if (!stale.length) return 0;
  const batch = fs().batch();
  for (const d of stale) batch.update(d.ref, backToStock(now, `Tự trả về kho sau ${minutes} phút chưa dùng`) as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
  await batch.commit();
  return stale.length;
}

interface IssueInput {
  product: string;
  categoryId?: string; // từ thẻ tồn kho
  orderId?: string;
  warehouse?: string;
  fromForm: boolean;
  /** Đang ở nhóm mà kho tắt "Lấy mã trong nhóm": không giữ mã, chỉ hướng dẫn chat riêng */
  groupBlocked?: boolean;
}

/** Cấp một mã (tự duyệt) hoặc ghi yêu cầu chờ duyệt. Trả null nếu sản phẩm không thuộc kho này (form của bot khác → im lặng). */
async function issue(ctx: PCtx, chat: PChat, me: PSender, inp: IssueInput, cfg: PmhConfig): Promise<unknown[] | null> {
  await releaseHolds(ctx.now, ctx.storeCode).catch(() => 0);
  await revokeStale(ctx.storeCode, cfg.autoRevokeMin, ctx.now).catch(() => 0);
  const all = await loadCoupons(ctx.storeCode);
  if (!all.length) return inp.fromForm ? null : [lineText('📭 Kho chưa có mã nào. Quản lý nạp mã trong app: Bot LINE › Coupon.')];
  const key = inp.product.trim();
  const keyLow = key.toLowerCase();
  const inCat = (c: CouponDoc) => !inp.categoryId || couponCategory(c).id === inp.categoryId;
  const matches = (c: CouponDoc) =>
    inp.categoryId ? inCat(c) && (productOf(c).toLowerCase() === keyLow || productOf(c).toLowerCase().includes(keyLow) || keyLow.includes(productOf(c).toLowerCase())) : matchesProduct(c, key);
  const ours = all.filter(matches);
  if (!ours.length && inp.fromForm) return null;
  if (inp.groupBlocked) return [await privateOnlyHint(ctx.storeCode, me.name)];
  const tag = `@${me.name}`;

  if (inp.orderId) {
    const dup = all.find((c) => c.orderId && c.orderId.toUpperCase() === inp.orderId!.toUpperCase() && c.status !== 'UNUSED');
    if (dup) return [lineText(`${tag}\n⚠️ TRÙNG MÃ ĐƠN HÀNG!\nĐơn [${inp.orderId}] đã được cấp mã trước đó:\n🛍️ ${productOf(dup)}${dup.cardIndex ? `\n➜ PMH ${pmhLabel(dup.cardIndex)}` : ''}\n👤 ${dup.recipient || '—'}`)];
  }

  const free = ours.filter((c) => c.status === 'UNUSED' && !isExpired(c, ctx.now));
  // Ưu tiên đúng tên, rồi mới đến gần đúng
  free.sort((a, b) => Number(productOf(b).toLowerCase() === keyLow) - Number(productOf(a).toLowerCase() === keyLow));

  if (!free.length) {
    const expired = ours.filter((c) => isExpired(c, ctx.now)).sort((a, b) => String(b.expiryDate).localeCompare(String(a.expiryDate)))[0];
    if (expired && !ours.some((c) => c.status === 'UNUSED' && !isExpired(c, ctx.now)))
      return [lineText(`${tag}\n⏰ Mã PMH cho [${productOf(expired)}] đã HẾT HẠN${expired.expiryDate ? ` (hạn đến hết ngày ${displayDate(expired.expiryDate)})` : ''}.`)];
    return [lineText(`${tag}\n❌ HẾT MÃ: [${ours[0] ? productOf(ours[0]) : key}] hiện không còn mã. Gõ "tk" xem sản phẩm khác hoặc báo quản lý nạp thêm.`)];
  }

  if (!cfg.autoApprove) {
    const ref = fs().collection('lineCouponReqs').doc();
    await ref.set({
      storeCode: ctx.storeCode,
      product: free[0] ? productOf(free[0]) : key,
      categoryId: inp.categoryId || couponCategory(free[0]).id,
      orderId: inp.orderId || '',
      warehouse: inp.warehouse || '',
      requesterKey: me.key,
      requesterName: me.name,
      requesterUid: me.member.uid || null,
      chatId: chat.id,
      status: 'pending',
      createdAt: ctx.now,
    });
    const approvers = await approverUids(ctx.storeCode);
    await notifyApp(approvers, ctx.storeCode, { title: `🎁 Xin cấp mã · ${me.name}`, body: `${productOf(free[0])}${inp.orderId ? ` · MĐH ${inp.orderId}` : ''}`, link: 'linebot:coupons', level: 'high' });
    return [lineText(`${tag}\n📋 Đã ghi nhận yêu cầu lấy PMH [${productOf(free[0])}]${inp.orderId ? `\nMĐH: ${inp.orderId}` : ''}\n⏳ Chờ người duyệt (gõ "${cfg.approveCommand}").`)];
  }

  // GIỮ mã cho người xin, chưa đưa mã: thẻ có nút "Nhận mã"; chạm trong HOLD_MIN phút thì nhận mã (ghi đã dùng),
  // không chạm thì mã tự hoàn về kho (releaseHolds). Số thẻ PMH chỉ cấp khi chạm (không bị nhảy số).
  const chosen = free[0];
  const holdUntil = ctx.now + HOLD_MIN * 60000;
  const ok = await reserve(chosen.id, {
    status: 'SENT',
    sentAt: ctx.now,
    chatId: chat.id,
    orderId: inp.orderId || '',
    warehouse: inp.warehouse || '',
    recipient: me.name,
    recipientKey: me.key,
    recipientUid: me.member.uid || null,
    confirmed: false,
    holdUntil,
    updatedAt: ctx.now,
  });
  if (!ok) return [lineText(BUSY)];
  const notice = await takeReturnNotices(ctx.storeCode, chat.id);
  return [
    ...(notice ? [lineText(notice)] : []),
    holdCard({ id: chosen.id, name: me.name, productName: productOf(chosen), category: couponCategory(chosen).name, orderId: inp.orderId, warehouse: inp.warehouse, holdUntil, now: ctx.now }),
  ];
}

/**
 * Người xin bấm "Nhận mã" trên thẻ giữ mã: ghi nhận đã lấy & DÙNG mã (tồn kho giảm), cấp số thẻ PMH,
 * mở thẻ copy mã. Chạm lại: chỉ báo "đã lấy" (không mở lại, không ghi thêm). Thẻ của lần giữ cũ (đã trả / hết hạn) không dùng được.
 */
async function takeHold(ctx: PCtx, me: PSender, id: string, cfg: PmhConfig, h?: number): Promise<unknown[] | null> {
  const ref = fs().doc(`lineCoupons/${id}`);
  const res = await fs().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const c = s.data() as CouponDoc | undefined;
    if (!c || c.storeCode !== ctx.storeCode) return null;
    const mine = c.recipientKey === me.key;
    // Đã bấm "Nhận mã" rồi: không mở lại thẻ (thẻ copy vẫn nằm trong chat)
    if (c.copiedAt && mine && c.status !== 'UNUSED' && (!h || c.takenHold === h)) return { kind: 'text' as const, text: '✅ Bạn đã lấy mã này rồi.' };
    if (c.status === 'USED') return { kind: 'text' as const, text: '⛔ Mã đã có người dùng.' };
    // Thẻ của lần giữ cũ (đã trả / đã hết hạn, mã có thể đang giữ lần mới): không dùng được
    if (!isHeld(c) || (h && Number(c.holdUntil) !== h)) return { kind: 'text' as const, text: '⌛ Thẻ đã hết hiệu lực. Gõ "tk" để lấy lại.' };
    if (!mine) return { kind: 'text' as const, text: `⛔ Mã đang giữ cho ${c.recipient || 'người khác'}, chỉ người xin mới chạm được.` };
    if (Number(c.holdUntil) <= ctx.now) {
      tx.update(ref, backToStock(ctx.now, HOLD_REASON) as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
      return { kind: 'text' as const, text: '⌛ Thẻ đã hết hiệu lực. Gõ "tk" để lấy lại.' };
    }
    tx.update(ref, { status: 'USED', confirmed: true, confirmedAt: ctx.now, copiedAt: ctx.now, usedAt: ctx.now, usedBy: me.name, takenHold: Number(c.holdUntil), holdUntil: FieldValue.delete(), updatedAt: ctx.now });
    return { kind: 'ok' as const, c: { ...c, id } };
  });
  if (!res) return null;
  if (res.kind === 'text') return [lineText(res.text)];
  const c = res.c;
  const idx = await nextIndex(ctx.storeCode, couponKind(couponCategory(c).name), 1, ctx.now);
  if (idx) await ref.update({ cardIndex: idx }).catch(() => undefined);
  // Mã được duyệt (DUYỆT / app): người xin đã chạm mới ghi mã vào yêu cầu
  const req = await fs().collection('lineCouponReqs').where('couponId', '==', id).limit(3).get().catch(() => null);
  for (const d of req?.docs || []) if (d.get('storeCode') === ctx.storeCode) await d.ref.update({ code: c.code, cardIndex: idx || null, confirmedAt: ctx.now }).catch(() => undefined);
  const all = await loadCoupons(ctx.storeCode).catch(() => [] as (CouponDoc & { id: string })[]);
  const left = all.filter((x) => x.status === 'UNUSED' && !isExpired(x, ctx.now) && productOf(x) === productOf(c)).length;
  const note = all.length ? (left === 0 ? '🚨 hết mã' : `còn ${left} mã${left < cfg.lowStock ? ' (sắp hết)' : ''}`) : undefined;
  return [copyCard({ name: me.name, productName: productOf(c), category: couponCategory(c).name, code: c.code, orderId: c.orderId, cardIndex: idx, usedAt: ctx.now, now: ctx.now, note })];
}

/** Các mã kho đang giữ cho một người (chưa bấm "Nhận mã", chưa quá hạn), hạn gần nhất trước */
async function heldFor(ctx: PCtx, me: PSender): Promise<(CouponDoc & { id: string })[]> {
  await releaseHolds(ctx.now, ctx.storeCode).catch(() => []);
  const snap = await fs().collection('lineCoupons').where('storeCode', '==', ctx.storeCode).where('recipientKey', '==', me.key).limit(200).get();
  return snap.docs
    .map((d) => ({ ...(d.data() as CouponDoc), id: d.id }))
    .filter((c) => isHeld(c) && Number(c.holdUntil) > ctx.now)
    .sort((a, b) => Number(a.holdUntil) - Number(b.holdUntil));
}
const heldCardOf = (ctx: PCtx, me: PSender, c: CouponDoc & { id: string }) =>
  holdCard({ id: c.id, name: me.name, productName: productOf(c), category: couponCategory(c).name, orderId: c.orderId, warehouse: c.warehouse, holdUntil: Number(c.holdUntil), now: ctx.now });

/** Người xin chạm "Không lấy, trả mã" trên thẻ giữ mã: trả mã về kho ngay */
async function cancelHold(ctx: PCtx, me: PSender, id: string, h?: number): Promise<unknown[] | null> {
  const ref = fs().doc(`lineCoupons/${id}`);
  const text = await fs().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const c = s.data() as CouponDoc | undefined;
    if (!c || c.storeCode !== ctx.storeCode || !isHeld(c) || (h && Number(c.holdUntil) !== h)) return null; // đã bấm "Nhận mã" / đã hoàn: bỏ qua
    if (c.recipientKey !== me.key) return `⛔ Mã đang giữ cho ${c.recipient || 'người khác'}.`;
    tx.update(ref, backToStock(ctx.now, `Người xin không lấy (${me.name})`) as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
    return '↩️ Đã trả mã về kho.';
  });
  return text ? [lineText(text)] : null;
}

async function approverUids(storeCode: string): Promise<string[]> {
  const out = new Set<string>();
  const mgr = await fs().collection('users').where('storeCode', '==', storeCode).where('status', '==', 'active').limit(300).get();
  for (const d of mgr.docs) if (isManagerUser({ uid: d.id, ...(d.data() as object) }, storeCode)) out.add(d.id);
  return [...out];
}

/**
 * Duyệt các yêu cầu đang chờ (lệnh DUYỆT trên bot hoặc nút Duyệt trong app). Như khi tự xin: mã chỉ được GIỮ cho người xin,
 * người xin bấm "Nhận mã" trong HOLD_MIN phút mới nhận được mã, quá hạn tự hoàn về kho.
 * `max`: số yêu cầu duyệt tối đa một lần (trên bot mỗi lần trả lời chỉ chứa được 5 tin: 1 dòng tóm tắt + 4 thẻ).
 */
export async function approvePending(
  storeCode: string,
  ids: string[] | null,
  orderId: string | null,
  approverName: string,
  now: number,
  max = 50,
): Promise<{ popups: Record<string, unknown>[]; lines: string[]; none: boolean; empty: boolean; more: number }> {
  let q = fs().collection('lineCouponReqs').where('storeCode', '==', storeCode).where('status', '==', 'pending');
  if (orderId) q = q.where('orderId', '==', orderId);
  const snap = await q.limit(50).get();
  const reqs = snap.docs.filter((d) => !ids || ids.includes(d.id)).sort((a, b) => (Number(a.get('createdAt')) || 0) - (Number(b.get('createdAt')) || 0));
  if (!reqs.length) return { popups: [], lines: [], none: true, empty: false, more: 0 };
  await releaseHolds(now, storeCode).catch(() => 0);
  const all = await loadCoupons(storeCode);
  const free = all.filter((c) => c.status === 'UNUSED' && !isExpired(c, now));
  if (!free.length) return { popups: [], lines: [], none: false, empty: true, more: 0 };
  const popups: Record<string, unknown>[] = [];
  const lines: string[] = [];
  const holdUntil = now + HOLD_MIN * 60000;
  let done = 0;
  for (const r of reqs) {
    if (done >= max) break;
    const d = r.data() as { product: string; categoryId?: string; orderId?: string; warehouse?: string; requesterName: string; requesterKey: string; requesterUid?: string | null; chatId?: string };
    const low = d.product.toLowerCase();
    let i = free.findIndex((c) => productOf(c).toLowerCase() === low);
    if (i < 0) i = free.findIndex((c) => matchesProduct(c, d.product));
    if (i < 0) continue;
    const c = free.splice(i, 1)[0];
    const ok = await reserve(c.id, {
      status: 'SENT',
      sentAt: now,
      chatId: d.chatId || '',
      orderId: d.orderId || '',
      warehouse: d.warehouse || '',
      recipient: d.requesterName,
      recipientKey: d.requesterKey,
      recipientUid: d.requesterUid || null,
      confirmed: false,
      holdUntil,
      updatedAt: now,
    });
    if (!ok) continue;
    done++;
    // Mã chưa ghi vào yêu cầu (người xin chưa bấm "Nhận mã"); số thẻ PMH cấp khi chạm
    await r.ref.update({ status: 'approved', couponId: c.id, decidedByName: approverName, decidedAt: now });
    popups.push(holdCard({ id: c.id, name: d.requesterName, productName: productOf(c), category: couponCategory(c).name, orderId: d.orderId, holdUntil, now }));
    lines.push(`${d.requesterName} ➜ ${productOf(c)} (bấm "Nhận mã" trước ${vnTime(holdUntil, now)})`);
    if (d.requesterUid)
      await notifyApp([d.requesterUid], storeCode, {
        title: '🎁 Đã duyệt cấp mã — bấm "Nhận mã" để lấy',
        body: `${productOf(c)}${d.orderId ? ` · MĐH ${d.orderId}` : ''}. Bấm "Nhận mã" trên thẻ LINE (hoặc nhắn "nhận phiếu" cho bot) trước ${vnTime(holdUntil, now)}, quá hạn mã tự hoàn về kho.`,
        link: null,
        level: 'high',
      });
  }
  const more = reqs.length - done > 0 && done >= max ? reqs.length - done : 0;
  return { popups, lines, none: false, empty: false, more };
}

const quoteFree = (t: string) => lineText(t);

/**
 * Xử lý tin chữ liên quan PMH. Trả true nếu đã xử lý (đã trả lời hoặc cố ý im lặng).
 * `explicitFilter`: tin bắt đầu bằng "lọc" (cho phép lọc trong nhóm).
 */
export async function handlePmhText(ctx: PCtx, chat: PChat, group: GroupDoc | null, me: PSender, text: string, replyToken: string): Promise<boolean> {
  const f = featuresOf(group);
  const inGroup = chat.type !== 'user';
  const say = (msgs: unknown[]) => reply(ctx.token, replyToken, msgs);
  const raw = String(text || '').trim();
  if (!raw) return false;

  // Mã đơn, "pmh" → lấy mã từ admintnb.com (khi kho bật); chưa bật thì "pmh" vẫn là hướng dẫn
  const web = await webChat(ctx, inGroup, me, raw);
  if (web) {
    await say(web);
    return true;
  }

  // Lệnh duyệt cấp mã
  const cfgP = loadPmhConfig(ctx.storeCode);
  const firstLine = raw.split(/\r?\n/)[0];
  if (f.pmhIssue && raw.split(/\r?\n/).length === 1) {
    const cfg = await cfgP;
    const ap = parseApprove(firstLine, cfg.approveCommand);
    if (ap) {
      // Không có yêu cầu nào và không phải người duyệt: coi như chat thường (chữ "duyệt" rất hay gặp)
      const can = await canApproveOnBot(ctx.storeCode, me);
      const pending = await fs().collection('lineCouponReqs').where('storeCode', '==', ctx.storeCode).where('status', '==', 'pending').limit(1).get();
      if (pending.empty && !can) return false;
      if (!can) {
        await say([quoteFree('⛔ Chỉ người duyệt của bot (quản lý của kho hoặc Admin bot vai trò Toàn quyền / Duyệt đơn) mới duyệt cấp mã được.')]);
        return true;
      }
      const r = await approvePending(ctx.storeCode, null, 'orderId' in ap ? ap.orderId : null, me.name, ctx.now, 4);
      if (r.none) await say([quoteFree('orderId' in ap ? `⚠️ Không có yêu cầu chờ duyệt cho đơn [${ap.orderId}].` : 'Không có yêu cầu nào đang chờ duyệt.')]);
      else if (r.empty) await say([quoteFree('❌ Kho đã hết mã khả dụng để duyệt. Nạp thêm mã trong app.')]);
      else if (!r.popups.length) await say([quoteFree('❌ Không đủ mã phù hợp trong kho cho các yêu cầu đang chờ.')]);
      else
        await say([
          quoteFree(
            `✅ Đã duyệt ${r.popups.length} mã:\n${r.lines.map((l) => `• ${l}`).join('\n')}\n⏳ Người xin bấm "Nhận mã" trong ${HOLD_MIN} phút để lấy mã, quá hạn mã tự hoàn về kho.${r.more ? `\n📋 Còn ${r.more} yêu cầu chờ — gõ "${cfg.approveCommand}" lần nữa.` : ''}`,
          ),
          ...r.popups,
        ]);
      return true;
    }
  }

  // Lấy mã trong nhóm đang tắt (mặc định): tk / chạm / form / nhận phiếu chỉ chạy khi chat riêng với bot
  const groupBlocked = async () => inGroup && !(await cfgP).groupClaim;

  // Mở lại thẻ các mã đang giữ cho mình (khi được duyệt trong app, hoặc thẻ bị trôi)
  if (isTakeHeld(raw) && f.pmhIssue) {
    if (await groupBlocked()) {
      const any = await fs().collection('lineCoupons').where('storeCode', '==', ctx.storeCode).limit(1).get();
      if (any.empty) return false;
      await say([await privateOnlyHint(ctx.storeCode, me.name)]);
      return true;
    }
    const held = await heldFor(ctx, me);
    if (!held.length) {
      const any = await fs().collection('lineCoupons').where('storeCode', '==', ctx.storeCode).limit(1).get();
      if (any.empty && inGroup) return false;
      await say([quoteFree(`@${me.name}\nℹ️ Không có mã nào đang giữ chờ bạn bấm "Nhận mã".`)]);
      return true;
    }
    await say(held.slice(0, 5).map((c) => heldCardOf(ctx, me, c)));
    return true;
  }

  // Tồn kho
  const tk = parseTk(raw);
  if (tk && f.pmhStock) {
    const cfg = await cfgP;
    await releaseHolds(ctx.now, ctx.storeCode).catch(() => 0);
    await revokeStale(ctx.storeCode, cfg.autoRevokeMin, ctx.now).catch(() => 0);
    const all = await loadCoupons(ctx.storeCode);
    if (!all.length) {
      if (!inGroup) await say([quoteFree('📭 Kho chưa có mã PMH nào.')]);
      return !inGroup; // nhóm: "tk" có thể là chat thường → để luồng khác xử lý
    }
    if (await groupBlocked()) {
      await say([await privateOnlyHint(ctx.storeCode, me.name)]);
      return true;
    }
    const cats = inventory(all, ctx.now);
    if (tk.query) {
      const id = categoryFromQuery(tk.query, all);
      const cat = id ? cats.find((c) => c.meta.id === id) : null;
      if (!cat) {
        await say([quoteFree(`⚠️ Không có loại "${tk.query}". Đang có: ${cats.map((c) => `${c.meta.name} (tk ${c.meta.prefix})`).join(', ')}`)]);
        return true;
      }
      if (cat.expired) await say([quoteFree(`⏰ Nhóm ${cat.meta.title} đã HẾT HẠN${cat.latestExpiry ? ` (đến hết ngày ${displayDate(cat.latestExpiry)})` : ''}.`)]);
      else if (!cat.unused) await say([quoteFree(inventoryText(cat))]);
      else await say([inventoryFlex(cat)]);
      return true;
    }
    const notice = await takeReturnNotices(ctx.storeCode, chat.id);
    const shown = cats.filter((c) => c.unused > 0 && !c.expired).slice(0, notice ? 4 : 5);
    await say([...(notice ? [quoteFree(notice)] : []), ...(shown.length ? shown.map(inventoryFlex) : [quoteFree('📊 TỒN KHO PMH\nHiện không còn mã khả dụng. Quản lý nạp thêm trong app.')])]);
    return true;
  }

  // Cú pháp
  if (isCmdList(raw) && f.pmhIssue) {
    const all = await loadCoupons(ctx.storeCode);
    if (!all.length && inGroup) return false;
    await say([quoteFree(syntaxListText(all.filter((c) => c.status === 'UNUSED'), (await cfgP).syntaxTemplate))]);
    return true;
  }
  if (isPmhHelp(raw)) {
    await say([quoteFree(PMH_HELP)]);
    return true;
  }

  // Xin mã bằng cú pháp số: chỉ hướng dẫn (giống bản gốc)
  if (isClaimByNumber(raw) && f.pmhIssue) {
    const any = await fs().collection('lineCoupons').where('storeCode', '==', ctx.storeCode).limit(1).get();
    if (any.empty) return false;
    if (await groupBlocked()) await say([await privateOnlyHint(ctx.storeCode, me.name)]);
    else await say([quoteFree(`@${me.name}\n⚠️ Bot chỉ cấp mã khi chạm vào sản phẩm trên thẻ tồn kho. Gõ "tk" để mở thẻ.`)]);
    return true;
  }

  // Huỷ / trả mã
  const cancel = parseCancel(raw);
  if (cancel && f.pmhCancel) {
    if (cancel.bare) {
      await say([quoteFree('↩️ Trả mã về kho: gõ "huy <mã coupon>" hoặc "huy <MĐH>".')]);
      return true;
    }
    const target = cancel.target!;
    let doc = await fs().doc(`lineCoupons/${couponDocId(ctx.storeCode, target)}`).get();
    if (!doc.exists) {
      const q = await fs().collection('lineCoupons').where('storeCode', '==', ctx.storeCode).where('orderId', '==', target).limit(1).get();
      if (!q.empty) doc = q.docs[0];
    }
    if (!doc.exists) {
      if (!inGroup) await say([quoteFree(`⚠️ Không tìm thấy mã hoặc MĐH [${target}] trong kho.`)]);
      return !inGroup;
    }
    const c = doc.data() as CouponDoc;
    if (c.status === 'USED') {
      await say([quoteFree('⚠️ Mã này đã được SỬ DỤNG — không trả về kho được.')]);
      return true;
    }
    if (c.status === 'UNUSED') {
      await say([quoteFree('ℹ️ Mã này đang ở trong kho, chưa cấp cho ai.')]);
      return true;
    }
    if (c.recipientKey !== me.key && !(await canApproveOnBot(ctx.storeCode, me))) {
      await say([quoteFree('⛔ Chỉ người đã nhận mã (hoặc người duyệt của bot) mới trả mã được.')]);
      return true;
    }
    await doc.ref.update(backToStock(ctx.now, `Trả qua bot bởi ${me.name}`) as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>);
    await say([quoteFree(`✅ Đã trả mã về kho.\n🛍️ ${productOf(c)}${c.cardIndex ? `\n➜ PMH ${pmhLabel(c.cardIndex)}` : ''}`)]);
    return true;
  }

  // Tra trạng thái một mã
  const code = bareCode(raw);
  if (code && f.pmhLookup) {
    const [cDoc, fSnap] = await Promise.all([
      fs().doc(`lineCoupons/${couponDocId(ctx.storeCode, code)}`).get(),
      fs().collection('lineFiltered').where('storeCode', '==', ctx.storeCode).where('code', '==', code).limit(5).get(),
    ]);
    const docs = [...(cDoc.exists ? [cDoc.data() as CouponDoc] : []), ...fSnap.docs.map((d) => d.data() as CouponDoc)];
    if (!docs.length) {
      if (inGroup) return false;
      await say([quoteFree('⚠️ Không tìm thấy mã này trong kho.')]);
      return true;
    }
    await say([quoteFree(statusText(docs, ctx.now))]);
    return true;
  }

  // Lọc tin phát mã: chat riêng (mã đứng tên mình); trong nhóm tự lọc khi thấy tin phát mã (như bot cũ),
  // mã đứng tên ai thì thẻ thuộc người đó. "lọc …" trong nhóm: chỉ lọc mã của người gửi, luôn trả lời.
  const explicit = /^[./!#]?(?:lọc|loc)\b/i.test(raw.normalize('NFC'));
  if (f.pmhFilter && looksLikePmhList(raw, explicit)) {
    const out = inGroup && !explicit ? await filterForGroup(ctx, me, raw) : await filterForSender(ctx, me, raw, inGroup, explicit);
    if (!out.length) return false; // nhóm: không mã nào khớp người trong kho → im lặng
    await say(out);
    return true;
  }
  // csd: PMH chưa sử dụng của kho (đã lấy từ admintnb.com rồi huỷ) + thẻ PMH lọc chưa dùng tháng này + mã kho đang giữ cho mình (chưa bấm "Nhận mã"), mã đang giữ đứng trước
  if (isUnusedList(raw) && (f.pmhFilter || f.pmhIssue)) {
    const [web, snap, held] = await Promise.all([
      webUnused(ctx, me),
      f.pmhFilter ? fs().collection('lineFiltered').where('storeCode', '==', ctx.storeCode).where('byKey', '==', me.key).where('month', '==', vnMonth(ctx.now)).limit(200).get() : null,
      f.pmhIssue ? heldFor(ctx, me) : ([] as (CouponDoc & { id: string })[]),
    ]);
    const rows = (snap?.docs || []).map((d) => ({ ...(d.data() as FilteredDoc), id: d.id })).filter((x) => x.status !== 'USED');
    // Lấy mã trong nhóm đang tắt: mã kho đang giữ không mở trong nhóm, chỉ nhắc nhắn riêng
    const heldHere = held.length && inGroup && !(await cfgP).groupClaim ? [] : held;
    const heldNote = [
      held.length && !heldHere.length ? `⏳ Bạn có ${held.length} mã kho đang giữ — nhắn "csd" hoặc "nhận phiếu" khi chat riêng với bot để bấm "Nhận mã".` : '',
      web && inGroup ? `🎁 Kho có ${web.total} PMH chưa sử dụng. Nhắn "csd" khi chat riêng với bot để xem.` : '',
    ].filter(Boolean).join('\n');
    const pool = web && !inGroup ? [web.flex] : [];
    if (!rows.length && !heldHere.length) {
      if (pool.length) await say(pool);
      else await say([quoteFree(heldNote ? `@${me.name}\n${heldNote}` : '🎉 Tháng này bạn không còn thẻ PMH nào chưa dùng.')]);
      return true;
    }
    rows.sort((a, b) => (a.cardIndex || 0) - (b.cardIndex || 0));
    const bubbles = [...heldHere.map((c) => (heldCardOf(ctx, me, c) as { contents: Record<string, unknown> }).contents), ...rows.map(filteredCard)].slice(0, heldNote ? 40 : 50);
    const alt = [heldHere.length ? `${heldHere.length} mã đang giữ` : '', rows.length ? `${rows.length} thẻ PMH chưa dùng` : ''].filter(Boolean).join(' · ');
    await say([...pool, ...(heldNote ? [quoteFree(heldNote)] : []), ...cardMessages(bubbles, `🎁 ${alt}`)].slice(0, 5));
    return true;
  }

  // Form xin PMH
  if (isPmhForm(raw) && f.pmhIssue) {
    const form = parsePmhForm(raw);
    if (!form.orderId || !form.product) return false;
    const out = await issue(ctx, chat, me, { product: form.product, orderId: form.orderId, warehouse: form.warehouse, fromForm: true, groupBlocked: await groupBlocked() }, await cfgP);
    if (!out) return false; // sản phẩm không thuộc kho này
    await say(out);
    return true;
  }
  return false;
}

interface FilteredDoc {
  storeCode: string;
  code: string;
  productName: string;
  category: string;
  recipient: string;
  orderId?: string | null;
  note?: string | null;
  cardIndex?: number;
  status: 'UNUSED' | 'USED';
  byKey: string;
  byName: string;
  month: string;
  filteredAt: number;
  usedAt?: number;
  usedBy?: string;
  usedByKey?: string;
}
const filteredCard = (x: FilteredDoc & { id: string }) =>
  couponBubble({
    name: x.recipient,
    productName: x.productName,
    category: x.category,
    code: x.code,
    orderId: x.orderId || undefined,
    note: x.note || undefined,
    cardIndex: x.cardIndex,
    source: 'filter', // nút xanh chép mã ngay + dòng nhỏ "Báo đã dùng"
    usedData: JSON.stringify({ a: 'fu', id: x.id }),
  });

function statusText(docs: CouponDoc[], now: number): string {
  const used = docs.find((d) => d.status === 'USED');
  const d = used || docs[0];
  const label = d.cardIndex ? `PMH ${pmhLabel(d.cardIndex)}` : 'Mã này';
  if (used) return `👉 ${label} đã được sử dụng${used.usedAt ? ` lúc ${vnTime(used.usedAt, now)}` : ''}!\n↳ ${used.usedBy || 'Người dùng LINE'}`;
  const extra = [productOf(d) ? `🛍️ ${productOf(d)}` : '', d.recipient ? `👤 ${isHeld(d) ? 'Đang giữ cho' : 'Cấp cho'}: ${d.recipient}` : ''].filter(Boolean).join('\n');
  const held = isHeld(d) && Number(d.holdUntil) > now ? `\n⏳ Chờ người xin bấm "Nhận mã" đến ${vnTime(Number(d.holdUntil), now)}, quá hạn tự hoàn về kho.` : '';
  return `✅ ${label} CHƯA được sử dụng.${d.status === 'UNUSED' && !d.recipient ? '\n📦 Đang trong kho.' : ''}${extra ? `\n${extra}` : ''}${held}`;
}

/** Tên để lọc: tên LINE, tên trong app, và tên/mã NV người dùng tự khai (/tenloc) */
export function namesOf(m: MemberDoc & { pmhNames?: string[] }): string[] {
  return [...new Set([m.lineName, m.appName || '', ...(m.pmhNames || [])].map((s) => String(s || '').trim()).filter((s) => s.length >= 2))];
}

async function filterForSender(ctx: PCtx, me: PSender, text: string, inGroup: boolean, explicit: boolean): Promise<unknown[]> {
  const names = namesOf(me.member as MemberDoc & { pmhNames?: string[] });
  const r = filterPmh(text, names);
  if (!r.items.length) {
    return [lineText(`🔍 Không có mã nào đứng tên ${names.slice(0, 3).join(', ') || 'bạn'} trong ${r.total} mã chuyển tiếp.\n💡 Thêm tên/mã NV để lọc: /tenloc Nguyễn Văn A, 12345`)];
  }
  void inGroup;
  void explicit;
  return saveFiltered(ctx, r.items.map((it) => ({ it, key: me.key, name: me.name })));
}

/**
 * Tin phát mã đăng trong nhóm: mỗi mã giao cho người trong kho có tên khớp (người gửi xét trước).
 * Không mã nào khớp ai: trả [] để bot im lặng.
 */
async function filterForGroup(ctx: PCtx, me: PSender, text: string): Promise<unknown[]> {
  const snap = await fs().collection('lineMembers').where('storeCode', '==', ctx.storeCode).limit(800).get();
  const others = snap.docs.map((d) => d.data() as MemberDoc & { pmhNames?: string[] }).filter((m) => m.lineUserId && m.lineUserId !== me.key);
  const people = [{ key: me.key, name: me.name, names: namesOf(me.member as MemberDoc & { pmhNames?: string[] }) }, ...others.map((m) => ({ key: m.lineUserId, name: m.appName || m.lineName, names: namesOf(m) }))];
  const taken = new Set<string>();
  const picked: { it: PmhItem; key: string; name: string }[] = [];
  for (const p of people) {
    if (!p.names.length) continue;
    for (const it of filterPmh(text, p.names).items) {
      const k = `${it.code}|${it.recipient.toLowerCase()}`;
      if (taken.has(k)) continue;
      taken.add(k);
      picked.push({ it, key: p.key, name: p.name });
    }
  }
  if (!picked.length) return [];
  return saveFiltered(ctx, picked);
}

/** Lưu thẻ đã lọc (bỏ mã đã lọc trước đó), đánh số theo loại, trả thẻ để gửi */
async function saveFiltered(ctx: PCtx, picked: { it: PmhItem; key: string; name: string }[]): Promise<unknown[]> {
  const r = { items: picked.map((x) => x.it) };
  const ids = r.items.map((it) => filteredId(ctx.storeCode, it.code, it.recipient));
  const existing = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const refs = ids.slice(i, i + 100).map((id) => fs().doc(`lineFiltered/${id}`));
    const snaps = await fs().getAll(...refs);
    snaps.forEach((s) => s.exists && existing.add(s.id));
  }
  const fresh = r.items.map((it, i) => ({ it, id: ids[i], key: picked[i].key, name: picked[i].name })).filter((x) => !existing.has(x.id));
  if (!fresh.length) return [lineText(`ℹ️ ${r.items.length} mã trong tin này đã được lọc trước đó. Gõ "csd" để xem thẻ chưa dùng.`)];
  // Đánh số theo loại
  const byKind = new Map<string, number[]>();
  fresh.forEach((x, i) => {
    const k = couponKind(x.it.category);
    byKind.set(k, [...(byKind.get(k) || []), i]);
  });
  const index: number[] = [];
  for (const [k, pos] of byKind) {
    const start = await nextIndex(ctx.storeCode, k, pos.length, ctx.now);
    pos.forEach((p, j) => (index[p] = start ? start + j : 0));
  }
  const batch = fs().batch();
  const docs: (FilteredDoc & { id: string })[] = fresh.map((x, i) => ({
    id: x.id,
    storeCode: ctx.storeCode,
    code: x.it.code,
    productName: x.it.productName,
    category: x.it.category,
    recipient: x.it.recipient,
    orderId: x.it.orderId || null,
    note: x.it.note || null,
    cardIndex: index[i] || i + 1,
    status: 'UNUSED',
    byKey: fresh[i].key,
    byName: fresh[i].name,
    month: vnMonth(ctx.now),
    filteredAt: ctx.now,
  }));
  for (const d of docs) {
    const { id, ...data } = d;
    batch.set(fs().doc(`lineFiltered/${id}`), data, { merge: true });
  }
  await batch.commit();
  return cardMessages(docs.map(filteredCard), `🎁 Lọc được ${docs.length} mã PMH`);
}

/** Nút trên thẻ PMH. Trả true nếu là nút PMH. */
export async function handlePmhPostback(ctx: PCtx, chat: PChat, group: GroupDoc | null, me: PSender, data: string, replyToken: string): Promise<boolean> {
  const say = (msgs: unknown[]) => reply(ctx.token, replyToken, msgs);
  // Chạm loại PMH trên thẻ chọn (lấy từ admintnb.com); mảng rỗng: kết quả sẽ về sau bằng chính mã trả lời này
  const web = await webTap(ctx, chat.type !== 'user', me, data, replyToken);
  if (web) {
    if (web.length) await say(web);
    return true;
  }
  const p = parsePmhPostback(data);
  if (!p) return false;
  if (p.a === 'pc') {
    if (!featuresOf(group).pmhIssue) return true;
    const cfg = await loadPmhConfig(ctx.storeCode);
    const out = await issue(ctx, chat, me, { product: p.p, categoryId: p.c, fromForm: false, groupBlocked: chat.type !== 'user' && !cfg.groupClaim }, cfg);
    if (out) await say(out);
    return true;
  }
  if (p.a === 'pk') {
    const out = await takeHold(ctx, me, p.id, await loadPmhConfig(ctx.storeCode), p.h);
    if (out) await say(out);
    return true;
  }
  if (p.a === 'px') {
    const out = await cancelHold(ctx, me, p.id, p.h);
    if (out) await say(out);
    return true;
  }
  if (p.a === 'fx') return true; // "Không" trên popup đã dùng thẻ lọc: không làm gì
  if (p.a === 'pu') {
    const ref = fs().doc(`lineCoupons/${p.id}`);
    const res = await fs().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const c = s.data() as CouponDoc | undefined;
      if (!c || c.storeCode !== ctx.storeCode) return null;
      if (c.status === 'USED') return { text: `ℹ️ Mã này đã được ghi nhận dùng${c.usedAt ? ` lúc ${vnTime(c.usedAt, ctx.now)}` : ''} (${c.usedBy || '—'}).` };
      if (c.status !== 'SENT') return { text: 'ℹ️ Mã này đã được trả về kho.' };
      if (isHeld(c)) return { text: '⏳ Mã chưa được lấy — người xin bấm "Nhận mã" trên thẻ trước.' };
      if (c.recipientKey && c.recipientKey !== me.key) return { text: `⛔ Mã này cấp cho ${c.recipient || 'người khác'}; chỉ người nhận bấm được.` };
      tx.update(ref, { status: 'USED', usedAt: ctx.now, usedBy: me.name, updatedAt: ctx.now });
      return { text: `👉 ${c.cardIndex ? `PMH ${pmhLabel(c.cardIndex)}` : 'Mã'} sử dụng lúc ${vnTime(ctx.now, ctx.now)}!\n↳ ${me.name}\n🛍️ ${productOf(c)}` };
    });
    if (res) await say([lineText(res.text)]);
    return true;
  }
  // Thẻ đã lọc: bấm "Báo đã dùng" (fu) là ghi người đó đã sử dụng ngay, bot trả đúng 1 tin (chỉ 1 lần).
  // fk: nút "Đã dùng" trên popup xác nhận cũ (thẻ đã gửi trước đây) vẫn chạy như cũ.
  const ref = fs().doc(`lineFiltered/${p.id}`);
  const fLabel = (x: FilteredDoc) => `${x.productName} · ${couponKind(x.category) === 'event' ? 'Coupon Event' : couponKind(x.category) === 'gvgs' ? 'Coupon GVGS' : 'PMH'} ${pmhLabel(x.cardIndex)}`.trim();
  const res = await fs().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const x = s.data() as FilteredDoc | undefined;
    if (!x || x.storeCode !== ctx.storeCode) return null;
    const label = fLabel(x);
    if (x.status === 'USED') return null; // chỉ bấm 1 lần: thẻ đã dùng thì bấm lại im lặng
    tx.update(ref, { status: 'USED', usedAt: ctx.now, usedBy: me.name, usedByKey: me.key });
    return `👉 ${me.name} đã sử dụng ${label} lúc ${vnTime(ctx.now, ctx.now)}`;
  });
  if (res) await say([lineText(res)]);
  void chat;
  return true;
}

/** /tenloc <tên1>, <tên2>: tên / mã NV dùng để lọc mã đứng tên mình */
export async function setFilterNames(ctx: PCtx, me: PSender, body: string): Promise<string> {
  const names = body
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 5)
    .map((s) => s.slice(0, 60));
  const ref = fs().doc(`lineMembers/${memberDocId(ctx.storeCode, me.key)}`);
  if (!body.trim()) {
    const cur = namesOf(me.member as MemberDoc & { pmhNames?: string[] });
    return `🔎 Bot lọc mã đứng tên: ${cur.join(', ') || '—'}\nĐổi: /tenloc Nguyễn Văn A, 12345 · Xoá: /tenloc xoa`;
  }
  if (/^(xoa|xoá|xóa)$/i.test(body.trim())) {
    await ref.set({ pmhNames: FieldValue.delete() }, { merge: true });
    return '🗑️ Đã xoá tên lọc riêng. Bot lọc theo tên LINE và tên trong app.';
  }
  await ref.set({ pmhNames: names }, { merge: true });
  return `✅ Bot sẽ lọc mã đứng tên: ${namesOf({ ...(me.member as MemberDoc), pmhNames: names }).join(', ')}`;
}

export { couponFlex };
