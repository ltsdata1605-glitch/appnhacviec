import { useMemo, useRef, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, SkeletonList, SwipeRow, type SwipeAction } from '../../ui/controls';
import { ROLE_LABEL } from '../../lib/constants';
import { matches } from '../../lib/text';
import { dm, relative, vnDate } from '../../lib/time';
import { areasOfKind } from '../../lib/reports';
import { leaveSummary } from '../../lib/leaves';
import { approveLeaves, enableUser } from '../../lib/actions';
import { NavActions, roleLine, useActor } from '../shared';
import { contactSwipe } from '../profile/contactActions';
import { TaskEditor } from '../tasks/TaskEditor';
import { useDecide } from './decide';
import { PersonDetailScreen } from './PersonDetail';
import { AreasScreen } from './Areas';
import { InventoryAreasScreen } from '../inventory/InventoryAreas';
import { StoreSettingsScreen } from './StoreSettings';
import { PrintersScreen } from '../print/Printers';
import { LeaveWeekScreen } from './LeaveWeek';
import { LeavesScreen } from './Leaves';
import { AuditScreen } from './Audit';
import { AdminScreen } from '../admin/Admin';
import type { Leave, UserProfile } from '../../lib/types';

export function PeopleScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const [q, setQ] = useState('');
  const canApprove = s.can('approve');
  const today = vnDate();
  const offToday = useMemo(() => new Set(d.leaves.filter((l) => l.status === 'approved' && l.date === today).map((l) => l.uid)), [d.leaves, today]);

  const groups = useMemo(() => {
    const list = d.active.filter((m) => matches(`${m.fullName} ${m.userCode || ''} ${m.brand || ''} ${ROLE_LABEL[m.role]} ${m.email}`, q));
    const g = new Map<string, UserProfile[]>();
    list.forEach((m) => {
      const k = ROLE_LABEL[m.role];
      g.set(k, [...(g.get(k) || []), m]);
    });
    const order = [ROLE_LABEL.manager, ROLE_LABEL.staff, ROLE_LABEL.pg];
    return [...g.entries()].sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a[0].localeCompare(b[0], 'vi');
    });
  }, [d.active, q]);

  const disabled = d.members.filter((m) => m.status === 'disabled');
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

  // Thao tác vuốt: duyệt nhanh; giao việc, gọi, nhắn Zalo cho nhân viên
  const yesNo = (yes: string, onYes: () => void, onNo: () => void): SwipeAction[] => [
    { label: yes, icon: 'check', color: 'green', onClick: onYes },
    { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: onNo },
  ];
  const memberSwipe = (m: UserProfile): SwipeAction[] => [
    ...(s.can('assign') && m.uid !== actor.uid ? [{ label: 'Giao việc', icon: 'plus' as const, color: 'indigo', onClick: () => ui.sheet((c) => <TaskEditor close={c} presetAssignee={m.uid} />) }] : []),
    ...contactSwipe(m, actor.uid),
  ];
  const enable = (m: UserProfile) =>
    run(async () => {
      if (!(await ui.confirm(`Kích hoạt lại ${m.fullName}?`, 'Người này sẽ vào lại được dữ liệu của kho.', 'Kích hoạt'))) return;
      await enableUser(m, actor);
      ui.toast({ text: `Đã kích hoạt ${m.fullName}`, icon: 'check', color: 'green' });
    });
  const canEnable = (m: UserProfile) => s.isManager && (m.role !== 'manager' || s.isAdmin);

  return (
    <Page
      title="Nhân sự"
      kicker={s.store ? `${s.store.name} · Kho ${s.store.code}` : undefined}
      right={<NavActions />}
      headerExtra={
        <div style={{ padding: '6px 16px 0' }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm nhân viên" />
        </div>
      }
    >
      {!q && (d.pending.length > 0 || d.transfersIn.length > 0 || pendingLeaves.length > 0) && (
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

      {!q && s.isManager && (
        <Section>
          <Group>
            <Cell icon="grid" iconColor="teal" title="Khu vực 8NTTT" detail={areasOfKind(d.areas, '8nttt').filter((a) => a.active).length || undefined} chevron onClick={() => nav.push(<AreasScreen kind="8nttt" />)} />
            <Cell icon="tag" iconColor="orange" title="Khu vực Thay giá" detail={areasOfKind(d.areas, 'price').filter((a) => a.active).length || undefined} chevron onClick={() => nav.push(<AreasScreen kind="price" />)} />
            <Cell icon="box" iconColor="indigo" title="Khu vực Kiểm kê" detail={d.inventoryAreas.filter((a) => a.active).length || undefined} chevron onClick={() => nav.push(<InventoryAreasScreen />)} />
            <Cell icon="calendar" iconColor="orange" title="Lịch nghỉ" chevron onClick={() => nav.push(<LeavesScreen />)} />
            <Cell icon="chart" iconColor="green" title="Thống kê nghỉ" sub="Bảng nhân viên theo tuần, xuất ảnh" chevron onClick={() => nav.push(<LeaveWeekScreen />)} />
            <Cell icon="store" iconColor="blue" title="Cài đặt siêu thị" chevron onClick={() => nav.push(<StoreSettingsScreen />)} />
            <Cell icon="printer" iconColor="gray" title="Máy in phiếu" sub="In phiếu tài khoản cho khách" chevron onClick={() => nav.push(<PrintersScreen />)} />
            <Cell icon="list" iconColor="gray" title="Nhật ký hoạt động" chevron onClick={() => nav.push(<AuditScreen />)} />
            {s.isAdmin && <Cell icon="shieldCheck" iconColor="indigo" title="Quản trị hệ thống" sub="Duyệt quản lý, danh sách kho" chevron onClick={() => nav.push(<AdminScreen />)} />}
          </Group>
        </Section>
      )}

      {groups.length ? (
        groups.map(([g, list]) => (
          <Section key={g} title={g} small action={`${list.length}`}>
            <Group>
              {list.map((m) => (
                <SwipeRow key={m.uid} actions={memberSwipe(m)}>
                  <Cell
                    leading={<Avatar name={m.fullName} src={m.photoURL} size={40} />}
                    sepInset={68}
                    title={m.fullName}
                    sub={[m.role === 'pg' ? `PG ${m.brand}` : m.position || ROLE_LABEL[m.role], m.userCode].filter(Boolean).join(' · ')}
                    trailing={
                      offToday.has(m.uid) ? (
                        <Pill sm color="gray">Off Phép</Pill>
                      ) : Object.values(m.permissions || {}).some(Boolean) && m.role !== 'manager' ? (
                        <Pill sm color="purple">Có quyền</Pill>
                      ) : undefined
                    }
                    chevron
                    onClick={() => nav.push(<PersonDetailScreen uid={m.uid} />)}
                  />
                </SwipeRow>
              ))}
            </Group>
          </Section>
        ))
      ) : d.loading ? (
        <SkeletonList rows={4} />
      ) : (
        <Empty icon="people" title={q ? 'Không tìm thấy' : 'Chưa có nhân viên'} text={q ? undefined : 'Nhân viên đăng nhập Google và chọn mã kho này để gửi yêu cầu.'} />
      )}

      {!q && disabled.length > 0 && (
        <Section title="Đã vô hiệu hoá" small>
          <Group>
            {disabled.map((m) => (
              <SwipeRow key={m.uid} actions={canEnable(m) ? [{ label: 'Kích hoạt', icon: 'check', color: 'green', onClick: () => void enable(m) }] : []}>
                <Cell leading={<Avatar name={m.fullName} src={m.photoURL} size={36} />} sepInset={64} title={<span className="c2">{m.fullName}</span>} sub={roleLine(m)} chevron onClick={() => nav.push(<PersonDetailScreen uid={m.uid} />)} />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}
