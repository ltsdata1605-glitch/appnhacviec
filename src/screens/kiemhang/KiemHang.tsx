// Kiểm hàng nhận (bản điện thoại của chức năng Kiểm hàng trong app Tools): đối chiếu hàng nhận thực tế với file Excel phiếu chuyển
// kho. Quét bằng camera điện thoại (QR, mã vạch), súng quét Bluetooth (gõ như bàn phím) hoặc gõ tay. Logic quét, ghép hoá đơn,
// báo cáo và file Excel dùng chung mã của Tools (src/lib/kiemhang) nên kết quả giống hệt bản laptop. Dữ liệu lưu trên máy này.
import { StatsButton } from '../stats/StatsButton';
import { trackUsage } from '../../lib/usage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { useSession } from '../../state/session';
import { saveFiles } from '../../lib/download';
import { beep } from '../../lib/kiemhang/beep';
import type { KiemHangLine, KiemHangSession } from '../../lib/kiemhang/kiemHangData';
import { applyScan, createSession, invoiceLabel, mergeFiles, sessionTitle, setReceived, timeText, totalsOf, undoLast, unknownTotal } from '../../lib/kiemhang/kiemHangData';
import { exportSessionFile } from '../../lib/kiemhang/kiemHangExport';
import { readExcelFiles } from '../../lib/kiemhang/kiemHangFiles';
import { fromStoreText, senderText } from '../../lib/kiemhang/kiemHangReport';
import { loadCurrent, loadHistory, MAX_HISTORY, saveCurrent, saveHistory } from '../../lib/kiemhang/kiemHangStore';
import { Kpi, LineList, ResultBanner, UnknownAlert, UnknownList, type Feedback, type UnknownAlertState } from './KiemHangParts';
import { HistorySheet, ReportSheet } from './KiemHangSheets';
import { KiemHangCamera } from './KiemHangCamera';

/** Lọc danh sách. "unknown" không lọc dòng hàng mà đổi danh sách sang mã lạ. */
type StatusFilter = 'all' | 'checked' | 'notdone' | 'ok' | 'over' | 'imei' | 'unknown';

const FILTERS: { id: StatusFilter; label: string; test: (line: KiemHangLine, got: number) => boolean }[] = [
  { id: 'all', label: 'Tất cả', test: () => true },
  { id: 'checked', label: 'Đã kiểm', test: (_line, got) => got > 0 },
  { id: 'notdone', label: 'Chưa đủ', test: (line, got) => got < line.expected },
  { id: 'ok', label: 'Đủ', test: (line, got) => got === line.expected },
  { id: 'over', label: 'Thừa', test: (line, got) => got > line.expected },
  { id: 'imei', label: 'Có IMEI', test: (line) => Boolean(line.imei) },
  { id: 'unknown', label: 'Mã lạ', test: () => false },
];
/** Nút lọc cần chú ý mang màu của ô số liệu cùng tên: Chưa đủ cam, Thừa hồng, Mã lạ đỏ */
const FILTER_TONE: Partial<Record<StatusFilter, string>> = { notdone: 'orange', over: 'pink', unknown: 'red' };

const ACCEPT = '.xlsx,.xls,.xlsm,.csv';

type Toast = (opts: { text: string; icon?: 'check' | 'warning' | 'xmark' | 'info'; color?: string }) => void;

export function KiemHangScreen() {
  const s = useSession();
  const uid = s.auth?.uid || '';
  const ui = useUI();
  const toast: Toast = (o) => ui.toast(o);
  const [session, setSession] = useState<KiemHangSession | null>(null);
  const [history, setHistory] = useState<KiemHangSession[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState('');
  const [qty, setQty] = useState(1);
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [scanFocused, setScanFocused] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [invoiceFilter, setInvoiceFilter] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState('');
  const [search, setSearch] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** Mã vừa quét: các dòng của mã này lên đầu danh sách, dòng vừa cộng tô sáng. Giữ nguyên khi lần sau là mã lạ. */
  const [focusLine, setFocusLine] = useState<{ key: string; code: string } | null>(null);
  const [unknownAlert, setUnknownAlert] = useState<UnknownAlertState | null>(null);
  const [blockedTick, setBlockedTick] = useState(0);
  const [showInvoices, setShowInvoices] = useState(false);
  // Chặn quét ngay khi vừa báo mã lạ, không chờ vẽ lại (súng quét bắn rất nhanh, camera cũng gọi liên tục)
  const alertOpenRef = useRef(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const tickRef = useRef(0);
  // Giữ bản mới nhất cho các lần quét liên tiếp nhanh hơn một lần vẽ lại
  const sessionRef = useRef<KiemHangSession | null>(null);
  const historyRef = useRef<KiemHangSession[]>([]);
  const cameraRef = useRef(false);
  cameraRef.current = cameraOpen;

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadCurrent(uid), loadHistory(uid)]).then(([current, saved]) => {
      if (cancelled) return;
      sessionRef.current = current;
      historyRef.current = saved;
      setSession(current);
      setHistory(saved);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const commit = useCallback(
    (next: KiemHangSession | null) => {
      sessionRef.current = next;
      setSession(next);
      void saveCurrent(uid, next);
    },
    [uid],
  );

  const commitHistory = useCallback(
    (next: KiemHangSession[]) => {
      const trimmed = next.slice(0, MAX_HISTORY);
      historyRef.current = trimmed;
      setHistory(trimmed);
      void saveHistory(uid, trimmed);
    },
    [uid],
  );

  // Trên điện thoại không tự đưa con trỏ vào ô quét (bàn phím ảo sẽ bật lên che màn). Laptop / súng quét thì có.
  const fineInput = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
  const focusScan = useCallback(() => {
    if (fineInput && !cameraRef.current) window.setTimeout(() => scanRef.current?.focus(), 0);
  }, [fineInput]);

  const importFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const parsed = await readExcelFiles(files);
      // Phiên mới lấy tên người kiểm của lần kiểm gần nhất, sửa được
      const last = historyRef.current[0]?.checker;
      const base = sessionRef.current ?? { ...createSession(), ...(last ? { checker: last } : {}) };
      const { session: next, report } = mergeFiles(base, parsed);
      report.invalid.forEach((item) => toast({ text: `${item.fileName}: ${item.reason}`, icon: 'xmark', color: 'red' }));
      if (report.duplicates.length > 0) toast({ text: `Bỏ qua ${report.duplicates.length} hoá đơn đã nhập trước đó: ${report.duplicates.join(', ')}`, icon: 'warning', color: 'orange' });
      if (next.invoices.length === 0) return;
      commit(next);
      const notes: string[] = [];
      if (report.added.length > 0) {
        const lines = next.lines.filter((line) => report.added.includes(next.invoices.find((invoice) => invoice.transferId === line.transferId)?.invoiceNo || line.transferId));
        const units = lines.reduce((sum, line) => sum + line.expected, 0);
        notes.push(`Đã nhập ${report.added.length} hoá đơn: ${lines.length} dòng, ${units.toLocaleString('vi-VN')} sản phẩm`);
      } else if (report.summaries > 0) {
        notes.push('Đã ghép số hoá đơn từ file phiếu');
      }
      const missingDetail = next.invoices.filter((invoice) => !invoice.hasDetail);
      if (missingDetail.length > 0) notes.push(`Còn ${missingDetail.length} hoá đơn chưa có file chi tiết: ${missingDetail.map(invoiceLabel).join(', ')}`);
      if (notes.length) toast({ text: notes.join('. '), icon: missingDetail.length ? 'warning' : 'check', color: missingDetail.length ? 'orange' : 'green' });
      focusScan();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commit, focusScan],
  );

  const submitScan = useCallback(
    (raw: string) => {
      const value = raw.trim();
      if (!value) return false;
      if (alertOpenRef.current) {
        // Đang báo mã lạ: chưa xác nhận thì không nhận mã nào
        beep('error');
        setBlockedTick((n) => n + 1);
        return false;
      }
      const current = sessionRef.current;
      if (!current || current.lines.length === 0) {
        toast({ text: 'Chưa có danh sách hàng. Nhập file Excel phiếu chuyển kho trước.', icon: 'warning', color: 'orange' });
        return false;
      }
      const outcome = applyScan(current, value, { qty, pendingCode: pendingCode ?? undefined });
      commit(outcome.session);
      tickRef.current += 1;
      const shown = value.replace(/\s+/g, '').toUpperCase();
      setFeedback({ outcome, input: shown, tick: tickRef.current });
      if (outcome.line) setFocusLine({ key: outcome.line.key, code: outcome.line.code });
      if (outcome.kind === 'unknown' || outcome.kind === 'imei-unknown') {
        alertOpenRef.current = true;
        setBlockedTick(0);
        setUnknownAlert({ value: shown, kind: outcome.kind, forName: outcome.line?.name });
      }
      setPendingCode(['need-imei', 'imei-unknown', 'imei-dup'].includes(outcome.kind) ? (outcome.pendingCode ?? pendingCode) : null);
      if (outcome.kind === 'ok' || outcome.kind === 'over') setQty(1);
      beep(outcome.kind === 'ok' || outcome.kind === 'imei-ok' || outcome.kind === 'need-imei' ? 'ok' : outcome.kind === 'over' || outcome.kind === 'imei-dup' ? 'warn' : 'error');
      if (outcome.line && (statusFilter !== 'all' || invoiceFilter || groupFilter || search)) {
        // Dòng vừa quét có thể đang bị bộ lọc ẩn: bỏ lọc để thấy dòng đó
        const got = outcome.session.received[outcome.line.key] ?? 0;
        const filter = FILTERS.find((item) => item.id === statusFilter)!;
        if (!filter.test(outcome.line, got) || (invoiceFilter && invoiceFilter !== outcome.line.transferId) || (groupFilter && groupFilter !== outcome.line.group)) {
          setStatusFilter('all');
          setInvoiceFilter(null);
          setGroupFilter('');
        }
        setSearch('');
      }
      return outcome.kind === 'ok' || outcome.kind === 'imei-ok' || outcome.kind === 'need-imei';
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commit, qty, pendingCode, statusFilter, invoiceFilter, groupFilter, search],
  );

  const undo = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    const { session: next, undone } = undoLast(current);
    if (!undone) {
      toast({ text: 'Không còn lần quét nào để hoàn tác', icon: 'info' });
      return;
    }
    commit(next);
    setFeedback(null);
    setPendingCode(null);
    toast({ text: `Đã hoàn tác: ${undone.input}`, icon: 'check', color: 'green' });
    focusScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, focusScan]);

  const closeAlert = useCallback(() => {
    alertOpenRef.current = false;
    setUnknownAlert(null);
    setInput('');
    focusScan();
  }, [focusScan]);

  const setChecker = useCallback(
    (name: string) => {
      const current = sessionRef.current;
      if (current) commit({ ...current, checker: name, updatedAt: Date.now() });
    },
    [commit],
  );

  // Súng quét gõ như bàn phím: đang không gõ ở ô nào thì đưa con trỏ về ô quét để không mất mã. Ctrl/⌘+Z để hoàn tác.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"]:not(.kh-cam), [role="alertdialog"]')) return;
      const target = event.target as HTMLElement | null;
      const editable = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && (!editable || target === scanRef.current) && !scanRef.current?.value) {
        event.preventDefault();
        undo();
        return;
      }
      if (editable || event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      scanRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo]);

  const lines = useMemo(() => session?.lines ?? [], [session]);
  const received = useMemo(() => session?.received ?? {}, [session]);
  const invoiceMap = useMemo(() => new Map((session?.invoices ?? []).map((invoice) => [invoice.transferId, invoice])), [session]);
  const invoiceOf = useCallback(
    (transferId: string) => {
      const invoice = invoiceMap.get(transferId);
      return invoice ? invoiceLabel(invoice) : transferId;
    },
    [invoiceMap],
  );
  const totals = useMemo(() => totalsOf(lines, received), [lines, received]);
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of lines) counts.set(line.group, (counts.get(line.group) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [lines]);
  const scopeLines = useMemo(() => lines.filter((line) => (!invoiceFilter || line.transferId === invoiceFilter) && (!groupFilter || line.group === groupFilter)), [lines, invoiceFilter, groupFilter]);
  const searchKey = search.trim().toLowerCase();
  const shownLines = useMemo(() => {
    const filter = FILTERS.find((item) => item.id === statusFilter)!;
    return scopeLines.filter(
      (line) =>
        filter.test(line, received[line.key] ?? 0) && (!searchKey || line.code.toLowerCase().includes(searchKey) || line.name.toLowerCase().includes(searchKey) || line.imei.toLowerCase().includes(searchKey)),
    );
  }, [scopeLines, statusFilter, received, searchKey]);
  // Các dòng của mã vừa quét lên đầu danh sách (dòng vừa cộng đứng đầu), các dòng khác giữ thứ tự trong file
  const orderedLines = useMemo(() => {
    if (!focusLine) return shownLines;
    const top = shownLines.filter((line) => line.code === focusLine.code);
    if (top.length === 0) return shownLines;
    top.sort((a, b) => Number(b.key === focusLine.key) - Number(a.key === focusLine.key));
    return [...top, ...shownLines.filter((line) => line.code !== focusLine.code)];
  }, [shownLines, focusLine]);
  const shownUnknown = useMemo(() => (session?.unknown ?? []).filter((entry) => !searchKey || entry.value.toLowerCase().includes(searchKey)), [session, searchKey]);
  const nameOf = useCallback((code: string) => lines.find((line) => line.code === code)?.name ?? '', [lines]);
  const removeUnknown = useCallback(
    (value: string, type: 'code' | 'imei') => {
      const current = sessionRef.current;
      if (current) commit({ ...current, unknown: current.unknown.filter((entry) => !(entry.value === value && entry.type === type)), updatedAt: Date.now() });
    },
    [commit],
  );
  const toggleFilter = (id: StatusFilter) => setStatusFilter((current) => (current === id && id !== 'all' ? 'all' : id));

  const exportOf = async (target: KiemHangSession | null) => {
    if (!target) return;
    let file: File;
    try {
      file = await exportSessionFile(target);
    } catch (error) {
      console.error(error);
      return toast({ text: 'Không xuất được file Excel. Vui lòng thử lại.', icon: 'xmark', color: 'red' });
    }
    try {
      const r = await saveFiles([file]);
      if (r !== 'cancelled') toast({ text: 'Đã xuất Excel', icon: 'check', color: 'green' });
    } catch {
      // iPhone chặn chia sẻ vì đã quá lâu sau lần chạm: xác nhận lại để mở bảng chia sẻ
      if (!(await ui.confirm(`Đã tạo xong ${file.name}`, 'Bấm Lưu để chọn nơi lưu hoặc chia sẻ (Zalo, Tệp…).', 'Lưu'))) return;
      try {
        await saveFiles([file]);
      } catch {
        ui.alert({ title: 'Chưa xuất được', message: 'Thử lại, hoặc xuất trên máy tính.' });
      }
    }
  };

  const resetView = () => {
    setFeedback(null);
    setFocusLine(null);
    setPendingCode(null);
    setStatusFilter('all');
    setInvoiceFilter(null);
    setGroupFilter('');
    setSearch('');
  };

  const finish = () => {
    const current = sessionRef.current;
    if (!current) return;
    const got = Object.values(current.received).reduce((a, n) => a + n, 0);
    if (current.counted === undefined && current.lines.length) trackUsage('check_sessions');
    trackUsage('check_qty', got - (current.counted ?? 0));
    const done = { ...current, finishedAt: Date.now(), counted: Math.max(got, current.counted ?? 0) };
    commitHistory([done, ...historyRef.current.filter((item) => item.id !== done.id)]);
    commit(null);
    resetView();
    toast({ text: 'Đã kết thúc và lưu vào Lịch sử', icon: 'check', color: 'green' });
  };

  const reopen = (target: KiemHangSession) => {
    const current = sessionRef.current;
    const rest = historyRef.current.filter((item) => item.id !== target.id);
    // Đang kiểm dở một phiên khác thì cất phiên đó vào lịch sử, không bỏ mất
    commitHistory(current && current.lines.length > 0 ? [{ ...current, finishedAt: current.finishedAt ?? Date.now() }, ...rest] : rest);
    commit({ ...target, finishedAt: undefined });
    resetView();
    toast({ text: `Đã mở lại ${sessionTitle(target)}`, icon: 'check', color: 'green' });
    focusScan();
  };

  const openReport = (target: KiemHangSession, mode: 'view' | 'finish') => {
    const isCurrent = target.id === sessionRef.current?.id;
    // Giữ bản lúc mở: sau khi Kết thúc, phiên hiện tại về rỗng nhưng sheet còn vẽ trong lúc đóng
    const snap = isCurrent ? sessionRef.current! : target;
    ui.sheet((close) => (
      <ReportSheet
        session={snap}
        mode={mode}
        close={() => {
          close();
          focusScan();
        }}
        onExport={() => void exportOf(isCurrent ? (sessionRef.current ?? snap) : target)}
        onFinish={() => {
          close();
          finish();
        }}
        onCheckerChange={isCurrent ? setChecker : undefined}
      />
    ));
  };

  const openHistory = () =>
    ui.sheet((close) => (
      <HistorySheet
        history={historyRef.current}
        close={() => {
          close();
          focusScan();
        }}
        onOpen={(target) => {
          close();
          reopen(target);
        }}
        onExport={(target) => void exportOf(target)}
        onReport={(target) => openReport(target, 'view')}
        onDelete={(target) => commitHistory(historyRef.current.filter((item) => item.id !== target.id))}
      />
    ));

  const more = async () => {
    const v = await ui.actions(
      [
        { label: 'Thêm file Excel', icon: 'plusSquare', value: 'add' },
        { label: 'Báo cáo', icon: 'doc', value: 'report' },
        { label: 'Xuất Excel', icon: 'download', value: 'export' },
        { label: `Lịch sử${history.length ? ` (${history.length})` : ''}`, icon: 'clock', value: 'history' },
        { label: 'Kết thúc', icon: 'check', value: 'finish' },
      ],
      sessionRef.current ? sessionTitle(sessionRef.current) : undefined,
    );
    if (v === 'add') fileRef.current?.click();
    else if (v === 'report' && sessionRef.current) openReport(sessionRef.current, 'view');
    else if (v === 'export') void exportOf(sessionRef.current);
    else if (v === 'history') openHistory();
    else if (v === 'finish' && sessionRef.current) openReport(sessionRef.current, 'finish');
  };

  const hasSession = Boolean(session && session.invoices.length > 0);
  // Mở màn, hoặc vừa nhập file xong (ô quét mới hiện ra), thì sẵn sàng quét ngay
  useEffect(() => {
    if (loaded && hasSession) focusScan();
  }, [loaded, hasSession, focusScan]);
  const unknownCount = session ? unknownTotal(session) : 0;
  const percent = totals.expected ? Math.round((totals.received / totals.expected) * 100) : 0;
  const checker = session?.checker ?? '';

  const scanBar = (inCamera: boolean) => (
    <form
      className={`kh-scan${pendingCode ? ' imei' : scanFocused ? ' ready' : ''}${inCamera ? ' in-cam' : ''}`}
      onSubmit={(event) => {
        event.preventDefault();
        submitScan(input);
        setInput('');
      }}
    >
      {!inCamera && (
        <input
          ref={scanRef}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onFocus={() => setScanFocused(true)}
          onBlur={() => setScanFocused(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setInput('');
              setPendingCode(null);
            }
          }}
          aria-label="Ô quét mã sản phẩm hoặc IMEI"
          placeholder={pendingCode ? 'Quét IMEI…' : 'Mã sản phẩm hoặc IMEI…'}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          className="kh-scan-input"
        />
      )}
      <label className="kh-qty" aria-label="Số lượng cộng cho lần quét tới, tự về 1 sau mỗi lần">
        <span>SL</span>
        <input
          inputMode="numeric"
          value={String(qty)}
          aria-label="Số lượng mỗi lần quét"
          onChange={(event) => setQty(Math.max(1, Math.floor(Number(event.target.value.replace(/\D/g, '')) || 1)))}
          onFocus={(event) => event.target.select()}
        />
      </label>
      {!inCamera && (
        <button type="submit" className="btn sm kh-go">
          Nhập
        </button>
      )}
      {pendingCode && (
        <button type="button" className="btn sm tinted" onClick={() => setPendingCode(null)}>
          Bỏ chờ
        </button>
      )}
      <button type="button" className="glass-btn icon" onClick={undo} aria-label="Hoàn tác lần quét vừa rồi">
        <Icon name="undo" size={19} stroke={2.2} />
      </button>
    </form>
  );

  return (
    <Page
      title="Kiểm hàng"
      right={
        hasSession ? (
          <>
            <button className="glass-btn icon" onClick={more} aria-label="Thêm thao tác">
              <Icon name="ellipsis" size={20} stroke={2.4} />
            </button>
            <button className="glass-btn icon prominent" onClick={() => setCameraOpen(true)} aria-label="Quét bằng camera">
              <Icon name="camera" size={20} stroke={2.2} />
            </button>
          </>
        ) : (
          <StatsButton feature="check" />
        )
      }
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT}
        aria-label="Chọn file Excel phiếu chuyển kho"
        style={{ display: 'none' }}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void importFiles(files);
        }}
      />
      <div
        className="kh"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void importFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {!loaded ? null : !hasSession ? (
          <div className={`kh-landing${dragging ? ' drag' : ''}`}>
            <div className="kh-landing-icon">
              <Icon name="checklist" size={32} stroke={2} />
            </div>
            <h2>Kiểm hàng nhận</h2>
            <p>Chọn các file Excel của phiếu chuyển kho. Chọn được nhiều file cùng lúc, cả file phiếu (có số hoá đơn) lẫn file chi tiết sản phẩm.</p>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <Icon name="download" size={18} stroke={2.2} />
              Chọn file Excel
            </button>
            {history.length > 0 && (
              <button type="button" className="btn gray" onClick={openHistory}>
                <Icon name="clock" size={18} stroke={2.2} />
                Lịch sử ({history.length})
              </button>
            )}
            <small>Sau đó quét mã bằng camera, súng quét Bluetooth, hoặc gõ tay. Kết quả tự lưu trên máy này sau mỗi lần quét.</small>
          </div>
        ) : (
          <>
            {scanBar(false)}
            <ResultBanner feedback={feedback} invoiceCount={session!.invoices.length} invoiceOf={invoiceOf} />

            <div className="kh-kpis">
              <Kpi label="Theo file" value={totals.expected} tone="neutral" selected={statusFilter === 'all'} onClick={() => toggleFilter('all')} testId="kpi-theo-file" />
              <Kpi label="Đã kiểm" value={totals.received} tone="good" selected={statusFilter === 'checked'} onClick={() => toggleFilter('checked')} testId="kpi-da-kiem" />
              <Kpi label="Còn thiếu" value={totals.missing} tone="missing" selected={statusFilter === 'notdone'} onClick={() => toggleFilter('notdone')} testId="kpi-con-thieu" />
              <Kpi label="Thừa" value={totals.extra} tone="extra" selected={statusFilter === 'over'} onClick={() => toggleFilter('over')} testId="kpi-thua" />
              <Kpi label="Mã lạ" value={unknownCount} tone="unknown" selected={statusFilter === 'unknown'} onClick={() => toggleFilter('unknown')} testId="kpi-ma-la" />
            </div>
            <div className="kh-progress">
              <div className="bar" role="progressbar" aria-label="Tiến độ kiểm" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                <span className={percent === 100 && !totals.extra ? 'done' : ''} style={{ width: `${percent}%` }} />
              </div>
              <span>
                {percent}% · {totals.doneLines}/{totals.lines} dòng đủ
              </span>
            </div>

            {/* Thông tin phiên: tên, người kiểm, các hoá đơn (chạm để lọc) */}
            <div className="kh-card">
              <div className="kh-card-row">
                <div className="grow">
                  <div className="kh-kicker">Đang kiểm</div>
                  <div className="kh-title">{sessionTitle(session!)}</div>
                  <div className="kh-sub">Bắt đầu {timeText(session!.createdAt)}</div>
                </div>
                <button type="button" className="btn sm tinted" onClick={() => openReport(session!, 'view')}>
                  Báo cáo
                </button>
              </div>
              {/* Chưa nhập tên thì viền vàng để nhắc: tên này có trong báo cáo gửi người chuyển */}
              <label className={`kh-checker${checker.trim() ? '' : ' warn'}`}>
                <Icon name="person" size={17} stroke={2.1} />
                <span>Người kiểm</span>
                <input
                  value={checker}
                  onChange={(event) => setChecker(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      setChecker(checker.trim());
                      event.currentTarget.blur();
                      focusScan();
                    }
                  }}
                  onBlur={() => {
                    if (checker !== checker.trim()) setChecker(checker.trim());
                  }}
                  aria-label="Người kiểm hàng"
                  placeholder="Nhập tên người kiểm"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <div className="kh-card-actions">
                <button type="button" className="btn sm gray" onClick={() => fileRef.current?.click()}>
                  Thêm file
                </button>
                <button type="button" className="btn sm gray" onClick={() => void exportOf(sessionRef.current)}>
                  Xuất Excel
                </button>
                <button type="button" className="btn sm gray" onClick={openHistory}>
                  Lịch sử{history.length > 0 ? ` (${history.length})` : ''}
                </button>
                <button type="button" className="btn sm green" onClick={() => openReport(session!, 'finish')}>
                  Kết thúc
                </button>
              </div>
              <button type="button" className="kh-inv-toggle" onClick={() => setShowInvoices((v) => !v)} aria-expanded={showInvoices || !!invoiceFilter}>
                <span>Hoá đơn ({session!.invoices.length})</span>
                {invoiceFilter ? <b>{invoiceOf(invoiceFilter)}</b> : null}
                <Icon name={showInvoices ? 'chevronUp' : 'chevronDown'} size={16} stroke={2.2} />
              </button>
              {(showInvoices || invoiceFilter) && (
                <ul className="kh-invoices">
                  {session!.invoices.map((invoice) => {
                    const t = totalsOf(
                      lines.filter((line) => line.transferId === invoice.transferId),
                      received,
                    );
                    const p = t.expected ? Math.round((t.received / t.expected) * 100) : 0;
                    const selected = invoiceFilter === invoice.transferId;
                    const done = invoice.hasDetail && t.missing === 0 && t.extra === 0;
                    return (
                      <li key={invoice.transferId}>
                        <button type="button" aria-pressed={selected} className={`kh-inv${selected ? ' on' : ''}`} onClick={() => setInvoiceFilter(selected ? null : invoice.transferId)}>
                          <span className="kh-inv-head">
                            <b>{invoiceLabel(invoice)}</b>
                            {!invoice.hasDetail ? (
                              <span className="kh-warn">Chưa có file chi tiết</span>
                            ) : (
                              <span className={done ? 'kh-ok' : t.extra ? 'kh-bad' : 'c2'}>
                                {t.received}/{t.expected}
                                {t.extra ? ` +${t.extra}` : ''}
                              </span>
                            )}
                          </span>
                          <span className="kh-inv-meta">
                            {invoice.orderId && (
                              <span>
                                <i>MYC</i> {invoice.orderId}
                              </span>
                            )}
                            {invoice.invoiceNo && (
                              <span>
                                <i>Phiếu</i> {invoice.transferId}
                              </span>
                            )}
                            {invoice.createdAt && (
                              <span>
                                <i>Ngày tạo</i> {invoice.createdAt}
                              </span>
                            )}
                            {invoice.fromStoreName && (
                              <span>
                                <i>Kho chuyển</i> {fromStoreText(invoice)}
                              </span>
                            )}
                            {invoice.user && (
                              <span>
                                <i>Người chuyển</i> {senderText(invoice)}
                              </span>
                            )}
                          </span>
                          {invoice.hasDetail && (
                            <span className="kh-inv-bar" aria-hidden="true">
                              <span className={done ? 'done' : ''} style={{ width: `${p}%` }} />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="chip-row kh-filters" role="group" aria-label="Lọc theo kết quả">
              {FILTERS.map((filter) => {
                const count = filter.id === 'unknown' ? session!.unknown.length : scopeLines.filter((line) => filter.test(line, received[line.key] ?? 0)).length;
                const selected = statusFilter === filter.id;
                if ((filter.id === 'imei' || filter.id === 'unknown') && count === 0 && !selected) return null;
                const tone = FILTER_TONE[filter.id];
                return (
                  <button key={filter.id} type="button" aria-pressed={selected} className={`chip${selected ? ' on' : ''}${tone ? ` kh-tone-${tone}${count > 0 ? ' has' : ''}` : ''}`} onClick={() => setStatusFilter(filter.id)}>
                    {filter.label} {count}
                  </button>
                );
              })}
            </div>
            <div className="kh-tools">
              <select value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)} aria-label="Lọc theo nhóm hàng" className={`kh-select${groupFilter ? ' on' : ''}`}>
                <option value="">Tất cả nhóm hàng ({groups.length})</option>
                {groups.map(([name, count]) => (
                  <option key={name} value={name}>
                    {name || 'Chưa có nhóm'} ({count})
                  </option>
                ))}
              </select>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={statusFilter === 'unknown' ? 'Tìm mã lạ…' : 'Tìm mã, tên, IMEI…'}
                aria-label="Tìm trong danh sách"
                className="kh-search"
              />
            </div>

            {statusFilter === 'unknown' ? (
              <UnknownList entries={shownUnknown} nameOf={nameOf} onRemove={removeUnknown} />
            ) : (
              <LineList
                lines={orderedLines}
                received={received}
                invoices={invoiceMap}
                highlightKey={focusLine?.key}
                highlightTick={feedback?.tick ?? 0}
                onSetReceived={(lineKey, value) => {
                  const current = sessionRef.current;
                  if (current) commit(setReceived(current, lineKey, value));
                }}
              />
            )}
          </>
        )}
        {dragging && hasSession && <div className="kh-drop">Thả file để thêm hoá đơn vào phiên đang kiểm</div>}
      </div>

      {cameraOpen && hasSession && (
        <KiemHangCamera
          onCode={(code) => submitScan(code)}
          blocked={() => alertOpenRef.current}
          onClose={() => {
            setCameraOpen(false);
            focusScan();
          }}
        >
          <ResultBanner feedback={feedback} invoiceCount={session!.invoices.length} invoiceOf={invoiceOf} compact />
          <div className="kh-cam-stats">
            <span>
              Đã kiểm <b>{totals.received.toLocaleString('vi-VN')}</b>/{totals.expected.toLocaleString('vi-VN')}
            </span>
            <span className={totals.missing ? 'kh-warn' : ''}>
              Thiếu <b>{totals.missing.toLocaleString('vi-VN')}</b>
            </span>
            <span className={totals.extra ? 'kh-bad' : ''}>
              Thừa <b>{totals.extra.toLocaleString('vi-VN')}</b>
            </span>
            <span className={unknownCount ? 'kh-bad' : ''}>
              Mã lạ <b>{unknownCount}</b>
            </span>
          </div>
          {scanBar(true)}
          <CameraManual onSubmit={(code) => submitScan(code)} />
        </KiemHangCamera>
      )}

      {unknownAlert && (
        <UnknownAlert
          alert={unknownAlert}
          invoiceCount={session?.invoices.length ?? 0}
          hasTypedInput={() => Boolean(scanRef.current?.value.trim())}
          onBlocked={() => setInput('')}
          onConfirm={closeAlert}
          blockedTick={blockedTick}
          onDiscard={() => {
            undo();
            closeAlert();
          }}
        />
      )}
    </Page>
  );
}

/** Nhập mã bằng tay ngay trong màn camera: mã vạch mờ, rách thì vẫn nhập được */
function CameraManual({ onSubmit }: { onSubmit: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  if (!open)
    return (
      <button type="button" className="btn gray kh-cam-manual-btn" onClick={() => setOpen(true)}>
        Nhập mã tay
      </button>
    );
  return (
    <form
      className="kh-cam-manual"
      onSubmit={(e) => {
        e.preventDefault();
        if (!code.trim()) return;
        onSubmit(code);
        setCode('');
      }}
    >
      <input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="Gõ mã rồi bấm Thêm" aria-label="Mã sản phẩm hoặc IMEI" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go" />
      <button type="submit" className="btn sm" disabled={!code.trim()}>
        Thêm
      </button>
    </form>
  );
}
