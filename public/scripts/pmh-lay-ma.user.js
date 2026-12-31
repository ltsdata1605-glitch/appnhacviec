// ==UserScript==
// @name         Nhắc việc: lấy PMH cho bot LINE
// @namespace    https://nhac-viec-90eb7.web.app/
// @version      1.1.0
// @description  Nhận yêu cầu từ bot LINE, điền form trên trang PMH đã đăng nhập, trả mã về cho nhân viên. Mỗi lần một yêu cầu, có giãn cách.
// @match        https://admintnb.com/pmh*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @connect      asia-southeast1-nhac-viec-90eb7.cloudfunctions.net
// @updateURL    https://nhac-viec-90eb7.web.app/scripts/pmh-lay-ma.user.js
// @downloadURL  https://nhac-viec-90eb7.web.app/scripts/pmh-lay-ma.user.js
// ==/UserScript==

/*
 * Cách làm việc (docs/BOT-LINE.md):
 *  - Chỉ dùng đúng form của trang, như người bấm: chọn kho, chọn loại PMH, nhập mã đơn, bấm Xác nhận MỘT lần.
 *  - Không đọc mật khẩu, cookie, không gọi thẳng máy chủ của trang.
 *  - Máy chủ app xếp hàng và giữ nhịp; script giữ nhịp thêm một lớp ở đây, tính cả lần bấm tay.
 *  - Trang báo chặn, mất đăng nhập hay không phản hồi: báo về, máy chủ dừng cả hàng đợi chờ quản lý.
 *  - Có người đang dùng form thì nhường, 60 giây sau lần chạm cuối mới làm tiếp.
 */
(() => {
  'use strict';

  const API = 'https://asia-southeast1-nhac-viec-90eb7.cloudfunctions.net/pmhWebApi';
  const VERSION = typeof GM_info === 'object' && GM_info && GM_info.script ? GM_info.script.version : '';
  const HUMAN_MS = 60000; // nhường người đang dùng form
  const ANSWER_MS = 45000; // chờ trang trả lời
  const STOCK_MS = 60000; // gửi bảng tồn thưa nhất một phút một lần
  const PAGE_MS = 6 * 3600000; // mở lại trang khi rảnh để phiên làm việc không cũ
  const RELOAD_MS = 10 * 60000; // không mở lại trang dày hơn mức này
  const LOGIN_RELOAD_MS = 30 * 60000;

  const store = {
    get: (k, d) => GM_getValue('pmh_' + k, d),
    set: (k, v) => GM_setValue('pmh_' + k, v),
    del: (k) => GM_deleteValue('pmh_' + k),
  };
  const now = () => Date.now();
  // Tab nằm dưới nền thì Chrome chỉ cho đồng hồ của trang chạy mỗi phút một lần, nhân viên phải chờ lâu.
  // Đếm giờ thêm trong Worker (không bị chậm); trình duyệt chặn Worker thì vẫn còn đồng hồ của trang.
  const tick = (() => {
    const waits = new Map();
    let n = 0;
    try {
      const w = new Worker(URL.createObjectURL(new Blob(['onmessage = (e) => setTimeout(() => postMessage(e.data[0]), e.data[1]);'], { type: 'text/javascript' })));
      w.onmessage = (e) => { const f = waits.get(e.data); waits.delete(e.data); if (f) f(); };
      return (f, ms) => { waits.set(++n, f); w.postMessage([n, ms]); };
    } catch {
      return () => {};
    }
  })();
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); tick(r, ms); });
  const norm = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
  const openedAt = now();
  let lastHuman = 0;
  let gapSec = 60;
  let stockKey = '';
  let stockSentAt = 0;
  let needReload = false;
  let working = false;

  // ───────── Gọi máy chủ app ─────────
  function api(path, body) {
    const token = store.get('token', '');
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url: API + path,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        data: JSON.stringify(body),
        timeout: 20000,
        onload: (r) => {
          let d = {};
          try { d = JSON.parse(r.responseText); } catch { /* để trống */ }
          if (r.status >= 200 && r.status < 300) return resolve(d);
          if (r.status === 401 && d.code === 'unpaired') store.del('token');
          reject(Object.assign(new Error(d.error || 'Máy chủ app lỗi (' + r.status + ')'), { status: r.status }));
        },
        onerror: () => reject(new Error('Không kết nối được máy chủ app')),
        ontimeout: () => reject(new Error('Máy chủ app không phản hồi')),
      });
    });
  }

  // ───────── Đọc trang ─────────
  const $ = (s) => document.querySelector('.tnbp ' + s);
  const kho = () => String(store.get('store', ''));

  /** Danh sách loại PMH đang hiện trên form; tồn và hạn lấy từ bảng bên cạnh (cùng thứ tự) */
  function snapshot() {
    const box = $('[data-options]');
    const rows = [...document.querySelectorAll('.tnbp [data-rows] tr')].filter((tr) => tr.querySelector('.tnbp-detail'));
    const groups = [];
    let n = 0;
    for (const node of box ? box.children : []) {
      if (node.classList.contains('tnbp-option-group')) {
        const name = [...node.children].filter((c) => !c.classList.contains('tnbp-option-icon')).map((c) => c.textContent).join(' ');
        groups.push({ name: norm(name, 80), items: [] });
      } else if (node.classList.contains('tnbp-option')) {
        const m = norm(node.title || node.textContent, 260).match(/^(.*?)(?: · (Hết hạn|Chờ xác nhận|Hết Phiếu))?$/);
        const row = rows[n++];
        const same = row && norm(row.querySelector('.tnbp-detail').title || row.querySelector('.tnbp-detail').textContent, 200) === norm(m[1], 200);
        const digits = same ? row.querySelector('.tnbp-num')?.textContent.replace(/[^\d]/g, '') : '';
        if (!groups.length) groups.push({ name: 'Khác', items: [] });
        groups[groups.length - 1].items.push({
          name: norm(m[1], 200),
          stock: digits ? Number(digits) : null,
          expiry: same ? norm(row.querySelector('.tnbp-exp')?.textContent, 10) : '',
          ok: !node.disabled,
          note: m[2] || '',
          node,
        });
      }
    }
    // Cùng tên khác hạn: ghi thêm hạn để không lấy nhầm loại
    for (const g of groups) {
      const count = {};
      for (const it of g.items) count[it.name] = (count[it.name] || 0) + 1;
      for (const it of g.items) if (count[it.name] > 1 && it.expiry) it.name = norm(it.name, 180) + ' (hạn ' + it.expiry + ')';
    }
    return groups.filter((g) => g.items.length);
  }

  /** Trang đang ở tình trạng nào: { state, text } */
  function look() {
    if (store.get('off', false)) return { state: 'off', text: 'Đã tắt trên máy này' };
    const root = document.querySelector('.tnbp');
    const panel = $('.tnbp-formpanel');
    if (!root || !panel) return { state: 'loading', text: 'Không thấy form PMH trên trang này' };
    if (panel.dataset.guest === '1') return { state: 'login', text: 'Chưa đăng nhập admintnb.com' };
    if (panel.dataset.claimLocked === '1') return { state: 'login', text: 'Tài khoản này chưa có quyền cấp PMH' };
    if (root.classList.contains('tnbp-initial') || !$('.tnbp-option')) return { state: 'loading', text: 'Trang đang tải bảng PMH' };
    const sel = $('select[name="mst"]');
    if (!sel || ![...sel.options].some((o) => o.value === kho())) return { state: 'login', text: 'Tài khoản này không có kho ' + kho() };
    if (now() - lastHuman < HUMAN_MS) return { state: 'busy', text: 'Có người đang dùng form, chờ xong' };
    const left = coolLeft();
    if (left > 0) return { state: 'cooldown', text: 'Nghỉ ' + Math.ceil(left / 1000) + ' giây giữa hai lần' };
    return { state: 'ready', text: 'Sẵn sàng' };
  }
  const coolLeft = () => Math.max(0, store.get('last', 0) + gapSec * 1000 - now());

  // ───────── Lấy một mã ─────────
  const fire = (node, type) => node.dispatchEvent(new Event(type, { bubbles: true }));
  const fail = (kind, message) => ({ ok: false, code: '', reused: false, kind, message });

  /** Chờ trang trả lời. Dùng MutationObserver vì cửa sổ bị che thì trình duyệt làm chậm đồng hồ. */
  function answer(orderId) {
    const message = $('[data-message]');
    const result = $('[data-result]');
    return new Promise((resolve) => {
      let timer = 0;
      const done = (r) => { watcher.disconnect(); clearTimeout(timer); resolve(r); };
      const check = () => {
        const text = norm(message.textContent, 300);
        const code = String($('[data-code]')?.value || '').trim();
        if (!result.hidden && code && text.toUpperCase().includes(orderId)) done({ ok: true, code, reused: /trước đó/i.test($('[data-result-label]')?.textContent || ''), kind: 'site', message: '' });
        else if (message.classList.contains('tnbp-error') && text) done(fail('site', text));
      };
      const watcher = new MutationObserver(check);
      for (const n of [message, result]) watcher.observe(n, { attributes: true, childList: true, characterData: true, subtree: true });
      timer = setTimeout(() => done(fail('timeout', 'Trang không phản hồi sau ' + ANSWER_MS / 1000 + ' giây')), ANSWER_MS);
      check();
    });
  }

  async function take(job) {
    const sel = $('select[name="mst"]');
    const order = $('input[name="order"]');
    const code = $('input[name="code"]');
    const submit = $('.tnbp-submit');
    if (!sel || !order || !code || !submit || !$('[data-message]') || !$('[data-result]')) return fail('page', 'Form của trang đã đổi, cần cập nhật script');
    const group = snapshot().find((g) => g.name === job.group);
    const item = group && group.items.find((it) => it.name === job.name);
    if (!item) return fail('site', 'Loại PMH này không còn trên trang');
    if (!item.ok) return fail('site', 'Loại PMH này: ' + (item.note || 'không lấy được'));
    sel.value = job.store;
    fire(sel, 'change');
    item.node.click();
    order.value = job.orderId;
    fire(order, 'input');
    await sleep(400);
    if (sel.value !== job.store || !code.value || order.value !== job.orderId || submit.disabled) return fail('page', 'Trang không cho gửi form này');
    const wait = answer(job.orderId);
    submit.click(); // đúng một lần
    const r = await wait;
    order.value = '';
    fire(order, 'input');
    return r;
  }

  // ───────── Vòng làm việc ─────────
  async function flush() {
    const r = store.get('result', null);
    if (!r) return true;
    try {
      await api('/result', r);
    } catch (e) {
      // Máy chủ không còn yêu cầu này: bỏ. Lỗi khác: giữ lại, gửi lần sau (mã đã lấy không được mất)
      if (e.status !== 404 && e.status !== 400) throw e;
    }
    store.del('result');
    return true;
  }

  async function step() {
    if (!store.get('token', '')) return 0;
    await flush();
    const at = look();
    show(at);
    let stock;
    if (at.state !== 'login' && at.state !== 'loading') {
      const snap = snapshot().map((g) => ({ name: g.name, items: g.items.map(({ node, ...it }) => (void node, it)) }));
      const key = JSON.stringify(snap);
      if (snap.length && key !== stockKey && now() - stockSentAt > STOCK_MS) { stock = snap; stockKey = key; stockSentAt = now(); }
    }
    let d;
    try {
      d = await api('/sync', { version: VERSION, state: at.state, hidden: document.hidden, ...(stock ? { stock } : {}) });
    } catch (e) {
      if (stock) stockKey = '';
      throw e;
    }
    gapSec = Number(d.gapSec) || gapSec;
    if (d.needStock) { stockKey = ''; stockSentAt = 0; }
    show(d.paused ? { state: 'paused', text: 'Đang tạm dừng: ' + (d.pauseReason || 'mở app để chạy tiếp') } : !d.enabled ? { state: 'off', text: 'Kho đang tắt lấy PMH qua bot' } : at, d.waiting);
    if (d.job) {
      working = true;
      show({ state: 'work', text: 'Đang lấy mã cho ' + d.job.orderId }, d.waiting);
      let r;
      try { r = await take(d.job); } catch (e) { r = fail('page', 'Script lỗi: ' + norm(e && e.message, 120)); }
      store.set('result', { id: d.job.id, ...r });
      working = false;
      log(d.job.orderId, r);
      if (!r.ok && (r.kind !== 'site' || /phiên|đăng nhập|kết nối|không hợp lệ/i.test(r.message))) needReload = true;
      await flush();
      return 1500;
    }
    // Đang nghỉ giữa hai lần thì chờ hết nhịp rồi mới hỏi, khỏi hỏi thừa
    if (at.state === 'cooldown') return Math.min(30000, Math.max(2000, coolLeft() + 300));
    return Math.max(3000, Number(d.pollMs) || 10000);
  }

  /** Mở lại trang khi phiên cũ hoặc vừa lỗi; không bao giờ khi đang làm hay có người dùng */
  function maybeReload() {
    if (working || store.get('result', null) || now() - lastHuman < 5 * 60000) return;
    const since = now() - Math.max(openedAt, store.get('reload', 0));
    const state = look().state;
    const due = (needReload && since > RELOAD_MS) || now() - openedAt > PAGE_MS || ((state === 'login' || state === 'loading') && since > LOGIN_RELOAD_MS);
    if (!due) return;
    store.set('reload', now());
    location.reload();
  }

  async function run() {
    for (;;) {
      let ms = 10000;
      try {
        ms = await step();
        if (!ms) {
          if (host.dataset.state !== 'error') show({ state: 'pair', text: 'Nhập mã ghép nối từ app Nhắc việc' });
          ms = 2000;
        }
        else maybeReload();
      } catch (e) {
        show({ state: 'error', text: norm(e && e.message, 160) || 'Lỗi không rõ' });
        ms = 15000;
      }
      await sleep(ms);
    }
  }

  // ───────── Bảng nhỏ góc màn hình ─────────
  const host = document.createElement('div');
  const ui = host.attachShadow({ mode: 'closed' });
  const css = document.createElement('style');
  css.textContent = `
    :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; }
    .box { width: 280px; box-sizing: border-box; padding: 12px 14px; border-radius: 12px; background: #fff; color: #111827; border: 1px solid #cbd5e1; box-shadow: 0 4px 16px rgba(15,23,42,.16); font: 14px/1.4 system-ui, "Segoe UI", Roboto, Arial, sans-serif; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 600; }
    .text { margin-top: 4px; overflow-wrap: anywhere; }
    .ready { color: #166534; } .work { color: #1d4ed8; } .login, .error, .paused { color: #b91c1c; } .busy, .cooldown, .loading, .off, .pair { color: #475569; }
    .row { display: flex; gap: 6px; margin-top: 8px; }
    input { flex: 1; min-width: 0; height: 36px; box-sizing: border-box; padding: 0 10px; border: 1px solid #94a3b8; border-radius: 8px; font: inherit; text-transform: uppercase; background: #fff; color: #111827; }
    button { height: 36px; padding: 0 12px; border: 0; border-radius: 8px; background: #1d4ed8; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    button.quiet { height: 30px; padding: 0 10px; background: #e2e8f0; color: #111827; font-weight: 500; }
    button:focus-visible, input:focus-visible { outline: 2px solid #1d4ed8; outline-offset: 2px; }
    ul { list-style: none; margin: 8px 0 0; padding: 8px 0 0; border-top: 1px solid #e2e8f0; font-size: 13px; color: #475569; }
    li { overflow-wrap: anywhere; }
    [hidden] { display: none !important; }`;
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const box = mk('div', 'box');
  const head = mk('div', 'head');
  const title = mk('span', '', 'Bot LINE lấy PMH');
  const toggle = mk('button', 'quiet');
  const text = mk('div', 'text');
  text.setAttribute('role', 'status');
  const row = mk('div', 'row');
  const input = mk('input');
  input.placeholder = 'ABCD-2345';
  input.maxLength = 12;
  input.setAttribute('aria-label', 'Mã ghép nối');
  const pairBtn = mk('button', '', 'Ghép nối');
  const list = mk('ul');
  head.append(title, toggle);
  row.append(input, pairBtn);
  box.append(head, text, row, list);
  ui.append(css, box);
  (document.body || document.documentElement).append(host);

  function show(at, waiting) {
    const paired = !!store.get('token', '');
    title.textContent = paired && kho() ? 'Bot LINE lấy PMH, kho ' + kho() : 'Bot LINE lấy PMH';
    text.className = 'text ' + at.state;
    text.textContent = at.text + (waiting ? ' (còn ' + waiting + ' yêu cầu chờ)' : '');
    row.hidden = paired;
    toggle.hidden = !paired;
    toggle.textContent = store.get('off', false) ? 'Bật' : 'Tắt';
    host.dataset.state = at.state;
    drawLog();
  }
  function log(orderId, r) {
    store.set('log', [{ at: now(), orderId, text: r.ok ? (r.reused ? 'mã đã cấp trước đó' : 'đã lấy mã') : r.message }, ...store.get('log', [])].slice(0, 6));
    drawLog();
  }
  function drawLog() {
    const rows = store.get('log', []);
    list.hidden = !rows.length;
    list.replaceChildren(...rows.map((x) => mk('li', '', new Date(x.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + ' ' + x.orderId + ': ' + x.text)));
  }
  toggle.onclick = () => { store.set('off', !store.get('off', false)); show(look()); };
  async function pairNow() {
    pairBtn.disabled = true;
    try {
      const d = await api('/pair', { code: input.value, device: 'Chrome trên ' + (navigator.userAgentData?.platform || navigator.platform || 'máy tính') });
      store.set('token', d.token);
      store.set('store', d.store);
      stockKey = '';
      stockSentAt = 0;
      input.value = '';
      show(look());
    } catch (e) {
      show({ state: 'error', text: e.message });
    } finally {
      pairBtn.disabled = false;
    }
  }
  pairBtn.onclick = () => void pairNow();
  input.onkeydown = (e) => { if (e.key === 'Enter') void pairNow(); };

  // Người thật chạm vào form: nhường. Bấm Xác nhận bằng tay cũng tính vào nhịp.
  const panel = document.querySelector('.tnbp-formpanel');
  if (panel) {
    for (const t of ['pointerdown', 'keydown', 'input']) panel.addEventListener(t, (e) => { if (e.isTrusted) lastHuman = now(); }, true);
    panel.addEventListener('submit', () => store.set('last', now()), true);
  }

  // Mở nhiều tab trang PMH thì chỉ một tab làm việc
  show({ state: 'loading', text: 'Đang chờ (trang PMH đang mở ở tab khác)' });
  if (navigator.locks) void navigator.locks.request('nhac-viec-pmh', run);
  else void run();
})();
