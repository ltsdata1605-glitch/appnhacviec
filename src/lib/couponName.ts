// Tên sản phẩm gọn khi nạp mã PMH: "Nồi cơm nắp gài Cuckoo CR-1001V/… hoặc Nồi cơm nắp gài Sunhouse SHD8611N-1.8L" → "Nồi cơm nắp gài".
// Người nạp vẫn đổi được tên trước khi nạp. Mã model đầy đủ được giữ ở ô Cú pháp.

const BRAND =
  /^(cuckoo|sunhouse|sakura|sharp|kangaroo|panasonic|toshiba|philips|electrolux|samsung|lg|sony|tcl|casper|daikin|aqua|hitachi|bluestone|ava|avaline|tefal|lock&lock|rinnai|paloma|senko|asia|mitsubishi|karofi|hisense|xiaomi|midea|gree|nagakawa|funiki|comet|delites|mutosi|coway|elmich|hafele|bosch|malloca|kocher|junger|supor|bear|unilever|jbl|vivo|oppo|honor|realme|apple|nokia|tecno|hpt?|dell|asus|acer|lenovo|msi|beko|whirlpool|sanaky|alaska|hoà phát|hòa phát|rạng đông|điện quang)(?=$|[\s/,])/i;
const MODEL = /^(?=.*\d)(?=.*[A-Za-z])[\w./+()-]+$|^\d/;
/** Điện thoại, laptop…: model mới phân biệt được sản phẩm nên giữ nguyên tên */
const KEEP_FULL = /^(điện thoại|smartphone|máy tính bảng|laptop|macbook|iphone|ipad|galaxy|đồng hồ)(?=$|\s)/i;

export const cleanProduct = (raw: string) =>
  String(raw || '')
    .normalize('NFC')
    .replace(/^(?:sản phẩm|sp)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Vị trí (theo từ) bắt đầu phần hãng / model; words.length nếu không có */
function cutAt(words: string[]): number {
  const lower = (w = '') => w === w.toLowerCase() && w !== w.toUpperCase();
  const sentence = lower(words[1]); // "Bếp gas …": viết thường nên từ viết hoa sau đó là tên hãng
  for (let i = 0; i < words.length; i++) {
    if (/^[([]/.test(words[i]) || MODEL.test(words[i]) || BRAND.test(words.slice(i).join(' '))) return i;
    if (i > 1 && sentence && /^[A-Z][A-Za-z&]+$/.test(words[i])) return i;
  }
  return words.length;
}

export function shortProductName(raw: string): string {
  const full = cleanProduct(raw);
  if (!full || KEEP_FULL.test(full)) return full;
  const words = full.split(/\s+(?:hoặc|hay)\s+/i)[0].split(' ');
  const name = words
    .slice(0, cutAt(words))
    .join(' ')
    .replace(/[\s,;.–-]+$/, '');
  return name || full;
}

/** Cùng một sản phẩm: trùng tên đầy đủ, hoặc trùng model ở Cú pháp ("SA-695SG" viết cách khác vẫn ra "695SG") */
export function sameProduct(a: { productName: string; syntax?: string }, b: { productName: string; syntax?: string }): boolean {
  const lc = (s?: string) => cleanProduct(s || '').toLowerCase();
  if (lc(a.syntax) && lc(b.syntax) && /\d/.test(lc(a.syntax)) && /\d/.test(lc(b.syntax))) return lc(a.syntax) === lc(b.syntax);
  // Không có model: Cú pháp giữ tên gốc lúc nạp, nên đã đổi tên vẫn nhận ra
  const keys = [lc(a.productName), lc(a.syntax)].filter(Boolean);
  return [lc(b.productName), lc(b.syntax)].some((k) => keys.includes(k));
}

/**
 * Tên gọn cho cả lần nạp. Hai sản phẩm khác nhau mà rút ra cùng một tên ("Nồi cơm điện tử" Sharp và Cuckoo)
 * thì giữ tên đầy đủ, để bot không phát nhầm mã của sản phẩm này cho sản phẩm kia.
 */
export function autoNames(raws: string[]): Map<string, string> {
  const fulls = [...new Set(raws)];
  const count = new Map<string, number>();
  for (const f of fulls) count.set(shortProductName(f).toLowerCase(), (count.get(shortProductName(f).toLowerCase()) || 0) + 1);
  return new Map(fulls.map((f) => [f, count.get(shortProductName(f).toLowerCase())! > 1 ? cleanProduct(f) : shortProductName(f)]));
}
