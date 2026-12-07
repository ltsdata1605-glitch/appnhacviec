import { useMemo } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { Avatar, Empty, Group, Section } from '../../ui/controls';
import { WEEKDAY_SHORT, dm, monthRange, vnDate, weekdayOf, daysInRange } from '../../lib/time';
import { personStats, ontimeRate, submittedOf, sumStats, STATUS_META, reportKindOf, REPORT_META, type DayStatus, type PersonStats } from '../../lib/reports';
import { Icon } from '../../ui/Icon';
import { roleLine } from '../shared';
import { ReportDetailScreen } from './ReportDetail';
import { ReportRow, RateBar, StatNums } from './ReportsHome';
import type { Leave, Report, ReportKind } from '../../lib/types';

export function MonthCalendar({ ym, days, onDay }: { ym: string; days: Record<string, DayStatus>; onDay?: (date: string) => void }) {
  const { from, to } = monthRange(ym);
  return <RangeCalendar from={from} to={to} days={days} onDay={onDay} />;
}

/** Lịch theo khoảng ngày (một tuần hoặc một tháng), tuần bắt đầu từ Thứ Hai */
export function RangeCalendar({ from, to, days, onDay }: { from: string; to: string; days: Record<string, DayStatus>; onDay?: (date: string) => void }) {
  const list = daysInRange(from, to);
  const lead = weekdayOf(from) - 1;
  const today = vnDate();
  const heads = [1, 2, 3, 4, 5, 6, 0].map((i) => WEEKDAY_SHORT[i]);
  return (
    <div>
      <div className="cal">
        {heads.map((h) => (
          <div key={h} className="cal-h">
            {h}
          </div>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <div key={`e${i}`} />
        ))}
        {list.map((d) => {
          const st = days[d];
          return (
            <button key={d} className={`cal-d ${st || ''}${d === today ? ' today' : ''}`} onClick={() => onDay?.(d)} aria-label={`${dm(d)} ${st ? STATUS_META[st].label : ''}`}>
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="row gap12 wrap mt12 t-cap c2" style={{ justifyContent: 'center' }}>
        <span className="row gap4">
          <span className="dot green" /> Đúng giờ
        </span>
        <span className="row gap4">
          <span className="dot orange" /> Trễ
        </span>
        <span className="row gap4">
          <span className="dot red" /> Không báo cáo
        </span>
        <span className="row gap4">
          <span className="dot gray" /> Off Phép
        </span>
      </div>
    </div>
  );
}

/** Báo cáo của một người trong một tháng (ym) hoặc một khoảng ngày (from–to, ví dụ một tuần) */
export function PersonReportsScreen({ uid, ym, from: f, to: t, title, kind = '8nttt' }: { uid: string; ym?: string; from?: string; to?: string; title?: string; kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const month = ym || vnDate().slice(0, 7);
  const { from, to } = f && t ? { from: f, to: t } : monthRange(month);
  const heading = title || `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`;
  const person = d.byUid(uid);
  const reps = useWatch<Report>('reports', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const lv = useWatch<Leave>('leaves', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const kindReps = useMemo(() => reps.data.filter((r) => reportKindOf(r, d.areas) === kind), [reps.data, d.areas, kind]);
  const st = useMemo(
    () => (s.store && person ? personStats([person], d.areas, kindReps, s.store, lv.data, from, to, kind).find((x) => x.uid === uid) : undefined),
    [s.store, person, d.areas, kindReps, lv.data, from, to, uid, kind],
  );
  const mine = kindReps.filter((r) => r.uid === uid).sort((a, b) => b.submittedAt - a.submittedAt);
  const missingDays = st ? Object.entries(st.days).filter(([, v]) => v === 'missing' || v === 'overdue').map(([k]) => k).sort() : [];

  return (
    <Page title={person?.fullName || 'Nhân viên'} kicker={kind === 'price' ? REPORT_META.price.reportsTitle : undefined} large={false}>
      <PersonHead uid={uid} />
      {st && (
        <>
          <Section>
            <Boxes st={st} />
          </Section>
          <Section
            title={heading}
            small
            footer={`Tỷ lệ đúng giờ ${ontimeRate(st)}% · Chấm Đạt ${st.passed}${st.unreviewed ? ` · Chờ chấm ${st.unreviewed}` : ''}${st.unfixed ? ` · ${st.unfixed} báo cáo Không đạt không chụp lại` : ''}${st.leave ? ` · Off Phép ${st.leave} lượt` : ''}${st.streak > 1 ? ` · Đang thiếu ${st.streak} ngày liên tiếp` : ''}.`}
          >
            {from === to ? (
              <div className="card row gap8">
                <span className={`dot ${st.days[from] ? STATUS_META[st.days[from]].color : 'gray'}`} />
                <span className="t-body">{st.days[from] ? STATUS_META[st.days[from]].label : 'Không phải báo cáo'}</span>
              </div>
            ) : (
            <div className="card">
              <RangeCalendar
                from={from}
                to={to}
                days={st.days}
                onDay={(date) => {
                  const r = mine.find((x) => x.date === date);
                  if (r) nav.push(<ReportDetailScreen id={r.id} />);
                }}
              />
            </div>
            )}
          </Section>
          {missingDays.length > 0 && from !== to && (
            <Section title="Ngày không báo cáo" small>
              <div className="card t-body">{missingDays.map((x) => dm(x)).join(', ')}</div>
            </Section>
          )}
        </>
      )}
      {mine.length > 0 && (
        <Section title="Báo cáo đã gửi" small>
          <Group>
            {mine.map((r) => (
              <ReportRow key={r.id} r={r} onClick={() => nav.push(<ReportDetailScreen id={r.id} />)} />
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

function Box({ label, value, unit, color }: { label: string; value: number; unit?: string; color: string }) {
  return (
    <div className="stat" style={{ padding: '12px 12px 14px' }}>
      <div className="t-foot c2 semibold">{label}</div>
      <div className={`stat-value tnum ${value || color === 'c-green' ? color : 'c3'}`} style={{ fontSize: 30, lineHeight: '36px', marginTop: 2 }}>
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
    </div>
  );
}

function PersonHead({ uid }: { uid: string }) {
  const d = useStoreData();
  const person = d.byUid(uid);
  return (
    <div className="center" style={{ padding: '8px 20px 0' }}>
      <div style={{ display: 'inline-block' }}>
        <Avatar name={person?.fullName || d.nameOf(uid) || '?'} src={person?.photoURL} size={72} />
      </div>
      <div className="t-title2 mt8">{person?.fullName || d.nameOf(uid)}</div>
      <div className="t-sub c2">{person ? roleLine(person) : ''}</div>
    </div>
  );
}

function Boxes({ st }: { st: Pick<PersonStats, 'required' | 'ontime' | 'late' | 'missing' | 'fails'> }) {
  return (
    <div className="stat-grid">
      <Box label="Đã báo cáo" value={submittedOf(st)} unit={`/${st.required}`} color="c-green" />
      <Box label="Nộp trễ" value={st.late} color="c-orange" />
      <Box label="Không báo cáo" value={st.missing} color="c-red" />
      <Box label="Không đạt, làm lại" value={st.fails} color="c-red" />
    </div>
  );
}

/** Một người trong cả năm: tổng và từng tháng (số liệu đã tổng hợp sẵn) */
export function PersonYearScreen({ uid, year, months, kind = '8nttt' }: { uid: string; year: string; months: { ym: string; s: PersonStats }[]; kind?: ReportKind }) {
  const d = useStoreData();
  const nav = useNav();
  const tot = sumStats(months.map((m) => m.s));
  return (
    <Page title={d.byUid(uid)?.fullName || d.nameOf(uid) || 'Nhân viên'} kicker={kind === 'price' ? REPORT_META.price.reportsTitle : undefined} large={false}>
      <PersonHead uid={uid} />
      <Section>
        <Boxes st={tot} />
      </Section>
      <Section
        title={`Năm ${year}`}
        small
        footer={`Tỷ lệ đúng giờ ${ontimeRate(tot)}% · Chấm Đạt ${tot.passed}${tot.unfixed ? ` · ${tot.unfixed} báo cáo Không đạt không chụp lại` : ''}${tot.leave ? ` · Off Phép ${tot.leave} lượt` : ''}. Chạm một tháng để xem lịch báo cáo từng ngày.`}
      >
        {months.length ? (
          <Group>
            {[...months].reverse().map(({ ym, s }) => (
              <button key={ym} className="cell st-row" onClick={() => nav.push(<PersonReportsScreen uid={uid} ym={ym} kind={kind} />)}>
                <span className="cell-icon bg-blue">
                  <Icon name="calendar" size={19} />
                </span>
                <div className="cell-body">
                  <div className="row gap8">
                    <span className="cell-title grow">Tháng {Number(ym.slice(5))}</span>
                    <span className="t-foot c2">{ontimeRate(s)}% đúng giờ</span>
                  </div>
                  <StatNums x={s} />
                  <RateBar rate={ontimeRate(s)} />
                </div>
                <Icon name="chevronRight" size={17} stroke={2.4} className="chev" />
              </button>
            ))}
          </Group>
        ) : (
          <Empty icon="chart" title="Chưa có dữ liệu" />
        )}
      </Section>
    </Page>
  );
}
