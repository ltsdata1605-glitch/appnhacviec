import { useEffect, useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, SearchBar, Section, Segmented, SwipeRow, type SwipeAction, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { addDays, vnDate } from '../../lib/time';
import { batchKey, collapseBatches, forMe, groupOf, hiddenFor, isActor, isOpen, labelOf, sortTasks, taskState, targetLabel, type TaskItem } from '../../lib/tasks';
import { matches } from '../../lib/text';
import { completeTask, deleteTask, deleteTasks, nudgeTask, nudgeTasks } from '../../lib/actions';
import { generateForToday } from '../../lib/recurring';
import { NavActions, TaskRow, useActor } from '../shared';
import { TaskDetailScreen } from './TaskDetail';
import { TaskEditor } from './TaskEditor';
import { QuickAssign } from './QuickAssign';
import { PresetsScreen } from './Presets';
import { WorkloadScreen } from './Workload';
import { DutyStatsScreen } from '../stats/DutyStats';
import { TemplatesScreen } from './Templates';
import { BatchRow, TaskBatchScreen } from './TaskBatch';
import type { Task, TaskTemplate } from '../../lib/types';

type StaffSeg = 'mine' | 'shared' | 'done';
type MgrSeg = 'open' | 'mine' | 'review' | 'done';

export function TaskListScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const me = s.profile;
  const manager = s.isManager;
  const canAssign = s.can('assign');
  const [seg, setSeg] = useState<StaffSeg | MgrSeg>(manager ? 'open' : 'mine');
  // Mở từ thông báo (ví dụ "Hôm nay của bạn") → chuyển sang đúng mục
  useEffect(() => {
    const on = (e: Event) => setSeg((e as CustomEvent<string>).detail as StaffSeg | MgrSeg);
    window.addEventListener('tasks:seg', on);
    return () => window.removeEventListener('tasks:seg', on);
  }, []);
  const [q, setQ] = useState('');
  const [lb, setLb] = useState<string | null>(null); // lọc theo nhãn

  // Quản lý: chạy bù việc lặp lại khi mở app
  const tpls = useWatch<TaskTemplate>('taskTemplates', s.storeCode && canAssign ? [['storeCode', '==', s.storeCode]] : null);
  useEffect(() => {
    if (!canAssign || tpls.loading || !tpls.data.length || !d.active.length) return;
    generateForToday(tpls.data, d.active, actor).catch((e) => console.warn('recurring', e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tpls.loading, tpls.data.length, d.active.length, canAssign]);

  const searched = d.tasks.filter((t) => matches(`${t.title} ${t.note || ''} ${targetLabel(t)} ${labelOf(t) || ''}`, q));
  const filtered = lb ? searched.filter((t) => labelOf(t) === lb) : searched;
  // Nhãn đang có trong danh sách (chỉ hiện hàng lọc khi có việc gắn nhãn)
  const usedLabels = useMemo(() => [...new Set(searched.map(labelOf).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'vi')), [searched]);

  const lists = useMemo(() => {
    const uid = me?.uid || '';
    if (manager) {
      return {
        mine: sortTasks(filtered.filter((t) => me && forMe(t, me, d.active) && isOpen(t, uid))),
        open: sortTasks(filtered.filter((t) => t.status === 'open' || t.status === 'returned')),
        review: sortTasks(filtered.filter((t) => t.status === 'pending_review')),
        done: sortTasks(filtered.filter((t) => t.status === 'done')).slice(0, 80),
      };
    }
    return {
      mine: sortTasks(filtered.filter((t) => me && forMe(t, me, d.active) && isOpen(t, uid))),
      shared: sortTasks(filtered.filter((t) => t.shared && (t.status === 'open' || t.status === 'returned') && !hiddenFor(t, uid) && !(me && forMe(t, me, d.active) && isOpen(t, uid)))),
      done: sortTasks(filtered.filter((t) => me && (forMe(t, me, d.active) || t.completedBy === uid) && !isOpen(t, uid))).slice(0, 80),
    };
  }, [filtered, me, manager]);

  const current = (lists as unknown as Record<string, Task[]>)[seg] || [];
  const open = (t: Task) => nav.push(<TaskDetailScreen id={t.id} />);
  const compose = () => ui.sheet((close) => <TaskEditor close={close} />);

  const swipe = (t: Task): SwipeAction[] => {
    const acts: SwipeAction[] = [];
    if (me && isActor(t, me) && isOpen(t, me.uid) && !t.requirePhoto)
      acts.push({ label: 'Xong', icon: 'check', color: 'green', onClick: () => completeTask(t, actor).then(() => ui.toast({ text: 'Đã hoàn tất', icon: 'check' })) });
    if (manager && t.status !== 'done') {
      acts.push({
        label: 'Nhắc',
        icon: 'bell',
        color: 'orange',
        onClick: async () => {
          const uids = t.scope === 'personal' ? [t.assigneeUid!] : groupOf(t, d.active).filter((m) => !(t.completions || {})[m.uid]).map((m) => m.uid);
          await nudgeTask(t, actor, uids);
          ui.toast({ text: 'Đã gửi nhắc', icon: 'bell', color: 'orange' });
        },
      });
    }
    if (manager || t.createdBy === me?.uid)
      acts.push({
        label: 'Xoá',
        icon: 'trash',
        color: 'red',
        onClick: async () => {
          if (await ui.confirm('Xoá công việc?', t.title, 'Xoá', true)) await deleteTask(t);
        },
      });
    return acts;
  };

  // Một lượt giao cho nhiều người: nhắc người chưa xong, xoá cả lượt
  const swipeBatch = (key: string): SwipeAction[] => {
    const all = d.tasks.filter((t) => batchKey(t) === key);
    const left = all.filter((t) => t.status === 'open' || t.status === 'returned');
    const acts: SwipeAction[] = [];
    if (left.length)
      acts.push({
        label: 'Nhắc',
        icon: 'bell',
        color: 'orange',
        onClick: async () => {
          await nudgeTasks(left, actor);
          ui.toast({ text: `Đã nhắc ${left.length} người`, icon: 'bell', color: 'orange' });
        },
      });
    if (manager || all[0]?.createdBy === me?.uid)
      acts.push({
        label: 'Xoá',
        icon: 'trash',
        color: 'red',
        onClick: async () => {
          if (await ui.confirm(`Xoá cả ${all.length} việc?`, `“${all[0]?.title}” sẽ bị xoá khỏi danh sách của ${all.length} người.`, 'Xoá tất cả', true)) await deleteTasks(all);
        },
      });
    return acts;
  };

  // Nhóm theo thời hạn
  const groups = useMemo(() => {
    if (seg === 'done') return [{ key: 'done', title: 'Đã hoàn tất', items: current }];
    if (seg === 'shared') {
      const m = new Map<string, Task[]>();
      current.forEach((t) => m.set(targetLabel(t), [...(m.get(targetLabel(t)) || []), t]));
      return [...m.entries()].map(([k, v]) => ({ key: k, title: k, items: v }));
    }
    const today = vnDate();
    const tomorrow = addDays(today, 1);
    const g: Record<string, Task[]> = { overdue: [], today: [], tomorrow: [], later: [], none: [] };
    current.forEach((t) => {
      if (taskState(t) === 'overdue') g.overdue.push(t);
      else if (!t.dueAt) g.none.push(t);
      else if (vnDate(t.dueAt) === today) g.today.push(t);
      else if (vnDate(t.dueAt) === tomorrow) g.tomorrow.push(t);
      else g.later.push(t);
    });
    const titles: Record<string, string> = { overdue: 'Quá hạn', today: 'Hôm nay', tomorrow: 'Ngày mai', later: 'Sắp tới', none: 'Không thời hạn' };
    return Object.entries(g)
      .filter(([, v]) => v.length)
      .map(([k, v]) => ({ key: k, title: titles[k], items: v }));
  }, [current, seg]);
  // Quản lý: việc giao cùng lúc cho nhiều người gộp thành một dòng
  const rowsOf = (items: Task[]): TaskItem[] => (manager && seg !== 'mine' ? collapseBatches(items) : items.map((task) => ({ kind: 'task' as const, task })));

  const lateIn = (k: string) => ((lists as unknown as Record<string, Task[] | undefined>)[k] || []).some((t) => taskState(t) === 'overdue');
  const dotFor = (k: string, n?: number) => (k === seg || !n ? false : lateIn(k) ? ('red' as const) : k === 'review' ? ('orange' as const) : false);
  const options = manager
    ? [
        { value: 'open' as const, label: 'Đang làm', count: lists.open?.length, dot: dotFor('open', lists.open?.length) },
        { value: 'mine' as const, label: 'Của tôi', count: lists.mine?.length, dot: dotFor('mine', lists.mine?.length) },
        { value: 'review' as const, label: 'Chờ duyệt', count: lists.review?.length, dot: dotFor('review', lists.review?.length) },
        { value: 'done' as const, label: 'Đã xong' },
      ]
    : [
        { value: 'mine' as const, label: 'Của tôi', count: lists.mine?.length, dot: dotFor('mine', lists.mine?.length) },
        { value: 'shared' as const, label: 'Toàn kho', count: lists.shared?.length, dot: dotFor('shared', lists.shared?.length) },
        { value: 'done' as const, label: 'Đã xong' },
      ];

  return (
    <Page
      title="Công việc"
      right={
        <>
          {(canAssign || s.profile?.status === 'active') && (
            <button className="glass-btn icon prominent" onClick={compose} aria-label="Giao việc mới">
              <Icon name="plus" size={22} stroke={2.4} />
            </button>
          )}
          <NavActions />
        </>
      }
      headerExtra={
        <div className="header-pills" style={{ display: 'grid', gap: 10 }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm công việc" />
          <Segmented value={seg as string} onChange={(v) => setSeg(v as StaffSeg | MgrSeg)} options={options as { value: string; label: string; count?: number; dot?: 'red' | 'orange' | false }[]} />
          {(usedLabels.length > 0 || lb) && (
            <div className="chip-row task-label-filter" role="group" aria-label="Lọc theo nhãn">
              <button className={`chip${!lb ? ' on' : ''}`} onClick={() => setLb(null)}>
                Mọi nhãn
              </button>
              {[...usedLabels, ...(lb && !usedLabels.includes(lb) ? [lb] : [])].map((x) => (
                <button key={x} className={`chip${lb === x ? ' on' : ''}`} onClick={() => setLb(lb === x ? null : x)}>
                  <Icon name="tag" size={13} stroke={2.2} />
                  {x}
                </button>
              ))}
            </div>
          )}
        </div>
      }
    >
      {seg !== 'done' && !q && s.profile?.status === 'active' && (
        <Section>
          <QuickAssign />
        </Section>
      )}

      {canAssign && seg !== 'done' && !q && (
        <Section>
          <Group>
            <Cell icon="repeat" iconColor="indigo" title="Việc lặp lại" sub="Checklist mở cửa, đóng ca, kiểm quỹ…" detail={tpls.data.filter((x) => x.active).length || undefined} chevron onClick={() => nav.push(<TemplatesScreen />)} />
            <Cell icon="star" iconColor="indigo" title="Mẫu việc hay dùng" sub="Chạm là giao, không phải nhập lại" chevron onClick={() => nav.push(<PresetsScreen />)} />
            {manager && <Cell icon="people" iconColor="blue" title="Việc theo nhân viên" sub="Ai đang giữ bao nhiêu việc, quá hạn, đúng hạn" chevron onClick={() => nav.push(<WorkloadScreen />)} />}
            {manager && <Cell icon="chart" iconColor="green" title="Thống kê công việc" sub="Đúng hạn, trễ, không hoàn tất theo nhân viên, nhóm" chevron onClick={() => nav.push(<DutyStatsScreen kind="task" />)} />}
          </Group>
        </Section>
      )}

      {groups.length === 0 && d.loading ? (
        <SkeletonList rows={4} />
      ) : groups.length === 0 ? (
        <Empty
          icon={seg === 'done' ? 'checklist' : 'check'}
          title={seg === 'done' ? 'Chưa có việc hoàn tất' : seg === 'review' ? 'Không có việc chờ duyệt' : q ? 'Không tìm thấy' : 'Không có việc cần làm'}
          text={seg !== 'done' && !q ? (canAssign ? 'Chạm nút + để giao việc cho cá nhân, nhóm hoặc toàn siêu thị.' : 'Chạm nút + để giao việc cho đồng nghiệp.') : undefined}
        />
      ) : (
        groups.map((g) => (
          <Section key={g.key} title={g.title} small action={`${g.items.length}`}>
            <Group cards>
              {rowsOf(g.items).map((it) =>
                it.kind === 'batch' ? (
                  <SwipeRow key={it.key} actions={swipeBatch(it.key)}>
                    <BatchRow batchId={it.key} onOpen={() => nav.push(<TaskBatchScreen batchId={it.key} />)} />
                  </SwipeRow>
                ) : (
                  <SwipeRow key={it.task.id} actions={swipe(it.task)}>
                    <TaskRow task={it.task} onOpen={() => open(it.task)} showTarget={manager || seg !== 'mine' || it.task.scope !== 'personal'} />
                  </SwipeRow>
                ),
              )}
            </Group>
          </Section>
        ))
      )}
    </Page>
  );
}
