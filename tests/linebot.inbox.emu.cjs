/* Kiểm thử Hộp triển khai trên Firebase Emulator (Firestore + Storage), gọi thẳng các hàm đã build trong functions/lib.
 * LINE và Claude được giả lập bằng cách chặn fetch: không gọi mạng thật, không tốn tiền.
 * Chạy: npm --prefix functions run build && npx -y firebase-tools@13 emulators:exec --only firestore,storage --project demo-nhacviec "node tests/linebot.inbox.emu.cjs"
 */
const path = require('path');
const crypto = require('crypto');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: process.env.GCLOUD_PROJECT, storageBucket: `${process.env.GCLOUD_PROJECT}.appspot.com` });

const STORE = '910';
const SECRET = 'a'.repeat(32);
const MGR_LINE = 'Umgr000000000000000000000000001';
const STAFF_LINE = 'Ustaff00000000000000000000000002';
const G1 = 'Cgroup1000000000000000000000000001';
const G2 = 'Cgroup2000000000000000000000000002';

// ───────── Giả lập LINE + Claude ─────────
const replies = [];
const claudeCalls = [];
let claudeAnswer = null;
const chatCalls = [];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  if (url.startsWith('https://api.line.me/v2/bot/message/reply')) {
    const body = JSON.parse(init.body);
    replies.push(...body.messages.map((m) => (m.type === 'text' ? m.text : `[${m.type}] ${m.altText || ''}`)));
    return json({ sentMessages: body.messages.map((_, i) => ({ id: `sent${replies.length}_${i}` })) });
  }
  if (url.startsWith('https://api-data.line.me/v2/bot/message/')) return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(PNG.length) } });
  if (url.includes('/group/') && url.endsWith('/summary')) return json({ groupName: url.includes(G1) ? 'Nhóm Vùng' : 'Nhóm Kho 910' });
  if (url.includes('/members/count')) return json({ count: 12 });
  if (url.startsWith('https://api.line.me/')) return json({ displayName: url.includes(MGR_LINE) ? 'Quản lý A' : 'Nhân viên B' });
  if (url.startsWith('https://api.anthropic.com/v1/models/')) return json({ id: 'claude-haiku-5-5', type: 'model', display_name: 'Claude Haiku 5.5', created_at: '2026-01-01T00:00:00Z' });
  if (url.startsWith('https://api.anthropic.com/v1/messages')) {
    const body = JSON.parse(init.body);
    claudeCalls.push(body);
    if (body.tools) {
      // Trợ lý trò chuyện: giả lập Claude gọi công cụ rồi trả lời theo kết quả công cụ
      chatCalls.push(body);
      const last = body.messages[body.messages.length - 1];
      const results = Array.isArray(last.content) ? last.content.filter((b) => b.type === 'tool_result') : [];
      const said = typeof last.content === 'string' ? last.content : '';
      let content;
      let stop = 'end_turn';
      if (results.length) content = [{ type: 'text', text: `**KQ** ${results.map((r) => r.content).join(' | ')}` }];
      else if (/hoạt động/i.test(said)) (content = [{ type: 'tool_use', id: `tu${chatCalls.length}`, name: 'hoat_dong_nhom', input: {} }]), (stop = 'tool_use');
      else if (/^triển khai/i.test(said)) (content = [{ type: 'tool_use', id: `tu${chatCalls.length}`, name: 'luu_trien_khai', input: {} }]), (stop = 'tool_use');
      else content = [{ type: 'text', text: '😄 Chuyện vui: máy lạnh hỏi tủ lạnh "sao lạnh lùng thế?"' }];
      return json({ id: `msg_${claudeCalls.length}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 80 } });
    }
    return json({
      id: `msg_${claudeCalls.length}`,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [{ type: 'text', text: JSON.stringify(claudeAnswer) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 4000, output_tokens: 600 },
    });
  }
  return realFetch(input, init);
};

const fn = require(path.join(__dirname, '../functions/lib/index.js'));
const { getFirestore } = require(path.join(__dirname, '../functions/node_modules/firebase-admin/lib/firestore'));
const { getStorage } = require(path.join(__dirname, '../functions/node_modules/firebase-admin/lib/storage'));
const db = getFirestore();

const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};

let evSeq = 0;
async function webhook(events) {
  const body = JSON.stringify({ destination: 'Ubot', events: events.map((e) => ({ webhookEventId: `ev${++evSeq}_${Date.now()}`, timestamp: Date.now(), replyToken: `rt${evSeq}`, mode: 'active', ...e })) });
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64');
  const headers = { 'x-line-signature': sig, 'content-type': 'application/json' };
  let status = 0;
  await new Promise((resolve) => {
    const req = { method: 'POST', query: { s: STORE }, rawBody: Buffer.from(body), body: JSON.parse(body), headers, get: (h) => headers[h.toLowerCase()], header: (h) => headers[h.toLowerCase()] };
    const res = {
      statusCode: 200,
      status(c) {
        status = c;
        this.statusCode = c;
        return this;
      },
      send() {
        resolve();
        return this;
      },
      set() {
        return this;
      },
      setHeader() {},
      getHeader() {},
      on() {},
      end() {
        resolve();
      },
    };
    fn.lineWebhook(req, res);
  });
  return status;
}
const dm = (from, message) => ({ type: 'message', source: { type: 'user', userId: from }, message });
const inGroup = (g, from, message) => ({ type: 'message', source: { type: 'group', groupId: g, userId: from }, message });
const text = (t, id) => ({ type: 'text', id: id || `t${evSeq}`, text: t });
const callable = (f, data, uid = 'mgr') => f.run({ data: { storeCode: STORE, ...data }, auth: { uid, token: {} }, rawRequest: {} });
const all = async (col, field, value) => (await db.collection(col).where(field, '==', value).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

(async () => {
  console.log('Chuẩn bị dữ liệu');
  await db.doc(`lineBotSecrets/${STORE}`).set({ token: 'x'.repeat(60), secret: SECRET });
  await db.doc(`lineBots/${STORE}`).set({ storeCode: STORE, connected: true, botName: 'Bot 910' });
  await db.doc('users/mgr').set({ uid: 'mgr', fullName: 'Quản lý A', role: 'manager', status: 'active', storeCode: STORE });
  await db.doc('users/staff').set({ uid: 'staff', fullName: 'Nhân viên B', role: 'staff', status: 'active', storeCode: STORE });
  await db.doc(`lineMembers/${STORE}_${MGR_LINE}`).set({ storeCode: STORE, lineUserId: MGR_LINE, lineName: 'Quản lý A', uid: 'mgr', appName: 'Quản lý A', lastSeen: Date.now() });
  await db.doc(`lineMembers/${STORE}_${STAFF_LINE}`).set({ storeCode: STORE, lineUserId: STAFF_LINE, lineName: 'Nhân viên B', uid: 'staff', appName: 'Nhân viên B', lastSeen: Date.now(), groups: [G1, G2] });

  console.log('Cài khoá AI');
  await callable(fn.lineAiSettings, { apiKey: 'sk-ant-api03-' + 'k'.repeat(40) });
  const bot = (await db.doc(`lineBots/${STORE}`).get()).data();
  const sec = (await db.doc(`lineBotSecrets/${STORE}`).get()).data();
  check('khoá được kiểm tra và lưu ở máy chủ, app chỉ thấy 4 ký tự cuối', sec.aiKey.startsWith('sk-ant-') && bot.ai.keyHint === '…kkkk' && bot.ai.enabled === true);
  let bad = null;
  try {
    await callable(fn.lineAiSettings, { apiKey: 'abc' });
  } catch (e) {
    bad = e.message;
  }
  check('khoá sai định dạng bị từ chối', /sk-ant/.test(bad || ''), bad);

  console.log('Quản lý chuyển tiếp tin cho bot (chat riêng)');
  const st1 = await webhook([dm(MGR_LINE, text('Triển khai CTKM Tết: tivi giảm 20%, báo cáo trưng bày trước 15h ngày 12/12. Mã CTKM2512'))]);
  check('webhook nhận tin có chữ ký', st1 === 200);
  check('tin đầu của lượt: bot trả lời đã nhận (miễn phí)', replies.some((r) => r.startsWith('📥 Đã nhận')), replies.at(-1));
  const nReplies = replies.length;
  await webhook([dm(MGR_LINE, { type: 'image', id: '600000000001', contentProvider: { type: 'line' } })]);
  await webhook([dm(MGR_LINE, text('ok'))]);
  check('các tin sau trong lượt: bot im lặng', replies.length === nReplies);
  const inbox = await all('lineInbox', 'storeCode', STORE);
  const img = inbox.find((x) => x.kind === 'image');
  check('lưu 3 tin (2 chữ, 1 ảnh)', inbox.length === 3 && !!img, `${inbox.length}`);
  const [imgFile] = await getStorage().bucket().file(img.path).exists();
  check('ảnh tải từ LINE lưu vào thư viện của kho, có link tải', imgFile && img.path.startsWith(`library/${STORE}/line_`) && img.url.includes('token='));

  await webhook([dm(MGR_LINE, text('/xong'))]);
  check('/xong: bot báo đang đọc 3 tin', replies.at(-1).includes('Đang đọc 3 tin'), replies.at(-1));

  console.log('Nhân viên nhắn riêng cho bot: trợ lý trả lời, không vào hộp');
  const nStaff = replies.length;
  await webhook([dm(STAFF_LINE, text('Cho em hỏi'))]);
  check('nhân viên được trợ lý trả lời, tin không lưu', replies.length === nStaff + 1 && !replies.at(-1).startsWith('📥') && (await all('lineInbox', 'storeCode', STORE)).length === 3, replies.at(-1));

  console.log('AI đọc và tạo nháp');
  const tmr = new Date(Date.now() + 7 * 3600000 + 86400000).toISOString().slice(0, 10);
  claudeAnswer = {
    items: [
      {
        sourceIds: [1, 2],
        category: 'campaign',
        asTask: true,
        title: 'CTKM Tết: tivi giảm 25%',
        summary: 'Tivi giảm 25% dịp Tết. Áp dụng mã CTKM2512.',
        actions: ['Báo cáo trưng bày trước 15h ngày 12/12'],
        dueDate: tmr,
        dueTime: '15:00',
        audience: 'all',
        brand: null,
        duplicateOf: null,
      },
    ],
    skipped: [3],
    imageText: [{ n: 2, text: 'TẾT RỘN RÀNG - GIẢM 20%' }],
  };
  await fn.lineInboxTick.run({});
  const call = claudeCalls.find((c) => !c.tools);
  check('gọi Claude Haiku 5.5, có kèm ảnh, có khuôn JSON', call && call.model === 'claude-haiku-5-5' && JSON.stringify(call.messages).includes('"type":"image"') && !!call.output_config?.format);
  const drafts = await all('lineDrafts', 'storeCode', STORE);
  const d = drafts[0];
  check('tạo 1 nháp, tin "ok" bị loại', drafts.length === 1, `${drafts.length}`);
  check('nháp giữ nguồn (chữ + ảnh), hạn 15:00', d && d.sources.length === 2 && d.sources[1].url && d.dueAt && new Date(d.dueAt + 7 * 3600000).toISOString().slice(11, 16) === '15:00');
  check('số AI viết sai (25%) bị gắn cờ, số đúng thì không', d && d.flags.length === 1 && d.flags[0].value === '25' && d.flags[0].level === 'missing', JSON.stringify(d?.flags));
  const after = await all('lineInbox', 'storeCode', STORE);
  check('tin đã xử lý: 2 done, 1 skipped', after.filter((x) => x.status === 'done').length === 2 && after.filter((x) => x.status === 'skipped').length === 1);
  const notes = await all('notifications', 'uid', 'mgr');
  check('quản lý nhận thông báo app mở thẳng nháp', notes.some((n) => n.link === `linedraft:${d.id}`), notes.map((n) => n.title).join(' | '));
  const usage = (await db.doc(`lineBots/${STORE}`).get()).data().aiUsage;
  check('ghi chi phí ước tính tháng này', usage && usage.runs >= 1 && usage.vnd > 0, JSON.stringify(usage));

  console.log('Đọc kỹ lại bằng Sonnet');
  claudeAnswer = { ...claudeAnswer, items: [{ ...claudeAnswer.items[0], title: 'CTKM Tết: tivi giảm 20%', summary: 'Tivi giảm 20% dịp Tết. Áp dụng mã CTKM2512.' }] };
  const rr = await callable(fn.lineDraftReread, { id: d.id });
  const d2 = (await db.doc(`lineDrafts/${d.id}`).get()).data();
  check('Sonnet 5.5 đọc lại, hết cờ', claudeCalls.at(-1).model === 'claude-sonnet-5-5' && d2.reread && d2.flags.length === 0 && rr.flags === 0);

  console.log('Duyệt và gửi thẻ vào nhiều nhóm');
  await callable(fn.lineDraftSet, { id: d.id, action: 'approve', type: 'post', refId: 'post123' });
  check('nháp chuyển thành đã duyệt', (await db.doc(`lineDrafts/${d.id}`).get()).data().status === 'approved');
  const share = await callable(fn.lineDraftShare, { id: d.id });
  check('tạo mã /gui cho nhiều nhóm', /^[A-Z2-9]{4,8}$/.test(share.code), share.code);
  await webhook([inGroup(G1, MGR_LINE, text(`/gui ${share.code}`))]);
  await webhook([inGroup(G2, MGR_LINE, text(`/gui ${share.code}`))]);
  await webhook([inGroup(G1, MGR_LINE, text(`/gui ${share.code}`))]);
  const reqs = (await all('lineRequests', 'code', share.code)).filter((r) => !r.multi);
  check('mỗi nhóm một yêu cầu riêng, gửi lại không tạo trùng', reqs.length === 2 && new Set(reqs.map((r) => r.groupId)).size === 2, `${reqs.length}`);
  check('bot trả thẻ trong nhóm, lần gửi lại thì báo đã có', replies.filter((r) => r.startsWith('[flex]')).length >= 2 && replies.at(-1).includes('đã có trong nhóm'), replies.at(-1));
  check('người nhận là thành viên đã biết trong nhóm (trừ người gửi)', reqs.every((r) => r.targets.length === 1 && r.targets[0].uid === 'staff'));

  console.log('Nhóm bật "Tự thu"');
  await db.doc(`lineGroups/${STORE}_${G1}`).set({ features: { capture: true } }, { merge: true });
  await webhook([inGroup(G1, STAFF_LINE, text('Thông báo: kiểm kê kho lúc 21h tối nay'))]);
  await webhook([inGroup(G2, STAFF_LINE, text('Nhóm kho không bật tự thu'))]);
  const grp = (await all('lineInbox', 'src', 'group'));
  check('chỉ nhóm bật Tự thu mới lưu tin, không trả lời trong nhóm', grp.length === 1 && grp[0].chatName === 'Nhóm Vùng', `${grp.length}`);

  console.log('Quản lý nói với trợ lý và chuyển tiếp xen kẽ');
  const nIn = (await all('lineInbox', 'storeCode', STORE)).length;
  await webhook([dm(MGR_LINE, text('việc của tôi'))]);
  check('câu ngắn trợ lý hiểu (không đang chuyển tiếp): trợ lý trả lời, không vào hộp', !replies.at(-1).startsWith('📥') && (await all('lineInbox', 'storeCode', STORE)).length === nIn, replies.at(-1));
  await webhook([dm(MGR_LINE, text('Triển khai: kiểm kê máy lạnh trước 17h mai'))]);
  check('tin triển khai: vào hộp, bot báo đã nhận', replies.at(-1).startsWith('📥'));
  await webhook([dm(MGR_LINE, text('việc của tôi'))]);
  check('đang trong lượt chuyển tiếp: câu ngắn cũng vào hộp (bot im lặng)', replies.at(-1).startsWith('📥') && (await all('lineInbox', 'storeCode', STORE)).length === nIn + 2);
  await webhook([dm(MGR_LINE, text('/xong'))]);
  await fn.lineInboxTick.run({});

  console.log('Trợ lý AI: chat riêng, đếm tin theo nhóm, chỉ trả lời khi được tag');
  await webhook([inGroup(G2, STAFF_LINE, text('Em đã trưng bày xong khu tivi'))]);
  await webhook([inGroup(G2, STAFF_LINE, text('Kho còn 3 máy lạnh 1HP'))]);
  const act = (await all('lineActivity', 'storeCode', STORE)).find((x) => x.key === STAFF_LINE);
  check('đếm tin theo nhóm, không lưu nội dung', act && act.groups[G2] >= 2 && act.groups[G1] >= 1 && !JSON.stringify(act).includes('trưng bày'), JSON.stringify(act && act.groups));
  const nChat = chatCalls.length;
  await webhook([dm(STAFF_LINE, text('Hôm nay tôi đã hoạt động ở các G nào?\nSố lượng tin ở mỗi nhóm'))]);
  const askBody = chatCalls[nChat];
  check('câu hỏi tự do: gọi Claude Haiku có công cụ, giọng vui', askBody && askBody.model === 'claude-haiku-5-5' && askBody.tools.some((t) => t.name === 'hoat_dong_nhom') && /vui tính/.test(askBody.system) && askBody.output_config?.effort === 'low');
  check('nhân viên không có công cụ đưa vào Hộp triển khai', askBody && !askBody.tools.some((t) => t.name === 'luu_trien_khai'));
  check('trả lời bằng số tin thật theo từng nhóm, bỏ markdown', /Nhóm Kho 910: \d+ tin/.test(replies.at(-1)) && /Nhóm Vùng: \d+ tin/.test(replies.at(-1)) && !replies.at(-1).includes('**'), replies.at(-1));
  await webhook([dm(STAFF_LINE, text('kể chuyện vui đi'))]);
  const hist = (await db.doc(`lineChats/${STORE}_${STAFF_LINE}`).get()).data();
  check('chat riêng nhớ mạch chuyện (vài lượt gần nhất)', hist && hist.turns.length >= 4 && hist.turns.length <= 8 && chatCalls.at(-1).messages.length >= 5, `${hist && hist.turns.length}`);
  check('trả lời chuyện vui', replies.at(-1).startsWith('😄'), replies.at(-1));
  const nFree = chatCalls.length;
  await webhook([dm(STAFF_LINE, text('giúp em viết tin nhắn chào khách mua tivi'))]);
  check('chat riêng: câu có chữ giống lệnh nhưng là câu hỏi tự do → Claude trả lời', chatCalls.length === nFree + 1 && !/\/hd/.test(replies.at(-1)), replies.at(-1));
  await webhook([dm(STAFF_LINE, text('giúp'))]);
  check('chat riêng: lệnh rõ ràng → trợ lý có sẵn trả lời, không gọi Claude', chatCalls.length === nFree + 1 && /\/hd/.test(replies.at(-1)), replies.at(-1));
  const nR = replies.length;
  await webhook([inGroup(G2, STAFF_LINE, text('DT 25tr5 hôm nay'))]);
  await webhook([inGroup(G2, STAFF_LINE, text('bot ơi kể chuyện vui'))]);
  check('nhóm mặc định chỉ trả lời khi được tag: báo số, "bot ơi" không tag thì im lặng', replies.length === nR, replies.slice(nR).join(' | '));
  await webhook([inGroup(G2, STAFF_LINE, { type: 'text', id: 'tg1', text: '@Bot kể chuyện vui', mention: { mentionees: [{ index: 0, length: 4, type: 'user', isSelf: true }] } })]);
  check('được tag: Claude trả lời ngắn trong nhóm', replies.length === nR + 1 && replies.at(-1).startsWith('😄') && /trong nhóm LINE/.test(chatCalls.at(-1).system), replies.at(-1));
  await webhook([inGroup(G2, STAFF_LINE, { type: 'text', id: 'tg2', text: '@Bot DT 25tr5 nè', mention: { mentionees: [{ index: 0, length: 4, type: 'user', isSelf: true }] } })]);
  check('được tag kèm báo số: khen doanh số', replies.length === nR + 2 && /25,5 triệu/.test(replies.at(-1)), replies.at(-1));
  await db.doc(`lineGroups/${STORE}_${G2}`).set({ features: { tagOnly: false } }, { merge: true });
  await webhook([inGroup(G2, MGR_LINE, text('DT 30tr hôm nay'))]); // người khác: lời khen cùng một người cách nhau tối thiểu 3 phút
  check('tắt "Chỉ trả lời khi được tag": báo số là khen ngay như cũ', replies.length === nR + 3, replies.at(-1));

  console.log('Không có khoá AI: vẫn giữ tin gốc');
  await callable(fn.lineAiSettings, { clear: true });
  await webhook([dm(MGR_LINE, text('Tin thử khi chưa có AI'))]);
  check('bot báo chưa cài khoá AI', replies.at(-1).includes('chưa cài khoá AI'), replies.at(-1));
  await webhook([dm(MGR_LINE, text('/xong'))]);
  const callsBefore = claudeCalls.length;
  await fn.lineInboxTick.run({});
  const raw = (await all('lineDrafts', 'storeCode', STORE)).find((x) => x.model === 'none');
  check('nháp giữ nguyên tin gốc, ghi rõ lý do, không gọi AI', raw && raw.summary.includes('Tin thử khi chưa có AI') && /chưa cài khoá AI/.test(raw.aiError) && claudeCalls.length === callsBefore);

  const ok = results.filter(Boolean).length;
  console.log(`\n${ok} đạt, ${results.length - ok} lỗi`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
