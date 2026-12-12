/* Kiểm thử các hàm chạy theo giờ (every5Minutes, daily) trên Firebase Emulator có Pub/Sub.
 * Chạy: bash tests/e2e/run-scheduled.sh
 */
const PROJECT = 'demo-nhacviec';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const PS = `http://127.0.0.1:8085/v1/projects/${PROJECT}`;
const H = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const VN = 7 * 3600000;
const p2 = (n) => String(n).padStart(2, '0');
const vnDate = (ms) => {
  const d = new Date(ms + VN);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
};
const vnHM = (ms) => {
  const d = new Date(ms + VN);
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
};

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
async function put(path, obj) {
  const r = await fetch(`${FS}/${path}`, { method: 'PATCH', headers: H, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, val(v)])) }) });
  if (!r.ok) throw new Error(`put ${path}: ${await r.text()}`);
}
async function get(path) {
  const r = await fetch(`${FS}/${path}`, { headers: H });
  if (!r.ok) return null;
  const j = await r.json();
  return Object.fromEntries(Object.entries(j.fields || {}).map(([k, v]) => [k, unval(v)]));
}
async function notesOf(uid) {
  const r = await fetch(`${FS}:runQuery`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'notifications' }], where: { fieldFilter: { field: { fieldPath: 'uid' }, op: 'EQUAL', value: { stringValue: uid } } } } }),
  });
  return (await r.json()).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), ...Object.fromEntries(Object.entries(x.document.fields).map(([k, v]) => [k, unval(v)])) }));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, extra = '') => {
  results.push(ok);
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};

// Gọi trực tiếp hàm đã biên dịch (functions/lib) — đúng mã đang chạy trên Firebase.
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: PROJECT, storageBucket: `${PROJECT}.appspot.com` });
process.env.GCLOUD_PROJECT = PROJECT;
const fns = require('../../functions/lib/index.js');
async function trigger(fn) {
  await fns[fn].run({ scheduleTime: new Date().toISOString(), jobName: fn });
}

(async () => {
  const now = Date.now();
  const today = vnDate(now);
  const hm = vnHM(now);
  console.log(`Giờ Việt Nam hiện tại: ${today} ${hm}`);

  // ----- Dữ liệu mẫu -----
  await put('stores/930', {
    code: '930', name: 'Siêu thị 930', chain: 'DMX', deadline: hm, reminderTimes: [hm], digestTime: hm,
    quietStart: '23:59', quietEnd: '00:00', retentionDays: 15, escalateMinutes: 30, radius: 200, minPhotos: 2, location: null,
    departments: ['Kho'], brands: [], createdAt: now,
  });
  await put('users/m930', { uid: 'm930', email: 'm930@test.vn', fullName: 'Quản Lý Ba', role: 'manager', status: 'active', storeCode: '930', createdAt: now - 864e5 * 10 });
  await put('users/s930', { uid: 's930', email: 's930@test.vn', fullName: 'Nhân Viên Ba', role: 'staff', status: 'active', storeCode: '930', department: 'Kho', createdAt: now - 864e5 * 10, approvedAt: now - 864e5 * 10 });
  await put('areas/ar930', { storeCode: '930', name: 'Kho', ownerUid: 's930', ownerSince: vnDate(now - 864e5 * 5), active: true, criteria: ['Gọn gàng'], order: 0, createdAt: now - 864e5 * 5, createdDate: vnDate(now - 864e5 * 5) });
  const base = { storeCode: '930', shared: false, scope: 'personal', assigneeUid: 's930', priority: 'normal', status: 'open', completionMode: 'any', checklist: [], activity: [], createdBy: 'm930', createdAt: now - 3600000, reminded: {} };
  await put('tasks/soon', { ...base, title: 'Việc sắp đến hạn', dueAt: now + 20 * 60000, remindBefore: 30 });
  await put('tasks/due', { ...base, title: 'Việc vừa đến hạn', dueAt: now - 10 * 60000, remindBefore: null });
  await put('tasks/late', { ...base, title: 'Việc quá hạn lâu', dueAt: now - 45 * 60000, remindBefore: null });
  await put('tasks/later', { ...base, title: 'Việc còn xa', dueAt: now + 5 * 3600000, remindBefore: 30 });
  // Nhắc việc tự đặt qua trợ lý LINE: báo đúng giờ cho chính người đó, không báo quản lý khi quá hạn
  await put('tasks/selfDue', { ...base, createdBy: 's930', selfReminder: true, source: 'line', title: 'Gọi khách Lan', dueAt: now - 2 * 60000, remindBefore: null });
  await put('tasks/selfLate', { ...base, createdBy: 's930', selfReminder: true, source: 'line', title: 'Tự nhắc đã quá lâu', dueAt: now - 50 * 60000, remindBefore: null });
  // Việc giao nhóm (Quản lý / Nhân viên AIO / PG): nhóm có người thì nhắc người trong nhóm; nhóm chưa có ai thì nhắc cả kho
  await put('tasks/roleStaff', { ...base, shared: true, scope: 'role', role: 'staff', label: 'Kho', assigneeUid: null, title: 'Việc nhóm Nhân viên AIO', dueAt: now + 20 * 60000, remindBefore: 30 });
  // Việc hẹn giờ: một việc tới giờ hiện (phải báo), một việc còn hẹn (chưa báo, chưa nhắc)
  await put('tasks/schedDue', { ...base, title: 'Việc hẹn đã tới giờ', showAt: now - 60000, dueAt: now + 6 * 3600000, remindBefore: 30, createdByName: 'Quản Lý Ba' });
  await put('tasks/schedLater', { ...base, title: 'Việc hẹn ngày sau', showAt: now + 864e5, dueAt: now + 20 * 60000, remindBefore: 30, createdByName: 'Quản Lý Ba' });
  await put('tasks/roleMulti', { ...base, shared: true, scope: 'role', role: 'staff', roles: ['staff', 'manager'], assigneeUid: null, title: 'Việc 2 nhóm AIO và Quản lý', dueAt: now + 20 * 60000, remindBefore: 30 });
  await put('tasks/roleEmpty', { ...base, shared: true, scope: 'role', role: 'pg', assigneeUid: null, title: 'Việc nhóm PG chưa có người', dueAt: now + 20 * 60000, remindBefore: 30 });
  // Việc cũ giao theo bộ phận: bộ phận nay chỉ là nhãn, cả kho được nhắc
  await put('tasks/deptKho', { ...base, shared: true, scope: 'department', department: 'Kho', assigneeUid: null, title: 'Việc bộ phận Kho cũ', dueAt: now + 20 * 60000, remindBefore: 30 });
  // Báo cáo 8NTTT hôm nay bị chấm Không đạt, chưa chụp lại
  await put('areas/ar930b', { storeCode: '930', name: 'Quầy', ownerUid: 's930', ownerSince: vnDate(now - 864e5 * 5), active: true, criteria: ['Sạch'], order: 1, createdAt: now - 864e5 * 5, createdDate: vnDate(now - 864e5 * 5) });
  await put(`reports/930_${today}_ar930b`, { storeCode: '930', date: today, areaId: 'ar930b', areaName: 'Quầy', uid: 's930', userName: 'Nhân Viên Ba', photos: [], checks: [true], submittedAt: now - 3600000, attempt: 1, review: { result: 'fail', failed: [0], note: 'Còn bụi', by: 'm930', byName: 'Quản Lý Ba', at: now - 1800000 } });
  await put('tasks/urg', { ...base, title: 'Khẩn chưa xem', priority: 'urgent', dueAt: null, createdAt: now - 6 * 60000 });
  await put('tasks/urgSeen', { ...base, title: 'Khẩn đã xem', priority: 'urgent', dueAt: null, createdAt: now - 6 * 60000, seenBy: { s930: now - 60000 } });
  await put('tasks/high', { ...base, title: 'Cao chưa xem', priority: 'high', dueAt: null, createdAt: now - 20 * 60000 });
  await put('tasks/highNew', { ...base, title: 'Cao mới giao', priority: 'high', dueAt: null, createdAt: now - 2 * 60000 });
  await put('rollcalls/rcSoon', { storeCode: '930', title: 'Điểm danh sắp hạn', body: '', media: [], items: [{ id: 'i1', text: 'A' }], audience: { type: 'all' }, dueAt: now + 20 * 60000, remindBefore: 30, progress: {}, createdBy: 'm930', createdAt: now - 3600000, reminded: {} });
  await put('rollcalls/rcLate', { storeCode: '930', title: 'Điểm danh quá hạn', body: '', media: [], items: [{ id: 'i1', text: 'A' }], audience: { type: 'all' }, dueAt: now - 10 * 60000, remindBefore: 30, progress: { m930: { items: { i1: now }, doneAt: now, name: 'QL' } }, doneBy: { s930c: now - 20 * 60000 }, createdBy: 'm930', createdAt: now - 3600000, reminded: { before: true } });
  // Điểm danh: một người nghỉ phép đúng ngày hạn chót, một người đã xong (kiểu mới, máy chủ ghi doneBy)
  await put('users/s930b', { uid: 's930b', email: 's930b@test.vn', fullName: 'Nghỉ Phép Ba', role: 'staff', status: 'active', storeCode: '930', department: 'Kho', createdAt: now - 864e5 * 10, approvedAt: now - 864e5 * 10 });
  await put('users/s930c', { uid: 's930c', email: 's930c@test.vn', fullName: 'Đã Xong Ba', role: 'staff', status: 'active', storeCode: '930', department: 'Kho', createdAt: now - 864e5 * 10, approvedAt: now - 864e5 * 10 });
  await put('leaves/lv930b', { storeCode: '930', uid: 's930b', date: vnDate(now - 10 * 60000), status: 'approved', reason: 'Nghỉ' });
  // Điểm danh có người phụ trách (s930c) và nhắc lại mỗi 30 phút
  const rcBase = { storeCode: '930', body: '', media: [], items: [{ id: 'i1', text: 'A' }], remindBefore: null, createdAt: now - 3600000, reminded: {} };
  // Hạn 20 phút nữa: cùng ngày với ngày nghỉ của s930b (tránh lệch ngày khi chạy gần nửa đêm)
  await put('rollcalls/rcRepeat', { ...rcBase, title: 'Điểm danh nhắc lại', audience: { type: 'all' }, dueAt: now + 20 * 60000, owners: ['s930c'], repeatMinutes: 30, repeatNextAt: now - 1000, doneBy: { s930c: now - 60000 }, createdBy: 'm930' });
  await put('rollcalls/rcRepeatClosed', { ...rcBase, title: 'Điểm danh đã đóng', audience: { type: 'all' }, dueAt: now + 3 * 3600000, repeatMinutes: 30, repeatNextAt: now - 1000, closed: true, createdBy: 'm930' });
  await put('rollcalls/rcRepeatOld', { ...rcBase, title: 'Điểm danh quá hạn lâu', audience: { type: 'all' }, dueAt: now - 13 * 3600000, repeatMinutes: 60, repeatNextAt: now - 1000, createdBy: 'm930', reminded: { before: true, due: true } });
  await put('rollcalls/rcOwned', { ...rcBase, title: 'Điểm danh có phụ trách', audience: { type: 'role', value: 'staff' }, dueAt: now - 10 * 60000, owners: ['s930c'], doneBy: { s930c: now - 60000 }, createdBy: 's930', reminded: {} });
  await put('taskTemplates/tplA', {
    storeCode: '930', title: 'Kiểm quỹ đầu ca', scope: 'department', department: 'Kho', priority: 'normal', checklist: ['Đếm tiền'],
    requirePhoto: false, requireApproval: false, completionMode: 'any', remindBefore: 15, recurrence: { type: 'daily', time: '08:30' }, active: true, lastGenerated: null, createdBy: 'm930', createdAt: now,
  });
  const oldDate = vnDate(now - 50 * 864e5);
  const d16 = vnDate(now - 16 * 864e5);
  const d14 = vnDate(now - 14 * 864e5);
  for (const d of [d16, d14])
    await put(`reports/930_${d}_ar930`, { storeCode: '930', date: d, areaId: 'ar930', areaName: 'Kho', uid: 's930', userName: 'Nhân Viên Ba', photos: [{ url: 'x', thumbUrl: 'y', path: `reports/930/${d}/ar930/s930/1.jpg`, thumbPath: `reports/930/${d}/ar930/s930/1_t.jpg`, capturedAt: Date.parse(`${d}T09:00:00+07:00`) }], submittedAt: Date.parse(`${d}T09:00:00+07:00`), attempt: 1 });
  // Việc có ảnh xác nhận tạo 50 ngày trước (quá thời hạn lưu) và việc mới (giữ ảnh)
  const photoTask = (id, created, shot = created) =>
    put(`tasks/${id}`, { storeCode: '930', shared: false, scope: 'personal', assigneeUid: 's930', title: 'Ảnh xác nhận', status: 'done', createdBy: 'm930', createdAt: created, updatedAt: shot, completions: {}, seenBy: {}, checklist: [], activity: [], photos: [{ url: 'x', thumbUrl: 'y', path: `tasks/930/${id}/s930/1.jpg`, thumbPath: `tasks/930/${id}/s930/1_t.jpg`, capturedAt: shot }] });
  await photoTask('oldPhotoTask', now - 16 * 864e5); // vừa quá 15 ngày
  await photoTask('newPhotoTask', now - 13 * 864e5); // còn trong hạn
  await photoTask('lateShotTask', now - 20 * 864e5, now - 2 * 864e5); // việc tạo đã lâu, ảnh mới chụp
  await put(`reports/930_${oldDate}_ar930`, { storeCode: '930', date: oldDate, areaId: 'ar930', areaName: 'Kho', uid: 's930', userName: 'Nhân Viên Ba', photos: [{ url: 'x', thumbUrl: 'y', path: `reports/930/${oldDate}/ar930/s930/1.jpg`, thumbPath: `reports/930/${oldDate}/ar930/s930/1_t.jpg`, capturedAt: now - 50 * 864e5 }], submittedAt: now - 50 * 864e5, attempt: 1 });

  // In phiếu: lệnh in quá 10 phút (laptop tắt) và mã ghép nối hết hạn phải bị xoá hẳn
  await put('printJobs/oldJob', { storeCode: '930', printerId: 'pr930', kind: 'accountSlip', createdBy: 's930', createdByName: 'Ba', createdAt: now - 11 * 60000, status: 'queued', enc: { v: 1, ct: 'x' } });
  await put('printJobs/newJob', { storeCode: '930', printerId: 'pr930', kind: 'accountSlip', createdBy: 's930', createdByName: 'Ba', createdAt: now - 60000, status: 'queued', enc: { v: 1, ct: 'x' } });
  await put('printerPairings/OLDCODE2', { storeCode: '930', printerId: 'pr930', createdBy: 'm930', createdAt: now - 20 * 60000, expiresAt: now - 5 * 60000 });
  await put('printerPairings/NEWCODE2', { storeCode: '930', printerId: 'pr930', createdBy: 'm930', createdAt: now, expiresAt: now + 10 * 60000 });

  // TEST CTKM: bài quá hạn tự đóng, nhắc trước hạn 2 giờ, nộp hộ bài hết giờ
  const qzBase = { storeCode: '930', status: 'open', passPct: 80, attemptsAllowed: 2, timeLimitMin: 15, questionCount: 2, totalPoints: 2, createdBy: 'm930', createdByName: 'Quản Lý Ba', createdAt: now - 864e5, openAt: null, reminded: {} };
  await put('quizzes/qzDue', { ...qzBase, title: 'Bài test quá hạn', assignees: ['s930'], dueAt: now - 60000, publishedAt: now - 864e5 });
  await put('quizzes/qzSoon', { ...qzBase, title: 'Bài test sắp hạn', assignees: ['s930', 's930c'], dueAt: now + 3600000, publishedAt: now - 3 * 3600000 });
  await put('quizResults/qzSoon_s930c', { quizId: 'qzSoon', storeCode: '930', uid: 's930c', attempts: 1, bestPct: 100 });
  await put('quizzes/qzFresh', { ...qzBase, title: 'Bài test vừa mở', assignees: ['s930'], dueAt: now + 3600000, publishedAt: now - 10 * 60000 });
  await put('quizzes/qzExp', { ...qzBase, title: 'Bài test hết giờ', assignees: ['s930', 's930c'], dueAt: now + 864e5, publishedAt: now - 3600000, reminded: { before: true } });
  await put('quizKeys/qzExp', {
    id: 'qzExp',
    storeCode: '930',
    items: [
      { id: 'q1', type: 'single', text: 'Giá máy lạnh?', options: [{ id: 'a', text: '7.990.000' }, { id: 'b', text: '8.490.000' }], correct: ['b'] },
      { id: 'q2', type: 'blank', text: 'Tặng ___ và giảm ___', answers: [{ alts: ['ống đồng', 'bộ ống đồng'] }, { alts: ['500.000'] }] },
    ],
  });
  const qzQuestions = [
    { id: 'q2', type: 'blank', text: 'Tặng ___ và giảm ___', blanks: 2, points: 1 },
    { id: 'q1', type: 'single', text: 'Giá máy lạnh?', options: [{ id: 'b', text: '8.490.000' }, { id: 'a', text: '7.990.000' }], points: 1 },
  ];
  const qzAtt = { quizId: 'qzExp', storeCode: '930', n: 1, questions: qzQuestions, timeLimitMs: 15 * 60000, cursor: 1, flagged: [], submittedAt: null };
  await put('quizAttempts/qzExp_s930_1', { ...qzAtt, id: 'qzExp_s930_1', uid: 's930', startedAt: now - 20 * 60000, deadlineAt: now - 5 * 60000, answers: { q1: ['b'], q2: ['Bộ ống đồng', '500k'] }, leftApp: 2 });
  await put('quizResults/qzExp_s930', { quizId: 'qzExp', storeCode: '930', uid: 's930', attempts: 0, started: 1, active: 'qzExp_s930_1' });
  await put('quizAttempts/qzExp_s930c_1', { ...qzAtt, id: 'qzExp_s930c_1', uid: 's930c', startedAt: now - 5 * 60000, deadlineAt: now + 10 * 60000, answers: { q1: ['a'] }, leftApp: 0 });
  await put('quizzes/qzSched', { ...qzBase, title: 'Bài test hẹn giờ', assignees: ['s930'], dueAt: now + 864e5, publishedAt: now - 3600000, openAt: now - 60000 });
  await put('quizzes/qzSchedLater', { ...qzBase, title: 'Bài test hẹn mai', assignees: ['s930'], dueAt: now + 2 * 3600000, publishedAt: now - 3600000, openAt: now + 864e5 });

  // HẸN GIỜ GỬI: điểm danh, đợt kiểm kê, bài thư viện, bài test — tới giờ mới báo, còn hẹn thì im lặng
  await put('rollcalls/rcSched', { ...rcBase, title: 'Điểm danh hẹn giờ', audience: { type: 'people', uids: ['s930'] }, dueAt: now + 3 * 3600000, owners: ['s930c'], showAt: now - 60000, createdBy: 'm930', createdByName: 'Quản Lý Ba' });
  await put('rollcalls/rcSchedLater', { ...rcBase, title: 'Điểm danh hẹn mai', audience: { type: 'people', uids: ['s930'] }, dueAt: now + 20 * 60000, remindBefore: 30, repeatMinutes: 30, repeatNextAt: now - 1000, showAt: now + 864e5, createdBy: 'm930' });
  const invBase = { storeCode: '930', status: 'open', startAt: now + 3600000, dueAt: now + 864e5, areas: [{ id: 'g1', name: 'Tivi', ownerUids: ['s930'] }], createdBy: 'm930', createdByName: 'Quản Lý Ba', createdAt: now - 3600000 };
  await put('inventorySessions/invSched', { ...invBase, title: 'Kiểm kê hẹn giờ', showAt: now - 60000 });
  await put('inventorySessions/invSchedLater', { ...invBase, title: 'Kiểm kê hẹn mai', showAt: now + 864e5 });
  const postBase = { storeCode: '930', body: 'Nội dung', category: 'notice', requireAck: true, audience: { type: 'role', value: 'staff' }, createdBy: 'm930', createdByName: 'Quản Lý Ba', createdAt: now - 3600000 };
  await put('posts/postSched', { ...postBase, title: 'Bài hẹn giờ', showAt: now - 60000 });
  await put('posts/postSchedLater', { ...postBase, title: 'Bài hẹn mai', showAt: now + 864e5 });

  console.log('\n■ Hàm every5Minutes (chạy mỗi 5 phút)');
  await trigger('every5Minutes');
  await sleep(300);
  const s = await notesOf('s930');
  const m = await notesOf('m930');
  check('Nhắc trước hạn (30 phút) cho người được giao', s.some((n) => n.title === 'Sắp đến hạn' && n.body.includes('Việc sắp đến hạn')));
  check('Nhắc "Đã đến hạn"', s.some((n) => n.title === 'Đã đến hạn' && n.body.includes('Việc vừa đến hạn')));
  check('Báo Quản lý khi quá hạn 30 phút', m.some((n) => n.title === 'Việc quá hạn' && n.body.includes('Việc quá hạn lâu')));
  check('Chưa nhắc việc còn xa hạn', !s.some((n) => n.body.includes('Việc còn xa')));
  check('Nhắc tự đặt qua LINE: báo "⏰ Nhắc việc" đúng giờ', s.some((n) => n.title === '⏰ Nhắc việc' && n.body === 'Gọi khách Lan'));
  check('Nhắc tự đặt qua LINE: không báo quản lý khi quá hạn', !m.some((n) => /Gọi khách Lan|Tự nhắc đã quá lâu/.test(n.body)));
  check('Việc giao nhóm Nhân viên AIO: nhắc nhân viên trong nhóm', s.some((n) => n.title === 'Sắp đến hạn' && n.body.includes('Việc nhóm Nhân viên AIO')));
  check('Việc giao nhóm Nhân viên AIO: không nhắc người ngoài nhóm (quản lý)', !m.some((n) => n.body.includes('Việc nhóm Nhân viên AIO')));
  check('Việc hẹn giờ tới lúc hiện: báo "Việc mới" cho người nhận', s.some((n) => n.title === 'Việc mới · Việc hẹn đã tới giờ'));
  check('Việc hẹn giờ đã báo thì bỏ mốc hẹn (hiện bình thường)', (await get('tasks/schedDue'))?.showAt === null);
  check('Việc còn hẹn: chưa báo, chưa nhắc trước hạn', !s.some((n) => n.body.includes('Việc hẹn ngày sau') || n.title.includes('Việc hẹn ngày sau')) && !!(await get('tasks/schedLater'))?.showAt);
  check('Việc giao 2 nhóm: nhắc cả Nhân viên AIO và Quản lý', s.some((n) => n.body.includes('Việc 2 nhóm AIO')) && m.some((n) => n.body.includes('Việc 2 nhóm AIO')));
  check('Nhóm chưa có ai: nhắc cả kho (việc không bị bỏ sót)', s.some((n) => n.body.includes('Việc nhóm PG chưa có người')) && m.some((n) => n.body.includes('Việc nhóm PG chưa có người')));
  check('Việc cũ giao theo bộ phận (nay là nhãn): nhắc cả kho', s.some((n) => n.body.includes('Việc bộ phận Kho cũ')) && m.some((n) => n.body.includes('Việc bộ phận Kho cũ')));
  check('8NTTT bị chấm Không đạt: nhắc người chụp chụp lại', s.some((n) => n.title === 'Báo cáo 8NTTT chưa đạt' && n.body.includes('Quầy')));
  check('8NTTT không đạt chưa chụp lại: báo Quản lý lúc hạn chót', m.some((n) => /không đạt chưa chụp lại/.test(n.title) && n.body.includes('Nhân Viên Ba')));
  check('Nhắc nhân viên chưa báo cáo 8NTTT', s.some((n) => n.title === 'Nhắc báo cáo 8NTTT'));
  check('Báo Quản lý danh sách quá giờ chưa báo cáo', m.some((n) => /quá giờ chưa báo cáo/.test(n.title) && n.body.includes('Nhân Viên Ba')));
  check('Tóm tắt đầu ngày cho nhân viên', s.some((n) => n.title === 'Hôm nay của bạn'));
  const soon = await get('tasks/soon');
  check('Đánh dấu đã nhắc để không nhắc lặp', soon?.reminded?.before === true);
  check('Xoá lệnh in quá 10 phút chưa in', !(await get('printJobs/oldJob')));
  check('Giữ lệnh in vừa gửi', !!(await get('printJobs/newJob')));
  check('Xoá mã ghép nối hết hạn, giữ mã còn hạn', !(await get('printerPairings/OLDCODE2')) && !!(await get('printerPairings/NEWCODE2')));

  check('Nhắc lại việc Khẩn chưa xem', s.some((n) => n.title === 'Việc khẩn chưa xem' && n.body.includes('Khẩn chưa xem') && n.level === 'urgent'));
  check('Không nhắc lại việc Khẩn đã xem', !s.some((n) => n.body.includes('Khẩn đã xem')));
  check('Nhắc lại việc Ưu tiên cao chưa xem sau 15 phút', s.some((n) => n.title === 'Việc quan trọng chưa xem' && n.body.includes('Cao chưa xem') && n.level === 'high'));
  check('Chưa nhắc lại việc Ưu tiên cao mới giao 2 phút', !s.some((n) => n.body.includes('Cao mới giao')));
  check('Nhắc hạn mang đúng mức độ (Đã đến hạn → Ưu tiên cao)', s.some((n) => n.title === 'Đã đến hạn' && n.level === 'high'));
  check('Nhắc điểm danh sắp hết hạn', s.some((n) => n.title === 'Sắp hết hạn điểm danh' && n.body.includes('Điểm danh sắp hạn')));
  check('Báo nhân viên điểm danh đã quá hạn (Khẩn)', s.some((n) => n.title === 'Đã hết hạn điểm danh' && n.level === 'urgent'));
  check('Báo quản lý danh sách chưa điểm danh', m.some((n) => /chưa điểm danh/.test(n.title) && n.body.includes('Nhân Viên Ba')));
  check('Không nhắc người đã điểm danh xong', !m.some((n) => n.title === 'Đã hết hạn điểm danh'));
  check('Điểm danh: không nhắc người nghỉ phép ngày hạn chót', !(await notesOf('s930b')).some((n) => /điểm danh/i.test(n.title)));
  check('Điểm danh: không nhắc người đã xong (máy chủ ghi doneBy)', !(await notesOf('s930c')).some((n) => n.link === 'rollcall:rcLate'));
  check('Điểm danh: vẫn nhắc người đó ở điểm danh khác chưa xong', (await notesOf('s930c')).some((n) => n.link === 'rollcall:rcSoon'));
  check('Báo quản lý chỉ người chưa xong thật', m.some((n) => /chưa điểm danh/.test(n.title) && !n.body.includes('Nghỉ Phép Ba') && !n.body.includes('Đã Xong Ba')));
  check('Quản lý cũng điểm danh: được nhắc khi chưa xong', m.some((n) => n.title === 'Sắp hết hạn điểm danh' && n.body.includes('Điểm danh sắp hạn')));
  const sc = await notesOf('s930c');
  check('Báo cáo hết hạn gửi người phụ trách', sc.some((n) => n.link === 'rollcall:rcOwned' && /chưa điểm danh/.test(n.title) && n.body.includes('Nhân Viên Ba')));
  check('Có người phụ trách: không báo cáo dồn cho mọi quản lý', !m.some((n) => n.link === 'rollcall:rcOwned' && /chưa điểm danh/.test(n.title)));
  check('Nhắc lại định kỳ người chưa xong (ghi lần nhắc)', s.some((n) => n.link === 'rollcall:rcRepeat' && n.title === 'Nhắc điểm danh' && n.body.includes('nhắc lần 1')));
  check('Nhắc lại cả quản lý chưa xong', m.some((n) => n.link === 'rollcall:rcRepeat' && n.title === 'Nhắc điểm danh'));
  check('Không nhắc lại người đã xong', !sc.some((n) => n.link === 'rollcall:rcRepeat'));
  const rep = await get('rollcalls/rcRepeat');
  check('Dời lần nhắc kế tiếp sau 30 phút', rep?.reminded?.repeats === 1 && rep?.repeatNextAt > now + 25 * 60000);
  check('Điểm danh đã đóng: dừng nhắc lại', (await get('rollcalls/rcRepeatClosed'))?.repeatNextAt == null && !s.some((n) => n.link === 'rollcall:rcRepeatClosed'));
  check('Quá hạn 12 giờ: dừng nhắc lại', (await get('rollcalls/rcRepeatOld'))?.repeatNextAt == null && !s.some((n) => n.link === 'rollcall:rcRepeatOld'));

  // TEST CTKM
  const qzDue = await get('quizzes/qzDue');
  check('Test CTKM: đến hạn chót thì tự kết thúc bài test', qzDue?.status === 'closed' && qzDue?.closedBy === 'system');
  check('Test CTKM: nhắc người chưa làm trước hạn 2 giờ', s.some((n) => n.title === 'Sắp hết hạn bài test: Bài test sắp hạn' && n.link === 'quiz:qzSoon' && n.level === 'high'));
  check('Test CTKM: không nhắc người đã làm bài', !(await notesOf('s930c')).some((n) => n.link === 'quiz:qzSoon'));
  check('Test CTKM: đánh dấu đã nhắc trước hạn', (await get('quizzes/qzSoon'))?.reminded?.before === true);
  check('Test CTKM: bài vừa mở (dưới 30 phút) chưa nhắc', !s.some((n) => n.link === 'quiz:qzFresh'));
  const qzA = await get('quizAttempts/qzExp_s930_1');
  check('Test CTKM: hết giờ mà đã thoát app → máy chủ nộp hộ phần đã lưu', !!qzA?.submittedAt && qzA.auto === true && qzA.score === 2 && qzA.pct === 100, JSON.stringify({ submittedAt: qzA?.submittedAt, auto: qzA?.auto, score: qzA?.score, pct: qzA?.pct }));
  check('Test CTKM: chấm điền chỗ trống không phân biệt hoa thường, "500k" = "500.000"', qzA?.perQuestion?.q2?.ok === true && qzA?.perQuestion?.q2?.got === 1);
  const qzR = await get('quizResults/qzExp_s930');
  check('Test CTKM: ghi kết quả cao nhất, số lượt, số lần rời app', qzR?.attempts === 1 && qzR?.bestPct === 100 && qzR?.active === null && qzR?.leftApp === 2 && qzR?.bestAttempt === 'qzExp_s930_1', JSON.stringify(qzR));
  check('Test CTKM: bài còn giờ làm thì chưa nộp hộ', (await get('quizAttempts/qzExp_s930c_1'))?.submittedAt === null);
  // Hẹn giờ gửi
  check('Hẹn giờ: điểm danh tới giờ gửi → báo người điểm danh', s.some((n) => n.title === 'Điểm danh mới · Điểm danh hẹn giờ' && n.link === 'rollcall:rcSched'));
  check('Hẹn giờ: điểm danh tới giờ gửi → báo người phụ trách', (await notesOf('s930c')).some((n) => n.title === 'Bạn phụ trách điểm danh · Điểm danh hẹn giờ'));
  check('Hẹn giờ: không báo người tạo điểm danh', !m.some((n) => n.link === 'rollcall:rcSched'));
  check('Hẹn giờ: điểm danh đã báo thì bỏ mốc hẹn', (await get('rollcalls/rcSched'))?.showAt === null);
  const rcLater = await get('rollcalls/rcSchedLater');
  check('Hẹn giờ: điểm danh còn hẹn → chưa báo, chưa nhắc hạn, chưa nhắc lại', !s.some((n) => n.link === 'rollcall:rcSchedLater') && rcLater?.showAt > now && rcLater?.repeatNextAt > rcLater?.showAt);
  check('Hẹn giờ: đợt kiểm kê tới giờ → báo người kiểm kê', s.some((n) => n.title === 'Đợt kiểm kê mới · Kiểm kê hẹn giờ' && n.link === 'inventory-session:invSched'));
  check('Hẹn giờ: đợt kiểm kê đã báo bỏ mốc hẹn, đợt còn hẹn chưa báo', (await get('inventorySessions/invSched'))?.showAt === null && !s.some((n) => n.link === 'inventory-session:invSchedLater') && (await get('inventorySessions/invSchedLater'))?.showAt > now);
  check('Hẹn giờ: bài thư viện tới giờ đăng → báo người đọc', s.some((n) => n.title === 'Bài mới cần xác nhận' && n.link === 'post:postSched' && n.level === 'high'));
  check('Hẹn giờ: bài thư viện không báo nhóm khác (Quản lý)', !m.some((n) => n.link === 'post:postSched'));
  check('Hẹn giờ: bài đã đăng bỏ mốc hẹn, bài còn hẹn chưa báo', (await get('posts/postSched'))?.showAt === null && !s.some((n) => n.link === 'post:postSchedLater') && (await get('posts/postSchedLater'))?.showAt > now);
  const qzOpen = s.find((n) => n.link === 'quiz:qzSched');
  check('Hẹn giờ: bài test tới giờ gửi → báo "Bài test mới"', qzOpen?.title === 'Bài test mới: Bài test hẹn giờ' && /2 câu · 15 phút · hạn \d\d:\d\d \d\d\/\d\d/.test(qzOpen?.body || ''), qzOpen?.body);
  check('Hẹn giờ: bài test còn hẹn → chưa báo, chưa nhắc hạn', !s.some((n) => n.link === 'quiz:qzSchedLater'));
  const before = s.length;
  await trigger('every5Minutes');
  await sleep(300);
  const s2 = await notesOf('s930');
  // Mỗi việc chỉ nhắc "Sắp đến hạn" một lần dù hàm chạy nhiều lần
  const soonCount = (list) => {
    const by = {};
    for (const n of list.filter((x) => x.title === 'Sắp đến hạn')) by[n.link] = (by[n.link] || 0) + 1;
    return by;
  };
  const dup = Object.entries(soonCount(s2)).filter(([, k]) => k > 1);
  const added = s2.filter((n) => !s.some((x) => x.id === n.id)).map((n) => n.title);
  check('Chạy lần 2 không nhắc trùng việc', !dup.length && Object.keys(soonCount(s2)).length === 5, `số thông báo ${before} → ${s2.length}; thêm: ${added.join(', ') || 'không'}`);
  check('Không nhắc lại việc Khẩn dồn dập (cách 5 phút)', s2.filter((n) => n.title === 'Việc khẩn chưa xem').length === 1);
  check('Không nhắc lại điểm danh trước chu kỳ 30 phút', s2.filter((n) => n.link === 'rollcall:rcRepeat').length === 1);
  check('Hẹn giờ: chạy lần 2 không báo lại', ['rollcall:rcSched', 'inventory-session:invSched', 'post:postSched', 'quiz:qzSched'].every((l) => s2.filter((n) => n.link === l).length === 1));
  check('Test CTKM: chạy lần 2 không nhắc trùng, không chấm lại', s2.filter((n) => n.link === 'quiz:qzSoon').length === 1 && (await get('quizResults/qzExp_s930'))?.attempts === 1);

  console.log('\n■ Hàm daily (0h05 hằng ngày)');
  // Toạ độ người gửi: báo cáo cũ (đã dọn ảnh) và báo cáo gửi từ máy chưa cập nhật app còn vĩ độ, kinh độ
  const geoReport = (date, geo, extra = {}) =>
    put(`reports/930_${date}_geo`, { storeCode: '930', date, areaId: 'geo', areaName: 'Kho', uid: 's930', userName: 'Nhân Viên Ba', photos: [], submittedAt: Date.parse(`${date}T09:00:00+07:00`), attempt: 1, geo, ...extra });
  await geoReport(oldDate, { lat: 10.7769, lng: 106.7009, accuracy: 12, distance: 35 }, { photosPurged: true });
  await geoReport(d14, { lat: 10.78, lng: 106.7, accuracy: 9, distance: 20 });
  await geoReport(today, { accuracy: 8, distance: 15 });
  await trigger('daily');
  await sleep(300);
  const gen = await get(`tasks/tpl_tplA_${today}`);
  check('Tạo việc lặp lại hôm nay từ mẫu (mẫu cũ theo bộ phận → nhãn Kho)', !!gen && gen.title === 'Kiểm quỹ đầu ca' && gen.label === 'Kho' && !gen.department);
  const tpl = await get('taskTemplates/tplA');
  check('Ghi nhận mẫu đã tạo việc hôm nay', tpl?.lastGenerated === today);
  const s3 = await notesOf('s930');
  check('Báo nhân viên bộ phận về việc lặp lại', s3.some((n) => n.title === 'Việc hôm nay' && n.body.includes('Kiểm quỹ đầu ca')));
  const old = await get(`reports/930_${oldDate}_ar930`);
  check('Xoá ảnh báo cáo tồn lâu (50 ngày) khi rút thời hạn còn 15 ngày', old?.photosPurged === true);
  check('Xoá cuốn chiếu ảnh báo cáo vừa quá 15 ngày', (await get(`reports/930_${d16}_ar930`))?.photosPurged === true);
  check('Giữ ảnh báo cáo 14 ngày (còn trong hạn)', !(await get(`reports/930_${d14}_ar930`))?.photosPurged);
  check('Xoá ảnh xác nhận công việc vừa quá 15 ngày', (await get('tasks/oldPhotoTask'))?.photosPurged === true);
  check('Giữ ảnh xác nhận công việc còn trong hạn', !(await get('tasks/newPhotoTask'))?.photosPurged);
  check('Việc tạo đã lâu nhưng ảnh mới chụp: vẫn giữ ảnh', !(await get('tasks/lateShotTask'))?.photosPurged);
  // Thống kê 8NTTT cả tháng cho mục xem theo năm
  const oldYm = oldDate.slice(0, 7);
  const meta = await get('reportMonths/930_meta');
  check('Tổng hợp thống kê tháng: ghi nhận tháng đầu tiên có báo cáo', meta?.first === oldYm && meta?.storeCode === '930', JSON.stringify(meta));
  const mOld = await get(`reportMonths/930_${oldYm}`);
  const sOld = mOld?.people?.s930;
  check('Tổng hợp tháng đã qua theo từng người, tháng cũ được chốt', !!sOld && sOld.required >= 1 && sOld.ontime + sOld.late >= 1 && mOld.final === true && mOld.storeCode === '930', JSON.stringify(mOld?.people));
  check('Không tổng hợp tháng đang chạy (app tự tính trực tiếp)', !(await get(`reportMonths/930_${today.slice(0, 7)}`)));

  const geoOf = async (date) => (await get(`reports/930_${date}_geo`))?.geo;
  const coordsGone = (g, accuracy, distance) => !!g && g.accuracy === accuracy && g.distance === distance && !('lat' in g) && !('lng' in g);
  check('Xoá toạ độ người gửi ở báo cáo cũ, giữ khoảng cách và sai số', coordsGone(await geoOf(oldDate), 12, 35), JSON.stringify(await geoOf(oldDate)));
  check('Báo cáo gửi từ máy chưa cập nhật app: cũng xoá toạ độ', coordsGone(await geoOf(d14), 9, 20), JSON.stringify(await geoOf(d14)));
  check('Báo cáo không có toạ độ: giữ nguyên', coordsGone(await geoOf(today), 8, 15));

  // Dọn ảnh: ngày thường chỉ đọc vài ngày vừa quá hạn; quét lùi 60 ngày vào Chủ nhật hoặc khi kho vừa rút thời hạn lưu
  check('Ghi lại thời hạn lưu đã dùng của từng kho', (await get('serverState/purge'))?.retention?.['930'] === 15);
  const photoReport = (date, area) =>
    put(`reports/930_${date}_${area}`, { storeCode: '930', date, areaId: area, areaName: 'Kho', uid: 's930', userName: 'Nhân Viên Ba', photos: [{ url: 'x', thumbUrl: 'y', path: `reports/930/${date}/${area}/s930/1.jpg`, thumbPath: `reports/930/${date}/${area}/s930/1_t.jpg`, capturedAt: Date.parse(`${date}T09:00:00+07:00`) }], submittedAt: Date.parse(`${date}T09:00:00+07:00`), attempt: 1 });
  const d40 = vnDate(now - 40 * 864e5);
  await photoReport(d40, 'ar930');
  await put('serverState/purge', { retention: { 930: 30 } }); // lần chạy trước kho còn giữ ảnh 30 ngày
  await trigger('daily');
  await sleep(300);
  check('Kho rút thời hạn lưu 30 → 15 ngày: lần chạy sau xoá ngay ảnh 40 ngày, không chờ Chủ nhật', (await get(`reports/930_${d40}_ar930`))?.photosPurged === true);
  const d45 = vnDate(now - 45 * 864e5);
  await photoReport(d45, 'ar930');
  await trigger('daily');
  await sleep(300);
  const sunday = new Date(Date.parse(`${today}T12:00:00+07:00`)).getUTCDay() === 0;
  const purged45 = (await get(`reports/930_${d45}_ar930`))?.photosPurged === true;
  if (sunday) check('Chủ nhật: quét lùi 60 ngày, dọn ảnh còn sót', purged45);
  else check('Ngày thường, thời hạn không đổi: không đọc lại báo cáo cũ (để Chủ nhật quét)', !purged45);

  const pass = results.filter(Boolean).length;
  console.log(`\n==== KẾT QUẢ HÀM THEO GIỜ: ${pass}/${results.length} đạt ====`);
  process.exit(pass === results.length ? 0 : 1);
})().catch((e) => {
  console.error('LỖI:', e.message);
  process.exit(2);
});
