// Kiểm thử mã hoá lệnh in và mẫu phiếu (không cần Emulator): node tests/print.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, 'print.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { seal, unseal, sealContext, newPrinterKeys, keyFingerprint, encodeSlip, decodeSlip, decodePrint, encodeDoc, slipHtml, slipEmail, withSlipFonts, EMPTY_SLIP, cashBalance, cashDocHtml, cashText, statsByStaff, searchCash, passDiff, cashTotals, statsText } = m.exports;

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
  console.log('Kiểm quỹ: tiền cá nhân, cho mượn, đang giữ');
  await t('Ví dụ: đếm 500.000 có 100.000 tiền cá nhân, đang giữ 500.000 → thiếu 100.000', () => { const b = cashBalance({ total: 500000, personal: 100000, lent: 0, expected: 500000 }); return b.fund === 400000 && b.diff === -100000; });
  await t('Tiền cho mượn tính như vẫn còn trong quỹ', () => cashBalance({ total: 400000, personal: 0, lent: 100000, expected: 500000 }).diff === 0);
  await t('Chưa nhập Đang giữ thì không tính thừa thiếu', () => cashBalance({ total: 500000, personal: 100000, expected: null }).diff === null);
  await t('Phiếu cũ (chưa có tiền cá nhân) tính như trước', () => cashBalance({ total: 1500000, expected: 150000 }).diff === 1350000);
  const cash = { name: 'Ca tối 01/12 · Sơn', counts: { 500000: 1 }, other: 0, personal: 100000, lent: 50000, total: 500000, sheets: 1, expected: 500000, diff: -50000, note: '', storeCode: '910', createdByName: 'Sơn', editedAt: 1 };
  const doc = cashDocHtml(cash, { storeName: 'ĐMX', storeCode: '910', staffName: 'Sơn', at: 1 }, '');
  await t('Phiếu in kiểm quỹ: trừ tiền cá nhân, cộng cho mượn, tiền quỹ, đang giữ, thiếu', () => ['Trừ tiền cá nhân', '−100.000', 'Cộng cho mượn', '+50.000', 'Tiền quỹ', '450.000', 'Đang giữ', 'Thiếu', 'Đã sửa lúc'].every((x) => doc.includes(x)));
  await t('Tin nhắn gửi Zalo có đủ dòng đối chiếu', () => { const tx = cashText(cash); return tx.includes('Tiền cá nhân: −100.000') && tx.includes('Cho mượn: +50.000') && tx.includes('Tiền quỹ: 450.000') && tx.includes('Đang giữ: 500.000') && tx.includes('Chênh lệch: Thiếu 50.000'); });
  console.log('Lịch sử kiểm quỹ: lọc, tìm, thống kê theo nhân viên');
  const cc = (id, by, name, date, at, total, diff) => ({ id, createdBy: by, createdByName: name, name: `Ca sáng ${date.slice(8)}/${date.slice(5, 7)} · ${name}`, date, createdAt: at, total, diff, note: '' });
  const hist = [cc('a', 'u1', 'Nguyễn Thị Hoa', '2026-12-02', 5, 1000000, -50000), cc('b', 'u1', 'Nguyễn Thị Hoa', '2026-12-01', 3, 900000, 0), cc('c', 'u2', 'Lê Văn Nam', '2026-12-02', 4, 800000, 20000), cc('d', 'u2', 'Lê Văn Nam', '2026-12-01', 2, 700000, null), cc('e', 'u3', 'Trần Thu', '2026-12-01', 1, 600000, -200000)];
  await t('Lọc Thiếu / Thừa / Khớp đúng lần kiểm', () => hist.filter((c) => passDiff(c, 'short')).map((c) => c.id).join() === 'a,e' && hist.filter((c) => passDiff(c, 'over')).length === 1 && hist.filter((c) => passDiff(c, 'match')).length === 1 && hist.filter((c) => passDiff(c, 'all')).length === 5);
  await t('Tìm theo tên không dấu hoặc mã nhân viên', () => searchCash(hist, 'hoa', () => '').length === 2 && searchCash(hist, 'NAMLV', (u) => (u === 'u2' ? 'namlv' : '')).length === 2);
  const tt = cashTotals(hist);
  await t('Tổng thiếu, thừa, khớp, chưa đối chiếu', () => tt.short === 250000 && tt.shortCount === 2 && tt.over === 20000 && tt.match === 1 && tt.unchecked === 1);
  const st = statsByStaff(hist);
  await t('Thống kê theo nhân viên: người thiếu nhiều lên đầu, chia theo ngày', () => st.map((x) => x.name).join('|') === 'Trần Thu|Nguyễn Thị Hoa|Lê Văn Nam' && st[1].days.length === 2 && st[1].days[0].date === '2026-12-02' && st[1].totals.short === 50000);
  await t('Bảng thống kê gửi Zalo có từng người, từng ca, thừa thiếu', () => { const x = statsText('7 ngày', st, tt, 'Kho 910'); return x.includes('THỐNG KÊ KIỂM QUỸ · Kho 910') && x.includes('Trần Thu: 1 lần · Thiếu 200.000') && x.includes('Ca sáng 02/12: 800.000 (+20.000)') && x.includes('Ca sáng 01/12: 900.000 (khớp)'); });
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
