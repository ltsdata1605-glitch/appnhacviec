// Trạng thái tự cập nhật, dùng chung cho tiến trình chính và giao diện.
export type UpdatePhase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'failed' | 'manual';

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  /** Số phiên bản mới, khi đã tìm thấy */
  version?: string;
  percent?: number;
  message?: string;
  lastCheckedAt?: number;
  /** False với bản chạy từ mã nguồn hoặc khi kiểm thử không có địa chỉ giả */
  enabled: boolean;
  /** Phiên bản trước đó, nếu lần mở này là ngay sau khi cập nhật */
  justUpdatedFrom?: string;
}
