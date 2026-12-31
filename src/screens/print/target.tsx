// Dùng chung cho mọi lệnh in qua máy in nhiệt: chọn máy in, xem trước, gửi lệnh và theo dõi tới khi in xong.
import { useEffect, useRef, useState } from 'react';
import { useSession, useWatch } from '../../state/session';
import { useOptionalNav, type NavApi } from '../../ui/Nav';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Group, Pill, Section } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { useActor } from '../shared';
import { ensureSlipFonts } from '../../lib/slipFonts';
import { dropJob, isOnline, jobText, PICKUP_WAIT_MS, printerState, sendDoc } from '../../lib/printing';
import { saveErrorText } from '../../lib/actions';
import { api } from '../../lib/backend';
import { vnTime } from '../../lib/time';
import { trackUsage } from '../../lib/usage';
import type { PrintKind } from '../../lib/printDocs';
import type { Printer, PrintJob } from '../../lib/types';
import { PrintersScreen } from './Printers';

const PREF = (store: string) => `nv-printer-${store}`;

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

/** Máy in đang chọn (laptop nào, máy in nào trên laptop đó), nhớ trên điện thoại, dùng chung cho mọi loại phiếu */
export function usePrintTarget(openSettings?: () => void) {
  const s = useSession();
  const ui = useUI();
  // Trong bảng trượt (sheet) không có ngăn điều hướng: nơi mở bảng truyền cách mở cài đặt vào
  const nav = useOptionalNav();
  const settings = openSettings || (nav ? () => nav.push(<PrintersScreen />) : null);
  const now = useTick(15_000);
  const printers = usePrinters();
  const [choice, setChoice] = useState<{ pid: string; os?: string } | null>(() => {
    try {
      const v = localStorage.getItem(PREF(s.storeCode || ''));
      if (!v) return null;
      return v.startsWith('{') ? JSON.parse(v) : { pid: v };
    } catch {
      return null;
    }
  });
  const paired = printers.list.filter((p) => p.paired);
  const printer = paired.find((p) => p.id === choice?.pid) || paired.find((p) => isOnline(p, now)) || paired[0] || null;
  const osChoice = printer && choice?.pid === printer.id && choice.os && printer.osPrinters?.includes(choice.os) ? choice.os : printer?.osPrinter || '';
  const state = printer ? printerState(printer, now) : null;

  /** Chọn máy in: mọi máy in trên các laptop đã ghép nối của kho */
  const choose = async () => {
    const options = paired.flatMap((p) => {
      const names = p.osPrinters?.length ? p.osPrinters : [p.osPrinter || ''];
      return names.map((os) => ({
        label: `${paired.length > 1 ? `${p.name} · ` : ''}${os || 'Máy in mặc định của laptop'}${os && os === p.osPrinter ? ' (mặc định)' : ''}`,
        value: JSON.stringify({ pid: p.id, os }),
        icon: (p.id === printer?.id && os === osChoice ? 'check' : 'printer') as IconName,
      }));
    });
    const items = [...options, ...(s.isManager && settings ? [{ label: 'Cài đặt máy in phiếu…', value: '__settings', icon: 'sliders' as IconName }] : [])];
    if (!options.length) {
      if (s.isManager) settings?.();
      return;
    }
    const v = await ui.actions(items, printer && !printer.osPrinters?.length ? 'Chuyển laptop sang app Tools để chọn từng máy in' : 'Chọn máy in');
    if (!v) return;
    if (v === '__settings') return settings?.();
    const next = JSON.parse(v) as { pid: string; os: string };
    setChoice(next);
    try {
      localStorage.setItem(PREF(s.storeCode || ''), JSON.stringify(next));
    } catch {
      /* không lưu được lựa chọn cũng không sao */
    }
  };

  /** Máy in chưa sẵn sàng: hỏi có gửi lệnh chờ không */
  const confirmReady = async () => {
    if (!printer) return false;
    if (state?.ready) return true;
    return ui.confirm(
      state?.label || 'Máy in chưa sẵn sàng',
      'Lệnh in sẽ chờ tối đa 10 phút. Hãy kiểm tra laptop ở quầy đã bật và đang mở app Tools (hoặc app Cầu nối in cũ).',
      'Vẫn gửi lệnh',
    );
  };

  /** Máy in trên laptop gửi kèm lệnh (bỏ trống nếu là máy in mặc định của laptop) */
  const osForJob = osChoice && printer && osChoice !== printer.osPrinter ? osChoice : undefined;
  return { loading: printers.loading, paired, printer, osChoice, osForJob, state, choose, confirmReady };
}

export type PrintTarget = ReturnType<typeof usePrintTarget>;

/** Dòng máy in: chạm để chọn máy in khác */
export function PrinterRow({ t }: { t: PrintTarget }) {
  const s = useSession();
  const { printer, state, osChoice, paired } = t;
  return (
    <Cell
      icon="printer"
      iconColor={state?.color === 'green' ? 'green' : state?.color === 'orange' ? 'orange' : 'gray'}
      title={printer?.name || 'Máy in'}
      sub={state ? (state.ready ? osChoice || 'Sẵn sàng' : state.label) : '…'}
      trailing={state ? <Pill sm color={state.color}>{state.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng'}</Pill> : undefined}
      chevron={paired.length > 0 || s.isManager}
      onClick={t.choose}
    />
  );
}

/** Xem trước đúng như bản in (cùng HTML với bản in trên laptop), khổ 80mm */
export function HtmlPreview({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => ensureSlipFonts(), []);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot || el.attachShadow({ mode: 'open' });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const css = [...doc.querySelectorAll('style')].map((x) => x.textContent || '').join('\n');
    root.innerHTML = `<style>${css}\n:host{display:block}</style>${doc.body.innerHTML}`;
  }, [html]);
  return (
    <div className="slip-paper">
      <div ref={host} className="slip-host" />
    </div>
  );
}

/** Bảng in phiếu (kiểm quỹ, khai thác): chọn máy in, xem trước, bấm In */
/** Mở bảng in phiếu dựng sẵn (kiểm quỹ, khai thác) từ một màn hình */
export function openPrintDoc(ui: ReturnType<typeof useUI>, nav: NavApi | null, kind: PrintKind, title: string, html: string) {
  ui.sheet((c) => <PrintDocSheet kind={kind} title={title} html={html} close={c} onSetup={nav ? () => nav.push(<PrintersScreen />) : undefined} />);
}

export function PrintDocSheet({ kind, title, html, close, onSetup }: { kind: PrintKind; title: string; html: string; close: () => void; onSetup?: () => void }) {
  const s = useSession();
  const actor = useActor();
  const setup = onSetup
    ? () => {
        close();
        onSetup();
      }
    : undefined;
  const t = usePrintTarget(setup);
  const [sending, setSending] = useState(false);
  const print = async () => {
    if (!t.printer || !(await t.confirmReady())) return;
    setSending(true);
  };
  if (sending && t.printer) {
    const p = t.printer;
    const os = t.osForJob;
    return <PrintProgress printer={p} osName={t.osChoice} doneText="Đã in" send={(id) => sendDoc(p, kind, title, html, actor, id, os)} close={close} onPrinted={() => undefined} />;
  }
  return (
    <>
      <SheetHead title={`In ${title.toLowerCase()}`} onCancel={close} onDone={t.printer ? print : undefined} doneLabel="In" />
      <div className="sheet-body">
        {!t.loading && !t.printer ? (
          <div className="t-sub c2 center" style={{ padding: '24px 24px 8px' }}>
            Kho chưa kết nối máy in nhiệt.{' '}
            {s.isManager && setup ? (
              <button className="btn plain sm" onClick={setup}>
                Thiết lập máy in
              </button>
            ) : (
              'Nhờ quản lý kết nối máy in ở mục Nhân sự → Máy in phiếu.'
            )}
          </div>
        ) : (
          <Section>
            <Group>
              <PrinterRow t={t} />
            </Group>
          </Section>
        )}
        <Section title="Xem trước bản in" small>
          <HtmlPreview html={html} />
        </Section>
        <div style={{ height: 16 }} />
      </div>
    </>
  );
}

type Phase = { k: 'sending' } | { k: 'track'; id: string } | { k: 'error'; text: string };

/** Gửi lệnh và theo dõi tới khi in xong */
export function PrintProgress({ printer, osName, send, close, onPrinted, doneText = 'Đã in phiếu' }: { printer: Printer; osName?: string; send: (id: string) => Promise<string>; close: () => void; onPrinted: () => void; doneText?: string }) {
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
      trackUsage(`print_${job.kind}`);
      void dropJob(job.id);
      latest.current.ui.toast({ text: doneText, icon: 'check', color: 'green' });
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
            ? `Laptop chưa nhận lệnh. Kiểm tra laptop ở quầy đã bật, có mạng và đang mở app Tools (hoặc app Cầu nối in cũ). Lệnh tự huỷ sau 10 phút.`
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
