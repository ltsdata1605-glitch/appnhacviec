// Lỗi của iPhone (iOS 26) khi app mở từ Màn hình chính: rời app lúc bàn phím đang mở rồi quay lại,
// khung app vẫn co lại bằng phần không có bàn phím, chỗ bàn phím cũ để trắng.
//
// Chiều cao đúng của khung app KHÔNG phải chiều cao màn hình: app đặt thanh trạng thái kiểu "default",
// nên iPhone đặt khung app bên dưới thanh trạng thái (ngắn hơn màn hình đúng bằng thanh trạng thái,
// vd. 956 − 62 trên iPhone Pro Max). Vì vậy chỉ dùng chiều cao chính trình duyệt đã đưa ra:
// - chiều cao khung lúc bình thường (đứng yên ít nhất 1 giây, không gõ phím), và
// - chiều cao khung ngay trước khi bàn phím mở.
// Chỉ can thiệp khi khung bị co cỡ một bàn phím (từ 150 điểm trở lên) mà không có ô nào đang gõ:
// ép trình duyệt tính lại khung; vẫn co thì kéo khung app ra đúng chiều cao đã đo, không bao giờ cao hơn.
// Tham khảo: bugs.webkit.org/show_bug.cgi?id=301857, developer.apple.com/forums/thread/800125

const NOT_TEXT = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);
/** Bàn phím iPhone cao trên 250 điểm; co ít hơn mức này (vd. thanh trạng thái) thì không phải lỗi bàn phím */
export const KEYBOARD_MIN = 150;
/** Chiều cao phải đứng yên chừng này mới được coi là chiều cao bình thường */
const STABLE_MS = 1000;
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
 * Chiều cao cần kéo khung app ra, hoặc null nếu không cần can thiệp.
 * normal: chiều cao bình thường đã đo; beforeKb: chiều cao ngay trước khi bàn phím mở (nếu có).
 */
export function healTarget(now: number, normal: number | undefined, beforeKb: number | undefined): number | null {
  const known = [normal, beforeKb].filter((v): v is number => typeof v === 'number' && v > 0);
  if (!known.length) return null;
  const target = Math.min(...known);
  return target - now >= KEYBOARD_MIN ? target : null;
}

let installed = false;

export function installViewportHeal(force = false): void {
  if (installed || typeof window === 'undefined') return;
  if (!force && !iosApp()) return;
  installed = true;
  const root = document.documentElement;
  // Phần tử cố định vô hình phủ đúng khung trình duyệt dành cho app: đo được khung thật kể cả khi đang kéo dài
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none;';
  document.body.appendChild(probe);
  const natural = () => Math.round(probe.getBoundingClientRect().height);
  const width = () => window.innerWidth;

  const normal = new Map<number, number>(); // bề ngang → chiều cao bình thường (lớn nhất đã đứng yên)
  const beforeKb = new Map<number, number>(); // bề ngang → chiều cao ngay trước khi bàn phím mở
  let seen = { w: 0, h: 0, since: 0 };

  const target = () => healTarget(natural(), normal.get(width()), beforeKb.get(width()));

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

  /** Ghi nhận chiều cao bình thường: chỉ khi không gõ và chiều cao đã đứng yên đủ lâu */
  const learn = () => {
    const w = width();
    const h = natural();
    const t = Date.now();
    if (isTyping() || seen.w !== w || seen.h !== h) {
      seen = { w, h, since: t };
      return;
    }
    if (t - seen.since >= STABLE_MS && h > (normal.get(w) || 0)) normal.set(w, h);
  };

  let lastReflow = 0;
  const heal = () => {
    if (document.visibilityState !== 'visible') return;
    // Đang gõ, hoặc màn kiểm quỹ đang tự co theo bàn phím: để trình duyệt tự lo
    if (isTyping() || root.classList.contains('kb-fit')) {
      seen = { w: 0, h: 0, since: 0 };
      unstick();
      return;
    }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    learn();
    const full = target();
    if (full === null) {
      unstick();
      return;
    }
    if (root.classList.contains('vp-stuck') && root.style.getPropertyValue('--vp-full') === `${full}px`) return;
    const t = Date.now();
    if (t - lastReflow > 2000) {
      lastReflow = t;
      reflow();
      if (target() === null) {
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
  document.addEventListener('focusin', (e) => {
    // Bắt đầu gõ: nhớ chiều cao khung lúc bàn phím chưa mở (bỏ qua nếu khung đang co sẵn)
    if (isTyping(e.target as Element) && !root.classList.contains('vp-stuck')) {
      const w = width();
      const h = natural();
      const n = normal.get(w);
      if (!n || n - h < KEYBOARD_MIN) beforeKb.set(w, h);
    }
    later(0);
  });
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
