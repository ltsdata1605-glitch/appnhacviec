// Mã hoá đầu-cuối cho lệnh in phiếu tài khoản.
// iPhone khoá nội dung bằng khoá công khai của máy in (ECDH P-256 + HKDF-SHA256 + AES-GCM 256).
// Chỉ app Cầu nối trên laptop giữ khoá riêng (không xuất ra được) mới mở được; Firebase, quản lý hay người đọc trộm thì không.
// Dùng chung cho web, app Cầu nối (Electron) và bộ kiểm thử Node.
import type { Sealed } from './types';

const INFO = new TextEncoder().encode('nhac-viec/print/v1');
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export interface PublicJwk {
  kty?: string;
  crv?: string;
  x: string;
  y: string;
}

function toB64(data: ArrayBuffer | Uint8Array): string {
  const a = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = '';
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  const b = atob(s);
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}

const importPublic = (k: PublicJwk) => subtle().importKey('jwk', { kty: 'EC', crv: 'P-256', x: k.x, y: k.y, ext: true }, ECDH, false, []);

async function aesKey(priv: CryptoKey, pub: CryptoKey, salt: Uint8Array): Promise<CryptoKey> {
  const bits = await subtle().deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const hk = await subtle().importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: INFO }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Gắn bản mã với đúng máy in và đúng lệnh in: chép sang lệnh khác hay máy in khác thì không mở được */
export const sealContext = (printerId: string, jobId: string) => `${printerId}/${jobId}`;

/** iPhone: khoá nội dung cho máy in có khoá công khai `to` */
export async function seal(to: PublicJwk, text: string, context: string): Promise<Sealed> {
  const pub = await importPublic(to);
  const eph = await subtle().generateKey(ECDH, true, ['deriveBits']);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(eph.privateKey, pub, salt);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, key, enc.encode(text));
  const epk = await subtle().exportKey('jwk', eph.publicKey);
  return { v: 1, epk: { x: epk.x!, y: epk.y! }, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

/** App Cầu nối: mở nội dung bằng khoá riêng của máy in */
export async function unseal(privateKey: CryptoKey, s: Sealed, context: string): Promise<string> {
  if (!s || s.v !== 1) throw new Error('Lệnh in dùng định dạng mã hoá chưa hỗ trợ, hãy cập nhật app Cầu nối');
  const epk = await importPublic(s.epk);
  const key = await aesKey(privateKey, epk, fromB64(s.salt));
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: enc.encode(context) }, key, fromB64(s.ct));
  return dec.decode(pt);
}

/** App Cầu nối: tạo cặp khoá mới khi ghép nối. Khoá riêng không xuất ra được, chỉ cất trong máy (IndexedDB). */
export async function newPrinterKeys(): Promise<{ keys: CryptoKeyPair; publicJwk: PublicJwk }> {
  const keys = (await subtle().generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair;
  const j = await subtle().exportKey('jwk', keys.publicKey);
  return { keys, publicJwk: { kty: 'EC', crv: 'P-256', x: j.x!, y: j.y! } };
}

/** Dấu vân tay ngắn của khoá công khai, hiện ở cả iPhone và laptop để đối chiếu đúng máy */
export async function keyFingerprint(k: PublicJwk): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', enc.encode(`${k.x}.${k.y}`)));
  return Array.from(h.slice(0, 3), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}
