// Tab Thêm của quản lý: các yêu cầu chờ duyệt và lưới mục quản lý (Nhân sự, khu vực, lịch nghỉ, cài đặt…).
import { useRef, useState, type ReactElement } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Group, Pill, Section, SwipeRow, type SwipeAction } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { ROLE_LABEL } from '../../lib/constants';
import { dm, relative } from '../../lib/time';
import { areasOfKind } from '../../lib/reports';
import { leaveSummary } from '../../lib/leaves';
import { approveLeaves } from '../../lib/actions';
import { NavActions, roleLine, useActor } from '../shared';
import { useDecide } from './decide';
import { PeopleScreen } from './People';
import { StatsHomeScreen } from '../stats/StatsHome';
import { AreasScreen } from './Areas';
import { InventoryAreasScreen } from '../inventory/InventoryAreas';
import { StoreSettingsScreen } from './StoreSettings';
import { PrintersScreen } from '../print/Printers';
import { LeaveWeekScreen } from './LeaveWeek';
import { LeavesScreen } from './Leaves';
import { AuditScreen } from './Audit';
import { AdminScreen } from '../admin/Admin';
import { LineLinkSheet } from '../linebot/LineBot';
import type { LineBotDoc } from '../../lib/lineBot';
import type { Leave, ReportKind, UserProfile } from '../../lib/types';

export function MoreScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const canApprove = s.can('approve');
  const pendingLeaves = d.leaves.filter((l) => l.status === 'pending');
  // Đơn chờ duyệt mới nhất: hộp hỏi có thể mở lâu, trong lúc đó đơn đã được người khác duyệt hoặc rút lại
  const latestLeaves = useRef<Leave[]>(pendingLeaves);
  latestLeaves.current = pendingLeaves;
  const [approvingAll, setApprovingAll] = useState(false);

  const { run, canReg, canTransfer, reg, transfer, leave: decide } = useDecide();

  // Quản lý mới của kho khác (Admin duyệt): ghi rõ mã kho để không nhầm với kho đang mở
  const regText = (u: UserProfile) =>
    [u.role === 'pg' ? `PG ${u.brand}` : ROLE_LABEL[u.role], u.role === 'pg' ? '' : u.userCode, u.storeCode === s.storeCode ? '' : `Kho ${u.storeCode}${u.chain ? ' (mới)' : ''}`].filter(Boolean).join(' · ');

  const onPending = async (u: UserProfile) => {
    if (u.role === 'manager' && !s.isAdmin) {
      ui.alert({ title: 'Chờ Admin duyệt', message: 'Tài khoản quản lý do Admin duyệt.' });
      return;
    }
    const v = await ui.actions(
      [
        { label: u.role === 'manager' && u.chain ? `Duyệt & tạo kho ${u.storeCode}` : 'Duyệt', value: 'ok', icon: 'check' },
        { label: 'Từ chối', value: 'no', icon: 'xmark', destructive: true },
      ],
      `${u.fullName} · ${regText(u)}`,
    );
    if (v) await reg(u, v === 'ok');
  };

  const onTransfer = async (u: UserProfile) => {
    if (u.role === 'manager' && !s.isAdmin) return;
    const v = await ui.actions(
      [
        { label: `Nhận vào kho ${s.storeCode}`, value: 'ok', icon: 'check' },
        { label: 'Từ chối', value: 'no', icon: 'xmark', destructive: true },
      ],
      `${u.fullName} xin chuyển từ kho ${u.storeCode}`,
    );
    if (v) await transfer(u, v === 'ok');
  };

  /** Duyệt một lượt mọi đơn xin nghỉ đang chờ. Chỉ duyệt đúng các đơn đã liệt kê trong hộp hỏi. */
  const approveAllLeaves = async () => {
    const asked = pendingLeaves;
    if (approvingAll || !(await ui.confirm(`Duyệt ${asked.length} đơn nghỉ?`, leaveSummary(asked), 'Duyệt tất cả'))) return;
    const waiting = new Map(latestLeaves.current.map((l) => [l.id, l]));
    const list = asked.flatMap((l) => waiting.get(l.id) || []);
    if (!list.length) return;
    setApprovingAll(true);
    await run(async () => {
      await approveLeaves(list, actor);
      ui.toast({ text: `Đã duyệt ${list.length} đơn nghỉ`, icon: 'check', color: 'green' });
    });
    setApprovingAll(false);
  };

  // Thao tác vuốt: duyệt nhanh
  const yesNo = (yes: string, onYes: () => void, onNo: () => void): SwipeAction[] => [
    { label: yes, icon: 'check', color: 'green', onClick: onYes },
    { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: onNo },
  ];
  const active = (kind: ReportKind) => areasOfKind(d.areas, kind).filter((a) => a.active).length;
  // Kho đã kết nối Bot LINE thì quản lý liên kết LINE của mình ở đây (nhân viên, PG: trong Tài khoản)
  const lineBot = useDoc<LineBotDoc>('lineBots', s.isManager ? s.storeCode : null);
  const canLinkLine = !!lineBot.data?.connected && s.profile?.status === 'active';
  const menu: { label: string; icon: IconName; color: string; count?: number; to?: () => ReactElement; open?: () => void }[] = [
    { label: 'Nhân sự', icon: 'people', color: 'blue', count: d.active.length, to: () => <PeopleScreen /> },
    { label: 'Khu vực 8NTTT', icon: 'grid', color: 'teal', count: active('8nttt'), to: () => <AreasScreen kind="8nttt" /> },
    { label: 'Khu vực Thay giá', icon: 'tag', color: 'orange', count: active('price'), to: () => <AreasScreen kind="price" /> },
    { label: 'Khu vực Kiểm kê', icon: 'box', color: 'indigo', count: d.inventoryAreas.filter((a) => a.active).length, to: () => <InventoryAreasScreen /> },
    { label: 'Lịch nghỉ', icon: 'calendar', color: 'orange', to: () => <LeavesScreen /> },
    { label: 'Thống kê nghỉ', icon: 'chart', color: 'green', to: () => <LeaveWeekScreen /> },
    { label: 'Thống kê nhân viên', icon: 'trend', color: 'blue', to: () => <StatsHomeScreen /> },
    { label: 'Cài đặt siêu thị', icon: 'store', color: 'blue', to: () => <StoreSettingsScreen /> },
    { label: 'Máy in phiếu', icon: 'printer', color: 'gray', to: () => <PrintersScreen /> },
    ...(canLinkLine ? [{ label: 'Liên kết LINE', icon: 'message' as const, color: 'green', open: () => ui.sheet((c) => <LineLinkSheet close={c} />) }] : []),
    { label: 'Nhật ký hoạt động', icon: 'list', color: 'gray', to: () => <AuditScreen /> },
    ...(s.isAdmin ? [{ label: 'Quản trị hệ thống', icon: 'shieldCheck' as const, color: 'indigo', to: () => <AdminScreen /> }] : []),
  ];

  return (
    <Page title="Thêm" kicker={s.store ? `${s.store.name} · Kho ${s.store.code}` : undefined} right={<NavActions />}>
      {(d.pending.length > 0 || d.transfersIn.length > 0 || pendingLeaves.length > 0) && (
        <Section title="Chờ duyệt" action={canApprove && pendingLeaves.length > 1 ? (approvingAll ? 'Đang duyệt…' : `Duyệt tất cả ${pendingLeaves.length} đơn nghỉ`) : undefined} onAction={() => void approveAllLeaves()}>
          <Group>
            {d.pending.map((u) => (
              <SwipeRow key={u.uid} actions={canReg(u) ? yesNo('Duyệt', () => void reg(u, true), () => void reg(u, false)) : []}>
                <Cell
                  leading={<Avatar name={u.fullName} src={u.photoURL} size={40} />}
                  sepInset={68}
                  title={u.fullName}
                  sub={`${regText(u)} · ${relative(u.createdAt)}`}
                  trailing={canReg(u) ? <Pill sm color="blue">Duyệt</Pill> : <Pill sm color="gray">Admin duyệt</Pill>}
                  onClick={() => onPending(u)}
                />
              </SwipeRow>
            ))}
            {d.transfersIn.map((u) => (
              <SwipeRow key={`t-${u.uid}`} actions={canTransfer(u) ? yesNo('Nhận', () => void transfer(u, true), () => void transfer(u, false)) : []}>
                <Cell
                  leading={<Avatar name={u.fullName} src={u.photoURL} size={40} />}
                  sepInset={68}
                  title={u.fullName}
                  sub={`Xin chuyển từ kho ${u.storeCode} · ${roleLine(u)}`}
                  trailing={<Pill sm color="purple">Chuyển kho</Pill>}
                  onClick={() => onTransfer(u)}
                />
              </SwipeRow>
            ))}
            {pendingLeaves.map((l) => (
              <SwipeRow key={l.id} actions={canApprove ? yesNo('Duyệt', () => void decide(l, true), () => void decide(l, false)) : []}>
                <Cell
                  icon="calendar"
                  iconColor="orange"
                  title={`${l.userName} xin nghỉ ${dm(l.date)}`}
                  sub={l.reason || undefined}
                  trailing={<Pill sm color="orange">Nghỉ</Pill>}
                  onClick={async () => {
                    const v = await ui.actions(
                      [
                        { label: 'Duyệt nghỉ', value: 'ok', icon: 'check' },
                        { label: 'Không duyệt', value: 'no', icon: 'xmark', destructive: true },
                      ],
                      `${l.userName} · ${dm(l.date)}`,
                    );
                    if (v) await decide(l, v === 'ok');
                  }}
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}

      {s.isManager && (
        <Section>
          <div className="pp-menu">
            {menu.map((m) => (
              <button key={m.label} onClick={() => (m.to ? nav.push(m.to()) : m.open?.())}>
                <span className={`cell-icon bg-${m.color}`}>
                  <Icon name={m.icon} size={19} stroke={2} />
                </span>
                {m.label}
                {!!m.count && <i className="tnum">{m.count}</i>}
              </button>
            ))}
          </div>
        </Section>
      )}
    </Page>
  );
}
