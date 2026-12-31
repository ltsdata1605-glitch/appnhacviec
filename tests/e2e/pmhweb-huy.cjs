/* Kiểm thử huỷ PMH lấy sai loại, phiếu chưa sử dụng (csd), lấy lại cho đơn khác, gửi admin hoàn. Trên Firestore Emulator.
 * Máy lấy mã được gọi thẳng qua /sync và /result (script thật đã kiểm ở pmhweb.cjs). Chạy: bash tests/e2e/run-pmhweb.sh
 */
const { STORE, LIFF, check, pushes, db, dm, gm, tap, admin, state, reqDoc, notes, skipGap, order, setup, finish } = require('./pmhweb-lib.cjs')('demo-pmhhuy');
const SS = 'PMH 1.000.000Đ Mua SMF Samsung Từ 20 Triệu', VV = 'PMH 200.000Đ Mua Vivo Y19s', XM = 'PMH 500.000Đ Mua Xiaomi 18';
const L = { [SS]: '1 triệu · SMF Samsung Từ 20 Triệu', [VV]: '200K · Vivo Y19s', [XM]: '500K · Xiaomi 18' };
const item = (name, ok = true) => ({ name, stock: ok ? 50 : 0, expiry: '31/12', ok, note: ok ? '' : 'Hết Phiếu' });
const stock = (ssOk = true) => [{ name: 'Samsung', items: [item(SS, ssOk)] }, { name: 'Vivo', items: [item(VV)] }, { name: 'Xiaomi', items: [item(XM)] }];

(async () => {
  const { srv, api } = await setup();
  await admin({ op: 'webSave', liffId: LIFF });
  await admin({ op: 'webSave', enabled: true });
  const { token } = await api('/pair', { code: (await admin({ op: 'webPair' })).code });
  const sync = (st = 'ready', extra = {}) => api('/sync', { state: st, ...extra }, token);
  check('kho chưa chọn khoảng nghỉ: 30 giây, không lưu cứng', (await sync('cooldown', { stock: stock() })).gapSec === 30 && (await state()).gapSec === undefined);
  const backs = async () => (await db.collection('linePmhWebReturns').where('storeCode', '==', STORE).get()).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.cancelledAt - b.cancelledAt);
  /** Chọn loại trong chat rồi máy lấy được mã */
  const take = async (who, n, name, code, extra = {}) => {
    await skipGap();
    const r = await tap(who, await dm(who, order(n)), L[name]);
    const { job } = await sync();
    if (!job) return { r, job };
    await api('/result', { id: job.id, ok: true, code, ...extra }, token);
    return { r, job };
  };
  const noJob = async () => { await skipGap(); return !(await sync()).job; };
  let r;

  console.log('Huỷ phiếu lấy sai');
  check('đơn không lấy ở đây: để phần Coupon của kho trả lời', /Không tìm thấy mã hoặc MĐH/.test(await dm('Uhoa', `huy ${order(1)}`)));
  await take('Uhoa', 1, SS, 'SAMSUNG01');
  check('lấy nhầm Samsung', (await reqDoc(order(1))).code === 'SAMSUNG01' && (await reqDoc(order(1))).expiry === '31/12');
  r = await dm('Ulan', `huy ${order(1)}`);
  check('người khác không huỷ được, không lộ mã', /Nguyễn Thị Hoa/.test(r) && !r.includes('SAMSUNG01') && (await reqDoc(order(1))).status === 'done');
  check('người chưa liên kết không huỷ được', /Liên kết ngay/.test(await dm('Ux', `huy ${order(1)}`)) && (await reqDoc(order(1))).status === 'done');
  r = await gm('Uhoa', `huy ${order(1)}`);
  check('trong nhóm: chỉ nhắc chat riêng, chưa huỷ', /chat riêng/.test(r) && !r.includes('SAMSUNG01') && (await reqDoc(order(1))).status === 'done');
  r = await dm('Uhoa', `huy + ${order(1)}`);
  check('huỷ xong: báo mã không dùng nữa, mời chọn loại đúng ngay', /Đã huỷ 1 triệu · SMF Samsung/.test(r) && /SAMSUNG01 chuyển sang chưa sử dụng/.test(r) && /CHỌN LOẠI PMH/.test(r));
  check('không mời lại chính phiếu vừa huỷ', !/Phiếu chưa sử dụng, có mã ngay/.test(r));
  const [b1] = await backs();
  check('phiếu lưu chưa sử dụng, đủ người lấy, đơn, hạn', b1.status === 'unused' && b1.code === 'SAMSUNG01' && b1.requesterName === 'Nguyễn Thị Hoa' && b1.siteOrderId === order(1) && b1.expiresAt > Date.now());
  check('đơn đã huỷ không còn giữ mã', (await reqDoc(order(1))).status === 'cancelled' && !(await reqDoc(order(1))).code && !/SAMSUNG01/.test(await dm('Uhoa', `Nhận PMH ${order(1)}`)));
  check('huỷ lần nữa: báo đã huỷ, không sinh thêm phiếu', /đã huỷ rồi/.test(await dm('Uhoa', `huy ${order(1)}`)) && (await backs()).length === 1);

  console.log('Đơn đã huỷ lấy phiếu mới');
  await tap('Uhoa', r, L[VV]);
  await skipGap();
  let { job } = await sync();
  check('đơn đó vào hàng lấy Vivo trên trang', job?.orderId === order(1) && job.name === VV);
  await api('/result', { id: job.id, ok: true, code: 'SAMSUNG01', reused: true }, token);
  r = await reqDoc(order(1));
  check('trang trả lại mã Samsung cũ: không đưa cho nhân viên như mã Vivo', r.status === 'error' && !r.code && /mã cũ/.test(r.error) && !(await state()).paused);
  check('mã cũ vẫn nằm trong phiếu chưa sử dụng', (await backs())[0].status === 'unused');
  await take('Uhoa', 1, VV, 'VIVO000001');
  check('trang cấp mã mới: đơn có mã Vivo', (await reqDoc(order(1))).code === 'VIVO000001' && (await reqDoc(order(1))).name === VV);

  console.log('csd và lấy phiếu chưa sử dụng');
  r = await dm('Ulan', 'csd');
  check('csd: liệt kê loại và số lượng cho cả kho, không lộ mã', /PMH CHƯA SỬ DỤNG/.test(r) && /1 phiếu · 1 loại/.test(r) && /SMF Samsung/.test(r) && !r.includes('SAMSUNG01'));
  r = await gm('Ulan', 'csd');
  check('csd trong nhóm: nhắc xem ở chat riêng', /Kho có 1 PMH chưa sử dụng/.test(r) && !r.includes('PMH CHƯA SỬ DỤNG'));
  check('csd của người chưa liên kết: không thấy', !/PMH CHƯA SỬ DỤNG/.test(await dm('Ux', 'csd')));
  await sync('cooldown', { stock: stock(false) });
  let card = await dm('Ulan', order(2));
  check('gửi mã đơn: phiếu chưa sử dụng nằm đầu, dù trang đã hết loại đó', /Phiếu chưa sử dụng, có mã ngay/.test(card) && card.includes(L[SS]));
  await skipGap();
  r = await tap('Ulan', card, L[SS]);
  check('chạm là có mã ngay', r.includes('SAMSUNG01') && r.includes(`huy ${order(2)}`));
  check('không gửi yêu cầu nào lên trang', await noJob());
  let bs = await backs();
  check('phiếu ghi đã đưa cho đơn nào, ai lấy', bs[0].status === 'used' && bs[0].usedOrderId === order(2) && bs[0].usedByName === 'Trần Thị Lan');
  check('hết phiếu: csd không còn bảng', !/PMH CHƯA SỬ DỤNG/.test(await dm('Ulan', 'csd')));
  r = await tap('Uhoa', card.replaceAll(order(2), order(3)), L[SS]);
  check('phiếu đã có người lấy: người sau không nhận trùng mã', !r.includes('SAMSUNG01') && !(await reqDoc(order(3))));

  console.log('Huỷ lần sau, hai người cùng lấy, máy tắt');
  r = await dm('Ulan', `huy ${order(2)}`);
  bs = await backs();
  check('huỷ tiếp: phiếu trở lại, vẫn nhớ đơn đứng tên trên trang', bs.length === 2 && bs[1].status === 'unused' && bs[1].siteOrderId === order(1) && bs[1].orderId === order(2) && bs[1].requesterName === 'Trần Thị Lan');
  await db.doc(`linePmhWeb/${STORE}`).set({ device: { ...(await state()).device, at: Date.now() - 240000 } }, { merge: true });
  card = await dm('Ulan', order(4));
  check('máy tắt: vẫn chọn được phiếu chưa sử dụng, nói rõ lý do', /chỉ lấy được phiếu chưa sử dụng/.test(card) && card.includes(L[SS]) && !card.includes(L[VV]));
  await Promise.all([tap('Ulan', card, L[SS]), tap('Uhoa', card.replaceAll(order(4), order(5)), L[SS])]);
  const two = [await reqDoc(order(4)), await reqDoc(order(5))];
  bs = await backs();
  check('hai người chạm cùng lúc: chỉ một đơn có mã', two.filter((x) => x?.code === 'SAMSUNG01').length === 1 && bs[1].status === 'used' && bs[1].usedOrderId === two.find((x) => x?.code).orderId);
  await sync('cooldown', { stock: stock() });

  console.log('Yêu cầu chưa lấy, quản lý huỷ');
  await db.doc(`linePmhWeb/${STORE}`).set({ lastStartAt: Date.now() }, { merge: true });
  await tap('Uhoa', await dm('Uhoa', order(6)), L[XM]);
  r = await dm('Uhoa', `huỷ ${order(6)}`);
  check('đang chờ trong hàng: bỏ khỏi hàng, không sinh phiếu chưa sử dụng', /Máy chưa lấy mã nào/.test(r) && (await reqDoc(order(6))).status === 'cancelled' && (await noJob()) && (await backs()).every((x) => x.orderId !== order(6)));
  await tap('Uhoa', await dm('Uhoa', order(7)), L[XM]);
  await skipGap();
  job = (await sync()).job;
  check('máy đang lấy: chưa huỷ được', /đang lấy mã/.test(await dm('Uhoa', `huy ${order(7)}`)) && (await reqDoc(order(7))).status === 'running');
  await api('/result', { id: job.id, ok: true, code: 'XIAOMI0007' }, token);
  await db.doc(`lineMembers/${STORE}_Uql`).set({ storeCode: STORE, lineUserId: 'Uql', lineName: 'Quản Lý', uid: 'u_mgr', appName: 'Quản Lý', lastSeen: Date.now(), groups: [] });
  r = await dm('Uql', `huy ${order(7)}`);
  check('quản lý huỷ giúp: người lấy được báo đừng dùng mã, lấy sai vẫn tính cho người lấy', /Đã huỷ/.test(r) && !/CHỌN LOẠI/.test(r) && (await notes('u_hoa')).some((x) => /đã bị huỷ.*XIAOMI0007/.test(x)) && (await backs()).at(-1).requesterName === 'Nguyễn Thị Hoa' && (await backs()).at(-1).cancelledByName === 'Quản Lý');

  console.log('Phiếu không đưa lại được, gửi admin');
  await take('Uhoa', 8, VV, 'CU00000008', { reused: true });
  await dm('Uhoa', `huy ${order(8)}`);
  check('mã trang báo cấp từ trước: lưu để gửi admin, không đưa cho đơn khác', (await backs()).at(-1).reused === true && !(await dm('Uhoa', 'csd')).includes('Vivo Y19s'));
  const xm = (await backs()).find((x) => x.code === 'XIAOMI0007');
  await db.doc(`linePmhWebReturns/${xm.id}`).update({ expiresAt: Date.now() - 1 });
  check('phiếu hết hạn: không hiện trong csd', !(await dm('Uhoa', 'csd')).includes('Xiaomi 18'));
  await db.doc(`linePmhWebReturns/${xm.id}`).update({ expiresAt: Date.now() + 86400000 });
  const err = (p) => p.then(() => '', (e) => e.message);
  check('nhân viên không đánh dấu gửi admin được', !!(await err(admin({ op: 'webReturn', ids: [xm.id] }, 'u_hoa'))));
  await db.doc('linePmhWebReturns/999_x').set({ storeCode: '999', status: 'unused' });
  const m = await admin({ op: 'webReturn', ids: [xm.id, '999_x', 'khong_co'] });
  check('gửi admin hoàn: chỉ phiếu của kho mình, bot không đưa ra nữa', m.changed === 1 && m.skipped === 2 && (await db.doc('linePmhWebReturns/999_x').get()).get('status') === 'unused' && !(await dm('Uhoa', 'csd')).includes('Xiaomi 18'));
  await admin({ op: 'webReturn', ids: [xm.id], back: true });
  check('đưa lại: csd thấy lại phiếu', (await dm('Uhoa', 'csd')).includes('Xiaomi 18'));
  // Admin đã hoàn mà quên đánh dấu: trang cấp mới đúng mã đó cho đơn khác, bot phải thôi giữ
  await db.doc(`linePmhWebReqs/${STORE}_${order(9)}`).set({ storeCode: STORE, orderId: order(9), group: 'Xiaomi', name: XM, requesterKey: 'Ulan', requesterUid: 'u_lan', requesterName: 'Trần Thị Lan', status: 'running', attempts: 1, leaseUntil: Date.now() + 60000, createdAt: Date.now(), updatedAt: Date.now(), viewerAt: Date.now() });
  await api('/result', { id: `${STORE}_${order(9)}`, ok: true, code: 'XIAOMI0007' }, token);
  check('trang cấp lại mã đã hoàn: đơn mới nhận được, kho thôi giữ mã đó', (await reqDoc(order(9))).code === 'XIAOMI0007' && (await db.doc(`linePmhWebReturns/${xm.id}`).get()).get('status') === 'returned');
  check('form cũng được đưa phiếu chưa sử dụng trước', await (async () => {
    await take('Uhoa', 10, SS, 'SAMSUNG10');
    await dm('Uhoa', `huy ${order(10)}`);
    const lan = await api('/liff/start', { s: STORE, idToken: 'idt:Ulan' });
    const x = await api('/liff/send', { group: 'Samsung', name: SS, orderId: order(11) }, lan.ticket);
    return x.req.status === 'done' && x.req.code === 'SAMSUNG10' && (await noJob());
  })());
  check('huỷ, csd, đổi loại đều không tốn tin LINE', pushes.length === 0, JSON.stringify(pushes).slice(0, 200));
  srv.close();
  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
