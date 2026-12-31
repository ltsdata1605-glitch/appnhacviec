/**
 * Gợi ý bình luận cho clip TikTok, Facebook trong điểm danh.
 *
 *  rollcalls/{id}.comments             quản lý bật gợi ý
 *  rollcallCommentJobs/{id}            một lượt viết: đang chờ, đang viết, xong hay lỗi (cả kho xem được)
 *  rollcallComments/{id}_{uid}.items   câu của một người cho từng việc (chỉ người đó và quản lý xem được)
 *
 * Mỗi link hỏi Claude một lần, xin dư vài câu; câu không đạt (commentCore.badReason) hoặc trùng thì xin thêm.
 * Không gửi tên nhân viên cho Claude, chỉ gửi số câu cần.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { logger } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { z } from 'zod';
import { COMMENT_SYSTEM, clipItems, clipLink, commentPrompt, itemWords, sameKey, socialOf, sourceText, srcOf, takeGood, wantsComments, type ClipInfo, type ClipItem, type CommentConfig } from './commentCore';
import { AiError, MODEL_FAST, aiErrorOf, recordUsage } from './lineBot/inbox';
import { REGION, fs } from './lineBot/store';

interface Job {
  id: string;
  storeCode: string;
  state: 'queued' | 'running' | 'done' | 'error';
  /** Lượt này: lưu lại điểm danh trong lúc đang viết thì có lượt mới, lượt cũ bỏ kết quả */
  run: number;
  fresh?: boolean;
  at: number;
  /** Số câu đã có, số câu còn thiếu */
  made?: number;
  missing?: number;
  /** Việc chưa có mô tả clip: câu chỉ nói chung chung */
  vague?: string[];
  error?: string | null;
}
interface PersonDoc {
  id: string;
  rollcallId: string;
  storeCode: string;
  uid: string;
  items: Record<string, string>;
  src: Record<string, string>;
  updatedAt: number;
}

const MAX_PEOPLE = 200;
/** Xin nhiều nhất chừng này câu một lần, để các câu còn khác nhau */
const PER_CALL = 45;
const MAX_ROUNDS = 6;
const PARALLEL = 4;
const Reply = z.object({ comments: z.array(z.string()) });

/** Lưu điểm danh: có bật gợi ý và link, mô tả hoặc người nhận vừa đổi thì xếp một lượt viết */
export async function queueComments(id: string, storeCode: string, a: CommentConfig, b: CommentConfig | null) {
  const want = wantsComments(a, b);
  if (!want) return;
  const ref = fs().doc(`rollcallCommentJobs/${id}`);
  await fs().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as Job | undefined;
    const busy = cur?.state === 'queued' || cur?.state === 'running';
    const job: Job = { id, storeCode, state: 'queued', run: (cur?.run || 0) + 1, fresh: want.fresh || (busy && !!cur?.fresh), at: Date.now(), error: null };
    tx.set(ref, job);
  });
}

export async function dropComments(id: string) {
  const snap = await fs().collection('rollcallComments').where('rollcallId', '==', id).get();
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = fs().batch();
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await fs().doc(`rollcallCommentJobs/${id}`).delete();
}

/** Dòng mô tả đăng kèm clip TikTok (công khai). Link rút gọn thì mở theo, chỉ trong tên miền TikTok. Không đọc được thì thôi */
export async function tiktokCaption(link: string): Promise<string> {
  try {
    let url = new URL(link);
    for (let i = 0; i < 3 && !/\/(video|photo)\/\d+/.test(url.pathname); i++) {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
      await res.body?.cancel();
      const to = res.headers.get('location');
      if (!to) break;
      url = new URL(to, url);
      if (socialOf(url.href) !== 'tiktok') return '';
    }
    const api = process.env.TIKTOK_OEMBED || 'https://www.tiktok.com/oembed';
    const res = await fetch(`${api}?url=${encodeURIComponent(url.origin + url.pathname)}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return '';
    const d = (await res.json()) as { title?: unknown };
    return typeof d.title === 'string' ? d.title.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
  } catch (e) {
    logger.info('[comments] không đọc được mô tả TikTok', { message: (e as Error).message });
    return '';
  }
}

async function ask(client: Anthropic, prompt: string, usage: { input: number; output: number }): Promise<string[]> {
  let res;
  try {
    res = await client.messages.parse({
      model: MODEL_FAST,
      max_tokens: 16000,
      system: COMMENT_SYSTEM,
      messages: [{ role: 'user', content: prompt }],
      output_config: { effort: 'medium', format: zodOutputFormat(Reply) },
    });
  } catch (e) {
    throw aiErrorOf(e);
  }
  usage.input += res.usage.input_tokens + (res.usage.cache_read_input_tokens || 0) + (res.usage.cache_creation_input_tokens || 0);
  usage.output += res.usage.output_tokens;
  if (res.stop_reason === 'refusal') throw new AiError('AI từ chối viết cho nội dung này');
  return res.parsed_output?.comments || [];
}

/** Viết đủ need câu cho một link; hết lượt mà chưa đủ thì trả số câu có được */
async function writeFor(client: Anthropic, info: ClipInfo, need: number, kept: string[], used: Set<string>, usage: { input: number; output: number }): Promise<string[]> {
  const source = sourceText(info);
  // Câu đang giữ của người khác cùng link cũng tính khi so trùng
  const pool = [...kept];
  const goal = kept.length + need;
  let idle = 0;
  for (let round = 0; round < MAX_ROUNDS && pool.length < goal && idle < 2; round++) {
    const n = Math.min(PER_CALL, Math.ceil((goal - pool.length) * 1.3) + 2);
    const list = await ask(client, commentPrompt(info, n, pool.slice(-60)), usage);
    const before = pool.length;
    const drop = takeGood(list, source, pool, used, goal);
    idle = pool.length === before ? idle + 1 : 0;
    if (Object.keys(drop).length) logger.info('[comments] bỏ câu không đạt', { asked: n, got: list.length, ...drop });
  }
  return pool.slice(kept.length);
}

/** Người cần điểm danh do index.ts tính (cùng một cách với nhắc việc) */
let audienceOf: (rc: Record<string, any>) => Promise<string[]> = async () => [];
export const useAudience = (fn: typeof audienceOf) => {
  audienceOf = fn;
};

export async function writeComments(id: string, rc: Record<string, any>, job: Job): Promise<Pick<Job, 'made' | 'missing' | 'vague' | 'error'> | null> {
  const storeCode = String(rc.storeCode);
  const items: ClipItem[] = clipItems(rc);
  const uids = (await audienceOf(rc)).sort().slice(0, MAX_PEOPLE);
  const [bot, sec, olds, progress] = await Promise.all([
    fs().doc(`lineBots/${storeCode}`).get(),
    fs().doc(`lineBotSecrets/${storeCode}`).get(),
    fs().collection('rollcallComments').where('rollcallId', '==', id).get(),
    fs().collection('rollcallProgress').where('rollcallId', '==', id).get(),
  ]);
  const old = new Map(olds.docs.map((d) => [d.get('uid') as string, d.data() as PersonDoc]));
  const ticked = new Map(progress.docs.map((d) => [d.get('uid') as string, (d.get('items') || {}) as Record<string, number>]));

  // Giữ câu cũ: việc đã tích (câu đã dùng rồi), hoặc link và mô tả không đổi mà không bấm viết lại
  const out = new Map<string, PersonDoc>(uids.map((uid) => [uid, { id: `${id}_${uid}`, rollcallId: id, storeCode, uid, items: {}, src: {}, updatedAt: Date.now() }]));
  const used = new Set<string>();
  for (const [uid, d] of out)
    for (const it of items) {
      const o = old.get(uid);
      const text = o?.items?.[it.id];
      if (!text || used.has(sameKey(text)) || !(ticked.get(uid)?.[it.id] || (!job.fresh && o?.src?.[it.id] === srcOf(it)))) continue;
      d.items[it.id] = text;
      d.src[it.id] = o!.src[it.id];
      used.add(sameKey(text));
    }
  // Câu cũ không giữ lại có thể đã có người đăng: không giao lại cho ai
  for (const o of old.values()) Object.values(o.items || {}).forEach((t) => used.add(sameKey(t)));

  const vague: string[] = [];
  const usage = { input: 0, output: 0 };
  let error: string | null = null;
  const todo = items.filter((it) => [...out.values()].some((d) => !d.items[it.id]));
  if (todo.length) {
    const apiKey = sec.get('aiKey') as string | undefined;
    if (!apiKey || bot.get('ai.enabled') === false) error = apiKey ? 'Kho đang tắt AI' : 'Kho chưa cài khoá AI (Claude)';
    else {
      const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120000 });
      const one = async (it: ClipItem) => {
        const link = clipLink(it)!;
        const info: ClipInfo = { text: itemWords(it), clip: (it.clip || '').trim().slice(0, 500), caption: socialOf(link) === 'tiktok' ? await tiktokCaption(link) : '' };
        if (!info.clip && !info.caption) vague.push(it.id);
        const lack = [...out.values()].filter((d) => !d.items[it.id]);
        const kept = [...out.values()].flatMap((d) => d.items[it.id] || []);
        const got = await writeFor(client, info, lack.length, kept, used, usage);
        got.forEach((text, i) => {
          lack[i].items[it.id] = text;
          lack[i].src[it.id] = srcOf(it);
        });
      };
      const queue = [...todo];
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          for (let it = queue.shift(); it && !error; it = queue.shift()) {
            try {
              await one(it);
            } catch (e) {
              if (!(e instanceof AiError)) logger.error('[comments] lỗi khi viết', { id, message: (e as Error).message });
              error = e instanceof AiError ? e.message : 'Máy chủ gặp lỗi khi viết bình luận';
            }
          }
        }),
      );
      if (usage.input || usage.output) await recordUsage(storeCode, MODEL_FAST, usage.input, usage.output).catch(() => undefined);
    }
  }

  // Trong lúc viết, điểm danh vừa được lưu lại hoặc xoá: để lượt mới làm
  const now = (await fs().doc(`rollcallCommentJobs/${id}`).get()).data() as Job | undefined;
  if (!now || now.run !== job.run) return null;
  const docs = [...out.values()];
  for (let i = 0; i < docs.length; i += 400) {
    const batch = fs().batch();
    docs.slice(i, i + 400).forEach((d) => batch.set(fs().doc(`rollcallComments/${d.id}`), d));
    await batch.commit();
  }
  // Người không còn trong nhóm được giao
  await Promise.all(olds.docs.filter((d) => !out.has(d.get('uid') as string)).map((d) => d.ref.delete()));
  const made = docs.reduce((n, d) => n + Object.keys(d.items).length, 0);
  return { made, missing: docs.length * items.length - made, vague, error };
}

export const writeRollcallComments = onDocumentWritten(
  { document: 'rollcallCommentJobs/{id}', ...REGION, memory: '512MiB', maxInstances: 10, timeoutSeconds: 540 },
  async (event) => {
    const after = event.data?.after;
    if (!after?.exists || after.get('state') !== 'queued') return;
    const id = event.params.id;
    // Nhận lượt: sự kiện có thể tới hai lần, chỉ một lần được làm
    const job = await fs().runTransaction(async (tx) => {
      const cur = (await tx.get(after.ref)).data() as Job | undefined;
      if (cur?.state !== 'queued') return null;
      tx.update(after.ref, { state: 'running', at: Date.now() });
      return cur;
    });
    if (!job) return;
    const rc = (await fs().doc(`rollcalls/${id}`).get()).data();
    if (!rc || !rc.comments || rc.closed) {
      await after.ref.delete();
      return;
    }
    let done: Awaited<ReturnType<typeof writeComments>>;
    try {
      done = await writeComments(id, rc, job);
    } catch (e) {
      logger.error('[comments] lỗi', { id, message: (e as Error).message });
      done = { error: 'Máy chủ gặp lỗi khi viết bình luận' };
    }
    if (!done) return;
    await fs().runTransaction(async (tx) => {
      const cur = (await tx.get(after.ref)).data() as Job | undefined;
      if (cur?.run !== job.run) return;
      tx.update(after.ref, { ...done, state: done!.error ? 'error' : 'done', fresh: false, at: Date.now() });
    });
  },
);
