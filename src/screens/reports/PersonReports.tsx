import { useMemo } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { Avatar, Group, Section } from '../../ui/controls';
import { WEEKDAY_SHORT, dm, monthRange, vnDate, weekdayOf, daysInRange } from '../../lib/time';
import { personStats, ontimeRate, submittedOf, STATUS_META, type DayStatus } from '../../lib/reports';
import { roleLine } from '../shared';
import { ReportDetailScreen } from './ReportDetail';
import { ReportRow } from './ReportsHome';
import type { Leave, Report } from '../../lib/types';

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
          <span className="dot gray" /> Nghỉ
        </span>
      </div>
    </div>
  );
}

/** Báo cáo của một người trong một tháng (ym) hoặc một khoảng ngày (from–to, ví dụ một tuần) */
export function PersonReportsScreen({ uid, ym, from: f, to: t, title }: { uid: string; ym?: string; from?: string; to?: string; title?: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const month = ym || vnDate().slice(0, 7);
  const { from, to } = f && t ? { from: f, to: t } : monthRange(month);
  const heading = title || `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`;
  const person = d.byUid(uid);
  const reps = useWatch<Report>('reports', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const lv = useWatch<Leave>('leaves', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', from], ['date', '<=', to]] : null);
  const st = useMemo(
    () => (s.store && person ? personStats([person], d.areas, reps.data, s.store, lv.data, from, to).find((x) => x.uid === uid) : undefined),
    [s.store, person, d.areas, reps.data, lv.data, from, to, uid],
  );
  const mine = reps.data.filter((r) => r.uid === uid).sort((a, b) => b.submittedAt - a.submittedAt);
  const missingDays = st ? Object.entries(st.days).filter(([, v]) => v === 'missing' || v === 'overdue').map(([k]) => k).sort() : [];

  return (
    <Page title={person?.fullName || 'Nhân viên'} large={false}>
      <div className="center" style={{ padding: '8px 20px 0' }}>
        <div style={{ display: 'inline-block' }}>
          <Avatar name={person?.fullName || '?'} src={person?.photoURL} size={72} />
        </div>
        <div className="t-title2 mt8">{person?.fullName}</div>
        <div className="t-sub c2">{person ? roleLine(person) : ''}</div>
      </div>
      {st && (
        <>
          <Section>
            <div className="stat-grid">
              <Box label="Đã báo cáo" value={submittedOf(st)} unit={`/${st.required}`} color="c-green" />
              <Box label="Nộp trễ" value={st.late} color="c-orange" />
              <Box label="Không báo cáo" value={st.missing} color="c-red" />
              <Box label="Không đạt, làm lại" value={st.fails} color="c-red" />
            </div>
          </Section>
          <Section
            title={heading}
            small
            footer={`Tỷ lệ đúng giờ ${ontimeRate(st)}%${st.unfixed ? ` · ${st.unfixed} báo cáo Không đạt không chụp lại` : ''}${st.leave ? ` · Nghỉ ${st.leave} lượt` : ''}${st.streak > 1 ? ` · Đang thiếu ${st.streak} ngày liên tiếp` : ''}.`}
          >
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
          </Section>
          {missingDays.length > 0 && (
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
