// Thống kê thực hiện theo nhân viên, nhóm (Điểm danh, Test CTKM, Giao việc, Kiểm kê): node tests/duty.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, 'duty.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { vnAt, rollcallEntries, quizEntries, taskEntries, inventoryEntries, countDuty, missRate, avgPct, dutyRows, dutyGroups, dutyText, dutyLines, dutyCols } = m.exports;

let pass = 0, fail = 0;
const eq = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  ok ? pass++ : fail++;
  console.log(ok ? '  ✓' : '  ✗', name, ok ? '' : `— ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
};
const D = '2026-12-20';
const NOW = vnAt('2026-12-21', '08:00');
const due = vnAt(D, '10:00');
const old = vnAt('2026-01-01');
const P = [
  { uid: 'a', fullName: 'An', role: 'staff' },
  { uid: 'b', fullName: 'Bình', role: 'staff' },
  { uid: 'c', fullName: 'Cúc', role: 'pg', brand: 'Samsung' },
  { uid: 'd', fullName: 'Dũng', role: 'pg', brand: 'LG' },
  { uid: 'q', fullName: 'Quân', role: 'manager' },
].map((u) => ({ status: 'active', createdAt: old, ...u }));
const st = (list) => Object.fromEntries(list.map((e) => [e.uid, e.state]));
const rc = (x) => ({ id: 'r', title: 'R', items: [{ id: 'i' }], audience: { type: 'all' }, dueAt: due, createdAt: due - 3600000, createdBy: 'q', doneBy: {}, ...x });

console.log('Điểm danh');
eq('Đúng hẹn, trễ, không hoàn tất', st(rollcallEntries([rc({ doneBy: { a: due - 1, b: due + 1, c: due } })], P, [], NOW)), { a: 'ontime', b: 'late', c: 'ontime', d: 'missed', q: 'missed' });
eq('Chưa đến hạn: đang chờ, không tính lỗi', st(rollcallEntries([rc({ dueAt: NOW + 1 })], P.slice(0, 1), [], NOW)), { a: 'open' });
eq('Không có hạn, đã đóng mà chưa xong: không hoàn tất', st(rollcallEntries([rc({ dueAt: null, closed: true, closedAt: due })], P.slice(0, 1), [], NOW)), { a: 'missed' });
eq('Nghỉ phép ngày hạn: không tính', st(rollcallEntries([rc()], P.slice(0, 1), [{ uid: 'a', date: D, status: 'approved' }], NOW)), { a: 'leave' });
eq('Còn hẹn giờ gửi: không tính', rollcallEntries([rc({ showAt: NOW + 1e9 })], P, [], NOW).length, 0);
eq('Người vào sau hạn chót: không tính', rollcallEntries([rc()], [{ ...P[0], approvedAt: due + 1 }], [], NOW).length, 0);
eq('Chỉ nhóm được chọn', Object.keys(st(rollcallEntries([rc({ audience: { type: 'role', value: 'pg' } })], P, [], NOW))), ['c', 'd']);
eq('Xếp theo ngày hạn; đóng sớm thì ngày đóng', [rc(), rc({ dueAt: NOW + 5 * 864e5, closed: true, closedAt: due })].map((r) => rollcallEntries([r], P.slice(0, 1), [], NOW)[0].day), [D, D]);

console.log('Tổng hợp');
const E = rollcallEntries([rc({ id: 'r1', doneBy: { a: due - 1, b: due + 1, c: due } }), rc({ id: 'r2', doneBy: { a: due - 1 } }), rc({ id: 'r3', dueAt: NOW + 1 })], P, [], NOW);
const rows = dutyRows(E, P);
const row = (u) => rows.find((r) => r.uid === u);
eq('Bạn Bình: 3 được giao, 0 đúng, 1 trễ, 1 không hoàn tất, 1 chưa đến hạn, 50% không thực hiện', [row('b').c.total, row('b').c.ontime, row('b').c.late, row('b').c.missed, row('b').c.open, missRate(row('b').c)], [3, 0, 1, 1, 1, 50]);
eq('Chưa có kết quả nào thì không có tỉ lệ', missRate(countDuty(E.filter((e) => e.id === 'r3'))), null);
eq('Người không hoàn tất nhiều lên đầu', rows.map((r) => r.uid), ['d', 'q', 'b', 'c', 'a']);
const G = dutyGroups(rows);
eq('Nhóm AIO, PG, Quản lý; PG tách theo hãng', [G.map((g) => [g.label, g.people, g.c.missed]), G[1].subs.map((s) => s.label)], [[['Nhân viên AIO', 2, 1], ['PG', 2, 3], ['Quản lý', 1, 2]], ['PG LG', 'PG Samsung']]);
eq('Tổng các nhóm bằng tổng chung', G.reduce((n, g) => n + g.c.total, 0), countDuty(E).total);

console.log('Test CTKM');
const qz = { id: 'z', title: 'Z', status: 'closed', assignees: ['a', 'b', 'c'], passPct: 80, dueAt: due, createdAt: old };
const qe = quizEntries([qz, { ...qz, id: 'n', status: 'draft' }], [{ quizId: 'z', uid: 'a', attempts: 1, bestPct: 90 }, { quizId: 'z', uid: 'b', attempts: 2, bestPct: 50 }], P, NOW);
const qc = countDuty(qe);
eq('Đạt, không đạt, không làm, điểm TB, tỉ lệ', [qc.total, qc.passed, qc.failed, qc.missed, avgPct(qc), missRate(qc)], [3, 1, 1, 1, 70, 33]);

console.log('Giao việc');
const tk = (x) => ({ id: 't', title: 'T', scope: 'personal', assigneeUid: 'a', completionMode: 'any', status: 'open', dueAt: due, createdAt: old, ...x });
eq('Đích danh quá hạn chưa xong', st(taskEntries([tk()], P, NOW)), { a: 'missed' });
eq('Đích danh xong trễ', st(taskEntries([tk({ status: 'done', completedBy: 'a', completedAt: due + 1 })], P, NOW)), { a: 'late' });
eq('Quản lý bấm hoàn tất thay: tính xong', st(taskEntries([tk({ status: 'done', completedBy: 'q', completedAt: due - 1 })], P, NOW)).a, 'ontime');
eq('Giao chung quá hạn: không quy lỗi cho ai', taskEntries([tk({ scope: 'store', assigneeUid: null })], P, NOW).length, 0);
eq('Từng người xác nhận: tính từng người trong nhóm', st(taskEntries([tk({ scope: 'role', role: 'pg', assigneeUid: null, completionMode: 'each', completions: { c: due - 1 } })], P, NOW)), { c: 'ontime', d: 'missed' });

console.log('Kiểm kê');
const ses = { id: 's', title: 'S', status: 'open', dueAt: due, createdAt: old, areas: [{ id: 'x', name: 'Tivi', ownerUids: ['a', 'b'] }, { id: 'y', name: 'Kho', ownerUids: ['a', 'gone'] }] };
eq('Mỗi khu vực là một lượt của từng người phụ trách', countDuty(inventoryEntries([ses], [{ sessionId: 's', areaId: 'x', completed: true, submittedAt: due - 1, attempt: 1 }], P, NOW)), { total: 3, ontime: 2, late: 0, missed: 1, open: 0, leave: 0, passed: 0, failed: 0, pctSum: 0, pctN: 0 });

console.log('Xuất báo cáo');
const rep = { kind: 'rollcall', by: 'staff', storeName: 'Kho 910', period: '7 ngày', scope: 'Tất cả nhóm', total: countDuty(E), groups: G, rows, author: 'Quân', at: NOW };
eq('Ảnh theo nhân viên: có dòng nhóm và từng người', dutyLines(rep).map((l) => l.type).join(), 'group,row,row,group,row,row,group,row');
eq('Ảnh theo nhóm: nhóm và hãng PG', dutyLines({ ...rep, by: 'group' }).map((l) => l.type).join(), 'group,group,sub,sub,group');
eq('Tin nhắn có đủ số của từng người', dutyText(rep).includes('1. Bình: 3 điểm danh · đúng hẹn 0 · trễ 1 · không hoàn tất 1 · chưa đến hạn 1 · không thực hiện 50%'), true);
eq('Cột ảnh vừa khổ (còn chỗ cho tên)', ['rollcall', 'quiz', 'task', 'inventory'].every((k) => dutyCols(k).reduce((a, c) => a + c.w, 0) <= 900), true);

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
