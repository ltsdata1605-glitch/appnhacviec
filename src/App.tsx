import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, initBackend, type Backend } from './lib/backend';
import { SessionProvider, StoreDataProvider, useSession, useStoreData } from './state/session';
import { UIProvider } from './ui/Overlay';
import { Stack, type StackHandle } from './ui/Nav';
import { Icon, type IconName } from './ui/Icon';
import { Launch } from './ui/Launch';
import { InstallGate, needsInstall } from './ui/InstallGate';
import { capturePendingOpen, openedForLineLink, quickOpen, takePendingOpen } from './lib/deepLink';
import { PushRequired } from './screens/shared';
import { LoginScreen } from './screens/auth/Login';
import { OnboardingScreen, StatusScreen } from './screens/auth/Onboarding';
import { TodayScreen } from './screens/home/Today';
import { OverviewScreen } from './screens/home/Overview';
import { TaskListScreen } from './screens/tasks/TaskList';
import { TaskDetailScreen } from './screens/tasks/TaskDetail';
import { ReportsScreen } from './screens/reports/ReportsHome';
import { ReportDetailScreen } from './screens/reports/ReportDetail';
import { LibraryScreen } from './screens/library/Library';
import { PostDetailScreen } from './screens/library/PostDetail';
import { CashDetailScreen } from './screens/cash/CashHistory';
import { RollcallDetailScreen } from './screens/rollcall/Rollcall';
import { SalesDetailScreen, SalesScreen } from './screens/sales/Sales';
import { MoreScreen } from './screens/people/More';
import { PersonDetailScreen } from './screens/people/PersonDetail';
import { AreasScreen } from './screens/people/Areas';
import { InventoryHomeScreen, InventorySessionScreen } from './screens/inventory/InventoryHome';
import { InventoryReportDetailScreen } from './screens/inventory/InventoryReportDetail';
import { InventoryAreasScreen } from './screens/inventory/InventoryAreas';
import { isOpen, forMe } from './lib/tasks';
import { vnDate } from './lib/time';
import { myPendingRollcalls } from './lib/rollcall';
import { LinkCtx, setLinkHandler, useInventoryBadge, useReportsBadge } from './screens/shared';
import { NotificationCenter } from './screens/notify/Notifications';
import { QuizHomeScreen, quizScreenFor } from './screens/quiz/QuizHome';
import { quizzesToDo } from './lib/quiz';
import { isPending } from './lib/schedule';
import { CelebrationLayer } from './ui/Celebration';
import { ProfileNudge } from './screens/profile/ProfileNudge';
import { LineBotScreen, LineRequestScreen } from './screens/linebot/LineBot';
import { LineLinkScreen } from './screens/linebot/LineLink';
import { DraftScreen, InboxScreen } from './screens/linebot/Inbox';
import { CouponsScreen } from './screens/linebot/LineBotPmh';
import { PmhWebScreen } from './screens/linebot/PmhWeb';
import { ShiftsScreen } from './screens/shifts/Shifts';

type TabKey = 'home' | 'tasks' | 'sales' | 'library' | 'people';

// Link mở thẳng (?open=…) được ghi nhớ ngay khi tải trang, giữ qua bước đăng nhập Google
capturePendingOpen();

export function App() {
  // iPhone, iPad mở bằng trình duyệt: bắt buộc thêm vào Màn hình chính trước, kể cả trước khi đăng nhập.
  // Ngoại lệ: link điểm danh, link liên kết LINE mở bằng Safari thì vào thẳng để làm nhanh.
  if (needsInstall() && !quickOpen()) return <InstallGate />;
  return <AppMain />;
}

function AppMain() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    initBackend()
      .then(setBackend)
      .catch((e) => setErr(String(e?.message || e)));
  }, []);
  if (err)
    return (
      <div className="splash">
        <div className="center pad">
          <div className="t-title3">Không khởi động được</div>
          <div className="t-sub c2 mt8">{err}</div>
        </div>
      </div>
    );
  if (!backend) return <Launch done={false} />;
  return (
    <SessionProvider>
      <UIProvider>
        <Gate />
      </UIProvider>
    </SessionProvider>
  );
}

/** Màn khởi động phủ lên trên; nội dung app dựng sẵn bên dưới rồi hiện ra khi đã sẵn sàng */
function Gate() {
  const s = useSession();
  const booting = !s.ready || (!!s.auth && !s.profileLoaded);
  // Ghi rõ đang chờ bước nào khi mạng chậm (giúp biết treo ở đâu)
  const stage = !s.ready ? 'đang xác nhận đăng nhập…' : 'đang tải hồ sơ…';
  return (
    <>
      {!booting && <GateContent />}
      <Launch done={!booting} stage={stage} onSignOut={s.auth ? () => void api().signOut() : undefined} />
    </>
  );
}

function GateContent() {
  const s = useSession();
  const [lineLink, setLineLink] = useState(openedForLineLink);
  const linked = useCallback(() => void takePendingOpen(), []);
  if (!s.auth) return <LoginScreen />;
  const adminView = s.isAdmin && !!s.storeCode;
  if (!s.profile && !adminView) return <OnboardingScreen />;
  if (s.profile && s.profile.status !== 'active' && !adminView) return <StatusScreen />;
  if (!s.storeCode) return <StatusScreen />;
  // Bấm "Liên kết ngay" trong LINE: màn liên kết đứng riêng, xong mới vào app
  if (lineLink)
    return (
      <LineLinkScreen
        onLinked={linked}
        onDone={() => {
          takePendingOpen();
          setLineLink(false);
        }}
      />
    );
  return (
    <StoreDataProvider>
      {/* Sheet và hộp thoại cần truy cập dữ liệu kho nên đặt bên trong StoreDataProvider */}
      <UIProvider>
        <Main />
      </UIProvider>
    </StoreDataProvider>
  );
}

function Main() {
  const s = useSession();
  const d = useStoreData();
  const manager = s.isManager;
  const approver = s.can('approve');
  const [tab, setTab] = useState<TabKey>('home');
  const [depths, setDepths] = useState<Record<string, number>>({});
  // Hiệu ứng vào app lần đầu (nội dung nổi lên, thanh tab trượt lên)
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setEntering(false), 1100);
    return () => clearTimeout(t);
  }, []);
  const stacks = useRef<Partial<Record<TabKey, StackHandle | null>>>({});
  // Đổi kho đang xem (Admin) hoặc đổi vai trò: các ngăn điều hướng được tạo lại từ đầu
  useEffect(() => {
    setDepths({});
    setTab('home');
  }, [s.storeCode, manager]);
  const today = new Date().getDate();

  const tabs: { key: TabKey; label: string; icon: IconName }[] = manager
    ? [
        { key: 'home', label: 'Tổng quan', icon: 'gauge' },
        { key: 'tasks', label: 'Công việc', icon: 'checklist' },
        { key: 'sales', label: 'Báo cáo', icon: 'chart' },
        { key: 'library', label: 'Thư viện', icon: 'books' },
        { key: 'people', label: 'Thêm', icon: 'ellipsis' },
      ]
    : s.profile?.role === 'pg'
      ? // Nhóm PG chỉ cần trang Hôm nay (báo cáo 8NTTT, điểm danh, in phiếu, việc được giao)
        [{ key: 'home', label: 'Hôm nay', icon: 'today' }]
      : [
          { key: 'home', label: 'Hôm nay', icon: 'today' },
          { key: 'tasks', label: 'Công việc', icon: 'checklist' },
          { key: 'sales', label: 'Báo cáo', icon: 'chart' },
          { key: 'library', label: 'Thư viện', icon: 'books' },
        ];
  const tabKeys = useMemo(() => tabs.map((t) => t.key), [tabs.map((t) => t.key).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Số đếm trên tab
  const me = s.profile;
  // Báo cáo 8NTTT, Thay giá & Kiểm kê (nút nhanh ở trang chủ)
  const reportsBadge = useReportsBadge('8nttt');
  const priceBadge = useReportsBadge('price');
  const invBadge = useInventoryBadge();
  const quizBadge = me ? quizzesToDo(d.quizzes, d.quizResults, me.uid).length : 0;
  // Dữ liệu mới nhất cho link mở từ thông báo (không tạo lại hàm mở link mỗi lần dữ liệu đổi)
  const dataRef = useRef(d);
  dataRef.current = d;
  const uidRef = useRef('');
  uidRef.current = me?.uid || s.auth?.uid || '';
  const badges = useMemo(() => {
    const b: Partial<Record<TabKey, number>> = {};
    if (!me) return b;
    const mine = d.tasks.filter((t) => forMe(t, me, d.active) && isOpen(t, me.uid) && (!t.dueAt || vnDate(t.dueAt) <= vnDate()));
    b.tasks = mine.length + (manager ? d.tasks.filter((t) => t.status === 'pending_review').length : 0);
    b.library = d.posts.filter((p) => p.requireAck && !isPending(p.showAt) && (!p.acks?.[me.uid] || p.acks[me.uid].v < p.version)).length;
    // Trang chủ: điểm danh chưa làm + báo cáo 8NTTT, Thay giá & Kiểm kê cần làm
    b.home = myPendingRollcalls(d.rollcalls, me, d.rcMine).length + reportsBadge + priceBadge + invBadge + quizBadge || undefined;
    if (manager) b.people = d.pending.length + d.transfersIn.length + d.leaves.filter((l) => l.status === 'pending').length;
    return b;
  }, [d, me, manager, reportsBadge, priceBadge, invBadge, quizBadge]);

  // Số trên icon app (iOS 16.4+ khi đã thêm vào MH chính)
  useEffect(() => {
    const n = (badges.tasks || 0) + (manager ? 0 : reportsBadge + priceBadge + invBadge + quizBadge);
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (nav.setAppBadge) (n ? nav.setAppBadge(n) : nav.clearAppBadge?.())?.catch(() => {});
  }, [badges, manager, reportsBadge, priceBadge, invBadge, quizBadge]);

  const openLink = useCallback(
    (link: string) => {
      const [kind, id] = link.split(':');
      const go = (want: TabKey, node?: ReactNode) => {
        // Tab không có (ví dụ nhóm PG chỉ có Hôm nay): mở nội dung ngay trên trang chủ
        const k: TabKey = tabKeys.includes(want) ? want : 'home';
        setTab(k);
        const st = stacks.current[k];
        if (st && node) {
          st.popToRoot();
          setTimeout(() => st.push(node), 30);
        }
      };
      if (kind === 'task' && id) go('tasks', <TaskDetailScreen id={id} />);
      else if (kind === 'report' && id) go('home', <ReportDetailScreen id={id} />);
      else if (kind === 'post' && id) go('library', <PostDetailScreen id={id} />);
      else if (kind === 'cash' && id) go('home', <CashDetailScreen id={id} />);
      else if (kind === 'rollcall' && id) go('home', <RollcallDetailScreen id={id} />);
      else if (kind === 'sales' && id) go('sales', <SalesDetailScreen id={id} />);
      else if (kind === 'user' && id && approver) go('people', <PersonDetailScreen uid={id} />);
      else if (kind === 'areas' && manager) go('home', <AreasScreen kind="8nttt" />);
      else if (kind === 'price-areas' && manager) go('home', <AreasScreen kind="price" />);
      else if (kind === 'people' && manager) go('people');
      else if (kind === 'tasks' || kind === 'home') {
        // 'home' = thông báo "Hôm nay của bạn" cũ → mở việc của tôi
        go('tasks');
        const seg = id || 'mine';
        setTimeout(() => window.dispatchEvent(new CustomEvent('tasks:seg', { detail: seg })), 60);
      }
      else if (kind === 'reports') go('home', <ReportsScreen kind="8nttt" />);
      else if (kind === 'price-reports') go('home', <ReportsScreen kind="price" />);
      else if (kind === 'inventory-report' && id) go('home', <InventoryReportDetailScreen id={id} />);
      else if (kind === 'inventory-session' && id) go('home', <InventorySessionScreen id={id} />);
      else if (kind === 'inventory-areas' && manager) go('home', <InventoryAreasScreen />);
      else if (kind === 'inventory') go('home', <InventoryHomeScreen />);
      else if (kind === 'sales') go('sales');
      else if (kind === 'quiz' && id) go('home', quizScreenFor(dataRef.current?.quizzes.find((q) => q.id === id), id, manager, uidRef.current));
      else if (kind === 'quizzes') go('home', <QuizHomeScreen />);
      else if (kind === 'linereq' && id) go('tasks', <LineRequestScreen id={id} />);
      else if (kind === 'linebot' && manager) go('tasks', id === 'coupons' ? <CouponsScreen /> : id === 'pmhweb' ? <PmhWebScreen /> : <LineBotScreen />);
      else if (kind === 'shifts') go('home', <ShiftsScreen weekStart={id || undefined} />);
      else if (kind === 'lineinbox' && manager) go('tasks', <InboxScreen />);
      else if (kind === 'linedraft' && id && manager) go('tasks', <DraftScreen id={id} />);
      else go('home');
    },
    [manager, approver, tabKeys],
  );

  // Khung nổi (danh sách thông báo…) nằm ngoài bộ điều hướng: đăng ký để bấm vào vẫn mở đúng nội dung
  useEffect(() => {
    setLinkHandler(openLink);
    return () => setLinkHandler(null);
  }, [openLink]);

  // Mở từ thông báo đẩy hoặc từ link gửi qua Zalo (?open=rollcall:…)
  useEffect(() => {
    const link = takePendingOpen();
    if (link) setTimeout(() => openLink(link), 300);
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'open' && e.data.link) openLink(e.data.link);
    };
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg);
  }, [openLink]);

  const roots: Record<TabKey, ReactNode> = {
    home: manager ? <OverviewScreen goTab={(k) => setTab(k as TabKey)} /> : <TodayScreen goTab={(k) => setTab(k as TabKey)} />,
    tasks: <TaskListScreen />,
    sales: <SalesScreen />,
    library: <LibraryScreen />,
    people: <MoreScreen />,
  };

  const hideTabBar = (depths[tab] || 0) > 0 || tabs.length < 2;

  return (
    <LinkCtx.Provider value={openLink}>
      <NotificationCenter />
      <CelebrationLayer />
      <ProfileNudge />
      <PushRequired />
      <div className={`app${entering ? ' entering' : ''}`}>
        <div className="app-frame">
          {tabs.map((t) => (
            <Stack
              key={`${t.key}-${manager ? 'm' : 's'}-${s.storeCode}`}
              ref={(h) => {
                stacks.current[t.key] = h;
              }}
              root={roots[t.key]}
              hidden={tab !== t.key}
              onDepth={(n) => setDepths((x) => ({ ...x, [t.key]: n }))}
            />
          ))}
          <nav className={`tabbar${hideTabBar ? ' hidden' : ''}`} aria-label="Thanh chính" style={{ ['--tabs' as string]: tabs.length }}>
            {/* Viên kính trượt theo tab đang chọn */}
            <span className="tab-glow" aria-hidden="true" style={{ transform: `translateX(${Math.max(0, tabs.findIndex((t) => t.key === tab)) * 100}%)` }} />
            {tabs.map((t) => (
              <button
                key={t.key}
                className={`tab${tab === t.key ? ' on' : ''}${t.icon === 'ellipsis' ? ' dots' : ''}`}
                onClick={() => {
                  if (tab === t.key) stacks.current[t.key]?.popToRoot();
                  setTab(t.key);
                }}
                aria-current={tab === t.key ? 'page' : undefined}
              >
                <Icon name={t.icon} size={25} stroke={tab === t.key ? 2.1 : 1.75} day={today} />
                <span>{t.label}</span>
                {!!badges[t.key] && <span className="badge">{badges[t.key]! > 99 ? '99+' : badges[t.key]}</span>}
              </button>
            ))}
          </nav>
        </div>
      </div>
    </LinkCtx.Provider>
  );
}
