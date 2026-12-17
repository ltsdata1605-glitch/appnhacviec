/**
 * Hộp triển khai — phần THUẦN (không gọi Firebase, LINE hay Claude) để kiểm thử trực tiếp: tests/linebot.unit.cjs
 *
 * Luồng: quản lý chuyển tiếp tin triển khai cho bot (chat riêng) hoặc nhóm bật "Tự thu"
 *   → bot lưu từng tin (lineInbox) → gom theo cuộc chat → Claude đọc và tách thành từng triển khai
 *   → mỗi triển khai là một NHÁP (lineDrafts) → quản lý sửa, chọn người nhận, duyệt trong app.
 *
 * Chống sai số liệu: AI không được tự viết số; mọi con số, ngày, giờ, mã trong nháp được so lại với tin gốc
 * (checkFacts). Số không có trong tin gốc bị gắn cờ "cần kiểm tra"; số chỉ có trong ảnh gắn cờ "đối chiếu ảnh".
 */
import { z } from 'zod/v4';

const VN = 7 * 3600000;

// ───────────────────────── Dữ liệu ─────────────────────────
export type InboxKind = 'text' | 'image' | 'file';
export interface InboxItem {
  id: string;
  storeCode: string;
  src: 'dm' | 'group';
  chatId: string;
  chatName: string;
  byKey: string;
  byName: string;
  byUid?: string | null;
  kind: InboxKind;
  text?: string;
  /** Ảnh / tệp đã lưu ở Storage (thư mục library của kho, dùng lại làm tệp đính kèm khi duyệt) */
  path?: string | null;
  url?: string | null;
  mime?: string | null;
  fileName?: string | null;
  size?: number | null;
  at: number;
  status: 'pending' | 'processing' | 'done' | 'skipped';
}

export const CATEGORIES = ['campaign', 'policy', 'process', 'notice', 'rules', 'forms'] as const;
export type DraftCategory = (typeof CATEGORIES)[number];
export const AUDIENCES = ['all', 'staff', 'pg', 'manager'] as const;

export interface DraftSource {
  n: number;
  kind: InboxKind;
  text?: string;
  url?: string | null;
  path?: string | null;
  mime?: string | null;
  fileName?: string | null;
  byName: string;
  chatName: string;
  at: number;
}
export interface FactFlag {
  value: string;
  /** missing: không thấy trong tin gốc · image: chỉ thấy trong chữ AI đọc từ ảnh */
  level: 'missing' | 'image';
}
export interface DraftDoc {
  id: string;
  storeCode: string;
  day: string;
  status: 'draft' | 'approved' | 'discarded';
  kind: 'post' | 'task';
  category: DraftCategory;
  title: string;
  summary: string;
  actions: string[];
  dueAt: number | null;
  audience: (typeof AUDIENCES)[number];
  brand: string | null;
  imageText: string;
  sources: DraftSource[];
  flags: FactFlag[];
  duplicateOf: { id: string; title: string } | null;
  model: string;
  runId: string;
  chatName: string;
  src: 'dm' | 'group';
  byUid?: string | null;
  createdAt: number;
  updatedAt: number;
  reread?: boolean;
  /** AI không đọc được (lỗi mạng, khoá sai, từ chối): nháp giữ nguyên tin gốc để soạn tay */
  aiError?: string | null;
  approved?: { type: 'post' | 'task'; id: string; byName: string; at: number } | null;
  discardedByName?: string | null;
  shareCode?: string | null;
}

// ───────────────────────── Kết quả Claude trả về (structured output) ─────────────────────────
export const DigestSchema = z.object({
  items: z.array(
    z.object({
      sourceIds: z.array(z.number().int()).describe('Số thứ tự [#n] các tin thuộc triển khai này (cả ảnh, tệp đi kèm)'),
      category: z.enum(CATEGORIES).describe('campaign=CTKM/chương trình bán hàng, policy=chính sách, process=quy trình, notice=thông báo chung, rules=nội quy, forms=biểu mẫu'),
      asTask: z.boolean().describe('true nếu là việc cụ thể phải làm xong trước một hạn chót ghi rõ trong tin'),
      title: z.string().describe('Tiêu đề ngắn, tối đa 80 ký tự'),
      summary: z.string().describe('Tóm tắt 2–5 câu, chỉ thông tin có trong tin gốc'),
      actions: z.array(z.string()).describe('Các việc nhân viên cần làm, mỗi việc một dòng ngắn; rỗng nếu không có'),
      dueDate: z.string().nullable().describe('YYYY-MM-DD, chỉ khi tin ghi rõ hạn; ngược lại null'),
      dueTime: z.string().nullable().describe('HH:mm, chỉ khi tin ghi rõ giờ; ngược lại null'),
      audience: z.enum(AUDIENCES).describe('all=toàn siêu thị, staff=nhân viên, pg=PG, manager=quản lý'),
      brand: z.string().nullable().describe('Tên hãng nếu chỉ dành cho PG một hãng, ngược lại null'),
      duplicateOf: z.string().nullable().describe('Mã [D:...] của triển khai cũ nếu đây là cùng nội dung, ngược lại null'),
    }),
  ),
  skipped: z.array(z.number().int()).describe('Số thứ tự các tin không phải triển khai (chào hỏi, ok, đã nhận, trò chuyện…)'),
  imageText: z
    .array(z.object({ n: z.number().int(), text: z.string() }))
    .describe('Chép lại NGUYÊN VĂN các dòng quan trọng trong từng ảnh/tệp (tên chương trình, số liệu, ngày, giá, mã)'),
});
export type Digest = z.infer<typeof DigestSchema>;

// ───────────────────────── Lời nhắc ─────────────────────────
export const SYSTEM_PROMPT = [
  'Bạn là trợ lý của quản lý siêu thị điện máy (Thế Giới Di Động, Điện Máy Xanh, TopZone) tại Việt Nam.',
  'Quản lý chuyển cho bạn các tin nhắn triển khai từ nhóm LINE cấp trên: chữ, ảnh chụp màn hình, ảnh bảng chương trình, tệp PDF.',
  'Nhiệm vụ: tách thành từng TRIỂN KHAI riêng để quản lý thông báo lại cho nhân viên.',
  '',
  'QUY TẮC BẮT BUỘC (độ chính xác là ưu tiên số 1):',
  '1. Chỉ dùng thông tin có trong tin gốc. Không suy đoán, không thêm kiến thức bên ngoài, không bịa.',
  '2. Mọi con số, giá, phần trăm, ngày, giờ, mã chương trình, mã sản phẩm phải chép đúng y như tin gốc (giữ nguyên cách viết).',
  '3. Thiếu thông tin thì để trống (null) hoặc bỏ qua; tuyệt đối không tự điền.',
  '4. Gộp các tin cùng một nội dung (ví dụ ảnh bảng chương trình + dòng chữ giới thiệu ảnh đó) thành MỘT triển khai.',
  '5. Tin không phải triển khai (chào hỏi, "ok", "đã nhận", "dạ", cảm ơn, trò chuyện, nhân viên báo cáo cá nhân) đưa vào skipped.',
  '6. Viết tiếng Việt có dấu, ngắn gọn, đủ ý, câu rõ ràng để nhân viên đọc trên điện thoại.',
  '7. dueDate/dueTime chỉ điền khi tin ghi rõ hạn (ví dụ "trước 15h hôm nay", "hạn 20/12"). Quy đổi "hôm nay", "mai" theo NGÀY HÔM NAY được cung cấp.',
  '8. asTask = true khi có việc cụ thể phải hoàn thành trước hạn (báo cáo, chụp ảnh, kiểm kê, trưng bày…). Thông tin để đọc/nắm thì asTask = false.',
  '9. Nếu triển khai trùng nội dung với một triển khai cũ trong danh sách [D:...], ghi mã đó vào duplicateOf.',
  '10. imageText: với mỗi ảnh/tệp, chép nguyên văn các dòng chứa thông tin quan trọng; đọc không rõ thì ghi "(không đọc rõ)".',
].join('\n');

export const vnDay = (ms: number) => new Date(ms + VN).toISOString().slice(0, 10);
const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
export function todayLine(now: number): string {
  const d = new Date(now + VN);
  const day = vnDay(now);
  return `HÔM NAY: ${WEEKDAYS[d.getUTCDay()]}, ${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)} (${day}), giờ hiện tại ${d.toISOString().slice(11, 16)} giờ Việt Nam.`;
}
const hhmm = (ms: number) => new Date(ms + VN).toISOString().slice(11, 16);

/** Dòng đầu của mỗi tin: [#3 · 09:12 · Nguyễn A · nhóm Kho 1234] */
export function sourceLabel(n: number, it: Pick<InboxItem, 'at' | 'byName' | 'chatName' | 'src' | 'kind' | 'fileName'>): string {
  const where = it.src === 'group' ? ` · nhóm ${it.chatName}` : ' · chuyển tiếp';
  const what = it.kind === 'image' ? ' · ẢNH' : it.kind === 'file' ? ` · TỆP ${it.fileName || ''}`.trimEnd() : '';
  return `[#${n} · ${hhmm(it.at)} · ${it.byName}${where}${what}]`;
}

export function recentBlock(recent: { id: string; title: string }[]): string {
  if (!recent.length) return 'TRIỂN KHAI CŨ (3 ngày gần đây): không có.';
  return ['TRIỂN KHAI CŨ (3 ngày gần đây, để nhận biết tin trùng):', ...recent.slice(0, 60).map((r) => `[D:${r.id}] ${r.title}`)].join('\n');
}

// ───────────────────────── Kiểm tra số liệu ─────────────────────────
/** Số, ngày, giờ, phần trăm, giá: 1.500.000 · 15/12 · 17:00 · 17h30 · 20% · 4,5 */
const NUM_RE = /\d+(?:[.,:/\-h]\d+)*/gi;
/** Mã chương trình / sản phẩm: chữ IN HOA lẫn số, ít nhất 4 ký tự (CTKM2512, SM-A556, OPPO12) */
const CODE_RE = /\b(?=[A-Z0-9_-]*[A-Z])(?=[A-Z0-9_-]*\d)[A-Z0-9][A-Z0-9_-]{3,}\b/g;

const parts = (tok: string) =>
  tok
    .split(/[^\d]+/)
    .filter(Boolean)
    .map((p) => p.replace(/^0+(?=\d)/, ''));
const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Corpus {
  nums: string[][];
  joined: Set<string>;
  /** Các số đi kèm % (20% chỉ khớp với 20% của tin gốc, không khớp "20 cái") */
  pct: Set<string>;
  flat: string;
}
const digitsOf = (tok: string) => tok.replace(/\D/g, '');
function corpusOf(text: string): Corpus {
  const nums: string[][] = [];
  const joined = new Set<string>();
  const pct = new Set<string>();
  const re = new RegExp(NUM_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const p = parts(m[0]);
    if (!p.length) continue;
    nums.push(p);
    joined.add(digitsOf(m[0]));
    if (/^\s?%/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 2))) pct.add(p.join('.'));
  }
  return { nums, joined, pct, flat: alnum(text) };
}
/** Dãy số `want` nằm liền nhau trong một số của tin gốc (15/12 khớp 15/12/2026; 17:00 khớp 17h) */
function numFound(want: string[], c: Corpus, raw: string, percent: boolean): boolean {
  if (!want.length) return true;
  if (percent) return c.pct.has(want.join('.'));
  if (c.joined.has(digitsOf(raw))) return true; // 1.500.000 ↔ 1500000
  // Giờ chẵn: 17:00 ↔ 17h
  const w = want.length === 2 && want[1] === '0' ? [want[0]] : want;
  for (const src of c.nums) {
    const s = src.length === 2 && src[1] === '0' ? [src[0]] : src;
    for (const cand of [src, s]) {
      for (const ww of [want, w]) {
        for (let i = 0; i + ww.length <= cand.length; i++) {
          if (ww.every((p, k) => cand[i + k] === p)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * So mọi số / mã trong nội dung AI viết với tin gốc.
 * `sourceText`: chữ do người gửi (đáng tin). `imageText`: chữ AI đọc từ ảnh (cần đối chiếu ảnh).
 * Bỏ qua số 1 chữ số đứng riêng trong câu chữ thường (bước 1, 2…) để tránh báo nhầm quá nhiều,
 * NHƯNG vẫn kiểm nếu đi kèm %, giờ, ngày.
 */
export function checkFacts(generated: string, sourceText: string, imageText: string): FactFlag[] {
  const src = corpusOf(sourceText);
  const img = corpusOf(imageText);
  const out = new Map<string, FactFlag>();
  const re = new RegExp(NUM_RE.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(generated))) {
    const tok = m[0].replace(/[.,:/\-h]+$/i, '');
    const p = parts(tok);
    if (!p.length) continue;
    const after = generated.slice(m.index + m[0].length, m.index + m[0].length + 2);
    const before = generated.slice(Math.max(0, m.index - 2), m.index);
    // Số nằm trong mã (SM-A556, CTKM2512): phần kiểm mã lo
    if (/[A-Za-z]$/.test(before) || /[A-Za-z]-$/.test(before)) continue;
    const percent = /^\s?%/.test(after);
    const simple = p.length === 1 && p[0].length === 1 && !percent;
    if (simple) continue;
    if (numFound(p, src, tok, percent)) continue;
    const level: FactFlag['level'] = numFound(p, img, tok, percent) ? 'image' : 'missing';
    const key = p.join('.');
    if (!out.has(key) || level === 'missing') out.set(key, { value: tok, level });
  }
  for (const code of generated.match(CODE_RE) || []) {
    if (!/\d/.test(code) || /^\d/.test(code)) continue;
    const a = alnum(code);
    if (src.flat.includes(a)) continue;
    const level: FactFlag['level'] = img.flat.includes(a) ? 'image' : 'missing';
    out.set(`c:${a}`, { value: code, level });
  }
  return [...out.values()];
}

// ───────────────────────── Từ kết quả AI ra nháp ─────────────────────────
/** YYYY-MM-DD + HH:mm (giờ VN) → ms; thiếu giờ thì lấy 17:00; ngày sai định dạng thì null */
export function dueOf(date: string | null, time: string | null, now: number): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y, mo, d] = date.split('-').map(Number);
  const tm = time && /^\d{1,2}:\d{2}$/.test(time) ? time : '17:00';
  const [h, mi] = tm.split(':').map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const at = Date.UTC(y, mo - 1, d, h, mi) - VN;
  // Hạn quá xa (> 120 ngày) hoặc đã qua hơn 1 ngày: không tin, bỏ để quản lý tự đặt
  if (at > now + 120 * 86400000 || at < now - 86400000) return null;
  return at;
}

const clip = (s: string, n: number) => {
  const t = String(s || '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export interface BuildCtx {
  storeCode: string;
  runId: string;
  model: string;
  now: number;
  /** Tin theo số thứ tự [#n] (bắt đầu từ 1) */
  items: InboxItem[];
  recent: { id: string; title: string }[];
}
export type NewDraft = Omit<DraftDoc, 'id'>;

/** Biến kết quả Claude thành các nháp; tin không thuộc nháp nào và không nằm trong skipped vẫn được giữ ở một nháp "Tin chưa phân loại" */
export function draftsFrom(d: Digest, ctx: BuildCtx): { drafts: NewDraft[]; used: Set<number>; skipped: Set<number> } {
  const byN = new Map(ctx.items.map((it, i) => [i + 1, it]));
  const imgText = new Map(d.imageText.map((x) => [x.n, x.text]));
  const used = new Set<number>();
  const drafts: NewDraft[] = [];
  const first = ctx.items[0];
  for (const it of d.items) {
    const ns = [...new Set(it.sourceIds)].filter((n) => byN.has(n)).sort((a, b) => a - b);
    if (!ns.length && !it.title.trim()) continue;
    ns.forEach((n) => used.add(n));
    const srcItems = ns.map((n) => ({ n, it: byN.get(n)! }));
    // Đối chiếu với TOÀN BỘ tin của lượt này (AI có thể ghép sai nguồn nhưng số vẫn đúng)
    const sourceText = ctx.items.map((x) => [x.text || '', x.fileName || ''].join(' ')).join('\n');
    const imageText = ns.map((n) => imgText.get(n) || '').filter(Boolean).join('\n');
    const allImageText = d.imageText.map((x) => x.text).join('\n');
    const generated = [it.title, it.summary, ...it.actions].join('\n');
    const dupId = (it.duplicateOf || '').replace(/^\[?D:/, '').replace(/\]$/, '');
    const dup = dupId ? ctx.recent.find((r) => r.id === dupId) || null : null;
    const lead = srcItems[0]?.it || first;
    drafts.push({
      storeCode: ctx.storeCode,
      day: vnDay(ctx.now),
      status: 'draft',
      kind: it.asTask ? 'task' : 'post',
      category: it.category,
      title: clip(it.title, 120) || 'Triển khai',
      summary: clip(it.summary, 3000),
      actions: it.actions.map((a) => clip(a, 300)).filter(Boolean).slice(0, 20),
      dueAt: dueOf(it.dueDate, it.dueTime, ctx.now),
      audience: it.audience,
      brand: it.brand ? clip(it.brand, 40) : null,
      imageText: clip(imageText, 4000),
      sources: srcItems.map(({ n, it: x }) => ({
        n,
        kind: x.kind,
        text: x.text ? clip(x.text, 4000) : undefined,
        url: x.url || null,
        path: x.path || null,
        mime: x.mime || null,
        fileName: x.fileName || null,
        byName: x.byName,
        chatName: x.chatName,
        at: x.at,
      })),
      flags: checkFacts(generated, sourceText, allImageText),
      duplicateOf: dup ? { id: dup.id, title: dup.title } : null,
      model: ctx.model,
      runId: ctx.runId,
      chatName: lead?.chatName || '',
      src: lead?.src || 'dm',
      byUid: lead?.byUid || null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
      approved: null,
      discardedByName: null,
      shareCode: null,
    });
  }
  const skipped = new Set(d.skipped.filter((n) => byN.has(n) && !used.has(n)));
  // Ảnh / tệp AI bỏ sót (không nằm ở nháp nào, không bị loại): gom vào một nháp để quản lý không mất tin
  const orphans = ctx.items.map((it, i) => ({ n: i + 1, it })).filter(({ n, it }) => !used.has(n) && !skipped.has(n) && it.kind !== 'text');
  if (orphans.length) drafts.push(rawDraft(orphans, ctx, 'Ảnh / tệp chưa phân loại'));
  return { drafts, used, skipped };
}

/** Nháp không qua AI (chưa cài khoá AI, hoặc AI lỗi): giữ nguyên tin gốc để quản lý tự soạn */
export function rawDraft(list: { n: number; it: InboxItem }[], ctx: Omit<BuildCtx, 'items' | 'recent'>, title = 'Tin chuyển tiếp (chưa qua AI)'): NewDraft {
  const lead = list[0]?.it;
  const text = list
    .map(({ it }) => it.text || '')
    .filter(Boolean)
    .join('\n\n');
  return {
    storeCode: ctx.storeCode,
    day: vnDay(ctx.now),
    status: 'draft',
    kind: 'post',
    category: 'notice',
    title,
    summary: clip(text, 3000),
    actions: [],
    dueAt: null,
    audience: 'all',
    brand: null,
    imageText: '',
    sources: list.map(({ n, it }) => ({ n, kind: it.kind, text: it.text ? clip(it.text, 4000) : undefined, url: it.url || null, path: it.path || null, mime: it.mime || null, fileName: it.fileName || null, byName: it.byName, chatName: it.chatName, at: it.at })),
    flags: [],
    duplicateOf: null,
    model: ctx.model,
    runId: ctx.runId,
    chatName: lead?.chatName || '',
    src: lead?.src || 'dm',
    byUid: lead?.byUid || null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    approved: null,
    discardedByName: null,
    shareCode: null,
  };
}

// ───────────────────────── Chi phí ─────────────────────────
/** Giá Claude (USD / 1 triệu token): vào, ra */
export const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
};
export const USD_VND = 26000;
export function costVnd(model: string, input: number, output: number): number {
  const p = PRICES[model] || PRICES['claude-sonnet-5-5'];
  return Math.round(((input * p[0] + output * p[1]) / 1e6) * USD_VND);
}

/** Gom tin theo cuộc chat: đủ yên lặng 2 phút sau tin cuối, hoặc tin đầu đã chờ 10 phút, hoặc quản lý gõ /xong */
export function readyToRun(chat: { firstAt?: number; lastAt?: number; flush?: boolean }, now: number): boolean {
  if (chat.flush) return true;
  const last = chat.lastAt || 0;
  const first = chat.firstAt || last;
  return now - last >= 2 * 60000 || now - first >= 10 * 60000;
}
