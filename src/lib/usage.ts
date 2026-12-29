// Đếm số lần dùng In phiếu, Kiểm hàng, Quét – tạo mã của từng nhân viên theo ngày, để có trong Thống kê nhân viên.
// Chỉ gửi con số: không gửi nội dung phiếu, mã đã quét hay danh sách hàng. Gộp nhiều lần quét thành một lần ghi.
import { api, F } from './backend';
import { vnDate } from './time';

export const USAGE_KEYS = [
  'print_accountSlip',
  'print_contact',
  'print_installment',
  'print_cashCount',
  'print_salesReport',
  'check_sessions', // phiên Kiểm hàng đã kết thúc
  'check_qty', // số lượng hàng đã nhận trong các phiên đó
  'qr_scan', // mã mới quét / nhập vào danh sách
  'qr_gen', // mã QR / Barcode đã tạo
] as const;
export type UsageKey = (typeof USAGE_KEYS)[number];

/** usageDaily/{kho}_{ngày}_{uid} */
export type UsageDay = { id: string; storeCode: string; uid: string; date: string } & Partial<Record<UsageKey, number>>;

const PENDING = 'nv-usage';
/** Mỗi lần ghi cộng tối đa chừng này (khớp với firestore.rules) */
export const USAGE_MAX_STEP = 5000;
type Pending = Record<string, Partial<Record<UsageKey, number>>>; // "{kho}|{ngày}|{uid}" → số cần cộng

let actor: { storeCode: string; uid: string } | null = null;
let timer = 0;
let busy = false;

function read(): Pending {
  try {
    return JSON.parse(localStorage.getItem(PENDING) || '{}') as Pending;
  } catch {
    return {};
  }
}
function write(p: Pending) {
  try {
    if (Object.keys(p).length) localStorage.setItem(PENDING, JSON.stringify(p));
    else localStorage.removeItem(PENDING);
  } catch {
    /* máy hết chỗ lưu: bỏ qua, không ảnh hưởng việc đang làm */
  }
}

/** Người đang dùng app (đổi tài khoản, đổi kho thì gọi lại). Gửi nốt số còn tồn từ lần mở trước. */
export function setUsageActor(a: { storeCode: string; uid: string } | null) {
  actor = a;
  if (a) schedule(3000);
}

export function trackUsage(key: UsageKey, n = 1) {
  const step = Math.min(USAGE_MAX_STEP, Math.round(n));
  if (!actor || !(step > 0)) return;
  const id = `${actor.storeCode}|${vnDate()}|${actor.uid}`;
  const p = read();
  p[id] = { ...p[id], [key]: Math.min(USAGE_MAX_STEP, (p[id]?.[key] || 0) + step) };
  write(p);
  schedule(4000);
}

function schedule(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void flushUsage(), ms);
}

export async function flushUsage(): Promise<void> {
  if (busy || !actor) return;
  busy = true;
  try {
    for (const [key, inc] of Object.entries(read())) {
      const [storeCode, date, uid] = key.split('|');
      // Số của tài khoản khác từng dùng chung máy: chờ người đó mở lại app
      if (uid !== actor?.uid || storeCode !== actor?.storeCode) continue;
      // Bỏ khỏi hàng chờ trước khi gửi: thà thiếu một lần còn hơn đếm hai lần
      const p = read();
      delete p[key];
      write(p);
      await api()
        .set('usageDaily', `${storeCode}_${date}_${uid}`, { storeCode, date, uid, ...Object.fromEntries(Object.entries(inc).map(([k, n]) => [k, F.inc(n as number)])) }, true)
        .catch(() => undefined);
    }
  } finally {
    busy = false;
  }
}
