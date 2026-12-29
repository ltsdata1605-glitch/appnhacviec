// Dữ liệu cho Thống kê nhân viên. Kỳ trong khoảng 31 ngày gần đây dùng luôn dữ liệu app đang có (không tải thêm);
// kỳ cũ hơn, và các mục app không tải sẵn (kiểm quỹ, khai thác, phân ca, mã PMH…) thì đọc riêng, chỉ mục đang xem.
import { useEffect, useMemo, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { api, type Where } from '../../lib/backend';
import { couponStaff, type LineCoupon } from '../../lib/lineBotPmh';
import { DUTY, quizDate, type Feature, type PerfData } from '../../lib/perf';
import { shiftsOf, weekStartOf, type ShiftDef, type ShiftWeek } from '../../lib/shifts';
import { addDays, now, vnAt, vnDate } from '../../lib/time';
import type { UsageDay } from '../../lib/usage';
import type { CashCount, InventoryReport, InventorySession, Leave, QuizResult, Report, Rollcall, SalesAgg, Task } from '../../lib/types';

/** Đọc theo danh sách giá trị; máy chủ cho tối đa 30 giá trị mỗi lần nên chia thành nhiều lượt */
function useWatchIn<T>(col: string, storeCode: string | null, field: string, values: string[]): { data: T[]; loading: boolean } {
  const [parts, setParts] = useState<{ key: string; got: Record<number, T[]> }>({ key: '', got: {} });
  const key = storeCode && values.length ? [storeCode, ...values].join('|') : '';
  const count = Math.ceil(values.length / 30);
  useEffect(() => {
    if (!key || !storeCode) return;
    const stops = Array.from({ length: count }, (_, i) => {
      const done = (docs: T[]) => setParts((p) => ({ key, got: { ...(p.key === key ? p.got : {}), [i]: docs } }));
      return api().watch<T>(col, [['storeCode', '==', storeCode], [field, 'in', values.slice(i * 30, i * 30 + 30)]], done, () => done([]));
    });
    return () => stops.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [col, field, key]);
  const got = key && parts.key === key ? parts.got : null;
  const data = useMemo(() => (got ? Object.values(got).flat() : []), [got]);
  return { data, loading: !!key && (!got || Object.keys(got).length < count) };
}

const NONE: never[] = [];

export function usePerfData(feature: Feature, from: string, to: string): { data: PerfData | null; loading: boolean } {
  const s = useSession();
  const d = useStoreData();
  const sc = s.isManager ? s.storeCode || null : null;
  const today = vnDate();
  const need = (...fs: Feature[]) => fs.includes(feature) || (feature === 'all' && fs.some((f) => DUTY.includes(f)));
  const recent = from >= addDays(today, -31);
  /** Kỳ cũ: đọc các mục tạo từ 31 ngày trước đầu kỳ (việc giao trước, làm xong trong kỳ) tới hết kỳ */
  const old = (yes: boolean, field: string, back: number, up = true): Where[] | null =>
    sc && yes && !recent ? [['storeCode', '==', sc], [field, '>=', vnAt(addDays(from, -back))], ...(up ? ([[field, '<', vnAt(addDays(to, 1))]] as Where[]) : [])] : null;
  const byDate = (yes: boolean): Where[] | null => (sc && yes ? [['storeCode', '==', sc], ['date', '>=', from], ['date', '<=', to]] : null);

  const tasks = useWatch<Task>('tasks', old(need('tasks', 'handover'), 'createdAt', 31));
  const reports = useWatch<Report>('reports', byDate(!recent && need('8nttt', 'price')));
  const leaves = useWatch<Leave>('leaves', byDate(!recent && need('8nttt', 'price', 'rollcall', 'leave')));
  const rollcalls = useWatch<Rollcall>('rollcalls', old(need('rollcall'), 'createdAt', 31));
  const sessions = useWatch<InventorySession>('inventorySessions', old(need('inventory'), 'createdAt', 31));
  const invReports = useWatch<InventoryReport>('inventoryReports', old(need('inventory'), 'updatedAt', 31, false));
  const quizIds = useMemo(
    () => d.quizzes.filter((q) => q.status !== 'draft' && quizDate(q) >= from && quizDate(q) <= to).map((q) => q.id).sort(),
    [d.quizzes, from, to],
  );
  const results = useWatchIn<QuizResult>('quizResults', need('quiz') ? sc : null, 'quizId', quizIds);
  const cash = useWatch<CashCount>('cashCounts', sc && feature === 'cash' ? [['storeCode', '==', sc], ['createdAt', '>=', vnAt(from)], ['createdAt', '<', vnAt(addDays(to, 1))]] : null);
  const sales = useWatch<SalesAgg>('salesDaily', byDate(feature === 'sales'));
  const usage = useWatch<UsageDay>('usageDaily', byDate(feature === 'usage'));
  const weekKeys = useMemo(() => {
    const out: string[] = [];
    for (let w = weekStartOf(from); w <= to; w = addDays(w, 7)) out.push(w);
    return out;
  }, [from, to]);
  const weeks = useWatchIn<ShiftWeek>('shiftWeeks', feature === 'shift' ? sc : null, 'weekStart', weekKeys);
  const shiftCfg = useDoc<{ shifts?: ShiftDef[] }>('shiftConfigs', feature === 'shift' ? sc : null);
  const coupons = useWatch<LineCoupon>('lineCoupons', sc && feature === 'pmh' ? [['storeCode', '==', sc]] : null);
  const lineMembers = useWatch<{ lineUserId: string; uid?: string | null }>('lineMembers', sc && feature === 'pmh' ? [['storeCode', '==', sc]] : null);

  const loading =
    d.loading || [tasks, reports, leaves, rollcalls, sessions, invReports, results, cash, sales, usage, weeks, shiftCfg, coupons, lineMembers].some((x) => x.loading);

  const data = useMemo<PerfData | null>(() => {
    if (!s.store || !sc) return null;
    const staff = couponStaff(d.members, lineMembers.data);
    return {
      now: now(),
      store: s.store,
      areas: d.areas,
      leaves: recent ? d.leaves : leaves.data,
      reports: recent ? d.reports : reports.data,
      tasks: recent ? d.tasks : tasks.data,
      rollcalls: recent ? d.rollcalls : rollcalls.data,
      sessions: recent ? d.inventorySessions : sessions.data,
      invReports: recent ? d.inventoryReports : invReports.data,
      quizzes: d.quizzes,
      quizResults: results.data,
      posts: d.posts,
      cash: feature === 'cash' ? cash.data : NONE,
      sales: feature === 'sales' ? sales.data : NONE,
      usage: feature === 'usage' ? usage.data : NONE,
      weeks: weeks.data,
      shifts: shiftsOf(shiftCfg.data),
      coupons: coupons.data,
      couponUid: (x) => {
        const u = staff(x);
        return u && (u.uid || u.id);
      },
    };
  }, [feature, recent, sc, s.store, d.members, d.areas, d.leaves, d.reports, d.tasks, d.rollcalls, d.inventorySessions, d.inventoryReports, d.quizzes, d.posts, leaves.data, reports.data, tasks.data, rollcalls.data, sessions.data, invReports.data, results.data, cash.data, sales.data, usage.data, weeks.data, shiftCfg.data, coupons.data, lineMembers.data]);

  return { data, loading };
}
