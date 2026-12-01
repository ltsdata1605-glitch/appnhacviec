// Kiểm thử mã hoá lệnh in và mẫu phiếu (không cần Emulator): node tests/print.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, 'print.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { seal, unseal, sealContext, newPrinterKeys, keyFingerprint, encodeSlip, decodeSlip, decodePrint, encodeDoc, slipHtml, slipEmail, withSlipFonts, EMPTY_SLIP } = m.exports;

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try {
    const ok = await fn();
    if (ok === false) throw new Error('sai');
    pass++;
    console.log('  ✓', name);
  } catch (e) {
    fail++;
    console.log('  ✗', name, '—', e.message);
  }
};
const throws = async (p) => {
  try {
    await p;
    return false;
  } catch {
    return true;
  }
};

(async () => {
  const { keys, publicJwk } = await newPrinterKeys();
  const other = await newPrinterKeys();
  const slip = { ...EMPTY_SLIP, email: 'khach.hang', password: 'Mk@1<b>"&\'', zaloUser: '0912345678' };
  const text = encodeSlip(slip, 'Hoa', 1);
  const ctx = sealContext('p1', 'job1');
  const sealed = await seal(publicJwk, text, ctx);
  console.log('Mã hoá');
  await t('Bản mã không chứa Gmail, mật khẩu', () => !JSON.stringify(sealed).includes('khach.hang') && !JSON.stringify(sealed).includes('Mk@1'));
  await t('Khoá riêng không xuất ra được', () => keys.privateKey.extractable === false);
  await t('Máy in mở đúng nội dung', async () => (await unseal(keys.privateKey, sealed, ctx)) === text);
  await t('Máy in khác không mở được', () => throws(unseal(other.keys.privateKey, sealed, ctx)));
  await t('Chép bản mã sang lệnh in khác: không mở được', () => throws(unseal(keys.privateKey, sealed, sealContext('p1', 'job2'))));
  await t('Sửa bản mã: không mở được', () => {
    const b = Buffer.from(sealed.ct, 'base64');
    b[3] ^= 1;
    return throws(unseal(keys.privateKey, { ...sealed, ct: b.toString('base64') }, ctx));
  });
  await t('Mỗi lần mã hoá ra bản khác nhau', async () => (await seal(publicJwk, text, ctx)).ct !== sealed.ct);
  await t('Dấu vân tay khoá: 6 ký tự, ổn định', async () => (await keyFingerprint(publicJwk)) === (await keyFingerprint(publicJwk)) && /^[0-9A-F]{6}$/.test(await keyFingerprint(publicJwk)));
  console.log('Mẫu phiếu');
  await t('Gõ tên Gmail tự thêm @gmail.com', () => slipEmail(' khach.hang ') === 'khach.hang@gmail.com' && slipEmail('a@icloud.com') === 'a@icloud.com' && slipEmail('') === '');
  await t('Giải nội dung đúng mẫu', () => decodeSlip(text).slip.password === slip.password && decodeSlip(text).by === 'Hoa');
  await t('Nội dung lạ bị từ chối', () => throws(Promise.resolve().then(() => decodeSlip('{"t":"x"}'))));
  await t('Lệnh in kèm đúng trang phiếu đã xem trước', () => decodeSlip(text).html === slipHtml(slip, ''));
  await t('App Cầu nối chèn phông chữ vào trang phiếu', () => withSlipFonts(decodeSlip(text).html, '@font-face{x}').includes('@font-face{x}'));
  await t('Lệnh in phiếu kiểm quỹ: laptop nhận đúng trang', () => { const p = decodePrint(encodeDoc('cashCount', 'Phiếu kiểm quỹ', '<div class="slip doc">x</div>', 'Hoa', 1)); return p.kind === 'cashCount' && p.html.includes('slip doc') && p.by === 'Hoa'; });
  await t('Lệnh in không phải trang phiếu bị từ chối', () => throws(Promise.resolve().then(() => decodePrint(encodeDoc('cashCount', 'x', '<script>x</script>', 'Hoa', 1)))));
  await t('Phiếu tài khoản vẫn đọc được qua bộ đọc chung', () => decodePrint(text).slip.password === slip.password);
  await t('Trang phiếu lạ (không phải phiếu) bị bỏ qua', () => decodeSlip(JSON.stringify({ ...JSON.parse(text), html: '<b>x</b>' })).html === undefined);
  const html = slipHtml(slip, '');
  await t('Phiếu không chèn được mã HTML từ mật khẩu', () => html.includes('Mk@1&lt;b&gt;&quot;&amp;&#39;') && !html.includes('<b>"&'));
  await t('Phiếu có Gmail đầy đủ, số Zalo', () => html.includes('khach.hang@gmail.com') && html.includes('0912345678'));
  await t('Gmail, mật khẩu cùng dòng với nhãn', () => /<div class="row"><span class="lbl">Tài khoản:<\/span><span class="vbox"><span class="val"[^>]*>khach.hang@gmail.com/.test(html));
  await t('Gmail rất dài vẫn một dòng (ép hẹp chữ, không xuống dòng)', () => /scaleX\(/.test(slipHtml({ ...EMPTY_SLIP, email: 'a'.repeat(60) }, '')));
  await t('Phiếu trống in dòng chấm và @gmail.com', () => { const h = slipHtml(EMPTY_SLIP, ''); return h.includes('class="dots"') && h.includes('@gmail.com') && h.includes('class="pair"'); });
  await t('Có dòng TGDD/DMX không lưu trữ thông tin', () => html.includes('TGDD/DMX không lưu trữ thông tin tài khoản khách hàng'));
  await t('Có tiêu đề PHIẾU THÔNG TIN TÀI KHOẢN', () => html.includes('<div class="title">PHIẾU THÔNG TIN TÀI KHOẢN</div>'));
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
