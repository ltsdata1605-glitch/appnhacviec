// Kiểm thử lõi lấy PMH từ admintnb.com: hàng đợi, giãn cách, phân loại lỗi, lệnh chat (không cần Emulator, không gọi mạng):
//   node tests/pmhWeb.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, '../functions/src/lineBot/pmhWebCore.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const C = m.exports;

let pass = 0, fail = 0;
const t = (name, fn) => {
  try {
    if (fn() === false) throw new Error('sai');
    pass++;
    console.log('  ✓', name);
  } catch (e) {
    fail++;
    console.log('  ✗', name, '—', e.message);
  }
};
const eq = (a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
};
const NOW = 1_800_000_000_000;
const q = (id, ago, extra = {}) => ({ id, status: 'queued', createdAt: NOW - ago, ...extra });

console.log('Hàng đợi và giãn cách');
t('10 người gửi cùng lúc: giao từng người, theo thứ tự gửi, cách nhau đúng 60 giây', () => {
  const rows = Array.from({ length: 10 }, (_, i) => q(`r${i}`, 1000 - i));
  const starts = [];
  let last = 0;
  // Máy hỏi 5 giây một lần trong 12 phút, mỗi mã mất 4 giây
  for (let now = NOW; now < NOW + 12 * 60000; now += 5000) {
    for (const r of rows) if (r.status === 'running' && now - r.at >= 4000) r.status = 'done';
    const p = C.planQueue(rows, { now, gapSec: 60, lastStartAt: last, canRun: true });
    if (p.next) {
      const r = rows.find((x) => x.id === p.next);
      Object.assign(r, { status: 'running', at: now, leaseUntil: now + C.LEASE_MS, attempts: 1 });
      last = now;
      starts.push([r.id, now]);
    }
  }
  eq(starts.map((s) => s[0]), rows.map((r) => r.id));
  for (let i = 1; i < starts.length; i++) if (starts[i][1] - starts[i - 1][1] < 60000) throw new Error('dày hơn 60 giây');
});
t('đang lấy một mã thì không giao thêm, dù đã hết nhịp nghỉ', () => eq(C.planQueue([q('a', 100000, { status: 'running', leaseUntil: NOW + 1000 }), q('b', 5000)], { now: NOW, gapSec: 60, lastStartAt: NOW - 90000, canRun: true }).next, null));
t('chưa hết nhịp nghỉ hoặc máy chưa sẵn sàng: không giao', () =>
  eq([C.planQueue([q('a', 1)], { now: NOW, gapSec: 60, lastStartAt: NOW - 59000, canRun: true }).next, C.planQueue([q('a', 1)], { now: NOW, gapSec: 60, canRun: false }).next], [null, null]));
t('máy treo giữa chừng: thử lại một lần rồi báo lỗi', () => {
  const run = (attempts) => C.planQueue([q('a', 300000, { status: 'running', leaseUntil: NOW - 1, attempts })], { now: NOW, gapSec: 60, lastStartAt: NOW - 200000, canRun: false });
  eq([run(1).requeue, run(1).fail, run(2).requeue, run(2).fail], [['a'], [], [], ['a']]);
});
t('chờ quá 60 phút thì bỏ', () => eq(C.planQueue([q('a', 61 * 60000), q('b', 59 * 60000)], { now: NOW, gapSec: 60, canRun: true }), { next: 'b', expire: ['a'], requeue: [], fail: [] }));
t('thứ tự và thời gian chờ', () => {
  const rows = [q('b', 200), q('c', 100), q('a', 300, { status: 'running' })];
  const o = { now: NOW, gapSec: 60, lastStartAt: NOW - 20000 };
  eq([C.queuePlace(rows, 'a', o), C.queuePlace(rows, 'b', o), C.queuePlace(rows, 'c', o), C.queuePlace(rows, 'x', o)], [{ place: 1, etaSec: 10 }, { place: 2, etaSec: 50 }, { place: 3, etaSec: 110 }, null]);
});
t('khoảng nghỉ: mặc định 60, không cho dưới 30 giây', () => eq([C.clampGap(undefined), C.clampGap(5), C.clampGap(90), C.clampGap(9999), C.clampGap('abc')], [60, 30, 90, 600, 60]));

console.log('Kết quả từ trang');
const o = (message, kind = 'site') => C.outcomeOf(C.cleanResult({ ok: false, message, kind }));
t('trang chặn, mất đăng nhập, bảo trì → dừng cả hàng đợi', () =>
  eq(['Bạn thao tác quá nhanh, vui lòng thử lại sau', 'Phiên đăng nhập hoặc kết nối không hợp lệ.', 'Không có quyền cấp PMH.', 'Hệ thống đang bảo trì', 'Tài khoản tạm khoá'].map((x) => o(x)), Array(5).fill('stop')));
t('mạng lỗi, trang im → thử lại', () => eq([o('Không kết nối được hệ thống.'), o('Trang không phản hồi', 'timeout'), o('Trang không cho gửi form này', 'page')], ['retry', 'retry', 'retry']));
t('trang từ chối riêng đơn này → báo người xin', () => eq([o('Mã đơn hàng không tồn tại'), o('Loại PMH này: Hết Phiếu')], ['order', 'order']));
t('báo thành công mà không có mã → không coi là xong', () => eq([C.cleanResult({ ok: true, code: '' }).ok, C.cleanResult({ ok: true, code: '<b>x</b>' }).ok, C.cleanResult({ ok: true, code: 'AB12CD34' }).ok], [false, false, true]));
t('lỗi liên tiếp thì tự dừng', () => eq([C.streakStop('retry', 2), C.streakStop('retry', 3), C.streakStop('order', 4), C.streakStop('order', 5)], [false, true, false, true]));

console.log('Mã đơn, lệnh chat, bảng tồn');
t('mã đơn đúng quy tắc của trang', () => eq(['00910SO26120200001', '910SO26120200001', '00910SO261202000011', '00910XX26120200001'].map((x) => C.ORDER_RE.test(x)), [true, false, false, false]));
t('dán mã có dấu cách, chữ thường vẫn nhận', () => eq(C.cleanOrder(' 00910so 2612-0200001 '), '00910SO26120200001'));
t('"pmh" mở form, câu dài thì không', () => eq(['pmh', 'PMH', '/pmh', 'lấy pmh', 'pmh ở đâu', 'hdpmh'].map(C.isPmhOpen), [true, true, true, true, false, false]));
t('tin form tự gửi đọc lại đúng mã đơn', () => eq([C.parseClaimText(C.claimText('00910SO26120200001')), C.parseClaimText('nhận pmh'), C.parseClaimText('Nhận PMH 123')], ['00910SO26120200001', null, null]));
t('LIFF ID → số kênh', () => eq([C.LIFF_RE.test('2001234567-AbCdEfGh'), C.LIFF_RE.test('abc'), C.liffChannel('2001234567-AbCdEfGh')], [true, false, '2001234567']));
t('bảng tồn: bỏ dòng rỗng, cắt dài, số lạ thành null', () =>
  eq(C.cleanStock([{ name: ' Gia  dụng ', items: [{ name: 'Nồi', stock: '12', expiry: '31/12', ok: true }, { name: '' }, { name: 'Quạt', stock: 'x', ok: 'có' }] }, { name: 'Rỗng', items: [] }]), [
    { name: 'Gia dụng', items: [{ name: 'Nồi', stock: 12, expiry: '31/12', ok: true, note: '' }, { name: 'Quạt', stock: null, expiry: '', ok: false, note: '' }] },
  ]));
t('thẻ mở form kèm mã kho', () => JSON.stringify(C.openFormFlex('2001234567-AbCdEfGh', '910')).includes('https://liff.line.me/2001234567-AbCdEfGh?s=910'));

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
