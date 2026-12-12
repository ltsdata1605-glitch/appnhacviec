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
  r = await dm('Uhoa', 'mai em làm ca gì');
  check('mai: nghỉ', /Nghỉ/.test(r));

  await put(`productNotes/${STORE}_SM-A556`, { storeCode: STORE, code: 'SM-A556', name: 'Galaxy A55', pitch: 'Pin 2 ngày, chống nước IP67', gift: 'Tặng ốp lưng', updatedAt: Date.now() - 3600000, updatedByName: 'Quản Lý' });
  r = await dm('Uhoa', 'sp sm-a556');
  check('tra ghi chú sản phẩm theo mã', /Galaxy A55/.test(r) && /IP67/.test(r) && /Tặng ốp lưng/.test(r));
  r = await dm('Uhoa', 'sp 999999');
  check('mã chưa có ghi chú → hướng dẫn thêm', /Chưa có ghi chú/.test(r));

  console.log('Trong nhóm');
  r = await gm('Ulan', 'Chào cả nhà');
  check('tin nhắn thường trong nhóm: bot im lặng', r === '');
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

  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} đạt`);
  process.exit(ok === results.length ? 0 : 1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
