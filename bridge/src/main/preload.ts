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
  print: (req: { html: string; deviceName: string; widthMm: number; pageHeightMm?: number; shiftMm?: number }) => ipcRenderer.invoke('print:slip', req),
  hide: () => ipcRenderer.invoke('window:hide'),
  onResume: on('system:resume'),
  onTestPrint: on('tray:test-print'),
  onSettingsChanged: on('settings:changed'),
  setBusy: (busy: boolean) => ipcRenderer.invoke('app:set-busy', busy),
  update: {
    getState: () => ipcRenderer.invoke('update:get-state'),
    check: () => ipcRenderer.invoke('update:check'),
    openDownloadPage: () => ipcRenderer.invoke('update:open-download-page'),
    onState: (listener: (state: unknown) => void) => {
      const handler = (_e: unknown, state: unknown) => listener(state);
      ipcRenderer.on('update:state', handler);
      return () => {
        ipcRenderer.removeListener('update:state', handler);
      };
    },
  },
});
