// Kiểm hàng (chép từ app Tools – insticker-offline, src/features/kiem-hang). Các file kiemHangData, kiemHangReport,
// kiemHangExport, kiemHangFiles, beep giữ nguyên logic của Tools để kết quả kiểm giống hệt bản laptop; chỉ phần lưu trữ dưới đây
// và giao diện là viết lại cho điện thoại.
//
// Lưu trên chính máy này (IndexedDB), giống Tools: không cần mạng, không gửi lên máy chủ. Mỗi tài khoản một ngăn riêng để máy
// dùng chung không lẫn phiên kiểm của người khác.
import type { KiemHangSession } from './kiemHangData';

/** Phiên đang kiểm: lưu lại sau mỗi lần quét, mở lại app vẫn kiểm tiếp được. */
export const CURRENT_KEY = 'kiemHangCurrent';
/** Các phiên đã kết thúc, mới nhất trước. */
export const HISTORY_KEY = 'kiemHangHistory';
export const MAX_HISTORY = 50;

/** Dữ liệu đọc từ máy: thiếu phần nào thì bù phần đó, sai hẳn thì bỏ. */
export const asSession = (value: unknown): KiemHangSession | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<KiemHangSession>;
  if (typeof raw.id !== 'string' || !Array.isArray(raw.lines) || !Array.isArray(raw.invoices)) return null;
  return {
    id: raw.id,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
    finishedAt: raw.finishedAt ? Number(raw.finishedAt) : undefined,
    invoices: raw.invoices,
    lines: raw.lines,
    received: raw.received && typeof raw.received === 'object' ? raw.received : {},
    unknown: Array.isArray(raw.unknown) ? raw.unknown : [],
    log: Array.isArray(raw.log) ? raw.log : [],
    ...(typeof raw.counted === 'number' ? { counted: raw.counted } : {}),
    ...(typeof raw.checker === 'string' && raw.checker ? { checker: raw.checker } : {}),
  };
};

// ---------- IndexedDB: một kho khoá – giá trị ----------
const DB_NAME = 'nv-kiem-hang';
const STORE = 'kv';
let dbPromise: Promise<IDBDatabase> | null = null;
/** Không mở được IndexedDB (chế độ riêng tư cũ…): giữ tạm trong bộ nhớ, đóng app là mất */
const memory = new Map<string, unknown>();

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

async function getValue<T>(key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise<T | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return memory.get(key) as T | undefined;
  }
}

async function setValue(key: string, value: unknown): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (value === null || value === undefined) tx.objectStore(STORE).delete(key);
      else tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    if (value === null || value === undefined) memory.delete(key);
    else memory.set(key, value);
  }
}

const keyOf = (uid: string, key: string) => `${uid || 'local'}:${key}`;

export const loadCurrent = async (uid: string): Promise<KiemHangSession | null> => asSession(await getValue<unknown>(keyOf(uid, CURRENT_KEY)));

export const loadHistory = async (uid: string): Promise<KiemHangSession[]> => {
  const value = await getValue<unknown>(keyOf(uid, HISTORY_KEY));
  return Array.isArray(value) ? value.map(asSession).filter((item): item is KiemHangSession => item !== null) : [];
};

// Ghi lần lượt: lần quét sau không ghi đè lên dữ liệu cũ hơn đang ghi dở
let queue: Promise<void> = Promise.resolve();
const enqueue = (work: () => Promise<void>): Promise<void> => {
  queue = queue.then(work).catch((error) => console.error('[Kiểm hàng] Không lưu được', error));
  return queue;
};

export const saveCurrent = (uid: string, session: KiemHangSession | null): Promise<void> => enqueue(() => setValue(keyOf(uid, CURRENT_KEY), session));

export const saveHistory = (uid: string, history: KiemHangSession[]): Promise<void> =>
  enqueue(() => setValue(keyOf(uid, HISTORY_KEY), history.slice(0, MAX_HISTORY)));
