/**
 * Lõi PMH / Coupon của Bot LINE (thuần, không gọi Firestore hay LINE — kiểm thử được bằng tests/pmh.unit.cjs).
 *
 * Chuyển từ Bot LINE PMH của Dashboard YCX (repo report), giữ nguyên cách nhận diện:
 *  - "tk", "tk event", "tk gv", "tk honor"…: thẻ tồn kho, chạm sản phẩm để nhận mã
 *  - form xin PMH ("📝 FORM MẪU LẤY PMH / Loại PMH: … / MĐH Áp dụng: …")
 *  - "huy <mã|MĐH>": trả mã về kho; dán 1 mã: tra trạng thái
 *  - chuyển tiếp tin gộp phát mã (chat riêng): lọc các mã đứng tên mình
 *  - "DUYỆT" / "DUYỆT <MĐH>": người duyệt cấp mã cho yêu cầu đang chờ (khi tắt tự động duyệt)
 * Không có phần gọi AI bên ngoài.
 */
export type CouponStatus = 'UNUSED' | 'SENT' | 'USED';
export interface CouponLike {
  code?: string;
  type?: string;
  productName?: string;
  syntax?: string;
  status?: string;
  expiryDate?: string; // YYYY-MM-DD (hết hạn khi sang ngày hôm sau)
}
export interface CategoryMeta {
  id: string;
  name: string;
  title: string;
  prefix: string;
  color: string;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const lc = (s: unknown) => String(s || '').normalize('NFC').toLowerCase().trim();

// ───────────────────────── Ngày giờ (giờ Việt Nam) ─────────────────────────
export function vnToday(now: number): string {
  const d = new Date(now + 7 * 3600000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
export const vnMonth = (now: number) => vnToday(now).slice(0, 7);
export function displayDate(s?: string): string {
  const p = (s || '').split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s || '';
}
export function vnTime(t: number, now: number): string {
  const d = new Date(t + 7 * 3600000);
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return vnToday(t) === vnToday(now) ? hm : `${hm} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export const isExpired = (c: CouponLike, now: number) => !!c.expiryDate && c.expiryDate < vnToday(now);

// ───────────────────────── Loại mã ─────────────────────────
const KNOWN: Record<string, CategoryMeta> = {
  EVENT: { id: 'EVENT', name: 'Event', title: 'PMH EVENT', prefix: 'e', color: '#059669' },
  GVGS: { id: 'GVGS', name: 'Giờ Vàng', title: 'PMH GIỜ VÀNG', prefix: 'gv', color: '#BE123C' },
  HONOR: { id: 'HONOR', name: 'Honor', title: 'PMH HONOR', prefix: 'h', color: '#2563EB' },
  VIVO: { id: 'VIVO', name: 'Vivo', title: 'PMH VIVO', prefix: 'v', color: '#0EA5E9' },
  SAMSUNG: { id: 'SAMSUNG', name: 'Samsung', title: 'PMH SAMSUNG', prefix: 'ss', color: '#4F46E5' },
  APPLE: { id: 'APPLE', name: 'Apple', title: 'PMH APPLE', prefix: 'ap', color: '#64748B' },
  OPPO: { id: 'OPPO', name: 'Oppo', title: 'PMH OPPO', prefix: 'op', color: '#10B981' },
  XIAOMI: { id: 'XIAOMI', name: 'Xiaomi', title: 'PMH XIAOMI', prefix: 'mi', color: '#EA580C' },
};
export const CATEGORY_ORDER = ['EVENT', 'GVGS', 'HONOR', 'VIVO', 'SAMSUNG', 'APPLE', 'OPPO', 'XIAOMI'];

/** Loại theo tên loại ("Event", "Giờ Vàng", "Honor", hoặc tên tự đặt) */
export function categoryMeta(type?: string): CategoryMeta {
  const t = lc(type);
  if (!t) return KNOWN.EVENT;
  if (KNOWN[t.toUpperCase()]) return KNOWN[t.toUpperCase()];
  if (t.includes('giờ vàng') || t.includes('gio vang') || t.includes('gvgs') || t.startsWith('gv')) return KNOWN.GVGS;
  if (t.includes('honor')) return KNOWN.HONOR;
  if (t.includes('vivo')) return KNOWN.VIVO;
  if (t.includes('samsung')) return KNOWN.SAMSUNG;
  if (t.includes('apple') || t.includes('iphone') || t.includes('ipad')) return KNOWN.APPLE;
  if (t.includes('oppo')) return KNOWN.OPPO;
  if (t.includes('xiaomi') || t.includes('redmi')) return KNOWN.XIAOMI;
  if (t.includes('event')) return KNOWN.EVENT;
  const raw = String(type).trim();
  const words = raw.split(/\s+/).filter(Boolean);
  let prefix = words.length > 1 ? words.map((w) => w[0]).join('').toLowerCase().slice(0, 3) : raw.slice(0, 2).toLowerCase();
  if (!prefix || Object.values(KNOWN).some((k) => k.prefix === prefix)) prefix = `${prefix}x`;
  return { id: raw.toUpperCase().replace(/[^A-Z0-9]/g, '_') || 'KHAC', name: raw, title: `PMH ${raw.toUpperCase()}`, prefix, color: '#8B5CF6' };
}

/** Loại của một mã: theo trường loại; loại chung chung (Event/PMH/Khác) thì đoán theo tên sản phẩm */
export function couponCategory(c?: CouponLike | string): CategoryMeta {
  if (!c) return KNOWN.EVENT;
  if (typeof c === 'string') return categoryMeta(c);
  const t = lc(c.type);
  if (t && !['event', 'pmh', 'khac', 'khác'].includes(t)) return categoryMeta(c.type);
  const all = [c.productName, c.syntax, c.type].filter(Boolean).join(' ').toLowerCase();
  if (all.includes('giờ vàng') || all.includes('gio vang') || all.includes('gvgs') || all.startsWith('gv')) return KNOWN.GVGS;
  if (all.includes('vivo')) return KNOWN.VIVO;
  if (all.includes('honor')) return KNOWN.HONOR;
  if (all.includes('samsung') || all.includes('galaxy')) return KNOWN.SAMSUNG;
  if (all.includes('apple') || all.includes('iphone') || all.includes('ipad')) return KNOWN.APPLE;
  if (all.includes('oppo') || all.includes('reno')) return KNOWN.OPPO;
  if (all.includes('xiaomi') || all.includes('redmi')) return KNOWN.XIAOMI;
  return categoryMeta(c.type);
}

/** "tk <gì đó>" → mã loại; không nhận ra thì tìm trong các loại đang có */
export function categoryFromQuery(q: string, coupons: CouponLike[]): string | null {
  const s = lc(q);
  if (!s) return null;
  const alias: Record<string, string> = {
    e: 'EVENT', event: 'EVENT', evt: 'EVENT', gv: 'GVGS', gvgs: 'GVGS', giovang: 'GVGS', 'giờ vàng': 'GVGS', 'gio vang': 'GVGS',
    h: 'HONOR', honor: 'HONOR', v: 'VIVO', vivo: 'VIVO', ss: 'SAMSUNG', samsung: 'SAMSUNG', ap: 'APPLE', apple: 'APPLE', iphone: 'APPLE', ipad: 'APPLE',
    op: 'OPPO', oppo: 'OPPO', mi: 'XIAOMI', xiaomi: 'XIAOMI',
  };
  if (alias[s]) return alias[s];
  const hit = coupons.map((c) => couponCategory(c)).find((m) => m.name.toLowerCase().includes(s) || m.id.toLowerCase() === s || m.prefix === s);
  return hit ? hit.id : null;
}

export const productOf = (c: CouponLike) => String(c.productName || c.type || 'Sản phẩm khác').trim();
const isFree = (c: CouponLike) => !c.status || c.status === 'UNUSED';

/** Tìm mã theo tên/cú pháp người xin gõ (giống bản gốc: cú pháp, tên, model) */
export function matchesProduct(c: CouponLike, search: string): boolean {
  const key = lc(search);
  if (!key) return false;
  const name = lc(c.productName);
  const syn = lc(c.syntax);
  const type = lc(c.type);
  const cleanKey = key.replace(/[^\p{L}\p{N}]/gu, '');
  if (syn) {
    if (syn === key || (cleanKey.length >= 3 && syn.replace(/[^\p{L}\p{N}]/gu, '') === cleanKey)) return true;
    if (syn.length >= 3 && key.includes(syn)) return true;
  }
  if (name) {
    if (name === key || name.includes(key)) return true;
    if (key.length >= 5 && key.includes(name)) return true;
    const model = name.match(/\b([a-z0-9-]{4,20})\b/i);
    if (model && /\d/.test(model[1]) && (model[1] === key || key.includes(model[1]))) return true;
  }
  if (key === 'event' || key === 'pmh event') return type.includes('event');
  if (['giờ vàng', 'gio vang', 'gvgs', 'gv'].includes(key)) return !type.includes('event') && (type.includes('giờ vàng') || type.includes('gvgs'));
  return false;
}

// ───────────────────────── Tồn kho ─────────────────────────
export interface InvItem {
  index: number;
  productName: string;
  total: number;
  unused: number;
}
export interface InvCategory {
  meta: CategoryMeta;
  items: InvItem[];
  total: number;
  unused: number;
  expired: boolean;
  latestExpiry?: string;
}

/** Gom tồn kho theo loại → theo sản phẩm. Mã hết hạn không tính là còn dùng được. */
export function inventory(coupons: CouponLike[], now: number): InvCategory[] {
  const today = vnToday(now);
  const cats = new Map<string, { meta: CategoryMeta; prods: Map<string, InvItem>; latest?: string }>();
  for (const c of coupons) {
    const meta = couponCategory(c);
    let cat = cats.get(meta.id);
    if (!cat) cats.set(meta.id, (cat = { meta, prods: new Map() }));
    if (c.expiryDate && (!cat.latest || c.expiryDate > cat.latest)) cat.latest = c.expiryDate;
    const name = productOf(c);
    let p = cat.prods.get(name);
    if (!p) cat.prods.set(name, (p = { index: 0, productName: name, total: 0, unused: 0 }));
    p.total++;
    if (isFree(c) && !(c.expiryDate && c.expiryDate < today)) p.unused++;
  }
  const out: InvCategory[] = [];
  for (const cat of cats.values()) {
    const items = [...cat.prods.values()].sort((a, b) => {
      const al = a.unused < 3 ? 1 : 0;
      const bl = b.unused < 3 ? 1 : 0;
      if (al !== bl) return bl - al;
      if (a.unused !== b.unused) return a.unused - b.unused;
      return a.productName.localeCompare(b.productName, 'vi');
    });
    items.forEach((it, i) => (it.index = i + 1));
    const total = items.reduce((s, i) => s + i.total, 0);
    const unused = items.reduce((s, i) => s + i.unused, 0);
    out.push({ meta: cat.meta, items, total, unused, expired: unused === 0 && !!cat.latest && cat.latest < today, latestExpiry: cat.latest });
  }
  return out.sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a.meta.id);
    const ib = CATEGORY_ORDER.indexOf(b.meta.id);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return b.unused - a.unused;
  });
}

export function inventoryText(cat: InvCategory): string {
  const lines = [`📊 TỒN KHO ${cat.meta.title}`, `Khả dụng: ${cat.unused}/${cat.total} mã`, '━━━━━━━━━━━━━━'];
  for (const it of cat.items) {
    const cmd = `${cat.meta.prefix}${it.index}`;
    if (it.unused === 0) lines.push(`🔴 [${cmd}] ${it.productName}: HẾT MÃ (0/${it.total})`);
    else if (it.unused < 3) lines.push(`🟡 [${cmd}] ${it.productName}: còn ${it.unused}/${it.total} — cần nạp thêm`);
    else lines.push(`🟢 [${cmd}] ${it.productName}: còn ${it.unused}/${it.total}`);
  }
  return lines.join('\n');
}

/** Dữ liệu nút: tối đa 300 ký tự */
export function claimData(catId: string, product: string): string {
  return JSON.stringify({ a: 'pc', c: catId.slice(0, 30), p: clip(product, 200) });
}
/**
 *  pc: chạm sản phẩm trên thẻ tồn kho        pu: "Đã dùng" trên thẻ mã kho      fu: "Báo đã dùng" trên thẻ lọc (mở popup xác nhận)
 *  pk: "Chạm để copy" trên thẻ giữ mã        px: "Không lấy, trả mã" trên thẻ giữ mã     fk / fx: popup đã dùng thẻ lọc (Đã dùng / Không)
 */
export type PmhIdAction = 'pu' | 'fu' | 'pk' | 'px' | 'fk' | 'fx';
export type PmhPostback = { a: 'pc'; c: string; p: string } | { a: PmhIdAction; id: string };
const ID_ACTIONS: PmhIdAction[] = ['pu', 'fu', 'pk', 'px', 'fk', 'fx'];
export function parsePmhPostback(data: string): PmhPostback | null {
  try {
    const p = JSON.parse(String(data || ''));
    if (p?.a === 'pc' && typeof p.c === 'string' && typeof p.p === 'string' && p.p) return { a: 'pc', c: p.c, p: p.p };
    if (ID_ACTIONS.includes(p?.a) && typeof p.id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(p.id)) return { a: p.a, id: p.id };
  } catch {
    /* không phải nút PMH */
  }
  return null;
}

/** Thẻ tồn kho: mỗi trang 10 sản phẩm, chạm vào sản phẩm để nhận mã */
export function inventoryFlex(cat: InvCategory): Record<string, unknown> {
  const pct = cat.total ? Math.round((cat.unused / cat.total) * 100) : 0;
  const pages: InvItem[][] = [];
  for (let i = 0; i < cat.items.length && pages.length < 10; i += 10) pages.push(cat.items.slice(i, i + 10));
  if (!pages.length) pages.push([]);
  const bubbles = pages.map((items, pi) => ({
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: cat.meta.color,
      paddingAll: '10px',
      contents: [
        {
          type: 'box',
          layout: 'horizontal',
          contents: [
            { type: 'text', text: `📊 TỒN KHO ${cat.meta.title}${pages.length > 1 ? ` (${pi + 1}/${pages.length})` : ''}`, color: '#FFFFFF', weight: 'bold', size: 'sm', flex: 8, wrap: true },
            { type: 'text', text: `${pct}%`, color: '#FCD34D', weight: 'bold', size: 'xs', align: 'end', flex: 2 },
          ],
        },
        { type: 'text', text: `Khả dụng: ${cat.unused}/${cat.total} mã`, color: '#E2E8F0', size: 'xxs', margin: 'xs' },
      ],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '8px',
      spacing: 'xs',
      contents: [
        { type: 'text', text: '💡 Chạm vào sản phẩm để nhận mã', size: 'xxs', color: '#475569', align: 'center' },
        ...(items.length
          ? items.map((it) => {
              const out = it.unused === 0;
              const low = !out && it.unused < 3;
              const color = out ? '#DC2626' : low ? '#D97706' : '#059669';
              return {
                type: 'box',
                layout: 'horizontal',
                spacing: 'xs',
                alignItems: 'center',
                backgroundColor: out ? '#FEF2F2' : low ? '#FFFBEB' : it.index % 2 ? '#FFFFFF' : '#F8FAFC',
                cornerRadius: 'md',
                paddingAll: '4px',
                action: { type: 'postback', label: `${cat.meta.prefix}${it.index}`, data: claimData(cat.meta.id, it.productName), displayText: clip(`[Nhận PMH] ${it.productName}`, 300) },
                contents: [
                  { type: 'text', text: `${cat.meta.prefix}${it.index}`, weight: 'bold', size: 'xxs', color, flex: 2 },
                  { type: 'text', text: it.productName, size: 'xxs', color: out ? '#94A3B8' : '#1E293B', weight: out ? 'regular' : 'bold', flex: 7, wrap: true },
                  { type: 'text', text: out ? 'HẾT' : `${it.unused}/${it.total}`, size: 'xxs', color, weight: 'bold', align: 'end', flex: 3 },
                ],
              };
            })
          : [{ type: 'text', text: 'Chưa có sản phẩm nào.', size: 'xs', color: '#94A3B8', align: 'center' }]),
      ],
    },
  }));
  return {
    type: 'flex',
    altText: clip(`📊 Tồn kho ${cat.meta.title}: ${cat.unused}/${cat.total} mã khả dụng`, 400),
    contents: bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles },
  };
}

// ───────────────────────── Thẻ mã ─────────────────────────
export const pmhLabel = (n?: number | null) => (n && n > 0 ? String(Math.floor(n)).padStart(4, '0') : '');
export type CouponKind = 'event' | 'gvgs' | 'pmh';
export function couponKind(label: string | undefined | null): CouponKind {
  const s = lc(label);
  if (s.includes('event')) return 'event';
  if (s.includes('giờ vàng') || s.includes('gio vang') || s.includes('gvgs') || /^gv\b/.test(s)) return 'gvgs';
  return 'pmh';
}

/** Thẻ mã: nút "Chạm để copy" (LINE tự chép, không mở trang nào) + nút "Đã dùng" để kho biết mã đã dùng */
export function couponBubble(p: {
  name: string;
  productName: string;
  category: string;
  code: string;
  orderId?: string;
  warehouse?: string;
  note?: string;
  cardIndex?: number;
  source: 'stock' | 'filter';
  usedData?: string; // postback "Đã dùng"
  used?: boolean;
}): Record<string, unknown> {
  const meta = categoryMeta(p.category);
  const color = p.source === 'filter' || couponKind(p.category) === 'event' ? '#06C755' : meta.color; // thẻ lọc: xanh như nút copy
  const kv = (k: string, v: string) => ({
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    margin: 'xs',
    contents: [
      { type: 'text', text: k, color: '#64748B', size: 'xxs', flex: 4 },
      { type: 'text', text: v, color: '#0F172A', size: 'xs', weight: 'bold', flex: 6, wrap: true },
    ],
  });
  const body: unknown[] = [
    { type: 'text', text: `@${p.name.replace(/^[@\s]+/, '') || 'Bạn'}`, weight: 'bold', size: 'xs', color: '#0284C7', wrap: true },
    {
      type: 'box',
      layout: 'vertical',
      margin: 'xs',
      backgroundColor: '#F8FAFC',
      cornerRadius: 'md',
      paddingAll: '7px',
      contents: [
        { type: 'text', text: `🛍️ ${p.productName}`, size: 'xs', color: '#1E293B', weight: 'bold', wrap: true },
        ...(p.orderId ? [kv('MĐH áp dụng:', p.orderId)] : []),
        ...(p.warehouse ? [kv('Kho:', p.warehouse)] : []),
      ],
    },
    p.used
      ? { type: 'text', text: '✅ Mã đã được dùng', size: 'sm', color: '#64748B', align: 'center', margin: 'md' }
      : {
          type: 'box',
          layout: 'vertical',
          margin: 'md',
          backgroundColor: '#06C755',
          cornerRadius: 'lg',
          paddingAll: '10px',
          action: { type: 'clipboard', label: 'Chạm để copy', clipboardText: p.code },
          contents: [{ type: 'text', text: '➜ Chạm để copy', weight: 'bold', size: 'md', color: '#FFFFFF', align: 'center' }],
        },
    // Thẻ lọc: chạm xanh là chép mã ngay (LINE không báo về bot) → dòng chữ nhỏ để báo đã dùng
    ...(p.source === 'filter' && p.usedData && !p.used
      ? [{ type: 'text', text: '✓ Báo đã dùng', size: 'xs', color: '#64748B', align: 'center', margin: 'md', decoration: 'underline', action: { type: 'postback', label: 'Báo đã dùng', data: p.usedData } }]
      : []),
    ...(p.note ? [{ type: 'text', text: p.note, size: 'xxs', color: '#D97706', wrap: true, margin: 'xs' }] : []),
  ];
  return {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'horizontal',
      backgroundColor: color,
      paddingAll: '10px',
      alignItems: 'center',
      contents: [
        { type: 'text', text: `🎁 ${p.source === 'stock' ? 'MÃ COUPON' : 'LỌC PMH'} ${meta.name.toUpperCase()}`, color: '#FFFFFF', weight: 'bold', size: 'sm', flex: 1, wrap: true },
        ...(p.cardIndex
          ? [
              {
                type: 'box',
                layout: 'vertical',
                backgroundColor: '#FFFFFF',
                cornerRadius: 'md',
                paddingStart: '8px',
                paddingEnd: '8px',
                paddingTop: '2px',
                paddingBottom: '2px',
                flex: 0,
                contents: [{ type: 'text', text: `PMH ${pmhLabel(p.cardIndex)}`, color, weight: 'bold', size: 'xxs' }],
              },
            ]
          : []),
      ],
    },
    body: { type: 'box', layout: 'vertical', paddingAll: '12px', contents: body },
    ...(p.usedData && !p.used && p.source !== 'filter'
      ? {
          footer: {
            type: 'box',
            layout: 'vertical',
            paddingAll: '8px',
            contents: [{ type: 'button', style: 'secondary', height: 'sm', action: { type: 'postback', label: '✅ Đã dùng mã này', data: p.usedData, displayText: '✅ Đã dùng mã' } }],
          },
        }
      : {}),
  };
}
/** Mã xin từ kho được giữ bao lâu chờ người xin chạm "Chạm để copy"; quá hạn thì tự hoàn về kho */
export const HOLD_MIN = 15;

/**
 * Popup xác nhận của LINE (template "confirm": khung có hai nút). Chữ tối đa 240 ký tự, nhãn nút tối đa 20.
 * Dữ liệu nút ≤ 300 ký tự.
 */
export function confirmPopup(p: { alt: string; text: string; yes: { label: string; data: string; display?: string }; no: { label: string; data: string; display?: string } }): Record<string, unknown> {
  const act = (b: { label: string; data: string; display?: string }) => ({ type: 'postback', label: clip(b.label, 20), data: b.data.slice(0, 300), ...(b.display ? { displayText: clip(b.display, 300) } : {}) });
  return { type: 'template', altText: clip(p.alt, 400), template: { type: 'confirm', text: clip(p.text, 240), actions: [act(p.yes), act(p.no)] } };
}

/**
 * Thẻ GIỮ mã (sau khi chọn sản phẩm trong "tk", gửi form, hoặc được DUYỆT): chưa hiện mã, chỉ có nút "➜ Chạm để copy".
 * Chạm (postback pk) → bot ghi nhận người đó đã lấy & dùng mã, tồn kho giảm, và mở thẻ copy mã (copyCard).
 * Không chạm trong HOLD_MIN phút → mã tự hoàn về kho.
 */
export function holdCard(p: { id: string; name: string; productName: string; category: string; orderId?: string; warehouse?: string; holdUntil: number; now: number }): Record<string, unknown> {
  const meta = categoryMeta(p.category);
  const color = couponKind(p.category) === 'event' ? '#06C755' : meta.color;
  const mins = Math.max(1, Math.round((p.holdUntil - p.now) / 60000));
  const row = (k: string, v: string) => ({
    type: 'box',
    layout: 'baseline',
    spacing: 'sm',
    margin: 'xs',
    contents: [
      { type: 'text', text: k, color: '#64748B', size: 'xxs', flex: 4 },
      { type: 'text', text: v, color: '#0F172A', size: 'xs', weight: 'bold', flex: 6, wrap: true },
    ],
  });
  const bubble = {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: color,
      paddingAll: '10px',
      contents: [{ type: 'text', text: `🎁 ${meta.title}`, color: '#FFFFFF', weight: 'bold', size: 'sm', wrap: true }],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '12px',
      contents: [
        { type: 'text', text: `@${p.name.replace(/^[@\s]+/, '') || 'Bạn'}`, weight: 'bold', size: 'xs', color: '#0284C7', wrap: true },
        {
          type: 'box',
          layout: 'vertical',
          margin: 'xs',
          backgroundColor: '#F8FAFC',
          cornerRadius: 'md',
          paddingAll: '7px',
          contents: [
            { type: 'text', text: `🛍️ ${clip(p.productName, 200)}`, size: 'xs', color: '#1E293B', weight: 'bold', wrap: true },
            ...(p.orderId ? [row('MĐH áp dụng:', p.orderId)] : []),
            ...(p.warehouse ? [row('Kho:', p.warehouse)] : []),
          ],
        },
        {
          type: 'box',
          layout: 'vertical',
          margin: 'md',
          backgroundColor: '#06C755',
          cornerRadius: 'lg',
          paddingAll: '10px',
          action: { type: 'postback', label: 'Chạm để copy', data: JSON.stringify({ a: 'pk', id: p.id }), displayText: '📋 Chạm copy mã' },
          contents: [{ type: 'text', text: '➜ Chạm để copy', weight: 'bold', size: 'md', color: '#FFFFFF', align: 'center' }],
        },
        { type: 'text', text: `⏳ Mã giữ cho bạn đến ${vnTime(p.holdUntil, p.now)} (${mins} phút). Không chạm, mã tự hoàn về kho.`, size: 'xxs', color: '#D97706', wrap: true, margin: 'sm' },
        { type: 'text', text: 'Không lấy, trả mã', size: 'xxs', color: '#64748B', align: 'center', margin: 'sm', decoration: 'underline', action: { type: 'postback', label: 'Trả mã', data: JSON.stringify({ a: 'px', id: p.id }), displayText: '↩️ Không lấy mã' } },
      ],
    },
  };
  return { type: 'flex', altText: clip(`🎁 ${meta.title} — ${p.productName}: chạm để copy trong ${mins} phút`, 400), contents: bubble };
}

/** Thẻ copy mã (mở ra sau khi chạm): hiện mã, nút copy của LINE, dòng ghi nhận người dùng */
export function copyCard(p: { name: string; productName: string; category: string; code: string; orderId?: string; cardIndex?: number; usedAt: number; now: number; note?: string }): Record<string, unknown> {
  const meta = categoryMeta(p.category);
  const label = `${couponKind(p.category) === 'event' ? 'Coupon Event' : couponKind(p.category) === 'gvgs' ? 'Coupon GVGS' : 'PMH'}${p.cardIndex ? ` ${pmhLabel(p.cardIndex)}` : ''}`;
  const bubble = {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: '#06C755',
      paddingAll: '10px',
      contents: [{ type: 'text', text: `📋 COPY MÃ ${meta.name.toUpperCase()}`, color: '#FFFFFF', weight: 'bold', size: 'sm', wrap: true }],
    },
    body: {
      type: 'box',
      layout: 'vertical',
      paddingAll: '12px',
      contents: [
        { type: 'text', text: `🛍️ ${clip(p.productName, 200)}`, size: 'xs', color: '#1E293B', weight: 'bold', wrap: true },
        ...(p.orderId ? [{ type: 'text', text: `MĐH: ${p.orderId}`, size: 'xxs', color: '#64748B', margin: 'xs' }] : []),
        { type: 'text', text: p.code, size: 'xl', weight: 'bold', color: '#0F172A', align: 'center', margin: 'md', wrap: true },
        {
          type: 'button',
          style: 'primary',
          color: '#06C755',
          height: 'sm',
          margin: 'md',
          action: { type: 'clipboard', label: '📋 Copy mã', clipboardText: p.code },
        },
        { type: 'text', text: `✅ ${label} · ${p.name} dùng lúc ${vnTime(p.usedAt, p.now)}`, size: 'xxs', color: '#059669', wrap: true, margin: 'md' },
        ...(p.note ? [{ type: 'text', text: p.note, size: 'xxs', color: '#D97706', wrap: true, margin: 'xs' }] : []),
      ],
    },
  };
  return { type: 'flex', altText: clip(`📋 Mã ${meta.name} — ${p.productName}: ${p.code}`, 400), contents: bubble };
}

/** Popup trước khi ghi "đã dùng" cho thẻ PMH lọc (bấm nhầm thì chọn Không) */
export function filteredUsedPopup(p: { id: string; label: string }): Record<string, unknown> {
  return confirmPopup({
    alt: `Xác nhận đã dùng ${p.label}?`,
    text: `Xác nhận ĐÃ DÙNG ${p.label}?\nSau khi xác nhận không đổi lại được.`,
    yes: { label: 'Đã dùng', data: JSON.stringify({ a: 'fk', id: p.id }), display: '✅ Xác nhận đã dùng' },
    no: { label: 'Không', data: JSON.stringify({ a: 'fx', id: p.id }) },
  });
}

export function couponFlex(p: Parameters<typeof couponBubble>[0]): Record<string, unknown> {
  return { type: 'flex', altText: clip(`🎁 Mã coupon ${categoryMeta(p.category).name} — ${p.productName}`, 400), contents: couponBubble(p) };
}
/** Nhiều thẻ: gói 10 thẻ một carousel, tối đa 5 tin (giới hạn của một lần trả lời) */
export function cardMessages(bubbles: Record<string, unknown>[], alt: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < bubbles.length && out.length < 5; i += 10) {
    const chunk = bubbles.slice(i, i + 10);
    out.push({ type: 'flex', altText: clip(alt, 400), contents: chunk.length === 1 ? chunk[0] : { type: 'carousel', contents: chunk } });
  }
  return out;
}

// ───────────────────────── Lệnh chữ ─────────────────────────
const CANCEL = '(?:huỷ\\s*mã|hủy\\s*mã|huy\\s*mã|huy\\s*ma|trả\\s*mã|tra\\s*ma|revoke|cancel|huỷ|hủy|huy|trả)';
export function parseCancel(text: string): { target?: string; bare?: boolean } | null {
  const t = String(text || '').normalize('NFC').trim();
  const m = t.match(new RegExp(`^[./!#]?${CANCEL}\\s*[:\\-]?\\s*([A-Za-z0-9_-]{4,40})$`, 'i'));
  if (m) return { target: m[1].toUpperCase() };
  if (new RegExp(`^[./!#]?${CANCEL}$`, 'i').test(t)) return { bare: true };
  return null;
}
export function parseTk(text: string): { query: string } | null {
  const m = String(text || '').normalize('NFC').trim().match(/^[./!#]?(?:tk|tồn kho|ton kho|tonkho|kiểm tra tồn|kiem tra ton)(?:\s+(.+))?$/i);
  return m ? { query: (m[1] || '').trim() } : null;
}
/** Dán đúng 1 mã (8–12 chữ/số, có cả chữ lẫn số) → tra trạng thái */
export function bareCode(text: string): string | null {
  const t = String(text || '').trim();
  if (!/^[A-Za-z0-9]{8,12}$/.test(t) || !/[A-Za-z]/.test(t) || !/\d/.test(t)) return null;
  return t.toUpperCase();
}
export const isCmdList = (t: string) => /^[./!#]?(?:cp|cu ?phap|cú ?pháp)$/i.test(String(t || '').normalize('NFC').trim());
export const isUnusedList = (t: string) => /^[./!#]?csd$/i.test(String(t || '').trim());
export const isPmhHelp = (t: string) => /^[./!#]?(?:hdpmh|hd pmh|pmh)$/i.test(String(t || '').normalize('NFC').trim());

/** "e3", "gv12"… — bản gốc chỉ hướng dẫn chạm thẻ (không cấp mã qua cú pháp số). Số trần không tính (dễ trùng chat thường). */
export function isClaimByNumber(text: string): boolean {
  return /^(?:e|event|gv|gvgs|h|honor|v|vivo|ss|samsung|ap|apple|op|oppo|mi|xiaomi)\s*\d{1,2}(?:[\s:.-]+[A-Za-z0-9_-]{4,30})?$/i.test(String(text || '').trim());
}

/** Lệnh duyệt: "DUYỆT" (tất cả) hoặc "DUYỆT <MĐH>"; lệnh tự đặt thay cho chữ DUYỆT */
export function parseApprove(text: string, command = 'DUYỆT'): { all: true } | { orderId: string } | null {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
  const t = fold(String(text || '').replace(/^[./!#]/, ''));
  const words = [...new Set([fold(command || 'DUYỆT'), 'duyet', 'approve'])].filter(Boolean);
  for (const w of words) {
    if (t === w) return { all: true };
    const m = t.match(new RegExp(`^${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+([a-z0-9_-]{4,25})$`, 'i'));
    if (m) return { orderId: m[1].toUpperCase() };
  }
  return null;
}

// ───────────────────────── Form xin PMH ─────────────────────────
/** Form đúng mẫu: dòng đầu có "lấy/xin/đăng ký PMH" hoặc "[PMH] …", có Loại PMH và MĐH */
export function isPmhForm(text: string): boolean {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return false;
  const header = lines[0].normalize('NFC');
  if (!(/(form\s*mẫu\s*lấy\s*pmh|lấy\s*pmh|xin\s*pmh|đăng\s*ký\s*pmh|^\[\s*pmh\s*\])/i.test(header) || /^📝.*pmh/i.test(header))) return false;
  const headerProduct = header.match(/^\[\s*(?:đăng\s*ký\s*pmh|pmh)\s*\]\s*(.+)$/i)?.[1]?.trim() || '';
  const rest = lines.slice(1).map((l) => l.normalize('NFC'));
  const hasType = !!headerProduct || rest.some((l) => /^(?:loại(?:\s*pmh)?|mệnh\s*giá|sản\s*phẩm|sp)\s*[:：]\s*\S/i.test(l));
  const ORDER = /^(?:mđh|mdh|mã\s*đh|mã\s*đơn\s*hàng|đơn\s*hàng)(?:\s*áp\s*dụng)?\s*[:：]?\s*/i;
  const hasOrder = rest.some((l, i) => {
    if (new RegExp(ORDER.source + '[A-Za-z0-9_-]{4,25}\\s*$', 'i').test(l)) return true;
    if (new RegExp(ORDER.source + '$', 'i').test(l)) return /^[A-Za-z0-9_-]{4,25}$/.test(rest[i + 1] || '');
    return false;
  });
  return hasType && hasOrder;
}
export interface PmhForm {
  warehouse: string;
  orderId: string;
  product: string;
  managerName: string;
}
export function parsePmhForm(text: string): PmhForm {
  const lines = String(text || '').normalize('NFC').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let warehouse = '';
  let orderId = '';
  let type = '';
  let product = '';
  let managerName = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const low = line.toLowerCase();
    if (i === 0 || line.startsWith('📝') || line.startsWith('[') || line.startsWith('==') || line.startsWith('━━') || low.includes('form mẫu') || low.includes('lấy pmh')) {
      const h = line.match(/^\[(?:\s*đăng\s*ký\s*pmh|\s*pmh)\s*\]\s*(.*)$/i);
      if (h && h[1].trim()) product = h[1].trim();
      if (i === 0 || !/[:：]/.test(line)) continue;
    }
    if (!warehouse && /^(?:mã\s*)?(?:kho|siêu thị|st)\b/i.test(line)) {
      const m = line.match(/(?:kho|siêu thị|st)(?:\s*áp\s*dụng)?[\s:：.-]*([A-Za-z0-9_-]{2,10})/i);
      if (m) warehouse = m[1];
    }
    if (!orderId && /(mđh|mdh|đơn hàng|mã đh|áp dụng)/i.test(low)) {
      const m = line.match(/(?:mđh|mdh|đơn\s*hàng|mã\s*đh|mã\s*đơn\s*hàng)(?:\s*áp\s*dụng)?[\s:：.-]*([A-Za-z0-9_-]{4,25})/i);
      if (m) orderId = m[1].toUpperCase();
      else if (/[:：]\s*$/.test(line) && /^[A-Za-z0-9_-]{4,25}$/.test(lines[i + 1] || '')) orderId = lines[i + 1].toUpperCase();
    }
    if (!type && /^(?:loại|mệnh giá|pmh\s*[:：]|phiếu\s*[:：])/i.test(line)) {
      const m = line.match(/(?:loại\s*(?:pmh)?|mệnh giá|pmh|phiếu)[\s:：.-]+(.+)/i);
      if (m) type = m[1].trim();
    }
    if (!product && /^(?:sản phẩm|sp)\s*[:：]/i.test(line)) {
      const m = line.match(/(?:sản phẩm|sp)[\s:：.-]+(.+)/i);
      if (m) product = m[1].trim();
    }
    if (!managerName && /^(?:quản lý|ql|người xin|tên)\s*[:：]/i.test(line)) {
      const m = line.match(/(?:quản lý|ql|người xin|tên)[\s:：.-]*(.+)/i);
      if (m) managerName = m[1].trim();
    }
  }
  return { warehouse, orderId, product: product || type, managerName };
}

/** Danh sách cú pháp ("cp") */
export function syntaxListText(coupons: CouponLike[], template?: string): string {
  const map = new Map<string, string>();
  for (const c of coupons) {
    const name = String(c.productName || c.type || '').trim();
    if (!name) continue;
    if (!map.get(name)) map.set(name, (c.syntax || '').trim());
  }
  const sample = (name: string) => (template || '📝 FORM MẪU LẤY PMH\nLoại PMH: {sp}\nMĐH Áp dụng: 12345678').replace(/\{sp\}/g, name);
  if (!map.size) return `📋 MẪU CÚ PHÁP XIN PMH\n\n${sample('Tên sản phẩm')}\n\n(Kho chưa có mã nào — quản lý nạp mã trong app: Bot LINE › Coupon.)`;
  const rows = [...map.entries()].slice(0, 40).map(([name, syn], i) => `${i + 1}. 🛍️ ${name}\n${sample(syn || name)}`);
  return clip(['📋 CÚ PHÁP XIN PMH', '━━━━━━━━━━━━━━', ...rows, '━━━━━━━━━━━━━━', '💡 Chép form của sản phẩm, sửa MĐH rồi gửi. Gõ "tk" để xem tồn kho.'].join('\n\n'), 4900);
}

// ───────────────────────── Lọc tin chuyển tiếp ─────────────────────────
/** Tin thống kê / tồn kho / phân bổ: tuyệt đối không coi là tin phát mã */
export function isStatsReport(text: string): boolean {
  const low = lc(text);
  if (!low) return false;
  const kws = ['thống kê pmh', 'thong ke pmh', 'thống kê tồn kho', 'thong ke ton kho', 'pmh còn lại', 'pmh con lai', 'tồn kho pmh', 'ton kho pmh', 'báo cáo pmh', 'bao cao pmh', 'báo cáo tồn kho', 'số lượng phân bổ', 'so luong phan bo', 'bảng thống kê', 'bang thong ke'];
  if (kws.some((k) => low.includes(k))) return true;
  if (/(?:thống\s*kê|báo\s*cáo|tồn\s*kho).*(?:\d{1,2}h|\bpmh\b|còn\s*lại)/i.test(text)) return true;
  if ((String(text).match(/:\s*\d+[.,]?\d*\s*(?:phiếu|phieu|cái|chiếc|❌|⚠️)/gi) || []).length >= 2) return true;
  if ((String(text).match(/(?:dưới|từ|trên)\s*\d+.*:\s*\d+/gi) || []).length >= 2) return true;
  return false;
}
export function isValidCouponCode(code: string): boolean {
  const c = String(code || '').trim();
  if (c.length < 5 || c.length > 40) return false;
  if (/^\d+$/.test(c) && c.length < 7) return false;
  if (/(?:phiếu|phieu|triệu|trieu|nghìn|nghin|\btr\b|\bvnd\b|hết|het|hạn|han)/i.test(c)) return false;
  return /^[A-Za-z0-9_-]+$/.test(c);
}
// Mũi tên trước dòng mã: hệ thống phát mã dùng nhiều kiểu (➔ U+2794, ➜ U+279C, →, ➤, ▶…)
const ARROW = '(?:[➔➙➛➜➝➞➟➠➡➢➣➤➥➦→⇒⟶►▶▸•]|->|=>)';
const PMH_LINE = new RegExp(`${ARROW}?\\s*(?:pmh|phiếu)\\s*([^:]*?)\\s*:\\s*([A-Za-z0-9_-]{4,40})`, 'i');

/** Tách tin gộp thành từng khối phát mã */
export function pmhBlocks(text: string): string[] {
  if (!text || isStatsReport(text)) return [];
  let blocks = text.split(/[━─—\-=_~]{3,}/).map((b) => b.trim()).filter(Boolean);
  const multi = (text.match(new RegExp(`${ARROW}\\s*(?:PMH|phiếu|❌|⚠️)|^\\s*(?:❌|⚠️)`, 'gimu')) || []).length > 1;
  if (blocks.length <= 1 && multi) {
    const entries: string[] = [];
    let cur: string[] = [];
    let hasResult = false;
    for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      if (hasResult && cur.length) {
        entries.push(cur.join('\n'));
        cur = [];
        hasResult = false;
      }
      cur.push(line);
      if (new RegExp(`${ARROW}\\s*(?:PMH|phiếu|❌|⚠️)|\\bPMH\\s*[:\\s]|^\\s*(?:❌|⚠️)`, 'iu').test(line)) hasResult = true;
    }
    if (cur.length) entries.push(cur.join('\n'));
    if (entries.length > 1) blocks = entries;
  }
  return blocks.filter((b) => {
    if (isStatsReport(b)) return false;
    const hasCode = b.split(/\r?\n/).some((l) => {
      const m = l.trim().match(PMH_LINE);
      return !!m && isValidCouponCode(m[2]);
    });
    return hasCode;
  });
}

export interface PmhItem {
  recipient: string;
  productName: string;
  category: string;
  code: string;
  orderId?: string;
  note?: string;
}

/** Đọc một khối: người nhận, các mã, MĐH, mã bị thu hồi */
export function blockDetails(block: string): PmhItem[] {
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let recipient = '';
  let orderId = block.match(/(?:mđh\s*(?:áp dụng)?|mdh|đơn hàng|trùng\s*mđh)[\s:.\-\r\n]*([A-Za-z0-9_-]{6,30})/i)?.[1] || '';
  let revoked = '';
  const codes: { type: string; code: string }[] = [];
  for (const line of lines) {
    const low = line.toLowerCase();
    const m = line.match(PMH_LINE);
    if (m && isValidCouponCode(m[2])) {
      codes.push({ type: m[1].trim(), code: m[2].trim() });
      continue;
    }
    const rv = line.match(/(?:thu hồi|đã thu hồi|mã cũ)[\s:.-]*(?:mã\s*)?[:.-]*\s*["'(]?([A-Za-z0-9_-]{4,40})["')]?/i);
    if (rv && !revoked) revoked = rv[1];
    if (!orderId && /(mđh|mdh|đơn hàng)/.test(low)) {
      const o = line.match(/(?:mđh\s*(?:áp dụng)?|mdh|đơn hàng)[\s:.-]*([A-Za-z0-9_-]{4,25})/i);
      if (o) orderId = o[1];
      continue;
    }
    const system =
      /pmh|mđh|áp dụng|kho|loại|thu hồi|cấp lại|trùng|chuyển tiếp|lưu ý|chú ý/.test(low) || (orderId && line.includes(orderId)) || /^[A-Za-z0-9_-]{6,30}\)?$/.test(line) || new RegExp(`^${ARROW}`).test(line) || /^[❌⚠️🚫❗⛔]/u.test(line);
    if (!recipient && !system) recipient = line.replace(/^[@👤ℹ️🔄\s]+/u, '').trim();
  }
  recipient = recipient || 'Quản lý';
  return codes.map((c) => {
    const raw = c.type;
    let category = 'Event';
    if (/event/i.test(raw)) category = 'Event';
    else if (/gv|giờ vàng/i.test(raw)) category = 'Giờ Vàng';
    else if (raw) category = raw.replace(/^pmh\s*/i, '').trim() || 'Event';
    let productName = raw || 'Phiếu mua hàng PMH';
    if (!/^(pmh|bếp|nồi|quạt|tủ|máy|tivi|loa)/i.test(productName)) productName = `PMH ${productName}`;
    return { recipient, productName, category, code: c.code, orderId: orderId || undefined, note: revoked ? `(Thu hồi: ${revoked})` : undefined };
  });
}

// So khớp tên người nhận (giữ cách làm của bản gốc: chuỗi tên đầy đủ, mã NV, họ + tên)
const STOP = new Set(['tc', 'boss', 'boss1', 'boss2', 'ql', 'qst', 'am', 'sm', 'nv', 'tvbh', 'kho', 'tn', 'gh', 'ctv', 'str', 'agi', 'cth', 'bli', 'cma', 'hgi', 'kgi', 'lan', 'tgi', 'vlo', 'btr', 'dth', 'tvi', 'tvinh', 'dmx', 'tgdd', 'dml', 'dmm', 'dms', 'mwg', 'pmh']);
const norm = (s: string) => (s || '').normalize('NFC').toLowerCase().replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
const noAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
const nameTokens = (s: string) =>
  norm(s)
    .replace(/\d+/g, ' ')
    .split(/[\s_\-/.,|:()[\]@]+/)
    .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
    .filter((t) => t.length >= 2 && !STOP.has(t));
function recipientText(block: string): string {
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const keep = lines.filter((l) => {
    const low = l.toLowerCase();
    if (new RegExp(`^${ARROW}`).test(l)) return false;
    if (new RegExp(`${ARROW}\\s*(?:pmh|phiếu|❌|⚠️|🚫|❗|⛔)`, 'iu').test(l)) return false;
    if (/thu hồi|cấp lại|trùng mđh|mđh:|mđh áp dụng/.test(low)) return false;
    if (/^(?=.*\d)[A-Za-z0-9]{8,25}\)?$/.test(l)) return false;
    return true;
  });
  return keep.length ? keep.join(' ') : block;
}
export function employeeId(text: string): string | null {
  const n = norm(text);
  const ms = [...n.matchAll(/(?<!\d)(\d{4,6})(?!\d)/g)];
  if (!ms.length) return null;
  if (ms.length >= 2) return ms[ms.length - 1][1];
  const num = ms[0][1];
  if (num.length >= 5) return num;
  const idx = ms[0].index ?? 0;
  if (nameTokens(n.slice(idx + num.length)).length > 0 && nameTokens(n.slice(0, idx)).length === 0) return null;
  return num;
}
export function blockBelongsTo(block: string, names: string[]): boolean {
  if (!block || !names.length) return false;
  const nb = norm(block);
  const rt = recipientText(block);
  const rEmp = employeeId(rt);
  const rTok = new Set(nameTokens(rt));
  const rNo = new Set([...rTok].map(noAccent));
  for (const name of names) {
    if (!name || name.trim().length < 2) continue;
    const nn = norm(name);
    if (nb.includes(nn)) return true;
    const cEmp = employeeId(nn);
    if (cEmp && rEmp) {
      if (cEmp === rEmp) return true;
      continue;
    }
    const toks = nameTokens(nn);
    if (toks.length >= 2) {
      const last = toks[toks.length - 1];
      if (rTok.has(last) && toks.some((p) => p !== last && rTok.has(p))) return true;
      if (rNo.has(noAccent(last)) && toks.some((p) => p !== last && rNo.has(noAccent(p)))) return true;
    }
  }
  return false;
}

/** Có phải tin gộp phát mã không (để lọc) */
export function looksLikePmhList(text: string, explicit: boolean): boolean {
  if (isStatsReport(text)) return false;
  const blocks = pmhBlocks(text);
  if (!blocks.length) return false;
  return blocks.length > 1 || explicit || (!isPmhForm(text) && new RegExp(`${ARROW}\\s*(?:PMH|phiếu)`, 'i').test(text));
}
export function filterPmh(text: string, names: string[]): { total: number; items: PmhItem[] } {
  const blocks = pmhBlocks(text);
  const clean = names.map((n) => (n || '').trim()).filter(Boolean);
  const mine = clean.length ? blocks.filter((b) => blockBelongsTo(b, clean)) : [];
  const seen = new Set<string>();
  const items: PmhItem[] = [];
  for (const b of mine)
    for (const it of blockDetails(b)) {
      const k = `${it.code}|${it.recipient.toLowerCase()}`;
      if (!seen.has(k)) {
        seen.add(k);
        items.push(it);
      }
    }
  return { total: blocks.length, items };
}
/** "nhận phiếu", "nhan phieu", "lấy phiếu": mở lại thẻ các mã đang giữ cho mình */
export const isTakeHeld = (text: string) => /^[./!#]?(?:nhận|nhan|lấy|lay)\s*(?:phiếu|phieu|pmh|mã|ma)$/i.test(String(text || '').normalize('NFC').trim());

export const filteredId = (storeCode: string, code: string, recipient: string) => `${storeCode}_${`${code}_${recipient}`.replace(/[^a-zA-Z0-9_-]/g, '_')}`.slice(0, 300);

export const PMH_HELP = [
  '🎁 PMH / COUPON',
  '• tk — tồn kho (tk event · tk gv · tk honor …), chạm sản phẩm để nhận mã',
  '• cp — cú pháp xin mã từng sản phẩm',
  '• Form xin mã:',
  '  📝 FORM MẪU LẤY PMH',
  '  Loại PMH: <tên sản phẩm>',
  '  MĐH Áp dụng: <mã đơn>',
  '• Xin / được duyệt mã → chạm "Chạm để copy" trong 15 phút để lấy mã, quá hạn mã tự hoàn về kho',
  '• nhận phiếu — mở lại thẻ các mã đang giữ cho bạn',
  '• huy <mã | MĐH> — trả mã về kho',
  '• Dán 1 mã — xem mã đã dùng chưa',
  '• Chat riêng: chuyển tiếp tin gộp phát mã → bot lọc mã của bạn; csd — thẻ chưa dùng tháng này + mã kho đang giữ cho bạn',
  '• Người duyệt: DUYỆT (tất cả) · DUYỆT <MĐH>',
].join('\n');
