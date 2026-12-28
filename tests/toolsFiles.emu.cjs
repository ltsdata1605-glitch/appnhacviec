/* Kiểm thử mục Danh sách của app Tools trên Firestore Emulator: gọi thẳng hàm toolsApi đã build trong functions/lib.
 * Chạy: npm --prefix functions run build && npx -y firebase-tools@13 emulators:exec --only firestore --project demo-nhacviec "node tests/toolsFiles.emu.cjs"
 */
const path = require('path');
const crypto = require('crypto');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
const lib = require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const { initializeApp, getApps } = lib('firebase-admin/app');
const { getFirestore } = lib('firebase-admin/firestore');
if (!getApps().length) initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const { toolsApi } = lib('./lib/toolsLink.js');
const db = getFirestore();

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); } };

/** Gọi toolsApi như một yêu cầu HTTP thật */
const call = (method, url, token) => new Promise((resolve, reject) => {
  const u = new URL(url, 'http://x');
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  let status = 200;
  const res = {
    set() { return res; }, setHeader() {}, getHeader() {}, on() { return res; },
    status(c) { status = c; return res; },
    json(body) { resolve({ status, body }); return res; },
  };
  const req = { method, path: u.pathname, url, query: Object.fromEntries(u.searchParams), body: undefined, headers, get: (n) => headers[n.toLowerCase()], header: (n) => headers[n.toLowerCase()] };
  Promise.resolve(toolsApi(req, res)).catch(reject);
});

(async () => {
  const token = 'T'.repeat(43);
  const other = 'U'.repeat(43);
  const id = (t) => crypto.createHash('sha256').update(t).digest('hex');
  await db.doc(`toolsDevices/${id(token)}`).set({ storeCode: '910', deviceName: 'Kho' });
  await db.doc(`toolsDevices/${id(other)}`).set({ storeCode: '911', deviceName: 'Kho khác' });
  await db.doc('users/an').set({ fullName: 'Nguyễn Văn An', role: 'staff', department: 'Kho', phone: '0900000000', email: 'an@example.com', storeCode: '910' });
  await db.doc('users/hoa').set({ fullName: 'Lê Thị Hoa', role: 'pg', brand: 'Samsung', storeCode: '910' });
  const list = (over) => ({ uid: 'an', storeCode: '910', source: 'scan', name: 'Kiểm kho', qtyMode: false, items: [{ id: 'i1', code: '0012', qty: 3, at: 5 }, { id: 'i2', code: 'SP-1', qty: 1, at: 4 }], createdAt: 1000, updatedAt: 2000, ...over });
  await db.doc('scanLists/f1').set(list());
  await db.doc('scanLists/f2').set(list({ uid: 'hoa', source: 'gen', name: 'Mã tạo', updatedAt: 3000, ownerName: 'Giả mạo' }));
  await db.doc('scanLists/f3').set(list({ uid: 'x', storeCode: '911', name: 'Kho khác' }));
  const old = list({ name: 'File cũ, chưa gắn kho' });
  delete old.storeCode;
  await db.doc('scanLists/f4').set(old);

  let r = await call('GET', '/files', token);
  ok('đọc được file của kho, mới nhất trước', r.status === 200 && r.body.files.map((f) => f.id).join() === 'f2,f1', r);
  ok('kèm người lưu lấy từ hồ sơ nhân sự', r.body.files[0].ownerName === 'Lê Thị Hoa' && r.body.files[0].ownerNote === 'PG Samsung' && r.body.files[1].ownerName === 'Nguyễn Văn An' && r.body.files[1].ownerNote === 'Kho', r.body.files);
  ok('có số mã và tổng số lượng', r.body.files[1].codes === 2 && r.body.files[1].qty === 4 && r.body.files[0].source === 'gen', r.body.files[1]);
  ok('không lộ SĐT, email, uid; danh sách không kèm mã', !/0900000000|example\.com|"uid"|"items"/.test(JSON.stringify(r.body)), r.body);
  r = await call('GET', '/files?since=2500', token);
  ok('since: chỉ file đổi từ lúc đó', r.body.files.map((f) => f.id).join() === 'f2', r.body);

  r = await call('GET', '/file?id=f1', token);
  ok('mở một file: đủ mã, số lượng, người lưu', r.status === 200 && JSON.stringify(r.body.file.items) === JSON.stringify([{ code: '0012', qty: 3, at: 5 }, { code: 'SP-1', qty: 1, at: 4 }]) && r.body.file.ownerName === 'Nguyễn Văn An', r);
  ok('KHÔNG mở được file kho khác', (await call('GET', '/file?id=f3', token)).status === 404);
  ok('KHÔNG mở được file chưa gắn kho', (await call('GET', '/file?id=f4', token)).status === 404);
  ok('mã file lạ bị từ chối', (await call('GET', '/file?id=a/b', token)).status === 400);
  ok('máy kho khác chỉ thấy file kho mình', (await call('GET', '/files', other)).body.files.map((f) => f.id).join() === 'f3');
  ok('không có mã thiết bị thì bị chặn', (await call('GET', '/files')).status === 401 && (await call('GET', '/file?id=f1', 'V'.repeat(43))).status === 401);

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
