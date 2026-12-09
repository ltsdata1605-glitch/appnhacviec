import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  getRedirectResult,
  initializeAuth,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  signInWithCredential,
} from 'firebase/auth';
import {
  arrayUnion,
  connectFirestoreEmulator,
  collection,
  deleteDoc,
  deleteField,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  increment,
  initializeFirestore,
  memoryLocalCache,
  onSnapshot,
  query as fsQuery,
  setDoc,
  updateDoc,
  where as fsWhere,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { connectStorageEmulator, deleteObject, getDownloadURL, getStorage, ref, uploadBytes, uploadBytesResumable } from 'firebase/storage';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { firebaseConfig, isFieldOp, vapidKey, type Backend, type Where } from './backend';
import type { AuthUser } from './types';
import { uid as randomId } from './text';
import { clearAuthProblem, saveAuthProblem } from './authProblem';

function translate(value: unknown): unknown {
  if (isFieldOp(value)) {
    if (value.__op === 'arrayUnion') return arrayUnion(...(value.items || []));
    if (value.__op === 'delete') return deleteField();
    if (value.__op === 'inc') return increment(value.n || 0);
  }
  return value;
}

function translateObj(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    out[k] = translate(v);
  }
  return out;
}

function clean(obj: Record<string, unknown>): Record<string, unknown> {
  // Bỏ các giá trị undefined (Firestore không nhận undefined)
  return JSON.parse(JSON.stringify(obj));
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () =>
  (window.navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/* iOS 26 (app thêm vào Màn hình chính): sau khi bật thông báo đẩy, WebKit có thể treo các giao dịch ghi IndexedDB
   hàng chục phút (WebKit bug 315804). Firebase Auth ghi phiên đăng nhập vào IndexedDB mỗi lần làm mới token (~1 giờ),
   Firestore ghi hàng đợi vào IndexedDB nếu bật bộ nhớ đệm bền → mọi thao tác lưu bị treo.
   Vì vậy app không dùng IndexedDB: phiên đăng nhập lưu ở localStorage, Firestore dùng bộ nhớ đệm trong RAM. */

/** Kết quả onCall: số nguyên lớn được gửi dạng { '@type': '...Int64Value', value } */
function decodeCallable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeCallable);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['@type'] === 'string' && /Int64Value$/.test(o['@type'] as string) && 'value' in o) return Number(o.value);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decodeCallable(x)]));
  }
  return v;
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | 'timeout'> =>
  Promise.race([p, new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms))]);

// ---------- Đọc dữ liệu dạng REST của Firestore ----------
type RestValue = {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  stringValue?: string;
  timestampValue?: string;
  referenceValue?: string;
  bytesValue?: string;
  geoPointValue?: { latitude: number; longitude: number };
  arrayValue?: { values?: RestValue[] };
  mapValue?: { fields?: Record<string, RestValue> };
};

function decodeValue(v: RestValue): unknown {
  if ('nullValue' in v) return null;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return Number(v.doubleValue);
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.timestampValue !== undefined) return Date.parse(v.timestampValue);
  if (v.referenceValue !== undefined) return v.referenceValue;
  if (v.bytesValue !== undefined) return v.bytesValue;
  if (v.geoPointValue) return v.geoPointValue;
  if (v.arrayValue) return (v.arrayValue.values || []).map(decodeValue);
  if (v.mapValue) return decodeFields(v.mapValue.fields || {});
  return null;
}

export function decodeFields(f: Record<string, RestValue>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) out[k] = decodeValue(v);
  return out;
}

/** Chuyển phiên đăng nhập cũ (đã lưu trong IndexedDB ở bản trước) sang localStorage — chỉ đọc, có giới hạn thời gian. */
async function migrateAuthFromIndexedDB(apiKey: string) {
  const key = `firebase:authUser:${apiKey}:[DEFAULT]`;
  try {
    if (localStorage.getItem(key) || localStorage.getItem('nv-auth-idb-checked') || !('indexedDB' in window)) return;
  } catch {
    return;
  }
  const read = new Promise<unknown>((resolve) => {
    try {
      const req = indexedDB.open('firebaseLocalStorageDb');
      req.onupgradeneeded = () => req.transaction?.abort(); // chưa có CSDL → không tạo mới
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains('firebaseLocalStorage')) return resolve(null);
          const get = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').get(key);
          get.onsuccess = () => resolve((get.result as { value?: unknown } | undefined)?.value ?? null);
          get.onerror = () => resolve(null);
        } catch {
          resolve(null);
        } finally {
          setTimeout(() => db.close(), 0);
        }
      };
    } catch {
      resolve(null);
    }
  });
  const value = await withTimeout(read, 900);
  try {
    if (value && value !== 'timeout') localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem('nv-auth-idb-checked', '1');
  } catch {
    /* bỏ qua */
  }
}

export async function createFirebaseBackend(): Promise<Backend> {
  const app = initializeApp(firebaseConfig as Record<string, string>);
  await migrateAuthFromIndexedDB(String(firebaseConfig.apiKey || ''));
  // Không gắn trình xử lý chuyển hướng lúc khởi tạo: nếu gắn, mỗi lần mở app Firebase phải tải khung đăng nhập
  // ẩn và thư viện Google (chậm 1–3 giây trên mạng di động). Chỉ dùng khi đang đăng nhập bằng Google.
  const auth = initializeAuth(app, {
    persistence: [browserLocalPersistence],
  });
  auth.languageCode = 'vi';
  const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';
  if (useEmulators) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  // Máy từng bị treo kết nối (mạng wifi cửa hàng chặn / giữ luồng dữ liệu liên tục): 7 ngày tới dùng kiểu
  // "hỏi – đáp" từng lượt (long polling). Chậm hơn một chút nhưng không bị kẹt.
  const LP_KEY = 'nv-fs-lp';
  let forceLP = false;
  try {
    forceLP = Number(localStorage.getItem(LP_KEY) || 0) > Date.now() - 7 * 86400000;
  } catch {
    /* bỏ qua */
  }
  const markStuck = () => {
    try {
      localStorage.setItem(LP_KEY, String(Date.now()));
    } catch {
      /* bỏ qua */
    }
  };
  // Gọi Cloud Functions (onCall) trực tiếp bằng fetch thay cho thư viện firebase/functions: thư viện đó mỗi lần gọi
  // lại xin mã thông báo đẩy (đăng ký firebase-messaging-sw.js không có) — thêm một lượt mạng, và trên iPhone
  // lỗi ghi IndexedDB (iOS 26) có thể treo luôn lượt gọi.
  const fnBase = useEmulators
    ? `http://127.0.0.1:5001/${firebaseConfig.projectId}/asia-southeast1`
    : `https://asia-southeast1-${firebaseConfig.projectId}.cloudfunctions.net`;
  const db = initializeFirestore(app, {
    localCache: memoryLocalCache(),
    ignoreUndefinedProperties: true,
    ...(forceLP ? { experimentalForceLongPolling: true } : {}),
  });

  // Kết nối lại khi mở app từ nền (iPhone đóng băng kết nối khi app ở nền)
  let kicking: Promise<void> | null = null;
  const kick = () =>
    (kicking ||= disableNetwork(db)
      .then(() => enableNetwork(db))
      .catch(() => enableNetwork(db).catch(() => {}))
      .finally(() => {
        kicking = null;
      }));
  // Lần cuối nhận dữ liệu thật từ máy chủ (không phải bản tạm trên máy)
  let lastServerAt = 0;
  const heard = (fromCache: boolean) => {
    if (!fromCache) lastServerAt = Date.now();
  };
  // Số danh sách đang theo dõi (để biết app có đang chờ dữ liệu hay chỉ đang ở màn đăng nhập)
  let listening = 0;
  const track = (off: () => void) => {
    listening++;
    let done = false;
    return () => {
      if (!done) listening--;
      done = true;
      off();
    };
  };
  // Mở app: 4 giây chưa nghe máy chủ trả lời (kết nối đầu tiên bị treo) thì kết nối lại.
  // 12 giây vẫn chưa có gì: ghi nhớ để lần mở sau dùng kết nối kiểu hỏi – đáp, và báo màn chờ hiện nút "Thử lại".
  window.setTimeout(() => {
    if (!lastServerAt && navigator.onLine !== false) void kick();
  }, 4000);
  window.setTimeout(() => {
    if (lastServerAt || !listening || navigator.onLine === false) return;
    if (!forceLP) markStuck();
    window.dispatchEvent(new CustomEvent('nv-net-stuck'));
  }, 12000);

  // iPhone đóng băng kết nối khi app nằm nền, đổi wifi / 4G: mở lại hơn 5 giây là kết nối lại ngay,
  // không để lần lưu đầu tiên phải chờ kết nối cũ hết hạn (trước đây chờ tới 9–20 giây).
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 5_000) {
      hiddenAt = 0;
      void kick();
    }
  });
  window.addEventListener('online', () => void kick());
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) void kick();
  });
  (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener?.('change', () => void kick());

  /** Báo giao diện mạng đang chậm (hiện "Mạng chậm, đang gửi lại…" để người dùng biết app không bị đơ) */
  const slow = () => window.dispatchEvent(new CustomEvent('nv-net-slow'));

  /**
   * Chờ máy chủ xác nhận ghi. 3,5 giây chưa xong: kết nối lại và báo mạng chậm; thử thêm một lần;
   * vẫn không được thì báo lỗi (dữ liệu vẫn được gửi tiếp khi có mạng) để nút Lưu không quay mãi.
   */
  const confirmed = async (p: Promise<void>) => {
    p.catch(() => {}); // tránh lỗi "unhandled" khi đã báo hết giờ
    if ((await withTimeout(p, 3500)) !== 'timeout') return;
    slow();
    void kick();
    if ((await withTimeout(p, 6000)) !== 'timeout') return;
    void kick();
    if ((await withTimeout(p, 8000)) !== 'timeout') return;
    if (navigator.onLine !== false && !forceLP) markStuck(); // lần mở app sau dùng kết nối hỏi – đáp
    throw Object.assign(new Error('Máy chủ chưa xác nhận'), { code: 'timeout' });
  };
  // Các lượt ghi có mã (key): đang chờ hoặc đã xong — để bấm lưu lại không ghi trùng
  const sent = new Map<string, { p: Promise<void>; ok: boolean }>();
  const storage = getStorage(app);
  // Tải ảnh: mạng yếu thì thử lại tối đa 60 giây rồi báo lỗi (mặc định của Firebase là 10 phút, nút cứ quay mãi)
  storage.maxUploadRetryTime = 60_000;
  storage.maxOperationRetryTime = 30_000;
  if (useEmulators) {
    // Chỉ dùng cho kiểm thử tự động trên Firebase Emulator — không có trong bản chạy thật.
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectStorageEmulator(storage, '127.0.0.1', 9199);
    (window as unknown as { __nvTestSignIn: (email: string, name: string) => Promise<unknown> }).__nvTestSignIn = (email, name) =>
      signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name })));
  }

  // Hoàn tất đăng nhập sau khi chuyển hướng (iPhone) — chỉ khi vừa bấm "Đăng nhập với Google"
  const REDIRECT_KEY = 'nv-auth-redirect';
  const REDIRECT_AT = 'nv-auth-redirect-at'; // bản dự phòng: iPhone đôi khi xoá sessionStorage khi quay về từ trang Google
  let redirectPending = false;
  let lostSession = false;
  try {
    redirectPending = sessionStorage.getItem(REDIRECT_KEY) === '1';
    if (!redirectPending && Date.now() - Number(localStorage.getItem(REDIRECT_AT) || 0) < 10 * 60000) {
      // Vừa bấm đăng nhập chưa tới 10 phút nhưng dấu trong phiên đã mất: khôi phục dấu "đang chờ kết quả" của Firebase
      const fbKey = `firebase:pendingRedirect:${firebaseConfig.apiKey}:[DEFAULT]`;
      if (sessionStorage.getItem(fbKey) === null) sessionStorage.setItem(fbKey, JSON.stringify('true'));
      redirectPending = true;
      lostSession = true;
    }
  } catch {
    /* bỏ qua */
  }
  const clearRedirectMarks = () => {
    try {
      sessionStorage.removeItem(REDIRECT_KEY);
      localStorage.removeItem(REDIRECT_AT);
    } catch {
      /* bỏ qua */
    }
  };
  // Có giới hạn 15 giây: trang xác thực của Google tải không xong thì vẫn mở app (về màn đăng nhập), không treo mãi.
  // Kết quả đến muộn vẫn được nhận (Firebase tự đăng nhập), lỗi thì ghi lại để màn đăng nhập báo rõ lý do.
  const redirectResult = redirectPending
    ? getRedirectResult(auth, browserPopupRedirectResolver).then(
        (r) => {
          if (r?.user) clearAuthProblem();
          else if (!auth.currentUser) saveAuthProblem(lostSession ? 'lost-session' : 'no-result');
        },
        (e) => {
          console.warn('redirect', e);
          if (!auth.currentUser) saveAuthProblem((e as { code?: string })?.code || 'unknown');
        },
      )
    : null;
  const redirectDone: Promise<void> = redirectResult
    ? withTimeout(redirectResult, 15000)
        .then((v) => {
          if (v === 'timeout' && !auth.currentUser) saveAuthProblem('timeout');
        })
        .finally(clearRedirectMarks)
    : Promise.resolve();

  const toUser = (u: { uid: string; email: string | null; displayName: string | null; photoURL: string | null }): AuthUser => ({
    uid: u.uid,
    email: u.email || '',
    displayName: u.displayName || '',
    photoURL: u.photoURL || undefined,
  });

  const buildQuery = (col: string, where: Where[]) =>
    fsQuery(collection(db, col), ...where.map(([f, op, v]) => fsWhere(f, op, v)));

  const mapDoc = <T,>(id: string, data: DocumentData) => ({ ...data, id }) as T;

  const backend: Backend = {
    mode: 'firebase',
    onAuth(cb) {
      // Đang quay về từ trang đăng nhập Google: chờ có kết quả rồi mới báo, tránh hiện màn đăng nhập thoáng qua
      let off: () => void = () => {};
      let cancelled = false;
      const start = () => {
        if (!cancelled)
          off = onAuthStateChanged(auth, (u) => {
            if (u) clearAuthProblem();
            cb(u ? toUser(u) : null);
          });
      };
      if (redirectPending) void redirectDone.then(start);
      else start();
      return () => {
        cancelled = true;
        off();
      };
    },
    async signIn(opts) {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      clearAuthProblem();
      if ((isIOS() || isStandalone()) && !opts?.popup) {
        try {
          sessionStorage.setItem(REDIRECT_KEY, '1');
          localStorage.setItem(REDIRECT_AT, String(Date.now()));
        } catch {
          /* bỏ qua */
        }
        await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
      } else {
        await signInWithPopup(auth, provider, browserPopupRedirectResolver);
      }
    },
    async signOut() {
      await fbSignOut(auth);
    },
    reconnect() {
      void kick();
    },
    async isAdmin(user) {
      if (!user.email) return false;
      try {
        const snap = await getDoc(doc(db, 'admins', user.email.toLowerCase()));
        return snap.exists();
      } catch {
        return false;
      }
    },
    watch(col, where, cb, onError) {
      return track(onSnapshot(
        buildQuery(col, where),
        (snap) => {
          heard(snap.metadata.fromCache);
          cb(snap.docs.map((d) => mapDoc(d.id, d.data())));
        },
        (e) => {
          console.warn('watch', col, where, e);
          onError?.(e);
        },
      ));
    },
    watchDoc(col, id, cb, onError) {
      return track(onSnapshot(
        doc(db, col, id),
        (snap) => {
          heard(snap.metadata.fromCache);
          // Chưa có mạng: "không tồn tại" lúc này chỉ là chưa biết — chờ máy chủ trả lời
          if (!snap.exists() && snap.metadata.fromCache) return;
          cb(snap.exists() ? mapDoc(snap.id, snap.data()) : null);
        },
        (e) => {
          console.warn('watchDoc', col, id, e);
          if (onError) onError(e);
          else cb(null);
        },
      ));
    },
    // Đọc một tài liệu qua REST (HTTPS thường), không đi qua kênh dữ liệu trực tiếp — dùng khi kênh đó bị treo
    // lúc mở app. Quy tắc bảo mật áp dụng y như đọc bình thường.
    async fetchDoc(col, id) {
      const u = auth.currentUser;
      if (!u) return null;
      const token = await u.getIdToken();
      const base = useEmulators ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com';
      const url = `${base}/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/${col}/${encodeURIComponent(id)}`;
      const ctl = new AbortController();
      const t = window.setTimeout(() => ctl.abort(), 10000);
      try {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal, cache: 'no-store' });
        if (r.status === 404) return null;
        if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { code: r.status === 403 ? 'permission-denied' : 'unavailable' });
        const j = (await r.json()) as { fields?: Record<string, RestValue> };
        return { ...decodeFields(j.fields || {}), id } as never;
      } finally {
        clearTimeout(t);
      }
    },
    async get(col, id) {
      const snap = await getDoc(doc(db, col, id));
      return snap.exists() ? mapDoc(snap.id, snap.data()) : null;
    },
    async query(col, where) {
      const snap = await getDocs(buildQuery(col, where));
      return snap.docs.map((d) => mapDoc(d.id, d.data()));
    },
    async set(col, id, data, merge) {
      await confirmed(setDoc(doc(db, col, id), translateObj(clean({ ...data, id })), { merge: !!merge }));
    },
    async update(col, id, patch) {
      const p: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        p[k] = isFieldOp(v) ? translate(v) : v && typeof v === 'object' ? clean(v as Record<string, unknown>) : v;
      }
      await confirmed(updateDoc(doc(db, col, id), p as DocumentData));
    },
    async remove(col, id) {
      await confirmed(deleteDoc(doc(db, col, id)));
    },
    async batch(ops, key) {
      const prev = key ? sent.get(key) : undefined;
      if (prev) {
        if (prev.ok) return;
        return confirmed(prev.p);
      }
      const b = writeBatch(db);
      for (const op of ops) {
        const r = doc(db, op.col, op.id);
        if (op.type === 'set') b.set(r, translateObj(clean({ ...op.data, id: op.id })), { merge: !!op.merge });
        else if (op.type === 'update') {
          const p: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(op.data)) if (v !== undefined) p[k] = translate(v);
          b.update(r, p as DocumentData);
        } else b.delete(r);
      }
      const p = b.commit();
      if (key) {
        const e = { p, ok: false };
        sent.set(key, e);
        p.then(
          () => (e.ok = true),
          () => sent.delete(key),
        );
      }
      await confirmed(p);
    },
    newId() {
      return randomId(20);
    },
    async upload(path, blob, contentType, onProgress) {
      const r = ref(storage, path);
      const meta = { contentType, cacheControl: 'private, max-age=31536000' };
      const stalled = () => Object.assign(new Error('Mạng yếu, ảnh chưa tải lên được'), { code: 'timeout' });
      if (blob.size <= 2 * 1024 * 1024 && !onProgress) {
        // Một ảnh quá 75 giây chưa lên được (mạng treo): báo lỗi để người dùng thử lại, không quay mãi
        const up = uploadBytes(r, blob, meta);
        up.catch(() => {});
        if ((await withTimeout(up, 75_000)) === 'timeout') throw stalled();
        return getDownloadURL(r);
      }
      // Tệp lớn (video): tải từng phần, chỉ báo lỗi khi 60 giây liền không lên thêm được byte nào
      await new Promise<void>((resolve, reject) => {
        const task = uploadBytesResumable(r, blob, meta);
        let timer = 0;
        const arm = () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            task.cancel();
            reject(stalled());
          }, 60_000);
        };
        arm();
        task.on(
          'state_changed',
          (snap) => {
            arm();
            onProgress?.(snap.bytesTransferred, snap.totalBytes);
          },
          (e) => {
            window.clearTimeout(timer);
            reject(e);
          },
          () => {
            window.clearTimeout(timer);
            resolve();
          },
        );
      });
      return getDownloadURL(r);
    },
    async removeFile(path) {
      try {
        await deleteObject(ref(storage, path));
      } catch {
        /* đã xoá */
      }
    },
    async call<T>(name: string, data: Record<string, unknown> = {}): Promise<T> {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 70_000);
      let res: Response;
      try {
        res = await fetch(`${fnBase}/${name}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ data }),
          signal: ctrl.signal,
        });
      } catch (e) {
        const aborted = (e as { name?: string })?.name === 'AbortError';
        throw Object.assign(new Error(aborted ? 'deadline exceeded' : 'network unavailable'), { code: aborted ? 'functions/deadline-exceeded' : 'functions/unavailable' });
      } finally {
        clearTimeout(timer);
      }
      const body = (await res.json().catch(() => null)) as { result?: unknown; error?: { status?: string; message?: string; details?: unknown } } | null;
      if (!res.ok || body?.error || !body || !('result' in body)) {
        const err = body?.error || {};
        const status = String(err.status || (res.status >= 500 ? 'INTERNAL' : 'UNKNOWN')).toLowerCase().replace(/_/g, '-');
        throw Object.assign(new Error(err.message || `HTTP ${res.status}`), { code: `functions/${status}`, details: err.details });
      }
      return decodeCallable(body.result) as T;
    },
    pushStatus() {
      if (!('Notification' in window) || !('serviceWorker' in navigator)) return 'unsupported';
      return Notification.permission;
    },
    async enablePush(uid) {
      try {
        if (!('Notification' in window) || !('serviceWorker' in navigator)) return 'unsupported';
        // Xin quyền trước, ngay khi còn lượt chạm của người dùng (Safari bỏ qua lời xin nếu chờ quá lâu)
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm !== 'granted') return 'denied';
        if (!(await isSupported())) return 'unsupported';
        if (!vapidKey) return 'error';
        const reg = await navigator.serviceWorker.ready;
        const token = await withTimeout(getToken(getMessaging(app), { vapidKey, serviceWorkerRegistration: reg }), 20000);
        if (token === 'timeout') return 'error';
        if (!token) return 'error';
        await setDoc(
          doc(db, 'pushTokens', uid),
          { uid, tokens: arrayUnion(token), updatedAt: Date.now(), ua: navigator.userAgent.slice(0, 180) },
          { merge: true },
        );
        return 'granted';
      } catch (e) {
        console.warn('push', e);
        return 'error';
      }
    },
  };
  return backend;
}
