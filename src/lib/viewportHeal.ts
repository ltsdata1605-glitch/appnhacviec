// Lỗi của iPhone (iOS 26) khi app mở từ Màn hình chính: rời app lúc bàn phím đang mở rồi quay lại,
// khung app bị co lại bằng phần không có bàn phím, chỗ bàn phím cũ để trắng.
// Cách khắc phục: nhớ chiều cao đầy đủ của màn hình; khi thấy khung bị co mà không có ô nào đang gõ
// thì ép trình duyệt tính lại khung (ẩn rồi hiện lại khung app trong cùng một nhịp, không nháy).
// Vẫn chưa hết thì kéo khung app ra đủ chiều cao đã nhớ cho tới khi trình duyệt tự trả lại.
// Tham khảo: bugs.webkit.org/show_bug.cgi?id=301857, developer.apple.com/forums/thread/800125

const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);

/** Ô đang gõ chữ (bàn phím đang mở hoặc sắp mở) */
export function isTyping(el: Element | null = document.activeElement): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !NOT_TEXT.has(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

function iosApp(): boolean {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
  return ios && !!standalone;
}

let installed = false;

export function installViewportHeal(force = false): void {
  if (installed || typeof window === 'undefined') return;
  if (!force && !iosApp()) return;
  installed = true;
  const root = document.documentElement;
  const tall = new Map<number, number>(); // bề ngang → chiều cao lớn nhất đã thấy khi không gõ phím

  const remember = () => {
    if (isTyping()) return;
    const w = window.innerWidth;
    if (window.innerHeight > (tall.get(w) || 0)) tall.set(w, window.innerHeight);
  };
  const shrunk = () => (tall.get(window.innerWidth) || 0) - window.innerHeight > 4;

  const unstick = () => {
    if (!root.classList.contains('vp-stuck')) return;
    root.classList.remove('vp-stuck');
    root.style.removeProperty('--vp-full');
  };

  let last = 0;
  const heal = () => {
    if (document.visibilityState !== 'visible' || isTyping()) return;
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (!shrunk()) {
      unstick();
      remember();
      return;
    }
    const t = Date.now();
    if (t - last < 250) return;
    last = t;
    const app = document.querySelector<HTMLElement>('.app');
    if (!app) return;
    // Giữ vị trí cuộn của các danh sách: ẩn khung app làm chúng về đầu
    const saved: [Element, number, number][] = [];
    app.querySelectorAll('*').forEach((el) => {
      if (el.scrollTop || el.scrollLeft) saved.push([el, el.scrollTop, el.scrollLeft]);
    });
    app.style.display = 'none';
    void app.offsetHeight;
    app.style.display = '';
    void app.offsetHeight;
    for (const [el, top, left] of saved) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
    if (shrunk()) {
      root.style.setProperty('--vp-full', `${tall.get(window.innerWidth)}px`);
      root.classList.add('vp-stuck');
    } else unstick();
  };

  const later = (...ms: number[]) => ms.forEach((m) => window.setTimeout(heal, m));

  remember();
  window.addEventListener('resize', () => {
    remember();
    if (!shrunk()) unstick();
    else if (!isTyping()) later(120);
  });
  // Bắt đầu gõ: bỏ phần kéo dài để bàn phím đẩy nội dung như thường
  document.addEventListener('focusin', () => {
    if (isTyping()) unstick();
  });
  document.addEventListener('focusout', () => later(150, 500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // Rời app khi đang gõ là lúc lỗi xảy ra: đóng bàn phím trước
      const el = document.activeElement;
      if (isTyping(el)) (el as HTMLElement).blur();
      return;
    }
    later(60, 300, 900);
  });
  window.addEventListener('pageshow', () => later(60, 300, 900));
}
