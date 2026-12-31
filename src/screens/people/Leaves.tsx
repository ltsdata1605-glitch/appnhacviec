import { useState, type CSSProperties } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, Section, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { celebrate } from '../../ui/Celebration';
import { addDays, dm, longDate, vnAt, vnDate } from '../../lib/time';
import { addLeave, notify, removeLeave } from '../../lib/actions';
import { LEAVE_KINDS, kindInfo, leaveKindOf, leaveStats, needsRest, NO_DEPT, pickWish } from '../../lib/leaves';
import { REST_REMINDER_TITLE, pickRestReminder } from '../../lib/restReminders';
import { shortName } from '../../lib/text';
import { PersonPicker, useActor } from '../shared';
import { useDecide } from './decide';
import { LeaveWeekScreen } from './LeaveWeek';
import type { Leave, LeaveKind, UserProfile } from '../../lib/types';

/** Nhãn Off nổi bật theo loại nghỉ */
export function KindTag({ kind, reason }: { kind?: LeaveKind; reason?: string }) {
  const info = kindInfo(kind ?? leaveKindOf({ reason }));
  return (
    <span className="kind-tag" style={{ background: info.grad }}>
      {info.short}
    </span>
  );
}

export function LeaveSheet({ close, presetUid, onSave, self }: { close: () => void; presetUid?: string; onSave: (l: Omit<Leave, 'id' | 'createdAt'>) => Promise<void>; self?: boolean }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const [uid, setUid] = useState(presetUid || '');
  const [kind, setKind] = useState<LeaveKind | null>(null);
  const [from, setFrom] = useState(vnDate());
  const [to, setTo] = useState(vnDate());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const person = d.byUid(uid) || (self ? s.profile : undefined);
  const days: string[] = [];
  for (let x = from; x <= to && days.length < 31; x = addDays(x, 1)) days.push(x);
  const otherMissing = kind === 'other' && !reason.trim();

  return (
    <>
      <SheetHead
        title={self ? 'Đăng ký off phép' : 'Báo nghỉ'}
        onCancel={close}
        doneLabel={self ? 'Gửi' : 'Lưu'}
        doneDisabled={!person || !days.length || !kind || otherMissing}
        busy={busy}
        onDone={async () => {
          if (!person || !kind) return;
          setBusy(true);
          const info = kindInfo(kind);
          const reasonText = kind === 'other' ? reason.trim() : info.label;
          // Câu chúc: mỗi người không nhận lại câu đã dùng trong tháng
          const wish = pickWish(kind, person.fullName, person.uid, d.leaves);
          for (const date of days)
            await onSave({
              storeCode: s.storeCode!,
              uid: person.uid,
              userName: person.fullName,
              date,
              reason: reasonText,
              kind,
              wish,
              status: self ? 'pending' : 'approved',
              createdBy: actor.uid,
            });
          const dates = days.length > 1 ? `${dm(days[0])} – ${dm(days[days.length - 1])} (${days.length} ngày)` : dm(days[0]);
          celebrate({
            variant: 'leave',
            kind,
            title: self ? 'Đã gửi đơn xin nghỉ' : 'Đã báo nghỉ',
            name: person.fullName,
            dates,
            wish,
            sound: true,
          });
          close();
        }}
      />
      <div className="sheet-body">
        <Section footer={self ? 'Quản lý sẽ duyệt. Ngày nghỉ được duyệt sẽ hiển thị nhãn Off, không bị nhắc nhở và không tính vào báo cáo ngày đó.' : 'Ngày nghỉ sẽ hiển thị nhãn Off, không bị nhắc nhở và không tính vào báo cáo ngày đó.'}>
          <Group>
            {!self && (
              <Cell
                leading={person ? <Avatar name={person.fullName} src={person.photoURL} size={32} /> : undefined}
                title="Nhân viên"
                detail={person?.fullName || 'Chọn'}
                chevron
                onClick={() => ui.sheet((c) => <PersonPicker title="Nhân viên nghỉ" people={d.active} selected={uid ? [uid] : []} close={c} onDone={(u) => setUid(u[0])} />)}
              />
            )}
          </Group>
        </Section>
        <Section title="Lý do nghỉ" small>
          <div className="leave-kinds" role="radiogroup" aria-label="Lý do nghỉ">
            {LEAVE_KINDS.map((k) => {
              const on = kind === k.key;
              return (
                <button
                  key={k.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`leave-kind${on ? ' on' : ''}`}
                  style={{ '--kg': k.grad } as CSSProperties}
                  onClick={() => setKind(k.key)}
                >
                  <span className="leave-kind-ico">
                    <Icon name={k.icon} size={20} stroke={2.1} />
                  </span>
                  <span className="leave-kind-label">{k.label}</span>
                </button>
              );
            })}
          </div>
          {kind === 'other' && (
            <Group>
              <div className="field">
                <label>Nhập lý do</label>
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: việc gia đình" autoFocus />
              </div>
            </Group>
          )}
        </Section>
        <Section title="Thời gian" small>
          <Group>
            <div className="field">
              <label>Từ ngày</label>
              <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} />
            </div>
            <div className="field">
              <label>Đến ngày</label>
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </div>
          </Group>
        </Section>
        {days.length > 1 && <div className="t-foot c2 center">{days.length} ngày</div>}
      </div>
    </>
  );
}

const monthOf = (date: string) => date.slice(0, 7);

export function LeavesScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const [sending, setSending] = useState(false);
  const today = vnDate();
  const [ym, setYm] = useState(monthOf(today));
  const upcoming = d.leaves.filter((l) => l.date >= today && l.status !== 'rejected').sort((a, b) => a.date.localeCompare(b.date));
  const past = d.leaves.filter((l) => l.date < today && l.status === 'approved').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
  const byDate = new Map<string, Leave[]>();
  upcoming.forEach((l) => byDate.set(l.date, [...(byDate.get(l.date) || []), l]));

  // Thống kê: dữ liệu lịch nghỉ tải 40 ngày gần nhất nên chỉ cho chọn tháng trong khoảng đó
  const st = leaveStats(d.leaves, d.active, ym);
  const minYm = monthOf(addDays(today, -40));
  const maxPct = Math.max(1, ...st.perDept.map((x) => x.days));
  const resting = d.active.filter((m) => needsRest(d.leaves, m.uid, today));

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

  const { leave: decide } = useDecide();
  const row = (l: Leave) => (
    <SwipeRow
      key={l.id}
      actions={[
        ...(l.status === 'pending'
          ? [
              { label: 'Duyệt', icon: 'check' as const, color: 'green', onClick: () => void decide(l, true) },
              { label: 'Từ chối', icon: 'xmark' as const, color: 'orange', onClick: () => void decide(l, false) },
            ]
          : []),
        { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => removeLeave(l) },
      ]}
    >
      <Cell
        leading={<Avatar name={l.userName} src={d.byUid(l.uid)?.photoURL} size={36} />}
        sepInset={64}
        title={l.userName}
        sub={l.reason || undefined}
        trailing={l.status === 'pending' ? <Pill sm color="orange">Chờ duyệt</Pill> : <KindTag kind={l.kind} reason={l.reason} />}
        onClick={
          l.status === 'pending'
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

  return (
    <Page
      title="Lịch nghỉ"
      large={false}
      right={
        <button className="glass-btn icon prominent" aria-label="Báo nghỉ" onClick={() => ui.sheet((c) => <LeaveSheet close={c} onSave={(l) => addLeave(l, actor, [])} />)}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      <Section title="Thống kê ngày nghỉ" small footer="Chỉ tính đơn đã duyệt. Số liệu 40 ngày gần nhất.">
        <Group>
          <div className="leave-stat-head">
            <div>
              <b className="leave-stat-num">{st.total}</b> ngày nghỉ · {st.people} người
            </div>
            <input type="month" aria-label="Chọn tháng" value={ym} min={minYm} max={monthOf(today)} onChange={(e) => e.target.value && setYm(e.target.value)} />
          </div>
          <div className="leave-kind-totals">
            {LEAVE_KINDS.map((k) => (
              <span key={k.key} className="kind-tag" style={{ background: k.grad }}>
                {k.short} · {st.byKind[k.key]}
              </span>
            ))}
          </div>
          <Cell icon="grid" iconColor="orange" title="Bảng nghỉ theo tuần" sub="Danh sách nhân viên, xuất ảnh" chevron onClick={() => nav.push(<LeaveWeekScreen />)} />
        </Group>
      </Section>
      <Section title="Theo bộ phận" small>
        <Group>
          {st.perDept.length ? (
            st.perDept.map((x) => (
              <div key={x.dept} className="leave-bar-row">
                <div className="leave-bar-top">
                  <span className="t-body">{x.dept}</span>
                  <span className="c2">
                    <b>{x.days}</b> ngày · {x.people} người
                  </span>
                </div>
                <div className="leave-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round((x.days / maxPct) * 100)}%` }} />
                </div>
              </div>
            ))
          ) : (
            <Empty icon="calendar" title="Chưa có ngày nghỉ" text="Tháng này chưa có ngày nghỉ được duyệt." />
          )}
        </Group>
      </Section>
      <Section title="Theo cá nhân" small>
        <Group>
          {st.perPerson.length ? (
            st.perPerson.map((p) => (
              <Cell
                key={p.uid}
                leading={<Avatar name={p.name} src={d.byUid(p.uid)?.photoURL} size={32} />}
                sepInset={60}
                title={p.name}
                sub={[p.dept === NO_DEPT ? '' : p.dept, ...LEAVE_KINDS.filter((k) => p.byKind[k.key]).map((k) => `${k.short} ${p.byKind[k.key]}`)].filter(Boolean).join(' · ')}
                detail={`${p.days} ngày`}
              />
            ))
          ) : (
            <Empty icon="person" title="Chưa có dữ liệu" text="Không có nhân viên nghỉ được duyệt trong tháng này." />
          )}
        </Group>
      </Section>
      <Section title="Cần nghỉ ngơi" small footer="Trong 7 ngày gần nhất chưa nghỉ ngày nào và chưa có lịch nghỉ. Bấm Nhắc để gửi một lời nhắc nghỉ ngơi riêng cho nhân viên đó; chỉ quản lý thấy danh sách này.">
        <Group>
          {resting.length ? (
            <>
              {resting.map((m) => (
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
              <Cell
                title={`Nhắc nghỉ tất cả (${resting.length} người)`}
                sepInset={0}
                onClick={async () => {
                  const v = await ui.actions([{ label: `Gửi nhắc nghỉ cho ${resting.length} người`, value: 'ok', icon: 'check' }], 'Nhắc nghỉ ngơi');
                  if (v === 'ok') await sendRest(resting);
                }}
              />
            </>
          ) : (
            <Empty icon="sparkles" title="Mọi người đều đã nghỉ" text="Trong 7 ngày gần nhất ai cũng có ít nhất một ngày nghỉ." />
          )}
        </Group>
      </Section>
      {byDate.size === 0 && !past.length ? (
        <Empty icon="calendar" title="Chưa có lịch nghỉ" text="Báo nghỉ để trạng thái hiển thị nhãn Off, không bị nhắc nhở và không tính vào báo cáo ngày đó." />
      ) : (
        [...byDate.entries()].map(([date, list]) => (
          <Section key={date} title={date === today ? 'Hôm nay' : longDate(vnAt(date, '12:00'))} small>
            <Group>{list.map(row)}</Group>
          </Section>
        ))
      )}
      {past.length > 0 && (
        <Section title="Đã nghỉ gần đây" small>
          <Group>
            {past.map((l) => (
              <Cell key={l.id} leading={<Avatar name={l.userName} size={32} />} sepInset={60} title={l.userName} detail={dm(l.date)} />
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}
