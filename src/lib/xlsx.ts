/**
 * Đọc / ghi file Excel (.xlsx) và CSV gọn nhẹ, không cần thư viện ngoài.
 * - Ghi: file .xlsx (zip không nén) có định dạng ô chữ, dòng tiêu đề đậm và cố định, danh sách chọn.
 * - Đọc: trang tính của file .xlsx do Excel, Google Sheets, WPS, Numbers, LibreOffice lưu
 *   (giải nén bằng DecompressionStream của trình duyệt), hoặc CSV / dữ liệu chép từ bảng tính (tab).
 */

// ---------------- Zip ----------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Gói nhiều tệp thành zip (không nén — file mẫu nhỏ, ghi ngay không phải chờ) */
export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // tên tệp UTF-8
    lv.setUint16(8, 0, true); // không nén
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    parts.push(local, f.data);
    central.push(cen);
    offset += local.length + f.data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cenSize + 22);
  let p = 0;
  for (const x of [...parts, ...central, end]) {
    out.set(x, p);
    p += x.length;
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new FileReadError('Máy này chưa đọc được file Excel. Cập nhật trình duyệt, hoặc lưu file dạng CSV rồi nhập lại.');
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Đọc các tệp trong zip (chỉ những tệp `want` chọn) */
export async function unzip(buf: Uint8Array, want: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new FileReadError('File bị hỏng hoặc không phải file Excel (.xlsx).');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOff = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    const start = localOff + 30 + v.getUint16(localOff + 26, true) + v.getUint16(localOff + 28, true);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, await inflateRaw(raw));
    else throw new FileReadError('File Excel nén theo kiểu chưa hỗ trợ. Mở bằng Excel và lưu lại dạng .xlsx.');
  }
  return out;
}

// ---------------- XML ----------------

export class FileReadError extends Error {}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // ký tự điều khiển không hợp lệ trong XML
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const unesc = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : m;
  });

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? unesc(m[2] ?? m[3] ?? '') : null;
};

/** Chữ trong <si>/<is>: gộp các <t>, bỏ phần phiên âm <rPh> */
const textOf = (xml: string) =>
  unesc(
    [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)]
      .map((m) => m[1])
      .join(''),
  ).replace(/_x([0-9a-f]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

const colIndex = (ref: string): number => {
  let n = 0;
  for (const ch of ref.replace(/[^A-Z]/gi, '').toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

const colName = (i: number): string => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** Số trong ô: số nguyên lớn viết kiểu Việt Nam (8.490.000), số lẻ dùng dấu phẩy */
export function cellNumber(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  if (Number.isInteger(n)) return Math.abs(n) >= 1000 ? `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}` : String(n);
  return String(Number(n.toPrecision(12))).replace('.', ',');
}

function parseSheet(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  let nextRow = 0;
  for (const rm of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const r = Number(attr(rm[1], 'r'));
    const ri = Number.isFinite(r) && r > 0 ? r - 1 : nextRow;
    nextRow = ri + 1;
    if (ri > 5000) break;
    const row: string[] = [];
    let nextCol = 0;
    for (const cm of (rm[2] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(cm[1], 'r');
      const ci = ref ? colIndex(ref) : nextCol;
      nextCol = ci + 1;
      if (ci > 60) continue;
      const t = attr(cm[1], 't') || 'n';
      const body = cm[2] || '';
      const v = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
      let val = '';
      if (t === 's') val = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') val = textOf(/<(?:\w+:)?is\b[\s\S]*?<\/(?:\w+:)?is>/.exec(body)?.[0] || '');
      else if (t === 'b') val = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (t === 'str' || t === 'e' || t === 'd') val = unesc(v ?? '');
      else if (v != null) val = cellNumber(unesc(v));
      row[ci] = val;
    }
    rows[ri] = Array.from(row, (x) => x ?? '');
  }
  return Array.from(rows, (x) => x ?? []);
}

/** Đọc trang tính của file .xlsx. `prefer`: chọn trang có tên chứa chữ này (không dấu), nếu không lấy trang đầu */
export async function readXlsx(data: Uint8Array, prefer?: (folded: string) => boolean): Promise<string[][]> {
  const files = await unzip(data, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(n));
  const dec = new TextDecoder();
  const get = (n: string) => {
    for (const [k, v] of files) if (k.toLowerCase() === n.toLowerCase()) return dec.decode(v);
    return '';
  };
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<(?:\w+:)?Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1], 'Id');
    const tg = attr(m[1], 'Target');
    if (id && tg) target.set(id, tg.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const sheets = [...wb.matchAll(/<(?:\w+:)?sheet\b([^>]*)\/?>/g)].map((m) => ({ name: attr(m[1], 'name') || '', rid: attr(m[1], 'id') || '' }));
  const fold = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase();
  const pick = (prefer && sheets.find((s) => prefer(fold(s.name)))) || sheets[0];
  let path = pick ? target.get(pick.rid) : undefined;
  if (path && !path.startsWith('worksheets/') && path.includes('worksheets/')) path = path.slice(path.indexOf('worksheets/'));
  let sheetXml = path ? get(`xl/${path}`) : '';
  if (!sheetXml) {
    const first = [...files.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/i.test(k)).sort()[0];
    sheetXml = first ? dec.decode(files.get(first)!) : '';
  }
  if (!sheetXml) throw new FileReadError('Không tìm thấy trang tính trong file.');
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
  return parseSheet(sheetXml, shared);
}

// ---------------- CSV / dán từ bảng tính ----------------

/** Đọc CSV (dấu phẩy, chấm phẩy) hoặc dữ liệu tab chép từ Excel / Google Sheets */
export function parseDelimited(text: string, delim?: string): string[][] {
  const s = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!delim) {
    const first = s.split('\n').find((l) => l.trim()) || '';
    const count = (ch: string) => first.split(ch).length - 1;
    delim = count('\t') ? '\t' : count(';') > count(',') ? ';' : ',';
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Đọc file người dùng chọn: .xlsx, .csv, .txt */
export async function readTableFile(file: Blob & { name?: string }, prefer?: (folded: string) => boolean): Promise<string[][]> {
  if (file.size > 5 * 1024 * 1024) throw new FileReadError('File quá lớn (tối đa 5 MB).');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf[0] === 0x50 && buf[1] === 0x4b) return readXlsx(buf, prefer);
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)
    throw new FileReadError('File Excel đời cũ (.xls). Mở file bằng Excel, chọn Lưu thành › Excel Workbook (.xlsx) rồi nhập lại.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    // CSV lưu từ Excel Windows (bảng mã tiếng Việt)
    text = new TextDecoder('windows-1258').decode(buf);
  }
  if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) throw new FileReadError('Không đọc được file. Chọn file Excel (.xlsx) hoặc CSV.');
  return parseDelimited(text);
}

// ---------------- Ghi .xlsx ----------------

export interface XlsxSheet {
  name: string;
  rows: string[][];
  /** Độ rộng cột (số ký tự) */
  widths?: number[];
  /** Dòng đầu là tiêu đề: chữ đậm, nền xám, cố định khi cuộn */
  header?: boolean;
  /** Danh sách chọn cho một cột, ví dụ { col: 1, list: [...] } áp cho dòng 2–rows */
  lists?: { col: number; items: string[]; rows?: number }[];
  /** Dòng tiêu đề lớn (trang hướng dẫn) */
  titleRows?: number[];
  /** Các cột (chỉ số, từ 0) ghi thành số thật để Excel cộng được; giá trị không phải số vẫn ghi thành chữ */
  numberCols?: number[];
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><color rgb="FF1F4E79"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(sh: XlsxSheet): string {
  const widths = sh.widths || [];
  const ncol = Math.max(widths.length, ...sh.rows.map((r) => r.length), 1);
  const cols = Array.from({ length: ncol }, (_, i) => `<col min="${i + 1}" max="${i + 1}" width="${widths[i] || 14}" style="1" customWidth="1"/>`).join('');
  const titles = new Set(sh.titleRows || []);
  const rowsXml = sh.rows
    .map((r, ri) => {
      const style = sh.header && ri === 0 ? 2 : titles.has(ri) ? 3 : 1;
      // Ước lượng chiều cao dòng có chữ dài để mở ra đọc được ngay
      const lines = Math.max(1, ...r.map((v, ci) => String(v || '').split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length / Math.max(4, (widths[ci] || 14) - 1))), 0)));
      const ht = sh.header && ri === 0 ? 32 : titles.has(ri) ? 24 : Math.min(160, 15 * lines + 3);
      const cells = r
        .map((v, ci) => {
          const ref = `${colName(ci)}${ri + 1}`;
          if (v == null || v === '') return `<c r="${ref}" s="${style}"/>`;
          if (sh.numberCols?.includes(ci) && /^-?\d+(\.\d+)?$/.test(String(v))) return `<c r="${ref}" s="${style}"><v>${String(v)}</v></c>`;
          return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
        })
        .join('');
      return `<row r="${ri + 1}" ht="${ht}" customHeight="1">${cells}</row>`;
    })
    .join('');
  const pane = sh.header ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '';
  const lists = (sh.lists || [])
    .map((l) => {
      const c = colName(l.col);
      const f = `"${l.items.map((x) => x.replace(/"/g, '')).join(',')}"`;
      return `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="0" sqref="${c}2:${c}${l.rows || 201}"><formula1>${esc(f)}</formula1></dataValidation>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rowsXml}</sheetData>${lists ? `<dataValidations count="${sh.lists!.length}">${lists}</dataValidations>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>`;
}

/** Tạo file .xlsx từ các trang tính */
export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const enc = new TextEncoder();
  const n = sheets.length;
  const files: { name: string; data: Uint8Array }[] = [
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join('')}</Types>`,
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets
          .map((s, i) => `<sheet name="${esc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
          .join('')}</sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join('')}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
      ),
    },
    { name: 'xl/styles.xml', data: enc.encode(STYLES) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(s)) })),
  ];
  return zipStore(files);
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
