/* Kiểm thử toàn bộ tính năng với nhiều vai trò trên Firebase Emulator.
 * Chạy: bash tests/e2e/run.sh
 * Vai trò: Admin (kiêm Quản lý kho 910), Quản lý kho 911, Nhân viên kho 910, PG Samsung kho 910, Nhân viên kho 911.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:4174';
const PROJECT = 'demo-nhacviec';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents`;
const NEAR = { latitude: 10.762622, longitude: 106.660172, accuracy: 15 };
const FAR = { latitude: 10.85, longitude: 106.78, accuracy: 15 }; // ~14 km
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const SHOTS = process.env.SHOTS || '';

const results = [];
const problems = [];
let section = '';
const sec = (s) => {
  section = s;
  console.log(`\n■ ${s}`);
};
function check(name, ok, extra = '') {
  results.push({ section, name, ok });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
}

async function fsGet(path) {
  const r = await fetch(`${FS}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  return r.ok ? r.json() : null;
}
async function fsSet(path, fields) {
  const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { stringValue: String(v) }])) };
  await fetch(`${FS}/${path}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
async function fsQuery(collection, field, value) {
  const r = await fetch(`${FS}:runQuery`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } } } }),
  });
  const j = await r.json();
  return j.filter((x) => x.document).map((x) => x.document);
}

// Ghi tài liệu với đủ kiểu dữ liệu (số, mảng, đối tượng), dùng để dựng sẵn dữ liệu thử
function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
}
async function fsPut(path, obj) {
  await fetch(`${FS}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, toFs(v)])) }),
  });
}

const users = {};
let rcLink = '';
async function main() {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

  // push: quyền thông báo của máy giả lập ('granted' mặc định để không hiện yêu cầu bật thông báo)
  async function login(key, email, name, push = 'granted') {
    const ctx = await browser.newContext({
      viewport: { width: 430, height: 932 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
      userAgent: UA,
      geolocation: NEAR,
      permissions: ['geolocation', 'camera', 'clipboard-read', 'clipboard-write'],
      timezoneId: 'Asia/Ho_Chi_Minh',
      locale: 'vi-VN',
    });
    await ctx.addInitScript(() => {
      if (location.protocol === 'about:') return; // trang trống (giả lập tắt app): không có localStorage
      localStorage.setItem('nv-install-dismissed', '1');
      // Bảng mời cập nhật số điện thoại, ngày sinh khi mở app: coi như đã bấm "Để sau" để không che các bước kiểm thử
      const getItem0 = Storage.prototype.getItem;
      Storage.prototype.getItem = function (k) {
        return typeof k === 'string' && k.startsWith('nv-contact-later-') ? '1' : getItem0.call(this, k);
      };
      // Mở từ Màn hình chính (iPhone bắt buộc cài app trước khi dùng)
      Object.defineProperty(navigator, 'standalone', { get: () => true });
      window.__nvSoundLog = [];
      // Giả lập lỗi iOS 26 (WebKit 315804): giao dịch ghi IndexedDB treo mãi không xong.
      // App không được phụ thuộc vào việc ghi IndexedDB, nếu không mọi thao tác lưu sẽ treo.
      window.__nvIdbWrites = [];
      if (window.IDBDatabase) {
        const orig = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (names, mode, opts) {
          if (mode !== 'readwrite') return orig.call(this, names, mode, opts);
          window.__nvIdbWrites.push(`${this.name}:${names}`);
          const req = () => ({ addEventListener() {}, removeEventListener() {}, result: undefined, error: null });
          const store = new Proxy({}, { get: (_, k) => (k === 'name' ? String(names) : () => req()) });
          return { objectStore: () => store, addEventListener() {}, removeEventListener() {}, abort() {}, commit() {}, db: this, mode, error: null };
        };
      }
    });
    // Chromium không giao diện luôn báo quyền thông báo là "denied": giả lập quyền theo từng máy, giữ qua lần tải lại
    await ctx.addInitScript((mode) => {
      if (location.protocol === 'about:' || !window.Notification) return;
      let v = mode;
      try {
        v = sessionStorage.getItem('nv-test-perm') || mode;
      } catch {
        /* bỏ qua */
      }
      window.__nvSetPerm = (x) => {
        v = x;
        try {
          sessionStorage.setItem('nv-test-perm', x);
        } catch {
          /* bỏ qua */
        }
      };
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => v });
      // Hộp hỏi của máy: người dùng chọn theo window.__nvPermAnswer (không chọn gì thì vẫn "default")
      Notification.requestPermission = async () => {
        if (v === 'default' && window.__nvPermAnswer) window.__nvSetPerm(window.__nvPermAnswer);
        return v;
      };
    }, push);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`[${key}] lỗi trang: ${e.message}`));
    page.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error' || /permission|PERMISSION_DENIED|FirebaseError|index/i.test(t)) {
        if (/Failed to load resource|favicon|messaging|push/i.test(t)) return;
        const at = m.location()?.url;
        problems.push(`[${key}] console ${m.type()}: ${t.slice(0, 240)}${at ? ` @ ${at.replace(BASE, '')}` : ''}`);
      }
    });
    await page.goto(BASE);
    await page.waitForFunction(() => window.__nvTestSignIn, null, { timeout: 20000 });
    await page.evaluate(([e, n]) => window.__nvTestSignIn(e, n), [email, name]);
    users[key] = { ctx, page, email, name };
    return page;
  }

  // ---------- Tiện ích thao tác ----------
  // Chỉ thao tác trên màn hình đang hiện (màn hình bên dưới vẫn hiển thị một phần khi trượt)
  const notUnder = (sel) => sel.split(',').map((x) => `${x.trim()}:not(.screen[aria-hidden="true"] *)`).join(', ');
  const vis = (page, sel, text) => page.locator(notUnder(sel), text ? { hasText: text } : undefined).filter({ visible: true });
  const noBanner = (page) => page.locator('.nbanner').first().waitFor({ state: 'detached', timeout: 12000 }).catch(() => {});
  const tap = async (page, sel, text) => {
    await noBanner(page);
    await vis(page, sel, text).first().click();
    await page.waitForTimeout(450);
  };
  const cell = (page, text) => tap(page, '.cell', text);
  // Các mục quản lý ở thẻ Thêm (lưới ô nhỏ)
  const menu = (page, text) => tap(page, '.pp-menu button', text);
  const has = async (page, text, timeout = 6000) => {
    try {
      await page.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      return false;
    }
  };
  const hasNot = async (page, text, wait = 1500) => {
    await page.waitForTimeout(wait);
    return (await page.getByText(text, { exact: false }).filter({ visible: true }).count()) === 0;
  };
  // Về trang đầu (nhóm PG chỉ có một trang, không có thanh tab)
  const homeOf = async (page) => {
    for (let i = 0; i < 5 && (await page.locator('.glass-btn[aria-label="Quay lại"]:not(.screen[aria-hidden="true"] *)').filter({ visible: true }).count()); i++) {
      await page.locator('.glass-btn[aria-label="Quay lại"]:not(.screen[aria-hidden="true"] *)').filter({ visible: true }).last().click();
      await page.waitForTimeout(600);
    }
  };
  const tab = async (page, label) => {
    await noBanner(page);
    await page.locator('nav.tabbar button', { hasText: label }).click();
    await page.waitForTimeout(600);
  };
  const back = async (page) => {
    await noBanner(page);
    await vis(page, '.glass-btn[aria-label="Quay lại"]').last().click();
    await page.waitForTimeout(600);
  };
  const action = async (page, text) => {
    await page.locator('.action-btn', { hasText: text }).first().click();
    await page.waitForTimeout(500);
  };
  const alertBtn = async (page, text) => {
    await page.locator('.alert .btn', { hasText: text }).first().click();
    await page.waitForTimeout(500);
  };
  const prompt = async (page, value, ok) => {
    await page.locator('.alert-input').fill(value);
    await alertBtn(page, ok);
  };
  const sheet = (page) => page.locator('.sheet').last();
  const sheetDone = async (page, label) => {
    const s = sheet(page);
    if (label) await s.locator('.sheet-head .glass-btn', { hasText: label }).click();
    else await s.locator('.sheet-head .glass-btn[aria-label="Xong"]').click();
    await page.waitForTimeout(800);
  };
  const shot = async (page, name) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };

  async function register(page, roleDesc, code, name, store, chainLabel) {
    await page.locator('.cell', { hasText: roleDesc }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.field input').nth(0).fill(code);
    await page.locator('.field input').nth(1).fill(name);
    await page.locator('.field input').nth(2).fill(store);
    await page.waitForTimeout(1500);
    if (chainLabel) await page.locator('.cell', { hasText: chainLabel }).first().click();
  }

  // Chạy kiểm thử lúc khuya: hạn mặc định là sáng mai nên app tự hẹn gửi 07:00 — tắt hẹn để giao ngay
  async function sendNow(page) {
    if (await sheet(page).locator('.sheet-head .glass-btn', { hasText: 'Hẹn gửi' }).count()) {
      await sheet(page).locator('.cell', { hasText: 'Hẹn giờ gửi' }).locator('input').uncheck();
    }
  }

  async function newTask(page, { title, scope, people = [], pick, label, each, approval, priority }) {
    await tap(page, '.glass-btn[aria-label="Giao việc mới"]');
    const s = sheet(page);
    await s.locator('input[placeholder="Tiêu đề công việc"]').fill(title);
    if (scope && scope !== 'Cá nhân') await s.locator('.segmented button', { hasText: scope }).first().click();
    if (people.length) {
      await s.locator('.cell', { hasText: 'Nhân viên' }).first().click();
      await page.waitForTimeout(600);
      for (const p of people) await sheet(page).locator('.cell', { hasText: p }).first().click();
      await sheetDone(page);
    }
    if (pick) {
      await sheet(page).locator('.cell', { hasText: pick.cell }).first().click();
      await page.waitForTimeout(400);
      await action(page, pick.value);
    }
    if (label) await sheet(page).locator('.task-labels .chip', { hasText: label }).first().click();
    if (each) await sheet(page).locator('.cell', { hasText: 'Từng người phải xác nhận' }).locator('input').check();
    if (approval) await sheet(page).locator('.cell', { hasText: 'Cần quản lý duyệt' }).locator('input').check();
    if (priority) await sheet(page).locator('.segmented button', { hasText: priority }).last().click();
    await sendNow(page);
    await sheetDone(page, 'Giao');
  }

  // Tự kiểm tra: phải chạm từng tiêu chí, còn thiếu thì chưa gửi được báo cáo
  async function tickCriteria(page) {
    const rows = page.locator('.camera .section', { hasText: 'Tự kiểm tra' }).last().locator('button.cell');
    await rows.first().waitFor({ timeout: 10000 });
    for (let i = 0, n = await rows.count(); i < n; i++) await rows.nth(i).click();
    await page.waitForTimeout(300);
  }

  async function captureAndSend(page, { expectBlocked = false } = {}) {
    await page.locator('.camera .shutter').waitFor({ timeout: 10000 });
    await page.waitForTimeout(1500);
    await page.locator('.shutter').click();
    await page.waitForTimeout(700);
    await page.locator('.shutter').click();
    await page.waitForTimeout(700);
    await page.locator('.camera-top .glass-btn', { hasText: 'Tiếp' }).click();
    await page.waitForTimeout(1500);
    await tickCriteria(page);
    const btn = page.locator('.camera .bottom-bar .btn');
    if (expectBlocked) return btn;
    await btn.click();
    await page.waitForTimeout(2500);
    return btn;
  }

  // =====================================================================
  // TEST CTKM: kho 940 riêng (tự tạo tài khoản), chạy riêng được bằng ONLY=quiz
  async function authUid(email, name) {
    const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=fake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub: email, email, email_verified: true, name }))}&providerId=google.com`,
        requestUri: 'http://localhost',
        returnIdpCredential: true,
        returnSecureToken: true,
      }),
    });
    return (await r.json()).localId;
  }
  async function quizSection() {
    sec('19. TEST CTKM: soạn đề, làm bài, chấm điểm, thống kê, nhắc nhở, đáp án');
    const t0 = Date.now();
    const vnD = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
    await fsPut('stores/940', { code: '940', name: 'ĐMX Thử 940', chain: 'DMX', deadline: '21:00', reminderTimes: [], digestTime: '07:30', quietStart: '23:59', quietEnd: '00:00', retentionDays: 15, escalateMinutes: 30, radius: 200, minPhotos: 1, location: null, departments: [], brands: [], createdAt: t0 });
    const people = [
      ['qm', 'ql940@test.vn', 'Quản Lý Bốn', 'manager'],
      ['qa', 'an940@test.vn', 'Trần Văn An', 'staff'],
      ['qb', 'binh940@test.vn', 'Lê Thị Bình', 'staff'],
    ];
    const U = {};
    for (const [k, email, name, role] of people) {
      const uid = await authUid(email, name);
      U[k] = uid;
      await fsPut(`users/${uid}`, { uid, email, fullName: name, role, status: 'active', storeCode: '940', createdAt: t0 - 864e5 * 30, approvedAt: t0 - 864e5 * 30 });
    }
    const QM = await login('QL 940 (test)', 'ql940@test.vn', 'Quản Lý Bốn');
    await QM.locator('nav.tabbar').waitFor({ timeout: 15000 }).catch(() => {});
    await vis(QM, '.quick button', 'Test CTKM').first().click();
    await QM.waitForTimeout(700);
    check('Nút nhanh "Test CTKM" mở danh sách bài test của quản lý', await has(QM, 'Chưa có bài test đang mở'));
    await tap(QM, '.glass-btn[aria-label="Tạo bài test"]');
    await vis(QM, 'input[aria-label="Tên bài test"]').fill('CTKM Máy lạnh T12');
    await vis(QM, 'textarea[aria-label="Nội dung CTKM"]').fill('Máy lạnh Daikin 1HP giảm 500.000đ, tặng ống đồng.');
    await tap(QM, '.btn', 'Dán đề');
    await sheet(QM).locator('textarea[aria-label="Nội dung đề"]').fill(`Câu 1: Giá máy lạnh Daikin 1HP trong CTKM là bao nhiêu? (x2)
A. 7.990.000
*B. 8.490.000
C. 8.990.000
Giải thích: Giảm 500.000đ so với giá niêm yết

Câu 2: Những sản phẩm nào được tặng quà?
*A. Tủ lạnh
B. Tivi
*C. Máy giặt

Câu 3: Khách trả góp 0% được giảm thêm 10%.
A. Đúng
*B. Sai

Câu 4: Mua máy lạnh được tặng ___ và giảm ___ khi thanh toán thẻ
Đáp án: ống đồng / bộ ống đồng | 500.000`);
    check('Dán đề: đọc được 4 câu, đúng loại', await has(QM, 'Đọc được 4 câu'));
    await sheetDone(QM, 'Thêm 4 câu');
    check('Danh sách câu hỏi hiện đủ 4 câu kèm đáp án đúng', (await vis(QM, '.quiz-qcard').count()) === 4 && (await vis(QM, '.quiz-key-chip.ok').count()) >= 5);
    // Làm thử ngay trên máy (không lưu)
    await tap(QM, '.glass-btn[aria-label="Làm thử"]');
    check('Làm thử: vào bài ngay, có ghi chú không lưu kết quả và đồng hồ', (await has(QM, 'Làm thử — không lưu kết quả')) && (await vis(QM, '.quiz-timer').count()) === 1);
    await tap(QM, '.glass-btn[aria-label="Tạm thoát"]');
    // Hạn chót ngày mai để không phụ thuộc giờ chạy thử
    await vis(QM, 'input[aria-label="Ngày hạn"]').fill(vnD(t0 + 864e5));
    // Hẹn giờ gửi: bật thì hiện ngày/giờ gửi, ghi người được giao chưa thấy bài cho đến lúc đó
    await vis(QM, 'input[aria-label="Hẹn giờ gửi"]').first().click();
    await QM.waitForTimeout(300);
    await vis(QM, '.send-date').first().fill(vnD(t0 + 864e5));
    await vis(QM, '.send-time').first().fill('07:30');
    await QM.waitForTimeout(300);
    const qHint = await vis(QM, '.send-hint').first().innerText().catch(() => '');
    check('Bài test: bật hẹn giờ gửi, ghi rõ người được giao chưa thấy cho đến 07:30 ngày mai', /Người được giao chưa thấy bài test cho đến 07:30 ngày mai/.test(qHint), qHint);
    await shot(QM, 'quiz-send-time');
    check('Bài test hẹn giờ: nút cuối đổi thành "Hẹn gửi"', (await vis(QM, '.bottom-bar .btn', 'Hẹn gửi').count()) === 1 && (await vis(QM, '.bottom-bar .btn', 'Mở bài test').count()) === 0);
    // Tắt hẹn giờ: mở bài ngay như bình thường
    await vis(QM, 'input[aria-label="Hẹn giờ gửi"]').first().click();
    await QM.waitForTimeout(300);
    await tap(QM, '.bottom-bar .btn', 'Mở bài test');
    check('Hỏi lại trước khi mở bài test cho 2 người', await has(QM, 'Mở bài test cho 2 người?'));
    await alertBtn(QM, 'Mở bài test');
    check('Mở bài test thành công', await has(QM, 'Đã mở bài test cho 2 người', 8000));
    const quizDoc = (await fsQuery('quizzes', 'storeCode', '940'))[0];
    const quizId = quizDoc.name.split('/').pop();
    const qf = quizDoc.fields;
    const assignees = qf.assignees.arrayValue.values.map((v) => v.stringValue).sort();
    check('Máy chủ: bài test đang mở, giao đúng 2 nhân viên (không giao người tạo)', qf.status.stringValue === 'open' && assignees.join() === [U.qa, U.qb].sort().join() && qf.questionCount.integerValue === '4');
    check('Thông tin bài test nhân viên đọc được không chứa câu hỏi và đáp án', !JSON.stringify(qf).includes('8.490.000') && !JSON.stringify(qf).includes('correct'));
    const keyDoc = await fsGet(`quizKeys/${quizId}`);
    check('Câu hỏi và đáp án lưu riêng (chỉ quản lý đọc được)', keyDoc && keyDoc.fields.items.arrayValue.values.length === 4);
    const notesA = await fsQuery('notifications', 'uid', U.qa);
    check('Nhân viên nhận thông báo có bài test mới', notesA.some((n) => n.fields.title.stringValue === 'Bài test mới: CTKM Máy lạnh T12' && n.fields.link.stringValue === `quiz:${quizId}`));

    // Trả lời câu đang hiện theo nội dung câu hỏi (đề xáo trộn mỗi người một kiểu)
    const qTitle = (P) => vis(P, '.navbar-title').first().innerText().catch(() => '');
    let autoNext = 0;
    // Khung app không được cuộn lệch (thanh tab ẩn nằm dưới đáy khung)
    const appShift = (P) => P.evaluate(() => { const a = document.querySelector('.app'); return a ? a.scrollTop + a.scrollLeft : -1; });
    const answerCurrent = async (P, good) => {
      P._qt = await qTitle(P);
      const text = await vis(P, '.quiz-q-text').first().innerText();
      if (/Giá máy lạnh/.test(text)) await vis(P, '.quiz-opt', good ? '8.490.000' : '7.990.000').first().click();
      else if (/được tặng quà/.test(text)) {
        await vis(P, '.quiz-opt', 'Tủ lạnh').first().click();
        await vis(P, '.quiz-opt', good ? 'Máy giặt' : 'Tivi').first().click();
      } else if (/trả góp/.test(text)) await vis(P, '.quiz-opt', good ? 'Sai' : 'Đúng').first().click();
      else {
        await vis(P, 'input[aria-label="Ô trống 1"]').fill(good ? 'ong dong' : 'quạt');
        await vis(P, 'input[aria-label="Ô trống 2"]').fill(good ? '500k' : '300k');
      }
      await P.waitForTimeout(200);
    };
    const nextOrReview = async (P) => {
      // Câu chọn 1 đáp án tự sang câu tiếp sau khi chọn
      await P.waitForTimeout(900);
      const before = P._qt;
      P._qt = null;
      if (before && (await qTitle(P)) !== before) {
        autoNext++;
        return;
      }
      const nx = vis(P, '.bottom-bar .btn', 'Câu tiếp');
      if (await nx.count()) await nx.first().click();
      else await vis(P, '.bottom-bar .btn', 'Xem lại và nộp').first().click();
      await P.waitForTimeout(350);
    };

    // ---- Nhân viên An: làm 2 câu, thoát, vào làm tiếp, rời app 1 lần, đúng hết → Xuất sắc
    const QA = await login('NV An 940', 'an940@test.vn', 'Trần Văn An');
    check('Hôm nay của nhân viên có "Bài test cần làm"', await has(QA, 'Bài test cần làm', 12000));
    check('Nút Test CTKM có số bài cần làm', (await vis(QA, '.quick button', 'Test CTKM').locator('.badge').innerText().catch(() => '')) === '1');
    await vis(QA, '.cell', 'CTKM Máy lạnh T12').first().click();
    await QA.waitForTimeout(600);
    check('Giới thiệu: số câu, thời gian, điểm đạt, nội dung CTKM', (await has(QA, '4 câu')) && (await has(QA, '15 phút')) && (await has(QA, 'Đạt từ 80%')) && (await has(QA, 'tặng ống đồng')));
    await shot(QA, 'quiz-intro');
    await tap(QA, '.bottom-bar .btn', 'Bắt đầu làm bài');
    check('Đếm ngược 3-2-1 trước khi vào bài (có âm báo)', (await has(QA, 'Sẵn sàng chưa nào?', 2000)) && (await vis(QA, '.quiz-count').count()) === 1 && (await QA.evaluate(() => window.__nvSoundLog || [])).includes('quiz-count-3'));
    await shot(QA, 'quiz-countdown');
    check('Vào câu 1/4, có đồng hồ đếm ngược theo máy chủ', (await has(QA, 'Câu 1/4', 10000)) && /1[45]:\d\d/.test(await vis(QA, '.quiz-timer').first().innerText()));
    await QA.waitForTimeout(700);
    await shot(QA, 'quiz-q1');
    await answerCurrent(QA, true);
    await vis(QA, '.bottom-bar .btn[aria-label="Đánh dấu xem lại"]').first().click();
    await QA.waitForTimeout(350);
    await shot(QA, 'quiz-q1-answered');
    await nextOrReview(QA);
    check('Gắn cờ thì không tự sang câu, bấm Câu tiếp sang câu 2', await has(QA, 'Câu 2/4', 3000));
    await answerCurrent(QA, true);
    await QA.waitForTimeout(900);
    // Câu 2 nếu là câu chọn 1 đáp án thì đã tự sang câu 3 → quay lại câu 2 rồi mới thoát
    if ((await qTitle(QA)) !== 'Câu 2/4') {
      autoNext++;
      await tap(QA, '.bottom-bar .btn[aria-label="Câu trước"]');
    }
    await QA.waitForTimeout(1500); // tự lưu nháp
    await tap(QA, '.glass-btn[aria-label="Tạm thoát"]');
    await alertBtn(QA, 'Thoát');
    const att1 = (await fsQuery('quizAttempts', 'uid', U.qa))[0];
    check('Thoát giữa chừng: câu trả lời đã lưu trên máy chủ, chưa nộp', att1 && Object.keys(att1.fields.answers.mapValue.fields || {}).length === 2 && att1.fields.submittedAt.nullValue === null);
    await vis(QA, '.cell', 'CTKM Máy lạnh T12').first().click();
    await QA.waitForTimeout(600);
    check('Vào lại: nút "Làm tiếp"', (await vis(QA, '.bottom-bar .btn', 'Làm tiếp').count()) === 1);
    await tap(QA, '.bottom-bar .btn', 'Làm tiếp');
    check('Làm tiếp đúng câu đang làm, giữ câu trả lời cũ', (await has(QA, 'Câu 2/4', 8000)) && (await vis(QA, '.quiz-opt.on').count()) + (await vis(QA, '.quiz-blank').evaluateAll((els) => els.filter((e) => e.value).length)) > 0);
    // Rời app (chuyển sang app khác) rồi quay lại
    await QA.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await nextOrReview(QA);
    await answerCurrent(QA, true);
    await shot(QA, 'quiz-q3');
    await QA.evaluate(() => document.querySelector('.app')?.scrollTo(0, 200));
    check('Khung app không bị cuộn lệch (không hở khoảng trắng dưới đáy)', (await appShift(QA)) === 0);
    await nextOrReview(QA);
    await answerCurrent(QA, true);
    check('Trả lời hết: hiện lời cổ vũ', await has(QA, 'Trả lời hết rồi', 2000));
    await shot(QA, 'quiz-cheer');
    await nextOrReview(QA);
    check('Màn xem lại: 4/4 câu đã trả lời, có câu đánh dấu', (await has(QA, 'Xem lại trước khi nộp')) && (await has(QA, '4/4 câu đã trả lời'.replace('4/4', '4'))) && (await vis(QA, '.quiz-dot.done').count()) === 4 && (await vis(QA, '.quiz-dot.flag').count()) === 1);
    await shot(QA, 'quiz-review');
    await tap(QA, '.bottom-bar .btn', 'Nộp bài');
    await alertBtn(QA, 'Nộp bài');
    check('Nộp bài: màn "Đang chấm bài"', await has(QA, 'Đang chấm bài', 3000));
    await shot(QA, 'quiz-grading');
    const tileText = async (P, label) => (await vis(P, '.quiz-stat-tile', label).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
    check('Kết quả: Xuất sắc 100%, 4/4 câu đúng, 5/5 điểm, 3 sao', (await has(QA, 'Xuất sắc!', 12000)) && (await has(QA, '100%')) && (await tileText(QA, 'điểm')) === '5/5 điểm' && (await tileText(QA, 'câu đúng')) === '4/4 câu đúng' && (await vis(QA, '.quiz-result .quiz-star.on').count()) === 3);
    await QA.waitForTimeout(800);
    const fx = await QA.evaluate(() => ({ confetti: window.__nvConfetti || 0, sound: window.__nvSoundLog || [] }));
    check('Hiệu ứng xuất sắc: pháo giấy, cúp vàng, âm thanh chiến thắng, tiếng chọn đáp án', fx.confetti > 0 && fx.sound.includes('quiz-excellent') && fx.sound.includes('quiz-tap') && (await vis(QA, '.quiz-result.excellent').count()) === 1);
    await QA.waitForTimeout(1200);
    await shot(QA, 'quiz-excellent');
    const resA = await fsGet(`quizResults/${quizId}_${U.qa}`);
    check('Máy chủ chấm: 100%, 1 lượt, ghi 1 lần rời app', resA && resA.fields.bestPct.integerValue === '100' && resA.fields.attempts.integerValue === '1' && resA.fields.leftApp.integerValue === '1', JSON.stringify(resA?.fields?.leftApp));
    await tap(QA, '.bottom-bar .btn', 'Xong');
    check('Làm xong: hết mục "Bài test cần làm"', await hasNot(QA, 'Bài test cần làm'));

    // ---- Nhân viên Bình (giao diện tối): làm sai 3 câu → Chưa đạt, chưa thấy đáp án
    const QB = await login('NV Bình 940', 'binh940@test.vn', 'Lê Thị Bình');
    await QB.emulateMedia({ colorScheme: 'dark' });
    await QB.waitForTimeout(1500);
    await vis(QB, '.quick button', 'Test CTKM').first().click();
    await QB.waitForTimeout(700);
    await vis(QB, '.cell', 'CTKM Máy lạnh T12').first().click();
    await QB.waitForTimeout(600);
    await shot(QB, 'quiz-intro-dark');
    await tap(QB, '.bottom-bar .btn', 'Bắt đầu làm bài');
    await has(QB, 'Câu 1/4', 10000);
    const autoBefore = autoNext;
    for (let i = 0; i < 4; i++) {
      await QB.waitForTimeout(500);
      const text = await vis(QB, '.quiz-q-text').first().innerText();
      await answerCurrent(QB, /trả góp/.test(text));
      await shot(QB, `quiz-q${i + 1}-dark`);
      await nextOrReview(QB);
    }
    check('Chọn 1 đáp án lần đầu thì tự sang câu tiếp', autoNext > autoBefore, `${autoNext - autoBefore} lần`);
    await shot(QB, 'quiz-review-dark');
    await tap(QB, '.bottom-bar .btn', 'Nộp bài');
    await alertBtn(QB, 'Nộp bài');
    check('Kết quả chưa đạt: lời động viên, rung nhẹ, âm báo nhẹ', (await has(QB, 'Chưa đạt rồi', 12000)) && (await has(QB, 'bạn làm được mà')) && (await vis(QB, '.quiz-result.fail').count()) === 1 && (await QB.evaluate(() => window.__nvSoundLog || [])).includes('quiz-fail'));
    check('Hiện các câu chưa đúng, chưa lộ đáp án khi bài test chưa kết thúc', (await has(QB, 'Câu chưa đúng (3)')) && (await has(QB, 'Đáp án đúng và giải thích sẽ hiện khi bài test kết thúc')) && (await hasNot(QB, '8.490.000', 300)));
    check('Còn lượt: có nút Làm lại (còn 1)', (await vis(QB, '.bottom-bar .btn', 'Làm lại (còn 1)').count()) === 1);
    await QB.waitForTimeout(1500);
    await shot(QB, 'quiz-fail-dark');
    await tap(QB, '.bottom-bar .btn', 'Xong');

    // ---- Quản lý: thống kê, xếp hạng, từng câu, nhắc làm lại, chép báo cáo, kết thúc
    await homeOf(QM);
    await tab(QM, 'Tổng quan');
    await QM.waitForTimeout(1500);
    const kpi = vis(QM, '.stat[aria-label="Test CTKM"]');
    check('Tổng quan có thẻ Test CTKM: 2/2 đã làm, Đạt 1 · Không đạt 1', (await kpi.count()) === 1 && /2\s*\/2 đã làm/.test(await kpi.innerText()) && (await kpi.innerText()).includes('Đạt 1 · Không đạt 1 · Chưa làm 0'));
    await kpi.click();
    await QM.waitForTimeout(1000);
    const statNum = async (label) => (await vis(QM, `.stat [aria-label="${label}"]`).first().innerText()).replace(/\s/g, '');
    check('Thống kê bài test: Đã làm 2/2, Đạt 1, Không đạt 1, Chưa làm 0', (await statNum('Đã làm')) === '2/2' && (await statNum('Đạt')) === '1' && (await statNum('Không đạt')) === '1' && (await statNum('Chưa làm')) === '0');
    check('Danh sách theo người: Bình không đạt, An đạt xếp hạng 1 kèm cúp', (await has(QM, 'Không đạt (1)')) && (await vis(QM, '.cell', 'Lê Thị Bình').count()) === 1 && (await vis(QM, '.quiz-rank.r1').count()) === 1 && (await vis(QM, '.cell', 'Trần Văn An').locator('.quiz-score.passed').innerText()).includes('100%'));
    check('Ghi số lần rời app khi làm bài', await has(QM, 'rời app 1 lần'));
    await shot(QM, 'quiz-stats');
    await vis(QM, '.segmented button', 'Từng câu').first().click();
    await QM.waitForTimeout(700);
    check('Phân tích từng câu: tỉ lệ đúng và phương án sai chọn nhiều nhất', (await vis(QM, '.quiz-qstat').count()) === 4 && (await has(QM, 'Sai nhiều nhất')) && (await has(QM, '1/2 người đúng')));
    await vis(QM, '.segmented button', 'Nhân viên').first().click();
    await tap(QM, '.btn', 'Nhắc làm lại (1)');
    await alertBtn(QM, 'Gửi nhắc');
    check('Nhắc người chưa đạt làm lại', await has(QM, 'Đã nhắc 1 người', 6000));
    const notesB = await fsQuery('notifications', 'uid', U.qb);
    check('Bình nhận lời nhắc làm lại', notesB.some((n) => n.fields.title.stringValue === 'Làm lại bài test: CTKM Máy lạnh T12'));
    await vis(QM, '.stat', 'Báo cáo').first().click();
    await QM.waitForTimeout(600);
    const clip = await QM.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    check('Chép báo cáo gửi Zalo', clip.startsWith('KẾT QUẢ BÀI TEST: CTKM MÁY LẠNH T12') && clip.includes('• Đã làm: 2/2') && clip.includes('KHÔNG ĐẠT (1)\n1. Lê Thị Bình'), clip.slice(0, 120));
    // Xem bài làm của một người
    await vis(QM, '.cell', 'Lê Thị Bình').first().click();
    await QM.waitForTimeout(1500);
    // Tiêu đề hiện ngay; phương án và đáp án hiện khi máy chủ trả đáp án (quizReview)
    await vis(QM, '.quiz-opt.wrong').first().waitFor({ timeout: 8000 }).catch(() => {});
    check('Quản lý xem bài làm từng người kèm đáp án đúng', (await has(QM, 'Bài làm · Lê Thị Bình', 8000)) && (await vis(QM, '.quiz-opt.right').count()) >= 3 && (await vis(QM, '.quiz-opt.wrong').count()) >= 1);
    await back(QM);
    await tap(QM, '.glass-btn[aria-label="Thao tác bài test"]');
    await action(QM, 'Kết thúc bài test ngay');
    await alertBtn(QM, 'Kết thúc');
    check('Kết thúc bài test', await has(QM, 'Đã kết thúc bài test', 6000));
    let ended = false;
    for (let i = 0; i < 20 && !ended; i++) {
      await QM.waitForTimeout(1000);
      ended = (await fsQuery('notifications', 'uid', U.qb)).some((n) => n.fields.title.stringValue === 'Đã có đáp án: CTKM Máy lạnh T12');
    }
    check('Kết thúc: người đã làm nhận thông báo "Đã có đáp án"', ended);
    const mNotes = await fsQuery('notifications', 'uid', U.qm);
    check('Người tạo nhận tóm tắt kết quả khi bài test kết thúc', mNotes.some((n) => n.fields.title.stringValue === 'Bài test đã kết thúc: CTKM Máy lạnh T12' && n.fields.body.stringValue.startsWith('Đạt 1/2 · Không đạt 1 · Chưa làm 0')));

    // ---- Bình xem đáp án và giải thích
    await homeOf(QB);
    await vis(QB, '.quick button', 'Test CTKM').first().click();
    await QB.waitForTimeout(800);
    await vis(QB, '.cell', 'CTKM Máy lạnh T12').first().click();
    await QB.waitForTimeout(600);
    check('Bài test đã kết thúc: không làm lại được nữa, có nút xem đáp án', (await vis(QB, '.bottom-bar .btn', 'Làm lại').count()) === 0 && (await vis(QB, '.bottom-bar .btn', 'Xem đáp án và giải thích').count()) === 1);
    await tap(QB, '.bottom-bar .btn', 'Xem đáp án và giải thích');
    check('Xem đáp án: đúng/sai từng câu, đáp án đúng, giải thích', (await has(QB, 'Giảm 500.000đ so với giá niêm yết', 10000)) && (await vis(QB, '.quiz-rq.bad').count()) === 3 && (await vis(QB, '.quiz-rq.ok').count()) === 1 && (await has(QB, 'Đáp án: ống đồng / bộ ống đồng')));
    await shot(QB, 'quiz-answers');

    // ---- File Excel câu hỏi: xuất đề, tải file mẫu, nhập file đã điền
    const zlib = require('zlib');
    const unzipAny = (buf) => {
      const out = {};
      const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      let p = buf.readUInt32LE(eocd + 16);
      for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
        const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
        const name = buf.slice(p + 46, p + 46 + nl).toString();
        const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
        const raw = buf.slice(start, start + size);
        out[name] = method === 8 ? zlib.inflateRawSync(raw) : raw;
        p += 46 + nl + el + cl;
      }
      return out;
    };
    // Gói lại có nén như Excel lưu file
    const zipDeflate = (files) => {
      const parts = [], cen = [];
      let off = 0;
      for (const [name, raw] of Object.entries(files)) {
        const comp = zlib.deflateRawSync(raw), nb = Buffer.from(name), crc = zlib.crc32(raw);
        const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
        const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
        parts.push(lh, nb, comp); cen.push(ch, nb); off += 30 + nb.length + comp.length;
      }
      const cd = Buffer.concat(cen), end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
      return Buffer.concat([...parts, cd, end]);
    };
    const download = async (page, doClick) => {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), doClick()]);
      return { name: dl.suggestedFilename(), files: unzipAny(require('fs').readFileSync(await dl.path())) };
    };
    const sheetText = (f) => (f['xl/worksheets/sheet1.xml'] || '').toString();
    // Xuất đề của bài test đã có
    const exp1 = await download(QM, async () => {
      await tap(QM, '.glass-btn[aria-label="Thao tác bài test"]');
      await action(QM, 'Xuất đề ra Excel');
    });
    check('Xuất đề bài test ra file Excel (đủ câu hỏi, đáp án)', exp1.name === 'De-test-CTKM-May-lanh-T12.xlsx' && sheetText(exp1.files).includes('Giá máy lạnh Daikin 1HP') && sheetText(exp1.files).includes('ống đồng / bộ ống đồng | 500.000'), exp1.name);
    // Bài mới: tải file mẫu
    await back(QM);
    await vis(QM, '.quick button', 'Test CTKM').first().click();
    await QM.waitForTimeout(700);
    await tap(QM, '.glass-btn[aria-label="Tạo bài test"]');
    await vis(QM, 'input[aria-label="Tên bài test"]').fill('CTKM từ Excel');
    const tplFile = await download(QM, () => tap(QM, '.btn', 'Tải file mẫu'));
    const wbXml = (tplFile.files['xl/workbook.xml'] || '').toString();
    check('Tải file mẫu: có trang Câu hỏi (4 dòng ví dụ, danh sách chọn loại câu) và trang Hướng dẫn', tplFile.name === 'Mau-cau-hoi-Test-CTKM.xlsx' && wbXml.includes('Câu hỏi') && wbXml.includes('Hướng dẫn') && sheetText(tplFile.files).includes('>VD4<') && sheetText(tplFile.files).includes('dataValidation'), tplFile.name);
    const fileInput = QM.locator('input[aria-label="Chọn file câu hỏi"]');
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    await fileInput.setInputFiles({ name: tplFile.name, mimeType: XLSX, buffer: zipDeflate(tplFile.files) });
    check('Nhập file mẫu chưa điền: báo chỉ có dòng ví dụ', await has(QM, 'File chưa có câu hỏi nào', 8000));
    await alertBtn(QM, 'OK');
    // Điền file: dùng các dòng ví dụ làm câu hỏi thật, lưu lại (nén như Excel)
    const filled = { ...tplFile.files, 'xl/worksheets/sheet1.xml': Buffer.from(sheetText(tplFile.files).replace(/>VD(\d)</g, '>$1<')) };
    await fileInput.setInputFiles({ name: 'de-ctkm.xlsx', mimeType: XLSX, buffer: zipDeflate(filled) });
    check('Nhập file Excel đã điền: đọc được 4 câu, đều hợp lệ', (await has(QM, 'Đọc được 4 câu', 8000)) && (await has(QM, 'Các câu đều hợp lệ')));
    await shot(QM, 'quiz-import');
    await sheetDone(QM, 'Thêm 4 câu');
    check('Thêm câu từ file: 4 câu, đúng loại và đáp án', (await vis(QM, '.quiz-qcard').count()) === 4 && (await vis(QM, '.quiz-qcard .quiz-key-chip.ok').count()) === 6 && (await vis(QM, '.quiz-qcard.bad').count()) === 0);
    const exp2 = await download(QM, async () => {
      await tap(QM, '.btn', 'Tải file mẫu');
      await action(QM, 'Xuất 4 câu đang có ra Excel');
    });
    check('Xuất các câu đang soạn ra Excel', exp2.name === 'De-test-CTKM-tu-Excel.xlsx' && sheetText(exp2.files).includes('Mua máy lạnh được tặng kèm những gì?') && !sheetText(exp2.files).includes('>VD1<'), exp2.name);
    await tap(QM, '.bottom-bar .btn', 'Lưu nháp');
    check('Lưu nháp bài test nhập từ Excel', await has(QM, 'Đã lưu nháp', 8000));
    const keys = await fsQuery('quizKeys', 'storeCode', '940');
    check('Máy chủ: lưu đủ 4 câu nhập từ Excel (đáp án ô trống lưu đúng dạng)', keys.some((k) => (k.fields.items?.arrayValue?.values || []).length === 4 && JSON.stringify(k).includes('VP Bank') && JSON.stringify(k).includes('"alts"')));
    // Bài test hẹn giờ gửi: người được giao chưa thấy; quản lý thấy giờ gửi, còn bao lâu và gửi ngay được
    const tq = Date.now();
    await fsPut('quizzes/e2e-qz-sched', {
      id: 'e2e-qz-sched', storeCode: '940', title: 'CTKM hẹn giờ', promo: 'Giảm giá tủ lạnh', images: [], status: 'open', audience: { all: false, groups: [], uids: [U.qa] }, assignees: [U.qa],
      passPct: 80, attemptsAllowed: 1, timeLimitMin: 10, shuffleQuestions: false, shuffleOptions: false, openAt: tq + 26 * 3600000, dueAt: tq + 3 * 864e5,
      questionCount: 4, totalPoints: 4, createdBy: U.qm, createdByName: 'Quản Lý Bốn', createdAt: tq, updatedAt: tq, publishedAt: tq, reminded: {},
    });
    await homeOf(QM);
    await vis(QM, '.quick button', 'Test CTKM').first().click();
    await QM.waitForTimeout(900);
    const qBadge = await vis(QM, '.quiz-mcard', 'CTKM hẹn giờ').first().locator('.send-badge').innerText().catch(() => '');
    check('Thẻ bài test hẹn giờ ghi giờ gửi và còn bao lâu', /Gửi .+ · còn 1 ngày/.test(qBadge), qBadge);
    await homeOf(QA);
    await vis(QA, '.quick button', 'Test CTKM').first().click();
    await QA.waitForTimeout(900);
    check('Người được giao chưa thấy bài test hẹn giờ', await hasNot(QA, 'CTKM hẹn giờ'));
    await vis(QM, '.quiz-mcard', 'CTKM hẹn giờ').first().click();
    await QM.waitForTimeout(900);
    check('Chi tiết bài test: nhãn "Hẹn gửi", khung giờ gửi, nút Gửi ngay', (await vis(QM, '.sched-notice', 'Hẹn gửi lúc').count()) === 1 && (await vis(QM, '.sched-notice .btn', 'Gửi ngay').count()) === 1);
    await shot(QM, 'quiz-sched-notice');
    await vis(QM, '.sched-notice .btn', 'Gửi ngay').first().click();
    await QM.waitForTimeout(400);
    await alertBtn(QM, 'Gửi ngay');
    await QM.waitForTimeout(1200);
    const qzRel = (await fsGet('quizzes/e2e-qz-sched')).fields;
    check('Gửi ngay: bỏ giờ hẹn, người được giao thấy bài và được báo "Bài test mới"', !qzRel.openAt?.integerValue && (await has(QA, 'CTKM hẹn giờ', 10000)) && (await fsQuery('notifications', 'uid', U.qa)).some((n) => n.fields.title.stringValue === 'Bài test mới: CTKM hẹn giờ'));
    // Nhân bản bài test: bản nháp mới "(bản sao)", đủ câu hỏi, chưa ai làm
    const qOrig = (await fsQuery('quizzes', 'title', 'CTKM Máy lạnh T12'))[0];
    await homeOf(QM);
    await vis(QM, '.quick button', 'Test CTKM').first().click();
    await QM.waitForTimeout(900);
    if (qOrig.fields.status.stringValue === 'closed') await tap(QM, '.segmented button', 'Đã kết thúc');
    await vis(QM, '.quiz-mcard', 'CTKM Máy lạnh T12').first().click();
    await QM.waitForTimeout(900);
    await tap(QM, '.glass-btn[aria-label="Thao tác bài test"]');
    check('Bài test: menu có "Nhân bản"', (await QM.locator('.action-btn', { hasText: 'Nhân bản' }).count()) === 1);
    await action(QM, 'Nhân bản');
    await QM.waitForTimeout(1200);
    const qCopyTitle = await vis(QM, 'input[aria-label="Tên bài test"]').first().inputValue().catch(() => '');
    const qCards = await vis(QM, '.quiz-qcard').count();
    check('Nhân bản bài test: tên "(bản sao)", đủ câu hỏi như bài gốc', qCopyTitle === 'CTKM Máy lạnh T12 (bản sao)' && qCards === Number(qOrig.fields.questionCount.integerValue), `${qCopyTitle} · ${qCards} câu`);
    // Người làm bài: giữ như bài gốc
    const qWho = async () => {
      const sec = vis(QM, '.section', 'Người làm bài').first();
      await sec.scrollIntoViewIfNeeded().catch(() => {});
      return ((await sec.innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
    };
    const who1 = await qWho();
    check('Nhân bản bài test: giữ người làm bài như bài gốc (Tất cả nhân viên · 2 người)', who1.includes('Tất cả nhân viên') && who1.includes('Giữ người làm bài như bài gốc. Sẽ giao cho 2 người'), who1);
    await shot(QM, 'quiz-duplicate');
    await tap(QM, '.bottom-bar .btn', 'Lưu nháp');
    check('Lưu bản sao thành bài nháp mới, bài gốc giữ nguyên', (await has(QM, 'Đã lưu nháp', 8000)) && (await fsQuery('quizzes', 'title', 'CTKM Máy lạnh T12 (bản sao)')).some((x) => x.fields.status.stringValue === 'draft') && (await fsGet(qOrig.name.split('/documents/')[1])).fields.title.stringValue === 'CTKM Máy lạnh T12');
    check('Máy chủ: bài nháp bản sao lưu đúng phạm vi người làm bài của bài gốc', (await fsQuery('quizzes', 'title', 'CTKM Máy lạnh T12 (bản sao)'))[0]?.fields?.audience?.mapValue?.fields?.all?.booleanValue === true);
    // Bài giao cho từng người: bản sao giao đúng người đó
    const copyQuiz = async (title, tabLabel) => {
      await homeOf(QM);
      await vis(QM, '.quick button', 'Test CTKM').first().click();
      await QM.waitForTimeout(900);
      if (tabLabel) await tap(QM, '.segmented button', tabLabel);
      await vis(QM, '.quiz-mcard', title).first().click();
      await QM.waitForTimeout(900);
      await tap(QM, '.glass-btn[aria-label="Thao tác bài test"]');
      await action(QM, 'Nhân bản');
      await QM.waitForTimeout(1200);
    };
    await copyQuiz('CTKM hẹn giờ');
    const who2 = await qWho();
    check('Bài giao riêng 1 người: bản sao giao đúng người đó (Trần Văn An · 1 người)', who2.includes('Trần Văn An') && who2.includes('Sẽ giao cho 1 người'), who2);
    await tap(QM, '.bottom-bar .btn', 'Lưu nháp');
    await QM.waitForTimeout(1000);
    const d2 = (await fsQuery('quizzes', 'title', 'CTKM hẹn giờ (bản sao)'))[0]?.fields?.audience?.mapValue?.fields;
    check('Máy chủ: bản nháp lưu đúng người được giao', (d2?.uids?.arrayValue?.values || []).map((v) => v.stringValue).join() === U.qa && !d2?.all?.booleanValue, JSON.stringify(d2));
    // Bài giao theo nhóm nay không còn ai trong nhóm (nhóm đổi tên): giao đúng những người bài gốc đã giao
    const tg = Date.now();
    await fsPut('quizzes/e2e-qz-oldgroup', {
      id: 'e2e-qz-oldgroup', storeCode: '940', title: 'CTKM nhóm cũ', promo: '', images: [], status: 'closed', audience: { all: false, groups: ['Nhóm đã đổi tên'], uids: [] }, assignees: [U.qb],
      passPct: 80, attemptsAllowed: 1, timeLimitMin: 10, shuffleQuestions: false, shuffleOptions: false, openAt: null, dueAt: tg - 864e5,
      questionCount: 1, totalPoints: 1, createdBy: U.qm, createdByName: 'Quản Lý Bốn', createdAt: tg - 3 * 864e5, updatedAt: tg - 864e5, publishedAt: tg - 3 * 864e5, closedAt: tg - 864e5, reminded: { open: true },
    });
    await copyQuiz('CTKM nhóm cũ', 'Đã kết thúc');
    const who3 = await qWho();
    check('Nhóm của bài gốc nay không còn ai: bản sao giao đúng người bài gốc đã giao (Lê Thị Bình)', who3.includes('Lê Thị Bình') && who3.includes('Sẽ giao cho 1 người'), who3);
    for (const P of [QM, QA, QB]) await P.context().close();
  }

  // Tổng kết
  // ---------- Liên kết LINE từ nút của bot (chạy riêng: ONLY=line) ----------
  async function lineLinkSection() {
    sec('20. Liên kết LINE: mở từ nút "Liên kết ngay" của bot');
    const t0 = Date.now();
    await fsPut('stores/941', { code: '941', name: 'ĐMX Thử 941', chain: 'DMX', deadline: '21:00', reminderTimes: [], digestTime: '07:30', quietStart: '23:59', quietEnd: '00:00', retentionDays: 60 });
    const uid = await authUid('moi941@test.vn', 'Lê Văn Mới');
    await fsPut(`users/${uid}`, { uid, email: 'moi941@test.vn', fullName: 'Lê Văn Mới', role: 'staff', status: 'active', storeCode: '941', createdAt: t0 - 864e5, approvedAt: t0 - 864e5 });
    // iPhone, Safari (chưa mở từ Màn hình chính): đúng đường nhân viên đi khi bấm nút trong LINE
    const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, userAgent: UA, locale: 'vi-VN' });
    const P = await ctx.newPage();
    P.on('pageerror', (e) => problems.push(`[Liên kết LINE] lỗi trang: ${e.message}`));
    await P.goto(`${BASE}/?open=linelink&openExternalBrowser=1`);
    await P.waitForFunction(() => window.__nvTestSignIn, null, { timeout: 20000 });
    check('Safari: không bắt cài app, nhắc đăng nhập đúng Google của app', (await has(P, 'Tiếp tục với Google', 10000)) && (await has(P, 'Đăng nhập đúng tài khoản Google')) && (await P.locator('.install-gate').count()) === 0);
    await P.evaluate(() => window.__nvTestSignIn('moi941@test.vn', 'Lê Văn Mới'));
    check('Kho chưa kết nối bot: báo rõ, có nút Thử lại', (await has(P, 'Kho chưa kết nối Bot LINE', 15000)) && (await P.getByText('Thử lại').count()) === 1);
    await fsPut('lineBots/941', { storeCode: '941', connected: true, basicId: '@bot941', botName: 'Bot 941' });
    await P.getByText('Thử lại').click();
    await P.locator('.ll-go').waitFor({ timeout: 10000 }).catch(() => {});
    const href = (await P.locator('.ll-go').getAttribute('href').catch(() => '')) || '';
    const code = (decodeURIComponent(href).match(/\/lienket (\d{6})$/) || [])[1];
    const saved = code ? (await fsGet(`lineLinkCodes/${code}`))?.fields : null;
    check('Mã tự tạo cho đúng người, nút mở chat với bot, tin điền sẵn', href.startsWith('https://line.me/R/oaMessage/%40bot941/?') && saved?.uid?.stringValue === uid && saved?.storeCode?.stringValue === '941', href);
    check('Không bảng nhắc nào che màn liên kết', (await P.locator('.sheet').count()) === 0);
    await shot(P, 'line-link');
    await P.reload();
    await P.locator('.ll-go').waitFor({ timeout: 15000 }).catch(() => {});
    check('Tải lại trang: vẫn ở màn liên kết, vẫn mã cũ', (await P.locator('.ll-go').getAttribute('href').catch(() => '')) === href);
    // Bot nhận tin và liên kết (đường này ở tests/e2e/pmhweb.cjs): màn tự báo xong
    await fsPut(`lineLinks/${uid}`, { uid, storeCode: '941', lineUserId: 'Umoi', lineName: 'Mới 🌸', linkedAt: Date.now() });
    check('Bot liên kết xong: màn tự báo đã liên kết', (await has(P, 'Đã liên kết LINE', 10000)) && (await has(P, 'Mới 🌸')));
    await P.reload();
    check('Mở lại trang sau khi xong: vào thẳng app', await P.locator('.ll-page').waitFor({ state: 'detached', timeout: 15000 }).then(() => has(P, 'Hôm nay', 10000), () => false));
    await ctx.close();
  }

  // ---------- Bình luận có sẵn cho clip (chạy riêng: ONLY=comments) ----------
  async function commentSection() {
    sec('21. Bình luận có sẵn: dán danh sách, mỗi người một câu, chép và mở clip');
    const t0 = Date.now();
    await fsPut('stores/942', { code: '942', name: 'ĐMX Thử 942', chain: 'DMX', deadline: '21:00', reminderTimes: [], digestTime: '07:30', quietStart: '23:59', quietEnd: '00:00', retentionDays: 60 });
    const U = {};
    for (const [k, email, name, role] of [['cm', 'ql942@test.vn', 'Quản Lý Hai', 'manager'], ['ca', 'an942@test.vn', 'Trần Văn An', 'staff'], ['cb', 'binh942@test.vn', 'Lê Thị Bình', 'staff']]) {
      U[k] = await authUid(email, name);
      await fsPut(`users/${U[k]}`, { uid: U[k], email, fullName: name, role, status: 'active', storeCode: '942', createdAt: t0 - 864e5 * 30, approvedAt: t0 - 864e5 * 30 });
    }
    const CM = await login('QL 942 (bình luận)', 'ql942@test.vn', 'Quản Lý Hai');
    await CM.locator('nav.tabbar').waitFor({ timeout: 15000 }).catch(() => {});
    await vis(CM, '.quick button', 'Điểm danh').first().click();
    await CM.waitForTimeout(700);
    await tap(CM, '.glass-btn[aria-label="Tạo điểm danh"]');
    const s = sheet(CM);
    await s.locator('input[placeholder^="Tiêu đề"]').fill('TRUYỀN THÔNG ONLINE 942');
    await s.locator('input[placeholder="Việc 1"]').fill('Clip 1');
    check('Chưa có link TikTok, Facebook: không hiện ô dán bình luận', (await s.locator('.rc-edit-tips').count()) === 0);
    const pasteLink = async (n, url) => {
      await CM.evaluate((u) => navigator.clipboard.writeText(u), url);
      await s.locator(`button[aria-label="Dán link việc ${n}"]`).click();
      await s.locator(`input[aria-label="Link việc ${n}"]`).waitFor();
    };
    await pasteLink(1, 'https://www.tiktok.com/@st/video/7300000000000000942');
    await s.locator('input[placeholder="Việc 2"]').fill('Clip 2');
    await pasteLink(2, 'https://www.facebook.com/reel/942');
    const box = (n) => s.locator(`textarea[aria-label="Bình luận cho clip việc ${n}"]`);
    await box(1).fill('1. Câu A một\n2. Câu A hai\n\n3. câu a HAI!\n4. Câu A ba 😄\n5. Câu A bốn');
    await box(2).fill('- Câu B một\n- Câu B hai');
    check('Đếm câu, bỏ số thứ tự và câu trùng; báo khi thiếu', (await s.getByText('4 câu, đủ cho 3 người').count()) === 1 && (await s.getByText('2 câu, còn thiếu 1 câu cho 3 người').count()) === 1);
    await shot(CM, 'binh-luan-soan');
    await sheetDone(CM, 'Tạo');
    await tap(CM, '.cell', 'TRUYỀN THÔNG ONLINE 942');
    check('Quản lý: báo 1 người chưa đủ câu', await has(CM, '1 người chưa đủ câu', 20000));
    await tap(CM, '.glass-btn[aria-label="Tuỳ chọn"], .glass-btn[aria-label="Thao tác"], .glass-btn[aria-label="Thêm"]');
    await action(CM, 'Sửa');
    await box(2).waitFor({ timeout: 8000 }).catch(() => {});
    await CM.waitForTimeout(800);
    check('Mở sửa: các câu đã dán còn nguyên', (await box(2).inputValue()) === 'Câu B một\nCâu B hai');
    await box(2).fill('Câu B một\nCâu B hai\nCâu B ba');
    await sheetDone(CM, 'Lưu');
    check('Dán thêm câu: đủ cho mọi người', await has(CM, '3 người đều có câu riêng', 20000));
    const read = async (key, email, name) => {
      const P = await login(key, email, name);
      await P.locator('nav.tabbar').waitFor({ timeout: 15000 }).catch(() => {});
      await vis(P, '.quick button', 'Điểm danh').first().click();
      await P.waitForTimeout(700);
      await tap(P, '.cell', 'TRUYỀN THÔNG ONLINE 942');
      await P.locator('.rc-tip').nth(1).waitFor({ timeout: 10000 }).catch(() => {});
      return { P, tips: await P.locator('.rc-tip-text span:last-child').allInnerTexts() };
    };
    const a = await read('NV An 942', 'an942@test.vn', 'Trần Văn An');
    const b = await read('NV Bình 942', 'binh942@test.vn', 'Lê Thị Bình');
    check('Mỗi nhân viên thấy 2 câu của mình, không trùng câu người khác', a.tips.length === 2 && b.tips.length === 2 && [a, b].every((x) => x.tips[0].startsWith('Câu A') && x.tips[1].startsWith('Câu B')) && new Set([...a.tips, ...b.tips]).size === 4, JSON.stringify([a.tips, b.tips]));
    check('Nhân viên không thấy bảng câu của mọi người', (await vis(a.P, '.cell', 'Bình luận đã chia').count()) === 0);
    await a.P.context().route(/tiktok\.com/, (r) => r.fulfill({ body: 'clip' }));
    const [clip] = await Promise.all([a.P.context().waitForEvent('page', { timeout: 8000 }).catch(() => null), a.P.locator('.rc-tip-go').first().click()]);
    const url = clip?.url();
    await clip?.close();
    await a.P.bringToFront();
    check('Chép và mở clip: đúng câu trong bộ nhớ tạm, mở đúng link', (await a.P.evaluate(() => navigator.clipboard.readText()).catch(() => '')) === a.tips[0] && url === 'https://www.tiktok.com/@st/video/7300000000000000942', url);
    await shot(a.P, 'binh-luan');
    await tap(CM, '.cell', 'Bình luận đã chia');
    await CM.locator('.rc-tip-row').first().waitFor({ timeout: 8000 }).catch(() => {});
    const rows = await CM.locator('.rc-tip-row').allInnerTexts();
    check('Quản lý xem được câu của từng người', rows.length === 3 && rows.some((r) => r.includes('Trần Văn An') && r.includes(a.tips[0])));
    for (const p of [CM, a.P, b.P]) await p.context().close();
  }

  async function finish() {
    await browser.close();
    const pass = results.filter((r) => r.ok).length;
    const fail = results.filter((r) => !r.ok);
    console.log(`\n==== KẾT QUẢ: ${pass}/${results.length} đạt ====`);
    if (fail.length) console.log('Chưa đạt:\n' + fail.map((f) => `  - [${f.section}] ${f.name}`).join('\n'));
    const uniq = [...new Set(problems)];
    console.log(`Lỗi/ cảnh báo từ trình duyệt: ${uniq.length}`);
    uniq.slice(0, 30).forEach((p) => console.log('  ! ' + p));
    process.exit(fail.length ? 1 : 0);
  }
  // ---------- Kênh dữ liệu báo mất hồ sơ (chạy riêng: ONLY=profile) ----------
  async function profileSection() {
    sec('Hồ sơ: kênh dữ liệu báo không tồn tại');
    await fsSet('admins/admin.hoso@test.vn', { email: 'admin.hoso@test.vn' });
    const P = await login('Admin hồ sơ', 'admin.hoso@test.vn', 'Lê Văn Tám');
    await register(P, 'Quản lý siêu thị', '21708', 'lê văn tám', '950', 'Điện Máy Xanh');
    await tap(P, '.btn', 'Hoàn tất');
    check('Đăng ký xong vào Tổng quan', await has(P, 'Siêu thị 950', 10000));
    const doc = (await fsQuery('users', 'email', 'admin.hoso@test.vn'))[0];
    const at = `users/${doc.name.split('/').pop()}`;
    const direct = new RegExp(`/documents/${at}$`); // lượt đọc thẳng qua HTTPS của app
    const remove = () => fetch(`${FS}/${at}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
    const home = () => P.locator('.stat-grid').count();
    let asked = 0;
    let answer = (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(doc) });
    await P.route(direct, (r) => {
      if (r.request().method() === 'OPTIONS') return r.continue();
      asked++;
      return answer(r);
    });
    // Kênh báo "không tồn tại" nhưng máy chủ trả lời hồ sơ vẫn còn (như lúc vừa đăng ký xong)
    await remove();
    await P.waitForTimeout(2500);
    check('Kênh báo mất hồ sơ nhưng máy chủ vẫn còn: ở lại Tổng quan', asked === 1 && (await home()) > 0, `hỏi ${asked} lần`);
    // Hồ sơ có lại, rồi bị xoá thật trong lúc không hỏi được máy chủ: giữ màn đang dùng, hỏi lại tới khi được
    await fetch(`${FS}/${at}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: doc.fields }) });
    await P.waitForTimeout(1200);
    asked = 0;
    answer = (r) => r.abort();
    await remove();
    await P.waitForTimeout(2000);
    check('Chưa hỏi được máy chủ: giữ nguyên Tổng quan', asked >= 1 && (await home()) > 0, `hỏi ${asked} lần`);
    await P.unroute(direct);
    check('Hồ sơ bị xoá thật: đưa về trang Đăng ký', (await has(P, 'Bạn là ai?', 8000)) && (await home()) === 0);
    await P.context().close();
  }

  // ONLY=quiz | line | comments | profile: chỉ phần đó. ONLY=main: mọi phần còn lại
  const parts = { quiz: quizSection, line: lineLinkSection, comments: commentSection, profile: profileSection };
  if (parts[process.env.ONLY]) {
    await parts[process.env.ONLY]();
    return finish();
  }

  // =====================================================================
  sec('0. iPhone mở bằng trình duyệt: bắt buộc thêm vào Màn hình chính');
  for (const [label, ua] of [
    ['Safari', UA],
    ['Zalo', UA.replace('Safari/604.1', 'Zalo iOS/631')],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, userAgent: ua, locale: 'vi-VN' });
    const page = await ctx.newPage();
    await page.goto(BASE);
    const gate = await page.locator('.install-gate').waitFor({ timeout: 10000 }).then(() => true, () => false);
    check(`${label}: chặn bằng màn hướng dẫn thêm vào Màn hình chính, chưa cho đăng nhập`, gate && (await page.getByText('Tiếp tục với Google').count()) === 0);
    if (label === 'Zalo') check('Zalo: hướng dẫn mở bằng Safari, có nút chép link', (await page.getByText('Mở bằng Safari để cài app').count()) === 1 && (await page.getByText('Chép link').count()) > 0);
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'vi-VN' });
    const page = await ctx.newPage();
    await page.goto(BASE);
    await page.waitForTimeout(2500);
    check('Máy tính: không chặn', (await page.locator('.install-gate').count()) === 0);
    // Lần đăng nhập Google trước không xong: màn đăng nhập báo lý do, cách khắc phục, mã lỗi
    await page.evaluate(() => localStorage.setItem('nv-auth-problem', JSON.stringify({ code: 'no-result', at: Date.now() })));
    await page.reload();
    await page.getByText('Thử lại với Google').waitFor({ timeout: 10000 }).catch(() => {});
    check('Đăng nhập chưa xong: báo lý do, cách khắc phục và mã lỗi', (await page.getByText('App chưa nhận được kết quả đăng nhập từ Google').count()) === 1 && (await page.getByText('Mã: no-result').count()) === 1 && (await page.getByText('Đừng bấm dấu X', { exact: false }).count()) === 1);
    await ctx.close();
  }
  for (const [label, ua] of [
    ['Safari', UA],
    ['Zalo', UA.replace('Safari/604.1', 'Zalo iOS/631')],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, userAgent: ua, locale: 'vi-VN', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    await page.goto(`${BASE}/?open=rollcall:abc123`);
    await page.waitForTimeout(2500);
    if (label === 'Safari') check('Link điểm danh mở bằng Safari: vào thẳng (không bắt cài app trước), hiện đăng nhập', (await page.locator('.install-gate').count()) === 0 && (await page.getByText('Tiếp tục với Google').count()) === 1);
    else {
      await page.getByText('Chép link').first().click().catch(() => {});
      const clipZ = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      check('Link điểm danh mở trong Zalo: hướng dẫn mở Safari, chép nguyên link điểm danh', (await page.locator('.install-gate').count()) === 1 && clipZ.includes('?open=rollcall:abc123'), clipZ);
    }
    await ctx.close();
  }

  // =====================================================================
  sec('1. Đăng ký và duyệt tài khoản');
  await fsSet('admins/admin.son@test.vn', { email: 'admin.son@test.vn' });

  const A = await login('Admin', 'admin.son@test.vn', 'MT2 - AM - SƠN');
  await register(A, 'Quản lý siêu thị', '21707', 'lê trường SƠn', '910', 'Điện Máy Xanh');
  check('Đăng ký Quản lý kho mới không còn ô "Tên siêu thị"', (await A.locator('input[placeholder="Ví dụ: ĐMX Quận 7"]').count()) === 0);
  check('Xem trước tên tự viết hoa: "Lê Trường Sơn"', await has(A, 'Lê Trường Sơn'));
  await tap(A, '.btn', 'Hoàn tất');
  check('Admin đăng ký Quản lý được duyệt ngay, vào Tổng quan', await has(A, 'Tổng quan', 10000));
  check('Kho 910 được tạo với tên tạm "Siêu thị 910"', await has(A, 'Siêu thị 910'));
  await shot(A, 'admin-overview');
  {
    // Thẻ số liệu: chữ dài không kéo thẻ bên phải ra ngoài màn hình, hai cột rộng bằng nhau
    const grid = await A.evaluate(() => {
      // Thêm một bản sao thẻ có chữ rất dài (không đụng vào thẻ thật), đo xong thì bỏ đi
      const grid = document.querySelector('.stat-grid');
      const src = grid && grid.querySelector(':scope > .stat');
      if (!src) return { n: 0 };
      const extra = [src.cloneNode(true), src.cloneNode(true)];
      for (const el of extra) {
        const foot = el.querySelector('.t-foot');
        if (foot) foot.textContent = 'Còn 16 chưa xong · Dư 120 · Thiếu 300 khu vực chưa hoàn tất';
        const label = el.querySelector('.stat-label');
        if (label && label.lastChild) label.lastChild.textContent = 'Kiểm kê định kỳ tuần 1 hôm nay';
        grid.appendChild(el);
      }
      const cards = [...grid.querySelectorAll(':scope > .stat')].filter((el) => el.getBoundingClientRect().width > 0);
      const rs = cards.map((el) => el.getBoundingClientRect());
      const out = { n: rs.length, vw: innerWidth, maxRight: Math.max(...rs.map((r) => Math.round(r.right))), widths: [...new Set(cards.filter((el) => getComputedStyle(el).gridColumnEnd !== '-1').map((el) => Math.round(el.getBoundingClientRect().width)))] };
      extra.forEach((el) => el.remove());
      return out;
    });
    check('Thẻ số liệu Tổng quan: chữ dài không đẩy thẻ ra ngoài màn hình, hai cột bằng nhau', grid.n >= 4 && grid.maxRight <= grid.vw - 8 && grid.widths.length === 1, JSON.stringify(grid));
  }

  const B = await login('Quản lý 911', 'ql911@test.vn', 'Binh');
  await register(B, 'Quản lý siêu thị', 'binhtv', 'trần văn bình', '911', 'Thế Giới Di Động');
  await tap(B, '.btn', 'Gửi yêu cầu duyệt');
  check('Quản lý kho mới 911 chờ Admin duyệt', await has(B, 'Đang chờ duyệt'));

  const C = await login('Nhân viên 910', 'hoa@test.vn', 'Hoa');
  // Họ tên một chữ: nút Gửi khoá nhưng ghi rõ còn thiếu gì (không "đơ im lặng")
  check('Đăng ký: nhóm "Nhân viên AIO" (không còn chọn bộ phận)', await has(C, 'Nhân viên AIO'));
  await register(C, 'Thu ngân, kho, tư vấn', 'hoant', 'hoa', '910');
  check('Họ tên một chữ: báo rõ cần nhập đủ họ tên', (await has(C, 'Nhập đủ họ và tên')) && (await has(C, 'Còn thiếu: họ và tên đầy đủ')) && (await C.locator('.btn', { hasText: 'Gửi yêu cầu duyệt' }).isDisabled()));
  await C.locator('.field input').nth(1).fill('nguyễn thị hoa');
  await C.waitForTimeout(300);
  await tap(C, '.btn', 'Gửi yêu cầu duyệt');
  check('Nhân viên đăng ký kho 910, chờ Quản lý duyệt', await has(C, 'Đang chờ duyệt'));

  const D = await login('PG 910', 'pg@test.vn', 'Ha');
  await register(D, 'Nhân viên hãng', 'samsung', 'phạm thu hà', '910');
  check('Hãng PG tự viết hoa: "Samsung"', await has(D, 'Samsung'));
  await tap(D, '.btn', 'Gửi yêu cầu duyệt');
  check('PG chờ duyệt', await has(D, 'Đang chờ duyệt'));

  const E = await login('Nhân viên 911', 'nv911@test.vn', 'Tuan');
  await register(E, 'Thu ngân, kho, tư vấn', 'tuanlm', 'lê minh tuấn', '911');
  check('Mã kho chưa kích hoạt (911 chưa duyệt) thì Nhân viên không gửi được', await has(E, 'Mã kho chưa được kích hoạt'));
  check('Nút gửi bị khoá', await E.locator('.btn', { hasText: 'Gửi yêu cầu duyệt' }).isDisabled());

  // Admin duyệt
  await tab(A, 'Thêm');
  check('Admin thấy Nhân viên và PG chờ duyệt', (await has(A, 'Nguyễn Thị Hoa')) && (await has(A, 'Phạm Thu Hà')));
  await menu(A, 'Quản trị hệ thống');
  check('Quản trị: thấy Quản lý kho 911 chờ duyệt', await has(A, 'Trần Văn Bình'));
  await cell(A, 'Trần Văn Bình');
  await action(A, 'Duyệt & tạo kho 911');
  await A.waitForTimeout(1500);
  check('Admin duyệt Quản lý → kho 911 được tạo', await has(A, '911 · Siêu thị 911'));
  await back(A);
  await cell(A, 'Nguyễn Thị Hoa');
  await action(A, 'Duyệt');
  await A.waitForTimeout(800);
  await cell(A, 'Phạm Thu Hà');
  await action(A, 'Duyệt');
  await A.waitForTimeout(1200);
  check('Thẻ Thêm không bày sẵn danh sách nhân viên', (await vis(A, '.pp-head').count()) === 0);
  await menu(A, 'Nhân sự');
  check('Duyệt không hỏi bộ phận: Hoa vào nhóm Nhân viên AIO', (await vis(A, '.pp-head', 'Nhân viên AIO').count()) > 0 && (await hasNot(A, 'Xếp vào bộ phận')));
  await back(A);
  check('Quản lý 911 vào được app', await has(B, 'Tổng quan', 10000));
  check('Nhân viên Hoa vào được app (Hôm nay)', await has(C, 'Hôm nay', 10000));
  check('PG Hà vào được app', await has(D, 'Hôm nay', 10000));
  const notesB = await fsQuery('notifications', 'uid', (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop());
  check('Máy chủ báo Admin khi có Quản lý đăng ký (Cloud Function)', notesB.some((n) => /đăng ký mới/i.test(n.fields.title.stringValue)));

  // Nhân viên kho 911 đăng ký lại sau khi kho được tạo
  await E.locator('.field input').nth(2).fill('9111');
  await E.locator('.field input').nth(2).fill('911');
  await E.waitForTimeout(1500);
  await tap(E, '.btn', 'Gửi yêu cầu duyệt');
  check('Nhân viên kho 911 gửi được sau khi kho kích hoạt', await has(E, 'Đang chờ duyệt'));
  check('Màn chờ duyệt có nút "Kiểm tra lại"', await E.locator('.btn', { hasText: 'Kiểm tra lại' }).isVisible());
  // Nhân viên tắt app trong lúc chờ; quản lý duyệt; mở lại app phải vào thẳng, không kẹt ở bản "chờ duyệt" lưu trên máy
  const appUrl = E.url();
  await E.goto('about:blank');
  // Quản lý bấm thông báo "Có người đăng ký mới" → mở thẳng hồ sơ người đó, duyệt ngay tại đó
  await tab(B, 'Thêm');
  await tap(B, '.glass-btn[aria-label="Thông báo"]');
  await sheet(B).locator('.cell', { hasText: 'Lê Minh Tuấn' }).first().waitFor({ timeout: 10000 }).catch(() => {});
  await sheet(B).locator('.cell', { hasText: 'Lê Minh Tuấn' }).first().click();
  await B.waitForTimeout(1200);
  check('Bấm thông báo đăng ký mới: mở thẳng hồ sơ người đó, có nút Duyệt', (await has(B, 'Đăng ký mới · chờ duyệt')) && (await vis(B, '.decide-card .btn', 'Duyệt').count()) === 1);
  await vis(B, '.decide-card .btn', 'Duyệt').first().click();
  await B.waitForTimeout(1200);
  check('Duyệt ngay trong hồ sơ: thẻ chờ duyệt biến mất', await hasNot(B, 'Đăng ký mới · chờ duyệt'));
  await back(B);
  const tOpen = Date.now();
  await E.goto(appUrl);
  const inApp = await has(E, 'Hôm nay', 10000);
  const openMs = Date.now() - tOpen;
  check(`Quản lý 911 duyệt; nhân viên mở lại app vào thẳng (${openMs} ms)`, inApp && openMs < 5000);
  await menu(B, 'Nhân sự');
  check('Quản lý 911 không thấy nhân viên kho 910', (await has(B, 'Lê Minh Tuấn')) && (await hasNot(B, 'Nguyễn Thị Hoa')));
  await back(B);

  // =====================================================================
  sec('2. Cài đặt siêu thị và khu vực 8NTTT');
  await menu(A, 'Cài đặt siêu thị');
  await cell(A, 'Chưa cài vị trí');
  await alertBtn(A, 'Dùng vị trí hiện tại');
  check('Lưu vị trí GPS siêu thị', await has(A, 'Đã cài vị trí', 8000));
  await back(A);
  await menu(A, 'Khu vực 8NTTT');
  await tap(A, '.btn', 'Thêm từ tiêu chí 8NTTT');
  await sheetDone(A, 'Thêm');
  await A.waitForTimeout(1200);
  check('Tạo khu vực từ bộ tiêu chí ĐMX (có Tivi, Tủ phone, Kho)', (await has(A, 'Tivi')) && (await has(A, 'Tủ phone')));
  await cell(A, 'Tivi');
  await cell(A, 'Người phụ trách');
  await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).click();
  await A.waitForTimeout(800);
  check('Giao khu vực Tivi cho Hoa', await has(A, 'Nguyễn Thị Hoa'));
  check('Tivi có 9 tiêu chí', await has(A, 'Tiêu chí (9)'));
  // Nhân bản khu vực: line mới cùng tiêu chí, chỉ đổi tên và chọn người phụ trách
  await tap(A, '.glass-btn[aria-label="Nhân bản khu vực"]');
  await A.waitForTimeout(400);
  check('Nhân bản: gợi ý tên mới "Tivi 2"', (await A.locator('.alert input').inputValue().catch(() => '')) === 'Tivi 2');
  await A.locator('.alert input').fill('Tivi Samsung');
  await alertBtn(A, 'Tạo');
  await A.waitForTimeout(1200);
  check('Nhân bản: mở ngay danh sách chọn người phụ trách', await has(A, 'Người phụ trách', 4000) && (await sheet(A).locator('.cell', { hasText: 'Phạm Thu Hà' }).count()) > 0);
  await sheet(A).locator('.cell', { hasText: 'Phạm Thu Hà' }).click();
  await A.waitForTimeout(900);
  check('Khu vực nhân bản: tên mới, cùng 9 tiêu chí, người phụ trách mới', (await has(A, 'Tivi Samsung')) && (await has(A, 'Tiêu chí (9)')) && (await has(A, 'Phạm Thu Hà')));
  // Quay lại: về khu vực gốc rồi về danh sách
  await back(A);
  check('Quay lại từ khu vực nhân bản: về khu vực gốc', await has(A, 'Nguyễn Thị Hoa'));
  await back(A);
  await A.waitForTimeout(600);
  const areaNames = await A.locator('.screen:not([aria-hidden="true"]) .cell .cell-title').allInnerTexts();
  const iTivi = areaNames.findIndex((t) => t.trim() === 'Tivi');
  check('Khu vực nhân bản nằm ngay sau khu vực gốc', areaNames[iTivi + 1]?.trim() === 'Tivi Samsung', areaNames.slice(Math.max(0, iTivi - 1), iTivi + 3).join(' | '));
  // Dọn khu vực nhân bản để các phần sau giữ nguyên số khu vực
  await cell(A, 'Tivi Samsung');
  await cell(A, 'Xoá khu vực');
  await alertBtn(A, 'Xoá');
  await A.waitForTimeout(1500);
  check('Xoá khu vực nhân bản: về danh sách', (await hasNot(A, 'Tivi Samsung', 3000)) && (await has(A, 'Tủ phone')));
  await cell(A, 'Tủ phone');
  await cell(A, 'Người phụ trách');
  await sheet(A).locator('.cell', { hasText: 'Phạm Thu Hà' }).click();
  await A.waitForTimeout(800);
  await back(A);
  // Quản lý cũng phụ trách và tự chụp báo cáo một khu vực
  await cell(A, 'Bãi xe');
  await cell(A, 'Người phụ trách');
  await sheet(A).locator('.cell', { hasText: 'Lê Trường Sơn' }).click();
  await A.waitForTimeout(800);
  check('Giao khu vực Bãi xe cho chính Quản lý', await has(A, 'Lê Trường Sơn'));
  await back(A);
  await back(A);

  // =====================================================================
  sec('3. Giao việc và phân quyền xem việc');
  await tab(A, 'Công việc');
  await newTask(A, { title: 'Kiểm kê kho cuối ngày', people: ['Nguyễn Thị Hoa'] });
  await newTask(A, { title: 'Nhận hàng chuyến 2', scope: 'Nhóm', label: 'Kho' }); // mặc định nhóm Nhân viên AIO
  await newTask(A, { title: 'Thay POSM Galaxy', scope: 'Hãng', pick: { cell: 'PG hãng', value: 'Samsung' } });
  await newTask(A, { title: 'Đọc chính sách đổi trả', scope: 'Toàn ST', each: true });
  await newTask(A, { title: 'Báo cáo tồn kho tuần', people: ['Nguyễn Thị Hoa'], approval: true });
  check('Quản lý giao 5 việc (cá nhân, nhóm, hãng, toàn siêu thị, cần duyệt)', await has(A, 'Báo cáo tồn kho tuần'));
  check('Việc có nhãn hiện chip "Kho" trên dòng việc', (await A.locator('.cell', { hasText: 'Nhận hàng chuyến 2' }).filter({ visible: true }).first().locator('.task-label', { hasText: 'Kho' }).count()) === 1);
  await vis(A, '.task-label-filter .chip', 'Kho').first().click();
  await A.waitForTimeout(400);
  check('Lọc theo nhãn Kho: chỉ còn việc gắn nhãn Kho', (await has(A, 'Nhận hàng chuyến 2')) && (await hasNot(A, 'Thay POSM Galaxy')));
  await vis(A, '.task-label-filter .chip', 'Mọi nhãn').first().click();
  await A.waitForTimeout(300);
  const groupTask = (await fsQuery('tasks', 'title', 'Nhận hàng chuyến 2'))[0];
  check('Máy chủ lưu việc giao nhóm Nhân viên AIO, nhãn Kho', groupTask?.fields?.scope?.stringValue === 'role' && groupTask.fields.role.stringValue === 'staff' && groupTask.fields.label.stringValue === 'Kho');
  // Giao cho nhiều nhóm cùng lúc
  await tap(A, '.glass-btn[aria-label="Giao việc mới"]');
  await sheet(A).locator('input[placeholder="Tiêu đề công việc"]').fill('Họp đầu ca');
  await sheet(A).locator('.segmented button', { hasText: 'Nhóm' }).first().click();
  await sheet(A).locator('.cell', { hasText: 'Nhóm' }).first().click();
  await A.waitForTimeout(500);
  check('Chọn nhóm: danh sách có dấu tích, chọn được nhiều nhóm', (await sheet(A).locator('.cell', { hasText: 'Quản lý' }).count()) === 1 && (await sheet(A).getByText('Chọn tất cả nhóm').count()) === 1);
  await sheet(A).locator('.cell', { hasText: 'Quản lý' }).first().click();
  await sheetDone(A);
  check('Đã chọn 2 nhóm: "Nhân viên AIO + Quản lý"', (await sheet(A).locator('.cell', { hasText: 'Nhân viên AIO + Quản lý' }).count()) === 1);
  await sendNow(A);
  await sheetDone(A, 'Giao');
  await A.waitForTimeout(1200);
  const multi = (await fsQuery('tasks', 'title', 'Họp đầu ca'))[0];
  check('Máy chủ lưu việc giao 2 nhóm (Nhân viên AIO, Quản lý)', (multi?.fields?.roles?.arrayValue?.values || []).map((v) => v.stringValue).join() === 'staff,manager');
  await shot(A, 'admin-tasks');

  await tab(C, 'Hôm nay');
  await C.reload();
  await C.waitForTimeout(2500);
  check('Hoa thấy việc cá nhân của mình', await has(C, 'Kiểm kê kho cuối ngày'));
  check('Hoa (Nhân viên AIO) thấy việc giao nhóm Nhân viên AIO', await has(C, 'Nhận hàng chuyến 2'));
  check('Hoa thấy việc giao 2 nhóm (Nhân viên AIO + Quản lý)', await has(C, 'Họp đầu ca'));
  check('Hoa thấy việc toàn siêu thị', await has(C, 'Đọc chính sách đổi trả'));
  check('Hoa không thấy việc của PG Samsung trong mục cần làm', await hasNot(C, 'Thay POSM Galaxy'));
  await shot(C, 'staff-today');

  await D.reload();
  await D.waitForTimeout(2500);
  check('PG thấy việc của hãng Samsung', await has(D, 'Thay POSM Galaxy'));
  check('PG không thấy việc cá nhân của Hoa', await hasNot(D, 'Kiểm kê kho cuối ngày'));
  check('PG không nhận việc của nhóm Nhân viên AIO trong Hôm nay', (await hasNot(D, 'Nhận hàng chuyến 2')) && (await hasNot(D, 'Họp đầu ca', 300)));
  // Nhóm PG: chỉ trang Hôm nay, không có kiểm quỹ, bàn giao ca, giao việc
  check('Nhóm PG: không có tab Công việc, Khai thác, Thư viện', (await D.locator('nav.tabbar button', { hasText: 'Công việc' }).count()) === 0 && (await D.locator('nav.tabbar button', { hasText: 'Thư viện' }).count()) === 0 && (await D.locator('nav.tabbar.hidden').count()) === 1);
  const pgTiles = (await vis(D, '.quick button').allInnerTexts()).map((x) => x.trim()).join('|');
  check('Nhóm PG: nút nhanh không có Kiểm quỹ, Bàn giao ca, Giao việc; có 8NTTT, Điểm danh, In phiếu', !/Kiểm quỹ|Bàn giao ca|Giao việc/.test(pgTiles) && /8NTTT/.test(pgTiles) && /Điểm danh/.test(pgTiles) && /In phiếu/.test(pgTiles), pgTiles.replace(/\n/g, ' '));
  await vis(D, '.cell-title', 'Thay POSM Galaxy').first().click();
  await D.waitForTimeout(1000);
  check('PG mở việc được giao ngay ở Hôm nay, hoàn tất được', await has(D, 'Đánh dấu hoàn tất'));
  await back(D);

  await tab(E, 'Công việc');
  await tap(E, '.segmented button', 'Toàn kho');
  check('Nhân viên kho 911 không thấy việc của kho 910', await hasNot(E, 'Nhận hàng chuyến 2'));
  await tab(B, 'Công việc');
  check('Quản lý kho 911 không thấy việc kho 910', await hasNot(B, 'Kiểm kê kho cuối ngày'));

  // Thông báo
  await tab(C, 'Hôm nay');
  await tap(C, '.glass-btn[aria-label="Thông báo"]');
  check('Hoa nhận thông báo "Việc mới" trong app', await has(C, 'Việc mới · Kiểm kê kho cuối ngày'));
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click();
  await C.waitForTimeout(600);

  // Hoàn tất bằng vòng tròn
  await vis(C, '.cell', 'Kiểm kê kho cuối ngày').locator('.check').first().click();
  await C.waitForTimeout(1200);
  check('Hoa đánh dấu hoàn tất', await hasNot(C, 'Kiểm kê kho cuối ngày', 500));
  await tap(A, '.segmented button', 'Đã xong');
  check('Quản lý thấy việc đã xong', await has(A, 'Kiểm kê kho cuối ngày'));

  // Việc cần duyệt: hoàn tất → trả lại → làm lại → duyệt
  await vis(C, '.cell', 'Báo cáo tồn kho tuần').locator('.check').first().click();
  await C.waitForTimeout(1200);
  await tap(A, '.segmented button', 'Chờ duyệt');
  check('Việc cần duyệt vào mục Chờ duyệt', await has(A, 'Báo cáo tồn kho tuần'));
  await cell(A, 'Báo cáo tồn kho tuần');
  await tap(A, '.btn', 'Trả lại');
  await prompt(A, 'Thiếu số liệu tủ lạnh', 'Trả lại');
  check('Quản lý trả lại việc', await has(A, 'Bị trả lại'));
  await back(A);
  await C.waitForTimeout(800);
  check('Hoa thấy việc quay lại danh sách cần làm', await has(C, 'Báo cáo tồn kho tuần'));
  await cell(C, 'Báo cáo tồn kho tuần');
  check('Hoa thấy lý do trả lại trong dòng thời gian', await has(C, 'Thiếu số liệu tủ lạnh'));
  await tap(C, '.btn', 'Hoàn tất & gửi duyệt');
  await back(C);
  await tap(A, '.segmented button', 'Chờ duyệt');
  await cell(A, 'Báo cáo tồn kho tuần');
  await tap(A, '.btn', /^Duyệt$/);
  check('Quản lý duyệt hoàn tất', await has(A, 'Hoàn tất'));
  await back(A);

  // Từng người xác nhận + bình luận
  await cell(C, 'Đọc chính sách đổi trả');
  await tap(C, '.btn', 'Xác nhận đã hoàn tất');
  check('Hoa xác nhận việc toàn siêu thị', await has(C, 'Bạn đã xác nhận'));
  await back(C);
  await cell(C, 'Nhận hàng chuyến 2');
  await vis(C, 'input[placeholder^="Viết bình luận"]').fill('Chuyến 2 trễ 30 phút');
  await tap(C, '.glass-btn[aria-label="Gửi"]');
  check('Hoa bình luận trong việc', await has(C, 'Chuyến 2 trễ 30 phút'));
  await back(C);
  await tap(A, '.segmented button', 'Đang làm');
  await cell(A, 'Đọc chính sách đổi trả');
  check('Quản lý thấy tiến độ xác nhận "Xác nhận 1/"', await has(A, 'Xác nhận 1/'));
  check('Quản lý thấy danh sách chưa xác nhận', await has(A, 'Chưa xác nhận'));
  await back(A);
  await cell(A, 'Nhận hàng chuyến 2');
  check('Quản lý đọc được bình luận', await has(A, 'Chuyến 2 trễ 30 phút'));
  check('Quản lý thấy ai đã xem', await has(A, 'đã xem'));
  await back(A);

  // =====================================================================
  sec('3b. Giao việc nhanh: hạn bằng nút, ảnh mô tả, mẫu việc, giao một dòng, việc theo nhân viên');
  const ROOT0 = path.join(__dirname, '..', '..');
  const vnHM = (ms) => new Date(Number(ms) + 7 * 3600000).toISOString().slice(11, 16);
  const vnD = (ms) => new Date(Number(ms) + 7 * 3600000).toISOString().slice(0, 10);
  const tomorrowVN = vnD(Date.now() + 86400000);
  await tap(A, '.glass-btn[aria-label="Giao việc mới"]');
  const ed = sheet(A);
  check('Chọn hạn bằng nút: có "1 giờ nữa", "Sáng mai 9:00", "Chọn ngày giờ"; chưa mở ô ngày giờ', (await ed.locator('.due-chips .chip', { hasText: '1 giờ nữa' }).count()) === 1 && (await ed.locator('.due-chips .chip', { hasText: 'Sáng mai 9:00' }).count()) === 1 && (await ed.locator('.section', { has: A.locator('.due-chips') }).locator('input[type="date"]').count()) === 0);
  await ed.locator('input[placeholder="Tiêu đề công việc"]').fill('Kiểm tra giá kệ');
  const edOrder = (await ed.locator('.section-head').allInnerTexts()).map((x) => x.trim().toLowerCase());
  check('Giao việc: Giao cho, Thời hạn nằm ngay dưới tiêu đề', edOrder[0] === 'giao cho' && edOrder[1] === 'thời hạn', edOrder.join(', '));
  const whoHoa = ed.locator('.who-chips .chip[aria-label="Nguyễn Thị Hoa"]');
  await whoHoa.click();
  check('Giao việc: chạm tên là chọn được người nhận, nút Giao bấm được', (await ed.locator('.cell', { hasText: 'Nhân viên' }).first().innerText()).includes('Nguyễn Thị Hoa') && !(await ed.locator('.sheet-head .glass-btn', { hasText: /Giao|Hẹn gửi/ }).isDisabled()));
  await whoHoa.click();
  await ed.locator('.cell', { hasText: 'Nhân viên' }).first().click();
  await A.waitForTimeout(600);
  // Chọn cả nhóm một lần
  await sheet(A).locator('.pick-groups .chip', { hasText: 'Tất cả' }).click();
  const allCount = await sheet(A).locator('.pick-count').innerText().catch(() => '');
  check('Chọn người: chọn "Tất cả" một lần', /Đã chọn [3-9]/.test(allCount), allCount);
  await sheet(A).locator('.pick-groups .chip', { hasText: 'Tất cả' }).click();
  await sheet(A).locator('.pick-groups .chip', { hasText: 'PG' }).click();
  check('Chọn người: chọn cả nhóm PG', (await sheet(A).locator('.pick-count').innerText().catch(() => '')) === 'Đã chọn 1' && (await sheet(A).locator('.section-head .action', { hasText: 'Bỏ chọn nhóm' }).count()) === 1);
  await sheet(A).locator('.pick-groups .chip', { hasText: 'PG' }).click();
  await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).first().click();
  await sheetDone(A);
  await ed.locator('.due-chips .chip', { hasText: 'Sáng mai 9:00' }).click();
  check('Bấm "Sáng mai 9:00": ghi rõ hạn 09:00 mai', await ed.locator('.due-sum', { hasText: '09:00 mai' }).isVisible());
  await ed.locator('.task-labels .chip', { hasText: 'Trưng bày' }).click();
  await ed.locator('.brief-pick input[type="file"]').setInputFiles([{ name: 'ke-gia.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT0, 'public/icons/icon-512.png')) }]);
  await ed.locator('.brief-th').first().waitFor({ timeout: 8000 }).catch(() => {});
  check('Ảnh mô tả: chọn ảnh, hiện ảnh xem trước', (await ed.locator('.brief-th').count()) === 1);
  await ed.locator('.cell', { hasText: 'Lưu thành mẫu việc hay dùng' }).click();
  await A.waitForTimeout(400);
  check('Lưu thành mẫu: gợi ý sẵn tên mẫu là tiêu đề', (await A.locator('.alert-input').inputValue()) === 'Kiểm tra giá kệ');
  await alertBtn(A, 'Lưu');
  check('Lưu mẫu việc hay dùng', await has(A, 'Đã lưu mẫu'));
  // Hạn sáng mai: app tự bật "Hẹn giờ gửi" lúc 07:00 ngày mai, nút đổi thành "Hẹn gửi"
  check('Hạn ở ngày sau: tự hẹn giờ gửi 07:00 ngày mai, ghi còn bao lâu', (await ed.locator('.send-time').inputValue()) === '07:00' && (await ed.locator('.send-hint', { hasText: 'chưa thấy việc này cho đến 07:00 ngày mai' }).count()) === 1 && /còn \d+ (ngày|giờ)/.test(await ed.locator('.send-hint').innerText()));
  check('Đang hẹn giờ: nút lưu ghi "Hẹn gửi"', (await ed.locator('.sheet-head .glass-btn', { hasText: 'Hẹn gửi' }).count()) === 1);
  await shot(A, 'task-send-time');
  await sheetDone(A, 'Hẹn gửi');
  await A.waitForTimeout(1500);
  const giaKe = (await fsQuery('tasks', 'title', 'Kiểm tra giá kệ'))[0];
  check('Máy chủ lưu hạn 09:00 sáng mai, nhãn, 1 ảnh mô tả', !!giaKe && vnHM(giaKe.fields.dueAt.integerValue) === '09:00' && vnD(giaKe.fields.dueAt.integerValue) === tomorrowVN && giaKe.fields.label.stringValue === 'Trưng bày' && giaKe.fields.brief.arrayValue.values.length === 1);
  const hoaUid0 = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
  const preset = (await fsQuery('taskPresets', 'title', 'Kiểm tra giá kệ'))[0];
  check('Mẫu lưu người nhận, hạn "Sáng mai 9:00", nhãn', !!preset && preset.fields.dueKey.stringValue === 'tmr09:00' && preset.fields.label.stringValue === 'Trưng bày' && preset.fields.assigneeUids.arrayValue.values[0].stringValue === hoaUid0);
  // Hạn sáng mai: việc được lên lịch, người nhận chưa thấy; người giao thấy nhãn "Hẹn"
  check('Hạn ở ngày sau: lên lịch, hiện cho người nhận lúc 07:00 ngày hạn', !!giaKe?.fields?.showAt?.integerValue && vnHM(giaKe.fields.showAt.integerValue) === '07:00' && vnD(giaKe.fields.showAt.integerValue) === tomorrowVN);
  check('Thẻ việc ghi giờ gửi và còn bao lâu', /Gửi 07:00 ngày mai · còn \d+ (ngày|giờ)/.test(await vis(A, '.cell', 'Kiểm tra giá kệ').first().locator('.send-badge').innerText().catch(() => '')));
  await tab(C, 'Công việc');
  await C.waitForTimeout(800);
  check('Người nhận chưa thấy việc hẹn giờ (chưa tới lịch)', await hasNot(C, 'Kiểm tra giá kệ'));
  check('Việc hẹn giờ chưa báo cho người nhận', !(await fsQuery('notifications', 'uid', hoaUid0)).some((n) => (n.fields.title?.stringValue || '').includes('Kiểm tra giá kệ')));
  await vis(A, '.cell', 'Kiểm tra giá kệ').first().click();
  await A.waitForTimeout(800);
  check('Chi tiết việc ghi giờ gửi, còn bao lâu, có nút Gửi ngay', (await vis(A, '.sched-notice', 'Hẹn gửi lúc 07:00 ngày mai').count()) === 1 && (await vis(A, '.sched-notice .btn', 'Gửi ngay').count()) === 1);
  await shot(A, 'task-sched-notice');
  await vis(A, '.sched-notice .btn', 'Gửi ngay').first().click();
  await A.waitForTimeout(1200);
  await back(A);
  check('Giao ngay: người nhận thấy việc và được báo', (await has(C, 'Kiểm tra giá kệ', 8000)) && (await fsQuery('notifications', 'uid', hoaUid0)).some((n) => (n.fields.title?.stringValue || '').includes('Kiểm tra giá kệ')));
  // Hoa mở việc: thấy ảnh mô tả
  await cell(C, 'Kiểm tra giá kệ');
  check('Người nhận thấy ảnh mô tả trong việc', (await vis(C, '.brief-view .ph').count()) === 1);
  await vis(C, '.brief-view .ph').first().click();
  await C.waitForTimeout(800);
  check('Chạm ảnh mô tả: xem to', (await C.locator('.pv').count()) === 1);
  await C.locator('.pv .glass-btn[aria-label="Đóng"]').click();
  await C.waitForTimeout(400);
  await back(C);

  // Mẫu việc hay dùng: chạm là điền sẵn, giao ngay
  await vis(A, '.cell', 'Mẫu việc hay dùng').first().click();
  await A.waitForTimeout(900);
  check('Trang mẫu việc: thấy mẫu, ghi người nhận và hạn', (await has(A, 'Kiểm tra giá kệ')) && (await has(A, 'Sáng mai 9:00')));
  await vis(A, '.cell', 'Kiểm tra giá kệ').first().click();
  await A.waitForTimeout(800);
  check('Chạm mẫu: điền sẵn tiêu đề, người nhận, hạn', (await sheet(A).locator('input[placeholder="Tiêu đề công việc"]').inputValue()) === 'Kiểm tra giá kệ' && (await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).count()) > 0 && (await sheet(A).locator('.due-sum', { hasText: '09:00 mai' }).count()) === 1);
  // Tự chọn giờ gửi: sau hạn chót thì báo lỗi, không cho giao
  await sheet(A).locator('.send-time').fill('09:30');
  await A.waitForTimeout(300);
  check('Giờ gửi sau hạn chót: báo lỗi, khoá nút', (await sheet(A).locator('.send-problem', { hasText: 'Giờ gửi phải trước hạn chót' }).count()) === 1 && (await sheet(A).locator('.sheet-head .glass-btn', { hasText: 'Hẹn gửi' }).isDisabled()));
  await sheet(A).locator('.send-time').fill('08:15');
  await A.waitForTimeout(300);
  await sheetDone(A, 'Hẹn gửi');
  await A.waitForTimeout(1500);
  const giaKe2 = await fsQuery('tasks', 'title', 'Kiểm tra giá kệ');
  check('Giao từ mẫu: thêm một việc, mẫu ghi 1 lần dùng', giaKe2.length === 2 && (await fsQuery('taskPresets', 'title', 'Kiểm tra giá kệ'))[0].fields.uses.integerValue === '1');
  check('Tự chọn giờ gửi 08:15 ngày mai: máy chủ lưu đúng', giaKe2.some((x) => x.fields.showAt?.integerValue && vnHM(x.fields.showAt.integerValue) === '08:15' && vnD(x.fields.showAt.integerValue) === tomorrowVN));
  await back(A);

  // Việc theo nhân viên
  await vis(A, '.cell', 'Việc theo nhân viên').first().click();
  await A.waitForTimeout(900);
  const hoaRow = vis(A, '.cell', 'Nguyễn Thị Hoa').first();
  check('Việc theo nhân viên: Hoa có số việc đang làm', /\d+ đang làm/.test(await hoaRow.innerText()));
  await hoaRow.click();
  await A.waitForTimeout(900);
  check('Chạm một người: thấy việc người đó đang làm', (await has(A, 'Đang làm (')) && (await has(A, 'Kiểm tra giá kệ')));
  await back(A);
  await back(A);

  // Giao một dòng (nhân viên chưa có quyền giao việc nhóm vẫn giao cá nhân được)
  const qa = vis(C, '.qa-input').first();
  await qa.click();
  await qa.type('Dọn kệ phụ kiện @Hà 16h #Trưng bày');
  await C.waitForTimeout(500);
  const prev = await vis(C, '.qa-picks').first().innerText().catch(() => '');
  check('Giao một dòng: xem trước người nhận, giờ, nhãn', prev.includes('Phạm Thu Hà') && prev.includes('16:00') && prev.includes('Trưng bày'), prev.replace(/\n/g, ' '));
  await vis(C, '.qa-send').first().click();
  // Sau 16:00 thì "16h" là 16:00 ngày mai: việc được hẹn giờ, báo "Đã lên lịch"
  check('Giao một dòng: giao ngay, báo đã giao (hoặc đã lên lịch nếu hạn là ngày mai)', await has(C, /Đã giao|Đã lên lịch/));
  await C.waitForTimeout(1200);
  const haUid0 = (await fsQuery('users', 'email', 'pg@test.vn'))[0].name.split('/').pop();
  const ke = (await fsQuery('tasks', 'title', 'Dọn kệ phụ kiện'))[0];
  check('Máy chủ lưu đúng người, giờ 16:00, nhãn', !!ke && ke.fields.assigneeUid.stringValue === haUid0 && vnHM(ke.fields.dueAt.integerValue) === '16:00' && ke.fields.label.stringValue === 'Trưng bày');
  check('Ô giao nhanh được làm trống sau khi giao', (await qa.inputValue()) === '');
  // Giao nhanh bằng nút chọn: người nhận, hạn, nhãn (không cần gõ cú pháp)
  const qaA = vis(A, '.qa-input').first();
  await qaA.click();
  await qaA.type('Xếp hàng khuyến mãi');
  await vis(A, '.qa-pick[aria-label="Chọn người nhận"]').first().click();
  await A.waitForTimeout(400);
  check('Nút Người nhận: có chọn người, nhóm, cả siêu thị', (await A.locator('.action-btn', { hasText: 'Nhóm Nhân viên AIO' }).count()) === 1 && (await A.locator('.action-btn', { hasText: 'Cả siêu thị' }).count()) === 1);
  await action(A, 'Chọn người…');
  await A.waitForTimeout(500);
  await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).first().click();
  await sheetDone(A);
  await vis(A, '.qa-pick[aria-label="Chọn hạn chót"]').first().click();
  await A.waitForTimeout(400);
  await action(A, 'Sáng mai 9:00');
  await vis(A, '.qa-pick[aria-label="Chọn nhãn"]').first().click();
  await A.waitForTimeout(400);
  await action(A, 'Kho');
  const picks = await vis(A, '.qa-picks').first().innerText();
  check('Ba nút hiện đúng lựa chọn: Hoa, 09:00 mai, Kho', picks.includes('Nguyễn Thị Hoa') && picks.includes('09:00 mai') && picks.includes('Kho'), picks.replace(/\n/g, ' '));
  await vis(A, '.qa-send').first().click();
  check('Giao bằng nút chọn (hạn sáng mai): báo đã lên lịch, ghi giờ hiện cho người nhận', await has(A, 'Đã lên lịch · hiện cho người nhận'));
  await A.waitForTimeout(1200);
  const kh = (await fsQuery('tasks', 'title', 'Xếp hàng khuyến mãi'))[0];
  check('Máy chủ lưu đúng người, hạn 09:00 mai, nhãn Kho', !!kh && kh.fields.assigneeUid.stringValue === hoaUid0 && vnHM(kh.fields.dueAt.integerValue) === '09:00' && vnD(kh.fields.dueAt.integerValue) === tomorrowVN && kh.fields.label.stringValue === 'Kho');
  check('Sau khi giao, các nút chọn trở về mặc định', (await vis(A, '.qa-pick[aria-label="Chọn nhãn"]').first().innerText()).trim() === 'Nhãn');
  // Giao "Cá nhân" cho nhiều người: mỗi người một việc, danh sách của quản lý gộp thành 1 dòng
  await qaA.click();
  await qaA.type('Thông báo họp chiều');
  await vis(A, '.qa-pick[aria-label="Chọn người nhận"]').first().click();
  await A.waitForTimeout(400);
  await action(A, 'Chọn người…');
  await A.waitForTimeout(500);
  await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).first().click();
  await sheet(A).locator('.cell', { hasText: 'Phạm Thu Hà' }).first().click();
  await sheetDone(A);
  await vis(A, '.qa-send').first().click();
  check('Giao cho 2 người: tạo 2 việc riêng', (await has(A, 'Đã giao 2 việc')) || (await fsQuery('tasks', 'title', 'Thông báo họp chiều')).length === 2); // khuya thì báo Đã lên lịch
  await A.waitForTimeout(1500);
  check('Máy chủ lưu 2 việc cùng một lượt giao', (await fsQuery('tasks', 'title', 'Thông báo họp chiều')).filter((x) => x.fields.groupId?.stringValue).length === 2);
  const brow = vis(A, '.batch-row', 'Thông báo họp chiều');
  const browText = ((await brow.first().innerText().catch(() => '')) || '').replace(/\n/g, ' ');
  check('Danh sách gộp 2 việc thành 1 dòng "2 người · 0/2 xong"', (await brow.count()) === 1 && /2 người · 0\/2 xong/.test(browText) && (await vis(A, '.cell:not(.batch-row)', 'Thông báo họp chiều').count()) === 0, browText);
  await brow.first().click();
  await A.waitForTimeout(700);
  check('Chạm dòng gộp: thấy từng người chưa xong', (await has(A, 'Chưa xong (2)')) && (await vis(A, '.cell', 'Nguyễn Thị Hoa').count()) > 0 && (await vis(A, '.cell', 'Phạm Thu Hà').count()) > 0);
  await tap(A, '.action', 'Nhắc tất cả');
  await alertBtn(A, 'Gửi nhắc');
  check('Nhắc cả lượt: gửi cho 2 người chưa xong', await has(A, 'Đã nhắc 2 người'));
  await A.waitForTimeout(800);
  check('Người nhận được báo nhắc', (await fsQuery('notifications', 'uid', hoaUid0)).some((n) => (n.fields.body?.stringValue || '').includes('nhắc bạn: Thông báo họp chiều')));
  await back(A);
  // Gợi ý khi giao Cá nhân cho nhiều người
  await vis(A, '.glass-btn[aria-label="Giao việc mới"]').first().click();
  await A.waitForTimeout(600);
  await sheet(A).locator('.cell', { hasText: 'Nhân viên' }).first().click();
  await A.waitForTimeout(500);
  await sheet(A).locator('.pick-groups .chip', { hasText: 'Tất cả' }).click();
  await sheetDone(A);
  check('Giao việc: không có tiêu đề nhanh (chỉ có ở Điểm danh)', (await A.locator('.quick-titles').count()) === 0);
  const hint = ((await A.locator('.scope-hint').first().innerText().catch(() => '')) || '').replace(/\n/g, ' ');
  check('Giao Cá nhân cho nhiều người: nhắc dùng Nhóm / Toàn ST nếu chỉ cần cùng nắm thông tin', hint.includes('cùng nắm thông tin') && hint.includes('Toàn ST'), hint);
  await A.locator('.scope-hint .chip', { hasText: 'Toàn ST' }).first().click().catch(() => {});
  await A.waitForTimeout(300);
  check('Chạm "Toàn ST": chuyển sang giao 1 việc chung', (await sheet(A).locator('.cell', { hasText: 'Toàn siêu thị' }).count()) > 0);
  await sheet(A).locator('.sheet-head .glass-btn[aria-label="Đóng"]').first().click();
  await A.waitForTimeout(700);

  // =====================================================================
  sec('4. Báo cáo 8NTTT');
  // Tổng quan: thẻ gọn (hoàn tất / chưa báo cáo, nút nhắc), bấm vào mới mở danh sách người chưa báo cáo
  await tab(A, 'Tổng quan');
  {
    const card = vis(A, '.wr-card', '8NTTT').first();
    const txt = (await card.innerText().catch(() => '')).replace(/\n/g, ' ');
    const m = txt.match(/(\d+)\s*\/(\d+)\s*Hoàn tất\s*(\d+)\s*Chưa báo cáo/);
    check('Tổng quan: thẻ 8NTTT ghi hoàn tất, chưa báo cáo và có nút nhắc tất cả', !!m && m[1] === '0' && m[2] === m[3] && txt.includes('Nhắc tất cả'), txt);
    await card.locator('.wr-main').click().catch(() => {});
    await A.waitForTimeout(800);
    const rows = await vis(A, '.cell').count();
    check('Bấm vào thẻ: hiện đủ những người chưa báo cáo', !!m && rows === Number(m[3]) && (await has(A, 'Nguyễn Thị Hoa')), `${rows} dòng`);
    await back(A);
  }
  await tab(C, 'Hôm nay');
  check('Hoa thấy thẻ báo cáo khu vực Tivi', await has(C, 'Tivi'));
  await tap(C, '.btn', 'Chụp báo cáo');
  await shot(C, 'camera');
  await captureAndSend(C);
  check('Hoa chụp trực tiếp và gửi báo cáo Tivi', await has(C, 'Chờ quản lý chấm', 8000));

  await homeOf(D);
  await D.context().setGeolocation(FAR);
  await tap(D, '.btn', 'Chụp báo cáo');
  const btnD = await captureAndSend(D, { expectBlocked: true });
  await D.waitForTimeout(1500);
  check('PG ở xa siêu thị (~14 km) bị chặn gửi', (await btnD.isDisabled()) && (await has(D, 'Cách siêu thị')));
  await shot(D, 'gps-blocked');
  await D.context().setGeolocation(NEAR);
  await D.locator('.camera .btn', { hasText: 'Thử lại' }).first().click();
  await D.waitForTimeout(2000);
  await btnD.click();
  await D.waitForTimeout(2500);
  check('PG về lại siêu thị thì gửi được', await has(D, 'Chờ quản lý chấm', 8000));

  const rid = (await fsQuery('reports', 'areaName', 'Tivi'))[0];
  check('Ảnh được lưu lên Storage, có dấu giờ', !!rid && rid.fields.photos.arrayValue.values.length === 2);
  await A.waitForTimeout(3000);
  const rid2 = (await fsQuery('reports', 'areaName', 'Tivi'))[0];
  check('Máy chủ kiểm tra nghi vấn báo cáo (Cloud Function onReportWritten)', !!rid2 && 'suspect' in rid2.fields);

  // Báo cáo 8NTTT: nút nhanh "8NTTT" ở trang chủ (thanh tab dưới cùng là Báo cáo, tức khai thác)
  await tab(A, 'Tổng quan');
  check('Thanh tab: Tổng quan · Công việc · Báo cáo · Thư viện · Thêm', (await A.locator('nav.tabbar button').allInnerTexts()).map((x) => x.split('\n')[0].trim()).join('|') === 'Tổng quan|Công việc|Báo cáo|Thư viện|Thêm');
  await vis(A, '.quick button', '8NTTT').first().click();
  await A.waitForTimeout(900);
  check('Quản lý thấy 2 báo cáo chờ chấm', await has(A, 'Chờ chấm 2'));
  await shot(A, 'admin-reports');
  await cell(A, 'Tivi');
  check('Quản lý xem ảnh và người gửi', await has(A, 'Nguyễn Thị Hoa'));
  // Xem ảnh toàn màn hình: ảnh thu nhỏ hiện ngay, ảnh nét tải xong thay vào; chạm 2 lần để phóng to
  await A.locator('.photo-grid .ph').filter({ visible: true }).first().click();
  await A.locator('.pv-full.on').first().waitFor({ timeout: 8000 }).catch(() => {});
  check('Mở ảnh toàn màn hình, tải ảnh nét', (await A.locator('.pv .pv-full.on').count()) > 0);
  const tapAt = (x, y) => A.evaluate(([x, y]) => {
    const st = document.querySelector('.pv-stage');
    for (const t of ['pointerdown', 'pointerup']) st.dispatchEvent(new PointerEvent(t, { pointerId: 1, clientX: x, clientY: y, bubbles: true, pointerType: 'touch', isPrimary: true }));
  }, [x, y]);
  await tapAt(250, 420);
  await A.waitForTimeout(90);
  await tapAt(250, 420);
  await A.waitForTimeout(500);
  const zt = await A.evaluate(() => document.querySelector('.pv-box.current')?.style.transform || '');
  check('Chạm 2 lần để phóng to ảnh', /scale\(2\.5\)/.test(zt), zt);
  // Khoanh lỗi trên ảnh đang xem: ô vuông, mũi tên, ghi chú; lưu chồng lên ảnh báo cáo và tải về máy
  {
    await A.locator('.pv .pv-mark').click();
    await A.locator('.mark-canvas').waitFor({ timeout: 10000 });
    await A.waitForTimeout(300);
    const cb = await A.locator('.mark-canvas').boundingBox();
    const drag = async (x1, y1, x2, y2) => {
      await A.mouse.move(cb.x + cb.width * x1, cb.y + cb.height * y1);
      await A.mouse.down();
      await A.mouse.move(cb.x + cb.width * x2, cb.y + cb.height * y2, { steps: 6 });
      await A.mouse.up();
    };
    await drag(0.15, 0.2, 0.55, 0.45);
    await A.locator('.mark-seg button[aria-label="Mũi tên"]').click();
    await drag(0.85, 0.85, 0.62, 0.6);
    await A.locator('.mark-seg button[aria-label="Tròn"]').click();
    await drag(0.5, 0.5, 0.503, 0.504); // chạm nhầm: không tính
    await A.locator('.mark-note').fill('1. Còn bụi kệ tivi. 2. Thiếu bảng giá');
    await shot(A, 'mark-editor');
    const dl = A.waitForEvent('download', { timeout: 20000 }).catch(() => null);
    await A.locator('.mark-save').click();
    const file = await dl;
    if (file && process.env.SHOTS) await file.saveAs(require('path').join(process.env.SHOTS, 'mark-file.jpg')).catch(() => {});
    check('Lưu ảnh lỗi: tải về máy, tên tệp có khu vực, nhân viên, ngày', !!file && /^Loi-8NTTT_Tivi_Nguyen-Thi-Hoa_\d\d-\d\d-\d{4}_anh-1\.jpg$/.test(file.suggestedFilename()), file ? file.suggestedFilename() : 'không tải');
    await A.locator('.mark-ed').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await A.waitForTimeout(800);
    const rm = (await fsQuery('reports', 'areaName', 'Tivi'))[0];
    const m0 = rm && rm.fields.marks && rm.fields.marks.mapValue.fields['0'] && rm.fields.marks.mapValue.fields['0'].mapValue.fields;
    const p0 = rm && rm.fields.photos.arrayValue.values[0].mapValue.fields;
    check(
      'Báo cáo lưu ảnh lỗi: 2 hình khoanh (bỏ chạm nhầm), ghi chú, ảnh có thêm khung ghi chú',
      !!m0 && m0.shapes.arrayValue.values.length === 2 && m0.note.stringValue.includes('Thiếu bảng giá') && /marks%2F/.test(m0.url.stringValue) && Number(m0.h.integerValue) > Number(p0.h.integerValue),
      m0 ? `${m0.shapes.arrayValue.values.length} hình, cao ${m0.h.integerValue} / ${p0.h.integerValue}` : 'không có',
    );
    check('Khung xem ảnh hiện ảnh lỗi thay ảnh gốc', (await A.locator('.pv-sub', { hasText: 'Đã khoanh lỗi' }).count()) === 1 && /marks%2F/.test((await A.locator('.pv-box.current .pv-full').getAttribute('src')) || ''));
    await A.waitForTimeout(500);
    const pvT = await A.locator('.pv-box.current').evaluate((el) => el.style.transform);
    check('Ảnh lỗi hiện vừa màn hình (bỏ phóng to cũ)', /scale\(1\)/.test(pvT), pvT);
    await shot(A, 'mark-saved');
  }
  await A.locator('.pv .glass-btn[aria-label="Đóng"]').click();
  await A.waitForTimeout(400);
  check('Đóng khung xem ảnh', (await A.locator('.pv').count()) === 0);
  check('Ô ảnh đã khoanh có nhãn Lỗi', (await vis(A, '.photo-grid .mark-tag').count()) === 1);
  await tap(A, '.btn', 'Không đạt');
  check('Nhận xét Không đạt gợi ý sẵn từ ghi chú ảnh lỗi', (await sheet(A).locator('textarea').inputValue()).startsWith('Ảnh 1: 1. Còn bụi kệ tivi'));
  await sheet(A).locator('textarea').fill('Còn bụi kệ tivi, lau lại');
  await sheetDone(A, 'Gửi');
  // Chấm xong một bạn thì tự sang bài chờ chấm kế tiếp; xem lại được bài vừa chấm
  check('Chấm xong Tivi: tự nhảy sang Tủ phone, còn nút xem lại bài vừa chấm', (await has(A, 'Không đạt: Nguyễn Thị Hoa · Tivi')) && (await vis(A, '.t-title2', 'Tủ phone').count()) === 1 && (await vis(A, '.btn', /^Đạt$/).count()) === 1);
  await tap(A, '.review-strip button', 'Xem lại');
  check('Xem lại bài vừa chấm: báo còn 1 bài chờ chấm', await has(A, 'Còn 1 báo cáo chờ chấm'));
  check('Quản lý chấm Không đạt', await has(A, 'Không đạt'));
  check('Đã Không đạt: ẩn nút Đạt, chỉ còn Sửa nhận xét, báo chờ nhân viên chụp lại', (await vis(A, '.btn', /^Đạt$/).count()) === 0 && (await has(A, 'Sửa nhận xét Không đạt')) && (await has(A, 'khi có ảnh mới nút')));
  await back(A);
  await A.waitForTimeout(600);
  // Không đạt = phải chụp lại: chưa tính là hoàn thành, có chỉ số riêng và lý do
  const repCard = await A.locator('.card', { hasText: 'Chờ chấm' }).filter({ visible: true }).first().innerText();
  check('Thẻ 8NTTT có chỉ số Không đạt, báo khu vực chưa chụp lại', /Không đạt\s*1/.test(repCard) && /không đạt chưa chụp lại/.test(repCard), repCard.replace(/\n/g, ' '));
  check('Dòng khu vực Không đạt ghi lý do, nhãn "Chụp lại"', (await has(A, 'Chụp lại: Còn bụi kệ tivi')) && (await has(A, 'Chụp lại')));
  // Tìm khu vực hoặc người phụ trách
  const repSearch = vis(A, 'input[placeholder="Tìm khu vực hoặc người phụ trách"]').first();
  await repSearch.fill('tivi');
  await A.waitForTimeout(300);
  const rowsTivi = await vis(A, '.cell', 'Nguyễn Thị Hoa').count();
  check('Tìm "tivi": chỉ còn khu vực Tivi', (await vis(A, '.cell .cell-title', 'Tivi').count()) >= 1 && (await vis(A, '.cell .cell-title', 'Tủ phone').count()) === 0, String(rowsTivi));
  await repSearch.fill('Phạm Thu');
  await A.waitForTimeout(300);
  check('Tìm theo tên người phụ trách: thấy khu vực của Phạm Thu Hà', (await vis(A, '.cell', 'Tủ phone').count()) >= 1 && (await vis(A, '.cell .cell-title', 'Tivi').count()) === 0);
  await repSearch.fill('');
  await A.waitForTimeout(300);
  await C.waitForTimeout(1500);
  check('Hoa thấy yêu cầu chụp lại', await has(C, 'Chụp lại báo cáo'));
  check('Hoa thấy lý do không đạt', await has(C, 'Lý do: Còn bụi kệ tivi'));
  await vis(C, 'button', 'Xem báo cáo').first().click();
  check('Hoa mở báo cáo: thấy ảnh quản lý khoanh lỗi', await vis(C, '.photo-grid .mark-tag').first().waitFor({ timeout: 8000 }).then(() => true, () => false));
  await back(C);
  {
  // Chụp lại: chọn ống kính góc rộng 0,5×, quay video trong app, chụp/quay bằng camera của điện thoại
  await C.evaluate(() => {
    const caps = MediaStreamTrack.prototype.getCapabilities;
    MediaStreamTrack.prototype.getCapabilities = function () {
      return { ...(caps ? caps.call(this) : {}), zoom: { min: 0.5, max: 10, step: 0.1 } };
    };
    const ac = MediaStreamTrack.prototype.applyConstraints;
    MediaStreamTrack.prototype.applyConstraints = function (c) {
      (window.__zoom = window.__zoom || []).push(JSON.stringify(c));
      return ac.call(this, {}).catch(() => {});
    };
  });
  await tap(C, '.btn', 'Chụp lại báo cáo');
  await C.locator('.camera .shutter').waitFor({ timeout: 10000 });
  await C.waitForTimeout(1500);
  const camCount = async (n) => C.locator('.cam-title', { hasText: `${n}/` }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  check('Máy có ống kính góc rộng: hiện nút 0,5 · 1× · 2', (await C.locator('.cam-lenses button').allInnerTexts()).join(' ') === '0,5 1× 2', (await C.locator('.cam-lenses button').allInnerTexts()).join(' '));
  await C.locator('.cam-lenses button', { hasText: '0,5' }).click();
  await C.waitForTimeout(300);
  check('Chọn 0,5×: camera chuyển sang góc rộng', (await C.evaluate(() => (window.__zoom || []).join())).includes('"zoom":0.5') && (await C.locator('.cam-lenses button.on').innerText()) === '0,5×');
  await C.locator('.shutter').click();
  check('Chụp ảnh góc rộng', await camCount(1));
  check('Báo cáo 8NTTT chỉ chụp ảnh: không có chế độ Video', (await C.locator('.cam-modes button', { hasText: 'VIDEO' }).count()) === 0);
  // Camera của điện thoại (chụp ảnh)
  const jpg = await C.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#3a6';
    ctx.fillRect(0, 0, 800, 600);
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  });
  let fc = C.waitForEvent('filechooser');
  await C.locator('.cam-device').click();
  let chooser = await fc;
  check('Nút Camera điện thoại (chế độ Ảnh) mở máy ảnh của máy', (await chooser.element().getAttribute('accept')) === 'image/*');
  await chooser.setFiles({ name: 'IMG_20261204.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') });
  check('Nhận ảnh chụp bằng camera điện thoại', await camCount(2));
  // Ảnh cũ trong máy (giờ tạo tệp 2 tiếng trước): không nhận
  const oldJpg = require('path').join(require('os').tmpdir(), 'nv-old-photo.jpg');
  require('fs').writeFileSync(oldJpg, Buffer.from(jpg, 'base64'));
  const twoHours = new Date(Date.now() - 7200e3);
  require('fs').utimesSync(oldJpg, twoHours, twoHours);
  fc = C.waitForEvent('filechooser');
  await C.locator('.cam-device').click();
  chooser = await fc;
  await chooser.setFiles(oldJpg);
  await C.locator('.cam-msg').waitFor({ timeout: 8000 }).catch(() => {});
  check('Ảnh chụp từ trước bị từ chối, báo lý do', (await C.locator('.cam-msg', { hasText: 'từ trước' }).count()) === 1 && (await C.locator('.cam-title', { hasText: '2/' }).count()) === 1);
  await C.waitForTimeout(1200);
  check('Camera trong app bật lại sau khi dùng camera điện thoại', (await C.locator('.cam-cover').count()) === 0 && !(await C.locator('.shutter').isDisabled()));
  await C.locator('.camera-top .glass-btn', { hasText: 'Tiếp' }).click();
  await C.waitForTimeout(1200);
  const tags = await C.locator('.photo-grid .media-tag').allInnerTexts();
  check('Màn gửi: đánh dấu ảnh từ camera điện thoại, không có video', tags.length === 1 && tags[0].includes('Camera ĐT') && !/\d:\d\d/.test(tags[0]), tags.join(' | '));
  {
    const send = C.locator('.camera .bottom-bar .btn');
    check('Chưa tích đủ tiêu chí Tự kiểm tra: khoá nút gửi, ghi còn mấy tiêu chí', /Còn \d+ tiêu chí chưa tích/.test(await send.innerText()) && (await send.isDisabled()));
    await tickCriteria(C);
    check('Tích đủ tiêu chí: mở nút Gửi báo cáo', (await send.innerText()).includes('Gửi báo cáo') && !(await send.isDisabled()));
    await send.click();
  }
  check('Hoa gửi lại báo cáo (chỉ ảnh)', await has(C, 'Chờ quản lý chấm', 15000));
  {
    // Đợi bản gửi lại (có ảnh từ camera điện thoại) tới máy chủ
    let items = [];
    for (let i = 0; i < 20; i++) {
      const r = (await fsQuery('reports', 'areaName', 'Tivi'))[0];
      items = r ? r.fields.photos.arrayValue.values.map((v) => v.mapValue.fields) : [];
      if (items.some((f) => f.device)) break;
      await C.waitForTimeout(500);
    }
    check('Báo cáo lưu 2 ảnh, không có video', items.length === 2 && items.every((f) => !f.kind), JSON.stringify(items.map((f) => f.kind)));
    check('Ảnh chụp bằng camera điện thoại được đánh dấu', items.filter((f) => f.device && f.device.booleanValue).length === 1);
  }
  // Quản lý mở lại báo cáo đã chụp lại. Đợi máy quản lý nhận bản chụp lại: khi máy còn thấy báo cáo Không đạt,
  // chạm dòng chỉ mở bảng thao tác (Xem báo cáo, Nhắc chụp lại) chứ chưa mở báo cáo
  const tRetake = Date.now();
  await vis(A, '.rep-retaken-note').first().waitFor({ timeout: 15000 }).catch(() => {});
  console.log(`  · Máy quản lý thấy bản chụp lại sau ${Date.now() - tRetake} ms`);
  await cell(A, 'Tivi');
  check('Báo cáo ghi "2 ảnh", không có video', (await has(A, '2 ảnh')) && (await hasNot(A, 'video', 300)));
  check('Nhân viên đã chụp lại: nút Đạt hiện lại, ảnh lỗi lần trước vẫn xem được', (await vis(A, '.btn', /^Đạt$/).count()) === 1 && (await vis(A, '.thumb .mark-tag').count()) === 1);
  await back(A);
  await A.waitForTimeout(500);
  }
  await cell(A, 'Tủ phone');
  {
    const box = await vis(A, '.bottom-bar .btn', /^Đạt$/).first().boundingBox();
    const vh = A.viewportSize().height;
    check('Nút chấm Đạt / Không đạt nằm trọn trong màn hình', !!box && box.y + box.height <= vh - 12, box ? `đáy nút ${Math.round(box.y + box.height)} / màn hình ${vh}` : 'không thấy nút');
    // Như iPhone thật: khung app nằm dưới thanh trạng thái, ngắn hơn màn hình 430×932 (khung 430×873).
    // Sau vài giây (app tự đo khung đều đặn) nút vẫn phải nằm trọn trong khung, không bị kéo dài bằng màn hình.
    await A.evaluate(() => {
      Object.defineProperty(screen, 'width', { configurable: true, get: () => 430 });
      Object.defineProperty(screen, 'height', { configurable: true, get: () => 932 });
    });
    await A.setViewportSize({ width: 430, height: 873 });
    await A.waitForTimeout(3600);
    const box2 = await vis(A, '.bottom-bar .btn', /^Đạt$/).first().boundingBox();
    await A.setViewportSize({ width: 430, height: 932 });
    await A.evaluate(() => {
      delete screen.width;
      delete screen.height;
    });
    await A.waitForTimeout(300);
    check(
      'Khung app dưới thanh trạng thái (ngắn hơn màn hình): nút chấm vẫn nằm trọn trong màn hình',
      !!box2 && box2.y + box2.height <= 873 - 12,
      box2 ? `đáy nút ${Math.round(box2.y + box2.height)} / khung 873` : 'không thấy nút',
    );
  }
  await tap(A, '.btn', /^Đạt$/);
  check('Quản lý chấm Đạt', await has(A, 'Đã chấm Đạt'));
  check('Chấm Đạt Tủ phone: tự sang Tivi đã chụp lại', (await has(A, 'Đã Đạt:')) && (await vis(A, '.t-title2', 'Tivi').count()) === 1);
  await back(A);
  await tap(A, '.segmented button', 'Thống kê');
  check('Thống kê mở theo tuần này, có tổng: đã báo cáo, trễ, không báo cáo, không đạt', (await has(A, 'Tuần này')) && (await has(A, 'Đã báo cáo')) && (await has(A, 'Không đạt, làm lại')));
  check(
    'Chọn kỳ Ngày, Tuần, Tháng, Năm; có nút Sao chép báo cáo và Xuất ảnh',
    (await vis(A, '.segmented button', 'Ngày').count()) === 1 && (await vis(A, '.segmented button', 'Năm').count()) === 1 && (await vis(A, '.st-act', 'Sao chép báo cáo').count()) === 1 && (await vis(A, '.st-act', 'Xuất ảnh').count()) === 1,
  );
  check('Tổng quát theo nhóm bộ phận', (await vis(A, '.st-row', 'Nhân viên AIO').count()) === 1);
  await shot(A, 'admin-stats');
  {
    const kpi = async () => (await vis(A, '.st-sum .stat-value').first().innerText()).replace(/\s+/g, '');
    const scopeTxt = async () => (await vis(A, '.st-scope').first().innerText()).replace(/\s+/g, ' ');
    const need = (k) => Number(k.split('/')[1] || 0);
    const allKpi = await kpi();
    const allScope = await scopeTxt();
    await vis(A, '.st-row', 'Nhân viên AIO').first().click();
    await A.waitForTimeout(500);
    const grpKpi = await kpi();
    check(
      'Chạm nhóm: lọc theo nhóm, các thẻ số liệu đổi theo nhóm đang lọc',
      (await vis(A, '.chip.on', 'Nhân viên AIO').count()) === 1 && /^Nhân viên AIO · \d+ người/.test(await scopeTxt()) && /^Cả siêu thị/.test(allScope) && need(grpKpi) > 0 && need(grpKpi) <= need(allKpi),
      `${allKpi} → ${grpKpi}`,
    );
    const hoaRow = () => vis(A, '.st-row', 'Nguyễn Thị Hoa').first();
    const txt = await hoaRow().innerText().catch(() => '');
    check('Xem từng người trong nhóm; Hoa 1 lần không đạt phải chụp lại', /\b1 không đạt/.test(txt) && /đã nộp/.test(txt), txt.replace(/\s+/g, ' '));
    await shot(A, 'admin-stats-people');
    // Sao chép báo cáo đánh giá (theo nhóm đang lọc)
    await tap(A, '.st-act', 'Sao chép báo cáo');
    await A.waitForTimeout(400);
    const clip = await A.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    check(
      'Sao chép báo cáo đánh giá theo nhóm đang lọc',
      clip.startsWith('ĐÁNH GIÁ BÁO CÁO 8NTTT\nTuần ') && clip.includes(' · Nhân viên AIO · ') && clip.includes('TỔNG QUAN') && clip.includes('Nguyễn Thị Hoa'),
      clip.split('\n').slice(0, 3).join(' | '),
    );
    // Xuất ảnh bảng theo nhân viên
    const [png] = await Promise.all([A.waitForEvent('download', { timeout: 15000 }).catch(() => null), tap(A, '.st-act', 'Xuất ảnh')]);
    let pngInfo = 'không tải được';
    let pngOk = false;
    if (png) {
      const f = path.join(process.env.SHOTS || require('os').tmpdir(), 'stats-export.png');
      await png.saveAs(f);
      const b = fs.readFileSync(f);
      pngOk = b.slice(1, 4).toString() === 'PNG' && b.readUInt32BE(16) === 1600 && /^danh-gia-8nttt-\d{4}-\d\d-\d\d-tuan-Nhan-vien-AIO\.png$/.test(png.suggestedFilename());
      pngInfo = `${png.suggestedFilename()} ${b.readUInt32BE(16)}×${b.readUInt32BE(20)}`;
    }
    check('Xuất ảnh danh sách đánh giá theo nhân viên (PNG)', pngOk, pngInfo);
    // Gõ tìm rồi rời app khi bàn phím đang mở: tự đóng bàn phím (lỗi iPhone để trắng phần bàn phím)
    const search = vis(A, '.search input').first();
    await search.click();
    await search.fill('Hoa');
    const blurred = await A.evaluate(() => {
      const before = document.activeElement && document.activeElement.tagName;
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const after = document.activeElement && document.activeElement.tagName;
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
      return `${before}>${after}`;
    });
    check('Rời app khi đang gõ: tự đóng bàn phím', blurred === 'INPUT>BODY', blurred);
    // Khung app trên iPhone thật (thanh trạng thái kiểu "default"): khung nằm dưới thanh trạng thái, ngắn hơn
    // màn hình đúng bằng thanh trạng thái (giả lập: màn hình 430×932, khung 430×873). Không được kéo khung ra
    // bằng màn hình (đẩy thanh nút dưới ra ngoài). Chỉ sửa khi khung bị co cỡ bàn phím sau khi hết gõ,
    // và kéo ra đúng chiều cao khung trước khi gõ.
    // Trình duyệt kiểm thử đổi cả kích thước màn hình theo cửa sổ; iPhone thì màn hình cố định: giữ 430×932
    await A.evaluate(() => {
      Object.defineProperty(screen, 'width', { configurable: true, get: () => 430 });
      Object.defineProperty(screen, 'height', { configurable: true, get: () => 932 });
    });
    const vp = async () => A.evaluate(() => ({ stuck: document.documentElement.classList.contains('vp-stuck'), h: Math.round(document.querySelector('.app').getBoundingClientRect().height) }));
    await A.setViewportSize({ width: 430, height: 873 });
    await A.waitForTimeout(3600);
    const statusBar = await vp();
    await search.click();
    await A.setViewportSize({ width: 430, height: 560 });
    await A.waitForTimeout(500);
    const typing = await vp();
    await A.evaluate(() => document.activeElement && document.activeElement.blur());
    await A.waitForTimeout(800);
    const shrunk = await vp();
    await A.setViewportSize({ width: 430, height: 873 });
    await A.waitForTimeout(500);
    const normal = await vp();
    // Quay lại app mà khung vẫn co, iPhone không báo sự kiện đổi cỡ: chặn hết sự kiện resize, vẫn phải tự phát hiện
    await A.evaluate(() => {
      window.__muteResize = (e) => e.stopImmediatePropagation();
      window.addEventListener('resize', window.__muteResize, true);
      window.visualViewport && window.visualViewport.addEventListener('resize', window.__muteResize, true);
    });
    await A.setViewportSize({ width: 430, height: 560 });
    await A.waitForTimeout(2600);
    const silent = await vp();
    await A.evaluate(() => {
      window.removeEventListener('resize', window.__muteResize, true);
      window.visualViewport && window.visualViewport.removeEventListener('resize', window.__muteResize, true);
    });
    await A.setViewportSize({ width: 430, height: 873 });
    await A.waitForTimeout(500);
    const restored = await vp();
    await A.setViewportSize({ width: 430, height: 932 });
    await A.waitForTimeout(500);
    const full = await vp();
    await A.evaluate(() => {
      delete screen.width;
      delete screen.height;
    });
    check(
      'Khung app ngắn hơn màn hình (nằm dưới thanh trạng thái): giữ nguyên, không kéo dài bằng màn hình',
      !statusBar.stuck && statusBar.h === 873,
      JSON.stringify(statusBar),
    );
    check(
      'Hết gõ mà khung còn co (vùng trắng chỗ bàn phím): kéo ra đúng chiều cao trước khi gõ, không dài hơn; không ảnh hưởng lúc đang gõ',
      !typing.stuck && typing.h === 560 && shrunk.stuck && shrunk.h === 873 && !normal.stuck && normal.h === 873,
      JSON.stringify({ typing, shrunk, normal }),
    );
    check(
      'Khung còn co mà iPhone không báo đổi cỡ: tự phát hiện trong vài giây; khung tự trở lại thì bỏ kéo dài',
      silent.stuck && silent.h === 873 && !restored.stuck && restored.h === 873 && !full.stuck && full.h === 932,
      JSON.stringify({ silent, restored, full }),
    );
    await search.fill('');
    await A.waitForTimeout(300);
    // Theo ngày
    const vn = new Date(Date.now() + 7 * 3600000);
    const y = vn.getUTCFullYear();
    const m = vn.getUTCMonth() + 1;
    await tap(A, '.segmented button', 'Ngày');
    check('Xem theo ngày: hôm nay', await has(A, 'Hôm nay ·'));
    await vis(A, '.glass-btn[aria-label="Kỳ trước"]').first().click();
    check('Lùi một ngày: hôm qua', await has(A, 'Hôm qua ·'));
    await tap(A, '.segmented button', 'Tháng');
    check('Đổi sang thống kê theo tháng', await has(A, `Tháng ${m}/${y}`));
    await hoaRow().click();
    await A.waitForTimeout(700);
    check('Mở từng người: số lần không đạt, lịch cả tháng', (await has(A, 'Không đạt, làm lại')) && (await A.locator('.cal-d:not(.screen[aria-hidden="true"] *)').count()) >= 28);
    await back(A);
    // Theo năm: các tháng trước lấy số máy chủ tổng hợp sẵn (giả lập), cộng tháng này tính trực tiếp
    const hoaId = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const pm = m === 1 ? 0 : m - 1;
    if (pm) {
      const ym = `${y}-${String(pm).padStart(2, '0')}`;
      const I = (n) => ({ integerValue: String(n) });
      const S = (v) => ({ stringValue: v });
      const put = (p, fields) => fetch(`${FS}/${p}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
      const c = { required: 12, ontime: 9, late: 1, missing: 2, missingDays: 2, leave: 0, failed: 0, fails: 1, unfixed: 0, passed: 9, unreviewed: 1 };
      await put(`reportMonths/910_${ym}`, { id: S(`910_${ym}`), storeCode: S('910'), ym: S(ym), upTo: S(`${ym}-28`), final: { booleanValue: true }, at: I(Date.now()), people: { mapValue: { fields: { [hoaId]: { mapValue: { fields: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, I(v)])) } } } } } });
      await put('reportMonths/910_meta', { id: S('910_meta'), storeCode: S('910'), first: S(ym), at: I(Date.now()) });
    }
    await tap(A, '.segmented button', 'Năm');
    check('Xem theo năm', await has(A, `Năm ${y}`));
    await A.waitForTimeout(600);
    await shot(A, 'admin-stats-year');
    if (pm) {
      check('Năm: không báo thiếu số liệu tháng trước', await hasNot(A, 'đang được máy chủ tổng hợp', 300));
      await hoaRow().click();
      await A.waitForTimeout(700);
      const mrow = await vis(A, '.st-row', `Tháng ${pm}`).first().innerText().catch(() => '');
      check('Năm: từng tháng của một người, tháng trước lấy số máy chủ tổng hợp', mrow.replace(/\s+/g, ' ').includes('10/12 đã nộp') && (await vis(A, '.st-row', `Tháng ${m}`).count()) === 1, mrow.replace(/\s+/g, ' '));
      await shot(A, 'admin-stats-year-person');
      await vis(A, '.st-row', `Tháng ${pm}`).first().click();
      await A.waitForTimeout(700);
      check('Chạm một tháng: lịch báo cáo tháng đó', (await has(A, `Tháng ${pm}/${y}`)) && (await A.locator('.cal-d:not(.screen[aria-hidden="true"] *)').count()) >= 28);
      await back(A);
      await back(A);
    }
    await tap(A, '.segmented button', 'Tuần');
    await tap(A, '.chip', 'Tất cả');
  }
  await tap(A, '.segmented button', 'Của tôi');
  check('Quản lý có mục "Của tôi" trong Báo cáo, thấy khu vực mình phụ trách', (await has(A, 'Bãi xe')) && (await has(A, 'Chụp báo cáo')));
  await tap(A, '.btn', 'Chụp báo cáo');
  await captureAndSend(A);
  check('Quản lý tự chụp và gửi báo cáo 8NTTT như nhân viên', await has(A, 'Chờ quản lý chấm', 8000));
  const aUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
  const mRep = (await fsQuery('reports', 'areaName', 'Bãi xe'))[0];
  check('Báo cáo của Quản lý được lưu đúng người gửi', !!mRep && mRep.fields.uid.stringValue === aUid);
  await tap(A, '.segmented button', 'Hôm nay');
  // Báo cáo 8NTTT mở từ trang chủ: quay lại là về Tổng quan
  await back(A);
  check('Quay lại từ Báo cáo 8NTTT về Tổng quan, thanh tab hiện lại', (await has(A, 'Chờ bạn xử lý')) && (await A.locator('nav.tabbar:not(.hidden)').count()) === 1);
  await tap(A, '.segmented button', 'Của tôi');
  check('Tổng quan của Quản lý có mục "Của tôi" (việc riêng, báo cáo của mình)', (await has(A, 'Việc của tôi')) && (await has(A, 'Bãi xe')));
  await tap(A, '.segmented button', 'Toàn kho');
  await tab(A, 'Công việc');
  check('Công việc của Quản lý có mục "Của tôi"', (await vis(A, '.segmented button', 'Của tôi').count()) > 0);

  // =====================================================================
  sec('5. Thư viện siêu thị');
  await tab(A, 'Thư viện');
  await tap(A, '.glass-btn[aria-label="Đăng bài"]');
  await sheet(A).locator('input[placeholder="Tiêu đề"]').fill('Nội quy ca tối');
  await sheet(A).locator('textarea').first().fill('- Đóng cửa lúc 22h\n- Tắt đèn pha');
  // Kèm 2 ảnh và 1 tệp PDF
  const ROOT = path.join(__dirname, '..', '..');
  await sheet(A).locator('input[type="file"]').setInputFiles([
    { name: 'so-do-ca-toi.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'public/icons/icon-512.png')) },
    { name: 'bang-phan-ca.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'public/icons/icon-192.png')) },
    { name: 'noi-quy.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') },
  ]);
  for (let i = 0; i < 40 && (await sheet(A).getByText('Đang tải lên').count()); i++) await A.waitForTimeout(500);
  check('Đính kèm 2 ảnh và 1 tệp PDF', (await sheet(A).locator('.cell', { hasText: 'noi-quy.pdf' }).count()) === 1 && (await sheet(A).locator('.cell', { hasText: '.png' }).count()) === 2);
  await sheetDone(A, 'Đăng');
  check('Quản lý đăng bài yêu cầu xác nhận', await has(A, 'Nội quy ca tối'));
  await tab(C, 'Thư viện');
  check('Nhân viên thấy bài cần xác nhận', await has(C, 'Cần xác nhận đã đọc'));
  check('Danh sách bài có ảnh nhỏ xem nhanh (2 ảnh)', (await vis(C, '.cell', 'Nội quy ca tối').first().locator('.post-thumb b').innerText().catch(() => '')) === '2');
  await cell(C, 'Nội quy ca tối');
  const libTop = C.locator('.screen:not([aria-hidden="true"])').filter({ visible: true }).last();
  await C.waitForTimeout(1500);
  const shown = await libTop.locator('.ic-img img').evaluateAll((els) => els.filter((e) => e.complete && e.naturalWidth > 0).length);
  check('Ảnh hiện ngay trong bài, không cần bấm mở', shown === 2, `${shown} ảnh`);
  check('Ghi số ảnh 1 / 2', (await libTop.locator('.ic-count').innerText()) === '1 / 2');
  await libTop.locator('.ic-track').evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await C.waitForTimeout(700);
  check('Vuốt ngang xem ảnh kế tiếp: 2 / 2', (await libTop.locator('.ic-count').innerText()) === '2 / 2');
  const [imgDl] = await Promise.all([C.waitForEvent('download', { timeout: 10000 }).catch(() => null), libTop.locator('.ic-save').click()]);
  check('Tải ảnh về máy', !!imgDl && imgDl.suggestedFilename() === 'bang-phan-ca.png', imgDl ? imgDl.suggestedFilename() : 'không có tệp tải về');
  const [pdfDl] = await Promise.all([C.waitForEvent('download', { timeout: 10000 }).catch(() => null), libTop.locator('.file-dl').first().click()]);
  check('Tải tệp PDF về máy', !!pdfDl && pdfDl.suggestedFilename() === 'noi-quy.pdf', pdfDl ? pdfDl.suggestedFilename() : 'không có tệp tải về');
  await libTop.locator('.ic-img').first().click();
  await C.waitForTimeout(900);
  check('Chạm ảnh: mở xem to, có nút tải ảnh', (await C.locator('.pv-top .glass-btn[aria-label="Tải ảnh về máy"]').count()) === 1);
  await C.locator('.pv-top .glass-btn[aria-label="Đóng"]').click();
  await C.waitForTimeout(700);
  await tap(C, '.btn', 'Tôi đã đọc và hiểu');
  check('Nhân viên xác nhận đã đọc', await hasNot(C, 'Tôi đã đọc và hiểu', 800));
  await back(C);
  await cell(A, 'Nội quy ca tối');
  check('Quản lý thấy số người đã xác nhận', await has(A, 'Đã xác nhận 1/'));
  await back(A);
  await tab(E, 'Thư viện');
  check('Kho 911 không thấy bài của kho 910', await hasNot(E, 'Nội quy ca tối'));

  // =====================================================================
  sec('6. Quyền bổ sung, nghỉ phép, chuyển kho, vô hiệu hoá');
  await tab(C, 'Công việc');
  await tap(C, '.glass-btn[aria-label="Giao việc mới"]');
  check('Nhân viên mặc định giao được việc cá nhân (chưa có quyền giao nhóm)', (await sheet(C).locator('.cell', { hasText: 'Nhân viên' }).count()) > 0 && (await sheet(C).locator('.segmented button', { hasText: 'Nhóm' }).count()) === 0);
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click();
  await C.waitForTimeout(500);
  await tab(A, 'Thêm');
  await menu(A, 'Nhân sự');
  await cell(A, 'Nguyễn Thị Hoa');
  check('Hồ sơ nhân viên: không còn mục Bộ phận, có mục Nhóm', (await vis(A, '.cell', 'Bộ phận').count()) === 0 && (await has(A, 'Nhân viên AIO')));
  await A.locator('.cell', { hasText: 'Giao việc nhóm, toàn siêu thị' }).locator('input').click();
  await A.waitForTimeout(1000);
  await back(A);
  await back(A);
  await tab(C, 'Công việc');
  await C.waitForTimeout(1000);
  await tap(C, '.glass-btn[aria-label="Giao việc mới"]');
  check('Cấp quyền → Hoa giao được việc cho nhóm, toàn siêu thị', (await sheet(C).locator('.segmented button', { hasText: 'Nhóm' }).count()) > 0);
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click();
  await C.waitForTimeout(500);
  await newTask(C, { title: 'Hỗ trợ trưng bày tủ phone', people: ['Phạm Thu Hà'] });
  await D.waitForTimeout(1500);
  await homeOf(D);
  check('PG nhận việc do Hoa giao', await has(D, 'Hỗ trợ trưng bày tủ phone'));

  await tap(C, '.avatar-btn');
  await sheet(C).locator('.cell', { hasText: 'Đăng ký off phép' }).click();
  await C.waitForTimeout(600);
  const tomorrow = new Date(Date.now() + 7 * 3600000 + 86400000).toISOString().slice(0, 10);
  await sheet(C).locator('.field input[type="date"]').nth(1).fill(tomorrow);
  await sheet(C).locator('.field input[type="date"]').nth(0).fill(tomorrow);
  // Chọn lý do nghỉ (bắt buộc) rồi mới gửi được
  check('Xin nghỉ: chưa chọn lý do thì chưa gửi được', await sheet(C).locator('.sheet-head .glass-btn', { hasText: 'Gửi' }).isDisabled());
  await sheet(C).locator('.leave-kind', { hasText: 'OFF Phép tuần' }).click();
  // Hoa phụ trách khu vực 8NTTT: ngày nghỉ hiển thị "Off Phép", không cần chọn người làm thay
  check('Xin nghỉ: không cần chọn người báo cáo thay, gửi được ngay (Off Phép)', (await sheet(C).getByText('Người làm báo cáo thay').count()) === 0 && !(await sheet(C).locator('.sheet-head .glass-btn', { hasText: 'Gửi' }).isDisabled()) && (await has(C, 'Off Phép')));
  await sheetDone(C, 'Gửi');
  // Màn chúc mừng sau khi gửi đơn
  check('Gửi đơn xin nghỉ: hiện màn chúc mừng', await C.locator('.celebrate').waitFor({ timeout: 6000 }).then(() => true).catch(() => false));
  await C.locator('.celebrate-btn').click().catch(() => {});
  await C.waitForTimeout(600);
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click().catch(() => {});
  await A.waitForTimeout(1200);
  check('Quản lý thấy đơn xin nghỉ', await has(A, 'xin nghỉ'));
  await cell(A, 'xin nghỉ');
  await action(A, 'Duyệt nghỉ');
  check('Quản lý duyệt nghỉ', await hasNot(A, 'Hoa xin nghỉ'));

  // Duyệt nhanh: vuốt thẻ, nút ngay trong thông báo, duyệt tất cả đơn nghỉ; bảng thống kê nghỉ theo tuần
  {
    const adminUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
    const hoaUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const haUid = (await fsQuery('users', 'email', 'pg@test.vn'))[0].name.split('/').pop();
    // Bốn ngày liền nhau trong cùng một tuần, cách hôm nay ít nhất 2 tuần
    const monday = new Date(Date.now() + 7 * 3600000);
    monday.setUTCDate(monday.getUTCDate() + 21 - ((monday.getUTCDay() + 6) % 7));
    const dayAt = (i) => new Date(monday.getTime() + i * 86400000).toISOString().slice(0, 10);
    const vn = (x) => x.split('-').reverse().join('/');
    const put = (id, uid, userName, i) => fsPut(`leaves/${id}`, { storeCode: '910', uid, userName, date: dayAt(i), kind: 'phep', reason: 'OFF Phép tuần', status: 'pending', createdBy: uid, createdAt: Date.now() });
    const st = async (id) => (await fsGet(`leaves/${id}`))?.fields.status.stringValue;
    // App đổi nhãn ngay khi bấm, trước khi máy chủ ghi xong: chờ đơn được xử lý rồi mới đọc kết quả
    const decided = async (id) => {
      for (let i = 0; i < 50 && (await st(id)) === 'pending'; i++) await A.waitForTimeout(100);
      return st(id);
    };
    await put('e2e-lv1', hoaUid, 'Nguyễn Thị Hoa', 0);
    await put('e2e-lv2', hoaUid, 'Nguyễn Thị Hoa', 1);
    await put('e2e-lv3', haUid, 'Phạm Thu Hà', 1);
    await put('e2e-lv4', hoaUid, 'Nguyễn Thị Hoa', 2);
    await fsPut('notifications/e2e-lvn1', { uid: adminUid, storeCode: '910', fromUid: hoaUid, fromName: 'Nguyễn Thị Hoa', title: 'Xin nghỉ', body: `Nguyễn Thị Hoa xin nghỉ ngày ${vn(dayAt(0))} · OFF Phép tuần`, link: `user:${hoaUid}`, read: false, createdAt: Date.now() });
    check('Thêm: có nút duyệt tất cả đơn nghỉ đang chờ', await has(A, 'Duyệt tất cả 4 đơn nghỉ'));
    await vis(A, '.swipe', 'Phạm Thu Hà xin nghỉ').first().locator('.swipe-actions button', { hasText: 'Duyệt' }).dispatchEvent('click');
    check('Vuốt thẻ xin nghỉ → Duyệt: chỉ đơn đó được duyệt', (await has(A, 'Duyệt tất cả 3 đơn nghỉ')) && (await decided('e2e-lv3')) === 'approved' && (await st('e2e-lv2')) === 'pending');

    await tap(A, '.glass-btn[aria-label="Thông báo"]');
    const note = sheet(A).locator('.swipe-content', { hasText: `Nguyễn Thị Hoa xin nghỉ ngày ${vn(dayAt(0))}` });
    await note.locator('.nreq .btn', { hasText: 'Duyệt' }).click();
    check('Duyệt đơn nghỉ ngay trong thông báo: đúng ngày ghi trong thông báo', (await note.locator('.nreq-done', { hasText: 'Đã duyệt' }).waitFor({ timeout: 6000 }).then(() => true).catch(() => false)) && (await decided('e2e-lv1')) === 'approved' && (await st('e2e-lv2')) === 'pending');
    await sheet(A).locator('.glass-btn[aria-label="Đóng"]').click();
    await A.waitForTimeout(600);

    await tap(A, '.section-head button', 'Duyệt tất cả 2 đơn nghỉ');
    await alertBtn(A, 'Duyệt tất cả');
    check('Duyệt tất cả đơn nghỉ một lần', (await hasNot(A, 'Hoa xin nghỉ')) && (await decided('e2e-lv2')) === 'approved' && (await decided('e2e-lv4')) === 'approved');

    await menu(A, 'Thống kê nghỉ');
    await vis(A, '.lw-pick input[type="date"]').fill(dayAt(3));
    await A.waitForTimeout(800);
    const cells = async (name) => (await vis(A, '.lw-table tbody tr', name).first().locator('td').allInnerTexts()).map((x) => x.trim());
    const rowHoa = await cells('Nguyễn Thị Hoa');
    const rowHa = await cells('Phạm Thu Hà');
    check('Thống kê nghỉ: bảng theo tuần đúng ngày, đúng tổng từng người', JSON.stringify(rowHoa) === JSON.stringify(['Phép', 'Phép', 'Phép', '', '', '', '', '3']) && rowHa[1] === 'Phép' && rowHa[7] === '1', JSON.stringify([rowHoa, rowHa]));
    const [lwPng] = await Promise.all([A.waitForEvent('download', { timeout: 15000 }), vis(A, '.lw .btn', 'Xuất ảnh').click()]);
    check('Thống kê nghỉ: xuất ảnh', lwPng.suggestedFilename() === `thong-ke-nghi-${dayAt(0)}.png`, lwPng.suggestedFilename());
    await A.waitForTimeout(600);
    await back(A);

    // Lịch nghỉ gọn: mục lớn, chọn tháng trong danh sách, tìm nhân viên rồi xem từng ngày nghỉ
    check('Thêm: không còn mục Nhật ký hoạt động', (await vis(A, '.pp-menu button', 'Nhật ký').count()) === 0);
    await menu(A, 'Lịch nghỉ');
    check('Lịch nghỉ: chỉ có các mục lớn, không bày sẵn danh sách nhân viên', (await has(A, 'Theo cá nhân')) && (await has(A, 'Cần nghỉ ngơi')) && (await vis(A, '.cell .avatar').count()) === 0);
    await tap(A, '.leave-month');
    const months = await A.locator('.action-btn', { hasText: 'Tháng' }).allInnerTexts();
    await A.locator('.action-btn', { hasText: 'Tháng' }).nth(1).click();
    await A.waitForTimeout(800);
    check('Lịch nghỉ: bấm để chọn tháng, không có ô phải gõ', months.length === 6 && (await vis(A, 'input[type="month"]').count()) === 0 && (await vis(A, '.leave-month').innerText()).trim() === months[1].trim(), months.join(', '));
    await vis(A, 'input[placeholder="Tìm nhân viên"]').fill('pham thu');
    await cell(A, 'Phạm Thu Hà');
    check('Lịch nghỉ: tìm không dấu ra đúng người, xem được ngày nghỉ sắp tới', await has(A, `${dayAt(1).slice(8)}/${dayAt(1).slice(5, 7)}`));
    await back(A);
    await vis(A, 'input[placeholder="Tìm nhân viên"]').fill('');
    await cell(A, 'Hôm nay và sắp tới');
    check('Lịch nghỉ: mục Hôm nay và sắp tới đủ các đơn đã duyệt', (await vis(A, '.cell', 'Nguyễn Thị Hoa').count()) >= 3 && (await vis(A, '.cell', 'Phạm Thu Hà').count()) === 1);
    await back(A);
    await back(A);

    // Quản lý kho khác (chưa có trên hệ thống) đăng ký: Admin bấm thông báo là duyệt được
    await fsPut('users/e2e-mgr922', { uid: 'e2e-mgr922', email: 'mgr922@test.vn', fullName: 'Võ Quản Lý', role: 'manager', userCode: 'QLv', status: 'pending', storeCode: '922', storeName: 'ĐMX Thử 922', chain: 'DMX', createdAt: Date.now() });
    check('Chờ duyệt ở Thêm có quản lý của kho mới', await has(A, 'Kho 922 (mới)'));
    await tap(A, '.glass-btn[aria-label="Thông báo"]');
    const reg = sheet(A).locator('.swipe-content', { hasText: 'Võ Quản Lý' }).first();
    check('Thông báo quản lý mới có nút duyệt', await reg.locator('.nreq .btn', { hasText: 'Duyệt & tạo kho' }).waitFor({ timeout: 10000 }).then(() => true).catch(() => false));
    await reg.locator('.cell').click();
    await A.waitForTimeout(1200);
    check('Bấm thông báo quản lý mới: mở đúng hồ sơ có nút duyệt', (await has(A, 'Đăng ký mới · chờ duyệt')) && (await vis(A, '.decide-card .btn', 'Duyệt & tạo kho').count()) === 1);
    await vis(A, '.decide-card .btn', 'Duyệt & tạo kho').click();
    await A.waitForTimeout(1500);
    check('Duyệt quản lý mới từ hồ sơ: kho được tạo', (await fsGet('users/e2e-mgr922'))?.fields.status.stringValue === 'active' && !!(await fsGet('stores/922')));
    await back(A);
    for (const x of ['leaves/e2e-lv1', 'leaves/e2e-lv2', 'leaves/e2e-lv3', 'leaves/e2e-lv4', 'notifications/e2e-lvn1', 'users/e2e-mgr922', 'stores/922']) await fetch(`${FS}/${x}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
    await A.waitForTimeout(600);
  }

  await D.reload();
  await D.waitForTimeout(2000);
  await tap(D, '.avatar-btn');
  await sheet(D).locator('.cell', { hasText: 'Chuyển kho' }).click();
  await prompt(D, '911', 'Gửi yêu cầu');
  check('PG gửi yêu cầu chuyển kho 911', await has(D, 'Chờ duyệt → 911'));
  await sheet(D).locator('.glass-btn[aria-label="Đóng"]').click();
  await tab(B, 'Thêm');
  await B.reload();
  await B.waitForTimeout(2500);
  await tab(B, 'Thêm');
  check('Quản lý kho 911 thấy yêu cầu chuyển kho', await has(B, 'Xin chuyển từ kho 910'));
  await cell(B, 'Phạm Thu Hà');
  await action(B, 'Nhận vào kho 911');
  await B.waitForTimeout(1500);
  await menu(B, 'Nhân sự');
  check('Quản lý kho 911 nhận PG', await has(B, 'Phạm Thu Hà'));
  await D.reload();
  await D.waitForTimeout(3000);
  await homeOf(D);
  check('PG sau khi chuyển không còn thấy việc kho 910', await hasNot(D, 'Thay POSM Galaxy'));
  await A.waitForTimeout(3000);
  await menu(A, 'Khu vực 8NTTT');
  const tp = vis(A, '.cell', 'Tủ phone').first();
  check('Máy chủ tự gỡ PG khỏi khu vực Tủ phone ở kho cũ', /Chưa phân công|Trống/.test(await tp.innerText()));
  await back(A);

  await cell(B, 'Lê Minh Tuấn');
  await tap(B, '.cell', 'Vô hiệu hoá');
  await alertBtn(B, 'Vô hiệu hoá');
  await E.waitForTimeout(1500);
  check('Vô hiệu hoá → nhân viên mất quyền truy cập', await has(E, 'Tài khoản đã bị vô hiệu hoá', 8000));

  // =====================================================================
  sec('7. Admin xem kho khác');
  await menu(A, 'Quản trị hệ thống');
  await cell(A, '911 · Siêu thị 911');
  await action(A, 'Xem kho này');
  await A.waitForTimeout(1500);
  await tab(A, 'Tổng quan');
  check('Admin xem Tổng quan kho 911', await has(A, 'Đang xem kho'));
  await shot(A, 'admin-view-911');
  await tap(A, '.btn', 'Thoát');
  check('Admin quay về kho của mình', await has(A, 'Siêu thị 910'));

  // =====================================================================
  sec('8. Âm thanh và cảnh báo theo mức độ');
  await tab(C, 'Hôm nay');
  await C.evaluate(() => (window.__nvSoundLog = []));
  await tab(A, 'Công việc');
  await newTask(A, { title: 'Dọn lối đi kho', people: ['Nguyễn Thị Hoa'] });
  check('Việc Thường: biểu ngữ trong app', await C.locator('.nbanner', { hasText: 'Dọn lối đi kho' }).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  check('Việc Thường: phát âm "Thường"', (await C.evaluate(() => window.__nvSoundLog)).includes('normal'));
  await C.locator('.nbanner').first().waitFor({ state: 'detached', timeout: 12000 }).catch(() => {});
  await newTask(A, { title: 'Kiểm tra tem giá Tivi', people: ['Nguyễn Thị Hoa'], priority: 'Cao' });
  check('Ưu tiên cao: biểu ngữ có nhãn "Ưu tiên cao"', await C.locator('.nbanner .nb-level.high').waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  await shot(C, 'banner-high');
  check('Ưu tiên cao: phát âm "Ưu tiên cao"', (await C.evaluate(() => window.__nvSoundLog)).includes('high'));
  await C.locator('.nbanner').first().waitFor({ state: 'detached', timeout: 14000 }).catch(() => {});
  await newTask(A, { title: 'Khách khiếu nại tại quầy', people: ['Nguyễn Thị Hoa'], priority: 'Khẩn' });
  const ua = C.locator('.ualert');
  check('Việc Khẩn: hiện cảnh báo toàn màn hình', await ua.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
  check('Việc Khẩn: cảnh báo có tiêu đề việc', await has(C, 'Khách khiếu nại tại quầy'));
  await C.waitForTimeout(3200);
  const urgentPlays = (await C.evaluate(() => window.__nvSoundLog)).filter((x) => x === 'urgent').length;
  check('Việc Khẩn: chuông lặp đến khi xác nhận', urgentPlays >= 2, `${urgentPlays} lần`);
  await shot(C, 'urgent-alert');
  await C.locator('.ualert .btn', { hasText: 'Đã nhận' }).click();
  await C.waitForTimeout(1500);
  check('Bấm "Đã nhận" tắt cảnh báo', (await ua.count()) === 0);
  const before = (await C.evaluate(() => window.__nvSoundLog)).length;
  await C.waitForTimeout(3000);
  check('Chuông dừng sau khi xác nhận', (await C.evaluate(() => window.__nvSoundLog)).length === before);
  const urgentTask = (await fsQuery('tasks', 'title', 'Khách khiếu nại tại quầy'))[0];
  const hoaUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
  check('"Đã nhận" ghi nhận Hoa đã xem việc (dừng nhắc lại)', !!urgentTask?.fields?.seenBy?.mapValue?.fields?.[hoaUid]);
  const hoaNotes = await fsQuery('notifications', 'uid', hoaUid);
  check('Thông báo lưu mức độ "urgent"', hoaNotes.some((n) => n.fields.level?.stringValue === 'urgent' && /Việc mới/.test(n.fields.title.stringValue)));
  await tap(C, '.glass-btn[aria-label="Thông báo"]');
  check('Danh sách thông báo hiện nhãn mức độ', (await has(C, 'Khẩn')) && (await has(C, 'Ưu tiên cao')));
  await sheet(C).locator('.chip', { hasText: 'Quan trọng' }).click();
  await C.waitForTimeout(500);
  check('Lọc thông báo quan trọng', !(await sheet(C).locator('.cell', { hasText: 'Dọn lối đi kho' }).count()));
  await shot(C, 'notifications');
  await sheet(C).locator('.cell', { hasText: 'Cài đặt thông báo' }).click();
  await C.waitForTimeout(700);
  check('Trang Cài đặt thông báo & âm thanh', (await has(C, 'Gửi thử')) && (await has(C, 'Đổi âm báo mặc định')));
  await shot(C, 'notify-settings');
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click().catch(() => {});
  await C.waitForTimeout(400);
  await sheet(C).locator('.glass-btn[aria-label="Đóng"]').click().catch(() => {});
  await C.waitForTimeout(600);

  // =====================================================================
  sec('9. Kiểm quỹ, gắn tên @, bàn giao ca, điểm danh');
  const top = (page) => page.locator('.screen:not([aria-hidden="true"])').filter({ visible: true }).last();
  await tab(C, 'Hôm nay');
  await C.locator('.quick button', { hasText: 'Kiểm quỹ' }).click();
  await C.waitForTimeout(900);
  // Nhập bằng bàn phím số của app (không bật bàn phím iPhone): chạm ô rồi bấm phím
  const padKey = (page, k) => top(page).locator(`.cash-pad [data-k="${k}"]`).first().click();
  const cf = async (label, v, page = C) => {
    await top(page).getByLabel(label, { exact: true }).first().click();
    for (const ch of v) await padKey(page, ch);
  };
  const fieldText = async (label, page = C) => ((await top(page).getByLabel(label, { exact: true }).first().innerText()) || '').trim();
  await cf('Số tờ 500.000', '2');
  check('Chạm ô: hiện bàn phím số của app, không bật bàn phím iPhone', (await top(C).locator('.cash-pad').isVisible()) && (await top(C).locator('input[inputmode="numeric"]').count()) === 0);
  await padKey(C, 'next');
  check('Bấm Tiếp: sang mệnh giá kế tiếp', (await top(C).locator('.cash-in.on').getAttribute('aria-label')) === 'Số tờ 200.000');
  await padKey(C, 'next');
  for (const ch of '5') await padKey(C, ch);
  check('Gõ tiếp vào ô kế tiếp (100.000 × 5)', (await fieldText('Số tờ 100.000')) === '5');
  await cf('Số tờ 20.000', '37');
  await padKey(C, 'back');
  check('Phím xoá lùi bỏ chữ số cuối', (await fieldText('Số tờ 20.000')) === '3');
  await padKey(C, 'clear');
  check('Phím C xoá cả ô', (await fieldText('Số tờ 20.000')) === '0');
  const keyH = await top(C).locator('.cash-pad .pad-k').first().evaluate((el) => el.getBoundingClientRect().height);
  check('Phím bấm đủ lớn cho ngón tay (≥ 42px)', keyH >= 42, `${keyH}px`);
  // Ví dụ của chủ app: tổng 1.500.000 có 100.000 tiền cá nhân, đang giữ 1.500.000 → thiếu 100.000
  await cf('Tiền cá nhân', '100000');
  await cf('Đang giữ', '1500');
  await padKey(C, '000');
  await padKey(C, 'done');
  check('Kiểm quỹ: tổng tiền tự cộng (2×500k + 5×100k)', await has(C, '1.500.000'));
  check('Kiểm quỹ: đọc thành chữ', await has(C, 'Một triệu năm trăm nghìn đồng'));
  check('Trừ tiền cá nhân khi đối chiếu: Tiền quỹ 1.400.000, Thiếu 100.000', (await has(C, 'Thiếu 100.000')) && (await top(C).locator('.cash-result').innerText()).includes('1.400.000'));
  await cf('Cho mượn', '100000');
  await padKey(C, 'done');
  check('Cộng tiền cho mượn: khớp quỹ', (await top(C).locator('.cash-result .pill').innerText()).trim() === 'Khớp');
  await cf('Cho mượn', '');
  await padKey(C, 'clear');
  await padKey(C, 'done');
  check('Khu tổng tiền có 3 ô: Tiền cá nhân, Cho mượn, Đang giữ', (await top(C).locator('.cash-sum .cash-tile').count()) === 3);
  const fit = await C.evaluate(() => {
    const el = [...document.querySelectorAll('.scroll.fixed-body')].pop();
    const list = el.querySelector('.cash-list');
    const note = el.querySelector('.cash-note').getBoundingClientRect();
    return el.scrollHeight <= el.clientHeight + 1 && list.scrollHeight <= list.clientHeight + 1 && note.bottom <= innerHeight;
  });
  check('Kiểm quỹ vừa một màn hình: đủ 10 mệnh giá, khu tổng tiền và ghi chú, không cuộn', fit);
  await shot(C, 'cash');
  const ta = C.getByLabel('Ghi chú kiểm quỹ');
  await ta.click();
  await ta.type('@Lê Tr');
  await C.waitForTimeout(500);
  check('Gõ @ hiện danh sách gắn tên', await C.locator('.mention-item', { hasText: 'Lê Trường Sơn' }).isVisible());
  await C.locator('.mention-item', { hasText: 'Lê Trường Sơn' }).click();
  await ta.type('mượn 200.000');
  const noteVal = await ta.inputValue();
  check('Chọn tên chèn đầy đủ "@Lê Trường Sơn"', noteVal.startsWith('@Lê Trường Sơn mượn'), JSON.stringify(noteVal));
  await C.locator('.cash-actions .btn', { hasText: 'Lưu kiểm quỹ' }).click();
  await C.waitForTimeout(1500);
  check('Bấm Lưu là lưu ngay, máy đếm làm mới', (await has(C, 'Đã lưu kiểm quỹ')) && (await fieldText('Số tờ 500.000')) === '0');
  const adminUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
  const aNotes = await fsQuery('notifications', 'uid', adminUid);
  check('Người được gắn tên nhận thông báo "đã nhắc đến bạn"', aNotes.some((n) => /đã nhắc đến bạn/.test(n.fields.title.stringValue) && /mượn 200.000/.test(n.fields.body.stringValue)));
  await vis(C, '.glass-btn', 'Lịch sử').first().click();
  await C.waitForTimeout(1200);
  check('Lịch sử kiểm quỹ theo ngày giờ', await has(C, '1.500.000'));
  await top(C).locator('.cell').first().click();
  await C.waitForTimeout(1000);
  check('Xem lại phiếu: ghi chú có tên được gắn', await has(C, '@Lê Trường Sơn'));
  check('Phiếu đã lưu ghi Tiền cá nhân, Tiền quỹ, Đang giữ', (await has(C, 'Tiền cá nhân')) && (await has(C, 'Đang giữ')) && (await has(C, 'Thiếu 100.000')));
  await shot(C, 'cash-detail');
  // Sửa lần kiểm đã lưu: ghi giờ sửa và số cũ
  await tap(C, '.glass-btn[aria-label="Sửa kiểm quỹ"]');
  await C.waitForTimeout(900);
  check('Mở sửa kiểm quỹ: số cũ đã điền sẵn', (await has(C, 'Sửa kiểm quỹ')) && (await fieldText('Số tờ 500.000')) === '2');
  await cf('Số tờ 50.000', '2');
  await padKey(C, 'done');
  await tap(C, '.cash-actions .btn', 'Lưu thay đổi');
  check('Lưu thay đổi: quay lại phiếu, tổng mới', (await has(C, 'Đã lưu thay đổi')) && (await has(C, '1.600.000')));
  check('Phiếu ghi giờ sửa và lịch sử sửa (số trước khi sửa)', (await has(C, 'Đã sửa lúc')) && (await has(C, 'Lịch sử sửa (1)')) && (await has(C, 'Trước đó: 1.500.000')));
  const cashDoc = (await fsQuery('cashCounts', 'storeCode', '910')).find((x) => Number(x.fields.total.integerValue) === 1600000);
  check('Máy chủ lưu giờ sửa, người sửa', !!cashDoc?.fields?.editedAt?.integerValue && cashDoc.fields.editedBy.stringValue === hoaUid && cashDoc.fields.edits.arrayValue.values.length === 1);
  for (let i = 0; i < 3; i++) await back(C);

  await tab(A, 'Tổng quan');
  await A.locator('.quick button', { hasText: 'Kiểm quỹ' }).click();
  await A.waitForTimeout(800);
  await vis(A, '.glass-btn', 'Lịch sử').first().click();
  await A.waitForTimeout(1200);
  check('Quản lý xem kiểm quỹ toàn kho', await has(A, 'Nguyễn Thị Hoa'));
  // Lọc thừa / thiếu, tìm theo user, chọn ngày, thống kê theo nhân viên
  const cashTop = () => A.locator('.screen:not([aria-hidden="true"])').filter({ visible: true }).last();
  const chipCount = async (label) => Number((await cashTop().locator('.chip.cash-f', { hasText: label }).locator('span').innerText()).trim());
  check('Lọc thừa / thiếu có số lượng (Hoa đã sửa thành khớp)', (await chipCount('Khớp')) >= 1 && (await chipCount('Thiếu')) === 0);
  await cashTop().locator('.chip.cash-f', { hasText: 'Khớp' }).click();
  await A.waitForTimeout(500);
  check('Lọc "Khớp": thấy lần kiểm của Hoa', (await cashTop().locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).count()) >= 1);
  await cashTop().locator('.chip.cash-f', { hasText: 'Thiếu' }).click();
  await A.waitForTimeout(500);
  check('Lọc "Thiếu": không có lần kiểm nào', await has(A, 'Không có lần kiểm phù hợp'));
  await cashTop().locator('.chip.cash-f', { hasText: 'Tất cả' }).click();
  await cashTop().locator('input[type="search"]').fill('hoant');
  await A.waitForTimeout(500);
  check('Tìm theo mã nhân viên (user)', (await cashTop().locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).count()) >= 1);
  await cashTop().locator('input[type="search"]').fill('khong-co-ai');
  await A.waitForTimeout(400);
  check('Tìm không thấy thì báo không có lần kiểm phù hợp', await has(A, 'Không có lần kiểm phù hợp'));
  await cashTop().locator('input[type="search"]').fill('');
  await cashTop().locator('.chip', { hasText: 'Chọn ngày' }).click();
  await A.waitForTimeout(600);
  const todayVN = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  await sheet(A).getByLabel('Từ ngày').fill(todayVN);
  await sheet(A).getByLabel('Đến ngày').fill(todayVN);
  await sheetDone(A, 'Xem');
  check('Chọn ngày: chip ghi ngày đã chọn và vẫn thấy lần kiểm hôm nay', (await cashTop().locator('.chip.on', { hasText: `${todayVN.slice(8)}/${todayVN.slice(5, 7)}` }).count()) === 1 && (await has(A, 'Nguyễn Thị Hoa')));
  await cashTop().locator('.segmented button', { hasText: 'Theo nhân viên' }).click();
  await A.waitForTimeout(500);
  check('Thống kê theo nhân viên: thẻ của Hoa có từng ngày, số tiền, thừa / thiếu', (await cashTop().locator('.cash-staff', { hasText: 'Nguyễn Thị Hoa' }).count()) === 1 && (await cashTop().locator('.cash-staff .cst-tr:not(.cst-th)').count()) >= 1);
  await cashTop().locator('.glass-btn[aria-label="Gửi thống kê"]').click();
  await A.waitForTimeout(600);
  const statsClip = await A.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check('Gửi bảng thống kê kiểm quỹ (chép để dán Zalo)', statsClip.includes('THỐNG KÊ KIỂM QUỸ') && statsClip.includes('Nguyễn Thị Hoa'), statsClip.split('\n')[2]);
  await back(A);
  await back(A);
  const kpi = async (label) => ((await vis(A, '.stat', label).first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
  check('Tổng quan: thẻ Kiểm quỹ hôm nay (số người đã kiểm)', /1 người/.test(await kpi('Kiểm quỹ')) && /1 lần/.test(await kpi('Kiểm quỹ')), await kpi('Kiểm quỹ'));
  check('Tổng quan: thẻ Điểm danh (chưa có điểm danh mở)', /Không có điểm danh mở/.test(await kpi('Điểm danh')), await kpi('Điểm danh'));

  // Bàn giao ca
  await C.locator('.quick button', { hasText: 'Bàn giao ca' }).click();
  await C.waitForTimeout(800);
  await sheet(C).locator('textarea').first().fill('Khách Lan hẹn 9h mai lấy tủ lạnh Aqua');
  await sheet(C).locator('button', { hasText: 'Giao cho' }).first().click();
  await action(C, 'Thu ngân · cả ca sau thấy');
  await sheet(C).locator('.bottom-bar .btn').click();
  await C.waitForTimeout(1500);
  check('Nhân viên bàn giao ca', await has(C, 'Đã bàn giao 1 việc'));
  await A.waitForTimeout(1500);
  check('Bàn giao gắn nhãn Thu ngân: cả kho thấy "Bàn giao chưa xử lý"', (await has(A, 'Bàn giao chưa xử lý')) && (await has(A, 'Khách Lan hẹn 9h mai')));
  check('Việc bàn giao hiện nhãn Thu ngân', (await A.locator('.cell', { hasText: 'Khách Lan hẹn 9h mai' }).filter({ visible: true }).first().locator('.task-label', { hasText: 'Thu ngân' }).count()) === 1);
  await vis(A, '.cell', 'Khách Lan hẹn 9h mai').first().click();
  await A.waitForTimeout(900);
  check('Chi tiết ghi rõ bàn giao từ ai, ca nào', await has(A, 'Bàn giao từ'));
  await tap(A, '.btn', 'Đánh dấu hoàn tất');
  check('Người ca sau hoàn tất việc bàn giao', await has(A, 'Hoàn tất'));
  await back(A);

  // Điểm danh: mọi người (kể cả quản lý, admin) cùng điểm danh, cùng xem tiến độ; Hoa phụ trách
  await A.locator('.quick button', { hasText: 'Điểm danh' }).click();
  await A.waitForTimeout(800);
  await tap(A, '.glass-btn[aria-label="Tạo điểm danh"]');
  await sheet(A).locator('input[placeholder^="Tiêu đề"]').fill('Thay POSM tháng 12');
  await sheet(A).locator('input[placeholder="Việc 1"]').fill('Gỡ POSM cũ');
  await sheet(A).locator('input[placeholder="Việc 2"]').fill('Dán POSM mới và chụp ảnh');
  // Link của từng việc: nút "Dán link" lấy luôn link vừa chép
  const link1 = sheet(A).locator('input[aria-label="Link việc 1"]');
  const paste1 = sheet(A).locator('button[aria-label="Dán link việc 1"]');
  const copyA = (t) => A.evaluate((x) => navigator.clipboard.writeText(x), t);
  await copyA('chữ không có link');
  await paste1.click();
  check('Nút "Dán link": nội dung chép không có link thì báo, không điền gì', (await has(A, 'Nội dung vừa chép không có link')) && (await link1.count()) === 0 && (await paste1.count()) === 1);
  await copyA('Xem clip này nha\nhttps://www.tiktok.com/@kho910/video/1\n#posm');
  await paste1.click();
  await link1.waitFor();
  check('Nút "Dán link": chạm là có link, không mở bàn phím, giữ nguyên nội dung việc', (await link1.inputValue()) === 'tiktok.com/@kho910/video/1' && (await paste1.count()) === 0 && !(await link1.evaluate((e) => e === document.activeElement)) && (await sheet(A).locator('input[placeholder="Việc 1"]').inputValue()) === 'Gỡ POSM cũ');
  await sheet(A).locator('button[aria-label="Xoá link việc 1"]').click();
  check('ⓧ xoá link: hiện lại nút "Dán link"', (await paste1.count()) === 1 && (await link1.count()) === 0);
  // iPhone chỉ chép dạng đường link; bấm ra ngoài bong bóng "Dán"; máy chặn đọc thì đổi thành ô để tự dán
  const fakeClip = (mode) =>
    A.evaluate((m) => {
      const item = { types: ['text/uri-list'], getType: async () => new Blob(['https://www.facebook.com/share/r/abc/']) };
      const no = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
      if (!m) return void delete navigator.clipboard.read;
      navigator.clipboard.read = m === 'uri' ? async () => [item] : m === 'cancel' ? () => new Promise((r) => setTimeout(r, 600)).then(no) : no;
    }, mode);
  await fakeClip('uri');
  await paste1.click();
  await link1.waitFor();
  const uriOk = (await link1.inputValue()) === 'facebook.com/share/r/abc';
  await sheet(A).locator('button[aria-label="Xoá link việc 1"]').click();
  await fakeClip('cancel');
  await paste1.click();
  await A.waitForTimeout(900);
  const cancelOk = (await paste1.count()) === 1 && (await link1.count()) === 0;
  await fakeClip('block');
  await paste1.click();
  await link1.waitFor();
  const blockOk = await link1.evaluate((e) => e === document.activeElement);
  await fakeClip('');
  check('Nút "Dán link": nhận link chép dạng đường link, bấm ra ngoài thì thôi, máy chặn thì hiện ô tự dán', uriOk && cancelOk && blockOk, JSON.stringify({ uriOk, cancelOk, blockOk }));
  await link1.fill('dán nhầm chữ');
  await link1.blur();
  const badShown = (await sheet(A).locator('.rc-edit-bad').count()) === 1;
  await link1.fill('youtube.com/watch?v=posm12');
  await link1.press('Enter');
  check('Sửa link ngay trong việc: không hiện bảng hỏi, dán nhầm chữ thì báo tại chỗ', badShown && (await sheet(A).locator('.rc-edit-bad').count()) === 0 && (await A.locator('.alert').count()) === 0);
  check('Gắn link cho việc 1; việc nào cũng có công tắc "Cần ảnh" (mặc định tắt)', (await link1.inputValue()) === 'youtube.com/watch?v=posm12' && (await sheet(A).locator('.rc-edit-photo input').count()) === 2 && !(await sheet(A).locator('.rc-edit-photo input').first().isChecked()));
  // Số ảnh tối thiểu: bật "Cần ảnh" thì hiện ô số (gõ hoặc bấm − / +), tắt đi thì ẩn
  const need2 = sheet(A).locator('[aria-label="Việc 2 cần ảnh xác nhận"]');
  const min2 = sheet(A).locator('input[aria-label="số ảnh tối thiểu việc 2"]');
  await need2.click();
  const minDefault = await min2.inputValue();
  await min2.fill('25');
  await min2.press('Enter');
  const minCapped = await min2.inputValue();
  await min2.fill('3');
  await min2.press('Enter');
  await sheet(A).locator('[aria-label="Tăng số ảnh tối thiểu việc 2"]').click();
  check('Số ảnh tối thiểu của việc: mặc định 1, tối đa 10, gõ hoặc bấm − / +', minDefault === '1' && minCapped === '10' && (await min2.inputValue()) === '4', JSON.stringify({ minDefault, minCapped, now: await min2.inputValue() }));
  await need2.click();
  check('Tắt "Cần ảnh": ẩn ô số ảnh', (await min2.count()) === 0);
  // Thêm liên kết: ô "Tên hiển thị" để trống (không mang link sang), có nút ⓧ xoá nhanh
  await sheet(A).locator('.btn', { hasText: 'Liên kết' }).click();
  await A.waitForTimeout(400);
  await prompt(A, 'https://www.facebook.com/share/p/abc', 'Thêm');
  const nameVal = await A.locator('.alert-input').inputValue();
  await A.locator('.alert-input').fill('Bài cần chia sẻ');
  const clearShown = (await A.locator('.alert .alert-clear').count()) === 1;
  await A.locator('.alert .alert-clear').click();
  const cleared = (await A.locator('.alert-input').inputValue()) === '' && (await A.locator('.alert .alert-clear').count()) === 0 && (await A.evaluate(() => document.activeElement?.classList.contains('alert-input')));
  check('Thêm liên kết: ô Tên hiển thị trống sẵn, nút ⓧ xoá nhanh và giữ con trỏ trong ô', nameVal === '' && clearShown && cleared, JSON.stringify({ nameVal, clearShown, cleared }));
  await prompt(A, 'Bài Facebook cần chia sẻ', 'Xong');
  check('Liên kết hiện đúng tên hiển thị', await has(A, 'Bài Facebook cần chia sẻ'));
  // Sửa / xoá liên kết đã thêm: nút bút chì mở bảng sửa tên + link (có ⓧ), nút thùng rác hỏi lại rồi xoá
  await sheet(A).locator('.btn', { hasText: 'Liên kết' }).click();
  await A.waitForTimeout(400);
  await prompt(A, 'zalo.me/g/tam', 'Thêm');
  await prompt(A, 'Link tạm sẽ xoá', 'Xong');
  const mediaRows = () => A.locator('.sheet').first().locator('.rc-media');
  check('Mỗi liên kết có nút Sửa và Xoá', (await mediaRows().count()) === 2 && (await mediaRows().nth(0).locator('.rc-media-btn[aria-label="Sửa liên kết"]').count()) === 1 && (await mediaRows().nth(0).locator('.rc-media-btn.danger').count()) === 1);
  await mediaRows().nth(1).locator('.rc-media-btn.danger').click();
  await A.waitForTimeout(400);
  const delAsk = (await A.locator('.alert').innerText()).includes('Xoá liên kết này?');
  await alertBtn(A, 'Xoá');
  check('Xoá liên kết: hỏi lại rồi xoá đúng liên kết đó', delAsk && (await mediaRows().count()) === 1 && (await hasNot(A, 'Link tạm sẽ xoá', 300)) && (await has(A, 'Bài Facebook cần chia sẻ')));
  await mediaRows().nth(0).locator('.rc-media-btn[aria-label="Sửa liên kết"]').click();
  await A.waitForTimeout(700);
  const lkSheet = sheet(A);
  const edPre = { title: await lkSheet.locator('.sheet-title').innerText(), name: await lkSheet.locator('.link-name-input').inputValue(), url: await lkSheet.locator('.link-url-input').inputValue() };
  await lkSheet.locator('.field', { has: A.locator('.link-name-input') }).locator('.input-clear').click();
  const edCleared = (await lkSheet.locator('.link-name-input').inputValue()) === '' && (await A.evaluate(() => document.activeElement?.classList.contains('link-name-input')));
  await lkSheet.locator('.link-name-input').fill('Bài FB tháng 12');
  await lkSheet.locator('.link-url-input').fill('facebook.com/share/p/xyz');
  await sheetDone(A, 'Lưu');
  check('Sửa liên kết: điền sẵn tên + link, nút ⓧ xoá tên', edPre.title === 'Sửa liên kết' && edPre.name === 'Bài Facebook cần chia sẻ' && edPre.url === 'https://www.facebook.com/share/p/abc' && edCleared, JSON.stringify({ ...edPre, edCleared }));
  check('Sửa liên kết: danh sách hiện tên và link mới', (await mediaRows().count()) === 1 && (await mediaRows().nth(0).innerText()).includes('Bài FB tháng 12') && (await mediaRows().nth(0).innerText()).includes('facebook.com/share/p/xyz') && (await hasNot(A, 'Bài Facebook cần chia sẻ', 300)));
  check('Mặc định "Tất cả" gồm cả quản lý (2 người)', await has(A, 'Tất cả mọi người (2)'));
  await sheet(A).locator('.cell', { hasText: 'Người phụ trách' }).click();
  await A.waitForTimeout(500);
  await sheet(A).locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).first().click();
  await sheetDone(A);
  check('Chọn người phụ trách', (await sheet(A).locator('.cell', { hasText: 'Người phụ trách' }).innerText()).includes('Nguyễn Thị Hoa'));
  await sheet(A).locator('.cell', { hasText: 'Nhắc lại người chưa xong' }).click();
  await action(A, 'Mỗi 30 phút');
  check('Bật nhắc lại mỗi 30 phút', (await sheet(A).locator('.cell', { hasText: 'Nhắc lại người chưa xong' }).innerText()).includes('Mỗi 30 phút'));
  // Hạn hôm nay (Hoa được duyệt nghỉ ngày mai: hạn ngày mai thì Hoa không bị tính)
  await sheet(A).locator('.field input[type="date"]').fill(new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10));
  await sheet(A).locator('.field input[type="time"]').fill('23:59');
  await sheetDone(A, 'Tạo');
  check('Quản lý tạo điểm danh 2 việc', await has(A, 'Thay POSM tháng 12'));
  const rcDoc = (await fsQuery('rollcalls', 'storeCode', '910')).find((x) => x.fields.title.stringValue === 'Thay POSM tháng 12');
  const rcId = rcDoc.name.split('/').pop();
  const rcMedia = rcDoc.fields.media?.arrayValue?.values || [];
  check('Lưu liên kết đã sửa (đã xoá link tạm)', rcMedia.length === 1 && rcMedia[0].mapValue.fields.name?.stringValue === 'Bài FB tháng 12' && rcMedia[0].mapValue.fields.url?.stringValue === 'https://facebook.com/share/p/xyz', JSON.stringify(rcMedia));
  const rcItems = (rcDoc.fields.items?.arrayValue?.values || []).map((x) => x.mapValue.fields);
  check('Lưu link của việc 1, việc 2 không có link', rcItems[0].link?.stringValue === 'https://youtube.com/watch?v=posm12' && !rcItems[1].link && !rcItems[1].requirePhoto, JSON.stringify(rcItems));
  check('Lưu người phụ trách và lịch nhắc lại', rcDoc.fields.owners?.arrayValue?.values?.[0]?.stringValue === hoaUid && Number(rcDoc.fields.repeatNextAt?.integerValue) > Date.now() + 25 * 60000);
  check('Người phụ trách nhận thông báo riêng', await has(C, 'Bạn phụ trách điểm danh', 10000));
  await C.waitForTimeout(800);
  await tab(C, 'Hôm nay');
  check('Nhân viên thấy "Cần điểm danh"', await has(C, 'Thay POSM tháng 12'));
  await vis(C, '.cell', 'Thay POSM tháng 12').first().click();
  await C.waitForTimeout(900);
  check('Trang điểm danh ghi người phụ trách', (await has(C, 'Phụ trách:')) && (await top(C).locator('.rc-owner').innerText()).includes('bạn'));
  check('Nhân viên thấy liên kết với tên đã sửa', await has(C, 'Bài FB tháng 12'));
  check('Nhân viên thấy nút mở link của việc 1', (await top(C).locator('.rc-row').nth(0).locator('.rc-link').getAttribute('href')) === 'https://youtube.com/watch?v=posm12' && (await top(C).locator('.rc-link').count()) === 1);
  check('Nhân viên cũng thấy tiến độ chung của cả kho', (await has(C, 'Tiến độ chung')) && (await has(C, 'Hoàn tất 0/2')));
  await top(C).locator('.rc-item', { hasText: 'Gỡ POSM cũ' }).click();
  await C.waitForTimeout(700);
  check('Tích 1/2 việc chưa tính hoàn tất', !(await has(C, 'Bạn đã điểm danh hoàn tất', 800)));
  await top(C).locator('.rc-item', { hasText: 'Dán POSM mới' }).click();
  await C.waitForTimeout(1000);
  check('Tích đủ 2 việc thì hoàn tất điểm danh', await has(C, 'Bạn đã điểm danh hoàn tất'));
  check('Việc đã xong thu gọn vào một dòng', (await has(C, 'Đã xong 2/2 việc')) && (await top(C).locator('.rc-item').first().waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false)));
  check('Nhân viên thấy ngay mình đã tính vào tiến độ', await has(C, 'Hoàn tất 1/2', 8000));
  await shot(C, 'rollcall');
  // Tiến độ lưu riêng từng người, máy chủ cộng vào doneBy
  const doneByOf = async () => (await fsGet(`rollcalls/${rcId}`))?.fields?.doneBy?.mapValue?.fields || {};
  let doneBy = {};
  for (let i = 0; i < 20 && !doneBy[hoaUid]; i++) {
    await C.waitForTimeout(500);
    doneBy = await doneByOf();
  }
  check('Tiến độ lưu bản ghi riêng của từng người', !!(await fsGet(`rollcallProgress/${rcId}_${hoaUid}`)));
  check('Máy chủ ghi người đã xong vào điểm danh', !!doneBy[hoaUid]);
  check('Điểm danh không còn chứa tiến độ của mọi người', !(await fsGet(`rollcalls/${rcId}`))?.fields?.progress?.mapValue?.fields?.[hoaUid]);

  await vis(A, '.cell', 'Thay POSM tháng 12').first().click();
  await A.waitForTimeout(1200);
  check('Quản lý (người tạo) cũng phải điểm danh', await has(A, 'Xác nhận tất cả 2 việc'));
  check('Tổng tiến độ tính cả quản lý', await has(A, 'Hoàn tất 1/2'));
  check('Bảng số liệu: đã xong / chưa xong / trễ / nghỉ', (await top(A).locator('.rc-kpi').count()) === 4 && (await top(A).locator('.rc-kpi.orange b').innerText()) === '1');
  check('Bảng thống kê theo nhóm (Quản lý, Nhân viên AIO, PG)', (await has(A, 'Thống kê theo nhóm')) && (await top(A).locator('.rc-tr').count()) === 3);
  check('Quản lý thấy thống kê từng việc', (await has(A, 'Từng việc')) && (await A.locator('.rc-istat').filter({ visible: true }).count()) === 2);
  await tap(A, '.segmented button', 'Đã xong');
  check('Lọc Đã xong: thấy người đã xong theo nhóm', await has(A, 'Nguyễn Thị Hoa'));

  // Bỏ tích (mở nhóm việc đã xong): hết hoàn tất, mọi người thấy ngay
  await top(C).locator('.rc-fold').click();
  await top(C).locator('.rc-item', { hasText: 'Dán POSM mới' }).click();
  check('Bỏ tích một việc: hết hoàn tất', await has(A, 'Hoàn tất 0/2', 8000));
  for (let i = 0; i < 20 && (await doneByOf())[hoaUid]; i++) await C.waitForTimeout(500);
  check('Máy chủ bỏ người đó khỏi danh sách đã xong', !(await doneByOf())[hoaUid]);
  await tap(A, '.segmented button', 'Chưa xong');
  await tap(A, '.btn', 'Chép danh sách');
  const rcClip = await A.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check('Chép danh sách chưa xong để gửi Zalo (gồm cả quản lý)', rcClip.includes('Chưa hoàn tất 2/2') && rcClip.includes('Nguyễn Thị Hoa') && rcClip.includes('Lê Trường Sơn'), rcClip.split('\n')[2]);
  check('Danh sách chưa xong kèm link bấm vào là điểm danh', rcClip.includes(`/?open=rollcall:${rcId}`));
  await vis(A, '.btn', 'Gửi link điểm danh').first().click();
  await A.waitForTimeout(500);
  rcLink = (await A.evaluate(() => navigator.clipboard.readText()).catch(() => '')).match(/https?:\/\/\S+/)?.[0] || '';
  check('Nút "Gửi link điểm danh": chép link mở thẳng điểm danh', rcLink.endsWith(`/?open=rollcall:${rcId}`) && (await has(A, 'Đã chép link')), rcLink);
  await vis(A, '.cell', 'Nguyễn Thị Hoa').first().click();
  await A.waitForTimeout(400);
  await action(A, 'Nhắc Nguyễn Thị Hoa');
  check('Nhắc riêng một người', await has(A, 'Đã nhắc Nguyễn Thị Hoa'));
  check('Thông báo ghi rõ ai nhắc', await has(C, 'Lê Trường Sơn nhắc bạn điểm danh', 10000));
  await A.waitForTimeout(1500);
  await vis(A, '.cell', 'Nguyễn Thị Hoa').first().click();
  await A.waitForTimeout(400);
  await action(A, 'Nhắc Nguyễn Thị Hoa');
  check('Chặn nhắc dồn: nhắc lại cùng người trong 10 phút', await has(A, 'Bạn vừa nhắc'));

  // Nhân viên cũng nhắc được người khác (kể cả quản lý)
  await C.waitForTimeout(1500);
  await tap(C, '.segmented button', 'Chưa xong');
  await vis(C, '.cell', 'Lê Trường Sơn').first().click();
  await C.waitForTimeout(400);
  await action(C, 'Nhắc Lê Trường Sơn');
  check('Nhân viên nhắc được quản lý', await has(C, 'Đã nhắc Lê Trường Sơn'));
  check('Quản lý nhận nhắc từ nhân viên', await has(A, 'Nguyễn Thị Hoa nhắc bạn điểm danh', 10000));

  // Nghỉ phép được duyệt vào ngày hạn chót: không tính
  const dueAt = Number((await fsGet(`rollcalls/${rcId}`)).fields.dueAt.integerValue);
  const dueDate = new Date(dueAt + 7 * 3600000).toISOString().slice(0, 10);
  await fsSet('leaves/e2e-leave-hoa', { storeCode: '910', uid: hoaUid, date: dueDate, status: 'approved', reason: 'Thử' });
  check('Người nghỉ phép không bị tính', (await has(A, 'Hoàn tất 0/1', 8000)) && (await top(A).locator('.rc-kpi.gray b').innerText()) === '1');
  await fetch(`${FS}/leaves/e2e-leave-hoa`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  check('Hết nghỉ phép thì tính lại', await has(A, 'Hoàn tất 0/2', 8000));

  // Xác nhận một lần các việc còn lại
  await tap(C, '.bottom-bar .btn', 'Xác nhận 1 việc còn lại');
  await alertBtn(C, 'Xác nhận');
  check('Xác nhận tất cả việc còn lại một lần', await has(C, 'Bạn đã điểm danh hoàn tất'));
  check('Quản lý thấy hoàn tất ngay', await has(A, 'Hoàn tất 1/2', 8000));
  // Thẻ Điểm danh ở Tổng quan: 1/2 người xong
  await back(A);
  await back(A);
  const rcKpi = ((await vis(A, '.stat', 'Điểm danh').first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ');
  check('Tổng quan: thẻ Điểm danh ghi số người xong / chưa xong', /1\s*\/\s*2/.test(rcKpi) && /1 người chưa xong/.test(rcKpi), rcKpi);
  await vis(A, '.stat', 'Điểm danh').first().click();
  await A.waitForTimeout(900);
  await vis(A, '.cell', 'Thay POSM tháng 12').first().click();
  await A.waitForTimeout(1200);
  await tap(A, '.bottom-bar .btn', 'Xác nhận tất cả 2 việc');
  await alertBtn(A, 'Xác nhận');
  check('Quản lý tự điểm danh xong', (await has(A, 'Bạn đã điểm danh hoàn tất')) && (await has(A, 'Hoàn tất 2/2', 8000)));
  check('Mọi người xong: người phụ trách được báo', await has(C, 'Mọi người đã điểm danh xong', 12000));
  let rcAfter = null;
  for (let i = 0; i < 20; i++) {
    rcAfter = (await fsGet(`rollcalls/${rcId}`))?.fields;
    if (rcAfter?.reminded?.mapValue?.fields?.allDone?.booleanValue) break;
    await C.waitForTimeout(500);
  }
  check('Mọi người xong thì dừng nhắc lại', !!rcAfter?.reminded?.mapValue?.fields?.allDone?.booleanValue && !rcAfter?.repeatNextAt?.integerValue);
  // Người phụ trách (nhân viên) đóng điểm danh
  await tap(C, '.btn', 'Đóng điểm danh');
  await alertBtn(C, 'Đóng');
  check('Người phụ trách đóng điểm danh', await has(C, 'Đã đóng điểm danh'));
  check('Mọi người thấy ai đóng, lúc nào', await has(A, 'Đã đóng bởi Nguyễn Thị Hoa', 8000));
  await back(C);
  await back(A);

  // =====================================================================
  sec('9b. Báo cáo khai thác');
  // Khai thác: tab dưới cùng
  const openSales = async (page) => {
    await noBanner(page);
    await tab(page, 'Báo cáo');
    await page.waitForTimeout(900);
  };
  const pill = (page, label) => tap(page, '.header-pills button', label);
  // Về màn hình gốc (thanh tab bị ẩn khi đang ở màn con)
  const toRoot = async (page) => {
    for (let i = 0; i < 5; i++) {
      const b = vis(page, '.glass-btn[aria-label="Quay lại"]');
      if (!(await b.count())) break;
      await back(page);
    }
  };
  // Mẫu khai thác: mọi ô nhập số đồng đầy đủ bằng bàn phím của app (chạm ô để chọn); laptop gõ phím số cũng được
  const salesField = (page, id) => page.locator(`[data-field="${id}"]`).filter({ visible: true }).first();
  const salesType = async (page, id, digits) => {
    await salesField(page, id).click();
    await page.waitForTimeout(150);
    await page.keyboard.type(digits, { delay: 25 });
  };
  const salesDone = async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  };
  const salesGroup = async (page, name) => {
    const t = page.locator(`.sales-card[aria-label="${name}"] .sales-card-toggle`).filter({ visible: true }).first();
    if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
    await page.waitForTimeout(200);
  };
  const revText = async (page) => (await page.locator('.sales-rev-v').filter({ visible: true }).first().innerText()).trim();
  for (const p of [A, C, D]) await toRoot(p);
  await tab(C, 'Hôm nay');
  await openSales(C);
  await salesType(C, 'rev', '5000000+3000000');
  // Nút + cạnh ô doanh thu (bàn phím của app không có phím +): số gõ tiếp là khoản mới, giữ các khoản đã nhập
  await C.locator('.sales-plus').filter({ visible: true }).click();
  await C.keyboard.type('4500000', { delay: 25 });
  check('Doanh thu: gõ số đồng, nút + cộng thêm khoản (12,5 Tr)', (await revText(C)) === '5.000.000+3.000.000+4.500.000' && (await has(C, '12,5 Tr')), await revText(C));
  await salesType(C, 'money:tivi', '11500000');
  await salesDone(C);
  await salesGroup(C, 'Phụ kiện');
  await salesType(C, 'money:tai_nghe', '200000');
  await salesDone(C);
  await salesGroup(C, 'Ưu tiên');
  await salesType(C, 'money:bh_roi_vo', '800000');
  await salesDone(C);
  await C.locator('.sales-flag', { hasText: 'Trả góp' }).filter({ visible: true }).click();
  await salesType(C, 'slow:traGop', '5000000');
  await salesDone(C);
  const preview = await C.locator('.sales-preview').filter({ visible: true }).first().innerText();
  check('Xem trước tin đúng nội dung', ['Doanh thu: 12,5 Tr', 'Tivi 11,5 Tr', 'Tai nghe 0,2 Tr', 'Bảo hiểm rơi vỡ 0,8 Tr', 'Trả góp 5 Tr (40%)', 'Tổng: 3 món'].every((x) => preview.includes(x)), preview.split('\n').slice(3, 8).join(' | '));
  await C.locator('.sales-send').filter({ visible: true }).click();
  await C.waitForTimeout(1500);
  check('Lưu báo cáo khai thác', await has(C, 'Đã lưu báo cáo'));
  const clip = await C.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check('Tự chép tin để dán vào Zalo', clip.startsWith('📊 BÁO CÁO KHAI THÁC') && clip.includes('12,5 Tr'));
  await sheet(C).locator('.btn', { hasText: 'Báo cáo đơn tiếp theo' }).click();
  await C.waitForTimeout(500);
  check('Màn nhập làm mới cho đơn tiếp theo', (await revText(C)) === '0' && (await C.locator('.sales-line.has').filter({ visible: true }).count()) === 0);
  await shot(C, 'sales-form');

  // Người thứ hai trong kho 910: chính Quản lý (PG Hà đã chuyển sang kho 911 ở phần 7)
  await tab(A, 'Tổng quan');
  await openSales(A);
  await salesType(A, 'rev', '20000000');
  await salesType(A, 'money:tu_lanh', '20000000');
  await salesDone(A);
  await A.locator('.sales-send').filter({ visible: true }).click();
  await A.waitForTimeout(1500);
  check('Quản lý cũng báo cáo khai thác', await has(A, 'Đã lưu báo cáo'));
  await sheet(A).locator('.btn', { hasText: 'Báo cáo đơn tiếp theo' }).click();

  await pill(C, 'Nhật ký');
  check('Nhật ký hiện đơn vừa báo cáo', await has(C, '12,5 Tr'));
  await C.waitForTimeout(3000); // máy chủ cộng dồn số liệu (Cloud Function)
  const hUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
  const agg = (await fsQuery('salesDaily', 'uid', hUid))[0];
  check('Máy chủ cộng dồn số liệu theo người, theo ngày', !!agg && Number(agg.fields.rev100.integerValue) === 1250 && Number(agg.fields.qty.integerValue) === 3);
  await pill(C, 'Thống kê');
  await C.waitForTimeout(800);
  check('Nhân viên xem thống kê của mình', (await has(C, '12,5')) && (await has(C, 'Trả góp')));
  check('Nhân viên thấy hạng tháng trong kho (2/2)', await has(C, '2/2'));
  check('Nhân viên không thấy bảng xếp hạng toàn kho', await hasNot(C, 'Xếp hạng nhân viên', 300));

  await pill(A, 'Thống kê');
  await A.waitForTimeout(1000);
  check('Quản lý xem doanh thu toàn kho', await has(A, '32,5'));
  check('Bảng xếp hạng toàn kho theo doanh thu', (await has(A, 'Xếp hạng nhân viên')) && (await has(A, 'Lê Trường Sơn')) && (await has(A, 'Nguyễn Thị Hoa')));
  await shot(A, 'sales-stats');
  await pill(A, 'Nhật ký');
  check('Quản lý xem nhật ký toàn kho trong ngày', (await has(A, '20 Tr')) && (await has(A, '12,5 Tr')));
  await pill(A, 'Nhập báo cáo');
  await tab(A, 'Tổng quan');

  // Sửa báo cáo trong ngày
  await pill(C, 'Nhật ký');
  await vis(C, '.sales-row', '12,5 Tr').first().click();
  await C.waitForTimeout(900);
  await tap(C, '.glass-btn[aria-label="Tuỳ chọn"]');
  await action(C, 'Sửa báo cáo');
  await C.waitForTimeout(800);
  check('Sửa báo cáo: mở lại đúng số đã nhập', (await revText(C)) === '12.500.000', await revText(C));
  // Chạm ô rồi gõ: số đầu tiên thay số cũ
  await salesType(C, 'rev', '15000000');
  await salesDone(C);
  await C.locator('.sales-send').filter({ visible: true }).click();
  await C.waitForTimeout(3500);
  const agg2 = (await fsQuery('salesDaily', 'uid', hUid))[0];
  check('Sửa báo cáo trong ngày, số liệu tính lại', !!agg2 && Number(agg2.fields.rev100.integerValue) === 1500 && Number(agg2.fields.orders.integerValue) === 1);
  await toRoot(C);
  await pill(C, 'Nhập báo cáo');
  check('Thanh tổng Khai thác nằm sát trên thanh tab, nổi trên nội dung', await C.evaluate(() => {
    const bar = [...document.querySelectorAll('.float-slot .sales-bar')].find((x) => x.offsetParent);
    const tabbar = document.querySelector('nav.tabbar');
    if (!bar || !tabbar) return false;
    const b = bar.getBoundingClientRect();
    const t = tabbar.getBoundingClientRect();
    return t.top - b.bottom >= 0 && t.top - b.bottom <= 16 && getComputedStyle(bar.parentElement).position === 'absolute';
  }));
  await tab(C, 'Hôm nay');

  sec('9c. In phiếu tài khoản qua máy in nhiệt (app Cầu nối)');
  {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const { execFileSync, spawn } = require('child_process');
    const BRIDGE = path.join(__dirname, '../../bridge');
    const ELECTRON = path.join(BRIDGE, 'node_modules/electron/dist/electron');
    if (!fs.existsSync(ELECTRON) || !fs.existsSync(path.join(BRIDGE, 'dist/main.cjs'))) {
      check('Có bản build app Cầu nối (npm --prefix bridge ci && npm --prefix bridge run build:emulator)', false);
    } else {
      const { _electron } = require('playwright');
      const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cau-noi-in-'));
      const PRINTED = path.join(TEST_DIR, 'printed');
      let xvfb = null;
      const env = { ...process.env, BRIDGE_TEST_DIR: TEST_DIR };
      if (!env.DISPLAY && process.platform === 'linux') {
        xvfb = spawn('Xvfb', [':97', '-screen', '0', '1280x900x24'], { stdio: 'ignore' });
        env.DISPLAY = ':97';
        await new Promise((r) => setTimeout(r, 800));
      }
      const launchBridge = async () => {
        const app = await _electron.launch({ executablePath: ELECTRON, args: [BRIDGE, '--no-sandbox'], env });
        const w = await app.firstWindow();
        w.on('pageerror', (e) => problems.push(`[Cầu nối] lỗi trang: ${e.message}`));
        return { app, w };
      };
      const bridgeHas = async (w, text, timeout = 15000) => {
        try {
          await w.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
          return true;
        } catch {
          return false;
        }
      };
      const pdfText = () => {
        const files = fs.existsSync(PRINTED) ? fs.readdirSync(PRINTED).filter((f) => f.endsWith('.pdf')).sort() : [];
        if (!files.length) return '';
        try {
          return execFileSync('pdftotext', ['-layout', path.join(PRINTED, files[files.length - 1]), '-'], { encoding: 'utf8' });
        } catch {
          return '(không đọc được PDF)';
        }
      };

      // Quản lý thêm máy in → mã ghép nối
      for (const p of [A, C]) await toRoot(p);
      await tab(A, 'Thêm');
      await menu(A, 'Máy in phiếu');
      check('Kho chưa có máy in: hiện hướng dẫn', await has(A, 'Chưa có máy in'));
      await tap(A, '.btn', 'Thêm máy in');
      await prompt(A, 'Quầy thu ngân', 'Tiếp');
      const codeEl = A.locator('.pair-code').first();
      await codeEl.waitFor({ timeout: 10000 });
      const code = (await codeEl.textContent()).trim();
      check('Quản lý thêm máy in, nhận mã ghép nối 8 ký tự dạng XXXX-XXXX', /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(code), code);

      // App Cầu nối trên laptop nhập mã
      let { app, w } = await launchBridge();
      await w.waitForSelector('#code', { timeout: 20000 });
      await w.fill('#code', 'ZZZZ-ZZZZ');
      await w.click('#pair-btn');
      check('Cầu nối: mã sai bị từ chối', await bridgeHas(w, 'không đúng hoặc đã hết hạn'));
      await w.fill('#code', code.replace('-', '').toLowerCase());
      await w.click('#pair-btn');
      check('Cầu nối: nhập mã (chữ thường vẫn được) → kết nối, đang nhận lệnh in', await bridgeHas(w, 'Đang nhận lệnh in', 25000));
      check('Cầu nối: hiện đúng tên máy in và kho', (await bridgeHas(w, 'Quầy thu ngân')) && (await bridgeHas(w, 'Kho 910')));
      check('Cầu nối: căn lề mặc định dịch trái 2,5 mm (hai lề đều trên TM-T82)', ((await w.locator('.calib .shift').first().textContent().catch(() => '')) || '').trim() === '-2.5 mm');
      const fpBridge = ((await w.locator('#fp').first().textContent().catch(() => '')) || '').trim();
      check('iPhone quản lý báo đã kết nối', await has(A, 'Đã kết nối Quầy thu ngân', 15000));
      const fpPhone = ((await A.locator('.pair-fp b').first().textContent().catch(() => '')) || '').trim();
      check('Mã khoá trên iPhone trùng mã khoá trên laptop', !!fpBridge && fpBridge === fpPhone, `${fpPhone} / ${fpBridge}`);
      await tap(A, '.pair-sheet .btn', 'Xong');
      const pairLeft = await fsQuery('printerPairings', 'storeCode', '910');
      check('Mã ghép nối đã dùng bị xoá ngay', pairLeft.length === 0);
      check('Danh sách máy in: Sẵn sàng', await has(A, 'Sẵn sàng', 10000));

      // Nhân viên in phiếu
      await tab(C, 'Hôm nay');
      await noBanner(C);
      await vis(C, '.quick button', 'In phiếu').first().click();
      await C.waitForTimeout(900);
      check('Nhân viên mở In phiếu: máy in của kho sẵn sàng', await has(C, 'Sẵn sàng', 10000));
      const EMAIL = 'khach.hang.e2e';
      const PASS = 'Mk@E2e#2024';
      // Màn In phiếu mở sẵn thẻ Trả góp: chọn thẻ Tài khoản
      await tap(C, '.segmented button', 'Tài khoản');
      await C.locator('#slip-email').fill(EMAIL);
      await C.locator('#slip-pass').fill(PASS);
      await C.locator('#slip-fb').fill('0912 345 678');
      check('Nhập SĐT Facebook tự điền ô Zalo', (await C.locator('#slip-zalo').inputValue()) === '0912345678');
      await vis(C, '.cell', 'Quầy thu ngân').first().click();
      await C.waitForTimeout(500);
      check('Chọn được máy in của laptop trên điện thoại', (await C.locator('.action-btn', { hasText: 'PDF (kiểm thử)' }).count()) > 0);
      await action(C, 'PDF (kiểm thử)');
      check('Xem trước phiếu hiện đúng Gmail', (await C.locator('.slip-host').evaluate((el) => el.shadowRoot?.textContent || '')).includes(`${EMAIL}@gmail.com`));
      await vis(C, '.bottom-bar .btn', 'In phiếu').first().click();
      check('Nhân viên bấm In: iPhone báo Đã in phiếu', await has(C, 'Đã in phiếu', 20000));
      const txt = pdfText();
      check('Laptop in ra phiếu đúng Gmail, mật khẩu, số Zalo', txt.includes(`${EMAIL}@gmail.com`) && txt.includes(PASS) && txt.includes('0912345678'), txt ? '' : 'không có bản in');
      check('Phiếu có dòng "không lưu trữ thông tin tài khoản"', txt.replace(/\s+/g, ' ').includes('không lưu trữ thông tin tài khoản'));
      check('In đúng như xem trước: có tiêu đề, Gmail cùng dòng với nhãn', txt.includes('PHIẾU THÔNG TIN TÀI KHOẢN') && new RegExp(`Tài khoản:\\s+${EMAIL}@gmail.com`).test(txt));
      const pdfs = fs.readdirSync(PRINTED).filter((f) => f.endsWith('.pdf')).sort();
      const pinfo = execFileSync('pdfinfo', [path.join(PRINTED, pdfs[pdfs.length - 1])], { encoding: 'utf8' });
      check('Trang in dài 297 mm (khớp khổ cuộn, phiếu nằm sát mép trên)', /Page size:\s+22[67]\.\d+ x 84[12]\.\d+ pts/.test(pinfo), (pinfo.match(/Page size:.*/) || [''])[0]);
      check('Phiếu nằm sát mép trên (tiêu đề ở dòng đầu)', txt.split('\n').findIndex((l) => l.includes('PHIẾU THÔNG TIN TÀI KHOẢN')) <= 1);
      await C.waitForTimeout(1500);
      check('In xong: ô nhập tự xoá', (await C.locator('#slip-email').inputValue()) === '' && (await C.locator('#slip-pass').inputValue()) === '');
      const jobsAfter = await fsQuery('printJobs', 'storeCode', '910');
      check('In xong: lệnh in đã bị xoá khỏi máy chủ', jobsAfter.length === 0, `${jobsAfter.length} lệnh còn lại`);
      check('Cầu nối ghi nhật ký người in (không có nội dung phiếu)', (await bridgeHas(w, 'Hoa')) && !(await w.content()).includes(PASS));

      // Laptop tắt: lệnh chờ, nội dung trên máy chủ đã mã hoá, huỷ được
      await app.close();
      await C.locator('#slip-email').fill('may.tat');
      await C.locator('#slip-pass').fill('BiMat#123');
      await vis(C, '.bottom-bar .btn', 'In phiếu').first().click();
      await C.waitForTimeout(2500);
      const queued = await fsQuery('printJobs', 'storeCode', '910');
      const raw = JSON.stringify(queued);
      check('Lệnh in trên máy chủ chỉ có bản mã hoá (không có Gmail, mật khẩu)', queued.length === 1 && raw.includes('"ct"') && !raw.includes('BiMat#123') && !raw.includes('may.tat'));
      check('Laptop không nhận lệnh: báo kiểm tra laptop', await has(C, 'Laptop chưa nhận lệnh', 30000));
      await tap(C, '.print-progress .btn', 'Huỷ lệnh in');
      await C.waitForTimeout(1500);
      check('Huỷ lệnh in: lệnh bị xoá', (await fsQuery('printJobs', 'storeCode', '910')).length === 0);
      await C.locator('.bottom-bar .btn', { hasText: 'Xoá' }).filter({ visible: true }).click();

      // Mở lại app Cầu nối: vẫn giữ kết nối
      ({ app, w } = await launchBridge());
      check('Mở lại app Cầu nối: tự kết nối lại, không phải nhập mã', await bridgeHas(w, 'Đang nhận lệnh in', 25000));

      // In phiếu kiểm quỹ và báo cáo khai thác trên cùng máy in
      await toRoot(C);
      await tab(C, 'Hôm nay');
      await noBanner(C);
      await vis(C, '.quick button', 'Kiểm quỹ').first().click();
      await C.waitForTimeout(900);
      await cf('Số tờ 500.000', '4');
      await padKey(C, 'next');
      await padKey(C, '1');
      await padKey(C, 'done');
      await tap(C, '.cash-actions .btn[aria-label="In phiếu"]');
      await C.waitForTimeout(900);
      const cashPreview = await C.locator('.slip-host').last().evaluate((el) => el.shadowRoot?.textContent || '');
      check('In kiểm quỹ: xem trước phiếu có tiêu đề và người kiểm', cashPreview.includes('PHIẾU KIỂM QUỸ') && cashPreview.includes('Nguyễn Thị Hoa'));
      await sheetDone(C, 'In');
      check('In kiểm quỹ: iPhone báo đã in', await has(C, 'Đã in', 20000));
      const cashTxt = pdfText().replace(/[ \t]+/g, ' ');
      check(
        'Phiếu kiểm quỹ in ra: tiêu đề, kho, người kiểm, thời gian, mệnh giá, tổng, bằng chữ, chỗ ký',
        ['PHIẾU KIỂM QUỸ', 'Mã kho', 'Người kiểm', 'Nguyễn Thị Hoa', 'Thời gian', '500.000', 'TỔNG CỘNG', 'Bằng chữ', 'Người nhận'].every((x) => cashTxt.includes(x)),
        cashTxt.split('\n').slice(0, 4).join(' | '),
      );
      await C.waitForTimeout(1500);
      await back(C);
      await noBanner(C);
      await tab(C, 'Báo cáo');
      await C.waitForTimeout(900);
      await salesType(C, 'rev', '7000000');
      await salesDone(C);
      await tap(C, '.glass-btn[aria-label="In báo cáo"]');
      await C.waitForTimeout(900);
      const salesPreview = await C.locator('.slip-host').last().evaluate((el) => el.shadowRoot?.textContent || '');
      check('In khai thác: xem trước báo cáo', salesPreview.includes('BÁO CÁO KHAI THÁC') && salesPreview.includes('Nguyễn Thị Hoa'));
      await sheetDone(C, 'In');
      check('In khai thác: iPhone báo đã in', await has(C, 'Đã in', 20000));
      const salesTxt = pdfText().replace(/[ \t]+/g, ' ');
      check('Báo cáo khai thác in ra: tiêu đề, nhân viên, thời gian, doanh thu', ['BÁO CÁO KHAI THÁC', 'Nguyễn Thị Hoa', 'Thời gian', 'DOANH THU'].every((x) => salesTxt.includes(x)), salesTxt.split('\n').slice(0, 4).join(' | '));
      check('Cầu nối ghi nhật ký loại phiếu đã in', (await bridgeHas(w, 'Kiểm quỹ', 5000)) && (await bridgeHas(w, 'Khai thác', 5000)));
      await C.waitForTimeout(1500);
      await salesField(C, 'rev').click();
      await C.keyboard.press('Delete');
      await salesDone(C);
      await toRoot(C);

      // Quản lý ngắt kết nối → laptop mất quyền ngay
      await A.locator('.cell', { hasText: 'Quầy thu ngân' }).filter({ visible: true }).first().click();
      await A.waitForTimeout(500);
      await action(A, 'Ngắt kết nối laptop');
      await alertBtn(A, 'Ngắt kết nối');
      check('Quản lý ngắt kết nối: laptop về màn ghép nối', await bridgeHas(w, 'Quản lý đã ngắt kết nối', 20000));
      check('Máy in hiện Chưa nối', await has(A, 'Chưa nối', 8000));
      await app.close();
      if (xvfb) xvfb.kill();
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    }
  }

  sec('9d. Thống kê nhân viên: bảng theo ngày, tuần, tháng, xuất ảnh');
  {
    await toRoot(A);
    await tab(A, 'Tổng quan');
    await tap(A, '.quick button', 'Thống kê NV');
    // Mỗi tính năng một bảng riêng: mở từ danh sách, xong quay lại danh sách
    const feature = async (label) => {
      if (!(await vis(A, '.quick button', 'Quét QR').filter({ hasNotText: 'Tạo' }).count())) await back(A);
      await vis(A, '.quick button').filter({ hasText: new RegExp(`^${label}$`) }).click();
      await A.waitForTimeout(700);
    };
    const kind = (label) => vis(A, '.segmented button').filter({ hasText: new RegExp(`^${label}$`) }).first().click().then(() => A.waitForTimeout(500));
    // Một dòng của bảng: { tên cột: giá trị }
    const row = async (name) =>
      A.evaluate((n) => {
        const box = [...document.querySelectorAll('.ps')].filter((x) => x.offsetParent && !x.closest('.screen[aria-hidden="true"]')).pop();
        const heads = [...(box?.querySelectorAll('.ps-head th') || [])].map((x) => x.innerText.replace(/\s+/g, ' ').trim());
        const tr = [...(box?.querySelectorAll('.ps-body tr') || [])].find((x) => x.innerText.trim().startsWith(n));
        return tr ? Object.fromEntries([...tr.children].map((c, i) => [heads[i], c.innerText.trim()])) : null;
      }, name);
    const items = (await vis(A, '.quick button').allInnerTexts()).map((x) => x.trim());
    check('Thống kê nhân viên: mỗi tính năng một mục riêng, không có bảng gộp chung', items.length === 16 && ['Công việc', '8NTTT', 'Kiểm quỹ', 'In phiếu', 'Kiểm hàng', 'Quét QR', 'Nghỉ phép'].every((x) => items.includes(x)) && !items.includes('Tổng hợp'), items.join(', '));

    await feature('Công việc');
    check('Bảng Công việc: chỉ có số liệu công việc, mặc định tuần này, đủ người trong kho', (await has(A, 'Thống kê Công việc')) && (await vis(A, '.ps-chips').count()) === 0 && (await has(A, 'Tuần này')) && !!(await row('Nguyễn Thị Hoa')) && !!(await row('Cả siêu thị')));
    await kind('Tháng');
    const t1 = await row('Nguyễn Thị Hoa');
    const sum = ['Xong đúng hạn', 'Xong trễ', 'Quá hạn chưa xong', 'Đang làm'].reduce((n, k) => n + Number(t1?.[k]), 0);
    check('Công việc theo tháng: tổng số việc bằng tổng các cột', Number(t1?.['Việc']) > 0 && sum === Number(t1?.['Việc']), JSON.stringify(t1));

    check('Công việc: có tỉ lệ không làm', /^(\d+%|–)$/.test(t1?.['% không làm'] || ''), t1?.['% không làm']);
    await vis(A, '.ps .btn', 'Gửi chữ').click();
    await A.waitForTimeout(500);
    const said = await A.evaluate(() => navigator.clipboard.readText().catch(() => ''));
    check('Gửi chữ: báo cáo có tên bảng, tổng và từng người', said.startsWith('THỐNG KÊ CÔNG VIỆC') && said.includes('TỔNG:') && said.includes('Nguyễn Thị Hoa:'), said.slice(0, 200));
    await vis(A, '.ps-body button', 'Nguyễn Thị Hoa').first().click();
    await A.waitForTimeout(700);
    const listed = Number((await vis(A, '.section-head', 'Từng lượt').first().innerText().catch(() => '')).match(/\((\d+)\)/)?.[1]);
    check('Chạm tên: có danh sách từng lượt, đủ số việc của bảng', listed === Number(t1?.['Việc']), `${listed} / ${t1?.['Việc']}`);
    await back(A);
    await kind('Chọn ngày');
    check('Chọn ngày: có ô từ ngày, đến ngày', (await vis(A, '.st-range input').count()) === 2 && !!(await row('Nguyễn Thị Hoa')));

    await feature('In phiếu');
    await kind('Tháng');
    const uid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const days = await fsQuery('usageDaily', 'uid', uid);
    const stored = days.reduce((n, x) => n + Object.entries(x.fields).filter(([k]) => k.startsWith('print_')).reduce((m, [, v]) => m + Number(v.integerValue || 0), 0), 0);
    const u1 = await row('Nguyễn Thị Hoa');
    check('In phiếu: mỗi phiếu in xong được đếm cho đúng nhân viên', stored >= 3 && Number(u1?.['Phiếu đã in']) === stored && u1?.['Phiếu khai thác'] === '1', `${stored} / ${JSON.stringify(u1)}`);
    const kept = days.flatMap((x) => Object.keys(x.fields)).filter((k) => !/^(id|storeCode|uid|date|print_\w+|check_\w+|qr_\w+)$/.test(k));
    check('In phiếu: chỉ lưu con số, không lưu nội dung phiếu', kept.length === 0, kept.join(', '));

    await feature('8NTTT');
    await kind('Tháng');
    await vis(A, '.ps-body button', 'Nguyễn Thị Hoa').first().click();
    await A.waitForTimeout(700);
    check('Chạm tên: xem từng ngày của người đó', (await vis(A, '.ps-head', 'Ngày').count()) === 1 && !!(await row('Cả kỳ')));
    const [one] = await Promise.all([A.waitForEvent('download', { timeout: 15000 }), vis(A, '.glass-btn[aria-label="Xuất ảnh bảng thống kê"]').click()]);
    check('Xuất ảnh bảng của một người', /^thong-ke-8nttt-\d{4}-\d{2}-nguyen-thi-hoa\.png$/i.test(one.suggestedFilename()), one.suggestedFilename());
    await A.waitForTimeout(500);
    await back(A);
    await kind('Ngày');
    check('Chọn theo ngày', await has(A, 'Hôm nay ·'));
    await A.waitForTimeout(300);
    const [png] = await Promise.all([A.waitForEvent('download', { timeout: 15000 }), vis(A, '.glass-btn[aria-label="Xuất ảnh bảng thống kê"]').click()]);
    const head = require('fs').readFileSync(await png.path()).subarray(0, 24);
    check('Xuất ảnh bảng của cả kho: ảnh PNG đủ rộng', /^thong-ke-8nttt-\d{4}-\d{2}-\d{2}\.png$/.test(png.suggestedFilename()) && head.toString('latin1', 1, 4) === 'PNG' && head.readUInt32BE(16) > 1000, png.suggestedFilename());
    await toRoot(A);
    await toRoot(C);
    await tab(C, 'Hôm nay');
    check('Nhân viên không có mục Thống kê nhân viên', (await vis(C, '.quick button', 'Thống kê NV').count()) === 0);
  }

  sec('10. Lỗi treo khi lưu trên iPhone (iOS 26)');
  // Đăng nhập (firebaseLocalStorageDb) và dữ liệu (firestore/...) không được ghi IndexedDB.
  // Bộ đếm thống kê của Firebase (firebase-heartbeat-database) có ghi nhưng không ai chờ nó; bị treo vẫn chạy bình thường.
  for (const [k, u] of Object.entries(users)) {
    const w = await u.page.evaluate(() => window.__nvIdbWrites || []).catch(() => ['?']);
    const bad = w.filter((x) => !x.startsWith('firebase-heartbeat-database'));
    check(`${k}: đăng nhập và lưu dữ liệu không cần ghi IndexedDB`, bad.length === 0, bad.slice(0, 3).join(', '));
  }

  sec('11. Mở app');
  for (const [k, page, home] of [
    ['Nhân viên', C, 'Hôm nay'],
    ['Quản lý', A, 'Tổng quan'],
  ]) {
    const t0 = Date.now();
    await page.reload();
    await page.locator('nav.tabbar button', { hasText: home }).waitFor({ timeout: 10000 });
    const ms = Date.now() - t0;
    const login = await page.getByText('Đăng nhập với Google').isVisible().catch(() => false);
    check(`${k} mở lại app vào thẳng giao diện, không qua màn đăng nhập (${ms} ms)`, ms < 3000 && !login);
    await page.locator('.launch').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    check(`${k}: màn khởi động tự biến mất`, (await page.locator('.launch').count()) === 0);
  }
  check('Dữ liệu tải xong sau khi mở lại', (await has(C, '8NTTT', 10000)) && (await has(A, 'Chờ bạn xử lý', 10000)));

  sec('12. Mạng chập chờn khi lưu');
  // Mất mạng lúc bấm Lưu: app báo "Mạng chậm" sau vài giây, không quay mãi; có mạng lại bấm Lưu lần nữa thì không tạo phiếu trùng
  await C.waitForTimeout(1500);
  await tab(C, 'Hôm nay');
  await C.locator('.quick button', { hasText: 'Kiểm quỹ' }).click();
  await C.waitForTimeout(900);
  await cf('Số tờ 500.000', '7');
  await padKey(C, 'done');
  await C.context().setOffline(true);
  const tSave = Date.now();
  await C.locator('.cash-actions .btn', { hasText: 'Lưu kiểm quỹ' }).click();
  check('Mất mạng khi lưu: báo "Mạng chậm, đang kết nối lại" sau vài giây', await has(C, 'Mạng chậm, đang kết nối lại', 8000));
  const gaveUp = await has(C, 'Chưa lưu được', 25000);
  const waitMs = Date.now() - tSave;
  check(`Không quay mãi: sau ${Math.round(waitMs / 1000)} giây báo chưa lưu được, số liệu vẫn giữ`, gaveUp && waitMs < 25000 && (await has(C, 'không tạo trùng')));
  await alertBtn(C, 'OK');
  await C.context().setOffline(false);
  await C.waitForTimeout(500);
  check('Số liệu vẫn còn sau khi chưa lưu được', (await fieldText('Số tờ 500.000')) === '7');
  await C.locator('.cash-actions .btn', { hasText: 'Lưu kiểm quỹ' }).click();
  check('Có mạng lại, bấm Lưu lần nữa: lưu được', await has(C, 'Đã lưu kiểm quỹ', 20000));
  await C.waitForTimeout(1500);
  // Đếm phiếu Hoa lưu từ lúc bấm Lưu lần đầu (bản nháp có thể còn số của lần in thử trước đó)
  const same = (await fsQuery('cashCounts', 'createdBy', hoaUid)).filter((x) => Number(x.fields.createdAt.integerValue) >= tSave - 30000);
  check(
    'Bấm Lưu 2 lần khi mạng chập chờn: chỉ 1 phiếu trên máy chủ',
    same.length === 1 && same[0].fields.counts.mapValue.fields['500000'].integerValue === '7',
    same.map((x) => x.fields.total.integerValue).join(', ') || '0 phiếu',
  );

  sec('12b. Link điểm danh gửi qua Zalo');
  await C.goto(rcLink);
  check('Bấm link: mở app vào thẳng màn điểm danh', (await has(C, 'Thay POSM tháng 12', 12000)) && (await C.locator('.rc-item, .rc-fold').filter({ visible: true }).count()) > 0);
  check('Link được xoá khỏi địa chỉ sau khi mở (mở lại app không bị nhảy vào điểm danh)', !C.url().includes('open='));

  sec('13. Kênh dữ liệu trực tiếp bị treo khi mở app (wifi cửa hàng chặn)');
  // Chặn kênh nhận dữ liệu liên tục của Firestore, xoá hồ sơ lưu tạm (như máy mới đăng nhập) rồi mở app:
  // app phải tự đọc hồ sơ qua HTTPS và vào được, không đứng mãi ở màn chờ.
  await C.route('**/google.firestore.v1.Firestore/Listen/**', (r) => r.abort());
  await C.evaluate(() => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('nv-session-') || k === 'nv-fs-lp')
      .forEach((k) => localStorage.removeItem(k));
  });
  const tStuck = Date.now();
  await C.reload();
  const gotIn = await C.locator('nav.tabbar button', { hasText: 'Hôm nay' }).waitFor({ timeout: 15000 }).then(() => true, () => false);
  check(`Kênh dữ liệu bị chặn: vẫn vào app nhờ đọc hồ sơ qua HTTPS (${Math.round((Date.now() - tStuck) / 1000)} giây)`, gotIn && Date.now() - tStuck < 12000);
  await C.waitForTimeout(Math.max(0, 13500 - (Date.now() - tStuck)));
  check('Ghi nhớ máy này hay bị treo: lần mở sau dùng kết nối hỏi – đáp', await C.evaluate(() => !!localStorage.getItem('nv-fs-lp')));
  await C.unroute('**/google.firestore.v1.Firestore/Listen/**');
  // Lần mở sau (kết nối hỏi – đáp) vẫn chạy bình thường
  await C.reload();
  check('Mở lại với kết nối hỏi – đáp: dữ liệu tải được', await has(C, '8NTTT', 12000));
  // Màn chờ có nút thoát khi treo quá lâu
  await C.route('**/google.firestore.v1.Firestore/Listen/**', (r) => r.abort());
  await C.route('**/v1/projects/**/documents/users/**', (r) => r.abort());
  await C.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('nv-session-')).forEach((k) => localStorage.removeItem(k)));
  await C.reload();
  const stuckBtns = await C.locator('.launch-actions .btn', { hasText: 'Thử lại' }).waitFor({ timeout: 16000 }).then(() => true, () => false);
  check('Treo quá lâu: màn chờ ghi rõ bước đang chờ, có nút "Thử lại" và "Đăng nhập lại"', stuckBtns && (await C.locator('.launch-actions .btn', { hasText: 'Đăng nhập lại' }).count()) === 1 && (await has(C, 'đang tải hồ sơ')));
  await C.unroute('**/google.firestore.v1.Firestore/Listen/**');
  await C.unroute('**/v1/projects/**/documents/users/**');
  await C.evaluate(() => localStorage.removeItem('nv-fs-lp'));

  sec('14. Tự đổi họ tên, ảnh đại diện');
  await C.reload();
  await C.locator('nav.tabbar button', { hasText: 'Hôm nay' }).waitFor({ timeout: 15000 }).catch(() => {});
  await tap(C, '.avatar-btn[aria-label="Tài khoản"]');
  await sheet(C).locator('.name-edit').click();
  await C.waitForTimeout(400);
  await prompt(C, 'nguyễn thị hoa mai', 'Lưu');
  check('Tự đổi họ tên (tự viết hoa)', await has(C, 'Đã đổi tên'));
  await C.waitForTimeout(800);
  check('Máy chủ lưu họ tên mới', (await fsGet(`users/${hoaUid}`))?.fields?.fullName?.stringValue === 'Nguyễn Thị Hoa Mai');
  await sheet(C).locator('.avatar-edit').click();
  await C.waitForTimeout(400);
  const [chooser] = await Promise.all([C.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null), action(C, 'Chọn ảnh mới')]);
  if (chooser) await chooser.setFiles([{ name: 'me.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(__dirname, '..', '..', 'public/icons/icon-192.png')) }]);
  check('Tự đổi ảnh đại diện', await has(C, 'Đã đổi ảnh đại diện', 15000));
  await C.waitForTimeout(800);
  check('Máy chủ lưu ảnh đại diện mới (thư mục avatars của chính mình)', ((await fsGet(`users/${hoaUid}`))?.fields?.photoURL?.stringValue || '').includes(`avatars%2F${hoaUid}`));

  sec('15. Nhân viên uỷ quyền: được cấp quyền làm mọi việc như quản lý');
  for (let i = 0; i < 5 && (await B.locator('nav.tabbar.hidden').count()); i++) await back(B);
  await tab(B, 'Thêm');
  await B.waitForTimeout(600);
  await menu(B, 'Nhân sự');
  await cell(B, 'Phạm Thu Hà');
  await B.locator('.cell', { hasText: 'Nhân viên uỷ quyền' }).filter({ visible: true }).first().locator('input').click();
  await B.waitForTimeout(1200);
  check('Bật Nhân viên uỷ quyền: các quyền lẻ được gộp (không cần bật riêng)', (await has(B, 'Đang là Nhân viên uỷ quyền')) && (await vis(B, '.cell', 'Chấm báo cáo ảnh').count()) === 0);
  const haUidDep = (await fsQuery('users', 'email', 'pg@test.vn'))[0].name.split('/').pop();
  check('Máy chủ lưu quyền Nhân viên uỷ quyền', (await fsGet(`users/${haUidDep}`))?.fields?.permissions?.mapValue?.fields?.deputy?.booleanValue === true);
  await back(B);
  await back(B);
  await D.reload();
  await D.locator('nav.tabbar button', { hasText: 'Tổng quan' }).waitFor({ timeout: 15000 }).catch(() => {});
  const depTabs = (await D.locator('nav.tabbar button').allInnerTexts()).map((x) => x.split('\n')[0].trim()).join('|');
  check('Nhân viên uỷ quyền dùng app như quản lý: có Tổng quan, Thêm', depTabs.includes('Tổng quan') && depTabs.includes('Thêm'), depTabs);
  await tab(D, 'Thêm');
  check('Nhân viên uỷ quyền thấy Khu vực 8NTTT, Cài đặt siêu thị', (await has(D, 'Khu vực 8NTTT')) && (await has(D, 'Cài đặt siêu thị')));
  await menu(D, 'Cài đặt siêu thị');
  await cell(D, 'Tên siêu thị');
  await prompt(D, 'Siêu thị 911 Bình Thạnh', 'Lưu');
  await D.waitForTimeout(1200);
  check('Nhân viên uỷ quyền sửa được cài đặt siêu thị (máy chủ cho phép)', (await fsGet('stores/911'))?.fields?.name?.stringValue === 'Siêu thị 911 Bình Thạnh');
  // Không ai tự chấm báo cáo 8NTTT của chính mình (kể cả Nhân viên uỷ quyền, quản lý)
  const dayVN = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const put = (p, fields) => fetch(`${FS}/${p}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }) });
  const S = (v) => ({ stringValue: v }), I = (v) => ({ integerValue: String(v) });
  await put('areas/e2e-dep-area', { storeCode: S('911'), name: S('Quầy phụ kiện E2E'), criteria: { arrayValue: { values: [S('Sạch')] } }, ownerUid: S(haUidDep), ownerSince: S(dayVN), order: I(99), active: { booleanValue: true }, createdAt: I(Date.now()), createdDate: S(dayVN) });
  const ph = { mapValue: { fields: { url: S('/icons/icon-192.png'), thumbUrl: S('/icons/icon-192.png'), capturedAt: I(Date.now()) } } };
  await put(`reports/911_${dayVN}_e2e-dep-area`, { storeCode: S('911'), date: S(dayVN), areaId: S('e2e-dep-area'), areaName: S('Quầy phụ kiện E2E'), uid: S(haUidDep), userName: S('Phạm Thu Hà'), photos: { arrayValue: { values: [ph] } }, checks: { arrayValue: { values: [{ booleanValue: true }] } }, submittedAt: I(Date.now()), attempt: I(1), review: { nullValue: null } });
  await homeOf(D);
  await tab(D, 'Tổng quan');
  await D.waitForTimeout(1200);
  check('Tổng quan của người gửi: không nhắc tự chấm báo cáo của mình', await hasNot(D, 'Chấm báo cáo 8NTTT'));
  await vis(D, '.quick button', '8NTTT').first().click();
  await D.waitForTimeout(900);
  check('Báo cáo của mình không tính vào "Chờ chấm"', await has(D, 'Chờ chấm 0'));
  await cell(D, 'Quầy phụ kiện E2E');
  await D.waitForTimeout(600);
  check('Mở báo cáo của mình: ghi rõ không tự chấm, không có nút Đạt / Không đạt', (await has(D, 'Không tự chấm được')) && (await vis(D, '.btn', 'Không đạt').count()) === 0);
  await back(D);
  await homeOf(B);
  await tab(B, 'Tổng quan');
  await B.waitForTimeout(1200);
  check('Quản lý khác thấy báo cáo của Nhân viên uỷ quyền cần chấm', await has(B, 'Chấm báo cáo 8NTTT'));

  sec('16. Chưa bật thông báo: mỗi lần mở app đều yêu cầu bật');
  {
    const P = await login('Nhân viên 910 (chưa bật thông báo)', 'hoa@test.vn', 'Hoa', 'default');
    const ask = () => P.locator('.push-ask');
    const appears = (ms = 10000) => ask().waitFor({ timeout: ms }).then(() => true, () => false);
    check('Mở app khi chưa bật: hiện yêu cầu bật thông báo', (await appears()) && (await ask().getByText('Bật thông báo nhắc việc').count()) === 1);
    await P.waitForTimeout(800);
    await shot(P, 'push-ask');
    await ask().getByRole('button', { name: 'Để sau' }).click();
    await ask().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    check('Bấm Để sau: đóng yêu cầu', (await ask().count()) === 0);
    // Rời app hơn 1 phút rồi quay lại (iPhone thường mở lại app cũ, không tải lại trang)
    await P.evaluate(() => {
      let vs = 'hidden';
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vs });
      document.dispatchEvent(new Event('visibilitychange'));
      const real = Date.now.bind(Date);
      Date.now = () => real() + 61000;
      vs = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = real;
    });
    check('Rời app hơn 1 phút rồi quay lại: nhắc lại', await appears(5000));
    await ask().getByRole('button', { name: 'Để sau' }).click();
    await ask().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    await P.reload();
    check('Mở lại app: vẫn nhắc bật thông báo', await appears());
    await P.evaluate(() => (window.__nvPermAnswer = 'granted'));
    await ask().getByRole('button', { name: 'Bật thông báo' }).click();
    await ask().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    check('Chọn Cho phép: đóng yêu cầu', (await ask().count()) === 0);
    await P.reload();
    await P.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});
    await P.waitForTimeout(2600);
    check('Đã bật: mở lại app không nhắc nữa', (await ask().count()) === 0);
    await P.context().close();
  }
  {
    const P = await login('Nhân viên 910 (đã chặn thông báo)', 'hoa@test.vn', 'Hoa', 'denied');
    const ask = () => P.locator('.push-ask');
    await ask().waitFor({ timeout: 10000 }).catch(() => {});
    check('Thông báo bị chặn: chỉ từng bước bật lại trong Cài đặt iPhone', (await ask().getByText('Thông báo đang bị tắt').count()) === 1 && (await ask().getByText('Chọn Thông báo › Nhắc việc').count()) === 1);
    await P.waitForTimeout(800);
    await shot(P, 'push-denied');
    await ask().getByRole('button', { name: 'Tôi đã bật' }).click();
    check('Chưa bật mà bấm Tôi đã bật: báo vẫn đang tắt, giữ hướng dẫn', (await has(P, 'Thông báo vẫn đang tắt')) && (await ask().count()) === 1);
    // Vào Cài đặt bật xong, quay lại app
    await P.evaluate(() => {
      window.__nvSetPerm('granted');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await ask().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    check('Bật trong Cài đặt rồi quay lại app: tự nhận ra, đóng hướng dẫn', (await ask().count()) === 0);
    await P.context().close();
  }

  sec('17. Tự lên bản mới khi quay lại app (iPhone không tắt hẳn app)');
  {
    const U = await login('Nhân viên 910 (tự lên bản mới)', 'hoa@test.vn', 'Hoa');
    await U.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});
    await U.waitForTimeout(1500);
    let asked = 0;
    // Máy chủ trả về trang có tệp mã khác: giả lập đã có bản mới
    await U.route(/\/\?v=\d+$/, async (route) => {
      asked++;
      const res = await route.fetch();
      const html = (await res.text()).replace(/\/assets\/index-[^"]+\.js/, '/assets/index-BANMOI.js');
      await route.fulfill({ response: res, body: html });
    });
    const resume = (ms) =>
      U.evaluate((away) => {
        let vs = 'hidden';
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vs });
        document.dispatchEvent(new Event('visibilitychange'));
        const real = Date.now.bind(Date);
        Date.now = () => real() + away;
        vs = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        Date.now = real;
      }, ms);
    await U.evaluate(() => (window.__nvOld = 1));
    await resume(5000);
    await U.waitForTimeout(1200);
    check('Quay lại ngay (dưới 1 phút): không hỏi bản mới', asked === 0 && (await U.evaluate(() => window.__nvOld === 1)));
    await U.evaluate(() => {
      const d = document.createElement('div');
      d.className = 'sheet-backdrop e2e-fake';
      document.body.appendChild(d);
    });
    await resume(61000);
    await U.waitForTimeout(1500);
    check('Có bản mới nhưng đang mở bảng (đang làm dở): chưa tải lại', asked === 1 && (await U.evaluate(() => window.__nvOld === 1)));
    await U.evaluate(() => document.querySelector('.e2e-fake').remove());
    const loaded = U.waitForEvent('load', { timeout: 10000 }).then(
      () => true,
      () => false,
    );
    await resume(3000);
    check('Đóng bảng rồi quay lại app: tự tải lại lên bản mới', await loaded);

    // App để mở suốt, không rời đi lần nào: giữ lại nhịp kiểm tra 1 phút để gọi tay, đẩy đồng hồ tới
    await U.addInitScript(() => {
      window.__ticks = [];
      const real = window.setInterval.bind(window);
      window.setInterval = (fn, ms, ...a) => (ms === 60000 && window.__ticks.push(fn), real(fn, ms, ...a));
    });
    await U.reload();
    await U.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});
    await U.waitForTimeout(1500);
    const tick = (ahead, touch) =>
      U.evaluate(
        ([ms, tap]) => {
          const real = Date.now.bind(Date);
          Date.now = () => real() + ms;
          if (tap) document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          for (const fn of window.__ticks) fn();
          Date.now = real;
        },
        [ahead, touch],
      );
    asked = 0;
    await U.evaluate(() => (window.__nvOld = 1));
    await tick(5 * 60000, false);
    await U.waitForTimeout(800);
    check('App mở suốt, chưa đủ 10 phút: không hỏi bản mới', asked === 0);
    // Vừa chạm vào máy (ở giờ đã đẩy tới) thì chưa tải lại
    await tick(11 * 60000, true);
    await U.waitForTimeout(1200);
    check('App mở suốt, có bản mới nhưng đang dùng máy: chưa tải lại', asked === 1 && (await U.evaluate(() => window.__nvOld === 1)));
    const again = U.waitForEvent('load', { timeout: 10000 }).then(
      () => true,
      () => false,
    );
    await tick(13 * 60000, false);
    check('Không ai chạm vào máy 1 phút: tự tải lại lên bản mới', await again);
    await U.context().close();
  }

  sec('18. Kiểm kê: sửa đợt kiểm kê đang mở');
  {
    const adminUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
    const hoaUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const t0 = Date.now();
    // Đợt bắt đầu muộn (21:37) để kiểm tra hạn hoàn tất luôn sau giờ bắt đầu, không phụ thuộc giờ chạy kiểm thử
    const kkAt = (d, hm) => Date.parse(`${d}T${hm}:00+07:00`);
    const kkDay = vnD(t0);
    const kkNext = vnD(kkAt(kkDay, '12:00') + 86400000);
    await fsPut('inventorySessions/e2e-kk1', {
      id: 'e2e-kk1',
      storeCode: '910',
      title: 'Kiểm kê thử 07/12',
      note: '',
      startAt: kkAt(kkDay, '21:37'),
      dueAt: null,
      templateId: null,
      areas: [
        { id: 'ia-dt', name: 'Điện thoại', ownerUids: [hoaUid] },
        { id: 'ia-lt', name: 'Laptop', ownerUids: [] },
      ],
      status: 'open',
      createdBy: adminUid,
      createdByName: 'Admin',
      createdAt: t0,
      updatedAt: t0,
    });
    await fsPut('inventoryReports/e2e-kk1_ia-dt', {
      id: 'e2e-kk1_ia-dt',
      storeCode: '910',
      sessionId: 'e2e-kk1',
      areaId: 'ia-dt',
      areaName: 'Điện thoại',
      uid: hoaUid,
      userName: 'Nguyễn Thị Hoa',
      photos: [],
      issuePhotos: [],
      surplus: 0,
      shortage: 0,
      note: '',
      attempt: 1,
      submittedAt: t0,
      updatedAt: t0,
    });
    const M = await login('Quản lý 910 (kiểm kê)', 'admin.son@test.vn', 'MT2 - AM - SƠN');
    await M.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});
    await vis(M, '.quick button', 'Kiểm kê').first().click();
    await M.waitForTimeout(800);
    const pencil = vis(M, '.glass-btn[aria-label="Sửa Kiểm kê thử 07/12"]');
    check('Đợt đang mở có nút sửa ngay trên danh sách', (await pencil.count()) === 1);
    await pencil.first().click();
    await M.waitForTimeout(600);
    const titleInput = M.locator('.sheet .field', { hasText: 'Tên đợt' }).locator('input');
    check('Mở bảng "Sửa đợt kiểm kê" điền sẵn thông tin cũ', (await has(M, 'Sửa đợt kiểm kê')) && (await titleInput.inputValue()) === 'Kiểm kê thử 07/12');
    await titleInput.fill('Kiểm kê thử (đã sửa)');
    await M.locator('.sheet .cell', { hasText: 'Laptop' }).locator('button').first().click();
    const kkField = (label) => M.locator('.sheet .field', { hasText: label }).locator('input');
    const kkSave = M.locator('.sheet-head .glass-btn.prominent', { hasText: 'Lưu' });
    const kkHint = M.locator('.sheet .field-hint', { hasText: 'Hạn hoàn tất phải sau giờ bắt đầu' });
    const kkDueNow = async () => ({ date: await kkField('Ngày hạn').inputValue(), time: await kkField('Giờ hạn').inputValue() });
    await M.locator('.sheet .cell', { hasText: 'Đặt hạn hoàn tất' }).first().click();
    await M.waitForTimeout(300);
    const due1 = await kkDueNow();
    check('Đợt bắt đầu 21:37, bật "Đặt hạn hoàn tất": hạn mặc định 21:00 hôm sau (không trước giờ bắt đầu)', due1.date === kkNext && due1.time === '21:00', JSON.stringify(due1));
    await kkField('Ngày hạn').fill(kkDay);
    await kkField('Giờ hạn').fill('20:00');
    await M.waitForTimeout(300);
    check('Chọn hạn 20:00 cùng ngày (trước giờ bắt đầu): báo "Hạn hoàn tất phải sau giờ bắt đầu", nút Lưu bị khoá', (await kkHint.count()) === 1 && (await kkSave.isDisabled()));
    await shot(M, 'inventory-due-before-start');
    await kkField('Giờ bắt đầu').fill('22:00');
    await M.waitForTimeout(300);
    const due2 = await kkDueNow();
    check('Đổi giờ bắt đầu sang 22:00: hạn tự dời sang 21:00 hôm sau, hết báo lỗi, Lưu bấm được', due2.date === kkNext && due2.time === '21:00' && (await kkHint.count()) === 0 && !(await kkSave.isDisabled()), JSON.stringify(due2));
    await kkSave.click();
    check('Lưu thay đổi đợt kiểm kê', await has(M, 'Đã lưu thay đổi đợt kiểm kê', 8000));
    const doc = (await fsGet('inventorySessions/e2e-kk1')).fields;
    const areas = doc.areas.arrayValue.values.map((v) => v.mapValue.fields.id.stringValue);
    check(
      'Máy chủ lưu tên mới, bỏ nhóm Laptop, đặt hạn; nhóm còn lại giữ nguyên mã',
      doc.title.stringValue === 'Kiểm kê thử (đã sửa)' && areas.join(',') === 'ia-dt' && !!doc.dueAt.integerValue && doc.status.stringValue === 'open',
      JSON.stringify({ title: doc.title.stringValue, areas, due: doc.dueAt }),
    );
    check(
      'Máy chủ: bắt đầu 22:00, hạn 21:00 hôm sau (hạn sau giờ bắt đầu)',
      Number(doc.startAt.integerValue) === kkAt(kkDay, '22:00') && Number(doc.dueAt.integerValue) === kkAt(kkNext, '21:00'),
      JSON.stringify({ start: doc.startAt, due: doc.dueAt }),
    );
    check('Báo cáo đã gửi của nhóm hàng còn lại vẫn được giữ', !!(await fsGet('inventoryReports/e2e-kk1_ia-dt')));
    await vis(M, '.cell', 'Kiểm kê thử (đã sửa)').locator('button').first().click();
    await M.waitForTimeout(800);
    check('Trong đợt kiểm kê có nút Sửa ở trên cùng; báo cáo cũ vẫn hiện', (await vis(M, '.glass-btn[aria-label="Sửa đợt kiểm kê"]').count()) === 1 && (await vis(M, '.cell', 'Điện thoại').count()) === 1 && (await vis(M, '.cell', 'Laptop').count()) === 0);
    await M.context().close();
  }

  sec('18b. Hẹn giờ gửi: chưa tới giờ thì người nhận chưa thấy, thẻ ghi giờ gửi và còn bao lâu');
  {
    const adminUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
    const hoaUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const vnD = (ms) => new Date(Number(ms) + 7 * 3600000).toISOString().slice(0, 10);
    const tmr = vnD(Date.now() + 86400000);
    const hoaNote = async (text) => (await fsQuery('notifications', 'uid', hoaUid)).some((n) => `${n.fields.title?.stringValue || ''} ${n.fields.body?.stringValue || ''}`.includes(text));
    const M = await login('Quản lý 910 (hẹn giờ)', 'admin.son@test.vn', 'MT2 - AM - SƠN');
    const H = await login('Nhân viên 910 (hẹn giờ)', 'hoa@test.vn', 'Hoa');
    await M.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});
    await H.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});

    // --- Điểm danh: hạn 18:00 ngày mai, hẹn gửi 15:00 ngày mai ---
    await M.locator('.quick button', { hasText: 'Điểm danh' }).click();
    await M.waitForTimeout(800);
    await tap(M, '.glass-btn[aria-label="Tạo điểm danh"]');
    const rs = sheet(M);
    // Tiêu đề nhanh: chạm là có tiêu đề kèm ngày và hạn 15:00 (đã qua 15:00 thì sang ngày mai); lặp lại thì không kèm ngày
    const rsVal = (sel) => rs.locator(sel).first().inputValue();
    const qtChip = (name) => rs.locator('.quick-titles .chip', { hasText: name });
    const qtChips = (await rs.locator('.quick-titles .chip').allInnerTexts()).join('|');
    check('Điểm danh mới: có 4 tiêu đề nhanh', qtChips === 'PHÁT TỜ RƠI|TRUYỀN THÔNG ROADSHOW|TEST KTSP|TEST CTKM', qtChips);
    await qtChip('PHÁT TỜ RƠI').click();
    await M.waitForTimeout(200);
    const qtDay = new Date(Date.now() + 7 * 3600000).getUTCHours() < 15 ? vnD(Date.now()) : tmr;
    const qtTitle = `PHÁT TỜ RƠI ${qtDay.split('-').reverse().join('/')}`;
    const qtGot = [await rsVal('input[placeholder^="Tiêu đề"]'), await rsVal('.field input[type="date"]'), await rsVal('.field input[type="time"]')];
    check('Chạm tiêu đề nhanh: điền tiêu đề kèm ngày và hạn 15:00', qtGot.join('|') === `${qtTitle}|${qtDay}|15:00`, qtGot.join('|'));
    await rs.locator('input[aria-label="Lặp lại"]').click();
    await M.waitForTimeout(200);
    const qtRepeat = await rsVal('input[placeholder^="Tiêu đề"]');
    await rs.locator('input[aria-label="Lặp lại"]').click();
    await M.waitForTimeout(200);
    check('Bật lặp lại: tiêu đề nhanh bỏ ngày; tắt thì có lại ngày', qtRepeat === 'PHÁT TỜ RƠI' && (await rsVal('input[placeholder^="Tiêu đề"]')) === qtTitle, qtRepeat);
    await rs.locator('input[placeholder^="Tiêu đề"]').fill('Điểm danh hẹn giờ');
    await rs.locator('input[placeholder="Việc 1"]').fill('Đọc thông báo mới');
    await rs.locator('.field input[type="date"]').fill(tmr);
    await rs.locator('.field input[type="time"]').fill('18:00');
    check('Điểm danh mới: mặc định gửi ngay (hẹn giờ tắt)', (await rs.locator('.send-date').count()) === 0 && (await rs.locator('.sheet-head .glass-btn', { hasText: 'Tạo' }).count()) === 1);
    await rs.locator('input[aria-label="Hẹn giờ gửi"]').click();
    await M.waitForTimeout(300);
    check('Bật hẹn giờ: hiện ngày, giờ gửi; nút đổi thành "Hẹn gửi"', (await rs.locator('.send-date').count()) === 1 && (await rs.locator('.sheet-head .glass-btn', { hasText: 'Hẹn gửi' }).count()) === 1);
    await rs.locator('.send-date').fill(tmr);
    await rs.locator('.send-time').fill('19:00');
    await M.waitForTimeout(300);
    check('Giờ gửi sau hạn chót: báo lỗi, khoá nút', (await rs.locator('.send-problem', { hasText: 'Giờ gửi phải trước hạn chót' }).count()) === 1 && (await rs.locator('.sheet-head .glass-btn', { hasText: 'Hẹn gửi' }).isDisabled()));
    await rs.locator('.send-time').fill('15:00');
    await M.waitForTimeout(300);
    check('Ghi rõ người điểm danh chưa thấy cho đến 15:00 ngày mai, còn bao lâu', /Người điểm danh chưa thấy điểm danh này cho đến 15:00 ngày mai \(còn \d+ (ngày|giờ)/.test(await rs.locator('.send-hint').innerText().catch(() => '')));
    await shot(M, 'rollcall-send-time');
    await sheetDone(M, 'Hẹn gửi');
    check('Tạo điểm danh hẹn giờ: báo "Đã hẹn gửi lúc 15:00 ngày mai"', await has(M, 'Đã hẹn gửi lúc 15:00 ngày mai'));
    await M.waitForTimeout(800);
    const rcSch = (await fsQuery('rollcalls', 'title', 'Điểm danh hẹn giờ'))[0];
    const rcSchId = rcSch.name.split('/').pop();
    check('Máy chủ lưu giờ gửi 15:00 ngày mai', new Date(Number(rcSch.fields.showAt?.integerValue) + 7 * 3600000).toISOString().slice(0, 16) === `${tmr}T15:00`);
    check('Thẻ điểm danh ghi giờ gửi và còn bao lâu', /Gửi 15:00 ngày mai · còn \d+ (ngày|giờ)/.test(await vis(M, '.cell', 'Điểm danh hẹn giờ').first().locator('.send-badge').innerText().catch(() => '')));
    await shot(M, 'rollcall-list-badge');
    await H.waitForTimeout(800);
    check('Người điểm danh chưa thấy, chưa được báo', (await hasNot(H, 'Điểm danh hẹn giờ')) && !(await hoaNote('Điểm danh hẹn giờ')));
    // Mở link điểm danh trước giờ gửi: không lộ nội dung
    await H.goto(`${new URL(H.url()).origin}/?open=rollcall:${rcSchId}`);
    await H.waitForTimeout(2500);
    check('Mở link điểm danh trước giờ gửi: "Chưa đến giờ gửi", không lộ nội dung', (await has(H, 'Chưa đến giờ gửi')) && (await hasNot(H, 'Đọc thông báo mới', 300)));
    await back(H);
    await H.locator('nav.tabbar').waitFor({ timeout: 15000 }).catch(() => {});
    await vis(M, '.cell', 'Điểm danh hẹn giờ').first().click();
    await M.waitForTimeout(900);
    check('Chi tiết điểm danh: khung "Hẹn gửi lúc …", nút Gửi ngay', (await vis(M, '.sched-notice', 'Hẹn gửi lúc 15:00 ngày mai').count()) === 1 && (await vis(M, '.sched-notice .btn', 'Gửi ngay').count()) === 1);
    await shot(M, 'rollcall-sched-notice');
    await vis(M, '.sched-notice .btn', 'Gửi ngay').first().click();
    await M.waitForTimeout(400);
    await alertBtn(M, 'Gửi ngay');
    check('Gửi ngay: báo đã gửi, bỏ khung hẹn giờ', (await has(M, 'Đã gửi điểm danh')) && (await vis(M, '.sched-notice').count()) === 0);
    await M.waitForTimeout(1000);
    check('Gửi ngay: máy chủ bỏ mốc hẹn, người điểm danh thấy và được báo', !(await fsGet(`rollcalls/${rcSchId}`)).fields.showAt?.integerValue && (await has(H, 'Điểm danh hẹn giờ', 10000)) && (await hoaNote('Điểm danh hẹn giờ')));
    await back(M);
    await back(M);

    // --- Tự hiện đúng giờ, không cần tải lại app ---
    const t0 = Date.now();
    await fsPut(`rollcalls/e2e-rc-auto`, {
      id: 'e2e-rc-auto', storeCode: '910', title: 'Điểm danh tự hiện', body: '', media: [], items: [{ id: 'i1', text: 'Xác nhận' }],
      audience: { type: 'all' }, dueAt: t0 + 3 * 3600000, showAt: t0 + 12000, remindBefore: null, createdBy: adminUid, createdByName: 'Admin', createdAt: t0, updatedAt: t0, reminded: {},
    });
    await H.waitForTimeout(3000);
    const hiddenBefore = await hasNot(H, 'Điểm danh tự hiện', 300);
    check('Tới đúng giờ gửi: app người nhận tự hiện (không cần tải lại)', hiddenBefore && (await has(H, 'Điểm danh tự hiện', 20000)), `trước giờ: ${hiddenBefore ? 'ẩn' : 'đã hiện sớm'}`);

    // --- Điểm danh có việc bắt buộc ảnh riêng ---
    await fsPut('rollcalls/e2e-rc-photo', {
      id: 'e2e-rc-photo', storeCode: '910', title: 'Điểm danh cần ảnh', body: '', media: [], items: [{ id: 'i1', text: 'Đọc hướng dẫn' }, { id: 'i2', text: 'Dán decal', requirePhoto: true, minPhotos: 2 }],
      audience: { type: 'people', uids: [hoaUid] }, dueAt: Date.now() + 3 * 3600000, remindBefore: null, createdBy: adminUid, createdByName: 'Admin', createdAt: Date.now(), updatedAt: Date.now(), reminded: {},
    });
    const origin = new URL(H.url()).origin;
    await H.goto(`${origin}/?open=rollcall:e2e-rc-photo`);
    await H.waitForTimeout(2500);
    const rcTop = H.locator('.screen:not([aria-hidden="true"])').filter({ visible: true }).last();
    const phProg = async () => (await fsGet(`rollcallProgress/e2e-rc-photo_${hoaUid}`))?.fields || {};
    const phDone = async () => !!(await fsGet('rollcalls/e2e-rc-photo')).fields.doneBy?.mapValue?.fields?.[hoaUid];
    await vis(H, '.btn', 'Xác nhận 1 việc · còn 1 việc cần ảnh').first().click();
    await H.waitForTimeout(400);
    await alertBtn(H, 'Xác nhận');
    await H.waitForTimeout(1500);
    const ph1 = await phProg();
    check('Việc cần ảnh: xác nhận chung bỏ qua việc 2, chưa hoàn tất', !!ph1.items?.mapValue?.fields?.i1 && !ph1.items?.mapValue?.fields?.i2 && !(await phDone()), JSON.stringify(ph1.items));
    const sendOne = async () => {
      // Chữ "1/2 ảnh" hiện ngay khi máy ghi tạm, sớm hơn lúc gửi xong; bấm lúc đó app chỉ báo "Đang gửi ảnh"
      await rcTop.locator('.btn .spinner').first().waitFor({ state: 'detached', timeout: 15000 });
      const phFc = H.waitForEvent('filechooser');
      await rcTop.locator('.rc-item', { hasText: 'Dán decal' }).click();
      await H.waitForTimeout(400);
      await action(H, 'Chọn ảnh trong máy');
      await (await phFc).setFiles([{ name: 'decal.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT0, 'public/icons/icon-512.png')) }]);
    };
    await sendOne();
    check('Việc cần 2 ảnh, mới gửi 1: ghi còn thiếu, chưa xác nhận', (await has(H, 'đã gửi 1/2 ảnh', 15000)) && !(await phProg()).items?.mapValue?.fields?.i2 && !(await phDone()));
    await sendOne();
    check('Gửi đủ 2 ảnh việc 2: việc được xác nhận, hoàn tất điểm danh', await has(H, 'Bạn đã điểm danh hoàn tất', 15000));
    for (let i = 0; i < 20 && !(await phDone()); i++) await H.waitForTimeout(500);
    const ph2 = (await phProg()).photos?.arrayValue?.values?.[0]?.mapValue?.fields;
    check('Máy chủ: ảnh ghi đúng việc, tính hoàn tất', ph2?.item?.stringValue === 'i2' && (await phDone()), JSON.stringify(ph2));
    await shot(H, 'rollcall-item-photo');
    await rcTop.locator('.rc-fold').click();
    await rcTop.locator('.rc-pics .ph').first().click();
    await H.waitForTimeout(400);
    await action(H, 'Xoá ảnh');
    await alertBtn(H, 'Xoá');
    for (let i = 0; i < 20 && (await phDone()); i++) await H.waitForTimeout(500);
    check('Xoá bớt ảnh, còn dưới mức tối thiểu: hết xác nhận việc đó, hết hoàn tất', !(await phProg()).items?.mapValue?.fields?.i2 && !(await phDone()));
    await H.goto(origin);
    await H.waitForTimeout(2000);

    // --- Đợt kiểm kê hẹn giờ ---
    const t1 = Date.now();
    await fsPut('inventorySessions/e2e-kk-sched', {
      id: 'e2e-kk-sched', storeCode: '910', title: 'Kiểm kê hẹn giờ', note: '', startAt: t1 + 2 * 86400000, dueAt: null, templateId: null,
      areas: [{ id: 'ia-tv', name: 'Tivi', ownerUids: [hoaUid] }], status: 'open', showAt: t1 + 86400000,
      createdBy: adminUid, createdByName: 'Admin', createdAt: t1, updatedAt: t1,
    });
    await vis(M, '.quick button', 'Kiểm kê').first().click();
    await M.waitForTimeout(900);
    check('Thẻ đợt kiểm kê ghi giờ gửi và còn bao lâu', /Gửi .+ · còn 1 ngày/.test(await vis(M, '.cell', 'Kiểm kê hẹn giờ').first().locator('.send-badge').innerText().catch(() => '')));
    check('Người kiểm kê chưa thấy đợt hẹn giờ', await hasNot(H, 'Kiểm kê · Kiểm kê hẹn giờ'));
    await vis(M, '.cell', 'Kiểm kê hẹn giờ').locator('button').first().click();
    await M.waitForTimeout(900);
    check('Trong đợt kiểm kê: khung hẹn giờ, nút Gửi ngay', (await vis(M, '.sched-notice', 'Hẹn gửi lúc').count()) === 1);
    await vis(M, '.sched-notice .btn', 'Gửi ngay').first().click();
    await M.waitForTimeout(400);
    await alertBtn(M, 'Gửi ngay');
    await M.waitForTimeout(1000);
    check('Gửi ngay đợt kiểm kê: người kiểm kê thấy và được báo', (await has(H, 'Kiểm kê · Kiểm kê hẹn giờ', 10000)) && (await hoaNote('Kiểm kê hẹn giờ')));
    await homeOf(M);

    // --- Bài thư viện hẹn đăng ---
    await tab(M, 'Thư viện');
    await tap(M, '.glass-btn[aria-label="Đăng bài"]');
    const ps = sheet(M);
    await ps.locator('input[placeholder="Tiêu đề"]').fill('Bài hẹn giờ đăng');
    await ps.locator('textarea').first().fill('Thông báo lịch họp tuần sau');
    await ps.locator('input[aria-label="Hẹn giờ gửi"]').click();
    await M.waitForTimeout(300);
    await ps.locator('.send-date').fill(tmr);
    await ps.locator('.send-time').fill('08:00');
    await M.waitForTimeout(300);
    check('Bài viết: khối "Thời gian đăng", nút "Hẹn đăng"', (await ps.getByText('Thời gian đăng').count()) >= 1 && (await ps.locator('.sheet-head .glass-btn', { hasText: 'Hẹn đăng' }).count()) === 1);
    await sheetDone(M, 'Hẹn đăng');
    await M.waitForTimeout(1000);
    check('Thẻ bài viết ghi giờ đăng', /Gửi 08:00 ngày mai · còn \d+ (ngày|giờ)/.test(await vis(M, '.cell', 'Bài hẹn giờ đăng').first().locator('.send-badge').innerText().catch(() => '')));
    await tab(H, 'Thư viện');
    check('Người đọc chưa thấy bài hẹn giờ, chưa được báo', (await hasNot(H, 'Bài hẹn giờ đăng')) && !(await hoaNote('Bài hẹn giờ đăng')));
    await cell(M, 'Bài hẹn giờ đăng');
    await vis(M, '.sched-notice .btn', 'Đăng ngay').first().click();
    await M.waitForTimeout(400);
    await alertBtn(M, 'Đăng ngay');
    await M.waitForTimeout(1000);
    check('Đăng ngay: người đọc thấy bài và được báo', (await has(H, 'Bài hẹn giờ đăng', 10000)) && (await hoaNote('Bài hẹn giờ đăng')));
    await M.context().close();
    await H.context().close();
  }

  sec('20. Nhân bản: điểm danh, giao việc, lượt giao, việc lặp lại, đợt kiểm kê');
  {
    const adminUid = (await fsQuery('users', 'email', 'admin.son@test.vn'))[0].name.split('/').pop();
    const hoaUid = (await fsQuery('users', 'email', 'hoa@test.vn'))[0].name.split('/').pop();
    const haUid = (await fsQuery('users', 'email', 'pg@test.vn'))[0].name.split('/').pop();
    const vnD = (ms) => new Date(Number(ms) + 7 * 3600000).toISOString().slice(0, 10);
    const vnHM = (ms) => new Date(Number(ms) + 7 * 3600000).toISOString().slice(11, 16);
    const vnAt = (d, hm) => Date.parse(`${d}T${hm}:00+07:00`);
    // Mốc đã qua: giữ giờ, dời sang hôm nay (nếu còn hơn 30 phút) hoặc ngày mai
    const roll = (ms) => {
      const n = Date.now();
      if (ms > n + 30 * 60000) return ms;
      const today = vnAt(vnD(n), vnHM(ms));
      return today > n + 30 * 60000 ? today : vnAt(vnD(n + 86400000), vnHM(ms));
    };
    const t0 = Date.now();
    // Ảnh thật trong kho lưu trữ: xoá điểm danh gốc không được xoá ảnh bản sao đang dùng chung
    const ST = 'http://127.0.0.1:9199/v0/b/demo-nhacviec.appspot.com/o';
    const imgPath = 'rollcalls/910/e2e-dup.png';
    const upl = await fetch(`${ST}?name=${encodeURIComponent(imgPath)}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'image/png' },
      body: fs.readFileSync(path.join(__dirname, '..', '..', 'public/icons/icon-512.png')),
    }).catch(() => null);
    const imgExists = async () => !!(await fetch(`${ST}/${encodeURIComponent(imgPath)}`, { headers: { Authorization: 'Bearer owner' } }).catch(() => null))?.ok;
    const imgUrl = `${ST}/${encodeURIComponent(imgPath)}?alt=media`;
    const rcDue = vnAt(vnD(t0 - 86400000), '17:30');
    await fsPut('rollcalls/e2e-rc-dup', {
      id: 'e2e-rc-dup', storeCode: '910', title: 'Họp triển khai ngày đôi', body: 'Mọi người đọc kỹ trước giờ họp',
      media: [{ type: 'image', url: imgUrl, thumbUrl: imgUrl, path: imgPath }, { type: 'link', url: 'https://zalo.me/g/hop', name: 'Nhóm Zalo họp' }],
      items: [{ id: 'a', text: 'Đọc thông báo' }, { id: 'b', text: 'Xác nhận tham gia' }],
      audience: { type: 'all' }, dueAt: rcDue, showAt: null, remindBefore: 30, repeatMinutes: null, repeatNextAt: null, owners: [hoaUid],
      doneBy: { [adminUid]: t0 - 86400000 }, createdBy: adminUid, createdByName: 'Admin', createdAt: t0 - 2 * 86400000, updatedAt: t0 - 2 * 86400000, reminded: { before: true, due: true },
    });
    const M = await login('Quản lý 910 (nhân bản)', 'admin.son@test.vn', 'MT2 - AM - SƠN');
    await M.locator('nav.tabbar').waitFor({ timeout: 10000 }).catch(() => {});

    // --- Điểm danh ---
    await vis(M, '.quick button', 'Điểm danh').first().click();
    await M.waitForTimeout(800);
    await vis(M, '.cell', 'Họp triển khai ngày đôi').first().click();
    await M.waitForTimeout(900);
    await tap(M, '.glass-btn[aria-label="Tuỳ chọn"]');
    check('Điểm danh: menu Tuỳ chọn có "Nhân bản"', (await M.locator('.action-btn', { hasText: 'Nhân bản' }).count()) === 1);
    await action(M, 'Nhân bản');
    await M.waitForTimeout(500);
    const rs = sheet(M);
    const rcPre = {
      head: await rs.locator('.sheet-title').innerText().catch(() => ''),
      title: await rs.locator('input[placeholder^="Tiêu đề"]').inputValue().catch(() => ''),
      i1: await rs.locator('input[placeholder="Việc 1"]').inputValue().catch(() => ''),
      i2: await rs.locator('input[placeholder="Việc 2"]').inputValue().catch(() => ''),
      media: await rs.locator('.rc-media').count(),
      date: await rs.locator('.field input[type="date"]').first().inputValue().catch(() => ''),
      time: await rs.locator('.field input[type="time"]').first().inputValue().catch(() => ''),
      owner: await rs.locator('.cell', { hasText: 'Người phụ trách' }).innerText().catch(() => ''),
      sched: await rs.locator('.send-date').count(),
    };
    check('Mở bảng "Nhân bản điểm danh" điền sẵn tiêu đề, việc, ảnh + liên kết, người phụ trách', rcPre.head === 'Nhân bản điểm danh' && rcPre.title === 'Họp triển khai ngày đôi' && rcPre.i1 === 'Đọc thông báo' && rcPre.i2 === 'Xác nhận tham gia' && rcPre.media === 2 && rcPre.owner.includes('Nguyễn Thị Hoa'), JSON.stringify(rcPre));
    check('Hạn đã qua: giữ giờ 17:30, dời sang ngày tới; hẹn giờ gửi tắt', rcPre.date === vnD(roll(rcDue)) && rcPre.time === '17:30' && rcPre.sched === 0, `${rcPre.date} ${rcPre.time}`);
    await shot(M, 'rollcall-duplicate');
    await rs.locator('input[placeholder^="Tiêu đề"]').fill('Họp triển khai ngày đôi 15.12');
    await sheetDone(M, 'Tạo');
    check('Tạo bản sao: báo "Đã tạo bản sao điểm danh", quay về danh sách thấy cả hai', (await has(M, 'Đã tạo bản sao điểm danh')) && (await has(M, 'Họp triển khai ngày đôi 15.12')) && (await vis(M, '.cell', 'Họp triển khai ngày đôi').count()) === 2);
    await M.waitForTimeout(800);
    const rcCopy = (await fsQuery('rollcalls', 'title', 'Họp triển khai ngày đôi 15.12'))[0]?.fields;
    const rcCopyMedia = rcCopy?.media?.arrayValue?.values || [];
    check(
      'Máy chủ: bản sao là điểm danh mới, chưa ai điểm danh, cùng việc, ảnh, liên kết, người phụ trách, hạn mới',
      !!rcCopy && rcCopy.id?.stringValue !== 'e2e-rc-dup' && (rcCopy.items?.arrayValue?.values || []).length === 2 && rcCopyMedia.length === 2 && rcCopyMedia[0].mapValue.fields.path?.stringValue === imgPath &&
        rcCopy.owners?.arrayValue?.values?.[0]?.stringValue === hoaUid && Number(rcCopy.dueAt?.integerValue) === roll(rcDue) && !Object.keys(rcCopy.doneBy?.mapValue?.fields || {}).length && !rcCopy.closed?.booleanValue,
      JSON.stringify({ due: rcCopy?.dueAt, media: rcCopyMedia.length, doneBy: rcCopy?.doneBy }),
    );
    // Xoá điểm danh gốc: ảnh vẫn còn vì bản sao đang dùng
    await vis(M, '.cell', 'Họp triển khai ngày đôi').filter({ hasNotText: '15.12' }).first().click();
    await M.waitForTimeout(900);
    await tap(M, '.glass-btn[aria-label="Tuỳ chọn"]');
    await action(M, 'Xoá');
    await alertBtn(M, 'Xoá');
    await M.waitForTimeout(1500);
    const gone = !(await fsGet('rollcalls/e2e-rc-dup'));
    if (upl?.ok) check('Xoá điểm danh gốc: ảnh bản sao đang dùng vẫn còn', gone && (await imgExists()));
    else check('Xoá điểm danh gốc (không dựng được ảnh thử trong kho lưu trữ)', gone, `upload ${upl?.status}`);
    await homeOf(M);

    // --- Giao việc: nhân bản việc có ảnh mô tả ---
    const giaKe = (await fsQuery('tasks', 'title', 'Kiểm tra giá kệ')).find((x) => (x.fields.brief?.arrayValue?.values || []).length);
    const giaKeId = giaKe.name.split('/').pop();
    const giaKePath = giaKe.fields.brief.arrayValue.values[0].mapValue.fields.path?.stringValue;
    await M.goto(`${new URL(M.url()).origin}/?open=task:${giaKeId}`);
    await M.waitForTimeout(2500);
    await tap(M, '.glass-btn[aria-label="Tuỳ chọn"]');
    check('Công việc: menu Tuỳ chọn có "Nhân bản"', (await M.locator('.action-btn', { hasText: 'Nhân bản' }).count()) === 1);
    await action(M, 'Nhân bản');
    await M.waitForTimeout(500);
    const ts = sheet(M);
    await ts.locator('.brief-th').first().waitFor({ timeout: 10000 }).catch(() => {});
    const tPre = {
      head: await ts.locator('.sheet-title').innerText().catch(() => ''),
      title: await ts.locator('input[placeholder="Tiêu đề công việc"]').inputValue().catch(() => ''),
      hoa: await ts.locator('.cell', { hasText: 'Nguyễn Thị Hoa' }).count(),
      brief: await ts.locator('.brief-th').count(),
    };
    check('Mở bảng "Nhân bản công việc" điền sẵn tiêu đề, người nhận, chép ảnh mô tả', tPre.head === 'Nhân bản công việc' && tPre.title === 'Kiểm tra giá kệ' && tPre.hoa > 0 && tPre.brief === 1, JSON.stringify(tPre));
    await shot(M, 'task-duplicate');
    await ts.locator('input[placeholder="Tiêu đề công việc"]').fill('Kiểm tra giá kệ (lần 2)');
    await ts.locator('.sheet-head .glass-btn.prominent').click();
    await M.waitForTimeout(2000);
    const tCopy = (await fsQuery('tasks', 'title', 'Kiểm tra giá kệ (lần 2)'))[0]?.fields;
    const tBrief = tCopy?.brief?.arrayValue?.values || [];
    check(
      'Máy chủ: việc mới cùng người nhận, nhãn, 1 ảnh mô tả lưu thành tệp riêng (xoá việc gốc không mất ảnh)',
      !!tCopy && tCopy.assigneeUid?.stringValue === hoaUid && tCopy.label?.stringValue === 'Trưng bày' && tBrief.length === 1 && !!tBrief[0].mapValue.fields.path?.stringValue && tBrief[0].mapValue.fields.path.stringValue !== giaKePath && tCopy.status?.stringValue !== 'done',
      JSON.stringify({ brief: tBrief.map((b) => b.mapValue.fields.path?.stringValue), orig: giaKePath }),
    );
    await homeOf(M);

    // --- Nhân bản cả lượt giao (nhiều người) ---
    await tab(M, 'Công việc');
    await vis(M, '.batch-row', 'Thông báo họp chiều').first().click();
    await M.waitForTimeout(800);
    await tap(M, '.cell', 'Nhân bản lượt giao (2 người)');
    const bs = sheet(M);
    const bPre = { head: await bs.locator('.sheet-title').innerText().catch(() => ''), people: (await bs.locator('.cell', { hasText: 'Nhân viên' }).first().innerText().catch(() => '')).replace(/\n/g, ' ') };
    check('Lượt giao: "Nhân bản lượt giao (2 người)" điền sẵn đủ 2 người nhận', bPre.head === 'Nhân bản công việc' && bPre.people.includes('2 người') && (await has(M, 'Sẽ tạo 2 việc riêng')), JSON.stringify(bPre));
    await bs.locator('input[placeholder="Tiêu đề công việc"]').fill('Thông báo họp chiều thứ 6');
    await bs.locator('.sheet-head .glass-btn.prominent').click();
    await M.waitForTimeout(2000);
    const bCopy = await fsQuery('tasks', 'title', 'Thông báo họp chiều thứ 6');
    const bUids = bCopy.map((x) => x.fields.assigneeUid?.stringValue).sort();
    check('Máy chủ: lượt giao mới 2 việc cho đúng 2 người, cùng một lượt', bCopy.length === 2 && bUids.join() === [hoaUid, haUid].sort().join() && new Set(bCopy.map((x) => x.fields.groupId?.stringValue)).size === 1, JSON.stringify(bUids));
    await homeOf(M);

    // --- Việc lặp lại ---
    await fsPut('taskTemplates/e2e-tpl-dup', {
      id: 'e2e-tpl-dup', storeCode: '910', title: 'Checklist mở cửa', note: 'Làm trước 8h', scope: 'personal', assigneeUids: [hoaUid], role: null, roles: null, label: null, department: null, brand: null,
      priority: 'normal', checklist: ['Bật đèn trưng bày', 'Mở cửa cuốn'], requirePhoto: false, requireApproval: false, completionMode: 'any', remindBefore: null,
      recurrence: { type: 'weekly', days: [1, 3, 5], time: '08:00' }, active: false, lastGenerated: null, createdBy: adminUid, createdAt: t0,
    });
    await tab(M, 'Công việc');
    await vis(M, '.cell', 'Việc lặp lại').first().click();
    await M.waitForTimeout(900);
    // Gạt công tắc: chỉ bật / tắt, không mở bảng chi tiết; chạm phần chữ mới mở
    {
      const sw = vis(M, '.cell', 'Checklist mở cửa').first().locator('.switch input');
      const act = async () => (await fsGet('taskTemplates/e2e-tpl-dup'))?.fields?.active?.booleanValue;
      const flip = async () => {
        const bx = await sw.boundingBox();
        await M.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2);
        await M.waitForTimeout(900);
      };
      await flip();
      const on = await act();
      const sheets = await sheet(M).count();
      await flip();
      check('Việc lặp lại: gạt công tắc là bật / tắt ngay, không mở bảng chi tiết', on === true && (await act()) === false && sheets === 0 && (await sheet(M).count()) === 0, `bật ${on}, bảng mở ${sheets}`);
    }
    // Vuốt trái: nút Nhân bản (máy cảm ứng)
    const swipeBtn = vis(M, '.swipe', 'Checklist mở cửa').first().locator('.swipe-actions button', { hasText: 'Nhân bản' });
    check('Danh sách việc lặp lại: vuốt trái có nút "Nhân bản"', (await swipeBtn.count()) === 1);
    await swipeBtn.dispatchEvent('click');
    await M.waitForTimeout(600);
    check('Vuốt → Nhân bản: mở bảng "Nhân bản việc lặp lại"', (await sheet(M).locator('.sheet-title').innerText().catch(() => '')) === 'Nhân bản việc lặp lại');
    await sheet(M).locator('.sheet-head .glass-btn[aria-label="Đóng"]').first().click();
    await M.waitForTimeout(700);
    // Trong bảng sửa việc lặp lại (máy tính không vuốt được)
    await vis(M, '.cell', 'Checklist mở cửa').first().click();
    await M.waitForTimeout(700);
    await sheet(M).locator('.cell', { hasText: 'Nhân bản việc lặp lại này' }).click();
    await M.waitForTimeout(900);
    const ps = sheet(M);
    const pPre = {
      head: await ps.locator('.sheet-title').innerText().catch(() => ''),
      title: await ps.locator('input[placeholder="Tiêu đề công việc"]').inputValue().catch(() => ''),
      steps: await ps.locator('input').evaluateAll((els) => els.map((e) => e.value).filter((v) => v === 'Bật đèn trưng bày' || v === 'Mở cửa cuốn').length),
      done: await ps.locator('.sheet-head .glass-btn.prominent').innerText().catch(() => ''),
    };
    check('Trong bảng sửa có "Nhân bản việc lặp lại này": điền sẵn tiêu đề, các bước, nút "Tạo"', pPre.head === 'Nhân bản việc lặp lại' && pPre.title === 'Checklist mở cửa' && pPre.steps === 2 && pPre.done.includes('Tạo'), JSON.stringify(pPre));
    await shot(M, 'template-duplicate');
    await ps.locator('input[placeholder="Tiêu đề công việc"]').fill('Checklist đóng cửa');
    await sheetDone(M, 'Tạo');
    check('Tạo bản sao việc lặp lại', await has(M, 'Đã tạo việc lặp lại'));
    await M.waitForTimeout(1200);
    const tpl2 = (await fsQuery('taskTemplates', 'title', 'Checklist đóng cửa'))[0]?.fields;
    const rec = tpl2?.recurrence?.mapValue?.fields;
    check(
      'Máy chủ: việc lặp lại mới cùng người nhận, các bước, giờ 08:00 thứ 2-4-6; việc gốc giữ nguyên',
      !!tpl2 && tpl2.assigneeUids?.arrayValue?.values?.[0]?.stringValue === hoaUid && (tpl2.checklist?.arrayValue?.values || []).length === 2 && rec?.time?.stringValue === '08:00' && rec?.type?.stringValue === 'weekly' &&
        (rec?.days?.arrayValue?.values || []).map((v) => v.integerValue).join() === '1,3,5' && (await fsGet('taskTemplates/e2e-tpl-dup'))?.fields?.title?.stringValue === 'Checklist mở cửa',
      JSON.stringify(rec),
    );
    await homeOf(M);

    // --- Đợt kiểm kê ---
    const kk = (await fsGet('inventorySessions/e2e-kk1')).fields;
    const kkStart = Number(kk.startAt.integerValue);
    const kkDue = Number(kk.dueAt.integerValue);
    await tab(M, 'Tổng quan');
    await vis(M, '.quick button', 'Kiểm kê').first().click();
    await M.waitForTimeout(800);
    await vis(M, '.cell', 'Kiểm kê thử (đã sửa)').locator('button').first().click();
    await M.waitForTimeout(900);
    await tap(M, '.glass-btn[aria-label="Tuỳ chọn đợt kiểm kê"]');
    check('Đợt kiểm kê: menu có "Nhân bản đợt này"', (await M.locator('.action-btn', { hasText: 'Nhân bản đợt này' }).count()) === 1);
    await action(M, 'Nhân bản đợt này');
    await M.waitForTimeout(600);
    const ks = sheet(M);
    const kPre = {
      head: await ks.locator('.sheet-title').innerText().catch(() => ''),
      title: await ks.locator('.field', { hasText: 'Tên đợt' }).locator('input').inputValue().catch(() => ''),
      start: await ks.locator('.field', { hasText: 'Ngày bắt đầu' }).locator('input').inputValue().catch(() => ''),
      area: await ks.locator('.cell', { hasText: 'Điện thoại' }).innerText().catch(() => ''),
      sched: await ks.locator('.send-date').count(),
    };
    check('Mở bảng "Nhân bản đợt kiểm kê" điền sẵn tên, nhóm hàng, người phụ trách; ngày dời tới, không hẹn giờ', kPre.head === 'Nhân bản đợt kiểm kê' && kPre.title === 'Kiểm kê thử (đã sửa)' && kPre.area.includes('Nguyễn Thị Hoa') && kPre.start === vnD(roll(kkStart)) && kPre.sched === 0, JSON.stringify(kPre));
    await shot(M, 'inventory-duplicate');
    await ks.locator('.field', { hasText: 'Tên đợt' }).locator('input').fill('Kiểm kê thử (bản sao)');
    await sheetDone(M, 'Mở đợt');
    check('Tạo bản sao đợt kiểm kê: báo đã tạo, mở ngay đợt mới', (await has(M, 'Đã tạo bản sao đợt kiểm kê')) && (await has(M, 'Kiểm kê thử (bản sao)')));
    await M.waitForTimeout(1000);
    const kCopy = (await fsQuery('inventorySessions', 'title', 'Kiểm kê thử (bản sao)'))[0];
    const kf = kCopy?.fields;
    const kAreas = (kf?.areas?.arrayValue?.values || []).map((v) => v.mapValue.fields);
    check(
      'Máy chủ: đợt mới cùng nhóm hàng, người phụ trách; giữ giờ bắt đầu, hạn cách bắt đầu như đợt gốc; chưa có báo cáo',
      !!kf && kf.status?.stringValue === 'open' && kAreas.length === 1 && kAreas[0].name.stringValue === 'Điện thoại' && kAreas[0].ownerUids.arrayValue.values[0].stringValue === hoaUid &&
        Number(kf.startAt.integerValue) === roll(kkStart) && kkDue > kkStart && Number(kf.dueAt.integerValue) - Number(kf.startAt.integerValue) === kkDue - kkStart && !(await fsQuery('inventoryReports', 'sessionId', kCopy.name.split('/').pop())).length,
      JSON.stringify({ start: kf?.startAt, due: kf?.dueAt, areas: kAreas.length }),
    );
    await M.context().close();
  }

  if (process.env.ONLY !== 'main') for (const run of Object.values(parts)) await run();
  await finish();
}

main().catch(async (e) => {
  console.error('DỪNG GIỮA CHỪNG:', e.message.split('\n').slice(0, 3).join(' | '));
  if (SHOTS) for (const [k, u] of Object.entries(users)) await u.page.screenshot({ path: `${SHOTS}/fail-${k.replace(/\s+/g, '_')}.png` }).catch(() => {});
  for (const [k, u] of Object.entries(users)) console.log(`  idb[${k}]`, JSON.stringify(await u.page.evaluate(() => window.__nvIdbWrites).catch(() => '?')));
  const pass = results.filter((r) => r.ok).length;
  console.log(`Đã chạy ${results.length} bước, ${pass} đạt trước khi dừng.`);
  [...new Set(problems)].slice(0, 20).forEach((p) => console.log('  ! ' + p));
  process.exit(2);
});
