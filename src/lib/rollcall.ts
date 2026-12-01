// Điểm danh: ai cần làm, ai đã xong, ai nghỉ phép. Dùng chung cho màn hình, thông báo và máy chủ (bản sao trong functions).
import { onLeave } from './reports';
import { vnDate } from './time';
import type { Leave, Rollcall, RollcallAudience, RollcallProgress, UserProfile } from './types';

/**
 * Người thuộc nhóm cần điểm danh.
 * - "Tất cả nhân viên, PG" không gồm quản lý; "Tất cả, kể cả quản lý" thì gồm.
 * - Người tạo điểm danh không phải tự điểm danh (trừ khi được chọn đích danh).
 */
export function inAudience(a: RollcallAudience, u: UserProfile, createdBy?: string): boolean {
  if (u.status !== 'active') return false;
  if (createdBy && u.uid === createdBy && a.type !== 'people') return false;
  switch (a.type) {
    case 'all':
      return u.role !== 'manager';
    case 'everyone':
      return true;
    case 'department':
      return u.department === a.value;
    case 'brand':
      return u.role === 'pg' && u.brand === a.value;
    case 'role':
      return u.role === a.value;
    case 'people':
      return (a.uids || []).includes(u.uid);
  }
  return false;
}

export const isTarget = (rc: Rollcall, u: UserProfile) => inAudience(rc.audience, u, rc.createdBy);

/** Ngày xét nghỉ phép: ngày hạn chót (không có hạn thì hôm nay) */
export const leaveDateOf = (rc: Rollcall) => vnDate(rc.dueAt || Date.now());

/** Người cần điểm danh (đã bỏ người nghỉ phép được duyệt) và người nghỉ */
export function rollcallPeople(rc: Rollcall, members: UserProfile[], leaves: Leave[]): { targets: UserProfile[]; onLeave: UserProfile[] } {
  const date = leaveDateOf(rc);
  const all = members.filter((m) => isTarget(rc, m));
  const off = all.filter((m) => onLeave(leaves, m.uid, date));
  return { targets: all.filter((m) => !off.includes(m)), onLeave: off };
}

/** Việc đã xác nhận của một người: bản ghi mới, không có thì đọc kiểu cũ */
export function itemsOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): Record<string, number> {
  return mine?.items ?? rc.progress?.[uid]?.items ?? {};
}

export function doneAtOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): number | null {
  if (mine) return mine.doneAt || null;
  return rc.doneBy?.[uid] || rc.progress?.[uid]?.doneAt || null;
}

export const rollcallDone = (rc: Rollcall, uid: string, mine?: RollcallProgress | null) => !!doneAtOf(rc, uid, mine);

/** Điểm danh tôi còn phải làm (chưa xong, chưa đóng) */
export function myPendingRollcalls(list: Rollcall[], me: UserProfile | null, mine: Record<string, RollcallProgress> = {}): Rollcall[] {
  if (!me) return [];
  return list.filter((r) => !r.closed && isTarget(r, me) && !rollcallDone(r, me.uid, mine[r.id]));
}

/** Đếm người đã xong trong số người cần làm (không tính người nghỉ) */
export function rollcallCount(rc: Rollcall, members: UserProfile[], leaves: Leave[]): { done: number; total: number; onLeave: number } {
  const { targets, onLeave: off } = rollcallPeople(rc, members, leaves);
  return { done: targets.filter((m) => rollcallDone(rc, m.uid)).length, total: targets.length, onLeave: off.length };
}

/** Tin nhắn danh sách chưa điểm danh, chia theo bộ phận, để dán vào nhóm Zalo */
export function notDoneText(rc: Rollcall, notDone: UserProfile[], total: number, groupOf: (u: UserProfile) => string): string {
  const groups = new Map<string, string[]>();
  notDone.forEach((u) => groups.set(groupOf(u), [...(groups.get(groupOf(u)) || []), u.fullName]));
  const lines = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([g, names]) => `• ${g} (${names.length}): ${names.join(', ')}`);
  return [`📋 Điểm danh: ${rc.title}`, `Chưa hoàn tất ${notDone.length}/${total} người:`, ...lines].join('\n');
}
