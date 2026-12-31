// Giao nhanh một dòng: "Lau kệ tivi @Hoa 15h #Kho" → giao ngay, xem trước người nhận, hạn, nhãn.
import { useMemo, useRef, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { MentionInput } from '../../ui/Mention';
import { ROLE_LABEL, taskLabels } from '../../lib/constants';
import { parseQuick, dueChoices, dueText, defaultDue, fillQuickTitle, quickTitleOf, type QuickTitle } from '../../lib/quickTask';
import { createTasks, saveErrorText } from '../../lib/actions';
import { api } from '../../lib/backend';
import { addDays, fromInputs, vnDate, vnTime } from '../../lib/time';
import { PersonPicker, useActor } from '../shared';
import { TaskEditor } from './TaskEditor';
import { QuickTitles } from './QuickTitles';
import { scheduleShowAt } from '../../lib/tasks';
import type { Role, TaskScope } from '../../lib/types';

/** Người nhận chọn bằng nút (ưu tiên hơn @tên gõ trong câu) */
type Who = { scope: 'personal'; uids: string[] } | { scope: 'role'; role: Role } | { scope: 'store' };

export function QuickAssign() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const me = s.profile;
  const store = s.store;
  const canBroad = s.can('assign');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const seed = useRef(api().newId());
  const [help, setHelp] = useState(false);
  // Chọn bằng nút: người nhận, hạn, nhãn (undefined = chưa chọn, dùng theo câu gõ)
  const [pickWho, setPickWho] = useState<Who | null>(null);
  const [pickDue, setPickDue] = useState<number | null>(null);
  const [pickLabel, setPickLabel] = useState<string | null | undefined>(undefined);

  const labels = useMemo(() => taskLabels(store), [store]);
  const p = useMemo(() => (text.trim() && me && store ? parseQuick(text, d.active, labels, me.uid) : null), [text, d.active, store, me, labels]);
  if (!me || !store) return null;

  // Giá trị cuối cùng: chọn bằng nút trước, rồi đến câu gõ, rồi mặc định
  const scope: TaskScope = pickWho ? pickWho.scope : p?.scope || 'personal';
  const assignees = pickWho?.scope === 'personal' ? pickWho.uids : !pickWho && p?.scope === 'personal' ? p.assignees : [];
  const role: Role | null = pickWho?.scope === 'role' ? pickWho.role : !pickWho ? p?.role || null : null;
  const dueAt = pickDue ?? p?.dueAt ?? defaultDue();
  const dueChosen = pickDue !== null || !!p?.dueSet;
  const label = pickLabel !== undefined ? pickLabel : p?.label || null;
  const priority = p?.priority || 'normal';
  // Hạn ở ngày sau: lưu lại, đến 07:00 ngày hạn mới hiện và báo người nhận
  const showAt = scheduleShowAt(dueAt, 30);

  const blocked = scope !== 'personal' && !canBroad;
  const ok = !!p && p.title.length >= 2 && !blocked && !busy;
  const who =
    scope === 'store'
      ? 'Cả siêu thị'
      : scope === 'role'
        ? `Nhóm ${ROLE_LABEL[role!]}`
        : assignees.length
          ? assignees.length > 2
            ? `${d.nameOf(assignees[0])} và ${assignees.length - 1} người`
            : assignees.map((u) => d.nameOf(u)).join(', ')
          : 'Việc của tôi';

  // Tiêu đề nhanh: thay câu đang gõ bằng tiêu đề kèm ngày và giờ hạn; người nhận, nhãn đã gõ thì giữ lại
  const applyQuickTitle = (q: QuickTitle) => {
    const f = fillQuickTitle(q);
    if (p && !pickWho) {
      if (scope === 'role') setPickWho({ scope, role: role! });
      else if (scope === 'store') setPickWho({ scope });
      else if (assignees.length) setPickWho({ scope: 'personal', uids: assignees });
    }
    if (label) setPickLabel(label);
    setPickDue(null);
    setText(`${f.title} ${Number(q.due.slice(0, 2))}h${q.due.endsWith(':00') ? '' : q.due.slice(3)}`);
    if (f.tomorrow) ui.toast({ text: `Đã qua ${q.due}: đặt ngày và hạn sang ngày mai`, icon: 'clock', color: 'orange' });
  };

  const chooseWho = async () => {
    const count = (r: Role) => d.active.filter((m) => m.role === r).length;
    const v = await ui.actions(
      [
        { label: 'Chọn người…', value: 'people', icon: 'person' },
        { label: 'Việc của tôi', value: 'me', icon: scope === 'personal' && !assignees.length ? 'check' : undefined },
        ...(canBroad
          ? [
              { label: `Nhóm Nhân viên AIO (${count('staff')} người)`, value: 'role:staff', icon: role === 'staff' && scope === 'role' ? ('check' as const) : undefined },
              { label: `Nhóm PG (${count('pg')} người)`, value: 'role:pg', icon: role === 'pg' && scope === 'role' ? ('check' as const) : undefined },
              { label: `Nhóm Quản lý (${count('manager')} người)`, value: 'role:manager', icon: role === 'manager' && scope === 'role' ? ('check' as const) : undefined },
              { label: `Cả siêu thị (${d.active.length} người)`, value: 'store', icon: scope === 'store' ? ('check' as const) : undefined },
            ]
          : []),
      ],
      'Giao cho',
    );
    if (!v) return;
    if (v === 'me') setPickWho({ scope: 'personal', uids: [] });
    else if (v === 'store') setPickWho({ scope: 'store' });
    else if (v.startsWith('role:')) setPickWho({ scope: 'role', role: v.slice(5) as Role });
    else
      ui.sheet((c) => (
        <PersonPicker title="Giao cho" people={d.active} selected={assignees} multi close={c} onDone={(uids) => setPickWho({ scope: 'personal', uids })} />
      ));
  };

  const chooseDue = async () => {
    const list = dueChoices();
    const v = await ui.actions(
      [
        ...list.map((c) => ({ label: `${c.label} · ${dueText(c.at)}`, value: String(c.at), icon: c.at === dueAt ? ('check' as const) : undefined })),
        { label: 'Giờ khác…', value: 'custom', icon: 'calendar' as const },
      ],
      'Hạn chót',
    );
    if (!v) return;
    if (v === 'custom') ui.sheet((c) => <DueSheet initial={dueAt} close={c} onDone={setPickDue} />);
    else setPickDue(Number(v));
  };

  const chooseLabel = async () => {
    if (!labels.length) {
      ui.toast({ text: 'Chưa có nhãn. Thêm trong Cài đặt siêu thị → Nhãn công việc', icon: 'tag', color: 'orange' });
      return;
    }
    const v = await ui.actions(
      [{ label: 'Không nhãn', value: '__none', icon: !label ? ('check' as const) : undefined }, ...labels.map((x) => ({ label: x, value: x, icon: label === x ? ('check' as const) : ('tag' as const) }))],
      'Nhãn',
    );
    if (!v) return;
    setPickLabel(v === '__none' ? null : v);
  };

  const send = async () => {
    if (!p || !ok) return;
    setBusy(true);
    try {
      const ids = await createTasks(
        {
          title: p.title,
          note: '',
          scope,
          assigneeUids: scope === 'personal' ? (assignees.length ? assignees : [me.uid]) : [],
          role,
          label,
          brand: null,
          priority,
          dueAt,
          showAt,
          remindBefore: 30,
          checklist: [],
          requirePhoto: false,
          requireApproval: false,
          completionMode: 'any',
          idSeed: seed.current,
        },
        store.code,
        actor,
        d.active,
      );
      seed.current = api().newId();
      setText('');
      setPickWho(null);
      setPickDue(null);
      setPickLabel(undefined);
      ui.toast({ text: showAt ? `Đã lên lịch · hiện cho người nhận ${dueText(showAt)}` : ids.length > 1 ? `Đã giao ${ids.length} việc` : `Đã giao · ${dueText(dueAt)}`, icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa giao được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  // Mở trình giao việc đầy đủ, điền sẵn những gì đã gõ (thêm checklist, ảnh, yêu cầu duyệt…)
  const full = () => {
    const preset = { title: p?.title || '', scope, assigneeUids: assignees, role, label, priority, dueAt };
    ui.sheet((close) => <TaskEditor close={close} preset={preset} />);
    setText('');
    setPickWho(null);
    setPickDue(null);
    setPickLabel(undefined);
  };

  return (
    <div className="quick-assign">
      <div className="qa-row">
        <Icon name="bolt" size={18} className="qa-ic" />
        <MentionInput
          className="qa-input"
          value={text}
          onChange={setText}
          placeholder="Giao nhanh: Lau kệ tivi @Hoa 15h #Kho"
          enterKeyHint="send"
          onEnter={send}
          ariaLabel="Giao nhanh một dòng"
          below
        />
        <button className="qa-send" onClick={send} disabled={!ok} aria-label="Giao ngay">
          {busy ? <span className="spinner" style={{ width: 16, height: 16, borderTopColor: '#fff' }} /> : <Icon name="arrowUp" size={18} stroke={2.6} />}
        </button>
      </div>
      <QuickTitles current={p && quickTitleOf(p.title)} onPick={applyQuickTitle} />
      <div className="qa-picks" aria-live="polite">
        <button className={`qa-pick${pickWho || (p && (p.scope !== 'personal' || p.assignees.length)) ? ' set' : ''}`} onClick={chooseWho} aria-label="Chọn người nhận">
          <Icon name={scope === 'personal' ? 'person' : 'people'} size={14} stroke={2.2} />
          <span>{who}</span>
          <Icon name="chevronDown" size={12} stroke={2.6} />
        </button>
        <button className={`qa-pick${dueChosen ? ' set' : ''}`} onClick={chooseDue} aria-label="Chọn hạn chót">
          <Icon name="clock" size={14} stroke={2.2} />
          <span>{dueText(dueAt)}</span>
          <Icon name="chevronDown" size={12} stroke={2.6} />
        </button>
        <button className={`qa-pick label${label ? ' set' : ''}`} onClick={chooseLabel} aria-label="Chọn nhãn">
          <Icon name="tag" size={14} stroke={2.2} />
          <span>{label || 'Nhãn'}</span>
          <Icon name="chevronDown" size={12} stroke={2.6} />
        </button>
        {priority !== 'normal' && <span className={`qa-chip ${priority === 'urgent' ? 'red' : 'orange'}`}>{priority === 'urgent' ? 'Khẩn' : 'Ưu tiên cao'}</span>}
        {showAt && p && <span className="qa-chip dim">Hiện cho người nhận {dueText(showAt)}</span>}
      </div>
      {blocked && <div className="qa-warn">Cần quyền giao việc nhóm để giao cho cả nhóm / cả kho.</div>}
      <div className="qa-links">
        <button className="qa-more" onClick={full}>
          Thêm chi tiết
        </button>
        <button className="qa-help" onClick={() => setHelp((x) => !x)} aria-expanded={help}>
          {help ? 'Ẩn hướng dẫn' : 'Cách gõ nhanh'}
        </button>
      </div>
      {help && (
        <div className="qa-tips">
          <div>
            <b>@Tên</b> người nhận (không ghi: việc của bạn) · <b>@AIO</b>, <b>@PG</b>, <b>@tất cả</b> cả nhóm
          </div>
          <div>
            <b>15h</b>, <b>15h30</b>, <b>3h chiều</b>, <b>mai 9h</b>, <b>30 phút</b>, <b>2 tiếng</b> hạn chót (không ghi: 3 giờ nữa)
          </div>
          <div>
            <b>#Kho</b> nhãn · <b>!</b> ưu tiên cao · <b>!!</b> hoặc <b>khẩn</b> việc khẩn
          </div>
        </div>
      )}
    </div>
  );
}

/** Chọn ngày, giờ hạn chót khác */
function DueSheet({ initial, close, onDone }: { initial: number; close: () => void; onDone: (at: number) => void }) {
  const [date, setDate] = useState(vnDate(initial));
  const [time, setTime] = useState(vnTime(initial));
  return (
    <>
      <SheetHead
        title="Hạn chót"
        onCancel={close}
        onDone={() => {
          onDone(fromInputs(date, time));
          close();
        }}
        doneDisabled={!date || !time}
      />
      <div className="sheet-body">
        <div className="section">
          <div className="group">
            <div className="field">
              <label>Ngày</label>
              <input type="date" value={date} min={vnDate()} max={addDays(vnDate(), 365)} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label>Giờ</label>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
