import { useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Group, Pill, Ring, Section, Segmented, SkeletonList, SkeletonStats } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { dueLabel, longDate, monthRange, vnDate, now, duration, vnAt } from '../../lib/time';
import { collapseBatches, isOpen, sortTasks, taskState } from '../../lib/tasks';
import { deadlineOf, failReason, isDoneToday, isRedo, isRetaken, personStats, todayBoard } from '../../lib/reports';
import { aggregateInventoryKpi, isInventoryToReview, sessionBoard } from '../../lib/inventory';
import { notify } from '../../lib/actions';
import { InstallBanner, NavActions, PushBanner, TaskRow, useActor } from '../shared';
import { TaskDetailScreen } from '../tasks/TaskDetail';
import { BatchRow, TaskBatchScreen } from '../tasks/TaskBatch';
import { PersonReportsScreen } from '../reports/PersonReports';
import { ReportDetailScreen } from '../reports/ReportDetail';
import { ReportsScreen } from '../reports/ReportsHome';
import { AreasScreen } from '../people/Areas';
import { InventoryHomeScreen, InventorySessionScreen } from '../inventory/InventoryHome';
import { InventoryReportDetailScreen } from '../inventory/InventoryReportDetail';
import { QuickActions } from './QuickActions';
import { RollcallDetailScreen, RollcallListScreen } from '../rollcall/Rollcall';
import { CashHistoryScreen } from '../cash/CashHistory';
import { cashTotals } from '../../lib/cashStats';
import { fmt } from '../../lib/money';
import type { CashCount } from '../../lib/types';
import { rollcallCount, rollcallDone, rollcallPeople } from '../../lib/rollcall';
import { MyDaySections, useMyPendingCount } from './Today';
import { QuizKpiCard } from '../quiz/QuizHome';
import { isPending } from '../../lib/schedule';

/** Quản lý chuyển giữa toàn kho và việc của riêng mình (báo cáo 8NTTT, việc được giao, điểm danh…) */
function ViewSwitch({ view, setView }: { view: 'store' | 'mine'; setView: (v: 'store' | 'mine') => void }) {
  const pending = useMyPendingCount();
  return (
    <div className="header-pills">
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: 'store', label: 'Toàn kho' },
          { value: 'mine', label: 'Của tôi', count: pending, dot: pending > 0 && view !== 'mine' ? 'orange' : false },
        ]}
      />
    </div>
  );
}

export function OverviewScreen({ goTab }: { goTab: (k: string) => void }) {
  const s = useSession();
  const canMine = !!s.profile && s.profile.status === 'active' && s.profile.storeCode === s.storeCode;
  const [view, setView] = useState<'store' | 'mine'>('store');
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const store = s.store;
  const today = vnDate();

  const board = useMemo(() => (store ? todayBoard(d.areas, d.reports, store, d.leaves, '8nttt') : []), [d, store]);
  const required = board.filter((x) => x.status !== 'none' && x.status !== 'leave');
  const submitted = board.filter(isDoneToday); // Không đạt phải chụp lại mới tính là xong
  const redo = board.filter(isRedo);
  const waiting = board.filter((x) => x.status === 'pending' || x.status === 'overdue');
  const overdueReports = board.filter((x) => x.status === 'overdue');
  // Báo cáo của chính mình không tự chấm được: để người khác chấm
  const toReview = board.filter((x) => x.report && !x.report.review && x.report.uid !== s.auth?.uid);
  const retaken = toReview.filter(isRetaken);
  const unassigned = board.filter((x) => x.status === 'none').length;

  const priceBoard = useMemo(() => (store ? todayBoard(d.areas, d.reports, store, d.leaves, 'price') : []), [d, store]);
  const priceRequired = priceBoard.filter((x) => x.status !== 'none' && x.status !== 'leave');
  const priceSubmitted = priceBoard.filter(isDoneToday);
  const priceRedo = priceBoard.filter(isRedo);
  const priceWaiting = priceBoard.filter((x) => x.status === 'pending' || x.status === 'overdue');
  const priceOverdue = priceBoard.filter((x) => x.status === 'overdue');
  const priceToReview = priceBoard.filter((x) => x.report && !x.report.review && x.report.uid !== s.auth?.uid);
  const priceRetaken = priceToReview.filter(isRetaken);
  const priceUnassigned = priceBoard.filter((x) => x.status === 'none').length;
  const priceDeadline = deadlineOf(store, 'price');
  const priceDeadlineLeft = store ? vnAt(today, priceDeadline) - now() : 0;

  const todayTasks = d.tasks.filter((t) => (t.dueAt && vnDate(t.dueAt) === today) || (t.completedAt && vnDate(t.completedAt) === today));
  const todayDone = todayTasks.filter((t) => t.status === 'done' || t.status === 'pending_review').length;
  const overdueTasks = sortTasks(d.tasks.filter((t) => isOpen(t) && taskState(t) === 'overdue'));
  const reviewTasks = d.tasks.filter((t) => t.status === 'pending_review');
  const openHandovers = sortTasks(d.tasks.filter((t) => t.kind === 'handover' && isOpen(t)));
  const openRollcalls = d.rollcalls.filter((r) => !r.closed && !isPending(r.showAt)).map((r) => ({ r, ...rollcallCount(r, d.active, d.leaves) }));

  // Kiểm kê đang mở: KPI tiến độ, dư/thiếu, báo cáo chờ duyệt
  const openInvSessions = d.inventorySessions.filter((x) => x.status === 'open' && !isPending(x.showAt));
  const invKpi = useMemo(() => aggregateInventoryKpi(openInvSessions, d.inventoryReports), [openInvSessions, d.inventoryReports]);
  const invToReview = useMemo(
    () => openInvSessions.flatMap((ses) => sessionBoard(ses, d.inventoryReports).filter((r) => isInventoryToReview(r.report))),
    [openInvSessions, d.inventoryReports],
  );

  // Điểm danh: mỗi người phải xong mọi điểm danh đang mở của mình mới tính là xong
  const rcPeople = useMemo(() => {
    const need = new Map<string, boolean>(); // uid → đã xong hết
    for (const r of d.rollcalls.filter((x) => !x.closed && !isPending(x.showAt))) {
      for (const m of rollcallPeople(r, d.active, d.leaves).targets) need.set(m.uid, (need.get(m.uid) ?? true) && rollcallDone(r, m.uid));
    }
    const total = need.size;
    const done = [...need.values()].filter(Boolean).length;
    return { total, done, open: d.rollcalls.filter((x) => !x.closed && !isPending(x.showAt)).length };
  }, [d.rollcalls, d.active, d.leaves]);

  // Kiểm quỹ hôm nay: bao nhiêu người đã kiểm, có thiếu tiền không
  const cashToday = useWatch<CashCount>('cashCounts', s.storeCode && s.can('cash') ? [['storeCode', '==', s.storeCode], ['createdAt', '>=', vnAt(today)]] : null, [today]);
  const cashPeople = new Set(cashToday.data.map((c) => c.createdBy)).size;
  const cashT = cashTotals(cashToday.data);

  const monthStats = useMemo(() => {
    if (!store) return [];
    const { from } = monthRange(today.slice(0, 7));
    return personStats(d.active, d.areas, d.reports, store, d.leaves, from, today)
      .filter((x) => x.missingDays > 0)
      .sort((a, b) => b.missingDays - a.missingDays)
      .slice(0, 5);
  }, [d, store, today]);

  const pendingCount = d.pending.length + d.transfersIn.length + d.leaves.filter((l) => l.status === 'pending').length;
  const deadlineLeft = store ? vnAt(today, store.deadline) - now() : 0;

  const nudgeAll = async () => {
    if (!store) return;
    const uids = waiting.map((x) => x.responsible!).filter(Boolean);
    if (!(await ui.confirm(`Nhắc ${uids.length} người chưa báo cáo 8NTTT?`, undefined, 'Gửi nhắc'))) return;
    await notify(uids, store.code, actor, { title: 'Nhắc báo cáo 8NTTT', body: `${actor.name} nhắc bạn chụp báo cáo khu vực trước ${store.deadline}.`, link: 'reports', level: 'high' });
    ui.toast({ text: `Đã nhắc ${uids.length} người`, icon: 'bell', color: 'orange' });
  };

  const nudgePriceAll = async () => {
    if (!store) return;
    const uids = [...new Set(priceWaiting.flatMap((x) => x.responsibles).filter(Boolean))];
    if (!uids.length) return;
    if (!(await ui.confirm(`Nhắc ${uids.length} người chưa báo cáo Thay giá?`, undefined, 'Gửi nhắc'))) return;
    await notify(uids, store.code, actor, { title: 'Nhắc báo cáo Thay giá', body: `${actor.name} nhắc bạn chụp báo cáo Thay giá trước ${priceDeadline}.`, link: 'price-reports', level: 'high' });
    ui.toast({ text: `Đã nhắc ${uids.length} người`, icon: 'bell', color: 'orange' });
  };

  return (
    <Page title="Tổng quan" kicker={`${store?.name || ''} · ${longDate()}`} right={<NavActions />} headerExtra={canMine ? <ViewSwitch view={view} setView={setView} /> : undefined}>
      {s.isAdmin && s.profile && s.storeCode !== s.profile.storeCode && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-indigo">
              <Icon name="eye" size={18} />
            </span>
            <div className="grow t-sub">
              Đang xem kho <b>{s.storeCode}</b> với quyền Admin
            </div>
            <button className="btn sm" onClick={() => s.setViewStore(null)}>
              Thoát
            </button>
          </div>
        </Section>
      )}
      <InstallBanner />
      <PushBanner />
      <QuickActions />

      {canMine && view === 'mine' ? (
        <MyDaySections goTab={goTab} />
      ) : d.loading ? (
        <>
          <SkeletonStats />
          <SkeletonList rows={2} />
          <SkeletonList rows={3} />
        </>
      ) : (
        <>
          <Section>
            <div className="stat-grid">
              <button className="stat" onClick={() => nav.push(<ReportsScreen kind="8nttt" />)}>
                <div className="stat-label">
                  <Icon name="camera" size={17} className="c-green" />
                  8NTTT hôm nay
                </div>
                <div className="row gap12" style={{ marginTop: 10 }}>
                  <Ring value={submitted.length} total={required.length || 1} size={54} width={7}>
                    <span className="t-cap semibold tnum">{required.length ? Math.round((submitted.length / required.length) * 100) : 0}%</span>
                  </Ring>
                  <div>
                    <div className="t-title2 tnum">
                      {submitted.length}
                      <span className="t-sub c2">/{required.length}</span>
                    </div>
                    <div className={`t-foot ${overdueReports.length || redo.length ? 'c-red semibold' : retaken.length ? 'tint semibold' : 'c2'}`}>
                      {overdueReports.length ? `${overdueReports.length} quá giờ` : redo.length ? `${redo.length} không đạt` : retaken.length ? `${retaken.length} đã chụp lại` : deadlineLeft > 3600000 ? `Hạn ${store?.deadline}` : deadlineLeft > 0 ? `Còn ${duration(deadlineLeft)}` : 'Đã qua hạn'}
                    </div>
                  </div>
                </div>
              </button>
              <button className="stat" onClick={() => nav.push(<ReportsScreen kind="price" />)}>
                <div className="stat-label">
                  <Icon name="tag" size={17} className="c-teal" />
                  Thay giá hôm nay
                </div>
                <div className="row gap12" style={{ marginTop: 10 }}>
                  <Ring value={priceSubmitted.length} total={priceRequired.length || 1} size={54} width={7} color="var(--teal)">
                    <span className="t-cap semibold tnum">{priceRequired.length ? Math.round((priceSubmitted.length / priceRequired.length) * 100) : 0}%</span>
                  </Ring>
                  <div>
                    <div className="t-title2 tnum">
                      {priceSubmitted.length}
                      <span className="t-sub c2">/{priceRequired.length}</span>
                    </div>
                    <div className={`t-foot ${priceOverdue.length || priceRedo.length ? 'c-red semibold' : priceRetaken.length ? 'tint semibold' : 'c2'}`}>
                      {!priceBoard.length
                        ? 'Chưa phân khu'
                        : priceOverdue.length
                          ? `${priceOverdue.length} quá giờ`
                          : priceRedo.length
                            ? `${priceRedo.length} không đạt`
                            : priceRetaken.length
                              ? `${priceRetaken.length} đã chụp lại`
                              : priceDeadlineLeft > 3600000
                              ? `Hạn ${priceDeadline}`
                              : priceDeadlineLeft > 0
                                ? `Còn ${duration(priceDeadlineLeft)}`
                                : 'Đã qua hạn'}
                    </div>
                  </div>
                </div>
              </button>
              <button className="stat" onClick={() => goTab('tasks')}>
                <div className="stat-label">
                  <Icon name="checklist" size={17} className="tint" />
                  Việc hôm nay
                </div>
                <div className="row gap12" style={{ marginTop: 10 }}>
                  <Ring value={todayDone} total={todayTasks.length || 1} size={54} width={7} color="var(--tint)">
                    <span className="t-cap semibold tnum">{todayTasks.length ? Math.round((todayDone / todayTasks.length) * 100) : 0}%</span>
                  </Ring>
                  <div>
                    <div className="t-title2 tnum">
                      {todayDone}
                      <span className="t-sub c2">/{todayTasks.length}</span>
                    </div>
                    <div className={`t-foot ${overdueTasks.length ? 'c-red semibold' : 'c2'}`}>{overdueTasks.length ? `${overdueTasks.length} quá hạn` : 'Không quá hạn'}</div>
                  </div>
                </div>
              </button>
              {s.can('cash') && (
                <button className="stat" onClick={() => nav.push(<CashHistoryScreen initialRange="today" />)} aria-label="Kiểm quỹ hôm nay">
                  <div className="stat-label">
                    <Icon name="banknote" size={17} className="c-green" />
                    Kiểm quỹ
                  </div>
                  <div className="row gap12" style={{ marginTop: 10 }}>
                    {/* Vòng: tỉ lệ lần kiểm không thiếu tiền */}
                    <Ring value={cashT.count - cashT.shortCount} total={cashT.count || 1} size={54} width={7} color={cashT.shortCount ? 'var(--orange)' : 'var(--green)'}>
                      <span className="t-cap semibold tnum">{cashT.count} lần</span>
                    </Ring>
                    <div style={{ minWidth: 0 }}>
                      <div className="t-title2 tnum">
                        {cashPeople}
                        <span className="t-sub c2"> người</span>
                      </div>
                      <div className={`t-foot ${cashT.shortCount ? 'c-red semibold' : 'c2'} ellipsis`}>
                        {!cashT.count ? 'Chưa ai kiểm' : cashT.shortCount ? `Thiếu ${fmt(cashT.short)}` : cashT.overCount ? `Thừa ${fmt(cashT.over)}` : 'Không lệch'}
                      </div>
                    </div>
                  </div>
                </button>
              )}
              <button className="stat" onClick={() => nav.push(<RollcallListScreen />)} aria-label="Điểm danh">
                <div className="stat-label">
                  <Icon name="hand" size={17} className="c-indigo" />
                  Điểm danh
                </div>
                <div className="row gap12" style={{ marginTop: 10 }}>
                  <Ring value={rcPeople.done} total={rcPeople.total || 1} size={54} width={7} color="var(--indigo)">
                    <span className="t-cap semibold tnum">{rcPeople.total ? Math.round((rcPeople.done / rcPeople.total) * 100) : 0}%</span>
                  </Ring>
                  <div style={{ minWidth: 0 }}>
                    <div className="t-title2 tnum">
                      {rcPeople.done}
                      <span className="t-sub c2">/{rcPeople.total}</span>
                    </div>
                    <div className={`t-foot ${rcPeople.total > rcPeople.done ? 'c-orange semibold' : 'c2'} ellipsis`}>
                      {!rcPeople.open ? 'Không có điểm danh mở' : rcPeople.total > rcPeople.done ? `${rcPeople.total - rcPeople.done} người chưa xong` : 'Mọi người đã xong'}
                    </div>
                  </div>
                </div>
              </button>
              <button
                className="stat"
                onClick={() => nav.push(openInvSessions.length === 1 ? <InventorySessionScreen id={openInvSessions[0].id} /> : <InventoryHomeScreen />)}
                aria-label="Kiểm kê"
              >
                <div className="stat-label">
                  <Icon name="box" size={17} className="c-orange" />
                  Kiểm kê
                </div>
                <div className="row gap12" style={{ marginTop: 10 }}>
                  <Ring value={invKpi.done} total={invKpi.total || 1} size={54} width={7} color={invKpi.shortage ? 'var(--red)' : 'var(--orange)'}>
                    <span className="t-cap semibold tnum">{invKpi.progressPct}%</span>
                  </Ring>
                  <div style={{ minWidth: 0 }}>
                    <div className="t-title2 tnum">
                      {invKpi.done}
                      <span className="t-sub c2">/{invKpi.total}</span>
                    </div>
                    <div className={`t-foot ${invKpi.shortage ? 'c-red semibold' : invKpi.surplus ? 'c-orange semibold' : 'c2'} ellipsis`}>
                      {!openInvSessions.length
                        ? 'Chưa mở đợt'
                        : invKpi.surplus || invKpi.shortage
                          ? `Dư ${invKpi.surplus} · Thiếu ${invKpi.shortage}`
                          : invKpi.incomplete
                            ? `Còn ${invKpi.incomplete} chưa xong`
                            : 'Đã hoàn tất'}
                    </div>
                  </div>
                </div>
              </button>
              <QuizKpiCard />
            </div>
          </Section>

          {(pendingCount > 0 || toReview.length > 0 || priceToReview.length > 0 || invToReview.length > 0 || reviewTasks.length > 0 || unassigned > 0 || priceUnassigned > 0) && (
            <Section title="Chờ bạn xử lý">
              <Group cards>
                {pendingCount > 0 && <Cell icon="personPlus" iconColor="blue" title="Duyệt nhân sự" sub="Đăng ký mới, chuyển kho, xin nghỉ" detail={pendingCount} chevron onClick={() => goTab('people')} />}
                {toReview.length > 0 && (
                  <Cell
                    icon="photo"
                    iconColor="purple"
                    title="Chấm báo cáo 8NTTT"
                    sub={retaken.length ? `${retaken.length} khu vực đã chụp lại` : undefined}
                    detail={toReview.length}
                    chevron
                    onClick={() => nav.push(<ReportDetailScreen id={(retaken[0] || toReview[0]).report!.id} />)}
                  />
                )}
                {priceToReview.length > 0 && (
                  <Cell
                    icon="tag"
                    iconColor="teal"
                    title="Chấm báo cáo Thay giá"
                    sub={priceRetaken.length ? `${priceRetaken.length} khu vực đã chụp lại` : undefined}
                    detail={priceToReview.length}
                    chevron
                    onClick={() => nav.push(<ReportDetailScreen id={(priceRetaken[0] || priceToReview[0]).report!.id} />)}
                  />
                )}
                {invToReview.length > 0 && (
                  <Cell
                    icon="box"
                    iconColor="orange"
                    title="Duyệt báo cáo Kiểm kê"
                    sub={invKpi.retaken ? `${invKpi.retaken} khu vực đã cập nhật lại` : undefined}
                    detail={invToReview.length}
                    chevron
                    onClick={() => nav.push(<InventoryReportDetailScreen id={invToReview[0].report!.id} />)}
                  />
                )}
                {reviewTasks.length > 0 && <Cell icon="shieldCheck" iconColor="indigo" title="Duyệt việc đã hoàn tất" detail={reviewTasks.length} chevron onClick={() => nav.push(<TaskDetailScreen id={reviewTasks[0].id} />)} />}
                {unassigned > 0 && <Cell icon="grid" iconColor="orange" title="Khu vực 8NTTT chưa phân công" detail={unassigned} chevron onClick={() => nav.push(<AreasScreen kind="8nttt" />)} />}
                {priceUnassigned > 0 && <Cell icon="tag" iconColor="orange" title="Khu vực Thay giá chưa phân công" detail={priceUnassigned} chevron onClick={() => nav.push(<AreasScreen kind="price" />)} />}
              </Group>
            </Section>
          )}

          {priceWaiting.length > 0 && (
            <Section title={priceOverdue.length ? 'Thay giá · Quá giờ chưa báo cáo' : 'Thay giá · Chưa báo cáo'} action="Nhắc tất cả" onAction={nudgePriceAll}>
              <Group cards>
                {priceWaiting.map((x) => {
                  const first = d.byUid(x.responsibles[0]);
                  const teamText = x.responsibles.map((u) => d.nameOf(u)).filter(Boolean).join(', ');
                  return (
                    <Cell
                      key={x.area.id}
                      leading={<Avatar name={first?.fullName || '?'} src={first?.photoURL} size={38} />}
                      sepInset={66}
                      title={x.responsibles.length > 1 ? `${x.area.name} (${x.responsibles.length} người)` : first?.fullName || 'Chưa rõ'}
                      sub={x.responsibles.length > 1 ? teamText : x.area.name}
                      trailing={<Pill sm color={x.status === 'overdue' ? 'red' : 'blue'}>{x.status === 'overdue' ? 'Quá giờ' : 'Chưa nộp'}</Pill>}
                      onClick={async () => {
                        const label = x.responsibles.length > 1 ? `Nhắc nhóm (${x.responsibles.length} người)` : `Nhắc ${first?.fullName}`;
                        const v = await ui.actions([{ label, value: 'n', icon: 'bell' }], `${x.area.name} · Thay giá`);
                        if (v && store && x.responsibles.length) {
                          await notify(x.responsibles, store.code, actor, { title: 'Nhắc báo cáo Thay giá', body: `Khu vực ${x.area.name} chưa có báo cáo Thay giá hôm nay. Hạn ${priceDeadline}.`, link: 'price-reports', level: 'high' });
                          ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
                        }
                      }}
                    />
                  );
                })}
              </Group>
            </Section>
          )}

          {priceRedo.length > 0 && (
            <Section title="Thay giá · Không đạt, cần chụp lại">
              <Group cards>
                {priceRedo.map((x) => {
                  const p = d.byUid(x.report!.uid);
                  return (
                    <Cell
                      key={x.area.id}
                      leading={<Avatar name={p?.fullName || x.report!.userName} src={p?.photoURL} size={38} />}
                      sepInset={66}
                      title={p?.fullName || x.report!.userName}
                      sub={`${x.area.name} · ${failReason(x.report!)}`}
                      trailing={<Pill sm color="red">Chụp lại</Pill>}
                      onClick={async () => {
                        const v = await ui.actions(
                          [
                            { label: 'Xem báo cáo', value: 'open', icon: 'photo' },
                            { label: `Nhắc ${p?.fullName || x.report!.userName} chụp lại`, value: 'n', icon: 'bell' },
                          ],
                          `${x.area.name} · Thay giá`,
                        );
                        if (v === 'open') nav.push(<ReportDetailScreen id={x.report!.id} />);
                        if (v === 'n' && store) {
                          await notify([x.report!.uid], store.code, actor, { title: 'Báo cáo Thay giá chưa đạt', body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report!)}`, link: 'price-reports', level: 'high' });
                          ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
                        }
                      }}
                    />
                  );
                })}
              </Group>
            </Section>
          )}

          {waiting.length > 0 && (
            <Section title={overdueReports.length ? 'Quá giờ chưa báo cáo' : 'Chưa báo cáo'} action="Nhắc tất cả" onAction={nudgeAll}>
              <Group cards>
                {waiting.map((x) => {
                  const p = d.byUid(x.responsible);
                  return (
                    <Cell
                      key={x.area.id}
                      leading={<Avatar name={p?.fullName || '?'} src={p?.photoURL} size={38} />}
                      sepInset={66}
                      title={p?.fullName || 'Chưa rõ'}
                      sub={x.area.name}
                      trailing={<Pill sm color={x.status === 'overdue' ? 'red' : 'blue'}>{x.status === 'overdue' ? 'Quá giờ' : 'Chưa nộp'}</Pill>}
                      onClick={async () => {
                        const v = await ui.actions([{ label: `Nhắc ${p?.fullName}`, value: 'n', icon: 'bell' }], x.area.name);
                        if (v && store) {
                          await notify([x.responsible!], store.code, actor, { title: 'Nhắc báo cáo 8NTTT', body: `Khu vực ${x.area.name} chưa có báo cáo hôm nay.`, link: 'reports', level: 'high' });
                          ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
                        }
                      }}
                    />
                  );
                })}
              </Group>
            </Section>
          )}

          {redo.length > 0 && (
            <Section title="Không đạt · cần chụp lại">
              <Group cards>
                {redo.map((x) => {
                  const p = d.byUid(x.report!.uid);
                  return (
                    <Cell
                      key={x.area.id}
                      leading={<Avatar name={p?.fullName || x.report!.userName} src={p?.photoURL} size={38} />}
                      sepInset={66}
                      title={p?.fullName || x.report!.userName}
                      sub={`${x.area.name} · ${failReason(x.report!)}`}
                      trailing={<Pill sm color="red">Chụp lại</Pill>}
                      onClick={async () => {
                        const v = await ui.actions(
                          [
                            { label: 'Xem báo cáo', value: 'open', icon: 'photo' },
                            { label: `Nhắc ${p?.fullName || x.report!.userName} chụp lại`, value: 'n', icon: 'bell' },
                          ],
                          x.area.name,
                        );
                        if (v === 'open') nav.push(<ReportDetailScreen id={x.report!.id} />);
                        if (v === 'n' && store) {
                          await notify([x.report!.uid], store.code, actor, { title: 'Báo cáo 8NTTT chưa đạt', body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report!)}`, link: 'reports', level: 'high' });
                          ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
                        }
                      }}
                    />
                  );
                })}
              </Group>
            </Section>
          )}

          {openHandovers.length > 0 && (
            <Section title="Bàn giao chưa xử lý" action={`${openHandovers.length}`}>
              <Group cards>
                {openHandovers.slice(0, 6).map((t) => (
                  <TaskRow key={t.id} task={t} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
                ))}
              </Group>
            </Section>
          )}

          {openRollcalls.length > 0 && (
            <Section title="Điểm danh đang mở">
              <Group cards>
                {openRollcalls.map(({ r, total, done }) => (
                  <Cell
                    key={r.id}
                    leading={
                      <Ring value={done} total={total || 1} size={40} width={5} color="var(--indigo)">
                        <span className="t-cap2 semibold tnum">{done}</span>
                      </Ring>
                    }
                    sepInset={68}
                    title={r.title}
                    sub={`${done}/${total} người hoàn tất${r.dueAt ? ` · Hạn ${dueLabel(r.dueAt)}` : ''}`}
                    chevron
                    onClick={() => nav.push(<RollcallDetailScreen id={r.id} />)}
                  />
                ))}
              </Group>
            </Section>
          )}

          {overdueTasks.length > 0 && (
            <Section title="Việc quá hạn" action={`${overdueTasks.length}`}>
              <Group cards>
                {collapseBatches(overdueTasks)
                  .slice(0, 6)
                  .map((it) =>
                    it.kind === 'batch' ? (
                      <BatchRow key={it.key} batchId={it.key} onOpen={() => nav.push(<TaskBatchScreen batchId={it.key} />)} />
                    ) : (
                      <TaskRow key={it.task.id} task={it.task} onOpen={() => nav.push(<TaskDetailScreen id={it.task.id} />)} />
                    ),
                  )}
              </Group>
            </Section>
          )}

          {monthStats.length > 0 && (
            <Section title="Thiếu báo cáo tháng này" footer="Số ngày không báo cáo 8NTTT, không tính ngày Off Phép đã duyệt.">
              <Group cards>
                {monthStats.map((x) => {
                  const p = d.byUid(x.uid);
                  return (
                    <Cell
                      key={x.uid}
                      leading={<Avatar name={p?.fullName || '?'} src={p?.photoURL} size={38} />}
                      sepInset={66}
                      title={p?.fullName || ''}
                      sub={x.streak > 1 ? `${x.streak} ngày liên tiếp gần đây` : `Đúng giờ ${x.ontime} · Trễ ${x.late}`}
                      trailing={<Pill sm color="red">{x.missingDays} ngày</Pill>}
                      chevron
                      onClick={() => nav.push(<PersonReportsScreen uid={x.uid} ym={today.slice(0, 7)} />)}
                    />
                  );
                })}
              </Group>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
