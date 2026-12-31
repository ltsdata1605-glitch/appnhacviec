// Lối vào Thống kê nhân viên từ màn của từng tính năng (chỉ Quản lý thấy).
import { useSession } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Cell } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import type { Feature } from '../../lib/perf';
import { StaffStatsScreen } from './StaffStats';

export function StatsButton({ feature }: { feature: Feature }) {
  const s = useSession();
  const nav = useNav();
  if (!s.isManager) return null;
  return (
    <button className="glass-btn icon" aria-label="Thống kê theo nhân viên" onClick={() => nav.push(<StaffStatsScreen feature={feature} />)}>
      <Icon name="chart" size={20} />
    </button>
  );
}

/** Dạng một dòng trong danh sách, cho màn đã đủ nút trên thanh tiêu đề */
export function StatsCell({ feature }: { feature: Feature }) {
  const s = useSession();
  const nav = useNav();
  if (!s.isManager) return null;
  return <Cell icon="chart" iconColor="green" title="Thống kê nhân viên" sub="Ngày, tuần, tháng, chọn ngày · xuất ảnh" chevron onClick={() => nav.push(<StaffStatsScreen feature={feature} />)} />;
}
