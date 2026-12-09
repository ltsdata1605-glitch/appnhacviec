// Liên hệ nhân viên: số điện thoại / Zalo và ngày sinh. Dùng để gọi, nhắn Zalo nhanh và để yêu cầu cập nhật khi thiếu.
import type { UserProfile } from './types';

/** Chỉ giữ chữ số; +84 / 84 đổi thành 0 đầu số Việt Nam */
export function cleanPhone(raw: string): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('84') && d.length >= 11) d = `0${d.slice(2)}`;
  return d.slice(0, 11);
}

/** Số di động / cố định Việt Nam: 0 + 9–10 số */
export const validPhone = (raw: string) => /^0\d{9,10}$/.test(cleanPhone(raw));

/** Ngày sinh dạng YYYY-MM-DD, từ 14 tuổi trở lên và sau năm 1930 */
export function validBirth(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return false;
  const years = (Date.now() - dt.getTime()) / (365.25 * 86400_000);
  return y >= 1930 && years >= 14;
}

/** "1990-05-21" → "21/05/1990" */
export const birthText = (iso?: string) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

export const telLink = (phone: string) => `tel:${cleanPhone(phone)}`;
export const zaloLink = (phone: string) => `https://zalo.me/${cleanPhone(phone)}`;

/** Thông tin còn thiếu của hồ sơ (để yêu cầu cập nhật) */
export function missingContact(p: Pick<UserProfile, 'phone' | 'birthDate'> | null | undefined): string[] {
  if (!p) return [];
  return [!validPhone(p.phone || '') && 'số điện thoại', !validBirth(p.birthDate || '') && 'ngày sinh'].filter(Boolean) as string[];
}
