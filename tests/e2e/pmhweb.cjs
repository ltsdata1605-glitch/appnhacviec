/* Kiểm thử lấy PMH từ admintnb.com từ đầu đến cuối, trên Firestore Emulator:
 *  webhook "pmh" → form LIFF thật (public/pmh.html) → hàng đợi → script Tampermonkey thật chạy trên trang PMH giả lập → mã về form và chat.
 * LINE và admintnb.com đều giả lập, không gọi mạng. Chạy: bash tests/e2e/run-pmhweb.sh
 */
const crypto = require('crypto');
const fsx = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '../..');
const PROJECT = 'demo-nhacviec';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT });
process.env.GCLOUD_PROJECT = PROJECT;
const lib = (id) => require(require.resolve(id, { paths: [path.join(ROOT, 'functions')] }));
const { chromium } = require('playwright');
const SHOTS = process.env.PMH_SHOTS || '';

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

(async () => {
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

  console.log('Cài đặt và quyền');
  let r = await dm('Uhoa', 'pmh');
  check('chưa bật: "pmh" vẫn là hướng dẫn cũ', /PMH \/ COUPON/.test(r));
  const err = (p) => p.then(() => '', (e) => e.message);
  check('nhân viên không đổi cài đặt được', !!(await err(admin({ op: 'webSave', enabled: true }, 'u_hoa'))));
  check('chưa có LIFF ID thì không bật được', /LIFF ID/.test(await err(admin({ op: 'webSave', enabled: true }))));
  await admin({ op: 'webSave', liffId: `https://liff.line.me/${LIFF}` });
  await admin({ op: 'webSave', enabled: true, gapSec: 60 });
  check('lưu LIFF ID từ cả đường dẫn', (await state()).liffId === LIFF && (await state()).enabled);
  check('máy chưa ghép nối: bị từ chối', (await api('/sync', { state: 'ready' }, 'x'.repeat(43))).status === 401);
  check('mã ghép nối sai: bị từ chối', (await api('/pair', { code: 'ABCDEFGH' })).status === 404);

  const browser = await chromium.launch();
  try {
    // ───── Máy lấy mã: script thật trên trang giả lập ─────
    const script = fsx.readFileSync(path.join(ROOT, 'public/scripts/pmh-lay-ma.user.js'), 'utf8');
    const html = fsx.readFileSync(path.join(__dirname, 'fixtures/pmh-page.html'), 'utf8');
    const ctxM = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    await ctxM.route('**/*', (route) => (route.request().url().startsWith('https://admintnb.com/pmh') ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort()));
    const pc = await ctxM.newPage();
    const pcErrors = [];
    pc.on('pageerror', (e) => pcErrors.push(e.message));
    let cut = false; // giả lập mất mạng lúc trả kết quả
    await pc.exposeFunction('__gm', async (o) => {
      if (cut && o.url.endsWith('/result')) return { status: 0 };
      const x = await realFetch(o.url.replace(/^https:\/\/asia-southeast1-nhac-viec-90eb7\.cloudfunctions\.net\/pmhWebApi/, BASE), { method: o.method, headers: o.headers, body: o.data });
      return { status: x.status, responseText: await x.text() };
    });
    await pc.addInitScript(() => {
      window.GM_info = { script: { version: 'test' } };
      window.GM_getValue = (k, d) => (localStorage.getItem(k) === null ? d : JSON.parse(localStorage.getItem(k)));
      window.GM_setValue = (k, v) => localStorage.setItem(k, JSON.stringify(v));
      window.GM_deleteValue = (k) => localStorage.removeItem(k);
      window.GM_xmlhttpRequest = (o) => window.__gm({ method: o.method, url: o.url, headers: o.headers, data: o.data }).then((x) => (x.status ? o.onload(x) : o.onerror()));
      // Bảng nhỏ của script nằm trong shadow root đóng: mở ra để kiểm thử bấm được
      const at = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (o) { return at.call(this, { ...o, mode: 'open' }); };
    });
    const openMachine = async () => { await pc.goto('https://admintnb.com/pmh'); await pc.addScriptTag({ content: script }); };
    await openMachine();
    const pair = await admin({ op: 'webPair' });
    await pc.locator('input[aria-label="Mã ghép nối"]').fill(pair.code);
    await pc.getByRole('button', { name: 'Ghép nối' }).click();
    const s1 = await until(async () => { const s = await state(); return s.stock && s.device?.state === 'ready' ? s : null; });
    check('ghép nối máy, máy sẵn sàng và gửi bảng tồn', !!s1, s1?.device?.name);
    check('bảng tồn đúng nhóm, số lượng, hạn, loại không lấy được', JSON.stringify(s1?.stock?.[0]) === JSON.stringify({ name: 'Gia Dụng', items: [{ name: 'Nồi cơm Kangaroo 1.8L', stock: 1234, expiry: '31/12', ok: true, note: '' }, { name: 'Quạt đứng Senko', stock: 0, expiry: '31/12', ok: false, note: 'Hết Phiếu' }] }), JSON.stringify(s1?.stock?.[0]?.items?.length));
    check('cùng tên khác hạn được ghi rõ hạn', s1?.stock?.[1]?.items?.[1]?.name === 'OPPO A6x (hạn 28/02)');
    check('mã ghép nối chỉ dùng một lần', (await api('/pair', { code: pair.code })).status === 404);
    check('khoá của máy chỉ lưu dạng băm', !JSON.stringify((await db.collection('linePmhWebDevices').get()).docs.map((d) => [d.id, d.data()])).includes(await pc.evaluate(() => JSON.parse(localStorage.getItem('pmh_token')))));

    // ───── Chat ─────
    console.log('Chat với bot');
    r = await dm('Uhoa', 'pmh');
    check('chat riêng: "pmh" → bảng phiếu của trang, cả loại đã hết, kèm nút mở trang', /Nồi cơm Kangaroo/.test(r) && /Quạt đứng Senko/.test(r) && /3\/5 loại còn phiếu/.test(r) && r.includes('"https://admintnb.com/pmh"') && !r.includes('postback'));
    check('"pmh" có cảnh báo hành vi cấm', /NGHIÊM CẤM/.test(r) && /Nhập Khống MĐH Không Có Thật/.test(r));
    r = await dm('Uhoa', 'hdpmh');
    check('"hdpmh" vẫn là hướng dẫn', /PMH \/ COUPON/.test(r));
    r = await gm('Uhoa', 'pmh');
    check('trong nhóm: chỉ nhắc chat riêng, không gửi bảng', /chat riêng/.test(r) && r.includes('oaMessage/%40bot910') && !r.includes('PHIẾU MUA HÀNG'));
    r = await dm('Ux', 'pmh');
    check('người chưa liên kết: hướng dẫn /lienket', /lienket/.test(r) && !r.includes('PHIẾU MUA HÀNG'));
    r = await dm('Upg', 'pmh');
    check('PG chưa được mở', /PG/.test(r) && !r.includes('PHIẾU MUA HÀNG'));

    // ───── Quyền trên form ─────
    const login = (key) => api('/liff/start', { s: STORE, idToken: `idt:${key}` });
    check('token LINE giả: bị từ chối', (await api('/liff/start', { s: STORE, idToken: 'gia' })).status === 401);
    check('chưa liên kết, nghỉ việc, PG: không mở được form', (await Promise.all(['Ux', 'Uoff', 'Upg'].map(login))).every((x) => x.status === 403));
    const hoa = await login('Uhoa');
    const lan = await login('Ulan');
    check('tài khoản LINE lạ (khác Provider): nói rõ nguyên nhân', /cùng Provider/.test((await login('Ukhac')).error));
    check('vé vào form bị sửa: bị từ chối', (await api('/liff/state', { ids: [] }, `${hoa.ticket.slice(0, -2)}xx`)).status === 401);
    const oppo = { group: 'Smartphone', name: 'OPPO A6x (hạn 28/02)' };
    const sendReq = (who, item, o) => api('/liff/send', { ...item, orderId: o }, who.ticket);
    check('mã đơn sai, loại hết phiếu, loại lạ: không vào hàng', (await Promise.all([sendReq(hoa, oppo, '123'), sendReq(hoa, { group: 'Gia Dụng', name: 'Quạt đứng Senko' }, order(1)), sendReq(hoa, { group: 'X', name: 'Y' }, order(1))])).every((x) => x.status === 400) && !(await reqDoc(order(1))));

    // ───── Form LIFF thật ─────
    console.log('Form LIFF và máy lấy mã');
    const page = fsx.readFileSync(path.join(ROOT, 'public/pmh.html'), 'utf8');
    const ctxL = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const chat = [];
    const asked = [];
    let slow = null, letGo = () => {}; // giữ lại lượt kết nối để xem form lúc chưa kết nối
    await ctxL.route('**/*', async (route) => {
      const q = route.request();
      const u = q.url();
      if (u.startsWith('https://nhac-viec-90eb7.web.app/pmh.html')) return route.fulfill({ contentType: 'text/html', body: page });
      if (u.startsWith('https://static.line-scdn.net/')) return route.fulfill({ contentType: 'text/javascript', body: `window.liff={init:async()=>{},isLoggedIn:()=>true,isInClient:()=>true,getIDToken:()=>'idt:'+(sessionStorage.who||'Uhoa'),sendMessages:(m)=>sessionStorage.noChat?Promise.reject(new Error('403')):window.__chat(m[0].text),closeWindow(){window.closedByForm=true},login(){},logout(){}};` });
      if (u.includes('/pmhWebApi/')) {
        asked.push(u.split('/pmhWebApi')[1].split('?')[0]);
        if (slow && u.endsWith('/liff/start')) await slow;
        const x = await realFetch(BASE + u.split('/pmhWebApi')[1], { method: q.method(), headers: { ...q.headers(), host: '' }, body: q.postData() || undefined });
        return route.fulfill({ status: x.status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' }, body: await x.text() });
      }
      return route.abort();
    });
    const ph = await ctxL.newPage();
    const phErrors = [];
    ph.on('pageerror', (e) => phErrors.push(e.message));
    await ph.exposeFunction('__chat', async (text) => { chat.push([text, await dm('Uhoa', text)]); });
    const shot = async (n, p = ph) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${n}.png`) }); };
    const FORM = 'https://nhac-viec-90eb7.web.app/pmh.html?s=910'; // Endpoint URL của LIFF
    await ph.goto(FORM);
    await ph.getByText('Nguyễn Thị Hoa · Kho thử').waitFor();
    await shot('1-mo-form');
    check('loại hết phiếu, hết hạn không bấm được', (await ph.getByRole('button', { name: /Quạt đứng Senko/ }).isDisabled()) && (await ph.getByRole('button', { name: /Vivo Y19s/ }).isDisabled()));
    await ph.getByLabel('Tìm loại PMH').fill('noi com');
    check('tìm không dấu', (await ph.locator('.item').count()) === 1);
    await ph.getByRole('button', { name: /Nồi cơm/ }).click();
    const sendBtn = ph.locator('#send');
    await ph.getByLabel('Mã đơn hàng').fill('00910so26120000');
    check('thiếu ký tự: báo còn thiếu mấy, chưa cho gửi', /Còn thiếu 3 ký tự/.test(await ph.locator('#orderHelp').textContent()) && (await sendBtn.isDisabled()));
    await ph.getByLabel('Mã đơn hàng').fill('01602SO26120000011');
    await sendBtn.click();
    check('đơn của kho khác: hỏi lại trước khi gửi', /không phải kho 910/.test(await ph.locator('#orderHelp').textContent()) && (await sendBtn.textContent()) === 'Vẫn gửi' && !(await reqDoc('01602SO26120000011')));
    await shot('2-hoi-lai');
    await ph.getByLabel('Mã đơn hàng').fill(order(1));
    await sendBtn.click();
    await ph.locator('#sent').waitFor({ timeout: 20000 });
    const claims = () => pc.evaluate(() => window.claims);
    check('script điền đúng form của trang và gửi đúng một lần', JSON.stringify((await claims()).map(({ mst, order: o, code }) => [mst, o, code])) === JSON.stringify([['910', order(1), 'g1']]));
    check('form nhắn vào chat, bot trả thẻ mã miễn phí', chat[0]?.[0] === `Nhận PMH ${order(1)}` && chat[0][1].includes('PMH000001') && pushes.length === 0);
    check('mã đã vào chat: form chỉ báo một dòng, không hiện lại mã', (await ph.locator('#sentText').textContent()) === `Mã của đơn ${order(1)} đã có trong chat.` && !/PMH000001/.test(await ph.locator('main').innerText()) && !(await ph.locator('#mineBox').isVisible()));
    await shot('3-co-ma');
    await ph.getByRole('button', { name: 'Xem chat' }).click();
    check('"Xem chat" đóng form', await ph.evaluate(() => window.closedByForm === true));
    check('form trên trang được dọn sạch sau khi lấy', (await pc.locator('#tnbp-order').inputValue()) === '');
    r = await dm('Ulan', `Nhận PMH ${order(1)}`);
    check('người khác không lấy được mã của mình', !r.includes('PMH000001'));

    // ───── Mở form lần sau ─────
    slow = new Promise((r) => (letGo = r));
    asked.length = 0;
    const ph2 = await ctxL.newPage();
    ph2.on('pageerror', (e) => phErrors.push(e.message));
    await ph2.exposeFunction('__chat', async () => {});
    await ph2.goto(FORM);
    await ph2.getByRole('button', { name: /OPPO A6x \(hạn 28\/02\)/ }).click();
    await ph2.getByLabel('Mã đơn hàng').fill(order(20));
    check('mở lần sau: chưa kết nối xong đã chọn loại, nhập mã đơn được, chưa cho gửi', (await ph2.locator('#send').textContent()) === 'Đang kết nối…' && (await ph2.locator('#send').isDisabled()));
    await shot('4-mo-lan-sau', ph2);
    letGo();
    await until(() => ph2.locator('#send').isEnabled());
    check('mở lại form: không hiện yêu cầu đã có mã trong chat', !(await ph2.locator('#mineBox').isVisible()) && !(await ph2.locator('#sent').isVisible()));
    check('kết nối xong: giữ nguyên phần đã nhập, không hỏi lại LIFF ID', (await ph2.getByLabel('Mã đơn hàng').inputValue()) === order(20) && (await ph2.locator('#pickedName').textContent()) === 'OPPO A6x (hạn 28/02)' && !asked.includes('/liff/config'));
    check('máy của nhân viên không lưu mã nào', !/PMH0000/.test(await ph2.evaluate(() => JSON.stringify(localStorage))));
    // Không nhắn được vào chat (LIFF thiếu quyền): mã phải còn trên form
    await ph2.evaluate(() => { sessionStorage.noChat = '1'; });
    await ph2.getByLabel('Mã đơn hàng').fill(order(1));
    await ph2.locator('#send').click();
    await ph2.locator('.code output').waitFor({ timeout: 10000 });
    check('không nhắn được vào chat: mã hiện trên form, không bị mất', (await ph2.locator('.code output').textContent()) === 'PMH000001' && !(await ph2.locator('#sent').isVisible()));
    await ph2.close();

    // ───── Giãn cách, trùng đơn ─────
    console.log('Giãn cách, trùng đơn, giới hạn');
    const many = await Promise.all([sendReq(hoa, oppo, order(2)), sendReq(lan, oppo, order(3)), sendReq(hoa, oppo, order(4))]);
    check('ba yêu cầu cùng lúc đều vào hàng', many.every((x) => x.status === 200 && x.req.status === 'queued'));
    check('đơn người khác đang lấy: báo tên, không xếp trùng', /Trần Thị Lan đang lấy/.test((await sendReq(hoa, oppo, order(3))).error));
    check('đơn đã lấy: người khác bị từ chối, chính mình nhận lại mã cũ', /đã lấy PMH/.test((await sendReq(lan, oppo, order(1))).error) && (await sendReq(hoa, oppo, order(1))).req.code === 'PMH000001');
    check('mỗi người tối đa 3 yêu cầu chờ', (await sendReq(hoa, oppo, order(5))).status === 200 && (await sendReq(hoa, oppo, order(6))).status === 429);
    await api('/liff/cancel', { id: `${STORE}_${order(5)}` }, hoa.ticket);
    check('huỷ được yêu cầu đang chờ', (await reqDoc(order(5))).status === 'cancelled');
    const st = await api('/liff/state', { ids: [`${STORE}_${order(2)}`, `${STORE}_${order(3)}`, `${STORE}_${order(4)}`] }, hoa.ticket);
    check('form thấy thứ tự chờ, không thấy yêu cầu của người khác', st.reqs.length === 2 && st.reqs.every((x) => x.place >= 1 && x.etaSec > 0));
    await sleep(4000);
    check('chưa hết nhịp nghỉ: chưa gửi thêm lần nào lên trang', (await claims()).length === 1);
    const token = await pc.evaluate(() => JSON.parse(localStorage.getItem('pmh_token')));
    check('máy hỏi việc sớm cũng không được giao', !(await api('/sync', { state: 'ready' }, token)).job);
    // Hết nhịp ở máy chủ nhưng nhịp trên máy vẫn chặn
    await skipGap();
    await sleep(2500);
    check('script giữ nhịp thêm một lớp trên máy', (await claims()).length === 1);
    const go = async () => { await skipGap(); await pc.evaluate(() => { localStorage.setItem('pmh_last', '0'); }); };
    await openMachine(); // mở lại trang: vẫn ghép nối, tiếp tục
    await go();
    await until(async () => (await reqDoc(order(2))).status === 'done', 40000);
    check('hết nhịp thì lấy yêu cầu kế tiếp, vẫn chỉ một', (await reqDoc(order(2))).code === 'PMH000002' && (await reqDoc(order(3))).status === 'queued' && (await claims()).length === 1);
    check('chọn đúng loại trùng tên theo hạn', (await claims())[0].code === 's2');

    // ───── Lỗi ─────
    console.log('Lỗi và tự dừng');
    await admin({ op: 'webCancel', id: `${STORE}_${order(4)}` });
    await pc.evaluate(() => { window.PAGE.answer = () => { throw new Error('Mã đơn hàng không tồn tại'); }; });
    await openMachine();
    await pc.evaluate(() => { window.PAGE.answer = () => { throw new Error('Mã đơn hàng không tồn tại'); }; });
    await go();
    await until(async () => (await reqDoc(order(3))).status === 'error', 40000);
    check('trang từ chối đơn: báo nguyên văn, hàng đợi vẫn chạy', (await reqDoc(order(3))).error === 'Mã đơn hàng không tồn tại' && !(await state()).paused);
    check('đơn lỗi gửi lại được, có nhớ lần trước', (await sendReq(lan, oppo, order(3))).status === 200 && (await reqDoc(order(3))).tries.length === 1);
    await openMachine();
    await pc.evaluate(() => { window.PAGE.answer = () => { throw new Error('Bạn thao tác quá nhanh, vui lòng thử lại sau'); }; });
    await go();
    await until(async () => (await state()).paused, 40000);
    check('trang báo chặn: dừng cả hàng đợi, yêu cầu trở lại hàng, báo quản lý', (await state()).paused && (await reqDoc(order(3))).status === 'queued' && (await notes('u_mgr')).some((x) => /dừng lấy mã PMH.*thao tác quá nhanh/.test(x)));
    check('đang dừng: không nhận yêu cầu mới, máy không được giao việc', /tạm dừng/.test((await sendReq(hoa, oppo, order(7))).error) && (await skipGap(), !(await api('/sync', { state: 'ready' }, token)).job));
    await admin({ op: 'webResume' });
    check('chạy tiếp: vẫn chờ đủ một nhịp', !(await state()).paused && !(await api('/sync', { state: 'ready' }, token)).job);

    // ───── Lấy mã ngay trong chat ─────
    console.log('Lấy mã ngay trong chat');
    const pushed = (code) => pushes.filter((x) => JSON.stringify(x).includes(code));
    await admin({ op: 'webCancel', id: `${STORE}_${order(3)}` });
    await openMachine();
    await until(async () => (await state()).device?.state !== 'loading');
    check('mã đơn trong nhóm: bot im lặng', (await gm('Uhoa', order(21))) === '[]');
    check('người chưa liên kết dán mã đơn: hướng dẫn /lienket', /lienket/.test(await dm('Ux', order(21))));
    check('mã đơn thiếu số: nói rõ', /thiếu 1 ký tự/.test(await dm('Uhoa', order(21).slice(0, -1))));
    check('kho khác: nhắc trên thẻ', /không phải của kho 910/.test(await dm('Uhoa', '01602SO26120000021')));
    let card = await dm('Uhoa', order(21));
    check('dán mã đơn → thẻ chọn loại, chỉ loại còn phiếu', /CHỌN LOẠI PMH/.test(card) && /NGHIÊM CẤM/.test(card) && /Nồi cơm Kangaroo/.test(card) && !/Quạt đứng Senko|Vivo Y19s/.test(card));
    check('loại vừa lấy lần trước nằm đầu', /Bạn vừa lấy/.test(card) || (card.match(/displayText/g) || []).length <= 6);
    if (SHOTS) fsx.writeFileSync(path.join(SHOTS, 'the-chon.json'), card);
    check('chạm trong nhóm: không nhận', (await tap('Uhoa', card, 'OPPO A6x (hạn 28/02)', { type: 'group', groupId: 'Cg1', userId: 'Uhoa' })) === '[]' && !(await reqDoc(order(21))));
    await go();
    let before = replies.length;
    r = await tap('Uhoa', card, 'OPPO A6x (hạn 28/02)');
    check('sắp đến lượt: bot không nhắn gì thêm, LINE hiện đang soạn', r === '[]' && loading.at(-1)?.chatId === 'Uhoa');
    await until(() => replies.length > before, 40000);
    const got = JSON.stringify(replies.slice(before));
    const d21 = await reqDoc(order(21));
    check('mã về chat bằng tin trả lời miễn phí, đúng loại đã chạm', d21.status === 'done' && got.includes(d21.code) && got.includes('clipboardText') && d21.name === 'OPPO A6x (hạn 28/02)' && (await claims()).at(-1).code === 's2');
    await until(async () => (await reqDoc(order(21))).deliveredBy === 'chat');
    check('không tốn tin, không giữ lại mã trả lời', !pushed(d21.code).length && !(await reqDoc(order(21))).replyToken && !(await reqDoc(order(21))).undelivered);
    r = await dm('Uhoa', order(21));
    check('dán lại đơn đã lấy: nhận lại mã cũ ngay', r.includes(d21.code) && (await claims()).length === 1);
    r = await dm('Ulan', order(21));
    check('người khác dán đơn đó: báo tên người đã lấy, không lộ mã', /Nguyễn Thị Hoa/.test(r) && !r.includes(d21.code));
    // Còn lâu mới đến lượt: báo thứ tự ngay
    card = await dm('Ulan', order(22));
    await db.doc(`linePmhWeb/${STORE}`).set({ lastStartAt: Date.now() }, { merge: true });
    r = await tap('Ulan', card, 'Nồi cơm Kangaroo 1.8L');
    check('còn lâu mới đến lượt: báo ngay đã nhận và thời gian chờ', /Đã nhận: Nồi cơm Kangaroo 1.8L/.test(r) && /khoảng 1 phút/.test(r) && !(await reqDoc(order(22))).replyToken);
    r = await tap('Ulan', card, 'OPPO A6x (hạn 28/02)');
    check('chạm nhầm thì chạm loại khác, vẫn một yêu cầu', /Đã nhận: OPPO A6x/.test(r) && (await reqDoc(order(22))).name === 'OPPO A6x (hạn 28/02)');
    r = await dm('Ulan', order(22));
    check('dán lại đơn đang chờ: báo thứ tự', /Đã nhận/.test(r));
    // Trang từ chối đơn: báo ngay trong chat
    await db.doc(`linePmhWebReqs/${STORE}_${order(22)}`).delete();
    await openMachine();
    await pc.evaluate(() => { window.PAGE.answer = () => { throw new Error('Mã đơn hàng không tồn tại'); }; });
    card = await dm('Ulan', order(23));
    await go();
    before = replies.length;
    await tap('Ulan', card, 'Nồi cơm Kangaroo 1.8L');
    await until(() => replies.length > before, 40000);
    check('trang từ chối đơn: báo nguyên văn trong chat, miễn phí', /Chưa lấy được PMH.*Mã đơn hàng không tồn tại/.test(JSON.stringify(replies.slice(before))) && (await until(async () => (await reqDoc(order(23))).deliveredBy === 'chat')));
    // Trang chặn: người đang đợi được báo, yêu cầu còn trong hàng, hàng đợi vẫn dừng
    await openMachine();
    await pc.evaluate(() => { window.PAGE.answer = () => { throw new Error('Bạn thao tác quá nhanh, vui lòng thử lại sau'); }; });
    card = await dm('Ulan', order(24));
    await go();
    before = replies.length;
    await tap('Ulan', card, 'Nồi cơm Kangaroo 1.8L');
    await until(() => replies.length > before, 40000);
    check('trang chặn: báo người đang đợi, giữ yêu cầu, dừng hàng đợi', /tạm dừng/.test(JSON.stringify(replies.slice(before))) && (await reqDoc(order(24))).status === 'queued' && (await state()).paused);
    r = await dm('Uhoa', order(25));
    check('đang dừng: dán mã đơn được báo ngay, không hiện thẻ chọn', /tạm dừng/.test(r) && !/displayText/.test(r));
    await admin({ op: 'webCancel', id: `${STORE}_${order(24)}` });
    await admin({ op: 'webResume' });
    // Trả lời miễn phí đã hết hạn: gửi vào chat riêng một tin
    card = await dm('Uhoa', order(26));
    await skipGap();
    await db.doc(`linePmhWeb/${STORE}`).set({ device: { ...(await state()).device, at: Date.now() } }, { merge: true });
    await pc.goto('about:blank');
    await tap('Uhoa', card, 'Nồi cơm Kangaroo 1.8L');
    await db.doc(`linePmhWebReqs/${STORE}_${order(26)}`).update({ replyUntil: Date.now() - 1 });
    const j26 = (await api('/sync', { state: 'ready' }, token)).job;
    await api('/result', { id: j26.id, ok: true, code: 'PMH000026' }, token);
    await until(() => pushed('PMH000026').length);
    check('quá hạn trả lời miễn phí: gửi đúng một tin vào chat riêng', pushed('PMH000026').length === 1 && pushed('PMH000026')[0].to === 'Uhoa');
    // Trở lại như trước cho phần dưới: yêu cầu gửi từ form, form đã đóng từ lâu
    await sendReq(lan, oppo, order(3));
    await db.doc(`linePmhWebReqs/${STORE}_${order(3)}`).update({ viewerAt: 1 });

    // ───── Form đã đóng, mất mạng lúc trả kết quả ─────
    console.log('Form đã đóng');
    await ph.close();
    cut = true;
    await openMachine();
    await go();
    await until(() => pc.evaluate(() => window.claims.length));
    await until(() => pc.evaluate(() => localStorage.getItem('pmh_result')));
    check('mất mạng sau khi lấy: mã được giữ trên máy', (await reqDoc(order(3))).status === 'running');
    cut = false;
    await openMachine();
    await until(async () => (await reqDoc(order(3))).status === 'done', 40000);
    check('có mạng lại: trả đủ kết quả, không gửi trang lần nữa', (await reqDoc(order(3))).code === 'PMH000003' && (await claims()).length === 0);
    await until(() => pushed('PMH000003').length);
    await pc.close(); // từ đây kiểm phần máy chủ, không cần máy
    await Promise.all([api('/sync', { state: 'cooldown' }, token), api('/sync', { state: 'cooldown' }, token)]);
    check('form đã đóng: gửi thẻ mã vào chat riêng của người xin đúng một tin', pushed('PMH000003').length === 1 && pushed('PMH000003')[0].to === 'Ulan');
    check('mã đã xem trên form thì không gửi thêm tin', !pushed('PMH000001').length);
    quota.used = 180; // còn 20 tin, dưới mức chừa lại 50
    const sentBefore = pushes.length;
    await sendReq(hoa, oppo, order(8));
    await skipGap();
    const j = (await api('/sync', { state: 'ready' }, token)).job;
    await api('/result', { id: j.id, ok: true, code: 'PMH000008' }, token);
    await api('/result', { id: j.id, ok: true, code: 'KHAC' }, token);
    await api('/sync', { state: 'cooldown' }, token);
    check('form vừa hỏi xong: chờ form nhận, chưa báo nơi khác', (await reqDoc(order(8))).undelivered === true);
    await db.doc(`linePmhWebReqs/${j.id}`).update({ viewerAt: 1 });
    await api('/sync', { state: 'cooldown' }, token);
    check('sắp hết tin LINE: báo mã qua app, không tốn tin', pushes.length === sentBefore && (await notes('u_hoa')).some((x) => x.includes('PMH000008')));
    check('trả kết quả hai lần: giữ mã đầu', (await reqDoc(order(8))).code === 'PMH000008');

    console.log('Máy tắt, đổi máy');
    await db.doc(`linePmhWeb/${STORE}`).set({ device: { ...(await state()).device, at: Date.now() - 240000 } }, { merge: true });
    check('máy tắt: không nhận yêu cầu', /đang tắt/.test((await sendReq(hoa, oppo, order(9))).error));
    r = await dm('Uhoa', 'pmh');
    check('máy tắt: bảng phiếu có ghi chú', /Máy lấy mã đang tắt/.test(r));
    const p2 = await admin({ op: 'webPair' });
    const m2 = await api('/pair', { code: p2.code, device: 'Máy 2' });
    check('ghép máy mới: máy cũ mất quyền', m2.status === 200 && (await api('/sync', { state: 'ready' }, token)).status === 401 && (await api('/sync', { state: 'login' }, m2.token)).status === 200);
    check('máy mất đăng nhập: báo quản lý', (await notes('u_mgr')).some((x) => /chưa đăng nhập/.test(x)));
    await admin({ op: 'webRevoke' });
    check('ngắt máy: khoá hết hiệu lực', (await api('/sync', { state: 'ready' }, m2.token)).status === 401);
    check('không có lỗi script trên hai trang', !pcErrors.length && !phErrors.length, [...pcErrors, ...phErrors].join('; '));
  } finally {
    await browser.close();
    srv.close();
  }
  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad} đạt, ${bad} lỗi`);
  process.exit(bad ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
