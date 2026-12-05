// Thống kê báo cáo 8NTTT theo người cho các ngày đã qua — bản trên máy chủ của personStats (src/lib/reports.ts).
// Dùng để tổng hợp sẵn từng tháng (reportMonths) cho mục Thống kê theo năm.
// Không dùng thư viện Firebase để kiểm thử cùng bản của app (tests/print.unit.cjs).

export interface StatArea {
  id: string;
  ownerUid?: string | null;
  ownerSince?: string | null;
  backupUid?: string | null;
  active: boolean;
  createdDate?: string;
}
export interface StatLeave {
  uid: string;
  date: string;
  status: string;
  substituteUid?: string | null;
}
export interface StatReport {
  uid: string;
  date: string;
  areaId: string;
  submittedAt: number;
  attempt?: number;
  review?: { result?: string } | null;
}
export interface StatCounts {
  required: number;
  ontime: number;
  late: number;
  missing: number;
  missingDays: number;
  leave: number;
  failed: number;
  fails: number;
  unfixed: number;
  passed: number;
  unreviewed: number;
}

const VN = 7 * 3600000;
const p2 = (n: number) => String(n).padStart(2, '0');

function vnAt(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0) - VN;
}

function nextDay(date: string): string {
  const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)) + 1));
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
}

function onLeave(leaves: StatLeave[], uid: string | null | undefined, date: string): boolean {
  return !!uid && leaves.some((l) => l.uid === uid && l.date === date && l.status === 'approved');
}

/** Người chịu trách nhiệm báo cáo khu vực trong ngày (có tính người làm thay, người dự phòng khi nghỉ) */
export function responsibleFor(area: StatArea, date: string, leaves: StatLeave[]): string | null {
  if (area.createdDate && date < area.createdDate) return null;
  const owner = area.ownerUid && (!area.ownerSince || date >= area.ownerSince) ? area.ownerUid : null;
  if (!owner) return null;
  if (!onLeave(leaves, owner, date)) return owner;
  // Người làm thay đã chọn khi báo nghỉ, rồi mới tới người dự phòng của khu vực
  const sub = leaves.find((l) => l.uid === owner && l.date === date && l.status === 'approved')?.substituteUid;
  if (sub && sub !== owner && !onLeave(leaves, sub, date)) return sub;
  if (area.backupUid && area.backupUid !== owner && !onLeave(leaves, area.backupUid, date)) return area.backupUid;
  return null;
}

const emptyCounts = (): StatCounts => ({ required: 0, ontime: 0, late: 0, missing: 0, missingDays: 0, leave: 0, failed: 0, fails: 0, unfixed: 0, passed: 0, unreviewed: 0 });

/**
 * Thống kê theo người từ ngày `from` tới `to` (cả hai ngày đều đã qua).
 * people: người đang làm ở kho với ngày bắt đầu tính (ngày được duyệt vào kho).
 */
export function pastCounts(
  people: { uid: string; joined: string }[],
  areas: StatArea[],
  reports: StatReport[],
  leaves: StatLeave[],
  deadline: string,
  from: string,
  to: string,
): Record<string, StatCounts> {
  const idx = new Map<string, StatReport>();
  reports.forEach((r) => idx.set(`${r.date}|${r.areaId}`, r));
  const joined = new Map(people.map((p) => [p.uid, p.joined]));
  const out: Record<string, StatCounts> = {};
  const missDays: Record<string, Set<string>> = {};
  const get = (uid: string) => (out[uid] ||= emptyCounts());
  people.forEach((p) => get(p.uid));
  for (let date = from; date <= to; date = nextDay(date)) {
    for (const area of areas) {
      const rep = idx.get(`${date}|${area.id}`);
      if (!area.active && !rep) continue;
      if (rep) {
        const s = get(rep.uid);
        s.required++;
        if (rep.submittedAt > vnAt(rep.date, deadline)) s.late++;
        else s.ontime++;
        const result = rep.review?.result;
        if (result === 'fail') {
          s.failed++;
          s.unfixed++;
        }
        s.fails += Math.max(0, (rep.attempt || 1) - 1) + (result === 'fail' ? 1 : 0);
        if (result === 'pass') s.passed++;
        else if (!rep.review) s.unreviewed++;
        continue;
      }
      const resp = responsibleFor(area, date, leaves);
      if (resp) {
        if ((joined.get(resp) || '') > date) continue;
        const s = get(resp);
        s.required++;
        s.missing++;
        (missDays[resp] ||= new Set()).add(date);
      } else if (area.ownerUid && onLeave(leaves, area.ownerUid, date)) {
        get(area.ownerUid).leave++;
      }
    }
  }
  for (const [uid, set] of Object.entries(missDays)) out[uid].missingDays = set.size;
  return out;
}
