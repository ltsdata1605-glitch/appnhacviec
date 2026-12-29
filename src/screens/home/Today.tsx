import { useMemo, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { Cell, Empty, Group, Section, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { dueLabel, greeting, longDate, vnDate, now } from '../../lib/time';
import { forMe, isOpen, sortTasks, hiddenFor } from '../../lib/tasks';
import { visibleTo } from '../library/Library';
import { areaOwners, areasOfKind, isDoneToday, leftFor, todayBoard } from '../../lib/reports';
import { isInventoryDone, isInventoryPending, sessionBoard } from '../../lib/inventory';
import { shortName } from '../../lib/text';
import { InstallBanner, NavActions, PushBanner } from '../shared';
import { SwipeTaskRow } from '../tasks/taskSwipe';
import { TaskDetailScreen } from '../tasks/TaskDetail';
import { ReportDetailScreen } from '../reports/ReportDetail';
import { ReportsScreen } from '../reports/ReportsHome';
import { InventoryAreaCard, InventorySessionScreen } from '../inventory/InventoryHome';
import { PostDetailScreen } from '../library/PostDetail';
import { AreaCard } from '../reports/AreaCard';
import { QuickActions } from './QuickActions';
import { MyShiftCard, ShiftsScreen } from '../shifts/Shifts';
import { RollcallDetailScreen, useRollcallSwipe } from '../rollcall/Rollcall';
import { itemsOf, myPendingRollcalls } from '../../lib/rollcall';
import { quizzesToDo } from '../../lib/quiz';
import { QuizTakeScreen } from '../quiz/QuizTake';
import { isPending } from '../../lib/schedule';
import { actorOf, addLeave } from '../../lib/actions';
import { needsRest, restSnoozedUntil, snoozeRest } from '../../lib/leaves';
import { LeaveSheet } from '../people/Leaves';
import { useUI } from '../../ui/Overlay';

/** Các việc của riêng tôi hôm nay — dùng cho Nhân viên, PG và mục "Của tôi" của Quản lý */
function useMyDay() {
  const s = useSession();
  const d = useStoreData();
  const me = s.profile!;
  const today = vnDate();
  const myAreas = useMemo(
    () =>
      s.store
        ? todayBoard(d.areas, d.reports, s.store, d.leaves, '8nttt').filter(
            (x) => x.responsibles.includes(me.uid) || x.report?.uid === me.uid || (x.status === 'leave' && areaOwners(x.area).includes(me.uid)),
          )
        : [],
    [d, s.store, me.uid],
  );
  const myPriceAreas = useMemo(
    () =>
      s.store
        ? todayBoard(d.areas, d.reports, s.store, d.leaves, 'price').filter(
            (x) => x.responsibles.includes(me.uid) || x.report?.uid === me.uid || (x.status === 'leave' && areaOwners(x.area).includes(me.uid)),
          )
        : [],
    [d, s.store, me.uid],
  );
  const hasPriceAreas = useMemo(() => areasOfKind(d.areas, 'price').some((a) => a.active), [d.areas]);
  const myInvGroups = useMemo(
    () =>
      d.inventorySessions
        .filter((ses) => ses.status === 'open' && !isPending(ses.showAt))
        .map((ses) => ({
          ses,
          rows: sessionBoard(ses, d.inventoryReports).filter((r) => r.area.ownerUids.includes(me.uid) || r.report?.uid === me.uid),
        }))
        .filter((g) => g.rows.length > 0),
    [d.inventorySessions, d.inventoryReports, me.uid],
  );
  const invLeft = myInvGroups.reduce((acc, g) => acc + g.rows.filter((r) => isInventoryPending(r.report)).length, 0);
  const handovers = sortTasks(d.tasks.filter((t) => t.kind === 'handover' && forMe(t, me, d.active) && isOpen(t, me.uid)));
  const rollcalls = myPendingRollcalls(d.rollcalls, me, d.rcMine).sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity));
  const mine = sortTasks(d.tasks.filter((t) => t.kind !== 'handover' && t.scope === 'personal' && t.assigneeUid === me.uid && isOpen(t, me.uid) && !hiddenFor(t, me.uid)));
  const group = sortTasks(d.tasks.filter((t) => t.kind !== 'handover' && t.scope !== 'personal' && forMe(t, me, d.active) && isOpen(t, me.uid) && (!t.dueAt || vnDate(t.dueAt) <= vnDate(now() + 2 * 86400000))));
  const doneToday = d.tasks.filter((t) => forMe(t, me, d.active) && !isOpen(t, me.uid) && ((t.completedAt && vnDate(t.completedAt) === today) || (t.completions?.[me.uid] && vnDate(t.completions[me.uid]) === today))).length;
  const acks = d.posts.filter((p) => p.requireAck && !isPending(p.showAt) && (!p.acks?.[me.uid] || p.acks[me.uid].v < p.version) && visibleTo(p, me, false));
  const areasLeft = myAreas.filter((a) => leftFor(a, me.uid)).length;
  const priceLeft = myPriceAreas.filter((a) => leftFor(a, me.uid)).length;
  const quizzes = quizzesToDo(d.quizzes, d.quizResults, me.uid).sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity));
  return { me, myAreas, myPriceAreas, hasPriceAreas, myInvGroups, handovers, rollcalls, quizzes, mine, group, doneToday, acks, areasLeft, priceLeft, invLeft, pending: areasLeft + priceLeft + invLeft + handovers.length + rollcalls.length + quizzes.length + mine.length + acks.length };
}

/** Số việc riêng còn chờ (hiện chấm nhắc trên mục "Của tôi") */
export function useMyPendingCount() {
  return useMyDay().pending;
}

export function MyDaySections(_props: { goTab?: (k: string) => void }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const rollcallSwipe = useRollcallSwipe();
  const { me, myAreas, myPriceAreas, hasPriceAreas, myInvGroups, handovers, rollcalls, quizzes, mine, group, doneToday, acks } = useMyDay();
  if (d.loading)
    return (
      <>
        <SkeletonList rows={1} />
        <SkeletonList rows={3} />
      </>
    );

  return (
    <>
      {handovers.length > 0 && (
        <Section title="Được bàn giao" action={`${handovers.length}`}>
          <Group cards>
            {handovers.map((t) => (
              <SwipeTaskRow key={t.id} task={t} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
            ))}
          </Group>
        </Section>
      )}

      {quizzes.length > 0 && (
        <Section title="Bài test cần làm" action={`${quizzes.length}`}>
          <Group cards>
            {quizzes.map((q) => (
              <Cell
                key={q.id}
                icon="quiz"
                iconColor="purple"
                title={q.title}
                sub={`${q.questionCount} câu${q.timeLimitMin ? ` · ${q.timeLimitMin} phút` : ''}${q.dueAt ? ` · Hạn ${dueLabel(q.dueAt)}` : ''}`}
                trailing={<span className="btn sm">Làm bài</span>}
                onClick={() => nav.push(<QuizTakeScreen quizId={q.id} />)}
              />
            ))}
          </Group>
        </Section>
      )}

      {rollcalls.length > 0 && (
        <Section title="Cần điểm danh" action={`${rollcalls.length}`}>
          <Group cards>
            {rollcalls.map((r) => (
              <SwipeRow key={r.id} actions={rollcallSwipe(r)}>
                <Cell
                  icon="hand"
                  iconColor="indigo"
                  title={r.title}
                  sub={`${Object.keys(itemsOf(r, me.uid, d.rcMine[r.id])).length}/${r.items.length} việc${r.dueAt ? ` · Hạn ${dueLabel(r.dueAt)}` : ''}`}
                  chevron
                  onClick={() => nav.push(<RollcallDetailScreen id={r.id} />)}
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}

      <Section title="Báo cáo 8NTTT" action={myAreas.length ? undefined : 'Xem'} onAction={() => nav.push(<ReportsScreen kind="8nttt" />)}>
        {myAreas.length ? (
          <div style={{ display: 'grid', gap: 12 }}>
            {myAreas.map((x) => (
              <AreaCard key={x.area.id} item={x} store={s.store!} onOpenReport={(id) => nav.push(<ReportDetailScreen id={id} />)} />
            ))}
          </div>
        ) : (
          <div className="card t-sub c2">Bạn chưa được phân công khu vực 8NTTT hôm nay.</div>
        )}
      </Section>

      {(myPriceAreas.length > 0 || hasPriceAreas) && (
        <Section title="Báo cáo Thay giá" action={myPriceAreas.length ? undefined : 'Xem'} onAction={() => nav.push(<ReportsScreen kind="price" />)}>
          {myPriceAreas.length ? (
            <div style={{ display: 'grid', gap: 12 }}>
              {myPriceAreas.map((x) => (
                <AreaCard key={x.area.id} item={x} store={s.store!} onOpenReport={(id) => nav.push(<ReportDetailScreen id={id} />)} />
              ))}
            </div>
          ) : (
            <div className="card t-sub c2">Bạn chưa được phân công khu vực Thay giá hôm nay.</div>
          )}
        </Section>
      )}

      {myInvGroups.map(({ ses, rows }) => (
        <Section key={ses.id} title={`Kiểm kê · ${ses.title}`} action="Xem đợt" onAction={() => nav.push(<InventorySessionScreen id={ses.id} />)}>
          <div style={{ display: 'grid', gap: 12 }}>
            {rows.map((x) => (
              <InventoryAreaCard key={x.area.id} session={ses} row={x} />
            ))}
          </div>
        </Section>
      ))}

      <Section title="Việc của tôi" action={mine.length ? `${mine.length}` : undefined}>
        {mine.length ? (
          <Group cards>
            {mine.map((t) => (
              <SwipeTaskRow key={t.id} task={t} showTarget={false} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
            ))}
          </Group>
        ) : (
          <div className="card row gap12">
            <Icon name="check" size={22} className="c-green" stroke={2.4} />
            <span className="t-sub c2">Không có việc cá nhân cần làm.</span>
          </div>
        )}
      </Section>

      {group.length > 0 && (
        <Section title="Việc chung" footer={doneToday ? `Đã hoàn tất ${doneToday} việc hôm nay.` : undefined}>
          <Group cards>
            {group.map((t) => (
              <SwipeTaskRow key={t.id} task={t} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
            ))}
          </Group>
        </Section>
      )}

      {acks.length > 0 && (
        <Section title="Cần xác nhận đã đọc">
          <Group cards>
            {acks.map((p) => (
              <Cell key={p.id} icon="doc" iconColor="orange" title={p.title} sub={p.acks?.[me.uid] ? 'Đã cập nhật nội dung mới' : 'Chưa xác nhận'} chevron onClick={() => nav.push(<PostDetailScreen id={p.id} />)} />
            ))}
          </Group>
        </Section>
      )}

      {!mine.length && !group.length && !acks.length && !handovers.length && !rollcalls.length && myAreas.every((x) => isDoneToday(x) || x.status === 'leave') && myPriceAreas.every((x) => isDoneToday(x) || x.status === 'leave') && myInvGroups.every((g) => g.rows.every((r) => isInventoryDone(r.report))) && (
        <Empty icon="sun" title="Bạn đã xong mọi việc" text="Việc mới được giao sẽ hiện ở đây và có thông báo nhắc." />
      )}
    </>
  );
}

/** Nhắc nghỉ ngơi: 7 ngày gần nhất chưa nghỉ ngày nào thì gợi ý báo nghỉ để lấy lại năng lượng */
function RestReminder() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const me = s.profile!;
  const today = vnDate();
  const [, refresh] = useState(0);
  if (restSnoozedUntil(me.uid) > today || !needsRest(d.leaves, me.uid, today)) return null;
  const managers = d.active.filter((m) => m.role === 'manager' || m.permissions?.approve).map((m) => m.uid);
  return (
    <div className="rest-card" role="status">
      <div className="rest-ico">
        <Icon name="sparkles" size={22} stroke={2} />
      </div>
      <div className="rest-body">
        <div className="rest-title">Đã một tuần bạn chưa nghỉ ngày nào</div>
        <div className="rest-text">Hãy nghỉ một chút để lấy lại năng lượng, dành thời gian cho gia đình và chính mình nhé.</div>
        <div className="rest-actions">
          <button className="btn tinted md" onClick={() => ui.sheet((c) => <LeaveSheet close={c} self onSave={(l) => addLeave(l, actorOf(me, s.auth), managers)} />)}>
            Báo nghỉ
          </button>
          <button
            className="btn gray md"
            onClick={() => {
              snoozeRest(me.uid, 3, today);
              refresh((x) => x + 1);
            }}
          >
            Để sau
          </button>
        </div>
      </div>
    </div>
  );
}

export function TodayScreen({ goTab }: { goTab: (k: string) => void }) {
  const s = useSession();
  const nav = useNav();
  const me = s.profile!;
  return (
    <Page title="Hôm nay" kicker={`${greeting()}, ${shortName(me.fullName)} · ${longDate()}`} right={<NavActions />}>
      <InstallBanner />
      <PushBanner />
      <RestReminder />
      <MyShiftCard onOpen={() => nav.push(<ShiftsScreen />)} />
      <QuickActions />
      <MyDaySections goTab={goTab} />
    </Page>
  );
}
