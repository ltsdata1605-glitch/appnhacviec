// Bảng việc theo người: mỗi nhân viên đang giữ bao nhiêu việc, quá hạn bao nhiêu, tuần này xong bao nhiêu, đúng hạn bao nhiêu phần trăm.
import { inGroup, taskState } from './tasks';
import type { Task, UserProfile } from './types';

export interface Load {
  uid: string;
  open: Task[]; // việc người này phải làm (chưa xong)
  overdue: number;
  done: Task[]; // xong trong 7 ngày qua
  ontime: number; // trong số đã xong: xong trước hạn (hoặc việc không có hạn)
  rate: number | null; // % đúng hạn; null khi chưa có việc xong
}

const WEEK = 7 * 86400000;

/**
 * Việc người này còn phải làm:
 * - Giao đích danh cho người đó, chưa xong (kể cả bị trả lại).
 * - Giao nhóm / hãng / cả kho ở chế độ "từng người xác nhận" mà người đó thuộc nhóm và chưa xác nhận.
 * Việc giao chung (ai làm cũng được) không tính cho từng người khi còn mở, chỉ tính cho người đã làm xong.
 */
function openFor(t: Task, u: UserProfile): boolean {
  if (t.showAt && t.showAt > Date.now()) return false; // việc hẹn giờ chưa hiện cho người nhận
  if (t.scope === 'personal') return t.assigneeUid === u.uid && (t.status === 'open' || t.status === 'returned');
  if (t.completionMode === 'each') return t.status !== 'done' && inGroup(t, u) && !t.completions?.[u.uid];
  return false;
}

/** Lúc người này xong việc (null nếu chưa xong) */
export function doneAt(t: Task, uid: string): number | null {
  if (t.completionMode === 'each' && t.scope !== 'personal') return t.completions?.[uid] || null;
  if ((t.status === 'done' || t.status === 'pending_review') && t.completedBy === uid) return t.completedAt || t.updatedAt || null;
  return null;
}

export function workload(tasks: Task[], members: UserProfile[], at: number): Load[] {
  return members
    .filter((m) => m.status === 'active')
    .map((m) => {
      const open = tasks.filter((t) => openFor(t, m));
      const done = tasks.filter((t) => {
        const d = doneAt(t, m.uid);
        return d !== null && at - d <= WEEK;
      });
      const ontime = done.filter((t) => !t.dueAt || (doneAt(t, m.uid) as number) <= t.dueAt).length;
      return {
        uid: m.uid,
        open,
        overdue: open.filter((t) => taskState(t, at) === 'overdue').length,
        done,
        ontime,
        rate: done.length ? Math.round((ontime / done.length) * 100) : null,
      };
    })
    .sort((a, b) => b.overdue - a.overdue || b.open.length - a.open.length || (a.rate ?? 101) - (b.rate ?? 101));
}
