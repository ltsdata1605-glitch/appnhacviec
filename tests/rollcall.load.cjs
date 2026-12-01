// Thử tải điểm danh: 100 nhân viên cùng lúc xác nhận (giống lúc giao ca) trên Firebase Emulator.
// Kiểm tra: không lỗi lưu, mỗi người một bản ghi tiến độ, máy chủ cộng đủ 100 người đã xong, bỏ tích thì trừ đúng.
// Chạy (cần @firebase/rules-unit-testing như tests/firestore.rules.test.cjs):
//   firebase emulators:exec --only firestore,functions --project demo-nhacviec "node tests/rollcall.load.cjs"
const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const { doc, getDoc, setDoc, updateDoc, deleteField, collection, query, where, getDocs } = require('firebase/firestore');

const N = Number(process.env.SO_NGUOI || 100);
const ITEMS = Array.from({ length: 6 }, (_, i) => ({ id: `i${i}`, text: `Việc ${i + 1}` }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
};

(async () => {
  const env = await initializeTestEnvironment({ projectId: 'demo-nhacviec', firestore: { rules: fs.readFileSync(__dirname + '/../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
  const now = Date.now();
  const uids = Array.from({ length: N }, (_, i) => `load${String(i).padStart(3, '0')}`);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'stores/LOAD'), { code: 'LOAD', name: 'Thử tải', chain: 'DMX' });
    await setDoc(doc(db, 'users/loadmgr'), { uid: 'loadmgr', email: 'loadmgr@test.vn', fullName: 'Quản lý', role: 'manager', status: 'active', storeCode: 'LOAD', createdAt: now });
    await Promise.all(
      uids.map((u, i) => setDoc(doc(db, `users/${u}`), { uid: u, email: `${u}@test.vn`, fullName: `Nhân viên ${i}`, role: 'staff', department: ['Kho', 'Thu ngân', 'Kỹ thuật', 'Bán hàng'][i % 4], status: 'active', storeCode: 'LOAD', createdAt: now })),
    );
    await setDoc(doc(db, 'rollcalls/rcLoad'), { storeCode: 'LOAD', title: 'Giao ca sáng', body: '', media: [], items: ITEMS, audience: { type: 'all' }, dueAt: now + 3600000, remindBefore: null, createdBy: 'loadmgr', createdByName: 'Quản lý', createdAt: now, updatedAt: now, doneBy: {}, reminded: {} });
  });

  console.log(`${N} người cùng xác nhận điểm danh 6 việc`);
  const errors = [];
  const t0 = Date.now();
  let writes = 0;
  await Promise.all(
    uids.map(async (u, i) => {
      const db = env.authenticatedContext(u, { email: `${u}@test.vn`, email_verified: true }).firestore();
      const ref = doc(db, `rollcallProgress/rcLoad_${u}`);
      const base = { id: `rcLoad_${u}`, rollcallId: 'rcLoad', storeCode: 'LOAD', uid: u, name: `Nhân viên ${i}`, rcCreatedAt: now, updatedAt: Date.now() };
      try {
        if (i % 2 === 0) {
          // Nửa số người chạm từng việc
          await setDoc(ref, { ...base, items: { i0: Date.now() }, doneAt: null });
          writes++;
          for (let k = 1; k < ITEMS.length; k++) {
            await updateDoc(ref, { [`items.i${k}`]: Date.now(), doneAt: k === ITEMS.length - 1 ? Date.now() : null, updatedAt: Date.now() });
            writes++;
          }
        } else {
          // Nửa còn lại bấm "Xác nhận tất cả"
          await setDoc(ref, { ...base, items: Object.fromEntries(ITEMS.map((it) => [it.id, Date.now()])), doneAt: Date.now() });
          writes++;
        }
      } catch (e) {
        errors.push(`${u}: ${e.message.split('\n')[0]}`);
      }
    }),
  );
  const ms = Date.now() - t0;
  check(`Không lỗi lưu (${writes} lần lưu trong ${(ms / 1000).toFixed(1)} giây)`, errors.length === 0, errors.slice(0, 3).join(' | '));

  const doneByCount = async () => {
    let n = 0;
    await env.withSecurityRulesDisabled(async (ctx) => {
      const r = await getDoc(doc(ctx.firestore(), 'rollcalls/rcLoad'));
      n = Object.keys(r.data().doneBy || {}).length;
    });
    return n;
  };
  let n = 0;
  for (let i = 0; i < 120 && n < N; i++) {
    await sleep(500);
    n = await doneByCount();
  }
  check(`Máy chủ cộng đủ ${N} người đã xong`, n === N, `${n}/${N}`);

  let progressDocs = 0;
  let rcBytes = 0;
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    progressDocs = (await getDocs(query(collection(db, 'rollcallProgress'), where('rollcallId', '==', 'rcLoad')))).size;
    rcBytes = Buffer.byteLength(JSON.stringify((await getDoc(doc(db, 'rollcalls/rcLoad'))).data()));
  });
  check('Mỗi người một bản ghi tiến độ', progressDocs === N, `${progressDocs}`);
  check('Bản ghi điểm danh vẫn nhỏ (dưới 6 KB)', rcBytes < 6 * 1024, `${(rcBytes / 1024).toFixed(1)} KB`);

  console.log('10 người bỏ tích một việc');
  await Promise.all(
    uids.slice(0, 10).map(async (u) => {
      const db = env.authenticatedContext(u, { email: `${u}@test.vn`, email_verified: true }).firestore();
      await updateDoc(doc(db, `rollcallProgress/rcLoad_${u}`), { 'items.i3': deleteField(), doneAt: null, updatedAt: Date.now() });
    }),
  );
  for (let i = 0; i < 60 && n !== N - 10; i++) {
    await sleep(500);
    n = await doneByCount();
  }
  check('Máy chủ trừ đúng người bỏ tích', n === N - 10, `${n}/${N}`);

  console.log('Quản lý thêm một việc mới');
  await env.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), 'rollcalls/rcLoad'), { items: [...ITEMS, { id: 'i6', text: 'Việc mới' }], updatedAt: Date.now() });
  });
  for (let i = 0; i < 60 && n !== 0; i++) {
    await sleep(500);
    n = await doneByCount();
  }
  check('Thêm việc mới: chưa ai tính là xong', n === 0, `${n}`);

  console.log(`\n${pass} đạt, ${fail} lỗi`);
  await env.cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
