// Ô tính năng trong lưới: icon hai tông màu trên nền nhạt cùng màu, tên bên dưới, số việc đang chờ ở góc.
import { DUO_ICONS, type DuoIconName } from './duoIcons';

export type TileColor = 'red' | 'orange' | 'green' | 'teal' | 'blue' | 'indigo' | 'purple' | 'pink' | 'gray';

/** Icon tính năng nằm trong khung bo góc. Hình là hằng số có sẵn trong app, không lấy từ người dùng. */
export function FeatureIcon({ icon, color }: { icon: DuoIconName; color: TileColor }) {
  return (
    <span className={`q-icon q-${color}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: DUO_ICONS[icon] }} />
    </span>
  );
}

export function QuickTile({ icon, color, label, badge, onClick }: { icon: DuoIconName; color: TileColor; label: string; badge?: number; onClick: () => void }) {
  return (
    <button onClick={onClick}>
      <FeatureIcon icon={icon} color={color} />
      {label}
      {!!badge && <span className="badge">{badge}</span>}
    </button>
  );
}
