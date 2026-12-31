// Kiểu dữ liệu dùng chung cho toàn ứng dụng.
// Mọi mốc thời gian lưu dạng số mili-giây (epoch ms); ngày lưu dạng chuỗi 'YYYY-MM-DD' theo giờ Việt Nam.

export type Role = 'manager' | 'staff' | 'pg';
export type UserStatus = 'pending' | 'active' | 'rejected' | 'disabled';
export type Chain = 'TGDD' | 'DMX' | 'TOPZONE';
export type ReportKind = '8nttt' | 'price';

export interface Permissions {
  deputy?: boolean; // Nhân viên uỷ quyền: toàn quyền như quản lý của kho (trừ duyệt / sửa tài khoản quản lý)
  assign?: boolean; // Giao việc cho bộ phận / toàn siêu thị, tạo điểm danh (giao việc cá nhân: mọi người đều được)
  cash?: boolean; // Xem toàn bộ lịch sử kiểm quỹ của kho
  library?: boolean; // Đăng thư viện
  review?: boolean; // Xem & chấm báo cáo ảnh
  approve?: boolean; // Duyệt nhân viên mới
  sales?: boolean; // Xem báo cáo khai thác, thống kê, xếp hạng toàn kho
}

export interface UserProfile {
  id: string; // = uid
  uid: string;
  email: string;
  photoURL?: string;
  fullName: string;
  userCode?: string; // User nội bộ (nhân viên, quản lý)
  brand?: string; // Hãng (PG)
  role: Role;
  status: UserStatus;
  storeCode: string;
  department?: string;
  position?: string; // Chức danh hiển thị (tuỳ chọn)
  phone?: string; // Số điện thoại / Zalo (tự sửa)
  birthDate?: string; // Ngày sinh YYYY-MM-DD (tự sửa)
  permissions?: Permissions;
  // Đăng ký quản lý cho kho chưa tồn tại
  storeName?: string;
  chain?: Chain;
  // Yêu cầu chuyển kho
  transferTo?: string | null;
  transferAt?: number | null;
  rejectReason?: string;
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
  updatedAt?: number;
}

export interface Store {
  id: string; // = mã kho
  code: string;
  name: string;
  chain: Chain;
  address?: string;
  location?: { lat: number; lng: number } | null;
  radius: number; // mét
  deadline: string; // 'HH:mm' — nộp sau giờ này tính trễ
  reminderTimes: string[]; // nhắc nhân viên chưa báo cáo
  digestTime: string; // tóm tắt đầu ngày
  quietStart: string;
  quietEnd: string;
  minPhotos: number;
  // Cài đặt riêng cho báo cáo Thay giá (trống = dùng mặc định 09:00, nhắc 08:00 & 08:30, 2 ảnh)
  priceDeadline?: string;
  priceReminderTimes?: string[];
  priceMinPhotos?: number;
  retentionDays: number;
  escalateMinutes: number;
  departments: string[];
  brands: string[];
  salesCatalog?: SalesGroup[]; // danh mục mặt hàng báo cáo khai thác (trống = mặc định)
  inventoryTemplates?: InventoryTemplate[]; // các kỳ kiểm kê mẫu (trống = 4 kỳ định kỳ tuần 1..4 mặc định)
  createdAt: number;
}

export interface Area {
  id: string;
  storeCode: string;
  kind?: ReportKind; // '8nttt' (mặc định nếu trống) hoặc 'price' (Thay giá)
  name: string;
  templateKey?: string; // khóa mẫu 8NTTT, ví dụ 'DMX:TIVI'
  criteria: string[];
  ownerUid?: string | null;
  /** Nhiều người phụ trách làm chung (dùng cho Thay giá; ownerUid giữ người đầu tiên để tương thích) */
  ownerUids?: string[];
  ownerSince?: string | null; // 'YYYY-MM-DD'
  backupUid?: string | null;
  minPhotos?: number | null;
  refPhotoUrl?: string | null;
  order: number;
  active: boolean;
  createdAt: number;
  createdDate: string;
}

export interface Photo {
  url: string;
  thumbUrl: string;
  path?: string;
  thumbPath?: string;
  capturedAt: number;
  hash?: string;
  w?: number;
  h?: number;
  kind?: 'video'; // video: url là video, thumbUrl là ảnh bìa
  mime?: string;
  dur?: number; // số giây
  device?: boolean; // chụp/quay bằng máy ảnh của điện thoại
  item?: string; // điểm danh: ảnh xác nhận của việc nào (id việc); không có là ảnh chung
}

// Chỉ lưu khoảng cách tới siêu thị và sai số, không lưu toạ độ (gửi ngoài siêu thị không lộ nơi ở của nhân viên).
// lat, lng chỉ có ở báo cáo cũ.
export interface GeoStamp {
  lat?: number;
  lng?: number;
  accuracy: number;
  distance: number | null; // mét tới siêu thị
}

export type ReviewResult = 'pass' | 'fail';

export interface Report {
  id: string; // `${storeCode}_${date}_${areaId}`
  storeCode: string;
  kind?: ReportKind; // '8nttt' (mặc định nếu trống) hoặc 'price' (Thay giá)
  date: string;
  areaId: string;
  areaName: string;
  uid: string;
  userName: string;
  /** Danh sách người cùng phụ trách khu vực tại thời điểm gửi (để đồng đội thấy đã báo cáo) */
  ownerUids?: string[];
  photos: Photo[];
  checks: boolean[]; // tự đánh giá theo từng tiêu chí
  note?: string;
  geo?: GeoStamp | null;
  submittedAt: number;
  attempt: number;
  previousPhotos?: Photo[];
  /** Kết quả chấm lần trước (để người chấm thấy lại lý do đã yêu cầu chụp lại) */
  previousReview?: Report['review'];
  review?: {
    result: ReviewResult;
    failed: number[]; // chỉ số tiêu chí không đạt
    note?: string;
    by: string;
    byName: string;
    at: number;
  } | null;
  suspect?: string | null; // cảnh báo nghi vấn (do máy chủ gắn)
  photosPurged?: boolean;
  /** Ảnh người chấm đánh dấu lỗi, theo số thứ tự ảnh ("0", "1"…) */
  marks?: Record<string, PhotoMark> | null;
  /** Ảnh đánh dấu lỗi của lần gửi trước (theo previousPhotos) */
  previousMarks?: Record<string, PhotoMark> | null;
}

/** Hình đánh dấu trên ảnh; toạ độ theo tỉ lệ khung ảnh (0..1) để vẽ lại đúng ở mọi cỡ */
export interface MarkShape {
  t: 'rect' | 'ellipse' | 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  c: string; // màu nét
}

/** Ảnh lỗi: ảnh báo cáo + hình đánh dấu + khung ghi chú (nhân viên, khu vực, giờ), lưu thành ảnh riêng */
export interface PhotoMark {
  url: string;
  thumbUrl: string;
  path: string;
  thumbPath: string;
  w: number;
  h: number;
  note: string;
  shapes: MarkShape[];
  by: string;
  byName: string;
  at: number;
}

// 'role': giao cho cả nhóm (Quản lý / Nhân viên AIO / PG). 'department': dữ liệu cũ, nay chỉ là nhãn, cả kho nhận.
export type TaskScope = 'personal' | 'role' | 'brand' | 'store' | 'department';
export type TaskStatus = 'open' | 'pending_review' | 'done' | 'returned';
export type Priority = 'normal' | 'high' | 'urgent';
export type CompletionMode = 'any' | 'each';

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  by?: string;
  at?: number;
}

export interface Activity {
  type: 'created' | 'seen' | 'done' | 'confirmed' | 'reopened' | 'submitted' | 'approved' | 'returned' | 'comment' | 'nudged' | 'edited';
  uid: string;
  name: string;
  at: number;
  note?: string;
}

export type TaskKind = 'task' | 'handover';

export interface Task {
  id: string;
  kind?: TaskKind; // 'handover' = việc bàn giao cuối ca
  handover?: { id: string; shift: string; fromUid: string; fromName: string; at: number } | null;
  mentions?: string[];
  storeCode: string;
  shared: boolean; // true nếu không phải việc cá nhân
  scope: TaskScope;
  assigneeUid?: string | null;
  assigneeName?: string | null;
  role?: Role | null; // nhóm đầu tiên (giữ cho bản app cũ)
  roles?: Role[] | null; // các nhóm được giao khi scope = 'role' (chọn được nhiều nhóm)
  label?: string | null; // nhãn phân loại công việc: Kho, Thu ngân, Trưng bày…
  department?: string | null; // dữ liệu cũ (nay coi như nhãn)
  brand?: string | null;
  groupId?: string | null;
  title: string;
  note?: string;
  priority: Priority;
  dueAt?: number | null;
  /** Việc hẹn giờ: đến lúc này mới hiện và báo cho người nhận (máy chủ báo xong thì xoá mốc này) */
  showAt?: number | null;
  remindBefore?: number | null; // phút
  checklist: ChecklistItem[];
  requirePhoto: boolean;
  requireApproval: boolean;
  completionMode: CompletionMode;
  status: TaskStatus;
  completions?: Record<string, number>; // chế độ 'each'
  seenBy?: Record<string, number>;
  photos?: Photo[];
  brief?: Photo[]; // ảnh mô tả lúc giao việc (chụp chỗ cần xử lý)
  photosPurged?: boolean; // ảnh đã tự xoá theo thời hạn lưu trữ
  completedBy?: string | null;
  completedByName?: string | null;
  completedAt?: number | null;
  activity: Activity[];
  templateId?: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt?: number;
  reminded?: { before?: boolean; due?: boolean; escalated?: boolean };
}

/** Mẫu việc hay dùng (không lặp lại): chạm là điền sẵn để giao */
export interface TaskPreset {
  id: string;
  storeCode: string;
  title: string;
  note?: string;
  scope: TaskScope;
  assigneeUids?: string[];
  role?: Role | null;
  roles?: Role[] | null;
  brand?: string | null;
  label?: string | null;
  priority: Priority;
  dueKey?: string | null; // '+60', '+180', '17:00', 'tmr09:00'… (xem quickTask.ts)
  remindBefore?: number | null;
  checklist: string[];
  requirePhoto: boolean;
  requireApproval: boolean;
  completionMode: CompletionMode;
  uses?: number;
  lastUsedAt?: number;
  createdBy: string;
  createdByName?: string;
  createdAt: number;
}

export interface Recurrence {
  type: 'daily' | 'weekly' | 'monthly';
  days?: number[]; // weekly: 1..7 (Thứ Hai = 1); monthly: 1..31
  time: string; // giờ hạn 'HH:mm'
}

export interface TaskTemplate {
  id: string;
  storeCode: string;
  title: string;
  note?: string;
  scope: TaskScope;
  assigneeUids?: string[];
  role?: Role | null;
  roles?: Role[] | null;
  label?: string | null;
  department?: string | null; // dữ liệu cũ (nay coi như nhãn)
  brand?: string | null;
  priority: Priority;
  checklist: string[];
  requirePhoto: boolean;
  requireApproval: boolean;
  completionMode: CompletionMode;
  remindBefore?: number | null;
  recurrence: Recurrence;
  active: boolean;
  lastGenerated?: string | null;
  createdBy: string;
  createdAt: number;
}

export type PostCategory = 'rules' | 'campaign' | 'policy' | 'process' | 'forms' | 'notice';

export interface Attachment {
  name: string;
  url: string;
  type: string;
  path?: string;
  size?: number;
}

export interface Post {
  id: string;
  storeCode: string;
  category: PostCategory;
  title: string;
  body: string;
  attachments: Attachment[];
  audience: { type: 'all' | 'department' | 'brand' | 'role'; value?: string | null };
  pinned: boolean;
  requireAck: boolean;
  version: number;
  acks: Record<string, { at: number; v: number; name: string }>;
  effectiveFrom?: string | null;
  expiresOn?: string | null;
  /** Hẹn giờ gửi: đến lúc này mới hiện và báo người nhận (máy chủ báo xong thì xoá mốc này) */
  showAt?: number | null;
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
}

/** Loại báo nghỉ: Off Phép tuần, Bận việc cá nhân, Off Nạp năng lượng, lý do khác */
export type LeaveKind = 'phep' | 'busy' | 'energy' | 'other';

export interface Leave {
  id: string;
  storeCode: string;
  uid: string;
  userName: string;
  date: string;
  reason?: string;
  kind?: LeaveKind;
  /** Câu chúc đã hiện khi báo nghỉ (để không lặp lại trong tháng) */
  wish?: string;
  /** Người làm báo cáo 8NTTT thay trong ngày nghỉ (bắt buộc chọn khi người nghỉ đang phụ trách khu vực) */
  substituteUid?: string | null;
  substituteName?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  createdBy: string;
  createdAt: number;
}

export type NotifyLevel = 'normal' | 'high' | 'urgent';

export interface AppNotification {
  id: string;
  uid: string; // người nhận
  storeCode: string;
  fromUid: string;
  fromName: string;
  title: string;
  body: string;
  link?: string; // ví dụ 'task:ID', 'report:ID', 'post:ID', 'people'
  level?: NotifyLevel; // mức độ: thường / ưu tiên cao / khẩn
  urgent?: boolean; // tương thích dữ liệu cũ (= level 'urgent')
  test?: boolean; // thông báo thử
  read: boolean;
  createdAt: number;
}

export interface AuditLog {
  id: string;
  storeCode: string;
  actorUid: string;
  actorName: string;
  action: string;
  targetUid?: string;
  targetName?: string;
  detail?: string;
  at: number;
}

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
}

// ---------------- Kiểm quỹ ----------------
export interface CashCount {
  id: string;
  storeCode: string;
  name: string; // tên lần kiểm, ví dụ "Ca sáng 25/11"
  counts: Record<string, number>; // mệnh giá → số tờ
  other: number; // kiểu cũ: tiền khác (xu, tiền lẻ) cộng vào tổng; bản mới luôn 0
  total: number; // tổng tiền đếm được (gồm cả tiền cá nhân đang để chung)
  sheets: number;
  /** Tiền cá nhân mang theo, đang nằm chung trong số tiền đếm được: trừ ra khi đối chiếu */
  personal?: number;
  /** Tiền quỹ đã cho mượn (không có trong số đếm được): cộng vào khi đối chiếu */
  lent?: number;
  expected: number | null; // số tiền đang giữ (theo sổ / hệ thống)
  diff: number | null; // (total - personal + lent) - expected
  note: string;
  mentions: string[];
  createdBy: string;
  createdByName: string;
  createdAt: number;
  date: string;
  /** Lần sửa gần nhất */
  editedAt?: number | null;
  editedBy?: string | null;
  editedByName?: string | null;
  /** Số liệu trước mỗi lần sửa (giữ 20 lần gần nhất) */
  edits?: CashEdit[];
}

export interface CashEdit {
  at: number;
  by: string;
  byName: string;
  total: number;
  personal: number;
  lent: number;
  expected: number | null;
  diff: number | null;
}

// ---------------- Điểm danh ----------------
export interface Media {
  type: 'image' | 'video' | 'link' | 'file';
  url: string;
  name?: string;
  path?: string;
  thumbUrl?: string;
}

export interface RollcallAudience {
  // all / everyone: mọi người đang làm trong kho, gồm cả quản lý (everyone là cách ghi cũ)
  type: 'all' | 'everyone' | 'department' | 'brand' | 'role' | 'people';
  value?: string | null;
  uids?: string[];
}

export interface RollcallItem {
  id: string;
  text: string;
  /** Link hướng dẫn của việc: người điểm danh bấm để mở */
  link?: string;
  /** Clip trong link nói về gì: máy chủ dựa vào đây để viết gợi ý bình luận */
  clip?: string;
  /** Phải gửi ảnh của chính việc này mới xác nhận được */
  requirePhoto?: boolean;
  /** Số ảnh tối thiểu khi bật requirePhoto (không có là 1) */
  minPhotos?: number | null;
}

export interface Rollcall {
  id: string;
  storeCode: string;
  title: string;
  body: string;
  media: Media[];
  items: RollcallItem[];
  audience: RollcallAudience;
  dueAt: number | null;
  /** Hẹn giờ gửi: đến lúc này mới hiện và báo người nhận (máy chủ báo xong thì xoá mốc này) */
  showAt?: number | null;
  remindBefore: number | null; // phút
  /** Lặp lại: máy chủ tạo một điểm danh mới cho mỗi kỳ (bản gốc giữ lịch này) */
  repeat?: Repeat | null;
  /** Ngày (VN) đã tạo kỳ lặp lại gần nhất: tránh tạo trùng trong một ngày */
  repeatDate?: string | null;
  /** Bản ghi do lịch lặp lại tạo: id của điểm danh gốc */
  seriesOf?: string | null;
  /** Nhắc lại người chưa xong mỗi chừng này phút (máy chủ gửi, tránh giờ yên lặng) */
  repeatMinutes?: number | null;
  /** Lần nhắc lại kế tiếp: máy chủ đọc để gửi rồi dời tiếp */
  repeatNextAt?: number | null;
  /** Người phụ trách: theo dõi, nhắc, đóng điểm danh; nhận báo cáo khi hết hạn và khi mọi người xong */
  owners?: string[];
  /** Bắt buộc gửi ảnh xác nhận mới được tính hoàn tất (tính cả ảnh của từng việc) */
  requirePhoto?: boolean;
  /** Tự kiểm tra ảnh đã gửi: mục nào bật thì ảnh phải đạt mục đó mới được tính */
  photoCheck?: Partial<Record<PhotoCheckKind, boolean>>;
  /** Số ảnh tối thiểu của cả điểm danh khi bật requirePhoto (không có là 1) */
  minPhotos?: number | null;
  /** Gợi ý bình luận: Claude viết sẵn cho mỗi người một câu ở từng link TikTok, Facebook */
  comments?: boolean;
  /** Đổi mốc này: máy chủ viết thêm cho người còn thiếu */
  commentsAsk?: number | null;
  /** Đổi mốc này: máy chủ viết lại tất cả, trừ việc đã tích */
  commentsFresh?: number | null;
  /** Kiểu cũ: tiến độ của mọi người nằm chung trong điểm danh. Bản mới lưu mỗi người một bản ghi rollcallProgress. */
  progress?: Record<string, { items: Record<string, number>; doneAt?: number | null; name: string }>;
  /** Ai đã hoàn tất, lúc nào: máy chủ cộng từ rollcallProgress (app không tự ghi) */
  doneBy?: Record<string, number>;
  mentions?: string[];
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
  closed?: boolean;
  closedAt?: number | null;
  closedByName?: string | null;
  reminded?: { before?: boolean; due?: boolean; allDone?: boolean };
}

/** date: đúng ngày mua · dup: không trùng ảnh · name: đúng tên người gửi */
export type PhotoCheckKind = 'date' | 'dup' | 'name';

/** Kết quả máy chủ kiểm tra một ảnh điểm danh (chỉ máy chủ ghi) */
export interface PhotoCheck {
  /** Đang kiểm tra (lúc bắt đầu) */
  run?: number;
  at?: number;
  /** wrong: ngày mua trong ảnh (seen) khác ngày gửi · none: không thấy ngày mua */
  date?: 'ok' | 'wrong' | 'none';
  seen?: string;
  /** other: trong ảnh là tên đồng nghiệp (who) · none: không thấy tên người gửi */
  name?: 'ok' | 'other' | 'none';
  who?: string;
  /** dup: trùng ảnh dupName đã gửi lúc dupAt ở điểm danh dupTitle */
  dup?: 'ok' | 'dup';
  dupUid?: string;
  dupName?: string;
  dupAt?: number;
  dupTitle?: string;
  /** Không mở được ảnh */
  error?: boolean;
}

/** Câu bình luận gợi ý của một người: rollcallComments/{rollcallId}_{uid} (máy chủ viết) */
export interface RollcallComments {
  id: string;
  rollcallId: string;
  storeCode: string;
  uid: string;
  /** id việc → câu bình luận */
  items: Record<string, string>;
  updatedAt: number;
}

/** Lượt viết gợi ý bình luận: rollcallCommentJobs/{rollcallId} */
export interface RollcallCommentJob {
  id: string;
  storeCode: string;
  state: 'queued' | 'running' | 'done' | 'error';
  at: number;
  made?: number;
  missing?: number;
  /** Việc chưa có mô tả clip nên câu chỉ nói chung chung */
  vague?: string[];
  error?: string | null;
}

/** Tiến độ điểm danh của một người: rollcallProgress/{rollcallId}_{uid} */
export interface RollcallProgress {
  id: string;
  rollcallId: string;
  storeCode: string;
  uid: string;
  name: string;
  items: Record<string, number>; // id việc → lúc xác nhận
  /** Ảnh xác nhận: ảnh chung và ảnh của từng việc (Photo.item); số ảnh tối đa xem photoRoom */
  photos?: Photo[];
  /** Máy chủ đã dọn ảnh theo thời hạn lưu (danh sách ảnh giữ lại để vẫn tính đã gửi ảnh) */
  photosPurged?: boolean;
  /** Kết quả tự kiểm tra từng ảnh, theo photoKey */
  checks?: Record<string, PhotoCheck>;
  /** Ảnh chưa đạt nhưng được quản lý / người phụ trách chấp nhận, theo photoKey */
  accepted?: Record<string, { uid: string; name: string; at: number }>;
  doneAt: number | null;
  rcCreatedAt: number; // để lọc theo thời gian cùng điểm danh
  updatedAt: number;
}

// ---------------- Báo cáo khai thác ----------------
export type SalesGroupKey = 'main' | 'priority' | 'accessory' | 'appliance' | 'vas';

export interface SalesItem {
  key: string; // a-z0-9_ — dùng làm khoá thống kê
  name: string;
  money?: boolean; // mọi mặt hàng đều nhập doanh thu (Tr); cờ giữ để đọc danh mục cũ
  hidden?: boolean;
}

export interface SalesGroup {
  key: SalesGroupKey;
  name: string;
  items: SalesItem[];
}

export interface SalesExtra {
  group: SalesGroupKey;
  name: string;
  amount?: number; // doanh thu (triệu) — mục thêm nhập tiền như các mặt hàng khác
  qty?: number; // báo cáo cũ nhập số lượng, chỉ để đọc lại
}

export interface SalesFlags {
  traGop: boolean;
  moVi: boolean;
  chienGia: boolean;
}

/** Một báo cáo khai thác = một đơn hàng */
export interface SalesReport {
  id: string;
  storeCode: string;
  uid: string;
  userName: string;
  userCode?: string | null;
  date: string; // ngày (giờ Việt Nam)
  createdAt: number;
  updatedAt: number;
  revenue: number; // triệu đồng
  revenueExpr: string; // phép tính đã nhập, ví dụ "5+3+4"
  flags: SalesFlags;
  slow?: { traGop: number; moVi: number }; // doanh thu trả góp / Ví, triệu đồng (báo cáo cũ không có)
  items: Record<string, number>; // khoá mặt hàng → số lượng
  amounts: Record<string, number>; // khoá mặt hàng tính tiền → triệu đồng
  extras: SalesExtra[];
  names: Record<string, string>; // khoá → tên lúc báo cáo (giữ đúng khi danh mục đổi tên)
  groupOf: Record<string, SalesGroupKey>; // khoá → nhóm lúc báo cáo
  groupQty: Partial<Record<SalesGroupKey, number>>;
  qty: number; // tổng số món
  note: string;
  mentions: string[];
  text: string; // nội dung tin đã tạo
}

/** Số liệu cộng dồn (máy chủ tính lại sau mỗi lần báo cáo thay đổi) */
export interface SalesAgg {
  id: string;
  storeCode: string;
  uid?: string;
  userName?: string;
  userCode?: string | null;
  date?: string;
  ym?: string;
  orders: number;
  rev100: number; // doanh thu × 100 (đơn vị 10.000đ) để cộng không sai số
  slow100?: number; // doanh thu trả góp + Ví × 100
  qty: number;
  groupQty: Partial<Record<SalesGroupKey, number>>;
  items: Record<string, number>;
  amounts100: Record<string, number>;
  names: Record<string, string>;
  flags: { traGop: number; moVi: number; chienGia: number };
  attach: { main: number; accessory: number; insurance: number; sim: number; vas: number; appliance?: number };
  updatedAt: number;
}

export interface SalesRanks {
  id: string;
  storeCode: string;
  ym: string;
  ranks: Record<string, number>; // uid → hạng doanh thu tháng
  total: number;
  updatedAt: number;
}

// ---------------- In phiếu qua máy in nhiệt ----------------
/** Máy in nhiệt gắn với laptop chạy app "Nhắc việc – Cầu nối in" */
export interface Printer {
  id: string;
  storeCode: string;
  name: string; // tên do quản lý đặt, ví dụ "Quầy thu ngân"
  createdBy: string;
  createdAt: number;
  updatedAt?: number;
  paired: boolean;
  pairedAt?: number;
  pairGen?: string;
  publicKey?: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  lastSeen?: number; // app Cầu nối báo mỗi phút
  deviceName?: string;
  platform?: string;
  appVersion?: string;
  osPrinter?: string; // máy in đang chọn trên laptop, ví dụ "EPSON TM-T82 Receipt"
  osPrinters?: string[]; // các máy in trên laptop, điện thoại chọn được khi in
  printerReady?: boolean;
}

export interface PrinterPairing {
  id: string; // mã 8 ký tự
  storeCode: string;
  printerId: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
}

/** Nội dung đã mã hoá (ECDH P-256 + HKDF-SHA256 + AES-GCM) */
export interface Sealed {
  v: 1;
  epk: { x: string; y: string };
  salt: string;
  iv: string;
  ct: string;
}

export type PrintJobStatus = 'queued' | 'printing' | 'done' | 'error';

export interface PrintJob {
  id: string;
  storeCode: string;
  printerId: string;
  kind: 'accountSlip' | 'salesReport' | 'cashCount';
  createdBy: string;
  createdByName: string;
  createdAt: number;
  /** Máy in trên laptop người in chọn (trống: máy in mặc định của laptop) */
  osPrinter?: string;
  status: PrintJobStatus;
  error?: string;
  updatedAt?: number;
  printedAt?: number;
  enc?: Sealed;
}

// ---------------- Kiểm kê (theo từng đợt) ----------------
/** Khu vực kiểm kê mẫu của kho (hỗ trợ nhiều người phụ trách làm chung) */
export interface InventoryArea {
  id: string;
  storeCode: string;
  name: string;
  ownerUids: string[];
  order: number;
  active: boolean;
  createdAt: number;
}

export interface InventorySessionArea {
  id: string;
  name: string;
  ownerUids: string[];
}

/** Kỳ kiểm kê mẫu (dùng lại mỗi tháng; có thể thêm/bớt nhóm hàng, đổi thời gian) */
export interface InventoryTemplate {
  id: string;
  title: string; // vd: "KK ĐỊNH KỲ TUẦN 1"
  weekOfMonth: number; // 1..4 (tuần thứ mấy trong tháng; 0 = không cố định)
  weekday: number; // 1 = Thứ 2, 2 = Thứ 3 (mặc định), ..., 7 = Chủ Nhật
  startTime: string; // 'HH:mm', mặc định '06:30'
  areas: string[]; // tên các nhóm hàng trong kỳ
}

/** Một đợt kiểm kê (quản lý mở khi có lịch kiểm kê định kỳ tuần/tháng/đột xuất) */
export interface InventorySession {
  id: string;
  storeCode: string;
  title: string;
  note?: string;
  /** Thời gian bắt đầu đợt kiểm kê (vd: Thứ 3 lúc 06:30) */
  startAt?: number | null;
  dueAt?: number | null;
  /** Hẹn giờ gửi: đến lúc này mới hiện và báo người nhận (máy chủ báo xong thì xoá mốc này) */
  showAt?: number | null;
  templateId?: string | null;
  areas: InventorySessionArea[];
  status: 'open' | 'closed';
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt?: number;
  closedAt?: number | null;
  closedByName?: string | null;
}

/** Ảnh chụp sản phẩm phát sinh kèm ghi chú (đã in khung ghi chú lên ảnh để quản lý xem và tải về) */
export interface InventoryIssuePhoto extends Photo {
  note: string;
}

/** Báo cáo kiểm kê của 1 khu vực trong 1 đợt: inventoryReports/{sessionId}_{areaId} */
export interface InventoryReport {
  id: string; // `${sessionId}_${areaId}`
  storeCode: string;
  sessionId: string;
  areaId: string;
  areaName: string;
  uid: string;
  userName: string;
  contributors?: { uid: string; name: string; at: number }[];
  /** Ảnh báo cáo chọn từ bộ sưu tập (không chụp trực tiếp) */
  photos: Photo[];
  /** Số lượng sản phẩm dư */
  surplus: number;
  /** Số lượng sản phẩm thiếu */
  shortage: number;
  /** Nội dung chưa xử lý và danh sách sản phẩm cần xử lý */
  note: string;
  /** true = Hoàn tất (đã kiểm tra lại các SP dư, thiếu), false = Chưa hoàn tất */
  completed: boolean;
  /** Ảnh chụp sản phẩm phát sinh + note ghi chú in sẵn trên ảnh */
  issuePhotos: InventoryIssuePhoto[];
  submittedAt: number;
  updatedAt: number;
  attempt: number;
  review?: {
    result: ReviewResult;
    note?: string;
    by: string;
    byName: string;
    at: number;
  } | null;
  previousReview?: InventoryReport['review'];
}

// ---------------- TEST CTKM ----------------
export type { QuizQuestion, QuizItem, QuizOption, QuizQType, QuizAnswers, QuizKeyEntry, QuizQuestionResult } from '../../functions/src/quizGrade';
import type { QuizQuestion as QQ, QuizAnswers as QA, StoredQuizItem as SQI, QuizQuestionResult as QR } from '../../functions/src/quizGrade';
import type { Repeat } from './repeat';

export interface QuizAudience {
  all: boolean;
  /** Nhóm theo personGroup(): "Quản lý", "Nhân viên AIO", "PG Samsung"... */
  groups: string[];
  uids: string[];
}

/** Bài test CTKM (thông tin chung; câu hỏi và đáp án nằm ở quizKeys, chỉ quản lý đọc) */
export interface Quiz {
  id: string;
  storeCode: string;
  title: string;
  /** Nội dung CTKM để nhân viên đọc trước khi làm */
  promo?: string;
  images?: string[];
  status: 'draft' | 'open' | 'closed';
  audience: QuizAudience;
  /** Người được giao (chốt khi mở bài test) */
  assignees: string[];
  passPct: number;
  /** 0 = không giới hạn */
  attemptsAllowed: number;
  /** Phút, 0 = không giới hạn */
  timeLimitMin: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  /** Hẹn giờ gửi: bài đã mở nhưng người được giao chưa thấy, chưa được báo cho đến lúc này (cũng là giờ bắt đầu làm bài) */
  openAt: number | null;
  dueAt: number | null;
  questionCount: number;
  totalPoints: number;
  createdBy: string;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
  publishedAt?: number | null;
  closedAt?: number | null;
  closedBy?: string | null;
  reminded?: { before?: boolean; open?: boolean };
  /** Lặp lại: máy chủ mở một bài test mới cùng đề cho mỗi kỳ */
  repeat?: Repeat | null;
  /** Ngày (VN) đã tạo kỳ lặp lại gần nhất */
  repeatDate?: string | null;
  /** Bản ghi do lịch lặp lại tạo: id của bài test gốc */
  seriesOf?: string | null;
}

/** Câu hỏi + đáp án của bài test: quizKeys/{quizId} */
export interface QuizKeyDoc {
  id: string;
  storeCode: string;
  /** Lưu dạng StoredQuizItem (đáp án ô trống không lồng mảng): đọc bằng decodeItems */
  items: SQI[];
}

/** Một lượt làm bài: quizAttempts/{quizId}_{uid}_{n} (máy chủ tạo và chấm) */
export interface QuizAttempt {
  id: string;
  quizId: string;
  storeCode: string;
  uid: string;
  name?: string;
  n: number;
  questions: QQ[];
  startedAt: number;
  deadlineAt: number | null;
  timeLimitMs?: number | null;
  answers: QA;
  cursor: number;
  flagged: string[];
  leftApp: number;
  savedAt: number;
  submittedAt: number | null;
  score?: number;
  total?: number;
  pct?: number;
  perQuestion?: Record<string, QR>;
  durationMs?: number;
  auto?: boolean;
}

/** Kết quả chung của một người với một bài test: quizResults/{quizId}_{uid} (máy chủ ghi) */
export interface QuizResult {
  id: string;
  quizId: string;
  storeCode: string;
  uid: string;
  attempts: number;
  started?: number;
  active?: string | null;
  bestPct?: number | null;
  bestScore?: number;
  total?: number;
  bestAttempt?: string;
  bestDurationMs?: number;
  bestLeftApp?: number;
  lastPct?: number;
  lastAt?: number;
  leftApp?: number;
  firstAt?: number;
  updatedAt?: number;
}
