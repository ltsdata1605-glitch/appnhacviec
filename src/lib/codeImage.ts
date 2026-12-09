// Tạo ảnh PNG cho mã QR và mã vạch Code 128. Thư viện tải khi dùng (không làm nặng lần mở app đầu).
import type { CodeKind } from './scanExport';

/** Giới hạn độ dài để ảnh còn đọc được bằng mắt và máy quét */
export const BAR_MAX = 80;
export const QR_MAX = 300;

export async function codePng(code: string, kind: CodeKind): Promise<string> {
  if (kind === 'qr') {
    if (code.length > QR_MAX) throw new Error(`Mã QR tối đa ${QR_MAX} ký tự`);
    const QR = (await import('qrcode')).default;
    return QR.toDataURL(code, { width: 640, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  }
  if (code.length > BAR_MAX) throw new Error(`Mã vạch tối đa ${BAR_MAX} ký tự`);
  const JsBarcode = (await import('jsbarcode')).default;
  const canvas = document.createElement('canvas');
  try {
    JsBarcode(canvas, code, { format: 'CODE128', width: 2.4, height: 150, displayValue: true, fontSize: 24, margin: 20, background: '#ffffff', lineColor: '#000000' });
  } catch {
    throw new Error('Mã vạch chỉ nhận chữ không dấu, số và ký hiệu thông thường');
  }
  return canvas.toDataURL('image/png');
}

/** Ảnh dạng data URL → File để lưu / chia sẻ */
export async function pngFile(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: 'image/png' });
}
