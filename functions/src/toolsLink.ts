/**
 * Giao việc cho app Tools (máy kho, thu ngân):
 * - Quản lý (hoặc phó quản lý) trong app Nhắc việc tạo việc, huỷ việc và tạo mã ghép nối máy.
 * - App Tools nhập mã ghép nối một lần, nhận mã thiết bị riêng (chỉ lưu dạng băm), rồi lấy việc và báo đã xong qua toolsApi.
 * - App Tools cũng xem được các file mã (Tạo - Quét QR) mà nhân viên của kho đã lưu, kèm tên người lưu (chỉ đọc).
 * Mã thiết bị gắn với một kho: máy kho này không đọc được việc, file mã của kho khác.
 */
import { createHash, randomBytes } from 'node:crypto';
import { getFirestore, type DocumentSnapshot, type Query, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';

// 32 ký tự, bỏ I, O, 0, 1 để đọc và gõ cho dễ. 256 chia hết cho 32 nên các ký tự đều xác suất như nhau.
// Khai báo region tường minh: index.ts đặt region chung sau khi module này đã nạp, nên không dựa vào đó
const REGION = { region: 'asia-southeast1' };

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_RE = new RegExp(`^[${PAIR_ALPHABET}]{8}$`);
const PAIR_TTL_MS = 10 * 60_000;
const TASK_ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const DEVICE_ID_RE = /^[a-f0-9]{64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{30,80}$/;
const PRIORITIES = ['normal', 'important', 'urgent'];
const RECENT_MS = 3 * 86_400_000;
const MAX_FUTURE_MS = 366 * 86_400_000;
/** Số file mã mới nhất gửi về máy Tools trong một lần đọc */
const FILES_LIMIT = 200;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Quản lý (hoặc phó quản lý) đang hoạt động của một kho. Ai khác không được dùng tính năng giao việc cho Tools. */
async function managerOf(uid: string | undefined): Promise<{ uid: string; storeCode: string; name: string }> {
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const snap = await getFirestore().doc(`users/${uid}`).get();
  const user = snap.data() as { status?: string; role?: string; storeCode?: string; fullName?: string; permissions?: { deputy?: boolean } } | undefined;
  const allowed = user?.status === 'active' && (user.role === 'manager' || user.permissions?.deputy === true);
  if (!user || !allowed || !user.storeCode) throw new HttpsError('permission-denied', 'Chỉ quản lý của kho mới dùng được tính năng này');
  return { uid, storeCode: user.storeCode, name: user.fullName || 'Quản lý' };
}

const taskIdOf = (data: unknown): string => {
  const id = String((data as { id?: unknown } | null)?.id ?? '');
  if (!TASK_ID_RE.test(id)) throw new HttpsError('invalid-argument', 'Mã việc không hợp lệ');
  return id;
};

// ---------------- Quản lý (gọi từ app Nhắc việc) ----------------

/** Tạo mã ghép nối máy, hiệu lực 10 phút, dùng một lần */
export const toolsIssuePairCode = onCall(REGION, async (req) => {
  const me = await managerOf(req.auth?.uid);
  let raw = '';
  for (const byte of randomBytes(8)) raw += PAIR_ALPHABET[byte % PAIR_ALPHABET.length];
  const expiresAt = Date.now() + PAIR_TTL_MS;
  await getFirestore().doc(`toolsPairings/${raw}`).set({
    storeCode: me.storeCode,
    createdBy: me.uid,
    createdByName: me.name,
    createdAt: Date.now(),
    expiresAt,
  });
  return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt };
});

/** Giao một việc cho các máy Tools của kho */
export const toolsCreateTask = onCall(REGION, async (req) => {
  const me = await managerOf(req.auth?.uid);
  const d = (req.data || {}) as Record<string, unknown>;
  const title = String(d.title ?? '').trim().slice(0, 120);
  if (!title) throw new HttpsError('invalid-argument', 'Nhập tên việc');
  const note = String(d.note ?? '').trim().slice(0, 1000);
  const dueAt = Number(d.dueAt);
  const now = Date.now();
  if (!Number.isFinite(dueAt) || dueAt < now - 5 * 60_000 || dueAt > now + MAX_FUTURE_MS) {
    throw new HttpsError('invalid-argument', 'Chọn hạn hoàn tất trong vòng một năm tới');
  }
  const priority = PRIORITIES.includes(String(d.priority)) ? String(d.priority) : 'normal';
  const department = String(d.department ?? '').trim().slice(0, 40);
  const ref = getFirestore().collection('toolsTasks').doc();
  await ref.set({
    storeCode: me.storeCode,
    title,
    note,
    dueAt,
    priority,
    department: department || null,
    status: 'open',
    createdBy: me.uid,
    createdByName: me.name,
    createdAt: now,
    updatedAt: now,
    doneAt: null,
    doneByName: null,
  });
  return { id: ref.id };
});

/** Huỷ việc: máy Tools bỏ việc khỏi danh sách ở lần đồng bộ sau. Việc đã xong thì không huỷ. */
export const toolsCancelTask = onCall(REGION, async (req) => {
  const me = await managerOf(req.auth?.uid);
  const id = taskIdOf(req.data);
  const db = getFirestore();
  const ref = db.doc(`toolsTasks/${id}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('storeCode') !== me.storeCode) throw new HttpsError('not-found', 'Không có việc này');
    if (snap.get('status') === 'done') throw new HttpsError('failed-precondition', 'Việc đã xong, không huỷ được');
    tx.update(ref, { status: 'cancelled', updatedAt: Date.now() });
  });
  return { ok: true };
});

/** Thu hồi một máy Tools đã ghép nối: máy đó mất quyền đọc việc ngay */
export const toolsRevokeDevice = onCall(REGION, async (req) => {
  const me = await managerOf(req.auth?.uid);
  const id = String((req.data as { id?: unknown } | null)?.id ?? '');
  if (!DEVICE_ID_RE.test(id)) throw new HttpsError('invalid-argument', 'Máy không hợp lệ');
  const ref = getFirestore().doc(`toolsDevices/${id}`);
  const snap = await ref.get();
  if (!snap.exists || snap.get('storeCode') !== me.storeCode) throw new HttpsError('not-found', 'Không có máy này');
  await ref.delete();
  return { ok: true };
});

// ---------------- Máy Tools (HTTPS, xác thực bằng mã thiết bị) ----------------

class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

interface ApiRequest {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  get(name: string): string | undefined;
}

interface ApiResponse {
  set(name: string, value: string): unknown;
  status(code: number): ApiResponse;
  json(body: unknown): unknown;
}

/** Mã thiết bị trong header Authorization: Bearer; trả về mã băm và kho của máy */
async function deviceOf(req: ApiRequest): Promise<{ id: string; storeCode: string }> {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!TOKEN_RE.test(token)) throw new ApiError(401, 'unauthorized');
  const id = sha256(token);
  const ref = getFirestore().doc(`toolsDevices/${id}`);
  const snap = await ref.get();
  if (!snap.exists) throw new ApiError(401, 'unauthorized');
  await ref.update({ lastSeen: Date.now() });
  return { id, storeCode: String(snap.get('storeCode')) };
}

async function pair(req: ApiRequest, res: ApiResponse): Promise<void> {
  const body = (req.body || {}) as { code?: unknown; deviceName?: unknown };
  const code = String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!PAIR_RE.test(code)) throw new ApiError(400, 'Mã ghép nối gồm 8 ký tự');
  const db = getFirestore();
  const token = randomBytes(32).toString('base64url');
  const pairRef = db.doc(`toolsPairings/${code}`);
  const storeCode = await db.runTransaction(async (tx) => {
    const snap = await tx.get(pairRef);
    if (!snap.exists || Number(snap.get('expiresAt')) < Date.now()) throw new ApiError(404, 'Mã ghép nối không đúng hoặc đã hết hạn. Tạo mã mới trong app Nhắc việc.');
    const kho = String(snap.get('storeCode'));
    tx.delete(pairRef);
    const now = Date.now();
    tx.set(db.doc(`toolsDevices/${sha256(token)}`), {
      storeCode: kho,
      deviceName: String(body.deviceName ?? '').trim().slice(0, 80),
      pairedBy: String(snap.get('createdBy') ?? ''),
      pairedByName: String(snap.get('createdByName') ?? ''),
      createdAt: now,
      lastSeen: now,
    });
    return kho;
  });
  res.json({ token, storeCode });
}

async function tasks(req: ApiRequest, res: ApiResponse): Promise<void> {
  const device = await deviceOf(req);
  const db = getFirestore();
  const col = db.collection('toolsTasks');
  const [open, recent] = await Promise.all([
    col.where('storeCode', '==', device.storeCode).where('status', '==', 'open').get(),
    col.where('storeCode', '==', device.storeCode).where('updatedAt', '>=', Date.now() - RECENT_MS).get(),
  ]);
  const seen = new Map<string, QueryDocumentSnapshot>();
  for (const snap of [...open.docs, ...recent.docs]) seen.set(snap.id, snap);
  const list = [...seen.values()].map((snap) => {
    const d = snap.data();
    return {
      id: snap.id,
      title: d.title,
      note: d.note ?? '',
      dueAt: d.dueAt,
      priority: d.priority,
      department: d.department ?? null,
      status: d.status,
      doneAt: d.doneAt ?? null,
      doneByName: d.doneByName ?? null,
      createdByName: d.createdByName ?? '',
      updatedAt: d.updatedAt,
    };
  });
  res.json({ tasks: list, now: Date.now() });
}

async function done(req: ApiRequest, res: ApiResponse): Promise<void> {
  const device = await deviceOf(req);
  const body = (req.body || {}) as { id?: unknown; by?: unknown; at?: unknown };
  const id = String(body.id ?? '');
  if (!TASK_ID_RE.test(id)) throw new ApiError(400, 'Mã việc không hợp lệ');
  const now = Date.now();
  const at = Number(body.at);
  // Giờ báo xong lấy theo máy, nhưng không được lệch quá xa so với máy chủ
  const doneAt = Number.isFinite(at) && at > now - 14 * 86_400_000 && at < now + 5 * 60_000 ? at : now;
  const by = String(body.by ?? '').trim().slice(0, 60) || 'Máy Tools';
  const db = getFirestore();
  const ref = db.doc(`toolsTasks/${id}`);
  const status = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.get('storeCode') !== device.storeCode) throw new ApiError(404, 'Không có việc này');
    const current = String(snap.get('status'));
    if (current === 'cancelled') throw new ApiError(409, 'Việc đã bị huỷ');
    if (current === 'open') tx.update(ref, { status: 'done', doneAt, doneByName: by, updatedAt: now });
    return current === 'open' ? 'done' : current;
  });
  res.json({ ok: true, status });
}

// ---------------- File mã (Tạo - Quét QR): danh sách ở collection scanLists, máy Tools chỉ đọc ----------------

interface FileOwner {
  name: string;
  /** Quản lý, bộ phận, hoặc PG kèm hãng */
  note: string;
}

/** Người lưu lấy từ hồ sơ nhân sự (không tin tên do máy người dùng gửi lên). Chỉ trả họ tên và bộ phận, không trả SĐT hay email. */
async function ownersOf(uids: string[]): Promise<Map<string, FileOwner>> {
  const ids = [...new Set(uids)].filter(Boolean);
  const out = new Map<string, FileOwner>();
  if (!ids.length) return out;
  const db = getFirestore();
  const snaps = await db.getAll(...ids.map((uid) => db.doc(`users/${uid}`)), { fieldMask: ['fullName', 'role', 'department', 'brand'] });
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const u = snap.data() as { fullName?: string; role?: string; department?: string; brand?: string };
    const note = u.role === 'manager' ? 'Quản lý' : u.role === 'pg' ? `PG ${u.brand ?? ''}`.trim() : u.department || 'Nhân viên';
    out.set(snap.id, { name: String(u.fullName ?? ''), note });
  }
  return out;
}

const itemsOf = (snap: DocumentSnapshot): { code: string; qty: number; at: number }[] => {
  const items = snap.get('items');
  if (!Array.isArray(items)) return [];
  return items
    .filter((it) => it && typeof it.code === 'string')
    .map((it) => ({ code: it.code as string, qty: Math.max(1, Math.floor(Number(it.qty)) || 1), at: Number(it.at) || 0 }));
};

/** Thông tin chung của một file, không kèm các mã */
const fileInfo = (snap: DocumentSnapshot, owners: Map<string, FileOwner>) => {
  const items = itemsOf(snap);
  const owner = owners.get(String(snap.get('uid')));
  return {
    id: snap.id,
    name: String(snap.get('name') ?? ''),
    source: snap.get('source') === 'gen' ? 'gen' : 'scan',
    codes: items.length,
    qty: items.reduce((sum, it) => sum + it.qty, 0),
    ownerName: owner?.name || 'Không rõ',
    ownerNote: owner?.note ?? '',
    createdAt: Number(snap.get('createdAt')) || 0,
    updatedAt: Number(snap.get('updatedAt')) || 0,
  };
};

/** Các file mã mới nhất của kho. Có `since` thì chỉ trả file đổi từ lúc đó, để máy đang mở hỏi lại mà không đọc lại tất cả. */
async function files(req: ApiRequest, res: ApiResponse): Promise<void> {
  const device = await deviceOf(req);
  const now = Date.now();
  const since = Number(req.query?.since);
  let query: Query = getFirestore().collection('scanLists').where('storeCode', '==', device.storeCode);
  if (Number.isFinite(since) && since > 0) query = query.where('updatedAt', '>=', since);
  const snap = await query.orderBy('updatedAt', 'desc').limit(FILES_LIMIT).get();
  const owners = await ownersOf(snap.docs.map((d) => String(d.get('uid'))));
  res.json({ files: snap.docs.map((d) => fileInfo(d, owners)), limit: FILES_LIMIT, now });
}

/** Một file mã kèm đầy đủ các mã */
async function file(req: ApiRequest, res: ApiResponse): Promise<void> {
  const device = await deviceOf(req);
  const id = String(req.query?.id ?? '');
  if (!TASK_ID_RE.test(id)) throw new ApiError(400, 'Mã file không hợp lệ');
  const snap = await getFirestore().doc(`scanLists/${id}`).get();
  if (!snap.exists || snap.get('storeCode') !== device.storeCode) throw new ApiError(404, 'File này đã bị xoá');
  const owners = await ownersOf([String(snap.get('uid'))]);
  res.json({ file: { ...fileInfo(snap, owners), items: itemsOf(snap) } });
}

export const toolsApi = onRequest(REGION, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const request = req as unknown as ApiRequest;
  const response = res as unknown as ApiResponse;
  try {
    const path = request.path.replace(/\/+$/, '');
    if (request.method === 'POST' && path === '/pair') return await pair(request, response);
    if (request.method === 'GET' && path === '/tasks') return await tasks(request, response);
    if (request.method === 'POST' && path === '/done') return await done(request, response);
    if (request.method === 'GET' && path === '/files') return await files(request, response);
    if (request.method === 'GET' && path === '/file') return await file(request, response);
    response.status(404).json({ error: 'not-found' });
  } catch (error) {
    if (error instanceof ApiError) return void response.status(error.status).json({ error: error.message });
    logger.error('toolsApi', error);
    response.status(500).json({ error: 'Máy chủ lỗi, thử lại sau' });
  }
});
