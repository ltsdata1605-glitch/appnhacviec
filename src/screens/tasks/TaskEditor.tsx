import { useEffect, useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Check, Group, Section, Segmented, Switch } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PRIORITY_LABEL, REMIND_OPTIONS, ROLE_LABEL, SCOPE_LABEL, taskLabels } from '../../lib/constants';
import { groupOf, inGroup, isScheduled, labelOf, rolesOf, scheduleShowAt } from '../../lib/tasks';
import { addDays, fromInputs, vnDate, vnTime, WEEKDAY_SHORT } from '../../lib/time';
import { createTasks, markPresetUsed, releaseScheduled, savePreset, saveErrorText, saveTemplate, updateTaskFields } from '../../lib/actions';
import { fetchBlob } from '../../lib/download';
import { rollForward, sendAtProblem, sendAtText } from '../../lib/schedule';
import { SendTimeSection } from '../../ui/Schedule';
import { generateForToday, recurrenceText } from '../../lib/recurring';
import { dueChoices, dueFromKey, dueText, defaultDue, fillQuickTitle, quickTitleOf, type QuickTitle } from '../../lib/quickTask';
import { QuickTitles } from './QuickTitles';
import { BriefPicker, uploadBrief, type BriefItem } from './BriefPhotos';
import { api } from '../../lib/backend';
import { shortName } from '../../lib/text';
import { PersonPicker, useActor } from '../shared';
import { MentionInput } from '../../ui/Mention';
import type { Photo, Priority, Recurrence, Role, Task, TaskPreset, TaskScope, TaskTemplate } from '../../lib/types';

/** Điền sẵn từ mẫu việc hay dùng, từ thanh giao nhanh một dòng, hoặc nhân bản một việc */
export type EditorPreset = Partial<Omit<TaskPreset, 'id' | 'storeCode' | 'createdBy' | 'createdAt'>> & {
  dueAt?: number;
  presetId?: string;
  /** Việc gốc không có hạn chót */
  noDue?: boolean;
  /** Ảnh mô tả của việc gốc: chép thành ảnh mới (việc gốc bị xoá ảnh thì bản sao không mất ảnh) */
  brief?: Photo[];
  /** Nhân bản: tiêu đề màn soạn ghi "Nhân bản công việc" */
  copy?: boolean;
};

/** Nhân bản việc: giữ nội dung, người nhận, nhãn, checklist, yêu cầu; hạn đã qua thì dời sang hôm nay / ngày mai cùng giờ */
export function presetFromTask(t: Task, assigneeUids?: string[]): EditorPreset {
  return {
    copy: true,
    title: t.title,
    note: t.note || '',
    scope: t.scope === 'department' ? 'store' : t.scope,
    assigneeUids: assigneeUids || (t.assigneeUid ? [t.assigneeUid] : []),
    role: t.role || null,
    roles: t.roles || null,
    brand: t.brand || null,
    label: labelOf(t),
    priority: t.priority,
    dueAt: t.dueAt ? rollForward(t.dueAt) : undefined,
    noDue: !t.dueAt,
    remindBefore: t.remindBefore ?? null,
    checklist: t.checklist.map((c) => c.text),
    requirePhoto: !!t.requirePhoto,
    requireApproval: !!t.requireApproval,
    completionMode: t.completionMode || 'any',
    brief: t.brief || [],
  };
}

interface Props {
  close: () => void;
  task?: Task; // sửa việc
  template?: TaskTemplate; // sửa mẫu lặp lại
  copyTemplate?: boolean; // nhân bản mẫu lặp lại `template` thành mẫu mới
  forceRepeat?: boolean;
  presetAssignee?: string;
  preset?: EditorPreset;
  /** Gọi sau khi giao việc mới thành công (mã các việc đã tạo) */
  onSaved?: (ids: string[]) => void;
}

export function TaskEditor({ close, task, template: tplSrc, copyTemplate, forceRepeat, presetAssignee, preset, onSaved }: Props) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const editing = !!task;
  // Nhân bản việc lặp lại: điền sẵn từ mẫu gốc nhưng lưu thành mẫu mới
  const template = copyTemplate ? undefined : tplSrc;
  const tplCopy = copyTemplate ? tplSrc : undefined;
  const src = task || tplSrc || undefined;
  const pre = src ? undefined : preset;

  const [title, setTitle] = useState(src?.title || pre?.title || '');
  const [note, setNote] = useState(src?.note || pre?.note || '');
  // Việc cũ giao theo bộ phận: nay là việc toàn siêu thị có nhãn
  const [scope, setScope] = useState<TaskScope>(src ? (src.scope === 'department' ? 'store' : src.scope) : pre?.scope || 'personal');
  const [assignees, setAssignees] = useState<string[]>(
    tplSrc?.assigneeUids || (task?.assigneeUid ? [task.assigneeUid] : pre?.assigneeUids?.length ? pre.assigneeUids : presetAssignee ? [presetAssignee] : []),
  );
  // Giao cho một hoặc nhiều nhóm (Nhân viên AIO, PG, Quản lý)
  const [groups, setGroups] = useState<Role[]>(() => {
    const g = src ? rolesOf(src) : pre ? rolesOf({ role: pre.role, roles: pre.roles }) : [];
    return g.length ? g : ['staff'];
  });
  const labels = taskLabels(store);
  const [label, setLabel] = useState<string | null>(src ? labelOf(src) : pre?.label || null);
  const brands = useMemo(() => [...new Set([...d.active.filter((m) => m.role === 'pg' && m.brand).map((m) => m.brand!), ...store.brands])], [d.active, store.brands]);
  const [brand, setBrand] = useState<string>(src?.brand || pre?.brand || brands[0] || '');
  const [priority, setPriority] = useState<Priority>(src?.priority || pre?.priority || 'normal');
  // mặc định 3 giờ nữa (làm tròn 15 phút), buổi tối không quá 21:00, khuya thì 9:00 sáng mai; mẫu việc có mốc hạn riêng
  const initialDue = task?.dueAt ?? pre?.dueAt ?? (pre?.dueKey ? dueFromKey(pre.dueKey) : null) ?? defaultDue();
  const [hasDue, setHasDue] = useState(task ? !!task.dueAt : !pre?.noDue);
  const [dueDate, setDueDate] = useState(vnDate(initialDue));
  const [dueTime, setDueTime] = useState(tplSrc?.recurrence.time || vnTime(initialDue));
  // Chọn hạn bằng nút (1 giờ nữa, 17:00, Sáng mai…); "Chọn ngày giờ" mới mở ô ngày, giờ
  const choices = useMemo(() => dueChoices(), []);
  const [customDue, setCustomDue] = useState(!!task?.dueAt || (!!pre?.dueAt && !choices.some((c) => c.at === pre.dueAt)));
  const dueMs = fromInputs(dueDate, dueTime);
  const setDueAt = (at: number) => {
    setDueDate(vnDate(at));
    setDueTime(vnTime(at));
  };
  const [remind, setRemind] = useState<number | null>(src?.remindBefore ?? pre?.remindBefore ?? 30);
  const [checklist, setChecklist] = useState<string[]>(task ? task.checklist.map((c) => c.text) : tplSrc?.checklist || pre?.checklist || []);
  const [requirePhoto, setRequirePhoto] = useState(src?.requirePhoto || pre?.requirePhoto || false);
  const [requireApproval, setRequireApproval] = useState(src?.requireApproval || pre?.requireApproval || false);
  const [each, setEach] = useState((src?.completionMode || pre?.completionMode) === 'each');
  const [repeat, setRepeat] = useState<Recurrence['type'] | 'none'>(tplSrc ? tplSrc.recurrence.type : forceRepeat ? 'daily' : 'none');
  const [repeatDays, setRepeatDays] = useState<number[]>(tplSrc?.recurrence.days || [1, 2, 3, 4, 5, 6, 7]);
  // Hẹn giờ gửi: hạn ở ngày sau thì mặc định hẹn 07:00 ngày hạn (hoặc lúc nhắc trước hạn); người giao tự chọn giờ khác,
  // hoặc tắt để gửi ngay. Việc đang hẹn khi sửa: đổi giờ hoặc tắt để gửi ngay. Việc đã gửi thì không hẹn lại.
  const plannedShow = !task && repeat === 'none' && hasDue ? scheduleShowAt(dueMs, remind) : null;
  const wasPending = !!task && isScheduled(task);
  const [sendPick, setSendPick] = useState<number | null | undefined>(wasPending ? task!.showAt! : undefined);
  const showAtEff = repeat !== 'none' ? null : sendPick === undefined ? plannedShow : sendPick;
  const sendProblem = sendAtProblem(showAtEff, hasDue ? dueMs : null);
  const [busy, setBusy] = useState(false);
  const [idSeed] = useState(() => api().newId());
  const [brief, setBrief] = useState<BriefItem[]>([]);
  // Nhân bản: tải ảnh mô tả của việc gốc về máy để giao kèm như ảnh mới
  const [copying, setCopying] = useState(!!pre?.brief?.length);
  useEffect(() => {
    const photos = pre?.brief || [];
    if (!photos.length) return;
    let live = true;
    (async () => {
      const got: BriefItem[] = [];
      let miss = 0;
      for (const [i, p] of photos.entries()) {
        try {
          const [blob, thumb] = await Promise.all([fetchBlob(p.url), fetchBlob(p.thumbUrl || p.url)]);
          got.push({ key: `copy${i}_${idSeed}`, blob, thumb, preview: URL.createObjectURL(thumb) });
        } catch {
          miss++;
        }
      }
      if (!live) return got.forEach((x) => URL.revokeObjectURL(x.preview));
      if (got.length) setBrief((b) => [...got, ...b]);
      setCopying(false);
      if (miss) ui.toast({ text: `Không chép được ${miss} ảnh mô tả`, icon: 'photo', color: 'orange' });
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const canBroad = s.can('assign'); // giao cho nhóm / hãng / toàn siêu thị, việc lặp lại
  const canRepeat = !editing && canBroad;
  // Không có quyền giao việc nhóm: mẫu giao nhóm chuyển thành giao cá nhân
  if (!canBroad && scope !== 'personal' && !editing) setScope('personal');

  // Mẫu việc hay dùng: chạm là điền sẵn; mẫu dùng nhiều lên đầu
  const fresh = !editing && !template && !tplCopy && !forceRepeat;
  const presetsW = useWatch<TaskPreset>('taskPresets', fresh && s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const presets = useMemo(() => [...presetsW.data].sort((a, b) => (b.uses || 0) - (a.uses || 0) || a.title.localeCompare(b.title, 'vi')), [presetsW.data]);
  const [used, setUsed] = useState<Pick<TaskPreset, 'id' | 'uses'> | null>(pre?.presetId ? { id: pre.presetId, uses: pre.uses } : null);
  const dueKeyNow = !customDue ? choices.find((c) => c.at === dueMs)?.key || null : null;
  const applyPreset = (p: TaskPreset) => {
    setTitle(p.title);
    setNote(p.note || '');
    setScope(canBroad ? p.scope : 'personal');
    setAssignees(p.assigneeUids || []);
    if (rolesOf(p).length) setGroups(rolesOf(p));
    if (p.brand) setBrand(p.brand);
    setLabel(p.label || null);
    setPriority(p.priority);
    const at = p.dueKey ? dueFromKey(p.dueKey) : null;
    if (at) {
      setHasDue(true);
      setDueAt(at);
      setCustomDue(false);
    }
    setRemind(p.remindBefore ?? 30);
    setChecklist(p.checklist || []);
    setRequirePhoto(!!p.requirePhoto);
    setRequireApproval(!!p.requireApproval);
    setEach(p.completionMode === 'each');
    setUsed({ id: p.id, uses: p.uses });
  };
  // Tiêu đề nhanh: điền tiêu đề kèm ngày và hạn chót. Việc lặp lại thì không kèm ngày (mỗi kỳ là một ngày khác)
  const quick = quickTitleOf(title);
  const applyQuickTitle = (q: QuickTitle) => {
    const f = fillQuickTitle(q);
    setTitle(repeat === 'none' ? f.title : q.name);
    setHasDue(true);
    setDueAt(f.dueAt);
    setCustomDue(!choices.some((c) => c.at === f.dueAt));
    if (repeat === 'none' && f.tomorrow) ui.toast({ text: `Đã qua ${q.due}: đặt ngày và hạn sang ngày mai`, icon: 'clock', color: 'orange' });
  };
  const saveAsPreset = async () => {
    const name = await ui.prompt('Lưu thành mẫu việc', 'Lần sau chạm vào mẫu là điền sẵn người nhận, hạn, nhãn, checklist.', 'Tên mẫu', 'Lưu', quick ? quick.name : title.trim());
    if (!name?.trim()) return;
    try {
      await savePreset(
        {
          storeCode: store.code,
          title: name.trim(),
          note: note.trim(),
          scope,
          assigneeUids: scope === 'personal' ? assignees : [],
          role: scope === 'role' ? groups[0] : null,
          roles: scope === 'role' ? groups : null,
          brand: scope === 'brand' ? brand : null,
          label,
          priority,
          dueKey: hasDue ? dueKeyNow || (quick?.due === dueTime ? quick.due : null) : null,
          remindBefore: remind,
          checklist: checklist.filter((x) => x.trim()),
          requirePhoto,
          requireApproval,
          completionMode: each ? 'each' : 'any',
        },
        actor,
      );
      ui.toast({ text: `Đã lưu mẫu “${name.trim()}”`, icon: 'star', color: 'indigo' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được mẫu', message: saveErrorText(e) });
    }
  };
  // Tóm tắt trước khi giao: ai nhận, hạn khi nào, khi nào gửi, cần gì khi hoàn tất
  const audience = useMemo(() => {
    if (scope === 'personal') return { list: d.active.filter((u) => assignees.includes(u.uid)), empty: false };
    const t = { scope, roles: groups, role: groups[0] || null, brand } as unknown as Task;
    // Nhóm / hãng chưa có ai thì cả kho thấy việc (giống lúc hiện việc), nên nói rõ trong tóm tắt
    return { list: groupOf(t, d.active), empty: scope !== 'store' && !d.active.some((m) => m.status === 'active' && inGroup(t, m)) };
  }, [scope, assignees, groups, brand, d.active]);
  const summary = useMemo(() => {
    const names = audience.list.map((u) => u.fullName);
    const who =
      scope === 'personal'
        ? names.length
          ? `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` và ${names.length - 3} người khác` : ''}`
          : 'Chưa chọn người nhận'
        : scope === 'role'
          ? `Nhóm ${groups.map((g) => ROLE_LABEL[g]).join(', ') || '—'}`
          : scope === 'brand'
            ? `PG hãng ${brand || '—'}`
            : 'Toàn siêu thị';
    const whoSub =
      scope === 'personal'
        ? names.length > 1
          ? `${names.length} người, mỗi người một việc riêng`
          : names.length
            ? 'Một việc riêng cho người này'
            : 'Chạm “Nhân viên” ở trên để chọn'
        : `${audience.empty ? `${scope === 'brand' ? 'Hãng này chưa có PG' : 'Nhóm chưa có ai'} nên cả kho (${audience.list.length} người) thấy việc` : `${audience.list.length} người được báo`}${each ? ', mỗi người tự xác nhận' : ', một người làm là xong'}`;
    const remindLabel = REMIND_OPTIONS.find((o) => o.value === remind)?.label;
    const when =
      repeat !== 'none'
        ? recurrenceText({ recurrence: { type: repeat, days: repeatDays, time: dueTime } })
        : hasDue
          ? `Hạn ${dueText(dueMs)}`
          : 'Không có hạn chót';
    const whenSub = [
      repeat === 'none' ? (showAtEff ? `Gửi lúc ${sendAtText(showAtEff)}` : 'Gửi ngay khi bấm Giao') : 'Tự tạo việc mỗi kỳ lặp',
      (hasDue || repeat !== 'none') && remind ? remindLabel?.toLowerCase().replace(/^trước/, 'nhắc trước') : '',
      priority !== 'normal' ? `ưu tiên ${PRIORITY_LABEL[priority].toLowerCase()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const needs = [
      checklist.filter((x) => x.trim()).length ? `${checklist.filter((x) => x.trim()).length} bước checklist` : '',
      requirePhoto ? 'chụp ảnh khi xong' : '',
      requireApproval && (scope === 'personal' || !each) ? 'quản lý duyệt' : '',
    ].filter(Boolean);
    return { who, whoSub, when, whenSub, needs };
  }, [audience, scope, groups, brand, each, remind, repeat, repeatDays, dueTime, hasDue, dueMs, showAtEff, priority, checklist, requirePhoto, requireApproval]);

  const valid =
    title.trim().length >= 2 &&
    (scope !== 'personal' || assignees.length > 0) &&
    (scope !== 'role' || groups.length > 0) &&
    (scope !== 'brand' || !!brand) &&
    (repeat === 'none' || repeat === 'daily' || repeatDays.length > 0);

  // Chạm tên là chọn: người mình hay giao gần đây lên trước, "Tôi" cho việc của mình
  const often = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of d.tasks) if (t.createdBy === actor.uid && t.scope === 'personal' && t.assigneeUid) n.set(t.assigneeUid, (n.get(t.assigneeUid) || 0) + 1);
    const names = d.active.map((m) => shortName(m.fullName));
    return d.active
      .map((m, i) => ({ uid: m.uid, name: m.fullName, n: n.get(m.uid) || 0, short: m.uid === actor.uid ? 'Tôi' : names.filter((x) => x === names[i]).length > 1 ? m.fullName.trim().split(/\s+/).slice(-2).join(' ') : names[i] }))
      // Người không có quyền giao cho nhóm thường tạo việc cho chính mình
      .sort((a, b) => (canBroad ? 0 : Number(b.uid === actor.uid) - Number(a.uid === actor.uid)) || b.n - a.n || a.short.localeCompare(b.short, 'vi'))
      .slice(0, 12);
    // Chỉ xếp một lần lúc mở để các nút không nhảy chỗ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.active]);

  const pickPeople = () =>
    ui.sheet((c) => <PersonPicker title="Giao cho" people={d.active} selected={assignees} multi onDone={setAssignees} close={c} />);

  const pickFrom = async (items: string[], current: string, setter: (v: string) => void, title: string) => {
    const v = await ui.actions(
      items.map((x) => ({ label: x, value: x, icon: x === current ? 'check' : undefined })),
      title,
    );
    if (v) setter(v);
  };

  const save = async () => {
    setBusy(true);
    let savedIds: string[] = [];
    try {
      const dueAt = hasDue || repeat !== 'none' ? fromInputs(repeat !== 'none' ? vnDate() : dueDate, dueTime) : null;
      if (editing && task) {
        const list = checklist.filter((x) => x.trim()).map((text, i) => {
          const old = task.checklist.find((c) => c.text === text);
          return old || { id: `c${i}${Date.now() % 1000}`, text: text.trim(), done: false };
        });
        // Việc đang hẹn giờ: lưu giờ gửi mới; tắt hẹn giờ thì gửi ngay cho người nhận
        const show = wasPending && showAtEff ? { showAt: showAtEff } : {};
        await updateTaskFields(task, actor, { title: title.trim(), note: note.trim(), label, priority, dueAt, remindBefore: remind, checklist: list, requirePhoto, requireApproval, reminded: {}, ...show });
        if (wasPending && !showAtEff) await releaseScheduled({ ...task, title: title.trim(), dueAt, priority }, actor, d.active);
        ui.toast({ text: wasPending && showAtEff ? `Đã lưu · gửi lúc ${sendAtText(showAtEff)}` : wasPending ? 'Đã lưu và gửi ngay' : 'Đã lưu', icon: 'check' });
      } else if (repeat !== 'none') {
        const tplId = await saveTemplate(
          {
            id: template?.id,
            storeCode: store.code,
            title: title.trim(),
            note: note.trim(),
            scope,
            assigneeUids: scope === 'personal' ? assignees : [],
            role: scope === 'role' ? groups[0] : null,
            roles: scope === 'role' ? groups : null,
            label,
            department: null,
            brand: scope === 'brand' ? brand : null,
            priority,
            checklist: checklist.filter((x) => x.trim()),
            requirePhoto,
            requireApproval,
            completionMode: each ? 'each' : 'any',
            remindBefore: remind,
            recurrence: { type: repeat, days: repeat === 'daily' ? [] : repeatDays, time: dueTime },
            active: template?.active ?? true,
            lastGenerated: template?.lastGenerated || null,
            createdAt: template?.createdAt,
            createdBy: template?.createdBy,
          },
          actor,
        );
        if (!template) {
          const tpl = await api().get<TaskTemplate>('taskTemplates', tplId);
          if (tpl) await generateForToday([tpl], d.active, actor);
        }
        ui.toast({ text: template ? 'Đã lưu việc lặp lại' : 'Đã tạo việc lặp lại', icon: 'repeat', color: 'indigo' });
      } else {
        // Ảnh mô tả tải lên trước, rồi việc và thông báo lưu một lượt
        const briefPhotos = brief.length ? await uploadBrief(brief, store.code, idSeed, actor.uid) : [];
        const ids = await createTasks(
          {
            title,
            brief: briefPhotos,
            note,
            scope,
            assigneeUids: assignees,
            role: groups[0],
            roles: groups,
            label,
            brand,
            priority,
            dueAt,
            showAt: showAtEff,
            remindBefore: hasDue ? remind : null,
            checklist,
            requirePhoto,
            requireApproval,
            completionMode: each ? 'each' : 'any',
            idSeed,
          },
          store.code,
          actor,
          d.active,
        );
        if (used) markPresetUsed(used);
        const sched = showAtEff;
        ui.toast({ text: sched ? `Đã hẹn gửi lúc ${sendAtText(sched)}` : ids.length > 1 ? `Đã giao ${ids.length} việc` : 'Đã giao việc', icon: sched ? 'send' : 'check', color: 'green' });
        savedIds = ids;
      }
      close();
      if (savedIds.length) onSaved?.(savedIds);
    } catch (e) {
      console.error(e);
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const repeatCell =
    canRepeat || template ? (
    <Cell
      icon="repeat"
      iconColor="indigo"
      title="Lặp lại"
      detail={repeat === 'none' ? 'Không' : repeat === 'daily' ? 'Hằng ngày' : repeat === 'weekly' ? 'Hằng tuần' : 'Hằng tháng'}
      chevron
      onClick={async () => {
        const v = await ui.actions(
          [
            ...(template ? [] : [{ label: 'Không lặp lại', value: 'none' }]),
            { label: 'Hằng ngày', value: 'daily' },
            { label: 'Hằng tuần', value: 'weekly' },
            { label: 'Hằng tháng', value: 'monthly' },
          ],
          'Lặp lại',
        );
        if (!v) return;
        setRepeat(v as Recurrence['type'] | 'none');
        if (quick) setTitle(v === 'none' ? fillQuickTitle(quick).title : quick.name);
        if (v === 'monthly') setRepeatDays([1]);
        if (v === 'weekly') setRepeatDays([1, 2, 3, 4, 5, 6, 7]);
      }}
    />
    ) : null;

  const assigneeText = assignees.length === 0 ? 'Chọn người' : assignees.length === 1 ? d.nameOf(assignees[0]) : `${assignees.length} người`;

  return (
    <>
      <SheetHead
        title={editing ? 'Sửa công việc' : tplCopy ? 'Nhân bản việc lặp lại' : template || forceRepeat ? 'Việc lặp lại' : pre?.copy ? 'Nhân bản công việc' : 'Giao việc mới'}
        onCancel={close}
        onDone={save}
        doneLabel={editing || template ? 'Lưu' : tplCopy ? 'Tạo' : showAtEff ? 'Hẹn gửi' : 'Giao'}
        doneDisabled={!valid || !!sendProblem || copying}
        busy={busy}
      />
      <div className="sheet-body">
        {fresh && !pre?.copy && presets.length > 0 && (
          <div className="preset-row" role="group" aria-label="Mẫu việc hay dùng">
            <span className="preset-k">
              <Icon name="star" size={14} stroke={2.2} />
              Mẫu
            </span>
            {presets.slice(0, 12).map((p) => (
              <button key={p.id} className={`chip${used?.id === p.id ? ' on' : ''}`} onClick={() => applyPreset(p)}>
                {p.title}
              </button>
            ))}
          </div>
        )}
        <Section>
          <Group>
            <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tiêu đề công việc" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!editing} />
            <div className="hairline" style={{ marginLeft: 16 }} />
            <MentionInput multiline rows={3} className="textarea" placeholder="Mô tả, hướng dẫn (tuỳ chọn). Gõ @ để gắn tên" value={note} onChange={setNote} below />
          </Group>
          {!editing && !tplSrc && !pre?.copy && <QuickTitles current={quick} onPick={applyQuickTitle} />}
        </Section>

        {!editing && (
          <Section
            title="Giao cho"
            small
            footer={
              scope === 'personal'
                ? assignees.length > 1
                  ? `Sẽ tạo ${assignees.length} việc riêng, mỗi người tự đánh dấu xong. Trong danh sách công việc, ${assignees.length} việc này hiện gọn thành 1 dòng.`
                  : 'Mỗi người một việc riêng. Chỉ quản lý và người được giao thấy.'
                : 'Cả nhóm được báo và nhắc. Ai trong kho cũng xem và hoàn tất được.'
            }
          >
            {canBroad && (
              <Segmented
                value={scope}
                onChange={setScope}
                options={(['personal', 'role', 'brand', 'store'] as TaskScope[]).map((k) => ({ value: k, label: k === 'store' ? 'Toàn ST' : k === 'brand' ? 'Hãng' : SCOPE_LABEL[k] }))}
                style={{ marginBottom: 10 }}
                fill
              />
            )}
            <Group>
              {scope === 'personal' && often.length > 0 && (
                <div className="who-chips chip-row" role="group" aria-label="Người hay giao">
                  {often.map((p) => (
                    <button key={p.uid} className={`chip${assignees.includes(p.uid) ? ' on' : ''}`} aria-pressed={assignees.includes(p.uid)} aria-label={p.name} onClick={() => setAssignees((x) => (x.includes(p.uid) ? x.filter((u) => u !== p.uid) : [...x, p.uid]))}>
                      {p.short}
                    </button>
                  ))}
                </div>
              )}
              {scope === 'personal' && <Cell icon="person" iconColor="blue" title="Nhân viên" detail={assigneeText} chevron onClick={pickPeople} />}
              {scope === 'role' && (
                <Cell
                  icon="people"
                  iconColor="blue"
                  title="Nhóm"
                  detail={`${groups.map((r) => ROLE_LABEL[r]).join(' + ')} · ${d.active.filter((m) => groups.includes(m.role)).length} người`}
                  chevron
                  onClick={() => ui.sheet((c) => <GroupSheet value={groups} counts={(r) => d.active.filter((m) => m.role === r).length} onDone={setGroups} close={c} />)}
                />
              )}
              {scope === 'brand' && <Cell icon="tag" iconColor="pink" title="PG hãng" detail={brand || 'Chọn hãng'} chevron onClick={() => pickFrom(brands, brand, setBrand, 'Chọn hãng')} />}
              {scope === 'store' && <Cell icon="store" iconColor="blue" title="Toàn siêu thị" detail={`${d.active.length} người`} />}
              {scope !== 'personal' && (
                <Cell title="Từng người phải xác nhận" sub="Dùng cho phổ biến chính sách, quy định" trailing={<Switch checked={each} onChange={setEach} label="Từng người xác nhận" />} />
              )}
            </Group>
            {scope === 'personal' && assignees.length > 2 && canBroad && (
              <div className="notice mt8 scope-hint">
                <span className="notice-icon bg-blue">
                  <Icon name="info" size={18} stroke={2.2} />
                </span>
                <div className="t-sub">
                  Chỉ cần mọi người <b>cùng nắm thông tin</b>? Giao cho <b>Nhóm</b> hoặc <b>Toàn ST</b> để tạo 1 việc chung thay vì {assignees.length} việc riêng.
                  <div className="row gap8 mt8 wrap">
                    <button className="chip" onClick={() => setScope('role')}>
                      Giao cho Nhóm
                    </button>
                    <button className="chip" onClick={() => setScope('store')}>
                      Toàn ST
                    </button>
                  </div>
                </div>
              </div>
            )}
          </Section>
        )}

        <Section title="Thời hạn" small>
          <Group>
            {repeat !== 'none' && repeatCell}
            {repeat === 'none' && (
              <Cell icon="calendar" iconColor="red" title="Có hạn chót" trailing={<Switch checked={hasDue} onChange={setHasDue} label="Có hạn chót" />} />
            )}
            {repeat === 'none' && hasDue && (
              <div className="due-chips">
                <div className="chip-row">
                  {choices.map((c) => (
                    <button key={c.key} className={`chip${!customDue && c.at === dueMs ? ' on' : ''}`} onClick={() => (setDueAt(c.at), setCustomDue(false))}>
                      {c.label}
                    </button>
                  ))}
                  <button className={`chip${customDue ? ' on' : ''}`} onClick={() => setCustomDue(true)}>
                    <Icon name="calendar" size={14} stroke={2.2} />
                    Chọn ngày giờ
                  </button>
                </div>
                <div className="due-sum t-foot c2">Hạn: {dueText(dueMs)}</div>
              </div>
            )}
            {repeat === 'none' && hasDue && customDue && (
              <div className="field">
                <label>Ngày</label>
                <input type="date" value={dueDate} min={editing ? undefined : vnDate()} max={addDays(vnDate(), 365)} onChange={(e) => setDueDate(e.target.value)} />
              </div>
            )}
            {((hasDue && customDue) || repeat !== 'none') && (
              <div className="field">
                <label>{repeat === 'none' ? 'Giờ' : 'Hạn trong ngày'}</label>
                <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </div>
            )}
            {(hasDue || repeat !== 'none') && (
              <Cell
                icon="bell"
                iconColor="orange"
                title="Nhắc"
                detail={REMIND_OPTIONS.find((o) => o.value === remind)?.label}
                chevron
                onClick={async () => {
                  const v = await ui.actions(REMIND_OPTIONS.map((o) => ({ label: o.label, value: String(o.value), icon: o.value === remind ? 'check' : undefined })), 'Nhắc trước hạn');
                  if (v !== null) setRemind(v === 'null' ? null : Number(v));
                }}
              />
            )}
            {repeat === 'none' && repeatCell}
          </Group>
          {repeat === 'weekly' && (
            <div className="row gap6 mt12" style={{ justifyContent: 'space-between' }}>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <button
                  key={n}
                  className={`chip${repeatDays.includes(n) ? ' on' : ''}`}
                  style={{ width: 44, padding: 0, justifyContent: 'center' }}
                  onClick={() => setRepeatDays((x) => (x.includes(n) ? x.filter((k) => k !== n) : [...x, n]))}
                >
                  {WEEKDAY_SHORT[n % 7]}
                </button>
              ))}
            </div>
          )}
          {repeat === 'monthly' && (
            <div className="cal mt12" style={{ gridTemplateColumns: 'repeat(7, 1fr)' }}>
              {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => (
                <button key={n} className={`cal-d${repeatDays.includes(n) ? ' ontime' : ''}`} style={{ color: repeatDays.includes(n) ? undefined : 'var(--label)' }} onClick={() => setRepeatDays((x) => (x.includes(n) ? x.filter((k) => k !== n) : [...x, n]))}>
                  {n}
                </button>
              ))}
            </div>
          )}
        </Section>

        {!editing && repeat === 'none' && (
          <Section title="Ảnh mô tả" small footer={brief.length ? undefined : 'Chụp chỗ cần xử lý để người nhận làm đúng ngay.'}>
            <BriefPicker items={brief} onChange={setBrief} />
          </Section>
        )}

        {labels.length > 0 && (
          <Section title="Nhãn" small footer="Phân loại công việc để dễ lọc, tìm. Không ảnh hưởng ai nhận việc.">
            <div className="chip-row task-labels">
              <button className={`chip${!label ? ' on' : ''}`} onClick={() => setLabel(null)}>
                Không
              </button>
              {[...labels, ...(label && !labels.includes(label) ? [label] : [])].map((x) => (
                <button key={x} className={`chip${label === x ? ' on' : ''}`} onClick={() => setLabel(label === x ? null : x)}>
                  {x}
                </button>
              ))}
            </div>
          </Section>
        )}

        <Section title="Mức ưu tiên" small>
          <Segmented fill value={priority} onChange={setPriority} options={(['normal', 'high', 'urgent'] as Priority[]).map((p) => ({ value: p, label: PRIORITY_LABEL[p], dot: p === 'urgent' ? ('red' as const) : p === 'high' ? ('orange' as const) : false }))} />
        </Section>

        <Section title="Checklist" small footer="Chia nhỏ việc thành các bước để nhân viên tích từng mục.">
          <Group>
            {checklist.map((c, i) => (
              <div className="field" key={i}>
                <Icon name="checklist" size={18} className="c3" />
                <input value={c} placeholder={`Bước ${i + 1}`} onChange={(e) => setChecklist((x) => x.map((v, k) => (k === i ? e.target.value : v)))} />
                <button onClick={() => setChecklist((x) => x.filter((_, k) => k !== i))} aria-label="Xoá bước" className="c3">
                  <Icon name="minus" size={20} stroke={2.4} />
                </button>
              </div>
            ))}
            <Cell icon="plus" iconColor="green" title="Thêm bước" onClick={() => setChecklist((x) => [...x, ''])} />
          </Group>
        </Section>

        <Section title="Khi hoàn tất" small>
          <Group>
            <Cell icon="camera" iconColor="teal" title="Bắt buộc chụp ảnh" sub="Chụp trực tiếp, có đóng dấu giờ" trailing={<Switch checked={requirePhoto} onChange={setRequirePhoto} label="Bắt buộc chụp ảnh" />} />
            {(scope === 'personal' || !each) && (
              <Cell icon="shieldCheck" iconColor="purple" title="Cần quản lý duyệt" trailing={<Switch checked={requireApproval} onChange={setRequireApproval} label="Cần duyệt" />} />
            )}
          </Group>
        </Section>

        {repeat === 'none' && (!editing || wasPending) && (
          <SendTimeSection
            value={showAtEff}
            onChange={setSendPick}
            dueAt={hasDue ? dueMs : null}
            who={scope === 'personal' ? 'Người được giao' : 'Người nhận'}
            what="việc này"
            offText={editing ? 'Tắt hẹn giờ rồi bấm Lưu: gửi ngay cho người nhận.' : 'Gửi ngay khi bấm Giao: người nhận thấy việc và nhận thông báo liền.'}
          />
        )}

        <Section title={editing ? 'Tóm tắt' : 'Tóm tắt trước khi giao'} small footer={valid ? undefined : 'Nhập tiêu đề (ít nhất 2 ký tự) và chọn người nhận thì nút Giao mới bấm được.'}>
          <Group>
            <Cell icon="people" iconColor="blue" title={summary.who} sub={summary.whoSub} />
            <Cell icon="clock" iconColor="red" title={summary.when} sub={summary.whenSub} />
            {summary.needs.length > 0 && <Cell icon="checklist" iconColor="green" title="Khi hoàn tất cần" sub={summary.needs.join(' · ')} />}
          </Group>
        </Section>

        {fresh && canBroad && repeat === 'none' && (
          <Section small footer="Lưu cách giao này (người nhận, hạn, nhãn, checklist…) để lần sau chạm một lần là xong.">
            <Group>
              <Cell icon="star" iconColor="indigo" title="Lưu thành mẫu việc hay dùng" onClick={() => (title.trim().length < 2 ? ui.toast({ text: 'Nhập tiêu đề trước', icon: 'info', color: 'orange' }) : saveAsPreset())} />
            </Group>
          </Section>
        )}
        {template && (
          <Section footer="Tạo một việc lặp lại mới với cùng nội dung, người nhận, giờ và ngày lặp. Việc này giữ nguyên.">
            <Group>
              <Cell
                icon="copy"
                iconColor="indigo"
                title="Nhân bản việc lặp lại này"
                chevron
                onClick={() => {
                  close();
                  ui.sheet((c) => <TaskEditor close={c} template={template} copyTemplate />);
                }}
              />
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}

const GROUP_ORDER: Role[] = ['staff', 'pg', 'manager'];

/** Chọn một hoặc nhiều nhóm nhận việc */
function GroupSheet({ value, counts, onDone, close }: { value: Role[]; counts: (r: Role) => number; onDone: (v: Role[]) => void; close: () => void }) {
  const [sel, setSel] = useState<Role[]>(value);
  const toggle = (r: Role) => setSel((x) => (x.includes(r) ? x.filter((y) => y !== r) : [...x, r]));
  return (
    <>
      <SheetHead
        title="Giao cho nhóm"
        onCancel={close}
        onDone={() => {
          onDone(GROUP_ORDER.filter((r) => sel.includes(r)));
          close();
        }}
        doneDisabled={!sel.length}
      />
      <div className="sheet-body">
        <Section footer="Chọn một hoặc nhiều nhóm. Mọi người trong các nhóm đã chọn đều được báo và nhắc.">
          <Group>
            {GROUP_ORDER.map((r) => (
              <Cell key={r} icon="people" iconColor={r === 'pg' ? 'pink' : r === 'manager' ? 'indigo' : 'blue'} title={ROLE_LABEL[r]} sub={`${counts(r)} người`} trailing={<Check on={sel.includes(r)} />} onClick={() => toggle(r)} />
            ))}
          </Group>
        </Section>
        <div style={{ padding: '4px 16px 0' }}>
          <button className="btn tinted sm" onClick={() => setSel([...GROUP_ORDER])}>
            Chọn tất cả nhóm
          </button>
        </div>
      </div>
    </>
  );
}
