import type { PostCategory, Priority, Role, Store, TaskScope } from './types';

export const APP_NAME = 'Nhắc việc';

/** Nhóm người dùng: mỗi người thuộc đúng một nhóm theo chức vụ */
export const ROLE_LABEL: Record<Role, string> = {
  manager: 'Quản lý',
  staff: 'Nhân viên AIO',
  pg: 'PG',
};

/** Nhóm bộ phận của một người để thống kê, điểm danh: theo chức vụ, PG tách theo hãng */
export function personGroup(u: { role: Role; brand?: string | null }): string {
  return u.role === 'pg' ? `PG ${u.brand || ''}`.trim() : ROLE_LABEL[u.role];
}

/** Nhãn phân loại công việc mặc định (lưu trong store.departments để giữ tương thích dữ liệu cũ) */
export const DEFAULT_DEPARTMENTS = ['Kho', 'Thu ngân', 'Trưng bày', 'Bán hàng', 'Giao lắp'];

/** Nhãn công việc của kho (bỏ các tên nhóm người dùng còn sót trong danh sách cũ) */
export function taskLabels(store: Pick<Store, 'departments'> | null | undefined): string[] {
  return (store?.departments || []).filter((x) => x && x !== 'Quản lý' && x !== 'PG');
}

export const DEFAULT_BRANDS = [
  'Samsung', 'LG', 'Sony', 'TCL', 'Panasonic', 'Toshiba', 'Aqua', 'Casper', 'Daikin',
  'Electrolux', 'Sharp', 'Xiaomi', 'Apple', 'Oppo', 'Vivo', 'Philips', 'Sunhouse',
];

export function defaultStore(code: string, name: string, chain: Store['chain']): Omit<Store, 'createdAt'> {
  return {
    id: code,
    code,
    name,
    chain,
    address: '',
    location: null,
    radius: 200,
    deadline: '21:00',
    reminderTimes: ['17:00', '20:00'],
    digestTime: '07:30',
    quietStart: '22:00',
    quietEnd: '06:00',
    minPhotos: 2,
    priceDeadline: '09:00',
    priceReminderTimes: ['08:00', '08:30'],
    priceMinPhotos: 2,
    retentionDays: 15, // ảnh báo cáo, ảnh xác nhận công việc tự xoá cuốn chiếu sau 15 ngày
    escalateMinutes: 30,
    departments: DEFAULT_DEPARTMENTS,
    brands: DEFAULT_BRANDS,
  };
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  normal: 'Thường',
  high: 'Cao',
  urgent: 'Khẩn',
};

export const SCOPE_LABEL: Record<TaskScope, string> = {
  personal: 'Cá nhân',
  role: 'Nhóm',
  department: 'Toàn siêu thị',
  brand: 'Theo hãng',
  store: 'Toàn siêu thị',
};

export const REMIND_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Không nhắc trước' },
  { value: 15, label: 'Trước 15 phút' },
  { value: 30, label: 'Trước 30 phút' },
  { value: 60, label: 'Trước 1 giờ' },
  { value: 180, label: 'Trước 3 giờ' },
  { value: 1440, label: 'Trước 1 ngày' },
];

export const POST_CATEGORIES: { key: PostCategory; label: string; icon: string; color: string }[] = [
  { key: 'notice', label: 'Thông báo', icon: 'megaphone', color: 'red' },
  { key: 'rules', label: 'Nội quy – quy định', icon: 'shield', color: 'indigo' },
  { key: 'campaign', label: 'Triển khai – CTKM', icon: 'tag', color: 'orange' },
  { key: 'policy', label: 'Chính sách', icon: 'doc', color: 'blue' },
  { key: 'process', label: 'Quy trình – hướng dẫn', icon: 'list', color: 'green' },
  { key: 'forms', label: 'Biểu mẫu', icon: 'paperclip', color: 'gray' },
];

export const PERMISSION_LABEL: { key: 'deputy' | 'assign' | 'library' | 'review' | 'approve' | 'cash' | 'sales'; label: string; desc: string }[] = [
  {
    key: 'deputy',
    label: 'Nhân viên uỷ quyền (quyền như quản lý)',
    desc: 'Làm được mọi việc của quản lý: phân công 8NTTT và Thay giá, khu vực, cài đặt siêu thị, nhân sự, cấp quyền, giao việc, chấm báo cáo… Không duyệt, sửa tài khoản quản lý.',
  },
  { key: 'assign', label: 'Giao việc nhóm, toàn siêu thị', desc: 'Giao việc cho nhóm, PG, toàn siêu thị, việc lặp lại và tạo điểm danh. Ai cũng giao được việc cá nhân.' },
  { key: 'cash', label: 'Xem kiểm quỹ toàn kho', desc: 'Xem lịch sử kiểm quỹ của mọi người trong kho' },
  { key: 'sales', label: 'Xem khai thác toàn kho', desc: 'Xem báo cáo khai thác, thống kê và xếp hạng của mọi người trong kho' },
  { key: 'review', label: 'Chấm báo cáo ảnh', desc: 'Xem toàn bộ ảnh 8NTTT, Thay giá và chấm Đạt/Không đạt' },
  { key: 'library', label: 'Đăng thư viện', desc: 'Đăng, sửa quy định và nội dung triển khai' },
  { key: 'approve', label: 'Duyệt nhân viên', desc: 'Duyệt nhân viên và PG mới của kho' },
];

export const MAX_PHOTOS = 6;
