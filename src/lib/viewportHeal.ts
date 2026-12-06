// Lỗi của iPhone (iOS 26) khi app mở từ Màn hình chính: sau khi bàn phím đóng (nhất là rời app lúc đang gõ
// rồi quay lại), khung app không còn khớp màn hình: bị co lại (chỗ bàn phím cũ để trắng) hoặc dài quá
// (thanh nút phía dưới bị đẩy ra ngoài màn hình). iPhone không phải lúc nào cũng báo khi khung đổi cỡ.
// App mở từ Màn hình chính luôn chiếm trọn màn hình, nên chiều cao đúng chính là chiều cao màn hình theo
// chiều đang cầm máy. Đo trực tiếp khung (một phần tử cố định vô hình) — khi có sự kiện và đều đặn mỗi
// 1,5 giây — nếu lệch mà không có ô nào đang gõ: ép trình duyệt tính lại khung (ẩn rồi hiện lại khung app
// trong cùng một nhịp, không nháy); vẫn lệch thì đặt khung app đúng bằng chiều cao màn hình cho tới khi
// trình duyệt tự trả lại.
// Tham khảo: bugs.webkit.org/show_bug.cgi?id=301857, developer.apple.com/forums/thread/800125

const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);
/** Lệch dưới mức này thì bỏ qua (vd. thanh trạng thái cao gấp đôi khi đang gọi trên iPhone đời cũ) */
const TOLERANCE = 24;
const EVERY_MS = 1500;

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

/**
 * Chiều cao đúng của khung app: chiều cao màn hình theo chiều đang cầm máy.
 * Bề ngang không khớp màn hình (vd. iPad chia đôi màn hình) thì không biết chắc, trả null để không can thiệp.
 */
export function fullHeight(): number | null {
  const a = window.screen?.width || 0;
  const b = window.screen?.height || 0;
  if (!a || !b) return null;
  const short = Math.min(a, b);
  const long = Math.max(a, b);
  const w = window.innerWidth;
  if (Math.abs(w - short) <= 2) return long;
  if (Math.abs(w - long) <= 2) return short;
  return null;
}

let installed = false;

export function installViewportHeal(force = false): void {
  if (installed || typeof window === 'undefined') return;
  if (!force && !iosApp()) return;
  installed = true;
  const root = document.documentElement;
  // Phần tử cố định vô hình phủ đúng khung trình duyệt dành cho app: đo được khung thật kể cả khi đang chỉnh
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none;';
  document.body.appendChild(probe);
  const natural = () => probe.getBoundingClientRect().height;

  const off = (full: number) => Math.abs(full - natural()) > TOLERANCE;
  const unstick = () => {
    if (!root.classList.contains('vp-stuck')) return;
    root.classList.remove('vp-stuck');
    root.style.removeProperty('--vp-full');
  };
  const reflow = () => {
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
  };

  let lastReflow = 0;
  const heal = () => {
    if (document.visibilityState !== 'visible') return;
    // Đang gõ, hoặc màn kiểm quỹ đang tự co theo bàn phím: để trình duyệt tự lo
    if (isTyping() || root.classList.contains('kb-fit')) {
      unstick();
      return;
    }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    const full = fullHeight();
    if (full === null || !off(full)) {
      unstick();
      return;
    }
    if (root.classList.contains('vp-stuck') && root.style.getPropertyValue('--vp-full') === `${full}px`) return;
    const t = Date.now();
    if (t - lastReflow > 2000) {
      lastReflow = t;
      reflow();
      if (!off(full)) {
        unstick();
        return;
      }
    }
    root.style.setProperty('--vp-full', `${full}px`);
    root.classList.add('vp-stuck');
  };

  const later = (...ms: number[]) => ms.forEach((m) => window.setTimeout(heal, m));
  const onResize = () => later(0, 150);

  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => later(300, 900));
  document.addEventListener('focusin', () => later(0));
  document.addEventListener('focusout', () => later(150, 500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // Rời app khi đang gõ là lúc lỗi hay xảy ra: đóng bàn phím trước
      const el = document.activeElement;
      if (isTyping(el)) (el as HTMLElement).blur();
      return;
    }
    later(60, 300, 900);
  });
  window.addEventListener('pageshow', () => later(60, 300, 900));
  // iPhone không phải lúc nào cũng báo khi khung đổi cỡ: tự đo đều đặn (rất nhẹ, chỉ đọc kích thước)
  window.setInterval(heal, EVERY_MS);
  later(300);
}
