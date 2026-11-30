// Phông chữ của phiếu in cho bản xem trước trên web (chỉ tải khi mở màn in phiếu).
import { slipFontCss, type SlipFontFile } from './slip';

const urls = import.meta.glob('../assets/slip-fonts/*.woff2', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export function ensureSlipFonts() {
  if (document.getElementById('slip-fonts')) return;
  const style = document.createElement('style');
  style.id = 'slip-fonts';
  style.textContent = slipFontCss((f: SlipFontFile) => urls[`../assets/slip-fonts/${f}`]);
  document.head.appendChild(style);
}
