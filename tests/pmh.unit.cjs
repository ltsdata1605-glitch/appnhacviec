// Kiểm thử lõi PMH / Coupon, Chat BOT từ khoá, nhóm vai trò, lịch gửi (không cần Emulator, không gọi LINE):
//   node tests/pmh.unit.cjs
// Các ca lọc tên lấy từ bộ kiểm thử của Bot LINE PMH bên Dashboard YCX (tin nhắn thật nhóm 910).
const { buildSync } = require('esbuild');
const path = require('path');

function load(file) {
  const out = buildSync({
    entryPoints: [path.join(__dirname, '../functions/src/lineBot', file)],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent',
    define: { 'import.meta.env': '{}' },
    external: ['firebase-admin', 'firebase-admin/*', 'firebase-functions', 'firebase-functions/*', 'tesseract.js', '@tesseract.js-data/*'],
  });
  const m = { exports: {} };
  // Thư viện Firebase không cần cho phần thuần: thay bằng đối tượng rỗng
  const stubRequire = (id) => (/^(firebase-|tesseract|@tesseract)/.test(id) ? new Proxy({}, { get: () => () => ({}) }) : require(id));
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, stubRequire);
  return m.exports;
}
const P = load('pmh.ts');
const X = load('extras.ts');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try {
    const ok = fn();
    if (ok === false) throw new Error('sai');
    pass++;
    console.log('  ✓', name);
  } catch (e) {
    fail++;
    console.log('  ✗', name, '—', e.message);
  }
};
const eq = (a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  return true;
};
// 09:38 ngày 11/12/2026 giờ Việt Nam
const NOW = Date.UTC(2026, 11, 11, 2, 38);

console.log('Loại mã & tồn kho');
t('loại theo tên loại và tên sản phẩm', () =>
  eq(
    [P.categoryMeta('Giờ Vàng Giá Sốc').id, P.couponCategory({ type: 'Event', productName: 'Vivo Y19s' }).id, P.couponCategory({ type: 'PMH', productName: 'Galaxy A16' }).id, P.categoryMeta('Gia dụng').name],
    ['GVGS', 'VIVO', 'SAMSUNG', 'Gia dụng'],
  ));
t('tk + từ viết tắt', () => eq([P.categoryFromQuery('e', []), P.categoryFromQuery('gv', []), P.categoryFromQuery('honor', []), P.categoryFromQuery('abc', [])], ['EVENT', 'GVGS', 'HONOR', null]));
t('tồn kho: gom theo loại → sản phẩm, mã hết hạn không còn dùng được', () => {
  const cats = P.inventory(
    [
      { type: 'Event', productName: 'Bếp gas SHB3105', status: 'UNUSED' },
      { type: 'Event', productName: 'Bếp gas SHB3105', status: 'SENT' },
      { type: 'Event', productName: 'Nồi cơm KG18', status: 'UNUSED', expiryDate: '2026-12-10' },
      { type: 'Giờ Vàng', productName: 'Quạt điều hoà', status: 'UNUSED' },
    ],
    NOW,
  );
  const ev = cats.find((c) => c.meta.id === 'EVENT');
  return eq([cats.map((c) => c.meta.id), ev.total, ev.unused, ev.items.map((i) => [i.productName, i.unused])], [['EVENT', 'GVGS'], 3, 1, [['Nồi cơm KG18', 0], ['Bếp gas SHB3105', 1]]]);
});
t('cả loại hết hạn', () => {
  const [c] = P.inventory([{ type: 'Honor', productName: 'Honor X6', status: 'UNUSED', expiryDate: '2026-12-01' }], NOW);
  return eq([c.expired, c.latestExpiry], [true, '2026-12-01']);
});
t('thẻ tồn kho có nút chạm nhận mã (postback ≤ 300 ký tự)', () => {
  const [c] = P.inventory([{ type: 'Event', productName: 'X'.repeat(400), status: 'UNUSED' }], NOW);
  const flex = P.inventoryFlex(c);
  const row = flex.contents.body.contents[1];
  const p = P.parsePmhPostback(row.action.data);
  return row.action.data.length <= 300 && p.a === 'pc' && p.c === 'EVENT';
});
t('thẻ giữ mã: chưa lộ mã, nút "Chạm để copy" là postback pk, hạn 15 phút', () => {
  const m = P.holdCard({ id: '910_GVZ9Y8X7W6', name: 'Hoa', productName: 'Tủ lạnh', category: 'Giờ Vàng', orderId: '88776655', holdUntil: NOW + 15 * 60000, now: NOW });
  const j = JSON.stringify(m);
  const datas = j.match(/"data":"((?:[^"\\]|\\.)*)"/g).map((x) => P.parsePmhPostback(JSON.parse(`{${x}}`).data));
  return m.type === 'flex' && /Chạm để copy/.test(j) && /09:53/.test(j) && /PMH GIỜ VÀNG/.test(j) && eq(datas, [{ a: 'pk', id: '910_GVZ9Y8X7W6', h: NOW + 15 * 60000 }, { a: 'px', id: '910_GVZ9Y8X7W6', h: NOW + 15 * 60000 }]) && !/displayText/.test(j) && !/clipboard/.test(j);
});
t('thẻ copy mã: hiện mã, nút copy của LINE, dòng ghi nhận người dùng + số thẻ', () => {
  const j = JSON.stringify(P.copyCard({ name: 'Hoa', productName: 'Tủ lạnh', category: 'Giờ Vàng', code: 'GVZ9Y8X7W6', cardIndex: 3, usedAt: NOW, now: NOW }));
  return /"clipboardText":"GVZ9Y8X7W6"/.test(j) && /Coupon GVGS 0003 · 09:38/.test(j);
});
t('popup đã dùng thẻ lọc: Đã dùng / Không', () => {
  const m = P.filteredUsedPopup({ id: 'abc_1', label: 'DGD100 · PMH 0003' });
  return eq(m.template.actions.map((a) => P.parsePmhPostback(a.data).a), ['fk', 'fx']);
});
t('tìm mã theo cú pháp / tên / model', () =>
  eq(
    [
      P.matchesProduct({ productName: 'Bếp gas đôi Sunhouse SHB3105MD', syntax: 'SHB3105MD' }, 'shb3105md'),
      P.matchesProduct({ productName: 'Bếp gas đôi Sunhouse SHB3105MD' }, 'Sunhouse'),
      P.matchesProduct({ productName: 'Nồi cơm KG18' }, 'tivi'),
    ],
    [true, true, false],
  ));

console.log('Lệnh chữ');
t('huỷ / trả mã', () => eq([P.parseCancel('huy ABC12345'), P.parseCancel('Hủy mã: abc12345'), P.parseCancel('huỷ'), P.parseCancel('huy đi mà')], [{ target: 'ABC12345' }, { target: 'ABC12345' }, { bare: true }, null]));
t('tk', () => eq([P.parseTk('tk'), P.parseTk('TK gv'), P.parseTk('tồn kho event'), P.parseTk('tkb')], [{ query: '' }, { query: 'gv' }, { query: 'event' }, null]));
t('dán 1 mã: phải có cả chữ lẫn số, 8–12 ký tự', () => eq([P.bareCode('akY950q6dx'), P.bareCode('12345678'), P.bareCode('hellohello'), P.bareCode('AKY950Q6DX1234')], ['AKY950Q6DX', null, null, null]));
t('lệnh DUYỆT (có dấu, không dấu, lệnh tự đặt)', () =>
  eq([P.parseApprove('DUYỆT'), P.parseApprove('duyet 0160sO26'), P.parseApprove('OK DUYET', 'ok duyệt'), P.parseApprove('duyệt giúp em với')], [{ all: true }, { orderId: '0160SO26' }, { all: true }, null]));
t('cú pháp số chỉ nhận khi có tiền tố loại', () => eq([P.isClaimByNumber('e3'), P.isClaimByNumber('gv 12'), P.isClaimByNumber('3'), P.isClaimByNumber('em 3')], [true, true, false, false]));

console.log('Form xin PMH');
const FORM = '📝 FORM MẪU LẤY PMH\nLoại PMH: Bếp gas đôi Sunhouse SHB3105MD\nMĐH Áp dụng: 01602SO2622094\nKho: 910';
t('nhận đúng form mẫu', () => eq([P.isPmhForm(FORM), P.parsePmhForm(FORM)], [true, { warehouse: '910', orderId: '01602SO2622094', product: 'Bếp gas đôi Sunhouse SHB3105MD', managerName: '' }]));
t('form [PMH] sản phẩm + MĐH xuống dòng', () => {
  const f = '[PMH] Nồi cơm KG18\nMĐH:\nAB123456';
  return eq([P.isPmhForm(f), P.parsePmhForm(f).product, P.parsePmhForm(f).orderId], [true, 'Nồi cơm KG18', 'AB123456']);
});
t('tin thường có chữ PMH không phải form', () => eq([P.isPmhForm('lấy pmh giúp em'), P.isPmhForm('Loại PMH: X\nMĐH: 12345678')], [false, false]));
t('danh sách cú pháp (cp) dùng mẫu tự đặt', () => P.syntaxListText([{ productName: 'Bếp A', syntax: 'BEPA1' }], '[PMH] {sp}\nMĐH: ').includes('[PMH] BEPA1'));

console.log('Lọc tin chuyển tiếp (ca thật nhóm 910)');
const FWD = `TC 7962 MINH 47936
➜ ❌ Loại PMH Thiếu Hoặc Sai Cú Pháp.
__________
AGI_1055_Tuyền12297
➜ PMH ICT200 : 334BREMGGK
__________
CTH_1000_TRIỀU_7729✌
➜ PMH ML300 : KLRY8V5XIN
__________
TC_1331_Trân_168500
➜ PMH ICT200 : WQE5TPWMD0
__________
CTH_5477-Tú-18361
➜ PMH ICT50 : 4UZUYLQ9ZU
__________
TC_910_TUẤN_22094
➜ PMH ICT50 : AKY950Q6DX
__________
TC_910_TUẤN_22094
➜ PMH ICT200 : ALDHBTRU5B`;
t('mã NV 4–6 số', () =>
  eq(
    ['Str_Tuấn_22094-TC', 'TC_910_TUẤN_22094', 'AGI_1055_Tuyền12297', 'CTH_1000_TRIỀU_7729✌', 'BLI_LINH110002-BOSS2', 'TC_1331_Trân', 'Lê Trường Sơn'].map(P.employeeId),
    ['22094', '22094', '12297', '7729', '110002', null, null],
  ));
t('khớp người đổi định dạng tên LINE', () => eq([P.blockBelongsTo('TC_910_TUẤN_22094\n➜ PMH ICT50 : AKY950Q6DX', ['Str_Tuấn_22094-TC']), P.blockBelongsTo('CTH_1000_TRIỀU_7729✌\n➜ PMH ML300 : KLRY8V5XIN', ['CTH_Triều_7729-TC'])], [true, true]));
t('không khớp nhầm người cùng tên khác mã / mã kho trùng số', () =>
  eq(
    [
      P.blockBelongsTo('CTH_Tuấn_99999-TC\n➜ PMH ICT50 : AKY950Q6DX', ['Str_Tuấn_22094-TC']),
      P.blockBelongsTo('TC_1331_Trân_168500\n➜ PMH ICT200 : WQE5TPWMD0', ['Str_Hùng_1331-TC']),
      P.blockBelongsTo('🔄 THU HỒI & CẤP LẠI (TRÙNG MĐH: 01602SO2622094)\nCTH_5477-Tú-18361\n➜ PMH ICT50 : AB22094XYZ', ['Str_Tuấn_22094-TC']),
    ],
    [false, false, false],
  ));
t('họ + tên có dấu / không dấu', () => eq([P.blockBelongsTo('TC_910_LE_SON\n➜ PMH ICT50 : AKY950Q6DX', ['STR_Lê_Trường_Sơn-TC']), P.blockBelongsTo('TC_910_Anh_Tuấn\n➜ PMH ICT50 : AKY950Q6DX', ['STR_Lê_Trường_Sơn-TC'])], [true, false]));
t('lọc đúng 2 mã của Tuấn trong 7 khối', () => {
  const r = P.filterPmh(FWD, ['Str_Tuấn_22094-TC']);
  return eq([r.total, r.items.map((i) => i.code), r.items[0].productName, r.items[0].recipient], [6, ['AKY950Q6DX', 'ALDHBTRU5B'], 'PMH ICT50', 'TC_910_TUẤN_22094']);
});
t('tin thống kê tồn kho không bị coi là tin phát mã', () => eq([P.isStatsReport('THỐNG KÊ PMH 20H\nICT50: 12 Phiếu\nICT200: 3 Phiếu'), P.pmhBlocks('THỐNG KÊ 20H00\nPMH còn lại: 3 Phiếu'), P.looksLikePmhList(FWD, false)], [true, [], true]));
t('mũi tên ➔ (tin thật trong nhóm) vẫn nhận', () => {
  const m = '——————\nTC_910_TUẤN_22094\n➔ PMH DGD100 : RWLEAM9T0N\n——————';
  return eq([P.looksLikePmhList(m, false), P.filterPmh(m, ['TC_910_TUẤN_22094']).items.map((i) => i.code)], [true, ['RWLEAM9T0N']]);
});
t('thẻ lọc: đầu xanh, chạm xanh là copy ngay, dòng nhỏ "Báo đã dùng", không nút xám', () => {
  const b = P.couponBubble({ name: 'TC_910_TUẤN_22094', productName: 'PMH ML200', category: 'ML200', code: 'OIWO1KOJKT', cardIndex: 2, source: 'filter', usedData: '{"a":"fu","id":"x"}' });
  const j = JSON.stringify(b);
  return eq([b.header.backgroundColor, 'footer' in b, /"type":"clipboard"[^}]*OIWO1KOJKT/.test(j), j.includes('Báo đã dùng'), j.includes('Đã dùng mã này')], ['#06C755', false, true, true, false]);
});
t('mã hợp lệ', () => eq(['AKY950Q6DX', '0', '3673', '12345678', 'het-han'].map(P.isValidCouponCode), [true, false, false, true, false]));
t('id thẻ lọc an toàn cho Firestore', () => /^[A-Za-z0-9_-]+$/.test(P.filteredId('910', 'AKY950Q6DX', 'TC_910_TUẤN_22094 ✌')));

console.log('Thẻ mã');
t('nút "Chạm để copy" là clipboard; nút "Đã dùng" là postback', () => {
  const b = P.couponBubble({ name: 'Tuấn', productName: 'Bếp A', category: 'Event', code: 'AKY950Q6DX', source: 'stock', cardIndex: 7, usedData: JSON.stringify({ a: 'pu', id: '910_AKY950Q6DX' }) });
  const copy = b.body.contents[2].action;
  const used = P.parsePmhPostback(b.footer.contents[0].action.data);
  return eq([copy.type, copy.clipboardText, used, b.header.contents[1].contents[0].text], ['clipboard', 'AKY950Q6DX', { a: 'pu', id: '910_AKY950Q6DX' }, 'PMH 0007']);
});
t('đã dùng: không còn nút copy', () => !JSON.stringify(P.couponBubble({ name: 'A', productName: 'B', category: 'Event', code: 'C', source: 'filter', used: true })).includes('clipboard'));
t('nhiều thẻ: 10 thẻ / carousel, tối đa 5 tin', () => eq(P.cardMessages(Array.from({ length: 63 }, () => ({ type: 'bubble' })), 'x').length, 5));
t('postback lạ bị bỏ qua', () => eq([P.parsePmhPostback('{"a":"pu","id":"../x"}'), P.parsePmhPostback('not json')], [null, null]));

console.log('Chat BOT từ khoá');
const KW = [
  { keyword: 'giờ mở cửa', matchType: 'CONTAINS', active: true, replyText: '8h–22h' },
  { keyword: 'bc', matchType: 'EXACT', active: true, replyText: '', imageUrls: ['https://x/a.jpg', 'http://insecure/b.jpg'] },
  { keyword: 'wifi', matchType: 'EXACT', active: false, replyText: 'abc' },
];
t('EXACT / CONTAINS / tắt', () => eq([X.matchKeyword(KW, 'Cho hỏi GIỜ MỞ CỬA ạ')?.keyword, X.matchKeyword(KW, 'BC')?.keyword, X.matchKeyword(KW, 'bc nhé'), X.matchKeyword(KW, 'wifi')], ['giờ mở cửa', 'bc', null, null]));
t('ảnh chỉ nhận https', () => eq(X.keywordMessages(KW[1]), [{ type: 'image', originalContentUrl: 'https://x/a.jpg', previewImageUrl: 'https://x/a.jpg' }]));

console.log('Nhóm vai trò');
t('tên nhóm không phân biệt hoa thường / dấu', () => eq([X.tagSlug('@Ca Sáng'), X.tagSlug('ca-sang'), X.tagSlug('Thu Ngân')], ['ca-sang', 'ca-sang', 'thu-ngan']));
t('/nhom vao / ra / ds', () =>
  eq([X.parseTagCmd('/nhom vao ca-sáng'), X.parseTagCmd('.nhóm ra Ca Sáng'), X.parseTagCmd('/nhom ds'), X.parseTagCmd('/nhom ds kho'), X.parseTagCmd('/nhom bay')], [
    { kind: 'join', name: 'ca-sáng' },
    { kind: 'leave', name: 'Ca Sáng' },
    { kind: 'list', name: null },
    { kind: 'list', name: 'kho' },
    null,
  ]));
t('@tên-nhóm nội dung', () => eq([X.parseTagCall('@ca-sáng họp 8h nhé'), X.parseTagCall('hello @ca')], [{ slug: 'ca-sang', body: 'họp 8h nhé' }, null]));
t('tin tag dùng textV2, mỗi người một mention, tối đa 50', () => {
  const m = X.tagMessage('Ca sáng', Array.from({ length: 60 }, (_, i) => ({ key: `U${String(i).padStart(32, '0')}`, name: `N${i}` })), 'họp {gấp}', 'Lan');
  return eq([m.type, Object.keys(m.substitution).length, m.text.includes('{m49}'), m.text.includes('{gấp}')], ['textV2', 50, true, false]);
});

console.log('Lịch gửi');
// 09:38 thứ Sáu 11/12/2026
t('đến giờ trong 10 phút, đúng ngày, chưa chạy lượt này', () =>
  eq(
    [
      X.scheduleDue({ active: true, time: '09:30', repeat: 'DAILY' }, NOW),
      X.scheduleDue({ active: true, time: '09:30', repeat: 'DAILY', lastSlot: '2026-12-11_09:30' }, NOW),
      X.scheduleDue({ active: true, time: '09:20', repeat: 'DAILY' }, NOW),
      X.scheduleDue({ active: true, time: '09:30', repeat: 'CUSTOM', days: [1, 3] }, NOW),
      X.scheduleDue({ active: true, time: '09:30', repeat: 'WEEKDAYS' }, NOW),
      X.scheduleDue({ active: true, time: '09:30', repeat: 'ONCE', date: '2026-12-12' }, NOW),
      X.scheduleDue({ active: false, time: '09:30', repeat: 'DAILY' }, NOW),
    ],
    ['2026-12-11_09:30', null, null, null, '2026-12-11_09:30', null, null],
  ));
t('biến nội dung', () => eq(X.fillTemplate('{kho} {ngay} {gio}\n{ton_kho}', { ngay: '11/12/2026', gio: '09:38', kho: 'Kho 910', tonKho: '• Event: còn 3/5' }), 'Kho 910 11/12/2026 09:38\n• Event: còn 3/5'));

console.log('Nạp mã: tên sản phẩm tự rút gọn');
const N = load('../../../src/lib/couponName.ts');
const L = load('../../../src/lib/lineBotPmh.ts');
const NOI = 'Nồi cơm nắp gài Cuckoo CR-1001V/RDWHCRVNCV-1.8L hoặc Nồi cơm nắp gài Sunhouse SHD8611N-1.8L';
for (const [full, short] of [
  [NOI, 'Nồi cơm nắp gài'],
  ['Bếp gas đôi Sakura SA-695SG', 'Bếp gas đôi'],
  ['Nồi chiên không dầu 6.5L Sunhouse SHD4030', 'Nồi chiên không dầu'],
  ['Nồi cơm điện tử Sharp KS-COM183MV-WH 1.8L Imei', 'Nồi cơm điện tử'],
  ['Đèn năng lượng mặt trời', 'Đèn năng lượng mặt trời'],
  ['NỒI CƠM NẮP GÀI CUCKOO CR-1001V', 'NỒI CƠM NẮP GÀI'],
  ['Quạt đứng Hòa Phát HPQ1', 'Quạt đứng'],
  ['Ấm siêu tốc Zolaris 1.7L', 'Ấm siêu tốc'],
  ['Điện thoại Samsung Galaxy A07 4GB', 'Điện thoại Samsung Galaxy A07 4GB'],
  ['Vivo Y19s', 'Vivo Y19s'],
  ['', ''],
]) t(`${full || '(trống)'} → ${short || '(trống)'}`, () => eq(N.shortProductName(full), short));
t('hai sản phẩm khác nhau rút ra cùng tên → giữ tên đầy đủ', () => eq([...N.autoNames(['Nồi cơm điện tử Sharp KS-1', 'Nồi cơm điện tử Cuckoo CR-2', 'Bếp gas đôi Sakura SA-695SG']).values()], ['Nồi cơm điện tử Sharp KS-1', 'Nồi cơm điện tử Cuckoo CR-2', 'Bếp gas đôi']));
t('nhận ra cùng sản phẩm để gộp: theo model, hoặc tên khi không có model', () =>
  eq(
    [
      N.sameProduct({ productName: 'Bếp gas đôi', syntax: '695SG' }, { productName: 'Bếp gas đôi Sakura SA-695SG', syntax: '695sg' }),
      N.sameProduct({ productName: 'Nồi cơm điện tử', syntax: 'CR-2' }, { productName: 'Nồi cơm điện tử', syntax: 'KS-1' }),
      N.sameProduct({ productName: 'Đèn năng lượng', syntax: 'Đèn năng lượng' }, { productName: 'đèn năng lượng' }),
      N.sameProduct({ productName: '' }, { productName: '' }),
      N.sameProduct({ productName: 'Quạt đứng', syntax: 'Quạt Toshiba' }, { productName: 'Quạt Toshiba', syntax: 'Quạt Toshiba' }), // đã đổi tên
    ],
    [true, false, true, false, true],
  ));
t('tin phát mã thật: đủ mã, hạn, tên gốc, giữ model ở cú pháp', () => {
  const { items } = L.parseCouponList(`Ngày 18/12/2026 : Mã Phiếu mua hàng 1 - dùng cho ${NOI}: VL6XFKAEN9\n\nNgày 20/12/2026 : Mã Phiếu mua hàng 1 - dùng cho Bếp gas đôi Sakura SA-695SG: XUX1FLOTF`, 'Event', undefined, '2026-12-18');
  return eq(items.map((x) => [x.code, x.productName, x.expiryDate]), [['VL6XFKAEN9', NOI, '2026-12-20'], ['XUX1FLOTF', 'Bếp gas đôi Sakura SA-695SG', '2026-12-20']]) && items[1].syntax.includes('695SG');
});
t('"dùng cho sản phẩm X" bỏ chữ "sản phẩm"', () => eq(L.parseCouponList('PMH dùng cho sản phẩm Bếp ABC: MA12345').items[0].productName, 'Bếp ABC'));

// 25/12/2026 là thứ 6, Chủ nhật tuần đó là 27/12
const exp = (text, type, chosen, today = '2026-12-25') => L.parseCouponList(text, type, chosen, today).items[0].expiryDate;
t('hạn mặc định Event / Giờ Vàng: hết Chủ nhật tuần này', () => eq([exp('DMX515HD2', 'Event'), exp('DMX515HD2', 'Giờ Vàng'), exp('DMX515HD2', 'Event', undefined, '2026-12-27'), exp('DMX515HD2', 'Event', undefined, '2026-12-28')], ['2026-12-27', '2026-12-27', '2026-12-27', '2027-01-03']));
t('nạp tin phát từ tuần trước: Event vẫn hết Chủ nhật tuần này (không quá hạn ngay); tin của tuần sau thì Chủ nhật tuần sau', () =>
  eq(['18/12/2026', '20/12/2026', '22/12/2026', '29/12/2026'].map((d) => exp(`Ngày ${d} : Mã Phiếu mua hàng 1 - dùng cho ${NOI}: TV7RL9RK9U`, 'Event')), ['2026-12-27', '2026-12-27', '2026-12-27', '2027-01-03']));
t('tìm theo mã PMH: một phần mã, dán cả tin nhiều mã', () => {
  const list = [{ code: 'TV7RL9RK9U' }, { code: 'P6TNXCN119' }, { code: '920A2EZAGW' }];
  const f = (q) => L.findByCode(list, q).map((c) => c.code);
  return eq([f('tv7rl'), f(' P6TNXCN119 '), f('Ngày 18/12/2026 : dùng cho Nồi: TV7RL9RK9U\nP6TNXCN119'), f('nồi cơm'), f('9')], [['TV7RL9RK9U'], ['P6TNXCN119'], ['TV7RL9RK9U', 'P6TNXCN119'], [], []]);
});
t('tin phát mã ghi ngày: Event tính hết Chủ nhật, loại khác giữ ngày trong tin', () => eq([exp('Ngày 25/12/2026 : Phiếu - dùng cho Bếp ABC: DMX515HD2', 'Event'), exp('Ngày 25/12/2026 : Phiếu - dùng cho Vivo Y19s: DMX515HD2', 'Event')], ['2026-12-27', '2026-12-25']));
t('hạn ghi rõ trong dòng, hoặc người nạp chọn, được ưu tiên', () =>
  eq(
    [exp('DMX515HD2\tBếp ABC\tEvent\t31/12/2026', 'Event'), exp('Ngày 25/12/2026 : Phiếu dùng cho Bếp ABC (hạn 31/12/2026): DMX515HD2', 'Event'), exp('DMX515HD2\tBếp ABC\tEvent\t31/12/2026', 'Event', '2026-12-30')],
    ['2026-12-31', '2026-12-31', '2026-12-30'],
  ));
t('loại khác không ghi hạn: để trống như cũ', () => eq([exp('DMX515HD2', 'Vivo'), exp('DMX515HD2\tVivo Y19s', 'Event')].map((x) => x ?? null), [null, null]));

console.log('Tách đường link khỏi đoạn chữ dán vào');
const { splitLink } = load('../../../src/lib/safeUrl.ts');
for (const [text, want] of [
  ['https://youtu.be/abc?t=1', { url: 'https://youtu.be/abc?t=1', rest: '' }],
  ['🧧 Máy giặt giảm 24%, chỉ còn 12.890.000đ\nXem: https://s.vn/a1.', { url: 'https://s.vn/a1', rest: '🧧 Máy giặt giảm 24%, chỉ còn 12.890.000đ Xem:' }],
  ['https://🧧 Máy giặt https://s.vn/a1', { url: 'https://s.vn/a1', rest: '🧧 Máy giặt' }],
  ['youtu.be/abc', { url: 'https://youtu.be/abc', rest: '' }],
  ['https://🧧 Máy giặt Toshiba 13kg giảm 24%, chỉ còn 12.890.000đ', null],
  ['12.890.000đ', null],
  ['', null],
]) t(text || '(trống)', () => eq(splitLink(text), want));

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
