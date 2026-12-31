import { setUsageActor } from '../lib/usage';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type Where } from '../lib/backend';
import { addDays, now, syncServerTime, vnDate } from '../lib/time';
import { isPending, nextPendingAt } from '../lib/schedule';
import type { AppNotification, Area, AuthUser, InventoryArea, InventoryReport, InventorySession, Leave, Permissions, Post, Quiz, QuizResult, Report, Rollcall, RollcallProgress, Store, Task, UserProfile } from '../lib/types';

export interface Session {
  ready: boolean;
  auth: AuthUser | null;
  profile: UserProfile | null;
  profileLoaded: boolean;
  /** Hồ sơ đã được máy chủ xác nhận trong lần mở app này (không chỉ là bản lưu tạm trên máy) */
  profileFresh: boolean;
  isAdmin: boolean;
  storeCode: string | null; // kho đang xem
  setViewStore: (code: string | null) => void;
  store: Store | null;
  isManager: boolean;
  can: (p: keyof Permissions) => boolean;
}

const Ctx = createContext<Session | null>(null);

// Lưu tạm hồ sơ, quyền Admin và thông tin kho trên máy: mở app hiện giao diện ngay,
// dữ liệu thật từ máy chủ về sau sẽ tự cập nhật (thường dưới 1 giây).
interface SessionCache {
  profile: UserProfile | null;
  isAdmin: boolean;
  store: Store | null;
}
const cacheKey = (uid: string) => `nv-session-${uid}`;
function readCache(uid: string): SessionCache | null {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? (JSON.parse(raw) as SessionCache) : null;
  } catch {
    return null;
  }
}
function writeCache(uid: string, c: SessionCache) {
  try {
    localStorage.setItem(cacheKey(uid), JSON.stringify(c));
  } catch {
    /* bỏ qua */
  }
}
/** Đăng xuất: xoá hồ sơ lưu tạm và bản nháp có số tiền (Kiểm quỹ, Báo cáo khai thác), máy dùng chung không lộ số của người trước */
const PRIVATE_KEYS = ['nv-session-', 'nv-cash-draft-', 'nv-sales-draft-'];
function clearCaches() {
  try {
    Object.keys(localStorage)
      .filter((k) => PRIVATE_KEYS.some((p) => k.startsWith(p)))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    /* bỏ qua */
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileFresh, setProfileFresh] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [viewStore, setViewStore] = useState<string | null>(null);
  const [store, setStore] = useState<Store | null>(null);

  useEffect(() => {
    syncServerTime();
    const id = window.setInterval(syncServerTime, 10 * 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let had = false;
    return api().onAuth((u) => {
      const cached = u ? readCache(u.uid) : null;
      if (!u && had) clearCaches();
      had = !!u;
      setAuth(u);
      setAuthReady(true);
      setProfileFresh(false);
      setViewStore(null);
      if (cached?.profile) {
        setProfile(cached.profile);
        setIsAdmin(cached.isAdmin);
        setStore(cached.store);
        setProfileLoaded(true);
      } else {
        setProfileLoaded(false);
        setProfile(null);
      }
    });
  }, []);

  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!auth) {
      setIsAdmin(false);
      return;
    }
    let alive = true;
    api()
      .isAdmin(auth)
      .then((v) => alive && setIsAdmin(v));
    let timer = 0;
    let heard = false;
    let held = !!profile; // đang có hồ sơ (kể cả bản lưu tạm trên máy)
    let checkNo = 0;
    let checkTimer = 0;
    const apply = (p: UserProfile | null) => {
      held = !!p;
      setProfile(p);
      setProfileLoaded(true);
      setProfileFresh(true);
    };
    // Đang có hồ sơ mà kênh dữ liệu báo "không tồn tại": hỏi thẳng máy chủ rồi mới đưa về màn Đăng ký.
    // Vừa tạo hồ sơ xong, kênh có thể gửi mốc thời gian mới hơn lượt ghi nhưng chưa kèm hồ sơ (gặp trên Emulator);
    // thư viện Firestore khi đó tự coi là đã xoá, rồi bỏ qua bản thật đến sau vì "cũ hơn" nên không tự sửa lại.
    const confirmGone = () => {
      const no = ++checkNo;
      api()
        .fetchDoc!<UserProfile>('users', auth.uid)
        .then((p) => {
          if (alive && no === checkNo) apply(p ? { ...p, uid: p.uid || auth.uid } : null);
        })
        .catch((e) => {
          console.warn('confirm profile', e);
          // Chưa hỏi được: giữ hồ sơ đang có, 3 giây sau hỏi lại
          if (alive && no === checkNo) checkTimer = window.setTimeout(confirmGone, 3000);
        });
    };
    // Dự phòng: 5 giây kênh dữ liệu chưa trả hồ sơ (mạng giữ kết nối bị treo) thì đọc thẳng qua HTTPS,
    // để mở app / vừa được duyệt không phải chờ mãi. Kênh dữ liệu về sau vẫn tự cập nhật.
    const fallback = window.setTimeout(() => {
      if (heard || !api().fetchDoc) return;
      api()
        .fetchDoc!<UserProfile>('users', auth.uid)
        .then((p) => {
          if (!alive || heard) return;
          apply(p ? { ...p, uid: p.uid || auth.uid } : null);
        })
        .catch((e) => console.warn('fetch profile', e));
    }, 5000);
    const off = api().watchDoc<UserProfile>(
      'users',
      auth.uid,
      (p) => {
        heard = true;
        checkNo++; // có tin mới từ kênh: bỏ lượt hỏi đang chờ
        clearTimeout(checkTimer);
        if (!p && held && api().fetchDoc) confirmGone();
        else apply(p);
      },
      // Lỗi tạm thời (mất mạng, máy chủ bận): giữ nguyên hồ sơ đang có và thử lại sau 3 giây,
      // tránh đưa người dùng đã duyệt quay về màn hình đăng ký.
      () => {
        timer = window.setTimeout(() => alive && setRetry((n) => n + 1), 3000);
      },
    );
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(checkTimer);
      clearTimeout(fallback);
      off();
    };
  }, [auth, retry]);

  const active = profile?.status === 'active';
  const storeCode = (isAdmin && viewStore) || (active ? profile!.storeCode : null) || (isAdmin ? viewStore : null);

  useEffect(() => {
    if (!storeCode) {
      setStore(null);
      return;
    }
    // Giữ thông tin kho lưu tạm (nếu đúng kho) trong lúc chờ máy chủ
    setStore((cur) => (cur?.code === storeCode ? cur : null));
    let heard = false;
    let alive = true;
    // Dự phòng giống hồ sơ: 5 giây chưa có thông tin kho thì đọc qua HTTPS
    const fallback = window.setTimeout(() => {
      if (heard || !api().fetchDoc) return;
      api()
        .fetchDoc!<Store>('stores', storeCode)
        .then((x) => alive && !heard && x && setStore((cur) => cur || x))
        .catch((e) => console.warn('fetch store', e));
    }, 5000);
    const off = api().watchDoc<Store>('stores', storeCode, (x) => {
      heard = true;
      if (x) setStore(x);
    });
    return () => {
      alive = false;
      clearTimeout(fallback);
      off();
    };
  }, [storeCode]);

  // Ghi lại bản lưu tạm khi dữ liệu từ máy chủ thay đổi
  useEffect(() => {
    if (!auth || !profileLoaded) return;
    writeCache(auth.uid, { profile, isAdmin, store: store && profile && store.code === profile.storeCode ? store : null });
  }, [auth, profile, profileLoaded, isAdmin, store]);

  // Đếm số lần dùng theo người và kho đang làm việc (Thống kê nhân viên)
  useEffect(() => {
    setUsageActor(auth && active && profile?.storeCode ? { storeCode: profile.storeCode, uid: auth.uid } : null);
  }, [auth, active, profile?.storeCode]);

  const value = useMemo<Session>(() => {
    const viewingOther = isAdmin && !!viewStore && viewStore !== profile?.storeCode;
    // Nhân viên uỷ quyền (được cấp quyền "như quản lý") dùng app như quản lý
    const isManager = isAdmin || (!!profile && active && (profile.role === 'manager' || !!profile.permissions?.deputy));
    return {
      ready: authReady,
      auth,
      profile,
      profileLoaded,
      profileFresh,
      isAdmin,
      storeCode,
      setViewStore,
      store,
      isManager: isManager || viewingOther,
      can: (p) => isManager || viewingOther || (!!profile && active && !!profile.permissions?.[p]),
    };
  }, [auth, authReady, profile, profileLoaded, profileFresh, isAdmin, storeCode, viewStore, store, active]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}

/** Đăng ký theo dõi một truy vấn; tự huỷ khi đổi điều kiện. */
export function useWatch<T>(col: string, where: Where[] | null, deps: unknown[] = []): { data: T[]; loading: boolean } {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const key = JSON.stringify(where);
  useEffect(() => {
    if (!where) {
      setData([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    return api().watch<T>(
      col,
      where,
      (d) => {
        setData(d);
        setLoading(false);
      },
      () => setLoading(false),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col, key, ...deps]);
  return { data, loading };
}

export function useDoc<T>(col: string, id: string | null | undefined): { data: T | null; loading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!id) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    return api().watchDoc<T>(col, id, (d) => {
      setData(d);
      setLoading(false);
    });
  }, [col, id]);
  return { data, loading };
}

// ---------------- Dữ liệu dùng chung của kho ----------------
export interface StoreData {
  members: UserProfile[]; // tất cả hồ sơ thuộc kho (kể cả chờ duyệt)
  active: UserProfile[];
  pending: UserProfile[]; // chờ duyệt vào kho; Admin thấy thêm quản lý mới của mọi kho
  transfersIn: UserProfile[];
  areas: Area[];
  leaves: Leave[];
  tasks: Task[];
  reports: Report[]; // ~35 ngày gần nhất
  posts: Post[];
  rollcalls: Rollcall[];
  /** Tiến độ điểm danh của chính mình, theo id điểm danh */
  rcMine: Record<string, RollcallProgress>;
  inventoryAreas: InventoryArea[];
  inventorySessions: InventorySession[];
  inventoryReports: InventoryReport[];
  notifications: AppNotification[];
  /** Bài test CTKM: quản lý thấy cả kho, nhân viên thấy bài được giao */
  quizzes: Quiz[];
  /** Kết quả bài test: quản lý thấy các bài đang mở, nhân viên thấy của mình */
  quizResults: QuizResult[];
  loading: boolean;
  byUid: (uid?: string | null) => UserProfile | undefined;
  nameOf: (uid?: string | null) => string;
}

const DataCtx = createContext<StoreData | null>(null);

function mergeById<T extends { id: string }>(...lists: T[][]): T[] {
  const m = new Map<string, T>();
  lists.forEach((l) => l.forEach((x) => m.set(x.id, x)));
  return [...m.values()];
}

export function StoreDataProvider({ children }: { children: ReactNode }) {
  const s = useSession();
  const code = s.storeCode;
  const uid = s.auth?.uid;
  const reviewer = s.can('review');
  const approver = s.can('approve');
  const since = useMemo(() => now() - 45 * 86400000, []);
  const sinceDate = useMemo(() => addDays(vnDate(), -40), []);
  const notifSince = useMemo(() => now() - 14 * 86400000, []);

  const members = useWatch<UserProfile>('users', code ? [['storeCode', '==', code]] : null);
  const transfers = useWatch<UserProfile>('users', code && approver ? [['transferTo', '==', code]] : null);
  // Quản lý mới đăng ký thường thuộc kho khác: Admin thấy ngay trong mục Chờ duyệt, không phải vào Quản trị hệ thống
  const newManagers = useWatch<UserProfile>('users', s.isAdmin ? [['role', '==', 'manager'], ['status', '==', 'pending']] : null);
  const areas = useWatch<Area>('areas', code ? [['storeCode', '==', code]] : null);
  const leaves = useWatch<Leave>('leaves', code ? [['storeCode', '==', code], ['date', '>=', sinceDate]] : null);
  const allTasks = useWatch<Task>('tasks', code && s.isManager ? [['storeCode', '==', code], ['createdAt', '>=', since]] : null);
  const sharedTasks = useWatch<Task>('tasks', code && !s.isManager ? [['storeCode', '==', code], ['shared', '==', true], ['createdAt', '>=', since]] : null);
  const myTasks = useWatch<Task>('tasks', code && uid && !s.isManager ? [['storeCode', '==', code], ['assigneeUid', '==', uid], ['createdAt', '>=', since]] : null);
  const createdTasks = useWatch<Task>('tasks', code && uid && !s.isManager ? [['storeCode', '==', code], ['createdBy', '==', uid], ['createdAt', '>=', since]] : null);
  const allReports = useWatch<Report>('reports', code && reviewer ? [['storeCode', '==', code], ['date', '>=', sinceDate]] : null);
  const myReports = useWatch<Report>('reports', code && uid && !reviewer ? [['storeCode', '==', code], ['uid', '==', uid], ['date', '>=', sinceDate]] : null);
  const sharedReports = useWatch<Report>('reports', code && uid && !reviewer ? [['storeCode', '==', code], ['ownerUids', 'array-contains', uid], ['date', '>=', sinceDate]] : null);
  const posts = useWatch<Post>('posts', code ? [['storeCode', '==', code]] : null);
  const rollcalls = useWatch<Rollcall>('rollcalls', code ? [['storeCode', '==', code], ['createdAt', '>=', since - 15 * 86400000]] : null);
  const rcMine = useWatch<RollcallProgress>('rollcallProgress', code && uid ? [['storeCode', '==', code], ['uid', '==', uid], ['rcCreatedAt', '>=', since - 15 * 86400000]] : null, [uid]);
  const invAreas = useWatch<InventoryArea>('inventoryAreas', code ? [['storeCode', '==', code]] : null);
  const invSessions = useWatch<InventorySession>('inventorySessions', code ? [['storeCode', '==', code], ['createdAt', '>=', since - 45 * 86400000]] : null);
  const invReports = useWatch<InventoryReport>('inventoryReports', code ? [['storeCode', '==', code], ['updatedAt', '>=', since - 45 * 86400000]] : null);
  const notifications = useWatch<AppNotification>('notifications', uid ? [['uid', '==', uid], ['createdAt', '>=', notifSince]] : null, [uid]);
  const allQuizzes = useWatch<Quiz>('quizzes', code && s.isManager ? [['storeCode', '==', code]] : null);
  const myQuizzes = useWatch<Quiz>('quizzes', code && uid && !s.isManager ? [['storeCode', '==', code], ['assignees', 'array-contains', uid]] : null, [uid]);
  const openQuizIds = useMemo(
    () => allQuizzes.data.filter((q) => q.status === 'open').map((q) => q.id).sort().slice(0, 30),
    [allQuizzes.data],
  );
  const openKey = openQuizIds.join(',');
  const openResults = useWatch<QuizResult>('quizResults', code && s.isManager && openQuizIds.length ? [['storeCode', '==', code], ['quizId', 'in', openQuizIds]] : null, [openKey]);
  const myResults = useWatch<QuizResult>('quizResults', code && uid ? [['storeCode', '==', code], ['uid', '==', uid]] : null, [uid]);

  // Hẹn giờ gửi: đến đúng giờ thì tính lại danh sách (mục hẹn tự hiện cho người nhận, không chờ máy chủ báo)
  const [tick, setTick] = useState(0);
  const nextAt = useMemo(
    () =>
      nextPendingAt([
        ...rollcalls.data.map((x) => x.showAt),
        ...invSessions.data.map((x) => x.showAt),
        ...posts.data.map((x) => x.showAt),
        ...(s.isManager ? allQuizzes.data : myQuizzes.data).map((x) => (x.status === 'open' ? x.openAt : null)),
        ...(s.isManager ? allTasks.data : mergeById(sharedTasks.data, myTasks.data)).map((x) => x.showAt),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rollcalls.data, invSessions.data, posts.data, allQuizzes.data, myQuizzes.data, allTasks.data, sharedTasks.data, myTasks.data, s.isManager, tick],
  );
  useEffect(() => {
    if (!nextAt) return;
    // Hẹn xa thì chia nhỏ (tối đa 6 giờ một lần); mở lại app (iPhone ngủ, hẹn giờ bị trễ) thì xét lại ngay
    const id = window.setTimeout(() => setTick((x) => x + 1), Math.min(Math.max(nextAt - now() + 300, 1000), 6 * 3600000));
    const wake = () => document.visibilityState === 'visible' && nextAt <= now() && setTick((x) => x + 1);
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearTimeout(id);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [nextAt, tick]);

  const value = useMemo<StoreData>(() => {
    const list = members.data;
    const t = now();
    // Người nhận chưa thấy mục còn hẹn giờ gửi; người tạo (và người phụ trách điểm danh), quản lý vẫn thấy để theo dõi
    const seen = <T extends { showAt?: number | null; createdBy?: string }>(x: T, extra = false) => s.isManager || extra || x.createdBy === uid || !isPending(x.showAt, t);
    const map = new Map(list.map((m) => [m.uid, m]));
    transfers.data.forEach((m) => map.set(m.uid, m));
    const mgrWaiting = newManagers.data.filter((m) => !map.has(m.uid));
    mgrWaiting.forEach((m) => map.set(m.uid, m));
    const tasks = s.isManager ? allTasks.data : mergeById(sharedTasks.data, myTasks.data, createdTasks.data);
    return {
      members: list,
      active: list.filter((m) => m.status === 'active').sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi')),
      pending: [...mgrWaiting, ...list.filter((m) => m.status === 'pending')],
      transfersIn: transfers.data.filter((m) => m.transferTo === code),
      areas: areas.data.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
      leaves: leaves.data,
      tasks,
      reports: reviewer ? allReports.data : mergeById(myReports.data, sharedReports.data),
      posts: posts.data.filter((p) => seen(p)),
      rollcalls: rollcalls.data.filter((r) => seen(r, !!uid && !!r.owners?.includes(uid))),
      rcMine: Object.fromEntries(rcMine.data.map((p) => [p.rollcallId, p])),
      inventoryAreas: [...invAreas.data].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
      inventorySessions: invSessions.data.filter((x) => seen(x)).sort((a, b) => b.createdAt - a.createdAt),
      inventoryReports: invReports.data,
      notifications: notifications.data.sort((a, b) => b.createdAt - a.createdAt),
      quizzes: [...(s.isManager ? allQuizzes.data : myQuizzes.data.filter((q) => q.status !== 'draft' && !isPending(q.openAt, t)))].sort((a, b) => (b.publishedAt || b.createdAt) - (a.publishedAt || a.createdAt)),
      quizResults: s.isManager ? mergeById(openResults.data, myResults.data) : myResults.data,
      // Đang tải lần đầu: hiện khung chờ thay cho "không có dữ liệu"
      loading:
        members.loading ||
        areas.loading ||
        (s.isManager ? allTasks.loading : sharedTasks.loading || myTasks.loading) ||
        (reviewer ? allReports.loading : myReports.loading) ||
        posts.loading ||
        rollcalls.loading,
      byUid: (id) => (id ? map.get(id) : undefined),
      nameOf: (id) => (id ? map.get(id)?.fullName || 'Không rõ' : ''),
    };
  }, [members, transfers, newManagers, areas, leaves, allTasks, sharedTasks, myTasks, createdTasks, allReports, myReports, sharedReports, posts, rollcalls, rcMine, invAreas, invSessions, invReports, notifications, allQuizzes, myQuizzes, openResults, myResults, s.isManager, reviewer, code, uid, tick]);

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useStoreData(): StoreData {
  const d = useContext(DataCtx);
  if (!d) throw new Error('StoreDataProvider missing');
  return d;
}
