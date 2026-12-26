// Thống kê điểm danh theo tháng (logic thuần): node tests/rollcall.month.unit.cjs
const path = require('path');
const assert = require('assert');
const { buildSync } = require('esbuild');
const out = path.join(require('os').tmpdir(), `rollcall-month-${process.pid}.cjs`);
buildSync({ entryPoints: [path.join(__dirname, '../src/lib/rollcall.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error' });
const { rollcallMonthStats } = require(out);
require('fs').unlinkSync(out);

const at = (s) => Date.parse(`${s}:00+07:00`);
const user = (uid, extra) => ({ uid, id: uid, fullName: uid, role: 'staff', status: 'active', storeCode: '1', createdAt: at('2026-01-01T08:00'), ...extra });
const rc = (id, due, extra) => ({ id, title: id, items: [{ id: 'a', text: 'a' }], audience: { type: 'all' }, dueAt: due && at(due), createdAt: due ? at(due) - 36e5 : 0, doneBy: {}, ...extra });
const NOW = at('2026-12-26T12:00');
const run = (list, members, leaves = [], ym = '2026-12', mine) => Object.fromEntries(rollcallMonthStats(list, members, leaves, ym, NOW, mine).map((p) => [p.user.uid, [p.done, p.total, p.late, p.missed, p.open]]));
const A = user('A');
const B = user('B');

// Đúng hạn, trễ, quá hạn, còn hạn
const base = [
  rc('1', '2026-12-10T18:00', { doneBy: { A: at('2026-12-10T17:00'), B: at('2026-12-10T19:00') } }),
  rc('2', '2026-12-20T18:00', { doneBy: { A: at('2026-12-20T17:00') } }),
  rc('3', '2026-12-27T18:00'),
];
assert.deepStrictEqual(run(base, [A, B]), { A: [2, 3, 0, 0, 1], B: [1, 3, 1, 1, 1] });
// Xếp người hoàn tất nhiều lên đầu
assert.deepStrictEqual(rollcallMonthStats(base, [B, A], [], '2026-12', NOW).map((p) => p.user.uid), ['A', 'B']);
// Ranh giới tháng theo giờ Việt Nam, tính theo hạn chót; không hạn thì theo ngày gửi
assert.deepStrictEqual(run([rc('x', '2026-12-01T00:30'), rc('y', '2026-11-30T23:30'), rc('z', null, { createdAt: at('2026-12-05T08:00') })], [A]), { A: [0, 2, 0, 1, 1] });
// Nghỉ phép đã duyệt: không tính nếu chưa làm, vẫn tính nếu đã xong
const leave = (uid) => ({ uid, date: '2026-12-10', status: 'approved' });
assert.deepStrictEqual(run([base[0], base[1]], [A, user('C')], [leave('A'), leave('C')]), { A: [2, 2, 0, 0, 0], C: [0, 1, 0, 1, 0] });
// Người mới vào kho: không tính điểm danh đã hết hạn trước đó
assert.deepStrictEqual(run(base, [user('N', { approvedAt: at('2026-12-15T08:00') })]), { N: [0, 2, 0, 1, 1] });
// Hẹn giờ chưa gửi và người ngoài nhóm: không tính
assert.deepStrictEqual(run([rc('h', '2026-12-28T18:00', { showAt: at('2026-12-27T08:00') }), rc('p', '2026-12-10T18:00', { audience: { type: 'role', value: 'pg' } })], [A]), {});
// Đã đóng trước hạn mà chưa làm: chưa hoàn tất
assert.deepStrictEqual(run([rc('c', '2026-12-30T18:00', { closed: true, closedAt: at('2026-12-25T08:00') })], [A]), { A: [0, 1, 0, 1, 0] });
// Bản ghi của chính mình mới hơn số máy chủ cộng
assert.deepStrictEqual(run([base[2]], [A, B], [], '2026-12', { uid: 'A', progress: { 3: { doneAt: NOW } } }), { A: [1, 1, 0, 0, 0], B: [0, 1, 0, 0, 1] });
console.log('Thống kê điểm danh theo tháng: đạt');
