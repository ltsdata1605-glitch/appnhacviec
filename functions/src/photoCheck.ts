/**
 * Tự kiểm tra ảnh điểm danh (người tạo bật / tắt từng mục ở mục "Tự kiểm tra ảnh"):
 *  - Đúng ngày mua: ngày mua trong ảnh phải là ngày gửi ảnh (chặn hình cũ)
 *  - Không trùng ảnh: so với mọi ảnh cả kho đã gửi cho các điểm danh có bật mục này trong 45 ngày
 *  - Đúng tên người gửi: trong ảnh có họ tên giống tên đăng ký trên app
 *
 * Đọc chữ bằng tesseract ngay trong máy chủ (không gửi ảnh đi đâu). Đọc không ra mà kho đã cài khoá AI thì nhờ Claude chép lại chữ.
 * Kết quả ghi vào rollcallProgress/{pid}.checks.{ảnh}; luật Firestore không cho người điểm danh tự ghi mục này.
 *
 *  rollcallPrints/{điểm danh}  dấu của từng ảnh để tìm ảnh trùng (chỉ máy chủ đọc / ghi)
 *  photoJobs/{tiến độ}         người này có ảnh chờ kiểm tra (chỉ máy chủ đọc / ghi). Tách riêng để máy đọc ảnh (nặng) chỉ mở
 *                              khi có ảnh, không mở theo từng lần tích việc của cả kho.
 */
import Anthropic from '@anthropic-ai/sdk';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { logger } from 'firebase-functions/v2';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { MODEL_FAST, aiReady, recordUsage } from './lineBot/inbox';
import { readImageText } from './lineBot/ocr';
import { REGION } from './lineBot/store';
import {
  CMP_W,
  FP_N,
  SAME_MAX,
  checkDate,
  checkName,
  checksOn,
  codesDiffer,
  digitsOf,
  dropStamps,
  findCodes,
  inkMask,
  levenshtein,
  looksAlike,
  needsCheck,
  photoKey,
  photoState,
  textBox,
  textTilt,
  worstCell,
  type CheckConfig,
  type CheckedPhoto,
  type CheckedProgress,
  type PhotoCheck,
} from './photoRead';

const fs = () => getFirestore();
const VN = 7 * 3600000;
const vnDate = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const dmy = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Giữ dấu ảnh chừng này ngày để tìm ảnh trùng */
export const PRINT_DAYS = 45;
/** Lượt kiểm tra một ảnh bị ngắt giữa chừng (máy chủ dừng) thì sau chừng này được chạy lại */
const RUN_MS = 3 * 60000;
/** Một lượt chạy tối đa chừng này rồi chuyển phần còn lại cho lượt sau (hàm bị ngắt ở 540 giây) */
const BATCH_MS = 6 * 60000;
/** Số ảnh giống nhất đem so kỹ từng vùng */
const MAX_COMPARE = 6;

interface Rollcall {
  storeCode: string;
  title: string;
  createdAt?: number;
  photoCheck?: CheckConfig;
}
interface Progress extends CheckedProgress {
  rollcallId: string;
  storeCode: string;
  uid: string;
  name?: string;
  updatedAt?: number;
}

// ───────────────────────── Ảnh ─────────────────────────
type SharpFn = typeof import('sharp').default;
let sharpFn: SharpFn | null = null;
/** Nạp khi cần: các hàm khác trong máy chủ không phải tải thư viện ảnh lúc khởi động */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sharp = (...a: Parameters<SharpFn>) => (sharpFn ||= require('sharp') as SharpFn)(...a);

/** Chiều cao dải dấu giờ app đóng ở cuối ảnh (cùng công thức với stampSize ở src/lib/image.ts) */
function stampHeight(w: number): number {
  const base = Math.max(14, Math.round(w / 38));
  return Math.round(base * 0.8) * 2 + Math.round(base * 1.35) * 3;
}

interface Content {
  img: Buffer;
  w: number;
  h: number;
}
/** Phần nội dung của ảnh: cắt bỏ dải dấu (dải này ghi sẵn tên người gửi và ngày giờ gửi) */
async function contentOf(file: Buffer): Promise<Content> {
  const m = await sharp(file).metadata();
  const w = m.width || 0;
  const h = (m.height || 0) - stampHeight(w);
  if (w < 40 || h < 40) throw new Error('ảnh quá nhỏ');
  return { img: await sharp(file).extract({ left: 0, top: 0, width: w, height: h }).png().toBuffer(), w, h };
}

const greyOf = (c: Content, w: number, h: number, blur = 0) => {
  let s = sharp(c.img).greyscale().resize(w, h, { fit: 'fill', kernel: blur ? 'lanczos3' : 'linear' });
  if (blur) s = s.blur(blur);
  return s.extractChannel(0).raw().toBuffer();
};
const fingerprint = (c: Content) => greyOf(c, FP_N, FP_N);

async function isSamePicture(a: Content, b: Content): Promise<boolean> {
  if (Math.abs(a.w / a.h - b.w / b.h) / (a.w / a.h) > 0.02) return false;
  const h = Math.round((CMP_W * a.h) / a.w);
  return worstCell(await greyOf(a, CMP_W, h, 0.8), await greyOf(b, CMP_W, h, 0.8), CMP_W, h) <= SAME_MAX;
}

/**
 * San đều ánh sáng: chia từng điểm cho độ sáng chung quanh, bóng đổ và giấy tối thành trắng, chữ vẫn đậm.
 * Nền đen chữ trắng (chế độ tối) thì đảo màu trước; bill chụp thiếu sáng cũng tối nhưng chữ vẫn tối hơn giấy, không đảo.
 */
async function evenLight(grey: Buffer, w: number, h: number, dark: boolean): Promise<Buffer> {
  const around = await sharp(grey, { raw: { width: w, height: h, channels: 1 } }).blur(Math.max(3, w / 45)).extractChannel(0).raw().toBuffer();
  let flip = false;
  if (dark) {
    let [light, ink] = [0, 0];
    for (let i = 0; i < grey.length; i++) {
      if (grey[i] > around[i] * 1.4 + 12) light++;
      else if (grey[i] * 1.4 + 12 < around[i]) ink++;
    }
    flip = light > ink;
  }
  const out = Buffer.allocUnsafe(grey.length);
  for (let i = 0; i < grey.length; i++) {
    const [v, a] = flip ? [255 - grey[i], 255 - around[i]] : [grey[i], around[i]];
    out[i] = Math.min(255, Math.round((v * 235) / Math.max(8, a)));
  }
  return out;
}

/** Các điểm thuộc nét chữ, trên bản thu nhỏ của ảnh */
async function inkOf(img: Buffer, raw: { width: number; height: number; channels: 1 }) {
  const w = Math.min(1000, raw.width);
  const h = Math.round((raw.height * w) / raw.width);
  return { mask: inkMask(await sharp(img, { raw }).resize(w, h, { fit: 'fill' }).extractChannel(0).raw().toBuffer(), w, h), w, h };
}

/** Bề rộng vùng chữ khi đem đọc: chữ bill chụp xa được phóng to, tối đa 2,5 lần */
const READ_W = 1600;

/**
 * Ảnh làm rõ chữ cho các lượt đọc sau: nền sáng chữ tối, san đều ánh sáng, xoay cho dòng chữ nằm thẳng, cắt sát vùng chữ rồi phóng to.
 * side: chữ nằm ngang (ảnh xoay 90°) · turned(độ): chính ảnh đó xoay thêm, cho bill chụp ngang hoặc ngược đầu.
 */
async function sharpen(c: Content): Promise<{ side: boolean; turned: (deg: 0 | 90 | 180 | 270) => Promise<Buffer> }> {
  const dark = (await sharp(await greyOf(c, 32, 32), { raw: { width: 32, height: 32, channels: 1 } }).stats()).channels[0].mean < 100;
  const even = await evenLight(await greyOf(c, c.w, c.h), c.w, c.h, dark);
  const raw = { width: c.w, height: c.h, channels: 1 as const };
  const ink = await inkOf(even, raw);
  const tilt = textTilt(ink.mask, ink.w, ink.h);
  let cut: { data: Buffer; info: { width: number; height: number } } | null = null;
  const straight = async () => {
    const r = await sharp(even, { raw }).rotate(-tilt.angle, { background: '#fff' }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    const at = { width: r.info.width, height: r.info.height, channels: 1 as const };
    const m = await inkOf(r.data, at);
    const b = textBox(m.mask, m.w, m.h);
    const box = { left: Math.floor(b.x * at.width), top: Math.floor(b.y * at.height), width: 0, height: 0 };
    box.width = Math.min(at.width - box.left, Math.ceil(b.w * at.width));
    box.height = Math.min(at.height - box.top, Math.ceil(b.h * at.height));
    return sharp(r.data, { raw: at }).extract(box).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  };
  const turned = async (deg: 0 | 90 | 180 | 270) => {
    cut ||= await straight();
    const { width, height } = cut.info;
    const k = Math.min(2.5, Math.max(1, READ_W / (deg % 180 ? height : width)));
    // Xoay trước, phóng sau là hai bước riêng: sharp luôn phóng rồi mới xoay trong cùng một lượt
    const img = await sharp(cut.data, { raw: { width, height, channels: 1 } }).rotate(deg).png().toBuffer();
    return sharp(img)
      .resize({ width: Math.round((deg % 180 ? height : width) * k), kernel: 'lanczos3' })
      .withMetadata({ density: 300 })
      .png()
      .toBuffer();
  };
  return { side: tilt.side, turned };
}

async function download(path: string): Promise<Buffer> {
  const [buf] = await getStorage().bucket().file(path).download();
  return buf;
}

// ───────────────────────── AI chép chữ (khi kho đã cài khoá) ─────────────────────────
const TRANSCRIBE = `Bạn chép lại chữ trong ảnh chụp hoá đơn, đơn hàng hoặc màn hình mua hàng.
Chép nguyên văn mọi dòng có: ngày giờ, tên người, mã đơn / số hoá đơn / mã giao dịch. Mỗi dòng trong ảnh là một dòng, giữ nguyên nhãn đứng trước (ví dụ "Ngày đặt: 14:20 30/12/2026").
Chỉ chép chữ thật sự nhìn thấy. Chữ mờ không đọc được thì bỏ qua, không đoán. Không giải thích, không thêm lời.
Ảnh không có dòng nào như vậy thì trả lời đúng một chữ: KHÔNG`;

async function transcribe(storeCode: string, c: Content): Promise<string | null> {
  if (!(await aiReady(storeCode))) return null;
  const key = (await fs().doc(`lineBotSecrets/${storeCode}`).get()).get('aiKey') as string | undefined;
  if (!key) return null;
  try {
    const jpeg = await sharp(c.img).resize({ width: 1568, height: 1568, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const res = await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 40000 }).messages.create({
      model: MODEL_FAST,
      max_tokens: 8000,
      system: TRANSCRIBE,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } }, { type: 'text', text: 'Chép lại các dòng cần thiết trong ảnh này.' }] }],
    });
    await recordUsage(storeCode, MODEL_FAST, res.usage.input_tokens, res.usage.output_tokens).catch(() => {});
    if (res.stop_reason !== 'end_turn') return null;
    return res.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
  } catch (e) {
    // Hết tiền, quá tải, khoá sai: vẫn dùng kết quả máy chủ tự đọc
    logger.warn('[photoCheck] AI không đọc được', { storeCode, message: (e as Error).message });
    return null;
  }
}

// ───────────────────────── Kiểm tra một ảnh ─────────────────────────
interface Print {
  u: string;
  n: string;
  k: string;
  at: number;
  path: string;
  /** Ảnh thu nhỏ FP_N × FP_N điểm xám */
  f: Buffer | Uint8Array;
  codes: string[];
  digits: string;
  /** Ảnh không có đúng tên người gửi: không lấy làm gốc để bắt lỗi người gửi sau (chính chủ gửi sau người lấy trộm) */
  bad?: boolean;
}
type PrintDoc = { storeCode: string; title: string; at: number; shots?: Record<string, Print> };

interface Job {
  rc: Rollcall;
  rcId: string;
  storeCode: string;
  uid: string;
  /** Tên đăng ký trên app và tên đồng nghiệp cùng kho */
  fullName: string;
  others: () => Promise<string[]>;
  /** Ảnh của người này còn trong điểm danh */
  mine: () => Promise<Set<string>>;
}

async function readPhoto(job: Job, c: Content, day: string): Promise<{ lines: string[]; res: PhotoCheck }> {
  const cfg = job.rc.photoCheck;
  let lines: string[] = [];
  const res: PhotoCheck = {};
  /** Thêm chữ vừa đọc; mục nào đã đạt thì giữ, mục chưa đạt xét lại */
  const judge = async (text: string) => {
    const got = dropStamps(text);
    lines = [...lines, ...got];
    if (cfg?.date && res.date !== 'ok') {
      const d = checkDate(got, day);
      if (d.date !== 'none' || !res.date) Object.assign(res, { seen: undefined }, d);
    }
    if (cfg?.name && res.name !== 'ok') {
      const n = checkName(got, job.fullName, await job.others());
      if (n.name !== 'none' || !res.name) Object.assign(res, { who: undefined }, n);
    }
  };
  const enough = () => (!cfg?.date || res.date === 'ok') && (!cfg?.name || res.name === 'ok');
  await judge(await readImageText(c.img));
  if (!enough()) {
    const clear = await sharpen(c);
    if (!clear.side) await judge(await readImageText(await clear.turned(0)));
    // Chưa thấy cả ngày lẫn tên: có thể bill chụp ngang hoặc ngược đầu
    const blank = () => (!res.date || res.date === 'none') && (!res.name || res.name === 'none');
    for (const deg of clear.side ? ([90, 270] as const) : ([180] as const)) if (!enough() && blank()) await judge(await readImageText(await clear.turned(deg)));
  }
  if (!enough()) {
    const t = await transcribe(job.storeCode, c);
    if (t) await judge(t);
  }
  return { lines, res };
}

interface Twin {
  p: Print;
  rcId: string;
  title: string;
}
/**
 * Ảnh trùng với ảnh này: cùng mã đơn hàng, hoặc đúng là một tấm ảnh.
 * before: ảnh gửi trước (ảnh này là ảnh trùng) · after: các ảnh gửi sau mà được kiểm tra xong trước (đọc nhanh hơn, hoặc kiểm tra lại cả loạt ảnh cũ)
 */
async function findTwins(job: Job, me: Print, c: Content): Promise<{ before: Twin | null; after: Twin[] }> {
  const [snap, mine] = await Promise.all([fs().collection('rollcallPrints').where('storeCode', '==', job.storeCode).get(), job.mine()]);
  const since = me.at - PRINT_DAYS * 86400000;
  let before: Twin | null = null;
  const after: Twin[] = [];
  const near: (Twin & { rank: number })[] = [];
  const isAfter = (p: Print) => p.at > me.at || (p.at === me.at && p.k > me.k);
  const found = (t: Twin) => {
    if (isAfter(t.p)) after.push(t);
    else if (!before || t.p.at < before.p.at) before = t;
  };
  for (const doc of snap.docs) {
    const d = doc.data() as PrintDoc;
    for (const p of Object.values(d.shots || {})) {
      const own = p.u === me.u && doc.id === job.rcId;
      if (own && (p.k === me.k || !mine.has(p.k))) continue;
      // Ảnh không có đúng tên người gửi thì không làm gốc: người lấy trộm gửi trước, chính chủ gửi sau vẫn đạt
      if (p.at < since || (isAfter(p) ? me.bad : p.bad)) continue;
      const t: Twin = { p, rcId: doc.id, title: d.title };
      // Một đơn chụp nhiều tấm trong cùng điểm danh là bình thường; cùng mã đơn của người khác hoặc ở điểm danh khác là dùng lại
      if (!own && p.codes.some((x) => me.codes.includes(x))) {
        found(t);
        continue;
      }
      if (codesDiffer(me.codes, p.codes)) continue;
      const alike = looksAlike(me.f, p.f);
      if (alike !== null) near.push({ ...t, rank: levenshtein(me.digits, p.digits) * 10 + alike });
    }
  }
  near.sort((a, b) => a.rank - b.rank);
  for (const t of near.slice(0, MAX_COMPARE)) {
    if (before && !isAfter(t.p)) continue;
    try {
      if (await isSamePicture(c, await contentOf(await download(t.p.path)))) found(t);
    } catch {
      /* ảnh cũ đã dọn theo thời hạn lưu: không so được nữa */
    }
  }
  return { before, after };
}

const dupOf = (p: Print, title: string): PhotoCheck => ({ dup: 'dup', dupUid: p.u, dupName: p.n.slice(0, 80), dupAt: p.at, dupTitle: title.slice(0, 120) });

/** Ảnh gửi sau đã được chấm "không trùng" trước khi ảnh này kiểm tra xong: chấm lại thành trùng */
async function markLater(t: Twin, me: Print, job: Job) {
  const ref = fs().doc(`rollcallProgress/${t.rcId}_${t.p.u}`);
  for (let i = 0; i < 5; i++) {
    const r = await fs().runTransaction(async (tx) => {
      const p = (await tx.get(ref)).data() as Progress | undefined;
      const cur = p?.checks?.[t.p.k];
      if (!cur || cur.dup === 'dup' || cur.error || p?.accepted?.[t.p.k]) return 'skip';
      if (!cur.dup) return 'wait'; // lượt kia chưa ghi kết quả
      const next = { ...cur, ...dupOf(me, job.rc.title) };
      tx.update(ref, { [`checks.${t.p.k}`]: next });
      return next;
    });
    if (r === 'skip') return;
    if (r !== 'wait') return tellBad(t.p.u, job.storeCode, t.rcId, t.title, { dup: true }, r, t.p.n);
    await new Promise((res) => setTimeout(res, 2000));
  }
}

async function checkOne(job: Job, photo: CheckedPhoto): Promise<PhotoCheck> {
  const cfg = job.rc.photoCheck;
  const key = photoKey(photo);
  const dir = `rollcallProofs/${job.storeCode}/${job.rcId}/${job.uid}/`;
  if (!photo.path?.startsWith(dir)) return { error: true };
  const [c, [meta]] = await Promise.all([download(photo.path).then(contentOf), getStorage().bucket().file(photo.path).getMetadata()]);
  // Giờ gửi lấy từ máy chủ lưu ảnh: chỉnh lùi đồng hồ điện thoại không qua được
  const at = Date.parse(String(meta.timeCreated)) || Date.now();
  const { lines, res } = await readPhoto(job, c, vnDate(at));
  if (!cfg?.dup) return res;
  const me: Print = {
    u: job.uid,
    n: job.fullName,
    k: key,
    at,
    path: photo.path,
    f: await fingerprint(c),
    codes: findCodes(lines),
    digits: digitsOf(lines),
    ...(res.name && res.name !== 'ok' ? { bad: true } : {}),
  };
  // Ghi dấu của mình trước rồi mới tìm: hai người gửi cùng lúc thì ít nhất một lượt thấy lượt kia
  await fs()
    .doc(`rollcallPrints/${job.rcId}`)
    .set({ storeCode: job.storeCode, title: job.rc.title, at: job.rc.createdAt || at, shots: { [`${job.uid}_${key}`]: me } }, { merge: true })
    .catch((e: { code?: number; message?: string }) => {
      // Điểm danh quá nhiều ảnh (khoảng 800 trở lên) làm đầy bản ghi 1 MB: vẫn so ảnh này với các ảnh đã có dấu, không báo lỗi oan cho người gửi
      if (e.code !== 3) throw e;
      logger.warn('[photoCheck] không lưu được dấu ảnh', { rcId: job.rcId, message: e.message });
    });
  const { before, after } = await findTwins(job, me, c);
  for (const t of after) await markLater(t, me, job).catch((e) => logger.warn('[photoCheck] chấm lại ảnh gửi sau', { message: (e as Error).message }));
  return { ...res, ...(before ? dupOf(before.p, before.title) : { dup: 'ok' }) };
}

/** Câu báo cho người gửi: ảnh sai chỗ nào */
function problemText(cfg: CheckConfig, r: PhotoCheck, uid: string, fullName: string): string {
  if (r.error) return 'Máy chủ không mở được ảnh, hãy gửi lại';
  const out: string[] = [];
  if (cfg?.date && r.date === 'wrong') out.push(`ngày mua trong ảnh là ${dmy(r.seen || '')}, không phải ngày gửi`);
  if (cfg?.date && r.date === 'none') out.push('không thấy ngày mua');
  if (cfg?.dup && r.dup === 'dup') out.push(r.dupUid === uid ? 'trùng ảnh bạn đã gửi trước đó' : `trùng ảnh ${r.dupName} đã gửi`);
  if (cfg?.name && r.name && r.name !== 'ok') out.push(`không thấy tên ${fullName}`);
  const s = out.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

async function tellBad(uid: string, storeCode: string, rcId: string, title: string, cfg: CheckConfig, r: PhotoCheck, fullName: string) {
  await fs().collection('notifications').add({
    uid,
    storeCode,
    fromUid: 'system',
    fromName: 'Nhắc việc',
    title: `Ảnh chưa đạt · ${title}`.slice(0, 190),
    body: `${problemText(cfg, r, uid, fullName)}. Gửi ảnh khác, hoặc nhờ người phụ trách xem và chấp nhận.`.slice(0, 990),
    link: `rollcall:${rcId}`,
    level: 'high',
    urgent: false,
    read: false,
    createdAt: Date.now(),
  });
}

/** Ảnh còn phải kiểm tra và chưa có lượt nào đang làm */
const waiting = (cfg: CheckConfig, p: Progress | undefined, at: number) =>
  p?.photosPurged || !checksOn(cfg).length
    ? []
    : (p?.photos || []).filter((x) => {
        const key = photoKey(x);
        const r = p!.checks?.[key];
        return !!key && !p!.accepted?.[key] && needsCheck(cfg, r) && !(r?.run && at - r.run < RUN_MS);
      });

/** Gọi khi tiến độ của một người thay đổi: có ảnh mới thì xếp việc kiểm tra, ảnh vừa bị xoá thì bỏ dấu và kết quả của ảnh đó */
export async function onProofPhotos(pid: string, cfg: CheckConfig, before: CheckedProgress | null, after: CheckedProgress | null) {
  const b = before as Progress | null;
  const a = after as Progress | null;
  const has = new Set((a?.photos || []).map(photoKey));
  const gone = b?.checks ? (b.photos || []).map(photoKey).filter((k) => k && !has.has(k) && b.checks![k]) : [];
  if (b && gone.length) {
    const rm = (pre: string) => Object.fromEntries(gone.map((k) => [`${pre}${k}`, FieldValue.delete()]));
    await fs().doc(`rollcallPrints/${b.rollcallId}`).update(rm(`shots.${b.uid}_`)).catch(() => {});
    if (a) await fs().doc(`rollcallProgress/${pid}`).update({ ...rm('checks.'), ...rm('accepted.') }).catch(() => {});
  }
  // updatedAt chỉ đổi khi người dùng ghi: máy chủ tự ghi kết quả từng ảnh thì không mở thêm lượt
  if (a && a.updatedAt !== b?.updatedAt) await queueCheck(pid, cfg, a);
}

/** Xếp việc kiểm tra nếu người này còn ảnh chưa kiểm tra */
export async function queueCheck(pid: string, cfg: CheckConfig, p: CheckedProgress) {
  if (waiting(cfg, p as Progress, Date.now()).length) await fs().doc(`photoJobs/${pid}`).set({ at: Date.now() });
}

/** Xoá điểm danh: bỏ dấu ảnh đi kèm */
export const dropPrints = (rcId: string) => fs().doc(`rollcallPrints/${rcId}`).delete();

export const checkRollcallPhotos = onDocumentWritten(
  // Mỗi máy đọc một lượt: đọc chữ chiếm trọn CPU, cả kho gửi cùng lúc thì mở thêm máy thay vì xếp hàng
  { document: 'photoJobs/{pid}', ...REGION, memory: '1GiB', cpu: 1, concurrency: 1, maxInstances: 20, timeoutSeconds: 540 },
  async (event) => {
    if (!event.data?.after?.exists) return;
    const started = Date.now();
    const jobRef = event.data.after.ref;
    const ref = fs().doc(`rollcallProgress/${event.params.pid}`);
    const now = (await ref.get()).data() as Progress | undefined;
    const rc = now && ((await fs().doc(`rollcalls/${now.rollcallId}`).get()).data() as Rollcall | undefined);
    if (!now || !rc || rc.storeCode !== now.storeCode) {
      await jobRef.delete();
      return;
    }
    const cfg = rc.photoCheck;
    const fullName = String((await fs().doc(`users/${now.uid}`).get()).get('fullName') || now.name || '');
    let names: Promise<string[]> | null = null;
    const job: Job = {
      rc,
      rcId: now.rollcallId,
      storeCode: now.storeCode,
      uid: now.uid,
      fullName,
      others: () =>
        (names ||= fs()
          .collection('users')
          .where('storeCode', '==', now.storeCode)
          .where('status', '==', 'active')
          .get()
          .then((s) => s.docs.filter((d) => d.id !== now.uid).map((d) => String(d.get('fullName') || '')))),
      mine: async () => new Set((((await ref.get()).get('photos') || []) as CheckedPhoto[]).map(photoKey)),
    };
    /** Nhận một ảnh chưa ai làm: đánh dấu đang kiểm tra để lượt khác không làm trùng */
    const claim = () =>
      fs().runTransaction(async (tx) => {
        const at = Date.now();
        const next = waiting(cfg, (await tx.get(ref)).data() as Progress | undefined, at)[0];
        if (next) tx.update(ref, { [`checks.${photoKey(next)}.run`]: at });
        return next;
      });

    for (let photo = await claim(); photo; photo = await claim()) {
      const key = photoKey(photo);
      let res: PhotoCheck;
      try {
        res = await checkOne(job, photo);
      } catch (e) {
        logger.error('[photoCheck] lỗi', { path: photo.path, message: (e as Error).message });
        res = { error: true };
      }
      const clean = JSON.parse(JSON.stringify({ ...res, at: Date.now() })) as PhotoCheck;
      const saved = await fs().runTransaction(async (tx) => {
        const p = (await tx.get(ref)).data() as Progress | undefined;
        if (!p?.photos?.some((x) => photoKey(x) === key)) return null; // ảnh bị xoá trong lúc kiểm tra
        tx.update(ref, { [`checks.${key}`]: clean });
        return { ...p, checks: { ...p.checks, [key]: clean } } as Progress;
      });
      if (!saved) await fs().doc(`rollcallPrints/${job.rcId}`).update({ [`shots.${job.uid}_${key}`]: FieldValue.delete() }).catch(() => {});
      else if (photoState(cfg, saved, photo) === 'bad') await tellBad(now.uid, now.storeCode, job.rcId, rc.title, cfg, clean, fullName);
      if (Date.now() - started > BATCH_MS) {
        await jobRef.set({ at: Date.now() });
        return;
      }
    }
    await jobRef.delete();
  },
);

/** Dọn dấu ảnh quá hạn (gọi mỗi đêm) */
export async function purgePrints(now = Date.now()): Promise<void> {
  const old = await fs().collection('rollcallPrints').where('at', '<', now - (PRINT_DAYS + 15) * 86400000).limit(400).get();
  if (old.empty) return;
  const b = fs().batch();
  old.docs.forEach((d) => b.delete(d.ref));
  await b.commit();
}
