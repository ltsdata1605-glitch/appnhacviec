// Vẽ biểu tượng app và khay hệ thống (chạy một lần, ảnh đã cất trong build/): node scripts/make-icons.cjs
const { chromium } = require('playwright');
const path = require('path');
const out = path.join(__dirname, '..', 'build');
const PRINTER = 'M7 8.5V3.8h10v4.7M7 17H5.2A2.2 2.2 0 013 14.8v-4.1a2.2 2.2 0 012.2-2.2h13.6a2.2 2.2 0 012.2 2.2v4.1a2.2 2.2 0 01-2.2 2.2H17M7 13.6h10v6.6H7zM16.6 11.2h.4';
const app = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b36cf0"/><stop offset="1" stop-color="#7d3cc9"/></linearGradient>
<radialGradient id="h" cx="0.3" cy="0" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect x="64" y="64" width="896" height="896" rx="200" fill="url(#g)"/><rect x="64" y="64" width="896" height="896" rx="200" fill="url(#h)"/>
<g transform="translate(212 212) scale(25)" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${PRINTER}"/></g></svg>`;
const glyph = (color, sw) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${PRINTER}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const shot = async (svg, size, file) => {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await p.screenshot({ path: path.join(out, file), omitBackground: true });
  };
  await shot(app, 1024, 'icon.png');
  await shot(app.replace('<svg ', '<svg ').replace(/stroke-width="1.9"/, 'stroke-width="2.2"'), 32, 'tray.png');
  await shot(glyph('#000', 2), 16, 'trayTemplate.png');
  await shot(glyph('#000', 1.9), 32, 'trayTemplate@2x.png');
  await b.close();
})();
