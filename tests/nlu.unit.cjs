// Kiểm thử trợ lý Bot LINE (hiểu câu tự nhiên, số tiền, lời khen): node tests/nlu.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, '../functions/src/lineBot/nlu.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const N = m.exports;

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
// 09:38 Thứ 6, 11/12/2026 giờ Việt Nam
const NOW = Date.UTC(2026, 11, 11, 2, 38);
const VN = 7 * 3600000;
const at = (ms) => new Date(ms + VN).toISOString().slice(0, 16).replace('T', ' ');
const U = (s) => N.understand(s, NOW);

console.log('Số tiền');
const amt = (s) => N.findAmounts(N.foldKeep(s).f).map((a) => a.value);
t('25.450.000 · 25,450,000 · 25450000', () => eq([amt('25.450.000'), amt('25,450,000'), amt('25450000')], [[25450000], [25450000], [25450000]]));
t('25tr5 · 25,5tr · 25.5 triệu · 25 củ', () => eq([amt('25tr5'), amt('25,5tr'), amt('25.5 triệu'), amt('25 củ')], [[25500000], [25500000], [25500000], [25000000]]));
t('25tr450 · 850k · 850 nghìn · 1ty2 · 1,2 tỷ', () => eq([amt('25tr450'), amt('850k'), amt('850 nghìn'), amt('1ty2'), amt('1,2 tỷ')], [[25450000], [850000], [850000], [1200000000], [1200000000]]));
t('"DT 25tr5, hoàn thành…" vẫn đọc 25,5 triệu', () => eq(amt('DT 25tr5, hoàn thành 102%'), [25500000]));
t('"25tr 3 máy" không ghép 3 vào số tiền', () => eq(amt('25tr 3 máy'), [25000000]));
t('số quá nhỏ / quá lớn bỏ qua', () => eq([amt('50k'), amt('9 tỷ')], [[], []]));

console.log('Báo cáo bán hàng');
t('tin app tạo: 💰 Doanh thu: 25,5 Tr', () => eq(N.findSales('📊 BÁO CÁO KHAI THÁC\n👤 Hoa · Kho 910\n💰 Doanh thu: 25,5 Tr\n🧾 Tổng: 3 món'), { amount: 25500000, source: 'app' }));
t('chữ đọc từ ảnh: lấy dòng doanh thu, % chỉ tiêu', () => {
  const ocr = 'BÁO CÁO DOANH THU NGÀY 12/12\nNhân viên: Nguyễn Thị Hoa\n\nSiêu thị ĐMX 910\n\nDoanh thu thực 25.450.000\nTrả góp 12.000.000\nTivi Samsung 55" 1\nPhụ kiện 650.000\n% hoàn thành chỉ tiêu 112%';
  return eq(N.findSales(ocr), { amount: 25450000, source: 'text', pct: 112 });
});
t('"DT 25tr5" · "dt 25.5" · "bán được 18 triệu rồi"', () => eq([N.findSales('DT 25tr5').amount, N.findSales('dt 25.5').amount, N.findSales('hôm nay bán được 18 triệu rồi').amount], [25500000, 25500000, 18000000]));
t('"bán được 3 đt" (điện thoại) không phải doanh thu', () => eq(N.findSales('nay bán được 3 đt 1 tivi'), null));
t('"doanh thu 15h nay" không hiểu thành 15 triệu', () => eq(N.findSales('nhớ gửi doanh thu 15h nay'), null));
t('câu thường không có số không phải báo cáo', () => eq(N.findSales('doanh thu hôm nay thế nào'), null));

console.log('Nhắc việc');
t('"nhắc tôi 15h gọi khách Lan"', () => { const i = U('nhắc tôi 15h gọi khách Lan'); return eq([i.kind, at(i.at), i.title], ['remind', '2026-12-11 15:00', 'gọi khách Lan']); });
t('"30 phút nữa nhắc em kiểm kho" (nhắc ở đầu câu sau)', () => { const i = U('nhắc em 30 phút nữa kiểm kho nhé'); return eq([i.kind, i.at - NOW, i.title], ['remind', 30 * 60000, 'kiểm kho']); });
t('"nhắc tôi 9h sáng mai họp" · "nhac toi 3h chieu thu 7 nop bao cao"', () => {
  const a = U('nhắc tôi 9h sáng mai họp đầu tuần');
  const b = U('nhac toi 3h chieu thu 7 nop bao cao');
  return eq([at(a.at), a.title, at(b.at), b.title], ['2026-12-12 09:00', 'họp đầu tuần', '2026-12-12 15:00', 'nop bao cao']);
});
t('"tôi" không bị hiểu là "tối": "nhắc tôi 8h gọi điện"', () => eq(at(U('nhắc tôi 8h gọi điện').at), '2026-12-11 20:00'));
t('"nhắc tôi 8h tối gọi điện" · "nhắc tôi tối nay chốt sổ"', () => eq([at(U('nhắc tôi 8h tối gọi điện').at), at(U('nhắc tôi tối nay chốt sổ').at)], ['2026-12-11 20:00', '2026-12-11 19:00']));
t('"nhắc tôi 2 tiếng rưỡi nữa" · "17:30 20/12"', () => eq([U('nhắc tôi 2 tiếng rưỡi nữa uống thuốc').at - NOW, at(U('nhắc tôi 17:30 20/12 kiểm kê').at)], [150 * 60000, '2026-12-20 17:30']));
t('"nhắc tôi mua 1 gói mì" thiếu giờ → hỏi lại', () => eq(U('nhắc tôi mua 1 gói mì').kind, 'remindAsk'));

console.log('Xin nghỉ');
t('"mai em xin nghỉ vì đi khám"', () => eq(U('mai em xin nghỉ vì đi khám'), { kind: 'leave', date: '2026-12-12', reason: 'đi khám' }));
t('"xin off thứ 7" · "cho em nghỉ ngày 20/12 do về quê"', () => eq([U('xin off thứ 7'), U('cho em nghỉ ngày 20/12 do về quê')], [{ kind: 'leave', date: '2026-12-12', reason: '' }, { kind: 'leave', date: '2026-12-20', reason: 'về quê' }]));
t('"em xin nghỉ chủ nhật bị ốm" giữ chữ "bị"', () => eq(U('em xin nghỉ chủ nhật bị ốm'), { kind: 'leave', date: '2026-12-13', reason: 'bị ốm' }));
t('"ngày mốt em xin nghỉ" ≠ "một"', () => eq([U('ngày mốt em xin nghỉ').date, U('mốt em xin nghỉ').date], ['2026-12-13', '2026-12-13']));
t('"em nghĩ là..." (suy nghĩ) không phải xin nghỉ', () => eq(U('em nghĩ là mai trời mưa').kind !== 'leave', true));
t('thiếu ngày → hỏi lại', () => eq(U('em xin nghỉ phép').kind, 'leaveAsk'));

console.log('Phân ca · việc · sản phẩm · chào');
t('"ca của tôi tuần này" · "mai em làm ca gì"', () => eq([U('ca của tôi tuần này'), U('mai em làm ca gì')], [{ kind: 'myShift', date: '2026-12-11', week: true }, { kind: 'myShift', date: '2026-12-12', week: false }]));
t('"lịch làm tuần sau"', () => eq(U('lịch làm tuần sau'), { kind: 'myShift', date: '2026-12-14', week: true }));
t('"cà phê" không phải ca làm', () => eq(U('mai tôi uống cà phê').kind !== 'myShift', true));
t('"việc của tôi" · "hôm nay còn việc gì"', () => eq([U('việc của tôi').kind, U('hôm nay còn việc gì không bot').kind], ['myTasks', 'myTasks']));
t('"sp 123456" · "mã SM-A556" · mã vạch trần', () => eq([U('sp 123456'), U('mã SM-A556'), U('8935244812345')], [{ kind: 'product', code: '123456' }, { kind: 'product', code: 'SM-A556' }, { kind: 'product', code: '8935244812345' }]));
t('chào · cảm ơn · giúp · không hiểu', () => eq([U('chào bot').kind, U('cảm ơn nha').kind, U('bot làm được gì').kind, U('trời đẹp quá').kind], ['greet', 'thanks', 'help', 'unknown']));
t('"bot ơi DT 25tr" vẫn là báo cáo', () => eq(U('bot ơi DT 25tr').kind, 'sales'));

console.log('Lời khen');
const base = { name: 'Nguyễn Thị Hoa', amount: 25450000, hour: 15, seed: 3 };
t('gọi tên thân mật + số tiền', () => { const s = N.praiseText(base); return /Hoa/.test(s) && /25,45 triệu/.test(s) && !/Nguyễn/.test(s); });
t('đổi câu theo seed (không lặp một mẫu)', () => new Set([1, 2, 3, 4, 5, 6, 7].map((seed) => N.praiseText({ ...base, seed }))).size >= 4);
t('vượt chỉ tiêu, người đầu tiên, dẫn đầu', () => { const s = N.praiseText({ ...base, pct: 112, first: true, rank: 1 }); return /112%/.test(s) && /đầu tiên|sớm nhất/.test(s) && /dẫn đầu/.test(s); });
t('chỉ nói hạng của chính người đó khi trong top 3', () => eq([/top 3/.test(N.praiseText({ ...base, rank: 3 })), /top|hạng/.test(N.praiseText({ ...base, rank: 7 }))], [true, false]));
t('tối thì chúc nghỉ ngơi', () => /nghỉ ngơi|mai chiến/.test(N.praiseText({ ...base, hour: 21 })));

console.log('Rủ qua chat riêng lấy mã PMH');
const hints = [0, 1, 2, 3].map((seed) => N.privateHintText('910_HOA_123', 'Bot 910', 'https://line.me/x', seed));
t('4 câu khác nhau, câu nào cũng đủ tên, chat riêng, "tk", tên bot, đường dẫn', () => new Set(hints).size === 4 && hints.every((s) => ['@910_HOA_123', 'chat riêng', '"tk"', 'Bot 910', 'https://line.me/x'].every((x) => s.includes(x))));
t('chưa có đường dẫn thì bỏ dòng 👉', () => !N.privateHintText('Hoa', 'bot', '', 1).includes('👉'));

console.log('Chat riêng: câu nào để Claude trả lời');
const NOW_AI = Date.UTC(2026, 11, 22, 3, 0);
for (const s of ['giúp em viết tin nhắn chào khách mua tivi', 'khách chốt 15tr mà chê đắt thì sao?', 'làm gì khi khách bảo để suy nghĩ thêm', 'nhắc tôi gọi khách', 'em xin nghỉ', 'hôm nay có việc gì vui kể nghe cho đỡ buồn ngủ đi bot', 'máy lạnh inverter là gì', 'chào bot', 'cảm ơn nha'])
  t(`Claude: ${s}`, () => N.wantsAI(s, NOW_AI) === true);
for (const s of ['giúp', 'Hướng dẫn', 'bot làm được gì?', 'việc của tôi', 'ca của tôi tuần này', 'nhắc tôi 15h gọi khách Lan', 'mai em xin nghỉ vì đi khám', 'sp 123456', 'DT 25tr5', 'bán được 18 triệu'])
  t(`làm ngay, không gọi AI: ${s}`, () => N.wantsAI(s, NOW_AI) === false);

console.log(`\n${pass} đạt, ${fail} lỗi`);
process.exit(fail ? 1 : 0);
