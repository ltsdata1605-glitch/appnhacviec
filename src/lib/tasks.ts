// Quy tắc nghiệp vụ cho Công việc.
import { now, vnAt, vnDate } from './time';
import { ROLE_LABEL } from './constants';
import type { Role, Task, UserProfile } from './types';

export type TaskState = 'overdue' | 'soon' | 'open' | 'review' | 'returned' | 'done';

export const TASK_STATE_META: Record<TaskState, { label: string; color: string }> = {
  overdue: { label: 'Quá hạn', color: 'red' },
  soon: { label: 'Sắp đến hạn', color: 'orange' },
  open: { label: 'Cần làm', color: 'blue' },
  review: { label: 'Chờ duyệt', color: 'purple' },
  returned: { label: 'Bị trả lại', color: 'orange' },
  done: { label: 'Hoàn tất', color: 'green' },
};

export function taskState(t: Task, at = now()): TaskState {
  if (t.status === 'done') return 'done';
  if (t.status === 'pending_review') return 'review';
  if (t.dueAt && t.dueAt < at) return 'overdue';
  if (t.status === 'returned') return 'returned';
  if (t.dueAt && t.dueAt - at < 60 * 60000) return 'soon';
  return 'open';
}

/**
 * Ai xem và hoàn tất được việc này.
 * - Giao đích danh một người: bắt buộc người đó hoàn tất.
 * - Giao cho nhóm (Quản lý / Nhân viên AIO / PG), hãng hoặc toàn siêu thị: ai trong kho cũng xem và hoàn tất được.
 */
export function isActor(t: Task, me: UserProfile): boolean {
  return t.scope === 'personal' ? t.assigneeUid === me.uid : true;
}

/** Người thuộc nhóm được giao (nhóm, hãng, toàn siêu thị): được báo khi giao, được nhắc, phải xác nhận ở chế độ "từng người" */
export function inGroup(t: Task, me: UserProfile): boolean {
  switch (t.scope) {
    case 'personal':
      return t.assigneeUid === me.uid;
    case 'role':
      return rolesOf(t).includes(me.role);
    case 'department': // dữ liệu cũ: bộ phận nay chỉ là nhãn, cả kho nhận
      return true;
    case 'brand':
      return !!t.brand && me.brand === t.brand;
    case 'store':
      return true;
  }
}

/** Nhóm được giao trong kho; bộ phận chưa có ai thì cả kho nhận (để việc không bị bỏ sót) */
export function groupOf(t: Task, members: UserProfile[]): UserProfile[] {
  const active = members.filter((m) => m.status === 'active');
  const g = active.filter((m) => inGroup(t, m));
  return g.length || t.scope === 'personal' ? g : active;
}

/** Với chế độ "từng người xác nhận": người này đã xác nhận chưa */
export function myDone(t: Task, uid: string): boolean {
  if (t.completionMode === 'each' && t.scope !== 'personal') return !!t.completions?.[uid];
  return t.status === 'done' || t.status === 'pending_review';
}

/** Việc hẹn giờ chưa đến lúc hiện: người nhận chưa thấy (người giao và quản lý vẫn thấy để theo dõi) */
export function isScheduled(t: Pick<Task, 'showAt'>, at = now()): boolean {
  return !!t.showAt && t.showAt > at;
}
export function hiddenFor(t: Pick<Task, 'showAt' | 'createdBy'>, uid: string, at = now()): boolean {
  return isScheduled(t, at) && t.createdBy !== uid;
}

/**
 * Giờ hiện cho người nhận khi hạn ở ngày sau: 07:00 ngày hạn, hoặc sớm hơn nếu nhắc trước hạn lâu hơn
 * (ví dụ nhắc trước 1 ngày → hiện trước 1 ngày). Hạn trong hôm nay / không có hạn / sắp tới giờ hiện: hiện ngay (null).
 */
export function scheduleShowAt(dueAt: number | null | undefined, remindBefore: number | null | undefined, at = now()): number | null {
  if (!dueAt) return null;
  const day = vnDate(dueAt);
  if (day <= vnDate(at)) return null;
  const s = Math.min(vnAt(day, '07:00'), remindBefore ? dueAt - remindBefore * 60000 : Infinity, dueAt);
  // Còn dưới 3 tiếng nữa là tới giờ hiện (giao lúc tối cho việc rạng sáng): hiện ngay cho người nhận
  return s > at + 3 * 3600000 ? s : null;
}

/** Việc hiện ở mục "Của tôi", "Hôm nay": việc giao cho tôi hoặc nhóm của tôi (nhóm chưa có ai thì cả kho) */
export function forMe(t: Task, me: UserProfile, members: UserProfile[]): boolean {
  if (hiddenFor(t, me.uid)) return false;
  if (t.scope === 'personal') return t.assigneeUid === me.uid;
  if (inGroup(t, me)) return true;
  return !members.some((m) => m.status === 'active' && inGroup(t, m));
}

/** Số người trong nhóm thực hiện (cho chế độ từng người) */
export function actorsOf(t: Task, members: UserProfile[]): UserProfile[] {
  return groupOf(t, members);
}

export function targetLabel(t: Task): string {
  switch (t.scope) {
    case 'personal':
      return t.assigneeName || 'Cá nhân';
    case 'role':
      return rolesOf(t).map((r) => ROLE_LABEL[r]).join(' + ') || 'Nhóm';
    case 'brand':
      return `PG ${t.brand}`;
    case 'department':
    case 'store':
      return 'Toàn siêu thị';
  }
}

/** Các nhóm được giao (việc cũ chỉ có một nhóm trong trường role) */
export function rolesOf(t: Pick<Task, 'role' | 'roles'>): Role[] {
  return t.roles?.length ? t.roles : t.role ? [t.role] : [];
}

/** Nhãn phân loại của việc (việc cũ giao theo bộ phận: tên bộ phận chính là nhãn) */
export function labelOf(t: Pick<Task, 'label' | 'department' | 'scope'>): string | null {
  return t.label || (t.scope === 'department' ? t.department || null : null);
}

export function sortTasks(list: Task[]): Task[] {
  const order: Record<TaskState, number> = { overdue: 0, returned: 1, soon: 2, open: 3, review: 4, done: 5 };
  const at = now();
  return [...list].sort((a, b) => {
    const sa = order[taskState(a, at)];
    const sb = order[taskState(b, at)];
    if (sa !== sb) return sa - sb;
    if (sa === 5) return (b.completedAt || 0) - (a.completedAt || 0);
    const pa = a.priority === 'urgent' ? 0 : a.priority === 'high' ? 1 : 2;
    const pb = b.priority === 'urgent' ? 0 : b.priority === 'high' ? 1 : 2;
    const da = a.dueAt || Infinity;
    const db = b.dueAt || Infinity;
    if (da !== db) return da - db;
    return pa - pb;
  });
}

export function isOpen(t: Task, uid?: string): boolean {
  if (t.completionMode === 'each' && t.scope !== 'personal' && uid) return !t.completions?.[uid] && t.status !== 'done';
  return t.status === 'open' || t.status === 'returned';
}

/**
 * Việc giao "Cá nhân" cho nhiều người cùng lúc tạo ra mỗi người một việc riêng.
 * Mã lượt giao: cùng một lần giao (groupId), hoặc cùng một việc lặp lại trong cùng ngày.
 */
export function batchKey(t: Task): string | null {
  if (t.scope !== 'personal') return null;
  if (t.groupId) return `g:${t.groupId}`;
  if (t.templateId && t.dueAt) return `t:${t.templateId}:${vnDate(t.dueAt)}`;
  return null;
}

/** Tình hình một lượt giao: bao nhiêu người, xong, chờ duyệt, quá hạn */
export function batchStats(tasks: Task[], at = now()) {
  const done = tasks.filter((t) => t.status === 'done').length;
  const review = tasks.filter((t) => t.status === 'pending_review').length;
  const open = tasks.filter((t) => t.status === 'open' || t.status === 'returned');
  return { total: tasks.length, done, review, open: open.length, overdue: open.filter((t) => taskState(t, at) === 'overdue').length };
}

export type TaskItem = { kind: 'task'; task: Task } | { kind: 'batch'; key: string; tasks: Task[] };

/** Gộp các việc cùng lượt giao (từ 2 việc trở lên trong danh sách) thành một dòng, giữ thứ tự của việc đầu tiên */
export function collapseBatches(list: Task[]): TaskItem[] {
  const count = new Map<string, number>();
  list.forEach((t) => {
    const k = batchKey(t);
    if (k) count.set(k, (count.get(k) || 0) + 1);
  });
  const seen = new Map<string, Task[]>();
  const out: TaskItem[] = [];
  for (const t of list) {
    const k = batchKey(t);
    if (k && (count.get(k) || 0) > 1) {
      const g = seen.get(k);
      if (g) g.push(t);
      else {
        const tasks = [t];
        seen.set(k, tasks);
        out.push({ kind: 'batch', key: k, tasks });
      }
    } else out.push({ kind: 'task', task: t });
  }
  return out;
}
