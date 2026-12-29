// Gọi điện / nhắn Zalo nhanh một nhân viên: dùng trong các menu thao tác ở báo cáo, hồ sơ.
import { telLink, validPhone, zaloLink } from '../../lib/contact';
import type { SwipeAction } from '../../ui/controls';
import type { UserProfile } from '../../lib/types';

export type ContactItem = { label: string; value: string; icon: 'phone' | 'message' };

/** Các lựa chọn Gọi / Nhắn Zalo cho những người có số điện thoại; người chưa có SĐT thì không hiện */
export function contactItems(uids: string[], byUid: (uid?: string | null) => UserProfile | undefined): ContactItem[] {
  return [...new Set(uids.filter(Boolean))].flatMap((uid) => {
    const p = byUid(uid);
    if (!p || !validPhone(p.phone || '')) return [];
    return [
      { label: `Gọi ${p.fullName}`, value: `call:${uid}`, icon: 'phone' as const },
      { label: `Nhắn Zalo ${p.fullName}`, value: `zalo:${uid}`, icon: 'message' as const },
    ];
  });
}

/** Nút vuốt Gọi / Zalo trên thẻ của một người; chưa có số điện thoại hoặc là chính mình thì không có nút */
export function contactSwipe(p: UserProfile | undefined | null, meUid?: string): SwipeAction[] {
  if (!p || p.uid === meUid || !validPhone(p.phone || '')) return [];
  return [
    { label: 'Gọi', icon: 'phone', color: 'green', onClick: () => void runContact(`call:${p.uid}`, () => p) },
    { label: 'Zalo', icon: 'message', color: 'blue', onClick: () => void runContact(`zalo:${p.uid}`, () => p) },
  ];
}

/** Thực hiện lựa chọn Gọi / Nhắn Zalo. Trả về false nếu không phải lựa chọn liên hệ. */
export function runContact(value: string | null | undefined, byUid: (uid?: string | null) => UserProfile | undefined): boolean {
  if (!value) return false;
  const [kind, uid] = value.split(':');
  if (kind !== 'call' && kind !== 'zalo') return false;
  const p = byUid(uid);
  if (!p || !validPhone(p.phone || '')) return true;
  if (kind === 'call') window.location.href = telLink(p.phone!);
  else window.open(zaloLink(p.phone!), '_blank', 'noopener');
  return true;
}
