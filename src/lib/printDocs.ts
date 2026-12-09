// Mẫu in khổ 80mm cho máy in nhiệt: phiếu kiểm quỹ, báo cáo khai thác.
// Điện thoại dựng trang, xem trước, rồi gửi nguyên trang (mã hoá) cho app Cầu nối in ra đúng như xem trước.
import { DENOMS, cashBalance, fmt, toWords } from './money';
import { calcInstallment, decimal, digits, type InstallmentForm } from './installment';
import { cleanPhone } from './contact';
import { fmtTr, GROUP_META, type SalesDraft, type SalesSummary } from './sales';
import { SLIP_FONT_MARK, SLIP_PAPER_MM } from './slip';
import { stamp } from './time';
import type { CashCount, SalesGroup } from './types';

export type PrintKind = 'accountSlip' | 'salesReport' | 'cashCount' | 'installment' | 'contact';

export const PRINT_KIND_LABEL: Record<PrintKind, string> = {
  accountSlip: 'Phiếu tài khoản',
  salesReport: 'Báo cáo khai thác',
  cashCount: 'Phiếu kiểm quỹ',
  installment: 'Phiếu trả góp',
  contact: 'Thông tin liên hệ',
};

export interface DocMeta {
  storeName: string;
  storeCode: string;
  staffName: string;
  staffCode?: string | null;
  at: number; // lúc lập phiếu
  printedAt?: number;
}

const CONTENT_MM = 66;
const SIDE_MM = (SLIP_PAPER_MM - CONTENT_MM) / 2;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** "10:43 · 02/12/2026" */
const when = (ms: number) => {
  const s = stamp(ms); // "02/12/2026 10:43:15"
  return `${s.slice(11, 16)} · ${s.slice(0, 10)}`;
};
const staffLine = (m: DocMeta) => `${m.staffCode ? `${esc(m.staffCode)} · ` : ''}${esc(m.staffName)}`;

const BASE_CSS = `
@page { size: ${SLIP_PAPER_MM}mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${SLIP_PAPER_MM}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.slip { width: ${SLIP_PAPER_MM}mm; padding: 0 ${SIDE_MM}mm 1.5mm; font-family: 'Slip Label', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif; font-weight: 700; font-size: 3.6mm; line-height: 1.15; }
.num { font-family: 'Slip Mono', Consolas, 'Courier New', monospace; font-weight: 700; white-space: nowrap; letter-spacing: -0.1mm; }
.hd { text-align: center; }
.store { font-size: 4.4mm; line-height: 1.15; text-transform: uppercase; }
.sub { font-size: 3.2mm; margin-top: .3mm; }
.title { text-align: center; font-size: 5.4mm; letter-spacing: .15mm; margin: 1.4mm 0 1.2mm; padding: .9mm 0; border-top: .5mm solid #000; border-bottom: .5mm solid #000; }
.meta { display: grid; gap: .3mm; margin-bottom: 1.4mm; }
.meta div { display: flex; gap: 1.5mm; align-items: baseline; }
.meta span { flex: none; width: 20mm; }
.meta b { flex: 1; min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.line { border-top: .35mm dashed #000; margin: 1.2mm 0; }
.rule { border-top: .5mm solid #000; margin: 1.2mm 0; }
.row { display: flex; align-items: baseline; gap: 1.5mm; padding: .25mm 0; }
.row .grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.row .lead { flex: 1; min-width: 4mm; border-bottom: .35mm dotted #000; transform: translateY(-.9mm); }
.row.b { font-weight: 700; }
.right { text-align: right; }
.big { font-size: 6mm; }
.note { margin-top: 1.2mm; font-size: 3.4mm; overflow-wrap: anywhere; }
.sign { display: flex; gap: 4mm; margin-top: 2.4mm; text-align: center; }
.sign > div { flex: 1; }
.sign i { display: block; font-style: normal; font-size: 2.9mm; margin-top: .4mm; }
.sign .space { height: 10mm; }
.foot { text-align: center; font-size: 2.8mm; margin-top: 1.6mm; }
`;

function shell(title: string, body: string, css: string, fontCss: string): string {
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
${fontCss}
${SLIP_FONT_MARK}
${BASE_CSS}
${css}
</style></head>
<body><div class="slip doc">
${body}
</div></body></html>`;
}

function header(title: string, m: DocMeta, showCode = true): string {
  return `<div class="hd"><div class="store">${esc(m.storeName || `Siêu thị ${m.storeCode}`)}</div>${showCode ? `<div class="sub">Mã kho ${esc(m.storeCode)}</div>` : ''}</div>
<div class="title">${esc(title)}</div>`;
}

const footer = (m: DocMeta) => `<div class="foot">In lúc ${when(m.printedAt || Date.now())} · App Nhắc việc</div>`;

// ---------------- Phiếu kiểm quỹ ----------------
export type CashLike = Pick<CashCount, 'name' | 'counts' | 'other' | 'personal' | 'lent' | 'total' | 'sheets' | 'expected' | 'diff' | 'note' | 'editedAt'>;

const CASH_CSS = `
.tbl { margin-top: .4mm; }
.th { display: flex; font-size: 3.1mm; padding-bottom: .5mm; border-bottom: .35mm solid #000; margin-bottom: .3mm; }
.tr { display: flex; align-items: baseline; padding: .2mm 0; font-size: 3.5mm; }
.c1 { width: 22mm; }
.c2 { width: 12mm; text-align: right; }
.c3 { flex: 1; text-align: right; }
.tr.zero { opacity: 1; }
.grand { display: flex; align-items: baseline; gap: 2mm; margin-top: .6mm; }
.grand span { flex: 1; font-size: 4.6mm; }
.words { font-size: 3.2mm; margin-top: .4mm; font-style: normal; }
`;

export function cashDocHtml(c: CashLike, m: DocMeta, fontCss = ''): string {
  const shift = c.name.split(' · ')[0] || c.name;
  // Chỉ in mệnh giá có tiền (đỡ tốn giấy)
  const rows = DENOMS.filter((d) => c.counts[String(d)])
    .map((d) => {
      const n = c.counts[String(d)];
      return `<div class="tr"><span class="c1 num">${fmt(d)}</span><span class="c2 num">${n}</span><span class="c3 num">${fmt(d * n)}</span></div>`;
    })
    .join('');
  const other = c.other ? `<div class="tr"><span class="c1">Tiền khác</span><span class="c2"></span><span class="c3 num">${fmt(c.other)}</span></div>` : '';
  // Đối chiếu: trừ tiền cá nhân, cộng tiền cho mượn, so với số đang giữ
  const b = cashBalance(c);
  const diff = b.diff === null ? null : (c.diff ?? b.diff);
  const book = [
    b.personal ? `<div class="row"><span>Trừ tiền cá nhân</span><span class="lead"></span><span class="num">−${fmt(b.personal)}</span></div>` : '',
    b.lent ? `<div class="row"><span>Cộng cho mượn</span><span class="lead"></span><span class="num">+${fmt(b.lent)}</span></div>` : '',
    b.adjusted ? `<div class="row b"><span>Tiền quỹ</span><span class="lead"></span><span class="num">${fmt(b.fund)}</span></div>` : '',
    diff === null
      ? ''
      : `<div class="row"><span>Đang giữ</span><span class="lead"></span><span class="num">${fmt(c.expected!)}</span></div>
<div class="row b"><span>Chênh lệch</span><span class="lead"></span>${diff === 0 ? '<span>Khớp</span>' : `<span>${diff > 0 ? 'Thừa' : 'Thiếu'}</span><span class="num">${fmt(Math.abs(diff))}</span>`}</div>`,
  ].join('');
  const body = `${header('PHIẾU KIỂM QUỸ', m)}
<div class="meta">
  <div><span>Lần kiểm</span><b>${esc(shift)}</b></div>
  <div><span>Người kiểm</span><b>${staffLine(m)}</b></div>
  <div><span>Thời gian</span><b>${when(m.at)}</b></div>
</div>
<div class="tbl">
  <div class="th"><span class="c1">Mệnh giá</span><span class="c2">Số tờ</span><span class="c3">Thành tiền</span></div>
  ${rows}${other}
</div>
<div class="rule"></div>
<div class="row"><span>Tổng số tờ</span><span class="lead"></span><span class="num">${c.sheets}</span></div>
<div class="grand"><span>TỔNG CỘNG</span><b class="num big">${fmt(c.total)} đ</b></div>
<div class="words">Bằng chữ: ${esc(toWords(c.total))}</div>
${book ? `<div class="line"></div>${book}` : ''}
${c.note?.trim() ? `<div class="note">Ghi chú: ${esc(c.note.trim())}</div>` : ''}
${c.editedAt ? `<div class="note">Đã sửa lúc ${when(c.editedAt)}</div>` : ''}
<div class="sign">
  <div><b>Người kiểm</b><i>(Ký, ghi rõ họ tên)</i><div class="space"></div><b>${esc(m.staffName)}</b></div>
  <div><b>Người nhận</b><i>(Ký, ghi rõ họ tên)</i><div class="space"></div></div>
</div>
${footer(m)}`;
  return shell('Phiếu kiểm quỹ', body, CASH_CSS, fontCss);
}

// ---------------- Báo cáo khai thác ----------------
const SALES_CSS = `
.rev { display: flex; align-items: baseline; gap: 2mm; margin-top: 1mm; }
.rev span { flex: 1; font-size: 4.6mm; }
.expr { text-align: right; font-size: 3.2mm; margin-top: .4mm; }
.flags { margin-top: 1.4mm; font-size: 3.6mm; }
.grp { display: flex; align-items: baseline; margin-top: 2.2mm; padding-bottom: .5mm; border-bottom: .35mm solid #000; font-size: 3.6mm; }
.grp span { flex: 1; }
.it { display: flex; align-items: baseline; gap: 1.5mm; padding: .6mm 0 0 2mm; font-size: 3.6mm; }
.it .lead { flex: 1; min-width: 4mm; border-bottom: .35mm dotted #000; transform: translateY(-.9mm); }
.qty { display: flex; align-items: baseline; gap: 2mm; margin-top: 1mm; }
.qty span { flex: 1; font-size: 4.4mm; }
`;

export function salesDocHtml(sum: SalesSummary, d: Pick<SalesDraft, 'flags' | 'note' | 'revenueExpr'>, catalog: SalesGroup[], m: DocMeta, fontCss = ''): string {
  const expr = d.revenueExpr.replace(/\s+/g, '');
  const showExpr = /[+-]/.test(expr.replace(/^[+-]/, ''));
  const flags = [d.flags.traGop && 'Trả góp', d.flags.moVi && 'Mở Ví', d.flags.chienGia && 'Chiến giá'].filter(Boolean) as string[];
  const groups: string[] = [];
  for (const g of catalog) {
    const rows: string[] = [];
    for (const x of g.items) {
      if (x.money && sum.amounts[x.key]) rows.push(`<div class="it"><span>${esc(x.name)}</span><span class="lead"></span><span class="num">${fmtTr(sum.amounts[x.key])} Tr</span></div>`);
      else if (!x.money && sum.items[x.key]) rows.push(`<div class="it"><span>${esc(x.name)}</span><span class="lead"></span><span class="num">${sum.items[x.key]}</span></div>`);
    }
    for (const e of sum.extras.filter((e) => e.group === g.key)) rows.push(`<div class="it"><span>${esc(e.name)}</span><span class="lead"></span><span class="num">${e.qty}</span></div>`);
    // Mặt hàng đã báo cáo nhưng nay không còn trong danh mục
    if (rows.length) groups.push(`<div class="grp"><span>${esc(GROUP_META[g.key].name.toUpperCase())}</span><b class="num">${sum.groupQty[g.key] || 0}</b></div>${rows.join('')}`);
  }
  const known = new Set(catalog.flatMap((g) => g.items.map((x) => x.key)));
  const orphan = Object.keys({ ...sum.items, ...sum.amounts }).filter((k) => !known.has(k));
  if (orphan.length)
    groups.push(
      `<div class="grp"><span>KHÁC</span><b class="num"></b></div>${orphan
        .map((k) => `<div class="it"><span>${esc(sum.names[k] || k)}</span><span class="lead"></span><span class="num">${sum.amounts[k] ? `${fmtTr(sum.amounts[k])} Tr` : sum.items[k]}</span></div>`)
        .join('')}`,
    );

  const body = `${header('BÁO CÁO KHAI THÁC', m)}
<div class="meta">
  <div><span>Nhân viên</span><b>${staffLine(m)}</b></div>
  <div><span>Thời gian</span><b>${when(m.at)}</b></div>
</div>
<div class="rev"><span>DOANH THU</span><b class="num big">${fmtTr(sum.revenue)} Tr</b></div>
${showExpr ? `<div class="expr num">(${esc(expr.replace(/\./g, ','))})</div>` : ''}
${flags.length ? `<div class="flags">Hình thức: ${flags.join(' · ')}</div>` : ''}
${groups.join('\n')}
<div class="rule"></div>
<div class="qty"><span>TỔNG SỐ MÓN</span><b class="num big">${sum.qty}</b></div>
${d.note.trim() ? `<div class="note">Ghi chú: ${esc(d.note.trim())}</div>` : ''}
${footer(m)}`;
  return shell('Báo cáo khai thác', body, SALES_CSS, fontCss);
}

// ---------------- Phiếu tính trả chậm (trả góp) ----------------
const INSTALLMENT_CSS = `
.ilbl { flex: none; width: 33mm; }
.ival { flex: 1; min-width: 0; text-align: right; overflow-wrap: anywhere; }
.ival.num { white-space: nowrap; }
.dots { display: inline-block; width: 36mm; border-bottom: .35mm dotted #000; height: 1px; vertical-align: baseline; }
.ival .dots { width: 100%; }
.ifull { font-size: 3.4mm; line-height: 1.3; margin-top: 1.2mm; }
.imonth { display: flex; align-items: baseline; gap: 1.5mm; margin-top: 1.2mm; }
.imonth span { flex: none; font-size: 4mm; }
.imonth b { flex: 1; text-align: right; font-size: 6mm; white-space: nowrap; }
.dotw { display: inline-block; width: 24mm; border-bottom: .35mm dotted #000; }
.iline { display: flex; align-items: baseline; gap: 1.5mm; padding: .9mm 0; font-size: 4mm; }
.ifee { font-size: 3.2mm; margin-top: 1.4mm; }
.istaff { margin-top: 2mm; }
.istaff > b { display: block; font-size: 3.6mm; border-bottom: .35mm solid #000; padding-bottom: .4mm; margin-bottom: .6mm; }
.istaff .iline { font-size: 3.6mm; padding: .6mm 0; }
.ival.plain { font-family: inherit; font-weight: 700; }
.one { display: inline-block; white-space: nowrap; font-family: inherit; font-weight: 700; }
.one.r { transform-origin: right center; }
.one.l { transform-origin: left center; }
.one.c { transform-origin: center; }
.iprodlbl { font-size: 3.6mm; margin-top: 1.2mm; }
.ival.tp { font-size: 3.2mm; }
.ipct { display: inline-block; margin-left: 1mm; font-family: 'Slip Label', Arial, sans-serif; font-size: 3.2mm; font-weight: 700; white-space: nowrap; }
.iname { padding: .6mm 0; font-size: 3.6mm; }
.iname .ilbl { width: auto; margin-right: 2mm; }
.inamev { flex: 1; min-width: 0; font-size: 3.6mm; white-space: nowrap; }
.title { margin-bottom: 3mm; }
.iprodval { font-size: 4.2mm; padding: .4mm 0 .8mm; }
.inote { font-size: 3.2mm; font-style: italic; margin-top: 1.4mm; }
.ifoot { text-align: center; font-size: 2.8mm; margin-top: 2mm; }
`;


/**
 * Một dòng chữ vừa ô rộng `wMm`: chọn cỡ chữ theo độ dài; chuỗi quá dài so với cỡ nhỏ nhất thì ép hẹp chữ.
 * Không bao giờ xuống dòng (phiếu khổ nhỏ, xuống dòng là vỡ bố cục).
 */
function oneLine(text: string, wMm: number, max: number, min: number, side: 'l' | 'r' | 'c'): string {
  const n = Math.max(1, [...text].length);
  const ideal = wMm / (n * 0.56);
  const size = Math.round(Math.max(min, Math.min(max, ideal)) * 100) / 100;
  const sx = ideal < min ? Math.max(0.6, ideal / min) : 1;
  return `<span class="one ${side}" style="font-size:${size}mm${sx < 1 ? `;transform:scaleX(${Math.round(sx * 1000) / 1000})` : ''}">${esc(text)}</span>`;
}
/** Ô giá trị bên phải nhãn (rộng 33mm); trống thì in dòng chấm */
const fitVal = (text: string) => (text ? oneLine(text, 33, 3.6, 2.4, 'r') : '<span class="dots"></span>');

/** Số tiền dạng "1.234.567 đ"; chưa có thì in dòng chấm */
const money = (n: number | null) => (n === null ? '<span class="dots"></span>' : `${fmt(n)} đ`);

/** Dòng nhãn — giá trị, căn phải, có dòng chấm nối như phiếu giấy */
const irow = (label: string, value: string, cls = '') =>
  `<div class="iline"><span class="ilbl">${label}</span><span class="ival ${cls || 'num'}">${value}</span></div>`;

/** Trang phiếu tính trả chậm khổ 80mm: xem trước trên điện thoại và bản in đều dùng trang này. */
export function installmentDocHtml(f: InstallmentForm, m: DocMeta, fontCss = ''): string {
  const r = calcInstallment(f);
  const product = f.product.trim();
  const rateText = f.rate.trim() ? `${decimal(f.rate).toLocaleString('vi-VN')}%/tháng` : '<span class="dots"></span>';
  // Trả trước theo %: in "30%" ngay sau số tiền, cùng một dòng
  const downVal = r ? `${fmt(r.down)} đ${r.downPct !== null ? `<span class="ipct">${r.downPct.toLocaleString('vi-VN')}%</span>` : ''}` : '<span class="dots"></span>';
  const body = `${header('PHIẾU TÍNH TRẢ CHẬM', m, false)}
<div class="iprodlbl"><b>SẢN PHẨM:</b></div>
<div class="iprodval">${product ? oneLine(product, 66, 4.2, 2.6, 'l') : '<span class="dots"></span>'}</div>
${irow('GIÁ LÀM HỒ SƠ:', r ? money(r.price) : '<span class="dots"></span>')}
${irow('LÃI SUẤT:', rateText)}
${irow('TRẢ TRƯỚC:', downVal, r && r.downPct !== null ? 'num tp' : '')}
${irow('MỖI THÁNG:', r ? money(r.monthly) : '<span class="dots"></span>')}
${irow('SỐ THÁNG:', r ? `${r.months} tháng` : '<span class="dots"></span>')}
${irow('TỔNG TIỀN:', r ? money(r.total) : '<span class="dots"></span>')}
${irow('CHÊNH LỆCH:', r ? money(r.diff) : '<span class="dots"></span>')}
${r ? `<div class="ifee">${r.downPct !== null ? `Trả trước ${r.downPct.toLocaleString('vi-VN')}% giá làm hồ sơ. ` : ''}Mỗi tháng đã gồm phí thu hộ ${fmt(r.fee)} đ.</div>` : ''}
${f.vip ? `<div class="ifull">SỐ TIỀN TRẢ TRƯỚC ĐÃ BAO GỒM GÓI ${esc(f.vip.toUpperCase())} TRỊ GIÁ ${digits(f.vipValue) ? `<b>${fmt(digits(f.vipValue))} đ</b>` : '<span class="dotw"></span>'}.</div>` : ''}
<div class="rule"></div>
<div class="istaff">
  <b>NHÂN VIÊN TƯ VẤN:</b>
  <div class="iline iname"><span class="ilbl">Tên:</span><span class="inamev">${f.staff.trim() ? oneLine(f.staff.trim(), 52, 3.6, 2.4, 'l') : '<span class="dots"></span>'}</span></div>
  ${irow('Thời gian tư vấn:', fitVal(when(m.at)), 'plain')}
  ${irow('Điện thoại/Zalo:', fitVal(f.staffPhone.trim()), 'plain')}
</div>
<div class="inote">Giá sản phẩm áp dụng mua trong hôm nay. Giá sẽ đổi theo ngày.</div>
<div class="ifoot">In lúc ${when(m.printedAt || Date.now())}</div>`;
  return shell('Phiếu tính trả chậm', body, INSTALLMENT_CSS, fontCss);
}

// ---------------- Thông tin liên hệ (tổng đài bảo hành + nhân viên) ----------------
/** Số tổng đài bảo hành in đầu phiếu */
export const HOTLINE_BAOHANH = '1900.232.465';

/** Thông tin liên hệ nhân viên in dưới tổng đài */
export interface ContactCard {
  staff: string;
  phone: string;
  /** Có in khung thông tin nhân viên tư vấn không (mặc định có) */
  withStaff?: boolean;
}

const CONTACT_CSS = `
.brand { background: #000; color: #fff; text-align: center; font-size: 6.5mm; letter-spacing: .8mm; padding: 2.2mm 0 2mm; margin-top: 1.2mm; }
.sub { text-align: center; font-size: 5mm; letter-spacing: .7mm; margin-top: 2.2mm; }
.hotbox { border: .9mm double #000; margin: 2.4mm 0 1.6mm; padding: 3.2mm 1.5mm 2.8mm; text-align: center; }
.hotbox .hot { font-size: 13mm; line-height: 1.1; white-space: nowrap; }
.hotnote { text-align: center; font-size: 3.7mm; margin-top: .6mm; font-weight: 400; letter-spacing: .2mm; }
.card { border: .35mm solid #000; margin-top: 3.2mm; }
.bar { background: #000; color: #fff; text-align: center; font-size: 4mm; letter-spacing: .7mm; padding: .9mm 0; }
.cbody { padding: 2mm 2.5mm 2.4mm; text-align: center; }
.clbl { font-size: 3.9mm; letter-spacing: .4mm; margin-top: 1.6mm; }
.clbl:first-child { margin-top: 0; }
.cval { font-size: 7mm; margin-top: .6mm; }
.cdiv { border-top: .25mm dotted #000; margin: 2mm 0 0; }
.thanks { text-align: center; font-size: 4.2mm; margin-top: 3.4mm; }
.cfoot { text-align: center; font-size: 3.4mm; font-weight: 400; margin-top: 1.6mm; letter-spacing: .2mm; }
.one { display: inline-block; white-space: nowrap; font-family: inherit; font-weight: 700; }
.one.c { transform-origin: center; }
`;

/** Phiếu thông tin liên hệ khổ 80mm: tổng đài bảo hành, thẻ nhân viên tư vấn, lời cảm ơn */
export function contactDocHtml(c: ContactCard, m: DocMeta, fontCss = ''): string {
  const staff = c.staff.trim();
  const phone = cleanPhone(c.phone);
  const card =
    c.withStaff === false
      ? ''
      : `<div class="card">
  <div class="bar">NHÂN VIÊN TƯ VẤN</div>
  <div class="cbody">
    <div class="cval">${staff ? oneLine(staff, 62, 7.6, 3, 'c') : '<span class="dots"></span>'}</div>
    <div class="cdiv"></div>
    <div class="clbl">ĐIỆN THOẠI / ZALO</div>
    <div class="cval">${phone ? oneLine(phone, 62, 9, 3, 'c') : '<span class="dots"></span>'}</div>
  </div>
</div>`;
  const body = `<div class="brand">ĐIỆN MÁY XANH</div>
<div class="sub">TỔNG ĐÀI BẢO HÀNH</div>
<div class="hotbox">
  <div class="hot">${oneLine(HOTLINE_BAOHANH, 60, 15, 6, 'c')}</div>
  <div class="hotnote">Hỗ trợ bảo hành và sau bán hàng</div>
</div>
${card}
<div class="thanks">Cảm ơn quý khách đã tin tưởng</div>
<div class="cfoot">In lúc ${when(m.printedAt || Date.now())}</div>`;
  return shell('Thông tin liên hệ', body, CONTACT_CSS, fontCss);
}
