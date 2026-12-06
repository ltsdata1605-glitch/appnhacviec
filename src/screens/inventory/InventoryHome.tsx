// Kiểm kê theo từng đợt: danh sách đợt, khu vực của tôi, KPI tiến độ hoàn tất/chưa hoàn tất/dư/thiếu, nhắc nhở chưa hoàn tất.
import { useMemo, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Check, Empty, Group, Img, Loading, Pill, Ring, SearchBar, Section, Segmented, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { matches } from '../../lib/text';
import { dm, dueLabel, stamp, vnAt, vnDate, vnTime } from '../../lib/time';
import {
  INV_STATE_META,
  aggregateInventoryKpi,
  incompleteTargets,
  inventorySummaryText,
  isInventoryPending,
  isInventoryToReview,
  sessionBoard,
  sessionKpi,
  type InventoryKpi,
  type InventoryRow,
} from '../../lib/inventory';
import {
  closeInventorySession,
  createInventorySession,
  deleteInventorySession,
  notify,
  saveErrorText,
  saveInventoryArea,
  updateInventorySession,
} from '../../lib/actions';
import { shareText } from '../../lib/cashExport';
import { PersonPicker, useActor } from '../shared';
import { InventoryAreasScreen } from './InventoryAreas';
import { InventoryReportFormScreen } from './InventoryReportForm';
import { InventoryReportDetailScreen } from './InventoryReportDetail';
import type { InventoryReport, InventorySession, InventorySessionArea } from '../../lib/types';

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
    for (const ses of d.inventorySessions.filter((x) => x.status === 'open')) {
      for (const row of sessionBoard(ses, d.inventoryReports)) {
        if (row.area.ownerUids.includes(me.uid) && isInventoryPending(row.report)) n++;
      }
    }
    return n;
  }, [d.inventorySessions, d.inventoryReports, me]);

  const openNew = () => ui.sheet((c) => <NewSessionSheet close={c} onCreated={(id) => nav.push(<InventorySessionScreen id={id} />)} />);

  return (
    <Page
      title="Kiểm kê"
      large={false}
      right={
        s.isManager ? (
          <>
            <button className="glass-btn icon" aria-label="Khu vực Kiểm kê" onClick={() => nav.push(<InventoryAreasScreen />)}>
              <Icon name="sliders" size={20} />
            </button>
            <button className="glass-btn icon prominent" aria-label="Mở đợt kiểm kê mới" onClick={openNew}>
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

// ---------------- Danh sách các đợt kiểm kê ----------------
function SessionsList({ onNew }: { onNew: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  if (d.loading) return <SkeletonList rows={3} />;
  const open = d.inventorySessions.filter((x) => x.status === 'open');
  const closed = d.inventorySessions.filter((x) => x.status === 'closed');

  if (!d.inventorySessions.length) {
    return (
      <Empty
        icon="box"
        title="Chưa có đợt kiểm kê"
        text={
          s.isManager
            ? 'Mở đợt kiểm kê mới để phân khu (có thể giao nhiều người làm chung) và theo dõi tiến độ hoàn tất, dư, thiếu.'
            : 'Khi quản lý mở đợt kiểm kê mới, danh sách khu vực cần báo cáo sẽ hiện ở đây.'
        }
        action={
          s.isManager ? (
            <button className="btn" onClick={onNew}>
              Mở đợt kiểm kê mới
            </button>
          ) : undefined
        }
      />
    );
  }

  const row = (ses: InventorySession) => {
    const k = sessionKpi(ses, d.inventoryReports);
    return (
      <Cell
        key={ses.id}
        leading={
          <Ring value={k.done} total={k.total || 1} size={42} width={5} color={ses.status === 'closed' ? 'var(--green)' : 'var(--tint)'}>
            <span className="t-cap2 semibold tnum">{k.progressPct}%</span>
          </Ring>
        }
        sepInset={70}
        title={ses.title}
        sub={
          <>
            Hoàn tất {k.done}/{k.total}
            {k.surplus > 0 ? ` · Dư ${k.surplus}` : ''}
            {k.shortage > 0 ? ` · Thiếu ${k.shortage}` : ''}
            {ses.dueAt && ses.status === 'open' ? ` · Hạn ${dueLabel(ses.dueAt)}` : ` · ${dm(ses.createdAt)}`}
          </>
        }
        trailing={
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
          )
        }
        chevron
        onClick={() => nav.push(<InventorySessionScreen id={ses.id} />)}
      />
    );
  };

  return (
    <>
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
  const openSessions = d.inventorySessions.filter((x) => x.status === 'open');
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
          footer={ses.dueAt ? `Hạn hoàn tất: ${dueLabel(ses.dueAt)}` : undefined}
        >
          <div style={{ display: 'grid', gap: 12 }}>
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
          {!report ? 'Báo cáo kiểm kê (chọn từ bộ sưu tập)' : state === 'fail' ? 'Kiểm tra & cập nhật lại' : state === 'incomplete' ? 'Cập nhật & Hoàn tất' : 'Chỉnh sửa báo cáo'}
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

  const menu = async () => {
    const v = await ui.actions(
      [
        { label: 'Chép báo cáo KPI gửi Zalo', value: 'copy', icon: 'copy' },
        ...(s.isManager && session.status === 'open' ? [{ label: 'Thêm khu vực vào đợt này', value: 'addArea', icon: 'plus' }] : []),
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
    if (v === 'addArea') {
      const name = (await ui.prompt('Thêm khu vực kiểm kê', 'Nhập tên khu vực mới cho đợt này', 'Tên khu vực', 'Tiếp'))?.trim();
      if (!name) return;
      ui.sheet((c) => (
        <PersonPicker
          title={`Chọn nhóm phụ trách · ${name}`}
          people={d.active}
          selected={[]}
          multi
          allowNone
          close={c}
          onDone={async (uids) => {
            const newArea: InventorySessionArea = { id: `ia-${Date.now().toString(36)}`, name, ownerUids: uids };
            await updateInventorySession(session.id, { areas: [...session.areas, newArea] });
            ui.toast({ text: `Đã thêm khu vực “${name}”`, icon: 'check', color: 'green' });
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
      ...(canReview && x.area.ownerUids.length ? [{ label: `Nhắc nhóm phụ trách (${x.area.ownerUids.length} người)`, value: 'nudge', icon: 'bell' }] : []),
      ...(s.isManager && session.status === 'open' ? [{ label: 'Đổi nhóm người phụ trách', value: 'owners', icon: 'people' }] : []),
    ];
    if (!acts.length) return;
    const v = await ui.actions(acts, `${x.area.name} · Chưa báo cáo`);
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
  };

  return (
    <Page
      title={session.title}
      kicker={
        session.status === 'closed'
          ? `Đã đóng · ${stamp(session.closedAt || session.createdAt).slice(0, 10)}`
          : session.dueAt
            ? `Đang mở · Hạn ${dueLabel(session.dueAt)}`
            : `Đang mở · Tạo ${dm(session.createdAt)}`
      }
      large={false}
      right={
        <button className="glass-btn icon" aria-label="Tuỳ chọn đợt kiểm kê" onClick={menu}>
          <Icon name="ellipsis" size={20} />
        </button>
      }
    >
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
          {canReview && session.status === 'open' && k.incomplete > 0 && (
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
                <Cell
                  key={x.area.id}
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
                <Cell
                  key={ses.id}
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

// ---------------- Tạo đợt kiểm kê mới ----------------
function NewSessionSheet({ close, onCreated }: { close: () => void; onCreated: (id: string) => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const today = vnDate();
  const [title, setTitle] = useState(`Kiểm kê ${dm(today)}`);
  const [note, setNote] = useState('');
  const [dueDate, setDueDate] = useState(today);
  const [dueTime, setDueTime] = useState('21:00');
  const [useDue, setUseDue] = useState(true);
  const [items, setItems] = useState<(InventorySessionArea & { picked: boolean })[]>(() =>
    d.inventoryAreas
      .filter((a) => a.active)
      .map((a) => ({ id: a.id, name: a.name, ownerUids: [...a.ownerUids], picked: true })),
  );
  const [busy, setBusy] = useState(false);

  const selected = items.filter((x) => x.picked);

  const addInlineArea = async () => {
    const name = (await ui.prompt('Tên khu vực kiểm kê', 'Ví dụ: Line Tivi, Tủ Phone, Kho', 'Tên khu vực', 'Thêm'))?.trim();
    if (!name || !s.storeCode) return;
    const id = await saveInventoryArea({ storeCode: s.storeCode, name, ownerUids: [], order: d.inventoryAreas.length + items.length });
    setItems((x) => [...x, { id, name, ownerUids: [], picked: true }]);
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
    setBusy(true);
    try {
      const dueAt = useDue && dueDate ? vnAt(dueDate, dueTime || '21:00') : null;
      const id = await createInventorySession(
        {
          storeCode: s.storeCode,
          title,
          note,
          dueAt,
          areas: selected.map(({ id: aid, name, ownerUids }) => ({ id: aid, name, ownerUids })),
        },
        actor,
      );
      ui.toast({ text: `Đã mở đợt “${title.trim()}”`, icon: 'check', color: 'green' });
      close();
      onCreated(id);
    } catch (e) {
      ui.alert({ title: 'Chưa mở được đợt kiểm kê', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead
        title="Mở đợt kiểm kê mới"
        onCancel={close}
        doneLabel="Mở đợt"
        doneDisabled={!title.trim() || !selected.length}
        busy={busy}
        onDone={save}
      />
      <div className="sheet-body">
        <Section title="Thông tin đợt kiểm kê" small>
          <Group>
            <div className="field">
              <label>Tên đợt</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Kiểm kê định kỳ tuần 1" />
            </div>
            <div className="field">
              <label>Ghi chú</label>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Hướng dẫn chung (tuỳ chọn)" />
            </div>
            <Cell
              title="Đặt hạn hoàn tất"
              trailing={<Check on={useDue} />}
              onClick={() => setUseDue((v) => !v)}
            />
            {useDue && (
              <>
                <div className="field">
                  <label>Ngày hạn</label>
                  <input type="date" value={dueDate} min={today} onChange={(e) => setDueDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>Giờ hạn</label>
                  <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
                </div>
              </>
            )}
          </Group>
        </Section>

        <Section
          title={`Khu vực kiểm kê (${selected.length}/${items.length})`}
          small
          action="+ Thêm khu vực"
          onAction={() => void addInlineArea()}
          footer="Chạm vào nút chọn người bên phải từng khu vực để phân công nhiều người làm chung."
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
              <div className="t-sub c2">Chưa có khu vực kiểm kê nào.</div>
              <button type="button" className="btn sm tinted mt12" onClick={() => void addInlineArea()}>
                Thêm khu vực đầu tiên
              </button>
            </div>
          )}
        </Section>
      </div>
    </>
  );
}
