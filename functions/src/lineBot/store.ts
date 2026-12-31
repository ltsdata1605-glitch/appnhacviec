/**
 * Dữ liệu Bot LINE trong Firestore. Bot gắn với MÃ KHO: quản lý (hoặc phó quản lý) nào của kho cũng dùng được,
 * nên khi kho đổi quản lý, người mới kế thừa toàn bộ (kết nối, nhóm, thành viên, yêu cầu, lịch sử).
 *
 *  lineBots/{kho}            cấu hình hiển thị (quản lý đọc)        lineBotSecrets/{kho}  token, secret (chỉ máy chủ)
 *  lineGroups/{kho_nhóm}     nhóm LINE + công tắc tính năng           lineMembers/{kho_người} tên LINE + tài khoản app
 *  lineRequests/{id}         yêu cầu có hạn                           lineApprovals/{id}    xin duyệt
 *  lineNotes/{id}            ghi nhanh                                lineLinks/{uid}       liên kết app ↔ LINE
 *  lineLinkCodes/{mã}        mã liên kết 10 phút (chỉ máy chủ)        lineEvents/{id}       chống xử lý trùng (chỉ máy chủ)
 *  linePraise/{kho_ngày}     bộ đếm khen / đọc ảnh trong ngày (chỉ máy chủ; không lưu nội dung tin hay ảnh)
 */
import { getFirestore, FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { displayName } from './line';
import { withDefaults, type GroupFeatures } from './core';

export const REGION = { region: 'asia-southeast1' };
export const fs = (): Firestore => getFirestore();
export const STORE_RE = /^[A-Za-z0-9_-]{1,20}$/;

export interface BotDoc {
  storeCode: string;
  connected: boolean;
  botName?: string;
  basicId?: string;
  pictureUrl?: string | null;
  botUserId?: string;
  webhookUrl?: string;
  webhookOk?: boolean;
  pushEnabled?: boolean; // push đặc biệt — mặc định tắt
  quotaReserve?: number; // số tin chừa lại, không bao giờ push vào phần này
  quota?: { limit: number | null; used: number | null; at: number } | null;
  connectedByName?: string;
  connectedAt?: number;
  updatedAt?: number;
}
export interface GroupDoc {
  storeCode: string;
  groupId: string;
  chatType: 'group' | 'room';
  name: string;
  active: boolean;
  features?: Partial<GroupFeatures>;
  pushEnabled?: boolean;
  memberCount?: number | null;
  joinedAt?: number;
  lastEventAt?: number;
}
export interface MemberDoc {
  storeCode: string;
  lineUserId: string;
  lineName: string;
  uid?: string | null;
  appName?: string | null;
  groups?: string[];
  lastSeen?: number;
  createdAt?: number;
  /** Số lần nhập sai mã liên kết gần đây, và lần sai gần nhất (chống dò mã 6 số) */
  linkFails?: number;
  linkFailAt?: number;
  /** Đã xem hướng dẫn lấy PMH (gửi kèm lần đầu nhắn "pmh" hoặc "/hd") */
  pmhGuideAt?: number;
  /** Tin PMH nhắn lúc chưa liên kết app: liên kết xong bot làm tiếp luôn, khỏi nhắn lại */
  pmhWait?: { text: string; at: number };
}
export interface AppUser {
  uid: string;
  fullName?: string;
  role?: string;
  status?: string;
  storeCode?: string;
  permissions?: { deputy?: boolean; assign?: boolean };
}

export const isManagerUser = (u: AppUser | null | undefined, storeCode: string) =>
  !!u && u.status === 'active' && u.storeCode === storeCode && (u.role === 'manager' || u.permissions?.deputy === true);

export const memberName = (m: Pick<MemberDoc, 'appName' | 'lineName'> | null | undefined, fallback = 'Thành viên') => m?.appName || m?.lineName || fallback;
export const groupDocId = (storeCode: string, groupId: string) => `${storeCode}_${groupId}`;
export const memberDocId = (storeCode: string, lineUserId: string) => `${storeCode}_${lineUserId}`;

export async function loadSecrets(storeCode: string): Promise<{ token: string; secret: string } | null> {
  const s = await fs().doc(`lineBotSecrets/${storeCode}`).get();
  const d = s.data() as { token?: string; secret?: string } | undefined;
  return d?.token && d?.secret ? { token: d.token, secret: d.secret } : null;
}
export async function loadBot(storeCode: string): Promise<BotDoc | null> {
  const s = await fs().doc(`lineBots/${storeCode}`).get();
  return s.exists ? (s.data() as BotDoc) : null;
}
export async function loadGroup(storeCode: string, groupId: string): Promise<GroupDoc | null> {
  const s = await fs().doc(`lineGroups/${groupDocId(storeCode, groupId)}`).get();
  return s.exists ? (s.data() as GroupDoc) : null;
}
export const featuresOf = (g: GroupDoc | null) => withDefaults(g?.features);

export async function loadUser(uid: string | null | undefined): Promise<AppUser | null> {
  if (!uid) return null;
  const s = await fs().doc(`users/${uid}`).get();
  return s.exists ? ({ uid, ...(s.data() as Omit<AppUser, 'uid'>) } as AppUser) : null;
}
export async function loadStore(storeCode: string): Promise<{ name?: string; quietStart?: string; quietEnd?: string } | null> {
  const s = await fs().doc(`stores/${storeCode}`).get();
  return s.exists ? (s.data() as { name?: string; quietStart?: string; quietEnd?: string }) : null;
}

/**
 * Ghi nhận người vừa nhắn / bấm nút: thêm vào danh sách thành viên của kho, nhớ nhóm đã thấy họ.
 * Chỉ hỏi tên LINE (API miễn phí) khi chưa có hoặc đã cũ hơn 7 ngày.
 */
export async function touchMember(
  storeCode: string,
  token: string,
  lineUserId: string,
  chat: { type: 'group' | 'room' | 'user'; id: string },
  now: number,
): Promise<MemberDoc> {
  const ref = fs().doc(`lineMembers/${memberDocId(storeCode, lineUserId)}`);
  const snap = await ref.get();
  const cur = snap.exists ? (snap.data() as MemberDoc) : null;
  const stale = !cur?.lineName || !cur.lastSeen || now - cur.lastSeen > 7 * 86400000;
  const name = stale ? (await displayName(token, lineUserId, chat)) || cur?.lineName || 'Thành viên' : cur!.lineName;
  const inGroup = chat.type !== 'user';
  const patch: Record<string, unknown> = { storeCode, lineUserId, lineName: name, lastSeen: now };
  if (!cur) patch.createdAt = now;
  if (inGroup && !cur?.groups?.includes(chat.id)) patch.groups = FieldValue.arrayUnion(chat.id);
  // Chỉ ghi khi có gì mới (tránh mỗi tin nhắn một lần ghi)
  if (!cur || stale || patch.groups || now - (cur.lastSeen || 0) > 3600000) await ref.set(patch, { merge: true });
  return { ...(cur || { storeCode, lineUserId }), lineName: name, lastSeen: now, groups: inGroup ? [...new Set([...(cur?.groups || []), chat.id])] : cur?.groups || [] } as MemberDoc;
}

/** Quản lý (hoặc phó quản lý) đang hoạt động của kho — dùng cho các hàm gọi từ app */
export async function managerOf(uid: string | undefined): Promise<{ uid: string; storeCode: string; name: string; isAdmin: boolean }> {
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const u = await loadUser(uid);
  if (!u || !u.storeCode || !isManagerUser(u, u.storeCode)) throw new HttpsError('permission-denied', 'Chỉ quản lý của kho mới dùng được Bot LINE');
  return { uid, storeCode: u.storeCode, name: u.fullName || 'Quản lý', isAdmin: false };
}

/** Admin đang xem kho khác: cho phép như quản lý của kho đó */
export async function managerOrAdminOf(uid: string | undefined, email: string | undefined, storeCode: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const want = typeof storeCode === 'string' && STORE_RE.test(storeCode) ? storeCode : null;
  if (want && email) {
    const admin = await fs().doc(`admins/${email.toLowerCase()}`).get();
    if (admin.exists) {
      const u = await loadUser(uid);
      return { uid, storeCode: want, name: u?.fullName || 'Admin', isAdmin: true };
    }
  }
  const me = await managerOf(uid);
  if (want && want !== me.storeCode) throw new HttpsError('permission-denied', 'Chỉ quản lý của kho mới dùng được Bot LINE');
  return me;
}

/** Nhân viên đang hoạt động (mọi vai trò) */
export async function activeUserOf(uid: string | undefined): Promise<AppUser & { storeCode: string }> {
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const u = await loadUser(uid);
  if (!u || u.status !== 'active' || !u.storeCode) throw new HttpsError('permission-denied', 'Tài khoản chưa được duyệt');
  return u as AppUser & { storeCode: string };
}

/** Thông báo trong app Nhắc việc (đẩy về điện thoại, MIỄN PHÍ, tôn trọng giờ yên lặng của kho) */
export async function notifyApp(
  uids: (string | null | undefined)[],
  storeCode: string,
  msg: { title: string; body: string; link?: string | null; level?: 'normal' | 'high' | 'urgent' },
): Promise<number> {
  const list = [...new Set(uids.filter((u): u is string => !!u))];
  if (!list.length) return 0;
  const batch = fs().batch();
  const now = Date.now();
  const level = msg.level || 'normal';
  for (const uid of list) {
    batch.set(fs().collection('notifications').doc(), {
      uid,
      storeCode,
      fromUid: 'system',
      fromName: 'Bot LINE',
      title: msg.title.slice(0, 190),
      body: msg.body.slice(0, 990),
      link: msg.link || null,
      level,
      urgent: level === 'urgent',
      read: false,
      createdAt: now,
    });
  }
  await batch.commit();
  return list.length;
}

export function projectId(): string {
  try {
    const cfg = JSON.parse(process.env.FIREBASE_CONFIG || '{}') as { projectId?: string };
    if (cfg.projectId) return cfg.projectId;
  } catch {
    /* bỏ qua */
  }
  return process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'nhac-viec-90eb7';
}
export const webhookUrlFor = (storeCode: string) => `https://asia-southeast1-${projectId()}.cloudfunctions.net/lineWebhook?s=${encodeURIComponent(storeCode)}`;
/**
 * Nút "Liên kết ngay" trong LINE: mở thẳng màn liên kết của app. Dùng tên miền firebaseapp.com vì app luôn chạy ở đó (src/main.tsx).
 * openExternalBrowser: LINE mở bằng Safari / Chrome, vì Google chặn đăng nhập trong trình duyệt của LINE.
 */
export const linkPageUrl = () => `https://${projectId()}.firebaseapp.com/?open=linelink&openExternalBrowser=1`;
/** Mở chat riêng với bot, tin điền sẵn */
export const botChatUrl = (basicId: string, text: string) => `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(text)}`;
