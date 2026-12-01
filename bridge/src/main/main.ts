// Nhắc việc – Cầu nối in: chạy nền trên laptop nối máy in nhiệt.
// Giao diện (renderer) giữ kết nối Firebase, nhận lệnh in và giải mã; tiến trình chính chỉ lo cửa sổ, khay hệ thống,
// tự mở cùng máy và in im lặng ra máy in đã chọn.
import { BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, net, powerMonitor, powerSaveBlocker, protocol, session } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SlipPrinter, type PrintRequest } from './printer';
import { Updater } from './updater';

const SCHEME = 'app';
const HOST = 'bridge';
const ORIGIN = `${SCHEME}://${HOST}`;
const HIDDEN_ARG = '--chay-nen';
/** Bài kiểm thử tự động: thư mục dữ liệu riêng, lệnh in ghi ra PDF thay vì máy in */
const TEST_DIR = process.env.BRIDGE_TEST_DIR;

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
if (TEST_DIR) app.setPath('userData', path.join(TEST_DIR, 'userData'));

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let awake: number | null = null;
/** Giao diện báo đang xử lý lệnh in: chưa cài bản mới lúc này */
let printing = false;
let updater: Updater | null = null;
const printer = new SlipPrinter(ORIGIN, TEST_DIR ? path.join(TEST_DIR, 'printed') : undefined);

interface Settings {
  openAtLogin: boolean;
  /** Cập nhật xong mở lại: cửa sổ đang ẩn trước khi cập nhật thì vẫn chạy nền */
  startHiddenOnce?: boolean;
}
const settingsFile = () => path.join(app.getPath('userData'), 'cai-dat.json');
function readSettings(): Settings {
  try {
    return { openAtLogin: true, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch {
    return { openAtLogin: true };
  }
}
function writeSettings(s: Settings) {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  } catch (e) {
    console.error('[Cầu nối in] Không lưu được cài đặt', e);
  }
}
const loginItemAvailable = () => app.isPackaged && !TEST_DIR && (process.platform === 'win32' || process.platform === 'darwin');
function applyLoginItem(on: boolean) {
  if (!loginItemAvailable()) return;
  try {
    app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] });
  } catch (e) {
    console.error('[Cầu nối in] Không đặt được tự mở cùng máy', e);
  }
}
function openedAtLogin(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true;
  try {
    return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true;
  } catch {
    return false;
  }
}

const distDir = () => path.join(app.getAppPath(), 'dist');

async function handleRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.host !== HOST) return new Response('Không tìm thấy', { status: 404 });
  const pathname = decodeURIComponent(url.pathname);
  if (pathname.startsWith('/__print/')) return printer.respond(pathname) ?? new Response('Không tìm thấy', { status: 404 });
  const root = path.join(distDir(), 'renderer');
  const file = path.normalize(path.join(root, pathname === '/' ? 'index.html' : pathname.slice(1)));
  if (!file.startsWith(root + path.sep)) return new Response('Không được phép', { status: 403 });
  try {
    return await net.fetch(pathToFileURL(file).toString());
  } catch {
    return new Response('Không tìm thấy', { status: 404 });
  }
}

function assertSender(e: IpcMainInvokeEvent) {
  if (!win || e.sender !== win.webContents || !(e.senderFrame?.url || '').startsWith(`${ORIGIN}/`)) throw new Error('Nguồn gọi không hợp lệ');
}

function registerIpc() {
  ipcMain.handle('app:info', (e) => {
    assertSender(e);
    return {
      version: app.getVersion(),
      platform: process.platform,
      deviceName: os.hostname().replace(/\.local$/, '').slice(0, 60),
      openAtLogin: readSettings().openAtLogin,
      loginItemAvailable: loginItemAvailable(),
      test: !!TEST_DIR,
    };
  });
  ipcMain.handle('app:set-open-at-login', (e, on: boolean) => {
    assertSender(e);
    const s = { ...readSettings(), openAtLogin: on === true };
    writeSettings(s);
    applyLoginItem(s.openAtLogin);
    buildTrayMenu();
    return s.openAtLogin;
  });
  ipcMain.handle('printers:list', async (e) => {
    assertSender(e);
    if (TEST_DIR) return [{ name: 'PDF (kiểm thử)', displayName: 'PDF (kiểm thử)' }];
    const list = await e.sender.getPrintersAsync();
    return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name }));
  });
  ipcMain.handle('print:slip', (e, req: PrintRequest) => {
    assertSender(e);
    return printer.print(req);
  });
  ipcMain.handle('window:hide', (e) => {
    assertSender(e);
    hideWindow();
  });
  ipcMain.handle('app:set-busy', (e, busy: boolean) => {
    assertSender(e);
    printing = busy === true;
  });
  ipcMain.handle('update:get-state', (e) => {
    assertSender(e);
    return updater?.getState() ?? null;
  });
  ipcMain.handle('update:check', (e) => {
    assertSender(e);
    return updater?.check() ?? null;
  });
  ipcMain.handle('update:open-download-page', (e) => {
    assertSender(e);
    return updater?.openDownloadPage();
  });
}

function showWindow() {
  if (process.platform === 'darwin') {
    void app.dock?.show();
    app.focus({ steal: true });
  }
  if (!win) return createWindow(false);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function hideWindow() {
  win?.hide();
  // Mac: ẩn khỏi Dock khi chạy nền, vẫn còn biểu tượng trên thanh menu
  if (process.platform === 'darwin') app.dock?.hide();
}

function createWindow(hidden: boolean) {
  win = new BrowserWindow({
    width: 460,
    height: 720,
    minWidth: 400,
    minHeight: 560,
    show: false,
    title: 'Nhắc việc – Cầu nối in',
    backgroundColor: '#f2f2f7',
    autoHideMenuBar: true,
    icon: path.join(distDir(), 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // Cửa sổ ẩn vẫn phải nhận lệnh in ngay
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => {
    if (!hidden) win?.show();
    else if (process.platform === 'darwin') app.dock?.hide();
  });
  // Đóng cửa sổ: chỉ ẩn, app vẫn nhận lệnh in. Thoát hẳn ở biểu tượng khay hệ thống.
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      hideWindow();
    }
  });
  win.on('closed', () => {
    win = null;
  });
  win.webContents.on('will-navigate', (e, target) => {
    if (!target.startsWith(`${ORIGIN}/`)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void win.loadURL(`${ORIGIN}/`);
}

function trayImage() {
  const file = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  const img = nativeImage.createFromPath(path.join(distDir(), 'renderer', file));
  if (process.platform === 'darwin') img.setTemplateImage(true);
  return img;
}

function buildTrayMenu() {
  if (!tray) return;
  const s = readSettings();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Mở Cầu nối in', click: showWindow },
      { label: 'In thử', click: () => win?.webContents.send('tray:test-print') },
      { type: 'separator' },
      {
        label: 'Tự mở khi bật máy',
        type: 'checkbox',
        checked: s.openAtLogin,
        enabled: loginItemAvailable(),
        click: (item) => {
          writeSettings({ ...s, openAtLogin: item.checked });
          applyLoginItem(item.checked);
          win?.webContents.send('settings:changed');
        },
      },
      { type: 'separator' },
      { label: 'Thoát (không nhận lệnh in nữa)', click: quit },
    ]),
  );
}

function createTray() {
  try {
    tray = new Tray(trayImage());
    tray.setToolTip('Nhắc việc – Cầu nối in: đang nhận lệnh in');
    tray.on('click', () => {
      if (process.platform !== 'darwin') showWindow();
    });
    buildTrayMenu();
  } catch (e) {
    console.error('[Cầu nối in] Không tạo được biểu tượng khay hệ thống', e);
  }
}

function quit() {
  quitting = true;
  app.quit();
}

function start() {
  protocol.handle(SCHEME, handleRequest);
  const printSession = session.fromPartition(SlipPrinter.PARTITION);
  printSession.protocol.handle(SCHEME, handleRequest);
  // Cửa sổ in không được ra mạng, không được xin quyền gì
  printSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  printSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));

  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null,
  );
  registerIpc();
  const s = readSettings();
  applyLoginItem(s.openAtLogin);
  const hiddenAfterUpdate = s.startHiddenOnce === true;
  if (hiddenAfterUpdate) writeSettings({ ...s, startHiddenOnce: false });
  updater = new Updater({
    notify: (state) => win?.webContents.send('update:state', state),
    isBusy: () => printing,
    beforeInstall: () => {
      writeSettings({ ...readSettings(), startHiddenOnce: !win?.isVisible() });
      quitting = true;
    },
  });
  (globalThis as { __updater?: Updater }).__updater = updater;
  // Không cho hệ điều hành cho app "ngủ" khi cửa sổ ẩn: lệnh in phải tới ngay
  if (!TEST_DIR) awake = powerSaveBlocker.start('prevent-app-suspension');
  createTray();
  createWindow(openedAtLogin() || hiddenAfterUpdate || process.argv.includes('--an'));
  void updater.start();
  powerMonitor.on('resume', () => win?.webContents.send('system:resume'));
  app.on('activate', showWindow);
}

app.on('before-quit', () => {
  quitting = true;
  if (awake !== null) powerSaveBlocker.stop(awake);
});
app.on('window-all-closed', () => {
  /* chạy nền: không thoát khi đóng cửa sổ */
});

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showWindow);
  void app.whenReady().then(start);
} else {
  app.quit();
}
