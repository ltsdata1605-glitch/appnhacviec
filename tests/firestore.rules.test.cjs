const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField, collection, query, where, getDocs, writeBatch, increment } = require('firebase/firestore');

const VN = 7 * 3600000;
const vnDate = (ms) => { const d = new Date(ms + VN); return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`; };
let pass = 0, fail = 0;
async function t(name, p) { try { await p; pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, '—', e.message.split('\n')[0]); } }

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-nhacviec', firestore: { rules: fs.readFileSync(__dirname + '/../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  const now = Date.now();
  const today = vnDate(now);
  const yesterday = vnDate(now - 86400000);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'admins/boss@gmail.com'), { email: 'boss@gmail.com' });
    await setDoc(doc(db, 'stores/1234'), { code: '1234', name: 'A', chain: 'DMX', deadline: '21:00' });
    await setDoc(doc(db, 'stores/5678'), { code: '5678', name: 'B', chain: 'TGDD', deadline: '21:00' });
    const u = (uid, o) => setDoc(doc(db, `users/${uid}`), { uid, email: `${uid}@gmail.com`, fullName: uid, status: 'active', storeCode: '1234', createdAt: now, ...o });
    await u('mgr', { role: 'manager', department: 'Quản lý' });
    await u('kho', { role: 'staff', department: 'Kho' });
    await u('thungan', { role: 'staff', department: 'Thu ngân' });
    await u('lead', { role: 'staff', department: 'Kho', permissions: { assign: true, review: true, approve: true } });
    await u('other', { role: 'staff', department: 'Kho', storeCode: '5678' });
    await u('mgr2', { role: 'manager', storeCode: '5678' });
    await u('pend', { role: 'staff', status: 'pending' });
    await u('dep', { role: 'staff', permissions: { deputy: true } });
    await u('dep2', { role: 'staff', permissions: { deputy: true }, storeCode: '5678' });
    await setDoc(doc(db, 'areas/a1'), { storeCode: '1234', name: 'Kho', ownerUid: 'kho', active: true });
    await setDoc(doc(db, 'tasks/p1'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'Riêng Kho', status: 'open', createdBy: 'mgr', createdAt: now, activity: [] });
    await setDoc(doc(db, 'tasks/d1'), { storeCode: '1234', shared: true, scope: 'department', department: 'Kho', title: 'Bộ phận Kho', status: 'open', createdBy: 'mgr', createdAt: now, activity: [] });
    await setDoc(doc(db, `reports/1234_${today}_a1`), { storeCode: '1234', date: today, areaId: 'a1', uid: 'kho', photos: [{ url: 'x' }], submittedAt: now, review: null });
    await setDoc(doc(db, 'posts/n1'), { storeCode: '1234', title: 'Quy định', acks: {}, requireAck: true, version: 1 });
  });
  const as = (uid, email) => env.authenticatedContext(uid, { email: email || `${uid}@gmail.com`, email_verified: true }).firestore();
  const kho = as('kho'), thungan = as('thungan'), mgr = as('mgr'), lead = as('lead'), other = as('other'), mgr2 = as('mgr2');
  const admin = as('bossuid', 'boss@gmail.com');
  const fresh = as('newbie');

  console.log('Nhân sự');
  await t('NV đọc danh sách kho mình', assertSucceeds(getDocs(query(collection(kho, 'users'), where('storeCode', '==', '1234')))));
  await t('NV không đọc danh sách kho khác', assertFails(getDocs(query(collection(kho, 'users'), where('storeCode', '==', '5678')))));
  await t('QL kho B không đọc NV kho A', assertFails(getDoc(doc(mgr2, 'users/kho'))));
  await t('Người mới tạo hồ sơ chờ duyệt', assertSucceeds(setDoc(doc(fresh, 'users/newbie'), { uid: 'newbie', email: 'newbie@gmail.com', fullName: 'Người Mới', role: 'staff', status: 'pending', storeCode: '1234', createdAt: now })));
  await t('Người mới không tự kích hoạt', assertFails(setDoc(doc(as('x2'), 'users/x2'), { uid: 'x2', email: 'x2@gmail.com', fullName: 'X Hai', role: 'staff', status: 'active', storeCode: '1234', createdAt: now })));
  await t('Người mới không tự cấp quyền', assertFails(setDoc(doc(as('x3'), 'users/x3'), { uid: 'x3', email: 'x3@gmail.com', fullName: 'X Ba', role: 'staff', status: 'pending', storeCode: '1234', permissions: { assign: true }, createdAt: now })));
  await t('QL duyệt NV kho mình', assertSucceeds(updateDoc(doc(mgr, 'users/pend'), { status: 'active', department: 'Kho', approvedAt: now, approvedBy: 'mgr' })));
  await t('QL không nâng NV lên Quản lý', assertFails(updateDoc(doc(mgr, 'users/kho'), { role: 'manager' })));
  await t('QL kho B không duyệt NV kho A', assertFails(updateDoc(doc(mgr2, 'users/newbie'), { status: 'active' })));
  await t('Trưởng ca có quyền duyệt chỉ đổi trạng thái', assertSucceeds(updateDoc(doc(lead, 'users/newbie'), { status: 'active', approvedAt: now, approvedBy: 'lead', updatedAt: now })));
  await t('Trưởng ca không cấp quyền cho người khác', assertFails(updateDoc(doc(lead, 'users/thungan'), { permissions: { assign: true } })));
  await t('NV tự sửa chức vụ: bị chặn', assertFails(updateDoc(doc(kho, 'users/kho'), { role: 'manager' })));
  await t('NV tự đổi họ tên, ảnh đại diện', assertSucceeds(updateDoc(doc(kho, 'users/kho'), { fullName: 'Nguyễn Văn Kho', photoURL: 'https://x/a.jpg', updatedAt: now })));
  await t('Họ tên quá ngắn: bị chặn', assertFails(updateDoc(doc(kho, 'users/kho'), { fullName: 'A' })));
  await t('Không đổi tên người khác', assertFails(updateDoc(doc(kho, 'users/thungan'), { fullName: 'Tên Khác' })));
  await t('Đổi tên kèm đổi quyền: bị chặn', assertFails(updateDoc(doc(kho, 'users/kho'), { fullName: 'Nguyễn Văn Kho', permissions: { assign: true } })));
  await t('NV xin chuyển kho', assertSucceeds(updateDoc(doc(other, 'users/other'), { transferTo: '1234', transferAt: now, updatedAt: now })));
  await t('QL kho đích thấy yêu cầu chuyển', assertSucceeds(getDocs(query(collection(mgr, 'users'), where('transferTo', '==', '1234')))));
  await t('QL kho đích duyệt chuyển kho', assertSucceeds(updateDoc(doc(mgr, 'users/other'), { storeCode: '1234', transferTo: null, transferAt: null, department: null, permissions: {}, updatedAt: now })));
  await t('Admin duyệt quản lý', assertSucceeds(updateDoc(doc(admin, 'users/mgr2'), { status: 'active' })));
  await t('Admin xem mọi kho', assertSucceeds(getDocs(collection(admin, 'stores'))));
  await t('QL không liệt kê mọi kho', assertFails(getDocs(collection(mgr, 'stores'))));

  console.log('Công việc');
  await t('Chủ việc cá nhân đọc được', assertSucceeds(getDoc(doc(kho, 'tasks/p1'))));
  await t('Người khác không đọc việc cá nhân', assertFails(getDoc(doc(thungan, 'tasks/p1'))));
  await t('QL đọc việc cá nhân', assertSucceeds(getDoc(doc(mgr, 'tasks/p1'))));
  await t('Mọi NV đọc việc bộ phận', assertSucceeds(getDoc(doc(thungan, 'tasks/d1'))));
  await t('Truy vấn việc chung', assertSucceeds(getDocs(query(collection(thungan, 'tasks'), where('storeCode', '==', '1234'), where('shared', '==', true), where('createdAt', '>=', 0)))));
  await t('Truy vấn việc của mình', assertSucceeds(getDocs(query(collection(thungan, 'tasks'), where('storeCode', '==', '1234'), where('assigneeUid', '==', 'thungan'), where('createdAt', '>=', 0)))));
  await t('NV kho khác không đọc việc bộ phận', assertFails(getDoc(doc(mgr2, 'tasks/d1'))));
  await t('NV không có quyền không giao việc', assertFails(setDoc(doc(kho, 'tasks/x'), { storeCode: '1234', shared: true, scope: 'store', title: 'x', status: 'open', createdBy: 'kho', createdAt: now })));
  await t('Trưởng ca có quyền giao việc', assertSucceeds(setDoc(doc(lead, 'tasks/y'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'y', status: 'open', createdBy: 'lead', createdAt: now })));
  await t('NV hoàn tất việc của mình', assertSucceeds(updateDoc(doc(kho, 'tasks/p1'), { status: 'done', completedBy: 'kho', completedByName: 'kho', completedAt: now, updatedAt: now })));
  await t('NV không sửa tiêu đề', assertFails(updateDoc(doc(kho, 'tasks/p1'), { title: 'đổi' })));
  await t('Việc đích danh: người khác không hoàn tất được', assertFails(updateDoc(doc(thungan, 'tasks/p1'), { status: 'open', updatedAt: now })));
  await t('Việc bộ phận Kho: NV Thu ngân cũng hoàn tất được (bộ phận chỉ để phân nhóm)', assertSucceeds(updateDoc(doc(thungan, 'tasks/d1'), { status: 'done', completedBy: 'thungan', completedByName: 'thungan', completedAt: now, updatedAt: now })));
  await t('Việc bộ phận: NV kho khác không hoàn tất được', assertFails(updateDoc(doc(mgr2, 'tasks/d1'), { status: 'open', updatedAt: now })));
  await t('NV Thu ngân đánh dấu đã xem việc chung', assertSucceeds(updateDoc(doc(thungan, 'tasks/d1'), { 'seenBy.thungan': now })));

  console.log('Báo cáo 8NTTT');
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'areas/a2'), { storeCode: '1234', name: 'Thu ngân', active: true }));
  await t('NV gửi báo cáo hợp lệ', assertSucceeds(setDoc(doc(thungan, `reports/1234_${today}_a2`), { storeCode: '1234', date: today, areaId: 'a2', uid: 'thungan', photos: [{ url: 'x' }], submittedAt: now, review: null })));
  await t('Không gửi báo cáo cho ngày hôm qua', assertFails(setDoc(doc(thungan, `reports/1234_${yesterday}_a2`), { storeCode: '1234', date: yesterday, areaId: 'a2', uid: 'thungan', photos: [{ url: 'x' }], submittedAt: now, review: null })));
  await t('Không gửi báo cáo với giờ cũ', assertFails(setDoc(doc(kho, `reports/1234_${today}_a1`), { storeCode: '1234', date: today, areaId: 'a1', uid: 'kho', photos: [{ url: 'x' }], submittedAt: now - 3600000, review: null })));
  await t('NV không xem báo cáo người khác', assertFails(getDoc(doc(thungan, `reports/1234_${today}_a1`))));
  await t('QL xem báo cáo', assertSucceeds(getDoc(doc(mgr, `reports/1234_${today}_a1`))));
  const mark0 = { url: 'm', thumbUrl: 'mt', path: 'marks/1234/x/kho/a1_0_1.jpg', thumbPath: 'marks/1234/x/kho/a1_0_1_t.jpg', w: 10, h: 12, note: 'bụi', shapes: [{ t: 'rect', x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.4, c: '#ff3b30' }], by: 'mgr', byName: 'mgr', at: now };
  await t('QL khoanh lỗi trên ảnh báo cáo', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { marks: { 0: mark0 } })));
  await t('NV không tự sửa ảnh lỗi trên báo cáo của mình', assertFails(updateDoc(doc(kho, `reports/1234_${today}_a1`), { marks: {} })));
  await t('QL chấm báo cáo', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { review: { result: 'fail', failed: [0], note: 'lau lại', by: 'mgr', byName: 'mgr', at: now } })));
  await t('QL sửa nhận xét Không đạt', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { review: { result: 'fail', failed: [0, 1], note: 'lau lại kính', by: 'mgr', byName: 'mgr', at: now } })));
  await t('Đã Không đạt: chưa chụp lại thì không chấm Đạt được', assertFails(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { review: { result: 'pass', failed: [], note: '', by: 'mgr', byName: 'mgr', at: now } })));
  await t('NV gửi lại sau khi Không đạt', assertSucceeds(setDoc(doc(kho, `reports/1234_${today}_a1`), { storeCode: '1234', date: today, areaId: 'a1', uid: 'kho', photos: [{ url: 'y' }], submittedAt: now + 1000, review: null, attempt: 2, previousPhotos: [{ url: 'x' }], previousMarks: { 0: mark0 } })));
  await t('Gửi ảnh chụp lại xong: chấm Đạt được', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { review: { result: 'pass', failed: [], note: '', by: 'mgr', byName: 'mgr', at: now } })));
  await t('Đạt rồi vẫn đổi sang Không đạt được', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a1`), { review: { result: 'fail', failed: [0], note: 'sót', by: 'mgr', byName: 'mgr', at: now } })));
  await t('NV gửi lại lần 3', assertSucceeds(setDoc(doc(kho, `reports/1234_${today}_a1`), { storeCode: '1234', date: today, areaId: 'a1', uid: 'kho', photos: [{ url: 'z' }], submittedAt: now + 2000, review: null, attempt: 3 })));
  await t('NV không tự chấm Đạt', assertFails(updateDoc(doc(kho, `reports/1234_${today}_a1`), { review: { result: 'pass' } })));
  await t('QL kho B không xem ảnh kho A', assertFails(getDoc(doc(mgr2, `reports/1234_${today}_a1`))));

  console.log('Thư viện & thông báo');
  await t('NV xác nhận đã đọc', assertSucceeds(updateDoc(doc(kho, 'posts/n1'), { 'acks.kho': { at: now, v: 1, name: 'kho' } })));
  await t('NV không xác nhận hộ người khác', assertFails(updateDoc(doc(kho, 'posts/n1'), { 'acks.thungan': { at: now, v: 1, name: 'x' } })));
  await t('NV không sửa bài', assertFails(updateDoc(doc(kho, 'posts/n1'), { title: 'x' })));
  await t('NV gửi thông báo trong kho', assertSucceeds(setDoc(doc(kho, 'notifications/z1'), { uid: 'thungan', storeCode: '1234', fromUid: 'kho', fromName: 'Nguyễn Văn Kho', title: 'a', body: 'b', read: false, createdAt: now })));
  await t('Không gửi thông báo sang kho khác', assertFails(setDoc(doc(kho, 'notifications/z2'), { uid: 'mgr2', storeCode: '5678', fromUid: 'kho', fromName: 'kho', title: 'a', body: 'b', read: false, createdAt: now })));
  await t('Không đọc thông báo của người khác', assertFails(getDoc(doc(kho, 'notifications/z1'))));

  console.log('Kiểm quỹ');
  const cash = (by, extra = {}) => ({ storeCode: '1234', name: 'Ca sáng', counts: { '500000': 2 }, other: 0, total: 1000000, sheets: 2, expected: null, diff: null, note: '', mentions: [], createdBy: by, createdByName: by, createdAt: Date.now(), date: today, ...extra });
  await t('NV lưu kiểm quỹ của mình', assertSucceeds(setDoc(doc(thungan, 'cashCounts/c1'), cash('thungan', { mentions: ['kho'], note: '@kho mượn 200.000' }))));
  await t('Không lưu kiểm quỹ đứng tên người khác', assertFails(setDoc(doc(thungan, 'cashCounts/c2'), cash('kho'))));
  const edit1 = (by, o = {}) => ({ total: 600000, personal: 100000, lent: 0, expected: 500000, diff: 0, editedAt: now, editedBy: by, editedByName: by, edits: [{ at: now, by, byName: by, total: 500000, personal: 0, lent: 0, expected: null, diff: null }], ...o });
  await t('Sửa kiểm quỹ phải ghi giờ sửa, người sửa', assertFails(updateDoc(doc(thungan, 'cashCounts/c1'), { total: 1 })));
  await t('Người kiểm sửa lần kiểm của mình (ghi giờ sửa, số cũ)', assertSucceeds(updateDoc(doc(thungan, 'cashCounts/c1'), edit1('thungan'))));
  await t('Sửa không được bỏ lịch sử sửa', assertFails(updateDoc(doc(thungan, 'cashCounts/c1'), edit1('thungan', { edits: [] }))));
  await t('Sửa không được ghi tên người sửa khác', assertFails(updateDoc(doc(thungan, 'cashCounts/c1'), edit1('mgr', { edits: [1, 2] }))));
  await t('Sửa không được đổi người kiểm, giờ kiểm', assertFails(updateDoc(doc(thungan, 'cashCounts/c1'), edit1('thungan', { createdAt: now - 1, edits: [1, 2] }))));
  await t('NV khác không sửa được lần kiểm', assertFails(updateDoc(doc(lead, 'cashCounts/c1'), edit1('lead', { edits: [1, 2] }))));
  await t('QL sửa được lần kiểm của nhân viên', assertSucceeds(updateDoc(doc(mgr, 'cashCounts/c1'), edit1('mgr', { edits: [1, 2] }))));
  await t('Người được gắn tên xem được phiếu', assertSucceeds(getDoc(doc(kho, 'cashCounts/c1'))));
  await t('NV khác không xem được phiếu', assertFails(getDoc(doc(lead, 'cashCounts/c1'))));
  await t('QL xem được phiếu', assertSucceeds(getDoc(doc(mgr, 'cashCounts/c1'))));
  await t('QL kho khác không xem được', assertFails(getDoc(doc(mgr2, 'cashCounts/c1'))));
  await t('NV xoá phiếu: bị chặn', assertFails(deleteDoc(doc(thungan, 'cashCounts/c1'))));

  console.log('Giao việc cá nhân & bàn giao ca');
  await t('NV không có quyền vẫn giao việc cá nhân', assertSucceeds(setDoc(doc(thungan, 'tasks/pt1'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'Nhờ lấy hàng', status: 'open', createdBy: 'thungan', createdAt: now, activity: [] })));
  await t('NV không giao việc đứng tên người khác', assertFails(setDoc(doc(thungan, 'tasks/pt2'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'x', status: 'open', createdBy: 'mgr', createdAt: now, activity: [] })));
  await t('NV bàn giao ca cho bộ phận Kho', assertSucceeds(setDoc(doc(thungan, 'tasks/hv1'), { storeCode: '1234', kind: 'handover', shared: true, scope: 'department', department: 'Kho', title: 'Hàng chưa nhập', status: 'open', createdBy: 'thungan', createdAt: now, activity: [] })));
  await t('NV không có quyền không giao việc bộ phận thường', assertFails(setDoc(doc(thungan, 'tasks/dt1'), { storeCode: '1234', shared: true, scope: 'department', department: 'Kho', title: 'x', status: 'open', createdBy: 'thungan', createdAt: now, activity: [] })));
  await t('Bộ phận Kho hoàn tất việc được bàn giao', assertSucceeds(updateDoc(doc(kho, 'tasks/hv1'), { status: 'done', completedBy: 'kho', completedByName: 'kho', completedAt: now, updatedAt: now })));
  await t('Người giao sửa việc mình giao', assertSucceeds(updateDoc(doc(thungan, 'tasks/pt1'), { title: 'Nhờ lấy hàng giúp' })));

  console.log('Điểm danh');
  const rc = { storeCode: '1234', title: 'Triển khai CTKM', body: '', media: [], items: [{ id: 'i1', text: 'A' }, { id: 'i2', text: 'B' }], audience: { type: 'all' }, dueAt: now + 3600000, remindBefore: 30, progress: {}, createdBy: 'mgr', createdByName: 'mgr', createdAt: now, updatedAt: now };
  await t('QL tạo điểm danh', assertSucceeds(setDoc(doc(mgr, 'rollcalls/r1'), rc)));
  await t('NV không có quyền không tạo điểm danh', assertFails(setDoc(doc(thungan, 'rollcalls/r2'), { ...rc, createdBy: 'thungan' })));
  await t('NV tích việc của mình', assertSucceeds(updateDoc(doc(kho, 'rollcalls/r1'), { 'progress.kho': { items: { i1: now }, name: 'kho', doneAt: null } })));
  await t('NV không tích hộ người khác', assertFails(updateDoc(doc(kho, 'rollcalls/r1'), { 'progress.thungan': { items: { i1: now }, name: 'x', doneAt: now } })));
  await t('NV không sửa nội dung điểm danh', assertFails(updateDoc(doc(kho, 'rollcalls/r1'), { title: 'x' })));
  await t('Kho khác không xem điểm danh', assertFails(getDoc(doc(mgr2, 'rollcalls/r1'))));

  console.log('Báo cáo khai thác');
  const sr = (uid, o = {}) => ({ storeCode: '1234', uid, userName: uid, userCode: null, date: today, createdAt: now, updatedAt: now, revenue: 12.5, revenueExpr: '5+3+4,5', flags: { traGop: true, moVi: false, chienGia: false }, items: { tivi: 1 }, amounts: {}, extras: [], names: { tivi: 'Tivi' }, groupOf: { tivi: 'main' }, groupQty: { main: 1 }, qty: 1, note: '', mentions: [], text: 'BÁO CÁO', ...o });
  await t('NV gửi báo cáo khai thác của mình', assertSucceeds(setDoc(doc(kho, 'salesReports/s1'), sr('kho'))));
  await t('Không gửi báo cáo khai thác hộ người khác', assertFails(setDoc(doc(kho, 'salesReports/s2'), sr('thungan'))));
  await t('Không gửi báo cáo khai thác cho ngày khác', assertFails(setDoc(doc(kho, 'salesReports/s3'), sr('kho', { date: yesterday }))));
  await t('Không gửi doanh thu âm', assertFails(setDoc(doc(kho, 'salesReports/s4'), sr('kho', { revenue: -1 }))));
  await t('Người kho khác không gửi vào kho này', assertFails(setDoc(doc(mgr2, 'salesReports/s5'), sr('mgr2'))));
  await t('NV xem báo cáo khai thác của mình', assertSucceeds(getDoc(doc(kho, 'salesReports/s1'))));
  await t('NV liệt kê báo cáo khai thác của mình', assertSucceeds(getDocs(query(collection(kho, 'salesReports'), where('storeCode', '==', '1234'), where('uid', '==', 'kho'), where('date', '>=', yesterday)))));
  await t('NV không xem báo cáo khai thác người khác', assertFails(getDoc(doc(thungan, 'salesReports/s1'))));
  await t('NV không liệt kê khai thác toàn kho', assertFails(getDocs(query(collection(thungan, 'salesReports'), where('storeCode', '==', '1234'), where('date', '==', today)))));
  await t('QL xem khai thác toàn kho theo ngày', assertSucceeds(getDocs(query(collection(mgr, 'salesReports'), where('storeCode', '==', '1234'), where('date', '==', today)))));
  await t('QL kho khác không xem khai thác kho này', assertFails(getDoc(doc(mgr2, 'salesReports/s1'))));
  await t('NV sửa báo cáo khai thác trong ngày', assertSucceeds(setDoc(doc(kho, 'salesReports/s1'), sr('kho', { revenue: 13, updatedAt: now + 1000 }))));
  await t('NV không đổi người báo cáo khi sửa', assertFails(updateDoc(doc(kho, 'salesReports/s1'), { uid: 'thungan' })));
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'salesReports/old'), sr('kho', { date: yesterday, createdAt: now - 86400000 }));
    await setDoc(doc(db, `salesDaily/1234_${today}_kho`), { storeCode: '1234', uid: 'kho', date: today, orders: 1, rev100: 1300 });
    await setDoc(doc(db, `salesStoreDaily/1234_${today}`), { storeCode: '1234', date: today, orders: 1, rev100: 1300 });
    await setDoc(doc(db, `salesRanks/1234_${today.slice(0, 7)}`), { storeCode: '1234', ym: today.slice(0, 7), ranks: { kho: 1 }, total: 1 });
  });
  await t('NV không sửa báo cáo ngày cũ', assertFails(updateDoc(doc(kho, 'salesReports/old'), { revenue: 99 })));
  await t('NV không xoá báo cáo ngày cũ', assertFails(deleteDoc(doc(kho, 'salesReports/old'))));
  await t('QL sửa báo cáo ngày cũ', assertSucceeds(updateDoc(doc(mgr, 'salesReports/old'), { revenue: 9, updatedAt: now })));
  await t('NV xem số liệu ngày của mình', assertSucceeds(getDoc(doc(kho, `salesDaily/1234_${today}_kho`))));
  await t('NV khác không xem số liệu của người khác', assertFails(getDoc(doc(thungan, `salesDaily/1234_${today}_kho`))));
  await t('NV không xem số liệu toàn kho', assertFails(getDoc(doc(kho, `salesStoreDaily/1234_${today}`))));
  await t('QL xem số liệu toàn kho', assertSucceeds(getDoc(doc(mgr, `salesStoreDaily/1234_${today}`))));
  await t('NV xem thứ hạng tháng', assertSucceeds(getDoc(doc(thungan, `salesRanks/1234_${today.slice(0, 7)}`))));
  await t('Không ai tự ghi số liệu cộng dồn', assertFails(setDoc(doc(mgr, `salesDaily/1234_${today}_mgr`), { storeCode: '1234', uid: 'mgr', orders: 99 })));
  await t('QL chỉnh danh mục khai thác của kho', assertSucceeds(updateDoc(doc(mgr, 'stores/1234'), { salesCatalog: [{ key: 'main', name: 'SP chính', items: [{ key: 'tivi', name: 'Tivi' }] }] })));
  await t('NV không chỉnh danh mục khai thác', assertFails(updateDoc(doc(kho, 'stores/1234'), { salesCatalog: [] })));
  await t('NV tự xoá báo cáo trong ngày', assertSucceeds(deleteDoc(doc(kho, 'salesReports/s1'))));

  console.log('Thống kê 8NTTT cả tháng (máy chủ tổng hợp)');
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'reportMonths/1234_2026-10'), { storeCode: '1234', ym: '2026-10', people: { kho: { required: 1 } } });
  });
  await t('QL đọc thống kê tháng của kho', assertSucceeds(getDoc(doc(mgr, 'reportMonths/1234_2026-10'))));
  await t('Người có quyền chấm đọc thống kê tháng', assertSucceeds(getDoc(doc(lead, 'reportMonths/1234_2026-10'))));
  await t('Tháng chưa tổng hợp: QL vẫn đọc được (trống)', assertSucceeds(getDoc(doc(mgr, 'reportMonths/1234_2026-09'))));
  await t('NV không đọc thống kê tháng', assertFails(getDoc(doc(kho, 'reportMonths/1234_2026-10'))));
  await t('QL kho khác không đọc thống kê tháng', assertFails(getDoc(doc(mgr2, 'reportMonths/1234_2026-10'))));
  await t('Không ai tự ghi thống kê tháng', assertFails(setDoc(doc(mgr, 'reportMonths/1234_2026-11'), { storeCode: '1234', ym: '2026-11', people: {} })));

  console.log('Điểm danh: tiến độ từng người');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'rollcalls/rc1'), { storeCode: '1234', title: 'A', items: [{ id: 'i1', text: 'x' }, { id: 'i2', text: 'y' }], audience: { type: 'all' }, createdBy: 'mgr', createdAt: now, doneBy: {} });
    await setDoc(doc(db, 'rollcalls/rcClosed'), { storeCode: '1234', title: 'B', items: [{ id: 'i1', text: 'x' }], audience: { type: 'all' }, createdBy: 'mgr', createdAt: now, closed: true });
    await setDoc(doc(db, 'rollcalls/rcB'), { storeCode: '5678', title: 'C', items: [{ id: 'i1', text: 'x' }], audience: { type: 'all' }, createdBy: 'mgr2', createdAt: now });
    await setDoc(doc(db, 'rollcalls/rcOwn'), { storeCode: '1234', title: 'D', items: [{ id: 'i1', text: 'x' }], audience: { type: 'all' }, owners: ['thungan'], repeatMinutes: 30, repeatNextAt: now, createdBy: 'mgr', createdAt: now, doneBy: {} });
  });
  const prog = (rc, uid, o = {}) => ({ id: `${rc}_${uid}`, rollcallId: rc, storeCode: '1234', uid, name: uid, items: { i1: now }, doneAt: null, rcCreatedAt: now, updatedAt: now, ...o });
  // Bình luận có sẵn: người được giao việc dán danh sách, máy chủ chia, mỗi người chỉ xem câu của mình
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of ['kho', 'thungan']) await setDoc(doc(db, `rollcallComments/rc1_${uid}`), { id: `rc1_${uid}`, rollcallId: 'rc1', storeCode: '1234', uid, items: { i1: 'x' }, updatedAt: now });
  });
  const tipsOf = (db, sc = '1234') => getDocs(query(collection(db, 'rollcallComments'), where('storeCode', '==', sc), where('rollcallId', '==', 'rc1')));
  await t('NV xem câu bình luận của mình', assertSucceeds(getDoc(doc(kho, 'rollcallComments/rc1_kho'))));
  await t('NV không xem câu của người khác, không xem cả danh sách', Promise.all([assertFails(getDoc(doc(kho, 'rollcallComments/rc1_thungan'))), assertFails(tipsOf(kho))]));
  await t('Quản lý và người được giao việc xem mọi câu', Promise.all([assertSucceeds(tipsOf(mgr)), assertSucceeds(tipsOf(lead))]));
  await t('Kho khác không xem được câu', assertFails(tipsOf(mgr2)));
  await t('Theo dõi câu khi chưa có', Promise.all([assertSucceeds(getDoc(doc(kho, 'rollcallComments/rc9_kho'))), assertSucceeds(getDoc(doc(mgr, 'rollcallPools/rc9')))]));
  await t('Không ai tự ghi câu đã chia', Promise.all([assertFails(setDoc(doc(mgr, 'rollcallComments/rc1_mgr'), { uid: 'mgr', storeCode: '1234', items: {} })), assertFails(updateDoc(doc(kho, 'rollcallComments/rc1_kho'), { 'items.i1': 'y' }))]));
  const poolDoc = (id, extra = {}) => ({ id, storeCode: '1234', items: { i1: ['câu một', 'câu hai'] }, updatedAt: now, ...extra });
  await t('Người được giao việc dán danh sách câu, sửa được', assertSucceeds(setDoc(doc(lead, 'rollcallPools/rc1'), poolDoc('rc1')).then(() => setDoc(doc(mgr, 'rollcallPools/rc1'), poolDoc('rc1', { items: { i1: ['câu ba'] } })))));
  await t('NV thường không dán, không đọc được cả danh sách', Promise.all([assertFails(setDoc(doc(kho, 'rollcallPools/rc2'), poolDoc('rc2'))), assertFails(setDoc(doc(kho, 'rollcallPools/rc1'), poolDoc('rc1'))), assertFails(getDoc(doc(kho, 'rollcallPools/rc1')))]));
  await t('Kho khác không đọc, không ghi danh sách; không chuyển sang kho khác', Promise.all([assertFails(getDoc(doc(mgr2, 'rollcallPools/rc1'))), assertFails(setDoc(doc(mgr2, 'rollcallPools/rc1'), poolDoc('rc1'))), assertFails(updateDoc(doc(mgr, 'rollcallPools/rc1'), { storeCode: '5678' }))]));
  await t('NV ghi tiến độ của mình', assertSucceeds(setDoc(doc(kho, 'rollcallProgress/rc1_kho'), prog('rc1', 'kho'))));
  await t('NV tích thêm việc (chỉ sửa một việc)', assertSucceeds(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { 'items.i2': now, doneAt: now, updatedAt: now })));
  await t('Không ghi tiến độ hộ người khác', assertFails(setDoc(doc(kho, 'rollcallProgress/rc1_thungan'), prog('rc1', 'thungan'))));
  await t('Không ghi sai mã bản ghi', assertFails(setDoc(doc(kho, 'rollcallProgress/rc1_khac'), prog('rc1', 'kho'))));
  await t('Không xác nhận điểm danh đã đóng', assertFails(setDoc(doc(kho, 'rollcallProgress/rcClosed_kho'), prog('rcClosed', 'kho'))));
  await t('Không ghi vào điểm danh kho khác', assertFails(setDoc(doc(kho, 'rollcallProgress/rcB_kho'), prog('rcB', 'kho'))));
  await t('Không thêm trường lạ', assertFails(setDoc(doc(thungan, 'rollcallProgress/rc1_thungan'), prog('rc1', 'thungan', { doneBy: { x: 1 } }))));
  const pic = { url: 'https://x/a.jpg', thumbUrl: 'https://x/a_t.jpg', capturedAt: now };
  await t('NV gửi ảnh xác nhận điểm danh', assertSucceeds(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { photos: [pic, pic], updatedAt: now })));
  await t('NV gửi ảnh riêng cho từng việc (hơn 6 ảnh)', assertSucceeds(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { photos: Array.from({ length: 9 }, (_, i) => ({ ...pic, item: `i${i % 3}` })), updatedAt: now })));
  await t('Không gửi quá 100 ảnh xác nhận', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { photos: Array(101).fill(pic), updatedAt: now })));
  await t('NV xem tiến độ của mình', assertSucceeds(getDocs(query(collection(kho, 'rollcallProgress'), where('storeCode', '==', '1234'), where('uid', '==', 'kho'), where('rcCreatedAt', '>=', 0)))));
  await t('NV cùng kho xem ai đã xong, ai chưa', assertSucceeds(getDoc(doc(thungan, 'rollcallProgress/rc1_kho'))));
  await t('NV xem tiến độ chung theo điểm danh', assertSucceeds(getDocs(query(collection(thungan, 'rollcallProgress'), where('storeCode', '==', '1234'), where('rollcallId', '==', 'rc1')))));
  await t('Kho khác không liệt kê tiến độ', assertFails(getDocs(query(collection(mgr2, 'rollcallProgress'), where('storeCode', '==', '1234'), where('rollcallId', '==', 'rc1')))));
  await t('QL xem tiến độ cả kho theo điểm danh', assertSucceeds(getDocs(query(collection(mgr, 'rollcallProgress'), where('storeCode', '==', '1234'), where('rollcallId', '==', 'rc1')))));
  await t('QL kho khác không xem', assertFails(getDoc(doc(mgr2, 'rollcallProgress/rc1_kho'))));
  await t('NV không tự ghi ai đã xong vào điểm danh', assertFails(updateDoc(doc(kho, 'rollcalls/rc1'), { 'doneBy.kho': now })));
  // Tự kiểm tra ảnh: kết quả do máy chủ ghi, người điểm danh không tự sửa
  const mark = { uid: 'mgr', name: 'QL', at: now };
  await t('NV không tự chấm ảnh của mình đạt', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { 'checks.a1': { date: 'ok', dup: 'ok', name: 'ok' }, updatedAt: now })));
  await t('NV không tự chấp nhận ảnh của mình', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, updatedAt: now })));
  await t('NV không tự đánh dấu ảnh đã dọn', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { photosPurged: true, updatedAt: now })));
  await t('NV không tạo tiến độ kèm sẵn kết quả kiểm tra', assertFails(setDoc(doc(thungan, 'rollcallProgress/rc1_thungan'), prog('rc1', 'thungan', { checks: { a1: { date: 'ok' } } }))));
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'rollcallProgress/rc1_kho'), { 'checks.a1': { date: 'wrong', seen: '2026-01-01' }, 'checks.a2': { dup: 'dup' } }));
  await t('NV vẫn tích việc, gửi ảnh khi đã có kết quả kiểm tra', assertSucceeds(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { 'items.i1': now, photos: [pic, pic], updatedAt: now })));
  await t('NV không xoá kết quả kiểm tra', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { checks: {}, updatedAt: now })));
  await t('Đồng nghiệp không chấp nhận ảnh hộ', assertFails(updateDoc(doc(thungan, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, updatedAt: now })));
  await t('QL chấp nhận ảnh chưa đạt', assertSucceeds(updateDoc(doc(mgr, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, updatedAt: now })));
  await t('QL bỏ chấp nhận', assertSucceeds(updateDoc(doc(mgr, 'rollcallProgress/rc1_kho'), { 'accepted.a1': deleteField(), updatedAt: now })));
  await t('QL không sửa việc đã xác nhận của NV', assertFails(updateDoc(doc(mgr, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, 'items.i9': now, updatedAt: now })));
  await t('QL không sửa kết quả kiểm tra', assertFails(updateDoc(doc(mgr, 'rollcallProgress/rc1_kho'), { 'checks.a1': { date: 'ok' }, updatedAt: now })));
  await t('QL kho khác không chấp nhận', assertFails(updateDoc(doc(mgr2, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, updatedAt: now })));
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'rollcalls/rc1'), { owners: ['thungan', 'kho'] }));
  await t('Người phụ trách chấp nhận ảnh của người khác', assertSucceeds(updateDoc(doc(thungan, 'rollcallProgress/rc1_kho'), { 'accepted.a1': mark, updatedAt: now })));
  await t('Người phụ trách không tự chấp nhận ảnh của mình', assertFails(updateDoc(doc(kho, 'rollcallProgress/rc1_kho'), { 'accepted.a2': mark, updatedAt: now })));
  await t('App không đọc dấu ảnh của máy chủ', assertFails(getDoc(doc(mgr, 'rollcallPrints/rc1'))));
  await t('App không tự xếp việc kiểm tra ảnh', assertFails(setDoc(doc(mgr, 'photoJobs/rc1_kho'), { at: now })));
  await t('NV không xoá tiến độ', assertFails(deleteDoc(doc(kho, 'rollcallProgress/rc1_kho'))));
  await t('QL xoá tiến độ', assertSucceeds(deleteDoc(doc(mgr, 'rollcallProgress/rc1_kho'))));
  // Người phụ trách: chỉ đóng / mở lại
  const closeBy = (name, closed = true) => ({ closed, closedAt: closed ? now : null, closedByName: closed ? name : null, repeatNextAt: null, updatedAt: now });
  await t('Người phụ trách đóng điểm danh', assertSucceeds(updateDoc(doc(thungan, 'rollcalls/rcOwn'), closeBy('Thu ngân'))));
  await t('Người phụ trách mở lại điểm danh', assertSucceeds(updateDoc(doc(thungan, 'rollcalls/rcOwn'), { ...closeBy('', false), repeatNextAt: now + 1800000 })));
  await t('Người phụ trách không sửa nội dung', assertFails(updateDoc(doc(thungan, 'rollcalls/rcOwn'), { title: 'x', updatedAt: now })));
  await t('Người phụ trách không đổi người phụ trách', assertFails(updateDoc(doc(thungan, 'rollcalls/rcOwn'), { owners: ['thungan', 'kho'], updatedAt: now })));
  await t('Người phụ trách không tự ghi ai đã xong', assertFails(updateDoc(doc(thungan, 'rollcalls/rcOwn'), { 'doneBy.kho': now, updatedAt: now })));
  await t('Không phải người phụ trách thì không đóng', assertFails(updateDoc(doc(kho, 'rollcalls/rcOwn'), closeBy('Kho'))));
  await t('Người phụ trách không xoá điểm danh', assertFails(deleteDoc(doc(thungan, 'rollcalls/rcOwn'))));
  await t('Ai trong kho cũng gửi nhắc điểm danh', assertSucceeds(setDoc(doc(kho, 'notifications/nudge1'), { uid: 'thungan', storeCode: '1234', fromUid: 'kho', fromName: 'Nguyễn Văn Kho', title: 'Kho nhắc bạn điểm danh', body: 'D', link: 'rollcall:rcOwn', level: 'high', urgent: false, read: false, createdAt: now })));

  console.log('In phiếu tài khoản (máy in nhiệt)');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'printers/p1'), { storeCode: '1234', name: 'Quầy', createdBy: 'mgr', createdAt: now, paired: true, pairGen: 'gen1', publicKey: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } });
    await setDoc(doc(db, 'printers/p2'), { storeCode: '5678', name: 'Quầy B', createdBy: 'mgr2', createdAt: now, paired: true, pairGen: 'genB', publicKey: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } });
    await setDoc(doc(db, 'printers/p3'), { storeCode: '1234', name: 'Chưa nối', createdBy: 'mgr', createdAt: now, paired: false });
  });
  const bridgeAs = (pid, pg) => env.authenticatedContext(`printer_${pid}_${pg}`, { printer: pid, pg, store: '1234' }).firestore();
  const br = bridgeAs('p1', 'gen1');
  const brOld = bridgeAs('p1', 'genOLD');
  const brB = bridgeAs('p2', 'genB');
  const enc = { v: 1, epk: { x: 'a', y: 'b' }, salt: 's', iv: 'i', ct: 'c' };
  const job = (by, o = {}) => ({ id: 'j', storeCode: '1234', printerId: 'p1', kind: 'accountSlip', createdBy: by, createdByName: by, createdAt: now, status: 'queued', enc, ...o });
  await t('NV xem máy in của kho', assertSucceeds(getDocs(query(collection(thungan, 'printers'), where('storeCode', '==', '1234')))));
  await t('NV kho khác không xem máy in kho này', assertFails(getDoc(doc(mgr2, 'printers/p1'))));
  await t('NV không thêm máy in', assertFails(setDoc(doc(kho, 'printers/x'), { storeCode: '1234', name: 'X', createdBy: 'kho', createdAt: now, updatedAt: now, paired: false })));
  await t('QL thêm máy in (chưa nối)', assertSucceeds(setDoc(doc(mgr, 'printers/p4'), { id: 'p4', storeCode: '1234', name: 'Mới', createdBy: 'mgr', createdAt: now, updatedAt: now, paired: false })));
  await t('QL không tự gắn khoá cho máy in', assertFails(setDoc(doc(mgr, 'printers/p5'), { storeCode: '1234', name: 'Mới', createdBy: 'mgr', createdAt: now, updatedAt: now, paired: true, publicKey: { x: 'm', y: 'm' } })));
  await t('QL không đổi khoá của máy in đã nối', assertFails(updateDoc(doc(mgr, 'printers/p1'), { publicKey: { kty: 'EC', crv: 'P-256', x: 'evil', y: 'evil' } })));
  await t('QL tạo mã ghép nối 15 phút', assertSucceeds(setDoc(doc(mgr, 'printerPairings/ABCDEFGH'), { id: 'ABCDEFGH', storeCode: '1234', printerId: 'p4', createdBy: 'mgr', createdAt: now, expiresAt: now + 15 * 60000 })));
  await t('Mã ghép nối không sống quá 16 phút', assertFails(setDoc(doc(mgr, 'printerPairings/ABCDEFGJ'), { storeCode: '1234', printerId: 'p4', createdBy: 'mgr', createdAt: now, expiresAt: now + 3600000 })));
  await t('QL kho khác không tạo mã cho máy in kho này', assertFails(setDoc(doc(mgr2, 'printerPairings/ABCDEFGK'), { storeCode: '5678', printerId: 'p1', createdBy: 'mgr2', createdAt: now, expiresAt: now + 60000 })));
  await t('NV không đọc mã ghép nối', assertFails(getDoc(doc(kho, 'printerPairings/ABCDEFGH'))));
  await t('NV gửi lệnh in (đã mã hoá) tới máy in của kho', assertSucceeds(setDoc(doc(kho, 'printJobs/j1'), job('kho'))));
  await t('Không gửi lệnh in kèm nội dung chưa mã hoá', assertFails(setDoc(doc(kho, 'printJobs/j2'), job('kho', { password: 'lo-ra' }))));
  await t('Không gửi lệnh in hộ người khác', assertFails(setDoc(doc(kho, 'printJobs/j3'), job('thungan'))));
  await t('Không gửi lệnh in tới máy chưa nối', assertFails(setDoc(doc(kho, 'printJobs/j4'), job('kho', { printerId: 'p3' }))));
  await t('NV kho khác không gửi lệnh tới máy in kho này', assertFails(setDoc(doc(mgr2, 'printJobs/j5'), job('mgr2', { storeCode: '5678' }))));
  await t('NV kho khác không gửi lệnh mạo danh kho này', assertFails(setDoc(doc(mgr2, 'printJobs/j6'), job('mgr2'))));
  await t('Người in xem trạng thái lệnh của mình', assertSucceeds(getDoc(doc(kho, 'printJobs/j1'))));
  await t('Người in theo dõi lệnh chưa có trên máy chủ', assertSucceeds(getDoc(doc(kho, 'printJobs/chua-co'))));
  await t('NV khác không xem lệnh in của người khác', assertFails(getDoc(doc(thungan, 'printJobs/j1'))));
  await t('QL không xem lệnh in của NV', assertFails(getDoc(doc(mgr, 'printJobs/j1'))));
  await t('Người in không tự đổi trạng thái lệnh', assertFails(updateDoc(doc(kho, 'printJobs/j1'), { status: 'done' })));
  await t('Cầu nối liệt kê lệnh chờ in của máy mình', assertSucceeds(getDocs(query(collection(br, 'printJobs'), where('printerId', '==', 'p1'), where('status', '==', 'queued')))));
  await t('Cầu nối không liệt kê lệnh của máy khác', assertFails(getDocs(query(collection(br, 'printJobs'), where('printerId', '==', 'p2'), where('status', '==', 'queued')))));
  await t('Cầu nối máy khác không đọc lệnh này', assertFails(getDoc(doc(brB, 'printJobs/j1'))));
  await t('Cầu nối đã bị ngắt (vé cũ) không đọc lệnh', assertFails(getDoc(doc(brOld, 'printJobs/j1'))));
  await t('Cầu nối nhận lệnh: đang in', assertSucceeds(updateDoc(doc(br, 'printJobs/j1'), { status: 'printing', updatedAt: now })));
  await t('Cầu nối không sửa người in', assertFails(updateDoc(doc(br, 'printJobs/j1'), { createdBy: 'mgr' })));
  await t('Cầu nối in xong, xoá nội dung', assertSucceeds(updateDoc(doc(br, 'printJobs/j1'), { status: 'done', printedAt: now, updatedAt: now, enc: deleteField() })));
  await t('Cầu nối báo nhịp tim, máy in đang chọn', assertSucceeds(updateDoc(doc(br, 'printers/p1'), { lastSeen: now, osPrinter: 'EPSON TM-T82', printerReady: true, appVersion: '1.0.0', deviceName: 'LAPTOP', platform: 'win32' })));
  await t('Cầu nối báo danh sách máy in trên laptop', assertSucceeds(updateDoc(doc(br, 'printers/p1'), { osPrinters: ['May In Nhiet 1', 'May In Nhiet 2'], lastSeen: now })));
  await t('NV gửi lệnh in chọn máy in của laptop', assertSucceeds(setDoc(doc(kho, 'printJobs/jOs'), job('kho', { osPrinter: 'May In Nhiet 2' }))));
  await t('Tên máy in quá dài bị từ chối', assertFails(setDoc(doc(kho, 'printJobs/jOs2'), job('kho', { osPrinter: 'x'.repeat(200) }))));
  await t('Cầu nối không tự đổi khoá, tên máy in', assertFails(updateDoc(doc(br, 'printers/p1'), { name: 'Đổi', publicKey: { x: 'z', y: 'z' } })));
  await t('Cầu nối vé cũ không báo nhịp tim', assertFails(updateDoc(doc(brOld, 'printers/p1'), { lastSeen: now })));
  await t('Cầu nối không đọc dữ liệu khác của kho', assertFails(getDoc(doc(br, 'cashCounts/c1'))));
  await t('Cầu nối không đọc nhân sự', assertFails(getDocs(query(collection(br, 'users'), where('storeCode', '==', '1234')))));
  await t('Người in xoá lệnh đã xong', assertSucceeds(deleteDoc(doc(kho, 'printJobs/j1'))));
  await t('QL ngắt kết nối máy in', assertSucceeds(updateDoc(doc(mgr, 'printers/p1'), { paired: false, pairGen: deleteField(), publicKey: deleteField(), updatedAt: now })));
  await t('Ngắt kết nối xong, cầu nối mất quyền ngay', assertFails(getDocs(query(collection(br, 'printJobs'), where('printerId', '==', 'p1'), where('status', '==', 'queued')))));

  // Nhân viên uỷ quyền: làm mọi việc như quản lý trong kho của mình
  const dep = as('dep'), dep2 = as('dep2');
  await t('NV uỷ quyền phân công khu vực 8NTTT', assertSucceeds(updateDoc(doc(dep, 'areas/a1'), { ownerUid: 'thungan', ownerSince: today })));
  await t('NV uỷ quyền tạo khu vực', assertSucceeds(setDoc(doc(dep, 'areas/a9'), { storeCode: '1234', name: 'Tủ phone', active: true, criteria: ['Sạch'], order: 9 })));
  await t('NV uỷ quyền sửa cài đặt siêu thị', assertSucceeds(updateDoc(doc(dep, 'stores/1234'), { deadline: '20:00' })));
  await t('NV uỷ quyền cấp quyền cho nhân viên', assertSucceeds(updateDoc(doc(dep, 'users/kho'), { permissions: { review: true }, updatedAt: now })));
  await t('NV uỷ quyền không sửa tài khoản quản lý', assertFails(updateDoc(doc(dep, 'users/mgr'), { permissions: { review: true } })));
  await t('NV uỷ quyền không tự sửa quyền của mình', assertFails(updateDoc(doc(dep, 'users/dep'), { permissions: { deputy: true, approve: true } })));
  await t('NV uỷ quyền xem mọi việc riêng trong kho', assertSucceeds(getDoc(doc(dep, 'tasks/p1'))));
  await t('NV uỷ quyền gửi báo cáo 8NTTT', assertSucceeds(setDoc(doc(dep, `reports/1234_${today}_a9`), { storeCode: '1234', date: today, areaId: 'a9', uid: 'dep', photos: [{ url: 'x' }], submittedAt: now, review: null })));
  await t('NV uỷ quyền không tự chấm báo cáo của mình', assertFails(updateDoc(doc(dep, `reports/1234_${today}_a9`), { review: { result: 'pass', failed: [], note: '', by: 'dep', byName: 'dep', at: now } })));
  await t('QL chấm báo cáo của NV uỷ quyền', assertSucceeds(updateDoc(doc(mgr, `reports/1234_${today}_a9`), { review: { result: 'pass', failed: [], note: '', by: 'mgr', byName: 'mgr', at: now } })));
  await t('NV uỷ quyền kho khác không phân công khu vực kho này', assertFails(updateDoc(doc(dep2, 'areas/a1'), { ownerUid: 'kho' })));
  await t('NV thường không phân công khu vực', assertFails(updateDoc(doc(thungan, 'areas/a1'), { ownerUid: 'thungan' })));

  // Mẫu việc hay dùng
  const preset = { storeCode: '1234', title: 'Nhận hàng', scope: 'personal', priority: 'normal', checklist: [], requirePhoto: false, requireApproval: false, completionMode: 'any', createdAt: now };
  await t('QL tạo mẫu việc hay dùng', assertSucceeds(setDoc(doc(mgr, 'taskPresets/ps1'), { ...preset, createdBy: 'mgr' })));
  await t('Người có quyền giao việc tạo mẫu', assertSucceeds(setDoc(doc(lead, 'taskPresets/ps2'), { ...preset, createdBy: 'lead' })));
  await t('NV không có quyền giao việc không tạo mẫu', assertFails(setDoc(doc(kho, 'taskPresets/ps3'), { ...preset, createdBy: 'kho' })));
  await t('Không tạo mẫu dưới tên người khác', assertFails(setDoc(doc(lead, 'taskPresets/ps4'), { ...preset, createdBy: 'mgr' })));
  await t('NV trong kho đọc được mẫu', assertSucceeds(getDoc(doc(kho, 'taskPresets/ps1'))));
  await t('Kho khác không đọc mẫu', assertFails(getDoc(doc(mgr2, 'taskPresets/ps1'))));
  await t('NV không sửa, xoá mẫu', assertFails(updateDoc(doc(kho, 'taskPresets/ps1'), { uses: 1 })));
  await t('Người có quyền giao việc cập nhật lượt dùng', assertSucceeds(updateDoc(doc(lead, 'taskPresets/ps1'), { uses: 1, lastUsedAt: now })));
  await t('QL xoá mẫu', assertSucceeds(deleteDoc(doc(mgr, 'taskPresets/ps2'))));

  console.log('Luồng hoàn tất, duyệt, lịch sử việc');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', status: 'open', createdBy: 'mgr', createdByName: 'mgr', createdAt: now, completionMode: 'any', checklist: [{ id: 'c1', text: 'A', done: false }], activity: [{ type: 'created', uid: 'mgr', name: 'mgr', at: now }] };
    await setDoc(doc(db, 'tasks/ap1'), { ...base, title: 'Cần duyệt', requireApproval: true, requirePhoto: false });
    await setDoc(doc(db, 'tasks/ph1'), { ...base, title: 'Cần ảnh', requireApproval: false, requirePhoto: true });
    await setDoc(doc(db, 'tasks/ok1'), { ...base, title: 'Thường', requireApproval: false, requirePhoto: false });
    await setDoc(doc(db, 'tasks/ea1'), { ...base, title: 'Từng người', shared: true, scope: 'store', assigneeUid: null, completionMode: 'each', requireApproval: false, requirePhoto: false, completions: {} });
    await setDoc(doc(db, 'tasks/own1'), { ...base, title: 'Của NV', assigneeUid: 'kho', createdBy: 'thungan', requireApproval: true, requirePhoto: false });
  });
  const act = (type, uid) => ({ type, uid, name: uid, at: now });
  const hist = [{ type: 'created', uid: 'mgr', name: 'mgr', at: now }];
  await t('Việc cần duyệt: NV không tự đặt Hoàn tất', assertFails(updateDoc(doc(kho, 'tasks/ap1'), { status: 'done', completedBy: 'kho', completedAt: now, updatedAt: now })));
  await t('Việc cần duyệt: NV gửi duyệt được', assertSucceeds(updateDoc(doc(kho, 'tasks/ap1'), { status: 'pending_review', completedBy: 'kho', completedByName: 'kho', completedAt: now, updatedAt: now, activity: [...hist, act('submitted', 'kho')] })));
  await t('Việc chờ duyệt: NV không tự duyệt', assertFails(updateDoc(doc(kho, 'tasks/ap1'), { status: 'done', updatedAt: now })));
  await t('Việc chờ duyệt: NV rút lại được', assertSucceeds(updateDoc(doc(kho, 'tasks/ap1'), { status: 'open', completedBy: null, completedByName: null, completedAt: null, updatedAt: now })));
  await t('Việc cần ảnh: không hoàn tất khi thiếu ảnh', assertFails(updateDoc(doc(kho, 'tasks/ph1'), { status: 'done', completedBy: 'kho', completedAt: now, updatedAt: now })));
  await t('Việc cần ảnh: hoàn tất kèm ảnh', assertSucceeds(updateDoc(doc(kho, 'tasks/ph1'), { status: 'done', completedBy: 'kho', completedByName: 'kho', completedAt: now, updatedAt: now, photos: [{ url: 'x', thumbUrl: 'x', capturedAt: now }] })));
  await t('Không ghi đè dòng hoạt động', assertFails(updateDoc(doc(kho, 'tasks/ok1'), { activity: [act('approved', 'mgr')], updatedAt: now })));
  await t('Không thêm dòng hoạt động đứng tên quản lý', assertFails(updateDoc(doc(kho, 'tasks/ok1'), { activity: [...hist, act('approved', 'mgr')], updatedAt: now })));
  await t('Không ghi dòng "đã duyệt" cho chính mình', assertFails(updateDoc(doc(kho, 'tasks/ok1'), { activity: [...hist, act('approved', 'kho')], updatedAt: now })));
  await t('Không hoàn tất đứng tên người khác', assertFails(updateDoc(doc(kho, 'tasks/ok1'), { status: 'done', completedBy: 'thungan', completedAt: now, updatedAt: now })));
  await t('NV hoàn tất việc thường', assertSucceeds(updateDoc(doc(kho, 'tasks/ok1'), { status: 'done', completedBy: 'kho', completedByName: 'kho', completedAt: now, updatedAt: now, activity: [...hist, act('done', 'kho')] })));
  await t('Từng người: chỉ xác nhận cho chính mình', assertFails(updateDoc(doc(kho, 'tasks/ea1'), { 'completions.thungan': now, updatedAt: now })));
  await t('Từng người: tự xác nhận được', assertSucceeds(updateDoc(doc(kho, 'tasks/ea1'), { 'completions.kho': now, updatedAt: now })));
  await t('Từng người: NV không tự đóng cả việc', assertFails(updateDoc(doc(kho, 'tasks/ea1'), { status: 'done', updatedAt: now })));
  await t('Người giao (NV) không đổi việc cá nhân thành việc cả siêu thị', assertFails(updateDoc(doc(thungan, 'tasks/own1'), { scope: 'store', shared: true, assigneeUid: null })));
  await t('Người giao (NV) không đổi người giao', assertFails(updateDoc(doc(thungan, 'tasks/own1'), { createdBy: 'mgr' })));
  await t('Người giao (NV) không tự duyệt việc mình giao', assertFails(updateDoc(doc(thungan, 'tasks/own1'), { status: 'done' })));
  await t('Người giao (NV) sửa hạn, ưu tiên', assertSucceeds(updateDoc(doc(thungan, 'tasks/own1'), { dueAt: now + 3600000, priority: 'high', reminded: {}, updatedAt: now })));
  await t('Không tạo việc ở trạng thái Hoàn tất', assertFails(setDoc(doc(thungan, 'tasks/pt9'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'x', status: 'done', createdBy: 'thungan', createdAt: now, activity: [] })));
  await t('QL duyệt việc', assertSucceeds(updateDoc(doc(mgr, 'tasks/own1'), { status: 'done', updatedAt: now })));

  console.log('Thông báo không mạo danh');
  await t('Không gửi thông báo dưới tên người khác', assertFails(setDoc(doc(kho, 'notifications/sp1'), { uid: 'thungan', storeCode: '1234', fromUid: 'kho', fromName: 'Quản lý A', title: 'a', body: 'b', level: 'urgent', read: false, createdAt: now })));
  await t('Không gửi thông báo thử cho người khác', assertFails(setDoc(doc(kho, 'notifications/sp2'), { uid: 'thungan', storeCode: '1234', fromUid: 'kho', fromName: 'Nguyễn Văn Kho', title: 'a', body: 'b', test: true, read: false, createdAt: now })));
  await t('Gửi thông báo thử cho chính mình', assertSucceeds(setDoc(doc(kho, 'notifications/sp3'), { uid: 'kho', storeCode: '1234', fromUid: 'kho', fromName: 'Nguyễn Văn Kho', title: 'a', body: 'b', test: true, read: false, createdAt: now })));

  console.log('TEST CTKM');
  {
    const qz = (o) => ({ storeCode: '1234', title: 'CTKM tháng 12', status: 'draft', assignees: [], passPct: 80, attemptsAllowed: 2, timeLimitMin: 10, questionCount: 2, createdBy: 'mgr', createdAt: now, ...o });
    const items = [{ id: 'q1', type: 'single', text: 'Giá?', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], correct: ['b'] }];
    await t('QL tạo bài test nháp kèm đáp án', assertSucceeds(Promise.all([setDoc(doc(mgr, 'quizzes/qz1'), qz()), setDoc(doc(mgr, 'quizKeys/qz1'), { storeCode: '1234', items })])));
    await t('Phó quản lý tạo bài test', assertSucceeds(setDoc(doc(as('dep'), 'quizzes/qz2'), qz({ createdBy: 'dep' }))));
    await t('NV không tạo bài test', assertFails(setDoc(doc(kho, 'quizzes/qz3'), qz({ createdBy: 'kho' }))));
    await t('QL kho B không tạo bài test cho kho A', assertFails(setDoc(doc(mgr2, 'quizzes/qz4'), qz({ createdBy: 'mgr2' }))));
    await t('Bản nháp không được giao cho ai', assertFails(setDoc(doc(mgr, 'quizzes/qz5'), qz({ assignees: ['kho'] }))));
    await t('Điểm đạt phải từ 1 đến 100', assertFails(setDoc(doc(mgr, 'quizzes/qz6'), qz({ passPct: 120 }))));
    await t('Đáp án không gắn vào bài test của kho khác', assertFails(setDoc(doc(mgr2, 'quizKeys/qz1'), { storeCode: '5678', items })));
    await t('NV chưa được giao không thấy bản nháp', assertFails(getDoc(doc(kho, 'quizzes/qz1'))));
    await t('QL mở bài test, giao cho NV', assertSucceeds(updateDoc(doc(mgr, 'quizzes/qz1'), { status: 'open', assignees: ['kho', 'thungan'], publishedAt: now })));
    await t('NV được giao đọc thông tin bài test', assertSucceeds(getDoc(doc(kho, 'quizzes/qz1'))));
    await t('NV được giao tìm bài test của mình', assertSucceeds(getDocs(query(collection(kho, 'quizzes'), where('storeCode', '==', '1234'), where('assignees', 'array-contains', 'kho')))));
    await t('NV không liệt kê mọi bài test của kho', assertFails(getDocs(query(collection(kho, 'quizzes'), where('storeCode', '==', '1234')))));
    await t('NV không đọc đáp án', assertFails(getDoc(doc(kho, 'quizKeys/qz1'))));
    await t('NV không sửa bài test', assertFails(updateDoc(doc(kho, 'quizzes/qz1'), { passPct: 10 })));
    await t('NV không tự giao bài test cho mình', assertFails(updateDoc(doc(lead, 'quizzes/qz1'), { assignees: ['kho', 'thungan', 'lead'] })));
    await t('NV kho khác không đọc bài test', assertFails(getDoc(doc(mgr2, 'quizzes/qz1'))));
    await t('QL đọc đáp án', assertSucceeds(getDoc(doc(mgr, 'quizKeys/qz1'))));
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const att = { quizId: 'qz1', storeCode: '1234', uid: 'kho', n: 1, questions: [], startedAt: now, deadlineAt: now + 600000, answers: {}, cursor: 0, flagged: [], leftApp: 0, savedAt: now, submittedAt: null };
      await setDoc(doc(db, 'quizAttempts/qz1_kho_1'), att);
      await setDoc(doc(db, 'quizAttempts/qz1_kho_late'), { ...att, deadlineAt: now - 120000 });
      await setDoc(doc(db, 'quizAttempts/qz1_kho_done'), { ...att, submittedAt: now, pct: 50 });
      await setDoc(doc(db, 'quizResults/qz1_kho'), { quizId: 'qz1', storeCode: '1234', uid: 'kho', attempts: 1, bestPct: 50 });
    });
    const draft = { answers: { q1: ['b'] }, cursor: 1, flagged: ['q1'], leftApp: 1, savedAt: now };
    await t('NV lưu nháp câu trả lời khi đang làm', assertSucceeds(updateDoc(doc(kho, 'quizAttempts/qz1_kho_1'), draft)));
    await t('NV không tự ghi điểm', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_1'), { ...draft, pct: 100 })));
    await t('NV không tự nộp bài', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_1'), { ...draft, submittedAt: now })));
    await t('NV không kéo dài giờ làm bài', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_1'), { ...draft, deadlineAt: now + 9e6 })));
    await t('Số lần rời app không giảm được', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_1'), { ...draft, leftApp: 0 })));
    await t('Hết giờ: không sửa câu trả lời được nữa', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_late'), draft)));
    await t('Đã nộp: không sửa câu trả lời được nữa', assertFails(updateDoc(doc(kho, 'quizAttempts/qz1_kho_done'), draft)));
    await t('NV khác không đọc bài làm của người khác', assertFails(getDoc(doc(thungan, 'quizAttempts/qz1_kho_1'))));
    await t('NV khác không sửa bài làm của người khác', assertFails(updateDoc(doc(thungan, 'quizAttempts/qz1_kho_1'), draft)));
    await t('NV không tự tạo lượt làm bài', assertFails(setDoc(doc(kho, 'quizAttempts/qz1_kho_9'), { quizId: 'qz1', storeCode: '1234', uid: 'kho', submittedAt: null, answers: {} })));
    await t('NV đọc kết quả của mình', assertSucceeds(getDocs(query(collection(kho, 'quizResults'), where('storeCode', '==', '1234'), where('uid', '==', 'kho')))));
    await t('NV không đọc kết quả người khác', assertFails(getDocs(query(collection(thungan, 'quizResults'), where('storeCode', '==', '1234'), where('quizId', '==', 'qz1')))));
    await t('NV không tự sửa kết quả', assertFails(updateDoc(doc(kho, 'quizResults/qz1_kho'), { bestPct: 100 })));
    await t('QL xem kết quả và bài làm cả kho', assertSucceeds(Promise.all([getDocs(query(collection(mgr, 'quizResults'), where('storeCode', '==', '1234'), where('quizId', '==', 'qz1'))), getDocs(query(collection(mgr, 'quizAttempts'), where('storeCode', '==', '1234'), where('quizId', '==', 'qz1')))])));
    await t('QL kho B không xem kết quả kho A', assertFails(getDoc(doc(mgr2, 'quizResults/qz1_kho'))));
    await t('QL xoá bài test', assertSucceeds(deleteDoc(doc(mgr, 'quizzes/qz2'))));
  }

  console.log('Rà soát bảo mật 12/2026');
  {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users/tx'), { uid: 'tx', email: 'tx@gmail.com', fullName: 'Người Xin Chuyển', role: 'staff', status: 'active', storeCode: '5678', department: 'Kho', permissions: {}, transferTo: '1234', transferAt: now, createdAt: now });
      await setDoc(doc(db, 'users/gone'), { uid: 'gone', email: 'gone@gmail.com', fullName: 'Đã Chuyển Đi', role: 'staff', status: 'active', storeCode: '5678', createdAt: now });
      await setDoc(doc(db, 'tasks/old1'), { storeCode: '1234', shared: false, scope: 'personal', assigneeUid: 'kho', title: 'Việc cũ', status: 'open', createdBy: 'gone', createdAt: now, activity: [] });
      await setDoc(doc(db, 'leaves/lv9'), { storeCode: '1234', uid: 'thungan', userName: 'thungan', status: 'pending', from: today, to: today, createdAt: now });
    });
    await t('Kho nhận từ chối chuyển kho nhưng cấp quyền Phó QL ở kho cũ: bị chặn', assertFails(updateDoc(doc(mgr, 'users/tx'), { transferTo: null, transferAt: null, permissions: { deputy: true }, updatedAt: now })));
    await t('Kho nhận từ chối chuyển kho nhưng đổi bộ phận ở kho cũ: bị chặn', assertFails(updateDoc(doc(mgr, 'users/tx'), { transferTo: null, transferAt: null, department: 'Thu ngân', updatedAt: now })));
    await t('Kho nhận từ chối chuyển kho đúng cách', assertSucceeds(updateDoc(doc(mgr, 'users/tx'), { transferTo: null, transferAt: null, updatedAt: now })));
    const auditDoc = (o) => ({ storeCode: '1234', actorUid: 'thungan', actorName: 'thungan', action: 'Thử', targetUid: null, targetName: null, detail: null, at: now, ...o });
    await t('Ghi nhật ký kho mình, đúng tên mình', assertSucceeds(setDoc(doc(thungan, 'audit/au1'), auditDoc({}))));
    await t('Ghi nhật ký vào kho khác: bị chặn', assertFails(setDoc(doc(thungan, 'audit/au2'), auditDoc({ storeCode: '5678' }))));
    await t('Ghi nhật ký mạo danh tên người khác: bị chặn', assertFails(setDoc(doc(thungan, 'audit/au3'), auditDoc({ actorName: 'Admin' }))));
    await t('Ghi nhật ký đứng tên uid khác: bị chặn', assertFails(setDoc(doc(thungan, 'audit/au4'), auditDoc({ actorUid: 'mgr' }))));
    await t('Người duyệt nghỉ không chuyển đơn sang kho khác', assertFails(updateDoc(doc(lead, 'leaves/lv9'), { storeCode: '5678' })));
    await t('Người duyệt nghỉ không đổi người nghỉ', assertFails(updateDoc(doc(lead, 'leaves/lv9'), { uid: 'kho' })));
    await t('Người duyệt nghỉ duyệt đơn', assertSucceeds(updateDoc(doc(lead, 'leaves/lv9'), { status: 'approved' })));
    // Duyệt tất cả: 45 đơn của 45 người và 45 thông báo trong một lượt lưu (không vượt giới hạn số lần đọc của luật)
    await env.withSecurityRulesDisabled(async (ctx) => {
      const b = writeBatch(ctx.firestore());
      for (let i = 0; i < 45; i++) b.set(doc(ctx.firestore(), `leaves/many${i}`), { storeCode: '1234', uid: `many-${i}`, userName: `NV ${i}`, date: today, status: 'pending', createdBy: `many-${i}`, createdAt: now });
      await b.commit();
    });
    const approveAll = (db, uid, extra = {}) => {
      const b = writeBatch(db);
      for (let i = 0; i < 45; i++) {
        b.update(doc(db, `leaves/many${i}`), { status: 'approved', ...extra });
        b.set(doc(db, `notifications/many-${uid}-${i}`), { uid: `many-${i}`, storeCode: '1234', fromUid: uid, fromName: uid, title: 'Đã duyệt nghỉ', body: 'Ngày 28/12/2026, 30/12/2026', link: null, level: 'normal', urgent: false, read: false, createdAt: now });
      }
      return b.commit();
    };
    await t('Nhân viên không có quyền duyệt không duyệt nghỉ hàng loạt', assertFails(approveAll(kho, 'kho')));
    await t('Người duyệt nghỉ duyệt 45 đơn và báo 45 người trong một lượt', assertSucceeds(approveAll(lead, 'lead')));
    await t('Chủ thông báo xoá thông báo của mình', assertSucceeds(deleteDoc(doc(as('many-0'), 'notifications/many-lead-0'))));
    await t('Người khác không xoá được thông báo', assertFails(deleteDoc(doc(kho, 'notifications/many-lead-1'))));
    await t('Người đã chuyển kho không xoá việc ở kho cũ', assertFails(deleteDoc(doc(as('gone'), 'tasks/old1'))));
  }

  console.log('Ghi chú sản phẩm (đã bỏ)');
  {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'productNotes/1234_SM-A556'), { id: '1234_SM-A556', storeCode: '1234', code: 'SM-A556' }));
    await t('Tính năng đã bỏ: quản lý cũng không đọc được', assertFails(getDoc(doc(mgr, 'productNotes/1234_SM-A556'))));
    await t('Tính năng đã bỏ: không ghi được', assertFails(setDoc(doc(mgr, 'productNotes/1234_X999'), { id: '1234_X999', storeCode: '1234', code: 'X999' })));
  }

  console.log('Phân ca tuần');
  {
    const ws = '2026-12-07';
    const week = (o = {}) => ({ id: `1234_${ws}`, storeCode: '1234', weekStart: ws, status: 'draft', plan: { kho: { [ws]: 'S' } }, updatedAt: now, updatedBy: 'mgr', updatedByName: 'mgr', ...o });
    await t('NV không tự xếp lịch ca', assertFails(setDoc(doc(kho, `shiftWeeks/1234_${ws}`), week())));
    await t('QL lưu nháp lịch ca', assertSucceeds(setDoc(doc(mgr, `shiftWeeks/1234_${ws}`), week())));
    await t('NV không đọc lịch nháp', assertFails(getDoc(doc(kho, `shiftWeeks/1234_${ws}`))));
    await t('NV truy vấn lịch đã công bố (chưa có) không lỗi quyền', assertSucceeds(getDocs(query(collection(kho, 'shiftWeeks'), where('storeCode', '==', '1234'), where('weekStart', '==', ws), where('status', '==', 'published')))));
    await t('QL công bố lịch ca', assertSucceeds(setDoc(doc(mgr, `shiftWeeks/1234_${ws}`), week({ status: 'published' }))));
    await t('NV đọc lịch đã công bố', assertSucceeds(getDoc(doc(kho, `shiftWeeks/1234_${ws}`))));
    await t('Người kho khác không đọc lịch', assertFails(getDoc(doc(mgr2, `shiftWeeks/1234_${ws}`))));
    await t('QL kho khác không sửa lịch', assertFails(updateDoc(doc(mgr2, `shiftWeeks/1234_${ws}`), { status: 'draft' })));
    await t('Mã tuần không khớp: bị chặn', assertFails(setDoc(doc(mgr, 'shiftWeeks/1234_2026-12-14'), week())));
    await t('QL cấu hình ca', assertSucceeds(setDoc(doc(mgr, 'shiftConfigs/1234'), { storeCode: '1234', shifts: [{ key: 'S', name: 'Sáng', start: '07:00', end: '15:00', color: '#000' }], updatedAt: now, updatedBy: 'mgr' })));
    await t('NV không sửa cấu hình ca', assertFails(setDoc(doc(kho, 'shiftConfigs/1234'), { storeCode: '1234', shifts: [{ key: 'X' }] })));
    await t('NV đọc cấu hình ca', assertSucceeds(getDoc(doc(kho, 'shiftConfigs/1234'))));
    const swap = (o = {}) => ({ id: 'sw1', storeCode: '1234', uid: 'kho', userName: 'kho', date: ws, weekStart: ws, fromKey: 'S', toKey: 'C', withUid: null, withName: null, reason: 'Việc nhà', status: 'pending', createdAt: now, ...o });
    await t('NV xin đổi ca cho mình', assertSucceeds(setDoc(doc(kho, 'shiftSwaps/sw1'), swap())));
    await t('NV xin đổi ca hộ người khác: bị chặn', assertFails(setDoc(doc(thungan, 'shiftSwaps/sw2'), swap({ id: 'sw2' }))));
    await t('NV tự tạo yêu cầu đã duyệt: bị chặn', assertFails(setDoc(doc(kho, 'shiftSwaps/sw3'), swap({ id: 'sw3', status: 'approved' }))));
    await t('NV không tự duyệt đổi ca', assertFails(updateDoc(doc(kho, 'shiftSwaps/sw1'), { status: 'approved', decidedBy: 'kho', decidedByName: 'kho', decidedAt: now })));
    await t('NV khác không đọc yêu cầu đổi ca của người ta', assertFails(getDoc(doc(thungan, 'shiftSwaps/sw1'))));
    await t('QL duyệt đổi ca', assertSucceeds(updateDoc(doc(mgr, 'shiftSwaps/sw1'), { status: 'approved', decidedBy: 'mgr', decidedByName: 'mgr', decidedAt: now })));
    await t('QL duyệt rồi không sửa lại người xin', assertFails(updateDoc(doc(mgr, 'shiftSwaps/sw1'), { uid: 'thungan' })));
    await t('QL cập nhật lịch theo đổi ca (đường dẫn plan.uid.ngày)', assertSucceeds(updateDoc(doc(mgr, `shiftWeeks/1234_${ws}`), { [`plan.kho.${ws}`]: 'C', updatedAt: now })));
    await t('Máy chủ: nhật ký khen Bot LINE không ai đọc được từ app', assertFails(getDoc(doc(mgr, `linePraise/1234_${today}`))));
  }

  console.log('Đếm In phiếu, Kiểm hàng, Quét mã (Thống kê nhân viên)');
  {
    const day = (o = {}) => ({ storeCode: '1234', date: today, uid: 'kho', ...o });
    const id = `usageDaily/1234_${today}_kho`;
    await t('NV ghi số của mình hôm nay', assertSucceeds(setDoc(doc(kho, id), day({ print_contact: increment(2), qr_scan: increment(30) }), { merge: true })));
    await t('NV cộng thêm trong ngày', assertSucceeds(setDoc(doc(kho, id), day({ print_contact: increment(1), check_qty: increment(120), check_sessions: increment(1) }), { merge: true })));
    await t('NV bớt số đã ghi: bị chặn', assertFails(setDoc(doc(kho, id), day({ print_contact: 0 }), { merge: true })));
    await t('NV cộng quá lớn một lần: bị chặn', assertFails(setDoc(doc(kho, id), day({ qr_scan: increment(5001) }), { merge: true })));
    await t('NV ghi mục lạ: bị chặn', assertFails(setDoc(doc(kho, id), day({ ghichu: 'x' }), { merge: true })));
    await t('NV ghi chữ vào ô số: bị chặn', assertFails(setDoc(doc(kho, id), day({ qr_gen: '9' }), { merge: true })));
    await t('NV ghi số hộ người khác: bị chặn', assertFails(setDoc(doc(kho, `usageDaily/1234_${today}_thungan`), day({ uid: 'thungan', qr_scan: 1 }))));
    await t('NV ghi số vào kho khác: bị chặn', assertFails(setDoc(doc(kho, `usageDaily/5678_${today}_kho`), day({ storeCode: '5678', qr_scan: 1 }))));
    await t('Số còn tồn của hôm qua gửi được', assertSucceeds(setDoc(doc(kho, `usageDaily/1234_${yesterday}_kho`), day({ date: yesterday, qr_scan: 1 }))));
    const old = vnDate(now - 2 * 86400000);
    await t('Số của hai ngày trước: bị chặn', assertFails(setDoc(doc(kho, `usageDaily/1234_${old}_kho`), day({ date: old, qr_scan: 1 }))));
    await t('QL đọc số của kho mình', assertSucceeds(getDocs(query(collection(mgr, 'usageDaily'), where('storeCode', '==', '1234'), where('date', '>=', yesterday), where('date', '<=', today)))));
    await t('QL kho khác không đọc', assertFails(getDoc(doc(mgr2, id))));
    await t('NV không đọc bảng số của kho', assertFails(getDoc(doc(thungan, id))));
    await t('Không ai xoá số đã ghi', assertFails(deleteDoc(doc(mgr, id))));
  }

  console.log('Bot LINE: PMH / Coupon, Chat BOT, Admin, lịch, nhóm vai trò (app chỉ đọc, ghi qua máy chủ)');
  {
    const COLS = ['lineCoupons', 'lineCouponReqs', 'lineFiltered', 'lineKeywords', 'lineBotAdmins', 'lineSchedules', 'lineTagGroups'];
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const c of COLS) {
        await setDoc(doc(ctx.firestore(), `${c}/1234_a`), { storeCode: '1234', code: 'A' });
        await setDoc(doc(ctx.firestore(), `${c}/9999_a`), { storeCode: '9999', code: 'A' });
      }
      await setDoc(doc(ctx.firestore(), 'lineBotConfig/1234'), { storeCode: '1234', autoApprove: true });
      await setDoc(doc(ctx.firestore(), 'lineBotCounters/1234_EVENT_2026-12'), { n: 3 });
    });
    for (const c of COLS) {
      await t(`QL đọc ${c} của kho mình`, assertSucceeds(getDocs(query(collection(mgr, c), where('storeCode', '==', '1234')))));
      await t(`QL không đọc ${c} kho khác`, assertFails(getDoc(doc(mgr, `${c}/9999_a`))));
      await t(`NV không đọc ${c}`, assertFails(getDoc(doc(kho, `${c}/1234_a`))));
      await t(`QL không ghi trực tiếp ${c}`, assertFails(setDoc(doc(mgr, `${c}/1234_b`), { storeCode: '1234', code: 'B' })));
    }
    await t('QL đọc cấu hình PMH kho mình', assertSucceeds(getDoc(doc(mgr, 'lineBotConfig/1234'))));
    await t('NV không đọc cấu hình PMH', assertFails(getDoc(doc(kho, 'lineBotConfig/1234'))));
    await t('QL không sửa cấu hình PMH trực tiếp', assertFails(setDoc(doc(mgr, 'lineBotConfig/1234'), { autoApprove: false })));
    await t('Bộ đếm số thẻ PMH: không ai đọc từ app', assertFails(getDoc(doc(mgr, 'lineBotCounters/1234_EVENT_2026-12'))));
  }

  console.log('Lấy PMH từ admintnb.com');
  {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'linePmhWeb/1234'), { storeCode: '1234', enabled: true });
      await setDoc(doc(db, 'linePmhWebReqs/1234_a'), { storeCode: '1234', orderId: 'a', code: 'X', createdAt: now });
      await setDoc(doc(db, 'linePmhWebReqs/9999_a'), { storeCode: '9999', orderId: 'a', code: 'X', createdAt: now });
      await setDoc(doc(db, 'linePmhWebReturns/1234_r'), { storeCode: '1234', code: 'X', status: 'unused' });
      await setDoc(doc(db, 'linePmhWebReturns/9999_r'), { storeCode: '9999', code: 'X', status: 'unused' });
      await setDoc(doc(db, 'linePmhWebDevices/h'), { storeCode: '1234' });
      await setDoc(doc(db, 'linePmhWebPairings/ABCD2345'), { storeCode: '1234', expiresAt: now + 60000 });
    });
    await t('QL đọc cấu hình và hàng đợi kho mình', assertSucceeds(Promise.all([getDoc(doc(mgr, 'linePmhWeb/1234')), getDocs(query(collection(mgr, 'linePmhWebReqs'), where('storeCode', '==', '1234'), where('createdAt', '>=', now - 1000)))])));
    await t('QL không đọc hàng đợi kho khác', assertFails(getDoc(doc(mgr, 'linePmhWebReqs/9999_a'))));
    await t('NV không đọc cấu hình', assertFails(getDoc(doc(kho, 'linePmhWeb/1234'))));
    await t('NV không đọc mã của người khác', assertFails(getDoc(doc(kho, 'linePmhWebReqs/1234_a'))));
    await t('QL không ghi trực tiếp cấu hình', assertFails(setDoc(doc(mgr, 'linePmhWeb/1234'), { storeCode: '1234', gapSec: 1 })));
    await t('QL không ghi trực tiếp hàng đợi', assertFails(setDoc(doc(mgr, 'linePmhWebReqs/1234_b'), { storeCode: '1234' })));
    await t('QL đọc phiếu chưa sử dụng của kho mình', assertSucceeds(getDocs(query(collection(mgr, 'linePmhWebReturns'), where('storeCode', '==', '1234')))));
    await t('QL không đọc phiếu chưa sử dụng của kho khác', assertFails(getDoc(doc(mgr, 'linePmhWebReturns/9999_r'))));
    await t('NV không đọc phiếu chưa sử dụng (có mã)', assertFails(getDoc(doc(kho, 'linePmhWebReturns/1234_r'))));
    await t('QL không tự sửa trạng thái phiếu', assertFails(setDoc(doc(mgr, 'linePmhWebReturns/1234_r'), { storeCode: '1234', status: 'returned' })));
    await t('Khoá máy lấy mã: không ai đọc từ app', assertFails(getDoc(doc(mgr, 'linePmhWebDevices/h'))));
    await t('Mã ghép nối: không ai đọc từ app', assertFails(getDoc(doc(mgr, 'linePmhWebPairings/ABCD2345'))));
  }

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  await env.cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
