// Lịch nghỉ của quản lý: một thẻ số liệu theo tháng, các mục lớn (bấm vào mới mở danh sách) và ô tìm nhân viên.
import { useMemo, useState, type ReactNode } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { addDays, dm, longDate, vnAt, vnDate, weekdayName } from '../../lib/time';
import { addLeave, notify, removeLeave } from '../../lib/actions';
import { LEAVE_KINDS, leaveStats, needsRest, NO_DEPT, type LeavePersonStat, type LeaveStats } from '../../lib/leaves';
import { REST_REMINDER_TITLE, pickRestReminder } from '../../lib/restReminders';
import { matches, shortName } from '../../lib/text';
import { useActor } from '../shared';
import { useDecide } from './decide';
import { KindTag, LeaveSheet } from './Leaves';
import { LeaveWeekScreen } from './LeaveWeek';
import type { Leave, UserProfile } from '../../lib/types';

/** Số tháng gần nhất chọn được */
const MONTHS = 6;
const monthOf = (date: string) => date.slice(0, 7);
const monthLabel = (ym: string) => `Tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`;
const recentMonths = (today: string) => {
  const list = [monthOf(today)];
  while (list.length < MONTHS) list.push(monthOf(addDays(`${list[list.length - 1]}-01`, -1)));
  return list;
};
const kindText = (p: LeavePersonStat) =>
  LEAVE_KINDS.filter((k) => p.byKind[k.key])
    .map((k) => `${k.short} ${p.byKind[k.key]}`)
    .join(' · ');

/** Đơn nghỉ của một tháng. Tháng này dùng dữ liệu đã tải sẵn; tháng cũ hơn đọc riêng để đủ cả tháng. */
function useMonthLeaves(ym: string): { leaves: Leave[]; stats: LeaveStats; loading: boolean } {
  const s = useSession();
  const d = useStoreData();
  const current = ym === monthOf(vnDate());
  const old = useWatch<Leave>('leaves', !current && s.storeCode ? [['storeCode', '==', s.storeCode], ['date', '>=', `${ym}-01`], ['date', '<=', `${ym}-31`]] : null);
  const leaves = current ? d.leaves : old.data;
  const stats = useMemo(() => leaveStats(leaves, d.active, ym), [leaves, d.active, ym]);
  return { leaves, stats, loading: current ? d.loading : old.loading };
}

/** Nút tháng: bấm để chọn trong danh sách, không phải gõ (máy Mac không có bảng chọn tháng sẵn) */
function MonthButton({ ym, setYm }: { ym: string; setYm: (ym: string) => void }) {
  const ui = useUI();
  return (
    <button
      type="button"
      className="leave-month"
      aria-label={`Chọn tháng, đang xem ${monthLabel(ym)}`}
      onClick={async () => {
        const v = await ui.actions(recentMonths(vnDate()).map((m) => ({ label: monthLabel(m), value: m, icon: m === ym ? ('check' as const) : undefined })), 'Chọn tháng');
        if (v) setYm(v);
      }}
    >
      {monthLabel(ym)}
      <Icon name="chevronDown" size={13} stroke={2.6} />
    </button>
  );
}

/** Dòng một đơn nghỉ: vuốt hoặc chạm để duyệt, vuốt để xoá. byDate: tiêu đề là ngày (trang của một người) */
function useLeaveRow() {
  const d = useStoreData();
  const ui = useUI();
  const { leave: decide } = useDecide();
  return (l: Leave, byDate = false): ReactNode => {
    const wait = l.status === 'pending';
    const upcoming = l.date >= vnDate();
    return (
      <SwipeRow
        key={l.id}
        actions={[
          ...(wait
            ? [
                { label: 'Duyệt', icon: 'check' as const, color: 'green', onClick: () => void decide(l, true) },
                { label: 'Từ chối', icon: 'xmark' as const, color: 'orange', onClick: () => void decide(l, false) },
              ]
            : []),
          ...(upcoming ? [{ label: 'Xoá', icon: 'trash' as const, color: 'red', onClick: () => removeLeave(l) }] : []),
        ]}
      >
        <Cell
          leading={byDate ? undefined : <Avatar name={l.userName} src={d.byUid(l.uid)?.photoURL} size={36} />}
          sepInset={byDate ? 16 : 64}
          title={byDate ? `${weekdayName(l.date)}, ${dm(l.date)}` : l.userName}
          sub={l.reason || undefined}
          trailing={wait ? <Pill sm color="orange">Chờ duyệt</Pill> : <KindTag kind={l.kind} reason={l.reason} />}
          onClick={
            wait
              ? async () => {
                  const v = await ui.actions(
                    [
                      { label: 'Duyệt nghỉ', value: 'ok', icon: 'check' },
                      { label: 'Không duyệt', value: 'no', icon: 'xmark', destructive: true },
                    ],
                    `${l.userName} · ${dm(l.date)}`,
                  );
                  if (v) await decide(l, v === 'ok');
                }
              : undefined
          }
        />
      </SwipeRow>
    );
  };
}

/** Nhân viên kèm số ngày nghỉ trong tháng, chạm để xem từng ngày. all: kể cả người chưa nghỉ ngày nào (khi tìm) */
function PeopleList({ stats, ym, q, all }: { stats: LeaveStats; ym: string; q: string; all?: boolean }) {
  const d = useStoreData();
  const nav = useNav();
  const rows = useMemo(() => {
    const seen = new Set(stats.perPerson.map((p) => p.uid));
    const rest = all
      ? d.active
          .filter((m) => !seen.has(m.uid))
          .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'))
          .map((m) => ({ uid: m.uid, name: m.fullName, days: 0, sub: 'Chưa nghỉ ngày nào' }))
      : [];
    return [...stats.perPerson.map((p) => ({ uid: p.uid, name: p.name, days: p.days, sub: kindText(p) })), ...rest].filter((x) => {
      const m = d.byUid(x.uid);
      return matches(`${x.name} ${m?.userCode || ''} ${m?.brand || ''}`, q);
    });
  }, [stats, d, q, all]);
  if (!rows.length)
    return q ? <Empty icon="search" title="Không tìm thấy" text="Thử tên khác hoặc mã nhân viên." /> : <Empty icon="person" title="Chưa có ngày nghỉ" text={`${monthLabel(ym)} chưa có ngày nghỉ được duyệt.`} />;
  return (
    <Section>
      <Group>
        {rows.map((x) => (
          <Cell
            key={x.uid}
            leading={<Avatar name={x.name} src={d.byUid(x.uid)?.photoURL} size={32} />}
            sepInset={60}
            title={x.name}
            sub={x.sub}
            detail={`${x.days} ngày`}
            chevron
            onClick={() => nav.push(<LeavePersonScreen uid={x.uid} name={x.name} ym={ym} />)}
          />
        ))}
      </Group>
    </Section>
  );
}

const Search = ({ q, setQ }: { q: string; setQ: (q: string) => void }) => (
  <div style={{ padding: '6px 16px 0' }}>
    <SearchBar value={q} onChange={setQ} placeholder="Tìm nhân viên" />
  </div>
);

export function LeavesScreen() {
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const today = vnDate();
  const [q, setQ] = useState('');
  const [ym, setYm] = useState(monthOf(today));
  const { stats: st, loading } = useMonthLeaves(ym);

  const upcoming = d.leaves.filter((l) => l.date >= today && l.status !== 'rejected');
  const offToday = upcoming.filter((l) => l.date === today && l.status === 'approved').length;
  const waiting = upcoming.filter((l) => l.status === 'pending').length;
  const past = d.leaves.filter((l) => l.date < today && l.status === 'approved');
  const resting = d.active.filter((m) => needsRest(d.leaves, m.uid, today));
  const top = st.perPerson[0];

  return (
    <Page
      title="Lịch nghỉ"
      large={false}
      right={
        <button className="glass-btn icon prominent" aria-label="Báo nghỉ" onClick={() => ui.sheet((c) => <LeaveSheet close={c} onSave={(l) => addLeave(l, actor, [])} />)}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
      headerExtra={<Search q={q} setQ={setQ} />}
    >
      {q.trim() ? (
        loading ? (
          <SkeletonList rows={4} title={false} />
        ) : (
          <PeopleList stats={st} ym={ym} q={q} all />
        )
      ) : (
        <>
          <Section>
            <Group>
              <div className="leave-stat-head">
                <div>
                  <b className="leave-stat-num">{loading ? '…' : st.total}</b> ngày nghỉ · {loading ? '…' : st.people} người
                </div>
                <MonthButton ym={ym} setYm={setYm} />
              </div>
              <div className="leave-kind-totals">
                {LEAVE_KINDS.map((k) => (
                  <span key={k.key} className="kind-tag" style={{ background: k.grad }}>
                    {k.short} · {st.byKind[k.key]}
                  </span>
                ))}
              </div>
              <Cell
                icon="person"
                iconColor="blue"
                title="Theo cá nhân"
                sub={top ? `Nhiều nhất: ${top.name}, ${top.days} ngày` : 'Chưa có ngày nghỉ'}
                detail={`${st.people} người`}
                chevron
                onClick={() => nav.push(<LeavePeopleScreen ym={ym} />)}
              />
              <Cell icon="people" iconColor="indigo" title="Theo bộ phận" detail={`${st.perDept.length} bộ phận`} chevron onClick={() => nav.push(<LeaveDeptsScreen ym={ym} />)} />
            </Group>
          </Section>
          <Section>
            <Group>
              <Cell
                icon="calendar"
                iconColor="orange"
                title="Hôm nay và sắp tới"
                sub={offToday ? `Hôm nay ${offToday} người nghỉ` : 'Hôm nay không ai nghỉ'}
                detail={waiting ? undefined : `${upcoming.length} đơn`}
                trailing={waiting ? <Pill sm color="orange">{waiting} chờ duyệt</Pill> : undefined}
                chevron
                onClick={() => nav.push(<LeaveUpcomingScreen />)}
              />
              <Cell icon="sparkles" iconColor="green" title="Cần nghỉ ngơi" sub="7 ngày gần nhất chưa nghỉ ngày nào" detail={`${resting.length} người`} chevron onClick={() => nav.push(<LeaveRestScreen />)} />
              <Cell icon="clock" iconColor="gray" title="Đã nghỉ gần đây" detail={`${Math.min(PAST_MAX, past.length)} lượt`} chevron onClick={() => nav.push(<LeavePastScreen />)} />
              <Cell icon="grid" iconColor="teal" title="Bảng nghỉ theo tuần" sub="Danh sách nhân viên, xuất ảnh" chevron onClick={() => nav.push(<LeaveWeekScreen />)} />
            </Group>
          </Section>
        </>
      )}
    </Page>
  );
}

/** Từng nhân viên nghỉ bao nhiêu ngày trong tháng */
function LeavePeopleScreen({ ym: ym0 }: { ym: string }) {
  const [ym, setYm] = useState(ym0);
  const [q, setQ] = useState('');
  const { stats, loading } = useMonthLeaves(ym);
  return (
    <Page title="Theo cá nhân" large={false} headerExtra={<Search q={q} setQ={setQ} />}>
      <div className="leave-sub-head">
        <span className="c2">Chỉ tính đơn đã duyệt</span>
        <MonthButton ym={ym} setYm={setYm} />
      </div>
      {loading ? <SkeletonList rows={6} title={false} /> : <PeopleList stats={stats} ym={ym} q={q} all={!!q.trim()} />}
    </Page>
  );
}

function LeaveDeptsScreen({ ym: ym0 }: { ym: string }) {
  const [ym, setYm] = useState(ym0);
  const { stats, loading } = useMonthLeaves(ym);
  const max = Math.max(1, ...stats.perDept.map((x) => x.days));
  return (
    <Page title="Theo bộ phận" large={false}>
      <div className="leave-sub-head">
        <span className="c2">Chỉ tính đơn đã duyệt</span>
        <MonthButton ym={ym} setYm={setYm} />
      </div>
      {loading ? (
        <SkeletonList rows={3} title={false} />
      ) : !stats.perDept.length ? (
        <Empty icon="calendar" title="Chưa có ngày nghỉ" text={`${monthLabel(ym)} chưa có ngày nghỉ được duyệt.`} />
      ) : (
        <Section>
          <Group>
            {stats.perDept.map((x) => (
              <div key={x.dept} className="leave-bar-row">
                <div className="leave-bar-top">
                  <span className="t-body">{x.dept}</span>
                  <span className="c2">
                    <b>{x.days}</b> ngày · {x.people} người
                  </span>
                </div>
                <div className="leave-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round((x.days / max) * 100)}%` }} />
                </div>
              </div>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

/** Các ngày nghỉ của một người: sắp tới, và trong tháng đang chọn */
function LeavePersonScreen({ uid, name, ym: ym0 }: { uid: string; name: string; ym: string }) {
  const d = useStoreData();
  const today = vnDate();
  const [ym, setYm] = useState(ym0);
  const { leaves, stats, loading } = useMonthLeaves(ym);
  const row = useLeaveRow();
  const stat = stats.perPerson.find((p) => p.uid === uid);
  const mine = (list: Leave[]) => list.filter((l) => l.uid === uid && l.status !== 'rejected');
  const upcoming = mine(d.leaves)
    .filter((l) => l.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const inMonth = mine(leaves)
    .filter((l) => l.date < today && l.date.startsWith(ym))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <Page title={name} large={false}>
      <Section>
        <Group>
          <div className="leave-stat-head">
            <div>
              <b className="leave-stat-num">{loading ? '…' : stat?.days || 0}</b> ngày nghỉ
            </div>
            <MonthButton ym={ym} setYm={setYm} />
          </div>
          <div className="leave-kind-totals">
            {stat ? (
              LEAVE_KINDS.filter((k) => stat.byKind[k.key]).map((k) => (
                <span key={k.key} className="kind-tag" style={{ background: k.grad }}>
                  {k.short} · {stat.byKind[k.key]}
                </span>
              ))
            ) : (
              <span className="t-sub c2">{loading ? 'Đang tải…' : 'Tháng này chưa có ngày nghỉ được duyệt'}</span>
            )}
          </div>
        </Group>
      </Section>
      {upcoming.length > 0 && (
        <Section title="Hôm nay và sắp tới" small>
          <Group>{upcoming.map((l) => row(l, true))}</Group>
        </Section>
      )}
      {inMonth.length > 0 && (
        <Section title={`Đã nghỉ trong ${monthLabel(ym).toLowerCase()}`} small>
          <Group>{inMonth.map((l) => row(l, true))}</Group>
        </Section>
      )}
    </Page>
  );
}

function LeaveUpcomingScreen() {
  const d = useStoreData();
  const today = vnDate();
  const row = useLeaveRow();
  const byDate = new Map<string, Leave[]>();
  d.leaves
    .filter((l) => l.date >= today && l.status !== 'rejected')
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((l) => byDate.set(l.date, [...(byDate.get(l.date) || []), l]));
  return (
    <Page title="Hôm nay và sắp tới" large={false}>
      {byDate.size ? (
        [...byDate.entries()].map(([date, list]) => (
          <Section key={date} title={`${date === today ? 'Hôm nay' : longDate(vnAt(date, '12:00'))} · ${list.length} người`} small>
            <Group>{list.map((l) => row(l))}</Group>
          </Section>
        ))
      ) : (
        <Empty icon="calendar" title="Chưa có lịch nghỉ" text="Báo nghỉ để trạng thái hiển thị nhãn Off, không bị nhắc nhở và không tính vào báo cáo ngày đó." />
      )}
    </Page>
  );
}

const PAST_MAX = 30;
function LeavePastScreen() {
  const d = useStoreData();
  const today = vnDate();
  const past = d.leaves
    .filter((l) => l.date < today && l.status === 'approved')
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, PAST_MAX);
  return (
    <Page title="Đã nghỉ gần đây" large={false}>
      {past.length ? (
        <Section footer={`${PAST_MAX} lượt nghỉ gần nhất. Tìm theo tên ở trang Lịch nghỉ để xem đủ từng người.`}>
          <Group>
            {past.map((l) => (
              <Cell key={l.id} leading={<Avatar name={l.userName} src={d.byUid(l.uid)?.photoURL} size={32} />} sepInset={60} title={l.userName} detail={dm(l.date)} />
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="calendar" title="Chưa có ai nghỉ" text="Các ngày nghỉ đã duyệt sẽ hiện ở đây." />
      )}
    </Page>
  );
}

function LeaveRestScreen() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const [q, setQ] = useState('');
  const [sending, setSending] = useState(false);
  const today = vnDate();
  const resting = d.active.filter((m) => needsRest(d.leaves, m.uid, today));
  const shown = resting.filter((m) => matches(`${m.fullName} ${m.userCode || ''} ${m.brand || ''}`, q));

  /** Quản lý gửi lời nhắc nghỉ ngơi cho một hoặc nhiều nhân viên. Chỉ người nhận thấy, quản lý không ép buộc. */
  const sendRest = async (targets: UserProfile[]) => {
    const storeCode = s.storeCode;
    if (!targets.length || sending || !storeCode) return;
    setSending(true);
    try {
      // Mỗi người nhận một câu nhắc riêng (đã thay tên)
      await Promise.all(
        targets.map((m) => notify([m.uid], storeCode, actor, { title: REST_REMINDER_TITLE, body: pickRestReminder(m.fullName) })),
      );
      ui.toast({ text: targets.length === 1 ? `Đã gửi nhắc nghỉ tới ${shortName(targets[0].fullName)}` : `Đã gửi nhắc nghỉ tới ${targets.length} người`, icon: 'check', color: 'green' });
    } catch {
      ui.toast({ text: 'Chưa gửi được, thử lại sau', icon: 'xmark', color: 'red' });
    } finally {
      setSending(false);
    }
  };

  return (
    <Page title="Cần nghỉ ngơi" large={false} headerExtra={resting.length ? <Search q={q} setQ={setQ} /> : undefined}>
      {!resting.length ? (
        <Empty icon="sparkles" title="Mọi người đều đã nghỉ" text="Trong 7 ngày gần nhất ai cũng có ít nhất một ngày nghỉ." />
      ) : !shown.length ? (
        <Empty icon="search" title="Không tìm thấy" text="Người này đã nghỉ trong 7 ngày gần nhất hoặc đã có lịch nghỉ." />
      ) : (
        <Section footer="Trong 7 ngày gần nhất chưa nghỉ ngày nào và chưa có lịch nghỉ. Bấm Nhắc nghỉ để gửi một lời nhắc riêng cho nhân viên đó; chỉ quản lý thấy danh sách này.">
          <Group>
            {!q.trim() && (
              <Cell
                icon="bell"
                iconColor="orange"
                title={`Nhắc nghỉ tất cả (${resting.length} người)`}
                onClick={async () => {
                  const v = await ui.actions([{ label: `Gửi nhắc nghỉ cho ${resting.length} người`, value: 'ok', icon: 'check' }], 'Nhắc nghỉ ngơi');
                  if (v === 'ok') await sendRest(resting);
                }}
              />
            )}
            {shown.map((m) => (
              <Cell
                key={m.uid}
                leading={<Avatar name={m.fullName} src={m.photoURL} size={32} />}
                sepInset={60}
                title={m.fullName}
                sub={m.department || NO_DEPT}
                trailing={
                  <button className="glass-btn" disabled={sending} onClick={() => sendRest([m])}>
                    Nhắc nghỉ
                  </button>
                }
              />
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}
