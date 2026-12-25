// Chỉ mở / hiện link an toàn. Dữ liệu (link điểm danh, tệp thư viện, ảnh) có thể bị ghi thẳng vào máy chủ, bỏ qua ô nhập
// của app: link "javascript:..." mà bấm vào sẽ chạy mã trong app thay người xem. Mọi link lấy từ dữ liệu phải đi qua đây.
const SAFE = /^(https?:|blob:)/i;

/** Link http(s) hoặc blob: thì giữ nguyên; còn lại (javascript:, data:, vbscript:…) đổi thành chuỗi rỗng */
export function safeUrl(url: unknown): string {
  const s = String(url ?? '').trim();
  return SAFE.test(s) ? s : '';
}

/** Mở link ở thẻ mới, chỉ khi link an toàn */
export function openSafe(url: unknown): void {
  const s = safeUrl(url);
  if (s) window.open(s, '_blank', 'noopener');
}

/**
 * Tách đường link khỏi đoạn chữ dán vào ("🧧 Máy giặt giảm 24%… https://s.vn/abc" → link + phần chữ còn lại).
 * Nhận cả link không có https:// ("youtu.be/abc") khi ô chỉ có link. null nếu không có link nào.
 */
export function splitLink(text: string): { url: string; rest: string } | null {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const valid = (u: string) => {
    try {
      return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(new URL(u).hostname);
    } catch {
      return false;
    }
  };
  for (const m of t.matchAll(/https?:\/\/\S+/gi)) {
    const url = m[0].replace(/[.,;!?)\]}"'”’]+$/, (tail) => (tail.startsWith(')') && m[0].includes('(') ? ')' : ''));
    if (!valid(url)) continue;
    const rest = (t.slice(0, m.index) + ' ' + t.slice(m.index! + m[0].length)).replace(/https?:\/\/(\S*)/gi, (u, tail) => (valid(u) ? ' ' : tail)).replace(/\s+/g, ' ').trim();
    return { url, rest };
  }
  const bare = t.replace(/^https?:\/\//i, '');
  return /^[^\s/:@]+\.[a-z]{2,}(?:[/?#:]\S*)?$/i.test(bare) && valid(`https://${bare}`) ? { url: `https://${bare}`, rest: '' } : null;
}
