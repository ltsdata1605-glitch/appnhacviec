// Tính trạng thái báo cáo (8NTTT & Thay giá) và thống kê chuyên cần.
import { hmToMinutes, now, vnAt, vnDate, vnMinutesOfDay, daysInRange } from './time';
import type { Area, Leave, Report, ReportKind, Store, UserProfile } from './types';

export const DEFAULT_PRICE_DEADLINE = '09:00';
export const DEFAULT_PRICE_REMINDERS = ['08:00', '08:30'];

export function areaKind(a?: Pick<Area, 'kind'> | null): ReportKind {
  return a?.kind === 'price' ? 'price' : '8nttt';
}

export function reportKindOf(r?: Pick<Report, 'kind' | 'areaId'> | null, areas?: Area[]): ReportKind {
  if (r?.kind === 'price' || r?.kind === '8nttt') return r.kind;
  if (r?.areaId && areas) {
    const a = areas.find((x) => x.id === r.areaId);
    if (a) return areaKind(a);
  }
  return '8nttt';
}

export function areasOfKind(areas: Area[], kind: ReportKind): Area[] {
  return areas.filter((a) => areaKind(a) === kind);
}

export function reportsOfKind(reports: Report[], areas: Area[], kind: ReportKind): Report[] {
  return reports.filter((r) => reportKindOf(r, areas) === kind);
}

export function deadlineOf(store: Pick<Store, 'deadline' | 'priceDeadline'> | null | undefined, kind: ReportKind = '8nttt'): string {
  return kind === 'price' ? store?.priceDeadline || DEFAULT_PRICE_DEADLINE : store?.deadline || '21:00';
}

export function reminderTimesOf(store: Pick<Store, 'reminderTimes' | 'priceReminderTimes'> | null | undefined, kind: ReportKind = '8nttt'): string[] {
  return kind === 'price' ? store?.priceReminderTimes ?? DEFAULT_PRICE_REMINDERS : store?.reminderTimes ?? ['17:00', '20:00'];
}

export function minPhotosOf(store: Pick<Store, 'minPhotos' | 'priceMinPhotos'> | null | undefined, kind: ReportKind = '8nttt'): number {
  return kind === 'price' ? store?.priceMinPhotos || store?.minPhotos || 2 : store?.minPhotos || 2;
}

export function reportMonthId(storeCode: string, ym: string, kind: ReportKind = '8nttt'): string {
  return kind === 'price' ? `${storeCode}_price_${ym}` : `${storeCode}_${ym}`;
}

export function reportMonthMetaId(storeCode: string, kind: ReportKind = '8nttt'): string {
  return kind === 'price' ? `${storeCode}_price_meta` : `${storeCode}_meta`;
}

export const REPORT_META: Record<
  ReportKind,
  {
    name: string;
    reportsTitle: string;
    areasTitle: string;
    link: string;
    areasLink: string;
    icon: 'camera' | 'tag';
    color: string;
    filePrefix: string;
    reportHeader: string;
  }
> = {
  '8nttt': {
    name: '8NTTT',
    reportsTitle: 'Báo cáo 8NTTT',
    areasTitle: 'Khu vực 8NTTT',
    link: 'reports',
    areasLink: 'areas',
    icon: 'camera',
    color: 'red',
    filePrefix: 'danh-gia-8nttt',
    reportHeader: 'ĐÁNH GIÁ BÁO CÁO 8NTTT',
  },
  price: {
    name: 'Thay giá',
    reportsTitle: 'Báo cáo Thay giá',
    areasTitle: 'Khu vực Thay giá',
    link: 'price-reports',
    areasLink: 'price-areas',
    icon: 'tag',
    color: 'teal',
    filePrefix: 'danh-gia-thay-gia',
    reportHeader: 'ĐÁNH GIÁ BÁO CÁO THAY GIÁ',
  },
};

export type DayStatus =
  | 'ontime' // đã nộp đúng giờ
  | 'late' // nộp sau giờ quy định
  | 'pending' // hôm nay, chưa nộp, còn hạn
  | 'overdue' // hôm nay, quá giờ chưa nộp
  | 'missing' // ngày đã qua, không nộp
  | 'leave' // người phụ trách nghỉ, không tính
  | 'none'; // khu vực chưa có người phụ trách / chưa tồn tại

export const STATUS_META: Record<DayStatus, { label: string; color: string }> = {
  ontime: { label: 'Đúng giờ', color: 'green' },
  late: { label: 'Nộp trễ', color: 'orange' },
  pending: { label: 'Chưa báo cáo', color: 'blue' },
  overdue: { label: 'Quá giờ chưa báo cáo', color: 'red' },
  missing: { label: 'Không báo cáo', color: 'red' },
  leave: { label: 'Off Phép', color: 'gray' },
  none: { label: 'Chưa phân công', color: 'gray' },
};

export function reportId(storeCode: string, date: string, areaId: string) {
  return `${storeCode}_${date}_${areaId}`;
}

export function isLate(r: Pick<Report, 'submittedAt' | 'date'>, deadline: string): boolean {
  return r.submittedAt > vnAt(r.date, deadline);
}

export function onLeave(leaves: Leave[], uid: string | null | undefined, date: string): boolean {
  if (!uid) return false;
  return leaves.some((l) => l.uid === uid && l.date === date && l.status === 'approved');
}

/** Danh sách tất cả người phụ trách chính của khu vực (hỗ trợ cả 1 người và nhiều người làm chung) */
export function areaOwners(a?: Pick<Area, 'ownerUid' | 'ownerUids'> | null): string[] {
  if (!a) return [];
  if (a.ownerUids?.length) return [...new Set(a.ownerUids.filter(Boolean))];
  return a.ownerUid ? [a.ownerUid] : [];
}

/** Tất cả người chịu trách nhiệm báo cáo khu vực trong ngày (tính nhiều người phụ trách; 8NTTT nghỉ phép = Off Phép, không cần người thay). */
export function responsibleUidsFor(area: Area, date: string, leaves: Leave[]): string[] {
  if (area.createdDate && date < area.createdDate) return [];
  if (area.ownerSince && date < area.ownerSince) return [];
  const owners = areaOwners(area);
  if (!owners.length) return [];
  const working = owners.filter((uid) => !onLeave(leaves, uid, date));
  if (working.length) return working;
  // 8NTTT: nhân viên báo nghỉ hiển thị "Off Phép", không cần người thay thế và không tính vào báo cáo ngày đó
  if (areaKind(area) === '8nttt') return [];
  // Thay giá: nếu cả nhóm phụ trách đều nghỉ mới xét người làm thay / dự phòng
  const subs = owners
    .map((uid) => leaves.find((l) => l.uid === uid && l.date === date && l.status === 'approved')?.substituteUid)
    .filter((sub): sub is string => !!sub && !owners.includes(sub) && !onLeave(leaves, sub, date));
  if (subs.length) return [...new Set(subs)];
  if (area.backupUid && !owners.includes(area.backupUid) && !onLeave(leaves, area.backupUid, date)) return [area.backupUid];
  return [];
}

/** Người chịu trách nhiệm báo cáo khu vực trong ngày (người đầu tiên nếu có nhiều người phụ trách). */
export function responsibleFor(area: Area, date: string, leaves: Leave[]): string | null {
  return responsibleUidsFor(area, date, leaves)[0] || null;
}

export function dayStatus(area: Area, date: string, report: Report | undefined, store: Store, leaves: Leave[]): DayStatus {
  const deadline = deadlineOf(store, areaKind(area));
  if (report) return isLate(report, deadline) ? 'late' : 'ontime';
  const today = vnDate();
  if (date > today) return 'none';
  const resps = responsibleUidsFor(area, date, leaves);
  if (!resps.length) {
    const owners = areaOwners(area);
    const ownerOff = owners.length > 0 && owners.some((uid) => onLeave(leaves, uid, date));
    return ownerOff ? 'leave' : 'none';
  }
  if (date === today) return vnMinutesOfDay() >= hmToMinutes(deadline) ? 'overdue' : 'pending';
  return 'missing';
}

export function minutesToDeadline(store: Store, kind: ReportKind = '8nttt'): number {
  return hmToMinutes(deadlineOf(store, kind)) - vnMinutesOfDay();
}

export function reportIndex(reports: Report[]): Map<string, Report> {
  const m = new Map<string, Report>();
  reports.forEach((r) => m.set(`${r.date}|${r.areaId}`, r));
  return m;
}

export interface AreaToday {
  area: Area;
  status: DayStatus;
  report?: Report;
  responsible: string | null;
  /** Tất cả người chịu trách nhiệm hôm nay (nhiều người cho Thay giá) */
  responsibles: string[];
}

/** Báo cáo bị chấm Không đạt: người chụp phải chụp lại, chưa tính là xong */
export const isRedo = (x: Pick<AreaToday, 'report'>) => x.report?.review?.result === 'fail';

/** Báo cáo đã được nhân viên chụp lại sau khi bị chấm Không đạt, đang chờ chấm lại */
export const isRetaken = (x: Pick<AreaToday, 'report'>) => !!x.report && !x.report.review && (x.report.attempt || 1) > 1;

/**
 * Các báo cáo người chấm `me` còn phải chấm, cùng loại và cùng ngày với báo cáo vừa mở (không tự chấm bài của mình).
 * Thứ tự: khu vực khác của chính người đó, rồi báo cáo đã chụp lại, rồi theo thứ tự khu vực.
 */
export function reviewQueue(cur: Pick<Report, 'id' | 'uid' | 'date'>, kind: ReportKind, reports: Report[], areas: Area[], me: string | undefined): Report[] {
  const order = new Map(areas.filter((a) => a.active && areaKind(a) === kind).map((a) => [a.id, a.order]));
  const rank = (r: Report) => (r.uid === cur.uid ? 0 : isRetaken({ report: r }) ? 1 : 2);
  return reports
    .filter((r) => r.date === cur.date && order.has(r.areaId) && !r.review && r.uid !== me && r.id !== cur.id)
    .sort((a, b) => rank(a) - rank(b) || order.get(a.areaId)! - order.get(b.areaId)!);
}

/** Khu vực đã xong trong ngày: đã nộp và không bị chấm Không đạt */
export const isDoneToday = (x: Pick<AreaToday, 'report'>) => !!x.report && !isRedo(x);

/** Khu vực người này còn phải làm hôm nay: chưa chụp, hoặc bị chấm Không đạt phải chụp lại */
export function leftFor(x: AreaToday, uid: string): boolean {
  const list = x.responsibles?.length ? x.responsibles : x.responsible ? [x.responsible] : [];
  if (isRedo(x)) return x.report!.uid === uid || list.includes(uid);
  return list.includes(uid) && (x.status === 'pending' || x.status === 'overdue');
}

/** Lý do không đạt để hiện ngắn gọn: ghi chú của người chấm, hoặc số tiêu chí chưa đạt */
export function failReason(r: Report): string {
  const note = r.review?.note?.trim();
  if (note) return note;
  const n = r.review?.failed?.length || 0;
  return n ? `${n} tiêu chí chưa đạt` : 'Chụp lại theo yêu cầu';
}

export function todayBoard(areas: Area[], reports: Report[], store: Store, leaves: Leave[], kind: ReportKind = '8nttt'): AreaToday[] {
  const today = vnDate();
  const idx = reportIndex(reports);
  return areas
    .filter((a) => a.active && areaKind(a) === kind)
    .sort((a, b) => a.order - b.order)
    .map((area) => {
      const report = idx.get(`${today}|${area.id}`);
      const responsibles = responsibleUidsFor(area, today, leaves);
      return { area, report, status: dayStatus(area, today, report, store, leaves), responsible: responsibles[0] || null, responsibles };
    });
}

/**
 * Số lần báo cáo bị chấm Không đạt phải chụp lại. App chỉ cho chụp lại sau khi bị chấm Không đạt,
 * nên mỗi lần gửi lại (attempt > 1) là một lần Không đạt trước đó, cộng lần Không đạt đang chờ chụp lại.
 */
export function failCount(r: Pick<Report, 'attempt' | 'review'>): number {
  return Math.max(0, (r.attempt || 1) - 1) + (r.review?.result === 'fail' ? 1 : 0);
}

/** Các con số cộng dồn được (theo người, theo tháng, theo năm) */
export interface StatCounts {
  required: number; // số lượt (khu vực × ngày) phải báo cáo
  ontime: number;
  late: number;
  missing: number; // số lượt (khu vực × ngày) không báo cáo
  missingDays: number; // số ngày có ít nhất một khu vực không báo cáo
  leave: number;
  failed: number; // số báo cáo đang bị chấm Không đạt
  fails: number; // tổng số lần bị chấm Không đạt phải chụp lại
  unfixed: number; // báo cáo các ngày đã qua bị Không đạt mà không chụp lại
  passed: number; // số báo cáo được chấm Đạt
  unreviewed: number; // số báo cáo chưa được chấm
}

export const COUNT_KEYS: (keyof StatCounts)[] = ['required', 'ontime', 'late', 'missing', 'missingDays', 'leave', 'failed', 'fails', 'unfixed', 'passed', 'unreviewed'];

export const emptyCounts = (): StatCounts => ({ required: 0, ontime: 0, late: 0, missing: 0, missingDays: 0, leave: 0, failed: 0, fails: 0, unfixed: 0, passed: 0, unreviewed: 0 });

export interface PersonStats extends StatCounts {
  uid: string;
  streak: number; // số ngày thiếu liên tiếp gần nhất
  days: Record<string, DayStatus>;
}

/** Thống kê chuyên cần báo cáo theo người trong khoảng ngày. */
export function personStats(
  people: UserProfile[],
  areas: Area[],
  reports: Report[],
  store: Store,
  leaves: Leave[],
  from: string,
  to: string,
  kind: ReportKind = '8nttt',
): PersonStats[] {
  const today = vnDate();
  const end = to > today ? today : to;
  const days = from <= end ? daysInRange(from, end) : [];
  const deadline = deadlineOf(store, kind);
  const kindAreas = areasOfKind(areas, kind);
  const idx = reportIndex(reports);
  const map = new Map<string, PersonStats>();
  const get = (uid: string) => {
    let s = map.get(uid);
    if (!s) {
      s = { uid, ...emptyCounts(), streak: 0, days: {} };
      map.set(uid, s);
    }
    return s;
  };
  people.forEach((p) => get(p.uid));
  const joined = new Map(people.map((p) => [p.uid, vnDate(p.approvedAt || p.createdAt)]));
  const rank: Record<DayStatus, number> = { missing: 6, overdue: 5, late: 4, pending: 3, ontime: 2, leave: 1, none: 0 };

  for (const date of days) {
    for (const area of kindAreas) {
      if (!area.active && !idx.has(`${date}|${area.id}`)) continue;
      const rep = idx.get(`${date}|${area.id}`);
      if (rep) {
        const s = get(rep.uid);
        s.required++;
        if (isLate(rep, deadline)) s.late++;
        else s.ontime++;
        if (rep.review?.result === 'fail') {
          s.failed++;
          if (date < today) s.unfixed++;
        }
        s.fails += failCount(rep);
        if (rep.review?.result === 'pass') s.passed++;
        else if (!rep.review) s.unreviewed++;
        const st: DayStatus = isLate(rep, deadline) ? 'late' : 'ontime';
        if (!s.days[date] || rank[st] > rank[s.days[date]]) s.days[date] = st;
        continue;
      }
      const resps = responsibleUidsFor(area, date, leaves);
      if (resps.length) {
        const st = dayStatus(area, date, undefined, store, leaves);
        for (const resp of resps) {
          if ((joined.get(resp) || '') > date) continue;
          const s = get(resp);
          if (st === 'pending') {
            if (!s.days[date] || rank[st] > rank[s.days[date]]) s.days[date] = st;
            continue;
          }
          s.required++;
          if (st === 'missing' || st === 'overdue') s.missing++;
          if (!s.days[date] || rank[st] > rank[s.days[date]]) s.days[date] = st;
        }
      } else {
        for (const ownerUid of areaOwners(area)) {
          if (!onLeave(leaves, ownerUid, date)) continue;
          const s = get(ownerUid);
          s.leave++;
          if (!s.days[date]) s.days[date] = 'leave';
        }
      }
    }
  }
  // chuỗi ngày thiếu liên tiếp (tính lùi từ ngày gần nhất)
  for (const s of map.values()) {
    s.missingDays = Object.values(s.days).filter((v) => v === 'missing' || v === 'overdue').length;
    let k = 0;
    for (let i = days.length - 1; i >= 0; i--) {
      const st = s.days[days[i]];
      if (st === 'pending' || st === undefined || st === 'leave') {
        if (st === undefined) break;
        continue;
      }
      if (st === 'missing' || st === 'overdue') k++;
      else break;
    }
    s.streak = k;
  }
  return [...map.values()];
}

export function ontimeRate(s: Pick<PersonStats, 'required' | 'ontime'>): number {
  return s.required ? Math.round((s.ontime / s.required) * 100) : 100;
}

/** Số báo cáo đã nộp (đúng giờ + trễ) */
export const submittedOf = (s: Pick<PersonStats, 'ontime' | 'late'>) => s.ontime + s.late;

export interface StatTotals extends StatCounts {
  people: number;
}

export function sumStats(list: StatCounts[]): StatTotals {
  const t: StatTotals = { people: 0, ...emptyCounts() };
  for (const x of list) {
    t.people++;
    for (const k of COUNT_KEYS) t[k] += x[k] || 0;
  }
  return t;
}

/** Tỷ lệ báo cáo được chấm Đạt trên số đã chấm */
export function passRate(s: Pick<StatCounts, 'passed' | 'failed'>): number {
  const n = s.passed + s.failed;
  return n ? Math.round((s.passed / n) * 100) : 100;
}

/** Thống kê cả tháng của một kho, máy chủ tổng hợp sẵn (reportMonths/{kho}_{yyyy-mm}) */
export interface ReportMonth {
  id: string;
  storeCode: string;
  ym: string;
  upTo: string; // ngày cuối đã tính
  final: boolean;
  at: number;
  people: Record<string, StatCounts>;
}

/** Thông tin chung: tháng đầu tiên có báo cáo (reportMonths/{kho}_meta) */
export interface ReportMonthsMeta {
  id: string;
  storeCode: string;
  first: string | null;
  at: number;
}

export function monthPeople(m: Pick<ReportMonth, 'people'>): PersonStats[] {
  return Object.entries(m.people || {}).map(([uid, c]) => ({ ...emptyCounts(), ...c, uid, streak: 0, days: {} }));
}

/** Cộng thống kê nhiều khoảng ngày nối nhau theo người (vd. các tháng trong năm, theo thứ tự thời gian) */
export function mergePersonStats(parts: PersonStats[][]): PersonStats[] {
  const map = new Map<string, PersonStats>();
  for (const list of parts)
    for (const x of list) {
      const s = map.get(x.uid);
      if (!s) {
        map.set(x.uid, { ...x, days: { ...x.days } });
        continue;
      }
      for (const k of COUNT_KEYS) s[k] += x[k] || 0;
      Object.assign(s.days, x.days);
      s.streak = x.streak;
    }
  return [...map.values()];
}

export interface GroupStats extends StatTotals {
  label: string;
  uids: string[];
}

/** Gộp thống kê theo nhóm bộ phận; nhóm nhiều lỗi (không báo cáo, không đạt, trễ) lên trước */
export function groupStats(list: PersonStats[], groupOf: (uid: string) => string): GroupStats[] {
  const m = new Map<string, PersonStats[]>();
  for (const x of list) {
    const g = groupOf(x.uid);
    m.set(g, [...(m.get(g) || []), x]);
  }
  return [...m.entries()]
    .map(([label, xs]) => ({ label, uids: xs.map((x) => x.uid), ...sumStats(xs) }))
    .sort((a, b) => issueScore(b) - issueScore(a) || b.people - a.people || a.label.localeCompare(b.label, 'vi'));
}

/** Mức độ cần chú ý: không báo cáo nặng nhất, rồi không đạt, rồi trễ */
export function issueScore(x: Pick<StatTotals, 'missing' | 'fails' | 'late'>): number {
  return x.missing * 10000 + x.fails * 100 + x.late;
}

/** Nhân viên nhiều lỗi lên trước */
export function byIssues(a: PersonStats, b: PersonStats): number {
  return issueScore(b) - issueScore(a) || b.missingDays - a.missingDays || a.uid.localeCompare(b.uid);
}

export const nowMs = now;
