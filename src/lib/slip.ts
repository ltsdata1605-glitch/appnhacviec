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
}

export function slipEmail(raw: string): string {
  const v = raw.trim().replace(/\s+/g, '');
  if (!v) return '';
  return v.includes('@') ? v : `${v}@gmail.com`;
}

export const slipIsBlank = (s: AccountSlip) => SLIP_FIELDS.every((k) => !s[k].trim());

export function encodeSlip(slip: AccountSlip, by: string, at: number): string {
  const clean = Object.fromEntries(SLIP_FIELDS.map((k) => [k, String(slip[k] ?? '').slice(0, SLIP_MAX)])) as unknown as AccountSlip;
  const p: SlipPayload = { t: 'accountSlip', v: 1, slip: clean, by, at };
  return JSON.stringify(p);
}

export function decodeSlip(text: string): SlipPayload {
  const p = JSON.parse(text) as SlipPayload;
  if (!p || p.t !== 'accountSlip' || p.v !== 1 || typeof p.slip !== 'object') throw new Error('Nội dung lệnh in không đúng mẫu phiếu');
  const slip = Object.fromEntries(SLIP_FIELDS.map((k) => [k, typeof p.slip[k] === 'string' ? p.slip[k].slice(0, SLIP_MAX) : ''])) as unknown as AccountSlip;
  return { t: 'accountSlip', v: 1, slip, by: String(p.by || '').slice(0, 80), at: Number(p.at) || 0 };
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
const CONTENT_MM = 70; // chừa 5mm mỗi bên: máy in nhiệt 80mm chỉ in được 72mm ở giữa
const MONO_ADVANCE = 0.6; // JetBrains Mono: mỗi ký tự rộng 0,6 cỡ chữ

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Cỡ chữ (mm) để cả chuỗi nằm vừa một dòng; quá dài thì xuống dòng ở cỡ nhỏ nhất */
function fitMm(text: string, widthMm: number, max: number, min: number): number {
  const n = Math.max(1, [...text].length);
  return Math.round(Math.max(min, Math.min(max, widthMm / (n * MONO_ADVANCE))) * 100) / 100;
}

const FB_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="3.2" fill="#000"/><path fill="#fff" d="M16.6 24v-9.3h3.1l.5-3.6h-3.6V8.8c0-1 .3-1.8 1.8-1.8h1.9V3.8c-.3 0-1.5-.1-2.8-.1-2.8 0-4.7 1.7-4.7 4.8v2.6H9.7v3.6h3.1V24z"/></svg>`;
const ZALO_ICON = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="5" fill="#000"/><path fill="#fff" d="M12 4.6c-4.6 0-8 2.9-8 6.6 0 2.1 1.1 3.9 2.9 5.1l-.7 3 3.3-1.6c.8.2 1.6.3 2.5.3 4.6 0 8-2.9 8-6.8s-3.4-6.6-8-6.6z"/><text x="12" y="13.1" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-weight="700" font-size="5.6" fill="#000">Zalo</text></svg>`;

function bigValue(v: string): string {
  return `<div class="val big" style="font-size:${fitMm(v, CONTENT_MM, 6.4, 3.4)}mm">${esc(v)}</div>`;
}

/** Địa chỉ dài không vừa một dòng: xuống dòng ngay trước @, phần tên giữ nguyên một khối */
function emailValue(v: string): string {
  const at = v.lastIndexOf('@');
  if (at <= 0 || fitMm(v, CONTENT_MM, 6.4, 3.4) >= 3.8) return bigValue(v);
  const local = v.slice(0, at);
  const domain = v.slice(at);
  const size = fitMm(local.length >= domain.length ? local : domain, CONTENT_MM, 6.4, 3.4);
  return `<div class="val big email" style="font-size:${size}mm">${esc(local)}<wbr>${esc(domain)}</div>`;
}

function socialRow(label: string, v: string, widthMm: number): string {
  const value = v.trim();
  return `<div class="srow"><span class="slbl">${label}</span>${
    value ? `<span class="val" style="font-size:${fitMm(value, widthMm, 4.6, 3)}mm">${esc(value)}</span>` : '<span class="dots"></span>'
  }</div>`;
}

/** Trang HTML hoàn chỉnh của phiếu, khổ 80mm, chiều cao tự co theo nội dung */
export function slipHtml(slip: AccountSlip, fontCss: string): string {
  const email = slipEmail(slip.email);
  const pass = slip.password.trim() ? slip.password : '';
  const social = [slip.fbUser, slip.fbPass, slip.zaloUser, slip.zaloPass].some((x) => x.trim());

  const account = email
    ? `<div class="row lbl-only">Tài khoản:</div>${emailValue(email)}`
    : `<div class="row">Tài khoản:<span class="dots"></span>@gmail.com</div>`;
  const password = pass ? `<div class="row lbl-only">Mật khẩu:</div>${bigValue(pass)}` : `<div class="row">Mật khẩu:<span class="dots"></span></div>`;

  // Chưa nhập Facebook, Zalo: để dòng chấm hai cột như phiếu giấy, khách tự ghi
  const socials = social
    ? `<div class="sblock">${FB_ICON}<div class="sgrid">${socialRow('Tài khoản:', slip.fbUser, 41)}${socialRow('Mật khẩu:', slip.fbPass, 41)}</div></div>
       <div class="sblock">${ZALO_ICON}<div class="sgrid">${socialRow('Số ĐT:', slip.zaloUser, 41)}${socialRow('Mật khẩu:', slip.zaloPass, 41)}</div></div>`
    : `<div class="pair"><div class="half">${FB_ICON}<div class="lines"><span class="dots"></span><span class="dots"></span></div></div>
       <div class="half">${ZALO_ICON}<div class="lines"><span class="dots"></span><span class="dots"></span></div></div></div>`;

  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>Phiếu thông tin tài khoản</title><style>
${fontCss}
@page { size: ${SLIP_PAPER_MM}mm auto; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { width: ${SLIP_PAPER_MM}mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.slip { width: ${SLIP_PAPER_MM}mm; padding: 2mm ${(SLIP_PAPER_MM - CONTENT_MM) / 2}mm 5mm; font-family: 'Slip Label', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif; font-weight: 700; font-size: 4.6mm; line-height: 1.1; }
.title { text-align: center; font-size: 5.6mm; line-height: 1.15; letter-spacing: .15mm; padding: 1mm 0 2.4mm; margin-bottom: 1.2mm; border-bottom: .5mm solid #000; white-space: nowrap; }
.row { display: flex; align-items: flex-end; gap: 1mm; min-height: 8mm; padding-bottom: .4mm; white-space: nowrap; }
.row.lbl-only { min-height: 6.4mm; }
.dots { flex: 1; min-width: 6mm; height: 1px; border-bottom: .55mm dotted #000; margin-bottom: .9mm; }
.val { font-family: 'Slip Mono', Consolas, 'Courier New', monospace; font-weight: 700; line-height: 1.12; word-break: break-all; overflow-wrap: anywhere; }
.val.big { padding: .4mm 0 .8mm; letter-spacing: 0; }
.val.email { word-break: normal; overflow-wrap: anywhere; }
.ico { width: 8.4mm; height: 8.4mm; flex: none; }
.pair { display: flex; gap: 3mm; margin-top: 3mm; }
.half { flex: 1; min-width: 0; display: flex; gap: 1.6mm; align-items: center; }
.lines { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4.4mm; padding-top: 1mm; }
.lines .dots { flex: none; width: 100%; margin: 0; }
.sblock { display: flex; gap: 2mm; align-items: flex-start; margin-top: 2.6mm; }
.sgrid { flex: 1; min-width: 0; }
.srow { display: flex; align-items: baseline; gap: 1mm; min-height: 6.6mm; font-size: 3.9mm; }
.slbl { flex: none; width: 15mm; white-space: nowrap; }
.srow .val { flex: 1; min-width: 0; }
.srow .dots { align-self: flex-end; }
.rule { height: 1.3mm; background: #000; margin: 4mm 0 2.4mm; }
.note { font-size: 3.7mm; line-height: 1.25; }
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
