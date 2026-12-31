// Phân ca tuần.
//  - Quản lý: lưới nhân viên × 7 ngày, chọn “cọ” ca rồi chạm ô để xếp; chép tuần trước; số người mỗi ca; lưu nháp / công bố.
//  - Nhân viên: xem ca của mình và cả kho (lịch đã công bố), xin đổi ca (có thể đổi chéo với đồng nghiệp).
import { StatsButton } from '../stats/StatsButton';
import { useMemo, useState } from 'react';
import { Page } from '../../ui/Page';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Loading, Pill, Section, Segmented, SwipeRow, Switch } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { actorOf, saveErrorText } from '../../lib/actions';
import { addDays, dm, vnDate, WEEKDAY_SHORT, weekdayOf, weekdayName, relative } from '../../lib/time';
import { shortName } from '../../lib/text';
import { api } from '../../lib/backend';
import {
  copyPlan,
  coverage,
  settleSwap,
  requestSwap,
  saveShiftConfig,
  saveWeek,
  SHIFT_COLORS,
  shiftLabel,
  shiftsOf,
  shiftTime,
  weekDays,
  weekId,
  weekStartOf,
  type Plan,
  type ShiftDef,
  type ShiftSwap,
  type ShiftWeek,
} from '../../lib/shifts';
import type { Leave, Role } from '../../lib/types';
import { personGroup } from '../../lib/constants';

const wdShort = (d: string) => WEEKDAY_SHORT[weekdayOf(d) % 7];
const rangeText = (ws: string) => `${dm(ws)} – ${dm(addDays(ws, 6))}`;

function useShiftDefs() {
  const s = useSession();
  const { data } = useDoc<{ shifts?: ShiftDef[] }>('shiftConfigs', s.storeCode);
  return shiftsOf(data);
}

/** Lịch tuần: quản lý đọc cả bản nháp; nhân viên chỉ đọc bản đã công bố */
function useWeek(ws: string): { week: ShiftWeek | null; loading: boolean } {
  const s = useSession();
  const mgr = useDoc<ShiftWeek>('shiftWeeks', s.isManager && s.storeCode ? weekId(s.storeCode, ws) : null);
  const pub = useWatch<ShiftWeek>('shiftWeeks', !s.isManager && s.storeCode ? [['storeCode', '==', s.storeCode], ['weekStart', '==', ws], ['status', '==', 'published']] : null, [ws]);
  return s.isManager ? { week: mgr.data, loading: mgr.loading } : { week: pub.data[0] || null, loading: pub.loading };
}

function WeekNav({ ws, setWs }: { ws: string; setWs: (w: string) => void }) {
  const thisWeek = weekStartOf(vnDate());
  return (
    <div className="shift-weeknav">
      <button className="glass-btn icon shift-arrow" aria-label="Tuần trước" onClick={() => setWs(addDays(ws, -7))}>
        ‹
      </button>
      <button className="shift-weeklabel" onClick={() => setWs(thisWeek)}>
        <b>Tuần {rangeText(ws)}</b>
        <span className="t-foot c3">{ws === thisWeek ? 'Tuần này' : ws === addDays(thisWeek, 7) ? 'Tuần sau' : ws < thisWeek ? 'Đã qua · chạm để về tuần này' : 'Chạm để về tuần này'}</span>
      </button>
      <button className="glass-btn icon shift-arrow" aria-label="Tuần sau" onClick={() => setWs(addDays(ws, 7))}>
        ›
      </button>
    </div>
  );
}

function Chip({ def, on, onClick }: { def: ShiftDef; on?: boolean; onClick?: () => void }) {
  return (
    <button className={`shift-chip${on ? ' on' : ''}`} style={{ ['--sc' as string]: def.color }} onClick={onClick} aria-pressed={on}>
      <b>{def.key}</b>
      <span>{def.name}</span>
      {!def.off && <span className="t-foot">{shiftTime(def)}</span>}
    </button>
  );
}

/** Lưới nhân viên × ngày. onTap chỉ có khi được sửa. */
function Grid({ plan, days, people, defs, leaveOf, onTap, meUid }: { plan: Plan; days: string[]; people: { uid: string; name: string; sub?: string }[]; defs: ShiftDef[]; leaveOf: (u: string, d: string) => boolean; onTap?: (u: string, d: string) => void; meUid?: string }) {
  const byKey = new Map(defs.map((x) => [x.key, x]));
  const today = vnDate();
  const cov = coverage(plan, days, people.map((p) => p.uid), leaveOf);
  const working = defs.filter((x) => !x.off);
  return (
    <div className="shift-scroll">
      <table className="shift-grid">
        <thead>
          <tr>
            <th className="shift-name">Nhân viên</th>
            {days.map((d) => (
              <th key={d} className={d === today ? 'today' : ''}>
                {wdShort(d)}
                <span>{d.slice(8)}</span>
              </th>
            ))}
          </tr>
          {/* Số người mỗi ca theo ngày: đưa lên đầu lưới để thấy ngay */}
          {working.map((w, i) => (
            <tr key={w.key} className={`shift-cov${i === working.length - 1 ? ' last' : ''}`}>
              <th className="shift-name">
                <span className="shift-dot" style={{ background: w.color }} /> {w.name}
              </th>
              {days.map((d) => (
                <td key={d} className={cov[d][w.key] ? '' : 'zero'}>
                  {cov[d][w.key] || 0}
                </td>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.uid} className={p.uid === meUid ? 'me' : ''}>
              <th className="shift-name">
                {p.name}
                {p.sub && <small className="shift-sub">{p.sub}</small>}
              </th>
              {days.map((d) => {
                const k = plan[p.uid]?.[d];
                const def = k ? byKey.get(k) : undefined;
                const leave = leaveOf(p.uid, d);
                const label = leave ? 'Phép' : def?.key || '';
                return (
                  <td key={d}>
                    <button
                      className={`shift-cell${leave ? ' leave' : ''}${def ? ' set' : ''}`}
                      style={def && !leave ? { ['--sc' as string]: def.color } : undefined}
                      disabled={!onTap}
                      onClick={() => onTap?.(p.uid, d)}
                      aria-label={`${p.name} ${weekdayName(d)} ${dm(d)}: ${leave ? 'nghỉ phép' : shiftLabel(def)}`}
                    >
                      {label}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ShiftsScreen({ weekStart }: { weekStart?: string }) {
  const s = useSession();
  return s.isManager ? <ManagerShifts initial={weekStart} /> : <StaffShifts initial={weekStart} />;
}

// ═════════════════════════ Quản lý ═════════════════════════
function ManagerShifts({ initial }: { initial?: string }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const defs = useShiftDefs();
  const [ws, setWsRaw] = useState(initial || weekStartOf(vnDate()));
  const { week, loading } = useWeek(ws);
  const [draft, setDraft] = useState<Plan | null>(null);
  const [brush, setBrush] = useState<string>(defs[0]?.key || 'S');
  const [busy, setBusy] = useState(false);
  const swaps = useWatch<ShiftSwap>('shiftSwaps', s.storeCode ? [['storeCode', '==', s.storeCode], ['status', '==', 'pending']] : null, [s.storeCode]);
  const days = weekDays(ws);
  const plan = draft ?? week?.plan ?? {};
  // Lọc theo bộ phận: bộ phận ghi trong hồ sơ, chưa ghi thì theo chức vụ (PG tách theo hãng).
  // Giá trị lọc: 'all' | 'role:<chức vụ>' (cả nhóm AIO / PG / Quản lý) | tên bộ phận.
  const [dept, setDept] = useState('all');
  const deptOf = (u: { department?: string; role: Role; brand?: string }) => u.department?.trim() || personGroup(u);
  const inFilter = (u: { department?: string; role: Role; brand?: string }, f: string) =>
    f === 'all' || (f.startsWith('role:') ? u.role === f.slice(5) : deptOf(u) === f);
  const depts = useMemo(() => {
    const m = new Map<string, number>();
    for (const u of d.active) m.set(deptOf(u), (m.get(deptOf(u)) || 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [d.active]);
  const people = useMemo(
    () =>
      d.active
        .filter((u) => inFilter(u, dept))
        // Quản lý trước, rồi gom theo bộ phận / hãng (PG cùng hãng đứng cạnh nhau), trong nhóm theo tên
        .sort(
          (a, b) =>
            Number(b.role === 'manager') - Number(a.role === 'manager') ||
            Number(a.role === 'pg') - Number(b.role === 'pg') ||
            deptOf(a).localeCompare(deptOf(b), 'vi') ||
            a.fullName.localeCompare(b.fullName, 'vi'),
        )
        .map((u) => ({ uid: u.uid, name: shortName(u.fullName), sub: deptOf(u) })),
    [d.active, dept],
  );
  const leaves = useMemo(() => new Set(d.leaves.filter((l: Leave) => l.status === 'approved').map((l) => `${l.uid}|${l.date}`)), [d.leaves]);
  const leaveOf = (u: string, day: string) => leaves.has(`${u}|${day}`);

  const setWs = async (w: string) => {
    if (draft && !(await ui.confirm('Bỏ thay đổi chưa lưu?', `Lịch tuần ${rangeText(ws)} có thay đổi chưa lưu.`, 'Bỏ', true))) return;
    setDraft(null);
    setWsRaw(w);
  };
  const tap = (u: string, day: string) => {
    const next: Plan = { ...plan, [u]: { ...(plan[u] || {}) } };
    if (next[u][day] === brush) delete next[u][day];
    else next[u][day] = brush;
    setDraft(next);
  };
  const fillRow = async (mode: 'copy' | 'clear') => {
    // Đang lọc bộ phận: chỉ xoá / chép cho người trong bộ phận đó, giữ nguyên ca của người khác
    const only = dept !== 'all';
    if (mode === 'clear') {
      if (!(await ui.confirm(only ? `Xoá ca tuần này của ${dept}?` : 'Xoá hết ca tuần này?', undefined, 'Xoá', true))) return;
      if (!only) return void setDraft({});
      const next: Plan = { ...plan };
      for (const p of people) delete next[p.uid];
      setDraft(next);
      return;
    }
    const prev = await api().get<ShiftWeek>('shiftWeeks', weekId(s.storeCode!, addDays(ws, -7)));
    if (!prev?.plan || !Object.keys(prev.plan).length) return void ui.toast({ text: 'Tuần trước chưa có lịch', icon: 'warning' });
    const copied = copyPlan(prev.plan, addDays(ws, -7), ws, people.map((p) => p.uid));
    if (!only) setDraft(copied);
    else {
      const next: Plan = { ...plan };
      for (const p of people) {
        if (copied[p.uid]) next[p.uid] = copied[p.uid];
        else delete next[p.uid];
      }
      setDraft(next);
    }
    ui.toast({ text: 'Đã chép lịch tuần trước — nhớ Lưu', icon: 'check', color: 'green' });
  };
  const save = async (publish: boolean) => {
    if (busy || !s.storeCode) return;
    if (publish && !(await ui.confirm(week?.status === 'published' ? 'Cập nhật lịch đã công bố?' : 'Công bố lịch ca?', `Cả kho sẽ nhận thông báo và thấy lịch tuần ${rangeText(ws)}.`, 'Công bố'))) return;
    setBusy(true);
    try {
      await saveWeek(s.storeCode, ws, plan, defs.map((x) => x.key), actorOf(s.profile, s.auth), publish, week, d.active.map((u) => u.uid));
      setDraft(null);
      ui.toast({ text: publish ? 'Đã công bố lịch ca' : 'Đã lưu nháp', icon: 'check', color: 'green' });
    } catch {
      ui.toast({ text: 'Chưa lưu được, thử lại', icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const decide = async (sw: ShiftSwap, ok: boolean) => {
    try {
      if (!(await settleSwap(sw, ok, actorOf(s.profile, s.auth)))) return void ui.toast({ text: 'Tuần này chưa có lịch để đổi', icon: 'warning' });
      ui.toast({ text: ok ? 'Đã duyệt, lịch đã cập nhật' : 'Đã từ chối', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa xử lý được', message: saveErrorText(e) });
    }
  };
  const byKey = new Map(defs.map((x) => [x.key, x]));
  const status = week?.status === 'published' ? (draft ? 'Đã công bố · có thay đổi chưa lưu' : 'Đã công bố') : week ? (draft ? 'Nháp · chưa lưu' : 'Nháp — nhân viên chưa thấy') : draft ? 'Chưa lưu' : 'Chưa có lịch';

  return (
    <Page
      title="Phân ca tuần"
      right={
        <>
          <StatsButton feature="shift" />
          <button className="glass-btn icon" aria-label="Cài đặt ca" onClick={() => ui.sheet((c) => <ConfigSheet close={c} defs={defs} />)}>
            <Icon name="sliders" size={20} />
          </button>
        </>
      }
      footer={
        <div className="shift-footer">
          <button className="btn gray" disabled={busy || !draft} onClick={() => save(false)}>
            Lưu nháp
          </button>
          <button className="btn" disabled={busy || (!draft && week?.status === 'published')} onClick={() => save(true)}>
            {week?.status === 'published' ? 'Cập nhật & báo' : 'Công bố'}
          </button>
        </div>
      }
      headerExtra={
        depts.length > 1 ? (
          <div className="header-pills">
            <button
              className="chip on shift-group-btn"
              onClick={() => ui.sheet((c) => <GroupFilterSheet people={d.active} deptOf={deptOf} value={dept} onPick={setDept} close={c} />)}
            >
              <Icon name="people" size={16} stroke={2.2} />
              {filterLabel(dept)} · {d.active.filter((u) => inFilter(u, dept)).length}
              <Icon name="chevronDown" size={14} stroke={2.4} />
            </button>
          </div>
        ) : undefined
      }
    >
      <Section>
        <WeekNav ws={ws} setWs={setWs} />
        <div className="shift-status">
          <Pill sm color={week?.status === 'published' && !draft ? 'green' : 'orange'}>{status}</Pill>
          {week?.updatedAt ? <span className="t-foot c3">Sửa {relative(week.updatedAt)} · {week.updatedByName}</span> : null}
        </div>
      </Section>
      {swaps.data.length > 0 && (
        <Section title={`Xin đổi ca (${swaps.data.length})`}>
          <Group cards>
            {swaps.data.map((sw) => (
              <SwipeRow
                key={sw.id}
                actions={[
                  { label: 'Duyệt', icon: 'check', color: 'green', onClick: () => void decide(sw, true) },
                  { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: () => void decide(sw, false) },
                ]}
              >
                <Cell
                  icon="transfer"
                  iconColor="orange"
                  title={`${sw.userName} · ${weekdayName(sw.date)} ${dm(sw.date)}`}
                  sub={`${byKey.get(sw.fromKey)?.name || 'Chưa xếp'} → ${byKey.get(sw.toKey)?.name || sw.toKey}${sw.withName ? ` · đổi với ${sw.withName}` : ''}${sw.reason ? ` · ${sw.reason}` : ''}`}
                  trailing={
                    <span className="shift-decide">
                      <button className="btn sm gray" onClick={() => decide(sw, false)}>
                        Từ chối
                      </button>
                      <button className="btn sm" onClick={() => decide(sw, true)}>
                        Duyệt
                      </button>
                    </span>
                  }
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}
      <Section title="Chọn ca rồi chạm ô để xếp" footer={`Chạm lại ô cùng ca để bỏ. Ô “Phép” là ngày nghỉ phép đã duyệt. Các dòng đầu lưới là số người mỗi ca${dept === 'all' ? '' : ` (chỉ tính ${dept})`}.`}>
        <div className="shift-palette">
          {defs.map((x) => (
            <Chip key={x.key} def={x} on={brush === x.key} onClick={() => setBrush(x.key)} />
          ))}
        </div>
      </Section>
      {loading ? (
        <Loading />
      ) : !people.length ? (
        <Empty icon="people" title="Kho chưa có nhân viên" />
      ) : (
        <Section>
          <div className="shift-tools">
            <button className="btn sm gray" onClick={() => fillRow('copy')}>
              <Icon name="copy" size={16} /> Chép tuần trước
            </button>
            <button className="btn sm gray" onClick={() => fillRow('clear')}>
              <Icon name="trash" size={16} /> Xoá hết
            </button>
          </div>
          <Grid plan={plan} days={days} people={people} defs={defs} leaveOf={leaveOf} onTap={tap} />
        </Section>
      )}
    </Page>
  );
}

function ConfigSheet({ close, defs }: { close: () => void; defs: ShiftDef[] }) {
  const s = useSession();
  const ui = useUI();
  const [list, setList] = useState<ShiftDef[]>(defs.map((x) => ({ ...x })));
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<ShiftDef>) => setList(list.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const add = () => {
    if (list.length >= 10) return;
    let key = '';
    for (let n = 1; !key || list.some((x) => x.key === key); n++) key = `K${n}`;
    setList([...list, { key, name: 'Ca mới', start: '09:00', end: '18:00', color: SHIFT_COLORS[list.length % SHIFT_COLORS.length] }]);
  };
  const save = async () => {
    const clean = list.map((x) => ({ ...x, name: x.name.trim().slice(0, 30) || x.key, key: x.key.trim().toUpperCase().slice(0, 4) }));
    if (new Set(clean.map((x) => x.key)).size !== clean.length) return void ui.toast({ text: 'Mã ca bị trùng', icon: 'warning' });
    if (clean.some((x) => !x.key)) return void ui.toast({ text: 'Mã ca không được trống', icon: 'warning' });
    setBusy(true);
    try {
      await saveShiftConfig(s.storeCode!, clean, actorOf(s.profile, s.auth));
      close();
    } catch {
      ui.toast({ text: 'Chưa lưu được', icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title="Các ca của kho" onCancel={close} onDone={save} doneLabel="Lưu" busy={busy} />
      <div className="sheet-body">
        {list.map((x, i) => (
          // Mỗi ca một thẻ gọn: mã + tên + xoá / giờ vào–ra + nghỉ / màu
          <div className="shift-card" key={i} style={{ ['--sc' as string]: x.color }}>
            <div className="shift-row">
              <input className="shift-in shift-key" aria-label="Mã ca" value={x.key} maxLength={4} onChange={(e) => set(i, { key: e.target.value.toUpperCase() })} />
              <input className="shift-in grow" aria-label="Tên ca" value={x.name} maxLength={30} onChange={(e) => set(i, { name: e.target.value })} />
              <button className="shift-del" aria-label="Bỏ ca này" disabled={list.length <= 1} onClick={() => setList(list.filter((_, k) => k !== i))}>
                <Icon name="trash" size={16} />
              </button>
            </div>
            <div className="shift-row">
              {x.off ? (
                <span className="t-foot c2 grow">Ngày nghỉ, không có giờ làm</span>
              ) : (
                <span className="row gap6 grow">
                  <input className="shift-in shift-time" type="time" aria-label="Giờ vào" value={x.start} onChange={(e) => set(i, { start: e.target.value })} />
                  <span className="c2">–</span>
                  <input className="shift-in shift-time" type="time" aria-label="Giờ ra" value={x.end} onChange={(e) => set(i, { end: e.target.value })} />
                </span>
              )}
              <span className="t-foot c2">Nghỉ</span>
              <Switch checked={!!x.off} onChange={(v) => set(i, { off: v, start: v ? '' : '08:00', end: v ? '' : '17:00' })} label="Là ngày nghỉ (OFF)" />
            </div>
            <div className="shift-colors">
              {SHIFT_COLORS.map((c) => (
                <button key={c} className={`shift-color${x.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Màu ${c}`} aria-pressed={x.color === c} onClick={() => set(i, { color: c })} />
              ))}
            </div>
          </div>
        ))}
        <button className="btn sm gray" style={{ width: 'calc(100% - 32px)', margin: '4px 16px 0' }} disabled={list.length >= 10} onClick={add}>
          <Icon name="plus" size={16} /> Thêm ca
        </button>
      </div>
    </>
  );
}

// ═════════════════════════ Nhân viên ═════════════════════════
function StaffShifts({ initial }: { initial?: string }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const defs = useShiftDefs();
  const [ws, setWs] = useState(initial || weekStartOf(vnDate()));
  const [view, setView] = useState<'me' | 'all'>('me');
  const { week, loading } = useWeek(ws);
  const uid = s.auth?.uid || '';
  const mine = useWatch<ShiftSwap>('shiftSwaps', s.storeCode && uid ? [['storeCode', '==', s.storeCode], ['uid', '==', uid]] : null, [s.storeCode, uid]);
  const days = weekDays(ws);
  const plan = week?.plan || {};
  const byKey = new Map(defs.map((x) => [x.key, x]));
  const leaves = useMemo(() => new Set(d.leaves.filter((l: Leave) => l.status === 'approved').map((l) => `${l.uid}|${l.date}`)), [d.leaves]);
  const leaveOf = (u: string, day: string) => leaves.has(`${u}|${day}`);
  const people = useMemo(() => d.active.map((u) => ({ uid: u.uid, name: u.uid === uid ? 'Bạn' : shortName(u.fullName) })).sort((a, b) => Number(b.uid === uid) - Number(a.uid === uid) || a.name.localeCompare(b.name, 'vi')), [d.active, uid]);
  const today = vnDate();
  const recent = mine.data.filter((x) => x.weekStart >= addDays(weekStartOf(today), -7)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);

  const cancel = (id: string) => void api().remove('shiftSwaps', id).catch(() => ui.toast({ text: 'Chưa huỷ được', icon: 'xmark', color: 'red' }));
  const ask = () => {
    if (!week) return;
    ui.sheet((c) => <SwapSheet close={c} week={week} defs={defs} />);
  };

  return (
    <Page title="Lịch ca">
      <Section>
        <WeekNav ws={ws} setWs={setWs} />
      </Section>
      {loading ? (
        <Loading />
      ) : !week ? (
        <Empty icon="calendar" title="Chưa có lịch ca tuần này" text="Quản lý công bố lịch là app báo bạn ngay." />
      ) : (
        <>
          <Section>
            <Segmented
              fill
              value={view}
              onChange={setView}
              options={[
                { value: 'me', label: 'Ca của tôi' },
                { value: 'all', label: 'Cả kho' },
              ]}
            />
          </Section>
          {view === 'me' ? (
            <Section footer="Ca có thể thay đổi khi quản lý cập nhật; app sẽ báo bạn.">
              <Group cards>
                {days.map((day) => {
                  const def = byKey.get(plan[uid]?.[day] || '');
                  const leave = leaveOf(uid, day);
                  return (
                    <Cell
                      key={day}
                      leading={<span className="shift-badge" style={{ ['--sc' as string]: leave ? '#30A46C' : def?.color || '#C7C7CC' }}>{leave ? 'P' : def?.key || '—'}</span>}
                      title={`${weekdayName(day)} ${dm(day)}${day === today ? ' · Hôm nay' : ''}`}
                      sub={leave ? 'Nghỉ phép (đã duyệt)' : shiftLabel(def)}
                    />
                  );
                })}
              </Group>
            </Section>
          ) : (
            <Section>
              <Grid plan={plan} days={days} people={people} defs={defs} leaveOf={leaveOf} meUid={uid} />
            </Section>
          )}
          {ws >= weekStartOf(today) && (
            <Section>
              <button className="btn gray" style={{ width: '100%' }} onClick={ask}>
                <Icon name="transfer" size={18} /> Xin đổi ca
              </button>
            </Section>
          )}
        </>
      )}
      {recent.length > 0 && (
        <Section title="Yêu cầu đổi ca của tôi">
          <Group cards>
            {recent.map((x) => (
              <SwipeRow key={x.id} actions={x.status === 'pending' ? [{ label: 'Huỷ', icon: 'trash', color: 'red', onClick: () => cancel(x.id) }] : []}>
                <Cell
                  icon="transfer"
                  iconColor={x.status === 'approved' ? 'green' : x.status === 'rejected' ? 'red' : 'orange'}
                  title={`${weekdayName(x.date)} ${dm(x.date)} → ${byKey.get(x.toKey)?.name || x.toKey}`}
                  sub={`${x.withName ? `Đổi với ${x.withName} · ` : ''}${x.status === 'approved' ? 'Đã duyệt' : x.status === 'rejected' ? 'Không duyệt' : 'Chờ duyệt'}`}
                  trailing={
                    x.status === 'pending' ? (
                      <button className="btn sm gray" onClick={() => cancel(x.id)}>
                        Huỷ
                      </button>
                    ) : undefined
                  }
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

function SwapSheet({ close, week, defs }: { close: () => void; week: ShiftWeek; defs: ShiftDef[] }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const uid = s.auth?.uid || '';
  const today = vnDate();
  const days = weekDays(week.weekStart).filter((x) => x >= today);
  const [date, setDate] = useState(days[0] || week.weekStart);
  const fromKey = week.plan[uid]?.[date] || '';
  const [toKey, setToKey] = useState(defs.find((x) => x.key !== fromKey)?.key || defs[0].key);
  const [withUid, setWithUid] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Đồng nghiệp đang làm đúng ca muốn đổi trong ngày đó: có thể đổi chéo
  const mates = d.active.filter((u) => u.uid !== uid && week.plan[u.uid]?.[date] === toKey);
  const send = async () => {
    if (busy) return;
    if (toKey === fromKey) return void ui.toast({ text: 'Ca mới trùng ca hiện tại', icon: 'warning' });
    setBusy(true);
    try {
      const mate = mates.find((m) => m.uid === withUid);
      const managers = d.active.filter((u) => u.role === 'manager' || u.permissions?.deputy).map((u) => u.uid);
      await requestSwap(
        { storeCode: s.storeCode!, uid, userName: s.profile?.fullName || '', date, weekStart: week.weekStart, fromKey, toKey, withUid: mate?.uid || null, withName: mate ? mate.fullName : null, reason: reason.trim().slice(0, 300) },
        actorOf(s.profile, s.auth),
        managers,
      );
      ui.toast({ text: 'Đã gửi, chờ quản lý duyệt', icon: 'check', color: 'green' });
      close();
    } catch {
      ui.toast({ text: 'Chưa gửi được', icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  if (!days.length) {
    return (
      <>
        <SheetHead title="Xin đổi ca" onCancel={close} />
        <div className="sheet-body">
          <Empty icon="calendar" title="Tuần này đã qua" />
        </div>
      </>
    );
  }
  const byKey = new Map(defs.map((x) => [x.key, x]));
  return (
    <>
      <SheetHead title="Xin đổi ca" onCancel={close} onDone={send} doneLabel="Gửi" busy={busy} doneDisabled={toKey === fromKey} />
      <div className="sheet-body">
        <Section title="Ngày" small>
          <div className="shift-palette">
            {days.map((x) => (
              <button key={x} className={`shift-day${x === date ? ' on' : ''}`} onClick={() => (setDate(x), setWithUid(''))}>
                <b>{wdShort(x)}</b>
                <span>{dm(x)}</span>
              </button>
            ))}
          </div>
          <p className="t-foot c2" style={{ margin: '8px 4px 0' }}>
            Ca hiện tại: <b>{shiftLabel(byKey.get(fromKey))}</b>
          </p>
        </Section>
        <Section title="Muốn đổi sang" small>
          <div className="shift-palette">
            {defs.map((x) => (
              <Chip key={x.key} def={x} on={toKey === x.key} onClick={() => (setToKey(x.key), setWithUid(''))} />
            ))}
          </div>
        </Section>
        {mates.length > 0 && (
          <Section title="Đổi chéo với (không bắt buộc)" small footer="Người được chọn sẽ nhận ca hiện tại của bạn khi quản lý duyệt.">
            <Group>
              <Cell title="Không đổi với ai" trailing={withUid ? undefined : <Icon name="check" size={18} />} onClick={() => setWithUid('')} />
              {mates.map((m) => (
                <Cell key={m.uid} title={m.fullName} trailing={withUid === m.uid ? <Icon name="check" size={18} /> : undefined} onClick={() => setWithUid(m.uid)} />
              ))}
            </Group>
          </Section>
        )}
        <Section title="Lý do" small>
          <Group>
            <input className="textarea" style={{ minHeight: 0, height: 50 }} maxLength={300} placeholder="Ví dụ: có việc gia đình buổi sáng" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Group>
        </Section>
      </div>
    </>
  );
}

/** Thẻ nhỏ trên trang Hôm nay: ca hôm nay và ngày mai (khi đã có lịch công bố) */
export function MyShiftCard({ onOpen }: { onOpen: () => void }) {
  const s = useSession();
  const defs = useShiftDefs();
  const today = vnDate();
  const tomorrow = addDays(today, 1);
  const a = useWeek(weekStartOf(today));
  const b = useWeek(weekStartOf(tomorrow));
  const uid = s.auth?.uid || '';
  const byKey = new Map(defs.map((x) => [x.key, x]));
  const t = a.week?.plan?.[uid]?.[today];
  const m = b.week?.plan?.[uid]?.[tomorrow];
  if (!t && !m) return null;
  return (
    <Section>
      <Group cards>
        <Cell
          icon="calendar"
          iconColor="blue"
          title={`Hôm nay: ${shiftLabel(byKey.get(t || ''))}`}
          sub={`Ngày mai: ${shiftLabel(byKey.get(m || ''))}`}
          chevron
          onClick={onOpen}
        />
      </Group>
    </Section>
  );
}

/** Tên hiển thị của bộ lọc nhóm ở màn Phân ca */
function filterLabel(f: string): string {
  if (f === 'all') return 'Tất cả';
  if (f === 'role:staff') return 'Tất cả Nhân viên AIO';
  if (f === 'role:pg') return 'Tất cả PG';
  if (f === 'role:manager') return 'Quản lý';
  return f;
}

/** Bảng chọn nhóm: Tất cả, rồi chia phần Nhân viên AIO / PG (chọn cả phần hoặc từng bộ phận, từng hãng) */
function GroupFilterSheet({
  people,
  deptOf,
  value,
  onPick,
  close,
}: {
  people: { role: Role; department?: string; brand?: string }[];
  deptOf: (u: { role: Role; department?: string; brand?: string }) => string;
  value: string;
  onPick: (v: string) => void;
  close: () => void;
}) {
  const pick = (v: string) => {
    onPick(v);
    close();
  };
  const tick = (v: string) => (v === value ? <Icon name="check" size={20} className="tint" stroke={2.4} /> : undefined);
  /** Bộ phận trong một chức vụ, kèm số người, xếp theo tên */
  const deptsOf = (role: Role) => {
    const m = new Map<string, number>();
    for (const u of people) if (u.role === role) m.set(deptOf(u), (m.get(deptOf(u)) || 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  };
  const count = (role: Role) => people.filter((u) => u.role === role).length;
  const parts: { role: Role; title: string; all: string }[] = [
    { role: 'staff', title: 'Nhân viên AIO', all: 'Tất cả Nhân viên AIO' },
    { role: 'pg', title: 'PG', all: 'Tất cả PG' },
    { role: 'manager', title: 'Quản lý', all: 'Quản lý' },
  ];
  return (
    <>
      <SheetHead title="Chọn nhóm" onCancel={close} />
      <div className="sheet-body">
        <Section>
          <Group>
            <Cell icon="people" iconColor="blue" title="Tất cả" detail={String(people.length)} trailing={tick('all')} onClick={() => pick('all')} />
          </Group>
        </Section>
        {parts.map((p) => {
          const n = count(p.role);
          if (!n) return null;
          const ds = deptsOf(p.role);
          const role = `role:${p.role}`;
          return (
            <Section key={p.role} title={p.title}>
              <Group>
                <Cell title={<span className="semibold">{p.all}</span>} detail={String(n)} trailing={tick(role)} onClick={() => pick(role)} />
                {/* Từng bộ phận / hãng: chỉ hiện khi phần này có hơn 1 nhóm */}
                {ds.length > 1 && ds.map(([k, c]) => <Cell key={k} title={k} detail={String(c)} trailing={tick(k)} onClick={() => pick(k)} />)}
              </Group>
            </Section>
          );
        })}
      </div>
    </>
  );
}
