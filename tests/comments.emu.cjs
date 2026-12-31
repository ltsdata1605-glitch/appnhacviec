/* Bình luận có sẵn trong điểm danh: máy chủ chia câu người tạo dán, chạy trọn luồng trên Firebase giả lập.
 * Chạy: npm --prefix functions run build && npx -y firebase-tools@13 emulators:exec --only firestore,functions --project demo-nhacviec "node tests/comments.emu.cjs"
 */
const path = require('path');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
const lib = require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const { initializeApp } = lib('firebase-admin/app');
const { getFirestore } = lib('firebase-admin/firestore');
initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = getFirestore();
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 600)); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, sec = 20) => { for (let i = 0; i < sec * 5; i++) { if (await fn()) return true; await wait(200); } return false; };
const user = (i, o = {}) => db.doc(`users/n${i}`).set({ uid: `n${i}`, fullName: `Người ${i}`, role: 'staff', status: 'active', storeCode: '910', ...o });
const lines = (p, n) => Array.from({ length: n }, (_, i) => `${p} câu số ${i}`);
const ITEMS = [{ id: 'i1', text: 'Clip 1', link: 'https://www.tiktok.com/@s/video/1' }, { id: 'i2', text: 'Clip 2', link: 'https://fb.watch/x' }, { id: 'i3', text: 'Đọc thông báo' }];
const pool = (id, items) => db.doc(`rollcallPools/${id}`).set({ id, storeCode: '910', items, updatedAt: Date.now() });
const save = (id, o = {}) => db.doc(`rollcalls/${id}`).set({ id, storeCode: '910', title: `RC ${id}`, items: ITEMS, comments: true, audience: { type: 'all' }, dueAt: null, createdBy: 'n0', createdByName: 'x', createdAt: Date.now(), updatedAt: Date.now(), ...o }, { merge: true });
const mine = async (id) => Object.fromEntries((await db.collection('rollcallComments').where('rollcallId', '==', id).get()).docs.map((d) => [d.get('uid'), d.get('items')]));
const all = (m) => Object.values(m).flatMap((x) => Object.values(x));
const uniq = (m) => new Set(all(m)).size === all(m).length;
const reach = async (id, n) => { await until(async () => all(await mine(id)).length === n); return mine(id); };

(async () => {
  for (let i = 0; i < 30; i++) await user(i);
  await user(90, { status: 'inactive' });
  await user(91, { storeCode: '1' });

  console.log('30 người, 2 clip, mỗi clip 100 câu');
  const P = { i1: lines('A', 100), i2: lines('B', 100) };
  await pool('R', P);
  await save('R');
  const a = await reach('R', 60);
  ok('Mỗi người một câu ở từng clip, đúng danh sách của clip, không trùng', Object.keys(a).length === 30 && uniq(a) && Object.values(a).every((x) => P.i1.includes(x.i1) && P.i2.includes(x.i2) && !x.i3), a);
  ok('Chia ngẫu nhiên, không theo thứ tự dán', Object.values(a).filter((x) => P.i1.indexOf(x.i1) >= 30).length > 5);
  await save('R', { title: 'Tên khác' });
  await wait(1500);
  ok('Đổi tên điểm danh: câu giữ nguyên', JSON.stringify(await mine('R')) === JSON.stringify(a));

  console.log('Thiếu câu, câu trùng, dán thêm, người mới');
  await pool('S', { i1: ['Hỏi em nha', 'hỏi em nha!', '😄', 'Câu ba'], i2: ['Câu ba', 'Câu bốn'] });
  await save('S', { audience: { type: 'people', uids: ['n1', 'n2', 'n3', 'n4'] } });
  const s1 = await reach('S', 4);
  await wait(800);
  ok('Hết câu thì để trống, không giao trùng, kể cả giữa hai clip', all(await mine('S')).length === 4 && uniq(s1), s1);
  await db.doc('rollcallProgress/S_n1').set({ id: 'S_n1', rollcallId: 'S', storeCode: '910', uid: 'n1', name: 'x', items: { i1: 5 }, doneAt: null, rcCreatedAt: 1, updatedAt: 1 });
  await pool('S', { i1: ['Hỏi em nha', '😄', 'Câu ba', 'Năm', 'Sáu', 'Bảy'], i2: lines('C', 9) });
  await save('S', { audience: { type: 'people', uids: ['n1', 'n2', 'n3', 'n4'] }, commentsAsk: Date.now() });
  const s2 = await reach('S', 8);
  await wait(500);
  ok('Dán thêm: đủ câu, ai đã có câu còn trong danh sách thì giữ', uniq(s2) && Object.keys(s1).every((u) => !s1[u].i1 || s2[u].i1 === s1[u].i1), { s1, s2 });
  await pool('S', { i1: lines('D', 9), i2: lines('C', 9) });
  await save('S', { audience: { type: 'people', uids: ['n1', 'n2', 'n3', 'n4'] }, commentsAsk: Date.now() + 1 });
  await until(async () => (await mine('S')).n2.i1.startsWith('D'));
  const s3 = await mine('S');
  ok('Thay cả danh sách: việc đã tích giữ câu cũ, người khác đổi câu', s3.n1.i1 === s2.n1.i1 && ['n2', 'n3', 'n4'].every((u) => s3[u].i1.startsWith('D')), s3);

  console.log('Đổi người nhận');
  await pool('T', { i1: lines('E', 3) });
  await save('T', { audience: { type: 'people', uids: ['n1', 'n2'] } });
  const t1 = await reach('T', 2);
  await save('T', { audience: { type: 'people', uids: ['n3', 'n4'] } });
  const t2 = await reach('T', 3);
  await wait(500);
  ok('Câu của người đã rời nhóm không giao lại cho người mới', uniq(t2) && all(await mine('T')).length === 3 && t2.n1.i1 === t1.n1.i1, t2);

  console.log('Hai lần lưu liền nhau, đóng, xoá');
  await pool('U', { i1: lines('F', 30) });
  await Promise.all([save('U', { commentsAsk: 1 }), save('U', { commentsAsk: 2 }), save('U', { commentsAsk: 3 })]);
  const u = await reach('U', 30);
  ok('Không trùng, đủ người', uniq(u) && Object.keys(u).length === 30);
  await pool('V', { i1: lines('G', 30) });
  await save('V', { closed: true });
  await wait(1500);
  ok('Đã đóng thì không chia', all(await mine('V')).length === 0);
  await db.doc('rollcalls/U').delete();
  ok('Xoá điểm danh: xoá câu và danh sách', await until(async () => !all(await mine('U')).length && !(await db.doc('rollcallPools/U').get()).exists));

  console.log(`\nĐạt ${pass}, hỏng ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
