// Thao tác vuốt của thẻ công việc: dùng chung cho mọi màn có danh sách việc (Hôm nay, Tổng quan, Công việc, Việc theo nhân viên…).
import { useSession, useStoreData } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { SwipeRow, type SwipeAction } from '../../ui/controls';
import { batchKey, groupOf, isActor, isOpen, isScheduled, myDone } from '../../lib/tasks';
import { approveTask, completeTask, deleteTask, deleteTasks, nudgeTask, nudgeTasks, reopenTask, returnTask, saveErrorText } from '../../lib/actions';
import { TaskRow, useActor } from '../shared';
import type { Task } from '../../lib/types';

export function useTaskSwipe() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const me = s.profile;
  const manager = s.isManager;

  /** Trả false khi người dùng bỏ ngang hoặc lưu lỗi */
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      return (await fn()) !== false;
    } catch (e) {
      ui.alert({ title: 'Chưa thực hiện được', message: saveErrorText(e) });
      return false;
    }
  };

  const task = (t: Task, onOpen?: () => void): SwipeAction[] => {
    const acts: SwipeAction[] = [];
    const mine = !!me && isActor(t, me);
    const manage = manager || t.createdBy === me?.uid;
    if (manager && t.status === 'pending_review') {
      acts.push(
        {
          label: 'Duyệt',
          icon: 'check',
          color: 'green',
          onClick: () =>
            run(async () => {
              await approveTask(t, actor);
              ui.toast({ text: 'Đã duyệt', icon: 'check', color: 'green' });
            }),
        },
        {
          label: 'Trả lại',
          icon: 'undo',
          color: 'orange',
          onClick: () =>
            run(async () => {
              const reason = await ui.prompt('Trả lại công việc', 'Ghi rõ điều cần làm lại.', 'Lý do', 'Trả lại');
              if (reason === null) return false;
              await returnTask(t, actor, reason || 'Cần làm lại');
              ui.toast({ text: 'Đã trả lại', icon: 'undo', color: 'orange' });
              return true;
            }),
        },
      );
    } else if (mine && isOpen(t, me!.uid)) {
      // Việc cần ảnh thì mở ra chụp; việc thường xong ngay tại chỗ
      if (!t.requirePhoto)
        acts.push({
          label: 'Xong',
          icon: 'check',
          color: 'green',
          onClick: () =>
            run(async () => {
              await completeTask(t, actor);
              ui.toast({ text: t.requireApproval && t.completionMode !== 'each' ? 'Đã gửi quản lý duyệt' : 'Đã hoàn tất', icon: 'check', color: 'green' });
            }),
        });
      else if (onOpen) acts.push({ label: 'Chụp ảnh', icon: 'camera', color: 'green', onClick: onOpen });
    } else if (mine && t.status !== 'done' && myDone(t, me!.uid) && (t.completedBy === me!.uid || !!t.completions?.[me!.uid])) {
      acts.push({
        label: 'Mở lại',
        icon: 'repeat',
        color: 'indigo',
        onClick: () =>
          void run(async () => {
            if (await ui.confirm('Mở lại công việc?', 'Việc sẽ trở về trạng thái cần làm.', 'Mở lại')) await reopenTask(t, actor);
          }),
      });
    }
    // Việc chờ duyệt thì người làm đã xong; việc hẹn giờ thì chưa ai thấy: không nhắc
    if (manage && (t.status === 'open' || t.status === 'returned') && !isScheduled(t)) {
      const uids = t.scope === 'personal' ? [t.assigneeUid!] : groupOf(t, d.active).filter((m) => !t.completions?.[m.uid]).map((m) => m.uid);
      if (uids.some((u) => u && u !== actor.uid))
        acts.push({
          label: 'Nhắc',
          icon: 'bell',
          color: 'orange',
          onClick: () =>
            void run(async () => {
              await nudgeTask(t, actor, uids);
              ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
            }),
        });
    }
    if (manage)
      acts.push({
        label: 'Xoá',
        icon: 'trash',
        color: 'red',
        onClick: () =>
          void run(async () => {
            if (await ui.confirm('Xoá công việc?', t.title, 'Xoá', true)) await deleteTask(t);
          }),
      });
    return acts;
  };

  // Một lượt giao cho nhiều người: nhắc người chưa xong, xoá cả lượt
  const batch = (key: string): SwipeAction[] => {
    const all = d.tasks.filter((t) => batchKey(t) === key);
    const left = all.filter((t) => (t.status === 'open' || t.status === 'returned') && !isScheduled(t));
    const acts: SwipeAction[] = [];
    if (left.length)
      acts.push({
        label: 'Nhắc',
        icon: 'bell',
        color: 'orange',
        onClick: () =>
          void run(async () => {
            await nudgeTasks(left, actor);
            ui.toast({ text: `Đã nhắc ${left.length} người`, icon: 'bell', color: 'orange' });
          }),
      });
    if (manager || (!!me && all[0]?.createdBy === me.uid))
      acts.push({
        label: 'Xoá',
        icon: 'trash',
        color: 'red',
        onClick: () =>
          void run(async () => {
            if (await ui.confirm(`Xoá cả ${all.length} việc?`, `“${all[0]?.title}” sẽ bị xoá khỏi danh sách của ${all.length} người.`, 'Xoá tất cả', true)) await deleteTasks(all);
          }),
      });
    return acts;
  };

  return { task, batch };
}

/** Thẻ công việc có thao tác vuốt */
export function SwipeTaskRow(p: { task: Task; onOpen: () => void; showTarget?: boolean }) {
  const swipe = useTaskSwipe();
  return (
    <SwipeRow actions={swipe.task(p.task, p.onOpen)}>
      <TaskRow {...p} />
    </SwipeRow>
  );
}
