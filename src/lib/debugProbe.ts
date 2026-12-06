// Bảng đo để tìm lỗi nút dưới cùng bị lệch trên iPhone. Chỉ hiện khi mở app với ?debug=1
// (vd. https://…/?debug=1). Người dùng thường không thấy gì.
export function installDebugProbe(): void {
  if (typeof window === 'undefined' || !/[?&]debug=1\b/.test(location.search)) return;
  const box = document.createElement('pre');
  box.id = 'dbg-probe';
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText =
    'position:fixed;left:4px;top:4px;z-index:99999;margin:0;padding:4px 6px;max-width:92vw;' +
    'font:10px/1.35 monospace;color:#0f0;background:rgba(0,0,0,.78);border-radius:6px;pointer-events:none;white-space:pre-wrap;';
  document.body.appendChild(box);

  // Đo inset thật của trình duyệt (env) bằng một phần tử ẩn
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;' +
    'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px);';
  document.body.appendChild(probe);

  const r = (el: Element | null) => {
    if (!el) return '–';
    const b = el.getBoundingClientRect();
    return `${Math.round(b.top)}→${Math.round(b.bottom)}`;
  };
  const vv = window.visualViewport;
  const tick = () => {
    const cs = getComputedStyle(probe);
    const cash = [...document.querySelectorAll('button')].find((b) => /Lưu kiểm quỹ|Gửi/.test(b.textContent || ''));
    box.textContent = [
      `inner ${innerWidth}x${innerHeight}  screen ${screen.width}x${screen.height}`,
      `vv ${vv ? `h${Math.round(vv.height)} top${Math.round(vv.offsetTop)} off${Math.round(vv.pageTop)}` : 'n/a'}`,
      `scrollY ${Math.round(scrollY)}  docH ${document.documentElement.scrollHeight}`,
      `env top ${cs.paddingTop}  bottom ${cs.paddingBottom}`,
      `--safe-bottom ${getComputedStyle(document.documentElement).getPropertyValue('--safe-bottom').trim() || '–'}`,
      `.app ${r(document.querySelector('.app'))}  vp-full ${getComputedStyle(document.documentElement).getPropertyValue('--vp-full').trim() || '–'}`,
      `tabbar ${r(document.querySelector('.tabbar'))}`,
      `btn ${cash ? r(cash) : '–'}`,
      `html ${document.documentElement.className || '–'}`,
    ].join('\n');
  };
  tick();
  window.setInterval(tick, 500);
}
