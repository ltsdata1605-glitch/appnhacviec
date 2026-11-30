// Cầu nối an toàn giữa giao diện và tiến trình chính: chỉ mở đúng vài lệnh cần dùng.
import { contextBridge, ipcRenderer } from 'electron';

const on = (channel: string) => (listener: () => void) => {
  const handler = () => listener();
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
};

contextBridge.exposeInMainWorld('bridge', {
  info: () => ipcRenderer.invoke('app:info'),
  setOpenAtLogin: (on: boolean) => ipcRenderer.invoke('app:set-open-at-login', on),
  listPrinters: () => ipcRenderer.invoke('printers:list'),
  print: (req: { html: string; deviceName: string; widthMm: number }) => ipcRenderer.invoke('print:slip', req),
  openReleases: (url: string) => ipcRenderer.invoke('shell:open', url),
  hide: () => ipcRenderer.invoke('window:hide'),
  onResume: on('system:resume'),
  onTestPrint: on('tray:test-print'),
  onSettingsChanged: on('settings:changed'),
});
