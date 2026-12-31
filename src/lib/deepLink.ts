// Link mở thẳng một mục trong app (ví dụ điểm danh) để gửi vào nhóm Zalo: bấm là vào đúng chỗ.
// Dạng: https://<app>/?open=rollcall:<mã>. Link được giữ qua bước đăng nhập Google (chuyển trang).

const OPEN_KEY = 'nv-open';
const QUICK_KEY = 'nv-quick';

/** Link gửi cho mọi người */
export function appLink(link: string): string {
  return `${location.origin}/?open=${link}`;
}

/** Trang vừa mở có kèm ?open=…: ghi nhớ trong phiên này (đăng nhập Google chuyển trang vẫn không mất) */
export function capturePendingOpen() {
  try {
    const q = new URLSearchParams(location.search).get('open');
    if (q) sessionStorage.setItem(OPEN_KEY, q);
  } catch {
    /* bỏ qua */
  }
}

export function peekPendingOpen(): string | null {
  try {
    return new URLSearchParams(location.search).get('open') || sessionStorage.getItem(OPEN_KEY);
  } catch {
    return null;
  }
}

/** Lấy link cần mở (một lần) và xoá khỏi địa chỉ trang */
export function takePendingOpen(): string | null {
  const link = peekPendingOpen();
  try {
    sessionStorage.removeItem(OPEN_KEY);
    if (new URLSearchParams(location.search).get('open')) history.replaceState(null, '', location.pathname);
  } catch {
    /* bỏ qua */
  }
  return link;
}

const IN_APP: [RegExp, string][] = [
  [/Zalo/i, 'Zalo'],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, 'Facebook'],
  [/Messenger/i, 'Messenger'],
  [/Instagram/i, 'Instagram'],
  [/TikTok|musical_ly|BytedanceWebview/i, 'TikTok'],
  [/Line\//i, 'LINE'],
  [/MicroMessenger/i, 'WeChat'],
  [/GSA\//i, 'Google'],
];

/** Đang mở trong trình duyệt của Zalo, Facebook…: Google chặn đăng nhập ở các trình duyệt này */
export function inAppBrowser(ua = navigator.userAgent): string | null {
  return IN_APP.find(([re]) => re.test(ua))?.[1] ?? null;
}

/** Mở từ nút "Liên kết ngay" của Bot LINE (functions/src/lineBot/store.ts, linkPageUrl) */
export const LINE_LINK = 'linelink';
export const openedForLineLink = () => peekPendingOpen() === LINE_LINK;

/**
 * iPhone mở link điểm danh, link liên kết LINE bằng Safari: cho vào thẳng (không bắt cài app trước), để làm nhanh.
 * Trong Zalo / Facebook vẫn phải mở bằng Safari vì Google không cho đăng nhập trong các trình duyệt đó.
 */
export function quickOpen(): boolean {
  try {
    if (sessionStorage.getItem(QUICK_KEY) === '1') return true;
    const p = peekPendingOpen();
    if (p && (p.startsWith('rollcall:') || p === LINE_LINK) && !inAppBrowser()) {
      sessionStorage.setItem(QUICK_KEY, '1');
      return true;
    }
  } catch {
    /* bỏ qua */
  }
  return false;
}

/** Android: mở lại link này bằng Chrome (thoát trình duyệt của Zalo, Facebook) */
export function chromeIntent(href = location.href): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}
