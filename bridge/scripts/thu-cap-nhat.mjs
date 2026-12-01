// Cập nhật thật trên Windows và Mac (chạy trên máy CI), cùng cách với app Tools:
// đóng gói bản cũ (phiên bản hiện tại) và bản mới (tăng số cuối), cài bản cũ vào thư mục tạm, chạy nó với máy chủ cập nhật
// giả trên máy, rồi chờ app tự tải, tự thay sang bản mới và tự mở lại. Chạy: npm run test:cap-nhat
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TIMEOUT_MS = Number(process.env.CHO_GIAY ?? 300) * 1000;
const isMac = process.platform === 'darwin';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const productName = pkg.build.productName;
const oldVersion = pkg.version;
const newVersion = oldVersion.replace(/\d+$/, (n) => String(Number(n) + 1));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'thu-cap-nhat-'));
const dirs = { old: path.join(root, 'cu'), new: path.join(root, 'moi'), app: path.join(root, 'app'), test: path.join(root, 'du-lieu') };
for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
const userData = path.join(dirs.test, 'userData');

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
const check = (name, ok, detail = '') => {
  if (!ok) failed = true;
  console.log(`${ok ? 'ĐẠT ' : 'LỖI '} ${name}${detail ? `: ${detail}` : ''}`);
};

const pack = (output, extra = []) => {
  const target = isMac ? ['--mac', 'zip', `--${process.arch}`] : ['--win', 'nsis', '--x64'];
  execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-builder', ...target, `-c.directories.output=${output}`, '--publish', 'never', ...extra], {
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: process.platform === 'win32',
  });
};

log(`Đóng gói bản cũ ${oldVersion} và bản mới ${newVersion}`);
pack(dirs.old);
pack(dirs.new, [`-c.extraMetadata.version=${newVersion}`]);
const feedFile = isMac ? 'latest-mac.yml' : 'latest.yml';
check('Bản mới có tệp mô tả cập nhật', fs.existsSync(path.join(dirs.new, feedFile)), feedFile);

// Máy chủ giả chỉ phục vụ tệp của bản mới
const served = [];
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(path.basename(new URL(req.url, 'http://x').pathname));
  served.push(name);
  const file = path.join(dirs.new, name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-length': fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const env = { ...process.env, BRIDGE_UPDATE_FEED: `http://127.0.0.1:${server.address().port}`, BRIDGE_TEST_DIR: dirs.test };

const macBundle = path.join(dirs.app, `${productName}.app`);
const winExe = path.join(dirs.app, `${productName}.exe`);
const winUninstaller = path.join(dirs.app, `Uninstall ${productName}.exe`);

const installOld = () => {
  if (isMac) {
    execFileSync('/usr/bin/ditto', ['-x', '-k', path.join(dirs.old, `Cau-noi-in-Mac-${process.arch}.zip`), dirs.app]);
    return path.join(macBundle, 'Contents', 'MacOS', productName);
  }
  // Tham số /D của NSIS phải đứng cuối và không có dấu ngoặc kép
  const r = spawnSync(`"${path.join(dirs.old, 'Cau-noi-in-Windows.exe')}" /S /D=${dirs.app}`, { shell: true, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Bộ cài bản cũ trả về mã ${r.status}`);
  return winExe;
};

const installedVersion = () => {
  if (isMac) return execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', path.join(macBundle, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
  const asar = require('@electron/asar');
  return JSON.parse(asar.extractFile(path.join(dirs.app, 'resources', 'app.asar'), 'package.json').toString('utf8')).version;
};

const stopApp = () => {
  if (isMac) spawnSync('/usr/bin/pkill', ['-9', '-f', path.basename(root)]);
  else {
    spawnSync('taskkill', ['/IM', `${productName}.exe`, '/F', '/T']);
    spawnSync('taskkill', ['/IM', 'Cau-noi-in-Windows.exe', '/F', '/T']);
  }
};

try {
  const exe = installOld();
  check('Đã cài bản cũ', installedVersion() === oldVersion, installedVersion());
  log('Mở bản cũ, chờ app tự cập nhật');
  const child = spawn(exe, [], { env, detached: true, stdio: 'ignore' });
  child.unref();

  const started = Date.now();
  let updated = false;
  while (!updated && Date.now() - started < TIMEOUT_MS) {
    await sleep(2000);
    try {
      updated = installedVersion() === newVersion;
    } catch {
      // Đúng lúc đang thay bản thì chưa đọc được
    }
  }
  check('Đã tự thay sang bản mới', updated, `sau ${Math.round((Date.now() - started) / 1000)} giây`);

  // Bản mới tự mở lại và ghi nhận phiên bản khi khởi động
  let reopened = false;
  const t0 = Date.now();
  while (updated && !reopened && Date.now() - t0 < 90_000) {
    await sleep(1000);
    if (isMac) {
      const f = path.join(userData, 'cap-nhat.json');
      reopened = fs.existsSync(f) && JSON.parse(fs.readFileSync(f, 'utf8')).lastRunVersion === newVersion;
    } else {
      // Dạng CSV không cắt tên tiến trình (dạng bảng cắt còn 25 ký tự)
      const list = spawnSync('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${productName}.exe`], { encoding: 'utf8' }).stdout || '';
      reopened = list.includes(`"${productName}.exe"`);
    }
  }
  check('Bản mới tự mở lại', reopened);
  check('Có tải tệp mô tả và tệp cài', served.includes(feedFile) && served.some((n) => /\.(zip|exe)$/.test(n)), served.join(', '));
  if (isMac && reopened) {
    const leftovers = () => fs.readdirSync(dirs.app).filter((n) => n !== `${productName}.app`);
    for (let i = 0; i < 30 && leftovers().length; i++) await sleep(1000);
    check('Đã dọn bản cũ và thư mục tạm', leftovers().length === 0, leftovers().join(', '));
    check('Chữ ký bản mới hợp lệ', spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', macBundle]).status === 0);
  }
} catch (e) {
  check('Chạy thử cập nhật', false, e instanceof Error ? e.message : String(e));
}

if (failed) {
  console.log('--- Nhật ký cập nhật của app');
  const f = path.join(userData, 'cap-nhat.log');
  console.log(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '(không có)');
  console.log('--- Máy chủ đã phục vụ:', served.join(', ') || '(không có)');
  console.log('--- Thư mục app:', fs.existsSync(dirs.app) ? fs.readdirSync(dirs.app).join(', ') : '(không còn)');
}
stopApp();
if (!isMac && fs.existsSync(winUninstaller)) spawnSync(`"${winUninstaller}" /S`, { shell: true });
server.closeAllConnections();
server.close();
await sleep(2000);
try {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
} catch {
  // Thư mục tạm
}
console.log(failed ? 'CÓ LỖI' : 'TẤT CẢ ĐẠT');
process.exit(failed ? 1 : 0);
