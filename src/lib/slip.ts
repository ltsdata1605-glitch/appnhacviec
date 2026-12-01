// Mẫu phiếu thông tin tài khoản in trên máy in nhiệt khổ 80mm (Epson TM-T82).
// Dùng chung: iPhone dựng bản xem trước, app Cầu nối trên laptop dựng bản in thật, cùng một HTML.
// Kích thước tính bằng mm để bản in đúng khổ giấy, không phụ thuộc màn hình.

export interface AccountSlip {
  email: string; // gõ tên là đủ, tự thêm @gmail.com
  password: string;
  fbUser: string;
  fbPass: string;
  zaloUser: string;
  zaloPass: string;
}

export const EMPTY_SLIP: AccountSlip = { email: '', password: '', fbUser: '', fbPass: '', zaloUser: '', zaloPass: '' };
export const SLIP_FIELDS = Object.keys(EMPTY_SLIP) as (keyof AccountSlip)[];
export const SLIP_MAX = 120;

/** Nội dung lệnh in (được mã hoá trước khi gửi) */
export interface SlipPayload {
  t: 'accountSlip';
  v: 1;
  slip: AccountSlip;
  by: string; // người in, hiện trong nhật ký của app Cầu nối
  at: number;
  /** Trang phiếu dựng sẵn trên điện thoại (chưa kèm phông): laptop in đúng như bản xem trước */
  html?: string;
}

export const SLIP_HTML_MAX = 40_000;
/** Chỗ app Cầu nối chèn phông chữ (phông đi kèm app, không gửi qua mạng) */
export const SLIP_FONT_MARK = '/*slip-fonts*/';

export function slipEmail(raw: string): string {
  const v = raw.trim().replace(/\s+/g, '');
  if (!v) return '';
  return v.includes('@') ? v : `${v}@gmail.com`;
}

export const slipIsBlank = (s: AccountSlip) => SLIP_FIELDS.every((k) => !s[k].trim());

export function encodeSlip(slip: AccountSlip, by: string, at: number): string {
  const clean = Object.fromEntries(SLIP_FIELDS.map((k) => [k, String(slip[k] ?? '').slice(0, SLIP_MAX)])) as unknown as AccountSlip;
  const p: SlipPayload = { t: 'accountSlip', v: 1, slip: clean, by, at, html: slipHtml(clean, '') };
  return JSON.stringify(p);
}

export function decodeSlip(text: string): SlipPayload {
  const p = JSON.parse(text) as SlipPayload;
  if (!p || p.t !== 'accountSlip' || p.v !== 1 || typeof p.slip !== 'object') throw new Error('Nội dung lệnh in không đúng mẫu phiếu');
  const slip = Object.fromEntries(SLIP_FIELDS.map((k) => [k, typeof p.slip[k] === 'string' ? p.slip[k].slice(0, SLIP_MAX) : ''])) as unknown as AccountSlip;
  const html = typeof p.html === 'string' && p.html.length <= SLIP_HTML_MAX && p.html.includes('<div class="slip">') ? p.html : undefined;
  return { t: 'accountSlip', v: 1, slip, by: String(p.by || '').slice(0, 80), at: Number(p.at) || 0, html };
}

/** Lệnh in phiếu khác (báo cáo khai thác, kiểm quỹ): điện thoại dựng sẵn trang in */
export interface DocPayload {
  t: 'doc';
  v: 1;
  kind: string;
  title: string;
  html: string;
  by: string;
  at: number;
}

export function encodeDoc(kind: string, title: string, html: string, by: string, at: number): string {
  const p: DocPayload = { t: 'doc', v: 1, kind, title: title.slice(0, 80), html, by, at };
  return JSON.stringify(p);
}

/** App Cầu nối: đọc mọi loại lệnh in. Trả về trang cần in (đã kiểm tra) hoặc thông tin phiếu tài khoản. */
export function decodePrint(text: string): { kind: string; title: string; by: string; html?: string; slip?: AccountSlip } {
  const p = JSON.parse(text) as { t?: string };
  if (p && p.t === 'doc') {
    const d = p as DocPayload;
    if (d.v !== 1 || typeof d.html !== 'string' || d.html.length > SLIP_HTML_MAX || !d.html.includes('class="slip')) throw new Error('Lệnh in không đúng mẫu');
    return { kind: String(d.kind || 'doc').slice(0, 30), title: String(d.title || '').slice(0, 80), by: String(d.by || '').slice(0, 80), html: d.html };
  }
  const s = decodeSlip(text);
  return { kind: 'accountSlip', title: 'Phiếu tài khoản', by: s.by, html: s.html, slip: s.slip };
}

/** App Cầu nối: chèn phông chữ đi kèm app vào trang phiếu nhận từ điện thoại */
export function withSlipFonts(html: string, fontCss: string): string {
  return html.includes(SLIP_FONT_MARK) ? html.replace(SLIP_FONT_MARK, fontCss) : html.replace('<style>', `<style>${fontCss}`);
}

// ---------------- Phông chữ ----------------
// Chữ nhãn: Barlow Condensed đậm (giống mẫu phiếu). Tài khoản, mật khẩu: JetBrains Mono đậm,
// phân biệt rõ l/I/1, O/0 để khách đọc lại không nhầm. Bộ phông đi kèm app (không cần mạng).
const LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const VIET = 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB';

export const SLIP_FONT_FILES = [
  { file: 'barlow-condensed-latin-700-normal.woff2', family: 'Slip Label', range: LATIN },
  { file: 'barlow-condensed-latin-ext-700-normal.woff2', family: 'Slip Label', range: LATIN_EXT },
  { file: 'barlow-condensed-vietnamese-700-normal.woff2', family: 'Slip Label', range: VIET },
  { file: 'jetbrains-mono-latin-700-normal.woff2', family: 'Slip Mono', range: LATIN },
  { file: 'jetbrains-mono-latin-ext-700-normal.woff2', family: 'Slip Mono', range: LATIN_EXT },
] as const;

export type SlipFontFile = (typeof SLIP_FONT_FILES)[number]['file'];

export function slipFontCss(url: (file: SlipFontFile) => string): string {
  return SLIP_FONT_FILES.map(
    (f) => `@font-face{font-family:'${f.family}';font-style:normal;font-weight:700;font-display:block;src:url(${url(f.file)}) format('woff2');unicode-range:${f.range}}`,
  ).join('\n');
}

// ---------------- Dựng phiếu ----------------
export const SLIP_PAPER_MM = 80;
export const SLIP_TITLE = 'PHIẾU THÔNG TIN TÀI KHOẢN';
/** Vùng in: máy in nhiệt 80mm chỉ in được ~72mm ở giữa; chừa 7mm mỗi bên cho chắc, lề hai bên đều nhau */
const CONTENT_MM = 66;
const SIDE_MM = (SLIP_PAPER_MM - CONTENT_MM) / 2;
const MONO_ADVANCE = 0.6; // JetBrains Mono: mỗi ký tự rộng 0,6 cỡ chữ
const LABEL_MM = 19; // "Tài khoản:", "Mật khẩu:"
const ICON_MM = 8.4;
const SLABEL_MM = 15; // nhãn nhỏ cạnh logo Facebook, Zalo
const MAIN_VALUE_MM = CONTENT_MM - LABEL_MM - 1.2;
const SOCIAL_VALUE_MM = CONTENT_MM - ICON_MM - 2.2 - SLABEL_MM - 1;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Luôn nằm trên một dòng: chọn cỡ chữ (mm) vừa chỗ trống; chuỗi quá dài so với cỡ nhỏ nhất thì ép hẹp chữ lại
 * (scaleX) thay vì xuống dòng.
 */
function fitLine(text: string, widthMm: number, max: number, min: number): { size: number; sx: number } {
  const n = Math.max(1, [...text].length);
  const ideal = widthMm / (n * MONO_ADVANCE);
  const size = Math.round(Math.max(min, Math.min(max, ideal)) * 100) / 100;
  const sx = ideal < min ? Math.max(0.55, ideal / min) : 1;
  return { size, sx: Math.round(sx * 1000) / 1000 };
}

function value(text: string, widthMm: number, max: number, min: number): string {
  const { size, sx } = fitLine(text, widthMm, max, min);
  return `<span class="vbox"><span class="val" style="font-size:${size}mm${sx < 1 ? `;transform:scaleX(${sx})` : ''}">${esc(text)}</span></span>`;
}

const FB_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="3.2" fill="#000"/><path fill="#fff" d="M16.6 24v-9.3h3.1l.5-3.6h-3.6V8.8c0-1 .3-1.8 1.8-1.8h1.9V3.8c-.3 0-1.5-.1-2.8-.1-2.8 0-4.7 1.7-4.7 4.8v2.6H9.7v3.6h3.1V24z"/></svg>`;
const ZALO_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5" fill="#000"/><path fill="#fff" d="M12 4.6c-4.6 0-8 2.9-8 6.6 0 2.1 1.1 3.9 2.9 5.1l-.7 3 3.3-1.6c.8.2 1.6.3 2.5.3 4.6 0 8-2.9 8-6.8s-3.4-6.6-8-6.6z"/><text x="12" y="13.1" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="5.6" fill="#000">Zalo</text></svg>`;

function socialRow(label: string, v: string): string {
  const t = v.trim();
  return `<div class="srow"><span class="slbl">${label}</span>${t ? value(t, SOCIAL_VALUE_MM, 4.6, 2.6) : '<span class="dots"></span>'}</div>`;
}

/** Trang HTML hoàn chỉnh của phiếu, khổ 80mm. Điện thoại dùng để xem trước, app Cầu nối dùng đúng trang này để in. */
export function slipHtml(slip: AccountSlip, fontCss: string): string {
  const email = slipEmail(slip.email);
  const pass = slip.password.trim() ? slip.password : '';
  const social = [slip.fbUser, slip.fbPass, slip.zaloUser, slip.zaloPass].some((x) => x.trim());

  // Mỗi thông tin một dòng: nhãn bên trái, nội dung bên phải (để trống thì in dòng chấm cho khách tự ghi)
  const account = `<div class="row"><span class="lbl">Tài khoản:</span>${email ? value(email, MAIN_VALUE_MM, 5, 2.6) : '<span class="dots"></span><span class="tail">@gmail.com</span>'}</div>`;
  const password = `<div class="row"><span class="lbl">Mật khẩu:</span>${pass ? value(pass, MAIN_VALUE_MM, 5.8, 2.6) : '<span class="dots"></span>'}</div>`;

  // Chưa nhập Facebook, Zalo: hai cột dòng chấm như phiếu giấy. Đã nhập: logo căn giữa hai dòng thông tin.
  const socials = social
    ? `<div class="sblock">${FB_ICON}<div class="sgrid">${socialRow('Tài khoản:', slip.fbUser)}${socialRow('Mật khẩu:', slip.fbPass)}</div></div>
       <div class="sblock">${ZALO_ICON}<div class="sgrid">${socialRow('Số ĐT:', slip.zaloUser)}${socialRow('Mật khẩu:', slip.zaloPass)}</div></div>`
    : `<div class="pair"><div class="half">${FB_ICON}<div class="lines"><span class="dots"></span><span class="dots"></span></div></div>
       <div class="half">${ZALO_ICON}<div class="lines"><span class="dots"></span><span class="dots"></span></div></div></div>`;

  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>Phiếu thông tin tài khoản</title><style>
${fontCss}
${SLIP_FONT_MARK}
@page { size: ${SLIP_PAPER_MM}mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${SLIP_PAPER_MM}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.slip { width: ${SLIP_PAPER_MM}mm; padding: 1mm ${SIDE_MM}mm 4mm; font-family: 'Slip Label', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif; font-weight: 700; font-size: 4.6mm; line-height: 1.1; }
.title { text-align: center; font-size: 5.3mm; line-height: 1.15; letter-spacing: .1mm; padding: 0 0 2.2mm; margin-bottom: 1.4mm; border-bottom: .5mm solid #000; white-space: nowrap; }
.row { display: flex; align-items: baseline; gap: 1.2mm; min-height: 8.6mm; padding-top: 1.6mm; white-space: nowrap; }
.lbl { flex: none; width: ${LABEL_MM}mm; }
.tail { flex: none; }
.dots { flex: 1; min-width: 6mm; height: 1px; border-bottom: .55mm dotted #000; align-self: flex-end; margin-bottom: 1.2mm; }
.vbox { flex: 1; min-width: 0; white-space: nowrap; overflow: visible; }
.val { display: inline-block; font-family: 'Slip Mono', Consolas, 'Courier New', monospace; font-weight: 700; line-height: 1.1; white-space: nowrap; letter-spacing: 0; transform-origin: left center; }
.ico { width: ${ICON_MM}mm; height: ${ICON_MM}mm; flex: none; }
.pair { display: flex; gap: 3mm; margin-top: 3mm; }
.half { flex: 1; min-width: 0; display: flex; gap: 1.6mm; align-items: center; }
.lines { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4.4mm; padding-top: 1mm; }
.lines .dots { flex: none; width: 100%; margin: 0; }
.sblock { display: flex; gap: 2.2mm; align-items: center; margin-top: 2.6mm; }
.sgrid { flex: 1; min-width: 0; }
.srow { display: flex; align-items: baseline; gap: 1mm; min-height: 6.6mm; padding-top: 1mm; font-size: 3.9mm; white-space: nowrap; }
.slbl { flex: none; width: ${SLABEL_MM}mm; }
.rule { height: 1.3mm; background: #000; margin: 4mm 0 2.4mm; }
.note { font-size: 3.6mm; line-height: 1.25; }
</style></head>
<body><div class="slip">
<div class="title">${SLIP_TITLE}</div>
${account}
${password}
${socials}
<div class="rule"></div>
<div class="note">Quý khách vui lòng giữ lại phiếu này, TGDD/DMX không lưu trữ thông tin tài khoản khách hàng!</div>
</div></body></html>`;
}
