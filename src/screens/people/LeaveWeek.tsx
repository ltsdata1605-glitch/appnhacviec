// Thống kê nghỉ theo tuần: bảng nhân viên × 7 ngày, chọn tuần, lọc người có nghỉ / chưa nghỉ, xuất ảnh.
import { StatsButton } from '../stats/StatsButton';
import { Fragment, useMemo, useState, type CSSProperties } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Empty, Segmented, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { shareImage } from '../../lib/cashExport';
import { LEAVE_KINDS, kindInfo, leaveKindOf, leaveWeek, type LeaveWeekRow } from '../../lib/leaves';
import { leaveWeekImage } from '../../lib/leaveExport';
import { addDays, dm, dmy, now, vnDate, WEEKDAY_SHORT, weekdayName, weekdayOf, weekRange } from '../../lib/time';
import { useActor } from '../shared';
import { useDecide } from './decide';
import type { Leave } from '../../lib/types';

type Filter = 'all' | 'off' | 'none';
const SCOPE: Record<Filter, string> = { all: 'Tất cả nhân viên', off: 'Người có nghỉ', none: 'Người chưa nghỉ' };

/** Chọn tuần: mũi tên lùi / tới từng tuần, chạm vào giữa để mở lịch và chọn một ngày bất kỳ trong tuần cần xem */
function WeekPicker({ ws, setWs }: { ws: string; setWs: (w: string) => void }) {
  const cur = weekRange(vnDate()).from;
  const hint = ws === cur ? 'Tuần này' : ws === addDays(cur, -7) ? 'Tuần trước' : ws === addDays(cur, 7) ? 'Tuần sau' : 'Chạm để chọn tuần khác';
  return (
    <div className="lw-week">
      <button className="glass-btn icon shift-arrow" aria-label="Lùi một tuần" onClick={() => setWs(addDays(ws, -7))}>
        ‹
      </button>
      <label className="lw-pick">
        <b>
          Tuần {dm(ws)} – {dm(addDays(ws, 6))}
        </b>
        <span className="t-foot c3">{hint}</span>
        <input
          type="date"
          aria-label="Chọn ngày trong tuần cần xem"
          value={ws}
          onClick={(e) => {
            try {
              e.currentTarget.showPicker();
            } catch {
              /* máy tự mở lịch khi chạm */
            }
          }}
          onChange={(e) => e.target.value && setWs(weekRange(e.target.value).from)}
        />
      </label>
      <button className="glass-btn icon shift-arrow" aria-label="Tới một tuần" onClick={() => setWs(addDays(ws, 7))}>
        ›
      </button>
      {ws !== cur && (
        <button className="glass-btn lw-now" onClick={() => setWs(cur)}>
          Về tuần này
        </button>
      )}
    </div>
  );
}

export function LeaveWeekScreen() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const { leave: decide } = useDecide();
  const today = vnDate();
  const [ws, setWs] = useState(weekRange(today).from);
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState(false);
  // Đọc riêng theo tuần đang chọn: xem lại được cả tuần cũ hơn dữ liệu tải sẵn
  const { data, loading } = useWatch<Leave>('leaves', s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', ws], ['date', '<=', addDays(ws, 6)]] : null);
  const week = useMemo(() => leaveWeek(data, d.active, ws), [data, d.active, ws]);

  const has = (x: LeaveWeekRow) => x.approved + x.pending > 0;
  const off = week.rows.filter(has);
  const none = week.rows.filter((x) => !has(x));
  const rows = filter === 'off' ? off : filter === 'none' ? none : week.rows;
  const groups = [...new Set(rows.map((x) => x.group))];

  const onCell = async (x: LeaveWeekRow, l: Leave) => {
    const when = `${weekdayName(l.date)} ${dm(l.date)}`;
    const why = l.reason || kindInfo(leaveKindOf(l)).label;
    if (l.status !== 'pending') {
      ui.toast({ text: `${x.name} · ${when}: ${why}`, icon: 'calendar' });
      return;
    }
    const v = await ui.actions(
      [
        { label: 'Duyệt nghỉ', value: 'ok', icon: 'check' },
        { label: 'Không duyệt', value: 'no', icon: 'xmark', destructive: true },
      ],
      `${x.name} · ${when} · ${why}`,
    );
    if (v) await decide(l, v === 'ok');
  };

  const exportImage = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await leaveWeekImage({
        storeName: s.store ? `${s.store.code} · ${s.store.name}` : s.storeCode || '',
        period: `Tuần ${dm(ws)} – ${dmy(addDays(ws, 6))}`,
        scope: SCOPE[filter],
        week,
        rows,
        by: actor.name,
        at: now(),
      });
      await shareImage(blob, `thong-ke-nghi-${ws}${filter === 'all' ? '' : filter === 'off' ? '-co-nghi' : '-chua-nghi'}.png`);
    } catch (e) {
      console.error('Xuất ảnh thống kê nghỉ', e);
      ui.toast({ text: 'Không tạo được ảnh, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title="Thống kê nghỉ"
      large={false}
      right={
        <>
          <StatsButton feature="leave" />
          <button className="glass-btn icon" aria-label="Xuất ảnh bảng nghỉ" disabled={loading || d.loading || busy || !rows.length} onClick={() => void exportImage()}>
            <Icon name="photo" size={20} />
          </button>
        </>
      }
    >
      <div className="lw">
        <WeekPicker ws={ws} setWs={setWs} />
        <div className="lw-sum">
          <b>{week.approved}</b> ngày nghỉ · <b>{week.rows.filter((x) => x.approved).length}</b> người
          {week.pending > 0 && (
            <>
              {' '}
              · <b className="lw-wait">{week.pending}</b> đơn chờ duyệt
            </>
          )}
        </div>
        <Segmented
          fill
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `Tất cả ${week.rows.length}` },
            { value: 'off', label: `Có nghỉ ${off.length}` },
            { value: 'none', label: `Chưa nghỉ ${none.length}` },
          ]}
        />
        {loading || d.loading ? (
          <SkeletonList rows={6} title={false} />
        ) : !rows.length ? (
          <Empty icon="calendar" title={filter === 'none' ? 'Ai cũng có ngày nghỉ' : 'Chưa có ai nghỉ'} text="Chọn tuần khác hoặc xem Tất cả." />
        ) : (
          <div className="lw-table">
            <table>
              <thead>
                <tr>
                  <th className="lw-name">Nhân viên</th>
                  {week.days.map((x) => (
                    <th key={x} className={`${x === today ? 'today' : ''}${weekdayOf(x) % 7 === 0 ? ' sun' : ''}`}>
                      {WEEKDAY_SHORT[weekdayOf(x) % 7]}
                      <span>{x.slice(8)}</span>
                    </th>
                  ))}
                  <th>Tổng</th>
                </tr>
                <tr className="lw-count">
                  <th className="lw-name">Số người nghỉ</th>
                  {week.days.map((x) => (
                    <td key={x} className={week.perDay[x] ? '' : 'zero'}>
                      {week.perDay[x]}
                    </td>
                  ))}
                  <td>{week.approved}</td>
                </tr>
              </thead>
              <tbody>
                {groups.map((gr) => {
                  const list = rows.filter((x) => x.group === gr);
                  return (
                    <Fragment key={gr}>
                      {groups.length > 1 && (
                        <tr className="lw-group">
                          <th colSpan={8}>
                            {gr} · {list.length} người
                          </th>
                          <td>{list.reduce((n, x) => n + x.approved, 0)}</td>
                        </tr>
                      )}
                      {list.map((x) => (
                        <tr key={x.uid}>
                          <th className="lw-name">{x.name}</th>
                          {week.days.map((day) => {
                            const l = x.days[day];
                            if (!l) return <td key={day} />;
                            const info = kindInfo(leaveKindOf(l));
                            const wait = l.status === 'pending';
                            return (
                              <td key={day}>
                                <button
                                  className={`lw-cell${wait ? ' wait' : ''}`}
                                  style={{ '--kc': info.color } as CSSProperties}
                                  onClick={() => void onCell(x, l)}
                                  aria-label={`${x.name} ${weekdayName(day)} ${dm(day)}: ${l.reason || info.label}${wait ? ', chờ duyệt' : ''}`}
                                >
                                  {wait ? 'Chờ' : info.cell}
                                </button>
                              </td>
                            );
                          })}
                          <td className={`lw-total${x.approved ? '' : ' zero'}`}>{x.approved}</td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="t-foot c2 lw-note">
          {LEAVE_KINDS.map((k) => `${k.cell}: ${k.label}`).join(' · ')} · Chờ: đơn chưa duyệt, chưa tính vào tổng. Chạm vào ô để xem lý do hoặc duyệt đơn.
        </div>
        <button className="btn" disabled={loading || d.loading || busy || !rows.length} onClick={() => void exportImage()}>
          <Icon name="photo" size={18} />
          {busy ? 'Đang tạo ảnh…' : 'Xuất ảnh'}
        </button>
      </div>
    </Page>
  );
}
