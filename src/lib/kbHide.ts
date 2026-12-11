import { isTyping } from './viewportHeal';

/** Khi bàn phím iPhone bật lên (ô nhập chữ đang focus) thì ẩn tab bar và thanh chức năng dưới cùng, cho đỡ che ô nhập. */
export function installKeyboardHide(): void {
  let t = 0;
  const sync = () => {
    clearTimeout(t);
    // chờ một nhịp: chuyển từ ô này sang ô khác không làm thanh bật tắt liên tục
    t = window.setTimeout(() => document.documentElement.classList.toggle('kb-open', isTyping()), 60);
  };
  document.addEventListener('focusin', sync);
  document.addEventListener('focusout', sync);
}
