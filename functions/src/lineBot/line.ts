/**
 * Gọi LINE Messaging API.
 * Miễn phí (không tính hạn mức tin): reply, hiện "đang soạn", đọc hạn mức, thông tin bot / nhóm / thành viên, cài webhook.
 * TÍNH hạn mức: chỉ pushGuarded() — chỉ được gọi sau khi core.pushDecision() cho phép.
 */
import { randomUUID } from 'node:crypto';
import { logger } from 'firebase-functions/v2';
import type { Quota } from './core';

const API = 'https://api.line.me/v2/bot';

export class LineError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(token: string, path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method || (init.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const raw = await res.text();
  let data: unknown = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { message: raw };
  }
  if (!res.ok) {
    const msg = (data as { message?: string })?.message || `LINE trả lỗi ${res.status}`;
    throw new LineError(res.status, msg);
  }
  return data as T;
}

/** Trả lời (miễn phí). Tối đa 5 tin. Trả mã các tin đã gửi (để nhận biết tin trích dẫn thẻ). */
export async function reply(token: string, replyToken: string, messages: unknown[]): Promise<string[]> {
  if (!replyToken || !messages.length) return [];
  try {
    const r = await call<{ sentMessages?: { id: string }[] }>(token, '/message/reply', { body: { replyToken, messages: messages.slice(0, 5) } });
    return (r.sentMessages || []).map((m) => m.id);
  } catch (e) {
    // Mã trả lời hết hạn hoặc đã dùng: bỏ qua, KHÔNG chuyển sang push (push tính hạn mức)
    logger.warn('[lineBot] reply lỗi', { message: (e as Error).message });
    return [];
  }
}

/** Trả lời, cho biết có gửi được không (mã trả lời hết hạn hoặc đã dùng thì false) */
export const replyOk = (token: string, replyToken: string, messages: unknown[]): Promise<boolean> =>
  call(token, '/message/reply', { body: { replyToken, messages: messages.slice(0, 5) } }).then(
    () => true,
    (e) => {
      logger.warn('[lineBot] reply lỗi', { message: (e as Error).message });
      return false;
    },
  );

/** Hiện "đang soạn…" trong chat riêng tới khi bot nhắn (miễn phí, tối đa 60 giây) */
export const showLoading = (token: string, userId: string, seconds = 60): Promise<unknown> =>
  call(token, '/chat/loading/start', { body: { chatId: userId, loadingSeconds: seconds } }).catch(() => undefined);

/** PUSH — TÍNH HẠN MỨC. Chỉ gọi sau pushDecision(). Có mã thử lại để LINE không gửi trùng. */
export async function pushGuarded(token: string, to: string, messages: unknown[]): Promise<void> {
  await call(token, '/message/push', { body: { to, messages: messages.slice(0, 5) }, headers: { 'X-Line-Retry-Key': randomUUID() } });
}

/** Hạn mức tháng và số tin đã dùng (miễn phí) */
export async function getQuota(token: string): Promise<Quota> {
  try {
    const [q, c] = await Promise.all([
      call<{ type?: string; value?: number }>(token, '/message/quota'),
      call<{ totalUsage?: number }>(token, '/message/quota/consumption'),
    ]);
    return {
      limit: q.type === 'limited' && typeof q.value === 'number' ? q.value : null,
      used: typeof c.totalUsage === 'number' ? c.totalUsage : null,
    };
  } catch (e) {
    logger.warn('[lineBot] không đọc được hạn mức', { message: (e as Error).message });
    return { limit: null, used: null };
  }
}

export interface BotInfo {
  userId: string;
  basicId: string;
  displayName: string;
  pictureUrl?: string;
}
export const botInfo = (token: string) => call<BotInfo>(token, '/info');

export async function groupName(token: string, groupId: string): Promise<string | null> {
  try {
    const r = await call<{ groupName?: string }>(token, `/group/${encodeURIComponent(groupId)}/summary`);
    return r.groupName || null;
  } catch {
    return null;
  }
}

export async function groupMemberCount(token: string, groupId: string): Promise<number | null> {
  try {
    const r = await call<{ count?: number }>(token, `/group/${encodeURIComponent(groupId)}/members/count`);
    return typeof r.count === 'number' ? r.count : null;
  } catch {
    return null;
  }
}

/** Tên hiển thị của một người (trong nhóm, phòng chat hoặc chat riêng) — miễn phí */
export async function displayName(token: string, userId: string, chat?: { type: 'group' | 'room' | 'user'; id: string }): Promise<string | null> {
  const path =
    chat?.type === 'group'
      ? `/group/${encodeURIComponent(chat.id)}/member/${encodeURIComponent(userId)}`
      : chat?.type === 'room'
        ? `/room/${encodeURIComponent(chat.id)}/member/${encodeURIComponent(userId)}`
        : `/profile/${encodeURIComponent(userId)}`;
  try {
    const r = await call<{ displayName?: string }>(token, path);
    return r.displayName || null;
  } catch {
    return null;
  }
}

/** Cài địa chỉ webhook cho kênh (miễn phí). Lỗi thì trả false để giao diện hướng dẫn dán tay. */
export async function setWebhook(token: string, endpoint: string): Promise<boolean> {
  try {
    await call(token, '/channel/webhook/endpoint', { method: 'PUT', body: { endpoint } });
    return true;
  } catch (e) {
    logger.warn('[lineBot] không cài được webhook', { message: (e as Error).message });
    return false;
  }
}

export async function testWebhook(token: string): Promise<{ success: boolean; detail?: string }> {
  try {
    const r = await call<{ success?: boolean; detail?: string; reason?: string }>(token, '/channel/webhook/test', { body: {} });
    return { success: !!r.success, detail: r.detail || r.reason };
  } catch (e) {
    return { success: false, detail: (e as Error).message };
  }
}

/** Tải nội dung ảnh / tệp người dùng gửi (miễn phí). LINE chỉ giữ nội dung một thời gian nên phải tải ngay khi nhận. */
export async function downloadContent(token: string, messageId: string, maxBytes = 20 * 1024 * 1024): Promise<{ data: Buffer; mime: string } | null> {
  if (!/^[0-9]{1,30}$/.test(messageId)) return null;
  try {
    const res = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      logger.warn('[lineBot] không tải được nội dung tin', { status: res.status });
      return null;
    }
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) return null;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > maxBytes) return null;
    return { data, mime: (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim() };
  } catch (e) {
    logger.warn('[lineBot] tải nội dung tin lỗi', { message: (e as Error).message });
    return null;
  }
}

/**
 * Tải nội dung ảnh người dùng gửi (miễn phí) để đọc chữ NGAY trong bộ nhớ; không lưu ở đâu cả.
 * Ảnh quá lớn (> 6 MB) thì bỏ qua.
 */
export async function messageContent(token: string, messageId: string, maxBytes = 6 * 1024 * 1024): Promise<Buffer | null> {
  if (!/^[0-9]{1,30}$/.test(messageId)) return null;
  try {
    const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > maxBytes ? null : buf;
  } catch (e) {
    logger.warn('[lineBot] tải ảnh lỗi', { message: (e as Error).message });
    return null;
  }
}
