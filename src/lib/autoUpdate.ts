// Tự lên bản mới: app mở từ Màn hình chính trên iPhone chạy mãi bản cũ nếu không tắt hẳn app.
// Mỗi lần quay lại app sau một lúc, hỏi máy chủ bản hiện tại; có bản mới thì tải lại app
// — chỉ khi đang ở màn hình đầu, không mở bảng hay ô đang gõ (để không mất việc đang làm),
// hoặc khi đã rời app lâu (30 phút).
// App để mở suốt (máy tính ở kho, máy treo màn hình) không có lúc "quay lại": 10 phút hỏi một lần,
// có bản mới thì đợi lúc không ai chạm vào máy 1 phút và đang ở màn hình đầu mới tải lại.
import { isTyping } from './viewportHeal';

const AWAY_MS = 60_000;
const LONG_AWAY_MS = 30 * 60_000;
const TICK_MS = 60_000;
const ASK_EVERY_MS = 10 * 60_000;
const IDLE_MS = 60_000;

/** Tệp mã chính của bản đang chạy, vd. "/assets/index-AbC123.js" */
export function buildOf(html: string): string | null {
  const m = html.match(/<script[^>]*\ssrc="(\/assets\/index-[^"]+\.js)"/);
  return m ? m[1] : null;
}

function runningBuild(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/index-"]');
  return s ? new URL(s.src, location.href).pathname : null;
}

async function serverBuild(): Promise<string | null> {
  const r = await fetch(`/?v=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
  return r.ok ? buildOf(await r.text()) : null;
}

/** Đang ở màn hình đầu của mục, không mở bảng chọn, hộp thoại hay ô đang gõ */
function safeToReload(): boolean {
  return !document.querySelector('.stack:not([style*="hidden"]) .screen.is-under, .sheet-backdrop, .alert-wrap, .action-wrap, .ualert-wrap') && !isTyping();
}

export function installAutoUpdate(): void {
  const mine = runningBuild();
  if (!mine) return;
  let hiddenAt = 0;
  let newer = false;
  let checking = false;
  let askedAt = Date.now();
  let touchedAt = Date.now();
  const look = async () => {
    askedAt = Date.now();
    const latest = await serverBuild();
    newer = !!latest && latest !== mine;
  };
  for (const ev of ['pointerdown', 'touchmove', 'wheel', 'keydown'])
    window.addEventListener(ev, () => (touchedAt = Date.now()), { passive: true, capture: true });
  window.setInterval(async () => {
    if (document.visibilityState !== 'visible' || checking) return;
    checking = true;
    try {
      if (!newer && Date.now() - askedAt >= ASK_EVERY_MS) await look();
      if (newer && Date.now() - touchedAt >= IDLE_MS && safeToReload()) location.reload();
    } catch {
      /* mất mạng: lần sau kiểm tra lại */
    } finally {
      checking = false;
    }
  }, TICK_MS);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    if ((away < AWAY_MS && !newer) || checking) return;
    checking = true;
    try {
      if (!newer) await look();
      if (newer && (away >= LONG_AWAY_MS || safeToReload())) location.reload();
    } catch {
      /* mất mạng: lần sau kiểm tra lại */
    } finally {
      checking = false;
    }
  });
}
