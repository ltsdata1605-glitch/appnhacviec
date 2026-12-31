// Kiểm kê theo từng đợt: 4 kỳ kiểm kê mẫu định kỳ (Tuần 1..4), danh sách đợt, khu vực của tôi, KPI tiến độ/dư/thiếu, nhắc nhở chưa hoàn tất.
import { StatsButton } from '../stats/StatsButton';
import { useMemo, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Check, Empty, Group, Img, Loading, Pill, Ring, SearchBar, Section, Segmented, SkeletonList, SwipeRow, type SwipeAction } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { matches } from '../../lib/text';
import { dm, dueLabel, stamp, vnAt, vnDate, vnTime } from '../../lib/time';
import {
  DEFAULT_INVENTORY_TEMPLATES,
  INV_STATE_META,
  INV_WEEKDAY_LABEL,
  aggregateInventoryKpi,
  incompleteTargets,
  inventorySummaryText,
  inventoryTemplatesOf,
  isInventoryPending,
  isInventoryToReview,
  sessionBoard,
  sessionKpi,
  suggestedTemplateDate,
  templateSessionTitle,
  type InventoryKpi,
  type InventoryRow,
} from '../../lib/inventory';
import {
  closeInventorySession,
  createInventorySession,
  releaseInventorySession,
  deleteInventorySession,
  notify,
  saveErrorText,
  saveInventoryArea,
  updateInventorySession,
  updateStore,
} from '../../lib/actions';
import { shareText } from '../../lib/cashExport';
import { PersonPicker, useActor } from '../shared';
import { InventoryAreasScreen, InventoryNamePicker } from './InventoryAreas';
import { InventoryReportFormScreen } from './InventoryReportForm';
import { InventoryReportDetailScreen, passInventoryReport } from './InventoryReportDetail';
import type { InventoryReport, InventorySession, InventorySessionArea, InventoryTemplate } from '../../lib/types';
import { isPending, rollForward, sendAtProblem, sendAtText } from '../../lib/schedule';
import { ScheduledNotice, SendBadge, SendTimeSection } from '../../ui/Schedule';

export function InventoryHomeScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const canReview = s.can('review');
  const [tab, setTab] = useState<'sessions' | 'mine' | 'stats'>(canReview ? 'sessions' : 'mine');
  const me = s.profile;

  const myPending = useMemo(() => {
    if (!me) return 0;
    let n = 0;
    for (const ses of d.inventorySessions.filter((x) => x.status === 'open' && !isPending(x.showAt))) {
      for (const row of sessionBoard(ses, d.inventoryReports)) {
        if (row.area.ownerUids.includes(me.uid) && isInventoryPending(row.report)) n++;
      }
    }
    return n;
  }, [d.inventorySessions, d.inventoryReports, me]);

  const openNew = (template?: InventoryTemplate) =>
    ui.sheet((c) => <NewSessionSheet template={template} close={c} onCreated={(id) => nav.push(<InventorySessionScreen id={id} />)} />);

  return (
    <Page
      title="Kiểm kê"
      large={false}
      right={
        s.isManager ? (
          <>
            <StatsButton feature="inventory" />
            <button className="glass-btn icon" aria-label="Khu vực Kiểm kê" onClick={() => nav.push(<InventoryAreasScreen />)}>
              <Icon name="sliders" size={20} />
            </button>
            <button className="glass-btn icon prominent" aria-label="Mở đợt kiểm kê mới" onClick={() => openNew()}>
              <Icon name="plus" size={22} stroke={2.4} />
            </button>
          </>
        ) : undefined
      }
      headerExtra={
        <div className="header-pills">
          <Segmented
            value={tab}
            onChange={setTab}
            options={
              canReview
                ? [
                    { value: 'sessions', label: 'Đợt kiểm kê' },
                    { value: 'mine', label: 'Của tôi', count: myPending, dot: myPending > 0 && tab !== 'mine' ? 'orange' : false },
                    { value: 'stats', label: 'KPI' },
                  ]
                : [
                    { value: 'mine', label: 'Của tôi', count: myPending },
                    { value: 'sessions', label: 'Các đợt' },
                  ]
            }
          />
        </div>
      }
    >
      {tab === 'sessions' ? (
        <SessionsList onNew={openNew} />
      ) : tab === 'mine' ? (
        <MyInventory />
      ) : (
        <InventoryStatsTab />
      )}
    </Page>
  );
}

/** Quản lý: vuốt sang trái trên từng đợt để Đóng / Mở lại hoặc Xoá */
function useSessionSwipe(): (ses: InventorySession) => SwipeAction[] {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const toggleSession = async (ses: InventorySession) => {
    const closing = ses.status === 'open';
    if (!(await ui.confirm(closing ? 'Đóng đợt kiểm kê?' : 'Mở lại đợt kiểm kê?', closing ? 'Nhân viên sẽ không sửa được báo cáo sau khi đóng.' : 'Nhân viên có thể tiếp tục cập nhật báo cáo.', closing ? 'Đóng đợt' : 'Mở lại'))) return;
    try {
      await closeInventorySession(ses, actor, closing);
      ui.toast({ text: closing ? 'Đã đóng đợt kiểm kê' : 'Đã mở lại đợt kiểm kê', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };
  const removeSession = async (ses: InventorySession) => {
    if (!(await ui.confirm('Xoá đợt kiểm kê này?', `${ses.title}. Thao tác này không thể hoàn tác.`, 'Xoá', true))) return;
    try {
      await deleteInventorySession(ses.id);
      ui.toast({ text: 'Đã xoá đợt kiểm kê', icon: 'trash' });
    } catch (e) {
      ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    }
  };
  return (ses) =>
    s.isManager
      ? [
          { label: ses.status === 'open' ? 'Đóng' : 'Mở lại', icon: 'lock', color: ses.status === 'open' ? 'orange' : 'green', onClick: () => void toggleSession(ses) },
          { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void removeSession(ses) },
        ]
      : [];
}

// ---------------- Danh sách các đợt kiểm kê + 4 kỳ kiểm kê mẫu ----------------
function SessionsList({ onNew }: { onNew: (template?: InventoryTemplate) => void }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  if (d.loading) return <SkeletonList rows={3} />;
  const open = d.inventorySessions.filter((x) => x.status === 'open');
  const closed = d.inventorySessions.filter((x) => x.status === 'closed');
  const templates = inventoryTemplatesOf(s.store?.inventoryTemplates);

  const editTemplate = (tpl?: InventoryTemplate) => {
    if (!s.storeCode) return;
    ui.sheet((c) => (
      <TemplateEditorSheet
        template={tpl}
        all={templates}
        close={c}
        onSave={async (next) => {
          await updateStore(s.storeCode!, { inventoryTemplates: next });
          ui.toast({ text: 'Đã lưu kỳ kiểm kê mẫu', icon: 'check', color: 'green' });
        }}
      />
    ));
  };

  const templateMenu = async () => {
    if (!s.storeCode) return;
    const v = await ui.actions(
      [
        { label: 'Thêm kỳ kiểm kê mẫu mới', value: 'add', icon: 'plus' },
        ...(s.store?.inventoryTemplates?.length ? [{ label: 'Khôi phục 4 kỳ mẫu mặc định', value: 'reset', icon: 'retake', destructive: true }] : []),
      ],
      'Kỳ kiểm kê mẫu',
    );
    if (v === 'add') editTemplate();
    if (v === 'reset') {
      if (await ui.confirm('Khôi phục 4 kỳ mẫu mặc định?', 'Các chỉnh sửa trên 4 kỳ mẫu sẽ quay về danh sách Tuần 1–4 ban đầu.', 'Khôi phục', true)) {
        await updateStore(s.storeCode, { inventoryTemplates: DEFAULT_INVENTORY_TEMPLATES });
        ui.toast({ text: 'Đã khôi phục 4 kỳ mẫu mặc định', icon: 'check', color: 'green' });
      }
    }
  };

  const editSession = (ses: InventorySession) =>
    ui.sheet((c) => <NewSessionSheet editing={ses} reports={d.inventoryReports.filter((r) => r.sessionId === ses.id)} close={c} />);

  const swipe = useSessionSwipe();
  const row = (ses: InventorySession) => (
    <SwipeRow key={ses.id} actions={swipe(ses)}>
      {rowBody(ses)}
    </SwipeRow>
  );

  const rowBody = (ses: InventorySession) => {
    const k = sessionKpi(ses, d.inventoryReports);
    const ring = (
      <Ring value={k.done} total={k.total || 1} size={42} width={5} color={ses.status === 'closed' ? 'var(--green)' : 'var(--tint)'}>
        <span className="t-cap2 semibold tnum">{k.progressPct}%</span>
      </Ring>
    );
    const sub = isPending(ses.showAt) ? (
      <span className="row gap6 wrap">
        <SendBadge at={ses.showAt} />
        {ses.startAt ? <span>Bắt đầu {vnTime(ses.startAt)} {dm(ses.startAt)}</span> : null}
      </span>
    ) : (
      <>
        Hoàn tất {k.done}/{k.total}
        {k.surplus > 0 ? ` · Dư ${k.surplus}` : ''}
        {k.shortage > 0 ? ` · Thiếu ${k.shortage}` : ''}
        {ses.startAt ? ` · Bắt đầu ${vnTime(ses.startAt)} ${dm(ses.startAt)}` : ses.dueAt && ses.status === 'open' ? ` · Hạn ${dueLabel(ses.dueAt)}` : ` · ${dm(ses.createdAt)}`}
      </>
    );
    const pill =
      ses.status === 'closed' ? (
        <Pill sm color="gray">Đã đóng</Pill>
      ) : k.pendingReview > 0 && s.can('review') ? (
        <Pill sm color={k.retaken ? 'blue' : 'purple'}>
          {k.pendingReview} chờ duyệt
        </Pill>
      ) : k.incomplete > 0 ? (
        <Pill sm color="orange">Còn {k.incomplete}</Pill>
      ) : (
        <Pill sm color="green">Hoàn tất</Pill>
      );
    if (s.isManager && ses.status === 'open') {
      // Quản lý: nút bút chì sửa đợt ngay trên danh sách (giống kỳ kiểm kê mẫu)
      return (
        <div key={ses.id} className="cell" style={{ ['--sep-inset' as string]: '70px' }}>
          <button type="button" className="row gap12 grow" style={{ textAlign: 'left', minWidth: 0 }} onClick={() => nav.push(<InventorySessionScreen id={ses.id} />)}>
            {ring}
            <div className="cell-body">
              <div className="cell-title">{ses.title}</div>
              <div className="cell-sub">{sub}</div>
            </div>
            {pill}
          </button>
          <button
            type="button"
            className="glass-btn icon"
            style={{ width: 34, height: 34, flex: 'none' }}
            aria-label={`Sửa ${ses.title}`}
            onClick={() => editSession(ses)}
          >
            <Icon name="pencil" size={16} />
          </button>
        </div>
      );
    }
    return (
      <Cell
        key={ses.id}
        leading={ring}
        sepInset={70}
        title={ses.title}
        sub={sub}
        trailing={pill}
        chevron
        onClick={() => nav.push(<InventorySessionScreen id={ses.id} />)}
      />
    );
  };

  return (
    <>
      {s.isManager && (
        <Section
          title="Kỳ kiểm kê mẫu"
          small
          action="Tuỳ chỉnh"
          onAction={() => void templateMenu()}
          footer="Chạm vào kỳ mẫu để tạo đợt kiểm kê mới (có thể thêm/bớt nhóm hàng, đổi ngày giờ). Kỳ mẫu vẫn giữ nguyên để áp dụng lại các tháng sau."
        >
          <Group cards>
            {templates.map((tpl) => {
              const nextDate = suggestedTemplateDate(tpl);
              const wd = INV_WEEKDAY_LABEL[tpl.weekday] || 'Thứ 3';
              return (
                <div key={tpl.id} className="cell" style={{ ['--sep-inset' as string]: '66px' }}>
                  <button
                    type="button"
                    className="row gap12 grow"
                    style={{ textAlign: 'left', minWidth: 0 }}
                    onClick={() => onNew(tpl)}
                  >
                    <span className="cell-icon bg-orange" style={{ flex: 'none' }}>
                      <Icon name="calendar" size={19} />
                    </span>
                    <div className="cell-body">
                      <div className="cell-title ellipsis">{tpl.title}</div>
                      <div className="cell-sub">
                        {wd} {dm(nextDate)} · Bắt đầu {tpl.startTime} · {tpl.areas.length} nhóm hàng
                      </div>
                      <div className="t-cap c3 ellipsis" style={{ marginTop: 2 }}>
                        {tpl.areas.join(', ')}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="glass-btn icon"
                    style={{ width: 34, height: 34, flex: 'none' }}
                    aria-label={`Chỉnh sửa ${tpl.title}`}
                    onClick={() => editTemplate(tpl)}
                  >
                    <Icon name="pencil" size={16} />
                  </button>
                </div>
              );
            })}
          </Group>
        </Section>
      )}

      {open.length > 0 && (
        <Section title="Đang mở" small action={`${open.length}`}>
          <Group cards>{open.map(row)}</Group>
        </Section>
      )}
      {closed.length > 0 && (
        <Section title="Đã đóng" small>
          <Group>{closed.map(row)}</Group>
        </Section>
      )}

      {!open.length && !closed.length && (
        <Empty
          icon="box"
          title="Chưa có đợt kiểm kê nào"
          text={
            s.isManager
              ? 'Chạm vào một trong 4 kỳ kiểm kê mẫu ở trên hoặc bấm nút + để mở đợt kiểm kê mới.'
              : 'Khi quản lý mở đợt kiểm kê mới, danh sách khu vực cần báo cáo sẽ hiện ở đây.'
          }
          action={
            s.isManager ? (
              <button className="btn" onClick={() => onNew()}>
                Mở đợt kiểm kê tuỳ chỉnh
              </button>
            ) : undefined
          }
        />
      )}
    </>
  );
}

// ---------------- Khu vực kiểm kê của tôi ----------------
function MyInventory() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const me = s.profile;
  if (!me) return null;
  if (d.loading) return <SkeletonList rows={2} />;
  const openSessions = d.inventorySessions.filter((x) => x.status === 'open' && !isPending(x.showAt));
  const groups = openSessions
    .map((ses) => ({
      ses,
      rows: sessionBoard(ses, d.inventoryReports).filter((r) => r.area.ownerUids.includes(me.uid) || r.report?.uid === me.uid),
    }))
    .filter((g) => g.rows.length > 0);

  if (!groups.length) {
    return (
      <Empty
        icon="box"
        title="Không có khu vực kiểm kê nào đang mở"
        text="Khi quản lý mở đợt kiểm kê và phân công khu vực cho bạn, mục này sẽ hiện tại đây."
      />
    );
  }

  return (
    <>
      {groups.map(({ ses, rows }) => (
        <Section
          key={ses.id}
          title={ses.title}
          action="Xem đợt"
          onAction={() => nav.push(<InventorySessionScreen id={ses.id} />)}
          footer={[ses.startAt ? `Bắt đầu: ${vnTime(ses.startAt)} ${dm(ses.startAt)}` : '', ses.dueAt ? `Hạn: ${dueLabel(ses.dueAt)}` : ''].filter(Boolean).join(' · ') || undefined}
        >
          <div className="cards">
            {rows.map((x) => (
              <InventoryAreaCard key={x.area.id} session={ses} row={x} />
            ))}
          </div>
        </Section>
      ))}
    </>
  );
}

export function InventoryAreaCard({ session, row }: { session: InventorySession; row: InventoryRow }) {
  const d = useStoreData();
  const nav = useNav();
  const { area, report, state } = row;
  const meta = INV_STATE_META[state];
  const team = area.ownerUids.map((u) => d.nameOf(u)).filter(Boolean);
  const canUpdate = session.status === 'open' && state !== 'approved';

  return (
    <div className="card">
      <div className="row gap12">
        <span className={`bg-${meta.color}`} style={{ width: 42, height: 42, borderRadius: 13, display: 'grid', placeItems: 'center', color: '#fff', flex: 'none' }}>
          <Icon name={state === 'approved' ? 'check' : state === 'fail' ? 'retake' : 'box'} size={22} stroke={2.1} />
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="t-headline ellipsis">{area.name}</div>
          <div className="t-sub c2 ellipsis">
            {report
              ? `Dư ${report.surplus} · Thiếu ${report.shortage} · ${report.photos.length} ảnh${report.issuePhotos?.length ? ` · ${report.issuePhotos.length} phát sinh` : ''}`
              : team.length > 1
                ? `Làm chung (${team.length} người): ${team.join(', ')}`
                : 'Chưa gửi báo cáo kiểm kê'}
          </div>
        </div>
        <Pill sm color={meta.color}>
          {meta.label}
        </Pill>
      </div>

      {report && (
        <button className="row gap6 mt12" style={{ width: '100%' }} onClick={() => nav.push(<InventoryReportDetailScreen id={report.id} />)} aria-label="Xem báo cáo kiểm kê">
          {report.photos.slice(0, 4).map((p, i) => (
            <div key={i} className="thumb" style={{ width: 58, height: 58 }}>
              <Img src={p.thumbUrl || p.url} />
            </div>
          ))}
          <div className="grow" />
          <Icon name="chevronRight" size={17} stroke={2.4} className="c3" />
        </button>
      )}

      {canUpdate && (
        <button
          className={`btn block mt12${report && state !== 'fail' && state !== 'incomplete' ? ' gray' : ''}`}
          onClick={() => nav.push(<InventoryReportFormScreen session={session} area={area} existing={report} />)}
        >
          <Icon name={report ? 'pencil' : 'photo'} size={19} />
          {!report ? 'Báo cáo kiểm kê' : state === 'fail' ? 'Kiểm tra & cập nhật lại' : state === 'incomplete' ? 'Cập nhật & Hoàn tất' : 'Chỉnh sửa báo cáo'}
        </button>
      )}
    </div>
  );
}

// ---------------- Thẻ KPI dùng chung ----------------
export function InventoryKpiCard({
  kpi,
  onFilter,
}: {
  kpi: InventoryKpi;
  onFilter?: (f: SessionFilter) => void;
}) {
  return (
    <>
      <div className="card">
        <div className="row gap12">
          <Ring value={kpi.done} total={kpi.total || 1} size={82} width={10} color="var(--green)">
            <div>
              <div className="t-title3 tnum">{kpi.progressPct}%</div>
              <div className="t-cap2 c2">
                {kpi.done}/{kpi.total}
              </div>
            </div>
          </Ring>
          <div className="grow rep-minis">
            <div className="row gap8">
              <span className="dot green" />
              <span className="t-sub grow c2">Đã duyệt</span>
              <span className="t-headline tnum">{kpi.approved}</span>
            </div>
            <div className="row gap8">
              <span className="dot purple" />
              <span className="t-sub grow c2">Chờ duyệt</span>
              <span className="t-headline tnum">{kpi.pendingReview}</span>
            </div>
            <div className="row gap8">
              <span className="dot orange" />
              <span className="t-sub grow c2">Đang xử lý</span>
              <span className="t-headline tnum">{kpi.inProgress}</span>
            </div>
            <div className="row gap8">
              <span className="dot red" />
              <span className="t-sub grow c2">Chưa báo / Làm lại</span>
              <span className="t-headline tnum">{kpi.notReported + kpi.failed}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="stat-grid" style={{ marginTop: 10 }}>
        <button type="button" className="stat" onClick={() => onFilter?.('done')}>
          <div className="stat-label">
            <Icon name="check" size={16} className="c-green" stroke={2.4} />
            Hoàn tất
          </div>
          <div className="stat-value tnum c-green">
            {kpi.done}
            <span className="stat-unit">/{kpi.total}</span>
          </div>
          <div className="t-foot c2 mt4">Đã duyệt {kpi.approved}</div>
        </button>

        <button type="button" className="stat" onClick={() => onFilter?.('incomplete')}>
          <div className="stat-label">
            <Icon name="clock" size={16} className="c-orange" stroke={2.2} />
            Chưa hoàn tất
          </div>
          <div className={`stat-value tnum${kpi.incomplete ? ' c-orange' : ''}`}>{kpi.incomplete}</div>
          <div className="t-foot c2 mt4">
            Chưa báo {kpi.notReported} · Xử lý {kpi.inProgress}
          </div>
        </button>

        <button type="button" className="stat" onClick={() => onFilter?.('diff')}>
          <div className="stat-label">
            <Icon name="plus" size={16} className="c-orange" stroke={2.4} />
            Tổng Dư
          </div>
          <div className={`stat-value tnum${kpi.surplus ? ' c-orange' : ''}`}>{kpi.surplus}</div>
          <div className="t-foot c2 mt4">{kpi.surplusAreas} khu vực có dư</div>
        </button>

        <button type="button" className="stat" onClick={() => onFilter?.('diff')}>
          <div className="stat-label">
            <Icon name="minus" size={16} className="c-red" stroke={2.4} />
            Tổng Thiếu
          </div>
          <div className={`stat-value tnum${kpi.shortage ? ' c-red' : ''}`}>{kpi.shortage}</div>
          <div className="t-foot c2 mt4">{kpi.shortageAreas} khu vực có thiếu</div>
        </button>
      </div>
    </>
  );
}

// ---------------- Chi tiết 1 đợt kiểm kê ----------------
type SessionFilter = 'all' | 'incomplete' | 'review' | 'diff' | 'done';

export function InventorySessionScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const cached = d.inventorySessions.find((x) => x.id === id);
  const { data: fetched, loading: sesLoading } = useDoc<InventorySession>('inventorySessions', cached ? null : id);
  const session = cached || fetched;
  const repsWatch = useWatch<InventoryReport>(
    'inventoryReports',
    s.storeCode ? [['storeCode', '==', s.storeCode], ['sessionId', '==', id]] : null,
  );
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [q, setQ] = useState('');

  if (!session && sesLoading) return <Page title="Đợt kiểm kê" large={false}><Loading /></Page>;
  if (!session) return <Page title="Đợt kiểm kê" large={false}><Empty icon="box" title="Không tìm thấy đợt kiểm kê" /></Page>;

  // Còn hẹn giờ gửi: người kiểm kê chưa xem được (mở từ link gửi sớm)
  if (isPending(session.showAt) && !s.isManager && session.createdBy !== s.auth?.uid)
    return (
      <Page title="Đợt kiểm kê" large={false}>
        <Empty icon="clock" title="Chưa đến giờ gửi" text={`Đợt kiểm kê này sẽ hiện lúc ${sendAtText(session.showAt!)}.`} />
      </Page>
    );

  const reports = repsWatch.data;
  const rows = sessionBoard(session, reports);
  const k = sessionKpi(session, reports);
  const canReview = s.can('review');
  const meUid = s.auth?.uid || '';
  const { uids: incUids, rows: incRows } = incompleteTargets(session, reports);

  const list = rows
    .filter((x) => {
      const okFilter =
        filter === 'all'
          ? true
          : filter === 'incomplete'
            ? isInventoryPending(x.report)
            : filter === 'review'
              ? isInventoryToReview(x.report)
              : filter === 'diff'
                ? !!x.report && (x.report.surplus > 0 || x.report.shortage > 0)
                : x.state === 'approved' || x.state === 'review' || x.state === 'retaken';
      if (!okFilter) return false;
      if (!q.trim()) return true;
      const names = x.area.ownerUids.map((u) => d.nameOf(u)).join(' ');
      return matches(`${x.area.name} ${names} ${x.report?.userName || ''} ${x.report?.note || ''}`, q);
    })
    .sort((a, b) => {
      if (filter === 'review') return Number(b.state === 'retaken') - Number(a.state === 'retaken');
      if (filter === 'diff') return (b.report?.shortage || 0) + (b.report?.surplus || 0) - ((a.report?.shortage || 0) + (a.report?.surplus || 0));
      return 0;
    });

  const nudgeIncomplete = async () => {
    if (!incUids.length) {
      ui.toast({ text: 'Các khu vực chưa hoàn tất chưa có người phụ trách', icon: 'warning', color: 'orange' });
      return;
    }
    const ok = await ui.confirm(
      `Nhắc ${incUids.length} người chưa hoàn tất?`,
      `${incRows.length} khu vực chưa hoàn tất trong đợt “${session.title}”.`,
      'Gửi nhắc',
    );
    if (!ok) return;
    await notify(incUids, session.storeCode, actor, {
      title: `Nhắc kiểm kê chưa hoàn tất · ${session.title}`,
      body: `${actor.name} nhắc nhóm bạn hoàn tất báo cáo kiểm kê${session.dueAt ? ` trước ${dueLabel(session.dueAt)}` : ''}.`,
      link: `inventory-session:${session.id}`,
      level: 'high',
    });
    ui.toast({ text: `Đã nhắc ${incUids.length} người`, icon: 'bell', color: 'orange' });
  };

  const copyKpi = async () => {
    const text = inventorySummaryText(session, reports, s.store?.name || `Kho ${s.storeCode}`, actor.name);
    try {
      await navigator.clipboard.writeText(text);
      ui.toast({ text: 'Đã chép báo cáo KPI, dán vào Zalo để gửi', icon: 'check', color: 'green' });
    } catch {
      const r = await shareText(text);
      if (r === 'copied') ui.toast({ text: 'Đã chép báo cáo KPI', icon: 'check', color: 'green' });
    }
  };

  const editSession = () => ui.sheet((c) => <NewSessionSheet editing={session} reports={reports} close={c} />);

  const menu = async () => {
    const v = await ui.actions(
      [
        ...(s.isManager
          ? [
              { label: 'Sửa đợt kiểm kê', value: 'edit', icon: 'pencil' },
              { label: 'Nhân bản đợt này', value: 'dup', icon: 'plusSquare' },
            ]
          : []),
        { label: 'Chép báo cáo KPI gửi Zalo', value: 'copy', icon: 'copy' },
        ...(s.isManager && session.status === 'open' ? [{ label: 'Thêm nhóm hàng vào đợt này', value: 'addArea', icon: 'plus' }] : []),
        ...(s.isManager
          ? [
              {
                label: session.status === 'open' ? 'Đóng đợt kiểm kê' : 'Mở lại đợt kiểm kê',
                value: 'toggle',
                icon: session.status === 'open' ? 'lock' : 'retake',
              },
              { label: 'Xoá đợt kiểm kê', value: 'del', icon: 'trash', destructive: true },
            ]
          : []),
      ],
      session.title,
    );
    if (v === 'copy') void copyKpi();
    if (v === 'edit') editSession();
    if (v === 'dup') ui.sheet((c) => <NewSessionSheet copy={session} close={c} onCreated={(id) => nav.push(<InventorySessionScreen id={id} />)} />);
    if (v === 'addArea') {
      ui.sheet((c) => (
        <InventoryNamePicker
          title="Thêm nhóm hàng vào đợt"
          taken={session.areas.map((a) => a.name)}
          doneLabel="Thêm"
          close={c}
          onDone={async (names) => {
            const exist = new Set(session.areas.map((a) => a.name.trim().toLowerCase()));
            const added: InventorySessionArea[] = [];
            for (const name of names) {
              if (exist.has(name.trim().toLowerCase())) continue;
              const matched = d.inventoryAreas.find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase());
              added.push({
                id: matched?.id || `ia-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
                name,
                ownerUids: matched ? [...matched.ownerUids] : [],
              });
            }
            if (!added.length) return;
            await updateInventorySession(session.id, { areas: [...session.areas, ...added] });
            ui.toast({ text: `Đã thêm ${added.length} nhóm hàng`, icon: 'check', color: 'green' });
          }}
        />
      ));
    }
    if (v === 'toggle') {
      const closing = session.status === 'open';
      if (await ui.confirm(closing ? 'Đóng đợt kiểm kê?' : 'Mở lại đợt kiểm kê?', closing ? 'Nhân viên sẽ không sửa được báo cáo sau khi đóng.' : 'Nhân viên có thể tiếp tục cập nhật báo cáo.', closing ? 'Đóng đợt' : 'Mở lại')) {
        await closeInventorySession(session, actor, closing);
        ui.toast({ text: closing ? 'Đã đóng đợt kiểm kê' : 'Đã mở lại đợt kiểm kê', icon: 'check', color: 'green' });
      }
    }
    if (v === 'del') {
      if (await ui.confirm('Xoá đợt kiểm kê này?', 'Thao tác này không thể hoàn tác.', 'Xoá', true)) {
        await deleteInventorySession(session.id);
        nav.pop();
      }
    }
  };

  const onRow = async (x: InventoryRow) => {
    const isOwner = x.area.ownerUids.includes(meUid);
    if (x.report) {
      nav.push(<InventoryReportDetailScreen id={x.report.id} />);
      return;
    }
    if (session.status === 'open' && isOwner && !s.isManager) {
      nav.push(<InventoryReportFormScreen session={session} area={x.area} />);
      return;
    }
    const acts = [
      ...(session.status === 'open' && (isOwner || s.isManager) ? [{ label: 'Gửi báo cáo kiểm kê', value: 'submit', icon: 'photo' }] : []),
      ...(canReview && !isPending(session.showAt) && x.area.ownerUids.length ? [{ label: `Nhắc nhóm phụ trách (${x.area.ownerUids.length} người)`, value: 'nudge', icon: 'bell' }] : []),
      ...(s.isManager && session.status === 'open'
        ? [
            { label: 'Đổi nhóm người phụ trách', value: 'owners', icon: 'people' },
            { label: 'Bỏ nhóm hàng khỏi đợt này', value: 'remove', icon: 'trash', destructive: true },
          ]
        : []),
    ];
    if (!acts.length) return;
    const v = await ui.actions(acts, `${x.area.name} · Chưa báo cáo`);
    await act(x, v);
  };

  const act = async (x: InventoryRow, v: string | null) => {
    if (v === 'submit') nav.push(<InventoryReportFormScreen session={session} area={x.area} />);
    if (v === 'nudge') {
      await notify(x.area.ownerUids, session.storeCode, actor, {
        title: `Nhắc kiểm kê · ${x.area.name}`,
        body: `Khu vực ${x.area.name} (${session.title}) chưa báo cáo kiểm kê.`,
        link: `inventory-session:${session.id}`,
        level: 'high',
      });
      ui.toast({ text: 'Đã gửi nhắc nhở', icon: 'bell', color: 'orange' });
    }
    if (v === 'owners') {
      ui.sheet((c) => (
        <PersonPicker
          title={`Người phụ trách · ${x.area.name}`}
          people={d.active}
          selected={x.area.ownerUids}
          multi
          allowNone
          close={c}
          onDone={async (uids) => {
            await updateInventorySession(session.id, {
              areas: session.areas.map((a) => (a.id === x.area.id ? { ...a, ownerUids: uids } : a)),
            });
            ui.toast({ text: 'Đã cập nhật nhóm phụ trách', icon: 'check', color: 'green' });
          }}
        />
      ));
    }
    if (v === 'remove') {
      if (await ui.confirm(`Bỏ “${x.area.name}” khỏi đợt này?`, undefined, 'Bỏ', true)) {
        await updateInventorySession(session.id, { areas: session.areas.filter((a) => a.id !== x.area.id) });
        ui.toast({ text: `Đã bỏ ${x.area.name}`, icon: 'trash' });
      }
    }
  };

  // Vuốt trái trên từng khu vực: chưa báo cáo thì nhắc, đổi người, bỏ khỏi đợt; đã báo cáo thì duyệt
  const swipe = (x: InventoryRow): SwipeAction[] => {
    const r = x.report;
    if (r)
      return canReview && isInventoryToReview(r)
        ? [{ label: 'Duyệt', icon: 'check', color: 'green', onClick: () => void passInventoryReport(ui, r, session, actor) }]
        : [];
    const edit = s.isManager && session.status === 'open';
    return [
      ...(canReview && session.status === 'open' && !isPending(session.showAt) && x.area.ownerUids.some((u) => u !== actor.uid) ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'orange', onClick: () => void act(x, 'nudge') }] : []),
      ...(edit
        ? [
            { label: 'Đổi người', icon: 'people' as const, color: 'blue', onClick: () => void act(x, 'owners') },
            { label: 'Bỏ', icon: 'trash' as const, color: 'red', onClick: () => void act(x, 'remove') },
          ]
        : []),
    ];
  };

  const kickerParts = [
    session.status === 'closed' ? `Đã đóng · ${stamp(session.closedAt || session.createdAt).slice(0, 10)}` : 'Đang mở',
    session.startAt ? `Bắt đầu ${vnTime(session.startAt)} ${dm(session.startAt)}` : '',
    session.dueAt && session.status === 'open' ? `Hạn ${dueLabel(session.dueAt)}` : '',
  ].filter(Boolean);

  return (
    <Page
      title={session.title}
      kicker={kickerParts.join(' · ')}
      large={false}
      right={
        <>
          {s.isManager && (
            <button className="glass-btn icon" aria-label="Sửa đợt kiểm kê" onClick={editSession}>
              <Icon name="pencil" size={18} />
            </button>
          )}
          <button className="glass-btn icon" aria-label="Tuỳ chọn đợt kiểm kê" onClick={menu}>
            <Icon name="ellipsis" size={20} />
          </button>
        </>
      }
    >
      {isPending(session.showAt) && (
        <Section>
          <ScheduledNotice
            at={session.showAt}
            who="Người kiểm kê"
            onSendNow={
              s.isManager
                ? async () => {
                    if (!(await ui.confirm('Gửi đợt kiểm kê ngay?', 'Người phụ trách các nhóm hàng thấy đợt này và nhận thông báo liền.', 'Gửi ngay'))) return;
                    try {
                      await releaseInventorySession(session, actor);
                      ui.toast({ text: 'Đã gửi đợt kiểm kê', icon: 'send', color: 'green' });
                    } catch (e) {
                      ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
                    }
                  }
                : undefined
            }
          />
        </Section>
      )}
      {session.note && (
        <Section>
          <div className="card t-sub">{session.note}</div>
        </Section>
      )}

      <Section>
        <InventoryKpiCard kpi={k} onFilter={setFilter} />
        {k.retaken > 0 && (
          <button type="button" className="rep-retaken-note" onClick={() => setFilter('review')}>
            <Icon name="retake" size={15} stroke={2.4} />
            <span className="grow">{k.retaken} khu vực đã cập nhật lại — chờ duyệt</span>
            <Icon name="chevronRight" size={15} stroke={2.4} />
          </button>
        )}
        <div className="row gap8 mt12">
          {canReview && session.status === 'open' && !isPending(session.showAt) && k.incomplete > 0 && (
            <button className="btn tinted grow" onClick={nudgeIncomplete}>
              <Icon name="bell" size={18} />
              Nhắc chưa hoàn tất ({incUids.length})
            </button>
          )}
          <button className="btn gray" onClick={copyKpi}>
            <Icon name="copy" size={18} />
            Chép KPI
          </button>
        </div>
      </Section>

      <div style={{ padding: '14px 16px 0' }}>
        <SearchBar value={q} onChange={setQ} placeholder="Tìm khu vực, người phụ trách, ghi chú" />
      </div>
      <div className="chip-row" style={{ marginTop: 10 }}>
        {(
          [
            ['all', `Tất cả ${rows.length}`],
            ['incomplete', `Chưa hoàn tất ${k.incomplete}`],
            ['review', `Chờ duyệt ${k.pendingReview}`],
            ['diff', `Có dư/thiếu ${rows.filter((x) => x.report && (x.report.surplus > 0 || x.report.shortage > 0)).length}`],
            ['done', `Hoàn tất ${k.done}`],
          ] as [SessionFilter, string][]
        ).map(([key, label]) => (
          <button key={key} className={`chip${filter === key ? ' on' : ''}`} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>

      <Section style={{ paddingTop: 12 }}>
        {list.length ? (
          <Group cards>
            {list.map((x) => {
              const st = INV_STATE_META[x.state];
              const r = x.report;
              const owners = x.area.ownerUids.map((u) => d.nameOf(u)).filter(Boolean);
              const diffParts = r
                ? [r.surplus ? `Dư ${r.surplus}` : '', r.shortage ? `Thiếu ${r.shortage}` : ''].filter(Boolean).join(' · ') || 'Không lệch'
                : '';
              return (
                <SwipeRow key={x.area.id} actions={swipe(x)}>
                  <Cell
                    leading={
                      r ? (
                        <div className="thumb" style={{ width: 52, height: 52, position: 'relative' }}>
                          <Img src={r.photos[0]?.thumbUrl || r.photos[0]?.url} />
                          {x.state === 'retaken' && <span className="rep-retaken-tag">Lần {r.attempt}</span>}
                        </div>
                      ) : (
                        <div className="thumb" style={{ width: 52, height: 52, display: 'grid', placeItems: 'center', color: 'var(--label-3)' }}>
                          <Icon name="box" size={22} />
                        </div>
                      )
                    }
                    sepInset={80}
                    title={x.area.name}
                    sub={
                      r
                        ? `${diffParts}${r.issuePhotos?.length ? ` · ${r.issuePhotos.length} phát sinh` : ''} · ${r.userName} ${vnTime(r.updatedAt)}`
                        : owners.length
                          ? `${owners.length} người: ${owners.join(', ')}`
                          : 'Chưa phân công'
                    }
                    trailing={
                      <Pill sm color={st.color} icon={x.state === 'retaken' ? 'retake' : undefined}>
                        {st.label}
                      </Pill>
                    }
                    onClick={() => void onRow(x)}
                  />
                </SwipeRow>
              );
            })}
          </Group>
        ) : (
          <Empty icon={q.trim() ? 'search' : 'check'} title={q.trim() ? 'Không tìm thấy' : 'Không có mục nào'} />
        )}
      </Section>
    </Page>
  );
}

// ---------------- Tab Thống kê KPI tổng hợp ----------------
function InventoryStatsTab() {
  const d = useStoreData();
  const nav = useNav();
  const swipe = useSessionSwipe();
  const [scope, setScope] = useState<'all' | 'open' | 'closed'>('all');
  const sessions = d.inventorySessions.filter((x) => (scope === 'all' ? true : x.status === scope));
  const kpi = useMemo(() => aggregateInventoryKpi(sessions, d.inventoryReports), [sessions, d.inventoryReports]);

  if (!d.inventorySessions.length) {
    return <Empty icon="chart" title="Chưa có dữ liệu KPI kiểm kê" text="Mở đợt kiểm kê đầu tiên để theo dõi các thẻ KPI tiến độ, dư và thiếu." />;
  }

  return (
    <>
      <Section>
        <Segmented
          fill
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: `Tất cả (${d.inventorySessions.length})` },
            { value: 'open', label: 'Đang mở' },
            { value: 'closed', label: 'Đã đóng' },
          ]}
        />
      </Section>

      <Section>
        <InventoryKpiCard kpi={kpi} />
      </Section>

      <Section title={`Chi tiết theo đợt (${sessions.length})`} small>
        {sessions.length ? (
          <Group cards>
            {sessions.map((ses) => {
              const k = sessionKpi(ses, d.inventoryReports);
              return (
                <SwipeRow key={ses.id} actions={swipe(ses)}>
                  <Cell
                    leading={
                      <Ring value={k.done} total={k.total || 1} size={42} width={5} color={k.incomplete ? 'var(--orange)' : 'var(--green)'}>
                        <span className="t-cap2 semibold tnum">{k.progressPct}%</span>
                      </Ring>
                    }
                    sepInset={70}
                    title={ses.title}
                    sub={`Hoàn tất ${k.done}/${k.total} · Chưa xong ${k.incomplete} · Dư ${k.surplus} · Thiếu ${k.shortage}`}
                    trailing={<Pill sm color={ses.status === 'open' ? 'blue' : 'gray'}>{ses.status === 'open' ? 'Đang mở' : 'Đã đóng'}</Pill>}
                    chevron
                    onClick={() => nav.push(<InventorySessionScreen id={ses.id} />)}
                  />
                </SwipeRow>
              );
            })}
          </Group>
        ) : (
          <Empty icon="chart" title="Không có đợt nào trong mục này" />
        )}
      </Section>
    </>
  );
}

/** Hạn hoàn tất mặc định: 21:00 ngày bắt đầu; bắt đầu từ 21:00 trở đi thì 21:00 hôm sau */
function defaultInventoryDue(startAt: number): number {
  const sameDay = vnAt(vnDate(startAt), '21:00');
  return sameDay > startAt ? sameDay : vnAt(vnDate(startAt + 86400000), '21:00');
}

// ---------------- Tạo đợt kiểm kê mới (từ kỳ mẫu hoặc tuỳ chỉnh) ----------------
export function NewSessionSheet({
  template,
  editing,
  copy,
  reports = [],
  close,
  onCreated,
}: {
  template?: InventoryTemplate;
  /** Nhân bản một đợt đã có: chép tên, ghi chú, nhóm hàng, người phụ trách; ngày đã qua được dời sang hôm nay/ngày mai */
  copy?: InventorySession;
  /** Sửa đợt kiểm kê đã mở (tên, ngày giờ, hạn, ghi chú, nhóm hàng, người phụ trách) */
  editing?: InventorySession;
  /** Báo cáo đã gửi của đợt đang sửa: cảnh báo trước khi bỏ nhóm hàng đã có báo cáo */
  reports?: InventoryReport[];
  close: () => void;
  onCreated?: (id: string) => void;
}) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const today = vnDate();
  // Bản sao: giờ bắt đầu giữ nguyên, ngày đã qua dời sang hôm nay/ngày mai; hạn giữ khoảng cách so với lúc bắt đầu
  // (đợt gốc lỡ có hạn trước giờ bắt đầu thì bản sao lấy hạn mặc định sau giờ bắt đầu)
  const copyStart = copy?.startAt ? rollForward(copy.startAt) : null;
  const copyDue = copy?.dueAt
    ? copy.startAt && copyStart
      ? copy.dueAt > copy.startAt
        ? copyStart + (copy.dueAt - copy.startAt)
        : defaultInventoryDue(copyStart)
      : rollForward(copy.dueAt)
    : null;
  const initialStartDate = editing?.startAt
    ? vnDate(editing.startAt)
    : copyStart
      ? vnDate(copyStart)
      : copyDue
        ? vnDate(copyDue)
        : template
          ? suggestedTemplateDate(template, today)
          : today;
  const initialStartTime = editing?.startAt ? vnTime(editing.startAt) : copyStart ? vnTime(copyStart) : template?.startTime || '06:30';
  const [startDate, setStartDate] = useState(initialStartDate);
  const [startTime, setStartTime] = useState(initialStartTime);
  const [title, setTitle] = useState(() => {
    if (editing) return editing.title;
    if (copy) {
      // Tên có ghi ngày cũ (VD "· 01/12"): đổi sang ngày mới
      const oldDay = copy.startAt ? dm(copy.startAt) : copy.dueAt ? dm(copy.dueAt) : '';
      return oldDay && copy.title.includes(oldDay) ? copy.title.split(oldDay).join(dm(initialStartDate)) : copy.title;
    }
    return template ? templateSessionTitle(template, initialStartDate) : `Kiểm kê ${dm(today)}`;
  });
  const [titleTouched, setTitleTouched] = useState(!!editing || !!copy);
  const [note, setNote] = useState(editing?.note || copy?.note || '');
  // Hạn luôn sau giờ bắt đầu (đợt đang sửa giữ hạn đã lưu, sai thì báo để sửa)
  const initialStartAt = vnAt(initialStartDate, initialStartTime);
  const initialDueAt = editing?.dueAt || (copyDue && copyDue > initialStartAt ? copyDue : defaultInventoryDue(initialStartAt));
  const [dueDate, setDueDate] = useState(vnDate(initialDueAt));
  const [dueTime, setDueTime] = useState(vnTime(initialDueAt));
  const [useDue, setUseDue] = useState(editing ? !!editing.dueAt : copy ? !!copy.dueAt : true);
  // Hẹn giờ gửi: chỉ chọn khi mở đợt mới hoặc đợt còn đang hẹn
  const wasPending = isPending(editing?.showAt);
  const [showAt, setShowAt] = useState<number | null>(wasPending ? editing!.showAt! : null);
  const [items, setItems] = useState<(InventorySessionArea & { picked: boolean })[]>(() => {
    const byName = new Map(d.inventoryAreas.map((a) => [a.name.trim().toLowerCase(), a]));
    if (editing) return editing.areas.map((a) => ({ ...a, ownerUids: [...a.ownerUids], picked: true }));
    if (copy) {
      // Người đã nghỉ/không còn trong kho thì bỏ khỏi danh sách phụ trách
      const live = new Set(d.active.map((m) => m.uid));
      return copy.areas.map((a) => ({ id: a.id, name: a.name, ownerUids: a.ownerUids.filter((u) => live.has(u)), picked: true }));
    }
    if (template) {
      return template.areas.map((name, i) => {
        const matched = byName.get(name.trim().toLowerCase());
        return {
          id: matched?.id || `tpl-${template.id}-${i}-${Date.now().toString(36)}`,
          name,
          ownerUids: matched ? [...matched.ownerUids] : [],
          picked: true,
        };
      });
    }
    return d.inventoryAreas
      .filter((a) => a.active)
      .map((a) => ({ id: a.id, name: a.name, ownerUids: [...a.ownerUids], picked: true }));
  });
  const [busy, setBusy] = useState(false);

  const selected = items.filter((x) => x.picked);

  const startAtNow = startDate ? vnAt(startDate, startTime || '06:30') : null;
  const dueAtNow = useDue && dueDate ? vnAt(dueDate, dueTime || '21:00') : null;
  const dueProblem = startAtNow && dueAtNow && dueAtNow <= startAtNow ? 'Hạn hoàn tất phải sau giờ bắt đầu' : null;

  /** Hạn đang trước (hoặc trùng) giờ bắt đầu: dời sang hạn mặc định sau giờ bắt đầu */
  const dueAfter = (date: string, time: string, dDate = dueDate, dTime = dueTime) => {
    const st = vnAt(date, time || '06:30');
    if (vnAt(dDate, dTime || '21:00') > st) return { dDate, dTime };
    const n = defaultInventoryDue(st);
    return { dDate: vnDate(n), dTime: vnTime(n) };
  };

  const onStartChange = (date: string, time: string) => {
    if (!date || !time) return;
    // Hạn cùng ngày bắt đầu (hoặc đã trước ngày mới) đi theo ngày mới; hạn không bao giờ trước giờ bắt đầu
    const { dDate, dTime } = dueAfter(date, time, dueDate < date || dueDate === startDate ? date : dueDate);
    setStartDate(date);
    setStartTime(time);
    setDueDate(dDate);
    setDueTime(dTime);
    if (template && !titleTouched && date !== startDate) setTitle(templateSessionTitle(template, date));
  };

  const toggleDue = () => {
    if (!useDue && startDate) {
      const { dDate, dTime } = dueAfter(startDate, startTime);
      setDueDate(dDate);
      setDueTime(dTime);
    }
    setUseDue((v) => !v);
  };

  const addAreas = () => {
    const byName = new Map(d.inventoryAreas.map((a) => [a.name.trim().toLowerCase(), a]));
    ui.sheet((c) => (
      <InventoryNamePicker
        title="Thêm nhóm hàng kiểm kê"
        taken={items.map((x) => x.name)}
        doneLabel="Thêm"
        close={c}
        onDone={(names) => {
          const curNames = new Set(items.map((x) => x.name.trim().toLowerCase()));
          const added: (InventorySessionArea & { picked: boolean })[] = [];
          for (const name of names) {
            if (curNames.has(name.trim().toLowerCase())) continue;
            const matched = byName.get(name.trim().toLowerCase());
            added.push({
              id: matched?.id || `ia-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              name,
              ownerUids: matched ? [...matched.ownerUids] : [],
              picked: true,
            });
          }
          if (added.length) setItems((x) => [...x, ...added]);
        }}
      />
    ));
  };

  const editOwners = (idx: number) => {
    const it = items[idx];
    ui.sheet((c) => (
      <PersonPicker
        title={`Phụ trách · ${it.name}`}
        people={d.active}
        selected={it.ownerUids}
        multi
        allowNone
        close={c}
        onDone={(uids) => setItems((xs) => xs.map((a, k) => (k === idx ? { ...a, ownerUids: uids, picked: true } : a)))}
      />
    ));
  };

  const save = async () => {
    if (!title.trim() || !selected.length || !s.storeCode || busy) return;
    if (editing) {
      // Bỏ nhóm hàng đã có báo cáo: báo cáo vẫn được giữ, nhưng không còn tính trong đợt này
      const keptIds = new Set(selected.map((x) => x.id));
      const lost = editing.areas.filter((a) => !keptIds.has(a.id) && reports.some((r) => r.sessionId === editing.id && r.areaId === a.id));
      if (
        lost.length &&
        !(await ui.confirm(
          `Bỏ ${lost.length} nhóm hàng đã có báo cáo?`,
          `${lost.map((a) => a.name).join(', ')} sẽ không còn tính trong đợt này.`,
          'Vẫn lưu',
          true,
        ))
      )
        return;
    }
    setBusy(true);
    try {
      // Đồng bộ các nhóm hàng mới (nếu có phân công) vào danh mục khu vực kiểm kê của kho để lần sau tự nhớ người phụ trách
      const byName = new Map(d.inventoryAreas.map((a) => [a.name.trim().toLowerCase(), a]));
      const finalAreas: InventorySessionArea[] = [];
      let order = d.inventoryAreas.length;
      // Nhóm hàng vốn có trong đợt giữ nguyên mã: báo cáo đã gửi vẫn khớp
      const kept = new Set((editing?.areas || []).map((a) => a.id));
      for (const it of selected) {
        if (kept.has(it.id)) {
          finalAreas.push({ id: it.id, name: it.name, ownerUids: it.ownerUids });
          continue;
        }
        const matched = byName.get(it.name.trim().toLowerCase());
        if (matched) {
          finalAreas.push({ id: matched.id, name: it.name, ownerUids: it.ownerUids });
          if (it.ownerUids.length && !matched.ownerUids.length) {
            void saveInventoryArea({ id: matched.id, storeCode: s.storeCode, ownerUids: it.ownerUids }).catch(() => {});
          }
        } else {
          const newId = await saveInventoryArea({
            storeCode: s.storeCode,
            name: it.name,
            ownerUids: it.ownerUids,
            order: order++,
          });
          finalAreas.push({ id: newId, name: it.name, ownerUids: it.ownerUids });
        }
      }

      const startAt = startAtNow;
      const dueAt = dueAtNow;
      if (editing) {
        await updateInventorySession(editing.id, { title: title.trim(), note: note.trim(), startAt, dueAt, areas: finalAreas, ...(wasPending ? { showAt } : {}) });
        // Tắt hẹn giờ của đợt đang hẹn: gửi ngay cho người phụ trách
        if (wasPending && !showAt) {
          await releaseInventorySession({ ...editing, title: title.trim(), note: note.trim(), startAt, dueAt, areas: finalAreas }, actor);
          ui.toast({ text: 'Đã gửi đợt kiểm kê', icon: 'send', color: 'green' });
          close();
          return;
        }
        // Báo cho người mới được phân công trong đợt (đợt còn hẹn: đến giờ máy chủ báo chung)
        const before = new Set(editing.areas.flatMap((a) => a.ownerUids));
        const added = [...new Set(finalAreas.flatMap((a) => a.ownerUids))].filter((u) => u && !before.has(u));
        if (added.length && !showAt) {
          void notify(added, s.storeCode, actor, {
            title: `Đợt kiểm kê · ${title.trim()}`,
            body: `${actor.name} vừa phân công bạn kiểm kê trong đợt này${startAt ? ` · Bắt đầu ${vnTime(startAt)} ${dm(startAt)}` : ''}.`,
            link: `inventory-session:${editing.id}`,
            level: 'high',
          }).catch(() => {});
        }
        ui.toast({ text: 'Đã lưu thay đổi đợt kiểm kê', icon: 'check', color: 'green' });
        close();
        return;
      }
      const id = await createInventorySession(
        {
          storeCode: s.storeCode,
          title,
          note,
          startAt,
          dueAt,
          showAt,
          templateId: template?.id || copy?.templateId || null,
          areas: finalAreas,
        },
        actor,
      );
      ui.toast({
        text: showAt ? `Đã hẹn gửi lúc ${sendAtText(showAt)}` : copy ? 'Đã tạo bản sao đợt kiểm kê' : `Đã mở đợt “${title.trim()}”`,
        icon: showAt ? 'send' : 'check',
        color: 'green',
      });
      close();
      onCreated?.(id);
    } catch (e) {
      ui.alert({ title: editing ? 'Chưa lưu được đợt kiểm kê' : 'Chưa mở được đợt kiểm kê', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead
        title={editing ? 'Sửa đợt kiểm kê' : copy ? 'Nhân bản đợt kiểm kê' : template ? 'Tạo từ kỳ kiểm kê mẫu' : 'Mở đợt kiểm kê mới'}
        onCancel={close}
        doneLabel={editing ? 'Lưu' : showAt ? 'Hẹn gửi' : 'Mở đợt'}
        doneDisabled={!title.trim() || !selected.length || !!dueProblem || !!sendAtProblem(showAt, dueAtNow, undefined, 'hạn hoàn tất')}
        busy={busy}
        onDone={save}
      />
      <div className="sheet-body">
        <Section
          title="Thông tin đợt kiểm kê"
          small
          footer={
            editing
              ? 'Báo cáo đã gửi của các nhóm hàng vẫn được giữ nguyên.'
              : copy
                ? 'Đợt gốc giữ nguyên. Bản sao là đợt mới, chưa có báo cáo nào.'
                : template
                  ? 'Kỳ kiểm kê mẫu vẫn được giữ nguyên để áp dụng lại cho các tháng sau.'
                  : undefined
          }
        >
          <Group>
            <div className="field">
              <label>Tên đợt</label>
              <input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
                placeholder="VD: KK ĐỊNH KỲ TUẦN 1 · 08/12"
              />
            </div>
            <div className="field">
              <label>Ngày bắt đầu</label>
              <input type="date" value={startDate} onChange={(e) => onStartChange(e.target.value, startTime)} />
            </div>
            <div className="field">
              <label>Giờ bắt đầu</label>
              <input type="time" value={startTime} onChange={(e) => onStartChange(startDate, e.target.value)} />
            </div>
            <div className="field">
              <label>Ghi chú</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Hướng dẫn chung (tuỳ chọn)" />
            </div>
            <Cell title="Đặt hạn hoàn tất" trailing={<Check on={useDue} />} onClick={toggleDue} />
            {useDue && (
              <>
                <div className="field">
                  <label>Ngày hạn</label>
                  <input type="date" value={dueDate} min={startDate} onChange={(e) => setDueDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>Giờ hạn</label>
                  <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
                </div>
                {dueProblem && <div className="field-hint c-red" style={{ padding: '8px 16px 10px' }}>{dueProblem}</div>}
              </>
            )}
          </Group>
        </Section>

        {(!editing || wasPending) && (
          <SendTimeSection
            value={showAt}
            onChange={setShowAt}
            dueAt={dueAtNow}
            dueWord="hạn hoàn tất"
            defaultAt={startAtNow}
            who="Người kiểm kê"
            what="đợt kiểm kê này"
            offText={editing ? 'Tắt hẹn giờ rồi bấm Lưu: gửi ngay cho người phụ trách.' : undefined}
          />
        )}

        <Section
          title={`Nhóm hàng kiểm kê (${selected.length}/${items.length})`}
          small
          action="+ Thêm nhóm"
          onAction={addAreas}
          footer="Có thể bỏ chọn để bớt nhóm hàng, bấm + Thêm nhóm để bổ sung, hoặc bấm nút chọn người bên phải để phân công nhiều người làm chung."
        >
          {items.length ? (
            <Group>
              {items.map((it, idx) => (
                <div key={it.id} className="cell" style={{ ['--sep-inset' as string]: '54px' }}>
                  <button
                    type="button"
                    className="row gap12 grow"
                    style={{ textAlign: 'left', minWidth: 0 }}
                    onClick={() => setItems((xs) => xs.map((a, k) => (k === idx ? { ...a, picked: !a.picked } : a)))}
                  >
                    <Check on={it.picked} />
                    <div className="cell-body">
                      <div className="cell-title">{it.name}</div>
                      <div className="cell-sub ellipsis">
                        {it.ownerUids.length ? `${it.ownerUids.length} người: ${it.ownerUids.map((u) => d.nameOf(u)).join(', ')}` : 'Chưa chọn người phụ trách'}
                      </div>
                    </div>
                  </button>
                  <button type="button" className="btn sm gray" onClick={() => editOwners(idx)}>
                    <Icon name="people" size={15} />
                    {it.ownerUids.length || '+'}
                  </button>
                </div>
              ))}
            </Group>
          ) : (
            <div className="card center">
              <div className="t-sub c2">Chưa có nhóm hàng nào được chọn.</div>
              <button type="button" className="btn sm tinted mt12" onClick={addAreas}>
                Chọn từ danh mục mặc định
              </button>
            </div>
          )}
        </Section>
      </div>
    </>
  );
}

// ---------------- Chỉnh sửa kỳ kiểm kê mẫu ----------------
function TemplateEditorSheet({
  template,
  all,
  close,
  onSave,
}: {
  template?: InventoryTemplate;
  all: InventoryTemplate[];
  close: () => void;
  onSave: (next: InventoryTemplate[]) => Promise<void>;
}) {
  const ui = useUI();
  const isNew = !template;
  const [title, setTitle] = useState(template?.title || `KK ĐỊNH KỲ TUẦN ${all.length + 1}`);
  const [weekOfMonth, setWeekOfMonth] = useState(template?.weekOfMonth ?? 0);
  const [weekday, setWeekday] = useState(template?.weekday ?? 2);
  const [startTime, setStartTime] = useState(template?.startTime || '06:30');
  const [areas, setAreas] = useState<string[]>(() => [...(template?.areas || [])]);
  const [busy, setBusy] = useState(false);

  const addGroups = () => {
    ui.sheet((c) => (
      <InventoryNamePicker
        title="Thêm nhóm hàng vào kỳ mẫu"
        taken={areas}
        doneLabel="Thêm"
        close={c}
        onDone={(names) => {
          const cur = new Set(areas.map((x) => x.trim().toLowerCase()));
          const added = names.filter((n) => !cur.has(n.trim().toLowerCase()));
          if (added.length) setAreas((x) => [...x, ...added]);
        }}
      />
    ));
  };

  const save = async () => {
    if (!title.trim() || !areas.length || busy) return;
    setBusy(true);
    try {
      const entry: InventoryTemplate = {
        id: template?.id || `kk-${Date.now().toString(36)}`,
        title: title.trim(),
        weekOfMonth,
        weekday,
        startTime: startTime || '06:30',
        areas,
      };
      const next = isNew ? [...all, entry] : all.map((t) => (t.id === entry.id ? entry : t));
      await onSave(next);
      close();
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!template) return;
    if (!(await ui.confirm(`Xoá kỳ mẫu “${template.title}”?`, 'Các đợt kiểm kê đã tạo trước đây không bị ảnh hưởng.', 'Xoá', true))) return;
    setBusy(true);
    try {
      await onSave(all.filter((t) => t.id !== template.id));
      close();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead
        title={isNew ? 'Thêm kỳ kiểm kê mẫu' : 'Sửa kỳ kiểm kê mẫu'}
        onCancel={close}
        doneLabel="Lưu"
        doneDisabled={!title.trim() || !areas.length}
        busy={busy}
        onDone={save}
      />
      <div className="sheet-body">
        <Section title="Lịch & thời gian mặc định" small>
          <Group>
            <div className="field">
              <label>Tên kỳ mẫu</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: KK ĐỊNH KỲ TUẦN 1" />
            </div>
            <Cell
              title="Tuần trong tháng"
              detail={weekOfMonth ? `Tuần ${weekOfMonth}` : 'Không cố định'}
              chevron
              onClick={async () => {
                const v = await ui.actions(
                  [
                    { label: 'Tuần 1 của tháng', value: '1', icon: weekOfMonth === 1 ? 'check' : undefined },
                    { label: 'Tuần 2 của tháng', value: '2', icon: weekOfMonth === 2 ? 'check' : undefined },
                    { label: 'Tuần 3 của tháng', value: '3', icon: weekOfMonth === 3 ? 'check' : undefined },
                    { label: 'Tuần 4 của tháng', value: '4', icon: weekOfMonth === 4 ? 'check' : undefined },
                    { label: 'Không cố định tuần', value: '0', icon: weekOfMonth === 0 ? 'check' : undefined },
                  ],
                  'Tuần áp dụng trong tháng',
                );
                if (v !== null) setWeekOfMonth(Number(v));
              }}
            />
            <Cell
              title="Ngày bắt đầu mặc định"
              detail={INV_WEEKDAY_LABEL[weekday] || 'Thứ 3'}
              chevron
              onClick={async () => {
                const v = await ui.actions(
                  [1, 2, 3, 4, 5, 6, 7].map((d) => ({ label: INV_WEEKDAY_LABEL[d], value: String(d), icon: weekday === d ? 'check' : undefined })),
                  'Chọn thứ bắt đầu',
                );
                if (v) setWeekday(Number(v));
              }}
            />
            <div className="field">
              <label>Giờ bắt đầu</label>
              <input type="time" value={startTime} onChange={(e) => e.target.value && setStartTime(e.target.value)} />
            </div>
          </Group>
        </Section>

        <Section
          title={`Nhóm hàng trong kỳ (${areas.length})`}
          small
          action="+ Thêm nhóm"
          onAction={addGroups}
          footer="Có thể thêm nhóm hàng từ danh mục 31 nhóm mặc định, tạo nhóm mới hoặc bỏ bớt nhóm không cần."
        >
          <Group>
            {areas.map((name, i) => (
              <Cell
                key={`${name}-${i}`}
                leading={<span className="t-sub c2 tnum" style={{ width: 22 }}>{i + 1}.</span>}
                sepInset={50}
                title={name}
                trailing={
                  <button
                    type="button"
                    className="btn sm gray"
                    onClick={() => setAreas((x) => x.filter((_, k) => k !== i))}
                  >
                    Bỏ
                  </button>
                }
              />
            ))}
            {!areas.length && <Cell title={<span className="c2">Chưa có nhóm hàng nào</span>} />}
          </Group>
        </Section>

        {!isNew && all.length > 1 && (
          <Section>
            <Group>
              <Cell destructive centered title="Xoá kỳ mẫu này" onClick={() => void del()} />
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}
