// Phiếu tính trả chậm (trả góp): từ giá làm hồ sơ, trả trước, lãi suất, số tháng và phí thu hộ
// tính ra số tiền mỗi tháng, tổng tiền và chênh lệch so với giá làm hồ sơ.
// Mọi ô nhập đều là chuỗi (đúng như người dùng gõ); hàm tính tự đọc số.

/** Phí thu hộ mặc định mỗi tháng (đồng) */
export const INSTALLMENT_FEE_DEFAULT = 12_000;
export const INSTALLMENT_MAX_MONTHS = 60;

export interface InstallmentForm {
  product: string; // tên sản phẩm
  price: string; // giá làm hồ sơ (đồng)
  rate: string; // lãi suất, %/tháng, tính trên số tiền trả góp ban đầu
  down: string; // trả trước: số tiền, hoặc % của giá làm hồ sơ (vd 30%)
  months: string; // số tháng trả góp
  fee: string; // phí thu hộ mỗi tháng (đồng)
  staff: string; // nhân viên tư vấn
  staffPhone: string; // điện thoại / Zalo của khách
  vip: string; // gói đã chọn (rỗng = không chọn gói)
  vipValue: string; // trị giá gói (đồng)
}

/** Các gói bảo vệ kèm theo khi khách chọn */
export const VIP_PACKAGES = ['Bảo hành VIP', 'Bảo dưỡng VIP'] as const;

export const EMPTY_INSTALLMENT: InstallmentForm = {
  product: '',
  price: '',
  rate: '0',
  down: '',
  months: '',
  fee: String(INSTALLMENT_FEE_DEFAULT),
  staff: '',
  staffPhone: '',
  vip: '',
  vipValue: '',
};

export interface InstallmentResult {
  price: number;
  down: number; // trả trước đã quy về đồng, gồm cả trị giá gói VIP
  downPct: number | null; // nếu người dùng nhập theo %
  vip: number; // trị giá gói VIP đã cộng vào trả trước (0 nếu không chọn)
  rate: number;
  months: number;
  fee: number;
  principal: number; // số tiền trả góp ban đầu = giá − trả trước
  interest: number; // tổng lãi cả kỳ
  monthly: number; // mỗi tháng (đã gồm phí thu hộ)
  total: number; // tổng tiền = trả trước + mỗi tháng × số tháng
  diff: number; // chênh lệch = tổng tiền − giá làm hồ sơ
}

/** Số nguyên không âm từ chuỗi người dùng gõ (bỏ dấu chấm, phẩy, chữ) */
export function digits(s: string): number {
  const v = Number(String(s || '').replace(/\D/g, ''));
  return Number.isFinite(v) ? v : 0;
}

/** Số thập phân từ chuỗi gõ (chấp nhận dấu phẩy: "0,8") */
export function decimal(s: string): number {
  const v = Number(String(s || '').replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(v) ? v : 0;
}

/** Trả trước: "30%" → 30% của giá làm hồ sơ; còn lại là số tiền. Trống thì 0đ. */
export function downAmount(raw: string, price: number): { amount: number; pct: number | null } {
  const t = String(raw || '').trim();
  if (!t) return { amount: 0, pct: null };
  if (t.includes('%')) {
    const pct = decimal(t);
    return { amount: Math.round((price * pct) / 100), pct };
  }
  return { amount: digits(t), pct: null };
}

/** Lỗi cần sửa trước khi in (chuỗi rỗng nếu đã đủ) */
export function installmentProblem(f: InstallmentForm): string {
  const price = digits(f.price);
  if (!price) return 'Nhập giá làm hồ sơ';
  const months = digits(f.months);
  if (!months) return 'Nhập số tháng trả góp';
  if (months > INSTALLMENT_MAX_MONTHS) return `Trả góp tối đa ${INSTALLMENT_MAX_MONTHS} tháng`;
  const { amount } = downAmount(f.down, price);
  if (amount > price) return 'Trả trước lớn hơn giá làm hồ sơ';
  return '';
}

/** Tính phiếu. Trả về null khi chưa đủ giá làm hồ sơ hoặc số tháng. */
export function calcInstallment(f: InstallmentForm): InstallmentResult | null {
  const price = digits(f.price);
  const months = digits(f.months);
  if (!price || !months) return null;
  const d = downAmount(f.down, price);
  const cashDown = Math.min(d.amount, price);
  // Trị giá gói VIP (nếu chọn) được thu cùng lúc với trả trước, nên trả trước hiển thị gồm cả gói
  const vip = f.vip ? digits(f.vipValue) : 0;
  const down = cashDown + vip;
  const rate = decimal(f.rate);
  const fee = digits(f.fee);
  // Số tiền trả góp chỉ tính trên phần trả trước bằng tiền hàng, không trừ gói VIP
  const principal = price - cashDown;
  const interest = Math.round((principal * rate * months) / 100);
  // Làm tròn lên tới đồng để tổng trả không thiếu
  const monthly = Math.ceil((principal + interest) / months) + fee;
  const total = down + monthly * months;
  return { price, down, downPct: d.pct, vip, rate, months, fee, principal, interest, monthly, total, diff: total - price };
}
