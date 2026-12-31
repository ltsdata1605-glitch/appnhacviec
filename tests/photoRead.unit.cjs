/* Tự kiểm tra ảnh điểm danh: đọc ngày mua, tên người gửi, mã đơn từ chữ máy đọc được (logic thuần, không cần emulator).
 * Chạy: npm --prefix functions run build && node tests/photoRead.unit.cjs
 */
const R = require('../functions/lib/photoRead.js');
let pass = 0, fail = 0;
const eq = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, '\n      có  ', g, '\n      cần ', w); } };
const D = '2026-12-30';
const date = (t, day = D) => R.checkDate(R.dropStamps(t), day);
const name = (t, n, others = []) => R.checkName(R.dropStamps(t), n, others);
const codes = (t) => R.findCodes(R.dropStamps(t));

console.log('Ngày mua');
eq('ngày/tháng/năm có nhãn', date('Ngày đặt: 14:20 30/12/2026'), { date: 'ok' });
eq('nhãn ở dòng trên', date('Thời gian mua\n30/12/2026 09:15'), { date: 'ok' });
eq('năm-tháng-ngày', date('Date: 2026-12-30 08:01'), { date: 'ok' });
eq('gạch ngang, năm 2 số', date('In lúc 30-12-26 10:05'), { date: 'ok' });
eq('dấu chấm', date('Ngày bán 30.12.2026'), { date: 'ok' });
eq('viết bằng chữ', date('Ngày 30 tháng 12 năm 2026'), { date: 'ok' });
eq('kiểu Th12', date('30 Th12, 2026 • 20:11'), { date: 'ok' });
eq('tiếng Anh', date('Paid on Dec 30, 2026'), { date: 'ok' });
eq('tiếng Anh, ngày đứng trước', date('30 Dec 2026 10:11'), { date: 'ok' });
eq('chỉ có ngày/tháng kèm giờ', date('14:20 30/12'), { date: 'ok' });
eq('giờ dính liền ngày', date('Thời gian: 14:2030/12/2026'), { date: 'ok' });
eq('máy đọc nhầm O và l', date('Ngày: 3O/l2/2026'), { date: 'ok' });
eq('hình cũ', date('Ngày đặt: 14:20 28/12/2026'), { date: 'wrong', seen: '2026-12-28' });
eq('hình cũ năm trước', date('Ngày mua 30/12/2025'), { date: 'wrong', seen: '2025-12-30' });
eq('mua hôm qua, giao hôm nay: vẫn là hình cũ', date('Ngày đặt: 29/12/2026\nGiao dự kiến: 30/12/2026'), { date: 'wrong', seen: '2026-12-29' });
eq('hoá đơn cũ in lại hôm nay: xét ngày bán', date('Ngày bán: 28/12/2026\nNgày in: 30/12/2026 09:00'), { date: 'wrong', seen: '2026-12-28' });
eq('mua hôm nay, giao ngày mai', date('Đặt lúc 30/12/2026 07:10\nNhận hàng: 31/12/2026'), { date: 'ok' });
eq('đơn cũ hoàn thành hôm nay: vẫn là hình cũ', date('Thời gian đặt hàng 21-12-2026 14:20\nThời gian hoàn thành 30-12-2026 09:00'), { date: 'wrong', seen: '2026-12-21' });
eq('đơn cũ nhận hàng, cập nhật hôm nay', date('Ngày đặt: 25/12/2026\nĐã nhận hàng: 30/12/2026\nCập nhật lúc 30/12/2026'), { date: 'wrong', seen: '2026-12-25' });
eq('chỉ có ngày hoàn thành', date('Giao dịch hoàn tất\n30/12/2026 14:20'), { date: 'ok' });
eq('bảo hành, hạn dùng không phải ngày mua', date('Bảo hành đến 30/12/2026\nHSD: 30/12/2026'), { date: 'none' });
eq('chương trình áp dụng tới ngày', date('Khuyến mãi áp dụng đến 30/12/2026\nNgày mua: 12/12/2026'), { date: 'wrong', seen: '2026-12-12' });
eq('không có ngày', date('Tủ lạnh Samsung 300L\nGiá 7.990.000đ'), { date: 'none' });
eq('1/2, 24/7, số điện thoại, tiền không phải ngày', date('Giảm 1/2 giá\nHỗ trợ 24/7\n1900 232 461\n12.300.000'), { date: 'none' });
eq('ngày không có thật', date('Ngày 31/02/2026'), { date: 'none' });
eq('ngày/tháng của năm trước khi qua năm mới', date('14:20 31/12', '2027-01-01'), { date: 'wrong', seen: '2026-12-31' });

console.log('Chiều của chữ, vùng chữ');
{
  // Trang chữ giả: 12 dòng nét mảnh trong tờ giấy, nghiêng deg độ theo chiều kim đồng hồ; quanh tờ giấy là viền tối rộng
  const page = (deg, side) => {
    const [w, h] = [400, 400];
    const g = new Uint8Array(w * h).fill(235);
    const a = (deg * Math.PI) / 180;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [dx, dy] = [x - 200, y - 200];
        let u = dx * Math.cos(a) + dy * Math.sin(a);
        let v = dy * Math.cos(a) - dx * Math.sin(a);
        if (side) [u, v] = [v, -u];
        const edge = Math.max(Math.abs(u), Math.abs(v));
        if (edge > 130 && edge < 155) g[y * w + x] = 60;
        else if (Math.abs(u) < 90 && Math.abs(v) < 96 && ((v % 16) + 16) % 16 < 3 && ((Math.floor(u) % 7) + 7) % 7 < 5) g[y * w + x] = 40;
      }
    return [R.inkMask(g, w, h), w, h];
  };
  const near = (t, deg, side) => t.side === side && Math.abs(t.angle - deg) <= 1;
  eq('chữ thẳng, nghiêng hai phía', [0, 7, -12].map((d) => near(R.textTilt(...page(d, false)), d, false)), [true, true, true]);
  eq('ảnh chụp ngang', [0, 5, -8].map((d) => near(R.textTilt(...page(d, true)), d, true)), [true, true, true]);
  const b = R.textBox(...page(0, false));
  eq('khung ôm vùng chữ, bỏ viền giấy', [b.x > 0.17 && b.x < 0.29, b.x + b.w > 0.71 && b.x + b.w < 0.83, b.h < 0.62], [true, true, true]);
  const blank = [new Uint8Array(10000), 100, 100];
  eq('ảnh không có chữ: để nguyên', [R.textTilt(...blank), R.textBox(...blank)], [{ angle: 0, side: false }, { x: 0, y: 0, w: 1, h: 1 }]);
}

console.log('Tên người gửi');
eq('đúng tên', name('Khách hàng: Nguyễn Thị Lan', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('không dấu, chữ hoa', name('NGUYEN THI LAN - 0901', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('dính chữ', name('KH: NGUYENTHI LAN', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('đảo họ tên', name('Lan Nguyễn Thị', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('xuống dòng giữa tên', name('Người mua: Nguyễn Thị\nLan', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('máy đọc sai một chữ cái', name('Khách: Nguyên Thl Lan', 'Nguyễn Thị Lan'), { name: 'ok' });
eq('tên người khác', name('Khách hàng: Trần Văn Bình', 'Nguyễn Thị Lan'), { name: 'none' });
eq('tên đồng nghiệp cùng kho', name('Khách hàng: Trần Văn Bình', 'Nguyễn Thị Lan', ['Lê Hoa', 'Trần Văn Bình']), { name: 'other', who: 'Trần Văn Bình' });
eq('gần giống tên đồng nghiệp thì không châm chước', name('KH: Lê Hoàng Nam', 'Lê Hoành Nam', ['Lê Hoàng Nam']), { name: 'other', who: 'Lê Hoàng Nam' });
eq('cùng họ đệm, khác tên', name('Khách: Nguyễn Thị Lam', 'Nguyễn Thị Lan'), { name: 'none' });
eq('các chữ rải rác không phải tên', name('Lan can\nThị trường\nNguyễn Trãi', 'Nguyễn Thị Lan'), { name: 'none' });

console.log('Dấu app đóng trên ảnh');
const stamp = '14:20 30/12/2026\nNgười chụp: Nguyễn Thị Lan\nKho 910 · Sóc Trăng';
eq('bỏ giờ và tên trong dấu cũ', [date(stamp), name(stamp, 'Nguyễn Thị Lan')], [{ date: 'none' }, { name: 'none' }]);
eq('giữ nội dung hoá đơn', date('Ngày mua: 28/12/2026\n' + stamp), { date: 'wrong', seen: '2026-12-28' });

console.log('Mã đơn');
eq('mã đơn hàng', codes('Mã đơn hàng: 2512300012345'), ['2512300012345']);
eq('mã có chữ và gạch', codes('Số hoá đơn: HD-910-004521'), ['HD910004521']);
eq('dấu #', codes('Đơn hàng #88120345'), ['88120345']);
eq('mã ở dòng dưới', codes('Mã giao dịch\nFT26364778812'), ['FT26364778812']);
eq('mã số thuế, điện thoại, ngày không phải mã đơn', codes('MST: 0303217354\nĐT: 0901234567\nHoá đơn 30/12/2026'), []);
eq('mã khác hẳn: hai đơn khác nhau', R.codesDiffer(['2512300012345'], ['2512300099871']), true);
eq('đọc nhầm một số: chưa kết luận là khác', R.codesDiffer(['2512300012345'], ['2512300012346']), false);

console.log('Trạng thái ảnh');
const cfg = { date: true, dup: true, name: true };
const ph = { path: 'rollcallProofs/910/r/u/a-b.1.jpg' };
const st = (p, c = cfg) => R.photoState(c, { photos: [ph], ...p }, ph);
const k = R.photoKey(ph);
eq('không bật mục nào', st({}, null), 'ok');
eq('chưa kiểm tra', st({}), 'checking');
eq('đủ ba mục đạt', st({ checks: { [k]: { date: 'ok', dup: 'ok', name: 'ok' } } }), 'ok');
eq('một mục sai', st({ checks: { [k]: { date: 'ok', dup: 'dup', name: 'ok' } } }), 'bad');
eq('mục sai đã tắt thì không tính', st({ checks: { [k]: { date: 'ok', dup: 'dup', name: 'ok' } } }, { date: true }), 'ok');
eq('người phụ trách chấp nhận', st({ checks: { [k]: { date: 'none' } }, accepted: { [k]: { uid: 'x' } } }), 'ok');
eq('không mở được ảnh', st({ checks: { [k]: { error: true } } }), 'bad');

console.log(`\nĐạt ${pass}, hỏng ${fail}`);
process.exit(fail ? 1 : 0);
