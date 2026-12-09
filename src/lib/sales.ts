// Báo cáo khai thác: danh mục mặt hàng, tính doanh thu, soạn tin gửi Zalo, cộng dồn thống kê.
import type { SalesAgg, SalesExtra, SalesFlags, SalesGroup, SalesGroupKey, SalesItem, SalesReport } from './types';

/** Nhóm hiển thị. Nhóm VAS cũ không còn; VAS là một mặt hàng trong nhóm Ưu tiên. */
export const GROUP_ORDER: SalesGroupKey[] = ['main', 'priority', 'accessory', 'appliance'];
/** Bản danh mục lưu từ phiên bản cũ có nhóm VAS: thay bằng mặc định mới */
const LEGACY_GROUPS: SalesGroupKey[] = ['vas'];

export const GROUP_META: Record<SalesGroupKey, { name: string; short: string; icon: string; color: string; emoji: string }> = {
  main: { name: 'Sản phẩm chính', short: 'SP chính', icon: 'box', color: 'blue', emoji: '📦' },
  priority: { name: 'Ưu tiên', short: 'Ưu tiên', icon: 'star', color: 'orange', emoji: '⭐' },
  accessory: { name: 'Phụ kiện', short: 'Phụ kiện', icon: 'headphones', color: 'pink', emoji: '🎧' },
  appliance: { name: 'Gia dụng', short: 'Gia dụng', icon: 'home', color: 'green', emoji: '🏠' },
  vas: { name: 'VAS', short: 'VAS', icon: 'shield', color: 'indigo', emoji: '🛡️' },
};

const it = (key: string, name: string, money?: boolean): SalesItem => (money ? { key, name, money } : { key, name });
/** Mục nhập doanh thu (triệu đồng) */
const rev = (key: string, name: string): SalesItem => it(key, name, true);

/** Danh mục mặc định: mọi mặt hàng đều nhập doanh thu (triệu đồng). */
export const DEFAULT_CATALOG: SalesGroup[] = [
  {
    key: 'main',
    name: 'Sản phẩm chính',
    items: [
      rev('tivi', 'Tivi'),
      rev('loa_karaoke', 'Loa Karaoke'),
      rev('tu_lanh', 'Tủ lạnh'),
      rev('tu_dong', 'Tủ đông'),
      rev('may_giat', 'Máy giặt'),
      rev('may_say', 'Máy sấy'),
      rev('may_lanh', 'Máy lạnh'),
      rev('smartphone', 'Smartphone'),
      rev('tablet', 'Tablet'),
      rev('laptop', 'Laptop'),
    ],
  },
  {
    key: 'priority',
    name: 'Ưu tiên',
    items: [
      rev('sim', 'SIM'),
      rev('dong_ho', 'Đồng hồ'),
      rev('smartwatch', 'SmartWatch'),
      rev('vas', 'VAS (Vieon, Kas, Office)'),
      rev('bh_1_doi_1', 'Bảo hiểm 1 đổi 1'),
      rev('bh_mo_rong', 'Bảo hiểm mở rộng'),
      rev('bh_roi_vo', 'Bảo hiểm rơi vỡ'),
    ],
  },
  {
    key: 'accessory',
    name: 'Phụ kiện',
    items: [rev('loa', 'Loa'), rev('camera', 'Camera'), rev('the_nho', 'Thẻ nhớ'), rev('den_nlmt', 'Đèn NLMT'), rev('sac_du_phong', 'Sạc dự phòng'), rev('tai_nghe', 'Tai nghe')],
  },
  {
    key: 'appliance',
    name: 'Gia dụng',
    items: [
      it('may_loc_nuoc', 'Máy lọc nước'),
      it('robot_hut_bui', 'Robot hút bụi'),
      it('quat_dieu_hoa', 'Quạt điều hoà'),
      it('quat_gio', 'Quạt gió'),
      it('noi_com', 'Nồi cơm'),
      it('noi_chien', 'Nồi chiên'),
      it('may_loc_kk', 'Máy lọc KK'),
      it('bep_dien', 'Bếp điện'),
      it('bep_gas', 'Bếp gas'),
      it('dcnb', 'DCNB'),
    ],
  },
];

/** Danh mục của kho: dùng bản quản lý đã chỉnh. Bản lưu có nhóm cũ (Gia dụng/VAS) thì thay bằng mặc định mới. */
export function catalogOf(stored?: SalesGroup[] | null): SalesGroup[] {
  const usable = stored && !stored.some((g) => LEGACY_GROUPS.includes(g.key)) ? stored : null;
  // mọi mặt hàng nhập doanh thu, kể cả danh mục đã lưu trước đây có mặt hàng nhập số lượng
  const all = (g: SalesGroup): SalesGroup => ({ ...g, items: g.items.map((x) => ({ ...x, money: true })) });
  return GROUP_ORDER.map((k) => all(usable?.find((g) => g.key === k) || DEFAULT_CATALOG.find((g) => g.key === k)!));
}

/** Tạo khoá ổn định từ tên mặt hàng (bỏ dấu tiếng Việt) */
export function slugKey(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'muc'
  );
}

// ---------- Doanh thu: gõ rút gọn theo triệu ----------
/** Tính biểu thức cộng/trừ đơn giản: "5+3+4", "8,5", "0.56". Trả về triệu đồng, hoặc null nếu không hợp lệ. Không dùng eval. */
/** Ô tiền nhập số đồng đầy đủ (có thể cộng nhiều khoản: 9000000+5000000). Trả về triệu, đúng tới đồng. */
export function evalRevenue(expr: string): number | null {
  const s = expr.replace(/[\s.,]/g, '');
  if (!s) return 0;
  if (!/^[+-]?\d+([+-]\d+)*$/.test(s)) return null;
  let dong = 0;
  for (const m of s.matchAll(/([+-]?)(\d+)/g)) dong += (m[1] === '-' ? -1 : 1) * Number(m[2]);
  if (!Number.isFinite(dong) || dong < 0 || dong > 100000 * 1_000_000) return null;
  return Math.round(dong) / 1_000_000;
}
/** Số đồng đang gõ → có dấu chấm ngăn nghìn, giữ dấu cộng/trừ: 9000000+5000 → 9.000.000+5.000 */
export function fmtDigits(raw: string): string {
  return raw.replace(/\d+/g, (d) => d.replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
}
export function fmtTr(n: number): string {
  return (Math.round(n * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

/** Triệu → đủ số đồng, có dấu chấm ngăn nghìn: 9 → "9.000.000", 0,56 → "560.000" */
export function fmtVnd(tr: number): string {
  return String(Math.round(tr * 1_000_000)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Số triệu → chuỗi để gõ lại (dấu phẩy thập phân) */
/** Triệu (đã lưu trên báo cáo) → số đồng để nhập lại vào ô */
export const vndText = (tr: number) => String(Math.round(tr * 1_000_000));

/** Phần trăm làm tròn, không chia cho 0 */
export const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

// ---------- Đơn hàng ----------
export type SlowKey = 'traGop' | 'moVi';
export const SLOW_KEYS: SlowKey[] = ['traGop', 'moVi'];

/** Mục thêm đang gõ: tên + số đồng đang nhập */
export interface SalesDraftExtra {
  group: SalesGroupKey;
  name: string;
  text: string;
}

export interface SalesDraft {
  revenueExpr: string;
  flags: SalesFlags;
  slowText: Record<SlowKey, string>; // doanh thu trả góp / Ví đang gõ (số đồng)
  items: Record<string, number>;
  amounts: Record<string, number>; // triệu đồng
  amountText: Record<string, string>; // ô đang gõ số tiền (số đồng)
  extras: SalesDraftExtra[];
  note: string;
}

export const emptyDraft = (): SalesDraft => ({
  revenueExpr: '',
  flags: { traGop: false, moVi: false, chienGia: false },
  slowText: { traGop: '', moVi: '' },
  items: {},
  amounts: {},
  amountText: {},
  extras: [],
  note: '',
});

export interface SalesSummary {
  groupOf: Record<string, SalesGroupKey>; // khoá mặt hàng → nhóm
  revenue: number;
  slow: Record<SlowKey, number>; // doanh thu trả góp / Ví (triệu), chỉ tính khi bật cờ
  items: Record<string, number>;
  amounts: Record<string, number>;
  extras: SalesExtra[];
  groupQty: Partial<Record<SalesGroupKey, number>>;
  qty: number;
  names: Record<string, string>;
}

/** Dựng lại số liệu đơn hàng từ báo cáo đã lưu (xem lại, xuất ảnh) */
export function summaryOfReport(r: SalesReport): SalesSummary {
  return {
    groupOf: r.groupOf || {},
    revenue: r.revenue,
    slow: { traGop: r.slow?.traGop || 0, moVi: r.slow?.moVi || 0 },
    items: r.items || {},
    amounts: r.amounts || {},
    extras: r.extras || [],
    groupQty: r.groupQty || {},
    qty: r.qty || 0,
    names: r.names || {},
  };
}

export function draftFromReport(r: SalesReport): SalesDraft {
  return {
    revenueExpr: r.revenue ? vndText(r.revenue) : '',
    flags: { ...r.flags },
    slowText: { traGop: r.slow?.traGop ? vndText(r.slow.traGop) : '', moVi: r.slow?.moVi ? vndText(r.slow.moVi) : '' },
    items: { ...r.items },
    amounts: { ...r.amounts },
    amountText: Object.fromEntries(Object.entries(r.amounts).map(([k, v]) => [k, vndText(v)])),
    extras: r.extras.filter((x) => x.amount).map((x) => ({ group: x.group, name: x.name, text: vndText(x.amount || 0) })),
    note: r.note || '',
  };
}

/** Doanh thu trả góp / Ví đã nhập hợp lệ (triệu). Không bật cờ thì bằng 0. */
export function slowOf(d: Pick<SalesDraft, 'flags' | 'slowText'>): Record<SlowKey, number> {
  return {
    traGop: d.flags.traGop ? evalRevenue(d.slowText.traGop) ?? 0 : 0,
    moVi: d.flags.moVi ? evalRevenue(d.slowText.moVi) ?? 0 : 0,
  };
}

/** Gom số liệu đơn hàng từ bản nháp theo danh mục */
export function summarize(d: SalesDraft, catalog: SalesGroup[]): SalesSummary {
  const items: Record<string, number> = {};
  const amounts: Record<string, number> = {};
  const names: Record<string, string> = {};
  const groupOf: Record<string, SalesGroupKey> = {};
  const groupQty: Partial<Record<SalesGroupKey, number>> = {};
  let qty = 0;
  for (const g of catalog) {
    for (const x of g.items) groupOf[x.key] = g.key;
    for (const x of g.items) {
      // mọi mặt hàng nhập doanh thu; mỗi mục có doanh thu tính là 1 món
      const v = Math.round((d.amounts[x.key] || 0) * 100) / 100;
      if (v > 0) {
        amounts[x.key] = v;
        names[x.key] = x.name;
        groupQty[g.key] = (groupQty[g.key] || 0) + 1;
        qty += 1;
      }
    }
  }
  const extras: SalesExtra[] = [];
  for (const e of d.extras) {
    const v = evalRevenue(e.text || '') ?? 0;
    if (!e.name.trim() || v <= 0) continue;
    extras.push({ group: e.group, name: e.name.trim(), amount: Math.round(v * 100) / 100 });
    groupQty[e.group] = (groupQty[e.group] || 0) + 1;
    qty += 1;
  }
  return { groupOf, revenue: evalRevenue(d.revenueExpr) ?? 0, slow: slowOf(d), items, amounts, extras, groupQty, qty, names };
}

/** Các ô trả chậm đang bật, kèm số tiền. Ví dụ: ["Trả góp 3 Tr", "Ví 1 Tr"] */
export function slowParts(flags: SalesFlags, slow: Record<SlowKey, number>): string[] {
  const out: string[] = [];
  if (flags.traGop) out.push(`Trả góp ${fmtTr(slow.traGop)} Tr`);
  if (flags.moVi) out.push(`Ví ${fmtTr(slow.moVi)} Tr`);
  return out;
}

/** Doanh thu trả chậm = trả góp + Ví (triệu) */
export const slowTotal = (slow: Record<SlowKey, number>) => slow.traGop + slow.moVi;

/** Mặt hàng bảo hiểm: khoá bắt đầu bằng bh_ */
export const isInsuranceKey = (k: string) => k.startsWith('bh_');

// ---------- Tin nhắn gửi Zalo ----------
export interface TextInfo {
  userCode?: string | null;
  userName: string;
  storeCode: string;
  at: number;
  timeText: string; // "14:35 · 27/11/2026"
}

export function salesText(sum: SalesSummary, d: Pick<SalesDraft, 'flags' | 'note'>, catalog: SalesGroup[], info: TextInfo): string {
  const L: string[] = [];
  L.push('📊 BÁO CÁO KHAI THÁC');
  L.push(`👤 ${info.userCode ? `${info.userCode} - ` : ''}${info.userName} · Kho ${info.storeCode}`);
  L.push(`🕒 ${info.timeText}`);
  L.push(`💰 Doanh thu: ${fmtTr(sum.revenue)} Tr`);
  const parts = slowParts(d.flags, sum.slow);
  if (parts.length) L.push(`💳 ${parts.join(' · ')}${sum.revenue > 0 ? ` (${pct(slowTotal(sum.slow), sum.revenue)}%)` : ''}`);
  if (d.flags.chienGia) L.push('🏷️ Chiến giá');
  const lines: string[] = [];
  for (const g of catalog) {
    const list: string[] = [];
    for (const x of g.items) if (sum.amounts[x.key]) list.push(`${x.name} ${fmtTr(sum.amounts[x.key])} Tr`);
    for (const e of sum.extras.filter((e) => e.group === g.key)) list.push(`${e.name} ${fmtTr(e.amount || 0)} Tr`);
    if (list.length) lines.push(`${GROUP_META[g.key].emoji} ${list.join(', ')}`);
  }
  if (lines.length) {
    L.push('━━━━━━━━━━');
    L.push(...lines);
  }
  L.push(`🧾 Tổng: ${sum.qty} món`);
  if (d.note.trim()) L.push(`📝 ${d.note.trim()}`);
  return L.join('\n');
}

// ---------- Thống kê ----------
export interface Contrib {
  orders: number;
  rev100: number; // doanh thu × 100 (đơn vị 10.000đ)
  slow100: number; // doanh thu trả góp + Ví × 100
  qty: number;
  groupQty: Partial<Record<SalesGroupKey, number>>;
  items: Record<string, number>;
  amounts100: Record<string, number>;
  names: Record<string, string>;
  flags: { traGop: number; moVi: number; chienGia: number };
  attach: { main: number; accessory: number; insurance: number; sim: number; vas: number };
}

export const emptyContrib = (): Contrib => ({
  orders: 0,
  rev100: 0,
  slow100: 0,
  qty: 0,
  groupQty: {},
  items: {},
  amounts100: {},
  names: {},
  flags: { traGop: 0, moVi: 0, chienGia: 0 },
  attach: { main: 0, accessory: 0, insurance: 0, sim: 0, vas: 0 },
});

/** Số liệu của một báo cáo (một đơn) để cộng dồn */
export function contribOf(r: Pick<SalesReport, 'revenue' | 'qty' | 'groupQty' | 'items' | 'amounts' | 'names' | 'flags' | 'slow'>): Contrib {
  const c = emptyContrib();
  c.orders = 1;
  c.rev100 = Math.round((r.revenue || 0) * 100);
  c.slow100 = Math.round(slowTotal({ traGop: r.slow?.traGop || 0, moVi: r.slow?.moVi || 0 }) * 100);
  c.qty = r.qty || 0;
  c.groupQty = { ...r.groupQty };
  c.items = { ...r.items };
  c.amounts100 = Object.fromEntries(Object.entries(r.amounts || {}).map(([k, v]) => [k, Math.round(v * 100)]));
  c.names = { ...r.names };
  c.flags = { traGop: r.flags?.traGop ? 1 : 0, moVi: r.flags?.moVi ? 1 : 0, chienGia: r.flags?.chienGia ? 1 : 0 };
  const main = (r.groupQty?.main || 0) > 0;
  const amt = r.amounts || {};
  const has = (k: string) => (r.items?.[k] || 0) > 0 || (amt[k] || 0) > 0;
  c.attach = {
    main: main ? 1 : 0,
    accessory: main && (r.groupQty?.accessory || 0) > 0 ? 1 : 0,
    insurance: main && Object.keys(amt).some((k) => isInsuranceKey(k) && amt[k] > 0) ? 1 : 0,
    sim: main && has('sim') ? 1 : 0,
    vas: main && has('vas') ? 1 : 0,
  };
  return c;
}

const addMap = (a: Record<string, number>, b: Record<string, number>) => {
  for (const [k, v] of Object.entries(b || {})) a[k] = (a[k] || 0) + (v || 0);
};

/** Cộng nhiều phần số liệu (đơn hàng hoặc bản cộng dồn theo ngày/tháng) */
export function addContrib(into: Contrib, c: Partial<Contrib>): Contrib {
  into.orders += c.orders || 0;
  into.rev100 += c.rev100 || 0;
  into.slow100 += c.slow100 || 0;
  into.qty += c.qty || 0;
  addMap(into.groupQty as Record<string, number>, (c.groupQty || {}) as Record<string, number>);
  addMap(into.items, c.items || {});
  addMap(into.amounts100, c.amounts100 || {});
  Object.assign(into.names, c.names || {});
  addMap(into.flags as unknown as Record<string, number>, (c.flags || {}) as unknown as Record<string, number>);
  addMap(into.attach as unknown as Record<string, number>, (c.attach || {}) as unknown as Record<string, number>);
  return into;
}

export const sumAggs = (list: Partial<Contrib>[]): Contrib => list.reduce<Contrib>((acc, x) => addContrib(acc, x), emptyContrib());

/** Tổng tiền bảo hiểm (triệu) */
export function insuranceTr(c: Contrib): number {
  return Object.entries(c.amounts100).reduce((a, [k, v]) => (isInsuranceKey(k) ? a + v : a), 0) / 100;
}

/** Tóm tắt số liệu để gửi nhóm (tổng kết ngày/tháng) */
export function summaryText(title: string, c: Contrib, people?: { name: string; c: Contrib }[]): string {
  const L: string[] = [];
  L.push(`📈 ${title}`);
  L.push(`💰 Doanh thu: ${fmtTr(c.rev100 / 100)} Tr · ${c.orders} đơn${c.orders ? ` · TB ${fmtTr(c.rev100 / 100 / c.orders)} Tr` : ''}`);
  if (c.slow100) L.push(`💳 Trả chậm: ${fmtTr(c.slow100 / 100)} Tr (${pct(c.slow100, c.rev100)}%)`);
  const ins = insuranceTr(c);
  L.push(`🛡️ Bảo hiểm: ${fmtTr(ins)} Tr · Trả góp ${c.flags.traGop} · Mở Ví ${c.flags.moVi} · Chiến giá ${c.flags.chienGia}`);
  if (c.attach.main) L.push(`🔗 Bán kèm: PK ${pct(c.attach.accessory, c.attach.main)}% · BH ${pct(c.attach.insurance, c.attach.main)}% · SIM ${pct(c.attach.sim, c.attach.main)}% · VAS ${pct(c.attach.vas, c.attach.main)}%`);
  if (people?.length) {
    L.push('━━━━━━━━━━');
    people.forEach((p, i) => L.push(`${i + 1}. ${p.name}: ${fmtTr(p.c.rev100 / 100)} Tr · ${p.c.orders} đơn`));
  }
  return L.join('\n');
}

export function ymOf(date: string) {
  return date.slice(0, 7);
}

export type { SalesAgg };
