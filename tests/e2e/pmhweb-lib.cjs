/* Dùng chung cho các bài kiểm thử lấy PMH từ admintnb.com (pmhweb*.cjs): LINE giả lập, webhook, pmhWebApi, dữ liệu kho thử.
 * Không gọi mạng. Mỗi bài dùng một project riêng trên cùng Emulator nên chạy song song được.
 */
const crypto = require('crypto');
const path = require('path');
const ROOT = path.join(__dirname, '../..');
module.exports = (PROJECT) => {
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.GCLOUD_PROJECT = PROJECT;
const lib = (id) => require(require.resolve(id, { paths: [path.join(ROOT, 'functions')] }));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}

// ───── LINE giả lập ─────
const STORE = '910', SECRET = 'test-secret', LIFF = '2001234567-AbCdEfGh';
const replies = [], pushes = [], loading = [];
const usedTokens = new Set(); // mã trả lời của LINE chỉ dùng được một lần
let quota = { limit: 200, used: 0 };
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const u = String(url);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (!u.startsWith('https://api.line.me/')) return realFetch(url, init);
  if (u.endsWith('/oauth2/v2.1/verify')) {
    const p = new URLSearchParams(init.body);
    return p.get('client_id') === LIFF.split('-')[0] && p.get('id_token').startsWith('idt:') ? json({ sub: p.get('id_token').slice(4) }) : json({ error: 'invalid_request' }, 400);
  }
  if (u.endsWith('/message/reply')) {
    const b = JSON.parse(init.body);
    if (usedTokens.has(b.replyToken)) return json({ message: 'Invalid reply token' }, 400);
    usedTokens.add(b.replyToken);
    replies.push(b.messages);
    return json({ sentMessages: [] });
  }
  if (u.endsWith('/chat/loading/start')) { loading.push(JSON.parse(init.body)); return json({}, 202); }
  if (u.endsWith('/message/push')) { pushes.push(JSON.parse(init.body)); return json({ sentMessages: [] }); }
  if (u.endsWith('/message/quota/consumption')) return json({ totalUsage: quota.used });
  if (u.endsWith('/message/quota')) return json({ type: 'limited', value: quota.limit });
  if (/\/(profile|member)\//.test(u)) return json({ displayName: 'Khách lạ' });
  return json({});
};

const fns = require('../../functions/lib/index.js');
const db = lib('firebase-admin/firestore').getFirestore();
const express = lib('express');
const app = express();
app.use(express.json({ limit: '2mb' }), express.text({ type: 'text/*' })); // như Cloud Functions
app.all('*', (req, res) => fns.pmhWebApi(req, res));

let seq = 0;
async function hook(source, text, postback) {
  const what = postback ? { type: 'postback', postback: { data: postback } } : { type: 'message', message: { type: 'text', id: `m${seq}`, text } };
  const body = JSON.stringify({ destination: 'bot', events: [{ ...what, webhookEventId: `p${++seq}`, timestamp: Date.now(), replyToken: `rt${seq}`, mode: 'active', source }] });
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64');
  const before = replies.length;
  await new Promise((resolve, reject) => {
    const req = { method: 'POST', query: { s: STORE }, rawBody: Buffer.from(body), headers: { 'x-line-signature': sig }, get: (h) => (h.toLowerCase() === 'x-line-signature' ? sig : undefined), body: JSON.parse(body) };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, send() { resolve(); return this; }, set() { return this; }, setHeader() {}, getHeader() {}, end() { resolve(); } };
    Promise.resolve(fns.lineWebhook(req, res)).catch(reject);
  });
  return JSON.stringify(replies.slice(before));
}
const dm = (userId, text) => hook({ type: 'user', userId }, text);
/** Chạm một loại trên thẻ chọn: thẻ là tin bot vừa trả, tên là chữ người dùng thấy */
const tap = (userId, card, label, source = { type: 'user', userId }) => {
  const find = (n) => (n && typeof n === 'object' ? (n.type === 'postback' && n.displayText === label ? n.data : Object.values(n).map(find).find(Boolean)) : null);
  const data = find(JSON.parse(card));
  if (!data) throw new Error(`không thấy "${label}" trên thẻ`);
  return hook(source, '', data);
};
const gm = (userId, text) => hook({ type: 'group', groupId: 'Cg1', userId }, text);
const admin = (data, uid = 'u_mgr') => fns.linePmhAdmin.run({ data: { storeCode: STORE, ...data }, auth: { uid, token: {} }, rawRequest: { headers: {} } });
const state = async () => (await db.doc(`linePmhWeb/${STORE}`).get()).data();
const reqDoc = async (order) => (await db.doc(`linePmhWebReqs/${STORE}_${order}`).get()).data();
const notes = async (uid) => (await db.collection('notifications').where('uid', '==', uid).get()).docs.map((d) => `${d.get('title')} ${d.get('body')}`);
/** Tua đồng hồ nhịp nghỉ: coi như lần lấy trước đã cách hơn một nhịp */
const skipGap = () => db.doc(`linePmhWeb/${STORE}`).set({ lastStartAt: Date.now() - 600000 }, { merge: true });
const order = (n) => `00910SO2612${String(n).padStart(7, '0')}`;

/** Mở máy chủ giả lập và tạo kho thử: hai nhân viên, một PG, một người đã nghỉ, một quản lý */
const setup = async () => {
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const BASE = `http://127.0.0.1:${srv.address().port}`;
  const api = async (p, body, token) => {
    const r = await realFetch(BASE + p, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  await db.doc(`lineBotSecrets/${STORE}`).set({ token: 'test-token', secret: SECRET });
  await db.doc(`lineBots/${STORE}`).set({ storeCode: STORE, enabled: true, basicId: '@bot910', botName: 'Bot 910' });
  await db.doc(`stores/${STORE}`).set({ code: STORE, name: 'Kho thử' });
  const user = async (key, uid, fullName, role = 'staff', extra = {}) => {
    await db.doc(`users/${uid}`).set({ fullName, role, status: 'active', storeCode: STORE, ...extra });
    if (key) await db.doc(`lineMembers/${STORE}_${key}`).set({ storeCode: STORE, lineUserId: key, lineName: fullName, uid, appName: fullName, lastSeen: Date.now(), groups: [] });
  };
  await user('Uhoa', 'u_hoa', 'Nguyễn Thị Hoa');
  await user('Ulan', 'u_lan', 'Trần Thị Lan');
  await user('Upg', 'u_pg', 'PG Samsung', 'pg');
  await user('Uoff', 'u_off', 'Người Nghỉ Việc', 'staff', { status: 'disabled' });
  await user('', 'u_mgr', 'Quản Lý', 'manager');
  return { srv, BASE, api, user };
};
/** In kết quả, thoát mã 1 nếu có lỗi */
const finish = () => {
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad} đạt, ${bad} lỗi`);
  process.exit(bad ? 1 : 0);
};
return { ROOT, STORE, LIFF, check, sleep, until, replies, pushes, loading, quota, realFetch, db, hook, dm, gm, tap, admin, state, reqDoc, notes, skipGap, order, setup, finish, fns };
};
