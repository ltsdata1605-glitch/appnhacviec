// Thống kê PMH lấy từ admintnb.com: theo nhân viên, theo loại phiếu, và danh sách phiếu chưa sử dụng để gửi admin hoàn. Chỉ quản lý của kho.
import { useMemo, useState } from 'react';
import { useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, Segmented, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { addDays, dm, dmy, now as clock, vnAt, vnDate, vnTime } from '../../lib/time';
import { errText } from '../../lib/lineBot';
import { saveFiles } from '../../lib/download';
import { xlsxFile } from '../../lib/scanExport';
import { returnPmhWeb, type PmhWebReq } from '../../lib/pmhWeb';
import { isPast, staffStats, typeLabel, typeStats, unusedWorkbook, type PmhWebReturn, type StaffRow } from '../../lib/pmhWebStats';
import { RangeSheet } from '../cash/CashHistory';

type Tab = 'staff' | 'type' | 'unused';
type Period = 'today' | 'yesterday' | 'custom' | '7' | '30' | '90';
const LABEL: Record<Exclude<Period, 'custom'>, string> = { today: 'Hôm nay', yesterday: 'Hôm qua', '7': '7 ngày', '30': '30 ngày', '90': '90 ngày' };
const when = (t: number) => `${vnTime(t)} ${dm(t)}`;

export function PmhWebStatsScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode || '';
  const [tab, setTab] = useState<Tab>('staff');
  const [period, setPeriod] = useState<Period>('today');
  const [custom, setCustom] = useState(() => ({ from: vnDate(), to: vnDate() }));
  const [now] = useState(() => clock());
  const today = vnDate(now);
  const { from, to } = period === 'custom' ? custom : period === 'today' ? { from: today, to: today } : period === 'yesterday' ? { from: addDays(today, -1), to: addDays(today, -1) } : { from: addDays(today, 1 - Number(period)), to: today };
  const periodLabel = period === 'custom' ? (from === to ? dmy(from) : `${dm(from)} – ${dmy(to)}`) : LABEL[period];

  // Yêu cầu có thể chờ tới 60 phút mới có mã: lấy dư một giờ rồi lọc theo giờ có mã
  const reqs = useWatch<PmhWebReq>('linePmhWebReqs', sc && tab !== 'unused' ? [['storeCode', '==', sc], ['createdAt', '>=', vnAt(from) - 3600000]] : null);
  const backs = useWatch<PmhWebReturn>('linePmhWebReturns', sc ? [['storeCode', '==', sc]] : null);
  const inPeriod = (t?: number) => !!t && vnDate(t) >= from && vnDate(t) <= to;
  const used = useMemo(() => reqs.data.filter((r) => r.status === 'done' && inPeriod(r.doneAt)), [reqs.data, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const wrong = useMemo(() => backs.data.filter((r) => inPeriod(r.cancelledAt)), [backs.data, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const unused = useMemo(() => backs.data.filter((r) => r.status === 'unused').sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity) || a.cancelledAt - b.cancelledAt), [backs.data]);
  const returned = useMemo(() => backs.data.filter((r) => r.status === 'returned').sort((a, b) => (b.returnedAt || 0) - (a.returnedAt || 0)), [backs.data]);
  const staff = useMemo(() => staffStats(used, wrong), [used, wrong]);
  const types = useMemo(() => typeStats(used, wrong, unused), [used, wrong, unused]);
  const [busy, setBusy] = useState(false);
  const loading = backs.loading || (tab !== 'unused' && reqs.loading);

  const pickDays = () =>
    ui.sheet((close) => (
      <RangeSheet
        from={custom.from}
        to={custom.to}
        close={close}
        onDone={(v) => {
          setCustom(v);
          setPeriod('custom');
        }}
      />
    ));

  const mark = async (list: PmhWebReturn[], back = false) => {
    setBusy(true);
    try {
      const r = await returnPmhWeb(sc, list.map((x) => x.id), back);
      ui.toast({ text: `${back ? 'Đã đưa lại' : 'Đã chuyển'} ${r.changed} phiếu${r.skipped ? `, ${r.skipped} phiếu vừa có thay đổi nên giữ nguyên` : ''}`, icon: 'check', color: 'green' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const askMark = async (list: PmhWebReturn[]) => {
    const n = list.length;
    if (await ui.confirm(`Đã gửi admin hoàn ${n} phiếu?`, 'Bot sẽ không đưa các phiếu này cho nhân viên nữa, tránh hai nơi cùng dùng một mã.', 'Đã gửi admin')) await mark(list);
  };
  const exportExcel = async () => {
    setBusy(true);
    let sent = false;
    try {
      const f = unusedWorkbook(unused, sc, clock());
      sent = (await saveFiles([xlsxFile(f.bytes, f.fileName)])) !== 'cancelled';
    } catch (e) {
      console.error('Xuất Excel PMH chưa sử dụng', e);
      ui.toast({ text: 'Không xuất được file, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
    if (sent) await askMark(unused);
  };

  const openStaff = (r: StaffRow) =>
    ui.sheet((close) => (
      <>
        <SheetHead title={r.name} onCancel={close} />
        <div className="sheet-body">
          {r.wrong.length > 0 && (
            <Section title={`Lấy sai (${r.wrong.length})`}>
              <Group>
                {r.wrong.map((x) => (
                  <Cell key={x.id} title={typeLabel(x.name)} sub={`Mã ${x.code} · MĐH ${x.orderId}`} detail={<span style={{ fontSize: 13 }}>{when(x.cancelledAt)}</span>} />
                ))}
              </Group>
            </Section>
          )}
          {r.used.length > 0 && (
            <Section title={`Đã dùng (${r.used.length})`} footer={periodLabel}>
              <Group>
                {[...r.used]
                  .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0))
                  .map((x) => (
                    <Cell key={x.id} title={typeLabel(x.name)} sub={`Mã ${x.code} · MĐH ${x.orderId}`} detail={<span style={{ fontSize: 13 }}>{when(x.doneAt || x.createdAt)}</span>} />
                  ))}
              </Group>
            </Section>
          )}
        </div>
      </>
    ));

  const kpis: [string, number, string][] = [
    ['Đã dùng', used.length, 'blue'],
    ['Lấy sai', wrong.length, 'red'],
    tab === 'staff' ? ['Nhân viên', staff.length, 'green'] : ['Chưa sử dụng', unused.length, 'orange'],
  ];
  const empty = <Empty icon="tag" title="Chưa có phiếu nào" text={`${periodLabel}: chưa có ai lấy PMH qua bot.`} />;

  return (
    <Page
      title="Thống kê PMH"
      headerExtra={
        <div style={{ margin: '0 16px 8px' }}>
          <Segmented
            fill
            value={tab}
            onChange={setTab}
            options={[
              { value: 'staff', label: 'Nhân viên' },
              { value: 'type', label: 'Loại phiếu' },
              { value: 'unused', label: 'Chưa sử dụng' },
            ]}
          />
        </div>
      }
    >
      {tab !== 'unused' && (
        <Section>
          <div className="chip-row">
            {(['today', 'yesterday', 'custom', '7', '30', '90'] as const).map((k) =>
              k === 'custom' ? (
                <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={pickDays}>
                  <Icon name="calendar" size={16} />
                  {period !== 'custom' ? 'Chọn ngày' : from === to ? dm(from) : `${dm(from)} – ${dm(to)}`}
                </button>
              ) : (
                <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={() => setPeriod(k)}>
                  {LABEL[k]}
                </button>
              ),
            )}
          </div>
        </Section>
      )}
      {loading ? (
        <SkeletonList rows={4} />
      ) : tab === 'unused' ? (
        <>
          {!unused.length ? (
            <Empty icon="tag" title="Không có phiếu chưa sử dụng" text="Nhân viên lấy sai loại thì nhắn bot: huy + mã đơn hàng. Phiếu đó sẽ nằm ở đây." />
          ) : (
            <>
              <Section footer="Nhân viên nhắn csd cho bot để xem các loại này, gửi mã đơn hàng để lấy. Phiếu đã gửi admin thì bot không đưa ra nữa.">
                <Group>
                  <Cell icon="download" iconColor="green" title="Xuất Excel gửi admin" sub={`${unused.length} phiếu, kèm mã PMH và MĐH đã lấy`} chevron onClick={() => !busy && void exportExcel()} />
                  <Cell title="Đã gửi admin hoàn tất cả" centered onClick={() => !busy && void askMark(unused)} />
                </Group>
              </Section>
              <Section title={`Chưa sử dụng (${unused.length})`}>
                <Group cards>
                  {unused.map((r) => (
                    <SwipeRow key={r.id} actions={[{ label: 'Đã gửi', icon: 'check', color: 'blue', onClick: () => void askMark([r]) }]}>
                      <Cell
                        title={typeLabel(r.name)}
                        sub={
                          <>
                            {`Mã ${r.code} · MĐH ${r.siteOrderId}`}
                            <br />
                            {`${r.requesterName} lấy sai, huỷ ${when(r.cancelledAt)}`}
                          </>
                        }
                        trailing={
                          isPast(r, now) ? (
                            <Pill color="red" sm>Hết hạn</Pill>
                          ) : r.reused ? (
                            <Pill color="orange" sm>Kiểm tra loại</Pill>
                          ) : r.expiry ? (
                            <Pill sm>{`Hạn ${r.expiry}`}</Pill>
                          ) : undefined
                        }
                      />
                    </SwipeRow>
                  ))}
                </Group>
              </Section>
            </>
          )}
          {returned.length > 0 && (
            <Section title={`Đã gửi admin hoàn (${returned.length})`} footer="Vuốt sang trái để đưa phiếu trở lại danh sách chưa sử dụng.">
              <Group cards>
                {returned.slice(0, 50).map((r) => (
                  <SwipeRow key={r.id} actions={[{ label: 'Đưa lại', icon: 'undo', color: 'orange', onClick: () => void mark([r], true) }]}>
                    <Cell title={typeLabel(r.name)} sub={`Mã ${r.code} · ${r.returnedByName || ''} ${r.returnedAt ? when(r.returnedAt) : ''}`} />
                  </SwipeRow>
                ))}
              </Group>
            </Section>
          )}
        </>
      ) : (
        <>
          <Section>
            <Group cards>
              <div style={{ display: 'flex', padding: '6px 0' }}>
                {kpis.map(([l, n, c]) => (
                  <div key={l} style={{ flex: 1, textAlign: 'center', padding: '8px 4px' }}>
                    <div style={{ fontSize: 22, fontWeight: 800, color: `var(--${c})` }}>{n}</div>
                    <div style={{ fontSize: 12, color: 'var(--label-2)' }}>{l}</div>
                  </div>
                ))}
              </div>
            </Group>
          </Section>
          {tab === 'staff' ? (
            !staff.length ? (
              empty
            ) : (
              <Section title={`Nhân viên (${staff.length})`} footer="Đã dùng: mã đã giao và không bị huỷ. Lấy sai: mã đã lấy rồi phải huỷ, tính cho người chọn sai loại. Bấm tên để xem từng mã.">
                <div className="card pmh-table web-staff">
                  <div className="pmh-tr pmh-th">
                    <span>Nhân viên</span>
                    <span>Loại phiếu</span>
                    <span>Dùng</span>
                    <span>Sai</span>
                  </div>
                  {staff.map((r) => (
                    <button key={r.uid} className="pmh-tr" onClick={() => openStaff(r)}>
                      <span className="pmh-name">{r.name}</span>
                      <span className="pmh-prods">
                        {r.types.map((t) => (
                          <span key={t.key}>
                            {typeLabel(t.name)}
                            {t.used > 1 && <b> ×{t.used}</b>}
                            {t.wrong > 0 && <em> sai{t.wrong > 1 ? ` ×${t.wrong}` : ''}</em>}
                          </span>
                        ))}
                      </span>
                      <span className="pmh-num">{r.used.length}</span>
                      <span className={`pmh-num${r.wrong.length ? ' bad' : ''}`}>{r.wrong.length}</span>
                    </button>
                  ))}
                  <div className="pmh-tr pmh-total">
                    <span>Tổng</span>
                    <span />
                    <span className="pmh-num">{used.length}</span>
                    <span className="pmh-num">{wrong.length}</span>
                  </div>
                </div>
              </Section>
            )
          ) : !types.length ? (
            empty
          ) : (
            <Section title={`Loại phiếu (${types.length})`} footer={`Đã dùng và lấy sai tính trong khoảng đang xem (${periodLabel}). Chưa dùng là số phiếu đang có lúc này.`}>
              <div className="card pmh-table web-type">
                <div className="pmh-tr pmh-th">
                  <span>Loại phiếu</span>
                  <span>Dùng</span>
                  <span>Sai</span>
                  <span>Chưa dùng</span>
                </div>
                {types.map((r) => (
                  <div key={r.key} className="pmh-tr">
                    <span className="pmh-name">
                      {typeLabel(r.name)}
                      <small>{r.group}</small>
                    </span>
                    <span className="pmh-num">{r.used}</span>
                    <span className={`pmh-num${r.wrong ? ' bad' : ''}`}>{r.wrong}</span>
                    <span className="pmh-num">{r.left}</span>
                  </div>
                ))}
                <div className="pmh-tr pmh-total">
                  <span>Tổng</span>
                  <span className="pmh-num">{used.length}</span>
                  <span className="pmh-num">{wrong.length}</span>
                  <span className="pmh-num">{unused.length}</span>
                </div>
              </div>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}
