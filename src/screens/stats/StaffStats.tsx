// Thống kê nhân viên (Quản lý): mỗi tính năng một bảng riêng, xem theo ngày / tuần / tháng, xuất ảnh.
// Chạm tên một người: cũng bảng đó nhưng mỗi dòng là một ngày trong kỳ.
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { PeriodBar } from '../../ui/PeriodBar';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, Segmented, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { shareImage, shareText } from '../../lib/cashExport';
import { slug } from '../../lib/marks';
import { FEATURE_NOTE, cellText, cellTone, collect, columnsOf, featureOf, groupRows, perfGroup, perfItems, perfRows, sortRows, sumNums, type Feature, type ItemState, type Nums, type PerfCol, type PerfGroup, type PerfItem, type PerfSort } from '../../lib/perf';
import { canCopyImage, copyImage, perfImage, perfText, type PerfReport } from '../../lib/perfExport';
import { periodName, periodOf, rangeName, type DayRange, type Period } from '../../lib/period';
import { WEEKDAY_SHORT, daysInRange, dm, dmy, friendly, now, vnDate, vnTime, weekdayOf } from '../../lib/time';
import { useActor } from '../shared';
import { InventorySessionScreen } from '../inventory/InventoryHome';
import { PostDetailScreen } from '../library/PostDetail';
import { QuizDetailScreen } from '../quiz/QuizHome';
import { RollcallDetailScreen } from '../rollcall/Rollcall';
import { TaskDetailScreen } from '../tasks/TaskDetail';
import { usePerfData } from './usePerfData';

interface Props {
  feature: Feature;
  /** Xem riêng một người, mỗi dòng một ngày */
  uid?: string;
  kind?: Period;
  anchor?: string;
  range?: DayRange | null;
}

export function StaffStatsScreen({ feature, uid, kind: firstKind = 'week', anchor: firstAnchor, range: firstRange = null }: Props) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const today = vnDate();
  const [kind, setKind] = useState<Period>(firstKind);
  const [anchor, setAnchor] = useState(firstAnchor || today);
  const [group, setGroup] = useState<string>('all');
  const [sort, setSort] = useState<PerfSort | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<DayRange | null>(firstRange);
  const { from, to } = range || periodOf(kind, anchor);
  const isCurrent = from <= today && today <= to;
  const { data, loading } = usePerfData(feature, from, to);
  const person = uid ? d.byUid(uid) : undefined;
  const label = featureOf(feature).label;

  const all = useMemo<PerfGroup[]>(() => {
    if (!data || loading) return [];
    if (!uid) return groupRows(perfRows(feature, data, d.active, from, to));
    if (!person) return [];
    // Phân ca và đơn nghỉ có cả ngày sắp tới; các mục khác chỉ tới hôm nay
    const end = feature === 'shift' || feature === 'leave' || to < today ? to : today;
    const rows = daysInRange(from, end).map((day) => ({
      id: day,
      name: `${WEEKDAY_SHORT[weekdayOf(day) % 7]} ${dm(day)}`,
      group: perfGroup(person),
      nums: collect(feature, data, [person], day, day).get(uid) || {},
    }));
    return groupRows(rows);
  }, [data, loading, feature, uid, person, d.active, from, to, today]);

  const items = useMemo(() => (data && !loading && person ? perfItems(feature, data, person, from, to) : []), [data, loading, feature, person, from, to]);

  const scope = all.some((g) => g.label === group) ? group : 'all';
  const shown = scope === 'all' ? all : all.filter((g) => g.label === scope);
  const total = useMemo(() => sumNums(shown.map((g) => g.total)), [shown]);
  const cols = useMemo(() => (data ? columnsOf(feature, data, all.map((g) => g.total)) : []), [feature, data, all]);
  // Mặc định: người làm tốt nhất lên đầu; xem một người thì theo thứ tự ngày
  const order = sort || (uid || !cols.length ? null : { key: cols[0].key, dir: -1 as const });
  const groups = order ? shown.map((g) => ({ ...g, rows: sortRows(g.rows, cols, order) })) : shown;

  const sub = range ? rangeName(range) : kind === 'day' ? (isCurrent ? `Tính đến ${vnTime(now())}` : 'Cả ngày') : isCurrent ? `Tính đến hôm nay ${dm(today)}` : `${dm(from)} – ${dmy(to)}`;

  const report = (): PerfReport => ({
    title: `THỐNG KÊ ${featureOf(feature).title}`,
    period: range ? rangeName(range) : periodName(kind, from, to),
    storeName: s.store ? `${s.store.code} · ${s.store.name}` : s.storeCode || '',
    scope: person ? person.fullName : `${scope === 'all' ? 'Tất cả nhân viên' : scope} · ${groups.reduce((a, g) => a + g.rows.length, 0)} người`,
    head: uid ? 'Ngày' : 'Nhân viên',
    cols,
    groups,
    total,
    note: FEATURE_NOTE[feature],
    by: actor.name,
    at: now(),
  });
  const off = busy || loading || !groups.length;

  const exportImage = async () => {
    if (off) return;
    setBusy(true);
    try {
      const blob = await perfImage(report());
      const tag = range ? (from === to ? from : `${from}_${to}`) : `${kind === 'month' ? from.slice(0, 7) : from}${kind === 'week' ? '-tuan' : ''}`;
      const r = await shareImage(blob, `thong-ke-${slug(label.toLowerCase())}-${tag}${person ? `-${slug(person.fullName)}` : scope === 'all' ? '' : `-${slug(scope)}`}.png`);
      if (r === 'downloaded') ui.toast({ text: 'Đã lưu ảnh, gửi vào nhóm LINE hoặc Zalo', icon: 'check', color: 'green' });
    } catch (e) {
      console.error('Xuất ảnh thống kê nhân viên', e);
      ui.toast({ text: 'Không tạo được ảnh, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const copyPicture = async () => {
    if (off) return;
    setBusy(true);
    try {
      await copyImage(perfImage(report()));
      ui.toast({ text: 'Đã chép ảnh, dán vào khung chat LINE hoặc Zalo', icon: 'copy', color: 'green' });
    } catch (e) {
      console.error('Chép ảnh thống kê nhân viên', e);
      ui.toast({ text: 'Không chép được ảnh, hãy dùng Xuất ảnh', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const sendText = async () => {
    if (off) return;
    if ((await shareText(perfText(report()))) === 'copied') ui.toast({ text: 'Đã chép báo cáo, dán vào LINE hoặc Zalo', icon: 'copy', color: 'green' });
  };
  const openItem = (x: PerfItem) =>
    nav.push(
      feature === 'rollcall' ? <RollcallDetailScreen id={x.id} />
      : feature === 'quiz' ? <QuizDetailScreen id={x.id} />
      : feature === 'tasks' ? <TaskDetailScreen id={x.id} />
      : feature === 'inventory' ? <InventorySessionScreen id={x.id} />
      : <PostDetailScreen id={x.id} />,
    );

  if (!s.isManager)
    return (
      <Page title="Thống kê nhân viên" large={false}>
        <Empty icon="lock" title="Chỉ Quản lý xem được" />
      </Page>
    );

  return (
    <Page
      title={uid ? `${label} · ${person?.fullName || 'Nhân viên'}` : `Thống kê ${label}`}
      large={false}
      right={
        <button className="glass-btn icon" aria-label="Xuất ảnh bảng thống kê" disabled={off} onClick={() => void exportImage()}>
          <Icon name="photo" size={20} />
        </button>
      }
    >
      <PeriodBar
        kind={kind}
        anchor={anchor}
        sub={sub}
        kinds={['day', 'week', 'month']}
        onChange={(k, a) => {
          setKind(k);
          setAnchor(a);
        }}
        range={range}
        onRange={setRange}
      />
      <div className="ps">
        {!uid && all.length > 1 && (
          <Segmented
            fill
            value={scope}
            onChange={setGroup}
            options={[{ value: 'all', label: 'Tất cả' }, ...all.map((g) => ({ value: g.label, label: `${g.label === 'Nhân viên AIO' ? 'AIO' : g.label} ${g.rows.length}` }))]}
          />
        )}
        {loading || d.loading ? (
          <SkeletonList rows={6} />
        ) : !groups.length ? (
          <Empty icon="chart" title="Chưa có số liệu" text={`Chưa có gì về ${label} trong ${range ? 'khoảng ngày' : kind === 'day' ? 'ngày' : kind === 'week' ? 'tuần' : 'tháng'} này.${feature === 'print' || feature === 'check' || feature === 'qr' ? ` ${FEATURE_NOTE[feature]}` : ''}`} />
        ) : (
          <>
            <div className="row gap8">
              <button className="btn sm grow" disabled={off} onClick={() => void exportImage()}>
                <Icon name="photo" size={16} stroke={2.2} />
                {busy ? 'Đang tạo ảnh…' : 'Xuất ảnh'}
              </button>
              {canCopyImage() && (
                <button className="btn sm gray grow" disabled={off} onClick={() => void copyPicture()}>
                  <Icon name="copy" size={16} stroke={2.2} />
                  Chép ảnh
                </button>
              )}
              <button className="btn sm gray grow" disabled={off} onClick={() => void sendText()}>
                <Icon name="message" size={16} stroke={2.2} />
                Gửi chữ
              </button>
            </div>
            <PerfTable
              head={uid ? 'Ngày' : 'Nhân viên'}
              cols={cols}
              groups={groups}
              total={total}
              totalLabel={uid ? 'Cả kỳ' : scope === 'all' ? 'Cả siêu thị' : `Nhóm ${scope}`}
              sort={order}
              onSort={(key) => setSort(order?.key === key ? { key, dir: order.dir === 1 ? -1 : 1 } : { key, dir: -1 })}
              // Xem theo ngày thì mở cả tuần của người đó, để có từng ngày mà so
              onRow={uid ? undefined : (id) => nav.push(<StaffStatsScreen feature={feature} uid={id} kind={kind === 'day' ? 'week' : kind} anchor={anchor} range={range} />)}
            />
            <p className="t-foot c2 ps-note">
              {FEATURE_NOTE[feature]}
              {uid ? '' : ' Chạm tên để xem từng ngày, chạm tiêu đề cột để sắp xếp.'}
            </p>
          </>
        )}
      </div>
      {items.length > 0 && (
        <Section title={`Từng lượt (${items.length})`} small>
          <Group>
            {items.map((x) => (
              <Cell
                key={x.id}
                title={x.title}
                sub={x.dueAt ? `Hạn ${friendly(x.dueAt)}` : `Gửi ${friendly(x.createdAt)}`}
                trailing={
                  <Pill sm color={STATE_COLOR[x.state]}>
                    {cols.find((c) => c.key === x.state)?.label || 'Off'}
                    {x.score === undefined ? '' : ` ${x.score}%`}
                  </Pill>
                }
                chevron
                onClick={() => openItem(x)}
              />
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

const STATE_COLOR: Record<ItemState, string> = { miss: 'red', late: 'orange', open: 'blue', ok: 'green', leave: 'gray' };

const NAME_W = 122;
const colWidth = (c: PerfCol) => (c.fmt === 'vnd' ? 92 : 58);

function PerfTable({ head, cols, groups, total, totalLabel, sort, onSort, onRow }: { head: string; cols: PerfCol[]; groups: PerfGroup[]; total: Nums; totalLabel: string; sort: PerfSort | null; onSort: (key: string) => void; onRow?: (id: string) => void }) {
  const top = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Hàng tiêu đề nằm riêng để dính lại trên đầu khi cuộn danh sách dài; cuộn ngang thì hai phần đi cùng nhau
  const sync = (a: HTMLElement | null, b: HTMLElement | null) => {
    if (a && b && Math.abs(a.scrollLeft - b.scrollLeft) > 0.5) b.scrollLeft = a.scrollLeft;
  };
  const style: CSSProperties = { minWidth: NAME_W + cols.reduce((a, c) => a + colWidth(c), 0) };
  const colgroup = (
    <colgroup>
      <col style={{ width: NAME_W }} />
      {cols.map((c) => (
        <col key={c.key} style={{ width: colWidth(c) }} />
      ))}
    </colgroup>
  );
  const cells = (n: Nums) =>
    cols.map((c) => {
      const v = c.get(n);
      return (
        <td key={c.key} className={`t-${cellTone(c, v)}`}>
          {cellText(c, v)}
        </td>
      );
    });
  return (
    <div className="ps-table">
      <div className="ps-head" ref={top} onScroll={() => sync(top.current, body.current)}>
        <table style={style} aria-hidden="true">
          {colgroup}
          <thead>
            <tr>
              <th className="ps-name">{head}</th>
              {cols.map((c) => (
                <th key={c.key}>
                  <button tabIndex={-1} className={sort?.key === c.key ? 'on' : ''} onClick={() => onSort(c.key)}>
                    {c.label}
                    {sort?.key === c.key && <Icon name={sort.dir === -1 ? 'chevronDown' : 'chevronUp'} size={11} stroke={3} />}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
        </table>
      </div>
      <div className="ps-body" ref={body} onScroll={() => sync(body.current, top.current)}>
        <table style={style}>
          {colgroup}
          <thead className="ps-sr">
            <tr>
              <th scope="col">{head}</th>
              {cols.map((c) => (
                <th key={c.key} scope="col">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="ps-total">
              <th scope="row" className="ps-name">
                {totalLabel}
              </th>
              {cells(total)}
            </tr>
          </tbody>
          {groups.map((g) => (
            <tbody key={g.label}>
              {groups.length > 1 && (
                <tr className="ps-group">
                  <th scope="rowgroup" className="ps-name">
                    {g.label} · {g.rows.length}
                  </th>
                  {cells(g.total)}
                </tr>
              )}
              {g.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row" className="ps-name">
                    {onRow ? (
                      <button onClick={() => onRow(r.id)}>
                        {r.name}
                        {r.sub && <span>{r.sub}</span>}
                      </button>
                    ) : (
                      r.name
                    )}
                  </th>
                  {cells(r.nums)}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
