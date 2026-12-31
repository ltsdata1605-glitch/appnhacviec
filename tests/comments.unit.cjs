// Gợi ý bình luận: bộ lọc câu và điều kiện viết lại (phần thuần, không cần Emulator, không gọi mạng):
//   npm --prefix functions run build && node tests/comments.unit.cjs
const C = require('../functions/lib/commentCore.js');
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(ok ? '  ✓' : '  ✗', name, ok ? '' : `${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
};

console.log('Nhận link');
eq('TikTok', ['https://www.tiktok.com/@a/video/1', 'https://vt.tiktok.com/ZSabc/', 'https://m.tiktok.com/v/1'].map(C.socialOf), ['tiktok', 'tiktok', 'tiktok']);
eq('Facebook', ['https://www.facebook.com/reel/1', 'https://fb.watch/abc', 'https://m.facebook.com/x'].map(C.socialOf), ['facebook', 'facebook', 'facebook']);
eq('Không nhận tên miền giả, link khác, không phải http', ['https://tiktok.com.evil.vn/a', 'https://nottiktok.com/a', 'https://youtu.be/x', 'ftp://tiktok.com/a', 'abc', undefined].map(C.socialOf), [null, null, null, null, null, null]);
eq('Link nằm trong nội dung việc', C.clipLink({ id: 'a', text: 'Xem https://fb.watch/abc nha' }), 'https://fb.watch/abc');
eq('“Clip 1” không phải thông tin, nội dung thật thì giữ', ['Clip 1', 'clip số 2', 'Video 3', 'Bình luận clip tủ lạnh', 'Mở link và xem nội dung'].map((text) => C.itemWords({ id: 'a', text })), ['', '', '', 'Bình luận clip tủ lạnh', '']);

console.log('Giọng nhân viên: nhận');
const src = 'Tủ lạnh 2 cánh 300 lít, giá 6tr990, trả góp 0%, tặng nồi cơm';
for (const t of [
  'Nhiều a/c hỏi trả góp cần giấy tờ gì, ib em chỉ cho nhanh nha 😄',
  'Clip kho em quay đó, ai ở gần ghé xem trực tiếp cho dễ chọn ạ',
  'Nhà đông người thì hỏi em lựa mẫu lớn hơn nha mn',
  'Mẫu 300 lít này bên em trưng bày sẵn, qua mở thử cánh tủ nha',
  'Giá 6tr990 bên em đang để đó, trả góp 0% ib em làm hồ sơ cho',
  'Tủ có tốn điện ko thì nhắn em, em tính thử theo nhà mình luôn',
]) eq(t, C.badReason(t, src), null);

console.log('Đóng vai khách: bỏ');
for (const t of [
  'Shop ơi tủ này còn hàng ko ạ',
  'Cho em hỏi mẫu này giá sao ạ, em cảm ơn',
  'Em mới mua ở bên em tuần trước, xài êm lắm',
  'Nhà mình đang dùng con này, bên em tư vấn nhiệt tình',
  'Xin giá với shop em ơi',
  'Có giao về tỉnh không shop, nhắn em với',
  'Mình đang tính mua cho mẹ, ib em nha',
  'Mua ở shop này rồi, hài lòng, cho em năm sao',
]) eq(t, C.badReason(t, src), 'buyer');
eq('Không lộ vai nhân viên (khen như khách quen)', C.badReason('Tủ này đẹp ghê, làm lạnh nhanh cực kỳ luôn', src), 'staff');

console.log('Bịa thông tin: bỏ');
eq('Giá không có trong mô tả', C.badReason('Giá có 5tr490 thôi nha mn, ib em chốt liền', src), 'number');
eq('Số điện thoại', C.badReason('Gọi em số 0901234567 em tư vấn nha', src), 'number');
eq('Khuyến mãi không có trong mô tả', C.badReason('Bên em đang giảm giá mạnh, ghé liền nha mn', src), 'claim');
eq('Quà có trong mô tả thì được', C.badReason('Mua tủ này bên em tặng nồi cơm luôn nha mn', src), null);
eq('Không có mô tả: không được nói trả góp 0%', C.badReason('Trả góp 0% ib em làm hồ sơ cho nha', ''), 'number');
eq('Link, gắn tên, hashtag', ['Xem thêm ở https://x.vn, hỏi em nha', '@lan hỏi em nha chị ơi', 'Hỏi em nha mn #tulanh'].map((t) => C.badReason(t, src)), ['link', 'link', 'link']);

console.log('Không trùng');
const used = new Set(), a = [], b = [];
const drop = C.takeGood(['1. Hỏi em lựa mẫu hợp nhà mình nha', '"Hỏi em lựa mẫu hợp nhà mình nha!!"', 'Hoi em lua mau hop nha minh nha 😄', 'Hỏi em lựa mẫu hợp nhà mình nha mn', 'Bảo hành ở đâu thì nhắn em chỉ cho ạ'], src, a, used, 10);
eq('Bỏ câu giống nhau (khác dấu, biểu tượng, dấu câu) và câu chỉ khác một chữ', [a, drop], [['Hỏi em lựa mẫu hợp nhà mình nha', 'Bảo hành ở đâu thì nhắn em chỉ cho ạ'], { dup: 3 }]);
C.takeGood(['Bảo hành ở đâu thì nhắn em chỉ cho ạ', 'Giao lắp ra sao hỏi em nói kỹ cho nha'], src, b, used, 10);
eq('Câu đã giao ở link khác không giao lại', b, ['Giao lắp ra sao hỏi em nói kỹ cho nha']);
const few = [];
C.takeGood(['Hỏi em về trả góp nha cả nhà ơi', 'Cần đo chỗ đặt tủ thì gửi em xem giúp'], src, few, new Set(), 1);
eq('Đủ số câu thì dừng', few.length, 1);

console.log('Khi nào viết');
const it = (o = {}) => ({ id: 'i1', text: 'Clip 1', link: 'https://fb.watch/a', ...o });
const rc = (o = {}) => ({ comments: true, audience: { type: 'all' }, items: [it()], ...o });
eq('Tạo mới có bật', C.wantsComments(rc(), null), { fresh: false });
eq('Không bật, đã đóng, không có link TikTok hay Facebook', [C.wantsComments(rc({ comments: false }), null), C.wantsComments(rc({ closed: true }), null), C.wantsComments(rc({ items: [it({ link: 'https://youtu.be/x' })] }), null)], [null, null, null]);
eq('Người khác vừa xong, sửa tiêu đề: không viết lại', C.wantsComments(rc({ doneBy: { a: 1 }, title: 'x', updatedAt: 5 }), rc()), null);
eq('Đổi mô tả clip, đổi người nhận, vừa bật', [C.wantsComments(rc({ items: [it({ clip: 'Máy giặt' })] }), rc()), C.wantsComments(rc({ audience: { type: 'role', value: 'pg' } }), rc()), C.wantsComments(rc(), rc({ comments: false }))], [{ fresh: false }, { fresh: false }, { fresh: false }]);
eq('Bấm viết thêm, bấm viết lại', [C.wantsComments(rc({ commentsAsk: 9 }), rc()), C.wantsComments(rc({ commentsFresh: 9 }), rc())], [{ fresh: false }, { fresh: true }]);

console.log('Lời nhắc');
const p = C.commentPrompt({ text: '', clip: 'Tủ lạnh', caption: 'Xả hàng cuối năm' }, 12, ['Câu cũ']);
eq('Có số câu, mô tả, câu cần tránh', [/Viết 12 bình luận/.test(p), p.includes('Quản lý ghi: Tủ lạnh'), p.includes('Mô tả đăng kèm clip: Xả hàng cuối năm'), p.includes('- Câu cũ')], [true, true, true, true]);

console.log(`\nĐạt ${pass}, hỏng ${fail}`);
process.exit(fail ? 1 : 0);
