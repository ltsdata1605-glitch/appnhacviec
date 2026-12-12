/**
 * Đọc chữ trong ảnh báo cáo bán hàng — chạy NGAY TRONG máy chủ của app (tesseract, dữ liệu tiếng Việt đóng gói sẵn).
 * Không gửi ảnh cho dịch vụ nào khác, không ghi ảnh xuống đĩa hay cơ sở dữ liệu: ảnh chỉ nằm trong bộ nhớ lúc đọc.
 */
import { dirname, join } from 'node:path';
import { logger } from 'firebase-functions/v2';

type Worker = { recognize: (img: Buffer) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> };
let worker: Promise<Worker> | null = null;
let busy: Promise<unknown> = Promise.resolve();

function getWorker(): Promise<Worker> {
  if (!worker) {
    worker = (async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createWorker } = require('tesseract.js') as { createWorker: (lang: string, oem: number, opts: Record<string, unknown>) => Promise<Worker> };
      const langPath = join(dirname(require.resolve('@tesseract.js-data/vie/package.json')), '4.0.0_best_int');
      return createWorker('vie', 1, { langPath, cachePath: '/tmp/tess', gzip: true });
    })().catch((e) => {
      worker = null;
      throw e;
    });
  }
  return worker;
}

/** Chữ trong ảnh, hoặc '' nếu không đọc được / quá thời gian. Mỗi máy đọc lần lượt từng ảnh. */
export async function readImageText(img: Buffer, timeoutMs = 25000): Promise<string> {
  const run = busy.then(async () => {
    const w = await getWorker();
    const r = await w.recognize(img);
    return String(r.data?.text || '');
  });
  busy = run.catch(() => undefined);
  try {
    return await Promise.race([run, new Promise<string>((res) => setTimeout(() => res(''), timeoutMs))]);
  } catch (e) {
    logger.warn('[lineBot] đọc ảnh lỗi', { message: (e as Error).message });
    return '';
  }
}
