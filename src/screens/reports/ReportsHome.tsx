import { useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Img, Pill, Ring, SearchBar, Section, Segmented, SkeletonList } from '../../ui/controls';
import { matches } from '../../lib/text';
import { Icon } from '../../ui/Icon';
import { addDays, dm, longDate, monthRange, vnAt, vnDate, vnTime, weekRange } from '../../lib/time';
import { STATUS_META, todayBoard, personStats, ontimeRate, isDoneToday, isRedo, leftFor, failReason, failCount, sumStats, groupStats, byIssues, submittedOf, type AreaToday, type PersonStats, type StatTotals } from '../../lib/reports';
import { personGroup } from '../../lib/constants';
import { notify } from '../../lib/actions';
import { useActor } from '../shared';
import { AreaCard } from './AreaCard';
import { ReportDetailScreen } from './ReportDetail';
import { PersonReportsScreen, MonthCalendar } from './PersonReports';
import { AreasScreen } from '../people/Areas';
import type { Leave, Report } from '../../lib/types';

export function ReportsScreen() {
  const s = useSession();
  return s.can('review') ? <ManagerReports /> : <StaffReports />;
}

// ---------------- Nhân viên (và mục "Của tôi" của Quản lý) ----------------
function StaffReports() {
  const s = useSession();
  const store = s.store;
  return (
    <Page title="Báo cáo 8NTTT" kicker={store ? `${longDate()} · Hạn ${store.deadline}` : undefined}>
      <MyReports />
    </Page>
  );
}

function MyReports() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const me = s.profile!;
  const store = s.store;
  const board = useMemo(() => (store ? todayBoard(d.areas, d.reports, store, d.leaves) : []), [d, store]);
  const mine = board.filter((x) => x.responsible === me.uid);
  const owned = d.areas.filter((a) => a.ownerUid === me.uid || a.backupUid === me.uid);
  const ym = vnDate().slice(0, 7);
  const { from, to } = monthRange(ym);
  const stats = useMemo(() => (store ? personStats([me], d.areas, d.reports, store, d.leaves, from, to).find((x) => x.uid === me.uid) : undefined), [d, store, me, from, to]);
  const recent = d.reports.filter((r) => r.uid === me.uid).sort((a, b) => b.submittedAt - a.submittedAt).slice(0, 10);
  if (d.loading)
    return (
      <>
        <SkeletonList rows={1} />
        <SkeletonList rows={2} />
      </>
    );

  return (
    <>
      <Section title="Hôm nay">
        {mine.length ? (
          <div style={{ display: 'grid', gap: 12 }}>
            {mine.map((x) => (
              <AreaCard key={x.area.id} item={x} store={store!} onOpenReport={(id) => nav.push(<ReportDetailScreen id={id} />)} />
            ))}
          </div>
        ) : (
          <div className="card t-sub c2">Hôm nay bạn không phụ trách khu vực nào. Liên hệ quản lý nếu cần phân công.</div>
        )}
      </Section>

      {stats && (
        <Section title={`Tháng ${Number(ym.slice(5))}`}>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-around', textAlign: 'center' }}>
              <Metric value={stats.ontime} label="Đúng giờ" color="c-green" />
              <Metric value={stats.late} label="Trễ" color="c-orange" />
              <Metric value={stats.missingDays} label="Ngày thiếu" color="c-red" />
            </div>
            <div className="hairline" style={{ margin: '14px 0' }} />
            <MonthCalendar ym={ym} days={stats.days} />
          </div>
        </Section>
      )}

      {owned.length > 0 && (
        <Section title="Khu vực phụ trách" small>
          <Group>
            {owned.map((a) => (
              <Cell key={a.id} icon="grid" iconColor="teal" title={a.name} sub={a.ownerUid === me.uid ? `${a.criteria.length} tiêu chí` : 'Dự phòng khi người phụ trách nghỉ'} chevron onClick={() => nav.push(<CriteriaScreen areaId={a.id} />)} />
            ))}
          </Group>
        </Section>
      )}

      {recent.length > 0 && (
        <Section title="Đã gửi gần đây" small>
          <Group>
            {recent.map((r) => (
              <ReportRow key={r.id} r={r} onClick={() => nav.push(<ReportDetailScreen id={r.id} />)} />
            ))}
          </Group>
        </Section>
      )}
    </>
  );
}

function Metric({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <div>
      <div className={`t-title1 tnum ${color}`} style={{ fontFamily: 'var(--font-round)' }}>
        {value}
      </div>
      <div className="t-foot c2">{label}</div>
    </div>
  );
}

function ReportRow({ r, onClick, showUser }: { r: Report; onClick: () => void; showUser?: boolean }) {
  const s = useSession();
  const late = s.store ? r.submittedAt > vnAt(r.date, s.store.deadline) : false;
  const rv = r.review?.result;
  return (
    <Cell
      leading={
        r.photosPurged ? (
          // Ảnh đã tự xoá theo thời hạn lưu: hiện biểu tượng thay cho ô trống
          <div className="thumb" style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', color: 'var(--label-3)' }} title="Ảnh đã xoá theo thời hạn lưu">
            <Icon name="photo" size={20} />
          </div>
        ) : (
          <div className="thumb" style={{ width: 44, height: 44 }}>
            <Img src={r.photos[0]?.thumbUrl} />
          </div>
        )
      }
      sepInset={72}
      title={showUser ? r.userName : r.areaName}
      sub={`${showUser ? r.areaName + ' · ' : ''}${dm(r.date)} ${vnTime(r.submittedAt)}${late ? ' · Trễ' : ''}${failCount(r) ? ` · Không đạt ${failCount(r)} lần` : ''}`}
      trailing={rv ? <Pill sm color={rv === 'pass' ? 'green' : 'red'}>{rv === 'pass' ? 'Đạt' : 'Không đạt'}</Pill> : <Pill sm color="purple">Chờ chấm</Pill>}
      onClick={onClick}
    />
  );
}

export function CriteriaScreen({ areaId }: { areaId: string }) {
  const d = useStoreData();
  const area = d.areas.find((a) => a.id === areaId);
  if (!area) return <Page title="Khu vực" large={false}><Empty icon="grid" title="Không tìm thấy khu vực" /></Page>;
  return (
    <Page title={area.name} large={false}>
      <Section title="Tiêu chí đánh giá" small footer="Chụp đủ góc để quản lý kiểm tra được từng tiêu chí.">
        <Group>
          {area.criteria.map((c, i) => (
            <Cell key={i} leading={<span className="t-sub c2 tnum" style={{ width: 22 }}>{i + 1}.</span>} sepInset={50} title={<span className="t-sub">{c}</span>} />
          ))}
        </Group>
      </Section>
      {area.refPhotoUrl && (
        <Section title="Ảnh chuẩn" small>
          <div className="thumb" style={{ width: '100%', aspectRatio: '3/4', borderRadius: 22 }}>
            <Img src={area.refPhotoUrl} />
          </div>
        </Section>
      )}
    </Page>
  );
}

// ---------------- Quản lý ----------------
type Filter = 'all' | 'todo' | 'review' | 'fail';

function ManagerReports() {
  const s = useSession();
  const d = useStoreData();
  const [tab, setTab] = useState<'today' | 'mine' | 'stats'>('today');
  const nav = useNav();
  const canMine = !!s.profile && s.profile.status === 'active' && s.profile.storeCode === s.storeCode;
  const myLeft = useMemo(
    () => (canMine && s.store ? todayBoard(d.areas, d.reports, s.store, d.leaves).filter((x) => leftFor(x, s.profile!.uid)).length : 0),
    [canMine, d, s.store, s.profile],
  );
  return (
    <Page
      title="Báo cáo 8NTTT"
      kicker={s.store ? `${longDate()} · Hạn ${s.store.deadline}` : undefined}
      right={
        <>
          {s.isManager && (
            <button className="glass-btn icon" aria-label="Khu vực" onClick={() => nav.push(<AreasScreen />)}>
              <Icon name="sliders" size={21} />
            </button>
          )}
        </>
      }
      headerExtra={
        <div className="header-pills">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'today', label: 'Hôm nay' },
              ...(canMine ? [{ value: 'mine' as const, label: 'Của tôi', count: myLeft, dot: myLeft > 0 && tab !== 'mine' ? ('orange' as const) : (false as const) }] : []),
              { value: 'stats', label: 'Thống kê' },
            ]}
          />
        </div>
      }
    >
      {tab === 'today' ? <TodayBoard /> : tab === 'mine' && canMine ? <MyReports /> : <StatsBoard />}
    </Page>
  );
}

function TodayBoard() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState(''); // tìm theo tên khu vực hoặc người phụ trách / người chụp
  const store = s.store;
  const board = useMemo(() => (store ? todayBoard(d.areas, d.reports, store, d.leaves) : []), [d, store]);
  if (!store) return null;
  if (d.loading)
    return (
      <>
        <SkeletonList rows={1} title={false} />
        <SkeletonList rows={4} title={false} />
      </>
    );

  const required = board.filter((x) => x.status !== 'none' && x.status !== 'leave');
  // Xong = đã nộp và không bị chấm Không đạt (Không đạt phải chụp lại mới tính)
  const done = board.filter(isDoneToday);
  const ontime = board.filter((x) => x.status === 'ontime').length;
  const late = board.filter((x) => x.status === 'late').length;
  const waiting = board.filter((x) => x.status === 'pending' || x.status === 'overdue');
  const overdue = board.filter((x) => x.status === 'overdue');
  // Báo cáo của chính mình không tự chấm được: để người khác chấm
  const canGrade = (x: (typeof board)[number]) => !!x.report && !x.report.review && x.report.uid !== s.auth?.uid;
  const toReview = board.filter(canGrade);
  const passed = board.filter((x) => x.report?.review?.result === 'pass');
  const failed = board.filter(isRedo);
  const toNudge = waiting.length + failed.length;

  const list = board.filter(
    (x) =>
      (filter === 'all' ? true : filter === 'todo' ? x.status === 'pending' || x.status === 'overdue' : filter === 'review' ? canGrade(x) : x.report?.review?.result === 'fail') &&
      (!q.trim() || matches(`${x.area.name} ${d.nameOf(x.responsible)} ${d.nameOf(x.area.ownerUid)} ${d.nameOf(x.area.backupUid)} ${x.report ? d.nameOf(x.report.uid) : ''}`, q)),
  );

  const nudgeAll = async () => {
    const uids = waiting.map((x) => x.responsible!).filter(Boolean);
    const redo = failed.map((x) => x.report!.uid);
    if (!uids.length && !redo.length) return;
    const n = new Set([...uids, ...redo]).size;
    const ok = await ui.confirm(
      `Nhắc ${n} người?`,
      [uids.length ? `${uids.length} khu vực chưa báo cáo` : '', redo.length ? `${redo.length} khu vực không đạt cần chụp lại` : ''].filter(Boolean).join(' · '),
      'Gửi nhắc',
    );
    if (!ok) return;
    if (uids.length) await notify(uids, store.code, actor, { title: 'Nhắc báo cáo 8NTTT', body: `${actor.name} nhắc bạn chụp báo cáo khu vực trước ${store.deadline}.`, link: 'reports', level: 'high' });
    for (const x of failed)
      await notify([x.report!.uid], store.code, actor, { title: 'Báo cáo 8NTTT chưa đạt', body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report!)}`, link: 'reports', level: 'high' });
    ui.toast({ text: `Đã nhắc ${n} người`, icon: 'bell', color: 'orange' });
  };

  const onRow = async (x: AreaToday) => {
    if (x.report && isRedo(x)) {
      const v = await ui.actions(
        [
          { label: 'Xem báo cáo', value: 'open', icon: 'photo' },
          { label: `Nhắc ${d.nameOf(x.report.uid)} chụp lại`, value: 'nudge', icon: 'bell' },
        ],
        `${x.area.name} · Không đạt`,
      );
      if (v === 'open') nav.push(<ReportDetailScreen id={x.report.id} />);
      if (v === 'nudge') {
        await notify([x.report.uid], store.code, actor, { title: 'Báo cáo 8NTTT chưa đạt', body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report)}`, link: 'reports', level: 'high' });
        ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
      }
      return;
    }
    if (x.report) {
      nav.push(<ReportDetailScreen id={x.report.id} />);
      return;
    }
    if (!x.responsible) {
      nav.push(<AreasScreen />);
      return;
    }
    const v = await ui.actions([{ label: `Nhắc ${d.nameOf(x.responsible)}`, value: 'nudge', icon: 'bell' }], `${x.area.name} · ${STATUS_META[x.status].label}`);
    if (v === 'nudge') {
      await notify([x.responsible], store.code, actor, { title: 'Nhắc báo cáo 8NTTT', body: `Khu vực ${x.area.name} chưa có báo cáo hôm nay. Hạn ${store.deadline}.`, link: 'reports', level: 'high' });
      ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
    }
  };

  return (
    <>
      <Section>
        <div className="card">
          <div className="row gap12">
            <Ring value={done.length} total={required.length || 1} size={84} width={10} color="var(--green)">
              <div>
                <div className="t-title3 tnum">{done.length}</div>
                <div className="t-cap2 c2">/{required.length}</div>
              </div>
            </Ring>
            <div className="grow rep-minis">
              <Mini label="Đúng giờ" value={ontime} color="green" />
              <Mini label="Nộp trễ" value={late} color="orange" />
              <Mini label={overdue.length ? 'Quá giờ' : 'Chưa nộp'} value={overdue.length || waiting.length} color={overdue.length ? 'red' : 'blue'} />
              <Mini label="Chờ chấm" value={toReview.length} color="purple" />
              <Mini label="Đạt" value={passed.length} color="teal" />
              <Mini label="Không đạt" value={failed.length} color="red" />
            </div>
          </div>
          {failed.length > 0 && (
            <p className="rep-redo-note">
              <Icon name="retake" size={15} />
              {failed.length} khu vực không đạt chưa chụp lại — chưa tính là hoàn thành
            </p>
          )}
          {toNudge > 0 && (
            <button className="btn block tinted mt16" onClick={nudgeAll}>
              <Icon name="bell" size={19} />
              {waiting.length && failed.length ? `Nhắc chưa báo cáo và chụp lại (${toNudge})` : failed.length ? `Nhắc ${failed.length} khu vực chụp lại` : `Nhắc ${waiting.length} người chưa báo cáo`}
            </button>
          )}
        </div>
      </Section>

      <div style={{ padding: '16px 16px 0' }}>
        <SearchBar value={q} onChange={setQ} placeholder="Tìm khu vực hoặc người phụ trách" />
      </div>
      <div className="chip-row" style={{ marginTop: 12 }}>
        {(
          [
            ['all', `Tất cả ${board.length}`],
            ['todo', `Chưa báo cáo ${waiting.length}`],
            ['review', `Chờ chấm ${toReview.length}`],
            ['fail', `Không đạt ${failed.length}`],
          ] as [Filter, string][]
        ).map(([k, l]) => (
          <button key={k} className={`chip${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>
            {l}
          </button>
        ))}
      </div>

      <Section style={{ paddingTop: 12 }}>
        {list.length ? (
          <Group cards>
            {list.map((x) => {
              const meta = STATUS_META[x.status];
              const rv = x.report?.review?.result;
              return (
                <Cell
                  key={x.area.id}
                  leading={
                    x.report ? (
                      <div className="thumb" style={{ width: 52, height: 52 }}>
                        <Img src={x.report.photos[0]?.thumbUrl} />
                      </div>
                    ) : (
                      <div className="thumb" style={{ width: 52, height: 52, display: 'grid', placeItems: 'center', color: 'var(--label-3)' }}>
                        <Icon name="camera" size={22} />
                      </div>
                    )
                  }
                  sepInset={80}
                  title={x.area.name}
                  sub={
                    x.report && rv === 'fail'
                      ? `${d.nameOf(x.report.uid)} · Chụp lại: ${failReason(x.report)}`
                      : x.responsible || x.report
                      ? `${d.nameOf(x.report?.uid || x.responsible)}${x.report ? ` · ${vnTime(x.report.submittedAt)}` : ''}${(x.report?.attempt || 1) > 1 ? ` · Lần ${x.report!.attempt}` : ''}${x.report?.suspect ? ' · Cần kiểm tra' : ''}`
                      : x.status === 'leave'
                        ? `${d.nameOf(x.area.ownerUid)} nghỉ`
                        : 'Chưa phân công'
                  }
                  trailing={
                    rv ? (
                      <Pill sm color={rv === 'pass' ? 'green' : 'red'}>{rv === 'pass' ? 'Đạt' : 'Chụp lại'}</Pill>
                    ) : (
                      <Pill sm color={x.report ? (x.status === 'late' ? 'orange' : 'purple') : meta.color}>
                        {x.report ? (x.status === 'late' ? 'Trễ · chờ chấm' : 'Chờ chấm') : meta.label}
                      </Pill>
                    )
                  }
                  onClick={() => onRow(x)}
                />
              );
            })}
          </Group>
        ) : (
          q.trim() ? (
            <Empty icon="search" title="Không tìm thấy" text={`Không có khu vực hoặc người phụ trách nào khớp “${q.trim()}”.`} />
          ) : (
            <Empty icon={filter === 'all' ? 'grid' : 'check'} title={filter === 'all' ? 'Chưa có khu vực' : 'Không có mục nào'} text={filter === 'all' ? 'Tạo khu vực từ bộ tiêu chí 8NTTT trong phần cài đặt khu vực.' : undefined} />
          )
        )}
      </Section>
    </>
  );
}

function Mini({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="row gap8">
      <span className={`dot ${color}`} />
      <span className="t-sub grow c2">{label}</span>
      <span className="t-headline tnum">{value}</span>
    </div>
  );
}

type Period = 'week' | 'month';

function periodOf(kind: Period, anchor: string): { from: string; to: string } {
  return kind === 'week' ? weekRange(anchor) : monthRange(anchor.slice(0, 7));
}

function periodTitle(kind: Period, from: string, to: string): string {
  if (kind === 'month') return `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}`;
  return weekRange(vnDate()).from === from ? `Tuần này · ${dm(from)} – ${dm(to)}` : `Tuần ${dm(from)} – ${dm(to)}`;
}

/** Thống kê báo cáo 8NTTT cho Quản lý: theo tuần, tháng; tổng quát theo nhóm bộ phận và từng người */
function StatsBoard() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const today = vnDate();
  const [kind, setKind] = useState<Period>('week');
  const [anchor, setAnchor] = useState(today);
  const [view, setView] = useState<'group' | 'person'>('group');
  const [group, setGroup] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const { from, to } = periodOf(kind, anchor);
  const isCurrent = from <= today && today <= to;
  const reps = useWatch<Report>('reports', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const lv = useWatch<Leave>('leaves', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const stats = useMemo(
    () => (s.store ? personStats(d.active, d.areas, reps.data, s.store, lv.data, from, to).filter((x) => x.required > 0 || x.leave > 0) : []),
    [d.active, d.areas, reps.data, lv.data, s.store, from, to],
  );
  const groupOf = (uid: string) => {
    const p = d.byUid(uid);
    return p ? personGroup(p) : 'Khác';
  };
  const tot = sumStats(stats);
  const groups = groupStats(stats, groupOf);
  const people = stats
    .filter((x) => (!group || groupOf(x.uid) === group) && (!q.trim() || matches(`${d.nameOf(x.uid)} ${groupOf(x.uid)}`, q)))
    .sort(byIssues);

  const shift = (n: number) => {
    if (kind === 'week') setAnchor(addDays(from, n * 7));
    else {
      const [y, m] = from.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1 + n, 1));
      setAnchor(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`);
    }
  };
  const openGroup = (g: string) => {
    setGroup(g);
    setView('person');
  };
  const title = periodTitle(kind, from, to);

  return (
    <>
      <Section>
        <Segmented
          fill
          value={kind}
          onChange={(k) => {
            setKind(k);
            setAnchor(today);
          }}
          options={[
            { value: 'week', label: 'Theo tuần' },
            { value: 'month', label: 'Theo tháng' },
          ]}
        />
        <div className="row" style={{ justifyContent: 'space-between', padding: '12px 4px 10px' }}>
          <button className="glass-btn icon" onClick={() => shift(-1)} aria-label={kind === 'week' ? 'Tuần trước' : 'Tháng trước'}>
            <Icon name="chevronLeft" size={20} stroke={2.3} />
          </button>
          <div className="center">
            <div className="t-headline">{title}</div>
            <div className="t-foot c2">{isCurrent ? `Tính đến hôm nay ${dm(today)}` : `${dm(from)} – ${dm(to)}`}</div>
          </div>
          <button className="glass-btn icon" onClick={() => shift(1)} disabled={isCurrent} aria-label={kind === 'week' ? 'Tuần sau' : 'Tháng sau'}>
            <Icon name="chevronRight" size={20} stroke={2.3} />
          </button>
        </div>
        <div className="stat-grid st-sum">
          <SumBox icon="camera" color="c-green" label="Đã báo cáo" value={submittedOf(tot)} unit={`/${tot.required}`} />
          <SumBox icon="clock" color="c-orange" label="Nộp trễ" value={tot.late} />
          <SumBox icon="warning" color="c-red" label="Không báo cáo" value={tot.missing} />
          <SumBox icon="retake" color="c-red" label="Không đạt, làm lại" value={tot.fails} />
        </div>
        <div className="card st-rate">
          <div className="row gap8">
            <span className="t-sub grow">Tỷ lệ báo cáo đúng giờ</span>
            <span className="t-headline tnum">{ontimeRate(tot)}%</span>
          </div>
          <RateBar rate={ontimeRate(tot)} />
          <div className="t-foot c2" style={{ marginTop: 8 }}>
            {tot.people} người phụ trách khu vực{tot.leave ? ` · ${tot.leave} lượt nghỉ` : ''}
            {tot.unfixed ? ` · ${tot.unfixed} báo cáo Không đạt không chụp lại` : ''}
          </div>
        </div>
      </Section>

      <div style={{ padding: '18px 16px 0' }}>
        <Segmented
          fill
          value={view}
          onChange={setView}
          options={[
            { value: 'group', label: 'Theo nhóm' },
            { value: 'person', label: 'Theo nhân viên' },
          ]}
        />
      </div>

      {reps.loading ? (
        <Section>
          <div className="card center">
            <span className="spinner" />
          </div>
        </Section>
      ) : !stats.length ? (
        <Section>
          <Empty icon="chart" title="Chưa có dữ liệu" text="Thống kê xuất hiện khi khu vực đã được phân công." />
        </Section>
      ) : view === 'group' ? (
        <Section footer="Chạm vào một nhóm để xem từng người trong nhóm. Đã báo cáo tính theo lượt khu vực × ngày; Không đạt là số lần bị chấm Không đạt phải chụp lại.">
          <Group>
            {groups.map((g) => (
              <button key={g.label} className="cell st-row" onClick={() => openGroup(g.label)}>
                <span className="cell-icon bg-indigo">
                  <Icon name="people" size={19} />
                </span>
                <div className="cell-body">
                  <div className="row gap8">
                    <span className="cell-title grow ellipsis">{g.label}</span>
                    <span className="t-foot c2">{g.people} người</span>
                  </div>
                  <StatNums x={g} />
                  <RateBar rate={ontimeRate(g)} />
                </div>
                <Icon name="chevronRight" size={17} stroke={2.4} className="chev" />
              </button>
            ))}
          </Group>
        </Section>
      ) : (
        <>
          <div style={{ padding: '14px 16px 0' }}>
            <SearchBar value={q} onChange={setQ} placeholder="Tìm nhân viên" />
          </div>
          <div className="chip-row" style={{ marginTop: 12 }}>
            <button className={`chip${!group ? ' on' : ''}`} onClick={() => setGroup(null)}>
              Tất cả {stats.length}
            </button>
            {groups.map((g) => (
              <button key={g.label} className={`chip${group === g.label ? ' on' : ''}`} onClick={() => setGroup(g.label)}>
                {g.label} {g.people}
              </button>
            ))}
          </div>
          <Section style={{ paddingTop: 12 }} footer="Người nhiều lỗi nhất lên đầu (không báo cáo, rồi không đạt, rồi trễ). Chạm để xem lịch báo cáo từng ngày.">
            {people.length ? (
              <Group>
                {people.map((x) => (
                  <PersonStatRow key={x.uid} x={x} group={groupOf(x.uid)} onClick={() => nav.push(<PersonReportsScreen uid={x.uid} from={from} to={to} title={title} />)} />
                ))}
              </Group>
            ) : (
              <Empty icon="search" title="Không tìm thấy" />
            )}
          </Section>
        </>
      )}
    </>
  );
}

function SumBox({ icon, color, label, value, unit }: { icon: string; color: string; label: string; value: number; unit?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">
        <Icon name={icon} size={17} className={color} stroke={2.2} />
        {label}
      </div>
      <div className={`stat-value tnum${value && color !== 'c-green' ? ` ${color}` : ''}`}>
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
    </div>
  );
}

function RateBar({ rate }: { rate: number }) {
  return (
    <div className="bar" style={{ marginTop: 8 }}>
      <i style={{ width: `${rate}%`, background: rate >= 90 ? 'var(--green)' : rate >= 70 ? 'var(--orange)' : 'var(--red)' }} />
    </div>
  );
}

/** Các con số của một người / một nhóm: đã nộp, trễ, không báo cáo, không đạt (số 0 hiện mờ) */
function StatNums({ x }: { x: Pick<StatTotals, 'required' | 'ontime' | 'late' | 'missing' | 'fails'> }) {
  return (
    <div className="st-nums">
      <span>
        <b>{submittedOf(x)}</b>/{x.required} đã nộp
      </span>
      <span className={x.late ? 'c-orange' : 'c3'}>
        <b>{x.late}</b> trễ
      </span>
      <span className={x.missing ? 'c-red' : 'c3'}>
        <b>{x.missing}</b> không báo cáo
      </span>
      <span className={x.fails ? 'c-red' : 'c3'}>
        <b>{x.fails}</b> không đạt
      </span>
    </div>
  );
}

function PersonStatRow({ x, group, onClick }: { x: PersonStats; group: string; onClick: () => void }) {
  const d = useStoreData();
  const p = d.byUid(x.uid);
  return (
    <button className="cell st-row" style={{ ['--sep-inset' as string]: '66px' }} onClick={onClick}>
      <Avatar name={p?.fullName || '?'} src={p?.photoURL} size={38} />
      <div className="cell-body">
        <div className="row gap8">
          <span className="cell-title grow ellipsis">{p?.fullName || 'Không rõ'}</span>
          {x.missing > 0 ? <Pill sm color="red">Thiếu {x.missingDays} ngày</Pill> : x.fails > 0 ? <Pill sm color="orange">Có lỗi</Pill> : <Pill sm color="green">Đủ</Pill>}
        </div>
        <div className="t-foot c2" style={{ marginTop: 1 }}>
          {group}
          {x.leave ? ` · Nghỉ ${x.leave} lượt` : ''}
          {x.streak > 1 ? ` · Đang thiếu ${x.streak} ngày liên tiếp` : ''}
        </div>
        <StatNums x={x} />
        <RateBar rate={ontimeRate(x)} />
      </div>
      <Icon name="chevronRight" size={17} stroke={2.4} className="chev" />
    </button>
  );
}

export { ReportRow };
