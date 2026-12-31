/**
 * Cloud Functions — Nhắc việc
 * - Gửi thông báo đẩy khi có thông báo mới (tôn trọng giờ yên lặng của kho)
 * - Mỗi 5 phút: nhắc trước hạn, đến hạn, báo quản lý khi quá hạn; nhắc báo cáo 8NTTT; tóm tắt đầu ngày
 * - 0h05 hằng ngày: tạo việc lặp lại, xoá ảnh báo cáo quá hạn lưu trữ
 * - Khi có đăng ký mới / xin chuyển kho: báo cho người duyệt
 * - Khi có báo cáo 8NTTT: gắn cảnh báo nghi vấn (vị trí xa, ảnh trùng ảnh cũ)
 * - Ảnh điểm danh: tự kiểm tra ngày mua, ảnh trùng, tên người gửi (photoCheck.ts)
 * - Điểm danh có link TikTok, Facebook: Claude viết sẵn cho mỗi người một câu bình luận (comments.ts)
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions, logger } from 'firebase-functions/v2';
import { pastCounts, responsibleUidsFor, type StatReport } from './reportStats';

export * from './toolsLink';
export * from './lineBot';
export { quizStart, quizSubmit, quizReview, onQuizWritten } from './quiz';
export { checkRollcallPhotos } from './photoCheck';
export { writeRollcallComments } from './comments';
import { quizTick } from './quiz';
import { repeatTick } from './repeat';
import { dropPrints, onProofPhotos, purgePrints, queueCheck } from './photoCheck';
import { dropComments, queueComments, useAudience } from './comments';
import { checksOn, photoState, type CheckConfig, type CheckedPhoto, type CheckedProgress } from './photoRead';

initializeApp();
// 1000 kho, hơn 2000 người: 5 máy chạy cùng lúc là nút cổ chai lúc cao điểm (07:30, 21:00). Chỉ tính tiền khi máy thật sự chạy.
setGlobalOptions({ region: 'asia-southeast1', maxInstances: 20 });
const db: Firestore = getFirestore();

// ---------------- Tiện ích thời gian (giờ Việt Nam) ----------------
const VN = 7 * 3600000;
const p2 = (n: number) => String(n).padStart(2, '0');
function vnDate(ms = Date.now()): string {
  const d = new Date(ms + VN);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}
function vnMinutes(ms = Date.now()): number {
  const d = new Date(ms + VN);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
function hm(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
function vnAt(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0) - VN;
}
function addDays(date: string, n: number): string {
  return vnDate(vnAt(date, '12:00') + n * 86400000);
}
function weekday(date: string): number {
  const wd = new Date(vnAt(date, '12:00') + VN).getUTCDay();
  return wd === 0 ? 7 : wd;
}
function isQuiet(min: number, start: string, end: string): boolean {
  const s = hm(start);
  const e = hm(end);
  return s > e ? min >= s || min < e : min >= s && min < e;
}
/** Thời điểm hiện tại có nằm trong cửa sổ 5 phút bắt đầu từ `time` */
function inWindow(time: string, now = Date.now()): boolean {
  const m = vnMinutes(now);
  const t = hm(time);
  return m >= t && m < t + 5;
}
const dm = (date: string) => `${date.slice(8)}/${date.slice(5, 7)}`;
const hhmmOf = (ms: number) => new Date(ms + VN).toISOString().slice(11, 16);
/** Giống app: "hôm nay 22:30", "mai 08:00", "08:00 · 28/11" */
function dueText(ms: number, now = Date.now()): string {
  const d = vnDate(ms);
  if (d === vnDate(now)) return `hôm nay ${hhmmOf(ms)}`;
  if (d === addDays(vnDate(now), 1)) return `mai ${hhmmOf(ms)}`;
  return `${hhmmOf(ms)} · ${dm(d)}`;
}

// ---------------- Kiểu dữ liệu tối thiểu ----------------
interface Store {
  code: string;
  name: string;
  deadline: string;
  reminderTimes: string[];
  priceDeadline?: string;
  priceReminderTimes?: string[];
  digestTime: string;
  quietStart: string;
  quietEnd: string;
  retentionDays: number;
  escalateMinutes: number;
  radius: number;
  location?: { lat: number; lng: number } | null;
}
interface User {
  uid: string;
  fullName: string;
  role: 'manager' | 'staff' | 'pg';
  status: string;
  storeCode: string;
  department?: string;
  brand?: string;
  email: string;
  permissions?: Record<string, boolean>;
  transferTo?: string | null;
  approvedAt?: number;
  createdAt: number;
}
interface Task {
  id: string;
  storeCode: string;
  scope: 'personal' | 'role' | 'department' | 'brand' | 'store';
  assigneeUid?: string | null;
  role?: string | null;
  roles?: string[] | null;
  label?: string | null;
  department?: string | null;
  brand?: string | null;
  title: string;
  priority: string;
  dueAt?: number | null;
  showAt?: number | null; // việc hẹn giờ: đến lúc này mới hiện và báo cho người nhận
  createdBy?: string;
  createdByName?: string;
  mentions?: string[];
  remindBefore?: number | null;
  status: string;
  completionMode: string;
  completions?: Record<string, number>;
  reminded?: { before?: boolean; due?: boolean; escalated?: boolean };
}
type ReportKind = '8nttt' | 'price';
const areaKind = (a?: { kind?: string } | null): ReportKind => (a?.kind === 'price' ? 'price' : '8nttt');
const DEFAULT_PRICE_DEADLINE = '09:00';
const DEFAULT_PRICE_REMINDERS = ['08:00', '08:30'];

interface Area {
  id: string;
  storeCode: string;
  kind?: ReportKind;
  name: string;
  ownerUid?: string | null;
  ownerUids?: string[];
  ownerSince?: string | null;
  backupUid?: string | null;
  active: boolean;
  createdDate?: string;
}
interface Leave {
  uid: string;
  date: string;
  status: string;
  substituteUid?: string | null; // người làm báo cáo 8NTTT thay trong ngày nghỉ
}

const storeCache = new Map<string, { at: number; store: Store | null }>();
async function getStore(code: string): Promise<Store | null> {
  const c = storeCache.get(code);
  if (c && Date.now() - c.at < 60000) return c.store;
  const snap = await db.doc(`stores/${code}`).get();
  const store = snap.exists ? (snap.data() as Store) : null;
  storeCache.set(code, { at: Date.now(), store });
  return store;
}

/** Chạy fn cho từng phần tử, tối đa `limit` việc cùng lúc. 1000 kho mà chạy lần lượt thì quá thời gian của hàm. */
async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item).catch((e) => logger.error('pool', (e as Error)?.message || e));
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Kho chạy song song trong các việc theo giờ */
const STORE_CONCURRENCY = 20;

async function members(storeCode: string): Promise<User[]> {
  const snap = await db.collection('users').where('storeCode', '==', storeCode).get();
  return snap.docs.map((d) => d.data() as User).filter((u) => u.status === 'active');
}

/** Thuộc nhóm được giao (giống app). Ai trong kho cũng hoàn tất được việc nhóm; nhóm dùng để báo và nhắc. */
function inGroup(t: Task, u: User): boolean {
  if (t.scope === 'personal') return t.assigneeUid === u.uid;
  if (t.scope === 'role') return (t.roles?.length ? t.roles : t.role ? [t.role] : []).includes(u.role); // nhóm: Quản lý / Nhân viên AIO / PG (một hoặc nhiều nhóm)
  if (t.scope === 'department') return true; // dữ liệu cũ: bộ phận nay chỉ là nhãn, cả kho nhận
  if (t.scope === 'brand') return !!t.brand && u.brand === t.brand;
  return true;
}

/** Người được báo / nhắc: nhóm được giao; bộ phận chưa có ai thì cả kho (để việc không bị bỏ sót) */
function groupOf(t: Task, list: User[]): User[] {
  const g = list.filter((u) => inGroup(t, u));
  return g.length || t.scope === 'personal' ? g : list;
}

type Level = 'normal' | 'high' | 'urgent';
const levelOfPriority = (p?: string): Level => (p === 'urgent' ? 'urgent' : p === 'high' ? 'high' : 'normal');
const LEVEL_PREFIX: Record<Level, string> = { normal: '', high: 'Ưu tiên cao · ', urgent: 'KHẨN · ' };

async function createNotes(uids: string[], storeCode: string, msg: { title: string; body: string; link?: string; level?: Level }) {
  const level: Level = msg.level || 'normal';
  const uniq = [...new Set(uids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 400) {
    const batch = db.batch();
    for (const uid of uniq.slice(i, i + 400)) {
      batch.set(db.collection('notifications').doc(), {
        uid,
        storeCode,
        fromUid: 'system',
        fromName: 'Nhắc việc',
        title: msg.title,
        body: msg.body,
        link: msg.link || null,
        level,
        urgent: level === 'urgent',
        read: false,
        createdAt: Date.now(),
      });
    }
    await batch.commit();
  }
}

/**
 * Thông báo do app của người dùng ghi:
 * - Người nhận phải thuộc kho của thông báo (không thì xoá, không đẩy).
 * - Mức Khẩn (đổ chuông cả giờ yên lặng) chỉ giữ khi người gửi là quản lý / phó quản lý / có quyền giao việc / Admin,
 *   hoặc thông báo gắn với một việc Khẩn của kho mà chính người gửi giao. Còn lại hạ xuống Ưu tiên cao.
 */
async function checkUserNote(n: FirebaseFirestore.DocumentData): Promise<{ level: Level } | null> {
  const level: Level = n.level || (n.urgent ? 'urgent' : 'normal');
  const rcpt = await db.doc(`users/${n.uid}`).get();
  if (!rcpt.exists || rcpt.get('storeCode') !== n.storeCode) return null;
  if (level !== 'urgent') return { level };
  const sender = await db.doc(`users/${n.fromUid}`).get();
  const su = sender.exists ? (sender.data() as User) : null;
  if (su && su.status === 'active' && su.storeCode === n.storeCode && (isMgr(su) || su.permissions?.assign)) return { level };
  const email = su?.email?.toLowerCase();
  if (email && (await db.doc(`admins/${email}`).get()).exists) return { level };
  const link = String(n.link || '');
  if (link.startsWith('task:')) {
    const task = await db.doc(`tasks/${link.slice(5)}`).get();
    if (task.exists && task.get('storeCode') === n.storeCode && task.get('priority') === 'urgent' && task.get('createdBy') === n.fromUid) return { level };
  }
  return { level: 'high' };
}

// ======================================================================
// 1. Gửi thông báo đẩy
// ======================================================================
// Mỗi thông báo một lần gửi push: lúc 07:30 cả nghìn người nhận cùng lúc, nên cho nhiều máy hơn để push không bị trễ
export const onNotificationCreated = onDocumentCreated({ document: 'notifications/{id}', maxInstances: 60 }, async (event) => {
  const n = event.data?.data();
  if (!n) return;
  let level: Level = n.level || (n.urgent ? 'urgent' : 'normal');
  // Thông báo do người dùng tạo (không phải máy chủ): kiểm tra người nhận cùng kho, giới hạn mức Khẩn
  if (n.fromUid && n.fromUid !== 'system') {
    const checked = await checkUserNote(n);
    if (!checked) {
      await event.data!.ref.delete().catch(() => {});
      return;
    }
    if (checked.level !== level) {
      level = checked.level;
      await event.data!.ref.update({ level, urgent: level === 'urgent' }).catch(() => {});
    }
    if (n.test && n.uid !== n.fromUid) n.test = false;
  }
  const store = n.storeCode ? await getStore(n.storeCode) : null;
  // Giờ yên lặng: chỉ việc Khẩn và thông báo thử mới đổ chuông
  if (store && level !== 'urgent' && !n.test && isQuiet(vnMinutes(), store.quietStart || '22:00', store.quietEnd || '06:00')) return;
  const tokSnap = await db.doc(`pushTokens/${n.uid}`).get();
  const tokens: string[] = tokSnap.exists ? tokSnap.get('tokens') || [] : [];
  if (!tokens.length) return;
  const unread = await db.collection('notifications').where('uid', '==', n.uid).where('read', '==', false).count().get();
  const res = await getMessaging().sendEachForMulticast({
    tokens,
    data: {
      title: LEVEL_PREFIX[level] + String(n.title || 'Nhắc việc'),
      body: String(n.body || ''),
      link: String(n.link || ''),
      badge: String(Math.min(unread.data().count, 99)),
      tag: n.link ? String(n.link) : event.params.id,
      level,
    },
    webpush: { headers: { Urgency: level === 'normal' ? 'normal' : 'high', TTL: '86400' } },
  });
  const bad = res.responses
    .map((r, i) => (!r.success && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(r.error?.code || '') ? tokens[i] : null))
    .filter((x): x is string => !!x);
  if (bad.length) await db.doc(`pushTokens/${n.uid}`).update({ tokens: FieldValue.arrayRemove(...bad) });
});

// ======================================================================
// 2. Đăng ký mới, chuyển kho
// ======================================================================
/** Quản lý của kho, hoặc Nhân viên uỷ quyền (được cấp quyền như quản lý) */
const isMgr = (u: User) => u.role === 'manager' || !!u.permissions?.deputy;

async function approversOf(storeCode: string, role: string): Promise<string[]> {
  if (role === 'manager') {
    const admins = await db.collection('admins').get();
    const emails = admins.docs.map((d) => d.id);
    if (!emails.length) return [];
    const out: string[] = [];
    for (let i = 0; i < emails.length; i += 10) {
      const s = await db.collection('users').where('email', 'in', emails.slice(i, i + 10)).get();
      s.docs.forEach((d) => out.push(d.id));
    }
    return out;
  }
  const list = await members(storeCode);
  return list.filter((u) => isMgr(u) || u.permissions?.approve).map((u) => u.uid);
}

export const onUserWritten = onDocumentWritten('users/{uid}', async (event) => {
  const before = event.data?.before.exists ? (event.data.before.data() as User) : null;
  const after = event.data?.after.exists ? (event.data.after.data() as User) : null;
  if (!after) return;

  // Đăng ký mới hoặc đăng ký lại
  if (after.status === 'pending' && (!before || before.status !== 'pending')) {
    const to = await approversOf(after.storeCode, after.role);
    const label = after.role === 'manager' ? 'Quản lý' : after.role === 'pg' ? `PG ${after.brand || ''}` : 'Nhân viên';
    await createNotes(to, after.storeCode, {
      title: 'Có người đăng ký mới',
      body: `${after.fullName} (${label.trim()}) xin vào kho ${after.storeCode}`,
      link: `user:${after.uid}`,
    });
  }

  // Xin chuyển kho
  if (after.transferTo && after.transferTo !== before?.transferTo) {
    const to = await approversOf(after.transferTo, after.role);
    await createNotes(to, after.transferTo, {
      title: 'Yêu cầu chuyển kho',
      body: `${after.fullName} xin chuyển từ kho ${after.storeCode} sang kho ${after.transferTo}`,
      link: `user:${after.uid}`,
    });
  }

  // Đã chuyển kho hoặc bị vô hiệu hoá: gỡ khỏi khu vực phụ trách ở kho cũ
  const moved = before && before.storeCode !== after.storeCode;
  if (moved) {
    // Nhật ký kho cũ: người duyệt ở kho mới không có quyền ghi vào nhật ký kho khác, nên máy chủ ghi
    await db.collection('audit').add({
      storeCode: before!.storeCode,
      actorUid: 'system',
      actorName: 'Hệ thống',
      action: `Chuyển sang kho ${after.storeCode}`,
      targetUid: after.uid,
      targetName: after.fullName || null,
      detail: null,
      at: Date.now(),
    }).catch((e) => logger.warn('audit chuyển kho', (e as Error).message));
  }
  const disabled = before && before.status === 'active' && after.status === 'disabled';
  if (moved || disabled) {
    const store = before!.storeCode;
    const [own, ownMulti, backup] = await Promise.all([
      db.collection('areas').where('storeCode', '==', store).where('ownerUid', '==', after.uid).get(),
      db.collection('areas').where('storeCode', '==', store).where('ownerUids', 'array-contains', after.uid).get(),
      db.collection('areas').where('storeCode', '==', store).where('backupUid', '==', after.uid).get(),
    ]);
    const batch = db.batch();
    const handled = new Set<string>();
    const unassignedDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
    for (const d of [...ownMulti.docs, ...own.docs]) {
      if (handled.has(d.id)) continue;
      handled.add(d.id);
      const curList = (d.get('ownerUids') as string[] | undefined) || (d.get('ownerUid') ? [d.get('ownerUid') as string] : []);
      const nextList = curList.filter((u) => u && u !== after.uid);
      if (nextList.length) {
        batch.update(d.ref, { ownerUids: nextList, ownerUid: nextList[0] });
      } else {
        batch.update(d.ref, { ownerUids: [], ownerUid: null, ownerSince: null });
        unassignedDocs.push(d);
      }
    }
    backup.docs.forEach((d) => batch.update(d.ref, { backupUid: null }));
    await batch.commit();
    if (unassignedDocs.length) {
      const mgr = await approversOf(store, 'staff');
      const allPrice = unassignedDocs.every((d) => d.get('kind') === 'price');
      const labels = unassignedDocs.map((d) => (d.get('kind') === 'price' ? `${d.get('name')} (Thay giá)` : d.get('name')));
      await createNotes(mgr, store, {
        title: 'Khu vực cần phân công lại',
        body: `${after.fullName} ${moved ? 'đã chuyển kho' : 'đã bị vô hiệu hoá'}. ${labels.join(', ')} chưa có người phụ trách.`,
        link: allPrice ? 'price-areas' : 'areas',
      });
    }
  }
});

// ======================================================================
// 3. Báo cáo 8NTTT: kiểm tra nghi vấn
// ======================================================================
function hamming(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 999;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

export const onReportWritten = onDocumentWritten('reports/{id}', async (event) => {
  const after = event.data?.after.exists ? event.data.after.data() : null;
  const before = event.data?.before.exists ? event.data.before.data() : null;
  if (!after || (before && before.submittedAt === after.submittedAt)) return;
  const notes: string[] = [];
  const store = await getStore(after.storeCode);
  if (store?.location) {
    if (!after.geo) notes.push('Không có vị trí khi gửi báo cáo.');
    else if (after.geo.distance != null && after.geo.distance > (store.radius || 200) + 150) notes.push(`Gửi cách siêu thị ${after.geo.distance} m.`);
  }
  const late = (after.photos || []).some((p: { capturedAt: number }) => after.submittedAt - p.capturedAt > 20 * 60000);
  if (late) notes.push('Có ảnh chụp hơn 20 phút trước khi gửi.');
  // So với ảnh các ngày trước của cùng khu vực
  const since = addDays(after.date, -45);
  const prev = await db
    .collection('reports')
    .where('storeCode', '==', after.storeCode)
    .where('areaId', '==', after.areaId)
    .where('date', '>=', since)
    .get();
  const mine: string[] = (after.photos || []).map((p: { hash?: string }) => p.hash || '').filter(Boolean);
  for (const doc of prev.docs) {
    if (doc.id === event.params.id) continue;
    const hashes: string[] = (doc.get('photos') || []).map((p: { hash?: string }) => p.hash || '').filter(Boolean);
    if (mine.some((h) => hashes.some((x) => hamming(h, x) <= 6))) {
      notes.push(`Có ảnh gần như trùng khớp ảnh ngày ${dm(doc.get('date'))}.`);
      break;
    }
  }
  await event.data!.after.ref.update({ suspect: notes.length ? notes.join(' ') : null });
});

// ======================================================================
// 4. Mỗi 5 phút: nhắc việc, nhắc báo cáo, tóm tắt đầu ngày
// ======================================================================
async function taskReminders(now: number) {
  const snap = await db
    .collection('tasks')
    .where('status', 'in', ['open', 'returned'])
    .where('dueAt', '>=', now - 6 * 3600000)
    .where('dueAt', '<=', now + 26 * 3600000)
    .get();
  const memberCache = new Map<string, User[]>();
  const getMembers = async (s: string) => {
    if (!memberCache.has(s)) memberCache.set(s, await members(s));
    return memberCache.get(s)!;
  };
  for (const doc of snap.docs) {
    const t = { ...(doc.data() as Task), id: doc.id };
    if (!t.dueAt) continue;
    if (t.showAt && t.showAt > now) continue; // việc hẹn giờ chưa đến lúc hiện
    const r = t.reminded || {};
    const store = await getStore(t.storeCode);
    const list = await getMembers(t.storeCode);
    const actors = groupOf(t, list).filter((u) => !(t.completionMode === 'each' && t.scope !== 'personal' && t.completions?.[u.uid])).map((u) => u.uid);
    // Việc "từng người xác nhận" mà mọi người đã xác nhận: đóng việc, không nhắc, không báo quá hạn
    if (t.completionMode === 'each' && t.scope !== 'personal' && !actors.length) {
      await closeEachTask(doc.ref, t, list).catch((e) => logger.error('closeEachTask', e));
      continue;
    }
    const time = new Date(t.dueAt + VN).toISOString().slice(11, 16);
    const patch: Record<string, boolean> = {};
    if (t.remindBefore && !r.before && now >= t.dueAt - t.remindBefore * 60000 && now < t.dueAt) {
      await createNotes(actors, t.storeCode, { title: 'Sắp đến hạn', body: `${t.title} · hạn ${time}`, link: `task:${t.id}`, level: levelOfPriority(t.priority) });
      patch['reminded.before'] = true;
    }
    // Nhắc việc tự đặt qua trợ lý LINE: báo đúng giờ cho chính người đó, không báo quản lý khi quá hạn
    const self = (t as Task & { selfReminder?: boolean }).selfReminder === true;
    if (!r.due && now >= t.dueAt && now < t.dueAt + 60 * 60000) {
      if (self) await createNotes(actors, t.storeCode, { title: '⏰ Nhắc việc', body: t.title, link: `task:${t.id}`, level: 'high' });
      else await createNotes(actors, t.storeCode, { title: 'Đã đến hạn', body: `${t.title} chưa hoàn tất`, link: `task:${t.id}`, level: t.priority === 'urgent' ? 'urgent' : 'high' });
      patch['reminded.due'] = true;
    }
    const esc = (store?.escalateMinutes || 30) * 60000;
    if (!self && !r.escalated && now >= t.dueAt + esc) {
      const managers = list.filter(isMgr).map((u) => u.uid);
      const who = t.scope === 'personal' ? list.find((u) => u.uid === t.assigneeUid)?.fullName || '' : `${actors.length} người`;
      await createNotes(managers, t.storeCode, { title: 'Việc quá hạn', body: `${t.title} · ${who} · quá hạn ${Math.round((now - t.dueAt) / 60000)} phút`, link: `task:${t.id}`, level: 'high' });
      patch['reminded.escalated'] = true;
    }
    if (Object.keys(patch).length) await doc.ref.update(patch);
  }
}

/**
 * Việc hẹn giờ (giao trước cho ngày sau): đến giờ hiện thì báo "Việc mới" cho người nhận và người được gắn tên,
 * rồi bỏ mốc hẹn (việc hiện bình thường từ đây).
 */
async function announceScheduled(now: number) {
  const snap = await db.collection('tasks').where('showAt', '<=', now).limit(300).get();
  const memberCache = new Map<string, User[]>();
  for (const doc of snap.docs) {
    const t = { ...(doc.data() as Task), id: doc.id };
    if (t.status === 'open' || t.status === 'returned') {
      if (!memberCache.has(t.storeCode)) memberCache.set(t.storeCode, await members(t.storeCode));
      const list = memberCache.get(t.storeCode)!;
      const to = [...new Set([...groupOf(t, list).map((u) => u.uid), ...(t.mentions || [])])].filter((u) => u !== t.createdBy);
      const due = t.dueAt ? new Date(t.dueAt + VN).toISOString() : '';
      await createNotes(to, t.storeCode, {
        title: `Việc mới · ${t.title}`,
        body: `${t.createdByName || 'Quản lý'} giao${due ? ` · Hạn ${due.slice(11, 16)} ${due.slice(8, 10)}/${due.slice(5, 7)}` : ''}`,
        link: `task:${t.id}`,
        level: levelOfPriority(t.priority),
      });
    }
    await doc.ref.update({ showAt: null });
  }
}

/**
 * Hẹn giờ gửi điểm danh, đợt kiểm kê, bài thư viện: đến giờ thì báo người nhận (giống lúc tạo ngay) rồi bỏ mốc hẹn.
 * Đã đóng / đã xoá thì chỉ bỏ mốc hẹn, không báo.
 */
async function announceScheduledOthers(now: number) {
  const memberCache = new Map<string, User[]>();
  const getMembers = async (code: string) => {
    if (!memberCache.has(code)) memberCache.set(code, await members(code));
    return memberCache.get(code)!;
  };
  const snippet = (t: string) => (t.length > 140 ? `${t.slice(0, 137)}…` : t);

  // Điểm danh
  const rcs = await db.collection('rollcalls').where('showAt', '<=', now).limit(200).get();
  for (const doc of rcs.docs) {
    const r = doc.data() as RollcallDoc;
    try {
      if (!r.closed) {
        const list = await getMembers(r.storeCode);
        const audience = list.filter((u) => inAudience(r.audience, u)).map((u) => u.uid);
        const owners = (r.owners || []).filter((u) => u !== r.createdBy);
        const due = r.dueAt ? ` · Hạn ${dueText(r.dueAt, now)}` : '';
        const link = `rollcall:${doc.id}`;
        await createNotes(audience.filter((u) => u !== r.createdBy && !owners.includes(u)), r.storeCode, { title: `Điểm danh mới · ${r.title}`, body: `${(r.items || []).length} việc cần xác nhận${due}`, link, level: 'high' });
        for (const u of owners)
          await createNotes([u], r.storeCode, {
            title: `Bạn phụ trách điểm danh · ${r.title}`,
            body: `Theo dõi, nhắc ${audience.length} người hoàn tất${due}${audience.includes(u) ? ' · Bạn cũng cần điểm danh' : ''}`,
            link,
            level: 'high',
          });
        const extra = (r.mentions || []).filter((u) => u !== r.createdBy && !audience.includes(u) && !(r.owners || []).includes(u));
        if (extra.length) await createNotes(extra, r.storeCode, { title: `${r.createdByName || 'Quản lý'} đã nhắc đến bạn`, body: `Trong điểm danh “${r.title}”: “${snippet(r.body || '')}”`, link, level: 'high' });
      }
      await doc.ref.update({ showAt: null });
    } catch (e) {
      logger.error('announce rollcall', doc.id, e);
    }
  }

  // Đợt kiểm kê
  const sess = await db.collection('inventorySessions').where('showAt', '<=', now).limit(200).get();
  for (const doc of sess.docs) {
    const x = doc.data() as { storeCode: string; title: string; status: string; startAt?: number | null; dueAt?: number | null; areas?: { ownerUids?: string[] }[]; createdBy?: string; createdByName?: string };
    try {
      if (x.status === 'open') {
        const areas = x.areas || [];
        const targets = [...new Set(areas.flatMap((a) => a.ownerUids || []))].filter((u) => u && u !== x.createdBy);
        const start = x.startAt ? ` · Bắt đầu ${dueText(x.startAt, now)}` : '';
        const due = x.dueAt ? ` · Hạn ${dueText(x.dueAt, now)}` : '';
        await createNotes(targets, x.storeCode, {
          title: `Đợt kiểm kê mới · ${x.title}`,
          body: `${x.createdByName || 'Quản lý'} vừa mở đợt kiểm kê (${areas.length} nhóm hàng)${start}${due}.`,
          link: `inventory-session:${doc.id}`,
          level: 'high',
        });
      }
      await doc.ref.update({ showAt: null });
    } catch (e) {
      logger.error('announce inventory', doc.id, e);
    }
  }

  // Bài thư viện
  const posts = await db.collection('posts').where('showAt', '<=', now).limit(200).get();
  for (const doc of posts.docs) {
    const p = doc.data() as { storeCode: string; title: string; category?: string; requireAck?: boolean; audience?: { type: string; value?: string | null }; createdBy?: string };
    try {
      const a = p.audience || { type: 'all' };
      const to = (await getMembers(p.storeCode))
        .filter((u) => (a.type === 'brand' ? u.brand === a.value : a.type === 'role' ? u.role === a.value : true))
        .map((u) => u.uid)
        .filter((u) => u !== p.createdBy);
      await createNotes(to, p.storeCode, {
        title: p.requireAck ? 'Bài mới cần xác nhận' : 'Bài mới trong Thư viện',
        body: p.title || '',
        link: `post:${doc.id}`,
        level: p.category === 'notice' ? 'high' : 'normal',
      });
      await doc.ref.update({ showAt: null });
    } catch (e) {
      logger.error('announce post', doc.id, e);
    }
  }
}

/**
 * Nhắc lại việc Khẩn / Ưu tiên cao mà người nhận CHƯA MỞ XEM:
 * - Khẩn: nhắc lại mỗi 5 phút, tối đa 3 lần
 * - Ưu tiên cao: nhắc lại 1 lần sau 15 phút
 * iPhone không cho đổi âm báo của thông báo đẩy, nên nhắc lại là cách để không bị bỏ lỡ.
 */
async function unseenRealerts(now: number) {
  const snap = await db
    .collection('tasks')
    .where('priority', 'in', ['urgent', 'high'])
    .where('createdAt', '>=', now - 3 * 3600000)
    .get();
  const memberCache = new Map<string, User[]>();
  for (const doc of snap.docs) {
    const t = { ...(doc.data() as Task & { createdAt: number; seenBy?: Record<string, number> }), id: doc.id };
    if (t.status !== 'open' && t.status !== 'returned') continue;
    if (t.showAt && t.showAt > now) continue; // việc hẹn giờ chưa đến lúc hiện
    const r = (t.reminded || {}) as { repeat?: number; lastRepeat?: number };
    const count = r.repeat || 0;
    const max = t.priority === 'urgent' ? 3 : 1;
    const gap = (t.priority === 'urgent' ? 5 : 15) * 60000 - 30000;
    if (count >= max || now - (r.lastRepeat || t.createdAt) < gap) continue;
    if (!memberCache.has(t.storeCode)) memberCache.set(t.storeCode, await members(t.storeCode));
    const unseen = groupOf(t, memberCache.get(t.storeCode)!)
      .filter((u) => !t.seenBy?.[u.uid] && !t.completions?.[u.uid] && u.uid !== (t as unknown as { createdBy?: string }).createdBy)
      .map((u) => u.uid);
    if (!unseen.length) continue;
    await createNotes(unseen, t.storeCode, {
      title: t.priority === 'urgent' ? 'Việc khẩn chưa xem' : 'Việc quan trọng chưa xem',
      body: `${t.title}${t.dueAt ? ` · hạn ${new Date(t.dueAt + VN).toISOString().slice(11, 16)}` : ''} · nhắc lần ${count + 1}`,
      link: `task:${t.id}`,
      level: levelOfPriority(t.priority),
    });
    await doc.ref.update({ 'reminded.repeat': count + 1, 'reminded.lastRepeat': now });
  }
}

/**
 * Việc giao nhóm ở chế độ "từng người xác nhận": khi mọi người trong nhóm đã xác nhận thì máy chủ chuyển sang Hoàn tất
 * và báo người giao. Trả về true nếu đã đóng.
 */
async function closeEachTask(ref: FirebaseFirestore.DocumentReference, t: Task, list: User[]): Promise<boolean> {
  const done = t.completions || {};
  const group = groupOf(t, list);
  if (!group.length || group.some((u) => !done[u.uid])) return false;
  const closed = await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    if (!cur.exists || !['open', 'returned'].includes(cur.get('status'))) return false;
    const at = Date.now();
    tx.update(ref, {
      status: 'done',
      completedBy: null,
      completedByName: `${group.length}/${group.length} người`,
      completedAt: Math.max(...group.map((u) => done[u.uid] || 0)) || at,
      updatedAt: at,
      activity: FieldValue.arrayUnion({ type: 'done', uid: 'system', name: 'Nhắc việc', at, note: `Đủ ${group.length}/${group.length} người đã xác nhận` }),
    });
    return true;
  });
  if (closed && t.createdBy) {
    await createNotes([t.createdBy], t.storeCode, { title: 'Mọi người đã xác nhận', body: `${t.title} · ${group.length}/${group.length} người`, link: `task:${t.id}` });
  }
  return closed;
}

export const onTaskWritten = onDocumentWritten('tasks/{id}', async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const t = { ...(after.data() as Task), id: after.id };
  if (t.completionMode !== 'each' || t.scope === 'personal' || (t.status !== 'open' && t.status !== 'returned')) return;
  const now = t.completions || {};
  if (!Object.keys(now).length) return;
  const before = event.data?.before?.exists ? ((event.data.before.data() as Task).completions || {}) : {};
  if (Object.keys(now).length === Object.keys(before).length && Object.keys(now).every((k) => before[k] === now[k])) return;
  await closeEachTask(after.ref, t, await members(t.storeCode));
});

// ---------------- Điểm danh ----------------
interface RollcallDoc {
  storeCode: string;
  title: string;
  /** requirePhoto: việc phải có ảnh của chính việc đó mới tính đã xong; minPhotos: số ảnh tối thiểu (không có là 1) */
  items: { id: string; text: string; link?: string; clip?: string; requirePhoto?: boolean; minPhotos?: number | null }[];
  /** Gợi ý bình luận cho link TikTok, Facebook (comments.ts) */
  comments?: boolean;
  commentsAsk?: number | null;
  commentsFresh?: number | null;
  audience: { type: string; value?: string | null; uids?: string[] };
  dueAt: number | null;
  /** Hẹn giờ gửi: đến lúc này mới báo người điểm danh */
  showAt?: number | null;
  body?: string;
  mentions?: string[];
  createdByName?: string;
  remindBefore: number | null;
  /** Kiểu cũ: tiến độ chung trong điểm danh */
  progress?: Record<string, { doneAt?: number | null }>;
  /** Kiểu mới: máy chủ cộng từ rollcallProgress */
  doneBy?: Record<string, number>;
  createdBy: string;
  createdAt?: number;
  /** Người phụ trách (không chọn thì người tạo phụ trách) */
  owners?: string[];
  /** Bắt buộc ảnh xác nhận mới tính hoàn tất; minPhotos: số ảnh tối thiểu của cả điểm danh (không có là 1) */
  requirePhoto?: boolean;
  minPhotos?: number | null;
  /** Tự kiểm tra ảnh: chỉ ảnh đạt (hoặc được chấp nhận) mới tính */
  photoCheck?: CheckConfig;
  repeatMinutes?: number | null;
  repeatNextAt?: number | null;
  closed?: boolean;
  reminded?: { before?: boolean; due?: boolean; allDone?: boolean; repeats?: number };
}

interface RollcallProgressDoc extends CheckedProgress {
  rollcallId: string;
  storeCode: string;
  uid: string;
  items?: Record<string, number>;
  /** item: ảnh của việc nào (không có là ảnh chung) */
  photos?: CheckedPhoto[];
  /** Ảnh đã bị dọn theo thời hạn lưu: vẫn tính là đã gửi ảnh */
  photosPurged?: boolean;
  doneAt?: number | null;
}

/** Giống app: "Tất cả" là mọi người đang làm trong kho, quản lý và người tạo cũng điểm danh */
function inAudience(a: RollcallDoc['audience'], u: User): boolean {
  switch (a.type) {
    case 'all':
    case 'everyone':
      return true;
    case 'department':
      return u.department === a.value;
    case 'brand':
      return u.role === 'pg' && u.brand === a.value;
    case 'role':
      return u.role === a.value;
    case 'people':
      return (a.uids || []).includes(u.uid);
    default:
      return false;
  }
}

const rcDone = (r: RollcallDoc, uid: string) => !!(r.doneBy?.[uid] || r.progress?.[uid]?.doneAt);
const rcOwners = (r: RollcallDoc) => (r.owners?.length ? r.owners : [r.createdBy]);

/** Người cần điểm danh (đã bỏ người nghỉ phép được duyệt vào ngày hạn chót, không có hạn thì hôm nay) */
async function rollcallTargets(r: RollcallDoc, list?: User[]): Promise<User[]> {
  const all = list || (await members(r.storeCode));
  const leaveSnap = await db.collection('leaves').where('storeCode', '==', r.storeCode).where('date', '==', vnDate(r.dueAt || Date.now())).get();
  const off = new Set(leaveSnap.docs.map((l) => l.data() as Leave).filter((l) => l.status === 'approved').map((l) => l.uid));
  return all.filter((u) => inAudience(r.audience, u) && !off.has(u.uid));
}

// Gợi ý bình luận: viết cho mọi người trong nhóm được giao, kể cả người đang nghỉ (đi làm lại vẫn có câu)
useAudience(async (rc) => (await members(rc.storeCode)).filter((u) => inAudience(rc.audience, u)).map((u) => u.uid));

/** Người cuối cùng vừa xong: báo người phụ trách (một lần), dừng nhắc lại */
async function checkAllDone(rref: FirebaseFirestore.DocumentReference) {
  const r = (await rref.get()).data() as RollcallDoc | undefined;
  if (!r || r.closed || r.reminded?.allDone) return;
  const targets = await rollcallTargets(r);
  if (!targets.length || targets.some((u) => !rcDone(r, u.uid))) return;
  const first = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(rref)).data() as RollcallDoc | undefined;
    if (!cur || cur.reminded?.allDone) return false;
    tx.update(rref, { 'reminded.allDone': true, repeatNextAt: null });
    return true;
  });
  if (!first) return;
  await createNotes([...new Set([...rcOwners(r), r.createdBy])], r.storeCode, {
    title: 'Mọi người đã điểm danh xong',
    body: `${r.title} · ${targets.length}/${targets.length} người hoàn tất. Mở để xem và đóng điểm danh.`,
    link: `rollcall:${rref.id}`,
    level: 'normal',
  });
}

/** Số ảnh tối thiểu của một việc hoặc của cả điểm danh; 0 là không bắt buộc ảnh */
const minPhotosOf = (x: { requirePhoto?: boolean; minPhotos?: number | null }) => (x.requirePhoto ? Math.max(1, x.minPhotos || 1) : 0);

/** Hoàn tất khi đã xác nhận đủ mọi việc hiện có, việc bắt buộc ảnh có đủ ảnh của việc đó, và đủ ảnh nếu cả điểm danh bắt buộc ảnh */
function completeAt(r: Pick<RollcallDoc, 'items' | 'requirePhoto' | 'minPhotos' | 'photoCheck'>, p: Pick<RollcallProgressDoc, 'items' | keyof CheckedProgress>, claimed?: number | null): number | null {
  const items = r.items || [];
  const got = p.items;
  if (!items.length || !got || !items.every((i) => got[i.id])) return null;
  const checked = checksOn(r.photoCheck).length > 0;
  const all = p.photos || [];
  // Tự kiểm tra ảnh: chỉ đếm ảnh đạt. Ảnh đã dọn theo thời hạn lưu được coi là đủ, trừ khi trong đó có ảnh chưa đạt.
  const photos = checked ? all.filter((x) => photoState(r.photoCheck, p, x) === 'ok') : all;
  const purged = !!p.photosPurged && photos.length === all.length;
  if (!purged && (photos.length < minPhotosOf(r) || items.some((i) => photos.filter((x) => x.item === i.id).length < minPhotosOf(i)))) return null;
  const ticked = Math.max(...items.map((i) => got[i.id]));
  if (!checked) return claimed || ticked;
  // Giờ hoàn tất là lúc gửi đủ số ảnh đạt, không phải lúc máy kiểm tra xong hay người phụ trách chấp nhận
  const enoughAt = (sent: CheckedPhoto[], min: number) => (min ? sent.map((x) => x.capturedAt || 0).sort((a, b) => a - b)[min - 1] || 0 : 0);
  return Math.max(ticked, enoughAt(photos, minPhotosOf(r)), ...items.map((i) => enoughAt(photos.filter((x) => x.item === i.id), minPhotosOf(i))));
}

/**
 * Mỗi người lưu tiến độ vào bản ghi riêng (rollcallProgress), không tranh nhau một bản ghi khi cả kho cùng bấm.
 * Máy chủ kiểm lại đã đủ việc chưa rồi ghi ai đã xong vào doneBy của điểm danh (chỉ đổi khi một người xong hoặc bỏ xong).
 */
export const onRollcallProgressWritten = onDocumentWritten('rollcallProgress/{pid}', async (event) => {
  const after = event.data?.after;
  const before = event.data?.before;
  let d = after?.exists ? (after.data() as RollcallProgressDoc) : null;
  const b = before?.exists ? (before.data() as RollcallProgressDoc) : null;
  const ref0 = d || b;
  if (!ref0) return;
  const rref = db.doc(`rollcalls/${ref0.rollcallId}`);
  const rc = await rref.get();
  if (!rc.exists) {
    if (after?.exists) await after.ref.delete();
    return;
  }
  const r = rc.data() as RollcallDoc;
  await onProofPhotos(event.params.pid, r.photoCheck, b, d);
  // Tự kiểm tra ảnh ghi nhiều lần liên tiếp, sự kiện có thể tới lộn thứ tự: tính theo bản mới nhất
  if (d && checksOn(r.photoCheck).length) d = ((await after!.ref.get()).data() as RollcallProgressDoc | undefined) || null;
  const doneAt = d ? completeAt(r, d, d.doneAt) : null;
  if (d && (d.doneAt ?? null) !== doneAt) await after!.ref.update({ doneAt });
  const cur = r.doneBy?.[ref0.uid] ?? null;
  if (cur !== doneAt) await rref.update({ [`doneBy.${ref0.uid}`]: doneAt ?? FieldValue.delete() });
  if (doneAt && !cur) await checkAllDone(rref);
});

/** Sửa danh sách việc, bật / tắt bắt buộc ảnh, đổi số ảnh tối thiểu thì tính lại ai đã xong; xoá điểm danh thì xoá tiến độ đi kèm */
export const onRollcallWritten = onDocumentWritten('rollcalls/{id}', async (event) => {
  const id = event.params.id;
  const after = event.data?.after;
  const before = event.data?.before;
  const progress = () => db.collection('rollcallProgress').where('rollcallId', '==', id).get();
  if (!after?.exists) {
    // Xoá điểm danh: xoá tiến độ và ảnh xác nhận đi kèm
    const snap = await progress();
    for (const doc of snap.docs) {
      await deletePhotoFiles((doc.get('photos') || []) as ProofPhoto[]);
      await doc.ref.delete();
    }
    await dropPrints(id);
    await dropComments(id);
    return;
  }
  const a = after.data() as RollcallDoc;
  const b = before?.exists ? (before.data() as RollcallDoc) : null;
  await queueComments(id, a.storeCode, a, b);
  const ids = (r: RollcallDoc | null) => (r?.items || []).map((i) => `${i.id}#${minPhotosOf(i)}`).join('|') + `|${r ? minPhotosOf(r) : 0}` + checksOn(r?.photoCheck).map((k) => `|${k}`).join('');
  if (!b || ids(a) === ids(b)) return;
  const snap = await progress();
  const doneBy: Record<string, number> = {};
  for (const doc of snap.docs) {
    const p = doc.data() as RollcallProgressDoc;
    const doneAt = completeAt(a, p, null);
    if ((p.doneAt ?? null) !== doneAt) await doc.ref.update({ doneAt });
    if (doneAt) doneBy[p.uid] = doneAt;
    await queueCheck(doc.id, a.photoCheck, p); // vừa bật thêm mục kiểm tra: kiểm tra luôn ảnh đã gửi
  }
  await after.ref.update({ doneBy });
});

async function rollcallReminders(now: number) {
  const snap = await db.collection('rollcalls').where('dueAt', '>=', now - 2 * 3600000).where('dueAt', '<=', now + 26 * 3600000).get();
  for (const doc of snap.docs) {
    const r = doc.data() as RollcallDoc;
    if (r.closed || !r.dueAt) continue;
    if (r.showAt && r.showAt > now) continue; // còn hẹn giờ gửi: chưa nhắc
    const rm = r.reminded || {};
    if (rm.before && rm.due) continue;
    const list = await members(r.storeCode);
    // Người nghỉ phép được duyệt vào ngày hạn chót: không tính, không nhắc
    const targets = await rollcallTargets(r, list);
    const pending = targets.filter((u) => !rcDone(r, u.uid));
    const time = new Date(r.dueAt + VN).toISOString().slice(11, 16);
    const patch: Record<string, boolean> = {};
    if (r.remindBefore && !rm.before && now >= r.dueAt - r.remindBefore * 60000 && now < r.dueAt) {
      await createNotes(pending.map((u) => u.uid), r.storeCode, { title: 'Sắp hết hạn điểm danh', body: `${r.title} · hạn ${time}`, link: `rollcall:${doc.id}`, level: 'high' });
      patch['reminded.before'] = true;
    }
    if (!rm.due && now >= r.dueAt) {
      await createNotes(pending.map((u) => u.uid), r.storeCode, { title: 'Đã hết hạn điểm danh', body: `${r.title} — bạn chưa hoàn tất`, link: `rollcall:${doc.id}`, level: 'urgent' });
      // Báo cáo khi hết hạn: người phụ trách + người tạo; chưa chọn người phụ trách thì người tạo + quản lý
      const leads = r.owners?.length ? [...r.owners, r.createdBy] : [r.createdBy, ...list.filter(isMgr).map((u) => u.uid)];
      if (pending.length)
        await createNotes([...new Set(leads)], r.storeCode, {
          title: `Hết hạn: ${pending.length}/${targets.length} người chưa điểm danh`,
          body: `${r.title}: ${pending.slice(0, 6).map((u) => u.fullName).join(', ')}${pending.length > 6 ? '…' : ''}`,
          link: `rollcall:${doc.id}`,
          level: 'high',
        });
      patch['reminded.due'] = true;
    }
    if (Object.keys(patch).length) await doc.ref.update(patch);
  }
}

/**
 * Nhắc lại người chưa xong theo chu kỳ người tạo chọn (30 phút → 4 giờ), giống nhắc việc.
 * Dừng khi đã đóng, mọi người đã xong, hoặc quá hạn 12 giờ (không có hạn: 3 ngày sau khi tạo).
 * Giờ yên lặng của kho thì bỏ qua lượt đó, không dồn thông báo.
 */
async function rollcallRepeats(now: number) {
  const snap = await db.collection('rollcalls').where('repeatNextAt', '<=', now).limit(200).get();
  for (const doc of snap.docs) {
    const r = doc.data() as RollcallDoc;
    const every = (r.repeatMinutes || 0) * 60000;
    const stopAt = r.dueAt ? r.dueAt + 12 * 3600000 : (r.createdAt || now) + 3 * 86400000;
    if (r.closed || !every || now > stopAt || r.reminded?.allDone) {
      await doc.ref.update({ repeatNextAt: null });
      continue;
    }
    const next = { repeatNextAt: now + every - 30000 };
    // Điểm danh còn hẹn giờ gửi: chưa ai thấy, dời lần nhắc tới sau giờ gửi
    if (r.showAt && r.showAt > now) {
      await doc.ref.update({ repeatNextAt: r.showAt + every });
      continue;
    }
    const store = await getStore(r.storeCode);
    if (store && isQuiet(vnMinutes(now), store.quietStart || '22:00', store.quietEnd || '06:00')) {
      await doc.ref.update(next);
      continue;
    }
    const pending = (await rollcallTargets(r)).filter((u) => !rcDone(r, u.uid));
    if (!pending.length) {
      await doc.ref.update({ repeatNextAt: null });
      continue;
    }
    const count = (r.reminded?.repeats || 0) + 1;
    const late = r.dueAt && now > r.dueAt;
    const time = r.dueAt ? new Date(r.dueAt + VN).toISOString().slice(11, 16) : '';
    await createNotes(
      pending.map((u) => u.uid),
      r.storeCode,
      {
        title: late ? 'Điểm danh đã quá hạn' : 'Nhắc điểm danh',
        body: `${r.title} — bạn chưa hoàn tất${r.dueAt ? (late ? ` (hạn ${time})` : ` · hạn ${time}`) : ''} · nhắc lần ${count}`,
        link: `rollcall:${doc.id}`,
        level: 'high',
      },
    );
    await doc.ref.update({ ...next, 'reminded.repeats': count });
  }
}

async function storeRoutines(now: number) {
  const stores = await db.collection('stores').get();
  const today = vnDate(now);
  // Nhiều kho dùng chung giờ mặc định (07:30, 21:00): chạy song song để kho cuối danh sách vẫn được nhắc đúng giờ
  await pool(stores.docs, STORE_CONCURRENCY, async (sd) => {
    const store = sd.data() as Store;
    const deadline8 = store.deadline || '21:00';
    const reminders8 = store.reminderTimes || [];
    const deadlinePrice = store.priceDeadline || DEFAULT_PRICE_DEADLINE;
    const remindersPrice = store.priceReminderTimes ?? DEFAULT_PRICE_REMINDERS;

    const reminder8Hit = reminders8.some((t) => inWindow(t, now));
    const deadline8Hit = inWindow(deadline8, now);
    const reminderPriceHit = remindersPrice.some((t) => inWindow(t, now));
    const deadlinePriceHit = inWindow(deadlinePrice, now);
    const digestHit = inWindow(store.digestTime || '07:30', now);
    if (!reminder8Hit && !deadline8Hit && !reminderPriceHit && !deadlinePriceHit && !digestHit) return;

    const [areasSnap, leavesSnap, repSnap, list] = await Promise.all([
      db.collection('areas').where('storeCode', '==', store.code).get(),
      db.collection('leaves').where('storeCode', '==', store.code).where('date', '==', today).get(),
      db.collection('reports').where('storeCode', '==', store.code).where('date', '==', today).get(),
      members(store.code),
    ]);
    const leaves = leavesSnap.docs.map((d) => d.data() as Leave);
    const offToday = new Set(leaves.filter((l) => l.status === 'approved').map((l) => l.uid));
    const allAreas = areasSnap.docs.map((d) => ({ ...(d.data() as Area), id: d.id }));
    const areaMap = new Map(allAreas.map((a) => [a.id, a]));
    const reported = new Set(repSnap.docs.map((d) => d.get('areaId')));
    const managers = list.filter((u) => isMgr(u) || u.permissions?.review).map((u) => u.uid);

    const runKind = async (kind: ReportKind, deadline: string, remHit: boolean, dlHit: boolean) => {
      const label = kind === 'price' ? 'Thay giá' : '8NTTT';
      const link = kind === 'price' ? 'price-reports' : 'reports';
      const missing = allAreas
        .filter((a) => areaKind(a) === kind && a.active && !reported.has(a.id))
        .map((a) => ({ area: a, uids: responsibleUidsFor(a, today, leaves) }))
        .filter((x) => x.uids.length > 0);
      if (!remHit && !dlHit) return missing;

      // Báo cáo bị chấm Không đạt mà chưa chụp lại: vẫn phải nhắc người chụp / nhóm phụ trách (trừ 8NTTT đang Off Phép)
      const redo = repSnap.docs
        .filter((d) => {
          if (d.get('review.result') !== 'fail') return false;
          const rk = (d.get('kind') as ReportKind | undefined) || areaKind(areaMap.get(d.get('areaId')));
          return rk === kind;
        })
        .map((d) => {
          const area = areaMap.get(d.get('areaId'));
          const uid = d.get('uid') as string;
          const uids = [...new Set([uid, ...(area ? responsibleUidsFor(area, today, leaves) : [])].filter(Boolean))].filter(
            (id) => !(kind === '8nttt' && offToday.has(id)),
          );
          return { uid, uids, areaName: (d.get('areaName') as string) || '' };
        })
        .filter((r) => r.uids.length > 0);
      if (remHit && redo.length) {
        for (const r of redo) {
          await createNotes(r.uids, store.code, { title: `Báo cáo ${label} chưa đạt`, body: `Khu vực ${r.areaName} cần chụp lại. Hạn ${deadline}.`, link, level: 'high' });
        }
      }
      if (dlHit && redo.length) {
        await createNotes(managers, store.code, {
          title: `${redo.length} khu vực ${label} không đạt chưa chụp lại`,
          body: redo.map((r) => `${list.find((u) => u.uid === r.uid)?.fullName || '?'} (${r.areaName})`).slice(0, 8).join(', '),
          link,
          level: 'high',
        });
      }
      if (remHit && missing.length) {
        for (const m of missing) {
          await createNotes(m.uids, store.code, { title: `Nhắc báo cáo ${label}`, body: `Khu vực ${m.area.name} chưa có báo cáo ${label} hôm nay. Hạn ${deadline}.`, link, level: 'high' });
        }
      }
      if (dlHit && missing.length) {
        const names = missing.map((m) => `${m.uids.map((id) => list.find((u) => u.uid === id)?.fullName || '?').join(', ')} (${m.area.name})`);
        await createNotes(managers, store.code, {
          title: `${missing.length} khu vực ${label} quá giờ chưa báo cáo`,
          body: names.slice(0, 8).join(', ') + (names.length > 8 ? `… và ${names.length - 8} khu vực khác` : ''),
          link,
          level: 'high',
        });
      }
      return missing;
    };

    const missing8 = await runKind('8nttt', deadline8, reminder8Hit, deadline8Hit);
    const missingPrice = await runKind('price', deadlinePrice, reminderPriceHit, deadlinePriceHit);

    if (digestHit) {
      const tasksSnap = await db.collection('tasks').where('storeCode', '==', store.code).where('createdAt', '>=', now - 45 * 86400000).get();
      const tasks = tasksSnap.docs.map((d) => ({ ...(d.data() as Task), id: d.id })).filter((t) => t.status === 'open' || t.status === 'returned');
      for (const u of list) {
        const mine = tasks.filter((t) => groupOf(t, list).some((x) => x.uid === u.uid) && !(t.completionMode === 'each' && t.completions?.[u.uid]) && (!t.dueAt || vnDate(t.dueAt) <= today));
        const overdue = mine.filter((t) => t.dueAt && t.dueAt < now).length;
        const myAreas8 = missing8.filter((m) => m.uids.includes(u.uid)).map((m) => m.area.name);
        const myAreasPrice = missingPrice.filter((m) => m.uids.includes(u.uid)).map((m) => m.area.name);
        if (!mine.length && !myAreas8.length && !myAreasPrice.length) continue;
        const parts = [];
        if (mine.length) parts.push(`${mine.length} việc cần làm${overdue ? ` (${overdue} quá hạn)` : ''}`);
        if (myAreasPrice.length) parts.push(`báo cáo Thay giá ${myAreasPrice.join(', ')} trước ${deadlinePrice}`);
        if (myAreas8.length) parts.push(`báo cáo 8NTTT ${myAreas8.join(', ')} trước ${deadline8}`);
        await createNotes([u.uid], store.code, { title: 'Hôm nay của bạn', body: parts.join(' · '), link: mine.length ? 'tasks:mine' : myAreasPrice.length && !myAreas8.length ? 'price-reports' : 'reports' });
      }
    }
  });
}

// ---------------- Báo cáo khai thác: cộng dồn số liệu ----------------
// Tính lại từ đầu (không cộng dồn tăng dần) nên chạy lại nhiều lần vẫn đúng: ngày của người → tháng của người,
// ngày của kho, thứ hạng tháng.
type SalesDoc = {
  storeCode: string;
  uid: string;
  userName?: string;
  userCode?: string | null;
  date: string;
  revenue?: number;
  slow?: { traGop?: number; moVi?: number };
  qty?: number;
  groupQty?: Record<string, number>;
  items?: Record<string, number>;
  amounts?: Record<string, number>;
  names?: Record<string, string>;
  flags?: { traGop?: boolean; moVi?: boolean; chienGia?: boolean };
};
type Agg = {
  orders: number;
  rev100: number;
  slow100: number;
  qty: number;
  groupQty: Record<string, number>;
  items: Record<string, number>;
  amounts100: Record<string, number>;
  names: Record<string, string>;
  flags: Record<string, number>;
  attach: Record<string, number>;
};
const emptyAgg = (): Agg => ({
  orders: 0,
  rev100: 0,
  slow100: 0,
  qty: 0,
  groupQty: {},
  items: {},
  amounts100: {},
  names: {},
  flags: { traGop: 0, moVi: 0, chienGia: 0 },
  attach: { main: 0, accessory: 0, insurance: 0, sim: 0, vas: 0 },
});
function aggOfReport(r: SalesDoc): Agg {
  const a = emptyAgg();
  const g = r.groupQty || {};
  const main = (g.main || 0) > 0;
  a.orders = 1;
  a.rev100 = Math.round((r.revenue || 0) * 100);
  a.slow100 = Math.round(((r.slow?.traGop || 0) + (r.slow?.moVi || 0)) * 100);
  a.qty = r.qty || 0;
  a.groupQty = { ...g };
  a.items = { ...(r.items || {}) };
  a.amounts100 = Object.fromEntries(Object.entries(r.amounts || {}).map(([k, v]) => [k, Math.round(v * 100)]));
  a.names = { ...(r.names || {}) };
  a.flags = { traGop: r.flags?.traGop ? 1 : 0, moVi: r.flags?.moVi ? 1 : 0, chienGia: r.flags?.chienGia ? 1 : 0 };
  const amt = r.amounts || {};
  const has = (k: string) => (r.items?.[k] || 0) > 0 || (amt[k] || 0) > 0;
  a.attach = {
    main: main ? 1 : 0,
    accessory: main && (g.accessory || 0) > 0 ? 1 : 0,
    insurance: main && Object.keys(amt).some((k) => k.startsWith('bh_') && amt[k] > 0) ? 1 : 0,
    sim: main && has('sim') ? 1 : 0,
    vas: main && has('vas') ? 1 : 0,
  };
  return a;
}
function addAgg(into: Agg, b: Partial<Agg>): Agg {
  const add = (x: Record<string, number>, y?: Record<string, number>) => {
    for (const [k, v] of Object.entries(y || {})) x[k] = (x[k] || 0) + (v || 0);
  };
  into.orders += b.orders || 0;
  into.rev100 += b.rev100 || 0;
  into.qty += b.qty || 0;
  add(into.groupQty, b.groupQty);
  add(into.items, b.items);
  add(into.amounts100, b.amounts100);
  into.slow100 += b.slow100 || 0;
  Object.assign(into.names, b.names || {});
  add(into.flags, b.flags);
  add(into.attach, b.attach);
  return into;
}

/**
 * Ghi số liệu cộng dồn an toàn khi nhiều báo cáo đến cùng lúc: chỉ ghi nếu dựa trên lần đọc mới hơn
 * bản đang có (basedOn), tránh lần tính cũ ghi đè lần tính mới. Không xoá tài liệu (ghi số 0) để
 * lần tính cũ không thể tạo lại số liệu đã lỗi thời.
 */
async function guardedSet(path: string, basedOn: number, data: Record<string, unknown>) {
  const ref = db.doc(path);
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    if (cur.exists && (Number(cur.get('basedOn')) || 0) > basedOn) return;
    tx.set(ref, { ...data, basedOn, updatedAt: Date.now() });
  });
}

async function recomputeSales(storeCode: string, uid: string, date: string) {
  const ym = date.slice(0, 7);
  let at = Date.now();
  const reports = await db.collection('salesReports').where('storeCode', '==', storeCode).where('uid', '==', uid).where('date', '==', date).get();
  const who = (reports.docs[0]?.data() as SalesDoc | undefined) || null;
  const day = reports.docs.reduce((acc, d) => addAgg(acc, aggOfReport(d.data() as SalesDoc)), emptyAgg());
  await guardedSet(`salesDaily/${storeCode}_${date}_${uid}`, at, { ...day, storeCode, uid, date, ym, ...(who ? { userName: who.userName || '', userCode: who.userCode || null } : {}) });

  at = Date.now();
  const days = await db.collection('salesDaily').where('storeCode', '==', storeCode).where('uid', '==', uid).where('ym', '==', ym).get();
  const named = days.docs.map((d) => d.data()).find((x) => x.userName);
  const m = days.docs.reduce((acc, d) => addAgg(acc, d.data() as Agg), emptyAgg());
  await guardedSet(`salesMonthly/${storeCode}_${ym}_${uid}`, at, { ...m, storeCode, uid, ym, userName: named?.userName || '', userCode: named?.userCode || null });

  at = Date.now();
  const storeDays = await db.collection('salesDaily').where('storeCode', '==', storeCode).where('date', '==', date).get();
  const sd = storeDays.docs.reduce((acc, d) => addAgg(acc, d.data() as Agg), emptyAgg());
  await guardedSet(`salesStoreDaily/${storeCode}_${date}`, at, { ...sd, storeCode, date, ym });

  at = Date.now();
  const months = await db.collection('salesMonthly').where('storeCode', '==', storeCode).where('ym', '==', ym).get();
  const sorted = months.docs
    .map((d) => d.data())
    .filter((x) => (x.orders || 0) > 0)
    .sort((a, b) => (b.rev100 || 0) - (a.rev100 || 0));
  await guardedSet(`salesRanks/${storeCode}_${ym}`, at, { storeCode, ym, ranks: Object.fromEntries(sorted.map((x, i) => [x.uid, i + 1])), total: sorted.length });
}

export const onSalesReportWritten = onDocumentWritten('salesReports/{id}', async (event) => {
  const before = event.data?.before.data() as SalesDoc | undefined;
  const after = event.data?.after.data() as SalesDoc | undefined;
  const r = after || before;
  if (!r?.storeCode || !r.uid || !r.date) return;
  await recomputeSales(r.storeCode, r.uid, r.date);
  if (before && after && (before.date !== after.date || before.uid !== after.uid)) await recomputeSales(before.storeCode, before.uid, before.date);
});

// ---------------- Cầu nối in (máy in nhiệt trên laptop) ----------------
// Ghép nối: quản lý tạo mã 8 ký tự trên app; app Cầu nối trên laptop gửi mã + khoá công khai của nó.
// Máy chủ cấp vé đăng nhập riêng cho máy in (chỉ đọc được lệnh in của chính máy in đó).
// Hàm chạy dưới tài khoản Firebase Admin SDK (sẵn quyền ký vé đăng nhập), không cấp thêm quyền nào.
const PAIR_CODE = /^[A-HJ-NP-Z2-9]{8}$/;
const randomGen = () => Array.from({ length: 20 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');

export const pairPrinter = onCall({ serviceAccount: 'firebase-adminsdk-fbsvc@nhac-viec-90eb7.iam.gserviceaccount.com', maxInstances: 2 }, async (req) => {
  const d = (req.data || {}) as { code?: string; publicKey?: { kty?: string; crv?: string; x?: string; y?: string }; deviceName?: string; platform?: string; appVersion?: string };
  const code = String(d.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pk = d.publicKey;
  if (!PAIR_CODE.test(code)) throw new HttpsError('invalid-argument', 'Mã ghép nối gồm 8 ký tự, ví dụ K7P2-9QXM');
  if (!pk || pk.kty !== 'EC' || pk.crv !== 'P-256' || typeof pk.x !== 'string' || typeof pk.y !== 'string' || pk.x.length > 64 || pk.y.length > 64) {
    throw new HttpsError('invalid-argument', 'Khoá của app Cầu nối không hợp lệ');
  }
  const pairRef = db.doc(`printerPairings/${code}`);
  const result = await db.runTransaction(async (tx) => {
    const pair = await tx.get(pairRef);
    if (!pair.exists || Number(pair.get('expiresAt')) < Date.now()) throw new HttpsError('not-found', 'Mã ghép nối không đúng hoặc đã hết hạn. Tạo mã mới trên app Nhắc việc.');
    const printerId = String(pair.get('printerId'));
    const pRef = db.doc(`printers/${printerId}`);
    const printer = await tx.get(pRef);
    if (!printer.exists) throw new HttpsError('not-found', 'Máy in đã bị xoá trên app Nhắc việc');
    const pairGen = randomGen();
    const now = Date.now();
    // Mỗi lần ghép nối là một tài khoản riêng: vé của laptop cũ không thể làm mới thành vé mới
    const authUid = `printer_${printerId}_${pairGen.slice(0, 8)}`;
    tx.update(pRef, {
      authUid,
      paired: true,
      pairedAt: now,
      pairGen,
      publicKey: { kty: 'EC', crv: 'P-256', x: pk.x, y: pk.y },
      deviceName: String(d.deviceName || '').slice(0, 80),
      platform: String(d.platform || '').slice(0, 20),
      appVersion: String(d.appVersion || '').slice(0, 20),
      lastSeen: now,
      updatedAt: now,
    });
    tx.delete(pairRef);
    return {
      printerId,
      pairGen,
      authUid,
      oldAuthUid: String(printer.get('authUid') || ''),
      storeCode: String(printer.get('storeCode')),
      printerName: String(printer.get('name') || 'Máy in'),
    };
  });
  const auth = getAuth();
  const claims = { printer: result.printerId, pg: result.pairGen, store: result.storeCode };
  // Xoá tài khoản của lần ghép nối trước (laptop cũ mất quyền ngay khi vé hết hạn)
  if (result.oldAuthUid) await auth.deleteUser(result.oldAuthUid).catch(() => undefined);
  // Gắn quyền vào tài khoản để vé làm mới vẫn giữ quyền máy in
  await auth.createUser({ uid: result.authUid, displayName: `Máy in ${result.printerName}`.slice(0, 60) }).catch((e: { code?: string }) => {
    if (e?.code !== 'auth/uid-already-exists') throw e;
  });
  await auth.setCustomUserClaims(result.authUid, claims);
  const store = await db.doc(`stores/${result.storeCode}`).get();
  const token = await auth.createCustomToken(result.authUid, claims);
  logger.info('pairPrinter', { printerId: result.printerId, storeCode: result.storeCode });
  return { token, printerId: result.printerId, storeCode: result.storeCode, storeName: String(store.get('name') || ''), printerName: result.printerName };
});

/** Lệnh in quá 10 phút (máy in tắt, chưa nhận) và mã ghép nối hết hạn: xoá hẳn — không giữ thông tin tài khoản khách */
async function cleanupPrinting(now: number) {
  const old = await db.collection('printJobs').where('createdAt', '<', now - 10 * 60000).limit(200).get();
  for (const d of old.docs) await d.ref.delete();
  const pairs = await db.collection('printerPairings').where('expiresAt', '<', now).limit(100).get();
  for (const d of pairs.docs) await d.ref.delete();
}

/**
 * Cho trang app đọc nội dung ảnh trong kho (CORS): cần để khoanh lỗi trên ảnh, tải ảnh về máy.
 * Kho ảnh mặc định không cho trang web đọc, chỉ cho hiện ảnh. Mỗi lần máy chủ khởi động kiểm tra một lần.
 */
let corsReady = false;
async function ensureStorageCors() {
  if (corsReady) return;
  const project = process.env.GCLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || '{}').projectId;
  if (!project) return;
  const origin = [`https://${project}.web.app`, `https://${project}.firebaseapp.com`];
  const bucket = getStorage().bucket();
  const [meta] = await bucket.getMetadata();
  const has = (meta.cors || []).some((c) => origin.every((o) => (c.origin || []).includes(o)) && (c.method || []).includes('GET'));
  if (!has) {
    await bucket.setMetadata({
      cors: [{ origin, method: ['GET', 'HEAD'], responseHeader: ['Content-Type', 'Content-Length', 'Content-Disposition'], maxAgeSeconds: 3600 }],
    });
    logger.info('Đã mở CORS kho ảnh cho', origin);
  }
  corsReady = true;
}

// 1000 kho dùng chung giờ mặc định (07:30, 21:00) dồn vào một lượt: cho tối đa 5 phút thay vì 60 giây
export const every5Minutes = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Asia/Ho_Chi_Minh', retryCount: 0, timeoutSeconds: 300, memory: '1GiB' }, async () => {
  const now = Date.now();
  await Promise.all([
    ensureStorageCors().catch((e) => logger.error('ensureStorageCors', e)),
    announceScheduled(now).catch((e) => logger.error('announceScheduled', e)),
    announceScheduledOthers(now).catch((e) => logger.error('announceScheduledOthers', e)),
    taskReminders(now).catch((e) => logger.error('taskReminders', e)),
    unseenRealerts(now).catch((e) => logger.error('unseenRealerts', e)),
    rollcallReminders(now).catch((e) => logger.error('rollcallReminders', e)),
    rollcallRepeats(now).catch((e) => logger.error('rollcallRepeats', e)),
    storeRoutines(now).catch((e) => logger.error('storeRoutines', e)),
    cleanupPrinting(now).catch((e) => logger.error('cleanupPrinting', e)),
    ensureReportMonths(now).catch((e) => logger.error('ensureReportMonths', e)),
    quizTick(now).catch((e) => logger.error('quizTick', e)),
    repeatTick(now).catch((e) => logger.error('repeatTick', e)),
  ]);
});

// ======================================================================
// 5. Hằng ngày 0h05: việc lặp lại + dọn ảnh cũ
// ======================================================================
interface Template {
  id: string;
  storeCode: string;
  title: string;
  note?: string;
  scope: Task['scope'];
  assigneeUids?: string[];
  role?: string | null;
  roles?: string[] | null;
  label?: string | null;
  department?: string | null;
  brand?: string | null;
  priority: string;
  checklist: string[];
  requirePhoto: boolean;
  requireApproval: boolean;
  completionMode: string;
  remindBefore?: number | null;
  recurrence: { type: 'daily' | 'weekly' | 'monthly'; days?: number[]; time: string };
  active: boolean;
  lastGenerated?: string | null;
  createdBy: string;
}

function dueOn(tpl: Template, date: string): boolean {
  const r = tpl.recurrence;
  if (r.type === 'daily') return true;
  if (r.type === 'weekly') return (r.days || []).includes(weekday(date));
  return (r.days || []).includes(Number(date.slice(8)));
}

async function generateRecurring(today: string) {
  const snap = await db.collection('taskTemplates').where('active', '==', true).get();
  // Gom theo kho: mỗi kho lấy danh sách nhân viên một lần, các kho chạy song song (1000 kho chạy lần lượt sẽ quá giờ)
  const byStore = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
  for (const doc of snap.docs) {
    const code = String(doc.get('storeCode') || '');
    if (!byStore.has(code)) byStore.set(code, []);
    byStore.get(code)!.push(doc);
  }
  await pool([...byStore.entries()], STORE_CONCURRENCY, async ([code, docs]) => {
    let list: User[] | null = null;
    for (const doc of docs) await generateOne(doc, today, async () => (list ??= await members(code)));
  });
}

async function generateOne(doc: FirebaseFirestore.QueryDocumentSnapshot, today: string, membersOf: () => Promise<User[]>) {
  {
    const tpl = { ...(doc.data() as Template), id: doc.id };
    if (tpl.lastGenerated === today || !dueOn(tpl, today)) return;
    const list = await membersOf();
    const targets: (string | null)[] = tpl.scope === 'personal' ? tpl.assigneeUids || [] : [null];
    for (const uid of targets) {
      const id = `tpl_${tpl.id}_${today}${uid ? `_${uid}` : ''}`;
      const ref = db.doc(`tasks/${id}`);
      if ((await ref.get()).exists) continue;
      const t = Date.now();
      const task = {
        storeCode: tpl.storeCode,
        shared: tpl.scope !== 'personal',
        scope: tpl.scope,
        assigneeUid: uid,
        assigneeName: uid ? list.find((u) => u.uid === uid)?.fullName || null : null,
        role: tpl.scope === 'role' ? tpl.roles?.[0] || tpl.role || null : null,
        roles: tpl.scope === 'role' ? (tpl.roles?.length ? tpl.roles : tpl.role ? [tpl.role] : null) : null,
        label: tpl.label || (tpl.scope === 'department' ? tpl.department || null : null),
        department: null,
        brand: tpl.scope === 'brand' ? tpl.brand || null : null,
        groupId: null,
        title: tpl.title,
        note: tpl.note || '',
        priority: tpl.priority,
        dueAt: vnAt(today, tpl.recurrence.time),
        remindBefore: tpl.remindBefore ?? null,
        checklist: (tpl.checklist || []).map((text, i) => ({ id: `c${i}`, text, done: false })),
        requirePhoto: !!tpl.requirePhoto,
        requireApproval: !!tpl.requireApproval,
        completionMode: tpl.scope === 'personal' ? 'any' : tpl.completionMode,
        status: 'open',
        completions: {},
        seenBy: {},
        activity: [{ type: 'created', uid: tpl.createdBy, name: 'Việc lặp lại', at: t }],
        templateId: tpl.id,
        createdBy: tpl.createdBy,
        createdByName: 'Việc lặp lại',
        createdAt: t,
        updatedAt: t,
        reminded: {},
      };
      await ref.set(task);
      const recipients = uid ? [uid] : groupOf(task as unknown as Task, list).map((u) => u.uid);
      await createNotes(recipients, tpl.storeCode, { title: 'Việc hôm nay', body: `${tpl.title} · hạn ${tpl.recurrence.time}`, link: `task:${id}`, level: levelOfPriority(tpl.priority) });
    }
    await doc.ref.update({ lastGenerated: today });
  }
}

/** Thời hạn lưu ảnh mặc định (ngày) khi kho chưa cài riêng */
const RETENTION_DAYS = 15;

async function purgeOldPhotos(today: string) {
  const stores = await db.collection('stores').get();
  const bucket = getStorage().bucket();
  // Xoá cùng lúc mọi tệp của một báo cáo (ảnh, ảnh thu nhỏ); các kho chạy song song
  const removeAll = (photos: { path?: string; thumbPath?: string }[]) =>
    Promise.all(photos.flatMap((p) => [p.path, p.thumbPath]).filter((x): x is string => !!x).map((path) => bucket.file(path).delete({ ignoreNotFound: true }).catch(() => {})));
  // Ngày thường chỉ quét vài ngày vừa quá hạn. Quét lùi 60 ngày để dọn phần sót (ngày lỡ chạy, ảnh chụp muộn ở việc cũ)
  // vào Chủ nhật, và ngay lần chạy đầu sau khi kho rút ngắn thời hạn lưu hoặc lần đầu gặp kho.
  // Quét 60 ngày mỗi ngày với 1000 kho tốn hàng chục triệu lượt đọc mỗi tháng.
  // serverState/purge ghi thời hạn lưu đã dùng ở lần chạy trước của từng kho (app không đọc được).
  const stateRef = db.doc('serverState/purge');
  const prev = ((await stateRef.get()).get('retention') || {}) as Record<string, number>;
  const used: Record<string, number> = {};
  const sunday = weekday(today) === 7;
  await pool(stores.docs, STORE_CONCURRENCY, async (sd) => {
    // Xoá cuốn chiếu: mỗi ngày xoá ảnh vừa quá thời hạn lưu (mặc định 15 ngày).
    const days = Number(sd.get('retentionDays')) || RETENTION_DAYS;
    const sweep = sunday || !(prev[sd.id] <= days);
    const cutoff = addDays(today, -days);
    const from = addDays(cutoff, sweep ? -60 : -3);
    const snap = await db.collection('reports').where('storeCode', '==', sd.id).where('date', '>=', from).where('date', '<', cutoff).get();
    for (const doc of snap.docs) {
      if (doc.get('photosPurged')) continue;
      // Ảnh báo cáo, ảnh lần trước và ảnh lỗi người chấm đã khoanh
      const photos = [
        ...(doc.get('photos') || []),
        ...(doc.get('previousPhotos') || []),
        ...Object.values(doc.get('marks') || {}),
        ...Object.values(doc.get('previousMarks') || {}),
      ] as { path?: string; thumbPath?: string }[];
      await removeAll(photos);
      await doc.ref.update({ photosPurged: true, previousPhotos: FieldValue.delete(), previousMarks: FieldValue.delete() });
    }
    // Ảnh xác nhận hoàn tất công việc: cùng thời hạn lưu, tính theo lúc chụp từng ảnh
    // (việc tạo đã lâu nhưng mới chụp ảnh hoàn tất thì ảnh vẫn được giữ đủ thời hạn).
    // Việc tạo sau mốc hạn thì mọi ảnh đều chụp sau mốc, chưa tới lúc xoá: chỉ đọc việc tạo trước mốc
    const cutoffMs = Date.parse(`${cutoff}T00:00:00+07:00`);
    const tasks = await db
      .collection('tasks')
      .where('storeCode', '==', sd.id)
      .where('createdAt', '>=', cutoffMs - (sweep ? 60 : 7) * 86400000)
      .where('createdAt', '<', cutoffMs)
      .get();
    for (const doc of tasks.docs) {
      // Ảnh xác nhận hoàn tất và ảnh mô tả lúc giao việc
      const photos = [...(doc.get('photos') || []), ...(doc.get('brief') || [])] as { path?: string; thumbPath?: string; capturedAt?: number }[];
      if (!photos.length || doc.get('photosPurged')) continue;
      if (photos.some((p) => (p.capturedAt || 0) >= cutoffMs)) continue; // còn ảnh trong hạn
      await removeAll(photos);
      await doc.ref.update({ photosPurged: true });
    }
    // Ảnh xác nhận điểm danh: cùng thời hạn lưu, tính theo lúc chụp ảnh mới nhất của từng người.
    // Giữ danh sách ảnh và đánh dấu photosPurged để người đã xong vẫn được tính hoàn tất.
    const progs = await db
      .collection('rollcallProgress')
      .where('storeCode', '==', sd.id)
      .where('rcCreatedAt', '>=', cutoffMs - (sweep ? 60 : 7) * 86400000)
      .where('rcCreatedAt', '<', cutoffMs)
      .get();
    for (const doc of progs.docs) {
      const photos = (doc.get('photos') || []) as ProofPhoto[];
      if (!photos.length || doc.get('photosPurged')) continue;
      if (photos.some((p) => (p.capturedAt || 0) >= cutoffMs)) continue;
      await removeAll(photos);
      await doc.ref.update({ photosPurged: true });
    }
    used[sd.id] = days; // kho lỗi giữa chừng thì không ghi, lần sau quét lại đủ 60 ngày
  });
  await stateRef.set({ retention: used, at: Date.now() });
  await purgePrints();
}

type ProofPhoto = { path?: string; thumbPath?: string; capturedAt?: number };
async function deletePhotoFiles(photos: ProofPhoto[]) {
  const bucket = getStorage().bucket();
  for (const p of photos) for (const path of [p.path, p.thumbPath]) if (path) await bucket.file(path).delete({ ignoreNotFound: true }).catch(() => {});
}

// ======================================================================
// Thống kê 8NTTT cả tháng (cho mục Thống kê theo năm): tổng hợp sẵn mỗi tháng đã qua vào reportMonths/{kho}_{yyyy-mm}.
// Tháng đã hết 3 ngày thì chốt (final); trước đó vẫn tính lại hằng ngày vì người chấm có thể chấm muộn.
// ======================================================================
const ymOf = (date: string) => date.slice(0, 7);
function nextYm(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${p2(m + 1)}`;
}
function lastDayOf(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${p2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}
const MONTHS_BACK = 24;

async function computeReportMonth(code: string, deadline: string, ym: string, today: string, kind: ReportKind = '8nttt') {
  const from = `${ym}-01`;
  const end = lastDayOf(ym);
  const upTo = end < today ? end : addDays(today, -1);
  const [reps, lvs, areas, people] = await Promise.all([
    db.collection('reports').where('storeCode', '==', code).where('date', '>=', from).where('date', '<=', upTo).select('uid', 'date', 'areaId', 'submittedAt', 'attempt', 'review', 'kind').get(),
    db.collection('leaves').where('storeCode', '==', code).where('date', '>=', from).where('date', '<=', upTo).get(),
    db.collection('areas').where('storeCode', '==', code).get(),
    members(code),
  ]);
  const kindAreas = areas.docs.map((d) => ({ ...(d.data() as Area), id: d.id })).filter((a) => areaKind(a) === kind);
  const kindAreaIds = new Set(kindAreas.map((a) => a.id));
  const kindReps = reps.docs
    .map((d) => d.data() as StatReport & { kind?: ReportKind })
    .filter((r) => (r.kind ? r.kind === kind : kindAreaIds.has(r.areaId)));
  const counts = pastCounts(
    people.map((u) => ({ uid: u.uid, joined: vnDate(u.approvedAt || u.createdAt) })),
    kindAreas,
    kindReps,
    lvs.docs.map((d) => d.data() as Leave),
    deadline,
    from,
    upTo,
  );
  // Bỏ người không có gì để tính trong tháng cho tài liệu gọn
  const people2 = Object.fromEntries(Object.entries(counts).filter(([, c]) => c.required > 0 || c.leave > 0));
  const docId = kind === 'price' ? `${code}_price_${ym}` : `${code}_${ym}`;
  await db.doc(`reportMonths/${docId}`).set({ id: docId, storeCode: code, kind, ym, from, upTo, final: today > addDays(end, 3), at: Date.now(), people: people2 });
}

/** all = true: tính lại cả các tháng chưa chốt (chạy hằng ngày); false: chỉ tính tháng còn thiếu */
async function refreshReportMonths(today: string, all: boolean) {
  const stores = await db.collection('stores').get();
  const cur = ymOf(today);
  let oldest = cur;
  for (let i = 0; i < MONTHS_BACK; i++) {
    const [y, m] = oldest.split('-').map(Number);
    oldest = m === 1 ? `${y - 1}-12` : `${y}-${p2(m - 1)}`;
  }
  await pool(stores.docs, STORE_CONCURRENCY, async (sd) => {
    const code = sd.id;
    const [first, have, areasSnap] = await Promise.all([
      db.collection('reports').where('storeCode', '==', code).orderBy('date').limit(1).select('date').get(),
      db.collection('reportMonths').where('storeCode', '==', code).select('ym', 'final', 'kind').get(),
      db.collection('areas').where('storeCode', '==', code).select('kind', 'createdDate').get(),
    ]);
    const firstYm8 = first.empty ? null : ymOf(first.docs[0].get('date'));
    await db.doc(`reportMonths/${code}_meta`).set({ id: `${code}_meta`, storeCode: code, kind: '8nttt', first: firstYm8, at: Date.now() });

    const priceDates = areasSnap.docs
      .filter((d) => d.get('kind') === 'price')
      .map((d) => d.get('createdDate') as string | undefined)
      .filter((x): x is string => !!x)
      .sort();
    const firstYmPrice = priceDates.length ? ymOf(priceDates[0]) : null;
    await db.doc(`reportMonths/${code}_price_meta`).set({ id: `${code}_price_meta`, storeCode: code, kind: 'price', first: firstYmPrice, at: Date.now() });

    const refreshKind = async (kind: ReportKind, firstYm: string | null, deadline: string) => {
      if (!firstYm) return;
      const state = new Map(
        have.docs
          .filter((d) => d.get('ym') && ((d.get('kind') as ReportKind | undefined) || '8nttt') === kind)
          .map((d) => [d.get('ym') as string, !!d.get('final')]),
      );
      for (let ym = firstYm > oldest ? firstYm : oldest; ym < cur; ym = nextYm(ym)) {
        const final = state.get(ym);
        if (final === true || (final === false && !all)) continue;
        await computeReportMonth(code, deadline, ym, today, kind);
      }
    };

    await refreshKind('8nttt', firstYm8, (sd.get('deadline') as string) || '21:00');
    await refreshKind('price', firstYmPrice, (sd.get('priceDeadline') as string) || DEFAULT_PRICE_DEADLINE);
  });
}

/** Mỗi lần máy chủ khởi động: tính các tháng còn thiếu (vd. ngay sau khi cập nhật) */
let monthsChecked = false;
async function ensureReportMonths(now: number) {
  if (monthsChecked) return;
  monthsChecked = true;
  await refreshReportMonths(vnDate(now), false).catch((e) => {
    monthsChecked = false;
    throw e;
  });
}

// 1000 kho: chạy tối đa 9 phút (mặc định chỉ 60 giây sẽ bị cắt giữa chừng, kho cuối danh sách không có việc lặp lại)
export const daily = onSchedule({ schedule: '5 0 * * *', timeZone: 'Asia/Ho_Chi_Minh', retryCount: 1, timeoutSeconds: 540, memory: '1GiB' }, async () => {
  const started = Date.now();
  const today = vnDate();
  await generateRecurring(today).catch((e) => logger.error('recurring', e));
  await purgeOldPhotos(today).catch((e) => logger.error('purge', e));
  // Tối đa 1 phút mỗi đêm (còn tồn thì đêm sau làm tiếp), không lấn thời gian các bước sau
  await stripReportCoords(Math.min(Date.now() + 60_000, started + 420_000)).catch((e) => logger.error('coords', e));
  await refreshReportMonths(today, true).catch((e) => logger.error('reportMonths', e));
  // Dọn thông báo cũ hơn 30 ngày: 2000 người nhận hàng chục nghìn thông báo mỗi ngày, nên dọn theo vòng tới hết
  // (trước đây mỗi ngày chỉ xoá 400 cái nên kho thông báo phình mãi). Chừa thời gian an toàn trước giới hạn 9 phút.
  await deleteOlder('notifications', 'createdAt', Date.now() - 30 * 86400000, started + 500_000).catch((e) => logger.error('notifications', e));
});

/**
 * Báo cáo 8NTTT gửi từ bản app cũ (trước khi app thôi lưu toạ độ, hoặc máy chưa cập nhật) còn vĩ độ, kinh độ
 * của người gửi: xoá toạ độ, chỉ giữ khoảng cách tới siêu thị và sai số. Chỉ đọc báo cáo còn toạ độ;
 * khi không còn báo cáo nào như vậy, mỗi ngày chỉ tốn 1 lượt đọc.
 */
async function stripReportCoords(stopAt: number) {
  while (Date.now() < stopAt) {
    const snap = await db.collection('reports').where('geo.lat', '!=', null).limit(400).get();
    if (snap.empty) return;
    const b = db.batch();
    for (const d of snap.docs) {
      const geo = (d.get('geo') || {}) as { accuracy?: number | null; distance?: number | null };
      b.update(d.ref, { geo: { accuracy: geo.accuracy ?? null, distance: geo.distance ?? null } });
    }
    await b.commit();
    if (snap.size < 400) return;
  }
}

/** Xoá tài liệu có field < mốc, từng đợt 400, dừng khi hết hoặc tới hạn giờ (lần chạy sau dọn tiếp) */
async function deleteOlder(col: string, field: string, before: number, stopAt: number) {
  while (Date.now() < stopAt) {
    const old = await db.collection(col).where(field, '<', before).limit(400).get();
    if (old.empty) return;
    const b = db.batch();
    old.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    if (old.size < 400) return;
  }
}
