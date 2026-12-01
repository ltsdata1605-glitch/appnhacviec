// Kiểm thử đọc tệp mô tả bản mới và chọn tệp cài (không cần Electron): npm test
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = buildSync({ entryPoints: [path.join(here, '../src/main/updateFeed.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url));
const { parseUpdateFeed, isNewerVersion, pickAsset } = mod.exports;

let pass = 0;
let fail = 0;
const t = (name, fn) => {
  try {
    if (fn() === false) throw new Error('sai');
    pass++;
    console.log('  ✓', name);
  } catch (e) {
    fail++;
    console.log('  ✗', name, '—', e.message);
  }
};
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

const win = `version: 1.2.0
files:
  - url: Cau-noi-in-Windows.exe
    sha512: abc==
    size: 123
path: Cau-noi-in-Windows.exe
sha512: abc==
releaseDate: '2026-12-01T00:00:00.000Z'
`;
const mac = `version: 1.2.0
files:
  - url: Cau-noi-in-Mac-arm64.zip
    sha512: aaa==
    size: 10
  - url: Cau-noi-in-Mac-x64.zip
    sha512: bbb==
    size: 20
path: Cau-noi-in-Mac-arm64.zip
`;
t('Đọc latest.yml của Windows', () => {
  const f = parseUpdateFeed(win);
  return f.version === '1.2.0' && f.files.length === 1 && f.files[0].size === 123;
});
t('Chọn bộ cài .exe cho Windows', () => pickAsset(parseUpdateFeed(win), 'win32', 'x64')?.url === 'Cau-noi-in-Windows.exe');
t('Chọn đúng bản zip theo chip Mac', () => {
  const f = parseUpdateFeed(mac);
  return pickAsset(f, 'darwin', 'arm64')?.url === 'Cau-noi-in-Mac-arm64.zip' && pickAsset(f, 'darwin', 'x64')?.url === 'Cau-noi-in-Mac-x64.zip';
});
t('Không có tệp cài cho hệ điều hành khác', () => pickAsset(parseUpdateFeed(win), 'linux', 'x64') === null);
t('Từ chối tên tệp có đường dẫn', () => throws(() => parseUpdateFeed(win.replace('url: Cau-noi-in-Windows.exe', 'url: ../evil.exe'))));
t('Từ chối số phiên bản lạ', () => throws(() => parseUpdateFeed(win.replace('version: 1.2.0', 'version: abc'))));
t('So phiên bản: 1.1.0 > 1.0.9', () => isNewerVersion('1.1.0', '1.0.9') && !isNewerVersion('1.0.9', '1.1.0'));
t('So phiên bản: bản chính thức mới hơn bản thử', () => isNewerVersion('1.1.0', '1.1.0-beta.2') && !isNewerVersion('1.1.0', '1.1.0'));
console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
