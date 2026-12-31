/**
 * Hàm app gọi để quản lý PMH / Coupon, Chat BOT từ khoá, Admin bot, lịch gửi, nhóm vai trò.
 * Quyền: quản lý / phó quản lý của kho (Admin xem được mọi kho). Firestore rules không cho app ghi trực tiếp.
 * Một hàm, nhiều thao tác (op) để giữ số hàm triển khai ít.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { approvePending, couponDocId, PMH_DEFAULTS, type CouponDoc } from './coupons';
import { tagSlug } from './extras';
import { webAdmin } from './pmhWeb';
import { REGION, fs, managerOrAdminOf, memberDocId, notifyApp } from './store';

type Data = Record<string, unknown>;
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const ids = (v: unknown, max = 500) => (Array.isArray(v) ? v : []).map((x) => String(x)).filter((x) => /^[A-Za-z0-9_-]{1,300}$/.test(x)).slice(0, max);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINE_USER = /^U[0-9a-f]{32}$/;

async function owned(col: string, list: string[], storeCode: string) {
  const out: FirebaseFirestore.DocumentSnapshot[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const snaps = await fs().getAll(...list.slice(i, i + 100).map((id) => fs().doc(`${col}/${id}`)));
    for (const s of snaps) if (s.exists && (s.data() as { storeCode?: string }).storeCode === storeCode) out.push(s);
  }
  return out;
}
async function commitInChunks(ops: ((b: FirebaseFirestore.WriteBatch) => void)[]) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = fs().batch();
    ops.slice(i, i + 400).forEach((op) => op(b));
    await b.commit();
  }
}

export const linePmhAdmin = onCall({ ...REGION, timeoutSeconds: 120 }, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await managerOrAdminOf(req.auth?.uid, req.auth?.token.email, data.storeCode);
  const sc = me.storeCode;
  const now = Date.now();

  // Lấy mã từ admintnb.com (hàng đợi, máy lấy mã)
  const web = await webAdmin(str(data.op, 40), data, me, now);
  if (web) return web;

  switch (str(data.op, 40)) {
    // ───── Kho mã ─────
    case 'couponsImport': {
      const items = (Array.isArray(data.items) ? data.items : []).slice(0, 2000) as Data[];
      const clean = items
        .map((it) => ({
          code: str(it.code, 40).toUpperCase(),
          type: str(it.type, 40) || 'Event',
          productName: str(it.productName, 200),
          syntax: str(it.syntax, 120),
          expiryDate: DATE.test(str(it.expiryDate, 10)) ? str(it.expiryDate, 10) : '',
        }))
        .filter((it) => /^[A-Z0-9_-]{3,40}$/.test(it.code));
      if (!clean.length) throw new HttpsError('invalid-argument', 'Không có mã hợp lệ');
      const existing = new Set((await owned('lineCoupons', clean.map((c) => couponDocId(sc, c.code)), sc)).map((s) => s.id));
      const batchId = `b${now}`;
      const fresh = clean.filter((c, i, a) => !existing.has(couponDocId(sc, c.code)) && a.findIndex((x) => x.code === c.code) === i);
      await commitInChunks(
        fresh.map((c) => (b) =>
          b.create(fs().doc(`lineCoupons/${couponDocId(sc, c.code)}`), {
            storeCode: sc,
            ...c,
            status: 'UNUSED',
            importBatchId: batchId,
            createdAt: now,
            updatedAt: now,
            createdByName: me.name,
          } satisfies Partial<CouponDoc> & Data),
        ),
      );
      return { ok: true, added: fresh.length, skipped: clean.length - fresh.length };
    }
    case 'couponsUpdate': {
      const list = await owned('lineCoupons', ids(data.ids, 2000), sc);
      const p = (data.patch || {}) as Data;
      const patch: Data = { updatedAt: now };
      if (typeof p.type === 'string' && p.type.trim()) patch.type = str(p.type, 40);
      if (typeof p.productName === 'string') patch.productName = str(p.productName, 200);
      if (typeof p.syntax === 'string') patch.syntax = str(p.syntax, 120);
      if (typeof p.expiryDate === 'string') patch.expiryDate = DATE.test(p.expiryDate) ? p.expiryDate : '';
      // Trả về kho / đánh dấu đã dùng trong app: bỏ trạng thái "đang giữ" (nếu có) để bot không hoàn nhầm
      if (p.status === 'UNUSED') Object.assign(patch, { status: 'UNUSED', orderId: '', recipient: '', recipientKey: '', recipientUid: null, chatId: '', holdUntil: FieldValue.delete(), confirmed: FieldValue.delete(), revokedAt: now, revokeReason: `Trả về kho trong app bởi ${me.name}` });
      if (p.status === 'USED') Object.assign(patch, { status: 'USED', usedAt: now, usedBy: `${me.name} (app)`, holdUntil: FieldValue.delete(), confirmed: true });
      await commitInChunks(list.map((s) => (b) => b.update(s.ref, patch as FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>)));
      return { ok: true, count: list.length };
    }
    case 'couponsDelete': {
      const list = await owned('lineCoupons', ids(data.ids, 2000), sc);
      await commitInChunks(list.map((s) => (b) => b.delete(s.ref)));
      return { ok: true, count: list.length };
    }
    case 'couponReqDecide': {
      const list = ids(data.ids, 50);
      if (data.decision === 'ok') {
        const r = await approvePending(sc, list, null, me.name, now);
        if (r.none) throw new HttpsError('failed-precondition', 'Yêu cầu không còn chờ duyệt');
        if (r.empty || !r.lines.length) throw new HttpsError('failed-precondition', 'Kho không còn mã phù hợp');
        return { ok: true, approved: r.lines };
      }
      const docs = (await owned('lineCouponReqs', list, sc)).filter((s) => s.data()?.status === 'pending');
      await commitInChunks(docs.map((s) => (b) => b.update(s.ref, { status: 'rejected', decidedByName: me.name, decidedAt: now })));
      const uids = docs.map((s) => s.data()?.requesterUid as string | null).filter((u): u is string => !!u);
      if (uids.length) await notifyApp(uids, sc, { title: '❌ Yêu cầu cấp mã bị từ chối', body: `${me.name} đã từ chối yêu cầu cấp mã PMH của bạn.` });
      return { ok: true, count: docs.length };
    }
    case 'filteredDelete': {
      const list = await owned('lineFiltered', ids(data.ids, 1000), sc);
      await commitInChunks(list.map((s) => (b) => b.delete(s.ref)));
      return { ok: true, count: list.length };
    }
    case 'configSave': {
      const c = (data.config || {}) as Data;
      const patch: Data = { storeCode: sc, updatedAt: now, updatedByName: me.name };
      if (typeof c.autoApprove === 'boolean') patch.autoApprove = c.autoApprove;
      if (typeof c.groupClaim === 'boolean') patch.groupClaim = c.groupClaim;
      if (typeof c.approveCommand === 'string') patch.approveCommand = str(c.approveCommand, 30) || PMH_DEFAULTS.approveCommand;
      if (typeof c.syntaxTemplate === 'string') patch.syntaxTemplate = str(c.syntaxTemplate, 500);
      if (Number.isFinite(c.lowStock)) patch.lowStock = Math.max(0, Math.min(100, Math.round(Number(c.lowStock))));
      if (Number.isFinite(c.autoRevokeMin)) patch.autoRevokeMin = Math.max(0, Math.min(1440, Math.round(Number(c.autoRevokeMin))));
      await fs().doc(`lineBotConfig/${sc}`).set(patch, { merge: true });
      return { ok: true };
    }

    // ───── Admin bot ─────
    case 'adminSave': {
      const lineUserId = str(data.lineUserId, 40);
      if (!LINE_USER.test(lineUserId)) throw new HttpsError('invalid-argument', 'LINE User ID phải dạng U + 32 ký tự (gõ /id khi chat riêng với bot để lấy)');
      const role = ['full', 'approve', 'view'].includes(str(data.role, 10)) ? str(data.role, 10) : 'view';
      await fs().doc(`lineBotAdmins/${memberDocId(sc, lineUserId)}`).set(
        { storeCode: sc, lineUserId, name: str(data.name, 80) || 'Admin', role, note: str(data.note, 200), active: data.active !== false, updatedAt: now, updatedByName: me.name },
        { merge: true },
      );
      return { ok: true };
    }
    case 'adminDelete': {
      const lineUserId = str(data.lineUserId, 40);
      const s = await fs().doc(`lineBotAdmins/${memberDocId(sc, lineUserId)}`).get();
      if (s.exists && s.data()?.storeCode === sc) await s.ref.delete();
      return { ok: true };
    }

    // ───── Chat BOT từ khoá ─────
    case 'keywordSave': {
      const keyword = str(data.keyword, 100);
      if (!keyword) throw new HttpsError('invalid-argument', 'Thiếu từ khoá');
      const imageUrls = (Array.isArray(data.imageUrls) ? data.imageUrls : []).map((u) => str(u, 1000)).filter((u) => /^https:\/\//.test(u)).slice(0, 4);
      const replyText = str(data.replyText, 4900);
      if (!replyText && !imageUrls.length) throw new HttpsError('invalid-argument', 'Cần câu trả lời hoặc ít nhất một ảnh');
      const id = str(data.id, 40);
      const ref = id ? fs().doc(`lineKeywords/${id}`) : fs().collection('lineKeywords').doc();
      if (id) {
        const cur = await ref.get();
        if (!cur.exists || cur.data()?.storeCode !== sc) throw new HttpsError('not-found', 'Không tìm thấy từ khoá');
      }
      await ref.set(
        { storeCode: sc, keyword, matchType: data.matchType === 'CONTAINS' ? 'CONTAINS' : 'EXACT', replyText, imageUrls, active: data.active !== false, updatedAt: now, ...(id ? {} : { createdAt: now }) },
        { merge: true },
      );
      return { ok: true, id: ref.id };
    }
    case 'keywordDelete': {
      const list = await owned('lineKeywords', ids([data.id]), sc);
      await commitInChunks(list.map((s) => (b) => b.delete(s.ref)));
      return { ok: true };
    }

    // ───── Lịch gửi ─────
    case 'scheduleSave': {
      const time = str(data.time, 5);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpsError('invalid-argument', 'Giờ phải dạng HH:mm');
      const repeat = ['DAILY', 'WEEKDAYS', 'CUSTOM', 'ONCE'].includes(str(data.repeat, 10)) ? str(data.repeat, 10) : 'DAILY';
      const days = (Array.isArray(data.days) ? data.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      const date = str(data.date, 10);
      if (repeat === 'ONCE' && !DATE.test(date)) throw new HttpsError('invalid-argument', 'Chọn ngày gửi');
      if (repeat === 'CUSTOM' && !days.length) throw new HttpsError('invalid-argument', 'Chọn ít nhất một ngày trong tuần');
      const text = str(data.text, 4000);
      if (!text) throw new HttpsError('invalid-argument', 'Thiếu nội dung');
      const id = str(data.id, 40);
      const ref = id ? fs().doc(`lineSchedules/${id}`) : fs().collection('lineSchedules').doc();
      if (id) {
        const cur = await ref.get();
        if (!cur.exists || cur.data()?.storeCode !== sc) throw new HttpsError('not-found', 'Không tìm thấy lịch');
      }
      await ref.set(
        {
          storeCode: sc,
          name: str(data.name, 80) || 'Lịch gửi',
          time,
          repeat,
          days: [...new Set(days)].sort(),
          date: repeat === 'ONCE' ? date : '',
          targetAll: data.targetAll !== false,
          groupIds: (Array.isArray(data.groupIds) ? data.groupIds : []).map((g) => str(g, 40)).filter((g) => /^[CR][0-9a-f]{32}$/.test(g)).slice(0, 50),
          text,
          active: data.active !== false,
          updatedAt: now,
          updatedByName: me.name,
          ...(id ? {} : { createdAt: now }),
        },
        { merge: true },
      );
      return { ok: true, id: ref.id };
    }
    case 'scheduleDelete': {
      const list = await owned('lineSchedules', ids([data.id]), sc);
      await commitInChunks(list.map((s) => (b) => b.delete(s.ref)));
      return { ok: true };
    }

    // ───── Nhóm vai trò ─────
    case 'tagGroupDelete': {
      const s = await fs().doc(`lineTagGroups/${sc}_${tagSlug(str(data.slug, 60))}`).get();
      if (s.exists && s.data()?.storeCode === sc) await s.ref.delete();
      return { ok: true };
    }
  }
  throw new HttpsError('invalid-argument', 'Thao tác không hợp lệ');
});
