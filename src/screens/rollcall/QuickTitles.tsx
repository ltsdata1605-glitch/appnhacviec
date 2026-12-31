// Tiêu đề nhanh: chạm một nút là điền tiêu đề kèm ngày hiện tại và hạn chót trong ngày.
import { QUICK_TITLES, type QuickTitle } from '../../lib/quickTask';

export function QuickTitles({ current, onPick }: { current: QuickTitle | null; onPick: (q: QuickTitle) => void }) {
  return (
    <div className="quick-titles" role="group" aria-label="Tiêu đề nhanh">
      {QUICK_TITLES.map((q) => (
        <button key={q.name} className={`chip${current === q ? ' on' : ''}`} aria-pressed={current === q} onClick={() => onPick(q)}>
          {q.name}
        </button>
      ))}
    </div>
  );
}
