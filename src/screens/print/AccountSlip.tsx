// In phiếu thông tin tài khoản cho khách: nhập Gmail, mật khẩu (Facebook, Zalo nếu có) → in ra máy in nhiệt ở quầy.
// Thông tin khách chỉ nằm trong bộ nhớ màn hình này: không lưu nháp, không lưu máy, tự xoá sau khi in
// hoặc khi app nằm nền quá 3 phút. Lệnh in được mã hoá trên iPhone trước khi gửi đi.
import { useEffect, useRef, useState } from 'react';
import { useSession, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { useActor } from '../shared';
import { EMPTY_SLIP, slipHtml, slipIsBlank, type AccountSlip } from '../../lib/slip';
import { ensureSlipFonts } from '../../lib/slipFonts';
import { dropJob, isOnline, jobText, PICKUP_WAIT_MS, printerState, sendSlip } from '../../lib/printing';
import { saveErrorText } from '../../lib/actions';
import { api } from '../../lib/backend';
import { vnTime } from '../../lib/time';
import type { Printer, PrintJob } from '../../lib/types';
import { PrintersScreen } from './Printers';

const PREF = (store: string) => `nv-printer-${store}`;
const CLEAR_AFTER_HIDDEN_MS = 3 * 60_000;

/** Đồng hồ nhẹ để cập nhật trạng thái máy in (bật / tắt) theo thời gian */
export function useTick(ms: number) {
  const [t, setT] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

export function usePrinters() {
  const s = useSession();
  const q = useWatch<Printer>('printers', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  return { loading: q.loading, list: [...q.data].sort((a, b) => a.createdAt - b.createdAt) };
}

export function AccountSlipScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const actor = useActor();
  const now = useTick(15_000);
  const printers = usePrinters();
  // Máy in đã chọn: app Cầu nối nào (pid) và máy in nào trên laptop đó (os), nhớ trên điện thoại
  const [choice, setChoice] = useState<{ pid: string; os?: string } | null>(() => {
    try {
      const v = localStorage.getItem(PREF(s.storeCode || ''));
      if (!v) return null;
      return v.startsWith('{') ? JSON.parse(v) : { pid: v };
    } catch {
      return null;
    }
  });
  const [slip, setSlip] = useState<AccountSlip>(EMPTY_SLIP);
  const [shown, setShown] = useState(true);
  // Số Zalo tự lấy theo số Facebook cho tới khi người nhập sửa riêng ô Zalo
  const [zaloLinked, setZaloLinked] = useState(true);

  const paired = printers.list.filter((p) => p.paired);
  const printer = paired.find((p) => p.id === choice?.pid) || paired.find((p) => isOnline(p, now)) || paired[0] || null;
  const osChoice = printer && choice?.pid === printer.id && choice.os && printer.osPrinters?.includes(choice.os) ? choice.os : printer?.osPrinter || '';
  const state = printer ? printerState(printer, now) : null;
  const blank = slipIsBlank(slip);
  const set = (k: keyof AccountSlip) => (v: string) => setSlip((x) => ({ ...x, [k]: v }));
  const clearSlip = () => {
    setSlip(EMPTY_SLIP);
    setZaloLinked(true);
  };
  const setFb = (v: string) =>
    setSlip((x) => {
      if (!zaloLinked) return { ...x, fbUser: v };
      const phone = /^\+?[\d\s.]*$/.test(v.trim());
      return { ...x, fbUser: v, zaloUser: phone ? v.replace(/[\s.]/g, '') : x.zaloUser };
    });
  const setZalo = (v: string) => {
    setZaloLinked(!v || v === slip.fbUser.replace(/[\s.]/g, ''));
    set('zaloUser')(v);
  };

  // App nằm nền lâu (khách đã đi): xoá thông tin đang nhập
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > CLEAR_AFTER_HIDDEN_MS) {
        setSlip(EMPTY_SLIP);
        setZaloLinked(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  /** Chọn máy in: mọi máy in trên các laptop đã ghép nối của kho */
  const choosePrinter = async () => {
    const options = paired.flatMap((p) => {
      const names = p.osPrinters?.length ? p.osPrinters : [p.osPrinter || ''];
      return names.map((os) => ({
        label: `${paired.length > 1 ? `${p.name} · ` : ''}${os || 'Máy in mặc định của laptop'}${os && os === p.osPrinter ? ' (mặc định)' : ''}`,
        value: JSON.stringify({ pid: p.id, os }),
        icon: (p.id === printer?.id && os === osChoice ? 'check' : 'printer') as IconName,
      }));
    });
    const items = [...options, ...(s.isManager ? [{ label: 'Cài đặt máy in phiếu…', value: '__settings', icon: 'sliders' as IconName }] : [])];
    if (!options.length) {
      if (s.isManager) nav.push(<PrintersScreen />);
      return;
    }
    const v = await ui.actions(items, printer && !printer.osPrinters?.length ? 'Cập nhật app Cầu nối trên laptop để chọn từng máy in' : 'Chọn máy in');
    if (!v) return;
    if (v === '__settings') return nav.push(<PrintersScreen />);
    const next = JSON.parse(v) as { pid: string; os: string };
    setChoice(next);
    try {
      localStorage.setItem(PREF(s.storeCode || ''), JSON.stringify(next));
    } catch {
      /* không lưu được lựa chọn cũng không sao */
    }
  };

  const print = async () => {
    if (!printer) return;
    if (!state?.ready) {
      const go = await ui.confirm(
        state?.label || 'Máy in chưa sẵn sàng',
        'Lệnh in sẽ chờ tối đa 10 phút. Hãy kiểm tra laptop ở quầy đã bật và đang mở app Nhắc việc – Cầu nối in.',
        'Vẫn gửi lệnh',
      );
      if (!go) return;
    }
    const data = slip;
    const os = osChoice && osChoice !== printer.osPrinter ? osChoice : undefined;
    ui.sheet((close) => <PrintProgress printer={printer} osName={osChoice} send={(id) => sendSlip(printer, data, actor, id, os)} close={close} onPrinted={clearSlip} />, { auto: true });
  };

  return (
    <Page
      title="In phiếu tài khoản"
      large={false}
      right={
        s.isManager ? (
          <button className="glass-btn icon" aria-label="Máy in phiếu" onClick={() => nav.push(<PrintersScreen />)}>
            <Icon name="sliders" size={19} />
          </button>
        ) : undefined
      }
      footer={
        printer ? (
          <>
            <button className="btn gray" style={{ flex: 1 }} disabled={blank} onClick={clearSlip}>
              Xoá
            </button>
            <button className="btn" style={{ flex: 2 }} onClick={print}>
              <Icon name="printer" size={19} stroke={2} />
              {blank ? 'In phiếu trống' : 'In phiếu'}
            </button>
          </>
        ) : undefined
      }
    >
      {!printers.loading && !printer ? (
        <Empty
          icon="printer"
          title="Kho chưa kết nối máy in"
          text={
            s.isManager
              ? 'Cài app Nhắc việc – Cầu nối in trên laptop nối máy in nhiệt, rồi ghép nối bằng mã 8 ký tự.'
              : 'Nhờ quản lý kết nối máy in nhiệt ở quầy với app (mục Nhân sự → Máy in phiếu).'
          }
          action={
            s.isManager ? (
              <button className="btn" onClick={() => nav.push(<PrintersScreen />)}>
                Thiết lập máy in
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Section>
            <Group>
              <Cell
                icon="printer"
                iconColor={state?.color === 'green' ? 'green' : state?.color === 'orange' ? 'orange' : 'gray'}
                title={printer?.name || 'Máy in'}
                sub={state ? (state.ready ? osChoice || 'Sẵn sàng' : state.label) : '…'}
                trailing={state ? <Pill sm color={state.color}>{state.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng'}</Pill> : undefined}
                chevron={paired.length > 1 || s.isManager}
                onClick={choosePrinter}
              />
            </Group>
          </Section>

          <Section title="Tài khoản Gmail" small>
            <Group>
              <div className="field">
                <label htmlFor="slip-email">Tài khoản</label>
                <input
                  id="slip-email"
                  className="slip-input"
                  value={slip.email}
                  onChange={(e) => set('email')(e.target.value.replace(/\s/g, ''))}
                  placeholder="tên gmail"
                  inputMode="email"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={120}
                  enterKeyHint="next"
                />
                {!slip.email.includes('@') && <span className="slip-suffix">@gmail.com</span>}
              </div>
              <SecretField id="slip-pass" label="Mật khẩu" value={slip.password} onChange={set('password')} shown={shown} onToggle={() => setShown((x) => !x)} />
            </Group>
          </Section>

          <Section title="Facebook, Zalo · không bắt buộc" small>
            <Group>
              <div className="field">
                <label htmlFor="slip-fb">Facebook</label>
                <input id="slip-fb" className="slip-input" value={slip.fbUser} onChange={(e) => setFb(e.target.value)} placeholder="SĐT hoặc email" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={120} />
              </div>
              <SecretField id="slip-fbpass" label="Mật khẩu" value={slip.fbPass} onChange={set('fbPass')} shown={shown} onToggle={() => setShown((x) => !x)} />
              <div className="field">
                <label htmlFor="slip-zalo">Zalo</label>
                <input id="slip-zalo" className="slip-input" value={slip.zaloUser} onChange={(e) => setZalo(e.target.value)} placeholder={zaloLinked ? 'Tự lấy theo SĐT Facebook' : 'Số điện thoại'} inputMode="tel" autoComplete="off" maxLength={120} />
              </div>
              <SecretField id="slip-zalopass" label="Mật khẩu" value={slip.zaloPass} onChange={set('zaloPass')} shown={shown} onToggle={() => setShown((x) => !x)} />
            </Group>
            <div className="field-hint" style={{ padding: '8px 20px 0' }}>
              Để trống ô nào thì phiếu in dòng chấm để khách tự ghi.
            </div>
          </Section>

          <Section title="Xem trước phiếu in" small>
            <SlipPreview slip={slip} />
            <div className="field-hint" style={{ padding: '10px 20px 0' }}>
              <Icon name="lock" size={13} stroke={2} /> Thông tin được mã hoá trên điện thoại, chỉ máy in của kho đọc được. App không lưu lại sau khi in.
            </div>
          </Section>
          <div style={{ height: 12 }} />
        </>
      )}
    </Page>
  );
}

/** Ô mật khẩu: hiện chữ để soát trước khi in; ẩn bằng chấm tròn khi cần. Không dùng type=password để iPhone không gợi ý lưu mật khẩu khách vào Keychain. */
function SecretField({ id, label, value, onChange, shown, onToggle }: { id: string; label: string; value: string; onChange: (v: string) => void; shown: boolean; onToggle: () => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`slip-input mono${shown ? '' : ' masked'}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Mật khẩu"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={120}
        data-lpignore="true"
      />
      <button type="button" className="slip-eye" onClick={onToggle} aria-label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>
        <Icon name={shown ? 'eye' : 'eyeOff'} size={20} />
      </button>
    </div>
  );
}

/** Xem trước đúng như bản in (cùng HTML với app Cầu nối), khổ 80mm */
export function SlipPreview({ slip }: { slip: AccountSlip }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => ensureSlipFonts(), []);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot || el.attachShadow({ mode: 'open' });
    const doc = new DOMParser().parseFromString(slipHtml(slip, ''), 'text/html');
    const css = [...doc.querySelectorAll('style')].map((x) => x.textContent || '').join('\n');
    root.innerHTML = `<style>${css}\n:host{display:block}</style>${doc.body.innerHTML}`;
  }, [slip]);
  return (
    <div className="slip-paper">
      <div ref={host} className="slip-host" />
    </div>
  );
}

type Phase = { k: 'sending' } | { k: 'track'; id: string } | { k: 'error'; text: string };

/** Gửi lệnh và theo dõi tới khi in xong */
function PrintProgress({ printer, osName, send, close, onPrinted }: { printer: Printer; osName?: string; send: (id: string) => Promise<string>; close: () => void; onPrinted: () => void }) {
  const ui = useUI();
  const [phase, setPhase] = useState<Phase>({ k: 'sending' });
  const [job, setJob] = useState<PrintJob | null>(null);
  const [late, setLate] = useState(false);
  const idRef = useRef(api().newId());
  const doneRef = useRef(false);

  const run = async () => {
    setPhase({ k: 'sending' });
    setLate(false);
    try {
      const id = await send(idRef.current);
      setPhase({ k: 'track', id });
    } catch (e) {
      // Mạng chậm: lệnh có thể đã tới máy chủ, vẫn theo dõi tiếp
      if ((e as { code?: string })?.code === 'timeout') setPhase({ k: 'track', id: idRef.current });
      else setPhase({ k: 'error', text: saveErrorText(e) });
    }
  };

  useEffect(() => {
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (phase.k !== 'track') return;
    const stop = api().watchDoc<PrintJob>(
      'printJobs',
      phase.id,
      (j) => {
        if (j) setJob(j);
      },
      () => undefined,
    );
    const t = window.setTimeout(() => setLate(true), PICKUP_WAIT_MS);
    return () => {
      stop();
      clearTimeout(t);
    };
  }, [phase]);

  // Hàm từ màn cha đổi sau mỗi lần vẽ lại: giữ bản mới nhất trong ref để hẹn giờ đóng không bị huỷ giữa chừng
  const latest = useRef({ close, onPrinted, ui });
  latest.current = { close, onPrinted, ui };
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!job || doneRef.current) return;
    if (job.status === 'done') {
      doneRef.current = true;
      latest.current.onPrinted();
      void dropJob(job.id);
      latest.current.ui.toast({ text: 'Đã in phiếu', icon: 'check', color: 'green' });
      setFinished(true);
    } else if (job.status === 'error') {
      void dropJob(job.id);
      setPhase({ k: 'error', text: job.error || 'Máy in báo lỗi' });
    }
  }, [job]);

  useEffect(() => {
    if (!finished) return;
    const t = window.setTimeout(() => latest.current.close(), 1100);
    return () => clearTimeout(t);
  }, [finished]);

  const waiting = phase.k === 'track' && (!job || job.status === 'queued');
  const done = job?.status === 'done';
  const cancel = async () => {
    if (phase.k === 'track' && waiting) await dropJob(phase.id);
    close();
  };

  return (
    <div className="print-progress">
      <div className={`pp-icon${done ? ' done' : phase.k === 'error' ? ' error' : ''}`}>
        {done ? <Icon name="check" size={34} stroke={2.6} /> : phase.k === 'error' ? <Icon name="warning" size={30} stroke={2.2} /> : <Icon name="printer" size={32} stroke={1.9} />}
        {!done && phase.k !== 'error' && <span className="pp-ring" />}
      </div>
      <div className="t-title3" style={{ marginTop: 14 }}>
        {phase.k === 'error' ? 'Chưa in được' : phase.k === 'sending' ? 'Đang gửi lệnh in…' : jobText(job)}
      </div>
      <div className="t-sub c2" style={{ marginTop: 6, maxWidth: 300 }}>
        {phase.k === 'error'
          ? phase.text
          : late && waiting
            ? `Laptop chưa nhận lệnh. Kiểm tra laptop ở quầy đã bật, có mạng và đang mở app Cầu nối in. Lệnh tự huỷ sau 10 phút.`
            : `${printer.name}${osName ? ` · ${osName}` : ''}${job?.printedAt ? ` · ${vnTime(job.printedAt)}` : ''}`}
      </div>
      <div className="row gap8" style={{ marginTop: 22, width: '100%' }}>
        {phase.k === 'error' ? (
          <>
            <button className="btn gray" style={{ flex: 1 }} onClick={close}>
              Đóng
            </button>
            <button
              className="btn"
              style={{ flex: 1 }}
              onClick={() => {
                idRef.current = api().newId();
                doneRef.current = false;
                setFinished(false);
                setJob(null);
                void run();
              }}
            >
              Thử lại
            </button>
          </>
        ) : done ? null : (
          <button className="btn gray" style={{ flex: 1 }} onClick={cancel}>
            {waiting ? 'Huỷ lệnh in' : 'Đóng'}
          </button>
        )}
      </div>
    </div>
  );
}
