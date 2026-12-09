import { useEffect, useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Img, Pill, Ring, SearchBar, Section, Segmented, SkeletonList } from '../../ui/controls';
import { matches } from '../../lib/text';
import { Icon } from '../../ui/Icon';
import { addDays, dm, dmy, longDate, monthRange, vnAt, vnDate, vnTime, weekRange, weekdayName } from '../../lib/time';
import {
  STATUS_META,
  REPORT_META,
  areaOwners,
  areasOfKind,
  deadlineOf,
  reportKindOf,
  reportMonthId,
  reportMonthMetaId,
  todayBoard,
  personStats,
  ontimeRate,
  isDoneToday,
  isRedo,
  isRetaken,
  leftFor,
  failReason,
  failCount,
  sumStats,
  groupStats,
  byIssues,
  submittedOf,
  monthPeople,
  mergePersonStats,
  type AreaToday,
  type PersonStats,
  type StatTotals,
  type ReportMonth,
  type ReportMonthsMeta,
} from '../../lib/reports';
import { reportStatsImage, reportStatsText, type StatsReport } from '../../lib/statsExport';
import { shareImage, shareText } from '../../lib/cashExport';
import { slug } from '../../lib/marks';
import { api, type Where } from '../../lib/backend';
import { personGroup } from '../../lib/constants';
import { notify } from '../../lib/actions';
import { useActor } from '../shared';
import { AreaCard } from './AreaCard';
import { ReportDetailScreen } from './ReportDetail';
import { PersonReportsScreen, PersonYearScreen, MonthCalendar } from './PersonReports';
import { AreasScreen } from '../people/Areas';
import type { Leave, Report, ReportKind } from '../../lib/types';
import { contactItems, runContact } from '../profile/contactActions';

export function ReportsScreen({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  return s.can('review') ? <ManagerReports kind={kind} /> : <StaffReports kind={kind} />;
}

// ---------------- Nhân viên (và mục "Của tôi" của Quản lý) ----------------
function StaffReports({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const store = s.store;
  const meta = REPORT_META[kind];
  const deadline = deadlineOf(store, kind);
  return (
    <Page title={meta.reportsTitle} kicker={store ? `${longDate()} · Hạn ${deadline}` : undefined}>
      <MyReports kind={kind} />
    </Page>
  );
}

function MyReports({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const me = s.profile!;
  const store = s.store;
  const kindAreas = useMemo(() => areasOfKind(d.areas, kind), [d.areas, kind]);
  const kindReports = useMemo(() => d.reports.filter((r) => reportKindOf(r, d.areas) === kind), [d.reports, d.areas, kind]);
  const board = useMemo(() => (store ? todayBoard(d.areas, kindReports, store, d.leaves, kind) : []), [d.areas, kindReports, store, d.leaves, kind]);
  const mine = board.filter((x) => x.responsibles.includes(me.uid) || x.report?.uid === me.uid || (x.status === 'leave' && areaOwners(x.area).includes(me.uid)));
  const owned = kindAreas.filter((a) => areaOwners(a).includes(me.uid) || a.backupUid === me.uid);
  const ym = vnDate().slice(0, 7);
  const { from, to } = monthRange(ym);
  const stats = useMemo(() => (store ? personStats([me], d.areas, kindReports, store, d.leaves, from, to, kind).find((x) => x.uid === me.uid) : undefined), [d.areas, kindReports, store, d.leaves, me, from, to, kind]);
  const recent = kindReports.filter((r) => r.uid === me.uid).sort((a, b) => b.submittedAt - a.submittedAt).slice(0, 10);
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
          <div className="card t-sub c2">Hôm nay bạn không phụ trách khu vực {REPORT_META[kind].name} nào. Liên hệ quản lý nếu cần phân công.</div>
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
              <Cell
                key={a.id}
                icon={kind === 'price' ? 'tag' : 'grid'}
                iconColor={kind === 'price' ? 'orange' : 'teal'}
                title={a.name}
                sub={areaOwners(a).includes(me.uid) ? `${a.criteria.length} tiêu chí` : 'Dự phòng khi người phụ trách nghỉ'}
                chevron
                onClick={() => nav.push(<CriteriaScreen areaId={a.id} />)}
              />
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
  const d = useStoreData();
  const kind = reportKindOf(r, d.areas);
  const late = s.store ? r.submittedAt > vnAt(r.date, deadlineOf(s.store, kind)) : false;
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
      sub={`${showUser ? r.areaName + ' · ' : ''}${dm(r.date)} ${vnTime(r.submittedAt)}${late ? ' · Trễ' : ''}${!rv && (r.attempt || 1) > 1 ? ` · Đã chụp lại lần ${r.attempt}` : failCount(r) ? ` · Không đạt ${failCount(r)} lần` : ''}`}
      trailing={
        rv ? (
          <Pill sm color={rv === 'pass' ? 'green' : 'red'}>{rv === 'pass' ? 'Đạt' : 'Không đạt'}</Pill>
        ) : (r.attempt || 1) > 1 ? (
          <Pill sm color="blue" icon="retake">Đã chụp lại</Pill>
        ) : (
          <Pill sm color="purple">Chờ chấm</Pill>
        )
      }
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
type Filter = 'all' | 'todo' | 'review' | 'retaken' | 'fail';

function ManagerReports({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const [tab, setTab] = useState<'today' | 'mine' | 'stats'>('today');
  const nav = useNav();
  const meta = REPORT_META[kind];
  const deadline = deadlineOf(s.store, kind);
  const canMine = !!s.profile && s.profile.status === 'active' && s.profile.storeCode === s.storeCode;
  const myLeft = useMemo(
    () => (canMine && s.store ? todayBoard(d.areas, d.reports, s.store, d.leaves, kind).filter((x) => leftFor(x, s.profile!.uid)).length : 0),
    [canMine, d, s.store, s.profile, kind],
  );
  return (
    <Page
      title={meta.reportsTitle}
      kicker={s.store ? `${longDate()} · Hạn ${deadline}` : undefined}
      right={
        <>
          {s.isManager && (
            <button className="glass-btn icon" aria-label={meta.areasTitle} onClick={() => nav.push(<AreasScreen kind={kind} />)}>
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
      {tab === 'today' ? <TodayBoard kind={kind} /> : tab === 'mine' && canMine ? <MyReports kind={kind} /> : <StatsBoard kind={kind} />}
    </Page>
  );
}

function TodayBoard({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const meta = REPORT_META[kind];
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState(''); // tìm theo tên khu vực hoặc người phụ trách / người chụp
  const store = s.store;
  const deadline = deadlineOf(store, kind);
  const board = useMemo(() => (store ? todayBoard(d.areas, d.reports, store, d.leaves, kind) : []), [d, store, kind]);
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
  const retaken = board.filter((x) => isRetaken(x));
  const passed = board.filter((x) => x.report?.review?.result === 'pass');
  const failed = board.filter(isRedo);
  const offLeave = board.filter((x) => x.status === 'leave').length;
  const toNudge = waiting.length + failed.length;

  const namesOf = (uids: string[]) => uids.map((u) => d.nameOf(u)).filter(Boolean).join(', ');
  const list = board
    .filter(
      (x) =>
        (filter === 'all'
          ? true
          : filter === 'todo'
            ? x.status === 'pending' || x.status === 'overdue'
            : filter === 'review'
              ? canGrade(x)
              : filter === 'retaken'
                ? isRetaken(x)
                : x.report?.review?.result === 'fail') &&
        (!q.trim() ||
          matches(
            `${x.area.name} ${namesOf(x.responsibles)} ${namesOf(areaOwners(x.area))} ${d.nameOf(x.area.backupUid)} ${x.report ? d.nameOf(x.report.uid) : ''}`,
            q,
          )),
    )
    .sort((a, b) => (filter === 'review' ? Number(isRetaken(b)) - Number(isRetaken(a)) : 0));

  const nudgeAll = async () => {
    const uids = [...new Set(waiting.flatMap((x) => x.responsibles).filter(Boolean))];
    const redo = [...new Set(failed.flatMap((x) => [x.report!.uid, ...x.responsibles]).filter(Boolean))];
    if (!uids.length && !redo.length) return;
    const n = new Set([...uids, ...redo]).size;
    const ok = await ui.confirm(
      `Nhắc ${n} người?`,
      [uids.length ? `${waiting.length} khu vực chưa báo cáo` : '', failed.length ? `${failed.length} khu vực không đạt cần chụp lại` : ''].filter(Boolean).join(' · '),
      'Gửi nhắc',
    );
    if (!ok) return;
    if (uids.length) await notify(uids, store.code, actor, { title: `Nhắc báo cáo ${meta.name}`, body: `${actor.name} nhắc bạn chụp báo cáo ${meta.name} trước ${deadline}.`, link: meta.link, level: 'high' });
    for (const x of failed) {
      const targets = [...new Set([x.report!.uid, ...x.responsibles].filter(Boolean))];
      await notify(targets, store.code, actor, { title: `Báo cáo ${meta.name} chưa đạt`, body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report!)}`, link: meta.link, level: 'high' });
    }
    ui.toast({ text: `Đã nhắc ${n} người`, icon: 'bell', color: 'orange' });
  };

  const onRow = async (x: AreaToday) => {
    if (x.report && isRedo(x)) {
      const targets = [...new Set([x.report.uid, ...x.responsibles].filter(Boolean))];
      const v = await ui.actions(
        [
          { label: 'Xem báo cáo', value: 'open', icon: 'photo' },
          { label: targets.length > 1 ? `Nhắc nhóm phụ trách (${targets.length} người) chụp lại` : `Nhắc ${d.nameOf(x.report.uid)} chụp lại`, value: 'nudge', icon: 'bell' },
          ...contactItems(targets, d.byUid),
        ],
        `${x.area.name} · Không đạt`,
      );
      if (v === 'open') nav.push(<ReportDetailScreen id={x.report.id} />);
      if (runContact(v, d.byUid)) return;
      if (v === 'nudge') {
        await notify(targets, store.code, actor, { title: `Báo cáo ${meta.name} chưa đạt`, body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report)}`, link: meta.link, level: 'high' });
        ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
      }
      return;
    }
    if (x.report) {
      nav.push(<ReportDetailScreen id={x.report.id} />);
      return;
    }
    if (x.status === 'leave') {
      ui.toast({ text: `${namesOf(areaOwners(x.area))} đang Off Phép hôm nay`, icon: 'calendar' });
      return;
    }
    if (!x.responsibles.length) {
      nav.push(<AreasScreen kind={kind} />);
      return;
    }
    const label = x.responsibles.length > 1 ? `Nhắc nhóm phụ trách (${x.responsibles.length} người)` : `Nhắc ${d.nameOf(x.responsibles[0])}`;
    const v = await ui.actions([{ label, value: 'nudge', icon: 'bell' }, ...contactItems(x.responsibles, d.byUid)], `${x.area.name} · ${STATUS_META[x.status].label}`);
    if (runContact(v, d.byUid)) return;
    if (v === 'nudge') {
      await notify(x.responsibles, store.code, actor, { title: `Nhắc báo cáo ${meta.name}`, body: `Khu vực ${x.area.name} chưa có báo cáo ${meta.name} hôm nay. Hạn ${deadline}.`, link: meta.link, level: 'high' });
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
          {offLeave > 0 && (
            <p className="t-foot c2 mt8">
              {offLeave} khu vực Off Phép hôm nay — không tính vào báo cáo và không nhắc nhở.
            </p>
          )}
          {retaken.length > 0 && (
            <button type="button" className="rep-retaken-note" onClick={() => setFilter('retaken')}>
              <Icon name="retake" size={15} stroke={2.4} />
              <span className="grow">{retaken.length} khu vực đã chụp lại — chờ chấm lại</span>
              <Icon name="chevronRight" size={15} stroke={2.4} />
            </button>
          )}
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
            ['retaken', `Đã chụp lại ${retaken.length}`],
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
              const stMeta = STATUS_META[x.status];
              const rv = x.report?.review?.result;
              const ret = isRetaken(x);
              return (
                <Cell
                  key={x.area.id}
                  leading={
                    x.report ? (
                      <div className="thumb" style={{ width: 52, height: 52, position: 'relative' }}>
                        <Img src={x.report.photos[0]?.thumbUrl} />
                        {ret && <span className="rep-retaken-tag">Lần {x.report.attempt}</span>}
                      </div>
                    ) : (
                      <div className="thumb" style={{ width: 52, height: 52, display: 'grid', placeItems: 'center', color: 'var(--label-3)' }}>
                        <Icon name={x.status === 'leave' ? 'calendar' : 'camera'} size={22} />
                      </div>
                    )
                  }
                  sepInset={80}
                  title={x.area.name}
                  sub={
                    x.report && rv === 'fail'
                      ? `${d.nameOf(x.report.uid)} · Chụp lại: ${failReason(x.report)}`
                      : x.report && ret
                        ? `${d.nameOf(x.report.uid)} · Đã chụp lại lần ${x.report.attempt} · ${vnTime(x.report.submittedAt)}${x.status === 'late' ? ' · Trễ' : ''}${x.report.suspect ? ' · Cần kiểm tra' : ''}`
                        : x.report
                          ? `${d.nameOf(x.report.uid)} · ${vnTime(x.report.submittedAt)}${(x.report.attempt || 1) > 1 ? ` · Lần ${x.report.attempt}` : ''}${x.report.suspect ? ' · Cần kiểm tra' : ''}`
                          : x.responsibles.length
                            ? namesOf(x.responsibles)
                            : x.status === 'leave'
                              ? `${namesOf(areaOwners(x.area))} · Off Phép`
                              : 'Chưa phân công'
                  }
                  trailing={
                    rv ? (
                      <Pill sm color={rv === 'pass' ? 'green' : 'red'}>{rv === 'pass' ? 'Đạt' : 'Chụp lại'}</Pill>
                    ) : ret ? (
                      <Pill sm color="blue" icon="retake">Đã chụp lại</Pill>
                    ) : (
                      <Pill sm color={x.report ? (x.status === 'late' ? 'orange' : 'purple') : stMeta.color}>
                        {x.report ? (x.status === 'late' ? 'Trễ · chờ chấm' : 'Chờ chấm') : stMeta.label}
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
            <Empty
              icon={filter === 'all' ? (kind === 'price' ? 'tag' : 'grid') : 'check'}
              title={filter === 'all' ? `Chưa có ${meta.areasTitle.toLowerCase()}` : 'Không có mục nào'}
              text={filter === 'all' ? (kind === 'price' ? 'Tạo và phân công khu vực Thay giá trong phần cài đặt khu vực (biểu tượng góc trên phải).' : 'Tạo khu vực từ bộ tiêu chí 8NTTT trong phần cài đặt khu vực.') : undefined}
              action={
                filter === 'all' && s.isManager ? (
                  <button className="btn" onClick={() => nav.push(<AreasScreen kind={kind} />)}>
                    Thiết lập {meta.areasTitle}
                  </button>
                ) : undefined
              }
            />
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

type Period = 'day' | 'week' | 'month' | 'year';

function periodOf(kind: Period, anchor: string): { from: string; to: string } {
  if (kind === 'day') return { from: anchor, to: anchor };
  if (kind === 'week') return weekRange(anchor);
  if (kind === 'month') return monthRange(anchor.slice(0, 7));
  const y = anchor.slice(0, 4);
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** Tiêu đề trên màn hình */
function periodTitle(kind: Period, from: string, to: string, today: string): string {
  if (kind === 'day') {
    if (from === today) return `Hôm nay · ${weekdayName(from)} ${dm(from)}`;
    if (from === addDays(today, -1)) return `Hôm qua · ${weekdayName(from)} ${dm(from)}`;
    return `${weekdayName(from)}, ${dmy(from)}`;
  }
  if (kind === 'week') return weekRange(today).from === from ? `Tuần này · ${dm(from)} – ${dm(to)}` : `Tuần ${dm(from)} – ${dm(to)}`;
  if (kind === 'month') return `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}`;
  return `Năm ${from.slice(0, 4)}`;
}

/** Tên kỳ trong báo cáo gửi đi (đủ ngày tháng năm) */
function periodName(kind: Period, from: string, to: string): string {
  if (kind === 'day') return `Ngày ${dmy(from)} (${weekdayName(from)})`;
  if (kind === 'week') return `Tuần ${dm(from)} – ${dmy(to)}`;
  if (kind === 'month') return `Tháng ${Number(from.slice(5, 7))}/${from.slice(0, 4)}`;
  return `Năm ${from.slice(0, 4)}`;
}

const ymList = (year: string) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

/** Thống kê các tháng đã qua của một năm, máy chủ tổng hợp sẵn (reportMonths) */
function useReportMonths(storeCode: string | null | undefined, year: string | null, today: string, kind: ReportKind = '8nttt') {
  const cur = today.slice(0, 7);
  const yms = year ? ymList(year).filter((ym) => ym < cur) : [];
  const key = storeCode && year ? `${storeCode}|${kind}|${yms.join(',')}` : '';
  const [st, setSt] = useState<{ key: string; months: ReportMonth[]; meta: ReportMonthsMeta | null; failed: boolean }>({ key: '', months: [], meta: null, failed: false });
  useEffect(() => {
    if (!key || !storeCode) return;
    let dead = false;
    Promise.all([api().get<ReportMonthsMeta>('reportMonths', reportMonthMetaId(storeCode, kind)), ...yms.map((ym) => api().get<ReportMonth>('reportMonths', reportMonthId(storeCode, ym, kind)))])
      .then(([meta, ...ms]) => {
        if (!dead) setSt({ key, meta: meta as ReportMonthsMeta | null, months: (ms as (ReportMonth | null)[]).filter((m): m is ReportMonth => !!m), failed: false });
      })
      .catch((e) => {
        console.warn('reportMonths', e);
        if (!dead) setSt({ key, meta: null, months: [], failed: true });
      });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const ready = st.key === key;
  const have = new Set(ready ? st.months.map((m) => m.ym) : []);
  // Tháng đã có báo cáo mà máy chủ chưa tổng hợp xong (vd. ngay sau khi cập nhật app)
  const pending = ready && !st.failed ? yms.filter((ym) => !have.has(ym) && (!st.meta || (st.meta.first !== null && ym >= st.meta.first))) : [];
  return { months: ready ? st.months : [], loading: !!key && !ready, failed: ready && st.failed, pending };
}

/** Thống kê báo cáo cho Quản lý: theo ngày, tuần, tháng, năm; theo nhóm bộ phận và từng người */
function StatsBoard({ kind: repKind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const meta = REPORT_META[repKind];
  const today = vnDate();
  const [kind, setKind] = useState<Period>('week');
  const [anchor, setAnchor] = useState(today);
  const [view, setView] = useState<'group' | 'person'>('group');
  const [group, setGroup] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const { from, to } = periodOf(kind, anchor);
  const isCurrent = from <= today && today <= to;
  const year = kind === 'year' ? from.slice(0, 4) : null;
  // Tính trực tiếp từ báo cáo: cả kỳ; riêng năm thì chỉ tháng hiện tại (các tháng trước lấy số máy chủ tổng hợp sẵn)
  const live = kind !== 'year' ? { from, to } : year === today.slice(0, 4) ? monthRange(today.slice(0, 7)) : null;
  const liveWhere: Where[] | null = s.storeCode && live ? [['storeCode', '==', s.storeCode], ['date', '>=', live.from], ['date', '<=', live.to]] : null;
  const reps = useWatch<Report>('reports', liveWhere);
  const lv = useWatch<Leave>('leaves', liveWhere);
  const months = useReportMonths(s.storeCode, year, today, repKind);
  const liveFrom = live?.from;
  const liveTo = live?.to;
  const kindReps = useMemo(() => reps.data.filter((r) => reportKindOf(r, d.areas) === repKind), [reps.data, d.areas, repKind]);
  const liveStats = useMemo(
    () => (s.store && liveFrom && liveTo ? personStats(d.active, d.areas, kindReps, s.store, lv.data, liveFrom, liveTo, repKind) : []),
    [d.active, d.areas, kindReps, lv.data, s.store, liveFrom, liveTo, repKind],
  );
  const monthParts = useMemo(() => months.months.map((m) => ({ ym: m.ym, list: monthPeople(m) })), [months.months]);
  const stats = useMemo(
    () => (kind === 'year' ? mergePersonStats([...monthParts.map((p) => p.list), liveStats]) : liveStats).filter((x) => x.required > 0 || x.leave > 0),
    [kind, monthParts, liveStats],
  );
  const groupOf = (uid: string) => {
    const p = d.byUid(uid);
    return p ? personGroup(p) : 'Khác';
  };
  const groups = groupStats(stats, groupOf);
  // Các thẻ số liệu đi theo nhóm đang lọc
  const scoped = group ? stats.filter((x) => groupOf(x.uid) === group) : stats;
  const tot = sumStats(scoped);
  const people = scoped.filter((x) => !q.trim() || matches(`${d.nameOf(x.uid)} ${groupOf(x.uid)}`, q)).sort(byIssues);
  const loading = reps.loading || months.loading;

  const shift = (n: number) => {
    if (kind === 'day') setAnchor(addDays(anchor, n));
    else if (kind === 'week') setAnchor(addDays(from, n * 7));
    else if (kind === 'year') setAnchor(`${Number(from.slice(0, 4)) + n}-01-01`);
    else {
      const [y, m] = from.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1 + n, 1));
      setAnchor(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`);
    }
  };
  const title = periodTitle(kind, from, to, today);
  const sub =
    kind === 'day'
      ? isCurrent
        ? `Hạn nộp ${deadlineOf(s.store, repKind)} · tính đến ${vnTime(Date.now())}`
        : 'Cả ngày'
      : isCurrent
        ? `Tính đến hôm nay ${dm(today)}`
        : `${dm(from)} – ${dmy(to)}`;
  const curYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 3 }, (_, i) => String(curYear - 2 + i));

  const report = (): StatsReport => ({
    title: meta.reportHeader,
    storeName: s.store?.name || `Kho ${s.storeCode}`,
    period: periodName(kind, from, to),
    note: kind === 'day' ? (isCurrent ? `Tính đến ${vnTime(Date.now())}` : 'Cả ngày') : isCurrent ? `Tính đến ${dmy(today)}` : `${dmy(from)} – ${dmy(to)}`,
    scope: group || 'Cả siêu thị',
    total: tot,
    groups: group ? [] : groups,
    rows: [...scoped].sort(byIssues).map((x) => ({ name: d.nameOf(x.uid), group: groupOf(x.uid), s: x })),
    by: s.profile?.fullName || '',
    at: Date.now(),
  });
  const fileTag = `${kind === 'year' ? from.slice(0, 4) : kind === 'month' ? from.slice(0, 7) : from}${kind === 'week' ? '-tuan' : ''}`;
  const copyReport = async () => {
    const text = reportStatsText(report());
    try {
      await navigator.clipboard.writeText(text);
      ui.toast({ text: 'Đã chép báo cáo đánh giá, dán vào Zalo để gửi', icon: 'check', color: 'green' });
    } catch {
      const r = await shareText(text);
      if (r === 'copied') ui.toast({ text: 'Đã chép báo cáo đánh giá', icon: 'check', color: 'green' });
      else if (r === 'failed') ui.toast({ text: 'Không chép được báo cáo', icon: 'warning', color: 'red' });
    }
  };
  const exportImage = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await reportStatsImage(report());
      await shareImage(blob, `${meta.filePrefix}-${fileTag}${group ? `-${slug(group)}` : ''}.png`);
    } catch (e) {
      console.error('Xuất ảnh thống kê', e);
      ui.toast({ text: 'Không tạo được ảnh, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const openPerson = (uid: string) => {
    if (kind !== 'year') {
      nav.push(<PersonReportsScreen uid={uid} from={from} to={to} title={title} kind={repKind} />);
      return;
    }
    const parts = [...monthParts, ...(live ? [{ ym: live.from.slice(0, 7), list: liveStats }] : [])];
    const list: { ym: string; s: PersonStats }[] = [];
    for (const p of parts) {
      const x = p.list.find((y) => y.uid === uid);
      if (x && (x.required > 0 || x.leave > 0)) list.push({ ym: p.ym, s: x });
    }
    nav.push(<PersonYearScreen uid={uid} year={from.slice(0, 4)} months={list} kind={repKind} />);
  };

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
            { value: 'day', label: 'Ngày' },
            { value: 'week', label: 'Tuần' },
            { value: 'month', label: 'Tháng' },
            { value: 'year', label: 'Năm' },
          ]}
        />
        <div className="row" style={{ justifyContent: 'space-between', padding: '12px 4px 6px' }}>
          <button className="glass-btn icon" onClick={() => shift(-1)} aria-label="Kỳ trước">
            <Icon name="chevronLeft" size={20} stroke={2.3} />
          </button>
          <label className="st-title">
            <span className="t-headline st-title-main">
              {title}
              <Icon name="chevronDown" size={14} stroke={2.6} className="c2" />
            </span>
            <span className="t-foot c2">{sub}</span>
            {kind === 'year' ? (
              <select className="st-pick" value={from.slice(0, 4)} onChange={(e) => setAnchor(`${e.target.value}-01-01`)} aria-label="Chọn năm">
                {years.map((y) => (
                  <option key={y} value={y}>
                    Năm {y}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="st-pick"
                type="date"
                value={anchor}
                max={today}
                aria-label={kind === 'day' ? 'Chọn ngày' : kind === 'week' ? 'Chọn một ngày trong tuần' : 'Chọn một ngày trong tháng'}
                onChange={(e) => e.target.value && setAnchor(e.target.value > today ? today : e.target.value)}
                onClick={(e) => {
                  try {
                    (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                  } catch {
                    /* trình duyệt tự mở bảng chọn ngày */
                  }
                }}
              />
            )}
          </label>
          <button className="glass-btn icon" onClick={() => shift(1)} disabled={isCurrent} aria-label="Kỳ sau">
            <Icon name="chevronRight" size={20} stroke={2.3} />
          </button>
        </div>
      </Section>

      <div className="chip-row st-chips">
        <button className={`chip${!group ? ' on' : ''}`} onClick={() => setGroup(null)}>
          Tất cả {stats.length}
        </button>
        {groups.map((g) => (
          <button key={g.label} className={`chip${group === g.label ? ' on' : ''}`} onClick={() => setGroup(g.label)}>
            {g.label} {g.people}
          </button>
        ))}
        {group && !groups.some((g) => g.label === group) && <button className="chip on">{group} 0</button>}
      </div>

      <Section style={{ paddingTop: 10 }}>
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
          <div className="st-nums">
            <span className={tot.passed ? 'c-green' : 'c3'}>
              <b>{tot.passed}</b> chấm Đạt
            </span>
            <span className={tot.unreviewed ? 'c-purple' : 'c3'}>
              <b>{tot.unreviewed}</b> chờ chấm
            </span>
            <span className={tot.leave ? '' : 'c3'}>
              <b>{tot.leave}</b> lượt Off Phép
            </span>
          </div>
          <div className="t-foot c2 st-scope">
            {group || 'Cả siêu thị'} · {tot.people} người phụ trách khu vực
            {tot.unfixed ? ` · ${tot.unfixed} báo cáo Không đạt không chụp lại` : ''}
          </div>
        </div>
        {months.pending.length > 0 && (
          <p className="t-foot c-orange st-note">
            Số liệu {months.pending.map((ym) => `tháng ${Number(ym.slice(5))}`).join(', ')} đang được máy chủ tổng hợp, xem lại sau ít phút.
          </p>
        )}
        {months.failed && <p className="t-foot c-red st-note">Chưa tải được số liệu các tháng trước. Kiểm tra mạng rồi mở lại.</p>}
        <div className="row gap8 mt12">
          <button className="btn gray st-act" disabled={loading || !stats.length} onClick={copyReport}>
            <Icon name="copy" size={18} />
            Sao chép báo cáo
          </button>
          <button className="btn gray st-act" disabled={loading || !stats.length || busy} onClick={exportImage}>
            <Icon name="photo" size={18} />
            {busy ? 'Đang tạo ảnh…' : 'Xuất ảnh'}
          </button>
        </div>
      </Section>

      {!group && (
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
      )}

      {loading ? (
        <Section>
          <div className="card center">
            <span className="spinner" />
          </div>
        </Section>
      ) : !stats.length ? (
        <Section>
          <Empty icon="chart" title="Chưa có dữ liệu" text={kind === 'day' && isCurrent ? 'Chưa có báo cáo nào phải nộp hôm nay.' : 'Thống kê xuất hiện khi khu vực đã được phân công.'} />
        </Section>
      ) : !group && view === 'group' ? (
        <Section footer="Chạm vào một nhóm để lọc: các thẻ số liệu phía trên đổi theo nhóm đó. Đã báo cáo tính theo lượt khu vực × ngày; Không đạt là số lần bị chấm Không đạt phải chụp lại.">
          <Group>
            {groups.map((g) => (
              <button key={g.label} className="cell st-row" onClick={() => setGroup(g.label)}>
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
          <Section style={{ paddingTop: 12 }} footer={`Người nhiều lỗi nhất lên đầu (không báo cáo, rồi không đạt, rồi trễ). ${kind === 'year' ? 'Chạm để xem từng tháng.' : 'Chạm để xem báo cáo từng ngày.'}`}>
            {people.length ? (
              <Group>
                {people.map((x) => (
                  <PersonStatRow key={x.uid} x={x} group={groupOf(x.uid)} onClick={() => openPerson(x.uid)} />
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

export function RateBar({ rate }: { rate: number }) {
  return (
    <div className="bar" style={{ marginTop: 8 }}>
      <i style={{ width: `${rate}%`, background: rate >= 90 ? 'var(--green)' : rate >= 70 ? 'var(--orange)' : 'var(--red)' }} />
    </div>
  );
}

/** Các con số của một người / một nhóm: đã nộp, trễ, không báo cáo, không đạt (số 0 hiện mờ) */
export function StatNums({ x }: { x: Pick<StatTotals, 'required' | 'ontime' | 'late' | 'missing' | 'fails'> }) {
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
          {x.leave ? ` · Off Phép ${x.leave} lượt` : ''}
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
