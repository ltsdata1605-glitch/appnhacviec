// Lần đăng nhập Google gần nhất không xong: ghi lại lý do để màn đăng nhập báo rõ và chỉ cách khắc phục
// (thay vì lặng lẽ quay về màn đăng nhập).

const KEY = 'nv-auth-problem';

export interface AuthProblem {
  code: string;
  at: number;
}

export function saveAuthProblem(code: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ code: code || 'unknown', at: Date.now() }));
  } catch {
    /* bỏ qua */
  }
}

export function clearAuthProblem() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Sự cố đăng nhập trong 15 phút qua (cũ hơn thì bỏ qua) */
export function recentAuthProblem(maxAge = 15 * 60000): AuthProblem | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null') as AuthProblem | null;
    return p && Date.now() - p.at < maxAge ? p : null;
  } catch {
    return null;
  }
}

const IPHONE_TIPS = [
  'Mở app bằng biểu tượng trên Màn hình chính, không mở link trong Zalo, Facebook.',
  'Ở trang Google, bấm Tiếp tục rồi chờ app tự mở lại. Đừng bấm dấu X.',
  'Cài đặt → Ứng dụng → Safari: tắt "Chặn tất cả cookie" và không dùng tab Riêng tư.',
];

/** Lời giải thích dễ hiểu theo mã lỗi */
export function authProblemText(code: string): { title: string; tips: string[] } {
  if (code === 'timeout' || code === 'auth/network-request-failed' || code === 'auth/timeout')
    return { title: 'Mạng chậm nên đăng nhập chưa xong', tips: ['Chuyển sang 4G hoặc wifi khác rồi bấm Thử lại.', 'Đợi trang Google tải xong hẳn rồi mới bấm Tiếp tục.'] };
  if (code === 'no-result' || code === 'lost-session')
    return { title: 'App chưa nhận được kết quả đăng nhập từ Google', tips: IPHONE_TIPS };
  if (code === 'auth/web-storage-unsupported' || code === 'auth/operation-not-supported-in-this-environment')
    return { title: 'Trình duyệt đang chặn lưu dữ liệu đăng nhập', tips: IPHONE_TIPS.slice(2).concat('Hoặc mở app bằng Safari / Chrome thay vì trình duyệt khác.') };
  if (code === 'auth/user-disabled') return { title: 'Tài khoản này đã bị khoá trong app', tips: ['Liên hệ quản lý siêu thị để mở lại.'] };
  if (code === 'auth/unauthorized-domain')
    return { title: 'Đang mở app sai địa chỉ', tips: ['Mở app bằng địa chỉ nhac-viec-90eb7.firebaseapp.com hoặc biểu tượng trên Màn hình chính.'] };
  if (code === 'auth/popup-blocked') return { title: 'Trình duyệt chặn cửa sổ đăng nhập', tips: ['Cho phép cửa sổ bật lên (pop-up) rồi thử lại.'] };
  return { title: 'Đăng nhập chưa xong', tips: ['Bấm Thử lại.', ...IPHONE_TIPS.slice(0, 2)] };
}
