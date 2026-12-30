/**
 * Lõi "Lấy mã PMH từ admintnb.com" (thuần, không gọi Firestore hay LINE — kiểm thử bằng tests/pmhWeb.unit.cjs).
 *
 * Luồng chính: nhân viên dán MĐH vào chat riêng → chạm loại PMH → vào HÀNG ĐỢI của kho →
 * máy đã đăng nhập admintnb.com (script Tampermonkey) lấy lần lượt từng yêu cầu, cách nhau ít nhất `gapSec` giây →
 * mã trả về chat riêng của người xin. Gõ "pmh" thì có thêm form LIFF (chọn loại + MĐH trên một trang).
 *
 * Nguyên tắc với admintnb.com: đi đúng form của trang, một yêu cầu một lần, có giãn cách. Trang báo chặn, mất đăng nhập
 * hay lỗi liên tiếp thì DỪNG cả hàng đợi và báo quản lý, không tìm cách vượt qua.
 */
import { createHash } from 'node:crypto';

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
/** Mã trả lời của LINE sống 1 phút: trong khoảng này trả kết quả bằng reply (miễn phí), quá thì phải push (tính tin) */
export const REPLY_MS = 50000;
/** Ước tính có mã trong bấy nhiêu giây thì im lặng chờ (LINE hiện "đang soạn"), lâu hơn thì báo thứ tự trước */
export const QUIET_ETA_SEC = 35;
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
/** "pmh": mở form */
export const isPmhOpen = (t: string) => /^[./!#]?(?:pmh|lấy pmh|lay pmh)$/i.test(String(t || '').normalize('NFC').trim());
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
/** Gõ tay mã đơn mà thiếu hoặc dư số: nói rõ thiếu dư mấy ký tự */
export function orderTypo(t: string): string | null {
  const v = String(t || '').trim().toUpperCase();
  // Ngắn quá thì có thể là mã phiếu (8–12 ký tự), để phần tra mã lo
  if (!/^\d{3,8}SO\d{4,16}$/.test(v) || v.length < 13 || ORDER_RE.test(v)) return null;
  const d = v.length - 18;
  return `Mã đơn phải có 5 số + SO + 11 số${d ? `, mã này ${d < 0 ? 'thiếu' : 'dư'} ${Math.abs(d)} ký tự` : ''}. Xem lại trên phiếu bán hàng rồi gửi lại.`;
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

const ROWS_PER_CARD = 6;
const MAX_CARDS = 10; // LINE cho tối đa 12 thẻ và 50 KB một hàng thẻ
type Section = { title: string; items: { group: string; it: WebItem }[] };
type Flex = Record<string, unknown>;

/**
 * Thẻ chọn loại PMH cho một mã đơn: chỉ loại còn lấy được, xếp theo nhóm, vuốt ngang.
 * Loại người này hay lấy nằm ở thẻ đầu. words: lọc theo chữ kèm mã đơn. Trả null nếu không còn loại nào.
 */
export function pickFlex(p: { storeCode: string; orderId: string; stock: WebGroup[] | undefined | null; words?: string; recent?: string[] }): Flex | null {
  const all: Section[] = (p.stock || []).map((g) => ({ title: g.name, items: g.items.filter((it) => it.ok).map((it) => ({ group: g.name, it })) })).filter((g) => g.items.length);
  if (!all.length) return null;
  const words = fold(p.words || '').split(/\s+/).filter(Boolean);
  const hit = words.length ? all.map((g) => ({ ...g, items: g.items.filter((x) => { const t = fold(`${g.title} ${x.it.name} ${shortLabel(x.it.name)}`); return words.every((w) => t.includes(w)); }) })).filter((g) => g.items.length) : all;
  const groups = hit.length ? hit : all;
  const flat = groups.flatMap((g) => g.items);
  const recent = flat.length > ROWS_PER_CARD ? [...new Set(p.recent || [])].map((k) => flat.find((x) => itemKey(x.group, x.it.name) === k)).filter((x) => !!x).slice(0, 3) : [];

  // Mỗi thẻ tối đa 6 dòng. Nhóm nhỏ ghép vào thẻ đầu tiên còn đủ chỗ để ít phải vuốt; nhóm lớn tách ra các thẻ nối tiếp.
  const cards: Section[][] = recent.length ? [[{ title: 'Bạn vừa lấy', items: recent }]] : [];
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
  const notes = [
    ...(Number(p.orderId.slice(0, 5)) !== Number(p.storeCode) ? [`Mã đơn không phải của kho ${p.storeCode}, kiểm tra lại trước khi chọn.`] : []),
    ...(words.length && !hit.length ? [`Không có loại nào khớp “${text(p.words, 40)}”.`] : []),
    ...(cards.length > MAX_CARDS ? ['Còn loại khác: thêm tên hãng sau mã đơn để lọc.'] : []),
  ];
  const line = (x: Section['items'][number]): Flex => {
    const s = shortName(x.it.name);
    const low = x.it.stock !== null && x.it.stock <= 20;
    return {
      type: 'box',
      layout: 'horizontal',
      alignItems: 'center',
      paddingTop: '11px',
      paddingBottom: '11px',
      action: { type: 'postback', label: text(shortLabel(x.it.name), 20), data: pickData(p.orderId, itemKey(x.group, x.it.name)), displayText: text(shortLabel(x.it.name), 60) },
      contents: [
        ...(s.amount ? [{ type: 'box', layout: 'vertical', width: '66px', flex: 0, contents: [{ type: 'text', text: s.amount, size: 'sm', weight: 'bold', color: '#047857' }] }] : []),
        { type: 'text', text: text(s.rest, 100), size: 'sm', color: '#0F172A', wrap: true, flex: 1 },
        ...(low ? [{ type: 'text', text: `còn ${x.it.stock}`, size: 'xxs', color: '#B45309', flex: 0, margin: 'sm' }] : []),
      ],
    };
  };
  const bubble = (sections: Section[], first: boolean): Flex => ({
    type: 'bubble',
    size: 'kilo',
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '14px',
      contents: [
        ...(first
          ? [
              { type: 'text', text: 'Chạm loại PMH cần lấy', weight: 'bold', size: 'md', color: '#0F172A' },
              { type: 'text', text: `MĐH ${p.orderId}`, size: 'xs', color: '#475569', margin: 'xs' },
              ...notes.map((n) => ({ type: 'text', text: n, size: 'xs', color: '#B45309', wrap: true, margin: 'sm' })),
            ]
          : []),
        ...sections.flatMap((g, i) => [
          { type: 'text', text: g.title, size: 'xs', weight: 'bold', color: '#475569', ...(first || i ? { margin: 'lg' } : {}) },
          ...g.items.flatMap((x, j) => [...(j ? [{ type: 'separator', color: '#E2E8F0' }] : []), line(x)]),
        ]),
      ],
    },
  });
  const bubbles = cards.slice(0, MAX_CARDS).map((c, i) => bubble(c, i === 0));
  return { type: 'flex', altText: `Chọn loại PMH cho đơn ${p.orderId}`, contents: bubbles.length > 1 ? { type: 'carousel', contents: bubbles } : bubbles[0] };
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
        ],
      },
    },
  };
}

/** "khoảng 40 giây", "khoảng 2 phút" */
export const waitText = (sec: number) => (sec < 60 ? `khoảng ${Math.max(10, Math.round(sec / 10) * 10)} giây` : `khoảng ${Math.round(sec / 60)} phút`);

/**
 * Trả lời "pmh" (chat riêng): cách lấy nhanh, kèm đường vào form.
 * Đường dẫn không kèm tham số (mã kho đã có sẵn trong Endpoint URL): thêm tham số thì LINE tải trang hai lần, mở chậm gấp đôi.
 */
export function openFormFlex(liffId: string, note?: string): Flex {
  return {
    type: 'flex',
    altText: 'Lấy PMH: dán mã đơn hàng vào đây',
    contents: {
      type: 'bubble',
      size: 'kilo',
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '14px',
        contents: [
          { type: 'text', text: 'Dán mã đơn hàng vào đây', weight: 'bold', size: 'md', color: '#0F172A' },
          { type: 'text', text: 'Bot hiện các loại PMH còn phiếu, chạm một loại là có mã.', size: 'xs', color: '#475569', wrap: true, margin: 'xs' },
          ...(note ? [{ type: 'text', text: note, size: 'xs', color: '#B45309', wrap: true, margin: 'md' }] : []),
          { type: 'button', style: 'link', height: 'sm', margin: 'sm', action: { type: 'uri', label: 'Hoặc mở form', uri: `https://liff.line.me/${liffId}` } },
        ],
      },
    },
  };
}
