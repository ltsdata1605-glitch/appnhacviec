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
  inventory,
  inventoryFlex,
  inventoryText,
  isClaimByNumber,
  isCmdList,
  isExpired,
  isPmhForm,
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
  type CouponLike,
  type PmhItem,
} from './pmh';
import { featuresOf, fs, isManagerUser, loadUser, memberDocId, notifyApp, type GroupDoc, type MemberDoc } from './store';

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
}
export const PMH_DEFAULTS: PmhConfig = { autoApprove: true, approveCommand: 'DUYỆT', syntaxTemplate: '', lowStock: 3, autoRevokeMin: 0 };

export async function loadPmhConfig(storeCode: string): Promise<PmhConfig> {
  const s = await fs().doc(`lineBotConfig/${storeCode}`).get();
  const d = (s.data() || {}) as Partial<PmhConfig>;
  return {
    autoApprove: d.autoApprove !== false,
    approveCommand: typeof d.approveCommand === 'string' && d.approveCommand.trim() ? d.approveCommand.trim().slice(0, 30) : 'DUYỆT',
    syntaxTemplate: typeof d.syntaxTemplate === 'string' ? d.syntaxTemplate.slice(0, 500) : '',
    lowStock: Number.isFinite(d.lowStock) ? Math.max(0, Math.min(100, Number(d.lowStock))) : 3,
    autoRevokeMin: Number.isFinite(d.autoRevokeMin) ? Math.max(0, Math.min(1440, Number(d.autoRevokeMin))) : 0,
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
  for (const d of stale)
    batch.update(d.ref, { status: 'UNUSED', orderId: '', recipient: '', recipientKey: '', recipientUid: null, chatId: '', revokedAt: now, revokeReason: `Tự trả về kho sau ${minutes} phút chưa dùng`, updatedAt: now });
  await batch.commit();
  return stale.length;
}

function issuedCard(c: CouponDoc & { id: string }, name: string, extra?: { orderId?: string; warehouse?: string; note?: string; cardIndex?: number }) {
  return couponBubble({
    name,
    productName: productOf(c),
    category: couponCategory(c).name,
    code: c.code,
    orderId: extra?.orderId || undefined,
    warehouse: extra?.warehouse || undefined,
    note: extra?.note,
    cardIndex: extra?.cardIndex || undefined,
    source: 'stock',
    usedData: JSON.stringify({ a: 'pu', id: c.id }),
  });
}

interface IssueInput {
  product: string;
  categoryId?: string; // từ thẻ tồn kho
  orderId?: string;
  warehouse?: string;
  fromForm: boolean;
}

/** Cấp một mã (tự duyệt) hoặc ghi yêu cầu chờ duyệt. Trả null nếu sản phẩm không thuộc kho này (form của bot khác → im lặng). */
async function issue(ctx: PCtx, chat: PChat, me: PSender, inp: IssueInput, cfg: PmhConfig): Promise<unknown[] | null> {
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

  const chosen = free[0];
  const kind = couponKind(couponCategory(chosen).name);
  const idx = await nextIndex(ctx.storeCode, kind, 1, ctx.now);
  const ok = await reserve(chosen.id, {
    status: 'SENT',
    sentAt: ctx.now,
    chatId: chat.id,
    orderId: inp.orderId || '',
    warehouse: inp.warehouse || '',
    recipient: me.name,
    recipientKey: me.key,
    recipientUid: me.member.uid || null,
    ...(idx ? { cardIndex: idx } : {}),
    updatedAt: ctx.now,
  });
  if (!ok) return [lineText(BUSY)];
  const left = free.length - 1;
  const note = left < cfg.lowStock ? (left === 0 ? `🚨 [${productOf(chosen)}] vừa hết mã — quản lý nạp thêm.` : `⚠️ [${productOf(chosen)}] chỉ còn ${left} mã.`) : undefined;
  return [{ type: 'flex', altText: `🎁 Mã coupon — ${productOf(chosen)}`, contents: issuedCard(chosen, me.name, { orderId: inp.orderId, warehouse: inp.warehouse, note, cardIndex: idx }) }];
}

async function approverUids(storeCode: string): Promise<string[]> {
  const out = new Set<string>();
  const mgr = await fs().collection('users').where('storeCode', '==', storeCode).where('status', '==', 'active').limit(300).get();
  for (const d of mgr.docs) if (isManagerUser({ uid: d.id, ...(d.data() as object) }, storeCode)) out.add(d.id);
  return [...out];
}

/** Cấp mã cho các yêu cầu đang chờ (lệnh DUYỆT trên bot hoặc nút Duyệt trong app) */
export async function approvePending(storeCode: string, ids: string[] | null, orderId: string | null, approverName: string, now: number): Promise<{ cards: Record<string, unknown>[]; lines: string[]; none: boolean; empty: boolean }> {
  let q = fs().collection('lineCouponReqs').where('storeCode', '==', storeCode).where('status', '==', 'pending');
  if (orderId) q = q.where('orderId', '==', orderId);
  const snap = await q.limit(50).get();
  const reqs = snap.docs.filter((d) => !ids || ids.includes(d.id));
  if (!reqs.length) return { cards: [], lines: [], none: true, empty: false };
  const all = await loadCoupons(storeCode);
  const free = all.filter((c) => c.status === 'UNUSED' && !isExpired(c, now));
  if (!free.length) return { cards: [], lines: [], none: false, empty: true };
  const cards: Record<string, unknown>[] = [];
  const lines: string[] = [];
  for (const r of reqs) {
    const d = r.data() as { product: string; categoryId?: string; orderId?: string; warehouse?: string; requesterName: string; requesterKey: string; requesterUid?: string | null; chatId?: string };
    const low = d.product.toLowerCase();
    let i = free.findIndex((c) => productOf(c).toLowerCase() === low);
    if (i < 0) i = free.findIndex((c) => matchesProduct(c, d.product));
    if (i < 0) continue;
    const c = free.splice(i, 1)[0];
    const idx = await nextIndex(storeCode, couponKind(couponCategory(c).name), 1, now);
    const ok = await reserve(c.id, {
      status: 'SENT',
      sentAt: now,
      chatId: d.chatId || '',
      orderId: d.orderId || '',
      warehouse: d.warehouse || '',
      recipient: d.requesterName,
      recipientKey: d.requesterKey,
      recipientUid: d.requesterUid || null,
      ...(idx ? { cardIndex: idx } : {}),
      updatedAt: now,
    });
    if (!ok) continue;
    await r.ref.update({ status: 'approved', couponId: c.id, code: c.code, cardIndex: idx || null, decidedByName: approverName, decidedAt: now });
    cards.push(issuedCard(c, d.requesterName, { orderId: d.orderId, warehouse: d.warehouse, cardIndex: idx }));
    lines.push(`${d.requesterName} ➜ ${productOf(c)}${idx ? ` (PMH ${pmhLabel(idx)})` : ''}`);
    if (d.requesterUid) await notifyApp([d.requesterUid], storeCode, { title: '🎁 Đã duyệt cấp mã', body: `${productOf(c)}: ${c.code}${d.orderId ? ` · MĐH ${d.orderId}` : ''}`, link: null });
  }
  return { cards, lines, none: false, empty: false };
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
      const r = await approvePending(ctx.storeCode, null, 'orderId' in ap ? ap.orderId : null, me.name, ctx.now);
      if (r.none) await say([quoteFree('orderId' in ap ? `⚠️ Không có yêu cầu chờ duyệt cho đơn [${ap.orderId}].` : 'Không có yêu cầu nào đang chờ duyệt.')]);
      else if (r.empty) await say([quoteFree('❌ Kho đã hết mã khả dụng để duyệt. Nạp thêm mã trong app.')]);
      else if (!r.cards.length) await say([quoteFree('❌ Không đủ mã phù hợp trong kho cho các yêu cầu đang chờ.')]);
      else await say(cardMessages(r.cards, `✅ Đã duyệt ${r.cards.length} mã`));
      return true;
    }
  }

  // Tồn kho
  const tk = parseTk(raw);
  if (tk && f.pmhStock) {
    const cfg = await cfgP;
    await revokeStale(ctx.storeCode, cfg.autoRevokeMin, ctx.now).catch(() => 0);
    const all = await loadCoupons(ctx.storeCode);
    if (!all.length) {
      if (!inGroup) await say([quoteFree('📭 Kho chưa có mã PMH nào.')]);
      return !inGroup; // nhóm: "tk" có thể là chat thường → để luồng khác xử lý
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
    const shown = cats.filter((c) => c.unused > 0 && !c.expired).slice(0, 5);
    await say(shown.length ? shown.map(inventoryFlex) : [quoteFree('📊 TỒN KHO PMH\nHiện không còn mã khả dụng. Quản lý nạp thêm trong app.')]);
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
    await say([quoteFree(`@${me.name}\n⚠️ Bot chỉ cấp mã khi chạm vào sản phẩm trên thẻ tồn kho. Gõ "tk" để mở thẻ.`)]);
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
    await doc.ref.update({ status: 'UNUSED', orderId: '', recipient: '', recipientKey: '', recipientUid: null, chatId: '', revokedAt: ctx.now, revokeReason: `Trả qua bot bởi ${me.name}`, updatedAt: ctx.now });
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
  if (isUnusedList(raw) && f.pmhFilter) {
    const snap = await fs().collection('lineFiltered').where('storeCode', '==', ctx.storeCode).where('byKey', '==', me.key).where('month', '==', vnMonth(ctx.now)).limit(200).get();
    const rows = snap.docs.map((d) => ({ ...(d.data() as FilteredDoc), id: d.id })).filter((x) => x.status !== 'USED');
    if (!rows.length) {
      await say([quoteFree('🎉 Tháng này bạn không còn thẻ PMH nào chưa dùng.')]);
      return true;
    }
    rows.sort((a, b) => (a.cardIndex || 0) - (b.cardIndex || 0));
    await say(cardMessages(rows.slice(0, 50).map(filteredCard), `🎁 ${rows.length} thẻ PMH chưa dùng`));
    return true;
  }

  // Form xin PMH
  if (isPmhForm(raw) && f.pmhIssue) {
    const form = parsePmhForm(raw);
    if (!form.orderId || !form.product) return false;
    const out = await issue(ctx, chat, me, { product: form.product, orderId: form.orderId, warehouse: form.warehouse, fromForm: true }, await cfgP);
    if (!out) return false; // sản phẩm không thuộc kho này
    await say(out);
    return true;
  }
  return false;
}

/** Tin trả lời kèm nút copy mã ở thanh trả lời nhanh (một chạm là chép) */
export const copyReply = (text: string, code: string) => ({
  ...lineText(text),
  quickReply: { items: [{ type: 'action', action: { type: 'clipboard', label: '📋 Copy mã', clipboardText: code } }] },
});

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
    source: 'filter', // một nút "Chạm để copy": ghi đã dùng + trả mã kèm nút copy
    usedData: JSON.stringify({ a: 'fu', id: x.id }),
  });

function statusText(docs: CouponDoc[], now: number): string {
  const used = docs.find((d) => d.status === 'USED');
  const d = used || docs[0];
  const label = d.cardIndex ? `PMH ${pmhLabel(d.cardIndex)}` : 'Mã này';
  if (used) return `👉 ${label} đã được sử dụng${used.usedAt ? ` lúc ${vnTime(used.usedAt, now)}` : ''}!\n↳ ${used.usedBy || 'Người dùng LINE'}`;
  const extra = [productOf(d) ? `🛍️ ${productOf(d)}` : '', d.recipient ? `👤 Cấp cho: ${d.recipient}` : ''].filter(Boolean).join('\n');
  return `✅ ${label} CHƯA được sử dụng.${d.status === 'UNUSED' && !d.recipient ? '\n📦 Đang trong kho.' : ''}${extra ? `\n${extra}` : ''}`;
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
  const p = parsePmhPostback(data);
  if (!p) return false;
  const say = (msgs: unknown[]) => reply(ctx.token, replyToken, msgs);
  if (p.a === 'pc') {
    if (!featuresOf(group).pmhIssue) return true;
    const out = await issue(ctx, chat, me, { product: p.p, categoryId: p.c, fromForm: false }, await loadPmhConfig(ctx.storeCode));
    if (out) await say(out);
    return true;
  }
  if (p.a === 'pu') {
    const ref = fs().doc(`lineCoupons/${p.id}`);
    const res = await fs().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const c = s.data() as CouponDoc | undefined;
      if (!c || c.storeCode !== ctx.storeCode) return null;
      if (c.status === 'USED') return { text: `ℹ️ Mã này đã được ghi nhận dùng${c.usedAt ? ` lúc ${vnTime(c.usedAt, ctx.now)}` : ''} (${c.usedBy || '—'}).` };
      if (c.status !== 'SENT') return { text: 'ℹ️ Mã này đã được trả về kho.' };
      if (c.recipientKey && c.recipientKey !== me.key) return { text: `⛔ Mã này cấp cho ${c.recipient || 'người khác'}; chỉ người nhận bấm được.` };
      tx.update(ref, { status: 'USED', usedAt: ctx.now, usedBy: me.name, updatedAt: ctx.now });
      return { text: `👉 ${c.cardIndex ? `PMH ${pmhLabel(c.cardIndex)}` : 'Mã'} sử dụng lúc ${vnTime(ctx.now, ctx.now)}!\n↳ ${me.name}\n🛍️ ${productOf(c)}` };
    });
    if (res) await say([lineText(res.text)]);
    return true;
  }
  // a === 'fu': thẻ đã lọc — ai bấm "Chạm để copy" thì ghi người đó đã sử dụng, trả mã + nút copy
  const ref = fs().doc(`lineFiltered/${p.id}`);
  const res = await fs().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const x = s.data() as FilteredDoc | undefined;
    if (!x || x.storeCode !== ctx.storeCode) return null;
    const label = `${x.productName} · ${couponKind(x.category) === 'event' ? 'Coupon Event' : couponKind(x.category) === 'gvgs' ? 'Coupon GVGS' : 'PMH'} ${pmhLabel(x.cardIndex)}`;
    if (x.status === 'USED') return { code: x.code, text: `ℹ️ ${label} đã sử dụng${x.usedAt ? ` lúc ${vnTime(x.usedAt, ctx.now)}` : ''}\n↳ ${x.usedBy || '—'}\n🔑 ${x.code}` };
    tx.update(ref, { status: 'USED', usedAt: ctx.now, usedBy: me.name, usedByKey: me.key });
    return { code: x.code, text: `👉 ${me.name} đã sử dụng ${label} lúc ${vnTime(ctx.now, ctx.now)}\n🔑 ${x.code}` };
  });
  if (res) await say([copyReply(res.text, res.code)]);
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
