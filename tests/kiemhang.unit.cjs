// Kiểm thử phần lõi Kiểm hàng bằng ĐÚNG bộ kiểm thử của app Tools (tests/kiemhang/kiem-hang.test.ts, chép nguyên, chỉ đổi đường
// dẫn import), để chắc kết quả trên app Nhắc việc giống hệt bản laptop. Không cần vitest: dùng bản thay thế nhỏ bên dưới.
// Chạy: node tests/kiemhang.unit.cjs
process.env.TZ = 'Asia/Ho_Chi_Minh';
const { buildSync } = require('esbuild');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const tests = [];
let prefix = [];
const shim = {
  describe(name, fn) {
    prefix.push(name);
    fn();
    prefix.pop();
  },
  it(name, fn) {
    tests.push({ name: [...prefix, name].join(' › '), fn });
  },
  expect(actual) {
    const show = (v) => JSON.stringify(v);
    const fail = (msg) => {
      throw new Error(msg);
    };
    const matchObject = (a, e) => {
      if (e === null || typeof e !== 'object') return isDeepStrictEqual(a, e);
      if (a === null || typeof a !== 'object') return false;
      if (Array.isArray(e)) return Array.isArray(a) && a.length === e.length && e.every((x, i) => matchObject(a[i], x));
      return Object.keys(e).every((k) => matchObject(a[k], e[k]));
    };
    const equal = (a, e) => isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(e ?? null)));
    const m = (not) => ({
      toBe: (e) => (Object.is(actual, e) !== not ? undefined : fail(`${show(actual)} ${not ? '=' : '≠'} ${show(e)}`)),
      toEqual: (e) => (equal(actual, e) !== not ? undefined : fail(`${show(actual)} ${not ? '=' : '≠'} ${show(e)}`)),
      toMatchObject: (e) => (matchObject(actual, e) !== not ? undefined : fail(`${show(actual)} không khớp ${show(e)}`)),
      toHaveLength: (n) => ((actual?.length === n) !== not ? undefined : fail(`độ dài ${actual?.length} ≠ ${n}`)),
      toContain: (x) => (actual.includes(x) !== not ? undefined : fail(`${show(actual)} ${not ? 'có' : 'không có'} ${show(x)}`)),
      toContainEqual: (x) => (actual.some((y) => equal(y, x)) !== not ? undefined : fail(`${show(actual)} không có ${show(x)}`)),
      toBeUndefined: () => ((actual === undefined) !== not ? undefined : fail(`${show(actual)} không phải undefined`)),
    });
    return Object.assign(m(false), { not: m(true) });
  },
};

const out = buildSync({
  entryPoints: [path.join(__dirname, 'kiemhang/kiem-hang.test.ts')],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  logLevel: 'silent',
  external: ['xlsx'],
  alias: { vitest: path.join(__dirname, 'kiemhang/vitest-shim.cjs') },
});
globalThis.__vitestShim = shim;
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, require);

(async () => {
  let pass = 0;
  let fail = 0;
  for (const t of tests) {
    try {
      await t.fn();
      pass++;
      console.log('  ✓', t.name);
    } catch (e) {
      fail++;
      console.log('  ✗', t.name, '—', e.message);
    }
  }
  console.log(`\n${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();
