/* Điểm danh: việc bắt buộc ảnh riêng, số ảnh tối thiểu. Máy chủ tự kiểm lại, không tin mốc hoàn tất do app gửi.
 * Chạy: npm --prefix functions run build && npx -y firebase-tools@13 emulators:exec --only firestore,functions --project demo-nhacviec "node tests/rollcallPhotos.emu.cjs"
 */
const path = require('path');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
const lib = require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const { initializeApp } = lib('firebase-admin/app');
const { getFirestore } = lib('firebase-admin/firestore');
initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = getFirestore();

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); } };
/** Chờ hàm máy chủ chạy xong tới khi điều kiện đúng (tối đa 15 giây) */
const until = async (fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };

(async () => {
  const now = Date.now();
  const rc = db.doc('rollcalls/rcPic');
  const prog = (uid) => db.doc(`rollcallProgress/rcPic_${uid}`);
  const doneBy = async () => (await rc.get()).get('doneBy') || {};
  const base = (uid, over) => ({ id: `rcPic_${uid}`, rollcallId: 'rcPic', storeCode: '910', uid, name: uid, items: { i1: now, i2: now }, photos: [], doneAt: now, rcCreatedAt: now, updatedAt: now, ...over });
  const pic = (item) => ({ url: 'https://x/a.jpg', thumbUrl: 'https://x/a_t.jpg', capturedAt: now, ...(item ? { item } : {}) });
  // Thêm người thứ ba chưa làm gì để điểm danh không tự báo "mọi người đã xong"
  for (const u of ['an', 'hoa', 'nam']) await db.doc(`users/${u}`).set({ uid: u, fullName: u, role: 'staff', status: 'active', storeCode: '910' });
  await rc.set({ id: 'rcPic', storeCode: '910', title: 'Thay POSM', items: [{ id: 'i1', text: 'Đọc hướng dẫn', link: 'https://example.com/hd' }, { id: 'i2', text: 'Dán POSM', requirePhoto: true }], audience: { type: 'all' }, dueAt: null, remindBefore: null, doneBy: {}, createdBy: 'boss', createdAt: now, updatedAt: now });

  await prog('an').set(base('an'));
  ok('Tích đủ mà việc bắt buộc ảnh chưa có ảnh: máy chủ bỏ mốc hoàn tất', await until(async () => (await prog('an').get()).get('doneAt') === null));
  await prog('an').update({ photos: [pic()], doneAt: now });
  ok('Chỉ có ảnh chung: vẫn chưa hoàn tất', (await until(async () => (await prog('an').get()).get('doneAt') === null)) && !(await doneBy()).an);
  await prog('an').update({ photos: [pic(), pic('i1')], doneAt: now });
  ok('Ảnh của việc khác: vẫn chưa hoàn tất', (await until(async () => (await prog('an').get()).get('doneAt') === null)) && !(await doneBy()).an);
  await prog('an').update({ photos: [pic(), pic('i2')], doneAt: now });
  ok('Có ảnh của đúng việc đó: hoàn tất', await until(async () => !!(await doneBy()).an));
  await prog('an').update({ photosPurged: true });
  await prog('hoa').set(base('hoa', { photos: [pic('i2')] }));
  ok('Người thứ hai gửi đủ ảnh: hoàn tất', await until(async () => !!(await doneBy()).hoa));
  ok('Ảnh đã dọn theo thời hạn lưu: vẫn tính hoàn tất', !!(await doneBy()).an);

  // Quản lý bật thêm yêu cầu ảnh cho việc 1 sau khi mọi người đã xong
  const items = (await rc.get()).get('items');
  await rc.update({ items: [{ ...items[0], requirePhoto: true }, items[1]] });
  ok('Bật "Cần ảnh" cho việc 1: người chưa có ảnh việc 1 hết hoàn tất', (await until(async () => !(await doneBy()).hoa)) && !!(await doneBy()).an, await doneBy());
  await rc.update({ items });
  ok('Tắt lại: được tính hoàn tất như cũ', await until(async () => !!(await doneBy()).hoa), await doneBy());

  // Số ảnh tối thiểu của một việc: việc 2 cần 3 ảnh
  await rc.update({ items: [items[0], { ...items[1], minPhotos: 3 }] });
  ok('Nâng việc 2 lên 3 ảnh: người mới gửi 1 ảnh hết hoàn tất, ảnh đã dọn thì vẫn tính', (await until(async () => !(await doneBy()).hoa)) && !!(await doneBy()).an, await doneBy());
  await prog('hoa').update({ photos: [pic('i2'), pic('i2'), pic(), pic('i1')], doneAt: now });
  ok('Mới 2/3 ảnh của việc 2 (ảnh chung, ảnh việc khác không tính): chưa hoàn tất', (await until(async () => (await prog('hoa').get()).get('doneAt') === null)) && !(await doneBy()).hoa);
  await prog('hoa').update({ photos: [pic('i2'), pic('i2'), pic('i2')], doneAt: now });
  ok('Đủ 3 ảnh của việc 2: hoàn tất', await until(async () => !!(await doneBy()).hoa));

  // Số ảnh tối thiểu của cả điểm danh, tính cả ảnh của từng việc
  await rc.update({ requirePhoto: true, minPhotos: 5 });
  ok('Cả điểm danh cần 5 ảnh, mới có 3: hết hoàn tất', await until(async () => !(await doneBy()).hoa), await doneBy());
  await prog('hoa').update({ photos: [pic('i2'), pic('i2'), pic('i2'), pic(), pic()], doneAt: now });
  ok('Thêm 2 ảnh chung cho đủ 5: hoàn tất', await until(async () => !!(await doneBy()).hoa));
  await prog('hoa').update({ photos: [pic('i2'), pic('i2'), pic('i2'), pic()], doneAt: now });
  ok('Bớt còn 4 ảnh: hết hoàn tất', await until(async () => !(await doneBy()).hoa));
  await rc.update({ minPhotos: 4 });
  ok('Hạ mức xuống 4 ảnh: được tính hoàn tất', await until(async () => !!(await doneBy()).hoa), await doneBy());
  await rc.delete();
  ok('Xoá điểm danh: xoá luôn tiến độ', await until(async () => (await db.collection('rollcallProgress').where('rollcallId', '==', 'rcPic').get()).empty));

  console.log(`\nĐạt ${pass}, hỏng ${fail}`);
  process.exit(fail ? 1 : 0);
})();
