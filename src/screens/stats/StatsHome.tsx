// Danh sách bảng thống kê: mỗi tính năng một ô, mở ra bảng riêng của tính năng đó.
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { Empty, Section } from '../../ui/controls';
import type { DuoIconName } from '../../ui/duoIcons';
import { QuickTile, type TileColor } from '../../ui/QuickTile';
import { FEATURES, type Feature } from '../../lib/perf';
import { StaffStatsScreen } from './StaffStats';

// Cùng biểu tượng, màu với nút của tính năng ở Tổng quan
const LOOK: Record<Feature, [DuoIconName, TileColor]> = {
  tasks: ['assign', 'blue'],
  '8nttt': ['camera', 'red'],
  price: ['tag', 'teal'],
  rollcall: ['attendance', 'indigo'],
  inventory: ['box', 'orange'],
  quiz: ['exam', 'pink'],
  library: ['library', 'orange'],
  sales: ['trend', 'teal'],
  cash: ['cash', 'green'],
  handover: ['handover', 'orange'],
  pmh: ['chat', 'green'],
  print: ['printer', 'purple'],
  check: ['checklist', 'green'],
  qr: ['qr', 'blue'],
  shift: ['calendar', 'indigo'],
  leave: ['dayoff', 'orange'],
};

/** uid: mở bảng của riêng một người, mỗi dòng một ngày */
export function StatsHomeScreen({ uid }: { uid?: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  if (!s.isManager)
    return (
      <Page title="Thống kê nhân viên" large={false}>
        <Empty icon="lock" title="Chỉ Quản lý xem được" />
      </Page>
    );
  return (
    <Page title={uid ? `Thống kê · ${d.nameOf(uid)}` : 'Thống kê nhân viên'} large={false}>
      <Section footer="Mỗi mục một bảng riêng, xem theo ngày, tuần, tháng hoặc khoảng ngày tự chọn, xuất ảnh gửi nhóm.">
        <div className="quick">
          {FEATURES.map((f) => (
            <QuickTile key={f.key} icon={LOOK[f.key][0]} color={LOOK[f.key][1]} label={f.label} onClick={() => nav.push(<StaffStatsScreen feature={f.key} uid={uid} />)} />
          ))}
        </div>
      </Section>
    </Page>
  );
}
