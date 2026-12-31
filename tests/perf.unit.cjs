// Kiểm thử cách tính Thống kê nhân viên (không cần Emulator): node tests/perf.unit.cjs
process.env.TZ = 'Asia/Ho_Chi_Minh';
const { buildSync } = require('esbuild');
const { isDeepStrictEqual } = require('util');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, 'perf.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent', define: { 'import.meta.env': '{}' } });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { collect, columnsOf, perfRows, groupRows, sortRows, sumNums, cellText, cellTone, FEATURES, FEATURE_NOTE, periodOf, shiftPeriod, periodTitle, periodName, fixRange, rangeName, missRateOf, perfItems, perfText } = m.exports;

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  if (isDeepStrictEqual(got, want)) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, '—', JSON.stringify(got), '≠', JSON.stringify(want)); }
};

const D = '2026-12-09'; // Thứ Tư
const at = (date, hm) => Date.parse(`${date}T${hm}:00+07:00`);
const NOW = at(D, '16:00');
const LONG_AGO = at('2026-01-05', '08:00');
const u = (uid, fullName, role = 'staff', o = {}) => ({ uid, fullName, role, status: 'active', storeCode: '910', createdAt: LONG_AGO, approvedAt: LONG_AGO, ...o });
const people = [u('ql', 'Quản Lý', 'manager'), u('an', 'An'), u('binh', 'Bình'), u('pg', 'Pha', 'pg', { brand: 'Samsung' })];
const base = () => ({
  now: NOW, store: { code: '910', name: 'ĐMX', chain: 'DMX', deadline: '21:00' }, areas: [], leaves: [], reports: [], tasks: [], rollcalls: [], sessions: [], invReports: [],
  quizzes: [], quizResults: [], posts: [], cash: [], sales: [], weeks: [], coupons: [], couponUid: () => undefined, usage: [],
  shifts: [{ key: 'S', name: 'Ca sáng', start: '07:30', end: '15:00' }, { key: 'D', name: 'Ca đêm', start: '22:00', end: '06:00' }, { key: 'OFF', name: 'Nghỉ (off)', off: true }],
});
const run = (feature, d, from = D, to = D) => Object.fromEntries(collect(feature, { ...base(), ...d }, people, from, to));
const task = (id, o) => ({ id, storeCode: '910', title: id, scope: 'personal', status: 'open', createdAt: at(D, '08:00'), updatedAt: at(D, '08:00'), dueAt: at(D, '12:00'), activity: [], ...o });

console.log('Kỳ thống kê');
eq('tuần từ Thứ Hai tới Chủ nhật', periodOf('week', D), { from: '2026-12-07', to: '2026-12-13' });
eq('tháng đủ ngày', periodOf('month', D), { from: '2026-12-01', to: '2026-12-31' });
eq('tháng trước của tháng 1 là tháng 12 năm trước', periodOf('month', shiftPeriod('month', '2027-01-31', -1)), { from: '2026-12-01', to: '2026-12-31' });
eq('tuần trước', periodOf('week', shiftPeriod('week', D, -1)), { from: '2026-11-30', to: '2026-12-06' });
eq('tiêu đề', [periodTitle('week', '2026-12-07', '2026-12-13', D), periodTitle('month', '2026-12-01', '2026-12-31', D)], ['Tuần này · 07/12 – 13/12', 'Tháng 12/2026']);
eq('tên kỳ trong ảnh', periodName('week', '2026-12-28', '2027-01-03'), 'Tuần 28/12 – 03/01/2027');

eq('khoảng ngày tự chọn: đúng thứ tự, không quá hôm nay', [fixRange({ from: '2026-12-20', to: '2026-12-05' }, 'to', D), fixRange({ from: '2026-12-08', to: '2026-12-05' }, 'from', D)], [{ from: '2026-12-05', to: '2026-12-05' }, { from: '2026-12-08', to: '2026-12-08' }]);
eq('khoảng ngày tự chọn: dài nhất 92 ngày', fixRange({ from: '2026-01-01', to: '2026-12-09' }, 'to', D), { from: '2026-09-09', to: '2026-12-09' });
eq('tên khoảng ngày', [rangeName({ from: '2026-12-01', to: '2026-12-09' }), rangeName({ from: '2025-12-30', to: '2026-01-02' })], ['01/12 – 09/12/2026', '30/12/2025 – 02/01/2026']);

console.log('Công việc');
eq('đích danh: đúng hạn, trễ, quá hạn, đang làm, bị trả lại', run('tasks', {
  tasks: [
    task('a', { assigneeUid: 'an', status: 'done', completedAt: at(D, '11:00') }),
    task('b', { assigneeUid: 'an', status: 'done', completedAt: at(D, '13:00'), activity: [{ type: 'returned', at: at(D, '12:30') }] }),
    task('c', { assigneeUid: 'an' }),
    task('d', { assigneeUid: 'an', dueAt: at(D, '20:00') }),
    task('e', { assigneeUid: 'an', showAt: at(D, '18:00') }),
  ],
}), { an: { ok: 1, late: 1, returned: 1, miss: 1, open: 1 } });
eq('giao chung: chỉ tính cho người làm xong, dù quản lý là người giao', run('tasks', {
  tasks: [task('a', { scope: 'store', shared: true, completedBy: 'binh', status: 'done', completedAt: at(D, '11:00') }), task('b', { scope: 'store', shared: true })],
}), { binh: { ok: 1 } });
eq('việc xong hôm nào tính vào hôm đó', run('tasks', { tasks: [task('a', { assigneeUid: 'an', status: 'done', completedAt: at('2026-12-10', '08:00') })] }), {});

console.log('Điểm danh, kiểm kê, test, thư viện');
{
  const rc = { id: 'r', storeCode: '910', title: 'x', audience: { type: 'all' }, items: [{ id: 'i1', label: '1' }], createdAt: at(D, '08:00'), dueAt: at(D, '12:00') };
  const r = run('rollcall', { rollcalls: [rc], leaves: [{ id: 'l', uid: 'binh', date: D, status: 'approved', storeCode: '910' }] });
  eq('điểm danh quá hạn chưa làm: không làm; người nghỉ được duyệt: Off', [r.an, r.binh], [{ miss: 1 }, { leave: 1 }]);
}
{
  const q = (id, o) => ({ id, storeCode: '910', title: id, status: 'open', assignees: ['an', 'binh'], dueAt: at(D, '12:00'), createdAt: at(D, '08:00'), publishedAt: at(D, '08:00'), passPct: 80, attemptsAllowed: 1, ...o });
  const r = run('quiz', { quizzes: [q('q1'), q('nhap', { status: 'draft' })], quizResults: [{ id: 'q1_an', quizId: 'q1', uid: 'an', bestPct: 100, attempts: 1, passed: true }] });
  eq('test: đạt 100% là Xuất sắc, người không làm bị tính không làm, đề nháp bỏ qua', r, { an: { ok: 1, done: 1, score: 100, top: 1 }, binh: { miss: 1 } });
  const fail1 = [{ id: 'q1_an', quizId: 'q1', uid: 'an', bestPct: 40, attempts: 1 }];
  eq('test: chưa đạt mà còn hạn, còn lượt thì chưa tính; hết lượt thì tính là chưa đạt', [2, 1].map((attemptsAllowed) => run('quiz', { quizzes: [q('q1', { attemptsAllowed, dueAt: at(D, '20:00') })], quizResults: fail1 }).an), [{ open: 1, done: 1, score: 40 }, { late: 1, done: 1, score: 40 }]);
}
{
  const b = (o) => ({ id: 'p', storeCode: '910', title: 'x', requireAck: true, version: 2, createdBy: 'ql', createdAt: at('2026-12-07', '08:00'), updatedAt: at('2026-12-07', '08:00'), audience: { type: 'all' }, acks: { an: { v: 2, at: 1 }, binh: { v: 1, at: 1 } }, ...o });
  const r = run('library', { posts: [b()] }, '2026-12-07', '2026-12-13');
  eq('thư viện: đọc bản cũ chưa tính là đã đọc, người đăng không tính', [r.an, r.binh, r.ql], [{ ok: 1 }, { miss: 1 }, undefined]);
  eq('thư viện: bài mới gửi dưới 24 giờ chưa tính là không đọc', run('library', { posts: [b({ createdAt: at(D, '09:00'), updatedAt: at(D, '09:00') })] }).binh, { open: 1 });
}
{
  const s = { id: 's', storeCode: '910', status: 'open', createdAt: at(D, '06:30'), dueAt: at(D, '12:00'), areas: [{ id: 'k1', name: 'Tivi', ownerUids: ['an', 'binh'] }] };
  const r = run('inventory', { sessions: [s], invReports: [{ id: 's_k1', sessionId: 's', areaId: 'k1', storeCode: '910', uid: 'an', completed: true, surplus: 2, shortage: 1, submittedAt: at(D, '11:00') }] });
  eq('kiểm kê: khu vực hai người phụ trách, số dư thiếu chỉ ghi cho người gửi', r, { an: { ok: 1, surplus: 2, shortage: 1 }, binh: { ok: 1 } });
}

console.log('Khai thác, kiểm quỹ, nghỉ phép, phân ca, dùng máy in');
eq('khai thác cộng nhiều ngày', run('sales', { sales: [{ id: '1', uid: 'an', date: D, orders: 2, rev100: 1000, slow100: 500, qty: 3, attach: { main: 2, accessory: 1 } }, { id: '2', uid: 'an', date: '2026-12-10', orders: 1, rev100: 200 }] }, '2026-12-07', '2026-12-13'), { an: { orders: 3, rev100: 1200, slow100: 500, qty: 3, main: 2, acc: 1, ins: 0 } });
eq('kiểm quỹ: khớp, thiếu, thừa, không nhập tiền Đang giữ', run('cash', { cash: [0, -5000, 2000, null].map((diff, i) => ({ id: `${i}`, date: D, createdBy: 'an', diff })) }), { an: { count: 4, checked: 3, match: 1, shortN: 1, short: 5000, overN: 1, over: 2000 } });
eq('phân ca: lịch nháp bỏ qua, ca qua đêm tính đúng giờ, ngày off không phải buổi làm', run('shift', {
  weeks: [{ id: 'w', status: 'published', plan: { an: { '2026-12-07': 'S', '2026-12-08': 'D', '2026-12-09': 'OFF' } } }, { id: 'n', status: 'draft', plan: { binh: { '2026-12-07': 'S' } } }],
}, '2026-12-07', '2026-12-13'), { an: { 's:S': 1, work: 2, minutes: 930, 's:D': 1, 's:OFF': 1 } });
{
  const x = { usage: [{ id: 'x', storeCode: '910', uid: 'an', date: D, print_contact: 2, print_installment: 1, check_qty: 40, check_sessions: 1 }, { id: 'y', storeCode: '910', uid: 'binh', date: D, qr_scan: 9 }] };
  eq('in phiếu, kiểm hàng, quét mã: mỗi mục một bảng, chỉ lấy số của mình', [run('print', x), run('check', x), run('qr', x)], [{ an: { print_contact: 2, print: 3, print_installment: 1 } }, { an: { check_qty: 40, check_sessions: 1 } }, { binh: { qr_scan: 9 } }]);
}

console.log('Bảng, sắp xếp');
{
  const d = { ...base(), tasks: [task('a', { assigneeUid: 'an', status: 'done', completedAt: at(D, '11:00') }), task('c', { assigneeUid: 'an' }), task('b', { assigneeUid: 'binh', status: 'done', completedAt: at(D, '13:00') })] };
  const rows = perfRows('tasks', d, people, D, D);
  const cols = columnsOf('tasks', d);
  const rate = cols[0];
  eq('Đúng hạn = lượt đúng hạn / lượt đã tới hạn; người không có việc hiện "–"', rows.map((r) => cellText(rate, rate.get(r.nums))), ['–', '50%', '0%', '–']);
  const g = groupRows(rows);
  eq('nhóm không ai có số liệu thì không hiện', g.map((x) => x.label), [g[0].label]);
  eq('tổng nhóm tính trên tổng số lượt', rate.get(sumNums(rows.map((r) => r.nums))), 33);
  eq('sắp xếp hai chiều, người không có số liệu luôn cuối', [sortRows(rows, cols, { key: 'rate', dir: -1 }).map((r) => r.id), sortRows(rows, cols, { key: 'rate', dir: 1 }).map((r) => r.id)], [['an', 'binh', 'pg', 'ql'], ['binh', 'an', 'pg', 'ql']]);
  eq('màu theo mức', [95, 75, 40, null].map((v) => cellTone(rate, v)), ['good', 'warn', 'bad', 'none']);
}
console.log('Tỉ lệ không làm, từng lượt, báo cáo chữ');
eq('tỉ lệ không làm = không làm / đã có kết quả, chưa tới hạn và nghỉ không tính', [missRateOf({ ok: 2, late: 1, miss: 1, open: 5, leave: 2 }), missRateOf({ open: 3 }), missRateOf({ ok: 1 })], [25, null, 0]);
{
  const rc = (id, o) => ({ id, storeCode: '910', title: id, audience: { type: 'all' }, items: [{ id: 'i1', label: '1' }], createdAt: at(D, '08:00'), dueAt: at(D, '12:00'), ...o });
  const d = {
    ...base(),
    rollcalls: [rc('mo', { dueAt: at(D, '20:00') }), rc('lo')],
    tasks: [task('xong', { assigneeUid: 'an', status: 'done', completedAt: at(D, '11:00') }), task('tre', { assigneeUid: 'an', status: 'done', completedAt: at(D, '13:00') }), task('lo', { assigneeUid: 'an' }), task('khac', { assigneeUid: 'binh' })],
    quizzes: [{ id: 'q', title: 'q', status: 'closed', assignees: ['an', 'binh'], passPct: 80, attemptsAllowed: 1, createdAt: at(D, '08:00'), dueAt: at(D, '12:00') }],
    quizResults: [{ quizId: 'q', uid: 'an', bestPct: 60, attempts: 1, passed: false }],
  };
  const an = people[1];
  eq('từng lượt: không làm lên đầu, chỉ của người đó', perfItems('tasks', d, an, D, D).map((x) => [x.id, x.state]), [['lo', 'miss'], ['tre', 'late'], ['xong', 'ok']]);
  eq('điểm danh: từng lượt', perfItems('rollcall', d, an, D, D).map((x) => [x.id, x.state]), [['lo', 'miss'], ['mo', 'open']]);
  eq('bài test: kèm điểm', perfItems('quiz', d, an, D, D).map((x) => [x.state, x.score]), [['late', 60]]);
  for (const f of ['tasks', 'rollcall', 'quiz']) {
    const n = collect(f, d, [an], D, D).get('an');
    const list = perfItems(f, d, an, D, D);
    eq(`${f}: số lượt khớp với bảng`, ['ok', 'late', 'miss', 'open'].map((k) => list.filter((x) => x.state === k).length), ['ok', 'late', 'miss', 'open'].map((k) => n[k] || 0));
  }
  const groups = groupRows(perfRows('tasks', d, people, D, D));
  const text = perfText({ title: 'THỐNG KÊ CÔNG VIỆC', period: 'Ngày 09/12/2026', storeName: '910', scope: 'Tất cả', head: 'Nhân viên', cols: columnsOf('tasks', d), groups, total: sumNums(groups.map((g) => g.total)), note: '', by: 'QL', at: NOW });
  eq('báo cáo chữ: có dòng từng người và tỉ lệ không làm', text.split('\n').find((x) => x.includes(' An:')), '1. An: Đúng hạn 33% · Tỉ lệ không làm 33% · Việc 3 · Xong đúng hạn 1 · Xong trễ 1 · Quá hạn chưa xong 1');
}
eq('không có bảng gộp chung, mỗi tính năng một bảng', [FEATURES.length, FEATURES.some((f) => f.key === 'all'), new Set(FEATURES.map((f) => f.label)).size], [16, false, 16]);
eq('mọi mục đều có cột, ghi chú và chạy được khi chưa có dữ liệu', FEATURES.filter((f) => !columnsOf(f.key, base()).length || !FEATURE_NOTE[f.key] || collect(f.key, base(), people, D, D).size).map((f) => f.key), []);

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
