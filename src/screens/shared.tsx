// Thành phần dùng chung giữa các màn hình.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSession, useStoreData } from '../state/session';
import { useUI, SheetHead } from '../ui/Overlay';
import { Avatar, Check, Empty, Group, Pill, SearchBar, Section, Switch, Cell } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { AppIcon } from '../ui/AppIcon';
import { matches } from '../lib/text';
import { ROLE_LABEL, APP_NAME } from '../lib/constants';
import { TASK_STATE_META, taskState, targetLabel, myDone, isActor, isScheduled, labelOf } from '../lib/tasks';
import { dueLabel } from '../lib/time';
import { api } from '../lib/backend';
import { leftFor, todayBoard } from '../lib/reports';
import { isInventoryPending, isInventoryToReview, sessionBoard } from '../lib/inventory';
import { actorOf, completeTask, reopenTask } from '../lib/actions';
import type { ReportKind, Task, UserProfile } from '../lib/types';
import { isPending } from '../lib/schedule';
import { SendBadge } from '../ui/Schedule';
import { useNav } from '../ui/Nav';
import { ScanHomeScreen } from './scan/ScanScreens';

// Mở một mục trong app theo link ("task:…", "user:…"). Danh sách thông báo và các khung nổi khác được vẽ
// bên ngoài bộ điều hướng của app, nên mặc định gọi qua bộ điều hướng đã đăng ký (không im lặng bỏ qua).
let linkHandler: ((link: string) => void) | null = null;
export function setLinkHandler(fn: ((link: string) => void) | null) {
  linkHandler = fn;
}
export const LinkCtx = createContext<(link: string) => void>((link) => linkHandler?.(link));
export const useOpenLink = () => useContext(LinkCtx);

export function useActor() {
  const s = useSession();
  return actorOf(s.profile, s.auth);
}

/** Số trên nút Báo cáo (8NTTT hoặc Thay giá): khu vực của tôi chưa chụp hoặc phải chụp lại; quản lý cộng thêm báo cáo chờ chấm */
export function useReportsBadge(kind: ReportKind = '8nttt'): number {
  const s = useSession();
  const d = useStoreData();
  const me = s.profile;
  return useMemo(() => {
    if (!me || !s.store) return 0;
    const board = todayBoard(d.areas, d.reports, s.store, d.leaves, kind);
    const mine = board.filter((x) => leftFor(x, me.uid)).length;
    return s.isManager ? board.filter((x) => x.report && !x.report.review && x.report.uid !== me.uid).length + mine : mine;
  }, [d.areas, d.reports, d.leaves, s.store, s.isManager, me, kind]);
}

/** Số trên nút Kiểm kê: khu vực kiểm kê đang mở của tôi chưa hoàn tất; quản lý cộng thêm báo cáo chờ duyệt */
export function useInventoryBadge(): number {
  const s = useSession();
  const d = useStoreData();
  const me = s.profile;
  return useMemo(() => {
    if (!me) return 0;
    let mine = 0;
    let toReview = 0;
    for (const ses of d.inventorySessions) {
      if (ses.status !== 'open' || isPending(ses.showAt)) continue;
      for (const row of sessionBoard(ses, d.inventoryReports)) {
        if (row.area.ownerUids.includes(me.uid) && isInventoryPending(row.report)) mine++;
        if (s.can('review') && isInventoryToReview(row.report)) toReview++;
      }
    }
    return s.isManager ? mine + toReview : mine;
  }, [d.inventorySessions, d.inventoryReports, s, me]);
}

export function isStandalone(): boolean {
  return (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}
export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function roleLine(u: UserProfile): string {
  const parts = [u.role === 'pg' ? `PG ${u.brand || ''}`.trim() : u.position || ROLE_LABEL[u.role]];
  return parts.join(' · ');
}

// ---------- Nút ảnh đại diện + chuông trên thanh điều hướng ----------
export function NavActions() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const nav = useNav();
  const unread = d.notifications.filter((n) => !n.read).length;
  return (
    <>
      <button
        className="glass-btn icon"
        aria-label="Thông báo"
        onClick={async () => {
          const { NotificationsSheet } = await import('./notify/Notifications');
          ui.sheet((close) => <NotificationsSheet close={close} />);
        }}
      >
        <Icon name="bell" size={21} />
        {unread > 0 && <span className="badge-dot" />}
      </button>
      <button
        className="avatar-btn"
        aria-label="Tài khoản"
        onClick={async () => {
          const { ProfileSheet } = await import('./profile/Profile');
          ui.sheet((close) => <ProfileSheet close={close} onScan={() => nav.push(<ScanHomeScreen />)} />);
        }}
      >
        <Avatar name={s.profile?.fullName || s.auth?.displayName || '?'} src={s.profile?.photoURL || s.auth?.photoURL} size={38} />
      </button>
    </>
  );
}

// ---------- Chọn người ----------
export function PersonPicker({
  title,
  people,
  selected,
  multi,
  onDone,
  close,
  allowNone,
}: {
  title: string;
  people: UserProfile[];
  selected: string[];
  multi?: boolean;
  onDone: (uids: string[]) => void;
  close: () => void;
  allowNone?: boolean;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>(selected);
  const list = people.filter((p) => matches(`${p.fullName} ${ROLE_LABEL[p.role]} ${p.brand || ''} ${p.userCode || ''}`, q));
  const groups = useMemo(() => {
    const m = new Map<string, UserProfile[]>();
    list.forEach((p) => {
      const k = ROLE_LABEL[p.role];
      m.set(k, [...(m.get(k) || []), p]);
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [list]);
  const toggle = (uid: string) => {
    if (!multi) {
      onDone([uid]);
      close();
      return;
    }
    setSel((s) => (s.includes(uid) ? s.filter((x) => x !== uid) : [...s, uid]));
  };
  // Chọn / bỏ chọn cả nhóm một lần (Quản lý, Nhân viên AIO, PG hoặc tất cả)
  const allGroups = useMemo(() => {
    const m = new Map<string, string[]>();
    people.forEach((p) => m.set(ROLE_LABEL[p.role], [...(m.get(ROLE_LABEL[p.role]) || []), p.uid]));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [people]);
  const allIn = (uids: string[]) => uids.length > 0 && uids.every((u) => sel.includes(u));
  const toggleMany = (uids: string[]) =>
    setSel((s) => (uids.every((u) => s.includes(u)) ? s.filter((x) => !uids.includes(x)) : [...new Set([...s, ...uids])]));
  return (
    <>
      <SheetHead
        title={title}
        onCancel={close}
        onDone={
          multi
            ? () => {
                onDone(sel);
                close();
              }
            : undefined
        }
        doneDisabled={multi && !sel.length && !allowNone}
      />
      <div className="sheet-body">
        <div style={{ padding: '4px 16px 0' }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm theo tên, nhóm, hãng" />
        </div>
        {multi && people.length > 1 && (
          <div className="pick-groups" role="group" aria-label="Chọn cả nhóm">
            <button className={`chip${allIn(people.map((p) => p.uid)) ? ' on' : ''}`} onClick={() => toggleMany(people.map((p) => p.uid))}>
              Tất cả ({people.length})
            </button>
            {allGroups.length > 1 &&
              allGroups.map(([g, uids]) => (
                <button key={g} className={`chip${allIn(uids) ? ' on' : ''}`} onClick={() => toggleMany(uids)}>
                  {g} ({uids.length})
                </button>
              ))}
            {sel.length > 0 && <span className="pick-count">Đã chọn {sel.length}</span>}
          </div>
        )}
        {allowNone && !multi && (
          <Section>
            <Group>
              <Cell
                title="Không chọn"
                trailing={!selected.length ? <Icon name="check" size={20} className="tint" stroke={2.4} /> : undefined}
                onClick={() => {
                  onDone([]);
                  close();
                }}
              />
            </Group>
          </Section>
        )}
        {groups.map(([g, ps]) => (
          <Section
            key={g}
            title={g}
            small
            action={multi ? (allIn(ps.map((p) => p.uid)) ? 'Bỏ chọn nhóm' : 'Chọn cả nhóm') : undefined}
            onAction={multi ? () => toggleMany(ps.map((p) => p.uid)) : undefined}
          >
            <Group>
              {ps.map((p) => (
                <Cell
                  key={p.uid}
                  leading={<Avatar name={p.fullName} src={p.photoURL} size={38} />}
                  sepInset={66}
                  title={p.fullName}
                  sub={roleLine(p)}
                  trailing={
                    multi ? (
                      <Check on={sel.includes(p.uid)} />
                    ) : selected.includes(p.uid) ? (
                      <Icon name="check" size={20} className="tint" stroke={2.4} />
                    ) : undefined
                  }
                  onClick={() => toggle(p.uid)}
                />
              ))}
            </Group>
          </Section>
        ))}
        {!list.length && <Empty icon="search" title="Không tìm thấy" />}
      </div>
    </>
  );
}

// ---------- Hàng công việc ----------
export function TaskRow({ task, onOpen, showTarget = true }: { task: Task; onOpen: () => void; showTarget?: boolean }) {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const me = s.profile;
  const st = taskState(task);
  const meta = TASK_STATE_META[st];
  const canAct = !!me && isActor(task, me);
  const done = me ? myDone(task, me.uid) : task.status === 'done';
  const eachCount = task.completionMode === 'each' && task.scope !== 'personal' ? Object.keys(task.completions || {}).length : null;
  const checklistDone = task.checklist.filter((c) => c.done).length;

  const toggle = async () => {
    if (!canAct) {
      onOpen();
      return;
    }
    if (done) {
      if (task.status === 'pending_review' || task.status === 'done' || task.completionMode === 'each') {
        const ok = await ui.confirm('Mở lại công việc?', 'Việc sẽ trở về trạng thái cần làm.', 'Mở lại');
        if (ok) await reopenTask(task, actor);
      }
      return;
    }
    if (task.requirePhoto) {
      onOpen();
      return;
    }
    await completeTask(task, actor);
    ui.toast({ text: task.requireApproval ? 'Đã gửi quản lý duyệt' : 'Đã hoàn tất', icon: 'check', color: 'green' });
  };

  return (
    <div className="cell tappable" style={{ ['--sep-inset' as string]: '56px', alignItems: 'flex-start', paddingTop: 12, paddingBottom: 12 }} onClick={onOpen} role="button" tabIndex={0}>
      <div style={{ paddingTop: 1 }}>
        <Check on={done} onClick={toggle} ring={st === 'overdue' ? 'red' : undefined} color={done ? 'green' : undefined} label="Hoàn tất" />
      </div>
      <div className="cell-body">
        <div className="row gap6">
          {task.priority === 'urgent' && <Icon name="bolt" size={16} className="c-red" stroke={2.2} />}
          {task.priority === 'high' && <span className="c-orange bold" style={{ fontSize: 15 }}>!!</span>}
          <div className={`cell-title${done ? ' c2' : ''}`} style={{ textDecoration: done && task.completionMode !== 'each' ? 'line-through' : undefined, textDecorationColor: 'var(--label-3)' }}>
            {task.title}
          </div>
        </div>
        <div className="row gap6 wrap" style={{ marginTop: 4 }}>
          {isScheduled(task) && <SendBadge at={task.showAt} />}
          {labelOf(task) && <span className="task-label">{labelOf(task)}</span>}
          {task.dueAt && (
            <span className={`t-foot ${st === 'overdue' ? 'c-red semibold' : st === 'soon' ? 'c-orange semibold' : 'c2'}`}>
              {st === 'overdue' ? `Quá hạn · ${dueLabel(task.dueAt)}` : dueLabel(task.dueAt)}
            </span>
          )}
          {showTarget && <span className="t-foot c2">{task.dueAt ? '· ' : ''}{targetLabel(task)}</span>}
          {task.handover && <span className="t-foot c2">· từ {task.handover.fromName}</span>}
          {task.checklist.length > 0 && (
            <span className="t-foot c2">
              · {checklistDone}/{task.checklist.length}
            </span>
          )}
          {eachCount !== null && <span className="t-foot c2">· {eachCount} đã xác nhận</span>}
          {(task.brief?.length || 0) > 0 && <Icon name="photo" size={14} className="c3" />}
          {task.requirePhoto && <Icon name="camera" size={14} className="c3" />}
          {task.activity.some((a) => a.type === 'comment') && <Icon name="message" size={14} className="c3" />}
        </div>
      </div>
      {task.kind === 'handover' && st !== 'review' && st !== 'returned' && (
        <Pill sm color="orange" icon="handover">
          Bàn giao
        </Pill>
      )}
      {(st === 'review' || st === 'returned') && <Pill sm color={meta.color}>{meta.label}</Pill>}
    </div>
  );
}

// ---------- Hướng dẫn cài lên màn hình chính ----------
export function InstallGuide({ close }: { close: () => void }) {
  return (
    <>
      <SheetHead title="Cài app lên iPhone" onCancel={close} />
      <div className="sheet-body">
        <div className="center" style={{ padding: '8px 24px 4px' }}>
          <div style={{ display: 'inline-block' }}>
            <AppIcon size={76} />
          </div>
          <div className="t-title2 mt16">{APP_NAME}</div>
          <div className="t-sub c2 mt8">Thêm vào Màn hình chính để mở như app thật, nhận thông báo nhắc việc và số đỏ trên biểu tượng.</div>
        </div>
        <Section>
          <Group>
            <Cell icon="share" iconColor="blue" title="Bước 1" sub={<>Mở bằng Safari, chạm nút <b>Chia sẻ</b> ở thanh dưới.</>} />
            <Cell icon="plusSquare" iconColor="gray" title="Bước 2" sub={<>Kéo xuống, chọn <b>Thêm vào MH chính</b>.</>} />
            <Cell icon="check" iconColor="green" title="Bước 3" sub={<>Bật <b>Mở dưới dạng ứng dụng web</b> rồi chạm <b>Thêm</b>.</>} />
            <Cell icon="bell" iconColor="red" title="Bước 4" sub={<>Mở app từ Màn hình chính, vào <b>Tài khoản › Thông báo</b> để bật nhắc việc.</>} />
          </Group>
        </Section>
      </div>
    </>
  );
}

export function InstallBanner() {
  const ui = useUI();
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('nv-install-dismissed') === '1';
    } catch {
      return false;
    }
  });
  if (hidden || isStandalone() || !isIOS()) return null;
  return (
    <Section>
      <div className="notice">
        <span className="notice-icon bg-blue">
          <Icon name="plusSquare" size={19} stroke={2} />
        </span>
        <div className="grow">
          <div className="t-headline">Cài app lên Màn hình chính</div>
          <div className="t-sub c2" style={{ marginTop: 2 }}>
            Để nhận thông báo nhắc việc trên iPhone.
          </div>
          <div className="row gap8 mt12">
            <button className="btn sm" onClick={() => ui.sheet((c) => <InstallGuide close={c} />)}>
              Xem cách cài
            </button>
            <button
              className="btn sm gray"
              onClick={() => {
                setHidden(true);
                try {
                  localStorage.setItem('nv-install-dismissed', '1');
                } catch {
                  /* bỏ qua */
                }
              }}
            >
              Để sau
            </button>
          </div>
        </div>
      </div>
    </Section>
  );
}

/** Rời app quá lâu rồi quay lại thì coi như mở lại app */
const PUSH_AWAY_MS = 60_000;

/** Cách bật lại thông báo đã bị chặn, theo loại máy */
export function pushSettingsSteps(): string[] {
  if (isIOS()) return ['Mở app Cài đặt của iPhone', 'Chọn Thông báo › Nhắc việc', 'Bật Cho phép thông báo, rồi quay lại app'];
  // Máy Mac: app ghim trên Dock không có thanh địa chỉ, nên hướng dẫn qua Cài đặt hệ thống
  if (/Macintosh/i.test(navigator.userAgent)) return ['Mở Cài đặt hệ thống › Thông báo', 'Tìm app Nhắc việc (hoặc Safari, Chrome nếu mở bằng trình duyệt), bật Cho phép thông báo', 'Mở lại app rồi bấm Bật thông báo'];
  if (/Android/i.test(navigator.userAgent)) {
    return isStandalone()
      ? ['Chạm giữ biểu tượng app Nhắc việc', 'Chọn Thông tin ứng dụng › Thông báo', 'Bật Cho phép thông báo, rồi quay lại app']
      : ['Bấm biểu tượng bên trái địa chỉ trang', 'Chọn Quyền › Thông báo', 'Chọn Cho phép, rồi quay lại app'];
  }
  return ['Bấm biểu tượng bên trái địa chỉ trang', 'Chọn Thông báo › Cho phép', 'Tải lại trang'];
}

/** Đã cho phép thông báo: mỗi ngày đăng ký lại mã nhận thông báo của máy (mã có thể đổi khi cập nhật, cài lại app) */
function syncPushToken(uid: string) {
  const key = `${uid}:${new Date().toDateString()}`;
  try {
    if (localStorage.getItem('nv-push-sync') === key) return;
  } catch {
    return;
  }
  api()
    .enablePush(uid)
    .then((r) => {
      if (r !== 'granted') return;
      try {
        localStorage.setItem('nv-push-sync', key);
      } catch {
        /* bỏ qua */
      }
    })
    .catch(() => {});
}

/**
 * Mỗi lần mở app (kể cả quay lại sau khi rời app quá 1 phút): chưa bật thông báo thì yêu cầu bật.
 * Thông báo bị chặn thì chỉ cách bật lại trong Cài đặt. iPhone chưa cài app lên Màn hình chính thì để màn hình cài app lo.
 */
export function PushRequired() {
  const s = useSession();
  const ui = useUI();
  const uiRef = useRef(ui);
  uiRef.current = ui;
  const uid = s.auth?.uid;
  useEffect(() => {
    if (!uid) return;
    let open = false;
    let timer = 0;
    let hiddenAt = 0;
    const check = (delay: number) => {
      window.clearTimeout(timer);
      if (open || (isIOS() && !isStandalone())) return;
      const st = api().pushStatus();
      if (st === 'unsupported') return;
      if (st === 'granted') {
        syncPushToken(uid);
        return;
      }
      timer = window.setTimeout(() => {
        if (open || api().pushStatus() === 'granted') return;
        open = true;
        uiRef.current.sheet((close) => <PushAsk uid={uid} close={close} onGone={() => (open = false)} />, { auto: true });
      }, delay);
    };
    check(1300);
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && Date.now() - hiddenAt >= PUSH_AWAY_MS) check(700);
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [uid]);
  return null;
}

function PushAsk({ uid, close, onGone }: { uid: string; close: () => void; onGone: () => void }) {
  const ui = useUI();
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(() => api().pushStatus() === 'denied');
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  useEffect(() => () => goneRef.current(), []);

  const finish = async () => {
    setBusy(true);
    const r = await api().enablePush(uid);
    setBusy(false);
    if (r === 'granted') {
      close();
      ui.toast({ text: 'Đã bật thông báo', icon: 'bell', color: 'green' });
    } else if (r === 'denied') setDenied(true);
    else if (r === 'unsupported') {
      close();
      ui.alert({ title: 'Chưa hỗ trợ', message: 'Máy hoặc trình duyệt này chưa nhận thông báo đẩy. Hãy mở app từ biểu tượng trên Màn hình chính (hoặc Dock), rồi thử lại.' });
    } else if (r === 'error') {
      close();
      ui.toast({ text: 'Chưa kết nối được thông báo, app sẽ thử lại lần mở sau', icon: 'warning', color: 'orange' });
    } else close();
  };

  // Vào Cài đặt bật xong quay lại app: tự nhận ra, đăng ký nhận thông báo rồi đóng
  useEffect(() => {
    if (!denied) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && api().pushStatus() === 'granted') void finish();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [denied]);

  if (denied) {
    return (
      <div className="push-ask">
        <div className="push-ask-icon">
          <Icon name="bell" size={34} stroke={2} />
        </div>
        <div className="t-title2" style={{ marginTop: 14 }}>
          Thông báo đang bị tắt
        </div>
        <div className="t-sub c2" style={{ marginTop: 6, maxWidth: 320 }}>
          Bạn sẽ không nhận được việc mới, nhắc hạn, điểm danh và giờ báo cáo 8NTTT. Bật lại như sau:
        </div>
        <ol className="push-steps">
          {pushSettingsSteps().map((t, i) => (
            <li key={i}>
              <span className="push-step-n">{i + 1}</span>
              {t}
            </li>
          ))}
        </ol>
        <button
          className="btn block"
          style={{ marginTop: 18 }}
          disabled={busy}
          onClick={() => {
            if (api().pushStatus() === 'granted') void finish();
            else ui.toast({ text: 'Thông báo vẫn đang tắt, làm theo các bước trên', icon: 'warning', color: 'orange' });
          }}
        >
          {busy ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name="check" size={19} stroke={2.4} />}
          Tôi đã bật
        </button>
        <button className="btn plain block" style={{ marginTop: 6 }} onClick={close}>
          Để sau
        </button>
        <div className="t-foot c3" style={{ marginTop: 2 }}>
          Chưa bật thì mỗi lần mở app sẽ nhắc lại.
        </div>
      </div>
    );
  }

  return (
    <div className="push-ask">
      <div className="push-ask-icon">
        <Icon name="bell" size={34} stroke={2} />
      </div>
      <div className="t-title2" style={{ marginTop: 14 }}>
        Bật thông báo nhắc việc
      </div>
      <div className="t-sub c2" style={{ marginTop: 6, maxWidth: 320 }}>
        Cần bật để nhận ngay khi có việc mới, điểm danh, sắp đến hạn, giờ báo cáo 8NTTT. Ở hộp hỏi tiếp theo, chọn <b>Cho phép</b>.
      </div>
      <button className="btn block" style={{ marginTop: 22 }} disabled={busy} onClick={finish}>
        {busy ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name="bell" size={19} stroke={2} />}
        Bật thông báo
      </button>
      <button className="btn plain block" style={{ marginTop: 6 }} onClick={close}>
        Để sau
      </button>
      <div className="t-foot c3" style={{ marginTop: 2 }}>
        Chưa bật thì mỗi lần mở app sẽ nhắc lại.
      </div>
    </div>
  );
}

export function PushBanner() {
  const s = useSession();
  const ui = useUI();
  const [status, setStatus] = useState(() => api().pushStatus());
  if (!s.auth || status === 'granted' || status === 'unsupported' || (isIOS() && !isStandalone())) return null;
  return (
    <Section>
      <div className="notice">
        <span className="notice-icon bg-red">
          <Icon name="bell" size={19} stroke={2} />
        </span>
        <div className="grow">
          <div className="t-headline">Bật thông báo nhắc việc</div>
          <div className="t-sub c2" style={{ marginTop: 2 }}>
            {status === 'denied' ? `Thông báo đang bị tắt. ${pushSettingsSteps().map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t)).join(', ')}.` : 'Nhận nhắc khi có việc mới, sắp đến hạn và giờ báo cáo 8NTTT.'}
          </div>
          {status !== 'denied' && (
            <button
              className="btn sm mt12"
              onClick={async () => {
                const r = await api().enablePush(s.auth!.uid);
                setStatus(api().pushStatus());
                if (r === 'granted') ui.toast({ text: 'Đã bật thông báo', icon: 'bell', color: 'green' });
                else if (r === 'denied') ui.toast({ text: 'Thông báo đang bị tắt: làm theo hướng dẫn bên dưới', icon: 'warning', color: 'orange' });
                else if (r === 'unsupported') ui.alert({ title: 'Chưa hỗ trợ', message: 'Máy hoặc trình duyệt này chưa nhận thông báo đẩy. Hãy mở app từ biểu tượng trên Màn hình chính (hoặc Dock), rồi thử lại.' });
                else ui.toast({ text: 'Chưa bật được thông báo, thử lại sau', icon: 'warning', color: 'orange' });
              }}
            >
              Bật thông báo
            </button>
          )}
        </div>
      </div>
    </Section>
  );
}

export function ToggleCell({ title, sub, checked, onChange, icon, iconColor }: { title: string; sub?: string; checked: boolean; onChange: (v: boolean) => void; icon?: never; iconColor?: never }) {
  void icon;
  void iconColor;
  return <Cell title={title} sub={sub} trailing={<Switch checked={checked} onChange={onChange} label={title} />} />;
}

export function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
    </div>
  );
}
