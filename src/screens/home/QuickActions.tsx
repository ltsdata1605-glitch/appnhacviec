import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { useUI } from '../../ui/Overlay';
import { Section } from '../../ui/controls';
import { CashCountScreen } from '../cash/CashCount';
import { HandoverSheet } from '../handover/Handover';
import { RollcallListScreen, QuickTile } from '../rollcall/Rollcall';
import { myPendingRollcalls } from '../../lib/rollcall';
import { TaskEditor } from '../tasks/TaskEditor';
import { ReportsScreen } from '../reports/ReportsHome';
import { InventoryHomeScreen } from '../inventory/InventoryHome';
import { useInventoryBadge, useReportsBadge } from '../shared';
import { AccountSlipScreen } from '../print/AccountSlip';

/** Thao tác nhanh dùng hằng ngày */
export function QuickActions() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const pending = myPendingRollcalls(d.rollcalls, s.profile, d.rcMine).length;
  const reports = useReportsBadge('8nttt');
  const priceReports = useReportsBadge('price');
  const invBadge = useInventoryBadge();
  // Nhóm PG không dùng kiểm quỹ, bàn giao ca, giao việc
  const pg = !s.isManager && s.profile?.role === 'pg';
  return (
    <Section>
      <div className="quick">
        {!pg && <QuickTile icon="banknote" color="green" label="Kiểm quỹ" onClick={() => nav.push(<CashCountScreen />)} />}
        <QuickTile icon="camera" color="red" label="Báo cáo 8NTTT" badge={reports} onClick={() => nav.push(<ReportsScreen kind="8nttt" />)} />
        <QuickTile icon="tag" color="teal" label="Thay giá" badge={priceReports} onClick={() => nav.push(<ReportsScreen kind="price" />)} />
        <QuickTile icon="box" color="orange" label="Kiểm kê" badge={invBadge} onClick={() => nav.push(<InventoryHomeScreen />)} />
        {!pg && <QuickTile icon="handover" color="orange" label="Bàn giao ca" onClick={() => ui.sheet((c) => <HandoverSheet close={c} />)} />}
        <QuickTile icon="hand" color="indigo" label="Điểm danh" badge={pending} onClick={() => nav.push(<RollcallListScreen />)} />
        {!pg && <QuickTile icon="compose" color="blue" label="Giao việc" onClick={() => ui.sheet((c) => <TaskEditor close={c} />)} />}
        <QuickTile icon="printer" color="purple" label="In phiếu TK" onClick={() => nav.push(<AccountSlipScreen />)} />
      </div>
    </Section>
  );
}
