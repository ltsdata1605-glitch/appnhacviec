// Chọn lịch lặp lại (hằng ngày / tuần / tháng) trong form điểm danh và bài test CTKM.
// Giờ hạn chót lấy theo ô "Giờ hạn" của form (time), nên không hỏi giờ lần nữa.
import { useState, type CSSProperties } from 'react';
import { repeatProblem, type Repeat, type RepeatType } from '../lib/repeat';
import { Cell, Group, Segmented, Switch } from './controls';

const WEEK = [
  { d: 2, label: 'T2' },
  { d: 3, label: 'T3' },
  { d: 4, label: 'T4' },
  { d: 5, label: 'T5' },
  { d: 6, label: 'T6' },
  { d: 7, label: 'T7' },
  { d: 1, label: 'CN' },
];

const chip = (on: boolean): CSSProperties => ({
  minWidth: 44,
  height: 36,
  padding: '0 10px',
  borderRadius: 18,
  border: 'none',
  fontWeight: 600,
  background: on ? 'var(--blue, #0a84ff)' : 'var(--fill, rgba(120,120,128,0.16))',
  color: on ? '#fff' : 'inherit',
});

export function RepeatSection({ value, onChange, time, hasDue }: { value: Repeat | null; onChange: (r: Repeat | null) => void; time: string; hasDue: boolean }) {
  const [type, setType] = useState<RepeatType>(value?.type || 'daily');
  const on = !!value;
  const days = value?.days || [];
  const toggleDay = (d: number) => {
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d];
    onChange({ type, days: next, time });
  };
  const pickType = (t: RepeatType) => {
    setType(t);
    onChange({ type: t, days: t === 'daily' ? undefined : [], time });
  };
  const problem = on ? repeatProblem({ ...value!, time }) : '';

  return (
    <>
      <Group>
        <Cell icon="repeat" iconColor="blue" title="Lặp lại" trailing={<Switch checked={on} onChange={(v) => (v ? pickType(type) : onChange(null))} label="Lặp lại" />} />
      </Group>
      {on && (
        <div style={{ padding: '0 16px 12px' }}>
          <Segmented
            fill
            value={type}
            onChange={pickType}
            options={[
              { value: 'daily', label: 'Hằng ngày' },
              { value: 'weekly', label: 'Hằng tuần' },
              { value: 'monthly', label: 'Hằng tháng' },
            ]}
          />
          {type === 'weekly' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {WEEK.map((w) => (
                <button key={w.d} type="button" style={chip(days.includes(w.d))} onClick={() => toggleDay(w.d)}>
                  {w.label}
                </button>
              ))}
            </div>
          )}
          {type === 'monthly' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginTop: 10 }}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                <button key={d} type="button" style={{ ...chip(days.includes(d)), minWidth: 0, padding: 0 }} onClick={() => toggleDay(d)}>
                  {d}
                </button>
              ))}
            </div>
          )}
          <div className="field-hint" style={{ marginTop: 8 }}>
            {!hasDue
              ? 'Cần bật "Có hạn chót" để lặp lại: mỗi kỳ có hạn vào đúng giờ đã chọn. Máy chủ tạo kỳ mới lúc 07:00 các ngày đã chọn.'
              : problem || `Mỗi kỳ có hạn lúc ${time}. Máy chủ tạo kỳ mới lúc 07:00 các ngày đã chọn, không tạo trùng trong một ngày.`}
          </div>
        </div>
      )}
    </>
  );
}
