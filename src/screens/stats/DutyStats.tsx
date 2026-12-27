// Thống kê thực hiện theo nhân viên và theo nhóm (AIO / PG / Quản lý), xuất ảnh gửi nhóm LINE, Zalo.
// Dùng chung cho Điểm danh, Test CTKM, Giao việc, Kiểm kê. Cùng cách xem với Thống kê nhận mã PMH.
import { useEffect, useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, Segmented, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { api, type Where } from '../../lib/backend';
import { addDays, dm, dmy, friendly, monthRange, now as clock, vnAt, vnDate } from '../../lib/time';
import { shareImage, shareText } from '../../lib/cashExport';
import { slug } from '../../lib/marks';
import { RangeSheet } from '../cash/CashHistory';
import { RollcallDetailScreen } from '../rollcall/Rollcall';
import { QuizDetailScreen } from '../quiz/QuizHome';
import { TaskDetailScreen } from '../tasks/TaskDetail';
import { InventorySessionScreen } from '../inventory/InventoryHome';
import {
  avgPct,
  countDuty,
  doneOf,
  dutyGroups,
  dutyRows,
  groupLabel,
  inventoryEntries,
  missRate,
  quizCounted,
  quizDay,
  quizEntries,
  rollcallEntries,
  taskEntries,
  type DutyCounts,
  type DutyEntry,
  type DutyKind,
  type DutyRow,
  type DutyState,
} from '../../lib/dutyStats';
import { DUTY_META, canCopyImage, copyImage, dutyImage, dutyNote, dutyText, type DutyReport } from '../../lib/dutyExport';
import type { InventoryReport, InventorySession, Leave, QuizResult, Role, Rollcall, Task } from '../../lib/types';

type Period = 'today' | 'yesterday' | 'custom' | '7' | '30' | 'month' | 'prev';
const PERIOD_LABEL: Record<Exclude<Period, 'custom'>, string> = { today: 'Hôm nay', yesterday: 'Hôm qua', '7': '7 ngày', '30': '30 ngày', month: 'Tháng này', prev: 'Tháng trước' };
/** Mục được giao trước ngày hạn nhiều nhất chừng này ngày vẫn được tính vào kỳ */
const LEAD_DAYS = 45;

function rangeOf(p: Period, today: string, custom: { from: string; to: string }): { from: string; to: string } {
  if (p === 'custom') return custom;
  if (p === 'today') return { from: today, to: today };
  if (p === 'yesterday') return { from: addDays(today, -1), to: addDays(today, -1) };
  if (p === 'month') return { from: monthRange(today.slice(0, 7)).from, to: today };
  if (p === 'prev') return monthRange(addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7));
  return { from: addDays(today, 1 - Number(p)), to: today };
}

/** Kết quả của nhiều bài test (Firestore cho tối đa 30 mã mỗi truy vấn) */
function useQuizResults(storeCode: string | null | undefined, ids: string[]): { data: QuizResult[]; loading: boolean } {
  const key = storeCode && ids.length ? `${storeCode}|${[...ids].sort().join(',')}` : '';
  const [st, setSt] = useState<{ key: string; parts: QuizResult[][]; left: number }>({ key: '', parts: [], left: 0 });
  useEffect(() => {
    if (!key) return;
    const all = key.slice(key.indexOf('|') + 1).split(',');
    const chunks: string[][] = [];
    for (let i = 0; i < all.length; i += 30) chunks.push(all.slice(i, i + 30));
    const parts: QuizResult[][] = chunks.map(() => []);
    const heard = new Set<number>();
    const push = (i: number, d?: QuizResult[]) => {
      if (d) parts[i] = d;
      heard.add(i);
      setSt({ key, parts: [...parts], left: chunks.length - heard.size });
    };
    const offs = chunks.map((c, i) => api().watch<QuizResult>('quizResults', [['storeCode', '==', storeCode], ['quizId', 'in', c]], (d) => push(i, d), () => push(i)));
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const ready = !key || (st.key === key && !st.left);
  const data = useMemo(() => (key && st.key === key ? st.parts.flat() : []), [key, st]);
  return { data, loading: !ready };
}

/** Các lượt trong khoảng ngày from–to của mọi người đang làm trong kho */
function useDutyEntries(kind: DutyKind, from: string, to: string, at: number): { entries: DutyEntry[]; loading: boolean } {
  const s = useSession();
  const d = useStoreData();
  const sc = s.storeCode;
  // Các kỳ gần đây dùng chung một mốc nên đổi "Hôm nay" ↔ "30 ngày" không phải tải lại
  const near = addDays(vnDate(at), -30);
  const sinceDay = addDays(from < near ? from : near, -LEAD_DAYS);
  const since = vnAt(sinceDay);
  const q = (on: boolean, ...w: Where[]): Where[] | null => (sc && on ? [['storeCode', '==', sc], ...w] : null);
  const rollcalls = useWatch<Rollcall>('rollcalls', q(kind === 'rollcall', ['createdAt', '>=', since]));
  const leaves = useWatch<Leave>('leaves', q(kind === 'rollcall', ['date', '>=', sinceDay]));
  const tasks = useWatch<Task>('tasks', q(kind === 'task', ['createdAt', '>=', since]));
  const sessions = useWatch<InventorySession>('inventorySessions', q(kind === 'inventory', ['createdAt', '>=', since]));
  const reports = useWatch<InventoryReport>('inventoryReports', q(kind === 'inventory', ['updatedAt', '>=', since]));
  const quizzes = useMemo(
    () => (kind === 'quiz' ? d.quizzes.filter((x) => quizCounted(x, at) && quizDay(x) >= from && quizDay(x) <= to) : []),
    [kind, d.quizzes, from, to, at],
  );
  const results = useQuizResults(sc, useMemo(() => quizzes.map((x) => x.id), [quizzes]));
  const uid = s.auth?.uid || '';
  const entries = useMemo(() => {
    const all =
      kind === 'rollcall'
        ? rollcallEntries(rollcalls.data, d.active, leaves.data, at, { uid, rows: d.rcMine })
        : kind === 'quiz'
          ? quizEntries(quizzes, results.data, d.active, at)
          : kind === 'task'
            ? taskEntries(tasks.data, d.active, at)
            : inventoryEntries(sessions.data, reports.data, d.active, at);
    return all.filter((e) => e.day >= from && e.day <= to);
  }, [kind, rollcalls.data, leaves.data, tasks.data, sessions.data, reports.data, quizzes, results.data, d.active, d.rcMine, uid, from, to, at]);
  const loading =
    kind === 'rollcall' ? rollcalls.loading || leaves.loading : kind === 'quiz' ? d.loading || results.loading : kind === 'task' ? tasks.loading : sessions.loading || reports.loading;
  return { entries, loading };
}

const rateText = (c: DutyCounts) => (missRate(c) === null ? '–' : `${missRate(c)}%`);
const rateCls = (c: DutyCounts) => {
  const r = missRate(c);
  return r === null ? 'c3' : r === 0 ? 'c-green' : r <= 20 ? 'c-orange' : 'c-red';
};

/** Cột số trên màn hình (gọn hơn ảnh; phần còn lại ghi ở dòng nhỏ dưới tên) */
function colsOf(kind: DutyKind): { label: string; get: (c: DutyCounts) => number; cls: string }[] {
  if (kind === 'quiz')
    return [
      { label: 'Được giao', get: (c) => c.total, cls: '' },
      { label: 'Đã làm', get: doneOf, cls: '' },
      { label: 'Đạt', get: (c) => c.passed, cls: 'c-green' },
      { label: 'Không làm', get: (c) => c.missed, cls: 'c-red' },
    ];
  return [
    { label: 'Được giao', get: (c) => c.total, cls: '' },
    { label: DUTY_META[kind].ontime, get: (c) => c.ontime, cls: 'c-green' },
    { label: 'Trễ', get: (c) => c.late, cls: 'c-orange' },
    { label: 'Không h.tất', get: (c) => c.missed, cls: 'c-red' },
  ];
}

const subText = (kind: DutyKind, c: DutyCounts, lead?: string) =>
  [
    lead,
    kind === 'quiz' && avgPct(c) !== null ? `TB ${avgPct(c)}%` : '',
    kind === 'quiz' && c.failed ? `${c.failed} không đạt` : '',
    c.open ? `${c.open} chưa đến hạn` : '',
    c.leave ? `${c.leave} nghỉ phép` : '',
  ]
    .filter(Boolean)
    .join(' · ');

function Nums({ kind, c }: { kind: DutyKind; c: DutyCounts }) {
  return (
    <>
      {colsOf(kind).map((x) => (
        <span key={x.label} className={`pmh-num ${x.get(c) ? x.cls : 'c3'}`}>
          {x.get(c)}
        </span>
      ))}
      <span className={`pmh-num ${rateCls(c)}`}>{rateText(c)}</span>
    </>
  );
}

export function DutyStatsScreen({ kind }: { kind: DutyKind }) {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const meta = DUTY_META[kind];
  const [by, setBy] = useState<'staff' | 'group'>('staff');
  const [period, setPeriod] = useState<Period>('7');
  const [custom, setCustom] = useState(() => ({ from: vnDate(), to: vnDate() }));
  const [group, setGroup] = useState<Role | null>(null);
  const [busy, setBusy] = useState(false);
  const d = useStoreData();
  // Làm tròn theo phút: không tính lại mỗi lần vẽ
  const at = Math.floor(clock() / 60000) * 60000;
  const { from, to } = rangeOf(period, vnDate(at), custom);
  const range = from === to ? dmy(from) : `${dm(from)} – ${dmy(to)}`;
  const { entries, loading } = useDutyEntries(kind, from, to, at);
  const allRows = useMemo(() => dutyRows(entries, d.active), [entries, d.active]);
  const roles = useMemo(() => dutyGroups(allRows).map((g) => g.role), [allRows]);
  const rows = useMemo(() => (group ? allRows.filter((r) => r.role === group) : allRows), [allRows, group]);
  const groups = useMemo(() => dutyGroups(rows), [rows]);
  const total = useMemo(() => countDuty(rows.flatMap((r) => r.list)), [rows]);
  const cols = colsOf(kind);
  const chips = [...new Set<Role>(['staff', 'pg', ...roles, ...(group ? [group] : [])])];

  const pickDays = () =>
    ui.sheet((close) => (
      <RangeSheet
        from={from}
        to={to}
        close={close}
        onDone={(v) => {
          setCustom(v);
          setPeriod('custom');
        }}
      />
    ));

  const report = (): DutyReport => ({
    kind,
    by,
    storeName: s.store?.name || `Kho ${s.storeCode}`,
    period: period === 'custom' ? range : `${PERIOD_LABEL[period]} (${range})`,
    scope: group ? groupLabel(group) : 'Tất cả nhóm',
    total,
    groups,
    rows,
    author: s.profile?.fullName || '',
    at: clock(),
  });
  const file = `${meta.file}-${from === to ? from : `${from}_${to}`}${group ? `-${slug(groupLabel(group))}` : ''}${by === 'group' ? '-theo-nhom' : ''}.png`;
  const off = busy || loading || !rows.length;

  const exportImage = async () => {
    if (off) return;
    setBusy(true);
    try {
      const r = await shareImage(await dutyImage(report()), file);
      if (r === 'downloaded') ui.toast({ text: 'Đã lưu ảnh, gửi vào nhóm LINE hoặc Zalo', icon: 'check', color: 'green' });
    } catch (e) {
      console.error('Xuất ảnh thống kê', e);
      ui.toast({ text: 'Không tạo được ảnh, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const copyPicture = async () => {
    if (off) return;
    setBusy(true);
    try {
      await copyImage(dutyImage(report()));
      ui.toast({ text: 'Đã chép ảnh, dán vào khung chat LINE hoặc Zalo', icon: 'copy', color: 'green' });
    } catch (e) {
      console.error('Chép ảnh thống kê', e);
      ui.toast({ text: 'Không chép được ảnh, hãy dùng Xuất ảnh', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const sendText = async () => {
    const r = await shareText(dutyText(report()));
    if (r === 'copied') ui.toast({ text: 'Đã chép báo cáo, dán vào LINE hoặc Zalo', icon: 'copy', color: 'green' });
  };

  const kpis: [string, string, string][] =
    kind === 'quiz'
      ? [
          ['Đã làm', `${doneOf(total)}/${total.total}`, ''],
          ['Đạt', String(total.passed), total.passed ? 'c-green' : ''],
          ['Không đạt', String(total.failed), total.failed ? 'c-orange' : ''],
          [meta.missed, String(total.missed), total.missed ? 'c-red' : ''],
          [meta.missRate, rateText(total), rateCls(total)],
        ]
      : [
          ['Được giao', String(total.total), ''],
          [meta.ontime, String(total.ontime), total.ontime ? 'c-green' : ''],
          ['Trễ', String(total.late), total.late ? 'c-orange' : ''],
          [meta.missed, String(total.missed), total.missed ? 'c-red' : ''],
          [meta.missRate, rateText(total), rateCls(total)],
        ];

  return (
    <Page
      title={meta.title}
      large={false}
      right={
        <button className="glass-btn icon" aria-label="Xuất ảnh báo cáo" disabled={off} onClick={exportImage}>
          <Icon name="photo" size={20} />
        </button>
      }
      headerExtra={
        <div style={{ margin: '0 16px 8px' }}>
          <Segmented fill value={by} onChange={setBy} options={[{ value: 'staff', label: 'Theo nhân viên' }, { value: 'group', label: 'Theo nhóm' }]} />
        </div>
      }
    >
      <Section>
        <div className="chip-row">
          {(['today', 'yesterday', '7', '30'] as const).map((k) => (
            <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={() => setPeriod(k)}>
              {PERIOD_LABEL[k]}
            </button>
          ))}
          <button className={`chip${period === 'custom' ? ' on' : ''}`} onClick={pickDays}>
            <Icon name="calendar" size={16} />
            {period !== 'custom' ? 'Chọn ngày' : from === to ? dm(from) : `${dm(from)} – ${dm(to)}`}
          </button>
          {(['month', 'prev'] as const).map((k) => (
            <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={() => setPeriod(k)}>
              {PERIOD_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="chip-row" style={{ marginTop: 8 }} role="group" aria-label="Lọc theo nhóm">
          <button className={`chip${!group ? ' on' : ''}`} onClick={() => setGroup(null)}>
            Tất cả nhóm
          </button>
          {chips.map((r) => (
            <button key={r} className={`chip${group === r ? ' on' : ''}`} onClick={() => setGroup(group === r ? null : r)}>
              {groupLabel(r)}
            </button>
          ))}
        </div>
      </Section>
      {loading ? (
        <SkeletonList rows={4} />
      ) : !rows.length ? (
        <Empty icon="chart" title="Chưa có dữ liệu" text={`${range}: chưa có ${meta.unit} nào${group ? ` của nhóm ${groupLabel(group)}` : ''}. Chọn khoảng ngày khác để xem.`} />
      ) : (
        <>
          <Section>
            <div className="card duty-kpis">
              {kpis.map(([l, v, c]) => (
                <div key={l}>
                  <b className={`tnum ${c}`}>{v}</b>
                  <span>{l}</span>
                </div>
              ))}
            </div>
            <div className="row gap8 mt12">
              <button className="btn sm grow" disabled={off} onClick={exportImage}>
                <Icon name="photo" size={16} stroke={2.2} />
                {busy ? 'Đang tạo ảnh…' : 'Xuất ảnh'}
              </button>
              {canCopyImage() && (
                <button className="btn sm gray grow" disabled={off} onClick={copyPicture}>
                  <Icon name="copy" size={16} stroke={2.2} />
                  Chép ảnh
                </button>
              )}
              <button className="btn sm gray grow" disabled={off} onClick={sendText}>
                <Icon name="message" size={16} stroke={2.2} />
                Gửi chữ
              </button>
            </div>
          </Section>
          <Section
            title={by === 'staff' ? `${group ? groupLabel(group) : 'Nhân viên'} (${rows.length})` : 'Theo nhóm'}
            footer={`${range}, tính theo ngày hạn chót (không có hạn thì theo ngày giao). ${dutyNote(kind)} Bấm một dòng để xem chi tiết.`}
          >
            <div className="card pmh-table duty">
              <div className="pmh-tr pmh-th">
                <span>{by === 'staff' ? 'Nhân viên' : 'Nhóm'}</span>
                {cols.map((c) => (
                  <span key={c.label}>{c.label}</span>
                ))}
                <span>Không t.hiện</span>
              </div>
              {by === 'staff'
                ? rows.map((r) => (
                    <button key={r.uid} className="pmh-tr" onClick={() => nav.push(<DutyPersonScreen kind={kind} row={r} range={range} />)}>
                      <span className="pmh-name">
                        {r.name}
                        <small>{subText(kind, r.c, r.group)}</small>
                      </span>
                      <Nums kind={kind} c={r.c} />
                    </button>
                  ))
                : groups.map((g) => (
                    <div key={g.role} className="duty-group">
                      <button
                        className="pmh-tr"
                        onClick={() => {
                          setGroup(g.role);
                          setBy('staff');
                        }}
                      >
                        <span className="pmh-name">
                          {g.label}
                          <small>{subText(kind, g.c, `${g.people} người`)}</small>
                        </span>
                        <Nums kind={kind} c={g.c} />
                      </button>
                      {g.subs.map((x) => (
                        <div key={x.label} className="pmh-tr duty-sub">
                          <span className="pmh-name">
                            {x.label}
                            <small>{subText(kind, x.c, `${x.people} người`)}</small>
                          </span>
                          <Nums kind={kind} c={x.c} />
                        </div>
                      ))}
                    </div>
                  ))}
              <div className="pmh-tr pmh-total">
                <span>Tổng</span>
                <Nums kind={kind} c={total} />
              </div>
            </div>
          </Section>
        </>
      )}
    </Page>
  );
}

const STATE_ORDER: DutyState[] = ['missed', 'late', 'open', 'ontime', 'leave'];

/** Chi tiết một người: từng điểm danh / bài test / việc trong kỳ, mục không hoàn tất lên đầu */
function DutyPersonScreen({ kind, row, range }: { kind: DutyKind; row: DutyRow; range: string }) {
  const nav = useNav();
  const meta = DUTY_META[kind];
  const label: Record<DutyState, [string, string]> = {
    missed: [meta.missed, 'red'],
    late: ['Trễ', 'orange'],
    open: ['Chưa đến hạn', 'blue'],
    ontime: [meta.ontime, 'green'],
    leave: ['Nghỉ phép', 'gray'],
  };
  const open = (e: DutyEntry) =>
    nav.push(kind === 'rollcall' ? <RollcallDetailScreen id={e.id} /> : kind === 'quiz' ? <QuizDetailScreen id={e.id} /> : kind === 'task' ? <TaskDetailScreen id={e.id} /> : <InventorySessionScreen id={e.id} />);
  const { c } = row;
  return (
    <Page title={row.name} large={false}>
      <div className="t-sub c2" style={{ padding: '0 20px' }}>
        {row.group} · {range}
      </div>
      <Section>
        <div className="card duty-kpis">
          {([
            ['Được giao', c.total, ''],
            [meta.ontime, c.ontime, 'c-green'],
            ...(kind === 'quiz' ? [['Đạt', c.passed, 'c-green'] as const] : [['Trễ', c.late, 'c-orange'] as const]),
            [meta.missed, c.missed, 'c-red'],
          ] as [string, number, string][]).map(([l, n, cls]) => (
            <div key={l}>
              <b className={`tnum ${n ? cls : ''}`}>{n}</b>
              <span>{l}</span>
            </div>
          ))}
          <div>
            <b className={`tnum ${rateCls(c)}`}>{rateText(c)}</b>
            <span>{meta.missRate}</span>
          </div>
        </div>
      </Section>
      {STATE_ORDER.map((st) => {
        const list = row.list.filter((e) => e.state === st);
        if (!list.length) return null;
        return (
          <Section key={st} title={`${label[st][0]} (${list.length})`} small>
            <Group>
              {list.map((e) => (
                <Cell
                  key={e.key}
                  title={e.title}
                  sub={[e.dueAt ? `Hạn ${friendly(e.dueAt)}` : `Ngày ${dm(e.day)}`, e.doneAt ? `xong ${friendly(e.doneAt)}` : ''].filter(Boolean).join(' · ')}
                  trailing={
                    e.passed !== undefined ? (
                      <Pill sm color={e.passed ? 'green' : 'orange'}>
                        {e.passed ? 'Đạt' : 'Không đạt'} {e.pct}%
                      </Pill>
                    ) : (
                      <Pill sm color={label[st][1]}>{label[st][0]}</Pill>
                    )
                  }
                  chevron
                  onClick={() => open(e)}
                />
              ))}
            </Group>
          </Section>
        );
      })}
    </Page>
  );
}
