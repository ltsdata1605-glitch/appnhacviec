// Kiểm thử luật cho danh sách quét (scanLists): chỉ chủ tài khoản đọc / ghi được.
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs } = require('firebase/firestore');

let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '—', e.message.split('\n')[0]); } }

// Giống dữ liệu app thật gửi: backend tự thêm trường id (firebaseBackend.set)
const base = (uid, over = {}) => ({ id: 'doc', uid, name: 'Kiểm kho', qtyMode: false, items: [{ id: 'i1', code: 'SP-1', qty: 2, at: 1 }], createdAt: 1, updatedAt: 1, ...over });

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-nhacviec', firestore: { rules: fs.readFileSync(__dirname + '/../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  const alice = env.authenticatedContext('alice').firestore();
  const bob = env.authenticatedContext('bob').firestore();
  const anon = env.unauthenticatedContext().firestore();

  await t('chủ tài khoản tạo được danh sách của mình', assertSucceeds(setDoc(doc(alice, 'scanLists/a1'), base('alice'))));
  await t('chủ tài khoản đọc được danh sách của mình', assertSucceeds(getDoc(doc(alice, 'scanLists/a1'))));
  await t('chủ tài khoản liệt kê theo uid của mình', assertSucceeds(getDocs(query(collection(alice, 'scanLists'), where('uid', '==', 'alice')))));
  await t('người khác KHÔNG đọc được danh sách', assertFails(getDoc(doc(bob, 'scanLists/a1'))));
  await t('người khác KHÔNG liệt kê được danh sách của người khác', assertFails(getDocs(query(collection(bob, 'scanLists'), where('uid', '==', 'alice')))));
  await t('người khác KHÔNG tạo được danh sách đứng tên người khác', assertFails(setDoc(doc(bob, 'scanLists/b1'), base('alice'))));
  await t('người khác KHÔNG sửa được danh sách', assertFails(updateDoc(doc(bob, 'scanLists/a1'), { name: 'Hack' })));
  await t('người khác KHÔNG xoá được danh sách', assertFails(deleteDoc(doc(bob, 'scanLists/a1'))));
  await t('chưa đăng nhập KHÔNG đọc được', assertFails(getDoc(doc(anon, 'scanLists/a1'))));
  await t('chủ sửa được danh sách của mình', assertSucceeds(updateDoc(doc(alice, 'scanLists/a1'), base('alice', { name: 'Đổi tên', updatedAt: 2 }))));
  await t('chủ KHÔNG chuyển được danh sách sang uid khác', assertFails(updateDoc(doc(alice, 'scanLists/a1'), base('bob', { updatedAt: 3 }))));
  await t('từ chối tên rỗng', assertFails(setDoc(doc(alice, 'scanLists/a2'), base('alice', { name: '' }))));
  await t('từ chối quá 2000 mã', assertFails(setDoc(doc(alice, 'scanLists/a3'), base('alice', { items: Array.from({ length: 2001 }, (_, i) => ({ id: 'x' + i, code: 'c', qty: 1, at: 1 })) }))));
  await t('từ chối trường lạ', assertFails(setDoc(doc(alice, 'scanLists/a4'), base('alice', { hack: true }))));
  // Đồng bộ sang máy Tools: chỉ gắn được mã kho của chính mình
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), { uid: 'alice', status: 'active', role: 'staff', storeCode: '910', fullName: 'Alice' });
    await setDoc(doc(db, 'users/bob'), { uid: 'bob', status: 'pending', role: 'staff', storeCode: '910', fullName: 'Bob' });
  });
  await t('gắn được mã kho của mình và nguồn file', assertSucceeds(setDoc(doc(alice, 'scanLists/a5'), base('alice', { storeCode: '910', source: 'gen' }))));
  await t('KHÔNG gắn được mã kho khác', assertFails(setDoc(doc(alice, 'scanLists/a6'), base('alice', { storeCode: '911', source: 'scan' }))));
  await t('chưa được duyệt thì KHÔNG gắn được mã kho', assertFails(setDoc(doc(bob, 'scanLists/b2'), base('bob', { storeCode: '910', source: 'scan' }))));
  await t('từ chối nguồn file lạ', assertFails(setDoc(doc(alice, 'scanLists/a7'), base('alice', { storeCode: '910', source: 'khac' }))));
  await t('người cùng kho vẫn KHÔNG đọc được file trong app', assertFails(getDoc(doc(bob, 'scanLists/a5'))));
  await t('chủ xoá được danh sách của mình', assertSucceeds(deleteDoc(doc(alice, 'scanLists/a1'))));

  await env.cleanup();
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
