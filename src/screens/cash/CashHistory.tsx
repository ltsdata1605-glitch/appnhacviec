import { StatsButton } from '../stats/StatsButton';
import { useMemo, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Loading, Pill, SearchBar, Section, Segmented, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { MentionText } from '../../ui/Mention';
import { DENOMS, DENOM_STYLE, cashBalance, diffColor, diffText, fmt, toWords } from '../../lib/money';
import { cashImage, cashText, shareImage, shareText } from '../../lib/cashExport';
import { deleteCashCount, saveErrorText } from '../../lib/actions';
import { addDays, longDate, stamp, vnAt, vnDate, vnTime } from '../../lib/time';
import type { CashCount } from '../../lib/types';
import { cashDocHtml } from '../../lib/printDocs';
import { openPrintDoc } from '../print/target';
import { CashCountScreen } from './CashCount';
import { DIFF_FILTERS, cashTotals, passDiff, searchCash, statsByStaff, statsText, type DiffFilter } from '../../lib/cashStats';

type Range = 'today' | 'yesterday' | '7' | '30' | 'custom';
type View = 'list' | 'staff';

function DiffPill({ c }: { c: Pick<CashCount, 'diff'> }) {
  if (c.diff === null || c.diff === undefined) return null;
  return (
    <Pill sm color={c.diff === 0 ? 'green' : c.diff > 0 ? 'orange' : 'red'}>
      {c.diff === 0 ? 'Khớp' : c.diff > 0 ? `+${fmt(c.diff)}` : `−${fmt(-c.diff)}`}
    </Pill>
  );
}

const ddmm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Chọn khoảng ngày tuỳ ý (mặc định tối đa 92 ngày; noLimit: không giới hạn). Dùng cả ở Thống kê nhận mã PMH */
export function RangeSheet({ from, to, noLimit, close, onDone }: { from: string; to: string; noLimit?: boolean; close: () => void; onDone: (r: { from: string; to: string }) => void }) {
  const [a, setA] = useState(from);
  const [b, setB] = useState(to);
  const today = vnDate();
  const tooLong = !noLimit && !!a && !!b && a < addDays(b, -92);
  const valid = !!a && !!b && a <= b && b <= today && !tooLong;
  return (
    <>
      <SheetHead
        title="Chọn ngày"
        onCancel={close}
        onDone={() => {
          onDone({ from: a, to: b });
          close();
        }}
        doneLabel="Xem"
        doneDisabled={!valid}
      />
      <div className="sheet-body">
        <Section footer={a > b ? 'Ngày bắt đầu phải trước ngày kết thúc.' : tooLong ? 'Xem tối đa 3 tháng mỗi lần.' : 'Chọn cùng một ngày để xem một ngày.'}>
          <div className="group">
            <div className="field">
              <label>Từ ngày</label>
              <input type="date" aria-label="Từ ngày" value={a} max={today} onChange={(e) => setA(e.target.value)} />
            </div>
            <div className="field">
              <label>Đến ngày</label>
              <input type="date" aria-label="Đến ngày" value={b} max={today} onChange={(e) => setB(e.target.value)} />
            </div>
          </div>
        </Section>
      </div>
    </>
  );
}

export function CashHistoryScreen({ initialRange = '7' }: { initialRange?: Range } = {}) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const uid = s.auth?.uid || '';
  const viewAll = s.can('cash');
  const [scope, setScope] = useState<'mine' | 'all'>(viewAll ? 'all' : 'mine');
  const [range, setRange] = useState<Range>(initialRange);
  const [custom, setCustom] = useState(() => ({ from: addDays(vnDate(), -6), to: vnDate() }));
  const [q, setQ] = useState('');
  const [diffF, setDiffF] = useState<DiffFilter>('all');
  const [view, setView] = useState<View>('list');

  const since = useMemo(() => {
    if (range === 'custom') return vnAt(custom.from);
    const days = range === 'today' ? 0 : range === 'yesterday' ? 1 : range === '7' ? 6 : 29;
    return vnAt(addDays(vnDate(), -days));
  }, [range, custom.from]);
  const until = range === 'yesterday' ? vnAt(vnDate()) : range === 'custom' ? vnAt(addDays(custom.to, 1)) : Infinity;
  const rangeLabel =
    range === 'custom'
      ? custom.from === custom.to
        ? ddmm(custom.from)
        : `${ddmm(custom.from)} – ${ddmm(custom.to)}`
      : { today: 'Hôm nay', yesterday: 'Hôm qua', '7': '7 ngày', '30': '30 ngày' }[range];

  const all = useWatch<CashCount>('cashCounts', s.storeCode && viewAll && scope === 'all' ? [['storeCode', '==', s.storeCode], ['createdAt', '>=', since]] : null, [since]);
  const mine = useWatch<CashCount>('cashCounts', s.storeCode && (!viewAll || scope === 'mine') ? [['storeCode', '==', s.storeCode], ['createdBy', '==', uid], ['createdAt', '>=', since]] : null, [since]);
  const tagged = useWatch<CashCount>('cashCounts', s.storeCode && (!viewAll || scope === 'mine') ? [['storeCode', '==', s.storeCode], ['mentions', 'array-contains', uid]] : null);

  const inRange = useMemo(() => {
    const src = viewAll && scope === 'all' ? all.data : [...mine.data, ...tagged.data.filter((x) => x.createdAt >= since)];
    const map = new Map(src.map((c) => [c.id, c]));
    return [...map.values()].filter((c) => c.createdAt < until).sort((a, b) => b.createdAt - a.createdAt);
  }, [all.data, mine.data, tagged.data, scope, viewAll, since, until]);
  const searched = useMemo(() => searchCash(inRange, q, (u) => d.byUid(u)?.userCode), [inRange, q, d]);
  const list = useMemo(() => searched.filter((c) => passDiff(c, diffF)), [searched, diffF]);
  const totals = cashTotals(list);
  const countOf = (f: DiffFilter) => searched.filter((c) => passDiff(c, f)).length;

  const groups = useMemo(() => {
    const m = new Map<string, CashCount[]>();
    list.forEach((c) => m.set(c.date, [...(m.get(c.date) || []), c]));
    return [...m.entries()];
  }, [list]);
  const staff = useMemo(() => statsByStaff(list), [list]);
  const loading = (viewAll && scope === 'all' ? all.loading : mine.loading) && !inRange.length;

  const pickRange = (r: Range) => {
    if (r !== 'custom') return setRange(r);
    ui.sheet((c) => <RangeSheet from={custom.from} to={custom.to} close={c} onDone={(v) => {
      setCustom(v);
      setRange('custom');
    }} />);
  };

  const share = async () => {
    const text = statsText(rangeLabel, staff, totals, s.store?.name || `Kho ${s.storeCode}`);
    const r = await shareText(text);
    if (r === 'copied') ui.toast({ text: 'Đã chép thống kê, dán vào Zalo để gửi', icon: 'copy', color: 'green' });
  };

  const open = (c: CashCount) => nav.push(<CashDetailScreen id={c.id} />);
  /** Vuốt xoá nhanh một lần kiểm (quản lý) */
  const removeCount = async (c: CashCount) => {
    if (!(await ui.confirm('Xoá lần kiểm này?', `${c.name} · ${vnTime(c.createdAt)} · ${fmt(c.total)} đ. Không thể hoàn tác.`, 'Xoá', true))) return;
    try {
      await deleteCashCount(c.id);
      ui.toast({ text: 'Đã xoá lần kiểm', icon: 'trash' });
    } catch (e) {
      ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    }
  };

  return (
    <Page
      title="Lịch sử kiểm quỹ"
      large={false}
      right={
        <>
          <StatsButton feature="cash" />
          {list.length > 0 && (
            <button className="glass-btn icon" aria-label="Gửi thống kê" onClick={share}>
              <Icon name="share" size={19} />
            </button>
          )}
        </>
      }
      headerExtra={
        <div className="header-pills">
          {viewAll && (
            <Segmented
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: 'Toàn kho' },
                { value: 'mine', label: 'Của tôi' },
              ]}
            />
          )}
        </div>
      }
    >
      <div style={{ padding: '10px calc(16px + var(--safe-right)) 0 calc(16px + var(--safe-left))' }}>
        <SearchBar value={q} onChange={setQ} placeholder="Tìm tên hoặc mã nhân viên (user)" />
      </div>
      <div className="chip-row" style={{ marginTop: 10 }}>
        {(
          [
            ['today', 'Hôm nay'],
            ['yesterday', 'Hôm qua'],
            ['7', '7 ngày'],
            ['30', '30 ngày'],
            ['custom', range === 'custom' ? rangeLabel : 'Chọn ngày…'],
          ] as [Range, string][]
        ).map(([k, l]) => (
          <button key={k} className={`chip${range === k ? ' on' : ''}`} onClick={() => pickRange(k)}>
            {k === 'custom' && <Icon name="calendar" size={14} stroke={2.2} />}
            {l}
          </button>
        ))}
      </div>
      <div className="chip-row" style={{ marginTop: 8 }}>
        {DIFF_FILTERS.map((f) => (
          <button key={f.key} className={`chip cash-f ${f.key}${diffF === f.key ? ' on' : ''}`} onClick={() => setDiffF(f.key)}>
            {f.label}
            <span className="tnum">{countOf(f.key)}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <Loading />
      ) : !list.length ? (
        <Empty icon="clock" title={inRange.length ? 'Không có lần kiểm phù hợp' : 'Chưa có lần kiểm nào'} text={inRange.length ? 'Thử đổi bộ lọc thừa / thiếu, ngày hoặc từ khoá tìm kiếm.' : 'Mỗi lần bấm Lưu kiểm quỹ sẽ được ghi lại kèm ngày giờ tại đây.'} />
      ) : (
        <>
          <div className="cash-kpis">
            <div>
              <b className="tnum">{totals.count}</b>
              <span>Lần kiểm</span>
            </div>
            <div className="red">
              <b className="tnum">{totals.short ? `−${fmt(totals.short)}` : '0'}</b>
              <span>Thiếu · {totals.shortCount} lần</span>
            </div>
            <div className="orange">
              <b className="tnum">{totals.over ? `+${fmt(totals.over)}` : '0'}</b>
              <span>Thừa · {totals.overCount} lần</span>
            </div>
            <div className="green">
              <b className="tnum">{totals.match}</b>
              <span>Khớp</span>
            </div>
          </div>

          {(viewAll && scope === 'all') || staff.length > 1 ? (
            <div style={{ padding: '12px calc(16px + var(--safe-right)) 0 calc(16px + var(--safe-left))' }}>
              <Segmented
                value={view}
                onChange={setView}
                fill
                options={[
                  { value: 'list', label: 'Theo lần kiểm' },
                  { value: 'staff', label: `Theo nhân viên (${staff.length})` },
                ]}
              />
            </div>
          ) : null}

          {view === 'list' || !((viewAll && scope === 'all') || staff.length > 1)
            ? groups.map(([date, items]) => (
                <Section key={date} title={longDate(vnAt(date, '12:00'))} small action={`${fmt(items.reduce((a, c) => a + c.total, 0))} đ`}>
                  <Group>
                    {items.map((c) => (
                      <SwipeRow key={c.id} actions={s.isManager ? [{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void removeCount(c) }] : []}>
                      <Cell
                        leading={<span className="cash-time tnum">{vnTime(c.createdAt)}</span>}
                        sepInset={74}
                        title={
                          <span className="row gap8">
                            <span className="grow ellipsis">{c.name}</span>
                            <span className="semibold tnum">{fmt(c.total)}</span>
                          </span>
                        }
                        sub={
                          <span className="row gap6">
                            <span className="grow ellipsis">
                              {c.createdByName}
                              {d.byUid(c.createdBy)?.userCode ? ` · ${d.byUid(c.createdBy)?.userCode}` : ''}
                              {c.editedAt ? ' · đã sửa' : ''}
                              {c.note ? ` · ${c.note}` : ''}
                            </span>
                            <DiffPill c={c} />
                          </span>
                        }
                        chevron
                        onClick={() => open(c)}
                      />
                      </SwipeRow>
                    ))}
                  </Group>
                </Section>
              ))
            : staff.map((p) => {
                const u = d.byUid(p.uid);
                return (
                  <Section key={p.uid} small>
                    <div className="card cash-staff">
                      <div className="row gap12" style={{ alignItems: "center" }}>
                        <Avatar name={p.name} src={u?.photoURL} size={36} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="t-headline ellipsis">{p.name}</div>
                          <div className="t-foot c2">
                            {u?.userCode ? `${u.userCode} · ` : ''}
                            {p.totals.count} lần kiểm · {p.days.length} ngày
                          </div>
                        </div>
                        <div className="cash-staff-sum tnum">
                          {p.totals.short > 0 && <span className="c-red">−{fmt(p.totals.short)}</span>}
                          {p.totals.over > 0 && <span className="c-orange">+{fmt(p.totals.over)}</span>}
                          {!p.totals.short && !p.totals.over && <span className="c-green">{p.totals.match ? 'Khớp' : '—'}</span>}
                        </div>
                      </div>
                      <div className="cash-staff-tbl">
                        <div className="cst-tr cst-th">
                          <span>Ngày · lần kiểm</span>
                          <span>Số tiền</span>
                          <span>Thừa / thiếu</span>
                        </div>
                        {p.days.map((day) =>
                          day.items.map((c, k) => (
                            <button key={c.id} type="button" className="cst-tr" onClick={() => open(c)}>
                              <span className="ellipsis">
                                {k === 0 ? <b className="tnum">{ddmm(day.date)}</b> : <b className="tnum" style={{ visibility: 'hidden' }}>{ddmm(day.date)}</b>} {c.name.split(' · ')[0].replace(/\s+\d{1,2}\/\d{1,2}$/, '')}
                              </span>
                              <span className="tnum">{fmt(c.total)}</span>
                              <span className={`tnum ${c.diff === null || c.diff === undefined ? 'c3' : c.diff < 0 ? 'c-red' : c.diff > 0 ? 'c-orange' : 'c-green'}`}>
                                {c.diff === null || c.diff === undefined ? '—' : c.diff === 0 ? 'Khớp' : c.diff > 0 ? `+${fmt(c.diff)}` : `−${fmt(-c.diff)}`}
                              </span>
                            </button>
                          )),
                        )}
                      </div>
                    </div>
                  </Section>
                );
              })}
        </>
      )}
      <div style={{ height: 24 }} />
    </Page>
  );
}

export function CashDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const { data: c, loading } = useDoc<CashCount>('cashCounts', id);
  if (loading) return <Page title="Kiểm quỹ" large={false}><Loading /></Page>;
  if (!c) return <Page title="Kiểm quỹ" large={false}><Empty icon="lock" title="Không xem được lần kiểm này" text="Lần kiểm có thể đã bị xoá hoặc bạn không có quyền xem." /></Page>;
  const rows = DENOMS.filter((x) => c.counts[String(x)]);
  const by = d.byUid(c.createdBy);
  const bal = cashBalance(c);
  const canEdit = c.createdBy === s.auth?.uid || s.isManager || s.can('cash');

  return (
    <Page
      title={c.name}
      large={false}
      right={
        canEdit || s.isManager ? (
          <>
            {canEdit && (
              <button className="glass-btn icon" aria-label="Sửa kiểm quỹ" onClick={() => nav.push(<CashCountScreen edit={c} />)}>
                <Icon name="pencil" size={19} />
              </button>
            )}
            {s.isManager && (
              <button
                className="glass-btn icon"
                aria-label="Xoá"
                onClick={async () => {
                  if (await ui.confirm('Xoá lần kiểm này?', 'Không thể hoàn tác.', 'Xoá', true)) {
                    await deleteCashCount(c.id);
                    nav.pop();
                  }
                }}
              >
                <Icon name="trash" size={20} />
              </button>
            )}
          </>
        ) : undefined
      }
      footer={
        <>
          <button
            className="btn gray"
            style={{ flex: 1 }}
            onClick={async () => {
              const r = await shareText(cashText(c));
              if (r === 'copied') ui.toast({ text: 'Đã sao chép', icon: 'check', color: 'green' });
            }}
          >
            <Icon name="share" size={19} />
            Gửi
          </button>
          <button className="btn gray" style={{ flex: 1 }} onClick={async () => shareImage(await cashImage({ ...c, storeName: s.store?.name }), `kiem-quy-${c.date}.png`)}>
            <Icon name="photo" size={19} />
            Ảnh
          </button>
          <button
            className="btn gray"
            style={{ flex: 1 }}
            onClick={() => {
              const html = cashDocHtml(c, { storeName: s.store?.name || '', storeCode: c.storeCode, staffName: c.createdByName, staffCode: by?.userCode, at: c.createdAt });
              openPrintDoc(ui, nav, 'cashCount', 'Phiếu kiểm quỹ', html);
            }}
          >
            <Icon name="printer" size={19} />
            In
          </button>
        </>
      }
    >
      <div style={{ padding: '2px 20px 0' }}>
        <div className="row gap8">
          <Avatar name={c.createdByName} src={by?.photoURL} size={22} />
          <div className="t-foot c2 ellipsis">
            {c.createdByName} · {stamp(c.createdAt)}
          </div>
        </div>
        {c.editedAt ? (
          <div className="t-foot c-orange semibold" style={{ marginTop: 4 }}>
            <Icon name="pencil" size={12} stroke={2.4} /> Đã sửa lúc {stamp(c.editedAt)}
            {c.editedByName ? ` · ${c.editedByName}` : ''}
          </div>
        ) : null}
        <div className="t-large tnum" style={{ marginTop: 4 }}>
          {fmt(c.total)}
          <span className="t-title3 c2"> đ</span>
        </div>
        <div className="t-sub c2">{toWords(c.total)}</div>
        <div className="row gap8 mt8">
          <Pill>{c.sheets} tờ</Pill>
          {bal.diff !== null && <Pill color={diffColor(c.diff ?? bal.diff)}>{diffText(c.diff ?? bal.diff)}</Pill>}
        </div>
      </div>
      <div style={{ padding: '14px calc(16px + var(--safe-right)) 0 calc(16px + var(--safe-left))' }}>
        <div className="cash-list static">
          {rows.map((x) => (
            <div className="cash-row" key={x}>
              <span className="cash-den" style={{ background: DENOM_STYLE[x].bg, color: DENOM_STYLE[x].fg }}>
                {fmt(x)}
              </span>
              <span className="cash-cnt-v tnum">× {c.counts[String(x)]}</span>
              <span className="cash-v tnum">{fmt(x * c.counts[String(x)])}</span>
            </div>
          ))}
          {c.other > 0 && (
            <div className="cash-row">
              <span className="cash-lbl">Tiền khác</span>
              <span className="cash-v tnum">{fmt(c.other)}</span>
            </div>
          )}
        </div>
        {(bal.adjusted || bal.diff !== null) && (
          <div className="cash-list static" style={{ marginTop: 10 }}>
            {bal.personal > 0 && (
              <div className="cash-row">
                <span className="cash-lbl">Tiền cá nhân</span>
                <span className="cash-v tnum c2">−{fmt(bal.personal)}</span>
              </div>
            )}
            {bal.lent > 0 && (
              <div className="cash-row">
                <span className="cash-lbl">Cho mượn</span>
                <span className="cash-v tnum c2">+{fmt(bal.lent)}</span>
              </div>
            )}
            {bal.adjusted && (
              <div className="cash-row">
                <span className="cash-lbl">Tiền quỹ</span>
                <span className="cash-v tnum">{fmt(bal.fund)}</span>
              </div>
            )}
            {c.expected !== null && c.expected !== undefined && (
              <div className="cash-row">
                <span className="cash-lbl tint">Đang giữ</span>
                <span className="cash-v tnum c2">{fmt(c.expected)}</span>
              </div>
            )}
          </div>
        )}
        {c.note && (
          <div className="card t-body" style={{ marginTop: 10, padding: '10px 14px' }}>
            <span className="t-foot c2 semibold" style={{ display: 'block', marginBottom: 2 }}>
              Ghi chú
            </span>
            <MentionText text={c.note} />
          </div>
        )}
        {!!c.edits?.length && (
          <div className="card" style={{ marginTop: 10, padding: '10px 14px' }}>
            <span className="t-foot c2 semibold" style={{ display: 'block', marginBottom: 4 }}>
              Lịch sử sửa ({c.edits.length})
            </span>
            {[...c.edits].reverse().map((e, i) => (
              <div key={i} className="t-foot" style={{ padding: '3px 0' }}>
                <b className="tnum">{stamp(e.at)}</b> · {e.byName} sửa. Trước đó: <span className="tnum">{fmt(e.total)} đ</span>
                {e.diff !== null && e.diff !== undefined ? ` · ${diffText(e.diff)}` : ''}
              </div>
            ))}
          </div>
        )}
      </div>
    </Page>
  );
}
