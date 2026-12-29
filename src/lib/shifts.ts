// Phân ca tuần: quản lý xếp ca cho cả kho theo tuần (Thứ Hai → Chủ Nhật), công bố cho nhân viên; nhân viên xin đổi ca.
//  shiftConfigs/{kho}           danh sách ca của kho (tên, giờ, màu)
//  shiftWeeks/{kho}_{Thứ Hai}   lịch tuần: plan[uid][ngày] = mã ca; nháp (chỉ quản lý thấy) → đã công bố
//  shiftSwaps/{id}              xin đổi ca (chờ duyệt → duyệt / từ chối); duyệt thì lịch tự cập nhật
import { api, type BatchOp } from './backend';
import { addDays, now, weekRange } from './time';
import { notifyOps, type Actor } from './actions';

export interface ShiftDef {
  key: string;
  name: string;
  start: string; // 'HH:MM' ('' khi là ngày nghỉ)
  end: string;
  color: string;
  off?: boolean;
}
export const DEFAULT_SHIFTS: ShiftDef[] = [
  { key: 'S', name: 'Ca sáng', start: '07:30', end: '15:00', color: '#0A84FF' },
  { key: 'C', name: 'Ca chiều', start: '14:30', end: '22:00', color: '#FF9F0A' },
  { key: 'HC', name: 'Hành chính', start: '08:00', end: '17:00', color: '#30A46C' },
  { key: 'OFF', name: 'Nghỉ (OFF)', start: '', end: '', color: '#8E8E93', off: true },
];
export const SHIFT_COLORS = ['#0A84FF', '#FF9F0A', '#30A46C', '#BF5AF2', '#FF375F', '#64D2FF', '#AC8E68', '#8E8E93'];

export type Plan = Record<string, Record<string, string>>;
export interface ShiftWeek {
  id: string;
  storeCode: string;
  weekStart: string;
  status: 'draft' | 'published';
  plan: Plan;
  updatedAt: number;
  updatedBy: string;
  updatedByName: string;
  publishedAt?: number | null;
}
export interface ShiftSwap {
  id: string;
  storeCode: string;
  uid: string;
  userName: string;
  date: string;
  weekStart: string;
  fromKey: string;
  toKey: string;
  withUid: string | null;
  withName: string | null;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: number;
  decidedBy?: string;
  decidedByName?: string;
  decidedAt?: number;
}

export const weekStartOf = (date: string) => weekRange(date).from;
export const weekId = (storeCode: string, weekStart: string) => `${storeCode}_${weekStart}`;
export const weekDays = (weekStart: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
export const shiftsOf = (cfg: { shifts?: ShiftDef[] } | null | undefined) => (cfg?.shifts?.length ? cfg.shifts : DEFAULT_SHIFTS);
export const shiftTime = (s: ShiftDef | undefined) => (!s ? '' : s.off ? 'Nghỉ' : `${s.start}–${s.end}`);
export const shiftLabel = (s: ShiftDef | undefined) => (!s ? 'Chưa xếp ca' : s.off ? s.name : `${s.name} ${shiftTime(s)}`);

/** Số người theo từng ca trong mỗi ngày (bỏ qua người đã nghỉ phép được duyệt) */
export function coverage(plan: Plan, days: string[], uids: string[], onLeave: (uid: string, date: string) => boolean): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const d of days) {
    const c: Record<string, number> = {};
    for (const u of uids) {
      const k = plan[u]?.[d];
      if (!k || onLeave(u, d)) continue;
      c[k] = (c[k] || 0) + 1;
    }
    out[d] = c;
  }
  return out;
}

/** Chép lịch tuần trước sang tuần này (đúng thứ), chỉ người còn trong kho */
export function copyPlan(prev: Plan, prevStart: string, nextStart: string, uids: string[]): Plan {
  const out: Plan = {};
  const prevDays = weekDays(prevStart);
  const nextDays = weekDays(nextStart);
  for (const u of uids) {
    const row = prev[u];
    if (!row) continue;
    const r: Record<string, string> = {};
    prevDays.forEach((d, i) => {
      if (row[d]) r[nextDays[i]] = row[d];
    });
    if (Object.keys(r).length) out[u] = r;
  }
  return out;
}

/** Bỏ ô trống, chỉ giữ ngày trong tuần và mã ca hợp lệ */
export function cleanPlan(plan: Plan, weekStart: string, keys: string[]): Plan {
  const days = new Set(weekDays(weekStart));
  const ok = new Set(keys);
  const out: Plan = {};
  for (const [u, row] of Object.entries(plan)) {
    const r = Object.fromEntries(Object.entries(row || {}).filter(([d, k]) => days.has(d) && ok.has(k)));
    if (Object.keys(r).length) out[u] = r;
  }
  return out;
}

export async function saveWeek(storeCode: string, weekStart: string, plan: Plan, keys: string[], by: Actor, publish: boolean, prev: ShiftWeek | null, notifyUids: string[]) {
  const t = now();
  const status = publish ? 'published' : prev?.status || 'draft';
  const data = {
    storeCode,
    weekStart,
    status,
    plan: cleanPlan(plan, weekStart, keys),
    updatedAt: t,
    updatedBy: by.uid,
    updatedByName: by.name,
    publishedAt: publish ? t : prev?.publishedAt || null,
  };
  const ops: BatchOp[] = [{ type: 'set', col: 'shiftWeeks', id: weekId(storeCode, weekStart), data: { ...data, id: weekId(storeCode, weekStart) } }];
  if (publish) {
    const range = `${weekStart.slice(8)}/${weekStart.slice(5, 7)} – ${addDays(weekStart, 6).slice(8)}/${addDays(weekStart, 6).slice(5, 7)}`;
    ops.push(...notifyOps(notifyUids, storeCode, by, { title: prev?.status === 'published' ? 'Lịch ca đã cập nhật' : 'Đã có lịch phân ca', body: `Tuần ${range}. Mở để xem ca của bạn.`, link: `shifts:${weekStart}` }));
  }
  for (let i = 0; i < ops.length; i += 450) await api().batch(ops.slice(i, i + 450));
}

export async function saveShiftConfig(storeCode: string, shifts: ShiftDef[], by: Actor) {
  await api().set('shiftConfigs', storeCode, { storeCode, shifts, updatedAt: now(), updatedBy: by.uid });
}

export async function requestSwap(s: Omit<ShiftSwap, 'id' | 'status' | 'createdAt'>, by: Actor, managers: string[]) {
  const id = api().newId();
  const ops: BatchOp[] = [{ type: 'set', col: 'shiftSwaps', id, data: { ...s, id, status: 'pending', createdAt: now() } }];
  const dd = `${s.date.slice(8)}/${s.date.slice(5, 7)}`;
  ops.push(...notifyOps(managers, s.storeCode, by, { title: 'Xin đổi ca', body: `${s.userName} xin đổi ca ngày ${dd}${s.withName ? ` với ${s.withName}` : ''}${s.reason ? ` · ${s.reason}` : ''}`, link: `shifts:${s.weekStart}` }));
  await api().batch(ops);
}

/** Duyệt / từ chối yêu cầu đổi ca với lịch tuần mới nhất trên máy chủ. Trả false khi tuần đó chưa có lịch để đổi. */
export async function settleSwap(sw: ShiftSwap, ok: boolean, by: Actor): Promise<boolean> {
  const week = await api().get<ShiftWeek>('shiftWeeks', weekId(sw.storeCode, sw.weekStart));
  if (ok && !week) return false;
  await decideSwap(sw, ok, by, week);
  return true;
}

/** Duyệt: cập nhật lịch tuần (đổi chéo nếu đổi với đồng nghiệp) + báo người xin (và người được đổi) */
export async function decideSwap(sw: ShiftSwap, ok: boolean, by: Actor, week: ShiftWeek | null) {
  const t = now();
  const ops: BatchOp[] = [{ type: 'update', col: 'shiftSwaps', id: sw.id, data: { status: ok ? 'approved' : 'rejected', decidedBy: by.uid, decidedByName: by.name, decidedAt: t } }];
  if (ok && week) {
    const patch: Record<string, unknown> = { [`plan.${sw.uid}.${sw.date}`]: sw.toKey, updatedAt: t, updatedBy: by.uid, updatedByName: by.name };
    if (sw.withUid) patch[`plan.${sw.withUid}.${sw.date}`] = sw.fromKey || 'OFF';
    ops.push({ type: 'update', col: 'shiftWeeks', id: week.id, data: patch });
  }
  const dd = `${sw.date.slice(8)}/${sw.date.slice(5, 7)}`;
  ops.push(...notifyOps([sw.uid, ...(ok && sw.withUid ? [sw.withUid] : [])], sw.storeCode, by, { title: ok ? 'Đã duyệt đổi ca' : 'Không duyệt đổi ca', body: `Ngày ${dd}${sw.withName ? ` · đổi với ${sw.withName}` : ''}`, link: `shifts:${sw.weekStart}` }));
  await api().batch(ops);
}
