// Kiểm thử mã hoá lệnh in và mẫu phiếu (không cần Emulator): node tests/print.unit.cjs
const { buildSync } = require('esbuild');
const path = require('path');
const out = buildSync({ entryPoints: [path.join(__dirname, 'print.unit.entry.ts')], bundle: true, write: false, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { contactDocHtml, HOTLINE_BAOHANH, cleanPhone, validPhone, validBirth, missingContact, telLink, zaloLink, birthText, calcInstallment, installmentProblem, downAmount, installmentDocHtml, EMPTY_INSTALLMENT, INSTALLMENT_FEE_DEFAULT, VIP_PACKAGES, seal, unseal, sealContext, newPrinterKeys, keyFingerprint, encodeSlip, decodeSlip, decodePrint, encodeDoc, slipHtml, slipEmail, withSlipFonts, EMPTY_SLIP, cashBalance, cashDocHtml, cashText, statsByStaff, searchCash, passDiff, cashTotals, statsText, parseQuick, dueChoices, dueFromKey, dueText, defaultDue, QUICK_TITLES, fillQuickTitle, quickTitleOf, workload, scheduleShowAt, collapseBatches, batchStats, mediaLabel, fmtDur, videoExt, videoMime, deviceFileProblem, lensStops, zoomLabel, ultraWideOf, tinyShape, roundShape, arrowHead, wrapText, markedPhotos, failNoteFromMarks, slug, markFileName, failCount, personStats, sumStats, groupStats, byIssues, submittedOf, weekRange, addDays, vnAt, personGroup, mergePersonStats, monthPeople, COUNT_KEYS, reportStatsText, imageLines, pastCounts, weekdayName, healTarget, KEYBOARD_MIN, buildOf, normText, parseVnNumber, blankMatches, gradeQuiz, gradeQuestion, splitItems, itemProblem, parseQuizText, attemptQuestions, questionStats, isPassed, isExcellent, encodeItems, decodeItems, buildXlsx, readXlsx, readTableFile, parseDelimited, cellNumber, crc32, zipStore, quizWorkbook, rowsToItems, itemToRow, QUIZ_SAMPLE_ROWS, QUIZ_FILE_HEADER, looksTabular, rollForward, sendAtProblem } = m.exports;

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
  console.log('Phiếu trả góp');
  const inst = (o) => ({ ...EMPTY_INSTALLMENT, product: 'iPhone 17', price: '20000000', months: '12', ...o });
  await t('Mặc định: lãi 0%, trả trước 0 đ, phí thu hộ 12.000 đ', () => EMPTY_INSTALLMENT.rate === '0' && EMPTY_INSTALLMENT.down === '' && Number(EMPTY_INSTALLMENT.fee) === INSTALLMENT_FEE_DEFAULT && INSTALLMENT_FEE_DEFAULT === 12000);
  await t('Không trả trước, lãi 0%: mỗi tháng = giá/số tháng + phí thu hộ', () => { const r = calcInstallment(inst({})); return r.down === 0 && r.interest === 0 && r.monthly === Math.ceil(20000000 / 12) + 12000; });
  await t('Tổng tiền = trả trước + mỗi tháng × số tháng', () => { const r = calcInstallment(inst({ down: '5000000' })); return r.total === 5000000 + r.monthly * 12; });
  await t('Chênh lệch = tổng tiền − giá làm hồ sơ (gồm phí thu hộ)', () => { const r = calcInstallment(inst({ down: '5000000' })); return r.diff === r.total - 20000000; });
  await t('Chênh lệch khi lãi 0% chỉ là phí thu hộ × số tháng (sai số làm tròn dưới 12 đ)', () => { const r = calcInstallment(inst({ down: '5000000' })); return r.diff >= 12 * 12000 && r.diff - 12 * 12000 < 12; });
  await t('Trả trước nhập %: 30% × giá làm hồ sơ', () => { const r = calcInstallment(inst({ down: '30%' })); return r.down === 6000000 && r.downPct === 30; });
  await t('Trả trước có dấu chấm nghìn (41.900.000) vẫn tính đúng số tiền', () => downAmount('10.000.000', 41900000).amount === 10000000 && calcInstallment(inst({ price: '41900000', down: '10.000.000' })).down === 10000000);
  await t('Trả trước nhập % có thập phân và dấu phẩy: 12,5%', () => downAmount('12,5%', 20000000).amount === 2500000);
  await t('Lãi suất theo tháng, tính trên số tiền trả góp ban đầu', () => { const r = calcInstallment(inst({ rate: '1', down: '5000000' })); return r.interest === 15000000 * 0.01 * 12 && r.monthly === Math.ceil((15000000 + r.interest) / 12) + 12000; });
  await t('Lãi suất nhập dấu phẩy: 0,8', () => calcInstallment(inst({ rate: '0,8' })).rate === 0.8);
  await t('Phí thu hộ đổi được', () => calcInstallment(inst({ fee: '0' })).monthly === Math.ceil(20000000 / 12));
  await t('Thiếu giá hoặc số tháng thì chưa tính', () => calcInstallment(inst({ price: '' })) === null && calcInstallment(inst({ months: '' })) === null);
  await t('Trả trước lớn hơn giá: báo lỗi, không in', () => installmentProblem(inst({ down: '25000000' })) !== '' && installmentProblem(inst({ down: '150%' })) !== '');
  await t('Quá số tháng tối đa: báo lỗi', () => installmentProblem(inst({ months: '61' })) !== '');
  await t('Đủ thông tin thì không báo lỗi', () => installmentProblem(inst({ down: '30%' })) === '');
  const ptra = installmentDocHtml(inst({ down: '30%', rate: '0' }), { storeName: 'ĐMX', storeCode: '910', staffName: '', at: 1 }, '');
  await t('Phiếu in có đủ mục và số tiền đã tính', () => ['SẢN PHẨM:', 'iPhone 17', 'GIÁ LÀM HỒ SƠ:', '20.000.000 đ', 'TRẢ TRƯỚC:', '6.000.000 đ', 'Trả trước 30% giá làm hồ sơ', 'MỖI THÁNG:', 'SỐ THÁNG:', '12 tháng', 'TỔNG TIỀN:', 'CHÊNH LỆCH:'].every((x) => ptra.includes(x)));
  await t('Phiếu in có khối nhân viên tư vấn (không còn dòng thời gian tư vấn) và ghi chú giá theo ngày', () => ['NHÂN VIÊN TƯ VẤN:', 'Tên:', 'Điện thoại/Zalo:', 'Giá sản phẩm áp dụng mua trong hôm nay. Giá sẽ đổi theo ngày.'].every((x) => ptra.includes(x)) && !ptra.includes('Thời gian tư vấn'));
  await t('Phiếu in ghi tên và SĐT nhân viên, khách', () => { const h = installmentDocHtml(inst({ staff: 'Lê Hoàng Nam', staffPhone: '0912345678' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return h.includes('Lê Hoàng Nam') && h.includes('0912345678'); });
  await t('Chân phiếu bỏ "App Nhắc việc", giữ giờ in', () => ptra.includes('In lúc') && !ptra.includes('App Nhắc việc'));
  await t('Không chọn gói VIP thì không in câu gói bảo vệ', () => !ptra.includes('SỐ TIỀN TRẢ TRƯỚC'));
  await t('Chọn gói VIP: in tên gói và trị giá', () => { const h = installmentDocHtml(inst({ down: '30%', vip: 'Bảo dưỡng VIP', vipValue: '1500000' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return h.includes('SỐ TIỀN TRẢ TRƯỚC ĐÃ BAO GỒM GÓI BẢO DƯỠNG VIP TRỊ GIÁ') && h.includes('1.500.000 đ'); });
  await t('Chọn gói VIP chưa nhập trị giá: in dòng chấm', () => { const h = installmentDocHtml(inst({ vip: 'Bảo hành VIP' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return h.includes('GÓI BẢO HÀNH VIP TRỊ GIÁ <span class="dotw">'); });
  await t('Phiếu trả góp không in mã kho', () => !installmentDocHtml(inst({}), { storeName: '', storeCode: '910', staffName: '', at: 1 }, '').includes('Mã kho'));
  await t('Gói VIP cộng vào trả trước: 10 triệu + 980 nghìn = 10.980.000 đ, số tiền góp không đổi', () => {
    const base = calcInstallment(inst({ price: '41990000', down: '10000000', months: '12', fee: '12000' }));
    const vip = calcInstallment(inst({ price: '41990000', down: '10000000', months: '12', fee: '12000', vip: 'Bảo hành VIP', vipValue: '980000' }));
    return vip.down === 10980000 && vip.vip === 980000 && vip.monthly === base.monthly && vip.total === base.total + 980000 && vip.diff === base.diff + 980000;
  });
  await t('Không chọn gói VIP thì trả trước không đổi, dù còn trị giá gói', () => calcInstallment(inst({ down: '10000000', vip: '', vipValue: '980000' })).down === 10000000);
  // Lịch lặp lại: 2026-12-10 là Thứ Năm (T5)
  const { repeatDueOn, repeatProblem, repeatText } = m.exports;
  await t('Lặp lại hằng ngày: kỳ nào cũng có', () => repeatDueOn({ type: 'daily', time: '18:00' }, '2026-12-10') && repeatDueOn({ type: 'daily', time: '18:00' }, '2026-12-11'));
  await t('Lặp lại hằng tuần: đúng thứ đã chọn (T5 thì 10/12 có, T6 thì không)', () => repeatDueOn({ type: 'weekly', days: [4], time: '18:00' }, '2026-12-10') && !repeatDueOn({ type: 'weekly', days: [5], time: '18:00' }, '2026-12-10'));
  await t('Lặp lại hằng tuần: Chủ nhật là 7 (CN), không nhầm với thứ 0', () => repeatDueOn({ type: 'weekly', days: [7], time: '18:00' }, '2026-12-13') && !repeatDueOn({ type: 'weekly', days: [7], time: '18:00' }, '2026-12-14'));
  await t('Lặp lại hằng tháng: đúng ngày đã chọn', () => repeatDueOn({ type: 'monthly', days: [10, 25], time: '18:00' }, '2026-12-10') && !repeatDueOn({ type: 'monthly', days: [10, 25], time: '18:00' }, '2026-12-11'));
  await t('Lặp lại: không có lịch thì không tạo kỳ', () => !repeatDueOn(null, '2026-12-10'));
  await t('Lặp lại hằng tuần/tháng chưa chọn ngày: báo lỗi; chưa có giờ hạn: báo lỗi', () => repeatProblem({ type: 'weekly', days: [], time: '18:00' }) !== '' && repeatProblem({ type: 'monthly', days: [], time: '18:00' }) !== '' && repeatProblem({ type: 'daily', time: '' }) !== '' && repeatProblem({ type: 'daily', time: '18:00' }) === '');
  await t('Lặp lại: chữ mô tả đúng', () => repeatText({ type: 'weekly', days: [5, 2], time: '18:00' }) === 'Hằng tuần T3, T6 · hạn 18:00' && repeatText(null) === 'Không lặp lại');
  await t('Trả trước theo %: "30%" nằm ngay sau số tiền, cùng dòng', () => installmentDocHtml(inst({ down: '30%' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, '').includes('6.000.000 đ<span class="ipct">30%</span>'));
  await t('Gói VIP dùng đúng hai tên Bảo hành / Bảo dưỡng', () => VIP_PACKAGES.join('|') === 'Bảo hành VIP|Bảo dưỡng VIP');
  await t('Phiếu in có class slip (máy in nhận được)', () => ptra.includes('class="slip doc"') && ptra.includes('PHIẾU TÍNH TRẢ CHẬM'));
  await t('Phiếu chưa nhập thì in dòng chấm', () => { const h = installmentDocHtml(EMPTY_INSTALLMENT, { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return h.includes('class="dots"') && !h.includes('NaN'); });
  await t('Tên sản phẩm có ký tự HTML được mã hoá', () => !installmentDocHtml(inst({ product: '<b>x</b>' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, '').includes('<b>x</b>'));
  console.log('Liên hệ nhân viên');
  await t('Số điện thoại: bỏ dấu cách, +84 đổi thành 0', () => cleanPhone('+84 912 345 678') === '0912345678' && cleanPhone('0912-345-678') === '0912345678');
  await t('Số điện thoại hợp lệ: 10–11 số bắt đầu bằng 0', () => validPhone('0912345678') && validPhone('02438251234') && !validPhone('912345678') && !validPhone('0912') && !validPhone(''));
  await t('Ngày sinh: đúng định dạng và đủ 14 tuổi', () => validBirth('1990-05-21') && !validBirth('2020-01-01') && !validBirth('1990-02-30') && !validBirth('21/05/1990') && !validBirth(''));
  await t('Đổi ngày sinh sang dd/mm/yyyy để in', () => birthText('1990-05-21') === '21/05/1990' && birthText(undefined) === '');
  await t('Hồ sơ thiếu SĐT và ngày sinh: báo cả hai', () => missingContact({ phone: '', birthDate: '' }).join(',') === 'số điện thoại,ngày sinh');
  await t('Hồ sơ đủ thông tin: không còn gì thiếu', () => missingContact({ phone: '0912345678', birthDate: '1990-05-21' }).length === 0);
  await t('Liên kết gọi và Zalo dùng số đã làm sạch', () => telLink('+84 912 345 678') === 'tel:0912345678' && zaloLink('0912 345 678') === 'https://zalo.me/0912345678');
  await t('Phiếu trả góp: sản phẩm và tên nhân viên không xuống dòng', () => { const h = installmentDocHtml(inst({ product: 'iPhone 17 Pro Max 256GB Titan Sa mạc', staff: 'Phùng Minh Lâm Quốc Anh' }), { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return (h.match(/class="one l"/g) || []).length >= 2 && h.includes('iPhone 17 Pro Max 256GB Titan Sa mạc') && h.includes('Phùng Minh Lâm Quốc Anh') && !/<div class="iprodval">[^<]*<br/.test(h); });
  await t('Phiếu trả góp: khối nhân viên không còn giờ tư vấn', () => { const h = installmentDocHtml(inst({}), { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); const staff = h.slice(h.indexOf('<div class="istaff">'), h.indexOf('<div class="inote">')); return staff.length > 0 && !staff.includes('Thời gian tư vấn') && !/\d{2}:\d{2} · \d{2}\/\d{2}\/\d{4}/.test(staff); });
  console.log('Thông tin liên hệ');
  const card = contactDocHtml({ staff: 'Lê Hoàng Nam', phone: '0912 345 678' }, { storeName: '', storeCode: '1', staffName: '', at: 1 }, '');
  await t('Có tổng đài bảo hành 1900.232.465 và tiêu đề', () => HOTLINE_BAOHANH === '1900.232.465' && card.includes('1900.232.465') && card.includes('TỔNG ĐÀI BẢO HÀNH') && card.includes('ĐIỆN MÁY XANH'));
  await t('Phiếu liên hệ: tên và SĐT nhân viên dưới tổng đài, SĐT đã làm sạch', () => { const iHot = card.indexOf('1900.232.465'); const iStaff = card.indexOf('Lê Hoàng Nam'); const iPhone = card.indexOf('0912345678'); return iHot > 0 && iStaff > iHot && iPhone > iStaff; });
  await t('Phiếu liên hệ là trang in khổ 80mm (máy in nhận được)', () => card.includes('class="slip doc"'));
  await t('Thiếu tên và SĐT thì in dòng chấm', () => { const h = contactDocHtml({ staff: '', phone: '' }, { storeName: '', storeCode: '1', staffName: '', at: 1 }, ''); return h.includes('class="dots"') && h.includes('1900.232.465'); });
  await t('Tên có ký tự HTML được mã hoá', () => !contactDocHtml({ staff: '<b>x</b>', phone: '' }, { storeName: '', storeCode: '1', staffName: '', at: 1 }, '').includes('<b>x</b>'));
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
  // ---------------- Giao việc một dòng ----------------
  // 02/12/2026 10:07 giờ VN
  const T0 = Date.UTC(2026, 11, 2, 3, 7);
  const vn = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  const P = [
    { uid: 'me', fullName: 'Lê Trường Sơn', status: 'active', role: 'manager' },
    { uid: 'hoa', fullName: 'Nguyễn Thị Hoa', status: 'active', role: 'staff' },
    { uid: 'nam', fullName: 'Lê Văn Nam', status: 'active', role: 'staff' },
    { uid: 'nam2', fullName: 'Trần Hải Nam', status: 'active', role: 'staff' },
  ];
  const L = ['Kho', 'Thu ngân', 'Trưng bày'];
  const q = (x) => parseQuick(x, P, L, 'me', T0);
  await t('Một dòng: @Tên đầy đủ, 15h, #Kho', () => { const r = q('Lau kệ tivi @Nguyễn Thị Hoa 15h #Kho'); return r.title === 'Lau kệ tivi' && r.assignees.join() === 'hoa' && vn(r.dueAt) === '2026-12-02 15:00' && r.label === 'Kho' && r.priority === 'normal'; });
  await t('Một dòng: @tên gọi khớp đúng một người', () => { const r = q('Nhận hàng @Hoa 3h chiều'); return r.assignees.join() === 'hoa' && vn(r.dueAt) === '2026-12-02 15:00' && r.title === 'Nhận hàng'; });
  await t('Một dòng: @tên gọi trùng hai người thì giữ nguyên, không đoán', () => { const r = q('Gọi khách @Nam'); return r.assignees.length === 0 && r.title.includes('@Nam'); });
  await t('Một dòng: "mai 8h30", nhãn hai chữ, khẩn', () => { const r = q('Đếm quỹ mai 8h30 #Thu ngân khẩn'); return vn(r.dueAt) === '2026-12-03 08:30' && r.label === 'Thu ngân' && r.priority === 'urgent'; });
  await t('Một dòng: giờ đã qua thì hiểu là mai', () => vn(q('Mở cửa 9h').dueAt) === '2026-12-03 09:00');
  await t('Một dòng: "30 phút", "2 tiếng nữa"', () => vn(q('Dọn quầy 30 phút').dueAt) === '2026-12-02 10:45' && vn(q('Dọn quầy 2 tiếng nữa').dueAt) === '2026-12-02 12:15');
  await t('Một dòng: không ghi giờ → 3 giờ nữa; chỉ ghi "mai" → 9:00 sáng mai', () => { const a = q('Kiểm kê'); const b = q('Kiểm kê mai'); return !a.dueSet && vn(a.dueAt) === '2026-12-02 13:15' && vn(b.dueAt) === '2026-12-03 09:00'; });
  await t('Một dòng: @AIO, @PG, @tất cả giao cả nhóm / cả kho', () => q('Họp ca @AIO 17h').scope === 'role' && q('Họp ca @AIO').role === 'staff' && q('Thay POSM @PG').role === 'pg' && q('Đọc nội quy @tất cả').scope === 'store');
  await t('Một dòng: "!" ưu tiên cao, "!!" khẩn', () => q('Xếp hàng !').priority === 'high' && q('Xếp hàng !!').priority === 'urgent' && q('Xếp hàng !').title === 'Xếp hàng');
  await t('Một dòng: "500g" không bị hiểu là giờ', () => q('Cân 50g bột').title === 'Cân 50g bột');
  const ch = dueChoices(T0);
  await t('Hạn nhanh: 1 giờ nữa làm tròn 15 phút, có Trưa/Chiều/Tối, Sáng mai', () => vn(ch[0].at) === '2026-12-02 11:15' && ch.map((c) => c.key).join() === '+60,+180,12:00,17:00,21:00,tmr09:00' && vn(dueFromKey('tmr09:00', T0)) === '2026-12-03 09:00');
  await t('Hạn nhanh: mốc đã qua thì ẩn (19:50 chỉ còn Tối 21:00)', () => dueChoices(Date.UTC(2026, 11, 2, 12, 50)).map((c) => c.key).join() === '+60,+180,21:00,tmr09:00');
  const vt = (hm) => Date.parse(`2026-12-02T${hm}:00+07:00`);
  await t('Hạn mặc định: ban ngày 3 giờ nữa (10:05 → 13:15)', () => vn(defaultDue(vt('10:05'))) === '2026-12-02 13:15');
  await t('Hạn mặc định: chiều tối không quá 21:00 (19:00 → 21:00 hôm nay)', () => vn(defaultDue(vt('19:00'))) === '2026-12-02 21:00');
  await t('Hạn mặc định: khuya → 9:00 sáng mai (20:45, 23:50)', () => vn(defaultDue(vt('20:45'))) === '2026-12-03 09:00' && vn(defaultDue(vt('23:50'))) === '2026-12-03 09:00');
  await t('Hạn mặc định: rạng sáng → 9:00 sáng nay (02:00); 05:30 → 08:30', () => vn(defaultDue(vt('02:00'))) === '2026-12-02 09:00' && vn(defaultDue(vt('05:30'))) === '2026-12-02 08:30');
  await t('Hạn mặc định khuya: việc tự hẹn hiện 07:00 sáng mai, không báo ban đêm', () => vn(scheduleShowAt(defaultDue(vt('23:50')), 30, vt('23:50'))) === '2026-12-03 07:00');
  // ---------------- Tiêu đề nhanh ----------------
  const fill = (hm) => QUICK_TITLES.map((x) => fillQuickTitle(x, vt(hm)));
  await t('Tiêu đề nhanh: 4 tiêu đề kèm ngày hiện tại, hạn 15:00 cùng ngày', () => fill('09:10').map((x) => x.title).join('|') === 'PHÁT TỜ RƠI 02/12/2026|TRUYỀN THÔNG ROADSHOW 02/12/2026|TEST KTSP 02/12/2026|TEST CTKM 02/12/2026' && fill('09:10').every((x) => vn(x.dueAt) === '2026-12-02 15:00' && !x.tomorrow));
  await t('Tiêu đề nhanh: rạng sáng vẫn là ngày theo giờ Việt Nam; 14:59 còn trong ngày', () => ['00:05', '14:59'].every((hm) => fill(hm).every((x) => x.title.endsWith(' 02/12/2026') && vn(x.dueAt) === '2026-12-02 15:00')));
  await t('Tiêu đề nhanh: từ 15:00 thì ngày trong tiêu đề và hạn cùng sang mai', () => ['15:00', '16:20', '23:50'].every((hm) => fill(hm).every((x) => x.tomorrow && x.title.endsWith(' 03/12/2026') && vn(x.dueAt) === '2026-12-03 15:00')));
  await t('Tiêu đề nhanh trong ô giao một dòng: đọc lại đúng tiêu đề, hạn 15:00', () => fill('10:07').every((x) => { const r = q(`${x.title} 15h`); return r.title === x.title && r.dueSet && vn(r.dueAt) === '2026-12-02 15:00' && r.priority === 'normal' && !r.label; }));
  await t('Nhận ra tiêu đề nhanh đang dùng (kèm ngày hoặc không), tiêu đề khác thì không', () => quickTitleOf('TEST KTSP 02/12/2026')?.name === 'TEST KTSP' && quickTitleOf('TEST KTSP')?.name === 'TEST KTSP' && quickTitleOf('TEST KTSP quầy tivi 02/12/2026') === null && quickTitleOf('') === null);
  // ---------------- Việc theo nhân viên ----------------
  const W0 = T0;
  const H = 3600000;
  const task = (x) => ({ storeCode: '910', shared: x.scope !== 'personal', completionMode: 'any', status: 'open', checklist: [], activity: [], createdAt: W0 - 2 * 86400000, ...x });
  const TS = [
    task({ id: 'a', scope: 'personal', assigneeUid: 'hoa', dueAt: W0 - H }), // quá hạn
    task({ id: 'b', scope: 'personal', assigneeUid: 'hoa', dueAt: W0 + H }),
    task({ id: 'c', scope: 'personal', assigneeUid: 'hoa', status: 'done', completedBy: 'hoa', completedAt: W0 - 2 * H, dueAt: W0 - H }), // đúng hạn
    task({ id: 'd', scope: 'personal', assigneeUid: 'nam', status: 'done', completedBy: 'nam', completedAt: W0 - H, dueAt: W0 - 3 * H }), // trễ
    task({ id: 'e', scope: 'store', status: 'done', completedBy: 'nam', completedAt: W0 - H, dueAt: null }), // việc chung: người làm được tính
    task({ id: 'f', scope: 'role', role: 'staff', completionMode: 'each', completions: { hoa: W0 - H }, dueAt: W0 }), // từng người xác nhận
    task({ id: 'g', scope: 'store', dueAt: W0 - H }), // việc chung còn mở: không tính cho ai
    task({ id: 'h', scope: 'personal', assigneeUid: 'hoa', status: 'done', completedBy: 'hoa', completedAt: W0 - 9 * 86400000 }), // quá 7 ngày
  ];
  const WL = workload(TS, P.filter((p) => p.uid !== 'nam2'), W0);
  const wl = (u) => WL.find((x) => x.uid === u);
  await t('Theo người: việc đang làm, quá hạn (việc chung còn mở không tính cho ai)', () => wl('hoa').open.map((x) => x.id).join() === 'a,b' && wl('hoa').overdue === 1 && wl('me').open.length === 0);
  await t('Theo người: xong 7 ngày và % đúng hạn (tính cả từng người xác nhận)', () => wl('hoa').done.map((x) => x.id).join() === 'c,f' && wl('hoa').rate === 100 && wl('nam').done.length === 2 && wl('nam').rate === 50);
  await t('Theo người: "từng người xác nhận" chưa xác nhận thì còn trong đang làm', () => wl('nam').open.map((x) => x.id).join() === 'f');
  await t('Theo người: người nhiều việc quá hạn lên đầu', () => WL[0].uid === 'hoa');
  // ---------------- Việc hẹn giờ ----------------
  const at = (d, hm) => Date.parse(`${d}T${hm}:00+07:00`);
  const N0 = at('2026-12-04', '10:00');
  await t('Hẹn giờ: hạn 28/12 → hiện 07:00 ngày 28/12', () => vn(scheduleShowAt(at('2026-12-28', '16:00'), 30, N0)) === '2026-12-28 07:00');
  await t('Hẹn giờ: nhắc trước 1 ngày → hiện trước 1 ngày', () => vn(scheduleShowAt(at('2026-12-28', '16:00'), 1440, N0)) === '2026-12-27 16:00');
  await t('Hẹn giờ: hạn trong hôm nay → hiện ngay', () => scheduleShowAt(at('2026-12-04', '20:00'), 30, N0) === null);
  await t('Hẹn giờ: giao 22:00 cho việc 01:00 rạng sáng → hiện ngay (chưa tới 3 tiếng)', () => scheduleShowAt(at('2026-12-05', '01:00'), 30, at('2026-12-04', '22:00')) === null);
  await t('Hẹn giờ: hạn 06:30 sáng mai → hiện 06:00 (nhắc trước 30 phút)', () => vn(scheduleShowAt(at('2026-12-05', '06:30'), 30, N0)) === '2026-12-05 06:00');
  // ---------------- Nhân bản: dời hạn ----------------
  await t('Nhân bản: hạn gốc còn ở phía trước → giữ nguyên', () => rollForward(at('2026-12-10', '18:00'), N0) === at('2026-12-10', '18:00'));
  await t('Nhân bản: hạn đã qua, giờ hôm nay còn kịp → hôm nay cùng giờ', () => vn(rollForward(at('2026-12-01', '18:00'), N0)) === '2026-12-04 18:00');
  await t('Nhân bản: hạn đã qua, giờ hôm nay đã qua → ngày mai cùng giờ', () => vn(rollForward(at('2026-12-02', '09:00'), N0)) === '2026-12-05 09:00');
  await t('Nhân bản: còn dưới 30 phút → ngày mai', () => vn(rollForward(at('2026-12-03', '10:20'), N0)) === '2026-12-05 10:20');
  await t('Hẹn giờ gửi: giờ đã qua / sau hạn chót thì báo lỗi', () => !!sendAtProblem(N0 - 1, null, N0) && sendAtProblem(at('2026-12-04', '19:00'), at('2026-12-04', '18:00'), N0) === 'Giờ gửi phải trước hạn chót' && sendAtProblem(at('2026-12-04', '15:00'), at('2026-12-04', '18:00'), N0) === null);
  // ---------------- Lượt giao cho nhiều người ----------------
  const bt = (id, x) => ({ id, scope: 'personal', status: 'open', title: 'Thông báo', checklist: [], activity: [], dueAt: at('2026-12-04', '20:00'), ...x });
  const BL = [
    bt('g1', { groupId: 'G' }), bt('s1', {}), bt('g2', { groupId: 'G', status: 'done' }), bt('g3', { groupId: 'G', status: 'pending_review' }),
    bt('r1', { templateId: 'T' }), bt('r2', { templateId: 'T' }), bt('r3', { templateId: 'T', dueAt: at('2026-12-05', '20:00') }),
    bt('h1', { groupId: 'H' }), { ...bt('st', { groupId: 'G' }), scope: 'store' },
  ];
  const CB = collapseBatches(BL);
  const ids = (it) => (it.kind === 'batch' ? `[${it.tasks.map((x) => x.id).join(',')}]` : it.task.id);
  await t('Gộp lượt giao: cùng lần giao thành 1 dòng, đúng vị trí việc đầu tiên', () => CB.map(ids).join(' ') === '[g1,g2,g3] s1 [r1,r2] r3 h1 st');
  await t('Gộp lượt giao: chỉ 1 việc trong danh sách thì hiện như thường', () => CB.some((x) => x.kind === 'task' && x.task.id === 'h1'));
  await t('Gộp lượt giao: đếm xong, chờ duyệt, quá hạn', () => {
    const s = batchStats(BL.filter((x) => x.groupId === 'G' && x.scope === 'personal'), at('2026-12-04', '21:00'));
    return s.total === 3 && s.done === 1 && s.review === 1 && s.open === 1 && s.overdue === 1;
  });
  // ---------------- Ảnh, video báo cáo ----------------
  await t('Đếm ảnh, video', () => mediaLabel([{}, {}, { kind: 'video' }]) === '2 ảnh · 1 video' && mediaLabel([{ kind: 'video' }]) === '1 video' && mediaLabel([{}]) === '1 ảnh');
  await t('Thời lượng video', () => fmtDur(75.4) === '1:15' && fmtDur(9) === '0:09' && fmtDur(undefined) === '0:00');
  await t('Đuôi tệp, loại video', () =>
    videoExt('video/quicktime') === 'mov' && videoExt('video/webm;codecs=vp9') === 'webm' && videoExt('', 'a.MOV') === 'mov' && videoExt('video/mp4') === 'mp4' &&
    videoMime('video/mp4;codecs=avc1') === 'video/mp4' && videoMime('', 'IMG_1.MOV') === 'video/quicktime' && videoMime('', 'x') === 'video/mp4');
  const NOW = Date.parse('2026-12-04T09:00:00Z');
  await t('Camera điện thoại: nhận ảnh vừa chụp', () => deviceFileProblem({ type: 'image/jpeg', size: 3e6, lastModified: NOW - 20000 }, false, NOW) === null);
  await t('Camera điện thoại: từ chối ảnh cũ trong thư viện', () => /từ trước/.test(deviceFileProblem({ type: 'image/jpeg', size: 3e6, lastModified: NOW - 3600e3 }, false, NOW) || ''));
  await t('Camera điện thoại: từ chối video quá 100 MB', () => /100 MB/.test(deviceFileProblem({ type: 'video/quicktime', size: 150 * 1024 * 1024, lastModified: NOW - 5000 }, true, NOW) || ''));
  await t('Camera điện thoại: chế độ video không nhận ảnh', () => /không phải video/.test(deviceFileProblem({ type: 'image/jpeg', size: 1, lastModified: NOW }, true, NOW) || ''));
  await t('Camera điện thoại: video không rõ loại nhưng đuôi .mov vẫn nhận', () => deviceFileProblem({ type: '', name: 'a.mov', size: 1e6, lastModified: NOW }, true, NOW) === null);
  await t('Nút ống kính từ mức thu phóng', () => lensStops(0.5, 10).join() === '0.5,1,2' && lensStops(0.6, 1.5).join() === '0.6,1' && lensStops(1, 8).join() === '1,2' && lensStops(1, 1).join() === '1');
  await t('Nhãn ống kính kiểu Việt', () => zoomLabel(0.5) === '0,5×' && zoomLabel(1) === '1×' && zoomLabel(0.6) === '0,6×');
  const dev = (label, kind = 'videoinput') => ({ kind, label, deviceId: label });
  await t('Nhận ra camera góc siêu rộng iPhone', () =>
    ultraWideOf([dev('Front Camera'), dev('Back Camera'), dev('Back Dual Wide Camera'), dev('Back Ultra Wide Camera')])?.label === 'Back Ultra Wide Camera' &&
    ultraWideOf([dev('Camera mặt sau'), dev('Camera Siêu rộng Mặt sau')])?.label === 'Camera Siêu rộng Mặt sau' &&
    ultraWideOf([dev('camera2 0, facing back'), dev('camera2 1, facing front')]) === undefined);
  // ---------------- Khoanh lỗi trên ảnh báo cáo ----------------
  await t('Khoanh lỗi: chạm nhầm (hình quá nhỏ) thì bỏ', () => tinyShape({ x1: 0.5, y1: 0.5, x2: 0.505, y2: 0.51 }) && !tinyShape({ x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.12 }));
  await t('Khoanh lỗi: toạ độ gọn, không ra ngoài ảnh', () => {
    const r = roundShape({ t: 'rect', x1: -0.2, y1: 0.123456, x2: 1.4, y2: 0.5, c: '#ff3b30' });
    return r.x1 === 0 && r.y1 === 0.1235 && r.x2 === 1 && r.c === '#ff3b30';
  });
  await t('Mũi tên: hai cánh đối xứng hai bên thân', () => {
    const [ax, ay, bx, by] = arrowHead(0, 0, 100, 0, 20);
    return ax < 100 && bx < 100 && Math.abs(ay + by) < 1e-9 && ay !== 0;
  });
  const W8 = (s) => s.length * 8;
  await t('Ghi chú lỗi: ngắt dòng theo bề rộng, giữ xuống dòng', () => {
    const l = wrapText('Còn bụi mặt kính tủ\nThiếu bảng giá', 80, W8);
    return l.join('|') === 'Còn bụi|mặt kính|tủ|Thiếu bảng|giá' && l.every((x) => W8(x) <= 80);
  });
  await t('Ghi chú lỗi quá dài: cắt và thêm …', () => {
    const l = wrapText('a '.repeat(200), 40, W8, 3);
    return l.length === 3 && l[2].endsWith('…') && W8(l[2]) <= 40;
  });
  const PH = [{ url: 'u0', thumbUrl: 't0', capturedAt: 1, w: 3, h: 4 }, { url: 'u1', thumbUrl: 't1', capturedAt: 2 }];
  const MK = { 1: { url: 'm1', thumbUrl: 'mt1', path: 'p', thumbPath: 'tp', w: 30, h: 50, note: 'Còn bụi kệ', shapes: [], by: 'a', byName: 'A', at: 3 } };
  await t('Báo cáo hiện ảnh đã khoanh lỗi thay ảnh gốc', () => {
    const s = markedPhotos(PH, MK);
    return s[0].url === 'u0' && !s[0].marked && s[1].url === 'm1' && s[1].thumbUrl === 'mt1' && s[1].h === 50 && s[1].marked === true && s[1].capturedAt === 2;
  });
  await t('Nhận xét Không đạt gợi ý từ ghi chú ảnh lỗi', () => failNoteFromMarks(MK) === 'Ảnh 2: Còn bụi kệ' && failNoteFromMarks(null) === '');
  await t('Tên tệp ảnh lỗi không dấu', () => slug('Đinh Thị Mỹ Hương') === 'Dinh-Thi-My-Huong' && markFileName('Wearable', 'Đinh Thị Mỹ Hương', '2026-12-04', 3) === 'Loi-8NTTT_Wearable_Dinh-Thi-My-Huong_04-12-2026_anh-4.jpg');
  // ---------- Thống kê 8NTTT theo tuần, tháng, nhóm ----------
  await t('Tuần tính từ Thứ Hai đến Chủ Nhật', () => {
    const a = weekRange('2026-12-05'); // Thứ Bảy
    const b = weekRange('2026-11-30'); // Thứ Hai
    const c = weekRange('2026-12-06'); // Chủ Nhật
    return a.from === '2026-11-30' && a.to === '2026-12-06' && b.from === a.from && c.to === a.to;
  });
  await t('Số lần Không đạt của một báo cáo: mỗi lần gửi lại + lần đang chờ chụp lại', () =>
    failCount({ attempt: 3, review: { result: 'fail' } }) === 3 && failCount({ attempt: 2, review: { result: 'pass' } }) === 1 && failCount({ attempt: 1, review: null }) === 0 && failCount({}) === 0,
  );
  {
    const st = { code: '910', deadline: '17:00' };
    const t0 = Date.UTC(2026, 0, 1);
    const people = [
      { uid: 'u1', role: 'staff', fullName: 'An', status: 'active', createdAt: t0 },
      { uid: 'u2', role: 'staff', fullName: 'Bình', status: 'active', createdAt: t0 },
      { uid: 'u3', role: 'pg', brand: 'Samsung', fullName: 'Chi', status: 'active', createdAt: t0 },
    ];
    const areas = ['A1', 'A2', 'A3'].map((id, i) => ({ id, name: id, ownerUid: `u${i + 1}`, active: true, order: i, criteria: [], createdDate: '2026-01-01' }));
    const days = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'];
    const reps = [];
    const rep = (areaId, uid, date, extra = {}) => reps.push({ id: `910_${date}_${areaId}`, storeCode: '910', date, areaId, areaName: areaId, uid, photos: [], checks: [], submittedAt: vnAt(date, '09:00'), attempt: 1, review: { result: 'pass' }, ...extra });
    days.forEach((dt) => {
      if (dt === '2026-11-03') rep('A1', 'u1', dt, { submittedAt: vnAt(dt, '18:30') });
      else if (dt === '2026-11-04') rep('A1', 'u1', dt, { attempt: 2 });
      else if (dt === '2026-11-05') rep('A1', 'u1', dt, { review: { result: 'fail', failed: [], note: 'x' } });
      else rep('A1', 'u1', dt);
      if (dt !== '2026-11-06' && dt !== '2026-11-07') rep('A2', 'u2', dt);
      rep('A3', 'u3', dt);
    });
    const ps = personStats(people, areas, reps, st, [], days[0], days[6]);
    const by = Object.fromEntries(ps.map((x) => [x.uid, x]));
    await t('Thống kê từng người: đã nộp, trễ, không báo cáo, số lần không đạt, không chụp lại', () =>
      by.u1.required === 7 && submittedOf(by.u1) === 7 && by.u1.late === 1 && by.u1.missing === 0 && by.u1.fails === 2 && by.u1.unfixed === 1 &&
      by.u2.required === 7 && submittedOf(by.u2) === 5 && by.u2.missing === 2 && by.u2.missingDays === 2 && by.u2.fails === 0 &&
      by.u3.required === 7 && by.u3.ontime === 7,
    );
    const tot = sumStats(ps);
    await t('Tổng cả kho trong tuần', () => tot.people === 3 && tot.required === 21 && tot.ontime === 18 && tot.late === 1 && tot.missing === 2 && tot.fails === 2 && tot.unfixed === 1);
    const pmap = Object.fromEntries(people.map((p) => [p.uid, p]));
    const gs = groupStats(ps, (uid) => personGroup(pmap[uid]));
    await t('Gộp theo nhóm bộ phận (PG tách theo hãng), nhóm nhiều lỗi lên trước', () =>
      gs.length === 2 && gs[0].label === 'Nhân viên AIO' && gs[0].people === 2 && gs[0].required === 14 && gs[0].missing === 2 && gs[0].fails === 2 && gs[1].label === 'PG Samsung' && gs[1].ontime === 7,
    );
    await t('Xếp nhân viên: không báo cáo, rồi không đạt, rồi trễ', () => [...ps].sort(byIssues).map((x) => x.uid).join() === 'u2,u1,u3');
    await t('Đếm số báo cáo chấm Đạt và chờ chấm', () => by.u1.passed === 6 && by.u1.failed === 1 && by.u2.passed === 5 && tot.passed === 18 && tot.unreviewed === 0);
    // Máy chủ tổng hợp tháng (functions/src/reportStats) phải ra cùng số với app, kể cả người nghỉ có người làm thay
    {
      const leaves = [{ uid: 'u3', date: '2026-11-08', status: 'approved', substituteUid: 'u2' }];
      const reps2 = reps.filter((r) => !(r.areaId === 'A3' && r.date === '2026-11-08')).concat([{ id: 'x', storeCode: '910', date: '2026-11-08', areaId: 'A3', areaName: 'A3', uid: 'u2', photos: [], checks: [], submittedAt: vnAt('2026-11-08', '10:00'), attempt: 1, review: null }]);
      const app = personStats(people, areas, reps2, st, leaves, days[0], days[6]);
      const srv = pastCounts(people.map((p) => ({ uid: p.uid, joined: '2026-01-01' })), areas, reps2, leaves, st.deadline, days[0], days[6]);
      await t('Máy chủ tổng hợp tháng ra cùng số liệu với app', () => app.every((x) => COUNT_KEYS.every((k) => srv[x.uid][k] === x[k])) && srv.u3.leave === 0 && srv.u2.unreviewed === 1 && srv.u2.required === 8);
      const leaves2 = [{ uid: 'u2', date: '2026-11-06', status: 'approved' }];
      const app2 = personStats(people, areas, reps, st, leaves2, days[0], days[6]);
      const srv2 = pastCounts(people.map((p) => ({ uid: p.uid, joined: '2026-01-01' })), areas, reps, leaves2, st.deadline, days[0], days[6]);
      await t('Nghỉ không người thay: tính lượt nghỉ, không tính thiếu (app = máy chủ)', () => app2.every((x) => COUNT_KEYS.every((k) => srv2[x.uid][k] === x[k])) && srv2.u2.leave === 1 && srv2.u2.missing === 1);
    }
    {
      const m1 = monthPeople({ people: { u1: { required: 20, ontime: 18, late: 2, missing: 0, missingDays: 0, leave: 1, failed: 1, fails: 2, unfixed: 1, passed: 19, unreviewed: 0 } } });
      const merged = mergePersonStats([m1, ps]);
      const u1 = merged.find((x) => x.uid === 'u1');
      await t('Cộng các tháng thành cả năm theo người', () => merged.length === 3 && u1.required === 27 && u1.late === 3 && u1.fails === 4 && u1.passed === 25 && u1.leave === 1 && merged.find((x) => x.uid === 'u2').missing === 2);
    }
    {
      const rows = [...ps].sort(byIssues).map((x) => ({ name: pmap[x.uid].fullName, group: personGroup(pmap[x.uid]), s: x }));
      const rpt = { storeName: 'ĐMX Test', period: 'Tuần 02/11 – 08/11/2026', note: '02/11/2026 – 08/11/2026', scope: 'Cả siêu thị', total: tot, groups: gs, rows, by: 'Quản lý', at: vnAt('2026-11-09', '08:00') };
      const txt = reportStatsText(rpt);
      await t('Nội dung chép gửi Zalo: tổng quan, theo nhóm, cần khắc phục, làm tốt', () =>
        txt.startsWith('ĐÁNH GIÁ BÁO CÁO 8NTTT\nTuần 02/11 – 08/11/2026') &&
        txt.includes('• Đã nộp: 19/21 lượt (đúng giờ 18, trễ 1)') && txt.includes('• Không báo cáo: 2 lượt') && txt.includes('• Chấm Đạt: 18 · Không đạt phải làm lại: 2 lần') &&
        txt.includes('THEO NHÓM\n• Nhân viên AIO (2 người)') && txt.includes('CẦN KHẮC PHỤC (2 người)\n1. Bình · Nhân viên AIO: không báo cáo 2 lượt\n2. An · Nhân viên AIO: trễ 1, không đạt 2 lần') &&
        txt.includes('LÀM TỐT (1 người): đủ báo cáo, đúng giờ, không lỗi\nChi'),
      );
      const lines = imageLines(rpt);
      await t('Ảnh bảng: chia theo nhóm, đánh số liên tục', () => lines.map((l) => (l.kind === 'group' ? `[${l.g.label}]` : `${l.n}.${l.x.name}`)).join(' ') === '[Nhân viên AIO] 1.Bình 2.An [PG Samsung] 3.Chi');
      const one = imageLines({ ...rpt, groups: [], scope: 'PG Samsung', rows: rows.filter((r) => r.group === 'PG Samsung') });
      await t('Ảnh bảng một nhóm: không có dòng nhóm', () => one.length === 1 && one[0].kind === 'row' && one[0].n === 1);
    }
    await t('Tên thứ trong tuần', () => weekdayName('2026-12-05') === 'Thứ Bảy' && weekdayName('2026-12-06') === 'Chủ Nhật' && weekdayName('2026-11-30') === 'Thứ Hai');
    await t('Khung app: không kéo dài khi khung ngắn hơn màn hình vì thanh trạng thái (956 − 62)', () => healTarget(894, 894, 894) === null && healTarget(894, 956, undefined) === null && healTarget(894 - KEYBOARD_MIN + 1, 894, 894) === null);
    await t('Khung app: co cỡ bàn phím sau khi hết gõ thì kéo ra đúng chiều cao trước khi gõ, không bao giờ cao hơn', () => healTarget(560, 894, 894) === 894 && healTarget(560, 956, 894) === 894 && healTarget(560, 894, undefined) === 894 && healTarget(560, undefined, undefined) === null);
    // ---------- TEST CTKM ----------
    await t('Test: chuẩn hoá chữ bỏ dấu, hoa thường, dấu câu', () => normText('  Ống ĐỒNG!! ') === 'ong dong' && normText('Tủ lạnh, Máy giặt') === 'tu lanh may giat');
    await t('Test: đọc số kiểu Việt Nam', () =>
      parseVnNumber('1.990.000') === 1990000 && parseVnNumber('1990000') === 1990000 && parseVnNumber('1,990,000') === 1990000 &&
      parseVnNumber('1.990.000đ') === 1990000 && parseVnNumber('1.990.000 đồng') === 1990000 && parseVnNumber('1990k') === 1990000 &&
      parseVnNumber('1tr990') === 1990000 && parseVnNumber('1tr99') === 1990000 && parseVnNumber('1,99 triệu') === 1990000 && parseVnNumber('1.5tr') === 1500000 &&
      parseVnNumber('10%') === 10 && parseVnNumber('0,5') === 0.5 && parseVnNumber('ong dong') === null && parseVnNumber('1.2.3') === null && parseVnNumber('') === null);
    await t('Test: điền chỗ trống khớp không dấu, số bằng nhau dù cách ghi khác', () =>
      blankMatches('ong dong', ['Ống đồng']) && blankMatches('1990000', ['1.990.000']) && blankMatches('1tr990', ['1.990.000đ']) && !blankMatches('', ['']) && !blankMatches('1.890.000', ['1.990.000']) && !blankMatches('ong', ['Ống đồng']));
    {
      const items = [
        { id: 'q1', type: 'single', text: 'Giá?', options: [{ id: 'a', text: '1' }, { id: 'b', text: '2' }], correct: ['b'], points: 1 },
        { id: 'q2', type: 'multi', text: 'Nhóm?', options: [{ id: 'a', text: 'TL' }, { id: 'b', text: 'MG' }, { id: 'c', text: 'TV' }], correct: ['a', 'b'], points: 2 },
        { id: 'q3', type: 'truefalse', text: 'Đúng?', options: [{ id: 'dung', text: 'Đúng' }, { id: 'sai', text: 'Sai' }], correct: ['sai'] },
        { id: 'q4', type: 'blank', text: 'Tặng ___ và giảm ___', answers: [['ống đồng'], ['500.000', '500k']], explain: 'CTKM tháng 12' },
      ];
      const { questions, key } = splitItems(items);
      await t('Test: tách đề — câu hỏi không chứa đáp án', () => !JSON.stringify(questions).includes('correct') && !JSON.stringify(questions).includes('500') && questions[3].blanks === 2 && key.q4.explain === 'CTKM tháng 12' && key.q2.correct.join() === 'a,b');
      const full = gradeQuiz(questions, key, { q1: ['b'], q2: ['b', 'a'], q3: ['sai'], q4: ['Ong Dong', '500K'] });
      await t('Test: làm đúng hết 100%, câu x2 tính 2 điểm', () => full.score === 5 && full.total === 5 && full.pct === 100 && isExcellent(full.pct) && isPassed(full.pct, 80));
      const some = gradeQuiz(questions, key, { q1: ['a'], q2: ['a'], q3: ['sai'], q4: ['ống đồng', '400k'] });
      await t('Test: chọn nhiều thiếu đáp án 0 điểm; điền 1/2 ô được nửa điểm', () => some.perQuestion.q2.got === 0 && some.perQuestion.q4.got === 0.5 && !some.perQuestion.q4.ok && some.score === 1.5 && some.pct === 30 && !isPassed(some.pct, 80));
      const part = gradeQuiz([{ ...questions[1], partial: true }], key, { q2: ['a', 'c'] });
      await t('Test: chọn nhiều tính từng phần (đúng − sai)', () => part.score === 0 && gradeQuiz([{ ...questions[1], partial: true }], key, { q2: ['a'] }).score === 1);
      await t('Test: làm tròn xuống, 79,9% không thành 80%', () => gradeQuiz(Array.from({ length: 1000 }, (_, i) => ({ id: `x${i}`, type: 'single', options: [] })), Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`x${i}`, { correct: ['a'] }])), Object.fromEntries(Array.from({ length: 799 }, (_, i) => [`x${i}`, ['a']]))).pct === 79);
      await t('Test: không gửi gì thì 0 điểm, không lỗi', () => gradeQuiz(questions, key, null).score === 0 && gradeQuiz(questions, key, { q1: ['a', 'b'] }).perQuestion.q1.got === 0);
      const att = attemptQuestions(questions, { shuffleQuestions: true, shuffleOptions: true }, () => 0);
      await t('Test: xáo câu và phương án, Đúng/Sai giữ nguyên thứ tự', () => att.map((q) => q.id).join() !== 'q1,q2,q3,q4' && att.find((q) => q.id === 'q3').options[0].id === 'dung' && att.find((q) => q.id === 'q2').options.map((o) => o.id).sort().join() === 'a,b,c');
      await t('Test: kiểm tra câu khi soạn', () =>
        itemProblem(items[0]) === null && itemProblem({ ...items[0], correct: [] }) === 'Chưa chọn đáp án đúng' && itemProblem({ ...items[1], correct: ['a'] }) === 'Câu chọn nhiều cần ít nhất 2 đáp án đúng' &&
        itemProblem({ ...items[3], answers: [['x']] }) === 'Câu hỏi có 2 chỗ trống nhưng có 1 đáp án' && itemProblem({ ...items[0], text: '' }) === 'Chưa có nội dung câu hỏi');
      const stats = questionStats(questions, [
        { answers: { q1: ['a'] }, perQuestion: { q1: { ok: false } } },
        { answers: { q1: ['a'] }, perQuestion: { q1: { ok: false } } },
        { answers: { q1: ['b'] }, perQuestion: { q1: { ok: true } } },
        { answers: { q4: ['ong', ''] }, perQuestion: { q4: { ok: false } } },
      ]);
      await t('Test: thống kê từng câu — tỉ lệ đúng, phương án sai chọn nhiều nhất', () => stats[0].answered === 3 && stats[0].pct === 33 && stats[0].topWrong.label === '1' && stats[0].topWrong.count === 2 && stats[3].topWrong.label === 'ong' && stats[1].answered === 0);
    }
    {
      const txt = `Câu 1: Giá máy lạnh Daikin 1HP trong CTKM là bao nhiêu? (x2)
A. 7.990.000
*B. 8.490.000
C. 8.990.000
Giải thích: Giảm 500k so với giá niêm yết

Câu 2: Sản phẩm nào được tặng quà?
*A. Tủ lạnh
B. Tivi
C. Máy giặt *
Câu 3: Khách trả góp 0% được giảm thêm 10%.
A. Đúng
B. Sai
Đáp án: B
Câu 4: Mua máy lạnh được tặng ___ và giảm ___
Đáp án: ống đồng / bộ ống đồng | 500.000
Câu 5: Chương trình kéo dài đến hết tháng 12
Đáp án: Đúng
Câu 6: Giá tủ lạnh?
A. 5 triệu
B. 6 triệu`;
      const { items, problems } = parseQuizText(txt);
      await t('Test dán đề: nhận đủ 6 câu và đúng loại', () => items.length === 6 && items.map((x) => x.type).join() === 'single,multi,truefalse,blank,truefalse,single');
      await t('Test dán đề: dấu * trước/sau phương án, hệ số x2, giải thích', () => items[0].correct.join() === 'b' && items[0].points === 2 && !items[0].text.includes('x2') && items[0].explain === 'Giảm 500k so với giá niêm yết' && items[1].correct.join() === 'a,c' && items[1].options[2].text === 'Máy giặt');
      await t('Test dán đề: "Đáp án: B" cho Đúng/Sai, "Đáp án: Đúng" không cần phương án', () => items[2].correct.join() === 'sai' && items[4].correct.join() === 'dung' && items[4].options.length === 2);
      await t('Test dán đề: nhiều ô trống, nhiều cách ghi', () => items[3].answers.length === 2 && items[3].answers[0].join('|') === 'ống đồng|bộ ống đồng' && items[3].answers[1][0] === '500.000');
      await t('Test dán đề: báo câu chưa đánh dấu đáp án', () => problems.length === 1 && problems[0].startsWith('Câu 6'));
      const plain = parseQuizText('Giá máy giặt?\nA. 1\n*B. 2\n\nTủ lạnh nào giảm giá?\n*A. Samsung\nB. LG');
      await t('Test lưu đề: không có mảng lồng mảng (Firestore), đọc lại đúng như cũ', () => {
        const enc = encodeItems(items);
        const nested = (v) => Array.isArray(v) ? v.some((x) => Array.isArray(x) || nested(x)) : v && typeof v === 'object' ? Object.values(v).some(nested) : false;
        const dec = decodeItems(JSON.parse(JSON.stringify(enc)));
        return !nested(enc) && JSON.stringify(dec) === JSON.stringify(items) && decodeItems(null).length === 0;
      });
      await t('Test dán đề: không đánh số thì tách câu theo dòng trống', () => plain.items.length === 2 && plain.items[1].correct.join() === 'a' && !plain.problems.length);
      await t('Test dán đề: "1." đánh số câu, "Đáp án: A, C" cho câu chọn nhiều', () => {
        const r = parseQuizText('1. Chọn quà tặng\nA. Ấm\nB. Nồi\nC. Quạt\nĐáp án: A, C\n2. Câu hai\nA. x\n*B. y');
        return r.items.length === 2 && r.items[0].type === 'multi' && r.items[0].correct.join() === 'a,c' && r.items[1].correct.join() === 'b';
      });
      // ----- File Excel câu hỏi -----
      const zlib = require('zlib');
      const nid = (i) => `x${i}`;
      const prefer = (n) => n.includes('cau hoi');
      const sem = (list) => JSON.stringify(list.map((it) => ({
        type: it.type, text: it.text, points: it.points || 1, explain: it.explain || '', partial: !!it.partial,
        options: it.type === 'blank' ? null : (it.options || []).map((o) => o.text),
        correct: it.type === 'blank' ? null : (it.options || []).filter((o) => (it.correct || []).includes(o.id)).map((o) => o.text),
        answers: it.type === 'blank' ? it.answers : null,
      })));
      await t('Excel: CRC32 chuẩn', () => crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
      await t('Excel: số trong ô viết kiểu Việt Nam', () => cellNumber('8490000') === '8.490.000' && cellNumber('0.5') === '0,5' && cellNumber('12') === '12' && cellNumber('-1500') === '-1.500');
      const tpl = await readXlsx(quizWorkbook(), prefer);
      await t('Excel: file mẫu có dòng tiêu đề và 4 dòng ví dụ', () => JSON.stringify(tpl[0]) === JSON.stringify(QUIZ_FILE_HEADER) && tpl.length === 5 && tpl[1][0] === 'VD1');
      await t('Excel: nhập lại file mẫu chưa sửa thì bỏ qua các dòng ví dụ', () => {
        const r = rowsToItems(tpl, nid);
        return r.items.length === 0 && r.skipped === 4 && !r.problems.length;
      });
      await t('Excel: dòng ví dụ đổi STT thành số thì nhận đủ 4 câu, đúng loại, đúng đáp án', () => {
        const rows = tpl.map((r, i) => (i ? [String(i), ...r.slice(1)] : r));
        const r = rowsToItems(rows, nid);
        const [a, b, c, d] = r.items;
        return r.items.length === 4 && !r.problems.length && r.items.map((x) => x.type).join() === 'single,multi,truefalse,blank'
          && a.correct.join() === 'b' && a.points === 2 && a.options[1].text === '8.490.000' && a.explain.startsWith('Giảm')
          && b.correct.join() === 'a,c' && c.correct.join() === 'sai' && d.answers.length === 2 && d.answers[0].join('|') === 'VPBank|VP Bank';
      });
      await t('Excel: xuất đề rồi nhập lại giữ nguyên câu hỏi, phương án, đáp án, điểm, giải thích', async () => {
        const ok = items.slice(0, 5);
        const back = rowsToItems(await readXlsx(quizWorkbook(ok), prefer), nid);
        return back.items.length === 5 && sem(back.items) === sem(ok);
      });
      await t('Excel: câu chọn nhiều chấm từng phần và chữ có ký tự đặc biệt giữ nguyên', async () => {
        const it = [{ id: 'q', type: 'multi', partial: true, text: 'Giá <tủ> & "máy"\ndòng 2', points: 1, options: [{ id: 'o1', text: "A'1" }, { id: 'o2', text: 'B&2' }, { id: 'o3', text: 'C<3>' }], correct: ['o1', 'o3'] }];
        const back = rowsToItems(await readXlsx(quizWorkbook(it), prefer), nid).items;
        return sem(back) === sem(it) && back[0].partial === true;
      });
      // File do Excel / Google Sheets lưu: nén deflate, chuỗi dùng chung, ô số, ô đúng/sai, chữ nhiều định dạng, thẻ có tiền tố
      const zipDeflate = (files) => {
        const parts = []; const cen = []; let off = 0;
        for (const [name, text] of Object.entries(files)) {
          const raw = Buffer.from(text); const comp = zlib.deflateRawSync(raw); const nb = Buffer.from(name); const crc = zlib.crc32(raw);
          const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
          const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
          parts.push(lh, nb, comp); cen.push(ch, nb); off += 30 + nb.length + comp.length;
        }
        const cd = Buffer.concat(cen); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
        return new Uint8Array(Buffer.concat([...parts, cd, end]));
      };
      const ext = zipDeflate({
        'xl/workbook.xml': '<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="Ghi chú" sheetId="1" r:id="rId1"/><x:sheet name="Cau hoi" sheetId="2" r:id="rId2"/></x:sheets></x:workbook>',
        'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
        'xl/sharedStrings.xml': '<sst><si><t>Câu hỏi</t></si><si><t>Đáp án</t></si><si><r><rPr><b/></rPr><t>Giá </t></r><r><t xml:space="preserve">tủ lạnh &amp; quà?</t></r><rPh><t>X</t></rPh></si><si><t>C</t></si><si><t>Loại</t></si></sst>',
        'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>không dùng</t></is></c></row></sheetData></worksheet>',
        'xl/worksheets/sheet2.xml': '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>A</x:t></x:is></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>B</x:t></x:is></x:c><x:c r="D1" t="inlineStr"><x:is><x:t>C</x:t></x:is></x:c><x:c r="E1" t="s"><x:v>1</x:v></x:c><x:c r="F1" t="s"><x:v>4</x:v></x:c></x:row>'
          + '<x:row r="3"><x:c r="A3" t="s"><x:v>2</x:v></x:c><x:c r="B3"><x:v>7990000</x:v></x:c><x:c r="C3"><x:v>8490000</x:v></x:c><x:c r="D3" s="2"/><x:c r="E3" t="str"><x:f>"B"</x:f><x:v>B</x:v></x:c></x:row>'
          + '<x:row r="4"><x:c r="A4" t="inlineStr"><x:is><x:t>Trả góp được giảm thêm?</x:t></x:is></x:c><x:c r="E4" t="b"><x:v>0</x:v></x:c></x:row>'
          + '<x:row r="5"><x:c t="inlineStr"><x:is><x:t>Tặng ___ khi mua</x:t></x:is></x:c><x:c/><x:c/><x:c/><x:c t="inlineStr"><x:is><x:t>ống đồng/ống</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>',
      });
      const extRows = await readXlsx(ext, prefer);
      await t('Excel: đọc file nén của Excel / Google Sheets (chuỗi dùng chung, số, đúng/sai, thẻ tiền tố, ô thiếu địa chỉ)', () =>
        extRows.length === 5 && extRows[0][4] === 'Đáp án' && extRows[2][0] === 'Giá tủ lạnh & quà?' && extRows[2][1] === '7.990.000' && extRows[2][4] === 'B' && extRows[3][4] === 'FALSE' && extRows[4][0] === 'Tặng ___ khi mua' && extRows[4][4] === 'ống đồng/ống');
      await t('Excel: cột theo tiêu đề (thứ tự khác mẫu), tự nhận loại câu', () => {
        const r = rowsToItems(extRows, nid);
        return r.items.length === 3 && r.items.map((x) => x.type).join() === 'single,truefalse,blank' && r.items[0].options.length === 2 && r.items[0].correct.join() === 'b'
          && r.items[1].correct.join() === 'sai' && r.items[2].answers[0].join('|') === 'ống đồng|ống' && !r.problems.length;
      });
      await t('Excel: đáp án ghi "AC", ghi nội dung phương án, Đúng/Sai ghi chữ cái; báo lỗi theo số dòng', () => {
        const r = rowsToItems([
          ['Câu hỏi', 'A', 'B', 'C', 'Đáp án đúng'],
          ['Quà tặng?', 'Ấm', 'Nồi', 'Quạt', 'AC'],
          ['Màu?', 'Đỏ', 'Xanh', 'Vàng', 'Xanh'],
          ['Trả góp 0%?', 'Đúng', 'Sai', '', 'A'],
          ['Giá?', '1', '2', '', ''],
        ], nid);
        return r.items.map((x) => x.type).join() === 'multi,single,truefalse,single' && r.items[0].correct.join() === 'a,c' && r.items[1].correct.join() === 'b'
          && r.items[2].correct.join() === 'dung' && r.problems.length === 1 && r.problems[0].startsWith('Dòng 5');
      });
      await t('CSV: dấu chấm phẩy, ngoặc kép, xuống dòng trong ô, BOM; chép từ bảng tính (tab)', () => {
        const a = parseDelimited('﻿Câu hỏi;A;B;Đáp án\r\n"Giá ""sốc""\nmới?";1,5 triệu;2 triệu;A\r\n');
        const b = parseDelimited('Câu hỏi\tA\tB\tĐáp án\nGiá?\t1\t2\tB');
        return a.length === 2 && a[1][0] === 'Giá "sốc"\nmới?' && a[1][1] === '1,5 triệu' && b[1][3] === 'B' && looksTabular('Câu hỏi\tA\tB\tĐáp án\nGiá?\t1\t2\tB') && !looksTabular('Câu 1: Giá?\nA. 1\n*B. 2');
      });
      await t('Nhập file: báo rõ file .xls đời cũ', async () => {
        try { await readTableFile(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])])); return false; } catch (e) { return /\.xls/.test(e.message); }
      });
      await t('Nhập file: CSV lưu bảng mã Windows tiếng Việt', async () => {
        const rows = await readTableFile(new Blob([new Uint8Array([0x43, 0xe2, 0x75, 0x20, 0x68, 0xf4, 0x69, 0x3b, 0x41, 0x0a])]));
        return rows[0][0] === 'Câu hôi' && rows[0][1] === 'A';
      });
    }
    await t('Tự lên bản mới: đọc đúng tệp mã chính trong trang', () => buildOf('<script type="module" crossorigin src="/assets/index-CsRGyLoF.js"></script>') === '/assets/index-CsRGyLoF.js' && buildOf('<html></html>') === null);
  }
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
