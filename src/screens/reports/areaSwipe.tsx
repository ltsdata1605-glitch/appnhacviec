// Thao tác vuốt trên thẻ báo cáo khu vực (8NTTT, Thay giá): nhắc người chưa nộp / phải chụp lại, chấm Đạt, phân công, gọi điện.
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { useUI } from '../../ui/Overlay';
import type { SwipeAction } from '../../ui/controls';
import { notify, reviewReport, saveErrorText } from '../../lib/actions';
import { REPORT_META, deadlineOf, failReason, isRedo, type AreaToday } from '../../lib/reports';
import { contactSwipe } from '../profile/contactActions';
import { AreaEditScreen } from '../people/Areas';
import { useActor } from '../shared';
import type { Report, ReportKind } from '../../lib/types';

/** Chấm Đạt nhanh một báo cáo đang chờ chấm (không tự chấm báo cáo của mình) */
export function useReviewSwipe() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  return (r: Report): SwipeAction[] =>
    s.can('review') && !r.review && r.uid !== s.auth?.uid
      ? [
          {
            label: 'Đạt',
            icon: 'check',
            color: 'green',
            onClick: () =>
              reviewReport(r, actor, 'pass', [], '', d.areas).then(
                () => {
                  ui.toast({ text: `Đã chấm Đạt · ${r.areaName}`, icon: 'check', color: 'green' });
                  return true;
                },
                (e) => {
                  ui.alert({ title: 'Chưa chấm được', message: saveErrorText(e) });
                  return false;
                },
              ),
          },
        ]
      : [];
}

export function useAreaSwipe(kind: ReportKind) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const review = useReviewSwipe();
  const meta = REPORT_META[kind];

  /** Người cần nhắc: phải chụp lại thì cả người đã chụp lẫn nhóm phụ trách, chưa nộp thì nhóm phụ trách */
  const targetsOf = (x: AreaToday) => [...new Set([...(x.report && isRedo(x) ? [x.report.uid] : []), ...x.responsibles].filter(Boolean))];

  const nudge = async (x: AreaToday) => {
    const targets = targetsOf(x);
    if (!s.store || !targets.length) return;
    try {
      await notify(
        targets,
        s.store.code,
        actor,
        x.report && isRedo(x)
          ? { title: `Báo cáo ${meta.name} chưa đạt`, body: `Khu vực ${x.area.name} cần chụp lại: ${failReason(x.report)}`, link: meta.link, level: 'high' }
          : { title: `Nhắc báo cáo ${meta.name}`, body: `Khu vực ${x.area.name} chưa có báo cáo ${meta.name} hôm nay. Hạn ${deadlineOf(s.store, kind)}.`, link: meta.link, level: 'high' },
      );
      ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa nhắc được', message: saveErrorText(e) });
    }
  };

  const swipe = (x: AreaToday): SwipeAction[] => {
    if (x.report && !isRedo(x)) return review(x.report);
    if (x.status === 'leave') return [];
    const targets = targetsOf(x);
    if (!targets.length) return s.isManager ? [{ label: 'Giao', icon: 'person', color: 'blue', onClick: () => nav.push(<AreaEditScreen id={x.area.id} pickOwner />) }] : [];
    return [
      ...(targets.some((u) => u !== actor.uid) ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'orange', onClick: () => void nudge(x) }] : []),
      ...(targets.length === 1 ? contactSwipe(d.byUid(targets[0]), actor.uid) : []),
    ];
  };

  return { swipe, nudge, targetsOf };
}
