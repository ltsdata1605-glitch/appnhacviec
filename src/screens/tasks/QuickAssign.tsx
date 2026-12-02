// Giao nhanh một dòng: "Lau kệ tivi @Hoa 15h #Kho" → giao ngay, xem trước người nhận, hạn, nhãn.
import { useMemo, useRef, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { MentionInput } from '../../ui/Mention';
import { ROLE_LABEL, taskLabels } from '../../lib/constants';
import { parseQuick, dueText } from '../../lib/quickTask';
import { createTasks, saveErrorText } from '../../lib/actions';
import { api } from '../../lib/backend';
import { useActor } from '../shared';
import { TaskEditor } from './TaskEditor';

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

  const p = useMemo(() => (text.trim() && me && store ? parseQuick(text, d.active, taskLabels(store), me.uid) : null), [text, d.active, store, me]);
  if (!me || !store) return null;

  const blocked = !!p && p.scope !== 'personal' && !canBroad;
  const ok = !!p && p.title.length >= 2 && !blocked && !busy;
  const who = !p
    ? ''
    : p.scope === 'store'
      ? 'Cả siêu thị'
      : p.scope === 'role'
        ? `Nhóm ${ROLE_LABEL[p.role!]}`
        : p.assignees.length
          ? p.assignees.map((u) => d.nameOf(u)).join(', ')
          : 'Bạn (việc của mình)';

  const send = async () => {
    if (!p || !ok) return;
    setBusy(true);
    try {
      const ids = await createTasks(
        {
          title: p.title,
          note: '',
          scope: p.scope,
          assigneeUids: p.scope === 'personal' ? (p.assignees.length ? p.assignees : [me.uid]) : [],
          role: p.role,
          label: p.label,
          brand: null,
          priority: p.priority,
          dueAt: p.dueAt,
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
      ui.toast({ text: ids.length > 1 ? `Đã giao ${ids.length} việc` : `Đã giao · ${dueText(p.dueAt)}`, icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa giao được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  // Mở trình giao việc đầy đủ, điền sẵn những gì đã gõ (thêm checklist, ảnh, yêu cầu duyệt…)
  const full = () => {
    const preset = p
      ? { title: p.title, scope: p.scope, assigneeUids: p.assignees, role: p.role, label: p.label, priority: p.priority, dueAt: p.dueAt }
      : undefined;
    ui.sheet((close) => <TaskEditor close={close} preset={preset} />);
    setText('');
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
      {p ? (
        <div className="qa-prev" aria-live="polite">
          <span className="qa-chip">
            <Icon name={p.scope === 'personal' ? 'person' : 'people'} size={13} stroke={2.2} />
            {who}
          </span>
          <span className={`qa-chip${p.dueSet ? '' : ' dim'}`}>
            <Icon name="clock" size={13} stroke={2.2} />
            {dueText(p.dueAt)}
          </span>
          {p.label && (
            <span className="qa-chip label">
              <Icon name="tag" size={13} stroke={2.2} />
              {p.label}
            </span>
          )}
          {p.priority !== 'normal' && <span className={`qa-chip ${p.priority === 'urgent' ? 'red' : 'orange'}`}>{p.priority === 'urgent' ? 'Khẩn' : 'Ưu tiên cao'}</span>}
          <button className="qa-more" onClick={full}>
            Thêm chi tiết
          </button>
          {blocked && <div className="qa-warn">Cần quyền giao việc nhóm để giao cho cả nhóm / cả kho.</div>}
        </div>
      ) : (
        <button className="qa-help" onClick={() => setHelp((x) => !x)} aria-expanded={help}>
          {help ? 'Ẩn hướng dẫn' : 'Cách gõ nhanh'}
        </button>
      )}
      {help && !p && (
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
