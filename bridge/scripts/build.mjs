// Đóng gói app Cầu nối: tiến trình chính + preload (CommonJS) và giao diện (một tệp JS cho trình duyệt).
// node scripts/build.mjs [--mode emulator]
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const repo = path.resolve(root, '..');
const mode = process.argv.includes('--mode') ? process.argv[process.argv.indexOf('--mode') + 1] : 'production';
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Bản phát hành gắn tag bridge-v<phiên bản>: tag phải khớp package.json
const ref = process.env.GITHUB_REF_NAME || '';
if (ref.startsWith('bridge-v') && ref !== `bridge-v${pkg.version}`) {
  console.error(`Tag ${ref} không khớp phiên bản ${pkg.version} trong bridge/package.json`);
  process.exit(1);
}

// Cấu hình Firebase công khai (giống app web): lấy từ .env.production hoặc .env.emulator của app Nhắc việc
const envFile = path.join(repo, mode === 'emulator' ? '.env.emulator' : '.env.production');
const env = Object.fromEntries(
  fs
    .readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const firebase = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};
if (!firebase.apiKey || !firebase.projectId) throw new Error(`Thiếu cấu hình Firebase trong ${envFile}`);

// Phông chữ của phiếu nhúng thẳng vào app (in được cả khi laptop chập chờn mạng)
const fontDir = path.join(repo, 'src/assets/slip-fonts');
const fonts = Object.fromEntries(
  fs
    .readdirSync(fontDir)
    .filter((f) => f.endsWith('.woff2'))
    .map((f) => [f, `data:font/woff2;base64,${fs.readFileSync(path.join(fontDir, f)).toString('base64')}`]),
);

const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'renderer'), { recursive: true });

const node = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['electron'], logLevel: 'warning' };
await build({ ...node, entryPoints: [path.join(root, 'src/main/main.ts')], outfile: path.join(dist, 'main.cjs') });
await build({ ...node, entryPoints: [path.join(root, 'src/main/preload.ts')], outfile: path.join(dist, 'preload.cjs') });
await build({
  bundle: true,
  platform: 'browser',
  target: 'chrome130',
  format: 'iife',
  minify: mode !== 'emulator',
  logLevel: 'warning',
  entryPoints: [path.join(root, 'src/renderer/app.ts')],
  outfile: path.join(dist, 'renderer/app.js'),
  define: {
    __FIREBASE__: JSON.stringify(firebase),
    __EMULATOR__: JSON.stringify(mode === 'emulator'),
    __SLIP_FONTS__: JSON.stringify(fonts),
  },
});
for (const f of ['index.html', 'styles.css']) fs.copyFileSync(path.join(root, 'src/renderer', f), path.join(dist, 'renderer', f));
for (const f of ['icon.png', 'tray.png', 'trayTemplate.png', 'trayTemplate@2x.png']) fs.copyFileSync(path.join(root, 'build', f), path.join(dist, 'renderer', f));
console.log(`Đã đóng gói Cầu nối in ${pkg.version} (${mode})`);
