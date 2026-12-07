// Pháo giấy khi làm bài test xuất sắc / đạt. Vẽ trên canvas phủ màn hình, tự gỡ khi xong.
// Người dùng bật "Giảm chuyển động" thì không bắn.

export const reducedMotion = (): boolean => {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

const COLORS = ['#FFCC00', '#FF9500', '#FF3B30', '#34C759', '#0A84FF', '#AF52DE', '#FF2D55', '#5AC8FA'];

export function confetti(opts: { count?: number; duration?: number } = {}): () => void {
  if (reducedMotion() || typeof document === 'undefined') return () => {};
  const count = opts.count ?? 160;
  const duration = opts.duration ?? 2800;
  const cv = document.createElement('canvas');
  cv.className = 'confetti-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = window.innerWidth;
  const H = window.innerHeight;
  cv.width = W * dpr;
  cv.height = H * dpr;
  Object.assign(cv.style, { position: 'fixed', inset: '0', width: `${W}px`, height: `${H}px`, pointerEvents: 'none', zIndex: '9999' });
  document.body.appendChild(cv);
  const g = cv.getContext('2d');
  if (!g) {
    cv.remove();
    return () => {};
  }
  g.scale(dpr, dpr);
  // Bắn từ hai góc dưới lên giữa màn hình
  const parts = Array.from({ length: count }, (_, i) => {
    const left = i % 2 === 0;
    const angle = (left ? -60 : -120) * (Math.PI / 180) + (Math.random() - 0.5) * 0.7;
    const speed = 9 + Math.random() * 9;
    return {
      x: left ? W * 0.05 : W * 0.95,
      y: H * 0.9,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.35,
      color: COLORS[i % COLORS.length],
      delay: Math.random() * 280,
    };
  });
  const start = performance.now();
  let raf = 0;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    cv.remove();
  };
  const frame = (now: number) => {
    const t = now - start;
    g.clearRect(0, 0, W, H);
    const fade = t > duration - 600 ? Math.max(0, (duration - t) / 600) : 1;
    for (const p of parts) {
      if (t < p.delay) continue;
      p.vy += 0.32;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      g.save();
      g.globalAlpha = fade;
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.color;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
      g.restore();
    }
    if (t < duration) raf = requestAnimationFrame(frame);
    else stop();
  };
  raf = requestAnimationFrame(frame);
  (window as unknown as { __nvConfetti?: number }).__nvConfetti = ((window as unknown as { __nvConfetti?: number }).__nvConfetti || 0) + 1;
  return stop;
}
