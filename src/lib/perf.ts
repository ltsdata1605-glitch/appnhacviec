// Thống kê nhân viên: mỗi tính năng một bảng, mỗi nhân viên một dòng, tính trong một kỳ (ngày / tuần / tháng).
//
// Cách làm: với mỗi người, cộng các con số gốc (Nums) của kỳ; cột của bảng đọc từ các con số đó. Dòng tổng của nhóm và của
// cả kho là cộng Nums của mọi người rồi đọc bằng đúng các cột ấy, nên tỷ lệ phần trăm luôn khớp với số lượt.
import { ROLE_LABEL } from './constants';
import { sessionBoard, isInventoryDone } from './inventory';
import { leaveKindOf } from './leaves';
import { catRank, categoryName, type LineCoupon } from './lineBotPmh';
import { fmt } from './money';
import { visibleTo } from './posts';
import { canTake, isExcellent, myQuizState } from './quiz';
import { onLeave, personStats, reportKindOf } from './reports';
import { doneAtOf, isTarget } from './rollcall';
import { fmtTr, pct } from './sales';
import { inGroup } from './tasks';
import { vnDate } from './time';
import type { Plan, ShiftDef, ShiftWeek } from './shifts';
import type { UsageDay } from './usage';
import type { Area, CashCount, InventoryReport, InventorySession, Leave, Post, Quiz, QuizResult, Report, Rollcall, SalesAgg, Store, Task, UserProfile } from './types';

export type Feature = 'tasks' | '8nttt' | 'price' | 'rollcall' | 'inventory' | 'quiz' | 'library' | 'sales' | 'cash' | 'leave' | 'shift' | 'handover' | 'pmh' | 'print' | 'check' | 'qr';

export const FEATURES: { key: Feature; label: string; title: string }[] = [
  { key: 'tasks', label: 'Công việc', title: 'CÔNG VIỆC' },
  { key: '8nttt', label: '8NTTT', title: 'BÁO CÁO 8NTTT' },
  { key: 'price', label: 'Thay giá', title: 'BÁO CÁO THAY GIÁ' },
  { key: 'rollcall', label: 'Điểm danh', title: 'ĐIỂM DANH' },
  { key: 'inventory', label: 'Kiểm kê', title: 'KIỂM KÊ' },
  { key: 'quiz', label: 'Test CTKM', title: 'TEST CTKM' },
  { key: 'library', label: 'Thư viện', title: 'ĐỌC THƯ VIỆN' },
  { key: 'sales', label: 'Khai thác', title: 'KHAI THÁC' },
  { key: 'cash', label: 'Kiểm quỹ', title: 'KIỂM QUỸ' },
  { key: 'handover', label: 'Bàn giao ca', title: 'BÀN GIAO CA' },
  { key: 'pmh', label: 'Mã PMH', title: 'NHẬN MÃ PMH' },
  { key: 'print', label: 'In phiếu', title: 'IN PHIẾU' },
  { key: 'check', label: 'Kiểm hàng', title: 'KIỂM HÀNG' },
  { key: 'qr', label: 'Quét QR', title: 'TẠO, QUÉT MÃ QR' },
  { key: 'shift', label: 'Phân ca', title: 'PHÂN CA' },
  { key: 'leave', label: 'Nghỉ phép', title: 'NGHỈ PHÉP' },
];
export const featureOf = (k: Feature) => FEATURES.find((f) => f.key === k) || FEATURES[0];

/** Con số gốc, cộng dồn được. Mục "phải làm" luôn có: ok (đúng hạn / đạt), late (trễ), miss (không làm), open (chưa tới hạn) */
export type Nums = Record<string, number>;

export interface PerfCol {
  key: string;
  label: string;
  /** null: không có số liệu, hiện "–" */
  get: (n: Nums) => number | null;
  /** rate: xanh / cam / đỏ theo %; warn, bad: có là tô cam / đỏ */
  tone?: 'rate' | 'warn' | 'bad';
  fmt?: 'pct' | 'tr' | 'vnd';
}

export interface PerfRow {
  id: string;
  name: string;
  /** Dòng nhỏ dưới tên (hãng của PG) */
  sub?: string;
  group: string;
  nums: Nums;
}

export interface PerfData {
  now: number;
  store: Store;
  areas: Area[];
  leaves: Leave[];
  reports: Report[];
  tasks: Task[];
  rollcalls: Rollcall[];
  sessions: InventorySession[];
  invReports: InventoryReport[];
  quizzes: Quiz[];
  quizResults: QuizResult[];
  posts: Post[];
  cash: CashCount[];
  sales: SalesAgg[];
  weeks: ShiftWeek[];
  shifts: ShiftDef[];
  coupons: LineCoupon[];
  /** Mã PMH này của nhân viên nào */
  couponUid: (c: LineCoupon) => string | undefined;
  usage: UsageDay[];
}

const DAY = 86400000;
const add = (n: Nums, k: string, v = 1) => {
  n[k] = (n[k] || 0) + v;
};
export function sumNums(list: Nums[]): Nums {
  const out: Nums = {};
  for (const n of list) for (const k in n) out[k] = (out[k] || 0) + n[k];
  return out;
}

const dueOf = (n: Nums) => (n.ok || 0) + (n.late || 0) + (n.miss || 0);
const rateOf = (n: Nums): number | null => (dueOf(n) ? pct(n.ok || 0, dueOf(n)) : null);
/** Số của một cột: người không có gì trong mục này thì hiện "–" thay cho 0 */
const num = (k: string) => (n: Nums) => (Object.keys(n).length ? n[k] || 0 : null);

/** Người vào kho sau ngày này thì việc của ngày này không tính cho người đó */
const joined = (p: UserProfile) => vnDate(p.approvedAt || p.createdAt);

type Out = Map<string, Nums>;
interface Ctx {
  d: PerfData;
  people: UserProfile[];
  from: string;
  to: string;
  inRange: (date: string) => boolean;
  get: (uid: string) => Nums;
  has: (uid?: string | null) => boolean;
}

// ---------------- Cách tính của từng tính năng ----------------

/** Lúc người này xong việc (null nếu chưa xong). Giao đích danh thì tính cho người được giao. */
function taskDoneAt(t: Task, uid: string): number | null {
  if (t.scope !== 'personal' && t.completionMode === 'each') return t.completions?.[uid] || null;
  if (t.status !== 'done' && t.status !== 'pending_review') return null;
  return (t.scope === 'personal' ? t.assigneeUid : t.completedBy) === uid ? t.completedAt || t.updatedAt || null : null;
}

function tasks(c: Ctx) {
  const { now } = c.d;
  for (const t of c.d.tasks) {
    if (t.showAt && t.showAt > now) continue; // hẹn giờ, người nhận chưa thấy
    for (const p of c.people) {
      const at = taskDoneAt(t, p.uid);
      // Việc giao chung ai làm cũng được: chỉ tính cho người đã làm xong
      const mine = t.scope === 'personal' ? t.assigneeUid === p.uid : t.completionMode === 'each' ? inGroup(t, p) : false;
      if (!at && !mine) continue;
      const date = vnDate(at || t.dueAt || t.createdAt);
      if (!c.inRange(date)) continue;
      if (at) {
        add(c.get(p.uid), t.dueAt && at > t.dueAt ? 'late' : 'ok');
      } else {
        if (joined(p) > date) continue;
        // Quản lý đóng việc khi người này chưa xác nhận: đã qua hạn thì tính là không làm, chưa tới hạn thì bỏ qua
        const end = t.status === 'done' ? t.completedAt || t.updatedAt || now : now;
        if (t.dueAt && t.dueAt < end) add(c.get(p.uid), 'miss');
        else if (t.status !== 'done') add(c.get(p.uid), 'open');
      }
    }
    const who = t.scope === 'personal' ? t.assigneeUid : t.completedBy;
    if (c.has(who)) for (const a of t.activity || []) if (a.type === 'returned' && c.inRange(vnDate(a.at))) add(c.get(who!), 'returned');
  }
}

function reports(c: Ctx, kind: '8nttt' | 'price') {
  const list = c.d.reports.filter((r) => reportKindOf(r, c.d.areas) === kind);
  for (const s of personStats(c.people, c.d.areas, list, c.d.store, c.d.leaves, c.from, c.to, kind)) {
    if (!c.has(s.uid) || (!s.required && !s.leave)) continue;
    const n = c.get(s.uid);
    add(n, 'ok', s.ontime);
    add(n, 'late', s.late);
    add(n, 'miss', s.missing);
    add(n, 'passed', s.passed);
    add(n, 'fails', s.fails);
    add(n, 'leave', s.leave);
  }
}

function rollcalls(c: Ctx) {
  for (const rc of c.d.rollcalls) {
    if (rc.showAt && rc.showAt > c.d.now) continue;
    const date = vnDate(rc.dueAt || rc.createdAt);
    if (!c.inRange(date)) continue;
    for (const p of c.people) {
      const at = doneAtOf(rc, p.uid);
      if (!isTarget(rc, p) || (!at && joined(p) > date)) continue;
      const n = c.get(p.uid);
      if (onLeave(c.d.leaves, p.uid, date)) add(n, 'leave');
      else if (at) add(n, rc.dueAt && at > rc.dueAt ? 'late' : 'ok');
      else add(n, rc.closed || (rc.dueAt && rc.dueAt < c.d.now) ? 'miss' : 'open');
    }
  }
}

function inventory(c: Ctx) {
  for (const s of c.d.sessions) {
    if (s.showAt && s.showAt > c.d.now) continue;
    if (!c.inRange(vnDate(s.dueAt || s.createdAt))) continue;
    for (const { area, report: r } of sessionBoard(s, c.d.invReports)) {
      const owners = area.ownerUids.length ? area.ownerUids : r ? [r.uid] : [];
      for (const uid of owners) {
        if (!c.has(uid)) continue;
        const n = c.get(uid);
        if (isInventoryDone(r)) add(n, s.dueAt && r!.submittedAt > s.dueAt ? 'late' : 'ok');
        else add(n, s.status === 'closed' || (s.dueAt && s.dueAt < c.d.now) ? 'miss' : 'open');
        if (r?.review?.result === 'fail' || r?.previousReview?.result === 'fail') add(n, 'fails');
      }
      // Số dư, thiếu ghi cho người gửi báo cáo (khu vực nhiều người phụ trách không bị cộng nhiều lần)
      const by = r && (c.has(r.uid) ? r.uid : owners.find((u) => c.has(u)));
      if (r && by) {
        add(c.get(by), 'surplus', r.surplus || 0);
        add(c.get(by), 'shortage', r.shortage || 0);
      }
    }
  }
}

/** Ngày của một bài test: hạn nộp, không có hạn thì ngày mở */
export const quizDate = (q: Quiz) => vnDate(q.dueAt || q.openAt || q.publishedAt || q.createdAt);

function quizzes(c: Ctx) {
  const results = new Map(c.d.quizResults.map((r) => [`${r.quizId}|${r.uid}`, r]));
  for (const q of c.d.quizzes) {
    if (q.status === 'draft' || !c.inRange(quizDate(q))) continue;
    for (const uid of q.assignees) {
      if (!c.has(uid)) continue;
      const r = results.get(`${q.id}|${uid}`);
      const st = myQuizState(q, r, c.d.now);
      if (st === 'upcoming') continue;
      const n = c.get(uid);
      // Làm chưa đạt nhưng còn hạn và còn lượt làm lại thì chưa chốt là không đạt
      const redo = st === 'failed' && !!q.dueAt && canTake(q, r, c.d.now);
      add(n, st === 'passed' ? 'ok' : redo ? 'open' : st === 'failed' ? 'late' : st === 'missed' ? 'miss' : 'open');
      if (st === 'passed' || st === 'failed') {
        add(n, 'done');
        add(n, 'score', r?.bestPct || 0);
        if (isExcellent(r?.bestPct)) add(n, 'top');
      }
    }
  }
}

function library(c: Ctx) {
  for (const b of c.d.posts) {
    if (!b.requireAck || (b.showAt && b.showAt > c.d.now)) continue;
    const date = vnDate(b.createdAt);
    if (!c.inRange(date)) continue;
    for (const p of c.people) {
      if (p.uid === b.createdBy || !visibleTo(b, p, false)) continue;
      const read = (b.acks?.[p.uid]?.v || 0) >= b.version;
      if (!read && joined(p) > date) continue;
      // Bài mới gửi chưa quá 24 giờ thì chưa tính là không đọc
      add(c.get(p.uid), read ? 'ok' : c.d.now - Math.max(b.createdAt, b.updatedAt || 0) < DAY ? 'open' : 'miss');
    }
  }
}

function sales(c: Ctx) {
  for (const r of c.d.sales) {
    if (!r.orders || !r.date || !c.inRange(r.date) || !c.has(r.uid)) continue;
    const n = c.get(r.uid!);
    add(n, 'orders', r.orders);
    add(n, 'rev100', r.rev100 || 0);
    add(n, 'slow100', r.slow100 || 0);
    add(n, 'qty', r.qty || 0);
    add(n, 'main', r.attach?.main || 0);
    add(n, 'acc', r.attach?.accessory || 0);
    add(n, 'ins', r.attach?.insurance || 0);
  }
}

function cash(c: Ctx) {
  for (const x of c.d.cash) {
    if (!c.inRange(x.date) || !c.has(x.createdBy)) continue;
    const n = c.get(x.createdBy);
    add(n, 'count');
    if (x.diff === null || x.diff === undefined) continue;
    add(n, 'checked');
    if (x.diff === 0) add(n, 'match');
    else if (x.diff < 0) {
      add(n, 'shortN');
      add(n, 'short', -x.diff);
    } else {
      add(n, 'overN');
      add(n, 'over', x.diff);
    }
  }
}

function leaves(c: Ctx) {
  for (const l of c.d.leaves) {
    if (!c.inRange(l.date) || !c.has(l.uid)) continue;
    const n = c.get(l.uid);
    if (l.status === 'approved') {
      add(n, 'days');
      add(n, leaveKindOf(l));
    } else add(n, l.status);
  }
}

const minutesOf = (s: ShiftDef) => {
  const m = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
  if (s.off || !s.start || !s.end) return 0;
  const v = m(s.end) - m(s.start);
  return v > 0 ? v : v + 24 * 60;
};

function shifts(c: Ctx) {
  const defs = new Map(c.d.shifts.map((s) => [s.key, s]));
  for (const w of c.d.weeks) {
    if (w.status !== 'published') continue;
    for (const [uid, days] of Object.entries((w.plan || {}) as Plan)) {
      if (!c.has(uid)) continue;
      for (const [date, key] of Object.entries(days || {})) {
        const def = defs.get(key);
        if (!def || !c.inRange(date)) continue;
        const n = c.get(uid);
        add(n, `s:${key}`);
        if (!def.off) {
          add(n, 'work');
          add(n, 'minutes', minutesOf(def));
        }
      }
    }
  }
}

function handovers(c: Ctx) {
  const seen = new Set<string>();
  for (const t of c.d.tasks) {
    if (t.kind !== 'handover') continue;
    const h = t.handover;
    if (h && c.has(h.fromUid) && c.inRange(vnDate(h.at))) {
      const n = c.get(h.fromUid);
      if (!seen.has(h.id)) add(n, 'times');
      seen.add(h.id);
      add(n, 'items');
      add(n, t.status === 'done' || t.status === 'pending_review' ? 'finished' : 'left');
    }
    for (const p of c.people) {
      const at = taskDoneAt(t, p.uid);
      if (at && c.inRange(vnDate(at))) add(c.get(p.uid), 'took');
    }
  }
}

function pmh(c: Ctx) {
  for (const x of c.d.coupons) {
    if (x.status !== 'USED' || !x.usedAt || !c.inRange(vnDate(x.usedAt))) continue;
    const uid = c.d.couponUid(x);
    if (!c.has(uid)) continue;
    add(c.get(uid!), 'codes');
    add(c.get(uid!), `c:${categoryName(x)}`);
  }
}

/** Số lần dùng: mỗi tính năng chỉ lấy các ô đếm của mình (print_…, check_…, qr_…) */
function usage(c: Ctx, of: 'print' | 'check' | 'qr') {
  for (const x of c.d.usage) {
    if (!c.inRange(x.date) || !c.has(x.uid)) continue;
    for (const [k, v] of Object.entries(x)) {
      if (typeof v !== 'number' || !v || !k.startsWith(`${of}_`)) continue;
      add(c.get(x.uid), k, v);
      if (of === 'print') add(c.get(x.uid), 'print', v);
    }
  }
}

const RUN: Record<Feature, (c: Ctx) => void> = {
  tasks,
  '8nttt': (c) => reports(c, '8nttt'),
  price: (c) => reports(c, 'price'),
  rollcall: rollcalls,
  inventory,
  quiz: quizzes,
  library,
  sales,
  cash,
  handover: handovers,
  pmh,
  print: (c) => usage(c, 'print'),
  check: (c) => usage(c, 'check'),
  qr: (c) => usage(c, 'qr'),
  shift: shifts,
  leave: leaves,
};

/** Con số gốc của từng người trong khoảng ngày. Người không có gì trong mục này thì không có trong kết quả. */
export function collect(feature: Feature, d: PerfData, people: UserProfile[], from: string, to: string): Out {
  const out: Out = new Map();
  const uids = new Set(people.map((p) => p.uid));
  const get = (uid: string) => {
    let n = out.get(uid);
    if (!n) out.set(uid, (n = {}));
    return n;
  };
  RUN[feature]({ d, people, from, to, inRange: (x) => x >= from && x <= to, get, has: (u) => !!u && uids.has(u) });
  return out;
}

// ---------------- Từng lượt của một người ----------------

/** Mục có danh sách từng lượt để mở xem */
export const ITEM_FEATURES = ['tasks', 'rollcall', 'inventory', 'quiz', 'library'] as const;
export type ItemState = 'miss' | 'late' | 'open' | 'ok' | 'leave';
export interface PerfItem {
  id: string;
  title: string;
  dueAt: number | null;
  createdAt: number;
  state: ItemState;
  /** Điểm cao nhất (bài test) */
  score?: number;
}
const STATES: ItemState[] = ['miss', 'late', 'open', 'ok', 'leave'];

/** Từng lượt trong kỳ, tính bằng đúng cách tính của bảng nên luôn khớp với số trong bảng. Lượt không làm lên đầu. */
export function perfItems(feature: Feature, d: PerfData, person: UserProfile, from: string, to: string): PerfItem[] {
  const out: PerfItem[] = [];
  const take = (x: { id: string; title: string; dueAt?: number | null; createdAt: number }, one: Partial<PerfData>) => {
    const n = collect(feature, { ...d, ...one }, [person], from, to).get(person.uid);
    const state = n && STATES.find((k) => n[k]);
    if (state) out.push({ id: x.id, title: x.title, dueAt: x.dueAt || null, createdAt: x.createdAt, state, score: feature === 'quiz' && n.done ? n.score || 0 : undefined });
  };
  if (feature === 'tasks') for (const x of d.tasks) take(x, { tasks: [x] });
  if (feature === 'rollcall') for (const x of d.rollcalls) take(x, { rollcalls: [x] });
  if (feature === 'inventory') for (const x of d.sessions) take(x, { sessions: [x] });
  if (feature === 'quiz') for (const x of d.quizzes) take(x, { quizzes: [x], quizResults: d.quizResults.filter((r) => r.quizId === x.id) });
  if (feature === 'library') for (const x of d.posts) take(x, { posts: [x] });
  return out.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || (b.dueAt || b.createdAt) - (a.dueAt || a.createdAt));
}

// ---------------- Cột của từng bảng ----------------

const RATE = (label: string): PerfCol => ({ key: 'rate', label, get: rateOf, tone: 'rate', fmt: 'pct' });
/** Tỉ lệ không thực hiện: số lượt không làm trên số lượt đã có kết quả (chưa tới hạn thì chưa tính) */
export const missRateOf = (n: Nums): number | null => (dueOf(n) ? pct(n.miss || 0, dueOf(n)) : null);
const MISS = (label = '% không làm'): PerfCol => ({ key: 'missRate', label, get: missRateOf, tone: 'bad', fmt: 'pct' });
const DUE = (label: string): PerfCol => ({ key: 'due', label, get: (n) => (Object.keys(n).length ? dueOf(n) + (n.open || 0) : null) });
const c = (key: string, label: string, tone?: PerfCol['tone']): PerfCol => ({ key, label, get: num(key), tone });

export function columnsOf(feature: Feature, d: Pick<PerfData, 'shifts' | 'coupons'>, rows: Nums[] = []): PerfCol[] {
  switch (feature) {
    case 'tasks':
      return [RATE('Đúng hạn'), MISS(), DUE('Việc'), c('ok', 'Xong đúng hạn'), c('late', 'Xong trễ', 'warn'), c('miss', 'Quá hạn chưa xong', 'bad'), c('open', 'Đang làm'), c('returned', 'Bị trả lại', 'warn')];
    case '8nttt':
    case 'price':
      return [RATE('Đúng giờ'), MISS('% không nộp'), DUE('Phải nộp'), c('ok', 'Nộp đúng giờ'), c('late', 'Nộp trễ', 'warn'), c('miss', 'Không báo cáo', 'bad'), c('passed', 'Chấm Đạt'), c('fails', 'Không đạt', 'bad'), c('leave', 'Off')];
    case 'rollcall':
      return [RATE('Đúng hạn'), MISS(), DUE('Phải làm'), c('ok', 'Xong đúng hạn'), c('late', 'Xong trễ', 'warn'), c('miss', 'Không làm', 'bad'), c('open', 'Chưa tới hạn'), c('leave', 'Off')];
    case 'inventory':
      return [RATE('Đúng hạn'), MISS(), DUE('Khu vực'), c('ok', 'Xong đúng hạn'), c('late', 'Xong trễ', 'warn'), c('miss', 'Chưa xong', 'bad'), c('open', 'Đang làm'), c('fails', 'Phải làm lại', 'warn'), c('surplus', 'SP dư', 'warn'), c('shortage', 'SP thiếu', 'bad')];
    case 'quiz':
      return [
        RATE('Đạt'),
        MISS(),
        DUE('Bài được giao'),
        c('ok', 'Đạt'),
        c('late', 'Chưa đạt', 'warn'),
        c('miss', 'Không làm', 'bad'),
        c('open', 'Chưa tới hạn'),
        { key: 'avg', label: 'Điểm TB', get: (n) => (n.done ? Math.round((n.score || 0) / n.done) : null), fmt: 'pct' },
        c('top', 'Xuất sắc'),
      ];
    case 'library':
      return [RATE('Đã đọc'), MISS('% chưa đọc'), DUE('Bài phải đọc'), c('ok', 'Đã đọc'), c('miss', 'Chưa đọc', 'bad'), c('open', 'Mới gửi, chưa đọc')];
    case 'sales':
      return [
        { key: 'rev', label: 'Doanh thu (Tr)', get: (n) => (n.orders ? (n.rev100 || 0) / 100 : null), fmt: 'tr' },
        { key: 'orders', label: 'Đơn', get: (n) => n.orders || null },
        { key: 'avg', label: 'TB mỗi đơn', get: (n) => (n.orders ? (n.rev100 || 0) / 100 / n.orders : null), fmt: 'tr' },
        { key: 'qty', label: 'Món', get: (n) => (n.orders ? n.qty || 0 : null) },
        { key: 'slow', label: 'Trả chậm', get: (n) => (n.orders ? pct(n.slow100 || 0, n.rev100 || 0) : null), fmt: 'pct' },
        { key: 'acc', label: 'Kèm phụ kiện', get: (n) => (n.main ? pct(n.acc || 0, n.main) : null), fmt: 'pct' },
        { key: 'ins', label: 'Kèm bảo hiểm', get: (n) => (n.main ? pct(n.ins || 0, n.main) : null), fmt: 'pct' },
      ];
    case 'cash':
      return [
        { key: 'rate', label: 'Khớp', get: (n) => (n.checked ? pct(n.match || 0, n.checked) : null), tone: 'rate', fmt: 'pct' },
        c('count', 'Lần kiểm'),
        c('match', 'Lần khớp'),
        c('shortN', 'Lần thiếu', 'bad'),
        { ...c('short', 'Tiền thiếu', 'bad'), fmt: 'vnd' },
        c('overN', 'Lần thừa', 'warn'),
        { ...c('over', 'Tiền thừa', 'warn'), fmt: 'vnd' },
      ];
    case 'leave':
      return [c('days', 'Ngày nghỉ'), c('phep', 'Phép tuần'), c('busy', 'Bận việc'), c('energy', 'Nạp năng lượng'), c('other', 'Lý do khác'), c('pending', 'Chờ duyệt', 'warn'), c('rejected', 'Không duyệt')];
    case 'shift':
      return [
        c('work', 'Buổi làm'),
        { key: 'hours', label: 'Số giờ', get: (n) => (Object.keys(n).length ? Math.round((n.minutes || 0) / 6) / 10 : null) },
        ...d.shifts.map((s) => c(`s:${s.key}`, s.name.replace(/\s*\(.*\)$/, ''))),
      ];
    case 'handover':
      return [c('times', 'Lần bàn giao'), c('items', 'Việc bàn giao'), c('finished', 'Đã được làm xong'), c('left', 'Còn tồn', 'warn'), c('took', 'Nhận và làm xong')];
    case 'pmh': {
      const cats = [...new Set(rows.flatMap((n) => Object.keys(n).filter((k) => k.startsWith('c:'))))].map((k) => k.slice(2)).sort((a, b) => catRank(a) - catRank(b));
      return [c('codes', 'Mã đã nhận'), ...cats.map((x) => c(`c:${x}`, x))];
    }
    case 'print':
      return [
        c('print', 'Phiếu đã in'),
        c('print_accountSlip', 'Phiếu tài khoản'),
        c('print_contact', 'Phiếu liên hệ'),
        c('print_installment', 'Phiếu trả góp'),
        c('print_cashCount', 'Phiếu kiểm quỹ'),
        c('print_salesReport', 'Phiếu khai thác'),
      ];
    case 'check':
      return [c('check_qty', 'Hàng đã kiểm'), c('check_sessions', 'Lần kiểm hàng')];
    case 'qr':
      return [c('qr_scan', 'Mã đã quét'), c('qr_gen', 'Mã đã tạo')];
  }
}

/** Ghi chú cách tính, hiện dưới bảng và ở cuối ảnh */
export const FEATURE_NOTE: Record<Feature, string> = {
  tasks: 'Tính việc giao đích danh và việc cả nhóm phải từng người xác nhận. Việc giao chung chỉ tính cho người đã làm xong.',
  '8nttt': 'Lượt chưa tới giờ nộp chưa tính. Ngày nghỉ đã duyệt không tính.',
  price: 'Lượt chưa tới giờ nộp chưa tính. Ngày nghỉ đã duyệt không tính.',
  rollcall: 'Xếp theo ngày hạn của điểm danh. Người nghỉ đã duyệt không tính.',
  inventory: 'Xếp theo ngày hạn của đợt kiểm kê. Khu vực nhiều người phụ trách tính cho từng người.',
  quiz: 'Xếp theo hạn nộp của bài test. Lấy điểm cao nhất của mỗi bài.',
  library: 'Tính các bài yêu cầu xác nhận đã đọc, xếp theo ngày đăng.',
  sales: 'Tính từ các báo cáo khai thác đã gửi. Kèm phụ kiện, bảo hiểm tính trên số đơn có sản phẩm chính.',
  cash: 'Tỷ lệ khớp tính trên các lần có nhập số tiền Đang giữ.',
  leave: 'Ngày nghỉ là số ngày đã được duyệt.',
  shift: 'Chỉ tính lịch đã công bố.',
  handover: 'Còn tồn: việc bàn giao chưa ai làm xong.',
  pmh: 'Tính mã nhân viên đã bấm Nhận mã trên LINE.',
  print: 'Đếm phiếu in xong, không lưu nội dung phiếu. Bắt đầu đếm từ khi có bản cập nhật này.',
  check: 'Đếm khi kết thúc phiên kiểm hàng. Bắt đầu đếm từ khi có bản cập nhật này.',
  qr: 'Chỉ đếm số lượng, không lưu nội dung mã. Bắt đầu đếm từ khi có bản cập nhật này.',
};

// ---------------- Dòng của bảng ----------------

/** Nhóm trong bảng: mọi PG chung một nhóm, tên hãng hiện dưới tên */
export const perfGroup = (p: Pick<UserProfile, 'role'>) => (p.role === 'pg' ? 'PG' : ROLE_LABEL[p.role]);
const GROUP_RANK = [ROLE_LABEL.manager, ROLE_LABEL.staff, 'PG'];

export function perfRows(feature: Feature, d: PerfData, people: UserProfile[], from: string, to: string): PerfRow[] {
  const nums = collect(feature, d, people, from, to);
  return people.map((p) => ({ id: p.uid, name: p.fullName, sub: p.role === 'pg' ? p.brand || undefined : undefined, group: perfGroup(p), nums: nums.get(p.uid) || {} }));
}

export interface PerfSort {
  key: string;
  dir: 1 | -1;
}

export function sortRows(rows: PerfRow[], cols: PerfCol[], sort: PerfSort): PerfRow[] {
  const col = cols.find((x) => x.key === sort.key) || cols[0];
  const val = new Map(rows.map((r) => [r, col.get(r.nums)]));
  return [...rows].sort((a, b) => {
    const x = val.get(a) ?? null;
    const y = val.get(b) ?? null;
    // Người không có số liệu luôn nằm cuối
    if (x === null || y === null) return x === y ? a.name.localeCompare(b.name, 'vi') : x === null ? 1 : -1;
    return (x - y) * sort.dir || a.name.localeCompare(b.name, 'vi');
  });
}

export interface PerfGroup {
  label: string;
  rows: PerfRow[];
  total: Nums;
}

/** Chia theo nhóm; nhóm không ai có số liệu ở mục này thì bỏ (ví dụ PG không dùng Kiểm quỹ) */
export function groupRows(rows: PerfRow[]): PerfGroup[] {
  const labels = [...new Set(rows.map((r) => r.group))].sort((a, b) => GROUP_RANK.indexOf(a) - GROUP_RANK.indexOf(b));
  return labels
    .map((label) => {
      const list = rows.filter((r) => r.group === label);
      return { label, rows: list, total: sumNums(list.map((r) => r.nums)) };
    })
    .filter((g) => Object.keys(g.total).length > 0);
}

export function cellText(col: PerfCol, v: number | null): string {
  if (v === null) return '–';
  if (col.fmt === 'pct') return `${v}%`;
  if (col.fmt === 'tr') return fmtTr(v);
  if (col.fmt === 'vnd') return v ? fmt(v) : '0';
  return v.toLocaleString('vi-VN');
}

/** Sắc độ của một ô: dùng chung cho màn hình và ảnh xuất ra */
export function cellTone(col: PerfCol, v: number | null): 'none' | 'zero' | 'good' | 'warn' | 'bad' | 'plain' {
  if (v === null) return 'none';
  if (col.tone === 'rate') return v >= 90 ? 'good' : v >= 70 ? 'warn' : 'bad';
  if (!v) return 'zero';
  return col.tone || 'plain';
}
