// Kiểm thử phần lõi Bot LINE (không cần Emulator, không gọi LINE): node tests/linebot.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const crypto = require('crypto');
const out = buildSync({ entryPoints: [path.join(__dirname, '../functions/src/lineBot/core.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const L = m.exports;
// Hộp triển khai (digest.ts dùng zod của functions)
const outD = buildSync({ entryPoints: [path.join(__dirname, '../functions/src/lineBot/digest.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent', nodePaths: [path.join(__dirname, '../functions/node_modules')] });
const md = { exports: {} };
new Function('module', 'exports', 'require', outD.outputFiles[0].text)(md, md.exports, require);
const D = md.exports;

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

// 09:38 ngày 11/12/2026 giờ Việt Nam (02:38 UTC)
const NOW = Date.UTC(2026, 11, 11, 2, 38);
const MIN = 60000;

console.log('Lệnh');
t('cú pháp như ảnh mẫu: #yeucau muctieuoppo1012 60', () => {
  const c = L.parseCommand('#yeucau muctieuoppo1012 60', NOW);
  return eq([c.kind, c.mode, c.title, c.deadline - NOW], ['request', 'reply', 'muctieuoppo1012', 60 * MIN]);
});
t('các tiền tố / . ! # đều được, có dấu hay không dấu', () => {
  const a = L.parseCommand('/Yêu cầu Báo doanh số 30p', NOW);
  const b = L.parseCommand('.YEUCAU Báo doanh số 30p', NOW);
  const c = L.parseCommand('!yc Báo doanh số 30p', NOW);
  return eq([a.title, b.title, c.title, a.deadline - NOW], ['Báo doanh số', 'Báo doanh số', 'Báo doanh số', 30 * MIN]);
});
t('không ghi hạn: deadline null (mặc định 60 phút ở webhook)', () => eq(L.parseCommand('/yeucau Kiểm kê kho 2', NOW).deadline, null));
t('số trong tiêu đề không bị hiểu nhầm là hạn khi chỉ có một từ', () => eq(L.parseCommand('/yeucau 1012', NOW).title, '1012'));
t('nội dung nhiều dòng: dòng đầu là tiêu đề, các dòng sau là nội dung', () => {
  const c = L.parseCommand('/yeucau Mục tiêu OPPO 2h\nMin 5tr mỗi siêu thị\n\nBáo trước 12h', NOW);
  return eq([c.title, c.body, c.deadline - NOW], ['Mục tiêu OPPO', 'Min 5tr mỗi siêu thị\nBáo trước 12h', 120 * MIN]);
});
t('/xacnhan mặc định hạn hết ngày (22:00)', () => {
  const c = L.parseCommand('/xacnhan Họp 8h sáng mai', NOW);
  return eq([c.mode, L.hhmm(c.deadline)], ['ack', '22:00']);
});
t('lệnh khác: gui, ds, tiendo, nhac, dong, viec, xinphep, ghi, lienket, id, hd', () => {
  const k = (s) => L.parseCommand(s, NOW)?.kind ?? null;
  return eq(
    [k('/gui K7Q2'), k('/ds'), k('/tiendo'), k('/tiến độ K7Q2'), k('/nhac k7q2'), k('/dong'), k('/viec Lau kệ 17:00'), k('/xin phép nghỉ chiều'), k('/ghi Hết pin'), k('/ghi ds'), k('/lienket 123456'), k('/id'), k('/hd')],
    ['send', 'list', 'progress', 'progress', 'nudge', 'close', 'task', 'approval', 'note', 'noteList', 'link', 'id', 'help'],
  );
});
t('/lienket: có mã thì liên kết, để trống thì xin nút liên kết, mã thiếu số thì không phải lệnh', () =>
  eq([L.parseCommand('/lienket 123456', NOW), L.parseCommand('/lienket', NOW), L.parseCommand('/liên kết', NOW), L.parseCommand('/lienket 12', NOW)], [{ kind: 'link', code: '123456' }, { kind: 'link', code: null }, { kind: 'link', code: null }, null]));
t('thẻ liên kết: một nút mở app, chữ thay thế và nhãn trong giới hạn của LINE', () => {
  const f = L.linkFlex({ url: 'https://app.example/?open=linelink', title: 'Liên kết để lấy PMH' });
  const b = f.contents.footer.contents;
  return eq([b.length, b[0].action.type, b[0].action.uri, b[0].action.label.length <= 20, f.altText.length <= 400], [1, 'uri', 'https://app.example/?open=linelink', true, true]);
});
t('mã trong lệnh được viết hoa: /nhac k7q2 → K7Q2', () => eq(L.parseCommand('/nhac k7q2', NOW).code, 'K7Q2'));
t('tin thường và lệnh lạ không phải lệnh', () => eq([L.parseCommand('Dạ mục tiêu hôm nay 10tr ạ', NOW), L.parseCommand('/abc', NOW), L.parseCommand('/yeucau', NOW), L.parseCommand('/lienket 12', NOW)], [null, null, null, null]));

console.log('Hạn');
t('60 · 90p · 2h · 2g · 17:00 · 17h30 · hetngay', () => {
  const d = (s) => L.parseDeadline(s, NOW);
  return eq(
    [(d('60') - NOW) / MIN, (d('90p') - NOW) / MIN, (d('2h') - NOW) / MIN, (d('2g') - NOW) / MIN, L.hhmm(d('17:00')), L.hhmm(d('17h30')), L.hhmm(d('hetngay'))],
    [60, 90, 120, 120, '17:00', '17:30', '22:00'],
  );
});
t('giờ đã qua trong ngày hiểu là ngày mai', () => eq(L.vnDay(L.parseDeadline('08:00', NOW)), '2026-12-12'));
t('hạn sai: 0 phút, 25:00, quá 7 ngày, chữ', () => eq([L.parseDeadline('0', NOW), L.parseDeadline('25:00', NOW), L.parseDeadline('99999', NOW), L.parseDeadline('abc', NOW)], [null, null, null, null]));
t('hết ngày sau 21:00 lùi thành 60 phút nữa', () => {
  const late = Date.UTC(2026, 11, 11, 14, 30); // 21:30 VN
  return eq((L.endOfDay(late) - late) / MIN, 60);
});
t('chữ hạn: "còn 12 phút", "quá hạn 1 giờ 5 phút", "10:38 mai"', () =>
  eq([L.remainText(NOW + 12 * MIN, NOW), L.remainText(NOW - 65 * MIN, NOW), L.deadlineText(NOW + 24 * 60 * MIN, NOW)], ['còn 12 phút', 'quá hạn 1 giờ 5 phút', '09:38 mai']));

console.log('Tag trong tin của người dùng');
t('bỏ đoạn tag, lấy mã người được tag, bỏ qua tag chính bot', () => {
  const text = '#yeucau muctieu 60\n@VLO-1457-THẢO @Bot @DTH_5751_Gấm';
  const i1 = text.indexOf('@VLO');
  const i2 = text.indexOf('@Bot');
  const i3 = text.indexOf('@DTH');
  const r = L.splitMentions(text, [
    { index: i1, length: '@VLO-1457-THẢO'.length, type: 'user', userId: 'U1' },
    { index: i2, length: 4, type: 'user', isSelf: true },
    { index: i3, length: '@DTH_5751_Gấm'.length, type: 'user' },
  ]);
  return eq([r.people, r.all, L.parseCommand(r.text, NOW).title], [[{ userId: 'U1', name: 'VLO-1457-THẢO' }, { userId: undefined, name: 'DTH_5751_Gấm' }], false, 'muctieu']);
});
t('@All', () => eq(L.splitMentions('@All họp', [{ index: 0, length: 4, type: 'all' }]).all, true));

console.log('Phản hồi');
const req = () => ({
  id: 'r1', code: 'K7Q2', mode: 'reply', title: 'muctieuoppo1012', deadline: NOW + 60 * MIN, openedAt: NOW, createdAt: NOW, createdByKey: 'Uboss',
  targets: [{ key: 'U1', name: 'Thảo' }, { key: 'U2', name: 'Gấm' }, { key: 'n:Nhã-137094', name: 'Nhã-137094' }], answers: {}, openAudience: false, status: 'open', cardMessageIds: ['m1'],
});
t('bấm Đã đọc: trạng thái đã đọc, bấm lại không ghi thêm', () => {
  const r = req();
  const a = L.applyRead(r, 'U1', 'Thảo', NOW + MIN);
  r.answers[a.key] = a.answer;
  return eq([L.statusOf(r, 'U1'), L.applyRead(r, 'U1', 'Thảo', NOW + 2 * MIN)], ['read', null]);
});
t('nhắn trả lời: đã trả lời, lưu nội dung, nhắn thêm thì nối', () => {
  const r = req();
  let a = L.applyReply(r, 'U2', 'Gấm', 'Mục tiêu 10tr', NOW + MIN);
  r.answers[a.key] = a.answer;
  a = L.applyReply(r, 'U2', 'Gấm', 'Min 5tr OPPO', NOW + 2 * MIN);
  r.answers[a.key] = a.answer;
  return eq([L.statusOf(r, 'U2'), r.answers.U2.text, r.answers.U2.late], ['replied', 'Mục tiêu 10tr\nMin 5tr OPPO', false]);
});
t('người được tag chỉ có tên: khớp theo tên LINE khi họ nhắn (bỏ dấu, bỏ ký tự nối)', () => {
  const r = req();
  const a = L.applyReply(r, 'U9', 'Nhã 137094', 'ok', NOW + MIN);
  return eq([a.target.key, a.key], ['n:Nhã-137094', 'n:Nhã-137094']);
});
t('người ngoài danh sách không được ghi (trừ khi không biết trước người nhận)', () => {
  const r = req();
  const x = L.applyReply(r, 'U5', 'Người lạ', 'hi', NOW);
  r.openAudience = true;
  const y = L.applyReply(r, 'U5', 'Người lạ', 'hi', NOW);
  return eq([x, y.key], [null, 'U5']);
});
t('trả lời sau hạn bị đánh dấu trễ', () => eq(L.applyReply(req(), 'U1', 'Thảo', 'muộn', NOW + 61 * MIN).answer.late, true));
t('tiến độ theo 3 trạng thái', () => {
  const r = req();
  r.answers.U1 = { name: 'Thảo', read: NOW };
  r.answers.U2 = { name: 'Gấm', read: NOW, replied: NOW, text: 'x' };
  const p = L.progressOf(r);
  return eq([p.replied, p.read, p.pending, p.total, p.done], [['Gấm'], ['Thảo'], ['Nhã-137094'], 3, 1]);
});
t('loại chỉ xác nhận: bấm nút là xong', () => {
  const r = { ...req(), mode: 'ack' };
  r.answers.U1 = { name: 'Thảo', read: NOW };
  return eq([L.statusOf(r, 'U1'), L.progressOf(r).done], ['replied', 1]);
});

console.log('Tin trả lời thuộc yêu cầu nào');
t('trích dẫn thẻ → đúng yêu cầu đó', () => {
  const a = { ...req(), id: 'a', cardMessageIds: ['m1'], openedAt: NOW };
  const b = { ...req(), id: 'b', cardMessageIds: ['m2'], openedAt: NOW + MIN };
  return eq(L.pickRequestForReply([a, b], 'U1', 'Thảo', 'm1'), 'a');
});
t('không trích dẫn → yêu cầu mới nhất mà người đó còn nợ trả lời', () => {
  const a = { ...req(), id: 'a', openedAt: NOW };
  const b = { ...req(), id: 'b', openedAt: NOW + MIN, answers: { U1: { name: 'Thảo', replied: NOW, read: NOW } } };
  return eq(L.pickRequestForReply([a, b], 'U1', 'Thảo', null), 'a');
});
t('người tạo nhắn không bị tính là trả lời; loại xác nhận không nhận tin trả lời', () => {
  const a = { ...req(), id: 'a' };
  const b = { ...req(), id: 'b', mode: 'ack' };
  return eq([L.pickRequestForReply([a], 'Uboss', 'Boss', null), L.pickRequestForReply([b], 'U1', 'Thảo', null)], [null, null]);
});

console.log('Nhắc');
t('lời nhắc liệt kê tên từng dòng, không tag (như ảnh mẫu)', () => {
  const r = req();
  r.answers.U2 = { name: 'Gấm', read: NOW, replied: NOW };
  const text = L.nudgeText(r, NOW + 50 * MIN);
  return text.startsWith('⏰ NHẮC NHỞ SẮP HẾT GIỜ (muctieuoppo1012 - Hạn: 10:38):') && text.includes('\n- Thảo\n- Nhã-137094\n') && !text.includes('@');
});
t('quá hạn: tiêu đề "ĐÃ HẾT HẠN"; ai cũng xong thì không nhắc', () => {
  const r = req();
  const over = L.nudgeText(r, NOW + 70 * MIN).startsWith('⌛ ĐÃ HẾT HẠN');
  for (const x of r.targets) r.answers[L.answerKey(x.key)] = { name: x.name, replied: NOW, read: NOW };
  return over && L.nudgeText(r, NOW) === null;
});
t('giai đoạn nhắc: còn 25% thời gian, trong khoảng 5–15 phút', () => {
  const r = req(); // 60 phút → nhắc khi còn 15 phút
  return eq([L.phaseOf(r, NOW + 40 * MIN), L.phaseOf(r, NOW + 46 * MIN), L.phaseOf(r, NOW + 60 * MIN), L.leadMs(NOW, NOW + 10 * MIN) / MIN], ['early', 'before', 'after', 5]);
});
t('danh sách dài được rút gọn', () => L.nameLines(Array.from({ length: 50 }, (_, i) => `N${i}`), 40).endsWith('… và 10 người khác'));

console.log('Push đặc biệt (mặc định chặn)');
const base = { botEnabled: true, groupEnabled: true, requestEnabled: true, quiet: false, quota: { limit: 500, used: 100 }, recipients: 30, reserve: 50 };
t('đủ điều kiện mới cho push', () => eq(L.pushDecision(base), { ok: true }));
t('thiếu bất kỳ công tắc nào → chặn', () =>
  eq([L.pushDecision({ ...base, botEnabled: false }).ok, L.pushDecision({ ...base, groupEnabled: false }).ok, L.pushDecision({ ...base, requestEnabled: false }).ok], [false, false, false]));
t('giờ yên lặng → chặn', () => eq(L.pushDecision({ ...base, quiet: true }).ok, false));
t('không đọc được hạn mức / số thành viên → chặn', () =>
  eq([L.pushDecision({ ...base, quota: { limit: null, used: null } }).ok, L.pushDecision({ ...base, recipients: null }).ok], [false, false]));
t('còn 70 tin, nhóm 30 người + dự trữ 50 → chặn', () => eq(L.pushDecision({ ...base, quota: { limit: 500, used: 430 } }).ok, false));
t('còn đúng 80 tin = 30 + 50 → cho phép', () => eq(L.pushDecision({ ...base, quota: { limit: 500, used: 420 } }).ok, true));

console.log('Giờ yên lặng');
t('22:00–06:00 qua nửa đêm', () => eq([L.isQuiet(23 * 60), L.isQuiet(5 * 60), L.isQuiet(9 * 60), L.isQuiet(13 * 60, '12:00', '14:00')], [true, true, false, true]));

console.log('Chữ ký webhook');
t('đúng chữ ký thì nhận, sai thì từ chối', () => {
  const secret = 'a'.repeat(32);
  const body = Buffer.from('{"events":[]}');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64');
  return eq([L.verifySignature(secret, body, sig), L.verifySignature(secret, body, sig.replace(/.$/, 'A')), L.verifySignature(secret, body, undefined), L.verifySignature('b'.repeat(32), body, sig)], [true, false, false, false]);
});

console.log('Thẻ LINE');
t('thẻ yêu cầu: nhãn nút ≤ 20 ký tự, dữ liệu nút ≤ 300, altText ≤ 400', () => {
  const f = L.requestFlex({ ...req(), title: 'x'.repeat(200), body: 'y'.repeat(3000), createdByName: 'Ngọc' }, NOW);
  const btns = f.contents.footer.contents;
  return btns.every((b) => b.action.label.length <= 20 && b.action.data.length <= 300 && b.action.displayText.length <= 300) && f.altText.length <= 400;
});
t('nút đọc được lại: Đã đọc, Tiến độ, Duyệt; dữ liệu lạ bị bỏ qua', () => {
  const f = L.requestFlex(req(), NOW);
  const a = L.approvalFlex({ id: 'p1', code: 'AB12', body: 'Nghỉ chiều', requesterName: 'An' });
  return eq(
    [L.parsePostback(f.contents.footer.contents[0].action.data), L.parsePostback(f.contents.footer.contents[1].action.data), L.parsePostback(a.contents.footer.contents[0].action.data), L.parsePostback('xyz'), L.parsePostback('{"a":"read"}')],
    [{ a: 'read', r: 'r1' }, { a: 'prog', r: 'r1' }, { a: 'apr', id: 'p1', d: 'ok' }, null, null],
  );
});
t('thẻ không chứa ký tự @ tag', () => !JSON.stringify(L.requestFlex(req(), NOW)).includes('"mention"'));

console.log('Xin duyệt');
t('chỉ quyết một lần, không tự duyệt cho mình', () => {
  const a = { status: 'pending', requesterKey: 'U1', requesterUid: 'u1' };
  return eq(
    [L.decide(a, 'U2', 'u2', 'ok'), L.decide(a, 'U1', null, 'ok'), L.decide(a, 'uid:u1', 'u1', 'no'), L.decide({ ...a, status: 'approved' }, 'U2', 'u2', 'no')],
    [{ ok: true, status: 'approved' }, { ok: false, reason: 'self' }, { ok: false, reason: 'self' }, { ok: false, reason: 'already' }],
  );
});

console.log('Công tắc nhóm');
t('mặc định bật hết trừ "chỉ quản lý tạo yêu cầu"; lệnh ứng với công tắc', () => {
  const f = L.withDefaults({ notes: false });
  return eq(
    [f.requests, f.notes, f.managersOnly, L.featureOf(L.parseCommand('/xacnhan a', NOW)), L.featureOf(L.parseCommand('/ghi ds', NOW)), L.featureOf(L.parseCommand('/id', NOW))],
    [true, false, false, 'ack', 'notes', null],
  );
});
t('mã ngắn không có ký tự dễ nhầm (I, O, 0, 1); mã liên kết 6 số', () => {
  const codes = Array.from({ length: 200 }, () => L.newCode(4));
  return codes.every((c) => L.CODE_RE.test(c) && !/[IO01]/.test(c)) && /^\d{6}$/.test(L.newLinkCode());
});

console.log('Hộp triển khai');
t('/xong là lệnh đọc ngay; "Tự thu" mặc định tắt', () => eq([L.parseCommand('/xong', NOW)?.kind, L.parseCommand('.Xong', NOW)?.kind, L.withDefaults({}).capture], ['flush', 'flush', false]));
t('số giữ đúng như tin gốc thì không gắn cờ (1.500.000 ↔ 1500000, 15/12 ↔ 15/12/2026, 17:00 ↔ 17h)', () =>
  eq(D.checkFacts('Giảm 1500000đ, hạn 15/12 lúc 17:00, giảm 20%', 'CTKM giảm 1.500.000 đ từ nay đến 15/12/2026, báo trước 17h. Ưu đãi 20%', ''), []));
t('số AI tự viết sai bị gắn cờ "missing"', () => eq(D.checkFacts('Giảm 25% cho Galaxy A56', 'Giảm 20% cho Galaxy A56', ''), [{ value: '25', level: 'missing' }]));
t('số chỉ có trong chữ đọc từ ảnh gắn cờ "image"', () => eq(D.checkFacts('Trả góp 0% kỳ hạn 12 tháng', 'Xem ảnh', 'TRẢ GÓP 0% KỲ HẠN 12 THÁNG'), [{ value: '0', level: 'image' }, { value: '12', level: 'image' }]));
t('mã chương trình lạ bị gắn cờ, mã đúng thì không', () => eq(D.checkFacts('Áp dụng mã CTKM2512 và SM-A566', 'mã ctkm2512 cho SM-A556', ''), [{ value: 'SM-A566', level: 'missing' }]));
t('số thứ tự một chữ số trong câu không gắn cờ (bước 1, 2)', () => eq(D.checkFacts('Bước 1 kiểm kệ, bước 2 chụp ảnh', 'Kiểm kệ rồi chụp ảnh', ''), []));
t('hạn: ngày + giờ VN → ms; thiếu giờ lấy 17:00; ngày sai / quá xa bỏ', () => {
  const a = D.dueOf('2026-12-12', '15:30', NOW);
  const b = D.dueOf('2026-12-12', null, NOW);
  return eq([L.hhmm(a), L.vnDay(a), L.hhmm(b), D.dueOf('12/12', null, NOW), D.dueOf('2028-01-01', null, NOW)], ['15:30', '2026-12-12', '17:00', null, null]);
});
t('gom tin: yên lặng 2 phút, hoặc chờ đã 10 phút, hoặc /xong', () =>
  eq([D.readyToRun({ firstAt: NOW - 60000, lastAt: NOW - 60000 }, NOW), D.readyToRun({ firstAt: NOW - 3 * MIN, lastAt: NOW - 2 * MIN }, NOW), D.readyToRun({ firstAt: NOW - 11 * MIN, lastAt: NOW - 5000 }, NOW), D.readyToRun({ firstAt: NOW, lastAt: NOW, flush: true }, NOW)], [false, true, true, true]));
t('kết quả AI → nháp: nguồn, hạn, cờ, trùng; ảnh bị bỏ sót vẫn giữ lại thành nháp riêng', () => {
  const it = (o) => ({ id: 'x', storeCode: '1234', src: 'dm', chatId: 'U1', chatName: 'Chuyển tiếp', byKey: 'U1', byName: 'QL', at: NOW, status: 'pending', ...o });
  const items = [it({ kind: 'text', text: 'Triển khai CTKM Tết: giảm 10% tivi, báo cáo trưng bày trước 15h 12/12' }), it({ kind: 'image', path: 'library/1234/a.jpg', url: 'u1', mime: 'image/jpeg' }), it({ kind: 'text', text: 'ok' }), it({ kind: 'image', path: 'library/1234/b.jpg', url: 'u2', mime: 'image/jpeg' })];
  const digest = {
    items: [{ sourceIds: [1, 2], category: 'campaign', asTask: true, title: 'CTKM Tết tivi giảm 10%', summary: 'Giảm 15% tivi.', actions: ['Báo cáo trưng bày trước 15h'], dueDate: '2026-12-12', dueTime: '15:00', audience: 'all', brand: null, duplicateOf: 'D:old1' }],
    skipped: [3],
    imageText: [{ n: 2, text: 'TẾT SALE 10%' }],
  };
  const r = D.draftsFrom(digest, { storeCode: '1234', runId: 'r1', model: 'claude-haiku-5-5', now: NOW, items, recent: [{ id: 'old1', title: 'CTKM Tết' }] });
  const [a, b] = r.drafts;
  return eq(
    [r.drafts.length, a.kind, a.sources.map((s) => s.n), L.hhmm(a.dueAt), a.flags, a.duplicateOf, b.title, b.sources.map((s) => s.n), [...r.skipped]],
    [2, 'task', [1, 2], '15:00', [{ value: '15', level: 'missing' }], { id: 'old1', title: 'CTKM Tết' }, 'Ảnh / tệp chưa phân loại', [4], [3]],
  );
});
t('chi phí ước tính theo mô hình (đồng)', () => eq([D.costVnd('claude-haiku-5-5', 1e6, 0), D.costVnd('claude-sonnet-5-5', 0, 1e6)], [2600, 260000]));

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
