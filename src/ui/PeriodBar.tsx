// Thanh chọn kỳ thống kê: Ngày / Tuần / Tháng (/ Năm), lùi – tới, bấm vào tên kỳ để chọn ngày.
import { Icon } from './Icon';
import { Section, Segmented } from './controls';
import { periodOf, periodTitle, shiftPeriod, type Period } from '../lib/period';
import { vnDate } from '../lib/time';

const LABEL: Record<Period, string> = { day: 'Ngày', week: 'Tuần', month: 'Tháng', year: 'Năm' };

export function PeriodBar({ kind, anchor, sub, kinds = ['day', 'week', 'month', 'year'], onChange }: { kind: Period; anchor: string; sub: string; kinds?: Period[]; onChange: (kind: Period, anchor: string) => void }) {
  const today = vnDate();
  const { from, to } = periodOf(kind, anchor);
  const isCurrent = from <= today && today <= to;
  const curYear = Number(today.slice(0, 4));
  const years = Array.from({ length: 3 }, (_, i) => String(curYear - 2 + i));
  return (
    <Section>
      <Segmented fill value={kind} onChange={(k) => onChange(k, today)} options={kinds.map((k) => ({ value: k, label: LABEL[k] }))} />
      <div className="row" style={{ justifyContent: 'space-between', padding: '12px 4px 6px' }}>
        <button className="glass-btn icon" onClick={() => onChange(kind, shiftPeriod(kind, anchor, -1))} aria-label="Kỳ trước">
          <Icon name="chevronLeft" size={20} stroke={2.3} />
        </button>
        <label className="st-title">
          <span className="t-headline st-title-main">
            {periodTitle(kind, from, to, today)}
            <Icon name="chevronDown" size={14} stroke={2.6} className="c2" />
          </span>
          <span className="t-foot c2">{sub}</span>
          {kind === 'year' ? (
            <select className="st-pick" value={from.slice(0, 4)} onChange={(e) => onChange(kind, `${e.target.value}-01-01`)} aria-label="Chọn năm">
              {years.map((y) => (
                <option key={y} value={y}>
                  Năm {y}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="st-pick"
              type="date"
              value={anchor}
              max={today}
              aria-label={kind === 'day' ? 'Chọn ngày' : kind === 'week' ? 'Chọn một ngày trong tuần' : 'Chọn một ngày trong tháng'}
              onChange={(e) => e.target.value && onChange(kind, e.target.value > today ? today : e.target.value)}
              onClick={(e) => {
                try {
                  (e.currentTarget as HTMLInputElement & { showPicker?: () => void }).showPicker?.();
                } catch {
                  /* trình duyệt tự mở bảng chọn ngày */
                }
              }}
            />
          )}
        </label>
        <button className="glass-btn icon" onClick={() => onChange(kind, shiftPeriod(kind, anchor, 1))} disabled={isCurrent} aria-label="Kỳ sau">
          <Icon name="chevronRight" size={20} stroke={2.3} />
        </button>
      </div>
    </Section>
  );
}
