/* Gợi ý bình luận: chạy trọn luồng máy chủ trên Firebase giả lập. Claude và TikTok giả lập ở cổng 9096, không gọi mạng thật.
 * Claude giả cố ý trả lẫn câu trùng, câu đóng vai khách, câu bịa giá.
 * Chạy: npm --prefix functions run build && ANTHROPIC_BASE_URL=http://127.0.0.1:9096 TIKTOK_OEMBED=http://127.0.0.1:9096/oembed npx -y firebase-tools@13 emulators:exec --only firestore,functions --project demo-nhacviec "node tests/comments.emu.cjs"
 */
const path = require('path');
const http = require('http');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
const lib = require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const { initializeApp } = lib('firebase-admin/app');
const { getFirestore } = lib('firebase-admin/firestore');
const { badReason, sameKey } = require('../functions/lib/commentCore.js');
initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = getFirestore();

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, sec = 40) => { for (let i = 0; i < sec * 5; i++) { if (await fn()) return true; await wait(200); } return false; };

// ───────── Claude và TikTok giả ─────────
const WORDS = 'giá góp cỡ điện nước ồn bền gọn màu ngăn đá giặt sấy nấu lắp giao đổi bảo hành kệ bếp phòng khách ngủ trẻ già tiết kiệm mẫu mới cũ rộng hẹp cao thấp nặng nhẹ êm mát ấm khô sạch thơm nhanh chậm dễ khó sáng tối tròn vuông dày mỏng'.split(' ');
const pick = () => WORDS[Math.floor(Math.random() * WORDS.length)];
const calls = [];
let mode = 'ok', captions = 0, slow = 0;
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/oembed')) { captions++; return json({ title: 'Tủ lạnh xả kho cuối năm #tulanh' }); }
    const q = JSON.parse(body);
    calls.push(q);
    if (slow) await wait(slow);
    if (mode === '401') return json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401);
    const n = Number(/Viết (\d+) bình luận/.exec(q.messages[0].content)[1]);
    const list = Array.from({ length: n }, (_, i) => {
      if (mode === 'bad' || i % 6 === 0) return ['Shop ơi còn hàng ko ạ', 'Giá có 5tr490 ib em nha mn', 'Hỏi em về chọn cỡ tủ nha cả nhà', 'Tủ đẹp quá trời luôn á'][i % 4];
      return `Hỏi em ${Array.from({ length: 6 }, pick).join(' ')} nha`;
    });
    json({ id: 'm', type: 'message', role: 'assistant', model: q.model, stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify({ comments: list }) }], usage: { input_tokens: 900, output_tokens: 1500 } });
  });
}).listen(9096);

const NAMES = Array.from({ length: 12 }, (_, i) => `Nguyễn Tên Riêng ${i}`);
const user = (i, o = {}) => db.doc(`users/n${i}`).set({ uid: `n${i}`, fullName: NAMES[i] || `Người Mới ${i}`, role: 'staff', status: 'active', storeCode: '910', ...o });
const TT = 'https://www.tiktok.com/@s/video/7300000000000000001', FB = 'https://www.facebook.com/reel/1';
const ITEMS = [{ id: 'i1', text: 'Clip 1', link: TT }, { id: 'i2', text: 'Clip 2', link: FB, clip: 'Máy giặt 9 ký' }, { id: 'i3', text: 'Xem hướng dẫn', link: 'https://youtu.be/x' }];
const save = (id, o = {}) => db.doc(`rollcalls/${id}`).set({ id, storeCode: '910', title: `RC ${id}`, items: ITEMS, comments: true, audience: { type: 'all' }, dueAt: null, createdBy: 'n0', createdByName: 'x', createdAt: Date.now(), updatedAt: Date.now(), ...o }, { merge: true });
const job = async (id) => (await db.doc(`rollcallCommentJobs/${id}`).get()).data();
const settled = async (id, run = 1) => { await until(async () => { const j = await job(id); return j && j.run >= run && (j.state === 'done' || j.state === 'error'); }); return job(id); };
const mine = async (id) => Object.fromEntries((await db.collection('rollcallComments').where('rollcallId', '==', id).get()).docs.map((d) => [d.get('uid'), d.data()]));
const texts = (m) => Object.values(m).flatMap((d) => Object.values(d.items));

(async () => {
  for (let i = 0; i < 12; i++) await user(i);
  await user(90, { status: 'inactive' });
  await user(91, { storeCode: '1' });
  await db.doc('lineBots/910').set({ storeCode: '910', ai: { enabled: true, keyHint: '…test' } });

  console.log('Chưa cài khoá');
  await save('K');
  let j = await settled('K');
  ok('Báo đúng lý do, không có câu nào', j.state === 'error' && /chưa cài khoá/.test(j.error) && j.made === 0 && j.missing === 24, j);
  await db.doc('lineBotSecrets/910').set({ aiKey: 'test-key' });
  await db.doc('rollcalls/K').update({ commentsAsk: Date.now() });
  j = await settled('K', 2);
  ok('Cài khoá rồi bấm viết thêm: đủ câu', j.state === 'done' && j.made === 24 && !j.error, j);

  console.log('Tạo điểm danh 12 người, 2 clip và 1 link YouTube');
  calls.length = 0; captions = 0;
  await save('A');
  j = await settled('A');
  let a = await mine('A');
  ok('Mỗi người một câu ở từng clip, link YouTube không có câu', j.state === 'done' && j.made === 24 && j.missing === 0 && Object.keys(a).length === 12 && Object.values(a).every((d) => Object.keys(d.items).sort().join() === 'i1,i2'), j);
  ok('Không câu nào trùng', new Set(texts(a).map(sameKey)).size === 24);
  ok('Không câu nào đóng vai khách, bịa giá, lộ rõ không phải nhân viên', texts(a).every((t) => !badReason(t, 'Tủ lạnh xả kho cuối năm Máy giặt 9 ký')), texts(a).filter((t) => badReason(t, '9')));
  const sent = JSON.stringify(calls);
  ok('Đưa cho Claude mô tả TikTok và mô tả quản lý ghi', captions === 1 && sent.includes('Tủ lạnh xả kho cuối năm') && sent.includes('Máy giặt 9 ký'));
  ok('Không gửi tên nhân viên cho Claude', !NAMES.some((n) => sent.includes(n)));
  ok('Có ghi chi phí', (await db.doc('lineBots/910').get()).get('aiUsage').runs >= 2);

  console.log('Lưu mà không đổi link, tích việc');
  const before = calls.length;
  await save('A', { title: 'Tên khác', updatedAt: Date.now() + 1 });
  await db.doc('rollcallProgress/A_n3').set({ id: 'A_n3', rollcallId: 'A', storeCode: '910', uid: 'n3', name: 'x', items: { i1: 5, i2: 6 }, doneAt: null, rcCreatedAt: 1, updatedAt: 1 });
  await wait(3000);
  ok('Không gọi Claude, không đổi câu', calls.length === before && (await job('A')).run === 1);

  console.log('Người mới vào kho, bấm viết thêm');
  await user(12);
  await db.doc('rollcalls/A').update({ commentsAsk: Date.now() });
  j = await settled('A', 2);
  let b = await mine('A');
  ok('Chỉ thêm câu cho người mới, câu người khác giữ nguyên', j.made === 26 && Object.keys(a).every((u) => a[u].items.i1 === b[u].items.i1 && a[u].items.i2 === b[u].items.i2) && new Set(texts(b).map(sameKey)).size === 26, j);

  console.log('Đổi mô tả clip 2');
  await save('A', { items: [ITEMS[0], { ...ITEMS[1], clip: 'Máy giặt 9 ký, tặng nước giặt' }, ITEMS[2]] });
  j = await settled('A', 3);
  let c = await mine('A');
  ok('Clip 2 có câu mới, clip 1 giữ nguyên', j.missing === 0 && Object.keys(b).filter((u) => u !== 'n3').every((u) => c[u].items.i1 === b[u].items.i1 && c[u].items.i2 !== b[u].items.i2), j);
  ok('Người đã tích giữ câu đã dùng', c.n3.items.i2 === b.n3.items.i2);

  console.log('Viết lại tất cả');
  await db.doc('rollcalls/A').update({ commentsFresh: Date.now() });
  j = await settled('A', 4);
  const e = await mine('A');
  const old = new Set(texts(c).map(sameKey));
  ok('Câu mới hết, không lấy lại câu cũ; người đã tích giữ nguyên', j.missing === 0 && e.n3.items.i1 === c.n3.items.i1 && Object.keys(e).filter((u) => u !== 'n3').every((u) => Object.values(e[u].items).every((t) => !old.has(sameKey(t)))), j);

  console.log('Đổi người nhận');
  await save('A', { audience: { type: 'people', uids: ['n1', 'n2'] } });
  j = await settled('A', 5);
  ok('Bỏ câu của người không còn được giao', Object.keys(await mine('A')).sort().join() === 'n1,n2' && j.made === 4, j);

  console.log('Lưu hai lần liền');
  slow = 1500;
  const three = { audience: { type: 'people', uids: ['n1', 'n2', 'n3'] } };
  await save('B', three);
  await until(async () => (await job('B'))?.state === 'running');
  await save('B', { ...three, items: [{ ...ITEMS[1], clip: 'Nồi chiên' }] });
  j = await settled('B', 2);
  slow = 0;
  await wait(2500);
  const m = await mine('B');
  ok('Kết quả theo lần lưu sau', j.made === 3 && Object.values(m).every((d) => Object.keys(d.items).join() === 'i2') && (await job('B')).run === 2, { j, m });

  console.log('Claude chỉ trả câu không đạt, khoá hỏng');
  mode = 'bad';
  calls.length = 0;
  await save('C', { items: [ITEMS[1]] });
  j = await settled('C');
  ok('Không giao câu không đạt, báo còn thiếu, không gọi mãi', j.state === 'done' && j.missing >= 11 && calls.length <= 6 && texts(await mine('C')).every((t) => !badReason(t, 'Máy giặt 9 ký')), { j, n: calls.length });
  mode = '401';
  await save('D');
  j = await settled('D');
  ok('Khoá hỏng: báo lý do', j.state === 'error' && /Khoá AI không hợp lệ/.test(j.error), j);
  mode = 'ok';

  console.log('Facebook không ghi mô tả');
  await save('E', { items: [{ id: 'i1', text: 'Clip 1', link: FB }] });
  j = await settled('E');
  ok('Vẫn có câu, đánh dấu việc chưa có mô tả', j.made === 13 && j.vague.join() === 'i1', j);

  console.log('Xoá điểm danh');
  await db.doc('rollcalls/E').delete();
  ok('Xoá luôn các câu', await until(async () => !(await job('E')) && !Object.keys(await mine('E')).length));

  console.log(`\nĐạt ${pass}, hỏng ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
