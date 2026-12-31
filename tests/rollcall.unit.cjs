// Kiểm thử cách tính số ảnh tối thiểu của điểm danh (logic thuần, không cần Emulator):
//   node tests/rollcall.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, '../src/lib/rollcall.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent', define: { 'import.meta.env': '{}' } });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const R = m.exports;

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(ok ? '  ✓' : '  ✗', name, ok ? '' : `${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`);
};
const pics = (n, item) => Array.from({ length: n }, () => ({ url: 'x', ...(item ? { item } : {}) }));
const item = (id, min) => ({ id, text: id, ...(min ? { requirePhoto: true, minPhotos: min } : {}) });

// Điểm danh tạo từ bản cũ: chỉ có requirePhoto, chưa có minPhotos
const old = { id: 'i1', text: 'a', requirePhoto: true };
eq('Bản cũ bật Cần ảnh: tối thiểu 1, tối đa 3 ảnh', [R.minPhotosOf(old), R.itemPhotoMax(old)], [1, 3]);
eq('Bản cũ bắt buộc ảnh chung: cần 1, tối đa 6 ảnh', [R.generalPhotosLeft({ items: [item('i1')], requirePhoto: true }, null), R.generalPhotoMax({ requirePhoto: true })], [1, 6]);
eq('Bản cũ có việc cần ảnh: ảnh của việc đã đủ mức chung', R.generalPhotosLeft({ items: [old], requirePhoto: true }, null), 0);
eq('Còn số nhưng đã tắt yêu cầu ảnh: không cần ảnh', R.minPhotosOf({ requirePhoto: false, minPhotos: 4 }), 0);

const it3 = item('i1', 3);
eq('Việc cần 3 ảnh, có 2 ảnh đúng việc và 1 ảnh chung: thiếu 1', R.itemPhotosLeft(it3, { photos: [...pics(2, 'i1'), ...pics(1)] }), 1);
eq('Ảnh đã dọn theo thời hạn lưu: coi như đủ', [R.needsItemPhoto(it3, { photos: [], photosPurged: true }), R.generalPhotosLeft({ items: [it3], requirePhoto: true, minPhotos: 5 }, { photos: [], photosPurged: true })], [false, 0]);

const rc = { items: [it3, item('i2')], requirePhoto: true, minPhotos: 5 };
eq('Mức chung 5, việc 1 cần 3: còn phải gửi 2 ảnh chung', [R.generalPhotosLeft(rc, null), R.generalPhotosLeft(rc, { photos: pics(3, 'i1') }), R.generalPhotosLeft(rc, { photos: [...pics(4, 'i1'), ...pics(1)] })], [2, 2, 0]);
const ticks = { i1: 1, i2: 1 };
eq('Hoàn tất khi đủ 5 ảnh', [R.completeNow(rc, ticks, { photos: pics(4, 'i1') }), R.completeNow(rc, ticks, { photos: pics(5, 'i1') })], [false, true]);
eq('Đã tích mà thiếu ảnh: việc đó chưa tính', Object.keys(R.itemsOf(rc, 'u', { items: ticks, photos: pics(2, 'i1') })), ['i2']);

// 10 việc, mỗi việc 10 ảnh = đúng 100 ảnh: ảnh dư không được chiếm chỗ của ảnh bắt buộc
const full = { items: Array.from({ length: 10 }, (_, i) => item(`i${i}`, 10)) };
eq('Kín 100 ảnh bắt buộc: không cho gửi dư, vẫn gửi đủ được mọi việc', [R.photoRoom(full, [], 'i0'), R.photoRoom(full, pics(10, 'i0'), 'i0'), R.photoRoom(full, pics(10, 'i0'), 'i9'), R.photoRoom(full, [])], [10, 0, 10, 0]);
eq('Bình thường được gửi dư 2 ảnh so với tối thiểu', R.photoRoom(rc, pics(3, 'i1'), 'i1'), 2);

// Bật tự kiểm tra ảnh: chỉ ảnh đạt (hoặc được chấp nhận) mới tính vào số ảnh tối thiểu
const chk = { items: [item('i1', 2)], requirePhoto: true, minPhotos: 2, photoCheck: { dup: true } };
const shot = (k) => ({ url: 'x', item: 'i1', path: `a/${k}.jpg` });
const sent = (checks, keys = Object.keys(checks), over = {}) => ({ items: { i1: 5 }, photos: keys.map(shot), checks, ...over });
const okd = { dup: 'ok' }, dupd = { dup: 'dup' };
const state = (p) => { const it = R.itemsOf(chk, 'u', p); return [!!it.i1, R.completeNow(chk, it, p)]; };
eq('Tự kiểm tra: đủ 2 ảnh đạt là xong', state(sent({ a: okd, b: okd })), [true, true]);
eq('Tự kiểm tra: 1 đạt, 1 trùng: chưa xong', state(sent({ a: okd, b: dupd })), [false, false]);
eq('Tự kiểm tra: ảnh đang kiểm tra chưa tính', state(sent({ a: okd }, ['a', 'b'])), [false, false]);
eq('Tự kiểm tra: ảnh trùng được chấp nhận thì tính', state(sent({ a: okd, b: dupd }, ['a', 'b'], { accepted: { b: { uid: 'q' } } })), [true, true]);
eq('Tự kiểm tra: ảnh đã dọn, có ảnh chưa đạt thì không coi là đủ', [state(sent({ a: okd, b: dupd }, ['a', 'b'], { photosPurged: true })), state(sent({ a: okd }, ['a'], { photosPurged: true }))], [[false, false], [true, true]]);
eq('Ảnh chưa đạt không chiếm chỗ: 4 ảnh trùng vẫn gửi thêm được 4 ảnh', R.photoRoomOf(chk, sent({ a: dupd, b: dupd, c: dupd, d: dupd }), 'i1'), 4);
eq('Không bật tự kiểm tra: giữ cách tính cũ', R.photoRoomOf({ ...chk, photoCheck: {} }, sent({ a: dupd, b: dupd }), 'i1'), 2);

console.log(`\nĐạt ${pass}, hỏng ${fail}`);
process.exit(fail ? 1 : 0);
