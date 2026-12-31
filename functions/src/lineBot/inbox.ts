/**
 * Hộp triển khai: lưu tin → gom → Claude đọc → nháp trong app → quản lý duyệt.
 *
 *  lineInbox/{id}            từng tin đã lưu (chỉ máy chủ)
 *  lineInboxChats/{kho_chat} trạng thái gom của mỗi cuộc chat (chỉ máy chủ)
 *  lineDrafts/{id}           nháp triển khai (quản lý đọc; ghi qua hàm máy chủ)
 *  lineBotSecrets/{kho}.aiKey  khoá Claude của kho (chỉ máy chủ)
 *
 * Mô hình: Claude Haiku 5.5 cho mọi lượt (rẻ, nhanh). "Đọc kỹ lại" một nháp: Claude Sonnet 5.5.
 */
import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import {
  DigestSchema,
  SYSTEM_PROMPT,
  costVnd,
  draftsFrom,
  rawDraft,
  readyToRun,
  recentBlock,
  sourceLabel,
  todayLine,
  vnDay,
  checkFacts,
  dueOf,
  type Digest,
  type DraftDoc,
  type InboxItem,
  type InboxKind,
  type NewDraft,
} from './digest';
import { clip, endOfDay, newCode } from './core';
import { downloadContent } from './line';
import { REGION, fs, isManagerUser, managerOrAdminOf, notifyApp, type AppUser } from './store';

export const MODEL_FAST = 'claude-haiku-5-5';
export const MODEL_CAREFUL = 'claude-sonnet-5-5';
const MAX_ITEMS = 60;
const MAX_IMAGES = 20;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

const chatDocId = (storeCode: string, chatId: string) => `${storeCode}_${chatId}`;
/** Firestore không nhận giá trị undefined: bỏ các khoá rỗng trước khi ghi */
const clean = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

export interface InboxChat {
  storeCode: string;
  chatId: string;
  src: 'dm' | 'group';
  chatName: string;
  pending: boolean;
  count: number;
  firstAt: number;
  lastAt: number;
  flush?: boolean;
  byUid?: string | null;
}

// ───────────────────────── Lưu tin (gọi từ webhook) ─────────────────────────
export interface CaptureInput {
  storeCode: string;
  token: string;
  now: number;
  src: 'dm' | 'group';
  chatId: string;
  chatName: string;
  byKey: string;
  byName: string;
  byUid?: string | null;
  message: { type: string; id?: string; text?: string; fileName?: string; fileSize?: number; contentProvider?: { type?: string } };
}

function extOf(mime: string, fileName?: string | null): string {
  const fromName = fileName && /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1];
  if (fromName) return fromName.toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'jpg';
  return 'bin';
}

/** Lưu tệp vào Storage (thư mục thư viện của kho) và trả link tải có mã, giống link app tự tải lên */
async function saveFile(storeCode: string, name: string, data: Buffer, mime: string): Promise<{ path: string; url: string }> {
  const bucket = getStorage().bucket();
  const path = `library/${storeCode}/${name}`;
  const token = randomUUID();
  await bucket.file(path).save(data, { contentType: mime, resumable: false, metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
  return { path, url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}` };
}

/**
 * Lưu một tin vào hộp. Trả số tin đang chờ của cuộc chat trước tin này (0 = tin đầu của lượt) hoặc null nếu bỏ qua.
 * Chỉ lưu chữ, ảnh, tệp. Bỏ sticker, video, âm thanh, vị trí.
 */
export async function captureMessage(c: CaptureInput): Promise<number | null> {
  const t = c.message.type;
  if (t !== 'text' && t !== 'image' && t !== 'file') return null;
  const kind = t as InboxKind;
  const item: Omit<InboxItem, 'id'> = {
    storeCode: c.storeCode,
    src: c.src,
    chatId: c.chatId,
    chatName: c.chatName,
    byKey: c.byKey,
    byName: c.byName,
    byUid: c.byUid || null,
    kind,
    at: c.now,
    status: 'pending',
  };
  if (kind === 'text') {
    const text = String(c.message.text || '').trim();
    if (!text) return null;
    item.text = clip(text, 5000);
  } else {
    if (!c.message.id) return null;
    if (c.message.contentProvider?.type && c.message.contentProvider.type !== 'line') return null; // ảnh từ link ngoài: bỏ
    const got = await downloadContent(c.token, c.message.id);
    if (!got) return null;
    const name = `line_${c.now}_${c.message.id}.${extOf(got.mime, c.message.fileName)}`;
    const saved = await saveFile(c.storeCode, name, got.data, got.mime);
    Object.assign(item, { path: saved.path, url: saved.url, mime: got.mime, size: got.data.length, fileName: c.message.fileName ? clip(c.message.fileName, 120) : null });
  }
  const ref = fs().collection('lineInbox').doc();
  const chatRef = fs().doc(`lineInboxChats/${chatDocId(c.storeCode, c.chatId)}`);
  return fs().runTransaction(async (tx) => {
    const cur = (await tx.get(chatRef)).data() as InboxChat | undefined;
    const before = cur?.pending ? cur.count || 0 : 0;
    tx.set(ref, item);
    tx.set(
      chatRef,
      {
        storeCode: c.storeCode,
        chatId: c.chatId,
        src: c.src,
        chatName: c.chatName,
        pending: true,
        count: before + 1,
        firstAt: before ? cur!.firstAt : c.now,
        lastAt: c.now,
        byUid: c.byUid || cur?.byUid || null,
      },
      { merge: true },
    );
    return before;
  });
}

/** Cuộc chat đang có lượt chuyển tiếp chưa đọc (tin chữ ngắn lúc này cũng thuộc lượt, không đưa cho trợ lý). */
export async function batchOpen(storeCode: string, chatId: string): Promise<boolean> {
  const cur = (await fs().doc(`lineInboxChats/${chatDocId(storeCode, chatId)}`).get()).data() as InboxChat | undefined;
  return !!(cur?.pending && cur.count);
}

/** /xong: đọc ngay ở lượt hẹn giờ kế tiếp (trong vòng 1 phút). Trả số tin đang chờ. */
export async function requestFlush(storeCode: string, chatId: string): Promise<number> {
  const ref = fs().doc(`lineInboxChats/${chatDocId(storeCode, chatId)}`);
  return fs().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as InboxChat | undefined;
    if (!cur?.pending || !cur.count) return 0;
    tx.update(ref, { flush: true });
    return cur.count;
  });
}

export async function aiReady(storeCode: string): Promise<boolean> {
  const s = (await fs().doc(`lineBotSecrets/${storeCode}`).get()).data() as { aiKey?: string } | undefined;
  const b = (await fs().doc(`lineBots/${storeCode}`).get()).data() as { ai?: { enabled?: boolean } } | undefined;
  return !!s?.aiKey && b?.ai?.enabled !== false;
}

// ───────────────────────── Gọi Claude ─────────────────────────
type Block = Anthropic.ContentBlockParam;

async function readFile(path: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const f = getStorage().bucket().file(path);
    const [meta] = await f.getMetadata();
    if (Number(meta.size || 0) > maxBytes) return null;
    const [buf] = await f.download();
    return buf;
  } catch (e) {
    logger.warn('[inbox] không đọc được tệp', { path, message: (e as Error).message });
    return null;
  }
}

/** Nội dung gửi Claude: mỗi tin một nhãn [#n …], ảnh và PDF kèm ngay sau nhãn */
async function contentFor(items: InboxItem[], recent: { id: string; title: string }[], now: number, extra?: string): Promise<Block[]> {
  const blocks: Block[] = [{ type: 'text', text: [todayLine(now), '', recentBlock(recent), '', 'CÁC TIN CẦN ĐỌC:'].join('\n') }];
  let images = 0;
  let pdfs = 0;
  for (const [i, it] of items.entries()) {
    const label = sourceLabel(i + 1, it);
    if (it.kind === 'text') {
      blocks.push({ type: 'text', text: `${label}\n${it.text || ''}` });
      continue;
    }
    const mime = it.mime || '';
    if (it.kind === 'image' && IMAGE_TYPES.includes(mime) && images < MAX_IMAGES && it.path) {
      const buf = await readFile(it.path, MAX_IMAGE_BYTES);
      if (buf) {
        images++;
        blocks.push({ type: 'text', text: label });
        blocks.push({ type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg', data: buf.toString('base64') } });
        continue;
      }
    }
    if (mime === 'application/pdf' && pdfs < 3 && it.path) {
      const buf = await readFile(it.path, MAX_PDF_BYTES);
      if (buf) {
        pdfs++;
        blocks.push({ type: 'text', text: label });
        blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } });
        continue;
      }
    }
    blocks.push({ type: 'text', text: `${label}\n(tệp không đọc được tự động: ${it.fileName || mime || 'không rõ'})` });
  }
  if (extra) blocks.push({ type: 'text', text: extra });
  return blocks;
}

export class AiError extends Error {}

/** Lỗi khi gọi Claude → câu báo cho quản lý */
export function aiErrorOf(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiError('Khoá AI không hợp lệ hoặc đã bị thu hồi');
  if (e instanceof Anthropic.RateLimitError) return new AiError('AI đang quá tải hoặc hết hạn mức, thử lại sau');
  if (e instanceof Anthropic.BadRequestError) {
    const m = e.message || '';
    return new AiError(/credit|balance|billing/i.test(m) ? 'Tài khoản Claude hết tiền, nạp thêm ở console.anthropic.com' : `AI báo lỗi yêu cầu: ${clip(m, 160)}`);
  }
  if (e instanceof Anthropic.APIError) return new AiError(`AI lỗi ${e.status ?? ''}: ${clip(e.message, 160)}`);
  return new AiError(`Không gọi được AI: ${clip((e as Error).message, 160)}`);
}

async function askClaude(apiKey: string, model: string, content: Block[], effort: 'low' | 'medium' | 'high'): Promise<{ digest: Digest; input: number; output: number }> {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 170000 });
  let res;
  try {
    res = await client.messages.parse({
      model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
      output_config: { effort, format: zodOutputFormat(DigestSchema) },
    });
  } catch (e) {
    throw aiErrorOf(e);
  }
  if (res.stop_reason === 'refusal') throw new AiError('AI từ chối đọc nội dung này');
  if (res.stop_reason === 'max_tokens') throw new AiError('Nội dung quá dài, AI chưa đọc hết. Hãy chuyển tiếp ít tin hơn mỗi lượt.');
  if (!res.parsed_output) throw new AiError('AI trả kết quả sai định dạng');
  return { digest: res.parsed_output, input: res.usage.input_tokens + (res.usage.cache_read_input_tokens || 0) + (res.usage.cache_creation_input_tokens || 0), output: res.usage.output_tokens };
}

export async function recordUsage(storeCode: string, model: string, input: number, output: number) {
  const ref = fs().doc(`lineBots/${storeCode}`);
  const month = vnDay(Date.now()).slice(0, 7);
  const vnd = costVnd(model, input, output);
  await fs().runTransaction(async (tx) => {
    const cur = ((await tx.get(ref)).data() as { aiUsage?: { month?: string; vnd?: number; runs?: number } } | undefined)?.aiUsage;
    const same = cur?.month === month;
    tx.set(ref, { aiUsage: { month, vnd: (same ? cur?.vnd || 0 : 0) + vnd, runs: (same ? cur?.runs || 0 : 0) + 1 } }, { merge: true });
  });
}

async function recentDrafts(storeCode: string, now: number): Promise<{ id: string; title: string }[]> {
  const snap = await fs().collection('lineDrafts').where('storeCode', '==', storeCode).where('createdAt', '>=', now - 3 * 86400000).limit(100).get();
  return snap.docs
    .map((d) => ({ ...(d.data() as DraftDoc), id: d.id }))
    .filter((d) => d.status !== 'discarded')
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((d) => ({ id: d.id, title: d.title }));
}

async function managersOf(storeCode: string): Promise<string[]> {
  const snap = await fs().collection('users').where('storeCode', '==', storeCode).where('status', '==', 'active').get();
  return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<AppUser, 'uid'>) }) as AppUser).filter((u) => isManagerUser(u, storeCode)).map((u) => u.uid);
}

// ───────────────────────── Xử lý một cuộc chat ─────────────────────────
export async function processChat(chatKey: string, now = Date.now()): Promise<number> {
  const chatRef = fs().doc(`lineInboxChats/${chatKey}`);
  const chat = await fs().runTransaction(async (tx) => {
    const cur = (await tx.get(chatRef)).data() as InboxChat | undefined;
    if (!cur?.pending || !readyToRun(cur, now)) return null;
    tx.update(chatRef, { pending: false, count: 0, flush: false, runAt: now });
    return cur;
  });
  if (!chat) return 0;
  const { storeCode } = chat;
  const snap = await fs().collection('lineInbox').where('storeCode', '==', storeCode).where('chatId', '==', chat.chatId).where('status', '==', 'pending').limit(300).get();
  const all = snap.docs.map((d) => ({ ...(d.data() as InboxItem), id: d.id })).sort((a, b) => a.at - b.at);
  if (!all.length) return 0;
  const items = all.slice(0, MAX_ITEMS);
  if (all.length > MAX_ITEMS) {
    // Còn tin: để lượt sau đọc tiếp
    await chatRef.set({ pending: true, count: all.length - MAX_ITEMS, firstAt: now, lastAt: now - 2 * 60000, flush: true }, { merge: true });
  }
  const runId = fs().collection('lineInbox').doc().id;
  const batch1 = fs().batch();
  for (const it of items) batch1.update(fs().doc(`lineInbox/${it.id}`), { status: 'processing', runId });
  await batch1.commit();

  const secrets = (await fs().doc(`lineBotSecrets/${storeCode}`).get()).data() as { aiKey?: string } | undefined;
  const ai = await aiReady(storeCode);
  let drafts: NewDraft[] = [];
  let skipped = new Set<number>();
  let aiError: string | null = null;
  if (ai && secrets?.aiKey) {
    try {
      const recent = await recentDrafts(storeCode, now);
      const content = await contentFor(items, recent, now);
      const r = await askClaude(secrets.aiKey, MODEL_FAST, content, 'medium');
      await recordUsage(storeCode, MODEL_FAST, r.input, r.output).catch(() => {});
      const out = draftsFrom(r.digest, { storeCode, runId, model: MODEL_FAST, now, items, recent });
      drafts = out.drafts;
      skipped = out.skipped;
    } catch (e) {
      aiError = e instanceof AiError ? e.message : 'AI lỗi, đã giữ nguyên tin gốc';
      logger.error('[inbox] AI lỗi', { storeCode, message: (e as Error).message });
    }
  }
  if (!drafts.length && (aiError || !ai)) {
    // Không có AI hoặc AI lỗi: một nháp chứa nguyên tin gốc (tin nhóm "Tự thu" mà không có AI thì không tạo, tránh rác)
    if (chat.src === 'dm' || aiError) {
      const d = rawDraft(items.map((it, i) => ({ n: i + 1, it })), { storeCode, runId, model: 'none', now });
      d.aiError = aiError || 'Kho chưa cài khoá AI (Bot LINE › Cài đặt AI)';
      drafts = [d];
    }
  }
  const batch = fs().batch();
  const ids: string[] = [];
  for (const d of drafts) {
    const ref = fs().collection('lineDrafts').doc();
    ids.push(ref.id);
    batch.set(ref, clean({ ...d, id: ref.id }));
  }
  items.forEach((it, i) => {
    batch.update(fs().doc(`lineInbox/${it.id}`), { status: skipped.has(i + 1) ? 'skipped' : 'done', draftIds: ids });
  });
  await batch.commit();

  if (ids.length) {
    const who = chat.src === 'dm' && chat.byUid ? [chat.byUid] : await managersOf(storeCode);
    const first = drafts[0];
    await notifyApp(who, storeCode, {
      title: aiError ? '⚠️ Triển khai mới (AI chưa đọc được)' : `🤖 ${ids.length} triển khai mới chờ duyệt`,
      body: aiError ? `${aiError}. Mở app để soạn tay.` : `${clip(first.title, 80)}${ids.length > 1 ? ` và ${ids.length - 1} mục khác` : ''} · ${chat.src === 'group' ? `nhóm “${chat.chatName}”` : 'tin chuyển tiếp'}`,
      link: ids.length === 1 ? `linedraft:${ids[0]}` : 'lineinbox',
      level: 'high',
    });
  }
  logger.info('[inbox] đã đọc', { storeCode, chat: chat.chatId, items: items.length, drafts: ids.length, aiError });
  return ids.length;
}

/** Mỗi phút: đọc các cuộc chat đã đủ yên lặng (2 phút sau tin cuối), hoặc quản lý gõ /xong */
export const lineInboxTick = onSchedule(
  { schedule: 'every 1 minutes', timeZone: 'Asia/Ho_Chi_Minh', region: 'asia-southeast1', retryCount: 0, timeoutSeconds: 540, memory: '1GiB' },
  async () => {
    const now = Date.now();
    const snap = await fs().collection('lineInboxChats').where('pending', '==', true).limit(20).get();
    for (const d of snap.docs) {
      try {
        await processChat(d.id, now);
      } catch (e) {
        logger.error('[inbox] lỗi xử lý', { chat: d.id, error: (e as Error).message });
      }
    }
    // Dọn tin đã xử lý quá 30 ngày (ảnh vẫn giữ nếu nháp đã duyệt dùng làm tệp đính kèm)
    if (new Date(now).getUTCMinutes() === 7) {
      const old = await fs().collection('lineInbox').where('at', '<', now - 30 * 86400000).limit(300).get();
      const b = fs().batch();
      old.docs.forEach((x) => b.delete(x.ref));
      if (!old.empty) await b.commit();
    }
  },
);

// ───────────────────────── Hàm cho app ─────────────────────────
type Data = Record<string, unknown>;
const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const mgr = (req: { auth?: { uid: string; token: { email?: string } } }, data: Data) => managerOrAdminOf(req.auth?.uid, req.auth?.token.email, data.storeCode);

/** Cài / tắt / xoá khoá Claude của kho. Khoá được kiểm tra thật (đọc thông tin mô hình, miễn phí) trước khi lưu. */
export const lineAiSettings = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const botRef = fs().doc(`lineBots/${me.storeCode}`);
  const secRef = fs().doc(`lineBotSecrets/${me.storeCode}`);
  if (data.clear === true) {
    await secRef.set({ aiKey: FieldValue.delete() }, { merge: true });
    await botRef.set({ ai: { enabled: false, keyHint: null, updatedAt: Date.now(), updatedByName: me.name } }, { merge: true });
    return { ok: true };
  }
  const key = str(data.apiKey, 300);
  if (key) {
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new HttpsError('invalid-argument', 'Khoá Claude bắt đầu bằng sk-ant-… (lấy ở console.anthropic.com › API keys)');
    try {
      await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 20000 }).models.retrieve(MODEL_FAST);
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new HttpsError('invalid-argument', 'Khoá không hợp lệ hoặc đã bị thu hồi');
      throw new HttpsError('unavailable', 'Chưa kiểm tra được khoá, thử lại sau ít phút');
    }
    await secRef.set({ aiKey: key, aiUpdatedAt: Date.now() }, { merge: true });
    await botRef.set({ ai: { enabled: true, keyHint: `…${key.slice(-4)}`, updatedAt: Date.now(), updatedByName: me.name } }, { merge: true });
    return { ok: true };
  }
  if (typeof data.enabled === 'boolean') {
    await botRef.set({ ai: { enabled: data.enabled, updatedAt: Date.now() } }, { merge: true });
    return { ok: true };
  }
  throw new HttpsError('invalid-argument', 'Thiếu khoá');
});

async function loadDraft(id: string, storeCode: string) {
  const ref = fs().doc(`lineDrafts/${str(id, 40)}`);
  const snap = await ref.get();
  const d = snap.exists ? ({ ...(snap.data() as DraftDoc), id: snap.id } as DraftDoc) : null;
  if (!d || d.storeCode !== storeCode) throw new HttpsError('not-found', 'Không tìm thấy nháp');
  return { ref, d };
}

/** Đọc kỹ lại một nháp bằng Claude Sonnet 5.5 (giữ nguyên các tin gốc của nháp) */
export const lineDraftReread = onCall({ ...REGION, timeoutSeconds: 300, memory: '1GiB' }, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const { ref, d } = await loadDraft(str(data.id, 40), me.storeCode);
  if (d.status !== 'draft') throw new HttpsError('failed-precondition', 'Nháp đã được xử lý');
  const sec = (await fs().doc(`lineBotSecrets/${me.storeCode}`).get()).data() as { aiKey?: string } | undefined;
  if (!sec?.aiKey) throw new HttpsError('failed-precondition', 'Kho chưa cài khoá AI (Bot LINE › Cài đặt AI)');
  const now = Date.now();
  const items: InboxItem[] = d.sources.map((s) => ({
    id: `s${s.n}`,
    storeCode: d.storeCode,
    src: d.src,
    chatId: '',
    chatName: s.chatName,
    byKey: '',
    byName: s.byName,
    kind: s.kind,
    text: s.text,
    path: s.path,
    url: s.url,
    mime: s.mime,
    fileName: s.fileName,
    at: s.at,
    status: 'done',
  }));
  const content = await contentFor(items, [], now, 'LƯU Ý: các tin trên thuộc CÙNG MỘT triển khai. Đọc thật kỹ từng ảnh, từng con số. Trả đúng 1 mục trong items (trừ khi mọi tin đều không phải triển khai).');
  let r;
  try {
    r = await askClaude(sec.aiKey, MODEL_CAREFUL, content, 'high');
  } catch (e) {
    throw new HttpsError('unavailable', e instanceof AiError ? e.message : 'AI lỗi, thử lại sau');
  }
  await recordUsage(me.storeCode, MODEL_CAREFUL, r.input, r.output).catch(() => {});
  const it = r.digest.items[0];
  if (!it) throw new HttpsError('failed-precondition', 'AI cho rằng các tin này không phải triển khai');
  const sourceText = items.map((x) => [x.text || '', x.fileName || ''].join(' ')).join('\n');
  const imageText = r.digest.imageText.map((x) => x.text).join('\n');
  const patch: Partial<DraftDoc> = {
    kind: it.asTask ? 'task' : 'post',
    category: it.category,
    title: clip(it.title, 120) || d.title,
    summary: clip(it.summary, 3000),
    actions: it.actions.map((a) => clip(a, 300)).filter(Boolean).slice(0, 20),
    dueAt: dueOf(it.dueDate, it.dueTime, now),
    audience: it.audience,
    brand: it.brand ? clip(it.brand, 40) : null,
    imageText: clip(imageText, 4000),
    flags: checkFacts([it.title, it.summary, ...it.actions].join('\n'), sourceText, imageText),
    model: MODEL_CAREFUL,
    reread: true,
    aiError: null,
    updatedAt: now,
  };
  await ref.update(clean(patch) as Record<string, unknown>);
  return { ok: true, flags: patch.flags?.length || 0 };
});

/** Đổi trạng thái nháp: approved (kèm bài / việc đã tạo), discarded, draft (khôi phục); hoặc sửa nhanh tiêu đề / tóm tắt */
export const lineDraftSet = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const { ref, d } = await loadDraft(str(data.id, 40), me.storeCode);
  const now = Date.now();
  const action = str(data.action, 20);
  if (action === 'approve') {
    const type = data.type === 'task' ? 'task' : 'post';
    const refId = str(data.refId, 60);
    if (!refId) throw new HttpsError('invalid-argument', 'Thiếu bài / việc đã tạo');
    await ref.update({ status: 'approved', approved: { type, id: refId, byName: me.name, at: now }, updatedAt: now });
  } else if (action === 'discard') {
    if (d.status === 'approved') throw new HttpsError('failed-precondition', 'Nháp đã duyệt');
    await ref.update({ status: 'discarded', discardedByName: me.name, updatedAt: now });
  } else if (action === 'restore') {
    await ref.update({ status: 'draft', discardedByName: null, updatedAt: now });
  } else {
    throw new HttpsError('invalid-argument', 'Thao tác không hợp lệ');
  }
  return { ok: true };
});

/**
 * Mẫu thẻ "Xác nhận đã đọc" gửi được vào NHIỀU nhóm: app mở LINE với "/gui MÃ", quản lý chọn nhiều nhóm một lần.
 * Mỗi nhóm nhận lệnh thì bot trả thẻ riêng cho nhóm đó (miễn phí) và theo dõi ai đã xác nhận.
 */
export const lineDraftShare = onCall(REGION, async (req) => {
  const data = (req.data || {}) as Data;
  const me = await mgr(req, data);
  const { ref, d } = await loadDraft(str(data.id, 40), me.storeCode);
  const now = Date.now();
  const title = str(data.title, 120) || d.title;
  const body = str(data.body, 1500) || clip([d.summary, ...d.actions.map((a) => `• ${a}`)].filter(Boolean).join('\n'), 1500);
  const due = typeof data.deadline === 'number' ? Number(data.deadline) : d.dueAt;
  const deadline = due && due > now + 30 * 60000 && due < now + 7 * 86400000 ? due : endOfDay(now);
  let code = newCode(4);
  for (let i = 0; i < 5; i++) {
    const dup = await fs().collection('lineRequests').where('storeCode', '==', me.storeCode).where('code', '==', code).limit(1).get();
    if (dup.empty) break;
    code = newCode(i < 3 ? 4 : 6);
  }
  const reqRef = fs().collection('lineRequests').doc();
  await reqRef.set({
    id: reqRef.id,
    code,
    storeCode: me.storeCode,
    groupId: '',
    groupName: 'Nhiều nhóm',
    multi: true,
    draftId: d.id,
    mode: 'ack',
    title,
    body,
    deadline,
    durationMin: null,
    createdAt: now,
    createdByKey: `uid:${me.uid}`,
    createdByName: me.name,
    createdByUid: me.uid,
    targets: [],
    targetUids: [],
    openAudience: true,
    answers: {},
    status: 'draft',
    cardMessageIds: [],
    push: false,
    reminded: {},
    closedAt: null,
  });
  await ref.update({ shareCode: code, updatedAt: now });
  return { code, deadline };
});

