// In phiếu thông tin tài khoản qua máy in nhiệt nối với laptop (app "Nhắc việc – Cầu nối in").
// iPhone mã hoá nội dung bằng khoá công khai của máy in rồi đặt lệnh in lên Firestore;
// app Cầu nối nhận lệnh, giải mã, in, rồi xoá nội dung. Không lưu mật khẩu ở đâu cả.
import { api, F } from './backend';
import { seal, sealContext } from './printCrypto';
import { encodeDoc, encodeSlip, type AccountSlip } from './slip';
import type { PrintKind } from './printDocs';
import type { Printer, PrintJob } from './types';

/** App Cầu nối báo mỗi phút; quá 2,5 phút không báo coi như laptop đã tắt hoặc mất mạng */
export const ONLINE_MS = 150_000;
export const PAIR_TTL_MS = 15 * 60_000;
/** Không có laptop nhận lệnh sau chừng này thì báo cho người in */
export const PICKUP_WAIT_MS = 20_000;

export const BRIDGE_RELEASES = 'https://github.com/ltsdata1605-glitch/appnhacviec/releases/latest';
export const BRIDGE_DOWNLOAD = {
  windows: `${BRIDGE_RELEASES}/download/Cau-noi-in-Windows.exe`,
  macArm: `${BRIDGE_RELEASES}/download/Cau-noi-in-Mac-arm64.zip`,
  macIntel: `${BRIDGE_RELEASES}/download/Cau-noi-in-Mac-x64.zip`,
};

export const isOnline = (p: Printer, at = Date.now()) => !!p.paired && !!p.lastSeen && at - p.lastSeen < ONLINE_MS;

export function printerState(p: Printer, at = Date.now()): { label: string; color: 'green' | 'orange' | 'gray' | 'red'; ready: boolean } {
  if (!p.paired) return { label: 'Chưa kết nối laptop', color: 'gray', ready: false };
  if (!isOnline(p, at)) return { label: 'Laptop đang tắt hoặc mất mạng', color: 'red', ready: false };
  if (p.printerReady === false) return { label: 'Laptop chưa thấy máy in', color: 'orange', ready: false };
  return { label: 'Sẵn sàng', color: 'green', ready: true };
}

// Mã ghép nối: 8 ký tự, bỏ chữ dễ nhầm (I, O, 0, 1)
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newPairCode(): string {
  const r = globalThis.crypto.getRandomValues(new Uint8Array(8));
  return Array.from(r, (b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join('');
}
export const fmtPairCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;

export async function createPrinter(storeCode: string, uid: string, name: string): Promise<string> {
  const id = api().newId();
  const at = Date.now();
  await api().set('printers', id, { storeCode, name: name.trim().slice(0, 40), createdBy: uid, createdAt: at, updatedAt: at, paired: false });
  return id;
}

/** Tạo mã ghép nối mới cho máy in (dùng cả khi ghép lại với laptop khác) */
export async function createPairing(p: Pick<Printer, 'id' | 'storeCode'>, uid: string): Promise<{ code: string; expiresAt: number }> {
  const at = Date.now();
  const code = newPairCode();
  const expiresAt = at + PAIR_TTL_MS;
  await api().set('printerPairings', code, { storeCode: p.storeCode, printerId: p.id, createdBy: uid, createdAt: at, expiresAt });
  return { code, expiresAt };
}

export const cancelPairing = (code: string) => api().remove('printerPairings', code).catch(() => undefined);

export const renamePrinter = (p: Printer, name: string) => api().update('printers', p.id, { name: name.trim().slice(0, 40), updatedAt: Date.now() });

/** Ngắt kết nối: xoá khoá của laptop, laptop cũ mất quyền nhận lệnh ngay */
export const unpairPrinter = (p: Printer) => api().update('printers', p.id, { paired: false, pairGen: F.del(), publicKey: F.del(), updatedAt: Date.now() });

export const removePrinter = (p: Printer) => api().remove('printers', p.id);

/** Gửi phiếu tài khoản tới máy in. Trả về mã lệnh in để theo dõi. */
export function sendSlip(p: Printer, slip: AccountSlip, by: { uid: string; name: string }, id = api().newId(), osPrinter?: string): Promise<string> {
  return sendPayload(p, 'accountSlip', (at) => encodeSlip(slip, by.name, at), by, id, osPrinter);
}

/** Gửi phiếu đã dựng sẵn (kiểm quỹ, khai thác) tới máy in */
export function sendDoc(p: Printer, kind: PrintKind, title: string, html: string, by: { uid: string; name: string }, id = api().newId(), osPrinter?: string): Promise<string> {
  return sendPayload(p, kind, (at) => encodeDoc(kind, title, html, by.name, at), by, id, osPrinter);
}

async function sendPayload(p: Printer, kind: PrintKind, payload: (at: number) => string, by: { uid: string; name: string }, id: string, osPrinter?: string): Promise<string> {
  if (!p.paired || !p.publicKey) throw new Error('Máy in chưa kết nối với laptop');
  const at = Date.now();
  const enc = await seal(p.publicKey, payload(at), sealContext(p.id, id));
  await api().set('printJobs', id, {
    storeCode: p.storeCode,
    printerId: p.id,
    kind,
    createdBy: by.uid,
    createdByName: by.name.slice(0, 80),
    createdAt: at,
    status: 'queued',
    enc,
    ...(osPrinter ? { osPrinter: osPrinter.slice(0, 120) } : {}),
  });
  return id;
}

/** Huỷ lệnh chưa in hoặc dọn lệnh đã in xong (máy chủ cũng tự xoá sau 10 phút) */
export const dropJob = (id: string) => api().remove('printJobs', id).catch(() => undefined);

export function jobText(j: PrintJob | null): string {
  if (!j) return 'Đang gửi lệnh in…';
  if (j.status === 'queued') return 'Đang chờ laptop nhận lệnh…';
  if (j.status === 'printing') return 'Máy in đang in…';
  if (j.status === 'done') return 'Đã in xong';
  return j.error || 'Không in được';
}

// ---------------- Bản chạy thử (demo) ----------------
// Máy in mẫu luôn sẵn sàng; lệnh in tự chuyển "đang in" rồi "đã in" như có laptop thật.
export const DEMO_PRINTER: Printer = {
  id: 'demo-printer',
  storeCode: '1234',
  name: 'Quầy thu ngân',
  createdBy: 'u-mgr',
  createdAt: 0,
  paired: true,
  pairedAt: 0,
  pairGen: 'demo',
  publicKey: { kty: 'EC', crv: 'P-256', x: 'cIagOK8-kRHlQ_tsIuo_VSYFfF5N4sLrLCQK99GdYnw', y: 'PwxduIIdvoeRKlJsZBwmkLVlfWRc19P5ukUd-nvd4c8' },
  lastSeen: 4102444800000, // luôn trực tuyến trong bản thử
  deviceName: 'LAPTOP-QUAY',
  platform: 'win32',
  appVersion: '1.0.0',
  osPrinter: 'EPSON TM-T82 Receipt',
  osPrinters: ['EPSON TM-T82 Receipt', 'May In Nhiet 2', 'May In Thu Ngan A4'],
  printerReady: true,
};
