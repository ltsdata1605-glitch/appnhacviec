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
