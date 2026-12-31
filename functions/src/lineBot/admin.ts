/**
 * Các hàm app Nhắc việc gọi (callable). Quyền: quản lý / phó quản lý của kho (Admin xem được mọi kho).
 * Mọi thao tác ghi đi qua đây; Firestore rules không cho app ghi trực tiếp dữ liệu bot.
 */
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
  applyRead,
  applyReply,
  clip,
  decide,
  isQuiet,
  newCode,
  newLinkCode,
  pushDecision,
  requestFlex,
  vnMinutesOf,
  withDefaults,
  type ApprovalDoc,
  type GroupFeatures,
  type RequestDoc,
  type Target,
} from './core';
import { botInfo, getQuota, groupMemberCount, pushGuarded, setWebhook, testWebhook, LineError } from './line';
import {
  REGION,
  activeUserOf,
  fs,
  groupDocId,
  loadBot,
  loadGroup,
  loadSecrets,
  loadStore,
  managerOrAdminOf,
  memberDocId,
  memberName,
  notifyApp,
  webhookUrlFor,
  type BotDoc,
  type MemberDoc,
} from './store';

const MIN = 60000;
type Data = Record<string, unknown>;
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const mgr = (req: { auth?: { uid: string; token: { email?: string } } }, data: Data) => managerOrAdminOf(req.auth?.uid, req.auth?.token.email, data.storeCode);

async function needSecrets(storeCode: string) {
  const s = await loadSecrets(storeCode);
  if (!s) throw new HttpsError('failed-precondition', 'Kho chưa kết nối Bot LINE');
  return s;
}

/** Kết nối bot: lưu token + secret ở máy chủ, tự cài địa chỉ webhook cho kênh */
export const lineBotConnect = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const token = str(data.token, 400);
  const secret = str(data.secret, 64);
  if (token.length < 40) throw new HttpsError('invalid-argument', 'Channel Access Token chưa đúng (chuỗi dài, lấy ở mục Messaging API)');
  if (!/^[a-f0-9]{32}$/i.test(secret)) throw new HttpsError('invalid-argument', 'Channel Secret gồm 32 ký tự (lấy ở mục Basic settings)');
  let info;
  try {
    info = await botInfo(token);
  } catch (e) {
    throw new HttpsError('invalid-argument', e instanceof LineError && e.status === 401 ? 'Token không hợp lệ hoặc đã hết hạn' : 'Không kết nối được LINE, thử lại sau');
  }
  const url = webhookUrlFor(me.storeCode);
  await fs().doc(`lineBotSecrets/${me.storeCode}`).set({ token, secret, updatedAt: Date.now(), updatedBy: me.uid });
  const cur = await loadBot(me.storeCode);
  const webhookSet = await setWebhook(token, url);
  const test = webhookSet ? await testWebhook(token) : { success: false, detail: 'Chưa cài được địa chỉ webhook' };
  const doc: BotDoc = {
    storeCode: me.storeCode,
    connected: true,
    botName: info.displayName,
    basicId: info.basicId,
    pictureUrl: info.pictureUrl || null,
    botUserId: info.userId,
    webhookUrl: url,
    webhookOk: test.success,
    pushEnabled: cur?.pushEnabled ?? false,
    quotaReserve: cur?.quotaReserve ?? 50,
    quota: { ...(await getQuota(token)), at: Date.now() },
    connectedByName: me.name,
    connectedAt: Date.now(),
    updatedAt: Date.now(),
  };
  await fs().doc(`lineBots/${me.storeCode}`).set(doc, { merge: true });
  return { botName: doc.botName, basicId: doc.basicId, webhookUrl: url, webhookOk: test.success, webhookDetail: test.detail || null };
});

export const lineBotDisconnect = onCall(REGION, async (req) => {
  const me = await mgr(req, (req.data || {}) as Data);
  await fs().doc(`lineBotSecrets/${me.storeCode}`).delete();
  await fs().doc(`lineBots/${me.storeCode}`).set({ connected: false, webhookOk: false, updatedAt: Date.now() }, { merge: true });
  return { ok: true };
});

/** Đọc lại hạn mức, thông tin bot và thử webhook (đều miễn phí) */
export const lineBotRefresh = onCall(REGION, async (req) => {
  const me = await mgr(req, (req.data || {}) as Data);
  const { token } = await needSecrets(me.storeCode);
  const [quota, test, info] = await Promise.all([getQuota(token), testWebhook(token), botInfo(token).catch(() => null)]);
  const patch: Partial<BotDoc> = { quota: { ...quota, at: Date.now() }, webhookOk: test.success, updatedAt: Date.now() };
  if (info) Object.assign(patch, { botName: info.displayName, basicId: info.basicId, pictureUrl: info.pictureUrl || null });
  await fs().doc(`lineBots/${me.storeCode}`).set(patch, { merge: true });
  return { quota, webhookOk: test.success, webhookDetail: test.detail || null };
});

/** Push đặc biệt (mặc định tắt) và số tin dự trữ */
export const lineBotSettings = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const patch: Partial<BotDoc> = { updatedAt: Date.now() };
  if (typeof data.pushEnabled === 'boolean') patch.pushEnabled = data.pushEnabled;
  if (data.quotaReserve !== undefined) {
    const n = Math.round(Number(data.quotaReserve));
    if (!Number.isFinite(n) || n < 0 || n > 500) throw new HttpsError('invalid-argument', 'Số tin dự trữ từ 0 đến 500');
    patch.quotaReserve = n;
  }
  await fs().doc(`lineBots/${me.storeCode}`).set(patch, { merge: true });
  return { ok: true };
});

const FEATURE_KEYS: (keyof GroupFeatures)[] = ['requests', 'ack', 'tasks', 'approvals', 'notes', 'nudge', 'managersOnly', 'praise', 'pmhStock', 'pmhIssue', 'pmhCancel', 'pmhLookup', 'pmhFilter', 'keywords', 'tagGroups'];

export const lineGroupUpdate = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const groupId = str(data.groupId, 80);
  const g = await loadGroup(me.storeCode, groupId);
  if (!g) throw new HttpsError('not-found', 'Không tìm thấy nhóm');
  const patch: Record<string, unknown> = { updatedAt: Date.now() };
  if (data.features && typeof data.features === 'object') {
    const f = withDefaults(g.features);
    for (const k of FEATURE_KEYS) {
      const v = (data.features as Record<string, unknown>)[k];
      if (typeof v === 'boolean') f[k] = v;
    }
    patch.features = f;
  }
  if (typeof data.pushEnabled === 'boolean') patch.pushEnabled = data.pushEnabled;
  if (typeof data.name === 'string' && data.name.trim()) patch.name = str(data.name, 80);
  await fs().doc(`lineGroups/${groupDocId(me.storeCode, groupId)}`).set(patch, { merge: true });
  return { ok: true };
});

/**
 * Tạo yêu cầu từ app. Mặc định là BẢN NHÁP: app mở LINE gửi "/gui MÃ" vào nhóm, bot trả thẻ (miễn phí).
 * sendNow = true: gửi thẻ ngay bằng push — TÍNH HẠN MỨC, chỉ khi bot và nhóm đã bật push đặc biệt và đủ hạn mức.
 */
export const lineRequestDraft = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const groupId = str(data.groupId, 80);
  const group = await loadGroup(me.storeCode, groupId);
  if (!group || !group.active) throw new HttpsError('not-found', 'Bot chưa ở trong nhóm này');
  const title = str(data.title, 120);
  if (!title) throw new HttpsError('invalid-argument', 'Nhập tiêu đề yêu cầu');
  const body = str(data.body, 1500);
  const mode = data.mode === 'ack' ? 'ack' : 'reply';
  const now = Date.now();
  const durationMin = data.durationMin !== undefined && data.durationMin !== null ? Math.round(Number(data.durationMin)) : null;
  const deadlineAbs = data.deadline !== undefined && data.deadline !== null ? Number(data.deadline) : null;
  if (durationMin !== null && (!Number.isFinite(durationMin) || durationMin < 5 || durationMin > 7 * 24 * 60)) throw new HttpsError('invalid-argument', 'Hạn từ 5 phút đến 7 ngày');
  if (durationMin === null && (deadlineAbs === null || !Number.isFinite(deadlineAbs) || deadlineAbs < now + 5 * MIN || deadlineAbs > now + 7 * 86400000))
    throw new HttpsError('invalid-argument', 'Chọn hạn sau ít nhất 5 phút, trong vòng 7 ngày');
  const keys = Array.isArray(data.targets) ? (data.targets as unknown[]).map((k) => str(k, 80)).filter(Boolean).slice(0, 200) : [];
  const targets: Target[] = [];
  for (const k of [...new Set(keys)]) {
    const s = await fs().doc(`lineMembers/${memberDocId(me.storeCode, k)}`).get();
    if (!s.exists) continue;
    const m = s.data() as MemberDoc;
    targets.push({ key: m.lineUserId, name: memberName(m), uid: m.uid || null });
  }
  const bot = await loadBot(me.storeCode);
  const pushAllowed = !!bot?.pushEnabled && !!group.pushEnabled;
  const push = pushAllowed && data.push === true;
  const ref = fs().collection('lineRequests').doc();
  let code = newCode(4);
  for (let i = 0; i < 5; i++) {
    const dup = await fs().collection('lineRequests').where('storeCode', '==', me.storeCode).where('code', '==', code).limit(1).get();
    if (dup.empty) break;
    code = newCode(i < 3 ? 4 : 6);
  }
  const doc: RequestDoc = {
    id: ref.id,
    code,
    storeCode: me.storeCode,
    groupId,
    groupName: group.name,
    mode,
    title,
    body,
    deadline: durationMin !== null ? now + durationMin * MIN : deadlineAbs!,
    durationMin,
    createdAt: now,
    createdByKey: `uid:${me.uid}`,
    createdByName: me.name,
    createdByUid: me.uid,
    targets,
    targetUids: [...new Set(targets.map((t) => t.uid).filter((u): u is string => !!u))],
    openAudience: targets.length === 0,
    answers: {},
    status: 'draft',
    cardMessageIds: [],
    push,
    reminded: {},
    closedAt: null,
  };
  await ref.set(doc);

  if (data.sendNow === true) {
    const { token } = await needSecrets(me.storeCode);
    const store = await loadStore(me.storeCode);
    const quota = await getQuota(token);
    const recipients = group.chatType === 'group' ? await groupMemberCount(token, groupId) : null;
    const decision = pushDecision({
      botEnabled: !!bot?.pushEnabled,
      groupEnabled: !!group.pushEnabled,
      requestEnabled: true,
      quiet: isQuiet(vnMinutesOf(now), store?.quietStart, store?.quietEnd),
      quota,
      recipients,
      reserve: bot?.quotaReserve ?? 50,
    });
    await fs().doc(`lineBots/${me.storeCode}`).set({ quota: { ...quota, at: now } }, { merge: true });
    if (!decision.ok) return { id: ref.id, code, sent: false, reason: decision.reason };
    const open = { ...doc, status: 'open' as const, openedAt: now, deadline: doc.deadline };
    await pushGuarded(token, groupId, [requestFlex(open, now)]);
    await ref.update({ status: 'open', openedAt: now, sentByName: me.name, sentBy: 'push' });
    await fs().doc(`lineGroups/${groupDocId(me.storeCode, groupId)}`).set({ activeUntil: doc.deadline + 3 * 60 * MIN }, { merge: true });
    return { id: ref.id, code, sent: true, cost: recipients };
  }
  return { id: ref.id, code, sent: false };
});

export const lineRequestClose = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const ref = fs().doc(`lineRequests/${str(data.id, 40)}`);
  const snap = await ref.get();
  const r = snap.data() as RequestDoc | undefined;
  if (!r || r.storeCode !== me.storeCode) throw new HttpsError('not-found', 'Không tìm thấy yêu cầu');
  if (r.status !== 'open' && r.status !== 'draft') return { ok: true };
  const cancel = data.cancel === true || r.status === 'draft';
  await ref.update({ status: cancel ? 'cancelled' : 'closed', closedAt: Date.now(), closedByName: me.name });
  return { ok: true };
});

/** Người nhận (đã liên kết LINE) phản hồi ngay trong app: đã đọc, hoặc trả lời kèm nội dung */
export const lineRequestRespond = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await activeUserOf(req.auth?.uid);
  const ref = fs().doc(`lineRequests/${str(data.id, 40)}`);
  const text = str(data.text, 300);
  const result = await fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const r = snap.exists ? ({ ...(snap.data() as RequestDoc), id: snap.id } as RequestDoc) : null;
    if (!r || r.storeCode !== me.storeCode || r.status === 'draft' || r.status === 'cancelled') throw new HttpsError('not-found', 'Không tìm thấy yêu cầu');
    const target = r.targets.find((t) => t.uid === me.uid);
    const link = (await tx.get(fs().doc(`lineLinks/${me.uid}`))).data() as { lineUserId?: string } | undefined;
    const key = target?.key || link?.lineUserId;
    if (!key || (!target && !r.openAudience)) throw new HttpsError('permission-denied', 'Bạn không có trong danh sách cần phản hồi');
    const name = target?.name || me.fullName || 'Nhân viên';
    const res = text ? applyReply(r, key, name, text, Date.now(), 'app') : applyRead(r, key, name, Date.now(), 'app');
    if (!res) return { changed: false };
    tx.update(ref, new FieldPath('answers', res.key), { ...res.answer, uid: me.uid });
    return { changed: true };
  });
  return result;
});

/** Mã liên kết tài khoản app ↔ LINE (6 số, 10 phút). Ai trong kho cũng lấy được cho chính mình. */
export const lineLinkCode = onCall(REGION, async (req) => {
  const me = await activeUserOf(req.auth?.uid);
  const bot = await loadBot(me.storeCode);
  if (!bot?.connected) throw new HttpsError('failed-precondition', 'Kho chưa kết nối Bot LINE. Nhờ quản lý kết nối trước.');
  // Mở lại màn liên kết: đưa lại mã đang còn hạn, để tin đã điền sẵn trong LINE vẫn dùng được
  const mine = await fs().collection('lineLinkCodes').where('uid', '==', me.uid).limit(5).get();
  const cur = mine.docs.find((d) => d.get('storeCode') === me.storeCode && d.get('expiresAt') > Date.now() + 5 * MIN);
  if (cur) return { code: cur.id, expiresAt: cur.get('expiresAt') as number, basicId: bot.basicId || null, botName: bot.botName || null };
  let code = newLinkCode();
  for (let i = 0; i < 5 && (await fs().doc(`lineLinkCodes/${code}`).get()).exists; i++) code = newLinkCode();
  const expiresAt = Date.now() + 10 * MIN;
  await fs().doc(`lineLinkCodes/${code}`).set({ uid: me.uid, storeCode: me.storeCode, name: me.fullName || '', expiresAt });
  return { code, expiresAt, basicId: bot.basicId || null, botName: bot.botName || null };
});

export const lineUnlink = onCall(REGION, async (req) => {
  const me = await activeUserOf(req.auth?.uid);
  const snap = await fs().collection('lineMembers').where('storeCode', '==', me.storeCode).where('uid', '==', me.uid).limit(5).get();
  const batch = fs().batch();
  snap.docs.forEach((d) => batch.update(d.ref, { uid: null, appName: null }));
  batch.delete(fs().doc(`lineLinks/${me.uid}`));
  await batch.commit();
  return { ok: true };
});

export const lineApprovalDecide = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const ref = fs().doc(`lineApprovals/${str(data.id, 40)}`);
  const d = data.decision === 'ok' ? 'ok' : 'no';
  const out = await fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const a = snap.data() as ApprovalDoc | undefined;
    if (!a || a.storeCode !== me.storeCode) throw new HttpsError('not-found', 'Không tìm thấy yêu cầu');
    const r = decide(a, `uid:${me.uid}`, me.uid, d);
    if (!r.ok) throw new HttpsError('failed-precondition', r.reason === 'self' ? 'Không tự duyệt yêu cầu của chính mình' : 'Yêu cầu đã được quyết định');
    tx.update(ref, {
      status: r.status,
      decidedByName: me.name,
      decidedByUid: me.uid,
      decidedAt: Date.now(),
      log: FieldValue.arrayUnion({ at: Date.now(), who: me.name, action: r.status === 'approved' ? 'duyệt trong app' : 'từ chối trong app' }),
    });
    return { status: r.status, requesterUid: a.requesterUid, body: a.body };
  });
  if (out.requesterUid) await notifyApp([out.requesterUid], me.storeCode, { title: out.status === 'approved' ? '✅ Đã được duyệt' : '❌ Bị từ chối', body: `${me.name}: ${clip(out.body, 180)}` });
  return { ok: true, status: out.status };
});

export const lineNoteDelete = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const ref = fs().doc(`lineNotes/${str(data.id, 40)}`);
  const snap = await ref.get();
  if (!snap.exists || (snap.data() as { storeCode?: string }).storeCode !== me.storeCode) throw new HttpsError('not-found', 'Không tìm thấy ghi chú');
  await ref.delete();
  return { ok: true };
});
