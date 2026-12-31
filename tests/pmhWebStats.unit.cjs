/* Kiểm thử thống kê PMH từ admintnb.com và file Excel phiếu chưa sử dụng. Chạy: node tests/pmhWebStats.unit.cjs */
const path = require('path');
const { buildSync } = require('esbuild');
const out = buildSync({ entryPoints: [path.join(__dirname, 'pmhWebStats.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent', define: { 'import.meta.env': '{}' } });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const S = m.exports;
const core = require('../functions/lib/lineBot/pmhWebCore.js');
let pass = 0, fail = 0;
const t = async (name, f) => {
  try {
    if ((await f()) === false) throw new Error('sai');
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fail++;
    console.log(`  ✗ ${name} — ${e.message}`);
  }
};
const eq = (a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
};
const NOW = Date.parse('2026-12-31T09:00:00+07:00');
const V = 'PMH 200.000Đ Mua Vivo Y19s', SS = 'PMH 1.000.000Đ Mua SMF Samsung Từ 20 Triệu';
const req = (uid, name, group = 'Vivo') => ({ requesterUid: uid, requesterName: uid.toUpperCase(), name, group, status: 'done' });
const back = (uid, name, extra = {}) => ({ id: name, requesterUid: uid, requesterName: uid.toUpperCase(), name, group: 'Samsung', status: 'unused', code: 'AB12CD34', expiry: '03/01', expiresAt: Date.parse('2027-01-03T23:59:59+07:00'), orderId: '00910SO26120000001', siteOrderId: '00910SO26120000001', takenAt: NOW - 600000, cancelledAt: NOW, cancelledByName: 'QL', ...extra });

(async () => {
  await t('tên loại khớp với tên bot hiện trong LINE', () => eq([V, SS, 'Nồi cơm', 'PMH 1.500.000đ Mua X'].map(S.typeLabel), [V, SS, 'Nồi cơm', 'PMH 1.500.000đ Mua X'].map(core.shortLabel)));
  await t('theo loại: đã dùng, lấy sai, chưa sử dụng', () =>
    eq(S.typeStats([req('a', V), req('b', V)], [back('a', SS)], [back('a', SS), back('b', SS)]).map((r) => [r.name, r.used, r.wrong, r.left]), [[V, 2, 0, 0], [SS, 0, 1, 2]]));
  await t('theo nhân viên: lấy sai tính cho người chọn sai, không tính cho người huỷ', () =>
    eq(S.staffStats([req('a', V), req('a', V), req('b', V)], [back('b', SS), back('c', SS)]).map((r) => [r.name, r.used.length, r.wrong.length]), [['A', 2, 0], ['B', 1, 1], ['C', 0, 1]]));
  await t('Excel mở lại đọc được: đủ cột, đơn đứng tên phiếu trên trang, hạn có năm, ghi chú', async () => {
    const f = S.unusedWorkbook([back('a', SS), back('b', V, { orderId: '00910SO26120000002', expiresAt: NOW - 1, reused: true })], '910', NOW);
    const rows = await S.readXlsx(f.bytes);
    eq(rows.length, 3);
    eq(rows[1].slice(0, 7), ['1', '910', 'Samsung', SS, 'AB12CD34', '03/01/2027', '00910SO26120000001']);
    eq(rows[2][6], '00910SO26120000001');
    eq(rows[2][11], 'Hết hạn. Trang báo mã cấp từ trước, kiểm tra lại loại. Huỷ lần sau ở đơn 00910SO26120000002');
    eq(f.fileName, 'PMH-chua-su-dung-910-2026-12-31.xlsx');
  });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
