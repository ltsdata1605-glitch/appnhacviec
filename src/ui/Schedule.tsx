// Hẹn giờ gửi: khối chọn giờ trong màn soạn, nhãn trên thẻ, khung thông báo trong trang chi tiết.
import { useEffect, useState, type ReactNode } from 'react';
import { Cell, Group, Section, Switch } from './controls';
import { Icon } from './Icon';
import { defaultSendAt, isPending, sendAtProblem, sendAtText, untilText } from '../lib/schedule';
import { addDays, now, vnAt, vnDate, vnTime } from '../lib/time';

/** Vẽ lại theo nhịp (đếm ngược "còn … nữa") */
export function useNowTick(ms = 30_000): number {
  const [t, setT] = useState(() => now());
  useEffect(() => {
    const id = window.setInterval(() => setT(now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

/**
 * Khối "Thời gian gửi" trong màn soạn: tắt = gửi ngay khi tạo; bật = chọn ngày, giờ gửi.
 * `value` null = gửi ngay. `who` là người nhận (vd: "Người được giao"), `what` là thứ được gửi (vd: "điểm danh này").
 */
export function SendTimeSection({
  value,
  onChange,
  dueAt,
  dueWord,
  defaultAt,
  who = 'Người nhận',
  what,
  title = 'Thời gian gửi',
  offText,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  dueAt?: number | null;
  dueWord?: string;
  defaultAt?: number | null;
  who?: string;
  what: string;
  title?: string;
  offText?: ReactNode;
}) {
  const t = useNowTick();
  const problem = sendAtProblem(value, dueAt, t, dueWord);
  const set = (date: string, time: string) => date && time && onChange(vnAt(date, time));
  const footer = !value ? (
    offText ?? `Gửi ngay khi lưu: ${who.toLowerCase()} thấy ${what} và nhận thông báo liền.`
  ) : problem ? (
    <span className="c-red semibold send-problem">{problem}</span>
  ) : (
    <span className="send-hint">
      {who} chưa thấy {what} cho đến <b>{sendAtText(value, t)}</b> ({untilText(value, t)}). Đến giờ app tự hiện và gửi thông báo.
    </span>
  );
  return (
    <Section title={title} small footer={footer}>
      <Group>
        <Cell
          icon="send"
          iconColor="indigo"
          title="Hẹn giờ gửi"
          trailing={<Switch checked={!!value} onChange={(on) => onChange(on ? (defaultAt && defaultAt > t + 60000 ? defaultAt : defaultSendAt(dueAt, t)) : null)} label="Hẹn giờ gửi" />}
        />
        {!!value && (
          <>
            <div className="field">
              <label>Ngày gửi</label>
              <input type="date" className="send-date" value={vnDate(value)} min={vnDate(t)} max={addDays(vnDate(t), 365)} onChange={(e) => set(e.target.value, vnTime(value))} />
            </div>
            <div className="field">
              <label>Giờ gửi</label>
              <input type="time" className="send-time" value={vnTime(value)} onChange={(e) => set(vnDate(value), e.target.value)} />
            </div>
          </>
        )}
      </Group>
    </Section>
  );
}

/** Nhãn trên thẻ: "Gửi 18:00 · T4 10/12 · còn 2 ngày 3 giờ" (chỉ hiện khi còn hẹn) */
export function SendBadge({ at, short }: { at: number | null | undefined; short?: boolean }) {
  const t = useNowTick();
  if (!isPending(at, t)) return null;
  return (
    <span className="send-badge" title="Người nhận chưa thấy, chưa được báo">
      <Icon name="send" size={11} stroke={2.4} />
      {short ? `Gửi ${sendAtText(at, t)}` : `Gửi ${sendAtText(at, t)} · ${untilText(at, t)}`}
    </span>
  );
}

/** Khung trong trang chi tiết: giờ gửi, còn bao lâu, nút "Gửi ngay" cho người quản lý */
export function ScheduledNotice({ at, who = 'Người nhận', onSendNow, sendLabel = 'Gửi ngay' }: { at: number | null | undefined; who?: string; onSendNow?: () => Promise<void> | void; sendLabel?: string }) {
  const t = useNowTick();
  const [busy, setBusy] = useState(false);
  if (!isPending(at, t)) return null;
  return (
    <div className="notice mt12 sched-notice">
      <span className="notice-icon bg-purple">
        <Icon name="send" size={17} />
      </span>
      <div className="t-sub grow">
        Hẹn gửi lúc <b>{sendAtText(at, t)}</b> · {untilText(at, t)}. {who} chưa thấy và chưa được báo.
        {onSendNow && (
          <div>
            <button
              className="btn sm mt8"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onSendNow();
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? <span className="spinner" style={{ borderTopColor: '#fff', width: 16, height: 16 }} /> : <Icon name="send" size={15} />}
              {sendLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
