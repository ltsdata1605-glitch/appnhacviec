import { useState, type CSSProperties } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Group, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { celebrate } from '../../ui/Celebration';
import { addDays, dm, vnDate } from '../../lib/time';
import { LEAVE_KINDS, kindInfo, leaveKindOf, pickWish } from '../../lib/leaves';
import { PersonPicker, useActor } from '../shared';
import type { Leave, LeaveKind } from '../../lib/types';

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
