// Bài thư viện: ai phải đọc.
import type { Post, UserProfile } from './types';

export function visibleTo(p: Pick<Post, 'audience'>, me: UserProfile | null, manager: boolean): boolean {
  if (manager || !me) return true;
  const a = p.audience;
  if (a.type === 'all') return true;
  if (a.type === 'department') return true; // bài cũ gửi theo bộ phận: bộ phận nay chỉ là nhãn, ai cũng đọc
  if (a.type === 'brand') return a.value === me.brand;
  if (a.type === 'role') return a.value === me.role;
  return true;
}
