// Lấy mã PMH từ admintnb.com qua bot LINE (functions/src/lineBot/pmhWeb.ts, docs/BOT-LINE.md).
// Quản lý đọc cấu hình và hàng đợi trực tiếp; mọi thao tác ghi đi qua linePmhAdmin.
import { call } from './lineBotPmh';

export interface PmhWebItem {
  name: string;
  stock: number | null;
  expiry: string;
  ok: boolean;
  note: string;
}
export interface PmhWebDoc {
  storeCode: string;
  enabled?: boolean;
  liffId?: string;
  gapSec?: number;
  allowPg?: boolean;
  paused?: boolean;
  pauseReason?: string;
  device?: { id: string; name: string; at: number; state: string; hidden?: boolean; version?: string } | null;
  stock?: { name: string; items: PmhWebItem[] }[];
  stockAt?: number;
}
export interface PmhWebReq {
  id: string;
  storeCode: string;
  orderId: string;
  group: string;
  name: string;
  requesterUid?: string;
  requesterName: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'expired';
  createdAt: number;
  doneAt?: number;
  code?: string;
  reused?: boolean;
  error?: string;
}

/** Nghỉ giữa hai lần lấy mã, giây (khớp GAP_DEFAULT ở máy chủ) */
export const GAP_DEFAULT = 30;
export const GAPS = [30, 60, 90, 120, 180];
/** Máy im quá lâu là đang tắt (khớp OFFLINE_MS ở máy chủ) */
const OFFLINE_MS = 3 * 60000;

export type WebTone = 'green' | 'orange' | 'red' | 'gray';
/** Tình trạng chung: một câu cho quản lý */
export function webStatus(d: PmhWebDoc | null, now: number): { tone: WebTone; title: string; sub: string } {
  if (!d?.liffId || !d.device) return { tone: 'gray', title: 'Chưa cài xong', sub: !d?.liffId ? 'Cần nhập LIFF ID' : 'Cần ghép nối máy lấy mã' };
  if (!d.enabled) return { tone: 'gray', title: 'Đang tắt', sub: 'Nhân viên chưa mở được form' };
  if (d.paused) return { tone: 'red', title: 'Đang tạm dừng', sub: d.pauseReason || 'Bấm Chạy tiếp để lấy mã lại' };
  if (now - d.device.at > OFFLINE_MS) return { tone: 'red', title: 'Máy lấy mã đang tắt', sub: 'Mở trang admintnb.com/pmh trên máy đã ghép nối' };
  if (d.device.state === 'login') return { tone: 'red', title: 'Máy chưa đăng nhập admintnb.com', sub: 'Đăng nhập lại trên máy, bot tự chạy tiếp' };
  if (d.device.state === 'off') return { tone: 'orange', title: 'Đã tắt trên máy lấy mã', sub: 'Bấm Bật ở bảng nhỏ góc màn hình của máy' };
  if (d.device.state === 'loading') return { tone: 'orange', title: 'Trang PMH đang tải', sub: 'Yêu cầu sẽ được lấy khi trang tải xong' };
  if (d.device.state === 'busy') return { tone: 'orange', title: 'Có người đang dùng máy', sub: 'Bot chờ xong rồi mới lấy mã' };
  return { tone: 'green', title: 'Đang chạy', sub: `Mỗi lần một mã, cách nhau ${d.gapSec || GAP_DEFAULT} giây` };
}

const ORIGIN = 'https://nhac-viec-90eb7.web.app';
export const scriptUrl = `${ORIGIN}/scripts/pmh-lay-ma.user.js`;
export const endpointUrl = (sc: string) => `${ORIGIN}/pmh.html?s=${encodeURIComponent(sc)}`;

export const savePmhWeb = (sc: string, patch: Partial<Pick<PmhWebDoc, 'enabled' | 'liffId' | 'gapSec' | 'allowPg'>>) => call(sc, 'webSave', patch);
export const pairPmhWeb = (sc: string) => call<{ code: string; expiresAt: number }>(sc, 'webPair');
export const revokePmhWeb = (sc: string) => call(sc, 'webRevoke');
export const pausePmhWeb = (sc: string) => call(sc, 'webPause');
export const resumePmhWeb = (sc: string) => call(sc, 'webResume');
/** Đã gửi admin hoàn: bot không đưa các phiếu này ra nữa. back = đưa lại vào chưa sử dụng. */
export async function returnPmhWeb(sc: string, ids: string[], back = false): Promise<{ changed: number; skipped: number }> {
  const sum = { changed: 0, skipped: 0 };
  for (let i = 0; i < ids.length; i += 200) {
    const r = await call<{ changed: number; skipped: number }>(sc, 'webReturn', { ids: ids.slice(i, i + 200), back });
    sum.changed += r.changed;
    sum.skipped += r.skipped;
  }
  return sum;
}
export const cancelPmhWeb = (sc: string, id: string) => call(sc, 'webCancel', { id });
