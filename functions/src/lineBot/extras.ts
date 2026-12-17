/**
 * Chat BOT tự động (thư viện từ khoá), nhóm vai trò để tag (/nhom, @tên-nhóm), và lịch gửi tin vào nhóm.
 * Chuyển từ Bot LINE của Dashboard YCX (repo report), bỏ phần gọi AI.
 *
 *  lineKeywords/{id}          từ khoá → câu trả lời (chữ + tối đa 4 ảnh)        — trả lời bằng reply, miễn phí
 *  lineTagGroups/{kho_tên}    nhóm vai trò: ai đã /nhom vao                    — tag bằng reply, miễn phí
 *  lineSchedules/{id}         lịch gửi tin vào nhóm                             — PUSH (tốn hạn mức): chỉ chạy khi bot + nhóm
 *                             đều bật push đặc biệt, ngoài giờ yên lặng, đủ hạn mức + dự trữ (xem pushDecision)
 */
import { logger } from 'firebase-functions/v2';
import { clip, isQuiet, lineText, pushDecision, vnMinutesOf } from './core';
import { getQuota, groupMemberCount, pushGuarded } from './line';
import { inventory, vnToday } from './pmh';
import { fs, loadBot, loadSecrets, loadStore, type GroupDoc, type MemberDoc } from './store';

type XCtx = { storeCode: string; token: string; now: number };
type XSender = { key: string; name: string; member: MemberDoc };

// ───────────────────────── Từ khoá ─────────────────────────
export interface KeywordDoc {
  storeCode: string;
  keyword: string;
  matchType: 'EXACT' | 'CONTAINS';
  replyText: string;
  imageUrls?: string[];
  active: boolean;
  createdAt?: number;
  updatedAt?: number;
}
const low = (s: string) => String(s || '').normalize('NFC').toLowerCase().trim();

/** Khớp từ khoá (thuần): EXACT = cả tin; CONTAINS = có trong tin. Từ khoá dài hơn được ưu tiên. */
export function matchKeyword<T extends Pick<KeywordDoc, 'keyword' | 'matchType' | 'active'>>(list: T[], text: string): T | null {
  const t = low(text);
  if (!t) return null;
  const sorted = list.filter((k) => k.active !== false && low(k.keyword)).sort((a, b) => low(b.keyword).length - low(a.keyword).length);
  return sorted.find((k) => (k.matchType === 'EXACT' ? t === low(k.keyword) : t.includes(low(k.keyword)))) || null;
}
export function keywordMessages(k: Pick<KeywordDoc, 'replyText' | 'imageUrls'>): unknown[] {
  const out: unknown[] = [];
  if (k.replyText?.trim()) out.push(lineText(k.replyText));
  for (const url of (k.imageUrls || []).filter((u) => /^https:\/\//.test(u)).slice(0, 4)) out.push({ type: 'image', originalContentUrl: url, previewImageUrl: url });
  return out.slice(0, 5);
}

const kwCache = new Map<string, { at: number; list: KeywordDoc[] }>();
async function keywordsOf(storeCode: string, now: number): Promise<KeywordDoc[]> {
  const hit = kwCache.get(storeCode);
  if (hit && now - hit.at < 30000) return hit.list;
  const snap = await fs().collection('lineKeywords').where('storeCode', '==', storeCode).where('active', '==', true).limit(300).get();
  const list = snap.docs.map((d) => d.data() as KeywordDoc);
  kwCache.set(storeCode, { at: now, list });
  return list;
}
/** Câu trả lời theo từ khoá cho một tin (null nếu không khớp) */
export async function keywordReply(ctx: XCtx, text: string): Promise<unknown[] | null> {
  const k = matchKeyword(await keywordsOf(ctx.storeCode, ctx.now), text);
  if (!k) return null;
  const msgs = keywordMessages(k);
  return msgs.length ? msgs : null;
}
/** "dsbc" / "tukhoa": danh sách từ khoá đang bật (từ khoá có ảnh = lệnh lấy ảnh báo cáo) */
export async function keywordListText(ctx: XCtx, imagesOnly: boolean): Promise<string | null> {
  const list = (await keywordsOf(ctx.storeCode, ctx.now)).filter((k) => !imagesOnly || (k.imageUrls || []).length);
  if (!list.length) return null;
  const rows = list.slice(0, 40).map((k) => `• "${k.keyword}"${(k.imageUrls || []).length ? ` 🖼️${k.imageUrls!.length}` : ''}${k.matchType === 'CONTAINS' ? ' (có trong tin)' : ''}`);
  return [imagesOnly ? '📋 LỆNH LẤY ẢNH BÁO CÁO' : '💬 TỪ KHOÁ BOT TỰ TRẢ LỜI', '━━━━━━━━━━━━━━', ...rows, '━━━━━━━━━━━━━━', '💡 Gõ đúng từ khoá để bot trả lời.'].join('\n');
}

// ───────────────────────── Nhóm vai trò (tag) ─────────────────────────
/** "Ca Sáng", "ca-sang", "@ca_sáng" → "ca-sang" */
export function tagSlug(name: string): string {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}
export type TagCmd = { kind: 'join' | 'leave'; name: string } | { kind: 'list'; name: string | null };
export function parseTagCmd(text: string): TagCmd | null {
  const m = String(text || '').normalize('NFC').trim().match(/^[./!#]\s*nh[oó]m(?:\s+(.*))?$/i);
  if (!m) return null;
  const rest = (m[1] || '').trim();
  const w = rest.split(/\s+/);
  const verb = tagSlug(w[0] || '');
  const name = w.slice(1).join(' ').trim();
  if ((verb === 'vao' || verb === 'join') && tagSlug(name)) return { kind: 'join', name };
  if ((verb === 'ra' || verb === 'roi' || verb === 'leave') && tagSlug(name)) return { kind: 'leave', name };
  if (verb === 'ds' || verb === '' || verb === 'list') return { kind: 'list', name: tagSlug(name) ? name : null };
  return null;
}
/** "@ca-sáng họp 8h" → { slug, body } (chỉ khi dòng bắt đầu bằng @) */
export function parseTagCall(text: string): { slug: string; body: string } | null {
  const m = String(text || '').trim().match(/^@(\S+)\s*([\s\S]*)$/);
  if (!m) return null;
  const slug = tagSlug(m[1]);
  return slug ? { slug, body: m[2].trim() } : null;
}
interface TagGroupDoc {
  storeCode: string;
  slug: string;
  name: string;
  members: Record<string, string>; // lineUserId → tên
  updatedAt?: number;
}
/** Tin tag (textV2): mỗi người một {mN}; LINE chỉ tag được người đang ở trong nhóm */
export function tagMessage(name: string, members: { key: string; name: string }[], body: string, from: string): Record<string, unknown> {
  const list = members.slice(0, 50);
  const subst: Record<string, unknown> = {};
  const parts = list.map((m, i) => {
    subst[`m${i}`] = { type: 'mention', mentionee: { type: 'user', userId: m.key } };
    return `{m${i}}`;
  });
  const text = clip(`📣 @${name} (${from})\n${parts.join(' ')}${body ? `\n${body.replace(/[{}]/g, '')}` : ''}`, 4900);
  return { type: 'textV2', text, substitution: subst };
}

export async function handleTagText(ctx: XCtx, chat: { type: string; id: string }, group: GroupDoc | null, me: XSender, text: string): Promise<unknown[] | null> {
  const cmd = parseTagCmd(text);
  if (cmd) {
    if (chat.type === 'user' && cmd.kind !== 'list') return [lineText('Lệnh /nhom dùng trong nhóm LINE có bot.')];
    const col = fs().collection('lineTagGroups');
    if (cmd.kind === 'list') {
      if (cmd.name) {
        const s = await col.doc(`${ctx.storeCode}_${tagSlug(cmd.name)}`).get();
        const d = s.data() as TagGroupDoc | undefined;
        if (!d || !Object.keys(d.members || {}).length) return [lineText(`Nhóm "${cmd.name}" chưa có ai. Tham gia: /nhom vao ${cmd.name}`)];
        return [lineText(`👥 ${d.name} (${Object.keys(d.members).length} người)\n${Object.values(d.members).map((n, i) => `${i + 1}. ${n}`).join('\n')}`)];
      }
      const snap = await col.where('storeCode', '==', ctx.storeCode).limit(100).get();
      const rows = snap.docs.map((d) => d.data() as TagGroupDoc).filter((d) => Object.keys(d.members || {}).length);
      if (!rows.length) return [lineText('Chưa có nhóm vai trò nào. Tạo bằng: /nhom vao <tên nhóm> (ví dụ /nhom vao ca-sáng)')];
      return [lineText(['👥 NHÓM VAI TRÒ', ...rows.map((d) => `• @${d.slug} — ${d.name}: ${Object.keys(d.members).length} người`), '💡 Gọi cả nhóm: @tên-nhóm nội dung'].join('\n'))];
    }
    const slug = tagSlug(cmd.name);
    const ref = col.doc(`${ctx.storeCode}_${slug}`);
    const out = await fs().runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const d = (s.data() as TagGroupDoc | undefined) || { storeCode: ctx.storeCode, slug, name: cmd.name.slice(0, 40), members: {} };
      const members = { ...(d.members || {}) };
      if (cmd.kind === 'join') {
        if (!members[me.key] && Object.keys(members).length >= 50) return `⚠️ Nhóm "${d.name}" đã đủ 50 người.`;
        members[me.key] = me.name;
      } else {
        if (!members[me.key]) return `Bạn chưa ở trong nhóm "${d.name}".`;
        delete members[me.key];
      }
      tx.set(ref, { storeCode: ctx.storeCode, slug, name: d.name, members, updatedAt: ctx.now });
      return cmd.kind === 'join' ? `✅ ${me.name} đã vào nhóm "${d.name}" (${Object.keys(members).length} người). Gọi cả nhóm: @${slug} nội dung` : `👋 ${me.name} đã rời nhóm "${d.name}".`;
    });
    return [lineText(out)];
  }
  const call = chat.type !== 'user' ? parseTagCall(text) : null;
  if (call) {
    const s = await fs().doc(`lineTagGroups/${ctx.storeCode}_${call.slug}`).get();
    const d = s.data() as TagGroupDoc | undefined;
    if (!d) return null; // không khớp nhóm nào: im lặng
    const members = Object.entries(d.members || {}).map(([key, name]) => ({ key, name }));
    if (!members.length) return [lineText(`Nhóm "${d.name}" chưa có ai.`)];
    void group;
    return [tagMessage(d.name, members, call.body, me.name)];
  }
  return null;
}

// ───────────────────────── Lịch gửi tin vào nhóm (push, tốn hạn mức) ─────────────────────────
export interface ScheduleDoc {
  storeCode: string;
  name: string;
  time: string; // HH:mm giờ VN
  repeat: 'DAILY' | 'WEEKDAYS' | 'CUSTOM' | 'ONCE';
  days?: number[]; // 0 = CN … 6 = T7
  date?: string; // YYYY-MM-DD khi ONCE
  targetAll: boolean;
  groupIds?: string[];
  text: string;
  active: boolean;
  lastSlot?: string;
  lastResult?: string;
  lastOk?: boolean;
  lastRunAt?: number;
}
/** Đến giờ chưa (thuần): trong 10 phút kể từ giờ hẹn, đúng ngày, và chưa chạy lượt này */
export function scheduleDue(s: Pick<ScheduleDoc, 'time' | 'repeat' | 'days' | 'date' | 'active' | 'lastSlot'>, now: number): string | null {
  if (!s.active || !/^\d{2}:\d{2}$/.test(s.time || '')) return null;
  const today = vnToday(now);
  const dow = new Date(now + 7 * 3600000).getUTCDay();
  if (s.repeat === 'ONCE' && s.date !== today) return null;
  if (s.repeat === 'WEEKDAYS' && (dow === 0 || dow === 6)) return null;
  if (s.repeat === 'CUSTOM' && !(s.days || []).includes(dow)) return null;
  const [h, m] = s.time.split(':').map(Number);
  const mins = vnMinutesOf(now);
  const at = h * 60 + m;
  if (mins < at || mins >= at + 10) return null;
  const slot = `${today}_${s.time}`;
  return s.lastSlot === slot ? null : slot;
}
/** Biến trong nội dung: {ngay} {gio} {kho} {ton_kho} */
export function fillTemplate(text: string, v: { ngay: string; gio: string; kho: string; tonKho: string }): string {
  return String(text || '')
    .replace(/\{(?:ngay|date)\}/g, v.ngay)
    .replace(/\{gio\}/g, v.gio)
    .replace(/\{(?:kho|bot_name|bot)\}/g, v.kho)
    .replace(/\{ton_kho\}/g, v.tonKho);
}
async function stockSummary(storeCode: string, now: number): Promise<string> {
  const snap = await fs().collection('lineCoupons').where('storeCode', '==', storeCode).limit(5000).get();
  const cats = inventory(snap.docs.map((d) => d.data()), now).filter((c) => c.total);
  if (!cats.length) return 'Kho PMH chưa có mã.';
  return cats.map((c) => `• ${c.meta.name}: còn ${c.unused}/${c.total}`).join('\n');
}

export async function runSchedules(now: number): Promise<void> {
  const snap = await fs().collection('lineSchedules').where('active', '==', true).limit(500).get();
  for (const doc of snap.docs) {
    const s = doc.data() as ScheduleDoc;
    const slot = scheduleDue(s, now);
    if (!slot) continue;
    // Ghi lượt trước khi gửi: lỗi giữa chừng cũng không gửi lần hai
    const won = await fs().runTransaction(async (tx) => {
      const cur = (await tx.get(doc.ref)).data() as ScheduleDoc | undefined;
      if (!cur || cur.lastSlot === slot) return false;
      tx.update(doc.ref, { lastSlot: slot, lastRunAt: now, ...(s.repeat === 'ONCE' ? { active: false } : {}) });
      return true;
    });
    if (!won) continue;
    const result = await sendSchedule(s, now).catch((e) => ({ ok: false, text: (e as Error).message }));
    await doc.ref.update({ lastResult: clip(result.text, 300), lastOk: result.ok });
  }
}

async function sendSchedule(s: ScheduleDoc, now: number): Promise<{ ok: boolean; text: string }> {
  const [bot, store, sec] = await Promise.all([loadBot(s.storeCode), loadStore(s.storeCode), loadSecrets(s.storeCode)]);
  if (!sec) return { ok: false, text: 'Bot chưa kết nối' };
  if (!bot?.pushEnabled) return { ok: false, text: 'Bot chưa bật push đặc biệt — không gửi (tránh tốn hạn mức)' };
  const q = fs().collection('lineGroups').where('storeCode', '==', s.storeCode).where('active', '==', true);
  const groups = (await q.limit(100).get()).docs.map((d) => d.data() as GroupDoc).filter((g) => s.targetAll || (s.groupIds || []).includes(g.groupId));
  if (!groups.length) return { ok: false, text: 'Không có nhóm nào để gửi' };
  const d = new Date(now + 7 * 3600000);
  const text = fillTemplate(s.text, {
    ngay: `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`,
    gio: `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`,
    kho: store?.name || bot.botName || s.storeCode,
    tonKho: /\{ton_kho\}/.test(s.text) ? await stockSummary(s.storeCode, now) : '',
  });
  const sent: string[] = [];
  const skipped: string[] = [];
  for (const g of groups) {
    const quota = await getQuota(sec.token);
    const recipients = g.chatType === 'group' ? await groupMemberCount(sec.token, g.groupId) : null;
    const dec = pushDecision({
      botEnabled: !!bot.pushEnabled,
      groupEnabled: !!g.pushEnabled,
      requestEnabled: true,
      quiet: isQuiet(vnMinutesOf(now), store?.quietStart, store?.quietEnd),
      quota,
      recipients,
      reserve: bot.quotaReserve ?? 50,
    });
    if (!dec.ok) {
      skipped.push(`${g.name}: ${dec.reason}`);
      continue;
    }
    try {
      await pushGuarded(sec.token, g.groupId, [lineText(text)]);
      sent.push(g.name);
    } catch (e) {
      skipped.push(`${g.name}: ${(e as Error).message}`);
    }
  }
  logger.info('[lineBot] lịch gửi', { storeCode: s.storeCode, sent: sent.length, skipped: skipped.length });
  return { ok: sent.length > 0, text: [sent.length ? `Đã gửi: ${sent.join(', ')}` : 'Không gửi nhóm nào', ...skipped].join(' · ') };
}
