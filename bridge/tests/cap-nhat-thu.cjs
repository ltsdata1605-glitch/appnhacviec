// Chạy app Cầu nối thật (Electron) với máy chủ cập nhật giả trên máy, chế độ chạy thử (không cài thật):
// kiểm tra tìm bản mới, tải, kiểm tra mã SHA-512, chờ máy in rảnh rồi mới cài, báo đã cập nhật khi mở lại.
// Linux cần màn hình ảo: xvfb-run -a node tests/cap-nhat-thu.cjs (sau npm run build)
const { _electron } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ELECTRON = require(path.join(ROOT, 'node_modules/electron'));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function serve(files) {
  const served = [];
  const server = http.createServer((req, res) => {
    const name = path.basename(new URL(req.url, 'http://x').pathname);
    served.push(name);
    const body = files[name];
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, { 'content-length': body.length }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, served, url: `http://127.0.0.1:${server.address().port}` };
}

const feedFor = (version, body, sha = crypto.createHash('sha512').update(body).digest('base64')) =>
  `version: ${version}\nfiles:\n  - url: Cau-noi-in-Windows.exe\n    sha512: ${sha}\n    size: ${body.length}\npath: Cau-noi-in-Windows.exe\nsha512: ${sha}\n`;

async function launch(dir, feed) {
  const app = await _electron.launch({
    executablePath: ELECTRON,
    args: [ROOT, '--no-sandbox'],
    env: { ...process.env, BRIDGE_TEST_DIR: dir, BRIDGE_UPDATE_FEED: feed, BRIDGE_UPDATE_DRY_RUN: '1' },
  });
  const w = await app.firstWindow();
  return { app, w };
}
const updState = (app) => app.evaluate(() => globalThis.__updater?.getState());
async function waitPhase(app, phases, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await updState(app);
    if (s && phases.includes(s.phase)) return s;
    await sleep(300);
  }
  return updState(app);
}

(async () => {
  const body = crypto.randomBytes(3 * 1024 * 1024);
  const version = require(path.join(ROOT, 'package.json')).version;
  const next = version.replace(/\d+$/, (n) => String(Number(n) + 1));

  console.log('Có bản mới, đang in thì chờ');
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-nhat-'));
    const srv = await serve({ 'latest.yml': Buffer.from(feedFor(next, body)), 'Cau-noi-in-Windows.exe': body });
    const { app, w } = await launch(dir, srv.url);
    await w.waitForSelector('#code', { timeout: 20000 });
    await w.evaluate(() => window.bridge.setBusy(true)); // đang in phiếu
    const s = await waitPhase(app, ['installing', 'failed'], 30000);
    check('Tìm thấy và tải bản mới', s?.version === next, `${s?.phase}`);
    check('Đang in phiếu: chưa cài', (await app.evaluate(() => globalThis.__updateInstalled)) === undefined);
    check('Tải tệp mô tả rồi tệp cài', srv.served.includes('latest.yml') && srv.served.includes('Cau-noi-in-Windows.exe'), srv.served.join(','));
    check('Giao diện báo đang cài', /Đang cài bản/.test(await w.textContent('body')));
    await w.evaluate(() => window.bridge.setBusy(false)); // in xong
    let installed;
    for (let i = 0; i < 20 && !installed; i++) {
      await sleep(500);
      installed = await app.evaluate(() => globalThis.__updateInstalled);
    }
    check('In xong thì cài bản mới', installed === next, String(installed));
    check('Ghi nhật ký cập nhật', fs.readFileSync(path.join(dir, 'userData/cap-nhat.log'), 'utf8').includes(`ready -> installing`));
    await app.close();
    srv.server.close();

    // Mở lại (như sau khi cài xong): báo đã cập nhật
    const settings = path.join(dir, 'userData/cap-nhat.json');
    fs.writeFileSync(settings, JSON.stringify({ lastRunVersion: '1.0.0' }));
    const srv2 = await serve({});
    const again = await launch(dir, srv2.url);
    await again.w.waitForSelector('#code', { timeout: 20000 });
    check('Mở lại sau khi cập nhật: báo đã tự cập nhật', await again.w.getByText(`Đã tự cập nhật từ bản 1.0.0 lên ${version}`).isVisible().catch(() => false));
    const s2 = await waitPhase(again.app, ['up-to-date', 'failed', 'downloading'], 15000);
    check('Không có tệp mô tả: coi như đã là bản mới nhất', s2?.phase === 'up-to-date', s2?.phase);
    await again.app.close();
    srv2.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('Tệp tải về bị sửa');
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-nhat-'));
    const bad = Buffer.from(body);
    bad[10] ^= 1;
    const srv = await serve({ 'latest.yml': Buffer.from(feedFor(next, body)), 'Cau-noi-in-Windows.exe': bad });
    const { app, w } = await launch(dir, srv.url);
    await w.waitForSelector('#code', { timeout: 20000 });
    const s = await waitPhase(app, ['failed', 'installing'], 30000);
    check('Không cài tệp không khớp mã kiểm tra', s?.phase === 'failed' && /không khớp mã kiểm tra/.test(s?.message || ''), s?.message);
    check('Không chạy bộ cài', (await app.evaluate(() => globalThis.__updateInstalled)) === undefined);
    check('Giao diện báo lỗi, có nút tải cài tay', await w.getByText('Tải về cài tay').isVisible().catch(() => false));
    await app.close();
    srv.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('Bản trên máy chủ cũ hơn');
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-nhat-'));
    const srv = await serve({ 'latest.yml': Buffer.from(feedFor('1.0.0', body)), 'Cau-noi-in-Windows.exe': body });
    const { app, w } = await launch(dir, srv.url);
    await w.waitForSelector('#code', { timeout: 20000 });
    const s = await waitPhase(app, ['up-to-date', 'downloading'], 20000);
    check('Không tải bản cũ hơn', s?.phase === 'up-to-date' && !srv.served.includes('Cau-noi-in-Windows.exe'));
    await app.close();
    srv.server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('DỪNG:', e);
  process.exit(2);
});
