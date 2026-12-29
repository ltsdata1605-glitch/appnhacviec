// Việc giao "Cá nhân" cho nhiều người cùng lúc: hiện gọn thành một dòng, chạm vào xem từng người.
import { useMemo } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Section, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { dueLabel } from '../../lib/time';
import { batchKey, batchStats, isScheduled, labelOf, sortTasks } from '../../lib/tasks';
import { deleteTasks, nudgeTasks } from '../../lib/actions';
import { useActor } from '../shared';
import { SwipeTaskRow, useTaskSwipe } from './taskSwipe';
import { TaskDetailScreen } from './TaskDetail';
import { TaskEditor, presetFromTask } from './TaskEditor';
import type { Task } from '../../lib/types';
import { SendBadge } from '../../ui/Schedule';

/** Mọi việc của một lượt giao (kể cả việc đã xong, không nằm trong danh sách đang xem) */
export function useBatch(key: string): Task[] {
  const d = useStoreData();
  return useMemo(() => d.tasks.filter((t) => batchKey(t) === key), [d.tasks, key]);
}

/** Một dòng thay cho cả lượt giao: tên việc, hạn, "28 người · 3/28 xong" */
export function BatchRow({ batchId, onOpen }: { batchId: string; onOpen: () => void }) {
  const all = useBatch(batchId);
  if (!all.length) return null;
  const t = all[0];
  const st = batchStats(all);
  const finished = st.done + st.review;
  const pct = Math.round((finished / st.total) * 100);
  const allDone = finished === st.total;
  return (
    <div
      className="cell tappable batch-row"
      style={{ ['--sep-inset' as string]: '56px', alignItems: 'flex-start', paddingTop: 12, paddingBottom: 12 }}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      aria-label={`${t.title}, giao cho ${st.total} người, ${finished} người xong`}
    >
      <span className={`batch-ring${allDone ? ' done' : st.overdue ? ' late' : ''}`} style={{ ['--p' as string]: pct }} aria-hidden>
        <Icon name={allDone ? 'check' : 'people'} size={13} stroke={2.4} />
      </span>
      <div className="cell-body">
        <div className="row gap6">
          {t.priority === 'urgent' && <Icon name="bolt" size={16} className="c-red" stroke={2.2} />}
          {t.priority === 'high' && <span className="c-orange bold" style={{ fontSize: 15 }}>!!</span>}
          <div className={`cell-title${allDone ? ' c2' : ''}`}>{t.title}</div>
        </div>
        <div className="row gap6 wrap" style={{ marginTop: 4 }}>
          <SendBadge at={t.showAt} />
          {labelOf(t) && <span className="task-label">{labelOf(t)}</span>}
          {t.dueAt && <span className={`t-foot ${st.overdue ? 'c-red semibold' : 'c2'}`}>{dueLabel(t.dueAt)}</span>}
          <span className="t-foot c2">
            {t.dueAt ? '· ' : ''}
            {st.total} người · <b className="tnum">{finished}/{st.total}</b> xong
          </span>
          {st.overdue > 0 && <span className="t-foot c-red semibold">· {st.overdue} quá hạn</span>}
          {st.review > 0 && <span className="t-foot c-orange">· {st.review} chờ duyệt</span>}
        </div>
      </div>
      <Icon name="chevronRight" size={16} stroke={2} className="chev" />
    </div>
  );
}

/** Thẻ lượt giao có thao tác vuốt */
export function SwipeBatchRow(p: { batchId: string; onOpen: () => void }) {
  const swipe = useTaskSwipe();
  return (
    <SwipeRow actions={swipe.batch(p.batchId)}>
      <BatchRow {...p} />
    </SwipeRow>
  );
}

/** Xem từng người trong một lượt giao: ai chưa xong, chờ duyệt, đã xong. Nhắc người chưa xong, xoá cả lượt. */
export function TaskBatchScreen({ batchId }: { batchId: string }) {
  const s = useSession();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const all = useBatch(batchId);
  const me = s.profile;
  if (!all.length) return <Page title="Lượt giao việc" large={false}><Empty icon="checklist" title="Không còn việc nào" text="Các việc trong lượt giao này đã bị xoá." /></Page>;

  const t = all[0];
  const st = batchStats(all);
  const finished = st.done + st.review;
  const open = sortTasks(all.filter((x) => x.status === 'open' || x.status === 'returned'));
  const review = sortTasks(all.filter((x) => x.status === 'pending_review'));
  const done = all.filter((x) => x.status === 'done').sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const canManage = s.isManager || t.createdBy === me?.uid;
  const go = (x: Task) => nav.push(<TaskDetailScreen id={x.id} />);

  const nudge = async () => {
    const ok = await ui.confirm(`Nhắc ${open.length} người chưa xong?`, t.title, 'Gửi nhắc');
    if (!ok) return;
    await nudgeTasks(open, actor);
    ui.toast({ text: `Đã nhắc ${open.length} người`, icon: 'bell', color: 'orange' });
  };

  const removeAll = async () => {
    const ok = await ui.confirm(`Xoá cả ${all.length} việc?`, `“${t.title}” sẽ bị xoá khỏi danh sách của ${all.length} người.`, 'Xoá tất cả', true);
    if (!ok) return;
    await deleteTasks(all);
    ui.toast({ text: `Đã xoá ${all.length} việc`, icon: 'trash' });
    nav.pop();
  };

  const rows = (list: Task[]) => (
    <Group cards>
      {list.map((x) => (
        <SwipeTaskRow key={x.id} task={x} onOpen={() => go(x)} />
      ))}
    </Group>
  );

  return (
    <Page title="Lượt giao việc" large={false}>
      <div style={{ padding: '4px 20px 0' }}>
        <div className="t-title2">{t.title}</div>
        <div className="t-sub c2 mt8">
          Giao cho {st.total} người{t.dueAt ? ` · hạn ${dueLabel(t.dueAt)}` : ''}
          {labelOf(t) ? ` · ${labelOf(t)}` : ''}
          {t.createdByName ? ` · bởi ${t.createdByName}` : ''}
        </div>
        <div className="row gap8 mt16" style={{ alignItems: 'center' }}>
          <div className="bar" style={{ flex: 1 }}>
            <i style={{ width: `${Math.round((finished / st.total) * 100)}%`, background: 'var(--green)' }} />
          </div>
          <span className="t-foot semibold tnum">
            {finished}/{st.total} xong
          </span>
        </div>
        {isScheduled(t) && <div className="t-foot c2 mt8">Người nhận chưa thấy việc này cho đến giờ gửi.</div>}
      </div>

      {open.length > 0 && (
        <Section title={`Chưa xong (${open.length})`} small action={s.isManager || t.createdBy === me?.uid ? 'Nhắc tất cả' : undefined} onAction={nudge}>
          {rows(open)}
        </Section>
      )}
      {review.length > 0 && (
        <Section title={`Chờ duyệt (${review.length})`} small>
          {rows(review)}
        </Section>
      )}
      {done.length > 0 && (
        <Section title={`Đã xong (${done.length})`} small>
          {rows(done)}
        </Section>
      )}

      {canManage && (
        <Section footer="Mỗi người có một việc riêng và tự đánh dấu xong. Lần sau, nếu chỉ cần mọi người cùng nắm thông tin, hãy giao cho Nhóm hoặc Toàn siêu thị để chỉ tạo một việc chung.">
          <Group>
            <Cell
              icon="copy"
              iconColor="indigo"
              title={`Nhân bản lượt giao (${all.length} người)`}
              chevron
              onClick={() => ui.sheet((c) => <TaskEditor close={c} preset={presetFromTask(t, [...new Set(all.map((x) => x.assigneeUid).filter((u): u is string => !!u))])} />)}
            />
            <Cell icon="trash" iconColor="red" title={`Xoá cả lượt giao (${all.length} việc)`} destructive onClick={removeAll} />
          </Group>
        </Section>
      )}
    </Page>
  );
}
