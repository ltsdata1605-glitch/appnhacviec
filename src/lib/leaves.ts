// Nghiệp vụ Báo nghỉ: loại nghỉ, chọn câu chúc không trùng, thống kê theo bộ phận / cá nhân, nhắc nghỉ ngơi.
import { GREETING_LINES, WISHES_BUSY, WISHES_ENERGY, WISHES_PHEP } from './leaveWishes';
import { addDays, vnDate } from './time';
import { shortName } from './text';
import type { Leave, LeaveKind, UserProfile } from './types';

export interface LeaveKindInfo {
  key: LeaveKind;
  label: string;
  /** Nhãn ngắn trên thẻ và nhãn Off */
  short: string;
  icon: 'sun' | 'clock' | 'sparkles' | 'pencil';
  /** Nền gradient nổi bật cho nút chọn và thẻ Off */
  grad: string;
  /** Màu chủ đạo (dùng cho thanh thống kê) */
  color: string;
}

export const LEAVE_KINDS: LeaveKindInfo[] = [
  { key: 'phep', label: 'OFF Phép tuần', short: 'Off Phép', icon: 'sun', grad: 'linear-gradient(135deg,#ff9f0a,#ff375f)', color: '#ff7a1a' },
  { key: 'busy', label: 'Bận việc cá nhân', short: 'Bận việc', icon: 'clock', grad: 'linear-gradient(135deg,#5e5ce6,#0a84ff)', color: '#5e5ce6' },
  { key: 'energy', label: 'OFF Nạp năng lượng', short: 'Nạp năng lượng', icon: 'sparkles', grad: 'linear-gradient(135deg,#30d158,#64d2ff)', color: '#30b06a' },
  { key: 'other', label: 'Lý do khác', short: 'Lý do khác', icon: 'pencil', grad: 'linear-gradient(135deg,#8e8e93,#636366)', color: '#8e8e93' },
];

export const kindInfo = (k?: LeaveKind | null): LeaveKindInfo => LEAVE_KINDS.find((x) => x.key === (k || 'other')) || LEAVE_KINDS[3];

/** Loại của một đơn; đơn cũ chưa có loại thì đoán từ lý do */
export function leaveKindOf(l: Pick<Leave, 'kind' | 'reason'>): LeaveKind {
  if (l.kind) return l.kind;
  const r = (l.reason || '').toLowerCase();
  if (r.includes('nạp') || r.includes('năng lượng')) return 'energy';
  if (r.includes('bận') || r.includes('cá nhân')) return 'busy';
  if (r.includes('phép') || r.includes('tuần')) return 'phep';
  return 'other';
}

// Kho chúc theo nhóm. Lý do khác dùng chung kho với Off Phép (cùng nhóm khi tính trùng trong tháng).
const POOL: Record<'phep' | 'busy' | 'energy', string[]> = {
  phep: WISHES_PHEP,
  energy: WISHES_ENERGY,
  busy: WISHES_BUSY,
};
const poolKey = (k: LeaveKind): keyof typeof POOL => (k === 'other' ? 'phep' : k);

const monthOf = (ms: number) => vnDate(ms).slice(0, 7);

/**
 * Chọn câu chúc cho một lần báo nghỉ. Mỗi người không nhận lại câu đã dùng trong cùng tháng
 * (tính theo các đơn nghỉ đã có trong d.leaves). Hết câu thì mới cho lặp lại.
 */
export function pickWish(kind: LeaveKind, name: string, uid: string, leaves: Leave[], now = Date.now()): string {
  const key = poolKey(kind);
  const ym = monthOf(now);
  const first = shortName(name);
  // So sánh với câu đã hiện (đã thay {ten}), không so với mẫu gốc
  const used = new Set(
    leaves
      .filter((l) => l.uid === uid && l.wish && monthOf(l.createdAt) === ym && poolKey(leaveKindOf(l)) === key)
      .map((l) => l.wish as string),
  );
  const pool = POOL[key];
  const fresh = pool.filter((w) => !used.has(w.replaceAll('{ten}', first)));
  const list = fresh.length ? fresh : pool;
  return list[Math.floor(Math.random() * list.length)].replaceAll('{ten}', first);
}

// ---------- Lời chúc đầu ngày ----------

const GREET_KEY = 'nv-greet-hist'; // { [index]: 'YYYY-MM-DD' } ngày gần nhất đã dùng
const GREET_WINDOW = 60;

const dayDiff = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000;

/** Lời chúc đầu ngày: không lặp câu nào trong vòng 60 ngày (theo máy này) */
export function pickGreetingLine(today = vnDate()): string {
  let hist: Record<string, string> = {};
  try {
    hist = JSON.parse(localStorage.getItem(GREET_KEY) || '{}');
  } catch {
    hist = {};
  }
  const last = (i: number) => hist[String(i)] || '';
  const eligible = GREETING_LINES.map((_, i) => i).filter((i) => !last(i) || dayDiff(last(i), today) >= GREET_WINDOW);
  let pick: number;
  if (eligible.length) {
    pick = eligible[Math.floor(Math.random() * eligible.length)];
  } else {
    // Kho quá nhỏ: chọn câu đã lâu không dùng nhất
    pick = GREETING_LINES.map((_, i) => i).sort((a, b) => (last(a) > last(b) ? 1 : -1))[0];
  }
  try {
    hist[String(pick)] = today;
    localStorage.setItem(GREET_KEY, JSON.stringify(hist));
  } catch {
    /* bộ nhớ đầy hoặc bị chặn: vẫn hiện câu chúc */
  }
  return GREETING_LINES[pick];
}

const seenKey = (uid: string) => `nv-greet-day:${uid}`;
/** Đã chào trong ngày hôm nay trên máy này chưa */
export const greetedToday = (uid: string, today = vnDate()) => {
  try {
    return localStorage.getItem(seenKey(uid)) === today;
  } catch {
    return true;
  }
};
export const markGreeted = (uid: string, today = vnDate()) => {
  try {
    localStorage.setItem(seenKey(uid), today);
  } catch {
    /* bỏ qua */
  }
};

// ---------- Thống kê ----------

export interface LeavePersonStat {
  uid: string;
  name: string;
  dept: string;
  days: number;
  byKind: Record<LeaveKind, number>;
}

export interface LeaveDeptStat {
  dept: string;
  days: number;
  people: number;
}

export interface LeaveStats {
  total: number;
  people: number;
  byKind: Record<LeaveKind, number>;
  perPerson: LeavePersonStat[];
  perDept: LeaveDeptStat[];
}

export const NO_DEPT = 'Chưa có bộ phận';

/** Thống kê ngày nghỉ đã duyệt trong một tháng (ym = 'YYYY-MM') */
export function leaveStats(leaves: Leave[], members: UserProfile[], ym: string): LeaveStats {
  const deptOf = (uid: string, fallback: string) => members.find((m) => m.uid === uid)?.department || fallback || NO_DEPT;
  const emptyKinds = (): Record<LeaveKind, number> => ({ phep: 0, busy: 0, energy: 0, other: 0 });
  const people = new Map<string, LeavePersonStat>();
  const byKind = emptyKinds();
  for (const l of leaves) {
    if (l.status !== 'approved' || !l.date.startsWith(ym)) continue;
    const k = leaveKindOf(l);
    byKind[k]++;
    const p = people.get(l.uid) || { uid: l.uid, name: l.userName, dept: deptOf(l.uid, ''), days: 0, byKind: emptyKinds() };
    p.days++;
    p.byKind[k]++;
    people.set(l.uid, p);
  }
  const perPerson = [...people.values()].sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, 'vi'));
  const depts = new Map<string, LeaveDeptStat>();
  for (const p of perPerson) {
    const d = depts.get(p.dept) || { dept: p.dept, days: 0, people: 0 };
    d.days += p.days;
    d.people++;
    depts.set(p.dept, d);
  }
  const perDept = [...depts.values()].sort((a, b) => b.days - a.days || a.dept.localeCompare(b.dept, 'vi'));
  const total = perPerson.reduce((n, p) => n + p.days, 0);
  return { total, people: perPerson.length, byKind, perPerson, perDept };
}

// ---------- Nhắc nghỉ ngơi ----------

export const REST_DAYS = 7;

/**
 * Trong 7 ngày gần nhất chưa nghỉ ngày nào (không tính đơn bị từ chối / đang chờ),
 * và cũng chưa có lịch nghỉ trong 7 ngày tới.
 */
export function needsRest(leaves: Leave[], uid: string, today = vnDate()): boolean {
  const from = addDays(today, -(REST_DAYS - 1));
  const to = addDays(today, REST_DAYS);
  return !leaves.some((l) => l.uid === uid && l.status !== 'rejected' && l.date >= from && l.date <= to);
}

const snoozeKey = (uid: string) => `nv-rest-snooze:${uid}`;
/** Ẩn nhắc nghỉ đến ngày này (theo lịch Việt Nam) */
export const restSnoozedUntil = (uid: string): string => {
  try {
    return localStorage.getItem(snoozeKey(uid)) || '';
  } catch {
    return '';
  }
};
export const snoozeRest = (uid: string, days = 3, today = vnDate()) => {
  try {
    localStorage.setItem(snoozeKey(uid), addDays(today, days));
  } catch {
    /* bỏ qua */
  }
};
