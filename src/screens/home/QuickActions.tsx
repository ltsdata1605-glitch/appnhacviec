import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { useUI } from '../../ui/Overlay';
import { Section } from '../../ui/controls';
import { QuickTile } from '../../ui/QuickTile';
import { CashCountScreen } from '../cash/CashCount';
import { HandoverSheet } from '../handover/Handover';
import { RollcallListScreen } from '../rollcall/Rollcall';
import { myPendingRollcalls } from '../../lib/rollcall';
import { TaskEditor } from '../tasks/TaskEditor';
import { ReportsScreen } from '../reports/ReportsHome';
import { InventoryHomeScreen } from '../inventory/InventoryHome';
import { useInventoryBadge, useReportsBadge } from '../shared';
import { AccountSlipScreen } from '../print/AccountSlip';
import { QuizHomeScreen } from '../quiz/QuizHome';
import { ScanHomeScreen } from '../scan/ScanScreens';
import { KiemHangScreen } from '../kiemhang/KiemHang';
import { LineBotScreen } from '../linebot/LineBot';
import { ToolsLinkScreen } from '../tools/ToolsLinkScreen';
import { StatsHomeScreen } from '../stats/StatsHome';
import { ShiftsScreen } from '../shifts/Shifts';
import { quizzesToDo } from '../../lib/quiz';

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
  const quizBadge = quizzesToDo(d.quizzes, d.quizResults, s.auth?.uid || '').length;
  // Nhóm PG không dùng kiểm quỹ, bàn giao ca, giao việc
  const pg = !s.isManager && s.profile?.role === 'pg';
  return (
    <Section>
      <div className="quick">
        {!pg && <QuickTile icon="cash" color="green" label="Kiểm quỹ" onClick={() => nav.push(<CashCountScreen />)} />}
        {!pg && <QuickTile icon="assign" color="blue" label="Giao việc" onClick={() => ui.sheet((c) => <TaskEditor close={c} />)} />}
        {!pg && <QuickTile icon="handover" color="orange" label="Bàn giao ca" onClick={() => ui.sheet((c) => <HandoverSheet close={c} />)} />}
        <QuickTile icon="camera" color="red" label="8NTTT" badge={reports} onClick={() => nav.push(<ReportsScreen kind="8nttt" />)} />
        <QuickTile icon="attendance" color="indigo" label="Điểm danh" badge={pending} onClick={() => nav.push(<RollcallListScreen />)} />
        <QuickTile icon="tag" color="teal" label="Thay giá" badge={priceReports} onClick={() => nav.push(<ReportsScreen kind="price" />)} />
        <QuickTile icon="box" color="orange" label="Kiểm kê" badge={invBadge} onClick={() => nav.push(<InventoryHomeScreen />)} />
        <QuickTile icon="printer" color="purple" label="In phiếu" onClick={() => nav.push(<AccountSlipScreen />)} />
        {!pg && <QuickTile icon="checklist" color="green" label="Kiểm hàng" onClick={() => nav.push(<KiemHangScreen />)} />}
        <QuickTile icon="qr" color="blue" label="Tạo - Quét QR" onClick={() => nav.push(<ScanHomeScreen />)} />
        <QuickTile icon="calendar" color="indigo" label="Phân ca" onClick={() => nav.push(<ShiftsScreen />)} />
        <QuickTile icon="exam" color="pink" label="Test CTKM" badge={quizBadge} onClick={() => nav.push(<QuizHomeScreen />)} />
        {s.isManager && <QuickTile icon="chat" color="green" label="Bot LINE" onClick={() => nav.push(<LineBotScreen />)} />}
        {s.isManager && <QuickTile icon="devices" color="teal" label="Giao Tools" onClick={() => nav.push(<ToolsLinkScreen />)} />}
        {s.isManager && <QuickTile icon="bars" color="orange" label="Thống kê NV" onClick={() => nav.push(<StatsHomeScreen />)} />}
      </div>
    </Section>
  );
}
