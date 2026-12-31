/**
 * Webhook LINE của Bot Kho: https://asia-southeast1-<dự án>.cloudfunctions.net/lineWebhook?s=<mã kho>
 *
 * - Kiểm chữ ký bằng Channel Secret của đúng kho; sai chữ ký thì từ chối.
 * - Mỗi sự kiện xử lý một lần (lineEvents/{webhookEventId}) dù LINE gửi lại.
 * - CHỈ trả lời bằng reply (miễn phí). Không có push nào trong tệp này.
 * - Bot không tag ai: luôn liệt kê tên bằng chữ.
 */
import { FieldPath, FieldValue, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { onRequest } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  HELP_TEXT,
  applyRead,
  applyReply,
  approvalFlex,
  clip,
  decide,
  deadlineText,
  featureOf,
  lineText,
  linkFlex,
  listText,
  newCode,
  nudgeText,
  parseCommand,
  parsePostback,
  phaseOf,
  pickRequestForReply,
  progressText,
  requestFlex,
  splitMentions,
  verifySignature,
  type ApprovalDoc,
  type Command,
  type Mentionee,
  type RequestDoc,
  type Target,
} from './core';
import { groupMemberCount, groupName, reply } from './line';
import { answer, praiseFor, praiseImage, salesInText } from './assistant';
import { adminRoleOf, handlePmhPostback, handlePmhText, setFilterNames } from './coupons';
import { webAfterLink, webFirstGuide } from './pmhWeb';
import { handleTagText, keywordListText, keywordReply } from './extras';
import {
  REGION,
  STORE_RE,
  botChatUrl,
  featuresOf,
  fs,
  groupDocId,
  isManagerUser,
  linkPageUrl,
  loadBot,
  loadGroup,
  loadSecrets,
  loadUser,
  memberDocId,
  memberName,
  notifyApp,
  touchMember,
  type AppUser,
  type GroupDoc,
  type MemberDoc,
} from './store';
import { aiReady, batchOpen, captureMessage, requestFlush } from './inbox';
import { understand, wantsAI } from './nlu';
import { aiChat, countActivity } from './chat';

const MIN = 60000;
/** Sau hạn bao lâu vẫn còn nhắc ghép "đã hết hạn" khi có người nhắn */
const AFTER_WINDOW = 3 * 60 * MIN;

type Chat = { type: 'group' | 'room' | 'user'; id: string };
interface LineEvent {
  type: string;
  webhookEventId?: string;
  timestamp?: number;
  replyToken?: string;
  source?: { type: 'group' | 'room' | 'user'; groupId?: string; roomId?: string; userId?: string };
  message?: { type: string; id?: string; text?: string; fileName?: string; fileSize?: number; contentProvider?: { type?: string }; quotedMessageId?: string; mention?: { mentionees?: Mentionee[] } };
  postback?: { data?: string };
  joined?: { members?: { type: string; userId?: string }[] };
}
interface Ctx {
  storeCode: string;
  token: string;
  now: number;
}

// Mọi tin nhắn trong mọi nhóm LINE của 1000 kho đều đi qua đây: 5 máy là quá ít lúc cao điểm
// 512MiB: đủ cho bộ đọc chữ trong ảnh (tesseract, chạy ngay trong máy chủ)
export const lineWebhook = onRequest({ ...REGION, maxInstances: 30, timeoutSeconds: 60, memory: '512MiB' }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(200).send('Bot LINE Kho — Nhắc việc');
    return;
  }
  const storeCode = String(req.query.s || '');
  if (!STORE_RE.test(storeCode)) {
    res.status(404).send('');
    return;
  }
  const sec = await loadSecrets(storeCode);
  if (!sec) {
    res.status(404).send('');
    return;
  }
  const raw: Buffer = req.rawBody;
  if (!raw || !verifySignature(sec.secret, raw, req.get('x-line-signature'))) {
    res.status(401).send('');
    return;
  }
  let events: LineEvent[] = [];
  try {
    events = (JSON.parse(raw.toString('utf8')) as { events?: LineEvent[] }).events || [];
  } catch {
    res.status(400).send('');
    return;
  }
  const ctx: Ctx = { storeCode, token: sec.token, now: Date.now() };
  for (const ev of events) {
    try {
      if (!(await firstTime(ev))) continue;
      await handleEvent(ctx, ev);
    } catch (e) {
      logger.error('[lineBot] lỗi xử lý sự kiện', { storeCode, type: ev.type, message: (e as Error).message });
    }
  }
  if (events.length) await fs().doc(`lineBots/${storeCode}`).set({ lastEventAt: ctx.now }, { merge: true }).catch(() => {});
  res.status(200).send('OK');
});

/** Chống xử lý trùng khi LINE gửi lại sự kiện */
async function firstTime(ev: LineEvent): Promise<boolean> {
  if (!ev.webhookEventId) return true;
  try {
    await fs().doc(`lineEvents/${ev.webhookEventId}`).create({ at: Date.now(), type: ev.type });
    return true;
  } catch {
    return false;
  }
}

function chatOf(ev: LineEvent): Chat | null {
  const s = ev.source;
  if (!s) return null;
  if (s.type === 'group' && s.groupId) return { type: 'group', id: s.groupId };
  if (s.type === 'room' && s.roomId) return { type: 'room', id: s.roomId };
  if (s.type === 'user' && s.userId) return { type: 'user', id: s.userId };
  return null;
}

async function handleEvent(ctx: Ctx, ev: LineEvent) {
  const chat = chatOf(ev);
  if (!chat) return;
  if (ev.type === 'join') {
    await registerGroup(ctx, chat); // vào nhóm im lặng, không chào (không tốn tin)
    return;
  }
  if (ev.type === 'leave') {
    if (chat.type !== 'user') await fs().doc(`lineGroups/${groupDocId(ctx.storeCode, chat.id)}`).set({ active: false, leftAt: ctx.now }, { merge: true });
    return;
  }
  if (ev.type === 'memberJoined') {
    for (const m of ev.joined?.members || []) if (m.userId) await touchMember(ctx.storeCode, ctx.token, m.userId, chat, ctx.now);
    return;
  }
  const userId = ev.source?.userId;
  if (!userId) return;
  let group: GroupDoc | null = null;
  if (chat.type !== 'user') {
    group = (await loadGroup(ctx.storeCode, chat.id)) || (await registerGroup(ctx, chat));
    if (group.active === false) group = await registerGroup(ctx, chat); // bot được mời lại
  }
  const member = await touchMember(ctx.storeCode, ctx.token, userId, chat, ctx.now);
  const me: Sender = { key: userId, name: memberName(member), member };
  // Đếm số tin mỗi người nhắn trong từng nhóm (chỉ đếm, không lưu nội dung) để trợ lý trả lời "hôm nay tôi nhắn ở nhóm nào"
  if (ev.type === 'message' && chat.type !== 'user') {
    await countActivity(ctx.storeCode, ctx.now, chat.id, userId, me.name, member.uid || null).catch((e) =>
      logger.warn('[lineBot] đếm tin lỗi', { storeCode: ctx.storeCode, message: (e as Error).message }),
    );
  }

  if (ev.type === 'postback' && ev.replyToken) {
    await handlePostback(ctx, chat, group, me, ev.postback?.data || '', ev.replyToken);
    return;
  }
  if (ev.type !== 'message' || !ev.message || !ev.replyToken) return;
  const msg = ev.message;
  const replyToken = ev.replyToken;
  const f = featuresOf(group);
  if (msg.type !== 'text') {
    // Quản lý chuyển tiếp ảnh / tệp cho bot trong chat riêng: vào Hộp triển khai
    if (chat.type === 'user' && (await handleDirect(ctx, chat, me, msg, replyToken, '', false))) return;
    if (chat.type !== 'user' && f.capture) await groupCapture(ctx, chat, group, me, msg);
    if (msg.type === 'image' && msg.id) {
      // Ảnh báo cáo bán hàng: đọc chữ ngay trong máy chủ rồi khen; không lưu ảnh. Ảnh khác: im lặng.
      // Nhóm bật "Chỉ trả lời khi được tag": ảnh không tag được bot nên không khen.
      if (group && (!f.praise || f.tagOnly)) return;
      const text = await praiseImage(ctx, me, msg.id);
      if (text) await reply(ctx.token, replyToken, [lineText(text)]);
    }
    return;
  }
  const mentionees = msg.mention?.mentionees || [];
  const split = splitMentions(msg.text || '', mentionees);
  const cmd = parseCommand(split.text, ctx.now);
  if (cmd) {
    await handleCommand(ctx, chat, group, me, cmd, split, replyToken);
    return;
  }
  // Nhóm bật "Tự thu": lưu im lặng mọi tin để AI lọc thành nháp triển khai (AI tự bỏ tin không phải triển khai)
  if (chat.type !== 'user' && f.capture) await groupCapture(ctx, chat, group, me, msg);
  const rawText = msg.text || '';
  // /tenloc: tên / mã NV để bot lọc mã PMH đứng tên mình
  const tenloc = split.text.trim().match(/^[./!#]\s*ten\s*loc(?:\s+([\s\S]*))?$/i) || split.text.trim().normalize('NFC').match(/^[./!#]\s*tên\s*lọc(?:\s+([\s\S]*))?$/i);
  if (tenloc) {
    await reply(ctx.token, replyToken, [lineText(await setFilterNames(ctx, me, tenloc[1] || ''))]);
    return;
  }
  // Nhóm vai trò: /nhom …, @tên-nhóm …
  if (f.tagGroups) {
    const tagOut = await handleTagText(ctx, chat, group, me, rawText);
    if (tagOut) {
      await reply(ctx.token, replyToken, tagOut);
      return;
    }
  }
  // PMH / Coupon: tk, cp, form xin mã, huy, tra mã, lọc, csd, DUYỆT
  if (await handlePmhText(ctx, chat, group, me, rawText, replyToken)) return;
  // Chat BOT: danh sách từ khoá / trả lời theo từ khoá
  let kw: unknown[] | null = null;
  if (f.keywords) {
    const t = split.text.trim().toLowerCase();
    if (/^[./!#]?(dsbc|tukhoa|tu khoa|từ khoá|từ khóa)$/.test(t)) {
      const list = await keywordListText(ctx, t.endsWith('dsbc'));
      if (list) {
        await reply(ctx.token, replyToken, [lineText(list)]);
        return;
      }
    }
    kw = await keywordReply(ctx, split.text);
  }
  if (chat.type === 'user') {
    // Quản lý chuyển tiếp triển khai → Hộp triển khai. Câu ngắn nói với trợ lý ("nhắc tôi 15h…") vẫn do trợ lý trả lời.
    if (await handleDirect(ctx, chat, me, msg, replyToken, split.text, !!kw)) return;
    if (kw) {
      await reply(ctx.token, replyToken, kw);
      return;
    }
    // Lệnh rõ ràng (nhắc giờ, xin nghỉ, ca, việc, sản phẩm, báo số): trợ lý có sẵn làm ngay, miễn phí.
    // Mọi câu còn lại: Claude trả lời nếu kho đã cài khoá AI.
    if (wantsAI(split.text, ctx.now)) {
      const ai = await aiChat(ctx, me, split.text, { inGroup: false, canSave: true });
      if (ai?.save) {
        await captureDm(ctx, chat, me, msg, replyToken);
        return;
      }
      if (ai) {
        await reply(ctx.token, replyToken, [lineText(ai.text)]);
        return;
      }
    }
    await reply(ctx.token, replyToken, [lineText(await answer(ctx, me, split.text, false))]);
    return;
  }
  const praiseOn = f.praise;
  const tagged = mentionees.some((m) => m.isSelf);
  // Gọi bot trong nhóm: tag bot (hoặc "bot ơi …" khi nhóm tắt "Chỉ trả lời khi được tag")
  if (praiseOn && (tagged || (!f.tagOnly && /^\s*(bot|trợ lý|tro ly)\s*(ơi|oi)\b/i.test(split.text)))) {
    const hit = salesInText(split.text);
    const p = hit ? await praiseFor(ctx, me, hit, false) : null;
    const ai = p ? null : await aiChat(ctx, me, split.text, { inGroup: true, groupName: group?.name || null, canSave: false });
    await reply(ctx.token, replyToken, [lineText(p || ai?.text || (await answer(ctx, me, split.text, true)))]);
    return;
  }
  // Báo kết quả bán hàng bằng chữ: khen ngay (vẫn ghi nhận là câu trả lời cho yêu cầu đang mở nếu có).
  // Nhóm bật "Chỉ trả lời khi được tag": không tự khen.
  const lead: Lead[] = [...(kw || [])];
  const sales = praiseOn && !f.tagOnly ? salesInText(split.text) : null;
  if (sales) {
    const p = await praiseFor(ctx, me, sales, false);
    if (p) lead.push(p);
  }
  await handleChatter(ctx, chat, group!, me, rawText, msg.quotedMessageId || null, replyToken, lead);
}

async function groupCapture(ctx: Ctx, chat: Chat, group: GroupDoc | null, me: Sender, msg: NonNullable<LineEvent['message']>) {
  await captureMessage({ storeCode: ctx.storeCode, token: ctx.token, now: ctx.now, src: 'group', chatId: chat.id, chatName: group?.name || 'Nhóm LINE', byKey: me.key, byName: me.name, byUid: me.member.uid || null, message: msg }).catch((e) =>
    logger.error('[lineBot] tự thu lỗi', { storeCode: ctx.storeCode, message: (e as Error).message }),
  );
}

/** Câu ngắn một dòng mà trợ lý hiểu được (nhắc giờ, xin nghỉ, ca, việc, sản phẩm, chào…): để trợ lý trả lời. */
function forAssistant(text: string, now: number): boolean {
  const t = text.trim();
  if (!t || t.includes('\n') || t.length > 120) return false;
  const k = understand(t, now).kind;
  return k !== 'unknown' && k !== 'sales';
}

/**
 * Chat riêng với bot. Quản lý (đã liên kết app): tin chữ / ảnh / tệp chuyển tiếp vào Hộp triển khai
 * (trả true). Người khác, hoặc câu ngắn nói với trợ lý khi không đang chuyển tiếp: trả false để trợ lý xử lý.
 * Bot chỉ trả lời tin đầu của mỗi lượt (không làm phiền khi chuyển tiếp nhiều tin).
 */
async function handleDirect(ctx: Ctx, chat: Chat, me: Sender, msg: NonNullable<LineEvent['message']>, replyToken: string, text: string, botAnswers = false): Promise<boolean> {
  if (!me.member.uid) return false;
  const user = await loadUser(me.member.uid);
  if (!isManagerUser(user, ctx.storeCode)) return false;
  if (msg.type === 'text' && !(await batchOpen(ctx.storeCode, chat.id))) {
    if (botAnswers || forAssistant(text, ctx.now)) return false;
    // Tin ngắn khi đã cài AI: để Claude phân biệt câu hỏi / trò chuyện với tin triển khai chuyển tiếp
    const t = text.trim();
    if (t.length <= 400 && t.split('\n').length < 5 && (await aiReady(ctx.storeCode))) return false;
  }
  if (msg.type !== 'text' && msg.type !== 'image' && msg.type !== 'file') return false;
  return captureDm(ctx, chat, me, msg, replyToken, user!);
}

/** Đưa tin chat riêng của quản lý vào Hộp triển khai; trả lời "📥 Đã nhận" ở tin đầu mỗi lượt */
async function captureDm(ctx: Ctx, chat: Chat, me: Sender, msg: NonNullable<LineEvent['message']>, replyToken: string, known?: AppUser): Promise<boolean> {
  const user = known || (me.member.uid ? await loadUser(me.member.uid) : null);
  if (!user) return false;
  const before = await captureMessage({ storeCode: ctx.storeCode, token: ctx.token, now: ctx.now, src: 'dm', chatId: chat.id, chatName: `Chuyển tiếp · ${user.fullName || me.name}`, byKey: me.key, byName: user.fullName || me.name, byUid: user.uid, message: msg });
  if (before === null) {
    if (msg.type === 'image' || msg.type === 'file') await reply(ctx.token, replyToken, [lineText('⚠️ Bot chưa tải được ảnh / tệp này (quá lớn hoặc đã hết hạn). Gửi lại giúp mình nhé.')]);
    return true;
  }
  if (before > 0) return true; // đang trong một lượt chuyển tiếp: im lặng
  const ai = await aiReady(ctx.storeCode);
  await reply(ctx.token, replyToken, [
    lineText(
      [
        '📥 Đã nhận. Chuyển tiếp tiếp các tin khác nếu còn.',
        'Khoảng 2 phút sau tin cuối, bot đọc và tạo NHÁP trong app (Bot LINE › Hộp triển khai). Gõ /xong để đọc ngay.',
        ai ? '' : '⚠️ Kho chưa cài khoá AI: tin vẫn được lưu thành nháp để soạn tay. Cài ở app: Bot LINE › Cài đặt AI.',
      ]
        .filter(Boolean)
        .join('\n'),
    ),
  ]);
  return true;
}

/** Tin ghép vào câu trả lời: chữ, hoặc tin LINE dựng sẵn (ảnh, thẻ) */
type Lead = string | unknown;
const toMsg = (x: Lead) => (typeof x === 'string' ? lineText(x) : x);

interface Sender {
  key: string; // lineUserId
  name: string;
  member: MemberDoc;
}

async function registerGroup(ctx: Ctx, chat: Chat): Promise<GroupDoc> {
  if (chat.type === 'user') throw new Error('not a group');
  const ref = fs().doc(`lineGroups/${groupDocId(ctx.storeCode, chat.id)}`);
  const cur = (await ref.get()).data() as GroupDoc | undefined;
  const name = chat.type === 'group' ? (await groupName(ctx.token, chat.id)) || cur?.name || 'Nhóm LINE' : cur?.name || 'Phòng chat';
  const count = chat.type === 'group' ? await groupMemberCount(ctx.token, chat.id) : null;
  const doc: GroupDoc = {
    storeCode: ctx.storeCode,
    groupId: chat.id,
    chatType: chat.type,
    name,
    active: true,
    features: cur?.features || {},
    pushEnabled: cur?.pushEnabled || false,
    memberCount: count ?? cur?.memberCount ?? null,
    joinedAt: cur?.joinedAt || ctx.now,
    lastEventAt: ctx.now,
  };
  await ref.set(doc, { merge: true });
  return doc;
}

// ───────────────────────── Lệnh ─────────────────────────
async function handleCommand(ctx: Ctx, chat: Chat, group: GroupDoc | null, me: Sender, cmd: Command, split: ReturnType<typeof splitMentions>, replyToken: string) {
  const say = (t: string) => reply(ctx.token, replyToken, [lineText(t)]);
  const inGroup = chat.type !== 'user';
  const feature = featureOf(cmd);
  if (feature && inGroup && group && !featuresOf(group)[feature]) {
    logger.info('[lineBot] tính năng đã tắt trong nhóm', { storeCode: ctx.storeCode, group: chat.id, feature });
    return; // im lặng như bot không có lệnh này
  }
  const needsGroup = ['request', 'send', 'list', 'progress', 'nudge', 'close', 'approval'].includes(cmd.kind);
  if (needsGroup && !inGroup) {
    await say('Lệnh này dùng trong nhóm LINE có bot. Trong chat riêng, bạn dùng được /ghi, /viec, /lienket, /id, /hd.');
    return;
  }

  switch (cmd.kind) {
    case 'help':
      await reply(ctx.token, replyToken, [lineText(HELP_TEXT), ...(inGroup ? [] : await webFirstGuide(ctx, me))]);
      return;
    case 'id':
      await say(inGroup ? `🆔 ${group?.name || 'Nhóm'}\nGroup ID: ${chat.id}` : `🆔 LINE User ID của bạn:\n${me.key}`);
      return;
    case 'join':
      await say(`👋 Đã ghi nhận ${me.name}${inGroup ? ` trong nhóm “${group?.name}”` : ''}.`);
      return;
    case 'flush': {
      if (!isManagerUser(await loadUser(me.member.uid), ctx.storeCode)) {
        await say('Lệnh /xong dành cho quản lý của kho (đã liên kết tài khoản app).');
        return;
      }
      const n = await requestFlush(ctx.storeCode, chat.id);
      await say(n ? `⏳ Đang đọc ${n} tin. Khoảng 1 phút nữa nháp có trong app (Bot LINE › Hộp triển khai).` : 'Không có tin nào đang chờ đọc. Chuyển tiếp tin triển khai cho bot trước nhé.');
      return;
    }
    case 'link':
      await handleLink(ctx, me, cmd.code, inGroup, replyToken);
      return;
    case 'request':
      await createRequest(ctx, chat, group!, me, cmd, split, replyToken);
      return;
    case 'send':
      await sendDraft(ctx, chat, group!, me, cmd.code, replyToken);
      return;
    case 'list': {
      const open = await openRequests(ctx.storeCode, chat.id);
      await say(listText(open, ctx.now));
      return;
    }
    case 'progress':
    case 'nudge':
    case 'close': {
      const r = await findRequest(ctx.storeCode, chat.id, cmd.code);
      if (!r) {
        await say(cmd.code ? `Không tìm thấy yêu cầu mã ${cmd.code} trong nhóm này.` : 'Nhóm chưa có yêu cầu nào đang mở. Gõ /ds để xem.');
        return;
      }
      if (cmd.kind === 'progress') await say(progressText(r, ctx.now));
      else if (cmd.kind === 'nudge') await say(nudgeText(r, ctx.now) || `🎉 Mọi người đã phản hồi đủ cho “${clip(r.title, 60)}”.`);
      else await say(await closeRequest(ctx, r, me));
      return;
    }
    case 'task':
      await say(await createTask(ctx, group, me, cmd, split));
      return;
    case 'approval':
      await createApproval(ctx, chat, me, cmd.body, replyToken);
      return;
    case 'note': {
      const ref = fs().collection('lineNotes').doc();
      await ref.set({
        storeCode: ctx.storeCode,
        chatId: chat.id,
        chatType: chat.type,
        chatName: group?.name || 'Chat riêng',
        text: clip(cmd.body, 1000),
        byKey: me.key,
        byName: me.name,
        byUid: me.member.uid || null,
        createdAt: ctx.now,
      });
      await say(`📝 Đã ghi nhanh (mã ${ref.id.slice(0, 6)}). Xem trong app: Công việc › Bot LINE › Ghi nhanh.`);
      return;
    }
    case 'noteList': {
      const snap = await fs().collection('lineNotes').where('storeCode', '==', ctx.storeCode).where('chatId', '==', chat.id).orderBy('createdAt', 'desc').limit(10).get();
      if (snap.empty) {
        await say('📝 Chưa có ghi chú nào ở đây.');
        return;
      }
      const rows = snap.docs.map((d, i) => {
        const n = d.data() as { text: string; byName: string; createdAt: number };
        return `${i + 1}. ${clip(n.text, 120)} — ${n.byName}, ${deadlineText(n.createdAt, ctx.now)}`;
      });
      await say(['📝 10 GHI CHÚ GẦN NHẤT', ...rows].join('\n'));
      return;
    }
  }
}

/** Danh sách người nhận: người được tag; không tag ai (hoặc tag @All) thì lấy thành viên bot đã biết trong nhóm */
async function resolveTargets(ctx: Ctx, groupId: string, me: Sender, split: ReturnType<typeof splitMentions>): Promise<{ targets: Target[]; openAudience: boolean }> {
  const roster = async () => {
    const snap = await fs().collection('lineMembers').where('storeCode', '==', ctx.storeCode).where('groups', 'array-contains', groupId).limit(300).get();
    return snap.docs.map((d) => d.data() as MemberDoc);
  };
  const out = new Map<string, Target>();
  if (split.people.length && !split.all) {
    let list: MemberDoc[] | null = null;
    for (const p of split.people) {
      if (p.userId) {
        if (p.userId === me.key) continue;
        const snap = await fs().doc(`lineMembers/${memberDocId(ctx.storeCode, p.userId)}`).get();
        let m = snap.exists ? (snap.data() as MemberDoc) : null;
        if (!m) m = await touchMember(ctx.storeCode, ctx.token, p.userId, { type: 'group', id: groupId }, ctx.now);
        out.set(p.userId, { key: p.userId, name: memberName(m, p.name), uid: m.uid || null });
        continue;
      }
      // LINE không gửi kèm mã người được tag: thử khớp theo tên với thành viên đã biết, không được thì giữ theo tên
      list = list || (await roster());
      const hit = list.find((m) => m.lineName && m.lineName.trim() === p.name.trim());
      if (hit && hit.lineUserId !== me.key) out.set(hit.lineUserId, { key: hit.lineUserId, name: memberName(hit), uid: hit.uid || null });
      else if (!hit) out.set(`n:${p.name}`, { key: `n:${p.name}`, name: p.name, uid: null });
    }
    return { targets: [...out.values()], openAudience: false };
  }
  for (const m of await roster()) if (m.lineUserId !== me.key) out.set(m.lineUserId, { key: m.lineUserId, name: memberName(m), uid: m.uid || null });
  return { targets: [...out.values()], openAudience: out.size === 0 };
}

async function uniqueCode(storeCode: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = newCode(4);
    const dup = await fs().collection('lineRequests').where('storeCode', '==', storeCode).where('code', '==', code).limit(1).get();
    if (dup.empty) return code;
  }
  return newCode(6);
}

async function createRequest(ctx: Ctx, chat: Chat, group: GroupDoc, me: Sender, cmd: Extract<Command, { kind: 'request' }>, split: ReturnType<typeof splitMentions>, replyToken: string) {
  if (featuresOf(group).managersOnly) {
    const u = await loadUser(me.member.uid);
    if (!isManagerUser(u, ctx.storeCode)) {
      await reply(ctx.token, replyToken, [lineText('⛔ Nhóm này chỉ cho quản lý của kho (đã liên kết tài khoản app) tạo yêu cầu.')]);
      return;
    }
  }
  const { targets, openAudience } = await resolveTargets(ctx, chat.id, me, split);
  const ref = fs().collection('lineRequests').doc();
  const req: RequestDoc = {
    id: ref.id,
    code: await uniqueCode(ctx.storeCode),
    storeCode: ctx.storeCode,
    groupId: chat.id,
    groupName: group.name,
    mode: cmd.mode,
    title: clip(cmd.title, 120),
    body: clip(cmd.body, 1500),
    deadline: cmd.deadline ?? ctx.now + 60 * MIN,
    durationMin: null,
    openedAt: ctx.now,
    createdAt: ctx.now,
    createdByKey: me.key,
    createdByName: me.name,
    createdByUid: me.member.uid || null,
    targets,
    targetUids: [...new Set(targets.map((t) => t.uid).filter((u): u is string => !!u))],
    openAudience,
    answers: {},
    status: 'open',
    cardMessageIds: [],
    push: false,
    reminded: {},
    closedAt: null,
  };
  await ref.set(req);
  await markActive(ctx.storeCode, chat.id, req.deadline);
  const ids = await reply(ctx.token, replyToken, [requestFlex(req, ctx.now)]);
  if (ids.length) await ref.update({ cardMessageIds: ids });
  await notifyTargets(ctx, req);
}

/** Gửi bản nháp tạo trong app vào nhóm: "/gui MÃ" */
async function sendDraft(ctx: Ctx, chat: Chat, group: GroupDoc, me: Sender, code: string, replyToken: string) {
  const say = (t: string) => reply(ctx.token, replyToken, [lineText(t)]);
  const snap = await fs().collection('lineRequests').where('storeCode', '==', ctx.storeCode).where('code', '==', code).limit(60).get();
  const doc = snap.docs.find((d) => (d.data() as RequestDoc).status === 'draft');
  if (doc && (doc.data() as MultiRequest).multi) {
    await sendMulti(ctx, chat, group, me, { ...(doc.data() as MultiRequest), id: doc.id }, snap.docs.map((x) => x.data() as RequestDoc), replyToken);
    return;
  }
  if (!doc) {
    const other = snap.docs[0]?.data() as RequestDoc | undefined;
    await say(other ? `Yêu cầu ${code} đã được gửi trước đó. Gõ /tiendo ${code} để xem.` : `Không tìm thấy bản nháp mã ${code}.`);
    return;
  }
  const d = doc.data() as RequestDoc;
  if (d.groupId && d.groupId !== chat.id) {
    await say(`Mã ${code} được tạo cho nhóm “${d.groupName || 'khác'}”. Hãy gửi đúng nhóm, hoặc sửa nhóm trong app.`);
    return;
  }
  const deadline = d.durationMin ? ctx.now + d.durationMin * MIN : d.deadline;
  if (deadline < ctx.now + MIN) {
    await say(`Hạn của yêu cầu ${code} đã qua. Mở app để đặt lại hạn rồi gửi lại.`);
    return;
  }
  const patch = { status: 'open' as const, groupId: chat.id, groupName: group.name, deadline, openedAt: ctx.now, sentByKey: me.key, sentByName: me.name };
  const ok = await fs().runTransaction(async (tx) => {
    const cur = (await tx.get(doc.ref)).data() as RequestDoc;
    if (cur.status !== 'draft') return false;
    tx.update(doc.ref, patch);
    return true;
  });
  if (!ok) return;
  const req = { ...d, ...patch };
  await markActive(ctx.storeCode, chat.id, deadline);
  const ids = await reply(ctx.token, replyToken, [requestFlex(req, ctx.now)]);
  if (ids.length) await doc.ref.update({ cardMessageIds: ids });
  await notifyTargets(ctx, req);
}

type MultiRequest = RequestDoc & { multi?: boolean; draftId?: string | null };

/**
 * Thẻ gửi được vào nhiều nhóm (tạo từ Hộp triển khai): mỗi nhóm gõ "/gui MÃ" thì bot tạo một yêu cầu riêng cho nhóm đó,
 * cùng mã, người nhận là thành viên bot đã biết trong nhóm. Gửi lại trong cùng nhóm thì không tạo trùng.
 */
async function sendMulti(ctx: Ctx, chat: Chat, group: GroupDoc, me: Sender, tpl: MultiRequest, siblings: RequestDoc[], replyToken: string) {
  const say = (t: string) => reply(ctx.token, replyToken, [lineText(t)]);
  if (siblings.some((r) => r.groupId === chat.id && r.status !== 'draft' && r.status !== 'cancelled')) {
    await say(`Thẻ ${tpl.code} đã có trong nhóm này. Gõ /tiendo ${tpl.code} để xem ai đã xác nhận.`);
    return;
  }
  if (tpl.deadline < ctx.now + MIN) {
    await say(`Hạn của thẻ ${tpl.code} đã qua. Mở app tạo lại thẻ từ Hộp triển khai.`);
    return;
  }
  const { targets, openAudience } = await resolveTargets(ctx, chat.id, me, { text: '', people: [], all: false });
  const ref = fs().doc(`lineRequests/${tpl.id}_${chat.id}`.slice(0, 1400));
  const req: MultiRequest = {
    ...tpl,
    id: ref.id,
    multi: false,
    groupId: chat.id,
    groupName: group.name,
    status: 'open',
    openedAt: ctx.now,
    createdAt: ctx.now,
    targets,
    targetUids: [...new Set(targets.map((t) => t.uid).filter((u): u is string => !!u))],
    openAudience,
    answers: {},
    cardMessageIds: [],
    reminded: {},
    closedAt: null,
  };
  try {
    await ref.create({ ...req, parentId: tpl.id, sentByKey: me.key, sentByName: me.name });
  } catch {
    return; // hai lệnh cùng lúc trong một nhóm: lệnh kia đã gửi
  }
  await markActive(ctx.storeCode, chat.id, req.deadline);
  const ids = await reply(ctx.token, replyToken, [requestFlex(req, ctx.now)]);
  if (ids.length) await ref.update({ cardMessageIds: ids });
  await notifyTargets(ctx, req);
}

/** Nhóm đang có yêu cầu mở tới lúc nào (+3 giờ nhắc sau hạn): tin nhắn thường chỉ tra yêu cầu khi còn trong khoảng này */
async function markActive(storeCode: string, groupId: string, deadline: number) {
  const ref = fs().doc(`lineGroups/${groupDocId(storeCode, groupId)}`);
  await fs().runTransaction(async (tx) => {
    const cur = ((await tx.get(ref)).data() as { activeUntil?: number } | undefined)?.activeUntil || 0;
    if (deadline + AFTER_WINDOW > cur) tx.set(ref, { activeUntil: deadline + AFTER_WINDOW }, { merge: true });
  });
}

/** Thông báo app (miễn phí) cho người nhận đã liên kết */
async function notifyTargets(ctx: Ctx, req: RequestDoc) {
  const uids = req.targetUids.filter((u) => u !== req.createdByUid);
  if (!uids.length) return;
  await notifyApp(uids, ctx.storeCode, {
    title: `📌 ${req.mode === 'ack' ? 'Cần xác nhận' : 'Yêu cầu mới'} · ${clip(req.title, 80)}`,
    body: `${req.createdByName} · nhóm “${req.groupName || 'LINE'}” · Hạn ${deadlineText(req.deadline, ctx.now)}. Trả lời trong LINE hoặc ngay trong app.`,
    link: `linereq:${req.id}`,
    level: 'high',
  });
}

async function openRequests(storeCode: string, groupId: string): Promise<RequestDoc[]> {
  const snap = await fs().collection('lineRequests').where('storeCode', '==', storeCode).where('groupId', '==', groupId).where('status', '==', 'open').limit(30).get();
  return snap.docs.map((d) => ({ ...(d.data() as RequestDoc), id: d.id })).sort((a, b) => (b.openedAt || b.createdAt) - (a.openedAt || a.createdAt));
}

/** Theo mã (mọi trạng thái, trong nhóm này); không có mã thì lấy yêu cầu mở gần nhất */
async function findRequest(storeCode: string, groupId: string, code: string | null): Promise<RequestDoc | null> {
  if (code) {
    const snap = await fs().collection('lineRequests').where('storeCode', '==', storeCode).where('code', '==', code).limit(5).get();
    const list = snap.docs.map((d) => ({ ...(d.data() as RequestDoc), id: d.id })).filter((r) => r.groupId === groupId && r.status !== 'draft');
    return list.sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  }
  return (await openRequests(storeCode, groupId))[0] || null;
}

async function closeRequest(ctx: Ctx, r: RequestDoc, me: Sender): Promise<string> {
  if (r.status !== 'open') return `Yêu cầu ${r.code} đã đóng.\n\n${progressText(r, ctx.now)}`;
  let allowed = r.createdByKey === me.key || (!!me.member.uid && r.createdByUid === me.member.uid);
  if (!allowed) allowed = isManagerUser(await loadUser(me.member.uid), ctx.storeCode);
  if (!allowed) return '⛔ Chỉ người tạo yêu cầu hoặc quản lý của kho (đã liên kết) mới đóng được.';
  await fs().doc(`lineRequests/${r.id}`).update({ status: 'closed', closedAt: ctx.now, closedByName: me.name });
  return `🔒 ${me.name} đã đóng yêu cầu.\n\n${progressText({ ...r, status: 'closed' }, ctx.now)}`;
}

// ───────────────────────── Tin nhắn thường trong nhóm ─────────────────────────
async function handleChatter(ctx: Ctx, chat: Chat, group: GroupDoc, me: Sender, text: string, quotedMessageId: string | null, replyToken: string, lead: Lead[] = []) {
  const activeUntil = (group as GroupDoc & { activeUntil?: number }).activeUntil || 0;
  if (ctx.now > activeUntil) {
    // nhóm không có yêu cầu nào gần đây: không tra, không lưu tin
    if (lead.length) await reply(ctx.token, replyToken, lead.map(toMsg));
    return;
  }
  const open = await openRequests(ctx.storeCode, chat.id);
  const id = pickRequestForReply(open, me.key, me.name, quotedMessageId);
  if (id) {
    const r = open.find((x) => x.id === id)!;
    const res = applyReply(r, me.key, me.name, text, ctx.now);
    if (res) {
      const answer = { ...res.answer, uid: res.target.uid || me.member.uid || null };
      await fs().doc(`lineRequests/${r.id}`).update(new FieldPath('answers', res.key), answer);
      r.answers = { ...r.answers, [res.key]: answer };
    }
  }
  await piggybackNudge(ctx, chat, group, open, replyToken, lead);
}

/**
 * Nhắc ghép (miễn phí): gần hạn hoặc vừa quá hạn, lần đầu có người nhắn / bấm nút trong nhóm thì bot trả lời
 * kèm danh sách chưa phản hồi. Mỗi giai đoạn chỉ nhắc một lần cho mỗi yêu cầu.
 */
async function piggybackNudge(ctx: Ctx, chat: Chat, group: GroupDoc, open: RequestDoc[] | null, replyToken: string, lead: Lead[] = []): Promise<boolean> {
  const sendLead = async () => {
    if (lead.length) await reply(ctx.token, replyToken, lead.map(toMsg));
    return false;
  };
  if (!featuresOf(group).nudge) return sendLead();
  const activeUntil = (group as GroupDoc & { activeUntil?: number }).activeUntil || 0;
  if (ctx.now > activeUntil) return sendLead();
  const opens = open || (await openRequests(ctx.storeCode, chat.id));
  const closedSnap = await fs()
    .collection('lineRequests')
    .where('storeCode', '==', ctx.storeCode)
    .where('groupId', '==', chat.id)
    .where('status', '==', 'closed')
    .where('closedAt', '>=', ctx.now - AFTER_WINDOW)
    .limit(10)
    .get();
  const recentClosed = closedSnap.docs.map((d) => ({ ...(d.data() as RequestDoc), id: d.id }));
  const texts: string[] = [];
  for (const r of [...opens, ...recentClosed]) {
    if (texts.length >= 2) break;
    const phase = r.status === 'closed' ? 'after' : phaseOf(r, ctx.now);
    if (phase === 'early') continue;
    if (phase === 'before' && ctx.now - (r.openedAt || r.createdAt) < 2 * MIN) continue;
    const field = phase === 'before' ? 'nudgeBefore' : 'nudgeAfter';
    if (r.reminded?.[field]) continue;
    // Đóng sớm bằng tay (trước hạn) thì không nhắc "đã hết hạn"
    if (r.status === 'closed' && (r.closedAt || 0) < r.deadline) continue;
    const t = nudgeText(r, ctx.now);
    if (!t) continue;
    const ref = fs().doc(`lineRequests/${r.id}`);
    const won = await claim(ref, `reminded.${field}`, ctx.now);
    if (won) texts.push(t);
  }
  if (!texts.length) return sendLead();
  await reply(ctx.token, replyToken, [...lead, ...texts].slice(0, 5).map(toMsg));
  return true;
}

/** Ghi mốc một lần (giao dịch): hai sự kiện đến cùng lúc thì chỉ một bên nhắc */
async function claim(ref: DocumentReference, field: string, now: number): Promise<boolean> {
  return fs().runTransaction(async (tx: Transaction) => {
    const snap = await tx.get(ref);
    const [a, b] = field.split('.');
    const cur = (snap.data() as Record<string, Record<string, number> | undefined>)?.[a]?.[b];
    if (cur) return false;
    tx.update(ref, { [field]: now });
    return true;
  });
}

// ───────────────────────── Nút bấm ─────────────────────────
async function handlePostback(ctx: Ctx, chat: Chat, group: GroupDoc | null, me: Sender, data: string, replyToken: string) {
  if (await handlePmhPostback(ctx, chat, group, me, data, replyToken)) return;
  const p = parsePostback(data);
  if (!p) return;
  if (p.a === 'apr') {
    await decideApproval(ctx, me, p.id, p.d, replyToken);
    return;
  }
  const ref = fs().doc(`lineRequests/${p.r}`);
  const snap = await ref.get();
  if (!snap.exists) return;
  const r = { ...(snap.data() as RequestDoc), id: snap.id };
  if (r.storeCode !== ctx.storeCode) return;
  if (p.a === 'prog') {
    await reply(ctx.token, replyToken, [lineText(progressText(r, ctx.now))]);
    return;
  }
  // "Đã đọc": ghi nhận im lặng (LINE đã hiện dòng "👁 Đã đọc" của người bấm), không làm loãng nhóm
  const res = applyRead(r, me.key, me.name, ctx.now);
  if (res) {
    const answer = { ...res.answer, uid: res.target.uid || me.member.uid || null };
    await ref.update(new FieldPath('answers', res.key), answer);
    r.answers = { ...r.answers, [res.key]: answer };
  }
  if (group && chat.type !== 'user') await piggybackNudge(ctx, chat, group, null, replyToken);
}

// ───────────────────────── Liên kết tài khoản app ─────────────────────────
const LINK_MAX_FAILS = 5;
const LINK_LOCK_MS = 3600000;

type Linked = { text: string; uid?: string; appName?: string };

/**
 * "/lienket <mã>" (app điền sẵn, người dùng chỉ bấm gửi): liên kết rồi làm tiếp tin PMH vừa nhắn lúc chưa liên kết.
 * "/lienket" không mã, hoặc mã hỏng: chat riêng nhận nút "Liên kết ngay"; trong nhóm được mời sang chat riêng.
 */
async function handleLink(ctx: Ctx, me: Sender, code: string | null, inGroup: boolean, replyToken: string): Promise<void> {
  const say = (text: string, more: unknown[] = []) => reply(ctx.token, replyToken, [lineText(text), ...more].slice(0, 5));
  const card = linkFlex({ url: linkPageUrl(), title: 'Liên kết tài khoản' });
  if (!code) {
    if (inGroup) {
      const bot = await loadBot(ctx.storeCode).catch(() => null);
      return void (await say(`@${me.name}\nLiên kết trong chat riêng với ${bot?.botName || 'bot'}.${bot?.basicId ? `\n👉 ${botChatUrl(bot.basicId, '/lienket')}` : ''}`));
    }
    if (me.member.uid) return void (await say(`🔗 LINE này đang liên kết với tài khoản app “${me.member.appName || me.name}”.`));
    return void (await reply(ctx.token, replyToken, [card]));
  }
  const r = await linkAccount(ctx, me, code);
  if (!r.uid) return void (await say(r.text, inGroup ? [] : [card]));
  if (inGroup) return void (await say(r.text));
  // Liên kết đã xong: phần làm tiếp có lỗi thì vẫn báo liên kết thành công
  const linked: Sender = { ...me, name: r.appName || me.name, member: { ...me.member, uid: r.uid, appName: r.appName } };
  const next = await webAfterLink(ctx, linked).catch((e) => {
    logger.warn('[lineBot] trả lời tiếp sau khi liên kết lỗi', { storeCode: ctx.storeCode, message: (e as Error).message });
    return [];
  });
  await say(r.text, next);
}

async function linkAccount(ctx: Ctx, me: Sender, code: string): Promise<Linked> {
  // Chống dò mã: nhập sai 5 lần thì khoá 1 giờ (tính từ lần sai gần nhất)
  const memberRef = fs().doc(`lineMembers/${memberDocId(ctx.storeCode, me.key)}`);
  const fails = me.member.linkFailAt && ctx.now - me.member.linkFailAt < LINK_LOCK_MS ? me.member.linkFails || 0 : 0;
  if (fails >= LINK_MAX_FAILS) return { text: '⏳ Bạn đã nhập sai mã nhiều lần. Thử lại sau 1 giờ.' };
  const failed = async (msg: string) => {
    await memberRef.set({ linkFails: fails + 1, linkFailAt: ctx.now }, { merge: true }).catch(() => {});
    return { text: msg };
  };
  const ref = fs().doc(`lineLinkCodes/${code}`);
  const snap = await ref.get();
  const d = snap.data() as { uid: string; storeCode: string; name: string; expiresAt: number } | undefined;
  if (!d || d.expiresAt < ctx.now) return failed('❌ Mã liên kết không đúng hoặc đã hết hạn. Trong chat riêng với bot, nhắn /lienket rồi bấm “Liên kết ngay” để lấy mã mới.');
  if (d.storeCode !== ctx.storeCode) return failed('❌ Mã này thuộc kho khác. Hãy dùng bot của kho bạn.');
  const user = await loadUser(d.uid);
  if (!user || user.status !== 'active' || user.storeCode !== ctx.storeCode) return { text: '❌ Tài khoản app chưa hoạt động ở kho này.' };
  const appName = user.fullName || d.name || 'Nhân viên';
  // Bỏ liên kết cũ của tài khoản này (nếu trước đó liên kết với LINE khác)
  const old = await fs().collection('lineMembers').where('storeCode', '==', ctx.storeCode).where('uid', '==', d.uid).limit(5).get();
  const batch = fs().batch();
  for (const o of old.docs) if (o.id !== memberDocId(ctx.storeCode, me.key)) batch.update(o.ref, { uid: null, appName: null });
  batch.set(memberRef, { uid: d.uid, appName, linkedAt: ctx.now, linkFails: 0, linkFailAt: null, pmhWait: FieldValue.delete() }, { merge: true });
  batch.set(fs().doc(`lineLinks/${d.uid}`), { uid: d.uid, storeCode: ctx.storeCode, lineUserId: me.key, lineName: me.member.lineName, linkedAt: ctx.now });
  batch.delete(ref);
  await batch.commit();
  // Yêu cầu đang mở có người này: gắn tài khoản app để họ phản hồi được trong app và nhận thông báo
  const open = await fs().collection('lineRequests').where('storeCode', '==', ctx.storeCode).where('status', '==', 'open').limit(100).get();
  for (const doc of open.docs) {
    const r = doc.data() as RequestDoc;
    if (!r.targets?.some((t) => t.key === me.key)) continue;
    await doc.ref.update({ targets: r.targets.map((t) => (t.key === me.key ? { ...t, uid: d.uid, name: appName } : t)), targetUids: FieldValue.arrayUnion(d.uid) });
  }
  return { text: `✅ Đã liên kết với tài khoản app “${appName}”. Từ nay chỉ cần nhắn bot, không phải liên kết lại.`, uid: d.uid, appName };
}

// ───────────────────────── Giao việc vào app Nhắc việc ─────────────────────────
async function createTask(ctx: Ctx, group: GroupDoc | null, me: Sender, cmd: Extract<Command, { kind: 'task' }>, split: ReturnType<typeof splitMentions>): Promise<string> {
  const by = await loadUser(me.member.uid);
  if (!by || by.status !== 'active' || by.storeCode !== ctx.storeCode) return '🔗 Bạn cần liên kết tài khoản app trước (chỉ một lần): nhắn /lienket trong chat riêng với bot rồi bấm “Liên kết ngay”.';
  const people = split.people.filter((p) => p.userId !== me.key);
  let assignee: AppUser | null = null;
  if (people.length > 1) return '❌ /viec chỉ giao cho một người. Muốn giao cả kho thì không tag ai.';
  if (people.length === 1) {
    const p = people[0];
    let m: MemberDoc | null = null;
    if (p.userId) {
      const s = await fs().doc(`lineMembers/${memberDocId(ctx.storeCode, p.userId)}`).get();
      m = s.exists ? (s.data() as MemberDoc) : null;
    } else {
      const s = await fs().collection('lineMembers').where('storeCode', '==', ctx.storeCode).where('lineName', '==', p.name).limit(1).get();
      m = s.empty ? null : (s.docs[0].data() as MemberDoc);
    }
    assignee = await loadUser(m?.uid);
    if (!assignee || assignee.status !== 'active' || assignee.storeCode !== ctx.storeCode) return `❌ ${p.name} chưa liên kết tài khoản app của kho, chưa giao việc được.`;
  } else if (!isManagerUser(by, ctx.storeCode) && !by.permissions?.assign) {
    return '⛔ Giao việc cho cả kho cần quyền giao việc. Bạn có thể tag một người để giao việc cá nhân.';
  }
  const t = ctx.now;
  const byName = by.fullName || me.name;
  const ref = fs().collection('tasks').doc();
  const base = {
    storeCode: ctx.storeCode,
    title: clip(cmd.title, 200),
    note: `Giao từ nhóm LINE “${group?.name || 'chat riêng'}”.`,
    label: null,
    showAt: null,
    priority: 'normal',
    dueAt: cmd.deadline,
    remindBefore: cmd.deadline ? 30 : null,
    checklist: [],
    requirePhoto: false,
    requireApproval: false,
    completionMode: 'any',
    status: 'open',
    activity: [{ type: 'created', uid: by.uid, name: byName, at: t, note: 'Từ Bot LINE' }],
    seenBy: {},
    completions: {},
    createdBy: by.uid,
    createdByName: byName,
    createdAt: t,
    updatedAt: t,
    templateId: null,
    reminded: {},
    mentions: [],
    source: 'line',
  };
  const data = assignee
    ? { ...base, shared: false, scope: 'personal', assigneeUid: assignee.uid, assigneeName: assignee.fullName || '', groupId: null, role: null, roles: null, department: null, brand: null }
    : { ...base, shared: true, scope: 'store', assigneeUid: null, assigneeName: null, groupId: null, role: null, roles: null, department: null, brand: null };
  await ref.set(data);
  let recipients: string[] = [];
  if (assignee) recipients = [assignee.uid];
  else {
    const all = await fs().collection('users').where('storeCode', '==', ctx.storeCode).where('status', '==', 'active').get();
    recipients = all.docs.map((d) => d.id).filter((u) => u !== by.uid);
  }
  const due = cmd.deadline ? ` · Hạn ${deadlineText(cmd.deadline, t)}` : '';
  await notifyApp(recipients.filter((u) => u !== by.uid), ctx.storeCode, { title: `Việc mới · ${clip(cmd.title, 120)}`, body: `${byName} giao từ nhóm LINE${due}`, link: `task:${ref.id}` });
  return `✅ Đã tạo việc trong app Nhắc việc: “${clip(cmd.title, 100)}”\n👤 ${assignee ? `Giao cho ${assignee.fullName}` : 'Giao cả kho'}${due}`;
}

// ───────────────────────── Xin duyệt ─────────────────────────
async function approversOf(storeCode: string): Promise<{ uid: string; lineUserId: string }[]> {
  const snap = await fs().collection('lineMembers').where('storeCode', '==', storeCode).where('uid', '!=', null).limit(200).get();
  const out: { uid: string; lineUserId: string }[] = [];
  for (const d of snap.docs) {
    const m = d.data() as MemberDoc;
    if (m.uid && isManagerUser(await loadUser(m.uid), storeCode)) out.push({ uid: m.uid, lineUserId: m.lineUserId });
  }
  return out;
}

async function createApproval(ctx: Ctx, chat: Chat, me: Sender, body: string, replyToken: string) {
  const approvers = await approversOf(ctx.storeCode);
  const botAdmins = await fs().collection('lineBotAdmins').where('storeCode', '==', ctx.storeCode).where('active', '==', true).where('role', 'in', ['full', 'approve']).limit(1).get();
  if (!approvers.length && botAdmins.empty) {
    await reply(ctx.token, replyToken, [lineText('⚠️ Chưa có người duyệt: quản lý của kho chưa liên kết LINE và chưa khai báo Admin bot (vai trò Toàn quyền / Duyệt đơn). Quản lý vào app: tab Thêm › Liên kết LINE, hoặc Bot LINE › Admin.')]);
    return;
  }
  const ref = fs().collection('lineApprovals').doc();
  const a: ApprovalDoc = {
    id: ref.id,
    code: await uniqueCode(ctx.storeCode),
    storeCode: ctx.storeCode,
    groupId: chat.id,
    body: clip(body, 1000),
    requesterKey: me.key,
    requesterName: me.name,
    requesterUid: me.member.uid || null,
    status: 'pending',
    decidedByName: null,
    decidedByUid: null,
    decidedAt: null,
    log: [{ at: ctx.now, who: me.name, action: 'tạo' }],
    createdAt: ctx.now,
  };
  await ref.set(a);
  await reply(ctx.token, replyToken, [approvalFlex(a)]);
  await notifyApp(
    approvers.map((x) => x.uid).filter((u) => u !== a.requesterUid),
    ctx.storeCode,
    { title: `📝 Xin duyệt · ${me.name}`, body: clip(a.body, 200), link: 'linebot:approvals', level: 'high' },
  );
}

async function decideApproval(ctx: Ctx, me: Sender, id: string, d: 'ok' | 'no', replyToken: string) {
  const ref = fs().doc(`lineApprovals/${id}`);
  const user = await loadUser(me.member.uid);
  const role = await adminRoleOf(ctx.storeCode, me.key);
  const canDecide = isManagerUser(user, ctx.storeCode) || role === 'full' || role === 'approve';
  const deciderName = user?.fullName || me.name;
  const result = await fs().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { text: null as string | null };
    const a = snap.data() as ApprovalDoc;
    if (a.storeCode !== ctx.storeCode) return { text: null };
    const log = [...(a.log || []), { at: ctx.now, who: me.name, action: canDecide ? (d === 'ok' ? 'bấm Duyệt' : 'bấm Từ chối') : 'bấm nhưng không có quyền' }].slice(-50);
    if (!canDecide) {
      tx.update(ref, { log });
      return { text: '⛔ Chỉ quản lý của kho (đã liên kết tài khoản app) hoặc Admin bot vai trò Toàn quyền / Duyệt đơn mới duyệt được.' };
    }
    const r = decide(a, me.key, user?.uid || null, d);
    if (!r.ok) {
      tx.update(ref, { log });
      return { text: r.reason === 'self' ? '⛔ Không tự duyệt yêu cầu của chính mình.' : `Yêu cầu ${a.code} đã được ${a.status === 'approved' ? 'duyệt' : 'từ chối'} bởi ${a.decidedByName}.` };
    }
    tx.update(ref, { status: r.status, decidedByName: deciderName, decidedByUid: user?.uid || null, decidedAt: ctx.now, log });
    return {
      text: `${r.status === 'approved' ? '✅' : '❌'} ${deciderName} đã ${r.status === 'approved' ? 'DUYỆT' : 'TỪ CHỐI'} yêu cầu của ${a.requesterName}:\n“${clip(a.body, 300)}”`,
      notify: a.requesterUid ? { uid: a.requesterUid, status: r.status, body: a.body } : null,
    };
  });
  if (result.text) await reply(ctx.token, replyToken, [lineText(result.text)]);
  const n = (result as { notify?: { uid: string; status: string; body: string } | null }).notify;
  if (n) await notifyApp([n.uid], ctx.storeCode, { title: n.status === 'approved' ? '✅ Đã được duyệt' : '❌ Bị từ chối', body: clip(n.body, 200), link: null });
}
