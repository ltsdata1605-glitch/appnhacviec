/**
 * Lõi "Lấy mã PMH từ admintnb.com" (thuần, không gọi Firestore hay LINE — kiểm thử bằng tests/pmhWeb.unit.cjs).
 *
 * Luồng: nhân viên gõ "pmh" trong chat riêng → mở form LIFF → chọn loại + MĐH → vào HÀNG ĐỢI của kho →
 * máy đã đăng nhập admintnb.com (script Tampermonkey) lấy lần lượt từng yêu cầu, cách nhau ít nhất `gapSec` giây →
 * mã trả về form và chat riêng của người xin.
 *
 * Nguyên tắc với admintnb.com: đi đúng form của trang, một yêu cầu một lần, có giãn cách. Trang báo chặn, mất đăng nhập
 * hay lỗi liên tiếp thì DỪNG cả hàng đợi và báo quản lý, không tìm cách vượt qua.
 */

/** Giãn cách giữa hai lần lấy mã (giây) */
export const GAP_DEFAULT = 60;
export const GAP_MIN = 30;
export const GAP_MAX = 600;
/** Một yêu cầu giao cho máy được giữ bao lâu trước khi coi là máy bị treo */
export const LEASE_MS = 3 * 60000;
/** Số lần thử một yêu cầu khi gặp lỗi không rõ (mạng, trang không phản hồi) */
export const MAX_ATTEMPTS = 2;
/** Yêu cầu chờ quá lâu thì bỏ, để máy bật lại không lấy mã cho khách đã về */
export const QUEUE_TTL_MS = 60 * 60000;
/** Máy không liên lạc quá lâu thì coi là đang tắt (cửa sổ bị che, Chrome chỉ cho chạy 1 lần / phút) */
export const OFFLINE_MS = 3 * 60000;
/** Mỗi người được chờ cùng lúc bao nhiêu yêu cầu; cả kho bao nhiêu */
export const MAX_WAIT_PER_USER = 3;
export const MAX_WAIT_STORE = 30;
/** Bấy nhiêu lần lấy mã liên tiếp không thành công thì tự dừng */
export const FAIL_STREAK_RETRY = 3;
export const FAIL_STREAK_ORDER = 5;
/** Form đã đóng bao lâu thì bot chủ động gửi mã vào chat (tốn 1 tin) */
export const VIEW_GRACE_MS = 20000;

export type WebStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'expired';
export const isWaiting = (s?: string) => s === 'queued' || s === 'running';

// ───────────────────────── Mã đơn hàng ─────────────────────────
/** Đúng quy tắc của form trên admintnb.com: 5 số + SO + 11 số */
export const ORDER_RE = /^\d{5}SO\d{11}$/;
export const cleanOrder = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 40);
export const webReqId = (storeCode: string, orderId: string) => `${storeCode}_${orderId}`;

export const LIFF_RE = /^\d{6,20}-[A-Za-z0-9]{4,20}$/;
/** Số kênh LINE Login là phần trước dấu gạch của LIFF ID */
export const liffChannel = (liffId: string) => liffId.split('-')[0];
export const clampGap = (v: unknown) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.max(GAP_MIN, Math.min(GAP_MAX, n)) : GAP_DEFAULT;
};

// ───────────────────────── Tồn phiếu (máy chụp lại từ trang) ─────────────────────────
export interface WebItem {
  name: string;
  stock: number | null;
  expiry: string; // dd/MM
  ok: boolean; // đang chọn được trên trang
  note: string; // "Hết Phiếu", "Hết hạn", "Chờ xác nhận"
}
export interface WebGroup {
  name: string;
  items: WebItem[];
}
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Làm sạch bảng tồn do máy gửi lên: giới hạn số nhóm, số loại, độ dài */
export function cleanStock(raw: unknown): WebGroup[] | null {
  if (!Array.isArray(raw)) return null;
  const out: WebGroup[] = [];
  let total = 0;
  for (const g of raw.slice(0, 60) as Record<string, unknown>[]) {
    const name = text(g?.name, 80);
    const items: WebItem[] = [];
    for (const it of (Array.isArray(g?.items) ? g.items : []) as Record<string, unknown>[]) {
      if (total >= 400) break;
      const n = text(it?.name, 200);
      if (!n) continue;
      const stock = it.stock === null || it.stock === undefined || !Number.isFinite(Number(it.stock)) ? null : Math.max(0, Math.floor(Number(it.stock)));
      items.push({ name: n, stock, expiry: text(it.expiry, 10), ok: it.ok === true, note: text(it.note, 40) });
      total++;
    }
    if (items.length) out.push({ name: name || 'Khác', items });
  }
  return out;
}
export function findItem(stock: WebGroup[] | undefined | null, group: string, name: string): WebItem | null {
  for (const g of stock || []) if (g.name === group) for (const it of g.items) if (it.name === name) return it;
  return null;
}

// ───────────────────────── Kết quả máy báo về ─────────────────────────
export interface DeviceResult {
  ok: boolean;
  code: string;
  reused: boolean;
  message: string;
  /** Máy tự nhận định: site = trang trả lời bằng chữ; page = không thao tác được trên form; timeout = trang không phản hồi */
  kind: 'site' | 'page' | 'timeout';
}
export const CODE_RE = /^[A-Za-z0-9_-]{4,40}$/;
export function cleanResult(raw: Record<string, unknown>): DeviceResult {
  const code = String(raw.code ?? '').trim();
  const good = raw.ok === true && CODE_RE.test(code);
  const kind = raw.kind === 'page' || raw.kind === 'timeout' ? raw.kind : 'site';
  return { ok: good, code: good ? code : '', reused: raw.reused === true, message: text(raw.message, 300) || (good ? '' : 'Trang không trả mã'), kind };
}

const STOP = /đăng nhập|phiên|không có quyền|chưa được phân quyền|quá nhiều|quá nhanh|quá số lần|giới hạn|thao tác nhanh|spam|bị chặn|tạm khoá|tạm khóa|bị khoá|bị khóa|captcha|robot|xác minh|bảo trì|thử lại sau/i;
const RETRY = /không kết nối được|lỗi mạng|failed to fetch|networkerror|load failed/i;

/**
 *  stop  = trang chặn, hết đăng nhập, bảo trì: dừng cả hàng đợi, trả yêu cầu về hàng, báo quản lý
 *  retry = lỗi không rõ: thử lại một lần (trang trả lại đúng mã cũ nếu đơn đã được cấp), rồi báo lỗi
 *  order = trang từ chối riêng đơn này: báo nguyên văn cho người xin
 */
export function outcomeOf(r: DeviceResult): 'done' | 'stop' | 'retry' | 'order' {
  if (r.ok) return 'done';
  if (STOP.test(r.message)) return 'stop';
  if (r.kind !== 'site' || RETRY.test(r.message)) return 'retry';
  return 'order';
}
/** Có phải dừng vì lỗi liên tiếp không */
export const streakStop = (outcome: 'retry' | 'order', streak: number) => streak >= (outcome === 'retry' ? FAIL_STREAK_RETRY : FAIL_STREAK_ORDER);

// ───────────────────────── Hàng đợi ─────────────────────────
export interface QueueRow {
  id: string;
  status: string;
  createdAt: number;
  leaseUntil?: number;
  attempts?: number;
}
/** Còn bao lâu nữa mới được lấy mã tiếp (ms) */
export const coolLeft = (lastStartAt: number | undefined, gapSec: number, now: number) => Math.max(0, (lastStartAt || 0) + gapSec * 1000 - now);

export interface QueuePlan {
  /** Yêu cầu giao cho máy lần này (null: chưa đến lượt) */
  next: string | null;
  /** Chờ quá lâu: bỏ */
  expire: string[];
  /** Máy treo giữa chừng: trả về hàng / báo lỗi */
  requeue: string[];
  fail: string[];
}
/** Quyết định cho một lần máy hỏi việc. Mỗi lúc chỉ một yêu cầu chạy, cách lần trước ít nhất gapSec. */
export function planQueue(rows: QueueRow[], o: { now: number; gapSec: number; lastStartAt?: number; canRun: boolean }): QueuePlan {
  const plan: QueuePlan = { next: null, expire: [], requeue: [], fail: [] };
  let busy = false;
  const ready: QueueRow[] = [];
  for (const r of rows) {
    if (r.status === 'running') {
      if ((r.leaseUntil || 0) > o.now) busy = true;
      else if ((r.attempts || 0) >= MAX_ATTEMPTS) plan.fail.push(r.id);
      else {
        plan.requeue.push(r.id);
        ready.push(r);
      }
    } else if (r.status === 'queued') {
      if (o.now - r.createdAt > QUEUE_TTL_MS) plan.expire.push(r.id);
      else ready.push(r);
    }
  }
  if (!busy && o.canRun && ready.length && coolLeft(o.lastStartAt, o.gapSec, o.now) === 0) {
    plan.next = ready.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0].id;
    plan.requeue = plan.requeue.filter((id) => id !== plan.next);
  }
  return plan;
}

/** Thứ tự và thời gian chờ ước tính của một yêu cầu (1 = đang lấy hoặc kế tiếp) */
export function queuePlace(rows: QueueRow[], id: string, o: { now: number; gapSec: number; lastStartAt?: number }): { place: number; etaSec: number } | null {
  const line = rows
    .filter((r) => isWaiting(r.status))
    .sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const i = line.findIndex((r) => r.id === id);
  if (i < 0) return null;
  if (line[i].status === 'running') return { place: 1, etaSec: 10 };
  const ahead = line.slice(0, i).filter((r) => r.status === 'queued').length;
  return { place: i + 1, etaSec: Math.ceil(coolLeft(o.lastStartAt, o.gapSec, o.now) / 1000) + ahead * o.gapSec + 10 };
}

/** Bao lâu nữa máy hỏi việc lại (ms): đêm thưa để đỡ tốn */
export function pollMs(now: number, waiting: number): number {
  if (waiting > 0) return 5000;
  const h = new Date(now + 7 * 3600000).getUTCHours();
  return h >= 23 || h < 6 ? 60000 : 10000;
}

// ───────────────────────── Lệnh trong chat ─────────────────────────
/** "pmh": mở form */
export const isPmhOpen = (t: string) => /^[./!#]?(?:pmh|lấy pmh|lay pmh)$/i.test(String(t || '').normalize('NFC').trim());
/** Tin do form tự gửi vào chat khi có mã: bot trả lời thẻ mã (miễn phí) */
export const claimText = (orderId: string) => `Nhận PMH ${orderId}`;
export function parseClaimText(t: string): string | null {
  const m = String(t || '').normalize('NFC').trim().match(/^nhận pmh\s+(\d{5}SO\d{11})$/i);
  return m ? m[1].toUpperCase() : null;
}

/** Thẻ mở form (chat riêng) */
export function openFormFlex(liffId: string, storeCode: string, note?: string): Record<string, unknown> {
  return {
    type: 'flex',
    altText: 'Mở form lấy PMH',
    contents: {
      type: 'bubble',
      size: 'kilo',
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '16px',
        contents: [
          { type: 'text', text: 'Lấy phiếu mua hàng', weight: 'bold', size: 'md', color: '#0F172A' },
          { type: 'text', text: 'Chọn loại PMH, nhập mã đơn hàng rồi bấm Gửi. Mã trả về ngay trong chat này.', size: 'xs', color: '#475569', wrap: true, margin: 'sm' },
          ...(note ? [{ type: 'text', text: note, size: 'xs', color: '#B45309', wrap: true, margin: 'md' }] : []),
          { type: 'button', style: 'primary', color: '#06C755', height: 'sm', margin: 'lg', action: { type: 'uri', label: 'Mở form lấy PMH', uri: `https://liff.line.me/${liffId}?s=${encodeURIComponent(storeCode)}` } },
        ],
      },
    },
  };
}
