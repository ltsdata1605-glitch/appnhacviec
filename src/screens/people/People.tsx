import { useMemo, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, SkeletonList, SwipeRow, type SwipeAction } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { ROLE_LABEL } from '../../lib/constants';
import { matches } from '../../lib/text';
import { vnDate } from '../../lib/time';
import { enableUser } from '../../lib/actions';
import { roleLine, useActor } from '../shared';
import { contactSwipe } from '../profile/contactActions';
import { TaskEditor } from '../tasks/TaskEditor';
import { useDecide } from './decide';
import { PersonDetailScreen } from './PersonDetail';
import type { UserProfile } from '../../lib/types';

const CLOSED_KEY = 'nv-people-closed';

/** Danh sách nhân viên theo nhóm (tab Thêm › Nhân sự) */
export function PeopleScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const [q, setQ] = useState('');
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

  const { run } = useDecide();
  const disabled = d.members.filter((m) => m.status === 'disabled');
  // Thao tác vuốt: giao việc, gọi, nhắn Zalo cho nhân viên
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
  // Nhóm đang thu gọn, nhớ trên máy này
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  const toggle = (g: string) => {
    const next = closed.includes(g) ? closed.filter((x) => x !== g) : [...closed, g];
    setClosed(next);
    try {
      localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
    } catch {
      /* không nhớ được cũng không sao */
    }
  };
  const canEnable = (m: UserProfile) => s.isManager && (m.role !== 'manager' || s.isAdmin);

  return (
    <Page
      title="Nhân sự"
      kicker={s.store ? `${s.store.name} · Kho ${s.store.code}` : undefined}
      headerExtra={
        <div style={{ padding: '6px 16px 0' }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm nhân viên" />
        </div>
      }
    >
      {groups.length ? (
        groups.map(([g, list]) => {
          // Đang tìm thì luôn mở để thấy kết quả
          const open = !!q || !closed.includes(g);
          return (
            <section className="section pp-sec" key={g}>
              <button className="pp-head" aria-expanded={open} disabled={!!q} onClick={() => toggle(g)}>
                <span>{g}</span>
                <b className="tnum">{list.length}</b>
                {!q && <Icon name={open ? 'chevronUp' : 'chevronDown'} size={15} stroke={2.4} />}
              </button>
              {open && (
                <Group>
                  {list.map((m) => (
                    <SwipeRow key={m.uid} actions={memberSwipe(m)}>
                      <button className="cell pp-row" style={{ ['--sep-inset' as string]: '54px' }} onClick={() => nav.push(<PersonDetailScreen uid={m.uid} />)}>
                        <Avatar name={m.fullName} src={m.photoURL} size={30} />
                        <span className="pp-name ellipsis">{m.fullName}</span>
                        <span className="pp-sub ellipsis">{(m.role === 'pg' ? [m.brand] : [m.position && m.position !== ROLE_LABEL[m.role] ? m.position : '', m.userCode]).filter(Boolean).join(' · ')}</span>
                        {offToday.has(m.uid) ? (
                          <Pill sm color="gray">Off Phép</Pill>
                        ) : Object.values(m.permissions || {}).some(Boolean) && m.role !== 'manager' ? (
                          <Pill sm color="purple">Có quyền</Pill>
                        ) : null}
                      </button>
                    </SwipeRow>
                  ))}
                </Group>
              )}
            </section>
          );
        })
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
