/** Chép chữ kiểu cũ, xong ngay trong lúc chạm: dùng khi chép rồi mở sang app khác liền (cửa sổ mất tiêu điểm thì cách mới bị chặn) */
export function copyNow(text: string): boolean {
  const back = document.activeElement as HTMLElement | null;
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  back?.focus?.({ preventScroll: true });
  return ok;
}

/** Chép chữ; trình duyệt cũ không có clipboard thì dùng ô ẩn */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyNow(text);
  }
}

/**
 * Đọc nội dung vừa chép (gọi ngay khi chạm nút). iPhone hiện bong bóng "Dán" của hệ thống, chạm vào mới đọc được.
 * Trả về các dạng chữ đọc được; `cancelled`: người dùng bấm ra ngoài; `blocked`: máy không cho đọc, phải tự dán vào ô.
 */
export async function readClip(): Promise<string[] | 'cancelled' | 'blocked'> {
  const cb = navigator.clipboard;
  if (!cb?.read && !cb?.readText) return 'blocked';
  const at = Date.now();
  const out: string[] = [];
  try {
    if (!cb.read) return [await cb.readText()];
    for (const it of await cb.read())
      // Nút "Sao chép liên kết" trên iPhone có khi chỉ chép dạng đường link (uri-list), không kèm chữ
      for (const type of ['text/plain', 'text/uri-list']) if (it.types.includes(type)) out.push(await (await it.getType(type)).text());
    return out;
  } catch {
    if (out.length) return out;
    // Bị từ chối tức thì là do máy chặn; người dùng bấm ra ngoài thì phải mất một lúc
    return Date.now() - at < 400 ? 'blocked' : 'cancelled';
  }
}
