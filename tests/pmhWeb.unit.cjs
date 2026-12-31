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
t('khoảng nghỉ: mặc định 30, không cho dưới 30 giây', () => eq([C.clampGap(undefined), C.clampGap(5), C.clampGap(60), C.clampGap(9999), C.clampGap('abc')], [30, 30, 60, 600, 30]));
t('nhịp 30 giây: 6 người gửi cùng lúc vẫn từng người một, không dày hơn 30 giây', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => q(k, 1000 - i));
  let last = 0;
  const starts = [];
  for (let now = NOW; now < NOW + 5 * 60000; now += 1000) {
    const p = C.planQueue(rows, { now, gapSec: C.clampGap(undefined), lastStartAt: last, canRun: true });
    if (p.next) {
      starts.push(now);
      last = now;
      rows.find((r) => r.id === p.next).status = 'done';
    }
  }
  return starts.length === 6 && starts.every((x, i) => !i || x - starts[i - 1] >= 30000);
});
t('nhịp 30 giây: người thứ hai chờ im lặng để nhận mã miễn phí, người thứ ba được báo thứ tự', () => {
  const o = { now: NOW, gapSec: 30, lastStartAt: NOW };
  const rows = [q('b', 2000), q('c', 1000)];
  return C.queuePlace(rows, 'b', o).etaSec <= C.QUIET_ETA_SEC && C.queuePlace(rows, 'c', o).etaSec > C.QUIET_ETA_SEC && C.QUIET_ETA_SEC * 1000 < C.REPLY_MS;
});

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
t('"pmh" xem bảng phiếu, câu dài thì không', () => eq(['pmh', 'PMH', '/pmh', 'lấy pmh', 'pmh ở đâu', 'hdpmh'].map(C.isPmhOpen), [true, true, true, true, false, false]));
t('tin form tự gửi đọc lại đúng mã đơn', () => eq([C.parseClaimText(C.claimText('00910SO26120200001')), C.parseClaimText('nhận pmh'), C.parseClaimText('Nhận PMH 123')], ['00910SO26120200001', null, null]));
t('LIFF ID → số kênh', () => eq([C.LIFF_RE.test('2001234567-AbCdEfGh'), C.LIFF_RE.test('abc'), C.liffChannel('2001234567-AbCdEfGh')], [true, false, '2001234567']));
t('bảng tồn: bỏ dòng rỗng, cắt dài, số lạ thành null', () =>
  eq(C.cleanStock([{ name: ' Gia  dụng ', items: [{ name: 'Nồi', stock: '12', expiry: '31/12', ok: true }, { name: '' }, { name: 'Quạt', stock: 'x', ok: 'có' }] }, { name: 'Rỗng', items: [] }]), [
    { name: 'Gia dụng', items: [{ name: 'Nồi', stock: 12, expiry: '31/12', ok: true, note: '' }, { name: 'Quạt', stock: null, expiry: '', ok: false, note: '' }] },
  ]));

console.log('Lấy mã ngay trong chat');
const O = '00910SO26120200001';
t('dán mã đơn, kèm chữ lọc trước hoặc sau', () =>
  eq([O, O.toLowerCase(), ` ${O} vivo`, `pmh ${O}`, `PMH vivo ${O}`, `MĐH: ${O}`, `đơn hàng ${O} máy lạnh`, `lấy pmh ${O}`].map((x) => C.parseOrderText(x)).map((r) => r && [r.orderId, r.words]), [
    [O, ''], [O, ''], [O, 'vivo'], [O, ''], [O, 'vivo'], [O, ''], [O, 'máy lạnh'], [O, ''],
  ]));
t('câu khác có mã đơn, form xin mã, mã dài dư: bỏ qua', () =>
  eq([`huy ${O}`, `duyệt ${O}`, `Nhận PMH ${O}`, `khách đơn ${O} hỏi bảo hành`, `📝 FORM MẪU LẤY PMH\nLoại PMH: A\nMĐH: ${O}`, `${O}9`, 'pmh', 'xin chào'].map((x) => C.parseOrderText(x)), Array(8).fill(null)));
t('mã đơn gõ thiếu, dư: nói rõ mấy ký tự; mã phiếu và chat thường thì không', () =>
  eq([/thiếu 1 ký tự/.test(C.orderTypo(O.slice(0, -1))), /dư 2 ký tự/.test(C.orderTypo(O + '12')), C.orderTypo(O), C.orderTypo('123SO4567'), C.orderTypo('alo')], [true, true, null, null, null]));
const it = (name, stock = 500, ok = true) => ({ name, stock, expiry: '31/12', ok, note: ok ? '' : 'Hết Phiếu' });
const SHOP = [
  { name: 'Xiaomi', items: [it('PMH 1.500.000Đ Mua Xiaomi 18 Pro 5G'), it('PMH 500.000Đ Mua Redmi 17', 12), it('PMH 300.000Đ Mua Redmi 15', 0, false)] },
  { name: 'Vivo', items: [it('PMH 200.000Đ Mua Vivo Y19s')] },
  { name: 'Gia Dụng', items: Array.from({ length: 8 }, (_, i) => it(`PMH ${i + 1}00.000Đ Mua Nồi cơm ${i}`)) },
  { name: 'Máy Lạnh', items: [it('Máy lạnh hết', 0, false)] },
];
const pick = (extra = {}) => C.pickFlex({ storeCode: '910', orderId: O, stock: SHOP, ...extra });
const cardsOf = (f) => (f.contents.type === 'carousel' ? f.contents.contents : [f.contents]);
const taps = (f) => cardsOf(f).map((b) => JSON.stringify(b).match(/"displayText":"[^"]+"/g).map((x) => x.slice(15, -1)));
t('tên rút gọn: số tiền trước, tên máy sau', () => eq(['PMH 1.500.000Đ Mua Xiaomi 18 Pro 5G', 'PMH 500.000đ Mua Redmi 17', 'Nồi cơm Kangaroo'].map(C.shortLabel), ['1,5 triệu · Xiaomi 18 Pro 5G', '500K · Redmi 17', 'Nồi cơm Kangaroo']));
t('chỉ hiện loại còn phiếu, nhóm nhỏ ghép chung một thẻ, tối đa 8 dòng một thẻ', () => {
  const x = taps(pick());
  eq(x.map((y) => y.length), [3, 8]);
  return !JSON.stringify(x).includes('Redmi 15') && !JSON.stringify(pick()).includes('Máy Lạnh');
});
t('nút chọn mang mã đơn và đúng loại, không quá 300 ký tự', () => {
  const data = JSON.stringify(pick()).match(/"data":"((?:[^"\\]|\\.)*)"/g).map((x) => JSON.parse(`{${x}}`).data);
  if (data.some((d) => d.length > 300)) throw new Error('dài quá');
  const p = C.parsePick(data[0]);
  eq([p.orderId, C.findByKey(SHOP, p.key), C.findByKey(SHOP, 'khongcodau')], [O, { group: 'Xiaomi', name: SHOP[0].items[0].name }, null]);
});
t('nút lạ, mã đơn bị sửa: không nhận', () => eq(['{"a":"wp","o":"1","k":"abcdefghij"}', '{"a":"pc","c":"x","p":"y"}', 'x', `{"a":"wp","o":"${O}","k":"a"}`].map(C.parsePick), [null, null, null, null]));
t('gõ kèm tên hãng thì lọc, không dấu cũng được; lọc trượt thì hiện hết kèm ghi chú', () => {
  eq([taps(pick({ words: 'redmi' })), taps(pick({ words: 'noi com 700' }))], [[['500K · Redmi 17']], [['700K · Nồi cơm 6']]]);
  const miss = pick({ words: 'nokia' });
  return taps(miss).flat().length === 11 && JSON.stringify(miss).includes('Không có loại nào khớp “nokia”');
});
t('loại hay lấy lên thẻ đầu, loại đã hết thì không', () => eq(taps(pick({ recent: [C.itemKey('Vivo', SHOP[1].items[0].name), C.itemKey('Xiaomi', SHOP[0].items[2].name)] }))[0], ['200K · Vivo Y19s', '1,5 triệu · Xiaomi 18 Pro 5G', '500K · Redmi 17', '200K · Vivo Y19s']));
t('đơn của kho khác: nhắc kiểm tra trước khi chọn', () => eq([JSON.stringify(C.pickFlex({ storeCode: '910', orderId: '01602SO26120200001', stock: SHOP })).includes('không phải của kho 910'), JSON.stringify(pick()).includes('không phải của kho')], [true, false]));
t('"pmh": bảng đủ các loại kể cả đã hết, giờ số liệu, nút mở trang, không có nút lấy mã', () => {
  const j = JSON.stringify(C.boardFlex({ stock: SHOP, asOf: '20:39', note: 'Máy lấy mã đang tắt.' }));
  eq([j.includes('Số liệu lúc 20:39 · 11/13 loại còn phiếu'), j.includes('Redmi 15'), (j.match(/"HẾT"/g) || []).length, j.includes('"uri":"https://admintnb.com/pmh"'), j.includes('Máy lấy mã đang tắt.'), j.includes('postback')], [true, true, 2, true, true, false]);
});
t('cảnh báo hành vi cấm: có trên bảng phiếu và thẻ chọn, chỉ ở thẻ đầu', () => {
  for (const f of [C.boardFlex({ stock: SHOP, asOf: '20:39' }), pick()]) {
    const n = cardsOf(f).map((b) => [...C.PMH_RULES, 'NGHIÊM CẤM'].filter((x) => JSON.stringify(b).includes(x)).length);
    eq(n, n.map((_, i) => (i ? 0 : 4)));
  }
});
t('"pmh" lần đầu: bảng nhắc kéo lên xem hướng dẫn; lần sau thì không', () => {
  const has = (first) => JSON.stringify(C.boardFlex({ stock: SHOP, asOf: '20:39', first })).includes('Kéo lên xem hướng dẫn');
  eq([has(true), has(false)], [true, false]);
});
t('"pmh" khi chưa có bảng: vẫn có nút mở trang', () => JSON.stringify(C.boardFlex({ stock: null, asOf: '' })).includes('https://admintnb.com/pmh'));
t('hết sạch phiếu hoặc chưa có bảng tồn: không có thẻ', () => eq([C.pickFlex({ storeCode: '910', orderId: O, stock: [SHOP[3]] }), C.pickFlex({ storeCode: '910', orderId: O, stock: null })], [null, null]));
t('bảng tồn rất dài: vẫn trong giới hạn của LINE (12 thẻ, 50 KB), có nhắc cách xem đủ', () => {
  const big = Array.from({ length: 20 }, (_, g) => ({ name: `Nhóm hàng số ${g}`, items: Array.from({ length: 9 }, (_, i) => it(`PMH ${i + 1}.500.000Đ Mua Smartphone + Tablet ${g}-${i} ${'phiên bản đặc biệt '.repeat(6)}`.slice(0, 200), 5)) }));
  const f = C.pickFlex({ storeCode: '910', orderId: O, stock: big, recent: [] });
  const board = C.boardFlex({ stock: big, asOf: '20:39' });
  for (const x of [f, board]) if (Buffer.byteLength(JSON.stringify(x.contents)) > 50000 || cardsOf(x).length > 12) throw new Error('quá giới hạn');
  if (cardsOf(f).some((b) => Buffer.byteLength(JSON.stringify(b)) > 30000)) throw new Error('một thẻ quá 30 KB');
  return JSON.stringify(f).includes('thêm tên hãng sau mã đơn') && JSON.stringify(board).includes('xem đủ trên trang');
});
t('thẻ mã: có nút Copy, thông báo hiện sẵn mã', () => {
  const f = C.codeFlex({ name: SHOP[0].items[1].name, code: 'AB12CD34', orderId: O, time: '20:39' });
  return f.altText === 'Mã PMH: AB12CD34 · 500K · Redmi 17' && JSON.stringify(f).includes('"clipboardText":"AB12CD34"');
});
t('thẻ mã chỉ rõ cách huỷ khi sai loại', () => JSON.stringify(C.codeFlex({ name: 'X', code: 'AB12CD34', orderId: O, time: '20:39' })).includes(`huy ${O}`));

// ───── Huỷ, phiếu chưa sử dụng ─────
t('lệnh huỷ: đủ các cách gõ', () => eq(['huy ' + O, 'Huỷ ' + O.toLowerCase(), 'hủy đơn ' + O, 'huy + ' + O, 'huy+' + O, 'huy: ' + O, 'huy mã đơn ' + O, '/huy ' + O].map(C.parseCancelOrder), Array(8).fill(O)));
t('không nhầm lệnh huỷ với câu khác', () => eq([O, 'huy', 'huy ' + O.slice(0, -1), 'huy ' + O + '1', 'đừng huy ' + O, 'huy AB12CD34', `huy ${O} nhé`].map(C.parseCancelOrder), Array(7).fill(null)));
t('lệnh huỷ không bị hiểu là xin mã', () => C.parseOrderText('huy ' + O) === null);
const vn = (s) => Date.parse(s + '+07:00');
t('hạn dd/MM: hết ngày đó; lấy cuối năm, hạn tháng 1 là năm sau', () =>
  eq([C.expiryEnd('31/12', vn('2026-12-31T22:00:00')), C.expiryEnd('03/01', vn('2026-12-31T08:00:00')), C.expiryEnd('', 1), C.expiryEnd('31/12', vn('2027-01-01T00:30:00'))], [vn('2026-12-31T23:59:59.999'), vn('2027-01-03T23:59:59.999'), null, vn('2027-12-31T23:59:59.999')]));
const H = (group, name, expiresAt, cancelledAt, extra = {}) => ({ group, name, expiry: '31/12', expiresAt, cancelledAt, ...extra });
const HELD = [H('Samsung', 'PMH 100.000Đ Mua A', NOW + 9e6, 5), H('Vivo', SHOP[1].items[0].name, NOW + 5e6, 3), H('Samsung', 'PMH 100.000Đ Mua A', NOW + 5e6, 9, { id: 'gan-han' }), H('Samsung', 'PMH 100.000Đ Mua A', NOW - 1, 1), H('Samsung', 'PMH 100.000Đ Mua A', null, 1, { reused: true })];
t('phiếu hết hạn và phiếu không chắc loại: không đưa cho đơn khác; hạn gần dùng trước', () => eq([C.usableHeld(HELD, NOW).length, C.usableHeld(HELD.filter((x) => x.group === 'Samsung'), NOW)[0].id], [3, 'gan-han']));
const held = C.heldStock(HELD, NOW);
t('gộp theo loại, đúng số lượng', () => eq(held.map((g) => [g.name, g.items.map((x) => x.stock)]).sort(), [['Samsung', [2]], ['Vivo', [1]]]));
t('"csd": loại và số lượng, không có mã, không có nút lấy', () => {
  const j = JSON.stringify(C.heldFlex(held));
  return j.includes('3 phiếu · 2 loại') && j.includes('200K') && !j.includes('postback') && !j.includes('NGHIÊM CẤM');
});
t('"csd" khi không còn phiếu nào: không có thẻ', () => C.heldFlex([]) === null);
t('thẻ chọn: phiếu chưa sử dụng nằm đầu, không lặp lại ở danh sách của trang', () => {
  const x = taps(pick({ held }));
  eq(x[0].slice(0, 2).sort(), ['100K · A', '200K · Vivo Y19s']);
  return x.flat().filter((v) => v === '200K · Vivo Y19s').length === 1 && JSON.stringify(pick({ held })).includes('Phiếu chưa sử dụng, có mã ngay');
});
t('máy đang tắt: vẫn chọn được phiếu chưa sử dụng', () => eq(taps(C.pickFlex({ storeCode: '910', orderId: O, stock: null, held, note: 'Máy đang tắt.' })).flat().length, 2));

// ───── Hướng dẫn ─────
t('"hd": đủ cách gõ, không nhầm câu khác', () =>
  eq(['hd', 'HD', 'Hướng dẫn', 'huong dan', '/help', 'hdpmh', 'hd pmh', 'hướng dẫn lấy pmh', 'hd oppo', 'hướng dẫn trả góp', 'pmh', ''].map(C.parseGuide), ['guide', 'guide', 'guide', 'guide', 'guide', 'all', 'all', 'all', null, null, null, null]));
const G = (extra = {}) => C.guideFlex({ storeCode: '910', now: NOW, gapSec: 30, linked: true, ...extra });
const allText = (n) => (n && typeof n === 'object' ? (n.type === 'text' ? [n.text] : Object.values(n).flatMap(allText)) : []);
t('hướng dẫn: ba thẻ, đủ lấy mã, huỷ, csd, điều cấm', () => {
  const x = allText(G()).join('\n');
  return G().contents.contents.length === 3 && ['Gửi mã đơn hàng', 'Chạm loại PMH', 'bấm Copy', '30 giây', 'huy 00910SO', 'csd', 'NGHIÊM CẤM'].every((w) => x.includes(w));
});
t('mã đơn mẫu không gửi nhầm thành đơn thật được', () => {
  const samples = allText(G()).filter((x) => /SO\d/.test(x));
  return samples.length === 3 && samples.every((x) => C.parseOrderText(x) === null && C.parseCancelOrder(x) === null && C.orderTypo(x) === null);
});
t('chưa liên kết: thêm bước liên kết lên đầu; đã liên kết thì không có', () => eq([allText(G({ linked: false })).join().includes('Bấm “Liên kết ngay”'), allText(G()).join().includes('Liên kết ngay')], [true, false]));
t('nút trên thẻ gửi đúng lệnh bot hiểu', () => {
  const sent = G().contents.contents.map((b) => b.footer.contents[0].action);
  eq(sent.map((a) => a.text), ['pmh', 'csd', '/hd']);
  return sent.every((a) => a.type === 'message' && a.label.length <= 20);
});
t('thẻ hướng dẫn nằm trong giới hạn 50 KB của LINE', () => Buffer.byteLength(JSON.stringify(G({ linked: false }))) < 50000);

t('có người vừa dán mã đơn: máy hỏi việc dày hơn, sau 90 giây trở lại bình thường', () => eq([C.pollMs(NOW, 0, NOW - 1000), C.pollMs(NOW, 1, NOW - 91000)], [3000, 5000]));

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
