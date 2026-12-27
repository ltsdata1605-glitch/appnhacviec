// Thống kê thực hiện theo từng nhân viên và theo nhóm (Nhân viên AIO / PG / Quản lý):
// được giao bao nhiêu, đúng hẹn, trễ, không hoàn tất, tỉ lệ không thực hiện.
// Dùng chung cho Điểm danh, Test CTKM, Giao việc, Kiểm kê. Chỉ tính toán, không vẽ, không gọi máy chủ.
import { onLeave } from './reports';
import { vnDate } from './time';
import { personGroup, ROLE_LABEL } from './constants';
import { isPending } from './schedule';
import { doneAtOf, isTarget } from './rollcall';
import { actorsOf, isScheduled } from './tasks';
import { doneAt as taskDoneAt } from './workload';
import { isInventoryDone, sessionBoard } from './inventory';
import { isPassed } from '../../functions/src/quizGrade';
import type { InventoryReport, InventorySession, Leave, Quiz, QuizResult, Role, Rollcall, RollcallProgress, Task, UserProfile } from './types';

export type DutyKind = 'rollcall' | 'quiz' | 'task' | 'inventory';
/** ontime: đúng hẹn · late: xong trễ · missed: quá hạn / đã đóng mà chưa xong · open: chưa đến hạn · leave: nghỉ phép, không tính */
export type DutyState = 'ontime' | 'late' | 'missed' | 'open' | 'leave';

/** Một lượt: một người với một điểm danh / bài test / việc / khu vực kiểm kê */
export interface DutyEntry {
  key: string;
  uid: string;
  id: string; // mã điểm danh / bài test / việc / đợt kiểm kê
  title: string;
  day: string; // ngày xếp vào kỳ thống kê (ngày hạn chót; không có hạn thì ngày giao)
  dueAt: number | null;
  state: DutyState;
  doneAt: number | null;
  /** Test CTKM: điểm cao nhất, đạt hay không */
  pct?: number | null;
  passed?: boolean;
}

export interface DutyCounts {
  total: number; // số lượt được giao (không tính nghỉ phép)
  ontime: number;
  late: number;
  missed: number;
  open: number;
  leave: number;
  passed: number;
  failed: number;
  pctSum: number;
  pctN: number;
}

const zero = (): DutyCounts => ({ total: 0, ontime: 0, late: 0, missed: 0, open: 0, leave: 0, passed: 0, failed: 0, pctSum: 0, pctN: 0 });

export function countDuty(list: DutyEntry[]): DutyCounts {
  const c = zero();
  for (const e of list) {
    c[e.state]++;
    if (e.state !== 'leave') c.total++;
    if (e.passed !== undefined) c[e.passed ? 'passed' : 'failed']++;
    if (e.pct != null) {
      c.pctSum += e.pct;
      c.pctN++;
    }
  }
  return c;
}

export const doneOf = (c: DutyCounts) => c.ontime + c.late;
/** Số lượt đã có kết quả (đã xong hoặc đã quá hạn): mẫu số của tỉ lệ không thực hiện */
export const judgedOf = (c: DutyCounts) => c.ontime + c.late + c.missed;
/** Tỉ lệ không thực hiện (%); null khi chưa có lượt nào có kết quả */
export const missRate = (c: DutyCounts): number | null => (judgedOf(c) ? Math.round((c.missed / judgedOf(c)) * 100) : null);
export const avgPct = (c: DutyCounts): number | null => (c.pctN ? Math.round(c.pctSum / c.pctN) : null);

/** Kết quả một lượt theo hạn chót */
function stateOf(done: number | null, dueAt: number | null, ended: boolean, at: number): DutyState {
  if (done) return dueAt && done > dueAt ? 'late' : 'ontime';
  return ended || (!!dueAt && dueAt < at) ? 'missed' : 'open';
}

/** Ngày xếp kỳ: hạn chót; đóng sớm trước hạn thì ngày đóng; không có hạn thì ngày giao */
const dayOf = (dueAt: number | null | undefined, startAt: number, closedAt?: number | null) =>
  vnDate(dueAt ? Math.min(dueAt, closedAt || dueAt) : startAt);

/** Vào làm sau khi đã hết hạn thì không phải làm mục cũ */
const joinedAfter = (u: UserProfile, end: number | null | undefined) => !!end && (u.approvedAt || u.createdAt || 0) > end;

export function rollcallEntries(list: Rollcall[], people: UserProfile[], leaves: Leave[], at: number, mine?: { uid: string; rows: Record<string, RollcallProgress> }): DutyEntry[] {
  const out: DutyEntry[] = [];
  for (const r of list) {
    if (isPending(r.showAt, at)) continue;
    const start = r.showAt || r.createdAt;
    const day = dayOf(r.dueAt, start, r.closed ? r.closedAt : null);
    const offDay = vnDate(r.dueAt || start);
    for (const u of people) {
      if (!isTarget(r, u)) continue;
      const done = doneAtOf(r, u.uid, mine?.uid === u.uid ? mine.rows[r.id] : null);
      if (!done && joinedAfter(u, r.dueAt || (r.closed ? r.closedAt : null))) continue;
      const off = onLeave(leaves, u.uid, offDay);
      out.push({
        key: `${r.id}_${u.uid}`,
        uid: u.uid,
        id: r.id,
        title: r.title,
        day,
        dueAt: r.dueAt || null,
        state: off ? 'leave' : stateOf(done, r.dueAt, !!r.closed, at),
        doneAt: done,
      });
    }
  }
  return out;
}

/** Ngày xếp kỳ của một bài test */
export const quizDay = (q: Quiz) => dayOf(q.dueAt, q.openAt || q.publishedAt || q.createdAt, q.status === 'closed' ? q.closedAt : null);
export const quizCounted = (q: Quiz, at: number) => q.status !== 'draft' && !isPending(q.openAt, at);

export function quizEntries(list: Quiz[], results: QuizResult[], people: UserProfile[], at: number): DutyEntry[] {
  const byKey = new Map(results.map((r) => [`${r.quizId}_${r.uid}`, r]));
  const out: DutyEntry[] = [];
  for (const q of list) {
    if (!quizCounted(q, at)) continue;
    const day = quizDay(q);
    for (const u of people) {
      if (!q.assignees.includes(u.uid)) continue;
      const r = byKey.get(`${q.id}_${u.uid}`);
      const done = (r?.attempts || 0) > 0;
      out.push({
        key: `${q.id}_${u.uid}`,
        uid: u.uid,
        id: q.id,
        title: q.title,
        day,
        dueAt: q.dueAt || null,
        // Hết hạn là máy chủ khoá bài, nên đã nộp nghĩa là đúng hạn
        state: done ? 'ontime' : stateOf(null, q.dueAt, q.status === 'closed', at),
        doneAt: done ? r?.firstAt || r?.lastAt || null : null,
        ...(done ? { pct: r?.bestPct ?? 0, passed: isPassed(r?.bestPct, q.passPct) } : {}),
      });
    }
  }
  return out;
}

/**
 * Việc được giao:
 * - Giao đích danh, hoặc cả nhóm "từng người xác nhận": tính cho từng người.
 * - Giao chung (một người làm là xong): chỉ tính cho người đã làm, không quy lỗi cho ai khi quá hạn.
 */
export function taskEntries(list: Task[], people: UserProfile[], at: number): DutyEntry[] {
  const out: DutyEntry[] = [];
  for (const t of list) {
    if (isScheduled(t, at)) continue;
    const each = t.scope !== 'personal' && t.completionMode === 'each';
    const owners = each ? new Set(actorsOf(t, people).map((u) => u.uid)) : null;
    for (const u of people) {
      const done = taskDoneAt(t, u.uid);
      const mustDo = t.scope === 'personal' ? t.assigneeUid === u.uid : !!owners?.has(u.uid);
      if (!done && !mustDo) continue;
      if (!done && each && joinedAfter(u, t.dueAt || t.completedAt)) continue;
      // Việc đã chốt xong mà người này không có tên và chưa quá hạn: không tính lỗi
      if (!done && (t.status === 'done' || t.status === 'pending_review') && !(t.dueAt && t.dueAt < at)) continue;
      // Quản lý bấm hoàn tất thay cho việc giao đích danh: việc đã xong, tính theo lúc xong
      const at2 = done || (t.scope === 'personal' && (t.status === 'done' || t.status === 'pending_review') ? t.completedAt || t.updatedAt || null : null);
      out.push({
        key: `${t.id}_${u.uid}`,
        uid: u.uid,
        id: t.id,
        title: t.title,
        day: dayOf(t.dueAt, t.createdAt),
        dueAt: t.dueAt || null,
        state: stateOf(at2, t.dueAt || null, false, at),
        doneAt: at2,
      });
    }
  }
  return out;
}

/** Kiểm kê: mỗi khu vực là một lượt của từng người phụ trách. Báo cáo sửa lại thì tính theo lần gửi gần nhất. */
export function inventoryEntries(list: InventorySession[], reports: InventoryReport[], people: UserProfile[], at: number): DutyEntry[] {
  const active = new Set(people.map((u) => u.uid));
  const out: DutyEntry[] = [];
  for (const s of list) {
    if (isPending(s.showAt, at)) continue;
    const closed = s.status === 'closed';
    const day = dayOf(s.dueAt, s.startAt || s.createdAt, closed ? s.closedAt : null);
    for (const { area, report } of sessionBoard(s, reports)) {
      const done = isInventoryDone(report) ? ((report!.attempt || 1) > 1 ? report!.updatedAt : report!.submittedAt) : null;
      for (const uid of new Set(area.ownerUids)) {
        if (!active.has(uid)) continue;
        out.push({ key: `${s.id}_${area.id}_${uid}`, uid, id: s.id, title: `${area.name} · ${s.title}`, day, dueAt: s.dueAt || null, state: stateOf(done, s.dueAt || null, closed, at), doneAt: done });
      }
    }
  }
  return out;
}

export interface DutyRow {
  uid: string;
  name: string;
  role: Role;
  group: string; // "Nhân viên AIO", "PG Samsung", "Quản lý"
  c: DutyCounts;
  list: DutyEntry[];
}

const byFault = (a: DutyCounts, b: DutyCounts) => b.missed - a.missed || (missRate(b) ?? -1) - (missRate(a) ?? -1) || b.late - a.late || b.total - a.total;

/** Từng người, người không hoàn tất nhiều nhất lên đầu */
export function dutyRows(entries: DutyEntry[], people: UserProfile[]): DutyRow[] {
  const map = new Map<string, DutyEntry[]>();
  for (const e of entries) map.set(e.uid, [...(map.get(e.uid) || []), e]);
  return people
    .filter((u) => map.has(u.uid))
    .map((u) => {
      const list = map.get(u.uid)!.sort((a, b) => b.day.localeCompare(a.day) || (b.dueAt || 0) - (a.dueAt || 0));
      return { uid: u.uid, name: u.fullName, role: u.role, group: personGroup(u), c: countDuty(list), list };
    })
    .sort((a, b) => byFault(a.c, b.c) || a.name.localeCompare(b.name, 'vi'));
}

export interface DutyGroup {
  role: Role;
  label: string;
  people: number;
  c: DutyCounts;
  /** PG tách theo hãng (khi có từ 2 hãng) */
  subs: { label: string; people: number; c: DutyCounts }[];
}

const GROUP_ORDER: Role[] = ['staff', 'pg', 'manager'];
export const groupLabel = (r: Role) => ROLE_LABEL[r];

export function dutyGroups(rows: DutyRow[]): DutyGroup[] {
  const pack = (rs: DutyRow[]) => ({ people: rs.length, c: countDuty(rs.flatMap((r) => r.list)) });
  return GROUP_ORDER.map((role) => {
    const rs = rows.filter((r) => r.role === role);
    const names = role === 'pg' ? [...new Set(rs.map((r) => r.group))] : [];
    const subs = names.length > 1 ? names.map((label) => ({ label, ...pack(rs.filter((r) => r.group === label)) })).sort((a, b) => byFault(a.c, b.c) || a.label.localeCompare(b.label, 'vi')) : [];
    return { role, label: groupLabel(role), ...pack(rs), subs };
  }).filter((g) => g.people > 0);
}
