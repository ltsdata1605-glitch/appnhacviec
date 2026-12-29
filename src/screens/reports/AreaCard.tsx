import { Icon } from '../../ui/Icon';
import { Img, Pill } from '../../ui/controls';
import { duration, now, vnAt, vnDate } from '../../lib/time';
import { STATUS_META, areaKind, deadlineOf, failReason, type AreaToday } from '../../lib/reports';
import { isVideo, mediaLabel } from '../../lib/media';
import { useCapture } from './Capture';
import type { Store } from '../../lib/types';

export function AreaCard({ item, store, onOpenReport }: { item: AreaToday; store: Store; onOpenReport: (id: string) => void }) {
  const { open, element } = useCapture();
  const { area, status, report } = item;
  const meta = STATUS_META[status];
  const deadline = deadlineOf(store, areaKind(area));
  const deadlineMs = vnAt(vnDate(), deadline);
  const left = deadlineMs - now();
  const failed = report?.review?.result === 'fail';
  const isLeave = !report && status === 'leave';
  const color = failed ? 'red' : meta.color;
  const isPrice = areaKind(area) === 'price';
  return (
    <div className="card">
      <div className="row gap12">
        <span className={`bg-${color === 'blue' ? 'blue' : color}`} style={{ width: 42, height: 42, borderRadius: 13, display: 'grid', placeItems: 'center', color: '#fff', flex: 'none' }}>
          <Icon name={report ? (failed ? 'retake' : 'check') : isLeave ? 'calendar' : isPrice ? 'tag' : 'camera'} size={22} stroke={2.1} />
        </span>
        <div className="grow">
          <div className="t-headline">{area.name}</div>
          <div className="t-sub c2">
            {report
              ? failed
                ? `${report.review?.byName || 'Quản lý'} chấm Không đạt · cần chụp lại`
                : `${mediaLabel(report.photos)} · ${report.review?.result === 'pass' ? 'Đã chấm Đạt' : 'Chờ quản lý chấm'}`
              : isLeave
                ? 'Bạn đang Off Phép hôm nay · không cần báo cáo'
                : status === 'pending'
                  ? `Hạn ${deadline} · còn ${duration(left)}`
                  : `Trễ ${duration(-left)} · vẫn nộp được`}
          </div>
        </div>
        <Pill sm color={color}>
          {failed ? 'Không đạt' : status === 'overdue' ? 'Quá giờ' : meta.label}
        </Pill>
      </div>
      {report && !failed && (
        <button className="row gap6 mt12" style={{ width: '100%' }} onClick={() => onOpenReport(report.id)} aria-label="Xem báo cáo">
          {report.photos.slice(0, 4).map((p, i) => (
            <div key={i} className="thumb" style={{ width: 64, height: 64 }}>
              <Img src={p.thumbUrl} />
              {isVideo(p) && (
                <span className="media-play sm" aria-label="Video">
                  <Icon name="play" size={13} />
                </span>
              )}
            </div>
          ))}
          <div className="grow" />
          <Icon name="chevronRight" size={17} stroke={2.4} className="c3" />
        </button>
      )}
      {(!report || failed) && !isLeave && (
        <button className="btn block mt16" onClick={() => open(area, report)}>
          <Icon name="camera" size={21} stroke={2} />
          {failed ? 'Chụp lại báo cáo' : 'Chụp báo cáo'}
        </button>
      )}
      {failed && report && (
        <button className="t-sub c-red mt12" style={{ textAlign: 'left' }} onClick={() => onOpenReport(report.id)}>
          Lý do: {failReason(report)} · <u>Xem báo cáo</u>
        </button>
      )}
      {element}
    </div>
  );
}
