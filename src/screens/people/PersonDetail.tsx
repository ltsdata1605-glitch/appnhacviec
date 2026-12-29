import { StaffStatsScreen } from '../stats/StaffStats';
import { useMemo } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Loading, Section, Switch } from '../../ui/controls';
import { CHAIN_SHORT } from '../../lib/criteria';
import { PERMISSION_LABEL, ROLE_LABEL } from '../../lib/constants';
import { dm, dmy, monthRange, vnDate } from '../../lib/time';
import { inGroup } from '../../lib/tasks';
import { areaOwners, areasOfKind, personStats } from '../../lib/reports';
import { addLeave, deleteUserForever, disableUser, enableUser, saveArea, updateUser } from '../../lib/actions';
import { roleLine, useActor } from '../shared';
import { TaskEditor } from '../tasks/TaskEditor';
import { PersonTasksScreen } from '../tasks/Workload';
import { PersonReportsScreen } from '../reports/PersonReports';
import { useDecide } from './decide';
import { LeaveSheet } from './Leaves';
import type { Permissions, ReportKind, Role, UserProfile } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { birthText, cleanPhone, telLink, validBirth, validPhone, zaloLink } from '../../lib/contact';

export function PersonDetailScreen({ uid }: { uid: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const decide = useDecide();
  const inStore = d.byUid(uid);
  // Admin mở được cả hồ sơ người kho khác (quản lý mới đăng ký, xin chuyển kho): đọc thẳng hồ sơ đó
  const far = useDoc<UserProfile>('users', s.isAdmin ? uid : null);
  const u = inStore || far.data || undefined;
  const store = s.store;
  const ym = vnDate().slice(0, 7);
  const stats = useMemo(() => {
    if (!u || !store) return null;
    const { from, to } = monthRange(ym);
    return personStats([u], d.areas, d.reports, store, d.leaves, from, to, '8nttt').find((x) => x.uid === uid);
  }, [u, store, d.areas, d.reports, d.leaves, ym, uid]);
  const priceStats = useMemo(() => {
    if (!u || !store) return null;
    const { from, to } = monthRange(ym);
    return personStats([u], d.areas, d.reports, store, d.leaves, from, to, 'price').find((x) => x.uid === uid);
  }, [u, store, d.areas, d.reports, d.leaves, ym, uid]);

  if (!u)
    return (
      <Page title="Nhân viên" large={false}>
        {d.loading || far.loading ? <Loading /> : <Empty icon="person" title="Không tìm thấy" text="Người này không còn trong kho hoặc đã rút đăng ký." />}
      </Page>
    );

  // Người của kho khác: chỉ xem hồ sơ và duyệt, không giao việc / phân công khu vực của kho đang mở
  const foreign = u.storeCode !== s.storeCode;
  const manager = s.isManager && !foreign;
  const editable = s.isManager && (!foreign || s.isAdmin) && (u.role !== 'manager' || s.isAdmin) && u.uid !== s.auth?.uid;
  // Việc của nhóm người này, cộng việc người này đã hoàn tất thay nhóm khác
  const tasks = d.tasks.filter((t) => (inGroup(t, u) || t.completedBy === u.uid || !!t.completions?.[u.uid]) && t.createdAt >= Date.now() - 30 * 86400000);
  const tasksDone = tasks.filter((t) => t.status === 'done' || t.completions?.[u.uid]).length;
  const areas = areasOfKind(d.areas, '8nttt').filter((a) => areaOwners(a).includes(u.uid) || a.backupUid === u.uid);
  const priceAreas = areasOfKind(d.areas, 'price').filter((a) => areaOwners(a).includes(u.uid) || a.backupUid === u.uid);
  const edit = async (field: 'fullName' | 'userCode' | 'brand' | 'position', label: string) => {
    const v = await ui.prompt(label, undefined, label, 'Lưu', (u[field] as string) || '');
    if (v !== null) await updateUser(u, actor, { [field]: v.trim() }, `Sửa ${label.toLowerCase()}`);
  };

  const setRole = async () => {
    const options: Role[] = s.isAdmin ? ['staff', 'pg', 'manager'] : ['staff', 'pg'];
    const v = await ui.actions(options.map((r) => ({ label: ROLE_LABEL[r], value: r, icon: r === u.role ? 'check' : undefined })), 'Nhóm');
    if (!v || v === u.role) return;
    await updateUser(u, actor, { role: v as Role }, `Đổi nhóm thành ${ROLE_LABEL[v as Role]}`);
  };

  const setBrand = async () => {
    const v = await ui.actions((store?.brands || []).map((x) => ({ label: x, value: x, icon: x === u.brand ? 'check' : undefined })), 'Hãng');
    if (v) await updateUser(u, actor, { brand: v }, `Đổi hãng ${v}`);
  };

  const assignArea = async (kind: ReportKind) => {
    const list = areasOfKind(d.areas, kind).filter((a) => a.active);
    if (!list.length) {
      ui.toast({ text: kind === 'price' ? 'Chưa có khu vực Thay giá nào' : 'Chưa có khu vực 8NTTT nào', icon: 'warning', color: 'orange' });
      return;
    }
    const v = await ui.actions(
      list.map((a) => {
        const owners = areaOwners(a);
        const sub = owners.length ? ` · ${owners.map((id) => d.nameOf(id)).join(', ')}` : '';
        return { label: `${a.name}${sub}`, value: a.id, icon: owners.includes(u.uid) ? 'check' : undefined };
      }),
      `Giao khu vực ${kind === 'price' ? 'Thay giá' : '8NTTT'} cho ${u.fullName}`,
    );
    if (!v) return;
    if (kind === 'price') {
      const target = list.find((a) => a.id === v);
      const cur = areaOwners(target);
      const has = cur.includes(u.uid);
      const next = has ? cur.filter((x) => x !== u.uid) : [...cur, u.uid];
      await saveArea({ id: v, storeCode: u.storeCode, ownerUids: next, ownerUid: next[0] || null, ownerSince: next.length ? target?.ownerSince || vnDate() : null });
      ui.toast({ text: has ? 'Đã gỡ khỏi khu vực Thay giá' : 'Đã thêm vào nhóm phụ trách Thay giá', icon: 'check' });
      return;
    }
    await saveArea({ id: v, storeCode: u.storeCode, ownerUid: u.uid, ownerSince: vnDate() });
    ui.toast({ text: 'Đã phân công khu vực', icon: 'check' });
  };

  // Quyết định chờ xử lý: đăng ký mới, xin chuyển kho, xin nghỉ
  const canDecideReg = decide.canReg(u);
  const canDecideTransfer = decide.canTransfer(u);
  const myLeaves = d.leaves.filter((l) => l.uid === u.uid && decide.canLeave(l)).sort((a, b) => a.date.localeCompare(b.date));
  const isOffToday = d.leaves.some((l) => l.uid === u.uid && l.status === 'approved' && l.date === vnDate());
  // Quản lý đăng ký kho chưa có trên hệ thống: duyệt là tạo luôn kho đó
  const newStore = u.role === 'manager' && !!u.chain;

  const togglePerm = (k: keyof Permissions, v: boolean) => updateUser(u, actor, { permissions: { ...(u.permissions || {}), [k]: v } }, `${v ? 'Cấp' : 'Gỡ'} quyền ${PERMISSION_LABEL.find((p) => p.key === k)?.label.toLowerCase()}`);

  return (
    <Page title={u.fullName} large={false}>
      <div className="center" style={{ padding: '8px 20px 0' }}>
        <div style={{ display: 'inline-block' }}>
          <Avatar name={u.fullName} src={u.photoURL} size={84} />
        </div>
        <div className="t-title2 mt8">{u.fullName}</div>
        <div className="t-sub c2">{roleLine(u)}</div>
        <div className="t-foot c3" style={{ userSelect: 'text' }}>
          {u.email}
        </div>
        {u.status !== 'active' && <div className="pill red mt8">{u.status === 'disabled' ? 'Đã vô hiệu hoá' : u.status === 'pending' ? 'Chờ duyệt' : 'Bị từ chối'}</div>}
        {u.status === 'active' && isOffToday && <div className="pill gray mt8">Off Phép hôm nay</div>}
      </div>

      {/* Liên hệ nhanh: gọi hoặc nhắn Zalo; ngày sinh chỉ quản lý thấy */}
      {validPhone(u.phone || '') && (
        <div className="center" style={{ padding: '12px 20px 0' }}>
          <div className="t-sub c2">
            {cleanPhone(u.phone!)}
            {s.isManager && validBirth(u.birthDate || '') ? ` · Sinh ${birthText(u.birthDate)}` : ''}
          </div>
          <div className="row gap8 mt8" style={{ justifyContent: 'center' }}>
            <a className="btn tinted sm" href={telLink(u.phone!)}>
              <Icon name="phone" size={16} stroke={2} />
              Gọi
            </a>
            <a className="btn tinted sm" href={zaloLink(u.phone!)} target="_blank" rel="noopener">
              <Icon name="message" size={16} stroke={2} />
              Nhắn Zalo
            </a>
          </div>
        </div>
      )}

      {/* Việc chờ duyệt của người này (mở từ thông báo là xử lý được ngay) */}
      {canDecideReg && (
        <div className="decide-card">
          <div className="t-headline">Đăng ký mới · chờ duyệt</div>
          <div className="t-sub c2">
            {u.role === 'pg' ? `PG ${u.brand || ''}` : `${ROLE_LABEL[u.role]} · User ${u.userCode || '—'}`} · {newStore ? `đăng ký kho mới ${u.storeCode}${u.storeName ? ` · ${u.storeName}` : ''} (${CHAIN_SHORT[u.chain!]})` : `xin vào kho ${u.storeCode}`}
          </div>
          <div className="row gap8 mt12">
            <button className="btn grow" onClick={() => void decide.reg(u, true)}>
              {newStore ? 'Duyệt & tạo kho' : 'Duyệt'}
            </button>
            <button className="btn gray grow" onClick={() => void decide.reg(u, false)}>
              Từ chối
            </button>
          </div>
        </div>
      )}
      {u.status === 'pending' && !canDecideReg && u.role === 'manager' && <div className="decide-card t-sub c2">Tài khoản quản lý do Admin duyệt.</div>}
      {canDecideTransfer && (
        <div className="decide-card">
          <div className="t-headline">Xin chuyển kho</div>
          <div className="t-sub c2">
            Từ kho {u.storeCode} sang kho {u.transferTo}
          </div>
          <div className="row gap8 mt12">
            <button className="btn grow" onClick={() => void decide.transfer(u, true)}>
              Nhận vào kho {u.transferTo}
            </button>
            <button className="btn gray grow" onClick={() => void decide.transfer(u, false)}>
              Từ chối
            </button>
          </div>
        </div>
      )}
      {myLeaves.map((l) => (
        <div className="decide-card" key={l.id}>
          <div className="t-headline">Xin nghỉ ngày {dm(l.date)}</div>
          {l.reason && <div className="t-sub c2">{l.reason}</div>}
          <div className="row gap8 mt12">
            <button className="btn grow" onClick={() => void decide.leave(l, true)}>
              Duyệt nghỉ
            </button>
            <button className="btn gray grow" onClick={() => void decide.leave(l, false)}>
              Không duyệt
            </button>
          </div>
        </div>
      ))}

      {manager && u.status === 'active' && (
        <div className="row gap8" style={{ padding: '18px 16px 0' }}>
          <button className="btn tinted md grow" onClick={() => ui.sheet((c) => <TaskEditor close={c} presetAssignee={u.uid} />)}>
            Giao việc
          </button>
          <button className="btn tinted md grow" onClick={() => ui.sheet((c) => <LeaveSheet close={c} presetUid={u.uid} onSave={(l) => addLeave(l, actor, [])} />)}>
            Báo nghỉ
          </button>
        </div>
      )}

      <Section title="Thông tin" small>
        <Group>
          <Cell title="Họ tên" detail={u.fullName} chevron={editable} onClick={editable ? () => edit('fullName', 'Họ tên') : undefined} />
          {u.role !== 'pg' && <Cell title="User" detail={u.userCode || '—'} chevron={editable} onClick={editable ? () => edit('userCode', 'User') : undefined} />}
          <Cell title="Nhóm" detail={ROLE_LABEL[u.role]} chevron={editable} onClick={editable ? setRole : undefined} />
          <Cell title="Chức danh" detail={u.position || '—'} chevron={editable} onClick={editable ? () => edit('position', 'Chức danh') : undefined} />
          {u.role === 'pg' && <Cell title="Hãng" detail={u.brand || '—'} chevron={editable} onClick={editable ? setBrand : undefined} />}
          <Cell title="Mã kho" detail={u.storeCode} />
          {u.approvedAt && <Cell title="Ngày tham gia" detail={dmy(u.approvedAt)} />}
        </Group>
      </Section>

      {!foreign && (
        <>
          <Section title="Khu vực 8NTTT" small action={manager && u.status === 'active' ? 'Phân công' : undefined} onAction={() => assignArea('8nttt')}>
            <Group>
              {areas.length ? (
                areas.map((a) => <Cell key={a.id} icon="grid" iconColor="teal" title={a.name} detail={a.ownerUid === u.uid ? 'Phụ trách' : 'Dự phòng'} />)
              ) : (
                <Cell title={<span className="c2">Chưa phụ trách khu vực 8NTTT nào</span>} />
              )}
            </Group>
          </Section>

          <Section title="Khu vực Thay giá" small action={manager && u.status === 'active' ? 'Phân công' : undefined} onAction={() => assignArea('price')}>
            <Group>
              {priceAreas.length ? (
                priceAreas.map((a) => <Cell key={a.id} icon="tag" iconColor="orange" title={a.name} detail={areaOwners(a).includes(u.uid) ? 'Phụ trách' : 'Dự phòng'} />)
              ) : (
                <Cell title={<span className="c2">Chưa phụ trách khu vực Thay giá nào</span>} />
              )}
            </Group>
          </Section>
        </>
      )}

      {stats && !foreign && (
        <Section title="Tháng này" small>
          <Group>
            <Cell icon="camera" iconColor="green" title="8NTTT đúng giờ" detail={`${stats.ontime}/${stats.required}`} chevron onClick={() => nav.push(<PersonReportsScreen uid={u.uid} ym={ym} kind="8nttt" />)} />
            <Cell icon="warning" iconColor="red" title="Ngày thiếu 8NTTT" detail={stats.missingDays} />
            {priceStats && (priceStats.required > 0 || priceAreas.length > 0) && (
              <>
                <Cell icon="tag" iconColor="teal" title="Thay giá đúng giờ" detail={`${priceStats.ontime}/${priceStats.required}`} chevron onClick={() => nav.push(<PersonReportsScreen uid={u.uid} ym={ym} kind="price" />)} />
                <Cell icon="warning" iconColor="orange" title="Ngày thiếu Thay giá" detail={priceStats.missingDays} />
              </>
            )}
            <Cell icon="checklist" iconColor="blue" title="Việc hoàn tất (30 ngày)" detail={`${tasksDone}/${tasks.length}`} chevron={s.isManager} onClick={s.isManager ? () => nav.push(<PersonTasksScreen uid={u.uid} />) : undefined} />
            {s.isManager && <Cell icon="chart" iconColor="indigo" title="Thống kê mọi mục" sub="Từng ngày trong tuần, tháng · xuất ảnh" chevron onClick={() => nav.push(<StaffStatsScreen uid={u.uid} />)} />}
          </Group>
        </Section>
      )}

      {editable && u.role !== 'manager' && u.status === 'active' && (
        <Section
          title="Quyền bổ sung"
          small
          footer={
            u.permissions?.deputy
              ? 'Đang là Nhân viên uỷ quyền: có đủ mọi quyền như quản lý, các quyền lẻ bên dưới không cần bật riêng.'
              : 'Dành cho trưởng ca, người hỗ trợ quản lý. Bật "Nhân viên uỷ quyền" để người này làm mọi việc như quản lý. Quản lý luôn có đủ quyền.'
          }
        >
          <Group>
            {PERMISSION_LABEL.filter((p) => p.key === 'deputy' || !u.permissions?.deputy).map((p) => (
              <Cell key={p.key} title={p.label} sub={p.desc} trailing={<Switch checked={!!u.permissions?.[p.key]} onChange={(v) => togglePerm(p.key, v)} label={p.label} />} />
          ))}
          </Group>
        </Section>
      )}

      {editable && (
        <Section footer={u.status === 'disabled' ? undefined : 'Vô hiệu hoá giữ lại toàn bộ lịch sử báo cáo và công việc.'}>
          <Group>
            {u.status === 'disabled' ? (
              <Cell centered title="Kích hoạt lại" onClick={() => enableUser(u, actor)} />
            ) : (
              <Cell
                destructive
                centered
                title="Vô hiệu hoá"
                onClick={async () => {
                  if (await ui.confirm(`Vô hiệu hoá ${u.fullName}?`, 'Người này sẽ không truy cập được dữ liệu của kho.', 'Vô hiệu hoá', true)) {
                    await disableUser(u, actor);
                    ui.toast({ text: 'Đã vô hiệu hoá', icon: 'lock', color: 'gray' });
                  }
                }}
              />
            )}
            {s.isAdmin && (
              <Cell
                destructive
                centered
                title="Xoá vĩnh viễn"
                onClick={async () => {
                  if (!(await ui.confirm('Xoá vĩnh viễn?', 'Hồ sơ bị xoá hoàn toàn. Người này phải đăng ký lại nếu quay lại.', 'Tiếp tục', true))) return;
                  if (!(await ui.confirm(`Xác nhận xoá ${u.fullName}`, 'Thao tác này không thể hoàn tác.', 'Xoá', true))) return;
                  await deleteUserForever(u, actor);
                  nav.pop();
                }}
              />
            )}
          </Group>
        </Section>
      )}
    </Page>
  );
}
