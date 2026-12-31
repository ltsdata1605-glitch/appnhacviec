/* Kiểm thử trợ lý Bot LINE qua đúng webhook đã biên dịch (functions/lib) trên Firestore Emulator.
 * LINE được giả lập (không gọi mạng). Ảnh báo cáo mẫu được đọc chữ thật bằng bộ OCR trong máy chủ.
 * Chạy: bash tests/e2e/run-linebot.sh
 */
const crypto = require('crypto');
const fsx = require('fs');
const path = require('path');
const PROJECT = 'demo-nhacviec';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const H = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const VN = 7 * 3600000;
const realFetch = global.fetch;

function val(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(val) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
}
function unval(v) {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(unval);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, unval(x)]));
}
async function put(p, obj) {
  const r = await realFetch(`${FS}/${p}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, val(v)])) }) });
  if (!r.ok) throw new Error(`put ${p}: ${await r.text()}`);
}
async function get(p) {
  const r = await realFetch(`${FS}/${p}`, { headers: H });
  if (!r.ok) return null;
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields || {}).map(([k, v]) => [k, unval(v)]));
}
async function query(col, field, value) {
  const r = await realFetch(`${FS}:runQuery`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: col }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: val(value) } } } }),
  });
  return (await r.json()).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), ...Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, unval(v)])) }));
}

const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};

// ----- LINE giả lập -----
const replies = [];
const rawReplies = [];
let contentCalls = 0;
const NAMES = { Uhoa: 'Hoa Nguyễn', Ulan: 'Lan', Ux: 'Khách lạ' };
const IMG = fsx.readFileSync(path.join(__dirname, 'fixtures/sales.png'));
global.fetch = async (url, init = {}) => {
  const u = String(url);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.startsWith('https://api-data.line.me/')) {
    contentCalls++;
    return new Response(IMG, { status: 200, headers: { 'content-length': String(IMG.length) } });
  }
  if (u.startsWith('https://api.line.me/')) {
    if (u.endsWith('/message/reply')) {
      const b = JSON.parse(init.body);
      replies.push(b.messages.map((m) => m.text || m.altText || '').join('\n---\n'));
      rawReplies.push(b.messages);
      return json({ sentMessages: b.messages.map((_, i) => ({ id: `m${Date.now()}${i}` })) });
    }
    const m = /\/(?:profile|member)\/([^/?]+)$/.exec(u);
    if (m) return json({ displayName: NAMES[decodeURIComponent(m[1])] || 'Ai đó' });
    if (/\/summary$/.test(u)) return json({ groupName: 'Nhóm kho 910' });
    if (/\/members\/count$/.test(u)) return json({ count: 5 });
    return json({});
  }
  return realFetch(url, init);
};

// Đồng hồ thật (thư viện gRPC cần đồng hồ thật). Đọc ảnh chỉ chạy 7h–23h giờ VN: ngoài giờ thì bỏ qua phần ảnh.
const realNow = Date.now;
const day0 = new Date(realNow() + VN).toISOString().slice(0, 10);
const vnHour = new Date(realNow() + VN).getUTCHours();
const dayTime = vnHour >= 7 && vnHour < 22;
const hhmm = (ms) => new Date(ms + VN).toISOString().slice(11, 16);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mondayOf = (d) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));

process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.GCLOUD_PROJECT = PROJECT;
const fns = require('../../functions/lib/index.js');

const STORE = '910';
const SECRET = 'test-secret';
let seq = 0;
async function send(events) {
  const body = JSON.stringify({ destination: 'bot', events: events.map((e) => ({ webhookEventId: `ev${++seq}`, timestamp: Date.now(), replyToken: `rt${seq}`, mode: 'active', ...e })) });
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64');
  const before = replies.length;
  await new Promise((resolve, reject) => {
    const req = { method: 'POST', query: { s: STORE }, rawBody: Buffer.from(body), headers: { 'x-line-signature': sig }, get: (h) => (h.toLowerCase() === 'x-line-signature' ? sig : undefined), body: JSON.parse(body) };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, send() { resolve(this.statusCode); return this; }, set() { return this; }, setHeader() {}, getHeader() {}, end() { resolve(this.statusCode); } };
    Promise.resolve(fns.lineWebhook(req, res)).catch(reject);
  });
  return replies.slice(before).join('\n=====\n');
}
const dm = (userId, text) => send([{ type: 'message', source: { type: 'user', userId }, message: { type: 'text', id: String(++seq), text } }]);
const gm = (userId, text, groupId = 'Cg1', extra = {}) => send([{ type: 'message', source: { type: 'group', groupId, userId }, message: { type: 'text', id: String(++seq), text, ...extra } }]);
const pb = (userId, data, groupId = 'Cg1') => send([{ type: 'postback', source: { type: 'group', groupId, userId }, postback: { data } }]);
const dpb = (userId, data) => send([{ type: 'postback', source: { type: 'user', userId }, postback: { data } }]);
const admin = (data, uid = 'u_mgr') => fns.linePmhAdmin.run({ data: { storeCode: STORE, ...data }, auth: { uid, token: {} }, rawRequest: { headers: {} } });
/** Tìm mọi dữ liệu postback trong các tin trả lời gần nhất */
const postbacks = (n = 1) => JSON.stringify(rawReplies.slice(-n)).match(/"data":"((?:[^"\\]|\\.)*)"/g)?.map((m) => JSON.parse(`{${m}}`).data) || [];
const gimg = (userId, groupId = 'Cg1') => send([{ type: 'message', source: { type: 'group', groupId, userId }, message: { type: 'image', id: String(100000 + ++seq), contentProvider: { type: 'line' } } }]);

(async () => {
  console.log(`Giờ VN: ${day0} ${hhmm(realNow())}${dayTime ? '' : ' — ngoài giờ đọc ảnh, bỏ qua phần ảnh'}`);
  await put(`lineBotSecrets/${STORE}`, { token: 'test-token', secret: SECRET });
  await put(`lineBots/${STORE}`, { storeCode: STORE, enabled: true });
  await put('users/u_hoa', { fullName: 'Nguyễn Thị Hoa', role: 'staff', status: 'active', storeCode: STORE });
  await put('users/u_lan', { fullName: 'Trần Thị Lan', role: 'staff', status: 'active', storeCode: STORE });
  await put('users/u_mgr', { fullName: 'Quản Lý', role: 'manager', status: 'active', storeCode: STORE });
  await put(`lineMembers/${STORE}_Uhoa`, { storeCode: STORE, lineUserId: 'Uhoa', lineName: 'Hoa Nguyễn', uid: 'u_hoa', appName: 'Nguyễn Thị Hoa', lastSeen: Date.now(), groups: [] });
  await put(`lineMembers/${STORE}_Ulan`, { storeCode: STORE, lineUserId: 'Ulan', lineName: 'Lan', uid: 'u_lan', appName: 'Trần Thị Lan', lastSeen: Date.now(), groups: [] });

  console.log('Chat riêng');
  let r = await dm('Ux', 'chào bot');
  check('chào hỏi tự nhiên theo buổi', /^Chào/.test(r) && /lạ/i.test(r), r.split('\n')[0]);
  r = await dm('Ux', 'nhắc tôi 16h gọi khách');
  check('chưa liên kết thì hướng dẫn liên kết', /liên kết tài khoản app/.test(r));
  r = await dm('Ux', 'trời hôm nay đẹp ghê');
  check('câu không hiểu: gợi ý cách nói', /chưa (hiểu|rõ|bắt)/.test(r) && /nhắc tôi/.test(r));

  const sentAt = Date.now();
  r = await dm('Uhoa', 'nhắc tôi 30 phút nữa gọi khách Lan nhé');
  const tasks = (await query('tasks', 'assigneeUid', 'u_hoa')).filter((t) => t.selfReminder);
  check('nhắc việc → tạo việc cá nhân cho chính mình', tasks.length === 1 && tasks[0].title === 'gọi khách Lan' && Math.abs(tasks[0].dueAt - sentAt - 30 * 60000) < 5000 && tasks[0].scope === 'personal', JSON.stringify(tasks.map((t) => t.title)));
  check('trả lời xác nhận giờ nhắc', r.includes(hhmm(tasks[0]?.dueAt || 0)) && /gọi khách Lan/.test(r));

  const tomorrow = addDays(day0, 1);
  r = await dm('Uhoa', 'mai em xin nghỉ vì đi khám');
  const leave = await get(`leaves/${STORE}_u_hoa_${tomorrow}`);
  check('xin nghỉ → đơn chờ duyệt đúng ngày, đúng lý do', leave && leave.status === 'pending' && leave.reason === 'đi khám' && leave.uid === 'u_hoa', JSON.stringify(leave));
  const mgrNotes = await query('notifications', 'uid', 'u_mgr');
  check('quản lý nhận thông báo xin nghỉ', mgrNotes.some((n) => n.title === 'Xin nghỉ' && /Nguyễn Thị Hoa/.test(n.body)));
  r = await dm('Uhoa', 'cho em nghỉ ngày mai nha');
  check('xin trùng ngày → báo đã có đơn', /đã có đơn nghỉ/.test(r));

  r = await dm('Uhoa', 'việc của tôi hôm nay');
  check('việc của tôi → liệt kê việc đang mở', /gọi khách Lan/.test(r), r.split('\n')[0]);

  r = await dm('Uhoa', 'ca của tôi tuần này');
  check('chưa công bố lịch ca → báo chưa có', /chưa được quản lý công bố/.test(r));
  const mon = mondayOf(day0);
  await put(`shiftWeeks/${STORE}_${mon}`, { storeCode: STORE, weekStart: mon, status: 'published', plan: { u_hoa: { [day0]: 'S', [addDays(day0, 1)]: 'OFF' } } });
  r = await dm('Uhoa', 'ca của tôi tuần này');
  check('lịch ca tuần: hôm nay ca sáng', /👉 .*Ca sáng 07:30–15:00/.test(r), r.split('\n')[0]);
  const mon2 = mondayOf(addDays(day0, 1));
  if (mon2 !== mon) await put(`shiftWeeks/${STORE}_${mon2}`, { storeCode: STORE, weekStart: mon2, status: 'published', plan: { u_hoa: { [addDays(day0, 1)]: 'OFF' } } });
  r = await dm('Uhoa', 'mai em làm ca gì');
  check('mai: nghỉ', /Nghỉ/.test(r));

  console.log('Trong nhóm');
  r = await gm('Ulan', 'Chào cả nhà');
  check('tin nhắn thường trong nhóm: bot im lặng', r === '');
  // Các ca dưới kiểm chế độ cũ (tự khen khi báo số, "bot ơi" không cần tag): tắt "Chỉ trả lời khi được tag"
  await put(`lineGroups/${STORE}_Cg1`, { ...(await get(`lineGroups/${STORE}_Cg1`)), features: { tagOnly: false } });
  r = await gm('Uhoa', 'Báo cáo: DT 25tr5, hoàn thành 102% chỉ tiêu');
  check('báo doanh thu bằng chữ → khen có tên và số', /Hoa/.test(r) && /25,5 triệu/.test(r) && /102%/.test(r), r.replace(/\n/g, ' | '));
  check('người báo đầu tiên trong ngày được nhắc', /đầu tiên|sớm nhất/.test(r));
  r = await gm('Uhoa', 'DT 26tr');
  check('báo lại ngay trong 3 phút: không khen dồn', r === '');

  const t0 = Date.now();
  if (dayTime) {
  r = await gimg('Ulan');
  check('ảnh báo cáo bán hàng → đọc chữ trong máy chủ và khen', /Lan/.test(r) && /25,45 triệu/.test(r) && /112%/.test(r), `${realNow() - t0} ms · ${r.split('\n')[0]}`);
  check('khen ảnh không lộ doanh số người khác', !/25,5 triệu/.test(r));
  check('người thứ hai không được gọi là đầu tiên', !/đầu tiên|sớm nhất/.test(r));
  }

  r = await gm('Uhoa', 'bot ơi mai em làm ca gì');
  check('gọi “bot ơi …” trong nhóm → trả lời', /Nghỉ/.test(r));

  // Tắt tính năng trong nhóm
  await put(`lineGroups/${STORE}_Cg2`, { storeCode: STORE, groupId: 'Cg2', chatType: 'group', name: 'Nhóm tắt', active: true, features: { praise: false } });
  const calls = contentCalls;
  r = await gimg('Uhoa', 'Cg2');
  check('nhóm tắt “Trợ lý & khen”: ảnh không được tải, không đọc', r === '' && contentCalls === calls);
  r = await gm('Uhoa', 'DT 30tr', 'Cg2');
  check('nhóm tắt: báo doanh thu không khen', r === '');

  const log = await get(`linePraise/${STORE}_${day0}`);
  const keys = JSON.stringify(log);
  check('nhật ký khen chỉ có bộ đếm, không có nội dung tin/ảnh', log && log.count === (dayTime ? 2 : 1) && (log.ocr || 0) === (dayTime ? 1 : 0) && !/DT|25|Báo cáo|png/.test(JSON.stringify(Object.values(log).filter((v) => typeof v === 'string'))), keys.slice(0, 160));

  // Giới hạn đọc ảnh mỗi người mỗi ngày (bỏ mốc "vừa được khen" để đo đúng giới hạn ảnh)
  if (dayTime) {
    for (let i = 0; i < 10; i++) {
      await put(`linePraise/${STORE}_${day0}`, { ...(await get(`linePraise/${STORE}_${day0}`)), by: {} });
      await gimg('Ulan');
    }
    check('giới hạn số ảnh đọc mỗi người/ngày (8)', contentCalls - calls === 7, `tải thêm ${contentCalls - calls} ảnh`);
  }

  // ───────── PMH / Coupon ─────────
  console.log('PMH / Coupon');
  await put(`lineGroups/${STORE}_Cg1`, { ...(await get(`lineGroups/${STORE}_Cg1`)), features: { tagOnly: false } });
  let denied = '';
  await admin({ op: 'couponsImport', items: [{ code: 'X1' }] }, 'u_hoa').catch((e) => (denied = e.code || e.message));
  check('nhân viên không nạp mã được', /permission/.test(denied), denied);
  const exp = addDays(day0, 10);
  const imp = await admin({ op: 'couponsImport', items: [
    { code: 'EVA1B2C3D4', type: 'Event', productName: 'iPhone 16', expiryDate: exp },
    { code: 'EVA1B2C3D5', type: 'Event', productName: 'iPhone 16', expiryDate: exp },
    { code: 'GVZ9Y8X7W6', type: 'Giờ Vàng', productName: 'Tủ lạnh', expiryDate: exp },
    { code: 'EVA1B2C3D4', type: 'Event', productName: 'iPhone 16', expiryDate: exp },
  ] });
  check('nạp mã: bỏ trùng', imp.added === 3 && imp.skipped === 1, JSON.stringify(imp));
  // Mặc định tắt "Cho lấy mã trong nhóm": trong nhóm chỉ nhắc nhắn riêng; chat 1:1 vẫn lấy mã được
  r = await gm('Uhoa', 'tk');
  check('mặc định: gõ tk trong nhóm → nhắc chat riêng, không hiện thẻ tồn kho', /chat riêng/.test(r) && !postbacks().some((d) => /"a":"pc"/.test(d)), r.slice(0, 120));
  r = await gm('Ulan', 'Form mẫu lấy PMH\nKho: 910\nMĐH: 55554444\nSản phẩm: iPhone 16');
  check('mặc định: form xin mã trong nhóm → nhắc chat riêng, không giữ mã', /chat riêng/.test(r) && !(await query('lineCoupons', 'orderId', '55554444')).length, r.slice(0, 120));
  r = await dm('Uhoa', 'tk');
  const dmClaim = postbacks(5).find((d) => /"a":"pc"/.test(d) && /iPhone/.test(d));
  check('chat riêng: tk → thẻ tồn kho có nút chọn sản phẩm', !!dmClaim, r.slice(0, 120));
  r = await dpb('Uhoa', dmClaim);
  const dmHeld = (await query('lineCoupons', 'storeCode', STORE)).find((c) => c.confirmed === false);
  check('chat riêng: chọn sản phẩm → thẻ "Nhận mã"', !!dmHeld && /Nhận mã/.test(JSON.stringify(rawReplies.at(-1))));
  r = await dm('Uhoa', 'csd');
  check('chat riêng: csd → hiện thẻ mã kho đang giữ (Nhận mã)', /Nhận mã/.test(JSON.stringify(rawReplies.at(-1))) && postbacks(3).some((d) => d.includes(`"a":"pk"`) && d.includes(dmHeld.id)), r.slice(0, 120));
  r = await gm('Uhoa', 'csd');
  check('nhóm (lấy mã trong nhóm tắt): csd → chỉ nhắc mã đang giữ, không mở thẻ', /1 mã kho đang giữ/.test(r) && !postbacks(1).some((d) => d.includes(dmHeld.id)), r.slice(0, 120));
  r = await dpb('Uhoa', postbacks(3).find((d) => /"a":"px"/.test(d)) || '');
  check('chat riêng: không lấy → mã về kho', (await get(`lineCoupons/${dmHeld.id}`)).status === 'UNUSED');
  await admin({ op: 'configSave', config: { groupClaim: true } });
  r = await gm('Uhoa', 'tk');
  const claims = postbacks().filter((d) => /"a":"pc"/.test(d));
  check('tk → thẻ tồn kho có nút chạm cấp mã', claims.length >= 2 && /iPhone 16/.test(claims.join()), r.split('\n')[0]);
  // Luồng GVGS: tk → chọn sản phẩm → thẻ "Nhận mã" (chưa lộ mã) → chạm → thẻ copy mã, ghi đã dùng, tồn kho giảm
  const gvClaim = claims.find((d) => /Tủ lạnh/.test(d));
  r = await pb('Uhoa', gvClaim);
  const noData = (x) => JSON.stringify(x).replace(/"data":"(?:[^"\\]|\\.)*"/g, '');
  let issued = (await query('lineCoupons', 'storeCode', STORE)).filter((c) => c.status === 'SENT');
  check('chọn sản phẩm GVGS → thẻ "Nhận mã", giữ mã 15 phút, chưa lộ mã', issued.length === 1 && issued[0].code === 'GVZ9Y8X7W6' && issued[0].confirmed === false && issued[0].holdUntil > Date.now() && /Nhận mã/.test(noData(rawReplies.at(-1))) && !/GVZ9Y8X7W6/.test(noData(rawReplies.at(-1))), JSON.stringify(issued.map((c) => [c.code, c.recipient])));
  const copyBtn = postbacks().find((d) => /"a":"pk"/.test(d));
  r = await pb('Ulan', copyBtn);
  check('người khác bấm "Nhận mã" thay → từ chối, mã vẫn giữ', /chỉ người xin/.test(r) && (await get(`lineCoupons/${issued[0].id}`)).status === 'SENT', r);
  r = await pb('Uhoa', copyBtn);
  const gvDoc = await get(`lineCoupons/${issued[0].id}`);
  check('người xin chạm → thẻ copy mã + ghi nhận đã dùng', /"clipboardText":"GVZ9Y8X7W6"/.test(JSON.stringify(rawReplies.at(-1))) && gvDoc.status === 'USED' && gvDoc.usedBy && gvDoc.copiedAt && gvDoc.cardIndex >= 1 && /Coupon GVGS \d{4} · \d\d:\d\d/.test(JSON.stringify(rawReplies.at(-1))));
  r = await gm('Uhoa', 'tk gv');
  check('tồn kho GVGS giảm sau khi bấm "Nhận mã"', /0\/1|HẾT MÃ/.test(r + JSON.stringify(rawReplies.at(-1))), r.slice(0, 120));
  r = await pb('Uhoa', copyBtn);
  check('chạm lại → chỉ báo đã lấy, không mở lại thẻ, không ghi thêm', /đã lấy mã này/.test(r) && !/clipboardText/.test(JSON.stringify(rawReplies.at(-1))) && (await get(`lineCoupons/${issued[0].id}`)).usedAt === gvDoc.usedAt, r);
  issued = [gvDoc];
  r = await gm('Uhoa', `huy ${issued[0].code}`);
  check('mã đã dùng không trả về kho được', /SỬ DỤNG/.test(r));
  r = await dm('Uhoa', issued[0].code);
  check('dán mã khi chat riêng → tra trạng thái', /sử dụng/i.test(r), r.split('\n')[0]);
  r = await gm('Ulan', 'Form mẫu lấy PMH\nKho: 910\nMĐH: 88776655\nSản phẩm: iPhone 16');
  const byOrder = (await query('lineCoupons', 'orderId', '88776655'));
  check('form xin mã → giữ mã kèm MĐH, chờ bấm "Nhận mã"', byOrder.length === 1 && byOrder[0].status === 'SENT' && byOrder[0].confirmed === false, r.split('\n')[0]);
  r = await gm('Ulan', 'Form mẫu lấy PMH\nKho: 910\nMĐH: 88776655\nSản phẩm: iPhone 16');
  check('trùng MĐH → cảnh báo, không cấp thêm', /TRÙNG MÃ ĐƠN/.test(r));
  r = await gm('Ulan', 'huy 88776655');
  check('huỷ theo MĐH → mã về kho', /Đã trả mã/.test(r) && (await get(`lineCoupons/${byOrder[0].id}`)).status === 'UNUSED');
  // "Không lấy, trả mã" → về kho ngay; không chạm quá 15 phút → tự hoàn về kho + báo trong nhóm
  r = await pb('Uhoa', claims.find((d) => /iPhone/.test(d)));
  const held1 = (await query('lineCoupons', 'storeCode', STORE)).find((c) => c.confirmed === false);
  r = await pb('Uhoa', postbacks().find((d) => /"a":"px"/.test(d)));
  const oldBtn = postbacks(2).find((d) => /"a":"pk"/.test(d)) || '';
  check('chạm "Không lấy" → mã về kho', /Đã trả mã về kho/.test(r) && (await get(`lineCoupons/${held1.id}`)).status === 'UNUSED', r);
  r = await pb('Uhoa', claims.find((d) => /iPhone/.test(d)));
  {
    const again = (await query('lineCoupons', 'storeCode', STORE)).find((c) => c.confirmed === false);
    const reused = again && again.id === held1.id;
    const rr = await pb('Uhoa', oldBtn);
    check('thẻ cũ (đã trả) bấm copy → hết hiệu lực, không lấy được mã giữ lần mới', /hết hiệu lực/.test(rr) && (await get(`lineCoupons/${again.id}`)).status === 'SENT', `${rr} reused=${reused}`);
  }
  const held2 = (await query('lineCoupons', 'storeCode', STORE)).find((c) => c.confirmed === false);
  const lateBtn = postbacks(2).find((d) => /"a":"pk"/.test(d));
  await put(`lineCoupons/${held2.id}`, { ...(await get(`lineCoupons/${held2.id}`)), holdUntil: Date.now() - 1000 });
  r = await gm('Ulan', 'tk');
  const back = await get(`lineCoupons/${held2.id}`);
  check('quá 15 phút không chạm → mã hoàn về kho, nhóm được báo', back.status === 'UNUSED' && /về kho/.test(r) && /Hoa/.test(r), r.slice(0, 160));
  r = await gm('Ulan', 'tk');
  check('báo hoàn về kho chỉ một lần', !/về kho/.test(r));
  r = await pb('Uhoa', lateBtn);
  check('bấm "Nhận mã" sau khi đã hoàn → thẻ hết hiệu lực', /hết hiệu lực/.test(r) && (await get(`lineCoupons/${held2.id}`)).status === 'UNUSED', r);

  r = await gm('Uhoa', 'trời đẹp ghê');
  check('chat thường trong nhóm không bị PMH bắt', !/PMH|mã/.test(r));
  r = await gm('Uhoa', 'duyệt nhé');
  check('chữ "duyệt" thường không có yêu cầu chờ → im lặng', r === '' || !/duyệt cấp mã|chờ duyệt/i.test(r));

  // Tắt tự duyệt → yêu cầu chờ, quản lý gõ DUYỆT
  await admin({ op: 'configSave', config: { autoApprove: false } });
  r = await gm('Ulan', 'Form mẫu lấy PMH\nKho: 910\nMĐH: 99887766\nSản phẩm: iPhone 16');
  const reqs = await query('lineCouponReqs', 'storeCode', STORE);
  check('tắt tự duyệt → ghi yêu cầu chờ duyệt', reqs.length === 1 && reqs[0].status === 'pending', r.split('\n')[0]);
  r = await gm('Ulan', 'DUYỆT');
  check('nhân viên gõ DUYỆT → từ chối', /Chỉ người duyệt/.test(r));
  await put(`lineMembers/${STORE}_Umgr`, { storeCode: STORE, lineUserId: 'Umgr', lineName: 'QL', uid: 'u_mgr', appName: 'Quản Lý', lastSeen: Date.now(), groups: [] });
  r = await gm('Umgr', 'DUYỆT');
  const appr = (await query('lineCoupons', 'orderId', '99887766'))[0];
  check('quản lý gõ DUYỆT → giữ mã cho người xin, kèm thẻ "Nhận mã"', /Đã duyệt 1/.test(r) && appr?.status === 'SENT' && appr.confirmed === false && /Nhận mã/.test(JSON.stringify(rawReplies.at(-1))), r.split('\n')[0]);
  r = await pb('Umgr', postbacks().find((d) => /"a":"pk"/.test(d)));
  check('quản lý không bấm "Nhận mã" thay người xin', /chỉ người xin/.test(r));
  r = await gm('Ulan', 'nhận phiếu');
  const takeBtn = postbacks().find((d) => /"a":"pk"/.test(d));
  check('"nhận phiếu" → mở lại thẻ mã đang giữ', !!takeBtn && /Nhận mã/.test(JSON.stringify(rawReplies.at(-1))));
  r = await pb('Ulan', takeBtn);
  const apprReq = (await query('lineCouponReqs', 'storeCode', STORE))[0];
  check('người xin bấm "Nhận mã" → thẻ copy mã, ghi đã dùng, yêu cầu ghi mã', (await get(`lineCoupons/${appr.id}`)).status === 'USED' && apprReq.code === appr.code && JSON.stringify(rawReplies.at(-1)).includes(appr.code));
  await admin({ op: 'configSave', config: { autoApprove: true } });

  // Lọc tin chuyển tiếp (chat riêng)
  await put(`lineMembers/${STORE}_Ulan`, { ...(await get(`lineMembers/${STORE}_Ulan`)), pmhNames: ['Str_Tuấn_22094-TC'] });
  const FWD = 'TC_1331_Trân_168500\n➜ PMH ICT200 : WQE5TPWMD0\n__________\nTC_910_TUẤN_22094\n➜ PMH ICT50 : AKY950Q6DX\n__________\nTC_910_TUẤN_22094\n➜ PMH ICT200 : ALDHBTRU5B';
  r = await dm('Ulan', FWD);
  const filtered = await query('lineFiltered', 'storeCode', STORE);
  check('lọc tin chuyển tiếp → chỉ mã đứng tên mình', filtered.length === 2 && filtered.every((x) => /AKY950Q6DX|ALDHBTRU5B/.test(x.code)), JSON.stringify(filtered.map((x) => x.code)));
  // Trong nhóm: tin phát mã (mũi tên ➔ như tin thật) tự lọc cho đúng người đứng tên
  r = await gm('Uhoa', '——————\nTC_910_TUẤN_22094\n➔ PMH DGD100 : RWLEAM9T0N\n——————');
  const gf = (await query('lineFiltered', 'storeCode', STORE)).find((x) => x.code === 'RWLEAM9T0N');
  check('nhóm: tin phát mã ➔ tự lọc cho người đứng tên (Lan)', !!gf && gf.byKey === 'Ulan', JSON.stringify(gf || null) + ' | ' + r.slice(0, 80));
  r = await gm('Uhoa', 'TC_1331_Trân_168500\n➔ PMH ICT200 : ZZQ5TPWMD9');
  check('nhóm: mã không của ai trong kho → im lặng', r === '' && !(await query('lineFiltered', 'storeCode', STORE)).some((x) => x.code === 'ZZQ5TPWMD9'), r);
  // Thẻ lọc: một nút "Chạm để copy" → ai bấm thì ghi người đó đã dùng, trả mã + nút copy
  const fuBtn = postbacks(3).find((d) => d.includes('"a":"fu"') && d.includes(gf ? gf.id || '' : '')) || postbacks(3).find((d) => d.includes('"a":"fu"'));
  check('thẻ lọc nhóm: không có nút xám "Đã dùng mã này"', !!fuBtn && rawReplies.slice(-3).map((x) => JSON.stringify(x)).filter((j) => j.includes('\\"a\\":\\"fu\\"')).every((j) => !/Đã dùng mã này/.test(j)));
  // Bấm "Báo đã dùng" là ghi ngay, không hỏi lại: cả lượt bấm chỉ sinh đúng 1 tin trong nhóm
  const before = rawReplies.length;
  r = await pb('Uhoa', fuBtn);
  const fuReplies = rawReplies.slice(before);
  check(
    'bấm "Báo đã dùng" → đúng 1 tin "<người bấm> đã sử dụng <PMH> <STT>", không popup',
    fuReplies.length === 1 && fuReplies[0].length === 1 && fuReplies[0][0].type === 'text' && /Hoa.*đã sử dụng PMH DGD100 · PMH \d{4} lúc /.test(r),
    r,
  );
  const usedDoc = (await query('lineFiltered', 'storeCode', STORE)).find((x) => x.code === 'RWLEAM9T0N');
  check('thẻ đã bấm → ghi đã dùng', usedDoc?.status === 'USED' && usedDoc.usedByKey === 'Uhoa');
  r = await pb('Ulan', fuBtn);
  check('bấm lại thẻ đã dùng → im lặng (chỉ bấm 1 lần)', r === '', r);
  r = await pb('Uhoa', fuBtn);
  check('người bấm đầu bấm lại → cũng im lặng', r === '', r);
  // Popup xác nhận kiểu cũ còn nằm trong lịch sử chat: "Không" (fx) không ghi gì, "Đã dùng" (fk) vẫn ghi như trước
  const oldCard = filtered.find((x) => x.code === 'AKY950Q6DX');
  const noReply = await pb('Uhoa', JSON.stringify({ a: 'fx', id: oldCard.id }));
  const afterNo = await get(`lineFiltered/${oldCard.id}`);
  r = await pb('Uhoa', JSON.stringify({ a: 'fk', id: oldCard.id }));
  const afterYes = await get(`lineFiltered/${oldCard.id}`);
  check(
    'popup cũ đã gửi: "Không" → im lặng, chưa ghi; "Đã dùng" → ghi đã dùng, báo tên người bấm',
    noReply === '' && afterNo.status === 'UNUSED' && /Hoa.*đã sử dụng PMH ICT50 · PMH \d{4} lúc /.test(r) && afterYes.status === 'USED' && afterYes.usedByKey === 'Uhoa',
    r,
  );
  r = await dm('Ulan', 'csd');
  check('csd chỉ hiện thẻ chưa dùng', !/RWLEAM9T0N|DGD100/.test(JSON.stringify(rawReplies.at(-1))) && /chưa dùng/.test(JSON.stringify(rawReplies.at(-1))), r.slice(0, 80));

  // Chat BOT từ khoá
  console.log('Chat BOT & nhóm vai trò');
  await admin({ op: 'keywordSave', keyword: 'giờ mở cửa', replyText: 'Kho mở 8h–22h' });
  await new Promise((ok) => setTimeout(ok, 31000)); // bot nhớ danh sách từ khoá 30 giây
  r = await gm('Uhoa', 'giờ mở cửa');
  check('từ khoá đúng → trả lời', /8h–22h/.test(r));
  r = await gm('Uhoa', 'giờ mở cửa hôm nay sao');
  check('khớp chính xác: câu dài hơn không trả lời', !/8h–22h/.test(r));
  // Nhóm vai trò
  r = await gm('Uhoa', '/nhom vao thu ngan');
  r = await gm('Ulan', '/nhom vao thu ngan');
  const tg = await get(`lineTagGroups/${STORE}_thu-ngan`);
  check('/nhom vao → thêm thành viên', tg && Object.keys(tg.members || {}).length === 2, JSON.stringify(tg?.members));
  r = await gm('Umgr', '@thu-ngan ra quầy nhé');
  const tagMsg = JSON.stringify(rawReplies.at(-1));
  check('@nhóm → tag đủ thành viên', /textV2/.test(tagMsg) && /Uhoa/.test(tagMsg) && /Ulan/.test(tagMsg));
  await put(`lineGroups/${STORE}_Cg3`, { storeCode: STORE, groupId: 'Cg3', chatType: 'group', name: 'Nhóm tắt PMH', active: true, features: { pmhStock: false, keywords: false, tagGroups: false } });
  r = await gm('Uhoa', 'tk', 'Cg3');
  check('nhóm tắt tồn kho: tk im lặng', !/"a":"pc"/.test(JSON.stringify(rawReplies.at(-1))) || r === '');
  r = await gm('Uhoa', 'giờ mở cửa', 'Cg3');
  check('nhóm tắt Chat BOT: không trả lời từ khoá', !/8h–22h/.test(r));

  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} đạt`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
