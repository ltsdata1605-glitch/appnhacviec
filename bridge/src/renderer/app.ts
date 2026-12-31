// Giao diện và phần nhận lệnh in của app Cầu nối.
// - Ghép nối: tạo cặp khoá (khoá riêng không xuất ra được, cất trong IndexedDB của app), gửi khoá công khai + mã ghép nối
//   lên máy chủ, nhận vé đăng nhập riêng của máy in.
// - Chạy: nghe lệnh in của đúng máy in này, nhận lệnh (giao dịch để không in trùng), giải mã, in, rồi xoá nội dung.
// Không ghi tài khoản, mật khẩu của khách ra đĩa hay nhật ký.
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, signInWithCustomToken, signOut, type User } from 'firebase/auth';
import { collection, connectFirestoreEmulator, deleteField, doc, initializeFirestore, onSnapshot, query, runTransaction, updateDoc, where, type Unsubscribe } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { keyFingerprint, newPrinterKeys, sealContext, unseal } from '../../../src/lib/printCrypto';
import { decodePrint, slipFontCss, slipHtml, withSlipFonts, SLIP_PAPER_MM, type AccountSlip, type SlipFontFile } from '../../../src/lib/slip';
import type { Printer, PrintJob } from '../../../src/lib/types';
import type { UpdateState } from '../main/updateTypes';

declare const __FIREBASE__: { apiKey: string; authDomain: string; projectId: string; appId: string };
declare const __EMULATOR__: boolean;
declare const __SLIP_FONTS__: Record<string, string>;

interface BridgeApi {
  info(): Promise<{ version: string; platform: string; deviceName: string; openAtLogin: boolean; loginItemAvailable: boolean; test: boolean }>;
  setOpenAtLogin(on: boolean): Promise<boolean>;
  listPrinters(): Promise<{ name: string; displayName: string }[]>;
  print(req: { html: string; deviceName: string; widthMm: number; pageHeightMm?: number; shiftMm?: number }): Promise<{ ok: boolean; error?: string }>;
  hide(): Promise<void>;
  onResume(cb: () => void): () => void;
  onTestPrint(cb: () => void): () => void;
  onSettingsChanged(cb: () => void): () => void;
  setBusy(busy: boolean): Promise<void>;
  update: {
    getState(): Promise<UpdateState | null>;
    check(): Promise<UpdateState | null>;
    openDownloadPage(): Promise<void>;
    onState(cb: (s: UpdateState) => void): () => void;
  };
}
const bridge = (window as unknown as { bridge: BridgeApi }).bridge;

const HEARTBEAT_MS = 60_000;
const KIND_LABEL: Record<string, string> = { accountSlip: 'Phiếu tài khoản', salesReport: 'Báo cáo khai thác', cashCount: 'Phiếu kiểm quỹ', installment: 'Phiếu trả góp', contact: 'Thông tin liên hệ' };
/** Laptop nhận lệnh trễ quá mức này (khách đã đi) thì không in nữa */
const MAX_AGE_MS = 5 * 60_000;
const FONT_CSS = slipFontCss((f: SlipFontFile) => __SLIP_FONTS__[f]);

// ---------------- Firebase ----------------
const fbApp = initializeApp(__FIREBASE__);
const auth = initializeAuth(fbApp, { persistence: indexedDBLocalPersistence });
const db = initializeFirestore(fbApp, {});
const fns = getFunctions(fbApp, 'asia-southeast1');
if (__EMULATOR__) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
}

// ---------------- Lưu trên máy ----------------
interface Pairing {
  printerId: string;
  storeCode: string;
  storeName: string;
  printerName: string;
  fingerprint: string;
}
interface LogEntry {
  at: number;
  by: string;
  ok: boolean;
  error?: string;
}

const ls = {
  get<T>(k: string): T | null {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* bỏ qua */
    }
  },
};

/** Khoá riêng của máy in: CryptoKey không xuất ra được, cất nguyên đối tượng trong IndexedDB */
const keyStore = {
  open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open('cau-noi-in', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  },
  async get(): Promise<CryptoKeyPair | null> {
    const d = await keyStore.open();
    return new Promise((resolve) => {
      const r = d.transaction('kv').objectStore('kv').get('keys');
      r.onsuccess = () => resolve((r.result as CryptoKeyPair) || null);
      r.onerror = () => resolve(null);
    });
  },
  async set(v: CryptoKeyPair | null): Promise<void> {
    const d = await keyStore.open();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('kv', 'readwrite');
      if (v) tx.objectStore('kv').put(v, 'keys');
      else tx.objectStore('kv').delete('keys');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

// ---------------- Trạng thái ----------------
type View = 'loading' | 'pair' | 'main';

/**
 * Căn lề mặc định theo hai lần in thử trên Epson TM-T82: máy in lệch phải khoảng 2,5 mm.
 * Bản 1.2.0 trở về trước mặc định 2 mm (phiếu còn lệch phải 0,5 mm). cv: phiên bản cách căn lề.
 */
interface Calib {
  shiftMm: number;
  longPage: boolean;
  cv?: number;
}
const CALIB_DEFAULT: Calib = { shiftMm: -2.5, longPage: true, cv: 2 };
function loadCalib(): Calib {
  const saved = ls.get<Calib>('calib');
  if (!saved) return { ...CALIB_DEFAULT };
  // Máy đã lưu đúng mặc định cũ (-2 mm): chuyển sang mặc định mới; đã tự chỉnh số khác thì giữ nguyên
  if (!saved.cv && saved.shiftMm === -2) return { ...saved, shiftMm: CALIB_DEFAULT.shiftMm, cv: CALIB_DEFAULT.cv };
  return { ...CALIB_DEFAULT, ...saved, cv: CALIB_DEFAULT.cv };
}
const st = {
  view: 'loading' as View,
  info: null as Awaited<ReturnType<BridgeApi['info']>> | null,
  pairing: ls.get<Pairing>('pairing'),
  keys: null as CryptoKeyPair | null,
  printers: [] as { name: string; displayName: string }[],
  osPrinter: ls.get<string>('osPrinter') || '',
  /** Căn chỉnh bản in cho máy in thật (lưu trên laptop) */
  calib: loadCalib(),
  printerDoc: null as Printer | null,
  online: navigator.onLine,
  listening: false,
  busy: false,
  error: '',
  notice: '',
  log: ls.get<LogEntry[]>('log') || [],
  update: null as UpdateState | null,
  code: '',
};

let stops: Unsubscribe[] = [];
let beat = 0;
const queue: string[] = [];
let working = false;
/** Lệnh đang chờ theo lần cập nhật gần nhất: nhận lệnh lỗi (mất mạng giữa chừng) thì thử lại */
let pending: string[] = [];

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hhmm = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const fmtCode = (raw: string) => {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
};
const printerReady = () => !!st.osPrinter && st.printers.some((p) => p.name === st.osPrinter);
const hasPrinter = (name?: string) => !!name && st.printers.some((p) => p.name === name);
/** Khổ 80mm; trang dài 297mm (khớp khổ cuộn của driver Epson) để phiếu nằm sát mép trên */
const printOpts = () => ({ widthMm: SLIP_PAPER_MM, pageHeightMm: st.calib.longPage ? 297 : 0, shiftMm: st.calib.shiftMm });

function addLog(e: LogEntry) {
  st.log = [e, ...st.log].slice(0, 30);
  ls.set('log', st.log);
}

// ---------------- Máy in của laptop ----------------
async function loadPrinters() {
  try {
    st.printers = await bridge.listPrinters();
  } catch {
    st.printers = [];
  }
  if (!printerReady()) {
    // Tự chọn máy in nhiệt Epson nếu có
    const pick = st.printers.find((p) => /TM-?T8|TM-?T|EPSON|RECEIPT|POS|80MM/i.test(`${p.name} ${p.displayName}`)) || st.printers[0];
    if (pick && !st.osPrinter) {
      st.osPrinter = pick.name;
      ls.set('osPrinter', st.osPrinter);
    }
  }
}

// ---------------- Ghép nối ----------------
async function pair(code: string) {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 8) {
    st.error = 'Mã ghép nối gồm 8 ký tự, ví dụ K7P2-9QXM';
    return render();
  }
  st.busy = true;
  st.error = '';
  render();
  try {
    const { keys, publicJwk } = await newPrinterKeys();
    const call = httpsCallable<unknown, { token: string; printerId: string; storeCode: string; storeName: string; printerName: string }>(fns, 'pairPrinter');
    const info = st.info!;
    const r = (await call({ code: clean, publicKey: publicJwk, deviceName: info.deviceName, platform: info.platform, appVersion: info.version })).data;
    await keyStore.set(keys);
    st.keys = keys;
    st.pairing = { printerId: r.printerId, storeCode: r.storeCode, storeName: r.storeName, printerName: r.printerName, fingerprint: await keyFingerprint(publicJwk) };
    ls.set('pairing', st.pairing);
    await signInWithCustomToken(auth, r.token);
    st.code = '';
    st.notice = 'Đã kết nối. Từ giờ laptop sẽ tự in phiếu khi nhân viên bấm In trên app Nhắc việc.';
  } catch (e) {
    const err = e as { code?: string; message?: string };
    st.error =
      err.code === 'functions/not-found' || err.code === 'functions/invalid-argument'
        ? err.message || 'Mã ghép nối không đúng'
        : err.code === 'functions/unavailable' || err.code === 'functions/internal' || !navigator.onLine
          ? 'Không kết nối được máy chủ. Kiểm tra mạng của laptop rồi thử lại.'
          : `Chưa kết nối được: ${err.message || err.code || 'lỗi không rõ'}`;
  } finally {
    st.busy = false;
    render();
  }
}

async function unpairLocal(reason: string) {
  stopListening();
  await signOut(auth).catch(() => undefined);
  await keyStore.set(null).catch(() => undefined);
  st.keys = null;
  st.pairing = null;
  st.printerDoc = null;
  ls.set('pairing', null);
  st.view = 'pair';
  st.error = reason;
  render();
}

// ---------------- Nhận lệnh in ----------------
function stopListening() {
  stops.forEach((s) => s());
  stops = [];
  clearInterval(beat);
  st.listening = false;
}

async function heartbeat() {
  const p = st.pairing;
  if (!p || !st.info) return;
  try {
    await updateDoc(doc(db, 'printers', p.printerId), {
      lastSeen: Date.now(),
      osPrinter: st.osPrinter || '',
      // Điện thoại chọn được máy in nào của laptop sẽ in
      osPrinters: st.printers.map((x) => x.name.slice(0, 120)).slice(0, 20),
      printerReady: printerReady(),
      appVersion: st.info.version,
      deviceName: st.info.deviceName,
      platform: st.info.platform,
    });
  } catch {
    /* mất mạng: lần sau báo tiếp */
  }
}

function startListening(user: User) {
  const p = st.pairing!;
  stopListening();
  void user.getIdTokenResult().then((t) => {
    if (t.claims.printer !== p.printerId) void unpairLocal('Vé đăng nhập không khớp máy in, hãy ghép nối lại.');
  });
  stops.push(
    onSnapshot(
      doc(db, 'printers', p.printerId),
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.exists()) {
          if (!snap.metadata.fromCache) void unpairLocal('Máy in đã bị xoá trên app Nhắc việc. Nhờ quản lý thêm lại và lấy mã mới.');
          return;
        }
        st.printerDoc = { id: snap.id, ...(snap.data() as Omit<Printer, 'id'>) };
        st.online = !snap.metadata.fromCache;
        if (st.pairing && st.printerDoc.name !== st.pairing.printerName) {
          st.pairing = { ...st.pairing, printerName: st.printerDoc.name };
          ls.set('pairing', st.pairing);
        }
        render();
      },
      (err) => {
        if (err.code === 'permission-denied') void unpairLocal('Quản lý đã ngắt kết nối laptop này hoặc đã ghép nối laptop khác. Muốn dùng lại, lấy mã ghép nối mới.');
      },
    ),
  );
  stops.push(
    onSnapshot(
      query(collection(db, 'printJobs'), where('printerId', '==', p.printerId), where('status', '==', 'queued')),
      (snap) => {
        pending = snap.docs.map((d) => d.id);
        snap.docChanges().forEach((ch) => {
          if (ch.type === 'added' && !queue.includes(ch.doc.id)) queue.push(ch.doc.id);
        });
        void drain();
      },
      () => undefined,
    ),
  );
  st.listening = true;
  void heartbeat();
  let tick = 0;
  beat = window.setInterval(() => {
    if (++tick % 2 === 0) void heartbeat();
    if (!working) {
      pending.forEach((id) => !queue.includes(id) && queue.push(id));
      void drain();
    }
  }, HEARTBEAT_MS / 2);
}

async function drain() {
  if (working) return;
  working = true;
  void bridge.setBusy(true);
  try {
    while (queue.length) await handleJob(queue.shift()!);
  } finally {
    working = false;
    void bridge.setBusy(false);
  }
}

async function handleJob(id: string) {
  const p = st.pairing;
  const keys = st.keys;
  if (!p || !keys) return;
  const ref = doc(db, 'printJobs', id);
  let job: PrintJob | null = null;
  try {
    job = await runTransaction(db, async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists()) return null;
      const d = { id: s.id, ...(s.data() as Omit<PrintJob, 'id'>) };
      if (d.status !== 'queued') return null;
      if (Date.now() - d.createdAt > MAX_AGE_MS) {
        tx.update(ref, { status: 'error', error: 'Laptop nhận lệnh quá trễ nên không in nữa. Hãy bấm In lại.', enc: deleteField(), updatedAt: Date.now() });
        return null;
      }
      tx.update(ref, { status: 'printing', updatedAt: Date.now() });
      return d;
    });
  } catch {
    return; // máy khác đã nhận hoặc mất mạng: lệnh vẫn ở hàng chờ
  }
  if (!job) return;

  let result: { ok: boolean; error?: string };
  let kindLabel = KIND_LABEL[job.kind] || 'Phiếu';
  // Người in chọn máy in trên điện thoại; không có trên laptop thì in máy in mặc định của laptop
  const device = hasPrinter(job.osPrinter) ? job.osPrinter! : st.osPrinter;
  if (!hasPrinter(device)) result = { ok: false, error: 'Laptop chưa chọn máy in hoặc máy in chưa cắm. Kiểm tra app Cầu nối in trên laptop.' };
  else {
    try {
      const payload = decodePrint(await unseal(keys.privateKey, job.enc!, sealContext(p.printerId, job.id)));
      // In đúng trang điện thoại đã xem trước (phiếu tài khoản, kiểm quỹ, khai thác); điện thoại bản cũ thì dựng phiếu tài khoản bằng mẫu đi kèm app
      const html = payload.html ? withSlipFonts(payload.html, FONT_CSS) : slipHtml(payload.slip!, FONT_CSS);
      kindLabel = payload.title;
      result = await bridge.print({ html, deviceName: device, ...printOpts() });
    } catch {
      result = { ok: false, error: 'Không mở được lệnh in (khoá không khớp). Quản lý cần ghép nối lại máy in.' };
    }
  }
  addLog({ at: Date.now(), by: `${job.createdByName} · ${kindLabel}`, ok: result.ok, error: result.error });
  render();
  try {
    await updateDoc(
      ref,
      result.ok
        ? { status: 'done', printedAt: Date.now(), updatedAt: Date.now(), enc: deleteField() }
        : { status: 'error', error: (result.error || 'Máy in báo lỗi').slice(0, 200), updatedAt: Date.now(), enc: deleteField() },
    );
  } catch {
    /* người in sẽ thấy hết giờ chờ */
  }
}

async function testPrint() {
  await loadPrinters();
  if (!printerReady()) {
    st.error = 'Chưa có máy in. Cắm máy in Epson, cài driver rồi bấm Làm mới.';
    return render();
  }
  const sample: AccountSlip = { email: 'in.thu.may.in', password: 'Il1O0o@2024', fbUser: '', fbPass: '', zaloUser: '0900000000', zaloPass: '' };
  st.busy = true;
  render();
  const r = await bridge.print({ html: slipHtml(sample, FONT_CSS), deviceName: st.osPrinter, ...printOpts() });
  st.busy = false;
  if (r.ok) st.notice = 'Đã gửi bản in thử. Kiểm tra phiếu: chữ rõ, lề hai bên đều nhau, không có khoảng trắng lớn phía trên.';
  else st.error = r.error || 'Không in được';
  void heartbeat();
  render();
}

/** Dòng trạng thái tự cập nhật (ở cuối cửa sổ) */
function updateLine(): string {
  const u = st.update;
  const v = esc(st.info?.version || '');
  if (!u || !u.enabled) return `Phiên bản ${v}`;
  if (u.phase === 'downloading') return `Phiên bản ${v} · Đang tải bản ${esc(u.version || '')} (${u.percent ?? 0}%)`;
  if (u.phase === 'ready' || u.phase === 'installing') return `Đang cài bản ${esc(u.version || '')}, app sẽ tự mở lại…`;
  if (u.phase === 'checking') return `Phiên bản ${v} · Đang kiểm tra bản mới…`;
  if (u.phase === 'up-to-date') return `Phiên bản ${v} · Đã là bản mới nhất`;
  return `Phiên bản ${v}`;
}

/** Cập nhật gặp sự cố hoặc phải cài tay: báo rõ trên cửa sổ */
function updateBanner(): string {
  const u = st.update;
  if (!u || !u.enabled) return '';
  if (u.justUpdatedFrom && st.notice === '') st.notice = `Đã tự cập nhật từ bản ${u.justUpdatedFrom} lên ${u.currentVersion}.`;
  if (u.phase === 'failed' || u.phase === 'manual') {
    return `<div class="msg warn">Có bản mới ${esc(u.version || '')} nhưng chưa tự cài được. ${esc(u.message || '')}
      <div class="row end"><button class="btn plain" id="upd-page">Tải về cài tay</button><button class="btn" id="upd-retry">Thử lại</button></div></div>`;
  }
  return '';
}

// ---------------- Giao diện ----------------
function render() {
  const root = $('#app');
  if (st.view === 'loading') {
    root.innerHTML = `<div class="center"><div class="spinner"></div></div>`;
    return;
  }
  const upd = updateBanner();
  const banner = `${upd}${st.error ? `<div class="msg error">${esc(st.error)}</div>` : ''}${st.notice ? `<div class="msg ok">${esc(st.notice)}</div>` : ''}`;

  if (st.view === 'pair') {
    root.innerHTML = `
      <header class="hero">
        <img src="icon.png" alt="" class="logo" />
        <h1>Cầu nối in</h1>
        <p>Nhận lệnh in phiếu tài khoản từ app Nhắc việc và in ra máy in nhiệt nối với laptop này.</p>
      </header>
      ${banner}
      <section class="card">
        <h2>Ghép nối với kho</h2>
        <ol class="steps">
          <li>Quản lý mở app Nhắc việc trên điện thoại: <b>tab Thêm → Máy in phiếu → Thêm máy in</b>.</li>
          <li>Nhập mã 8 ký tự hiện trên điện thoại vào ô dưới đây.</li>
        </ol>
        <form id="pair-form" autocomplete="off">
          <input id="code" class="code" maxlength="9" placeholder="XXXX-XXXX" spellcheck="false" autocapitalize="characters" value="${esc(st.code)}" ${st.busy ? 'disabled' : ''} />
          <button class="btn primary" id="pair-btn" ${st.busy ? 'disabled' : ''}>${st.busy ? '<span class="spinner sm"></span> Đang kết nối…' : 'Kết nối'}</button>
        </form>
      </section>
      <footer class="foot" id="upd-line">${updateLine()}</footer>`;
    const input = $<HTMLInputElement>('#code');
    input.addEventListener('input', () => {
      input.value = fmtCode(input.value);
      st.code = input.value;
    });
    $<HTMLFormElement>('#pair-form').addEventListener('submit', (e) => {
      e.preventDefault();
      void pair(input.value);
    });
    if (!st.busy) input.focus();
    bindCommon();
    return;
  }

  const p = st.pairing!;
  const pd = st.printerDoc;
  const ready = printerReady();
  const status = !st.online ? ['orange', 'Mất mạng: lệnh in sẽ tới khi có mạng lại'] : !ready ? ['orange', 'Chưa chọn máy in'] : ['green', 'Đang nhận lệnh in'];
  root.innerHTML = `
    <header class="head">
      <img src="icon.png" alt="" class="logo sm" />
      <div>
        <h1>${esc(pd?.name || p.printerName)}</h1>
        <p>${esc(p.storeName || `Kho ${p.storeCode}`)} · Kho ${esc(p.storeCode)}</p>
      </div>
    </header>
    <div class="status ${status[0]}"><span class="dot"></span>${esc(status[1])}</div>
    ${banner}
    <section class="card">
      <h2>Máy in trên laptop</h2>
      <div class="row">
        <select id="os-printer">${
          st.printers.length
            ? st.printers.map((x) => `<option value="${esc(x.name)}" ${x.name === st.osPrinter ? 'selected' : ''}>${esc(x.displayName)}</option>`).join('')
            : '<option value="">Chưa thấy máy in nào</option>'
        }</select>
        <button class="btn" id="refresh" title="Làm mới danh sách máy in">Làm mới</button>
      </div>
      <p class="hint">Chọn máy in nhiệt (ví dụ EPSON TM-T82 Receipt). Phiếu in khổ 80mm, máy tự cắt giấy sau mỗi phiếu.</p>
      <button class="btn primary block" id="test" ${st.busy ? 'disabled' : ''}>${st.busy ? '<span class="spinner sm"></span> Đang in…' : 'In thử'}</button>
    </section>
    <section class="card">
      <h2>Căn chỉnh bản in</h2>
      <div class="row calib">
        <span class="grow">Dịch nội dung ngang</span>
        <button class="btn" id="shift-l" aria-label="Sang trái">◀</button>
        <b class="mono shift">${st.calib.shiftMm > 0 ? '+' : ''}${st.calib.shiftMm.toFixed(1)} mm</b>
        <button class="btn" id="shift-r" aria-label="Sang phải">▶</button>
      </div>
      <p class="hint">Lề phải sát mép giấy thì bấm ◀, lề trái sát thì bấm ▶, rồi bấm In thử.</p>
      <label class="toggle" style="margin-top:10px"><input type="checkbox" id="long-page" ${st.calib.longPage ? 'checked' : ''} /> Trang dài 297 mm (khổ cuộn của driver Epson)</label>
      <p class="hint">Nên bật: phiếu nằm sát mép trên, máy tự cắt phần trắng phía dưới. Nếu máy in ra cả đoạn giấy trắng dài, tắt mục này hoặc bật "Paper Reduction: Bottom margin" trong cài đặt driver máy in.</p>
    </section>
    <section class="card">
      <h2>Đã in gần đây</h2>
      ${
        st.log.length
          ? `<ul class="log">${st.log
              .slice(0, 8)
              .map((l) => `<li><span class="t">${hhmm(l.at)}</span><span class="by">${esc(l.by || 'Nhân viên')}</span><span class="${l.ok ? 'ok' : 'bad'}">${l.ok ? 'Đã in' : esc(l.error || 'Lỗi')}</span></li>`)
              .join('')}</ul>`
          : '<p class="hint">Chưa có phiếu nào. Thông tin tài khoản của khách không được lưu ở đây.</p>'
      }
    </section>
    <section class="card">
      <label class="toggle"><input type="checkbox" id="login" ${st.info?.openAtLogin ? 'checked' : ''} ${st.info?.loginItemAvailable ? '' : 'disabled'} /> Tự mở khi bật máy (chạy nền)</label>
      <p class="hint">Mã khoá <b class="mono" id="fp">${esc(p.fingerprint)}</b>: phải trùng với mã hiện trên điện thoại khi ghép nối.</p>
      <div class="row end">
        <button class="btn plain danger" id="unpair">Ngắt kết nối máy này</button>
        <button class="btn" id="hide">Ẩn xuống khay</button>
      </div>
    </section>
    <footer class="foot"><span id="upd-line">${updateLine()}</span><br />Đóng cửa sổ app vẫn chạy nền ở khay hệ thống. App tự cập nhật khi có bản mới.</footer>`;

  const saveCalib = (patch: Partial<typeof st.calib>) => {
    st.calib = { ...st.calib, ...patch };
    st.calib.shiftMm = Math.round(Math.max(-8, Math.min(8, st.calib.shiftMm)) * 2) / 2;
    ls.set('calib', st.calib);
    render();
  };
  $('#shift-l').addEventListener('click', () => saveCalib({ shiftMm: st.calib.shiftMm - 0.5 }));
  $('#shift-r').addEventListener('click', () => saveCalib({ shiftMm: st.calib.shiftMm + 0.5 }));
  $<HTMLInputElement>('#long-page').addEventListener('change', (e) => saveCalib({ longPage: (e.target as HTMLInputElement).checked }));
  $<HTMLSelectElement>('#os-printer').addEventListener('change', (e) => {
    st.osPrinter = (e.target as HTMLSelectElement).value;
    ls.set('osPrinter', st.osPrinter);
    st.error = '';
    void heartbeat();
    render();
  });
  $('#refresh').addEventListener('click', async () => {
    await loadPrinters();
    void heartbeat();
    render();
  });
  $('#test').addEventListener('click', () => {
    st.error = '';
    st.notice = '';
    void testPrint();
  });
  $<HTMLInputElement>('#login').addEventListener('change', async (e) => {
    const on = (e.target as HTMLInputElement).checked;
    await bridge.setOpenAtLogin(on);
    st.info = await bridge.info();
  });
  $('#unpair').addEventListener('click', () => {
    if (confirm('Ngắt kết nối laptop này? Laptop sẽ không nhận lệnh in nữa. Muốn dùng lại phải lấy mã ghép nối mới.')) void unpairLocal('');
  });
  $('#hide').addEventListener('click', () => void bridge.hide());
  bindCommon();
}

function bindCommon() {
  document.getElementById('upd-page')?.addEventListener('click', () => void bridge.update.openDownloadPage());
  document.getElementById('upd-retry')?.addEventListener('click', async () => {
    st.update = (await bridge.update.check()) || st.update;
    render();
  });
}

// ---------------- Khởi động ----------------
async function boot() {
  render();
  st.info = await bridge.info();
  st.keys = await keyStore.get().catch(() => null);
  await loadPrinters();
  window.addEventListener('online', () => {
    st.online = true;
    void heartbeat();
    render();
  });
  window.addEventListener('offline', () => {
    st.online = false;
    render();
  });
  bridge.onResume(() => {
    void loadPrinters().then(heartbeat);
  });
  bridge.onTestPrint(() => void testPrint());
  bridge.onSettingsChanged(async () => {
    st.info = await bridge.info();
    render();
  });
  // Cắm, rút máy in: cập nhật danh sách định kỳ
  window.setInterval(() => void loadPrinters().then(() => st.view === 'main' && render()), 5 * 60_000);

  onAuthStateChanged(auth, (user) => {
    if (user && st.pairing && st.keys) {
      st.view = 'main';
      if (!st.listening) startListening(user);
      render();
      return;
    }
    if (user && (!st.pairing || !st.keys)) {
      void signOut(auth);
      return;
    }
    stopListening();
    st.view = 'pair';
    render();
  });
  // Tự cập nhật do tiến trình chính lo; giao diện chỉ hiện trạng thái
  const onUpdate = (u: UpdateState) => {
    const phaseChanged = u.phase !== st.update?.phase || !!u.justUpdatedFrom !== !!st.update?.justUpdatedFrom;
    st.update = u;
    // Đang tải chỉ đổi dòng phần trăm, không vẽ lại cả cửa sổ (đang gõ mã ghép nối)
    const line = document.getElementById('upd-line');
    if (!phaseChanged && line) line.innerHTML = updateLine();
    else render();
  };
  bridge.update.onState(onUpdate);
  const first = await bridge.update.getState();
  if (first) onUpdate(first);
}

void boot();
