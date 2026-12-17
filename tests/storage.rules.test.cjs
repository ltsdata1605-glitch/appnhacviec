const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, setDoc } = require('firebase/firestore');
const { ref, uploadBytes, getBytes } = require('firebase/storage');
(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-nhacviec',
    firestore: { rules: fs.readFileSync(__dirname + '/../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    storage: { rules: fs.readFileSync(__dirname + '/../storage.rules', 'utf8'), host: '127.0.0.1', port: 9199 } });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/kho'), { uid: 'kho', status: 'active', storeCode: '1234', role: 'staff' });
    await setDoc(doc(db, 'users/mgr'), { uid: 'mgr', status: 'active', storeCode: '1234', role: 'manager' });
    await setDoc(doc(db, 'users/tn'), { uid: 'tn', status: 'active', storeCode: '1234', role: 'staff' });
    await setDoc(doc(db, 'users/mgr2'), { uid: 'mgr2', status: 'active', storeCode: '5678', role: 'manager' });
    await setDoc(doc(db, 'admins/boss@gmail.com'), { email: 'boss@gmail.com' });
  });
  const st = (uid) => env.authenticatedContext(uid, { email: uid + '@gmail.com' }).storage();
  const jpg = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);
  const p = 'reports/1234/2026-11-25/a1/kho/1.jpg';
  let ok = 0, bad = 0;
  const t = async (n, pr) => { try { await pr; ok++; console.log('  ✓', n); } catch (e) { bad++; console.log('  ✗', n, e.message); } };
  await t('NV tải ảnh báo cáo của mình', assertSucceeds(uploadBytes(ref(st('kho'), p), jpg, { contentType: 'image/jpeg' })));
  await t('Không tải ảnh vào thư mục người khác', assertFails(uploadBytes(ref(st('tn'), p.replace('/kho/', '/tn2/')), jpg, { contentType: 'image/jpeg' })));
  await t('Không tải tệp không phải JPEG', assertFails(uploadBytes(ref(st('kho'), p.replace('1.jpg', '2.png')), jpg, { contentType: 'image/png' })));
  const vid = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
  await t('NV tải video báo cáo MP4 của mình', assertSucceeds(uploadBytes(ref(st('kho'), p.replace('1.jpg', '3.mp4')), vid, { contentType: 'video/mp4' })));
  await t('NV tải video iPhone (MOV) của mình', assertSucceeds(uploadBytes(ref(st('kho'), p.replace('1.jpg', '4.mov')), vid, { contentType: 'video/quicktime' })));
  await t('Không tải video vào thư mục người khác', assertFails(uploadBytes(ref(st('tn'), p.replace('/kho/', '/tn2/').replace('1.jpg', '5.mp4')), vid, { contentType: 'video/mp4' })));
  await t('Không tải loại video lạ', assertFails(uploadBytes(ref(st('kho'), p.replace('1.jpg', '6.avi')), vid, { contentType: 'video/x-msvideo' })));
  await t('Ảnh xác nhận công việc vẫn chỉ nhận JPEG', assertFails(uploadBytes(ref(st('kho'), 'tasks/1234/t1/kho/1.mp4'), vid, { contentType: 'video/mp4' })));
  await t('NV tải ảnh xác nhận điểm danh của mình', assertSucceeds(uploadBytes(ref(st('kho'), 'rollcallProofs/1234/rc1/kho/1.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Không tải ảnh điểm danh vào thư mục người khác', assertFails(uploadBytes(ref(st('tn'), 'rollcallProofs/1234/rc1/kho/2.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Ảnh xác nhận điểm danh chỉ nhận JPEG', assertFails(uploadBytes(ref(st('kho'), 'rollcallProofs/1234/rc1/kho/3.mp4'), vid, { contentType: 'video/mp4' })));
  await t('Người cùng kho xem ảnh xác nhận điểm danh', assertSucceeds(getBytes(ref(st('tn'), 'rollcallProofs/1234/rc1/kho/1.jpg'))));
  await t('QL xem video báo cáo', assertSucceeds(getBytes(ref(st('mgr'), p.replace('1.jpg', '3.mp4')))));
  const mk = 'marks/1234/2026-11-25/kho/a1_0_1.jpg';
  await t('QL lưu ảnh khoanh lỗi', assertSucceeds(uploadBytes(ref(st('mgr'), mk), jpg, { contentType: 'image/jpeg' })));
  await t('NV không tự tạo ảnh khoanh lỗi', assertFails(uploadBytes(ref(st('tn'), 'marks/1234/2026-11-25/kho/a1_0_2.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Người chấm không khoanh lỗi báo cáo của chính mình', assertFails(uploadBytes(ref(st('mgr'), 'marks/1234/2026-11-25/mgr/a1_0_3.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('NV xem ảnh lỗi trên báo cáo của mình', assertSucceeds(getBytes(ref(st('kho'), mk))));
  await t('NV khác không xem ảnh lỗi', assertFails(getBytes(ref(st('tn'), mk))));
  await t('QL kho khác không lưu ảnh lỗi', assertFails(uploadBytes(ref(st('mgr2'), 'marks/1234/2026-11-25/kho/a1_0_4.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('QL xem ảnh', assertSucceeds(getBytes(ref(st('mgr'), p))));
  await t('NV khác không xem ảnh', assertFails(getBytes(ref(st('tn'), p))));
  await t('QL kho khác không xem ảnh', assertFails(getBytes(ref(st('mgr2'), p))));
  await t('QL tải ảnh Chat BOT của kho mình', assertSucceeds(uploadBytes(ref(st('mgr'), 'lineMedia/1234/k1.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('NV không tải ảnh Chat BOT', assertFails(uploadBytes(ref(st('kho'), 'lineMedia/1234/k2.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('QL kho khác không tải ảnh Chat BOT', assertFails(uploadBytes(ref(st('mgr2'), 'lineMedia/1234/k3.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Ảnh Chat BOT chỉ nhận JPEG', assertFails(uploadBytes(ref(st('mgr'), 'lineMedia/1234/k4.png'), jpg, { contentType: 'image/png' })));
  await t('Tải ảnh đại diện của mình', assertSucceeds(uploadBytes(ref(st('kho'), 'avatars/kho/1.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Không tải ảnh đại diện cho người khác', assertFails(uploadBytes(ref(st('tn'), 'avatars/kho/2.jpg'), jpg, { contentType: 'image/jpeg' })));
  await t('Người khác xem được ảnh đại diện', assertSucceeds(getBytes(ref(st('mgr2'), 'avatars/kho/1.jpg'))));
  // Tệp thư viện: không nhận trang web / SVG / mã chạy được; tài liệu văn phòng vẫn tải được
  const lib = 'library/1234/';
  const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  await t('QL tải tài liệu Word lên thư viện', assertSucceeds(uploadBytes(ref(st('mgr'), lib + 'a.docx'), jpg, { contentType: DOCX })));
  await t('QL tải PDF lên thư viện', assertSucceeds(uploadBytes(ref(st('mgr'), lib + 'b.pdf'), jpg, { contentType: 'application/pdf' })));
  await t('Không tải trang HTML lên thư viện', assertFails(uploadBytes(ref(st('mgr'), lib + 'c.html'), jpg, { contentType: 'text/html' })));
  await t('Không tải SVG lên thư viện', assertFails(uploadBytes(ref(st('mgr'), lib + 'd.svg'), jpg, { contentType: 'image/svg+xml' })));
  await t('Không tải tệp JavaScript lên thư viện', assertFails(uploadBytes(ref(st('mgr'), lib + 'e.js'), jpg, { contentType: 'text/javascript' })));
  // Admin: email phải đã xác minh
  const adminSt = (verified) => env.authenticatedContext('bossuid', { email: 'boss@gmail.com', email_verified: verified }).storage();
  await t('Admin (email đã xác minh) xem ảnh báo cáo kho bất kỳ', assertSucceeds(getBytes(ref(adminSt(true), p))));
  await t('Email admin chưa xác minh: không được quyền admin', assertFails(getBytes(ref(adminSt(false), p))));
  console.log(`${ok} đạt, ${bad} lỗi`);
  await env.cleanup();
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
