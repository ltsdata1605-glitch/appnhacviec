// Lấy PMH từ admintnb.com qua bot LINE: tình trạng máy, hàng đợi, lịch sử, cài đặt (docs/BOT-LINE.md). Chỉ quản lý của kho.
import { useEffect, useMemo, useState } from 'react';
import { useDoc, useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useNav } from '../../ui/Nav';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, Segmented, SkeletonList, SwipeRow } from '../../ui/controls';
import { ToggleCell } from '../shared';
import { now as clock, vnTime } from '../../lib/time';
import { errText } from '../../lib/lineBot';
import { PmhWebStatsScreen } from './PmhWebStats';
import {
  GAPS,
  GAP_DEFAULT,
  cancelPmhWeb,
  endpointUrl,
  pairPmhWeb,
  pausePmhWeb,
  resumePmhWeb,
  revokePmhWeb,
  savePmhWeb,
  scriptUrl,
  webStatus,
  type PmhWebDoc,
  type PmhWebReq,
} from '../../lib/pmhWeb';

type UI = ReturnType<typeof useUI>;
const fail = (ui: UI, e: unknown) => ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
const day = (t: number) => new Date(t).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' });
const HISTORY_DAYS = 7;

function useNow(ms: number) {
  const [now, setNow] = useState(() => clock());
  useEffect(() => {
    const t = setInterval(() => setNow(clock()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Dòng trong màn Coupon PMH */
export function PmhWebCell() {
  const s = useSession();
  const nav = useNav();
  const now = useNow(30000);
  const doc = useDoc<PmhWebDoc>('linePmhWeb', s.storeCode);
  const st = webStatus(doc.data, now);
  return <Cell icon="bolt" iconColor={st.tone} title="Lấy PMH từ admintnb.com" sub={doc.loading ? 'Đang tải' : `${st.title}. ${st.sub}`} chevron onClick={() => nav.push(<PmhWebScreen />)} />;
}

export function PmhWebScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const sc = s.storeCode;
  const now = useNow(15000);
  const doc = useDoc<PmhWebDoc>('linePmhWeb', sc);
  const [since] = useState(() => clock() - HISTORY_DAYS * 86400000);
  const reqs = useWatch<PmhWebReq>('linePmhWebReqs', sc ? [['storeCode', '==', sc], ['createdAt', '>=', since]] : null);
  const d = doc.data;
  const st = webStatus(d, now);

  const line = useMemo(
    () => reqs.data.filter((r) => r.status === 'queued' || r.status === 'running').sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || a.createdAt - b.createdAt),
    [reqs.data],
  );
  const past = useMemo(() => reqs.data.filter((r) => r.status !== 'queued' && r.status !== 'running').sort((a, b) => (b.doneAt || b.createdAt) - (a.doneAt || a.createdAt)), [reqs.data]);
  const [all, setAll] = useState(false);

  const run = async (f: () => Promise<unknown>, text: string) => {
    try {
      await f();
      ui.toast({ text, icon: 'check', color: 'green' });
    } catch (e) {
      fail(ui, e);
    }
  };
  if (!sc) return null;

  const revoke = async () => {
    if (!(await ui.confirm('Ngắt máy lấy mã?', 'Máy mất quyền nhận yêu cầu ngay, muốn dùng lại phải ghép nối.', 'Ngắt máy', true))) return;
    void run(() => revokePmhWeb(sc), 'Đã ngắt máy');
  };
  const cancel = async (r: PmhWebReq) => {
    if (!(await ui.confirm(`Huỷ yêu cầu của ${r.requesterName}?`, `MĐH ${r.orderId}. Người xin được báo qua app.`, 'Huỷ yêu cầu', true))) return;
    void run(() => cancelPmhWeb(sc, r.id), 'Đã huỷ yêu cầu');
  };

  return (
    <Page title="Lấy PMH từ admintnb.com" large={false}>
      {doc.loading ? (
        <SkeletonList rows={3} />
      ) : (
        <>
          <Section>
            <Group>
              <Cell icon={st.tone === 'red' ? 'warning' : 'bolt'} iconColor={st.tone} title={st.title} sub={st.sub} />
              {d?.liffId && (
                <ToggleCell title="Cho nhân viên lấy PMH" sub="Dán mã đơn hàng cho bot trong chat riêng" checked={!!d.enabled} onChange={(v) => void run(() => savePmhWeb(sc, { enabled: v }), v ? 'Đã bật' : 'Đã tắt')} />
              )}
              {d?.enabled &&
                (d.paused ? (
                  <Cell title="Chạy tiếp" centered onClick={() => void run(() => resumePmhWeb(sc), 'Đã chạy tiếp')} />
                ) : (
                  <Cell title="Tạm dừng" centered destructive onClick={() => void run(() => pausePmhWeb(sc), 'Đã tạm dừng')} />
                ))}
            </Group>
          </Section>

          <Section>
            <Group>
              <Cell icon="chart" iconColor="purple" title="Thống kê và phiếu chưa sử dụng" sub="Theo nhân viên, theo loại phiếu, Excel gửi admin" chevron onClick={() => nav.push(<PmhWebStatsScreen />)} />
            </Group>
          </Section>

          {line.length > 0 && (
            <Section title={`Đang chờ (${line.length})`}>
              <Group cards>
                {line.map((r) => (
                  <SwipeRow key={r.id} actions={r.status === 'queued' ? [{ label: 'Huỷ', icon: 'trash', color: 'red', onClick: () => void cancel(r) }] : []}>
                    <Cell
                      icon={r.status === 'running' ? 'bolt' : 'clock'}
                      iconColor={r.status === 'running' ? 'blue' : 'gray'}
                      title={r.name}
                      sub={`${r.requesterName} · MĐH ${r.orderId} · ${vnTime(r.createdAt)}`}
                      trailing={r.status === 'running' ? <Pill color="blue" sm>Đang lấy</Pill> : undefined}
                    />
                  </SwipeRow>
                ))}
              </Group>
            </Section>
          )}

          <Section title="Cài đặt">
            <Group>
              <Cell icon="link" iconColor="green" title="LIFF ID" sub={d?.liffId || 'Chưa nhập'} chevron onClick={() => ui.sheet((close) => <LiffSheet close={close} sc={sc} value={d?.liffId || ''} />)} />
              <Cell
                icon="laptop"
                iconColor="indigo"
                title={d?.device ? d.device.name : 'Ghép nối máy lấy mã'}
                sub={d?.device ? `Liên lạc lần cuối ${vnTime(d.device.at)} ${day(d.device.at)}` : 'Máy có Chrome, đã đăng nhập admintnb.com'}
                chevron
                onClick={() => ui.sheet((close) => <PairSheet close={close} sc={sc} replace={!!d?.device} />)}
              />
              {d?.device && <Cell title="Ngắt máy này" centered destructive onClick={() => void revoke()} />}
            </Group>
          </Section>

          <Section title="Nghỉ giữa hai lần lấy mã (giây)" footer="Mặc định 30. Yêu cầu dồn cùng lúc sẽ xếp hàng, mỗi lần chỉ lấy một mã. Trang báo chặn hoặc lỗi liên tiếp thì bot tự dừng và báo quản lý.">
            <Segmented fill value={String(d?.gapSec || GAP_DEFAULT)} onChange={(v) => void run(() => savePmhWeb(sc, { gapSec: Number(v) }), 'Đã lưu')} options={[...new Set([...GAPS, d?.gapSec || GAP_DEFAULT])].sort((a, b) => a - b).map((g) => ({ value: String(g), label: String(g) }))} />
          </Section>

          <Section title="Ai được lấy" footer="Người lấy mã phải liên kết LINE với tài khoản app của kho.">
            <Group>
              <ToggleCell title="Cho cả PG" checked={!!d?.allowPg} onChange={(v) => void run(() => savePmhWeb(sc, { allowPg: v }), 'Đã lưu')} />
            </Group>
          </Section>

          <Section title={`${HISTORY_DAYS} ngày qua`}>
            {reqs.loading ? (
              <SkeletonList rows={2} title={false} />
            ) : past.length ? (
              <Group cards>
                {(all ? past : past.slice(0, 20)).map((r) => (
                  <Cell
                    key={r.id}
                    icon={r.status === 'done' ? 'check' : 'xmark'}
                    iconColor={r.status === 'done' ? 'green' : r.status === 'cancelled' ? 'gray' : 'red'}
                    title={r.name}
                    sub={
                      <>
                        {`${r.requesterName} · MĐH ${r.orderId} · ${vnTime(r.doneAt || r.createdAt)} ${day(r.doneAt || r.createdAt)}`}
                        <br />
                        {r.status === 'done' ? `Mã ${r.code}${r.reused ? ' (đã cấp trước đó)' : ''}` : r.error || 'Đã huỷ'}
                      </>
                    }
                  />
                ))}
                {!all && past.length > 20 && <Cell title={`Xem cả ${past.length} yêu cầu`} centered onClick={() => setAll(true)} />}
              </Group>
            ) : (
              <Empty icon="tag" title="Chưa có yêu cầu nào" text="Nhân viên dán mã đơn hàng cho bot trong chat riêng để lấy mã." />
            )}
          </Section>
        </>
      )}
    </Page>
  );
}

function CopyCell({ title, value }: { title: string; value: string }) {
  const ui = useUI();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      ui.toast({ text: 'Đã chép', icon: 'copy', color: 'green' });
    } catch {
      ui.toast({ text: 'Trình duyệt không cho chép. Giữ vào dòng chữ để chép.', icon: 'xmark', color: 'red' });
    }
  };
  return <Cell icon="copy" iconColor="gray" title={title} sub={<span style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{value}</span>} onClick={() => void copy()} />;
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="t-sub" style={{ margin: 0, padding: '12px 16px 12px 34px', display: 'grid', gap: 8 }}>
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ol>
  );
}

function LiffSheet({ close, sc, value }: { close: () => void; sc: string; value: string }) {
  const ui = useUI();
  const [id, setId] = useState(value);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await savePmhWeb(sc, { liffId: id.trim() });
      ui.toast({ text: 'Đã lưu LIFF ID', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title="LIFF ID" onCancel={close} onDone={save} doneDisabled={!id.trim() || id.trim() === value} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <div style={{ padding: 12 }}>
              <input className="textarea" style={{ minHeight: 0, height: 46 }} aria-label="LIFF ID" placeholder="1234567890-AbCdEfGh" value={id} onChange={(e) => setId(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </div>
          </Group>
        </Section>
        <Section title="Cách lấy LIFF ID">
          <Group>
            <Steps
              items={[
                'Vào developers.line.biz, mở đúng Provider đang chứa bot của kho.',
                'Tạo kênh LINE Login, chọn Web app. Kênh ở Provider khác sẽ không nhận ra nhân viên.',
                'Trong kênh vừa tạo, mở mục LIFF, bấm Add. Size chọn Full.',
                'Endpoint URL dán đường dẫn bên dưới.',
                'Scopes chọn openid và chat_message.write.',
                'Lưu, chép LIFF ID dán vào ô trên. Bấm Publish để kênh chạy cho mọi nhân viên.',
              ]}
            />
            <CopyCell title="Endpoint URL" value={endpointUrl(sc)} />
          </Group>
        </Section>
      </div>
    </>
  );
}

function PairSheet({ close, sc, replace }: { close: () => void; sc: string; replace: boolean }) {
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let alive = true;
    pairPmhWeb(sc)
      .then((r) => alive && setCode(r))
      .catch((e: unknown) => alive && setFailed(errText(e)));
    return () => {
      alive = false;
    };
  }, [sc]);
  return (
    <>
      <SheetHead title={replace ? 'Đổi máy lấy mã' : 'Ghép nối máy lấy mã'} onCancel={close} onDone={close} doneLabel="Xong" />
      <div className="sheet-body">
        {failed ? (
          <Empty icon="xmark" title="Không tạo được mã" text={failed} />
        ) : !code ? (
          <SkeletonList rows={1} />
        ) : (
          <Section footer={replace ? 'Máy cũ bị ngắt khi máy mới nhập mã này. Mỗi kho chỉ dùng một máy.' : 'Mỗi kho chỉ dùng một máy. Mã dùng được một lần.'}>
            <Group>
              <div style={{ padding: 20, textAlign: 'center' }}>
                <div style={{ fontFamily: 'monospace', fontSize: 34, fontWeight: 800, letterSpacing: 4 }}>{code.code}</div>
                <div className="t-sub c2" style={{ marginTop: 8 }}>Hết hạn lúc {vnTime(code.expiresAt)}</div>
              </div>
            </Group>
          </Section>
        )}
        <Section title="Trên máy lấy mã">
          <Group>
            <Steps
              items={[
                'Cài tiện ích Tampermonkey cho Chrome, bật cho phép chạy script người dùng.',
                'Mở đường dẫn script bên dưới, bấm Install.',
                'Mở admintnb.com/pmh và đăng nhập tài khoản được cấp PMH của kho.',
                'Nhập mã ghép nối vào bảng nhỏ góc dưới bên phải.',
                'Để trang PMH ở một cửa sổ riêng, không thu nhỏ, và tắt chế độ ngủ của máy.',
              ]}
            />
            <CopyCell title="Đường dẫn script" value={scriptUrl} />
          </Group>
        </Section>
      </div>
    </>
  );
}
