// In phiếu im lặng (không hộp thoại) ra máy in nhiệt khổ 80mm.
// Cách làm giống phần in tem cuộn của app Tools: dựng trang trong cửa sổ ẩn (phiên riêng, không ra mạng), chờ phông,
// đo chiều cao thật rồi đặt khổ giấy đúng chiều dài phiếu để máy cắt giấy ngay sau phiếu.
import { BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface PrintRequest {
  html: string;
  deviceName: string;
  widthMm: number;
  /**
   * Chiều dài trang. Driver Epson TM-T82 dùng khổ cuộn 80 × 297 mm: nếu trang ngắn hơn, Chromium đặt phiếu vào giữa
   * trang 297 mm và máy chỉ cắt phần trắng phía dưới, để lại khoảng trắng lớn phía trên. Đặt đúng 297 mm thì phiếu nằm
   * sát mép trên, phần trắng phía dưới máy tự cắt. 0: trang dài vừa phiếu.
   */
  pageHeightMm?: number;
  /** Dịch nội dung sang trái (âm) hoặc phải (dương) cho lề hai bên đều nhau trên giấy */
  shiftMm?: number;
}
export interface PrintResult {
  ok: boolean;
  error?: string;
  heightMm?: number;
}

const PX_PER_MM = 96 / 25.4;
/** Chừa thêm chút chiều cao để phần cuối phiếu không bị đẩy sang trang sau */
const SLACK_MM = 2;
const READY_MS = 8000;
const PRINT_MS = 45_000;
const DOC_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";

export class SlipPrinter {
  static PARTITION = 'cau-noi-in-ban-in';
  private docs = new Map<string, string>();
  private queue: Promise<unknown> = Promise.resolve();

  /** testDir: bài kiểm thử ghi bản in ra PDF thay vì máy in */
  constructor(
    private origin: string,
    private testDir?: string,
  ) {}

  respond(pathname: string): Response | null {
    const m = pathname.match(/^\/__print\/([0-9a-f-]+)\.html$/);
    if (!m) return null;
    const html = this.docs.get(m[1]);
    // Nạp một lần rồi xoá ngay: thông tin khách không nằm lại trong bộ nhớ app
    this.docs.delete(m[1]);
    if (html === undefined) return new Response(null, { status: 404 });
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DOC_CSP, 'cache-control': 'no-store' } });
  }

  /** Mỗi lần in một phiếu, phiếu sau chờ phiếu trước */
  print(req: PrintRequest): Promise<PrintResult> {
    const run = this.queue.then(() => this.printOne(req));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async printOne(req: PrintRequest): Promise<PrintResult> {
    const id = randomUUID();
    const win = new BrowserWindow({
      show: false,
      width: 600,
      height: 900,
      webPreferences: { partition: SlipPrinter.PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, backgroundThrottling: false },
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      this.docs.set(id, String(req.html));
      await win.loadURL(`${this.origin}/__print/${id}.html`);
      const shift = Math.max(-10, Math.min(10, Number(req.shiftMm) || 0));
      if (shift) {
        const rule = `.slip { margin-left: ${shift}mm !important; }`;
        await win.webContents.executeJavaScript(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(rule)}; document.head.appendChild(s); })()`);
      }
      const heightPx = (await win.webContents.executeJavaScript(
        `(async () => {
          await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, ${READY_MS}))]);
          const el = document.querySelector('.slip') || document.body;
          return el.getBoundingClientRect().height;
        })()`,
      )) as number;
      const fitMm = Math.ceil(heightPx / PX_PER_MM) + SLACK_MM;
      const heightMm = req.pageHeightMm && req.pageHeightMm > 0 ? Math.max(req.pageHeightMm, fitMm) : fitMm;
      const width = req.widthMm || 80;
      // Phải chèn vào chính tài liệu: quy tắc @page chèn bằng insertCSS không có tác dụng khi in
      const pageRule = `@page { size: ${width}mm ${heightMm}mm; margin: 0; }`;
      await win.webContents.executeJavaScript(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(pageRule)}; document.head.appendChild(s); })()`);

      if (this.testDir) {
        const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
        fs.mkdirSync(this.testDir, { recursive: true });
        fs.writeFileSync(path.join(this.testDir, `${Date.now()}-${id.slice(0, 8)}.pdf`), pdf);
        return { ok: true, heightMm };
      }

      if (!req.deviceName) return { ok: false, error: 'Chưa chọn máy in trên laptop' };
      const ok = await new Promise<PrintResult>((resolve) => {
        const t = setTimeout(() => resolve({ ok: false, error: 'Máy in không phản hồi' }), PRINT_MS);
        win.webContents.print(
          {
            silent: true,
            deviceName: req.deviceName,
            printBackground: true,
            copies: 1,
            margins: { marginType: 'none' },
            pageSize: { width: width * 1000, height: heightMm * 1000 },
          },
          (success, reason) => {
            clearTimeout(t);
            resolve(success ? { ok: true, heightMm } : { ok: false, error: printError(reason) });
          },
        );
      });
      return ok;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      this.docs.delete(id);
      if (!win.isDestroyed()) win.destroy();
    }
  }
}

function printError(reason: string): string {
  if (/cancel/i.test(reason)) return 'Lệnh in bị huỷ trên laptop';
  if (/invalid deviceName|no printer/i.test(reason)) return 'Không tìm thấy máy in đã chọn trên laptop';
  return `Máy in báo lỗi: ${reason || 'không rõ'}`;
}
