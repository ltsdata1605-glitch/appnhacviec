// Bot LINE — PMH / Coupon, Coupon lọc, Chat BOT từ khoá, Admin bot, Lịch gửi, Nhóm vai trò (docs/BOT-LINE.md).
// Chuyển từ Bot LINE PMH của Dashboard YCX; không có phần gọi AI. Chỉ quản lý / phó quản lý của kho dùng.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useNav } from '../../ui/Nav';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, Segmented, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { ToggleCell } from '../shared';
import { addDays, dm, dmy, now as clock, vnDate, vnTime } from '../../lib/time';
import { RangeSheet } from '../cash/CashHistory';
import { compressImageFile } from '../../lib/image';
import { shareImage } from '../../lib/cashExport';
import { autoNames, sameProduct } from '../../lib/couponName';
import { pmhStaffImage, pmhStockImage, type PmhStockRow } from '../../lib/pmhExport';
import { errText, memberName, type LineBotDoc, type LineGroup, type LineMember } from '../../lib/lineBot';
import {
  PMH_DEFAULTS,
  REPEAT_LABEL,
  ROLE_LABEL,
  catRank,
  categoryName,
  decideCouponReqs,
  deleteBotAdmin,
  deleteCoupons,
  deleteFiltered,
  deleteKeyword,
  deleteSchedule,
  deleteTagGroup,
  displayDate,
  findByCode,
  importCoupons,
  isExpired,
  parseCouponList,
  sundayOf,
  isWeeklyPmh,
  vnToday,
  pmhLabel,
  saveBotAdmin,
  saveKeyword,
  savePmhConfig,
  saveSchedule,
  updateCoupons,
  uploadLineImage,
  type BotAdminRole,
  type LineBotAdmin,
  type LineCoupon,
  type LineCouponReq,
  type LineFiltered,
  type LineKeyword,
  type LineSchedule,
  type LineTagGroup,
  type PmhConfig,
  type Repeat,
} from '../../lib/lineBotPmh';

type UI = ReturnType<typeof useUI>;
const fail = (ui: UI, e: unknown) => ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
const ok = (ui: UI, text: string) => ui.toast({ text, icon: 'check', color: 'green' });
const when = (t?: number) => (t ? vnTime(t) : '');
const input = (extra: React.CSSProperties = {}) => ({ className: 'textarea', style: { minHeight: 0, height: 46, ...extra } });

// ═════════════════════════ Coupon (kho mã) ═════════════════════════
// Màn chính: mỗi SẢN PHẨM một dòng (tên + còn/tổng, đã dùng, đang giữ, hết hạn), gộp mọi lần nạp, không liệt kê mã.
// Chạm sản phẩm → sửa chung cho mọi mã của sản phẩm, dọn mã hết hạn / đã dùng, xem mã khi cần.
type Kind = 'free' | 'held' | 'sent' | 'used' | 'expired';
const kindOf = (c: LineCoupon, now: number): Kind =>
  c.status === 'USED' ? 'used' : c.status === 'SENT' ? (c.holdUntil && c.confirmed === false ? 'held' : 'sent') : isExpired(c, now) ? 'expired' : 'free';
const KIND_TEXT: Record<Kind, { label: string; color: string }> = {
  free: { label: 'Còn', color: 'green' },
  held: { label: 'Đang giữ', color: 'orange' },
  sent: { label: 'Đã cấp', color: 'blue' },
  used: { label: 'Đã dùng', color: 'gray' },
  expired: { label: 'Hết hạn', color: 'red' },
};
interface Product {
  key: string;
  category: string;
  name: string;
  list: LineCoupon[];
  n: Record<Kind, number>;
  minExp?: string;
  maxExp?: string;
}
const productName = (c: LineCoupon) => (c.productName || c.type || 'Sản phẩm khác').trim();
function toProducts(coupons: LineCoupon[], now: number): Product[] {
  const m = new Map<string, Product>();
  for (const c of coupons) {
    const category = categoryName(c);
    const name = productName(c);
    const key = `${category}|${name}`;
    let p = m.get(key);
    if (!p) m.set(key, (p = { key, category, name, list: [], n: { free: 0, held: 0, sent: 0, used: 0, expired: 0 } }));
    p.list.push(c);
    p.n[kindOf(c, now)]++;
    if (c.expiryDate && (kindOf(c, now) === 'free' || kindOf(c, now) === 'held')) {
      if (!p.minExp || c.expiryDate < p.minExp) p.minExp = c.expiryDate;
      if (!p.maxExp || c.expiryDate > p.maxExp) p.maxExp = c.expiryDate;
    }
  }
  return [...m.values()];
}
const expRange = (p: Pick<Product, 'minExp' | 'maxExp'>) =>
  p.minExp ? (p.minExp === p.maxExp ? `hạn ${displayDate(p.minExp)}` : `hạn ${displayDate(p.minExp).slice(0, 5)} – ${displayDate(p.maxExp).slice(0, 5)}`) : null;
const productSub = (p: Product) =>
  [p.n.used ? `đã dùng ${p.n.used}` : null, p.n.held ? `đang giữ ${p.n.held}` : null, p.n.sent ? `đã cấp ${p.n.sent}` : null, p.n.expired ? `hết hạn ${p.n.expired}` : null, expRange(p)].filter(Boolean).join(' · ') ||
  'Chưa dùng mã nào';

/** Lần nạp: mã nạp cùng một lần (importBatchId); mã cũ chưa có thì gom theo ngày tạo */
interface Batch {
  key: string;
  at: number;
  by?: string;
  list: LineCoupon[];
  cats: string[];
  names: string[]; // tên sản phẩm, nhiều mã trước
  free: number;
  used: number;
}
const batchKey = (c: LineCoupon) => c.importBatchId || `d${c.createdAt ? vnDate(c.createdAt) : 'cu'}`;
const stamp = (t: number) => `${displayDate(vnDate(t)).slice(0, 5)} ${vnTime(t)}`;
function toBatches(coupons: LineCoupon[], now: number): Batch[] {
  const m = new Map<string, Batch>();
  for (const c of coupons) {
    const key = batchKey(c);
    let b = m.get(key);
    if (!b) m.set(key, (b = { key, at: c.createdAt || 0, by: (c as LineCoupon & { createdByName?: string }).createdByName, list: [], cats: [], names: [], free: 0, used: 0 }));
    b.list.push(c);
    if (c.createdAt && c.createdAt < b.at) b.at = c.createdAt;
    const k = kindOf(c, now);
    if (k === 'free') b.free++;
    if (k === 'used') b.used++;
  }
  for (const b of m.values()) {
    b.cats = [...new Set(b.list.map(categoryName))].sort((x, y) => catRank(x) - catRank(y));
    const cnt = new Map<string, number>();
    for (const c of b.list) cnt.set(productName(c), (cnt.get(productName(c)) || 0) + 1);
    b.names = [...cnt.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'vi')).map(([name]) => name);
  }
  return [...m.values()].sort((a, b) => b.at - a.at);
}
/** Lần nạp gọi theo tên sản phẩm; giờ nạp và loại nằm ở dòng phụ */
const batchTitle = (b: Batch) => `${b.names.slice(0, 2).join(', ')}${b.names.length > 2 ? ` +${b.names.length - 2} sản phẩm` : ''}`;
const batchWhen = (b: Batch) => `${b.cats.slice(0, 2).join(', ')}${b.cats.length > 2 ? '…' : ''} · nạp ${b.at ? stamp(b.at) : 'trước đây'}`;

/** Danh sách sản phẩm theo loại (dùng ở màn lần nạp và khi tìm kiếm) */
function ProductList({ products, lowStock, onOpen, empty }: { products: Product[]; lowStock: number; onOpen: (p: Product) => void; empty?: string }) {
  const [tab, setTab] = useState<'stock' | 'out'>('stock');
  const inStock = (p: Product) => p.n.free + p.n.held > 0;
  const count = { stock: products.filter(inStock).length, out: products.filter((p) => !inStock(p)).length };
  const sections = useMemo(() => {
    const m = new Map<string, Product[]>();
    for (const p of products.filter((p) => (tab === 'stock' ? inStock(p) : !inStock(p)))) m.set(p.category, [...(m.get(p.category) || []), p]);
    return [...m.entries()]
      .sort((a, b) => catRank(a[0]) - catRank(b[0]))
      .map(([k, v]) => [k, v.sort((a, b) => a.n.free - b.n.free || a.name.localeCompare(b.name, 'vi'))] as const);
  }, [products, tab]);
  if (!products.length) return empty ? <Empty icon="search" title={empty} /> : null;
  return (
    <>
      <Section>
        <Segmented
          fill
          value={tab}
          onChange={setTab}
          options={[
            { value: 'stock', label: `Còn mã ${count.stock || ''}`.trim() },
            { value: 'out', label: `Hết mã ${count.out || ''}`.trim() },
          ]}
        />
      </Section>
      {sections.map(([category, list]) => (
        <Section key={category} title={`${category} · ${list.length} sản phẩm`}>
          <Group cards>
            {list.map((p) => (
              <Cell
                key={p.key}
                icon="tag"
                iconColor={p.n.free === 0 ? 'gray' : p.n.free < lowStock ? 'orange' : 'green'}
                title={p.name}
                sub={productSub(p)}
                detail={
                  <span style={{ fontWeight: 700, color: p.n.free === 0 ? 'var(--red)' : p.n.free < lowStock ? 'var(--orange)' : 'var(--green)' }}>
                    {p.n.free}
                    <span style={{ color: 'var(--text3, #94a3b8)', fontWeight: 500 }}>/{p.list.length}</span>
                  </span>
                }
                chevron
                onClick={() => onOpen(p)}
              />
            ))}
          </Group>
        </Section>
      ))}
      {!sections.length && <Empty icon="tag" title={tab === 'stock' ? 'Không có sản phẩm còn mã' : 'Không có sản phẩm hết mã'} />}
    </>
  );
}

// Màn chính: các LẦN NẠP mã (mới nhất trước). Bấm một lần nạp → sản phẩm của lần đó → bấm sản phẩm → chi tiết sản phẩm.
export function CouponsScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const sc = s.storeCode;
  const coupons = useWatch<LineCoupon>('lineCoupons', sc ? [['storeCode', '==', sc]] : null);
  const reqs = useWatch<LineCouponReq>('lineCouponReqs', sc ? [['storeCode', '==', sc], ['status', '==', 'pending']] : null);
  const cfg = useDoc<Partial<PmhConfig>>('lineBotConfig', sc);
  const [cat, setCat] = useState<string>('');
  const [q, setQ] = useState('');
  const now = clock();
  const config: PmhConfig = { ...PMH_DEFAULTS, ...(cfg.data || {}) };
  // Mã hết hạn còn trong kho (chưa cấp / chưa dùng): tự xoá, không hỏi (máy chủ cũng dọn mỗi 5 phút)
  const purged = useRef(new Set<string>());
  useEffect(() => {
    if (!sc || coupons.loading) return;
    const due = coupons.data.filter((c) => kindOf(c, now) === 'expired' && !purged.current.has(c.id)).map((c) => c.id);
    if (!due.length) return;
    due.forEach((id) => purged.current.add(id));
    deleteCoupons(sc, due).catch(() => due.forEach((id) => purged.current.delete(id)));
  }, [sc, coupons.data, coupons.loading, now]);

  const cats = useMemo(() => {
    const m = new Map<string, { total: number; free: number }>();
    for (const c of coupons.data) {
      const k = categoryName(c);
      const v = m.get(k) || { total: 0, free: 0 };
      v.total++;
      if (kindOf(c, now) === 'free') v.free++;
      m.set(k, v);
    }
    return [...m.entries()].sort((a, b) => catRank(a[0]) - catRank(b[0]) || b[1].free - a[1].free);
  }, [coupons.data, now]);
  const inCat = useMemo(() => coupons.data.filter((c) => !cat || categoryName(c) === cat), [coupons.data, cat]);
  const batches = useMemo(() => toBatches(inCat, now), [inCat, now]);
  // Tìm theo mã PMH: trong mọi loại, không phụ thuộc loại đang lọc
  const foundCodes = useMemo(() => findByCode(coupons.data, q), [coupons.data, q]);
  // Đang tìm: hiện thẳng các sản phẩm khớp (mọi lần nạp)
  const found = useMemo(() => {
    const ql = q.trim().toLowerCase();
    if (!ql) return null;
    const hit = new Set(foundCodes.map((c) => c.id));
    return toProducts(inCat, now).filter((p) => p.list.some((c) => hit.has(c.id)) || p.name.toLowerCase().includes(ql) || p.list.some((c) => [c.syntax, c.recipient, c.orderId, c.usedBy].some((v) => (v || '').toLowerCase().includes(ql))));
  }, [inCat, q, now, foundCodes]);

  const decide = async (ids: string[], d: 'ok' | 'no') => {
    if (!sc) return;
    try {
      const r = await decideCouponReqs(sc, ids, d);
      ok(ui, d === 'ok' ? `Đã cấp: ${(r.approved || []).join('; ')}` : 'Đã từ chối');
    } catch (e) {
      fail(ui, e);
    }
  };
  const openProduct = (p: Product) => ui.sheet((close) => <ProductSheet close={close} p={p} lowStock={config.lowStock} />);

  return (
    <Page
      title="Coupon PMH"
      right={
        <button className="glass-btn icon prominent" aria-label="Nạp mã" onClick={() => ui.sheet((close) => <ImportSheet close={close} />)}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
      headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm mã PMH, sản phẩm, người nhận, MĐH" /></div>}
    >
      {reqs.data.length > 0 && (
        <Section title={`Chờ duyệt cấp mã (${reqs.data.length})`} action={reqs.data.length > 1 ? 'Duyệt tất cả' : undefined} onAction={() => decide(reqs.data.map((r) => r.id), 'ok')} footer={`Tự động duyệt đang tắt. Duyệt ở đây hoặc gõ “${config.approveCommand}” trên LINE; người xin bấm "Nhận mã" trong 15 phút để lấy mã.`}>
          <Group cards>
            {reqs.data
              .sort((a, b) => a.createdAt - b.createdAt)
              .map((r) => (
                <SwipeRow
                  key={r.id}
                  actions={[
                    { label: 'Duyệt', icon: 'check', color: 'green', onClick: () => decide([r.id], 'ok') },
                    { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: () => decide([r.id], 'no') },
                  ]}
                >
                  <Cell icon="tag" iconColor="purple" title={r.product} sub={`${r.requesterName}${r.orderId ? ` · MĐH ${r.orderId}` : ''} · ${when(r.createdAt)}`} />
                </SwipeRow>
              ))}
          </Group>
        </Section>
      )}

      {/* Mục dùng nhanh: đặt trên cùng để khỏi cuộn qua danh sách lần nạp */}
      <Section>
        <Group>
          <Cell icon="chart" iconColor="purple" title="Thống kê nhận mã" sub="Ai đã nhận mã, sản phẩm nào dùng nhiều" chevron onClick={() => nav.push(<StatsScreen />)} />
          <Cell icon="sliders" iconColor="gray" title="Cú pháp & duyệt cấp mã" sub={`${config.groupClaim ? 'Lấy mã cả trong nhóm' : 'Lấy mã: chỉ chat riêng'} · ${config.autoApprove ? 'Tự động duyệt' : `Duyệt thủ công: “${config.approveCommand}”`}${config.autoRevokeMin ? ` · tự trả về kho sau ${config.autoRevokeMin} phút` : ''}`} chevron onClick={() => ui.sheet((close) => <PmhConfigSheet close={close} config={config} />)} />
        </Group>
      </Section>

      <Section
        title="Tồn kho"
        footer={config.groupClaim ? 'Nhân viên gõ “tk” trong nhóm hoặc chat riêng với bot để lấy mã.' : 'Nhân viên chat riêng với bot, gõ “tk” để lấy mã (lấy mã trong nhóm đang tắt).'}
      >
        {coupons.loading ? (
          <SkeletonList rows={2} title={false} />
        ) : cats.length ? (
          <div className="chip-row">
            {cats.length > 1 && (
              <button className={`chip${!cat ? ' on' : ''}`} onClick={() => setCat('')}>
                Tất cả
              </button>
            )}
            {cats.map(([name, v]) => (
              <button key={name} className={`chip${cat === name || cats.length === 1 ? ' on' : ''}`} onClick={() => setCat(cat === name ? '' : name)}>
                {name}: <b style={{ marginLeft: 4, color: cat === name || cats.length === 1 ? undefined : v.free ? 'var(--green)' : 'var(--red)' }}>{v.free}</b>/{v.total}
              </button>
            ))}
          </div>
        ) : (
          <Empty icon="tag" title="Chưa có mã nào" text="Bấm + để dán danh sách mã (chép từ Excel hoặc tin nhắn phát mã)." />
        )}
      </Section>

      {foundCodes.length > 0 && (
        <Section title={`Mã PMH khớp (${foundCodes.length})`}>
          <Group cards>
            {foundCodes.slice(0, 50).map((c) => (
              <CodeCell key={c.id} c={c} now={now} showProduct />
            ))}
            {foundCodes.length > 50 && <Cell icon="info" iconColor="gray" title={`… và ${foundCodes.length - 50} mã nữa`} sub="Gõ thêm ký tự của mã để thu hẹp" />}
          </Group>
        </Section>
      )}
      {found ? (
        <ProductList products={found} lowStock={config.lowStock} onOpen={openProduct} empty="Không có mã hay sản phẩm nào khớp" />
      ) : (
        inCat.length > 0 && (
          <>
            <ProductList products={toProducts(inCat, now)} lowStock={config.lowStock} onOpen={openProduct} />
            <Section footer="Mã cùng sản phẩm tự gộp chung dù nạp nhiều lần. Mã hết hạn chưa dùng tự xoá khỏi kho.">
              <Group>
                <Cell icon="clock" iconColor="gray" title="Lịch sử nạp" sub={`${batches.length} lần nạp · xem hoặc xoá một lần nạp nhầm`} chevron onClick={() => nav.push(<BatchesScreen />)} />
              </Group>
            </Section>
          </>
        )
      )}
    </Page>
  );
}

/** Lịch sử các lần nạp (mã đã gộp theo sản phẩm ở màn chính) */
function BatchesScreen() {
  const s = useSession();
  const nav = useNav();
  const sc = s.storeCode || '';
  const coupons = useWatch<LineCoupon>('lineCoupons', sc ? [['storeCode', '==', sc]] : null);
  const now = clock();
  const batches = useMemo(() => toBatches(coupons.data, now), [coupons.data, now]);
  return (
    <Page title="Lịch sử nạp">
      {coupons.loading ? (
        <SkeletonList rows={4} />
      ) : !batches.length ? (
        <Empty icon="box" title="Chưa có lần nạp nào" />
      ) : (
      <Section title={`Các lần nạp (${batches.length})`} footer="Bấm một lần nạp để xem các sản phẩm của lần đó, hoặc xoá cả lần nạp.">
        <Group cards>
          {batches.map((b) => (
            <Cell
              key={b.key}
              icon="box"
              iconColor={b.free === 0 ? 'gray' : 'blue'}
              title={batchTitle(b)}
              sub={[batchWhen(b), b.used ? `đã dùng ${b.used}` : null, b.by ? `bởi ${b.by}` : null].filter(Boolean).join(' · ')}
              detail={
                <span style={{ fontWeight: 700, color: b.free ? 'var(--green)' : 'var(--red)' }}>
                  {b.free}
                  <span style={{ color: 'var(--text3, #94a3b8)', fontWeight: 500 }}>/{b.list.length}</span>
                </span>
              }
              chevron
              onClick={() => nav.push(<BatchScreen batch={b.key} title={batchTitle(b)} />)}
            />
          ))}
        </Group>
      </Section>
      )}
    </Page>
  );
}

/** Một lần nạp: các sản phẩm của lần nạp đó; bấm sản phẩm → chi tiết cả sản phẩm (mọi lần nạp) */
function BatchScreen({ batch, title }: { batch: string; title: string }) {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const sc = s.storeCode || '';
  const coupons = useWatch<LineCoupon>('lineCoupons', sc ? [['storeCode', '==', sc]] : null);
  const cfg = useDoc<Partial<PmhConfig>>('lineBotConfig', sc);
  const lowStock = { ...PMH_DEFAULTS, ...(cfg.data || {}) }.lowStock;
  const now = clock();
  const list = useMemo(() => coupons.data.filter((c) => batchKey(c) === batch), [coupons.data, batch]);
  const products = useMemo(() => toProducts(list, now), [list, now]);
  const free = list.filter((c) => kindOf(c, now) === 'free').length;
  const del = async (ids: string[], what: string) => {
    if (!ids.length || !(await ui.confirm(`Xoá ${ids.length} mã ${what}?`, 'Không khôi phục được.', 'Xoá', true))) return;
    try {
      await deleteCoupons(sc, ids);
      ok(ui, `Đã xoá ${ids.length} mã`);
      if (ids.length === list.length) nav.pop();
    } catch (e) {
      fail(ui, e);
    }
  };
  return (
    <Page title={title}>
      {coupons.loading ? (
        <SkeletonList rows={4} />
      ) : (
        <>
          <Section footer={`${products.length} sản phẩm · còn ${free}/${list.length} mã`}>{null}</Section>
          <ProductList products={products} lowStock={lowStock} onOpen={(p) => ui.sheet((close) => <ProductSheet close={close} p={toProducts(coupons.data, now).find((x) => x.key === p.key) || p} lowStock={lowStock} />)} empty="Lần nạp này không còn mã nào" />
          {list.length > 0 && (
            <Section title="Dọn lần nạp này">
              <Group>
                <Cell icon="trash" iconColor="red" title={`Xoá cả lần nạp (${list.length} mã)`} destructive onClick={() => del(list.map((c) => c.id), 'của lần nạp này')} />
              </Group>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}

/**
 * Thống kê nhận mã PMH:
 *  - Theo nhân viên: chỉ Nhân viên AIO (User trong tên LINE "Mã kho_Tên_User" khớp User nội bộ của hồ sơ AIO). Bảng Nhân viên | Sản phẩm | Tổng.
 *  - Theo sản phẩm: mọi sản phẩm trong kho. Bảng Sản phẩm | Đã sử dụng (trong khoảng đang xem) | Còn lại (hiện tại).
 * "Đã nhận / đã sử dụng" = mã nhân viên đã bấm "Nhận mã" (USED).
 */
type StatPeriod = 'today' | 'yesterday' | '7' | '30' | 'all' | 'custom';
const PERIOD_LABEL: Record<Exclude<StatPeriod, 'custom'>, string> = { today: 'Hôm nay', yesterday: 'Hôm qua', '7': '7 ngày', '30': '30 ngày', all: 'Tất cả' };
interface StaffRow {
  uid: string;
  name: string;
  list: LineCoupon[];
  products: { name: string; n: number }[];
}
const stampOf = (c: LineCoupon) => (c.usedAt ? stamp(c.usedAt) : '');

function StatsScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode || '';
  const coupons = useWatch<LineCoupon>('lineCoupons', sc ? [['storeCode', '==', sc]] : null);
  const lineMembers = useWatch<LineMember>('lineMembers', sc ? [['storeCode', '==', sc]] : null);
  const d = useStoreData();
  const [by, setBy] = useState<'staff' | 'product'>('staff');
  const [period, setPeriod] = useState<StatPeriod>('today');
  const [cat, setCat] = useState('');
  const now = clock();
  const [custom, setCustom] = useState(() => ({ from: vnDate(), to: vnDate() }));
  const customLabel = custom.from === custom.to ? dmy(custom.from) : `${dm(custom.from)} – ${dmy(custom.to)}`;
  const periodLabel = period === 'custom' ? customLabel : PERIOD_LABEL[period];
  // Dùng giữa câu: "trong hôm qua", "trong ngày 25/12/2026"
  const periodText = period === 'custom' ? `${custom.from === custom.to ? 'ngày' : 'khoảng'} ${customLabel}` : periodLabel.toLowerCase();
  const fileDay = period === 'custom' ? (custom.from === custom.to ? custom.from : `${custom.from}_${custom.to}`) : period === 'yesterday' ? addDays(vnDate(now), -1) : vnDate(now);
  const pickDays = () =>
    ui.sheet((close) => (
      <RangeSheet
        from={custom.from}
        to={custom.to}
        noLimit
        close={close}
        onDone={(v) => {
          setCustom(v);
          setPeriod('custom');
        }}
      />
    ));
  const inPeriod = useMemo(() => {
    const today = vnDate(now);
    const yesterday = addDays(today, -1);
    const from = now - Number(period) * 86400000;
    return coupons.data.filter((c) => {
      if (c.status !== 'USED') return false;
      if (period === 'all') return true;
      if (!c.usedAt) return false;
      const day = vnDate(c.usedAt);
      if (period === 'today') return day === today;
      if (period === 'yesterday') return day === yesterday;
      if (period === 'custom') return day >= custom.from && day <= custom.to;
      return c.usedAt >= from;
    });
  }, [coupons.data, period, custom, now]);
  const cats = useMemo(() => [...new Set(coupons.data.map(categoryName))].sort((a, b) => catRank(a) - catRank(b)), [coupons.data]);
  const inCat = (c: LineCoupon) => !cat || categoryName(c) === cat;
  const used = useMemo(() => inPeriod.filter(inCat), [inPeriod, cat]); // eslint-disable-line react-hooks/exhaustive-deps

  // Người nhận → Nhân viên AIO trong app. Ưu tiên User lấy từ tên LINE "Mã kho_Tên_User" hoặc "Mã kho-Tên-User"
  // (vd 910_DUY_140138, 910-DUY-140138, CTH_910_SƠN_21707: phần sau dấu _ hoặc - cuối) khớp User nội bộ trong hồ sơ app; không đọc được User thì dùng tài khoản LINE đã liên kết.
  const staffOf = useMemo(() => {
    const norm = (v: string) => {
      const x = v.normalize('NFC').trim().toLowerCase();
      return /^\d+$/.test(x) ? x.replace(/^0+(?=\d)/, '') : x;
    };
    const byCode = new Map(d.members.filter((m) => m.userCode?.trim()).map((m) => [norm(m.userCode as string), m]));
    const byUid = new Map(d.members.map((m) => [m.uid || m.id, m]));
    const linked = new Map(lineMembers.data.filter((m) => m.uid).map((m) => [m.lineUserId, m.uid as string]));
    const codeOf = (name?: string) => {
      const parts = (name || '').split(/[-_‐–—]/).map((x) => x.trim()).filter(Boolean);
      return parts.length >= 2 ? norm(parts[parts.length - 1]) : '';
    };
    return (c: LineCoupon) => {
      let u: (typeof d.members)[number] | undefined;
      for (const name of [c.recipient, c.usedBy]) {
        const code = codeOf(name);
        if (code && (u = byCode.get(code))) break;
      }
      if (!u) {
        const uid = c.recipientUid || (c.recipientKey ? linked.get(c.recipientKey) : undefined);
        u = uid ? byUid.get(uid) : undefined;
      }
      return u?.role === 'staff' ? u : undefined;
    };
  }, [d.members, lineMembers.data]);

  const staffRows = useMemo(() => {
    const m = new Map<string, StaffRow>();
    for (const c of used) {
      const u = staffOf(c);
      if (!u) continue;
      const k = u.uid || u.id;
      let r = m.get(k);
      if (!r) m.set(k, (r = { uid: k, name: u.fullName || 'Nhân viên', list: [], products: [] }));
      r.list.push(c);
    }
    return [...m.values()]
      .map((r) => {
        const cnt = new Map<string, number>();
        r.list.forEach((c) => cnt.set(productName(c), (cnt.get(productName(c)) || 0) + 1));
        return {
          ...r,
          list: r.list.sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0)),
          products: [...cnt.entries()].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'vi')),
        };
      })
      .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name, 'vi'));
  }, [used, staffOf]);
  const staffTotal = staffRows.reduce((n, r) => n + r.list.length, 0);
  const otherCount = used.length - staffTotal;

  const productRows = useMemo(() => {
    const cnt = new Map<string, number>();
    for (const c of used) cnt.set(`${categoryName(c)}|${productName(c)}`, (cnt.get(`${categoryName(c)}|${productName(c)}`) || 0) + 1);
    return toProducts(coupons.data.filter(inCat), now)
      .map((p) => ({ key: p.key, name: p.name, category: p.category, used: cnt.get(p.key) || 0, left: p.n.free, product: p }))
      .filter((x) => x.used > 0 || x.left > 0)
      .sort((a, b) => b.used - a.used || b.left - a.left || a.name.localeCompare(b.name, 'vi'));
  }, [coupons.data, used, cat, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const sumUsed = productRows.reduce((n, r) => n + r.used, 0);
  const sumLeft = productRows.reduce((n, r) => n + r.left, 0);

  const cfg = useDoc<Partial<PmhConfig>>('lineBotConfig', sc);
  const lowStock = { ...PMH_DEFAULTS, ...(cfg.data || {}) }.lowStock;
  const [busy, setBusy] = useState(false);

  /**
   * Ảnh báo cáo nhanh theo mục đang chọn:
   *  - Theo nhân viên: Nhân viên | Sản phẩm | Tổng, như bảng trên màn hình
   *  - Theo sản phẩm: Sản phẩm | Đã sử dụng (trong khoảng đang xem) | Tồn kho (hiện tại), tồn nhiều lên đầu
   */
  const exportImage = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const head = {
        storeName: s.store?.name || `Kho ${sc}`,
        period: periodLabel,
        scope: cat || 'Tất cả loại',
        by: s.profile?.fullName || '',
        at: now,
      };
      if (by === 'staff') {
        const rows = staffRows.map((x) => ({ name: x.name, total: x.list.length, products: x.products }));
        await shareImage(await pmhStaffImage({ ...head, rows }), `nhan-vien-nhan-ma-pmh-${fileDay}.png`);
      } else {
        const rows: PmhStockRow[] = productRows.map((x) => ({ name: x.name, category: x.category, stock: x.left, used: x.used }));
        await shareImage(await pmhStockImage({ ...head, rows, lowStock }), `ton-kho-pmh-${fileDay}.png`);
      }
    } catch (e) {
      console.error('Xuất ảnh thống kê PMH', e);
      ui.toast({ text: 'Không tạo được ảnh, thử lại', icon: 'warning', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const openStaff = (r: StaffRow) =>
    ui.sheet((close) => (
      <>
        <SheetHead title={r.name} onCancel={close} />
        <Section title="Chi tiết" footer={`${r.list.length} mã · ${periodLabel}${cat ? ` · ${cat}` : ''}`}>
          <Group>
            {r.list.map((c) => (
              <Cell key={c.id} title={productName(c)} sub={[c.code, c.orderId ? `MĐH ${c.orderId}` : null].filter(Boolean).join(' · ')} detail={<span style={{ fontSize: 13 }}>{stampOf(c)}</span>} />
            ))}
          </Group>
        </Section>
      </>
    ));

  const kpis: [string, number, string][] =
    by === 'staff'
      ? [
          ['Mã đã nhận', staffTotal, 'blue'],
          ['Nhân viên', staffRows.length, 'green'],
          ['Sản phẩm', new Set(staffRows.flatMap((r) => r.products.map((p) => p.name))).size, 'purple'],
        ]
      : [
          ['Đã sử dụng', sumUsed, 'blue'],
          ['Còn lại', sumLeft, 'green'],
          ['Sản phẩm', productRows.length, 'purple'],
        ];
  const loading = coupons.loading || (by === 'staff' && lineMembers.loading);

  return (
    <Page
      title="Thống kê nhận mã"
      right={
        <button className="glass-btn icon" aria-label={by === 'staff' ? 'Xuất ảnh theo nhân viên' : 'Xuất ảnh theo sản phẩm'} disabled={busy || loading} onClick={exportImage}>
          <Icon name="photo" size={20} />
        </button>
      }
      headerExtra={
        <div style={{ margin: '0 16px 8px' }}>
          <Segmented fill value={by} onChange={setBy} options={[{ value: 'staff', label: 'Theo nhân viên' }, { value: 'product', label: 'Theo sản phẩm' }]} />
        </div>
      }
    >
      <Section>
        <div className="chip-row">
          {(['today', 'yesterday'] as const).map((k) => (
            <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={() => setPeriod(k)}>
              {PERIOD_LABEL[k]}
            </button>
          ))}
          <button className={`chip${period === 'custom' ? ' on' : ''}`} onClick={pickDays}>
            <Icon name="calendar" size={16} />
            {period !== 'custom' ? 'Chọn ngày' : custom.from === custom.to ? dm(custom.from) : `${dm(custom.from)} – ${dm(custom.to)}`}
          </button>
          {(['7', '30', 'all'] as const).map((k) => (
            <button key={k} className={`chip${period === k ? ' on' : ''}`} onClick={() => setPeriod(k)}>
              {PERIOD_LABEL[k]}
            </button>
          ))}
        </div>
        {cats.length > 1 && (
          <div className="chip-row" style={{ marginTop: 8 }}>
            <button className={`chip${!cat ? ' on' : ''}`} onClick={() => setCat('')}>
              Tất cả loại
            </button>
            {cats.map((k) => (
              <button key={k} className={`chip${cat === k ? ' on' : ''}`} onClick={() => setCat(cat === k ? '' : k)}>
                {k}
              </button>
            ))}
          </div>
        )}
      </Section>
      {loading ? (
        <SkeletonList rows={4} />
      ) : (
        <>
          <Section>
            <Group cards>
              <div style={{ display: 'flex', padding: '6px 0' }}>
                {kpis.map(([l, n, c]) => (
                  <div key={l} style={{ flex: 1, textAlign: 'center', padding: '8px 4px' }}>
                    <div style={{ fontSize: 22, fontWeight: 800, color: `var(--${c})` }}>{n}</div>
                    <div style={{ fontSize: 12, color: 'var(--label-2)' }}>{l}</div>
                  </div>
                ))}
              </div>
            </Group>
          </Section>
          {by === 'staff' ? (
            !staffRows.length ? (
              <Empty icon="person" title="Chưa có nhân viên AIO nhận mã" text={`Trong ${periodText} chưa có Nhân viên AIO nào lấy mã PMH.`} />
            ) : (
              <Section
                title={`Nhân viên AIO (${staffRows.length})`}
                footer={`Chỉ tính Nhân viên AIO, nhận diện theo User trong tên LINE (Mã kho_Tên_User hoặc Mã kho-Tên-User) khớp User nội bộ trong app; mã đã bấm "Nhận mã". Bấm tên để xem chi tiết.${otherCount > 0 ? ` ${otherCount} mã của người khác (quản lý, PG, không khớp User) không tính.` : ''}`}
              >
                <div className="card pmh-table staff">
                  <div className="pmh-tr pmh-th">
                    <span>Nhân viên</span>
                    <span>Sản phẩm</span>
                    <span>Tổng</span>
                  </div>
                  {staffRows.map((r) => (
                    <button key={r.uid} className="pmh-tr" onClick={() => openStaff(r)}>
                      <span className="pmh-name">{r.name}</span>
                      <span className="pmh-prods">
                        {r.products.map((p) => (
                          <span key={p.name}>
                            {p.name}
                            {p.n > 1 && <b> ×{p.n}</b>}
                          </span>
                        ))}
                      </span>
                      <span className="pmh-num">{r.list.length}</span>
                    </button>
                  ))}
                  <div className="pmh-tr pmh-total">
                    <span>Tổng</span>
                    <span />
                    <span className="pmh-num">{staffTotal}</span>
                  </div>
                </div>
              </Section>
            )
          ) : !productRows.length ? (
            <Empty icon="tag" title="Chưa có sản phẩm" text="Kho chưa có mã nào còn lại hoặc đã sử dụng." />
          ) : (
            <Section title={`Sản phẩm (${productRows.length})`} footer={`Đã sử dụng: mã nhân viên đã bấm "Nhận mã" trong ${periodText}. Còn lại: mã còn trong kho hiện tại. Bấm một dòng để xem sản phẩm.`}>
              <div className="card pmh-table product">
                <div className="pmh-tr pmh-th">
                  <span>Sản phẩm</span>
                  <span>Đã sử dụng</span>
                  <span>Còn lại</span>
                </div>
                {productRows.map((r) => (
                  <button key={r.key} className="pmh-tr" onClick={() => ui.sheet((close) => <ProductSheet close={close} p={r.product} lowStock={lowStock} />)}>
                    <span className="pmh-name">
                      {r.name}
                      {!cat && cats.length > 1 && <small>{r.category}</small>}
                    </span>
                    <span className="pmh-num">{r.used}</span>
                    <span className="pmh-num" style={{ color: r.left === 0 ? 'var(--red)' : r.left <= lowStock ? 'var(--orange)' : 'var(--green)' }}>
                      {r.left}
                    </span>
                  </button>
                ))}
                <div className="pmh-tr pmh-total">
                  <span>Tổng</span>
                  <span className="pmh-num">{sumUsed}</span>
                  <span className="pmh-num">{sumLeft}</span>
                </div>
              </div>
            </Section>
          )}
        </>
      )}
    </Page>
  );
}

const TYPES = ['Event', 'Giờ Vàng', 'Honor', 'Vivo', 'Samsung', 'Apple', 'Oppo', 'Xiaomi'];

/** Một sản phẩm: số liệu, sửa chung cho mọi mã, dọn mã, lịch sử dùng, danh sách mã (ẩn, mở khi cần) */
function ProductSheet({ close, p: opened, lowStock }: { close: () => void; p: Product; lowStock: number }) {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode || '';
  const now = clock();
  // Theo dõi kho trực tiếp: sửa, nạp, xoá mã hay nhân viên lấy mã thì số liệu và danh sách ở đây đổi theo ngay
  const live = useWatch<LineCoupon>('lineCoupons', sc ? [['storeCode', '==', sc]] : null);
  const p = useMemo<Product>(
    () => (live.loading ? opened : toProducts(live.data, now).find((x) => x.key === opened.key) || { ...opened, list: [], n: { free: 0, held: 0, sent: 0, used: 0, expired: 0 }, minExp: undefined, maxExp: undefined }),
    [live.loading, live.data, now, opened],
  );
  const first = p.list[0];
  const common = <K extends 'type' | 'syntax'>(k: K) => {
    const v = first?.[k] || '';
    return p.list.every((c) => (c[k] || '') === v) ? v : '';
  };
  const [name, setName] = useState(p.name);
  // Mốc so sánh giữ từ lúc mở: kho đổi trong lúc đang mở không làm ô chưa sửa bị ghi đè
  const [base] = useState(() => ({ type: common('type'), syntax: common('syntax') }));
  const [type, setType] = useState(base.type);
  const [syntax, setSyntax] = useState(base.syntax);
  const [expiry, setExpiry] = useState('');
  const [showCodes, setShowCodes] = useState(false);
  const [busy, setBusy] = useState(false);
  const ids = (k?: Kind) => p.list.filter((c) => !k || kindOf(c, now) === k).map((c) => c.id);

  const patch: Partial<Pick<LineCoupon, 'type' | 'productName' | 'syntax' | 'expiryDate'>> = {};
  if (name.trim() && name.trim() !== p.name) patch.productName = name.trim();
  if (type.trim() && type.trim() !== base.type) patch.type = type.trim();
  if (syntax.trim() !== base.syntax && (syntax.trim() || base.syntax)) patch.syntax = syntax.trim();
  if (expiry) patch.expiryDate = expiry;
  const changed = Object.keys(patch).length > 0;

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    if (!sc) return;
    setBusy(true);
    try {
      await fn();
      ok(ui, msg);
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  const save = () => (changed ? run(() => updateCoupons(sc, ids(), patch), `Đã sửa ${p.list.length} mã`) : close());
  const del = async (list: string[], what: string) =>
    list.length && (await ui.confirm(`Xoá ${list.length} mã ${what}?`, `${p.name}. Không khôi phục được.`, 'Xoá', true)) && run(() => deleteCoupons(sc, list), `Đã xoá ${list.length} mã`);

  const used = p.list.filter((c) => c.status === 'USED').sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0));
  const codes = [...p.list].sort((a, b) => ['held', 'free', 'sent', 'used', 'expired'].indexOf(kindOf(a, now)) - ['held', 'free', 'sent', 'used', 'expired'].indexOf(kindOf(b, now)) || (a.expiryDate || '').localeCompare(b.expiryDate || ''));
  const stat = (k: Kind) => (
    <div key={k} style={{ flex: 1, textAlign: 'center', padding: '10px 4px' }}>
      <div style={{ fontSize: 22, fontWeight: 800, color: `var(--${KIND_TEXT[k].color})` }}>{p.n[k]}</div>
      <div className="t-sub c2" style={{ fontSize: 12 }}>{KIND_TEXT[k].label}</div>
    </div>
  );

  return (
    <>
      <SheetHead title={p.name} onCancel={close} onDone={save} doneLabel={changed ? 'Lưu' : 'Xong'} busy={busy} />
      <div className="sheet-body">
        <Section footer={p.n.free < lowStock ? (p.n.free ? `Sắp hết: còn ${p.n.free} mã.` : 'Hết mã.') : undefined}>
          <Group>
            <div style={{ display: 'flex' }}>{(['free', 'held', 'used', 'expired'] as Kind[]).map(stat)}</div>
          </Group>
        </Section>
        <Section>
          <Group>
            <Cell icon="plus" iconColor="blue" title="Nạp thêm mã" sub="Dán mã mới, tự vào sản phẩm này" chevron onClick={() => ui.sheet((close2) => <ImportSheet close={close2} into={{ name: p.name, category: p.category, type: common('type') || first?.type || 'Event', syntax: common('syntax') || first?.syntax || '' }} onDone={close} />)} />
          </Group>
        </Section>

        <Section title={`Sửa chung cho ${p.list.length} mã`} footer={`Chỉ ô bạn đổi mới được ghi. Hạn dùng: để trống là giữ nguyên hạn từng mã${expRange(p) ? ` (đang ${expRange(p)})` : ''}; chọn ngày là đặt cùng một hạn cho mọi mã.`}>
          <Group>
            <div style={{ padding: 12, display: 'grid', gap: 8 }}>
              <span className="t-sub c2">Tên sản phẩm</span>
              <input {...input()} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
              <span className="t-sub c2">Cú pháp (mã model)</span>
              <input {...input()} placeholder={common('syntax') ? undefined : 'Các mã đang khác nhau — nhập để đặt chung'} value={syntax} onChange={(e) => setSyntax(e.target.value)} maxLength={120} />
              <span className="t-sub c2">Loại</span>
              <div className="chip-row" style={{ padding: 0 }}>
                {TYPES.map((t) => (
                  <button key={t} className={`chip${type === t ? ' on' : ''}`} onClick={() => setType(t)}>
                    {t}
                  </button>
                ))}
              </div>
              <span className="t-sub c2">Hạn dùng (đặt chung)</span>
              <input {...input()} type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
            </div>
          </Group>
        </Section>

        {used.length > 0 && (
          <Section title={`Đã dùng gần đây (${used.length})`}>
            <Group>
              {used.slice(0, 10).map((c) => (
                <Cell key={c.id} icon="check" iconColor="gray" title={c.usedBy || c.recipient || '—'} sub={[when(c.usedAt), c.cardIndex ? `PMH ${pmhLabel(c.cardIndex)}` : null, c.orderId ? `MĐH ${c.orderId}` : null].filter(Boolean).join(' · ')} />
              ))}
            </Group>
          </Section>
        )}

        <Section title="Dọn kho">
          <Group>
            {p.n.used > 0 && <Cell icon="trash" iconColor="gray" title={`Xoá ${p.n.used} mã đã dùng`} onClick={() => del(ids('used'), 'đã dùng')} />}
            <Cell icon="trash" iconColor="red" title={`Xoá cả sản phẩm (${p.list.length} mã)`} destructive onClick={() => del(ids(), 'của sản phẩm này')} />
          </Group>
        </Section>

        <Section>
          <Group>
            <Cell icon="list" iconColor="gray" title={showCodes ? 'Ẩn danh sách mã' : `Xem danh sách mã (${p.list.length})`} sub="Chạm một mã để sửa riêng, trả về kho hoặc xoá" onClick={() => setShowCodes(!showCodes)} />
          </Group>
        </Section>
        {showCodes && (
          <Section>
            <Group cards>
              {codes.slice(0, 200).map((c) => (
                <CodeCell key={c.id} c={c} now={now} />
              ))}
              {codes.length > 200 && <Cell icon="info" iconColor="gray" title={`… và ${codes.length - 200} mã nữa`} sub="Tìm theo mã ở màn trước" />}
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}

/** Một mã PMH: trạng thái, người nhận, hạn; chạm để mở chi tiết */
function CodeCell({ c, now, showProduct }: { c: LineCoupon; now: number; showProduct?: boolean }) {
  const ui = useUI();
  const k = kindOf(c, now);
  return (
    <Cell
      icon="tag"
      iconColor={KIND_TEXT[k].color}
      title={<span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700 }}>{c.code}</span>}
      sub={[KIND_TEXT[k].label, showProduct ? productName(c) : null, c.recipient && k !== 'free' ? c.recipient : null, c.expiryDate ? `hạn ${displayDate(c.expiryDate)}` : null].filter(Boolean).join(' · ')}
      chevron
      onClick={() => ui.sheet((close) => <CouponSheet close={close} c={c} />)}
    />
  );
}

function CouponSheet({ close, c }: { close: () => void; c: LineCoupon }) {
  const s = useSession();
  const ui = useUI();
  const [type, setType] = useState(c.type);
  const [productName, setProductName] = useState(c.productName);
  const [syntax, setSyntax] = useState(c.syntax || '');
  const [expiryDate, setExpiry] = useState(c.expiryDate || '');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    if (!s.storeCode) return;
    setBusy(true);
    try {
      await fn();
      ok(ui, msg);
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  const sc = s.storeCode || '';
  // Mã có thể vừa bị tự xoá vì hết hạn trong lúc đang mở: báo rõ, không ghi "Đã lưu"
  const updateOne = async (patch: Parameters<typeof updateCoupons>[2]) => {
    const res = await updateCoupons(sc, [c.id], patch);
    if (res?.count === 0) throw new Error('Mã này không còn trong kho (hết hạn nên đã tự xoá). Bạn nạp lại mã với hạn mới nhé.');
  };
  return (
    <>
      <SheetHead title={c.code} onCancel={close} onDone={() => run(() => updateOne({ type, productName, syntax, expiryDate }), 'Đã lưu')} busy={busy} />
      <div className="sheet-body">
        <Section title="Loại · sản phẩm · cú pháp · hạn" footer="Cú pháp là chữ người xin gõ sau “Loại PMH:” trong form. Hạn: hết ngày này thì mã không cấp nữa.">
          <Group>
            <div style={{ padding: 12, display: 'grid', gap: 8 }}>
              <input {...input()} placeholder="Loại (Event, Giờ Vàng, Honor…)" value={type} onChange={(e) => setType(e.target.value)} maxLength={40} />
              <input {...input()} placeholder="Tên sản phẩm" value={productName} onChange={(e) => setProductName(e.target.value)} maxLength={200} />
              <input {...input()} placeholder="Cú pháp (mã model)" value={syntax} onChange={(e) => setSyntax(e.target.value)} maxLength={120} />
              <input type="date" value={expiryDate} onChange={(e) => setExpiry(e.target.value)} />
            </div>
          </Group>
        </Section>
        <Section title="Trạng thái">
          <Group>
            <Cell
              icon="info"
              iconColor="gray"
              title={c.status === 'USED' ? `Đã dùng ${when(c.usedAt)}` : c.status === 'SENT' ? `${c.holdUntil && c.confirmed === false ? 'Đang giữ cho' : 'Đã cấp cho'} ${c.recipient || '—'}` : 'Trong kho'}
              sub={[c.cardIndex ? `PMH ${pmhLabel(c.cardIndex)}` : null, c.orderId ? `MĐH ${c.orderId}` : null, c.warehouse ? `kho ${c.warehouse}` : null, c.usedBy || null].filter(Boolean).join(' · ') || undefined}
            />
            {c.status !== 'UNUSED' && <Cell icon="undo" iconColor="orange" title="Trả về kho" onClick={() => run(() => updateOne({ status: 'UNUSED' }), 'Đã trả về kho')} />}
            {c.status === 'SENT' && <Cell icon="check" iconColor="green" title="Đánh dấu đã dùng" onClick={() => run(() => updateOne({ status: 'USED' }), 'Đã đánh dấu')} />}
            <Cell icon="trash" title="Xoá mã" destructive onClick={async () => (await ui.confirm('Xoá mã này?', c.code, 'Xoá', true)) && run(() => deleteCoupons(sc, [c.id]), 'Đã xoá')} />
          </Group>
        </Section>
      </div>
    </>
  );
}

/**
 * Nạp mã. Sản phẩm đã có trong kho (cùng loại, cùng model hoặc cùng tên) thì mã mới tự gộp vào.
 * into: mở từ một sản phẩm → mọi mã dán vào đều thuộc sản phẩm đó (dán mỗi mã, không cần tên cũng được).
 */
function ImportSheet({ close, into, onDone }: { close: () => void; into?: { name: string; category: string; type: string; syntax: string }; onDone?: () => void }) {
  const s = useSession();
  const ui = useUI();
  const [text, setText] = useState('');
  const [type, setType] = useState('Event');
  const [expiry, setExpiry] = useState('');
  const [showAll, setShowAll] = useState(false); // Xem trước: mặc định đóng
  const box = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const now = clock();
  const today = vnToday(now);
  const defType = into?.category || type || 'Event';
  // Event / Giờ Vàng: chưa chọn hạn thì mặc định hết Chủ nhật tuần này
  const autoExpiry = isWeeklyPmh({ type: defType, productName: '' }) ? sundayOf(today) : '';
  const parsed = useMemo(() => parseCouponList(text, defType, expiry || undefined, today), [text, defType, expiry, today]);
  // Tên từng sản phẩm: tự rút gọn, người nạp bấm vào để đổi (nhớ theo tên gốc trong danh sách dán)
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const coupons = useWatch<LineCoupon>('lineCoupons', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const auto = useMemo(() => autoNames(parsed.items.map((it) => it.productName)), [parsed.items]);
  // Mã đang có trong kho của cùng sản phẩm, cùng loại (kể cả đã dùng, để thống kê không tách đôi)
  const stockOf = useMemo(() => {
    const m = new Map<string, LineCoupon[]>();
    for (const it of parsed.items) {
      if (m.has(it.productName)) continue;
      const k = categoryName(it);
      m.set(it.productName, into ? coupons.data.filter((c) => categoryName(c) === into.category && productName(c) === into.name) : coupons.data.filter((c) => categoryName(c) === k && sameProduct(c, it)));
    }
    return m;
  }, [parsed.items, coupons.data, into]);
  const stockName = (raw: string) => {
    const c = (stockOf.get(raw) || []).reduce<LineCoupon | null>((x, y) => (!x || (y.createdAt || 0) > (x.createdAt || 0) ? y : x), null);
    return c?.productName?.trim() || undefined;
  };
  const nameOf = (raw: string) => into?.name ?? renamed[raw] ?? stockName(raw) ?? auto.get(raw) ?? raw;
  const groups = useMemo(() => {
    const m = new Map<string, { raw: string; n: number; expired: number }>();
    for (const it of parsed.items) {
      const g = m.get(it.productName) || { raw: it.productName, n: 0, expired: 0 };
      g.n++;
      if (isExpired(it, now)) g.expired++;
      m.set(it.productName, g);
    }
    return [...m.values()];
  }, [parsed.items, now]);
  const expiredN = parsed.items.filter((it) => isExpired(it, now)).length;
  // Trùng tên với sản phẩm khác model (trong kho, hoặc trong chính danh sách này): bot sẽ gộp chung khi phát mã
  const clash = (raw: string) => {
    const name = nameOf(raw).toLowerCase();
    if (!name) return false;
    const mine = parsed.items.find((it) => it.productName === raw)!;
    return groups.some((g) => g.raw !== raw && nameOf(g.raw).toLowerCase() === name) || coupons.data.some((c) => c.status !== 'USED' && productName(c).toLowerCase() === name && !!c.syntax && !sameProduct(c, mine));
  };
  // Nạp thêm vào một sản phẩm nhưng danh sách dán ghi sản phẩm khác
  const foreign = into ? groups.filter((g) => g.raw && !sameProduct({ productName: into.name, syntax: into.syntax }, parsed.items.find((it) => it.productName === g.raw)!)) : [];
  const rename = async (raw: string) => {
    const v = (await ui.prompt('Tên sản phẩm', raw ? `Trong danh sách: ${raw}` : undefined, 'Tên sản phẩm', 'Lưu', nameOf(raw)))?.trim();
    if (v === undefined) return;
    setRenamed((cur) => {
      const next = { ...cur };
      if (v) next[raw] = v.slice(0, 200);
      else delete next[raw]; // để trống: quay về tên tự lấy
      return next;
    });
  };
  const save = async () => {
    if (!s.storeCode || !parsed.items.length) return;
    setBusy(true);
    try {
      const items = parsed.items.map((it) => (into ? { ...it, type: into.type, productName: into.name, syntax: into.syntax || it.syntax } : { ...it, productName: nameOf(it.productName), syntax: it.syntax || nameOf(it.productName) }));
      // Đổi tên lúc nạp: đổi luôn mã cũ của cùng sản phẩm để vẫn gộp chung (bot gom theo tên)
      for (const g of into ? [] : groups) {
        const name = nameOf(g.raw);
        const old = (stockOf.get(g.raw) || []).filter((c) => (c.productName || '').trim() !== name).map((c) => c.id);
        for (let i = 0; name && i < old.length; i += 2000) await updateCoupons(s.storeCode, old.slice(i, i + 2000), { productName: name });
      }
      const r = await importCoupons(s.storeCode, items);
      ok(ui, `Đã nạp ${r.added} mã${r.skipped ? ` · bỏ ${r.skipped} mã đã có` : ''}`);
      close();
      onDone?.();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title={into ? 'Nạp thêm mã' : 'Nạp mã'} onCancel={close} onDone={save} doneLabel={parsed.items.length ? `Nạp ${parsed.items.length}` : 'Nạp'} doneDisabled={!parsed.items.length || coupons.loading} busy={busy} />
      <div className="sheet-body">
        {into && (
          <Section footer={foreign.length ? undefined : 'Mọi mã dán vào đều thuộc sản phẩm này. Dán mỗi dòng một mã cũng được.'}>
            <Group>
              <Cell icon="tag" iconColor="blue" title={into.name} sub={into.category} />
            </Group>
            {foreign.length > 0 && (
              <div style={{ color: 'var(--orange)', fontSize: 13, padding: '8px 4px 0' }}>
                Danh sách đang ghi sản phẩm khác: {foreign.map((g) => g.raw).join('; ')}. Bấm Nạp là các mã đó vẫn vào “{into.name}”.
              </div>
            )}
          </Section>
        )}
        <Section title={into ? 'Hạn dùng' : 'Mặc định khi dòng không ghi'} footer={
            <>
              {autoExpiry && !expiry && <div>Event và Giờ Vàng mặc định hết Chủ nhật tuần này; dòng có ghi hạn riêng thì theo hạn đó. Chọn ngày khác là áp dụng cho mọi mã.</div>}
              {expiredN > 0 && <div style={{ color: 'var(--red)', fontWeight: 600 }}>{expiredN} mã đã quá hạn: nạp vào sẽ bị tự xoá ngay. Chọn lại Hạn dùng chung nếu mã còn dùng được.</div>}
              {!into && <div>Loại Event / PMH: tên sản phẩm có Vivo, Honor, Samsung… thì tự xếp vào loại đó.</div>}
            </>
          }>
          {!into && <div className="chip-row">
            {['Event', 'Giờ Vàng', 'Honor', 'Vivo', 'Samsung', 'Apple', 'Oppo', 'Xiaomi'].map((t) => (
              <button key={t} className={`chip${type === t ? ' on' : ''}`} onClick={() => setType(t)}>
                {t}
              </button>
            ))}
          </div>}
          <Group style={{ marginTop: 10 }}>
            <div style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="t-sub c2" style={{ flex: 1 }}>Hạn dùng chung</span>
              <input type="date" value={expiry || autoExpiry} onChange={(e) => setExpiry(e.target.value)} />
            </div>
          </Group>
        </Section>
        <Section footer="Dán bảng từ Excel (Mã · Sản phẩm · Loại · Hạn dd/mm/yyyy · Cú pháp) hoặc tin phát mã dạng “… dùng cho sản phẩm Bếp ABC: MÃ123”. Mã trùng tự bỏ.">
          <Group>
            <div style={{ padding: 12, position: 'relative' }}>
              {text && (
                <button
                  type="button"
                  className="input-clear"
                  aria-label="Xoá hết nội dung đã dán"
                  style={{ position: 'absolute', top: 10, right: 10, zIndex: 1 }}
                  onClick={() => {
                    setText('');
                    setRenamed({});
                    setShowAll(false);
                    box.current?.focus();
                  }}
                >
                  <Icon name="xmark" size={12} stroke={3} />
                </button>
              )}
              <textarea ref={box} className="textarea" style={{ minHeight: 160, paddingRight: 32, fontFamily: 'ui-monospace, monospace', fontSize: 13 }} placeholder={'ABC12345\tBếp gas Sunhouse SHB3105MD\tEvent\t31/12/2026'} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </div>
          </Group>
        </Section>
        {!into && groups.length > 0 && (
          <Section title={`Tên sản phẩm (${groups.length})`} footer="Sản phẩm đã có trong kho thì tự gộp chung và dùng tên đang có; sản phẩm mới tự lấy tên, bỏ hãng và model. Bấm vào để đổi tên.">
            <Group>
              {groups.map((g) => (
                <Cell
                  key={g.raw}
                  icon="tag"
                  iconColor={nameOf(g.raw) ? 'blue' : 'orange'}
                  title={nameOf(g.raw) || 'Chưa có tên, bấm để đặt'}
                  sub={
                    <>
                      {`${g.n} mã${g.expired ? ` · ${g.expired} mã đã quá hạn, sẽ tự xoá` : ''}`}
                      {!!stockOf.get(g.raw)?.length && (
                        <div style={{ color: 'var(--green)' }}>
                          {`Gộp với ${stockOf.get(g.raw)!.length} mã đã nạp`}
                          {stockOf.get(g.raw)!.some((c) => (c.productName || '').trim() !== nameOf(g.raw)) && ', đổi tên cả mã cũ'}
                        </div>
                      )}
                      {clash(g.raw) && <div style={{ color: 'var(--orange)' }}>Trùng tên với sản phẩm khác model, bot sẽ phát mã chung. Nên đổi tên nếu mã không dùng chung được.</div>}
                    </>
                  }
                  trailing={<Icon name="pencil" size={18} />}
                  onClick={() => rename(g.raw)}
                />
              ))}
            </Group>
          </Section>
        )}
        {parsed.items.length > 0 && (
          <Section title={`Xem trước (${parsed.items.length})`} action={showAll ? 'Thu gọn' : 'Xem tất cả'} onAction={() => setShowAll(!showAll)} footer={parsed.duplicates.length ? `Bỏ ${parsed.duplicates.length} mã trùng trong danh sách.` : undefined}>
            {showAll && <Group>
              {parsed.items.map((it) => (
                <Cell key={it.code} title={<span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700 }}>{it.code}</span>} sub={[into?.type || it.type, nameOf(it.productName) || '(chưa có tên sản phẩm)', it.expiryDate ? `hạn ${displayDate(it.expiryDate)}` : null].filter(Boolean).join(' · ')} />
              ))}
            </Group>}
          </Section>
        )}
      </div>
    </>
  );
}

function PmhConfigSheet({ close, config }: { close: () => void; config: PmhConfig }) {
  const s = useSession();
  const ui = useUI();
  const [c, setC] = useState<PmhConfig>(config);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!s.storeCode) return;
    setBusy(true);
    try {
      await savePmhConfig(s.storeCode, c);
      ok(ui, 'Đã lưu');
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title="Cú pháp & duyệt" onCancel={close} onDone={save} busy={busy} />
      <div className="sheet-body">
        <Section
          title="Nơi lấy mã"
          footer={c.groupClaim ? 'Trong nhóm và chat riêng đều gõ “tk”, chạm sản phẩm, gửi form để lấy mã.' : 'Chỉ chat riêng 1:1 với bot mới lấy được mã (gõ “tk”). Trong nhóm, bot chỉ nhắc nhắn riêng kèm đường dẫn mở chat với bot.'}
        >
          <Group>
            <ToggleCell title="Cho lấy mã trong nhóm" checked={c.groupClaim} onChange={(v) => setC({ ...c, groupClaim: v })} />
          </Group>
        </Section>
        <Section title="Quy tắc cấp mã" footer={c.autoApprove ? 'Gửi đúng form hoặc chạm sản phẩm trên thẻ tồn kho là bot cấp mã ngay.' : `Yêu cầu vào danh sách chờ. Người duyệt (quản lý đã liên kết LINE hoặc Admin bot vai trò Toàn quyền / Duyệt đơn) gõ “${c.approveCommand}” trong nhóm để duyệt tất cả, hoặc “${c.approveCommand} <MĐH>”.`}>
          <Group>
            <ToggleCell title="Tự động duyệt (Auto-Approve)" checked={c.autoApprove} onChange={(v) => setC({ ...c, autoApprove: v })} />
            <div style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="t-sub c2" style={{ flex: 1 }}>Lệnh duyệt thủ công</span>
              <input {...input({ width: 140, textAlign: 'center', fontWeight: 700 })} value={c.approveCommand} onChange={(e) => setC({ ...c, approveCommand: e.target.value })} maxLength={30} />
            </div>
          </Group>
        </Section>
        <Section title="Cảnh báo & thu hồi" footer="Thu hồi tự động: mã đã cấp mà người nhận chưa bấm “Đã dùng” trên thẻ sau N phút thì trả về kho (không gửi tin). 0 = tắt. Chỉ bật khi nhân viên quen bấm “Đã dùng”.">
          <Group>
            <div style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="t-sub c2" style={{ flex: 1 }}>Cảnh báo khi còn dưới (mã)</span>
              <input {...input({ width: 90, textAlign: 'center' })} inputMode="numeric" value={String(c.lowStock)} onChange={(e) => setC({ ...c, lowStock: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
            </div>
            <div style={{ padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
              <span className="t-sub c2" style={{ flex: 1 }}>Tự trả về kho sau (phút)</span>
              <input {...input({ width: 90, textAlign: 'center' })} inputMode="numeric" value={String(c.autoRevokeMin)} onChange={(e) => setC({ ...c, autoRevokeMin: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
            </div>
          </Group>
        </Section>
        <Section title="Mẫu form (lệnh “cp”)" footer="{sp} là cú pháp / tên sản phẩm. Để trống dùng mẫu chuẩn: 📝 FORM MẪU LẤY PMH / Loại PMH: {sp} / MĐH Áp dụng: 12345678">
          <Group>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 90 }} placeholder={'📝 FORM MẪU LẤY PMH\nLoại PMH: {sp}\nMĐH Áp dụng: 12345678'} value={c.syntaxTemplate} onChange={(e) => setC({ ...c, syntaxTemplate: e.target.value })} maxLength={500} />
            </div>
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Coupon lọc ═════════════════════════
export function FilteredScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode;
  const list = useWatch<LineFiltered>('lineFiltered', sc ? [['storeCode', '==', sc]] : null);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'UNUSED' | 'USED'>('UNUSED');
  const shown = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return list.data
      .filter((x) => x.status === tab && (!ql || [x.code, x.productName, x.recipient, x.byName, x.orderId || ''].some((v) => v.toLowerCase().includes(ql))))
      .sort((a, b) => b.filteredAt - a.filteredAt);
  }, [list.data, q, tab]);
  const remove = async (ids: string[]) => {
    if (!sc || !ids.length || !(await ui.confirm(`Xoá ${ids.length} thẻ đã lọc?`, undefined, 'Xoá', true))) return;
    try {
      await deleteFiltered(sc, ids);
    } catch (e) {
      fail(ui, e);
    }
  };
  return (
    <Page title="Coupon lọc" headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm mã, sản phẩm, người" /></div>}>
      <Section>
        <Segmented fill value={tab} onChange={setTab} options={[{ value: 'UNUSED', label: 'Chưa dùng' }, { value: 'USED', label: 'Đã dùng' }]} />
      </Section>
      {list.loading ? (
        <SkeletonList rows={3} />
      ) : shown.length ? (
        <Section footer="Nhân viên chuyển tiếp tin gộp phát mã cho bot (chat riêng) → bot lọc mã đứng tên họ và gửi thẻ. Bấm “Đã dùng” trên thẻ để ghi nhận. Vuốt sang trái để xoá." action={tab === 'USED' ? 'Xoá hết' : undefined} onAction={() => remove(shown.map((x) => x.id))}>
          <Group cards>
            {shown.slice(0, 200).map((x) => (
              <SwipeRow key={x.id} actions={[{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => remove([x.id]) }]}>
                <Cell
                  icon="tag"
                  iconColor={x.status === 'USED' ? 'gray' : 'green'}
                  title={`${x.productName} · ${x.code}`}
                  sub={[x.cardIndex ? `PMH ${pmhLabel(x.cardIndex)}` : null, `👤 ${x.recipient}`, x.orderId ? `MĐH ${x.orderId}` : null, `lọc ${when(x.filteredAt)} bởi ${x.byName}`, x.usedAt ? `dùng ${when(x.usedAt)}` : null].filter(Boolean).join(' · ')}
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="tag" title="Chưa có thẻ nào" text="Chuyển tiếp tin gộp phát mã PMH cho bot (chat riêng) để lọc mã đứng tên mình." />
      )}
    </Page>
  );
}

// ═════════════════════════ Chat BOT: thư viện từ khoá ═════════════════════════
export function KeywordsScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode;
  const list = useWatch<LineKeyword>('lineKeywords', sc ? [['storeCode', '==', sc]] : null);
  const [q, setQ] = useState('');
  const shown = useMemo(() => list.data.filter((k) => !q || k.keyword.toLowerCase().includes(q.toLowerCase()) || k.replyText.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.keyword.localeCompare(b.keyword, 'vi')), [list.data, q]);
  const open = (k?: LineKeyword) => ui.sheet((close) => <KeywordSheet close={close} k={k} />);
  return (
    <Page
      title="Chat BOT tự động"
      right={
        <button className="glass-btn icon prominent" aria-label="Thêm từ khoá" onClick={() => open()}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
      headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm từ khoá" /></div>}
    >
      {list.loading ? (
        <SkeletonList rows={3} />
      ) : shown.length ? (
        <Section footer="Ai nhắn đúng từ khoá (hoặc có chứa từ khoá) là bot trả lời ngay — miễn phí. Từ khoá có ảnh dùng làm lệnh lấy ảnh báo cáo (“dsbc” liệt kê). Tắt theo từng nhóm ở Cấu hình nhóm.">
          <Group cards>
            {shown.map((k) => (
              <Cell
                key={k.id}
                icon="message"
                iconColor={k.active ? 'green' : 'gray'}
                title={`“${k.keyword}”`}
                sub={[k.matchType === 'EXACT' ? 'Đúng cả tin' : 'Có trong tin', (k.imageUrls || []).length ? `🖼️ ${k.imageUrls!.length} ảnh` : null, k.active ? null : 'đang tắt', k.replyText ? k.replyText.slice(0, 60) : null].filter(Boolean).join(' · ')}
                chevron
                onClick={() => open(k)}
              />
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="message" title="Chưa có từ khoá" text="Bấm + để thêm câu trả lời tự động, ví dụ “giờ mở cửa”, “wifi”, “bc” (ảnh báo cáo)." />
      )}
    </Page>
  );
}

function KeywordSheet({ close, k }: { close: () => void; k?: LineKeyword }) {
  const s = useSession();
  const ui = useUI();
  const [keyword, setKeyword] = useState(k?.keyword || '');
  const [matchType, setMatch] = useState<'EXACT' | 'CONTAINS'>(k?.matchType || 'EXACT');
  const [replyText, setReply] = useState(k?.replyText || '');
  const [images, setImages] = useState<string[]>(k?.imageUrls || []);
  const [active, setActive] = useState(k?.active !== false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const sc = s.storeCode || '';
  const addImage = async (f: File | undefined) => {
    if (!f || !sc) return;
    setBusy(true);
    try {
      const { blob } = await compressImageFile(f, 1600);
      if (blob.size >= 1024 * 1024) throw new Error('Ảnh vẫn lớn hơn 1MB sau khi nén, chọn ảnh khác');
      const url = await uploadLineImage(sc, blob);
      setImages((x) => [...x, url].slice(0, 4));
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!sc) return;
    setBusy(true);
    try {
      await saveKeyword(sc, { id: k?.id, keyword, matchType, replyText, imageUrls: images, active });
      ok(ui, 'Đã lưu · bot áp dụng sau khoảng 30 giây');
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!k || !(await ui.confirm(`Xoá từ khoá “${k.keyword}”?`, undefined, 'Xoá', true))) return;
    try {
      await deleteKeyword(sc, k.id);
      close();
    } catch (e) {
      fail(ui, e);
    }
  };
  return (
    <>
      <SheetHead title={k ? 'Sửa từ khoá' : 'Từ khoá mới'} onCancel={close} onDone={save} doneDisabled={!keyword.trim() || (!replyText.trim() && !images.length)} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <div style={{ padding: 12 }}>
              <input {...input({ fontWeight: 600 })} placeholder="Từ khoá, ví dụ: giờ mở cửa" value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={100} autoFocus={!k} />
            </div>
          </Group>
        </Section>
        <Section footer={matchType === 'EXACT' ? 'Cả tin nhắn phải đúng từ khoá (không phân biệt hoa thường).' : 'Tin nhắn có chứa từ khoá là bot trả lời — dễ trả lời nhầm, chọn từ khoá thật riêng.'}>
          <Segmented fill value={matchType} onChange={setMatch} options={[{ value: 'EXACT', label: 'Đúng cả tin' }, { value: 'CONTAINS', label: 'Có trong tin' }]} />
        </Section>
        <Section title="Câu trả lời">
          <Group>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 100 }} placeholder="Nội dung bot trả lời" value={replyText} onChange={(e) => setReply(e.target.value)} maxLength={4900} />
            </div>
          </Group>
        </Section>
        <Section title={`Ảnh (${images.length}/4)`} footer="Ảnh JPEG dưới 1MB (app tự nén). LINE tải ảnh qua đường dẫn riêng của kho.">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {images.map((u, i) => (
              <div key={u} style={{ position: 'relative' }}>
                <img src={u} alt="" style={{ width: 84, height: 84, objectFit: 'cover', borderRadius: 12 }} />
                <button className="glass-btn icon" aria-label="Bỏ ảnh" style={{ position: 'absolute', top: -6, right: -6, width: 28, height: 28 }} onClick={() => setImages(images.filter((_, j) => j !== i))}>
                  <Icon name="xmark" size={14} />
                </button>
              </div>
            ))}
            {images.length < 4 && (
              <button className="chip" style={{ width: 84, height: 84, justifyContent: 'center' }} onClick={() => file.current?.click()} disabled={busy}>
                <Icon name="photo" size={22} />
              </button>
            )}
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => addImage(e.target.files?.[0])} />
          </div>
        </Section>
        <Section>
          <Group>
            <ToggleCell title="Đang bật" checked={active} onChange={setActive} />
            {k && <Cell icon="trash" title="Xoá từ khoá" destructive onClick={remove} />}
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Khai báo Admin bot ═════════════════════════
export function AdminsScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode;
  const admins = useWatch<LineBotAdmin>('lineBotAdmins', sc ? [['storeCode', '==', sc]] : null);
  const members = useWatch<LineMember>('lineMembers', sc ? [['storeCode', '==', sc]] : null);
  const open = (a?: LineBotAdmin) => ui.sheet((close) => <AdminSheet close={close} a={a} members={members.data} />);
  return (
    <Page
      title="Admin bot"
      right={
        <button className="glass-btn icon prominent" aria-label="Thêm admin" onClick={() => open()}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      {admins.loading ? (
        <SkeletonList rows={2} />
      ) : admins.data.length ? (
        <Section footer="Toàn quyền / Duyệt đơn: duyệt cấp mã PMH (lệnh DUYỆT), duyệt /xinphep, trả mã của người khác. Quản lý của kho đã liên kết LINE luôn có quyền này.">
          <Group cards>
            {admins.data
              .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
              .map((a) => (
                <Cell key={a.id} leading={<Avatar name={a.name} size={36} />} title={a.name} sub={[a.note || null, a.active ? null : 'đang tắt'].filter(Boolean).join(' · ') || a.lineUserId} trailing={<Pill sm color={a.role === 'full' ? 'purple' : a.role === 'approve' ? 'blue' : 'gray'}>{ROLE_LABEL[a.role]}</Pill>} chevron onClick={() => open(a)} />
              ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="shield" title="Chưa khai báo admin" text="Thêm người được duyệt cấp mã trên bot. Chọn từ thành viên LINE bot đã biết, hoặc dán LINE User ID (người đó gõ /id khi chat riêng với bot)." />
      )}
    </Page>
  );
}

function AdminSheet({ close, a, members }: { close: () => void; a?: LineBotAdmin; members: LineMember[] }) {
  const s = useSession();
  const ui = useUI();
  const [lineUserId, setId] = useState(a?.lineUserId || '');
  const [name, setName] = useState(a?.name || '');
  const [role, setRole] = useState<BotAdminRole>(a?.role || 'approve');
  const [note, setNote] = useState(a?.note || '');
  const [active, setActive] = useState(a?.active !== false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const sc = s.storeCode || '';
  const picks = useMemo(() => members.filter((m) => !q || memberName(m).toLowerCase().includes(q.toLowerCase())).slice(0, 20), [members, q]);
  const save = async () => {
    setBusy(true);
    try {
      await saveBotAdmin(sc, { lineUserId: lineUserId.trim(), name, role, note, active });
      ok(ui, 'Đã lưu');
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title={a ? a.name : 'Thêm admin'} onCancel={close} onDone={save} doneDisabled={!/^U[0-9a-f]{32}$/.test(lineUserId.trim()) || !name.trim()} busy={busy} />
      <div className="sheet-body">
        {!a && members.length > 0 && (
          <Section title="Chọn thành viên LINE">
            {members.length > 8 && (
              <div style={{ marginBottom: 8 }}>
                <SearchBar value={q} onChange={setQ} placeholder="Tìm tên" />
              </div>
            )}
            <Group>
              {picks.map((m) => (
                <Cell
                  key={m.lineUserId}
                  leading={<Avatar name={memberName(m)} size={32} />}
                  title={memberName(m)}
                  trailing={lineUserId === m.lineUserId ? <Icon name="check" size={18} /> : undefined}
                  onClick={() => {
                    setId(m.lineUserId);
                    setName(memberName(m));
                  }}
                />
              ))}
            </Group>
          </Section>
        )}
        <Section footer="LINE User ID dạng U + 32 ký tự: người đó gõ /id khi chat riêng với bot.">
          <Group>
            <div style={{ padding: 12, display: 'grid', gap: 8 }}>
              <input {...input()} placeholder="Tên" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              <input {...input({ fontFamily: 'ui-monospace, monospace', fontSize: 13 })} placeholder="LINE User ID (U…)" value={lineUserId} onChange={(e) => setId(e.target.value.trim())} disabled={!!a} />
              <input {...input()} placeholder="Ghi chú (tuỳ chọn)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            </div>
          </Group>
        </Section>
        <Section title="Vai trò">
          <Segmented fill value={role} onChange={setRole} options={(['full', 'approve', 'view'] as BotAdminRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
        </Section>
        <Section>
          <Group>
            <ToggleCell title="Đang hoạt động" checked={active} onChange={setActive} />
            {a && <Cell icon="trash" title="Xoá admin" destructive onClick={async () => (await ui.confirm(`Xoá ${a.name}?`, undefined, 'Xoá', true)) && deleteBotAdmin(sc, a.lineUserId).then(close, (e) => fail(ui, e))} />}
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Lịch gửi (push) ═════════════════════════
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export function SchedulesScreen({ bot }: { bot: LineBotDoc }) {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode;
  const list = useWatch<LineSchedule>('lineSchedules', sc ? [['storeCode', '==', sc]] : null);
  const groups = useWatch<LineGroup>('lineGroups', sc ? [['storeCode', '==', sc]] : null);
  const active = groups.data.filter((g) => g.active);
  const open = (x?: LineSchedule) => ui.sheet((close) => <ScheduleSheet close={close} x={x} groups={active} />);
  return (
    <Page
      title="Lịch gửi tin"
      right={
        <button className="glass-btn icon prominent" aria-label="Thêm lịch" onClick={() => open()}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      <Section>
        <div className="card" style={{ padding: 14, color: bot.pushEnabled ? undefined : 'var(--orange)' }}>
          {bot.pushEnabled
            ? 'Lịch gửi dùng PUSH (tốn hạn mức gói LINE, mỗi lần bằng số thành viên nhóm). Chỉ gửi vào nhóm đã bật push, ngoài giờ yên lặng, khi còn đủ hạn mức + dự trữ.'
            : 'Push đặc biệt đang TẮT ở Cài đặt bot, nên lịch sẽ không gửi (không tốn tin). Bật ở Cài đặt bot và ở từng nhóm nếu thật sự cần.'}
        </div>
      </Section>
      {list.loading ? (
        <SkeletonList rows={2} />
      ) : list.data.length ? (
        <Section footer="Biến dùng trong nội dung: {ngay} {gio} {kho} {ton_kho} (tồn kho PMH theo loại).">
          <Group cards>
            {list.data
              .sort((a, b) => a.time.localeCompare(b.time))
              .map((x) => (
                <Cell
                  key={x.id}
                  icon="clock"
                  iconColor={x.active ? 'blue' : 'gray'}
                  title={`${x.time} · ${x.name}`}
                  sub={[x.repeat === 'CUSTOM' ? (x.days || []).map((d) => DOW[d]).join(' ') : x.repeat === 'ONCE' ? `ngày ${displayDate(x.date)}` : REPEAT_LABEL[x.repeat], x.targetAll ? 'mọi nhóm bật push' : `${(x.groupIds || []).length} nhóm`, x.active ? null : 'đang tắt', x.lastRunAt ? `lần cuối ${when(x.lastRunAt)}: ${x.lastResult || ''}` : null].filter(Boolean).join(' · ')}
                  chevron
                  onClick={() => open(x)}
                />
              ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="clock" title="Chưa có lịch" text="Lên lịch gửi tin vào nhóm, ví dụ 8:00 báo tồn kho PMH. Lưu ý: gửi theo lịch tốn hạn mức tin." />
      )}
    </Page>
  );
}

function ScheduleSheet({ close, x, groups }: { close: () => void; x?: LineSchedule; groups: LineGroup[] }) {
  const s = useSession();
  const ui = useUI();
  const [name, setName] = useState(x?.name || '');
  const [time, setTime] = useState(x?.time || '08:00');
  const [repeat, setRepeat] = useState<Repeat>(x?.repeat || 'DAILY');
  const [days, setDays] = useState<number[]>(x?.days || [1, 2, 3, 4, 5]);
  const [date, setDate] = useState(x?.date || '');
  const [targetAll, setAll] = useState(x?.targetAll !== false);
  const [groupIds, setGroupIds] = useState<string[]>(x?.groupIds || []);
  const [text, setText] = useState(x?.text || '📊 Tồn kho PMH {ngay}\n{ton_kho}');
  const [active, setActive] = useState(x?.active !== false);
  const [busy, setBusy] = useState(false);
  const sc = s.storeCode || '';
  const save = async () => {
    setBusy(true);
    try {
      await saveSchedule(sc, { id: x?.id, name, time, repeat, days, date, targetAll, groupIds, text, active });
      ok(ui, 'Đã lưu');
      close();
    } catch (e) {
      fail(ui, e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title={x ? 'Sửa lịch' : 'Lịch mới'} onCancel={close} onDone={save} doneDisabled={!text.trim()} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <div style={{ padding: 12, display: 'grid', gap: 8 }}>
              <input {...input()} placeholder="Tên lịch, ví dụ: Báo tồn kho sáng" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span className="t-sub c2" style={{ flex: 1 }}>Giờ gửi</span>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            </div>
          </Group>
        </Section>
        <Section title="Lặp lại">
          <div className="chip-row">
            {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
              <button key={r} className={`chip${repeat === r ? ' on' : ''}`} onClick={() => setRepeat(r)}>
                {REPEAT_LABEL[r]}
              </button>
            ))}
          </div>
          {repeat === 'CUSTOM' && (
            <div className="chip-row" style={{ marginTop: 8 }}>
              {DOW.map((d, i) => (
                <button key={d} className={`chip${days.includes(i) ? ' on' : ''}`} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>
                  {d}
                </button>
              ))}
            </div>
          )}
          {repeat === 'ONCE' && (
            <Group style={{ marginTop: 8 }}>
              <div style={{ padding: 12 }}>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </Group>
          )}
        </Section>
        <Section title="Nhóm nhận" footer="Chỉ nhóm đã bật “Cho phép push” trong Cấu hình nhóm mới nhận.">
          <Group>
            <ToggleCell title="Mọi nhóm" checked={targetAll} onChange={setAll} />
          </Group>
          {!targetAll && (
            <div className="chip-row" style={{ marginTop: 8 }}>
              {groups.map((g) => (
                <button key={g.groupId} className={`chip${groupIds.includes(g.groupId) ? ' on' : ''}`} onClick={() => setGroupIds(groupIds.includes(g.groupId) ? groupIds.filter((x) => x !== g.groupId) : [...groupIds, g.groupId])}>
                  {g.name}
                  {g.pushEnabled ? '' : ' (chưa bật push)'}
                </button>
              ))}
            </div>
          )}
        </Section>
        <Section title="Nội dung" footer="{ngay} {gio} {kho} {ton_kho}">
          <Group>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 110 }} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
            </div>
          </Group>
        </Section>
        <Section>
          <Group>
            <ToggleCell title="Đang bật" checked={active} onChange={setActive} />
            {x && <Cell icon="trash" title="Xoá lịch" destructive onClick={async () => (await ui.confirm('Xoá lịch này?', undefined, 'Xoá', true)) && deleteSchedule(sc, x.id).then(close, (e) => fail(ui, e))} />}
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Nhóm vai trò ═════════════════════════
export function TagGroupsScreen() {
  const s = useSession();
  const ui = useUI();
  const sc = s.storeCode;
  const list = useWatch<LineTagGroup>('lineTagGroups', sc ? [['storeCode', '==', sc]] : null);
  const remove = async (g: LineTagGroup) => {
    if (!sc || !(await ui.confirm(`Xoá nhóm “${g.name}”?`, 'Mọi người cần /nhom vao lại.', 'Xoá', true))) return;
    try {
      await deleteTagGroup(sc, g.slug);
    } catch (e) {
      fail(ui, e);
    }
  };
  return (
    <Page title="Nhóm vai trò">
      {list.loading ? (
        <SkeletonList rows={2} />
      ) : list.data.length ? (
        <Section footer="Mỗi người tự vào nhóm bằng /nhom vao <tên>. Gọi cả nhóm trong LINE: @tên-nhóm nội dung — bot tag mọi người (tối đa 50), miễn phí. Vuốt sang trái để xoá.">
          <Group cards>
            {list.data
              .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
              .map((g) => (
                <SwipeRow key={g.id} actions={[{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => remove(g) }]}>
                  <Cell icon="people" iconColor="indigo" title={`@${g.slug} — ${g.name}`} sub={Object.values(g.members || {}).join(', ') || 'Chưa có ai'} />
                </SwipeRow>
              ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="people" title="Chưa có nhóm vai trò" text="Trong nhóm LINE, gõ /nhom vao ca-sáng để tạo và tham gia. Sau đó gõ @ca-sáng nội dung để gọi cả nhóm." />
      )}
    </Page>
  );
}

/** Số yêu cầu cấp mã đang chờ (hiện ở màn Bot LINE) */
export function usePendingCouponReqs(storeCode: string | null | undefined) {
  return useWatch<LineCouponReq>('lineCouponReqs', storeCode ? [['storeCode', '==', storeCode], ['status', '==', 'pending']] : null);
}
