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
