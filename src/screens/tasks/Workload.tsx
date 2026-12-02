// Quản lý xem việc theo từng người: đang giữ bao nhiêu việc, quá hạn, tuần này xong bao nhiêu, đúng hạn bao nhiêu %.
import { useMemo, useState } from 'react';
import { useStoreData } from '../../state/session';
import { Icon } from '../../ui/Icon';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, Section, Segmented } from '../../ui/controls';
import { ROLE_LABEL } from '../../lib/constants';
import { now } from '../../lib/time';
import { sortTasks } from '../../lib/tasks';
import { workload, type Load } from '../../lib/workload';
import { nudgeTask } from '../../lib/actions';
import { TaskRow, useActor } from '../shared';
import { TaskDetailScreen } from './TaskDetail';
import { TaskEditor } from './TaskEditor';
import type { Role, UserProfile } from '../../lib/types';

const rateColor = (r: number | null) => (r === null ? 'gray' : r >= 90 ? 'green' : r >= 70 ? 'orange' : 'red');

export function WorkloadScreen() {
  const d = useStoreData();
  const nav = useNav();
  const [group, setGroup] = useState<'all' | Role>('all');
  const loads = useMemo(() => workload(d.tasks, d.active, now()), [d.tasks, d.active]);
  const list = loads.filter((l) => group === 'all' || d.byUid(l.uid)?.role === group);
  const totalOpen = list.reduce((a, l) => a + l.open.length, 0);
  const totalLate = list.reduce((a, l) => a + l.overdue, 0);
  const done = list.reduce((a, l) => a + l.done.length, 0);
  const ontime = list.reduce((a, l) => a + l.ontime, 0);

  return (
    <Page
      title="Việc theo nhân viên"
      large={false}
      headerExtra={
        <div className="header-pills">
          <Segmented
            value={group}
            onChange={setGroup}
            options={[
              { value: 'all', label: 'Tất cả' },
              { value: 'staff', label: 'AIO' },
              { value: 'pg', label: 'PG' },
              { value: 'manager', label: 'Quản lý' },
            ]}
          />
        </div>
      }
    >
      <Section>
        <div className="wl-kpis">
          <div className="wl-kpi">
            <b className="tnum">{totalOpen}</b>
            <span>Đang làm</span>
          </div>
          <div className={`wl-kpi${totalLate ? ' red' : ''}`}>
            <b className="tnum">{totalLate}</b>
            <span>Quá hạn</span>
          </div>
          <div className="wl-kpi">
            <b className="tnum">{done}</b>
            <span>Xong 7 ngày</span>
          </div>
          <div className={`wl-kpi ${rateColor(done ? Math.round((ontime / done) * 100) : null)}`}>
            <b className="tnum">{done ? `${Math.round((ontime / done) * 100)}%` : '—'}</b>
            <span>Đúng hạn</span>
          </div>
        </div>
      </Section>
      {list.length ? (
        <Section title="Từng người" small footer="Việc đang làm: việc giao đích danh và việc cả nhóm phải từng người xác nhận. Đúng hạn: tính trên việc xong trong 7 ngày qua.">
          <Group cards>
            {list.map((l) => {
              const p = d.byUid(l.uid)!;
              return (
                <Cell
                  key={l.uid}
                  leading={<Avatar name={p.fullName} src={p.photoURL} size={40} />}
                  sepInset={68}
                  title={p.fullName}
                  sub={
                    <span className="wl-sub">
                      <span>{l.open.length} đang làm</span>
                      {l.overdue > 0 && <span className="c-red semibold">{l.overdue} quá hạn</span>}
                      <span>{l.done.length} xong tuần này</span>
                    </span>
                  }
                  trailing={<Pill sm color={rateColor(l.rate)}>{l.rate === null ? 'Chưa có' : `${l.rate}% đúng hạn`}</Pill>}
                  onClick={() => nav.push(<PersonTasksScreen uid={l.uid} />)}
                />
              );
            })}
          </Group>
        </Section>
      ) : (
        <Empty icon="people" title="Chưa có ai trong nhóm này" />
      )}
    </Page>
  );
}

/** Việc của một người: đang làm (quá hạn lên đầu) và đã xong trong 7 ngày */
export function PersonTasksScreen({ uid }: { uid: string }) {
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const p = d.byUid(uid) as UserProfile | undefined;
  const l: Load | undefined = useMemo(() => (p ? workload(d.tasks, [p], now())[0] : undefined), [d.tasks, p]);
  if (!p || !l) return <Page title="Nhân viên" large={false}><Empty icon="person" title="Không tìm thấy" /></Page>;

  const nudgeAll = async () => {
    const ok = await ui.confirm(`Nhắc ${p.fullName}?`, `${l.open.length} việc đang làm${l.overdue ? `, ${l.overdue} việc quá hạn` : ''}.`, 'Gửi nhắc');
    if (!ok) return;
    for (const t of l.open) await nudgeTask(t, actor, [uid]);
    ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
  };

  return (
    <Page
      title={p.fullName}
      large={false}
      right={
        <button className="glass-btn icon prominent" aria-label={`Giao việc cho ${p.fullName}`} onClick={() => ui.sheet((close) => <TaskEditor close={close} presetAssignee={uid} />)}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      <div className="t-sub c2" style={{ padding: '0 20px' }}>
        {p.role === 'pg' ? `PG ${p.brand || ''}` : ROLE_LABEL[p.role]} · {l.rate === null ? 'chưa có việc xong tuần này' : `${l.rate}% đúng hạn (7 ngày)`}
      </div>
      <Section title={`Đang làm (${l.open.length})`} small action={l.open.length ? 'Nhắc' : undefined} onAction={nudgeAll}>
        {l.open.length ? (
          <Group cards>
            {sortTasks(l.open).map((t) => (
              <TaskRow key={t.id} task={t} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
            ))}
          </Group>
        ) : (
          <div className="card t-sub c2">Không có việc đang làm.</div>
        )}
      </Section>
      {l.done.length > 0 && (
        <Section title={`Đã xong 7 ngày (${l.done.length})`} small>
          <Group cards>
            {l.done.map((t) => (
              <TaskRow key={t.id} task={t} onOpen={() => nav.push(<TaskDetailScreen id={t.id} />)} />
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}
