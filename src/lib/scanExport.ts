// Xuất Excel và tạo ảnh cho mã quét / mã tạo ra. Dùng chung thư viện xlsx của app (không cần mạng).
import { buildXlsx, XLSX_MIME, type XlsxSheet } from './xlsx';
import type { ScanList } from './scanStore';

export type CodeKind = 'qr' | 'bar';
export const KIND_NAME: Record<CodeKind, string> = { qr: 'QRcode', bar: 'Barcode' };

/** Tên file an toàn: bỏ dấu, ký tự đặc biệt */
export function safeFileBase(name: string, fallback = 'danh-sach') {
  const base = String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || fallback;
}

const today = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
};

/** Excel của một danh sách quét: 2 cột CODE và SỐ LƯỢNG */
export function scanListWorkbook(list: ScanList): { bytes: Uint8Array; fileName: string } {
  const sheet: XlsxSheet = {
    name: 'Danh sách',
    header: true,
    rows: [['CODE', 'SỐ LƯỢNG'], ...list.items.map((it) => [it.code, String(it.qty)])],
    widths: [42, 16],
    numberCols: [1],
  };
  return { bytes: buildXlsx([sheet]), fileName: `${safeFileBase(list.name)}-${today()}.xlsx` };
}

/** Excel của mã đã tạo: 3 cột Loại (Barcode/QRcode), Code, Số lượng */
export function generatedWorkbook(rows: { kind: CodeKind; code: string; qty: number }[], title: string): { bytes: Uint8Array; fileName: string } {
  const sheet: XlsxSheet = {
    name: 'Mã tạo',
    header: true,
    rows: [['Loại', 'Code', 'Số lượng'], ...rows.map((r) => [KIND_NAME[r.kind], r.code, String(r.qty)])],
    widths: [14, 42, 14],
    numberCols: [2],
  };
  return { bytes: buildXlsx([sheet]), fileName: `${safeFileBase(title, 'ma-tao')}-${today()}.xlsx` };
}

export const xlsxFile = (bytes: Uint8Array, name: string) => new File([bytes as BlobPart], name, { type: XLSX_MIME });
