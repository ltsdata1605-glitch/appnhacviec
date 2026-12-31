/**
 * Lõi "Lấy mã PMH từ admintnb.com" (thuần, không gọi Firestore hay LINE — kiểm thử bằng tests/pmhWeb.unit.cjs).
 *
 * Luồng chính: nhân viên dán MĐH vào chat riêng → chạm loại PMH → vào HÀNG ĐỢI của kho →
 * máy đã đăng nhập admintnb.com (script Tampermonkey) lấy lần lượt từng yêu cầu, cách nhau ít nhất `gapSec` giây →
 * mã trả về chat riêng của người xin. Gõ "pmh" thì bot gửi bảng phiếu của trang kèm đường dẫn.
 * Form LIFF (chọn loại + MĐH trên một trang) vẫn chạy cho ai còn giữ đường dẫn, bot không gửi ra nữa.
 *
 * Nguyên tắc với admintnb.com: đi đúng form của trang, một yêu cầu một lần, có giãn cách. Trang báo chặn, mất đăng nhập
 * hay lỗi liên tiếp thì DỪNG cả hàng đợi và báo quản lý, không tìm cách vượt qua.
 */
import { createHash } from 'node:crypto';

/** Giãn cách giữa hai lần lấy mã (giây): kho chưa chọn thì dùng mức mặc định */
export const GAP_DEFAULT = 30;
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
/** Mã trả lời của LINE sống 1 phút: trong khoảng này trả kết quả bằng reply (miễn phí), quá thì phải push (tính tin) */
export const REPLY_MS = 50000;
/** Ước tính có mã trong bấy nhiêu giây thì im lặng chờ (LINE hiện "đang soạn"), lâu hơn thì báo thứ tự trước.
 *  Vừa đủ cho người thứ hai ở nhịp 30 giây (30 + 10), để trả bằng reply miễn phí. */
export const QUIET_ETA_SEC = 40;
/** Có người vừa dán mã đơn: máy hỏi việc dày hơn trong lúc này */
export const HOT_MS = 90000;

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

/** Bao lâu nữa máy hỏi việc lại (ms): có người đang chọn loại thì dày, đêm thưa để đỡ tốn */
export function pollMs(now: number, waiting: number, hotAt = 0): number {
  if (now - hotAt < HOT_MS) return 3000;
  if (waiting > 0) return 5000;
  const h = new Date(now + 7 * 3600000).getUTCHours();
  return h >= 23 || h < 6 ? 60000 : 10000;
}

// ───────────────────────── Lệnh trong chat ─────────────────────────
/** "pmh": xem bảng phiếu */
export const isPmhOpen = (t: string) => /^[./!#]?(?:pmh|lấy pmh|lay pmh)$/i.test(String(t || '').normalize('NFC').trim());
/** "hd", "hướng dẫn": thẻ hướng dẫn lấy PMH từng bước. "hdpmh": thẻ đó kèm các lệnh Coupon của kho. */
export function parseGuide(t: string): 'guide' | 'all' | null {
  const s = fold(String(t || '').trim()).replace(/^[./!#]/, '').replace(/\s+/g, '');
  return /^(?:hd|huongdan|help)$/.test(s) ? 'guide' : /^(?:hd|huongdan)(?:lay)?pmh$/.test(s) ? 'all' : null;
}
/** Tin do form tự gửi vào chat khi có mã: bot trả lời thẻ mã (miễn phí) */
export const claimText = (orderId: string) => `Nhận PMH ${orderId}`;
export function parseClaimText(t: string): string | null {
  const m = String(t || '').normalize('NFC').trim().match(/^nhận pmh\s+(\d{5}SO\d{11})$/i);
  return m ? m[1].toUpperCase() : null;
}

/**
 * Dán mã đơn để chọn loại ngay trong chat: "<MĐH>", "<MĐH> vivo", "pmh <MĐH>", "pmh vivo <MĐH>", "MĐH: <MĐH>".
 * words = chữ kèm theo, dùng để lọc loại PMH. Câu khác có mã đơn ("huy <MĐH>", "duyệt <MĐH>"…) thì bỏ qua.
 */
export function parseOrderText(t: string): { orderId: string; words: string } | null {
  const s = String(t || '').normalize('NFC').trim();
  if (s.length > 100 || s.includes('\n')) return null;
  const m = s.match(/^(?:[./!#]?(?:lấy |lay )?pmh(?:\s+(.*?))?|(?:mđh|mdh|mã đơn(?: hàng)?|đơn(?: hàng)?)\s*:?)?\s*(\d{5}so\d{11})(?![0-9a-z])\s*(.*)$/i);
  return m ? { orderId: m[2].toUpperCase(), words: [m[1], m[3]].filter(Boolean).join(' ').replace(/[^\p{L}\p{N}+ ]/gu, ' ').trim() } : null;
}
/** Lấy nhầm loại: "huy <MĐH>", "huỷ đơn <MĐH>", "huy + <MĐH>" */
export function parseCancelOrder(t: string): string | null {
  const m = String(t || '').normalize('NFC').trim().match(/^[./!#]?(?:huỷ|hủy|huy)(?:\s+(?:pmh|mã|ma|đơn|don|mđh|mdh))*\s*[:+-]?\s*(\d{5}so\d{11})$/i);
  return m ? m[1].toUpperCase() : null;
}
/** Gõ tay mã đơn mà thiếu hoặc dư số: nói rõ thiếu dư mấy ký tự */
export function orderTypo(t: string): string | null {
  const v = String(t || '').trim().toUpperCase();
  // Ngắn quá thì có thể là mã phiếu (8–12 ký tự), để phần tra mã lo
  if (!/^\d{3,8}SO\d{4,16}$/.test(v) || v.length < 13 || ORDER_RE.test(v)) return null;
  const d = v.length - 18;
  return `Mã đơn phải có 5 số + SO + 11 số${d ? `, mã này ${d < 0 ? 'thiếu' : 'dư'} ${Math.abs(d)} ký tự` : ''}. Xem lại trên phiếu bán hàng rồi gửi lại.`;
}

// ───────────────────────── Phiếu chưa sử dụng (đã lấy rồi huỷ) ─────────────────────────
const VN = 7 * 3600000;
/** Trang chỉ ghi hạn dd/MM: hết ngày đó theo giờ Việt Nam, tính năm từ lúc lấy phiếu (lấy tháng 12, hạn tháng 1 là năm sau) */
export function expiryEnd(ddmm: string | undefined, takenAt: number): number | null {
  const m = String(ddmm || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  const end = (y: number) => Date.UTC(y, Number(m[2]) - 1, Number(m[1]) + 1) - VN - 1;
  const y = new Date(takenAt + VN).getUTCFullYear();
  return end(y) < takenAt ? end(y + 1) : end(y);
}
export interface HeldRow {
  group: string;
  name: string;
  expiry: string;
  expiresAt: number | null;
  cancelledAt: number;
  /** Trang báo mã này cấp từ trước: không chắc đúng loại, chỉ để gửi admin hoàn, không đưa cho đơn khác */
  reused?: boolean;
}
/** Phiếu còn đưa cho đơn khác được, hạn gần nhất và huỷ trước thì dùng trước */
export const usableHeld = <T extends HeldRow>(rows: T[], now: number): T[] =>
  rows.filter((r) => !r.reused && !(r.expiresAt && r.expiresAt < now)).sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity) || a.cancelledAt - b.cancelledAt);
/** Gộp theo loại để hiện số lượng */
export function heldStock(rows: HeldRow[], now: number): WebGroup[] {
  const out: WebGroup[] = [];
  for (const r of usableHeld(rows, now)) {
    let g = out.find((x) => x.name === r.group);
    if (!g) out.push((g = { name: r.group, items: [] }));
    const it = g.items.find((x) => x.name === r.name);
    if (it) it.stock = (it.stock || 0) + 1;
    else g.items.push({ name: r.name, stock: 1, expiry: r.expiry, ok: true, note: '' });
  }
  return out;
}

// ───────────────────────── Chọn loại trong chat ─────────────────────────
const fold = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
/** Mã ngắn của một loại PMH, để nút bấm không phải mang cả tên (nút tối đa 300 ký tự) */
export const itemKey = (group: string, name: string) => createHash('sha256').update(`${group}\n${name}`).digest('base64url').slice(0, 10);
export function findByKey(stock: WebGroup[] | undefined | null, key: string): { group: string; name: string } | null {
  for (const g of stock || []) for (const it of g.items) if (itemKey(g.name, it.name) === key) return { group: g.name, name: it.name };
  return null;
}
/** "PMH 1.500.000Đ Mua Xiaomi 18 Pro 5G" → { amount: "1,5 triệu", rest: "Xiaomi 18 Pro 5G" } */
export function shortName(name: string): { amount: string; rest: string } {
  const m = name.normalize('NFC').match(/^PMH\s+(\d{1,3}(?:\.\d{3})+)\s*đ\s+(?:mua\s+)?(.+)$/i);
  if (!m) return { amount: '', rest: name };
  const n = Number(m[1].replace(/\./g, ''));
  return { amount: n >= 1e6 ? `${String(n / 1e6).replace('.', ',')} triệu` : `${n / 1000}K`, rest: m[2] };
}
export const shortLabel = (name: string) => {
  const s = shortName(name);
  return s.amount ? `${s.amount} · ${s.rest}` : s.rest;
};

/** Nút chọn loại: wp = lấy PMH từ web */
export const pickData = (orderId: string, key: string) => JSON.stringify({ a: 'wp', o: orderId, k: key });
export function parsePick(data: string): { orderId: string; key: string } | null {
  try {
    const p = JSON.parse(String(data || ''));
    if (p?.a === 'wp' && ORDER_RE.test(p.o) && typeof p.k === 'string' && /^[A-Za-z0-9_-]{10}$/.test(p.k)) return { orderId: p.o, key: p.k };
  } catch {
    /* không phải nút này */
  }
  return null;
}

export const PMH_PAGE = 'https://admintnb.com/pmh';
const ROWS_PER_CARD = 8;
const MAX_CARDS = 12; // giới hạn của LINE cho một hàng thẻ
const MAX_BYTES = 48000; // LINE cho 50 KB
/** held: phiếu chưa sử dụng của kho, có mã ngay */
type Row = { group: string; it: WebItem; held?: boolean };
type Section = { title: string; items: Row[] };
type Flex = Record<string, unknown>;

/** Mỗi thẻ tối đa 8 dòng. Nhóm nhỏ ghép vào thẻ đầu tiên còn đủ chỗ để ít phải vuốt; nhóm lớn tách ra các thẻ nối tiếp. */
function pack(groups: Section[]): Section[][] {
  const cards: Section[][] = [];
  for (const g of groups) {
    let from = 0;
    for (let i = 0; i < g.items.length; i += ROWS_PER_CARD) {
      const items = g.items.slice(i, i + ROWS_PER_CARD);
      let at = cards.findIndex((c, n) => n >= from && c.reduce((sum, x) => sum + x.items.length, items.length) <= ROWS_PER_CARD);
      if (at < 0) at = cards.push([]) - 1;
      cards[at].push({ title: g.title, items });
      from = at + 1;
    }
  }
  return cards;
}

/** Quy định của trang admintnb.com/pmh, hiện trên thẻ đầu của bảng phiếu và thẻ chọn loại */
export const PMH_RULES = ['Nhập Khống MĐH Không Có Thật.', 'Nhập MĐH Đã Lấy PMH Để Lấy Thêm PMH Khác.', 'Lấy PMH Nhưng Thực Tế Không Sử Dụng.'];
const rulesBox: Flex = {
  type: 'box',
  layout: 'horizontal',
  margin: 'md',
  backgroundColor: '#FDF3F4',
  borderColor: '#E8C4C8',
  borderWidth: '1px',
  contents: [
    { type: 'box', layout: 'vertical', width: '4px', flex: 0, backgroundColor: '#8F1D2C', contents: [{ type: 'filler' }] },
    {
      type: 'box',
      layout: 'vertical',
      paddingAll: '8px',
      spacing: 'xs',
      contents: [
        { type: 'text', text: 'NGHIÊM CẤM CÁC HÀNH VI SAI THIẾT KẾ:', size: 'xxs', weight: 'bold', color: '#8F1D2C', wrap: true },
        ...PMH_RULES.map((t, i) => ({ type: 'text', text: `${i + 1}. ${t}`, size: 'xxs', color: '#8F1D2C', wrap: true })),
      ],
    },
  ],
};

/** Bảng PMH nhiều trang, cùng kiểu với thẻ tồn kho Coupon (inventoryFlex): đầu thẻ màu, dòng xen kẽ, số còn lại bên phải */
function tableFlex(p: { rules?: boolean; alt: string; title: string; sub: string; hint: string; notes: string[]; more: string; cards: Section[][]; tap?: (x: Row) => Flex; link?: { label: string; uri: string } }): Flex {
  const left = (it: WebItem) => (it.ok ? (it.stock === null ? 'Còn' : it.stock.toLocaleString('vi-VN')) : /hạn/i.test(it.note) ? 'HẾT HẠN' : /chờ/i.test(it.note) ? 'CHỜ' : 'HẾT');
  const line = (x: Row, i: number): Flex => {
    const s = shortName(x.it.name);
    const low = !x.held && x.it.ok && x.it.stock !== null && x.it.stock <= 20;
    const color = !x.it.ok ? '#DC2626' : low ? '#B45309' : '#047857';
    return {
      type: 'box',
      layout: 'horizontal',
      alignItems: 'center',
      spacing: 'sm',
      paddingAll: '7px',
      cornerRadius: 'md',
      backgroundColor: !x.it.ok ? '#FEF2F2' : low ? '#FFFBEB' : i % 2 ? '#FFFFFF' : '#F1F5F9',
      ...(p.tap ? { action: p.tap(x) } : {}),
      contents: [
        ...(s.amount ? [{ type: 'text', text: s.amount, size: 'xs', weight: 'bold', color, flex: 5 }] : []),
        { type: 'text', text: text(s.rest, 100), size: 'xs', color: x.it.ok ? '#0F172A' : '#64748B', wrap: true, flex: s.amount ? 13 : 18 },
        {
          type: 'box',
          layout: 'vertical',
          flex: 5,
          contents: [
            { type: 'text', text: left(x.it), size: 'xxs', weight: 'bold', color, align: 'end' },
            ...(x.it.expiry ? [{ type: 'text', text: x.it.expiry, size: 'xxs', color: '#64748B', align: 'end' }] : []),
          ],
        },
      ],
    };
  };
  const build = (count: number): Flex => {
    const notes = count < p.cards.length ? [...p.notes, p.more] : p.notes;
    const bubbles = p.cards.slice(0, count).map((sections, n) => ({
      type: 'bubble',
      size: 'mega',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#047857',
        paddingAll: '10px',
        contents: [
          { type: 'text', text: `${p.title}${count > 1 ? ` (${n + 1}/${count})` : ''}`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
          { type: 'text', text: p.sub, color: '#ECFDF5', size: 'xs', margin: 'xs', wrap: true },
        ],
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '8px',
        contents: [
          { type: 'text', text: p.hint, size: 'xs', color: '#475569', align: 'center', wrap: true },
          ...(n ? [] : notes.map((t) => ({ type: 'text', text: t, size: 'xs', color: '#B45309', align: 'center', wrap: true, margin: 'sm' }))),
          ...(n || !p.rules ? [] : [rulesBox]),
          ...sections.flatMap((g) => [{ type: 'text', text: g.title, size: 'xs', weight: 'bold', color: '#334155', margin: 'md' }, ...g.items.map(line)]),
        ],
      },
      ...(p.link && !n ? { footer: { type: 'box', layout: 'vertical', paddingAll: '4px', contents: [{ type: 'button', style: 'link', height: 'sm', action: { type: 'uri', label: p.link.label, uri: p.link.uri } }] } } : {}),
    }));
    return { type: 'flex', altText: p.alt, contents: bubbles.length > 1 ? { type: 'carousel', contents: bubbles } : bubbles[0] };
  };
  for (let n = Math.min(p.cards.length, MAX_CARDS); ; n--) {
    const f = build(n);
    if (n <= 1 || Buffer.byteLength(JSON.stringify(f)) <= MAX_BYTES) return f;
  }
}

const sectionsOf = (stock: WebGroup[] | undefined | null, keep: (it: WebItem) => boolean, held?: boolean): Section[] =>
  (stock || []).map((g) => ({ title: g.name, items: g.items.filter(keep).map((it) => ({ group: g.name, it, ...(held ? { held } : {}) })) })).filter((g) => g.items.length);

/**
 * Thẻ chọn loại PMH cho một mã đơn: chỉ loại còn lấy được, xếp theo nhóm, vuốt ngang.
 * Trên cùng là phiếu chưa sử dụng của kho (held, có mã ngay), rồi loại người này hay lấy. words: lọc theo chữ kèm mã đơn.
 * Trả null nếu không còn loại nào.
 */
export function pickFlex(p: { storeCode: string; orderId: string; stock: WebGroup[] | undefined | null; held?: WebGroup[]; words?: string; recent?: string[]; note?: string }): Flex | null {
  const free = sectionsOf(p.held, () => true, true);
  const isFree = (x: Row) => !!findItem(p.held, x.group, x.it.name);
  const all = [...free, ...sectionsOf(p.stock, (it) => it.ok).map((g) => ({ ...g, items: g.items.filter((x) => !isFree(x)) })).filter((g) => g.items.length)];
  if (!all.length) return null;
  const words = fold(p.words || '').split(/\s+/).filter(Boolean);
  const match = (g: Section, x: Row) => {
    const t = fold(`${g.title} ${x.it.name} ${shortLabel(x.it.name)}`);
    return words.every((w) => t.includes(w));
  };
  const hit = all.map((g) => ({ ...g, items: g.items.filter((x) => match(g, x)) })).filter((g) => g.items.length);
  const shown = hit.length ? hit : all;
  const first = shown.flatMap((g) => g.items.filter((x) => x.held));
  const groups = shown.filter((g) => !g.items[0].held);
  const flat = groups.flatMap((g) => g.items);
  const recent = flat.length > ROWS_PER_CARD ? [...new Set(p.recent || [])].map((k) => flat.find((x) => itemKey(x.group, x.it.name) === k)).filter((x) => !!x).slice(0, 3) : [];
  return tableFlex({
    alt: `Chọn loại PMH cho đơn ${p.orderId}`,
    title: '🎁 CHỌN LOẠI PMH',
    sub: `MĐH ${p.orderId}`,
    hint: '💡 Chạm vào loại PMH để nhận mã',
    rules: true,
    notes: [
      ...(p.note ? [p.note] : []),
      ...(Number(p.orderId.slice(0, 5)) !== Number(p.storeCode) ? [`Mã đơn không phải của kho ${p.storeCode}, kiểm tra lại trước khi chọn.`] : []),
      ...(words.length && !hit.length ? [`Không có loại nào khớp “${text(p.words, 40)}”.`] : []),
    ],
    more: 'Còn loại khác: thêm tên hãng sau mã đơn để lọc.',
    cards: pack([...(first.length ? [{ title: 'Phiếu chưa sử dụng, có mã ngay', items: first }] : []), ...(recent.length ? [{ title: 'Bạn vừa lấy', items: recent }] : []), ...groups]),
    tap: (x) => ({ type: 'postback', label: text(shortLabel(x.it.name), 20), data: pickData(p.orderId, itemKey(x.group, x.it.name)), displayText: text(shortLabel(x.it.name), 60) }),
  });
}

/** Trả lời "pmh": bảng phiếu như trên trang (cả loại đã hết), kèm nút mở trang để tự xem. asOf: giờ của số liệu. first: lần đầu, thẻ hướng dẫn nằm ngay trên (LINE cuộn xuống tin cuối nên phải nhắc kéo lên). */
export function boardFlex(p: { stock: WebGroup[] | undefined | null; asOf: string; note?: string; first?: boolean }): Flex {
  const all = sectionsOf(p.stock, () => true);
  const rows = all.flatMap((g) => g.items);
  const left = rows.filter((x) => x.it.ok).length;
  return tableFlex({
    alt: rows.length ? `Bảng PMH: ${left} loại còn phiếu` : 'Bảng PMH',
    title: '🎁 PHIẾU MUA HÀNG',
    sub: rows.length ? `Số liệu lúc ${p.asOf} · ${left}/${rows.length} loại còn phiếu` : 'Chưa có bảng phiếu từ máy lấy mã',
    hint: p.first ? '👆 Lần đầu? Kéo lên xem hướng dẫn trước' : '💡 Gửi mã đơn hàng vào đây để lấy mã. Xem cách làm: nhắn hd',
    rules: true,
    notes: p.note ? [p.note] : [],
    more: 'Bảng dài, xem đủ trên trang.',
    cards: rows.length ? pack(all) : [[]],
    link: { label: 'Xem trang PMH', uri: PMH_PAGE },
  });
}

/**
 * Hướng dẫn từng bước cho người mới: lấy mã, lấy sai loại, cần nhớ. Mỗi thẻ có một nút gửi sẵn lệnh.
 * Mã đơn mẫu có chữ x để không ai gửi nhầm thành một đơn thật.
 */
export function guideFlex(p: { storeCode: string; now: number; gapSec: number; linked: boolean; note?: string }): Flex {
  const d = new Date(p.now + VN);
  const order = `${p.storeCode.padStart(5, '0').slice(-5)}SO${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}xxxxxxx`;
  const sample = (t: string): Flex => ({
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#DCFCE7',
    cornerRadius: 'md',
    paddingAll: '6px',
    margin: 'sm',
    contents: [{ type: 'text', text: t, size: 'xs', color: '#065F46', wrap: true }],
  });
  const step = (mark: string, title: string, body: string, samples: string[] = []): Flex => ({
    type: 'box',
    layout: 'horizontal',
    margin: 'lg',
    spacing: 'md',
    contents: [
      { type: 'box', layout: 'vertical', width: '24px', height: '24px', flex: 0, cornerRadius: '12px', backgroundColor: '#047857', justifyContent: 'center', contents: [{ type: 'text', text: mark, size: 'xs', weight: 'bold', color: '#FFFFFF', align: 'center' }] },
      {
        type: 'box',
        layout: 'vertical',
        flex: 1,
        contents: [
          { type: 'text', text: title, size: 'sm', weight: 'bold', color: '#0F172A', wrap: true },
          { type: 'text', text: body, size: 'xs', color: '#475569', wrap: true, margin: 'xs' },
          ...samples.map(sample),
        ],
      },
    ],
  });
  const steps = (list: [string, string, string[]?][]) => list.map(([title, body, samples], i) => step(String(i + 1), title, body, samples));
  const command = (cmd: string, what: string): Flex => ({
    type: 'box',
    layout: 'horizontal',
    margin: 'sm',
    spacing: 'sm',
    contents: [
      { type: 'text', text: cmd, size: 'xs', weight: 'bold', color: '#047857', flex: 6, wrap: true },
      { type: 'text', text: what, size: 'xs', color: '#475569', flex: 11, wrap: true },
    ],
  });
  const para = (t: string): Flex => ({ type: 'text', text: `• ${t}`, size: 'xs', color: '#475569', wrap: true, margin: 'md' });
  const cards: { title: string; sub: string; body: Flex[]; button: { label: string; text: string } }[] = [
    {
      title: '📖 CÁCH LẤY PMH',
      sub: 'Nhắn trong chat riêng này với bot',
      body: [
        ...(p.note ? [{ type: 'text', text: p.note, size: 'xs', color: '#B45309', wrap: true }] : []),
        ...steps([
          ...(p.linked ? [] : ([['Liên kết tài khoản, chỉ một lần', 'Bấm “Liên kết ngay” ở thẻ bên trên, rồi gửi tin đã điền sẵn.']] as [string, string][])),
          ['Gửi mã đơn hàng', 'Chép mã đơn trên phiếu bán hàng, dán vào đây và gửi. Mã có 5 số + SO + 11 số.', [order]],
          ['Chạm loại PMH', 'Bot hiện các loại còn phiếu, vuốt ngang để xem thêm. Muốn danh sách ngắn thì thêm tên hãng sau mã đơn:', [`${order} vivo`]],
          ['Nhận mã, bấm Copy', `Thường có mã sau khoảng 10 giây. Có người lấy trước thì chờ thêm khoảng ${p.gapSec} giây mỗi người, bot báo thứ tự và tự gửi mã khi có.`],
        ]),
      ],
      button: { label: 'Xem bảng PMH', text: 'pmh' },
    },
    {
      title: '↩️ LẤY SAI LOẠI',
      sub: 'Huỷ rồi lấy lại cho đúng, đừng bỏ phiếu',
      body: steps([
        ['Huỷ phiếu vừa lấy', 'Nhắn huy và mã đơn. Nhanh hơn: chạm dòng “Sai loại?” dưới thẻ mã để chép sẵn lệnh, rồi dán vào đây và gửi.', [`huy ${order}`]],
        ['Chọn lại loại đúng', 'Bot hiện lại bảng, chạm loại đúng để lấy mã mới. Mã đã huỷ thì không dùng nữa.'],
        ['Dùng phiếu người khác đã huỷ', 'Nhắn csd để xem loại nào còn phiếu chưa sử dụng. Gửi mã đơn, các phiếu này nằm đầu bảng, chạm là có mã ngay.', ['csd']],
      ]),
      button: { label: 'Xem phiếu chưa dùng', text: 'csd' },
    },
    {
      title: '⚠️ CẦN NHỚ',
      sub: 'Đọc trước khi lấy phiếu đầu tiên',
      body: [
        rulesBox,
        para('Mỗi đơn một PMH. Gửi lại đơn đã lấy thì bot đưa lại mã cũ, muốn loại khác thì huỷ trước.'),
        para(`Mỗi người chờ tối đa ${MAX_WAIT_PER_USER} đơn cùng lúc. Đang chờ thì không cần gửi lại.`),
        para('Bot báo máy đang tắt hoặc tạm dừng thì nhắn quản lý.'),
        { type: 'separator', margin: 'lg' },
        { type: 'text', text: 'Lệnh nhanh', size: 'xs', weight: 'bold', color: '#334155', margin: 'md' },
        command('pmh', 'Bảng loại PMH và số phiếu còn'),
        command('huy <mã đơn>', 'Huỷ phiếu lấy sai'),
        command('csd', 'Phiếu chưa sử dụng'),
        command('hd', 'Xem lại hướng dẫn này'),
      ],
      button: { label: 'Xem mọi lệnh của bot', text: '/hd' },
    },
  ];
  return {
    type: 'flex',
    altText: 'Hướng dẫn lấy PMH',
    contents: {
      type: 'carousel',
      contents: cards.map((c, i) => ({
        type: 'bubble',
        size: 'mega',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#047857',
          paddingAll: '10px',
          contents: [
            { type: 'text', text: `${c.title} (${i + 1}/${cards.length})`, color: '#FFFFFF', weight: 'bold', size: 'sm' },
            { type: 'text', text: c.sub, color: '#ECFDF5', size: 'xs', margin: 'xs', wrap: true },
          ],
        },
        body: { type: 'box', layout: 'vertical', paddingAll: '12px', contents: c.body },
        footer: { type: 'box', layout: 'vertical', paddingAll: '4px', contents: [{ type: 'button', style: 'link', height: 'sm', action: { type: 'message', label: c.button.label, text: c.button.text } }] },
      })),
    },
  };
}

/** Trả lời "csd": các loại PMH đã lấy rồi huỷ, còn dùng được, và số lượng. Không hiện mã. Trả null nếu không còn phiếu nào. */
export function heldFlex(held: WebGroup[]): Flex | null {
  const all = sectionsOf(held, () => true, true);
  const rows = all.flatMap((g) => g.items);
  if (!rows.length) return null;
  const total = rows.reduce((n, x) => n + (x.it.stock || 0), 0);
  return tableFlex({
    alt: `${total} PMH chưa sử dụng`,
    title: '🎁 PMH CHƯA SỬ DỤNG',
    sub: `${total} phiếu · ${rows.length} loại`,
    hint: '💡 Gửi mã đơn hàng vào đây để lấy',
    notes: [],
    more: 'Còn loại khác: gửi mã đơn để xem đủ.',
    cards: pack(all),
  });
}

/** Thẻ mã gọn: loại, mã và nút Copy cùng hàng, mã đơn. Tên thông báo có sẵn mã, khỏi mở chat. */
export function codeFlex(p: { name: string; code: string; orderId: string; time: string; reused?: boolean }): Flex {
  return {
    type: 'flex',
    altText: text(`Mã PMH: ${p.code} · ${shortLabel(p.name)}`, 390),
    contents: {
      type: 'bubble',
      size: 'kilo',
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '12px',
        contents: [
          { type: 'text', text: shortLabel(p.name), size: 'xs', color: '#475569', wrap: true },
          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            margin: 'sm',
            contents: [
              { type: 'text', text: p.code, size: 'lg', weight: 'bold', color: '#0F172A', wrap: true, flex: 5 },
              { type: 'button', style: 'primary', color: '#06C755', height: 'sm', flex: 3, action: { type: 'clipboard', label: 'Copy', clipboardText: p.code } },
            ],
          },
          { type: 'text', text: `MĐH ${p.orderId} · ${p.time}`, size: 'xxs', color: '#475569', wrap: true, margin: 'sm' },
          ...(p.reused ? [{ type: 'text', text: 'Đơn này đã được cấp mã từ trước.', size: 'xxs', color: '#B45309', wrap: true }] : []),
          // Chạm vào dòng này là chép sẵn lệnh huỷ, khỏi gõ lại mã đơn
          { type: 'text', text: `Sai loại? Nhắn: huy ${p.orderId}`, size: 'xxs', color: '#475569', wrap: true, margin: 'sm', action: { type: 'clipboard', label: 'Chép lệnh huỷ', clipboardText: `huy ${p.orderId}` } },
        ],
      },
    },
  };
}

/** "khoảng 40 giây", "khoảng 2 phút" */
export const waitText = (sec: number) => (sec < 60 ? `khoảng ${Math.max(10, Math.round(sec / 10) * 10)} giây` : `khoảng ${Math.round(sec / 60)} phút`);
