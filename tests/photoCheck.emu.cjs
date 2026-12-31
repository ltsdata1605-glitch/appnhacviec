/* Điểm danh: tự kiểm tra ảnh, chạy trọn luồng thật trên Firebase giả lập: tải ảnh lên Storage, ghi tiến độ như app,
 * máy chủ đọc chữ trong ảnh thật (tesseract), tìm ảnh trùng, tính hoàn tất. Claude được giả lập ở cổng 9095, không gọi mạng thật.
 * Chạy: npm --prefix functions run build && ANTHROPIC_BASE_URL=http://127.0.0.1:9095 npx -y firebase-tools@13 emulators:exec --only firestore,functions,storage --project demo-nhacviec "node tests/photoCheck.emu.cjs"
 */
const path = require('path');
const http = require('http');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nhacviec';
const lib = require('module').createRequire(path.join(__dirname, '..', 'functions', 'package.json'));
const { initializeApp } = lib('firebase-admin/app');
const { getFirestore, FieldValue } = lib('firebase-admin/firestore');
const { getStorage } = lib('firebase-admin/storage');
const sharp = lib('sharp');
initializeApp({ projectId: process.env.GCLOUD_PROJECT, storageBucket: `${process.env.GCLOUD_PROJECT}.appspot.com` });
const db = getFirestore();
const bucket = getStorage().bucket();

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra === undefined ? '' : JSON.stringify(extra)); } };
const until = async (fn, sec = 60) => { for (let i = 0; i < sec * 4; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };

// ───────── Ảnh mẫu: màn hình đơn hàng, có dải dấu của app ở cuối (ghi tên người gửi và giờ gửi như app thật) ─────────
const dmy = (back = 0) => { const d = new Date(Date.now() + 7 * 3600000 - back * 86400000).toISOString().slice(0, 10); return `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; };
const ymd = (back = 0) => new Date(Date.now() + 7 * 3600000 - back * 86400000).toISOString().slice(0, 10);
const W = 1080, H = 1500;
const BASE = Math.round(W / 38), STRIP = Math.round(BASE * 0.8) * 2 + Math.round(BASE * 1.35) * 3;
const order = (o) => `<rect width="${W}" height="${H}" fill="#f4f4f4"/><rect y="120" width="${W}" height="110" fill="#0a8f3c"/>
  <g font-family="Liberation Sans, DejaVu Sans, Arial, sans-serif" font-size="40" fill="#222"><text x="48" y="82" font-weight="700">Chi tiết đơn hàng</text>
  <text x="48" y="190" fill="#fff" font-weight="700">Đơn hàng đã hoàn tất</text>
  ${[['Người mua', o.name], ['Mã đơn hàng', o.code], ['Ngày đặt', `14:20 ${o.date}`], ['Giao dự kiến', dmy()], ['Sản phẩm', 'Sạc dự phòng 10000mAh'], ['Tổng tiền', '390.000đ']]
    .filter((x) => x[1]).map(([k, v], i) => `<rect x="30" y="${270 + i * 130}" width="${W - 60}" height="110" rx="18" fill="#fff"/><text x="60" y="${340 + i * 130}" fill="#666">${k}</text><text x="${W - 60}" y="${340 + i * 130}" text-anchor="end">${v}</text>`).join('')}</g>`;
/** Ảnh không có chữ: khối màu theo seed */
const shapes = (seed) => `<rect width="${W}" height="${H}" fill="#cfd8dc"/>${Array.from({ length: 14 }, (_, i) => { const r = (n) => (Math.sin(seed * 97 + i * 31 + n * 7) + 1) / 2; return `<rect x="${r(1) * 800}" y="${r(2) * 1200}" width="${80 + r(3) * 300}" height="${80 + r(4) * 300}" fill="hsl(${r(5) * 360},60%,${30 + r(6) * 40}%)"/>`; }).join('')}`;
const render = (body) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${body}</svg>`)).png().toBuffer();
/** Đóng dải dấu như app rồi nén JPEG. zalo: ảnh đã bị nén lại qua Zalo trước khi người khác tải lên */
async function shot(png, who, zalo) {
  const src = zalo ? await sharp(await sharp(png).resize({ width: 960 }).jpeg({ quality: 55 }).toBuffer()).resize(W, H, { fit: 'fill' }).toBuffer() : png;
  const strip = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${STRIP}"><rect width="${W}" height="${STRIP}" fill="#1c1c1e"/><g font-family="Liberation Sans, DejaVu Sans, Arial" font-size="${BASE}" fill="#fff"><text x="24" y="50">14:55:10 ${dmy()}</text><text x="24" y="88">Người chụp: ${who} · Mua hàng</text><text x="24" y="126">Kho 910</text></g></svg>`);
  return sharp(src).extend({ bottom: STRIP, background: '#1c1c1e' }).composite([{ input: await sharp(strip).png().toBuffer(), top: H, left: 0 }]).jpeg({ quality: 85 }).toBuffer();
}

const PEOPLE = { lan: 'Nguyễn Thị Lan', nam: 'Lê Hoàng Nam', mai: 'Võ Thị Mai', tu: 'Trần Anh Tú', hoa: 'Đặng Thị Hoa', boss: 'Quản Lý Kho' };
const pid = (rc, u) => `${rc}_${u}`;
const prog = async (rc, u) => (await db.doc(`rollcallProgress/${pid(rc, u)}`).get()).data() || {};
let n = 0;
/** Gửi ảnh như app: tải tệp lên rồi ghi tiến độ. Trả về mã ảnh */
async function send(rc, u, img, item = 'i1') {
  const at = Date.now();
  const key = `${at}_${n++}`;
  const file = `rollcallProofs/910/${rc}/${u}/${key}.jpg`;
  await bucket.file(file).save(img, { contentType: 'image/jpeg', resumable: false });
  const old = (await prog(rc, u)).photos || [];
  await db.doc(`rollcallProgress/${pid(rc, u)}`).set({ id: pid(rc, u), rollcallId: rc, storeCode: '910', uid: u, name: PEOPLE[u], items: { [item]: at }, photos: [...old, { url: 'x', thumbUrl: 'x', path: file, capturedAt: at, item }], doneAt: null, rcCreatedAt: at, updatedAt: at }, { merge: true });
  return key;
}
const settled = async (rc, u, key) => { let r; await until(async () => { r = (await prog(rc, u)).checks?.[key]; return !!r && !r.run; }); return r || {}; };
const doneBy = async (rc) => (await db.doc(`rollcalls/${rc}`).get()).get('doneBy') || {};
const rollcall = (id, over) => db.doc(`rollcalls/${id}`).set({ id, storeCode: '910', title: `Mua hàng ${id}`, items: [{ id: 'i1', text: 'Gửi ảnh đơn', requirePhoto: true }], audience: { type: 'all' }, dueAt: null, remindBefore: null, doneBy: {}, createdBy: 'boss', createdAt: Date.now(), updatedAt: Date.now(), ...over });
const bad = async (u) => (await db.collection('notifications').where('uid', '==', u).get()).docs.map((d) => d.data()).filter((x) => x.title.startsWith('Ảnh chưa đạt'));

(async () => {
  const claude = [];
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', () => {
      claude.push(JSON.parse(body));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: `Khách hàng: ${PEOPLE.hoa}\nNgày mua: ${dmy()} 08:15` }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 2000, output_tokens: 60 } }));
    });
  }).listen(9095);

  for (const [u, fullName] of Object.entries(PEOPLE)) await db.doc(`users/${u}`).set({ uid: u, fullName, role: u === 'boss' ? 'manager' : 'staff', status: 'active', storeCode: '910' });
  const all = { date: true, dup: true, name: true };
  await rollcall('A', { photoCheck: all });
  await rollcall('B', { photoCheck: { dup: true } });
  await rollcall('C', {});
  await rollcall('D', { photoCheck: { dup: true } });

  const lanOrder = await render(order({ name: PEOPLE.lan, code: '251230447812', date: dmy() }));
  const namOrder = await render(order({ name: PEOPLE.nam, code: '251230447999', date: dmy() }));
  const maiOld = await render(order({ name: PEOPLE.mai, code: '251228330197', date: dmy(2) }));

  console.log('Ba mục cùng bật');
  const kLan = await send('A', 'lan', await shot(lanOrder, PEOPLE.lan));
  let r = await settled('A', 'lan', kLan);
  ok('Đơn hôm nay, đúng tên, chưa ai gửi: đạt', r.date === 'ok' && r.name === 'ok' && r.dup === 'ok', r);
  ok('Ảnh đạt: tính hoàn tất theo lúc gửi ảnh', (await until(async () => !!(await doneBy('A')).lan)) && (await doneBy('A')).lan === (await prog('A', 'lan')).photos[0].capturedAt, await doneBy('A'));

  const kNam = await send('A', 'nam', await shot(lanOrder, PEOPLE.nam, true));
  r = await settled('A', 'nam', kNam);
  ok('Lấy ảnh của Lan (đã nén qua Zalo): báo trùng, ghi đúng người gửi trước', r.dup === 'dup' && r.dupUid === 'lan', r);
  ok('Tên trong ảnh là tên Lan, không lấy tên trong dấu của app', r.name === 'other' && r.who === PEOPLE.lan, r);
  ok('Ảnh chưa đạt: chưa tính hoàn tất, có báo cho người gửi', !(await doneBy('A')).nam && (await until(async () => (await bad('nam')).length === 1)), await bad('nam'));

  await db.doc('rollcallProgress/A_nam').update({ photos: [], 'items.i1': FieldValue.delete(), updatedAt: Date.now() });
  ok('Xoá ảnh: xoá luôn kết quả và dấu ảnh', await until(async () => !(await prog('A', 'nam')).checks?.[kNam] && !(await db.doc('rollcallPrints/A').get()).get('shots')[`nam_${kNam}`]));
  r = await settled('A', 'nam', await send('A', 'nam', await shot(namOrder, PEOPLE.nam)));
  ok('Gửi đơn của mình (chỉ khác vài chữ số so với đơn của Lan): đạt', r.date === 'ok' && r.name === 'ok' && r.dup === 'ok', r);
  ok('Đạt rồi thì tính hoàn tất', await until(async () => !!(await doneBy('A')).nam));

  const kMai = await send('A', 'mai', await shot(maiOld, PEOPLE.mai));
  r = await settled('A', 'mai', kMai);
  ok('Đơn hai ngày trước (giao hôm nay): báo hình cũ, ghi đúng ngày mua', r.date === 'wrong' && r.seen === ymd(2) && r.name === 'ok' && r.dup === 'ok', r);
  await db.doc('rollcallProgress/A_mai').update({ [`accepted.${kMai}`]: { uid: 'boss', name: 'QL', at: Date.now() }, updatedAt: Date.now() });
  ok('Người phụ trách chấp nhận: tính hoàn tất', await until(async () => !!(await doneBy('A')).mai));
  await db.doc('rollcallProgress/A_mai').update({ [`accepted.${kMai}`]: FieldValue.delete(), updatedAt: Date.now() });
  ok('Bỏ chấp nhận: hết tính hoàn tất', await until(async () => !(await doneBy('A')).mai));

  console.log('Đọc không ra chữ');
  const kTu = await send('A', 'tu', await shot(await render(shapes(5)), PEOPLE.tu));
  r = await settled('A', 'tu', kTu);
  ok('Kho chưa cài AI: báo không thấy ngày mua, không thấy tên', r.date === 'none' && r.name === 'none' && r.dup === 'ok' && !claude.length, r);
  if (process.env.ANTHROPIC_BASE_URL) {
    await db.doc('lineBotSecrets/910').set({ aiKey: 'test-key' });
    r = await settled('A', 'hoa', await send('A', 'hoa', await shot(await render(shapes(8)), PEOPLE.hoa)));
    ok('Kho có AI: nhờ Claude chép chữ rồi mới chấm, có ghi chi phí', r.date === 'ok' && r.name === 'ok' && claude.length === 1 && (await db.doc('lineBots/910').get()).get('aiUsage').runs === 1, r);
    ok('Không nói trước tên người gửi cho Claude', !JSON.stringify({ ...claude[0], messages: claude[0].messages.map((m) => m.content.filter((b) => b.type === 'text')) }).includes(PEOPLE.hoa));
    await db.doc('lineBotSecrets/910').delete();
  } else console.log('  – bỏ qua phần AI (chưa đặt ANTHROPIC_BASE_URL)');

  console.log('Chỉ bật mục trùng ảnh');
  r = await settled('B', 'lan', await send('B', 'lan', await shot(lanOrder, PEOPLE.lan)));
  ok('Dùng lại ảnh của chính mình ở điểm danh khác: báo trùng', r.dup === 'dup' && r.dupUid === 'lan' && r.dupTitle === 'Mua hàng A' && r.date === undefined, r);
  const pic = await render(shapes(2));
  const [k1, k2] = await Promise.all([send('D', 'mai', await shot(pic, PEOPLE.mai)), send('D', 'tu', await shot(pic, PEOPLE.tu, true))]);
  const pair = await Promise.all([settled('D', 'mai', k1), settled('D', 'tu', k2)]);
  await until(async () => [(await prog('D', 'mai')).checks[k1].dup, (await prog('D', 'tu')).checks[k2].dup].filter((x) => x === 'dup').length === 1, 15);
  const now = [(await prog('D', 'mai')).checks[k1].dup, (await prog('D', 'tu')).checks[k2].dup];
  ok('Ảnh không có chữ, hai người gửi cùng lúc: đúng một người bị báo trùng', now.filter((x) => x === 'dup').length === 1, { pair, now });
  r = await settled('D', 'hoa', await send('D', 'hoa', await shot(await render(shapes(3)), PEOPLE.hoa)));
  ok('Ảnh khác: không báo trùng', r.dup === 'ok', r);

  // Việc cần ít nhất 2 ảnh: chỉ đếm ảnh đạt
  await rollcall('F', { items: [{ id: 'i1', text: 'Gửi 2 đơn', requirePhoto: true, minPhotos: 2 }], photoCheck: { dup: true } });
  const f1 = await send('F', 'tu', await shot(await render(shapes(21)), PEOPLE.tu));
  const f2 = await send('F', 'tu', await shot(pic, PEOPLE.tu));
  r = [await settled('F', 'tu', f1), await settled('F', 'tu', f2)];
  ok('Cần 2 ảnh, 1 đạt 1 trùng: chưa tính hoàn tất', r[0].dup === 'ok' && r[1].dup === 'dup' && !(await doneBy('F')).tu, r);
  const f3 = await send('F', 'tu', await shot(await render(shapes(34)), PEOPLE.tu));
  r = await settled('F', 'tu', f3);
  const f3At = (await prog('F', 'tu')).photos[2].capturedAt;
  ok('Gửi thêm 1 ảnh đạt: hoàn tất, tính giờ gửi đủ ảnh đạt', r.dup === 'ok' && (await until(async () => (await doneBy('F')).tu === f3At, 10)), { r, by: await doneBy('F'), f3At });

  await rollcall('E', { photoCheck: { dup: true } });
  await db.doc('rollcallPrints/E').set({ storeCode: '910', title: 'E', at: Date.now(), full: Buffer.alloc(1048576 - 700) });
  r = await settled('E', 'hoa', await send('E', 'hoa', await shot(await render(shapes(11)), PEOPLE.hoa)));
  ok('Bản ghi dấu ảnh đã đầy: vẫn kiểm tra được, không báo lỗi oan', r.dup === 'ok' && !r.error, r);
  r = await settled('E', 'mai', await send('E', 'mai', await shot(pic, PEOPLE.mai)));
  ok('Bản ghi đầy: vẫn bắt được ảnh trùng ở điểm danh khác', r.dup === 'dup', r);

  console.log('Bật, tắt sau khi đã gửi ảnh');
  const kC = await send('C', 'mai', await shot(maiOld, PEOPLE.mai));
  await db.doc('rollcallProgress/C_mai').update({ doneAt: Date.now() });
  ok('Không bật mục nào: gửi ảnh là xong như trước, không kiểm tra', (await until(async () => !!(await doneBy('C')).mai)) && !(await prog('C', 'mai')).checks);
  await db.doc('rollcalls/C').update({ photoCheck: { date: true } });
  r = await settled('C', 'mai', kC);
  ok('Bật "Đúng ngày mua": kiểm tra luôn ảnh đã gửi', r.date === 'wrong' && r.name === undefined && !(await doneBy('C')).mai, r);
  await db.doc('rollcalls/C').update({ photoCheck: {} });
  ok('Tắt lại: ảnh được tính như cũ', await until(async () => !!(await doneBy('C')).mai));

  await db.doc('rollcalls/A').delete();
  ok('Xoá điểm danh: xoá dấu ảnh', await until(async () => !(await db.doc('rollcallPrints/A').get()).exists));
  ok('Không còn việc kiểm tra nào treo', await until(async () => (await db.collection('photoJobs').get()).empty, 15));

  console.log(`\nĐạt ${pass}, hỏng ${fail}`);
  process.exit(fail ? 1 : 0);
})();
