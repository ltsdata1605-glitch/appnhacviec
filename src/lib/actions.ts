// Các thao tác ghi dữ liệu theo nghiệp vụ.
import { isPending } from './schedule';
import { api, F, type BatchOp } from './backend';
import { now, vnDate, vnTime } from './time';
import { cleanPhone } from './contact';
import { capitalizeCode, collapse, storeCodeOf, titleCase } from './text';
import { defaultStore, ROLE_LABEL } from './constants';
import { groupOf } from './tasks';
import { extractMentions } from './mentions';
import { areaKind, areaOwners, REPORT_META, reportId, reportKindOf } from './reports';
import { inventoryReportId } from './inventory';
import { contribOf, sumAggs } from './sales';
import { completeNow, firstRepeatAt, isTarget, itemsOf, markNudged, needsItemPhoto, photoRoomOf, photosOf } from './rollcall';
import { countedOf, photoKey } from './photoCheck';
import { fmt } from './money';
import type {
  Activity,
  Area,
  AuthUser,
  Chain,
  ChecklistItem,
  CompletionMode,
  CashCount,
  Leave,
  MarkShape,
  PhotoMark,
  NotifyLevel,
  Rollcall,
  RollcallProgress,
  Photo,
  Post,
  Priority,
  Report,
  Role,
  Store,
  Task,
  TaskScope,
  TaskPreset,
  TaskTemplate,
  UserProfile,
  SalesReport,
  SalesAgg,
  InventoryArea,
  InventoryIssuePhoto,
  InventoryReport,
  InventorySession,
  InventorySessionArea,
} from './types';

export interface Actor {
  uid: string;
  name: string;
}

export function actorOf(p: UserProfile | null, auth: AuthUser | null): Actor {
  return { uid: p?.uid || auth?.uid || '', name: p?.fullName || auth?.displayName || 'Quản trị' };
}

// ---------------- Thông báo ----------------
type NotifyMsg = { title: string; body: string; link?: string; level?: NotifyLevel };

/** Các lệnh ghi thông báo, để gộp chung một lượt lưu với dữ liệu chính (chỉ chờ máy chủ một lần) */
export function notifyOps(to: string[], storeCode: string, from: Actor, msg: NotifyMsg): BatchOp[] {
  const level: NotifyLevel = msg.level || 'normal';
  const uniq = [...new Set(to.filter((u) => u && u !== from.uid))];
  const t = now();
  return uniq.map((uid) => ({
    type: 'set',
    col: 'notifications',
    id: api().newId(),
    data: { uid, storeCode, fromUid: from.uid, fromName: from.name, title: msg.title.slice(0, 190), body: msg.body.slice(0, 990), link: msg.link || null, level, urgent: level === 'urgent', read: false, createdAt: t },
  }));
}

/** Ghi nhiều lệnh, mỗi lượt tối đa 450 (giới hạn của Firestore là 500). `key`: mã cố định để bấm lưu lại không ghi trùng */
async function batchAll(ops: BatchOp[], key?: string) {
  for (let i = 0; i < ops.length; i += 450) await api().batch(ops.slice(i, i + 450), key && `${key}#${i}`);
}

/** Dấu vân tay ngắn của nội dung: bấm lưu lại với đúng nội dung cũ thì không ghi lại lần nữa */
function sig(v: unknown): string {
  const s = JSON.stringify(v) || '';
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export async function notify(to: string[], storeCode: string, from: Actor, msg: NotifyMsg) {
  const ops = notifyOps(to, storeCode, from, msg);
  if (ops.length) await batchAll(ops);
}

const mentionMsg = (by: Actor, where: string, text: string, link?: string): NotifyMsg => {
  const snippet = text.length > 140 ? `${text.slice(0, 137)}…` : text;
  return { title: `${by.name} đã nhắc đến bạn`, body: `Trong ${where}: “${snippet}”`, link, level: 'high' };
};

/** "hôm nay 22:30", "mai 08:00", "08:00 · 28/11" */
function dueText(ms: number): string {
  const d = vnDate(ms);
  const t = vnTime(ms);
  if (d === vnDate()) return `hôm nay ${t}`;
  if (d === vnDate(now() + 86400000)) return `mai ${t}`;
  return `${t} · ${d.slice(8)}/${d.slice(5, 7)}`;
}

/** Gửi thông báo thử cho chính mình (kiểm tra âm thanh và cài đặt iPhone) */
export async function sendTestNotification(storeCode: string, me: Actor, level: NotifyLevel) {
  const label = level === 'urgent' ? 'Khẩn' : level === 'high' ? 'Ưu tiên cao' : 'Thường';
  await api().set('notifications', api().newId(), {
    uid: me.uid, storeCode, fromUid: me.uid, fromName: me.name,
    title: `Thông báo thử · ${label}`,
    body: 'Nếu bạn nghe thấy tiếng báo và thấy biểu ngữ này, thông báo đã được cài đặt đúng.',
    link: null, level, urgent: level === 'urgent', test: true, read: false, createdAt: now(),
  });
}

export async function markNotificationsRead(ids: string[]) {
  if (!ids.length) return;
  await api().batch(ids.map((id) => ({ type: 'update', col: 'notifications', id, data: { read: true } })));
}

/** Người nhận xoá thông báo của mình */
export async function removeNotification(id: string) {
  await api().remove('notifications', id);
}

export async function audit(storeCode: string, actor: Actor, action: string, target?: UserProfile, detail?: string) {
  try {
    await api().set('audit', api().newId(), {
      storeCode,
      actorUid: actor.uid,
      actorName: actor.name,
      action,
      targetUid: target?.uid || null,
      targetName: target?.fullName || null,
      detail: detail || null,
      at: now(),
    });
  } catch {
    /* nhật ký không chặn thao tác chính */
  }
}

// ---------------- Đăng ký & nhân sự ----------------
export interface RegisterInput {
  role: Role;
  code: string; // user hoặc hãng
  fullName: string;
  storeCode: string;
  chain?: Chain;
}

/**
 * Gửi đăng ký. known: thông tin kho màn hình đăng ký đã kiểm tra (đỡ phải hỏi lại máy chủ, gửi nhanh hơn trên 4G yếu).
 */
export async function register(auth: AuthUser, input: RegisterInput, isAdmin: boolean, known?: Store | null) {
  const store = storeCodeOf(input.storeCode);
  const existing = known !== undefined && (known === null || known.code === store) ? known : await api().get<Store>('stores', store).catch(() => null);
  if (input.role !== 'manager' && !existing) throw new Error('Mã kho chưa được kích hoạt. Hãy kiểm tra lại hoặc liên hệ quản lý siêu thị.');
  const t = now();
  const profile: Partial<UserProfile> = {
    uid: auth.uid,
    email: auth.email.toLowerCase(),
    photoURL: auth.photoURL || '',
    fullName: titleCase(input.fullName),
    role: input.role,
    status: isAdmin ? 'active' : 'pending',
    storeCode: store,
    userCode: input.role === 'pg' ? undefined : capitalizeCode(input.code),
    brand: input.role === 'pg' ? capitalizeCode(input.code) : undefined,
    chain: input.role === 'manager' && !existing ? input.chain : undefined,
    createdAt: t,
    updatedAt: t,
  };
  if (isAdmin) {
    profile.approvedAt = t;
    profile.approvedBy = auth.uid;
    if (!existing) await api().set('stores', store, { ...defaultStore(store, `Siêu thị ${store}`, input.chain || 'DMX'), createdAt: t });
  }
  await api().set('users', auth.uid, profile as Record<string, unknown>);
}

export async function approveUser(u: UserProfile, by: Actor, patch: Partial<UserProfile> = {}) {
  const t = now();
  if (u.role === 'manager') {
    const store = await api().get<Store>('stores', u.storeCode);
    if (!store) await api().set('stores', u.storeCode, { ...defaultStore(u.storeCode, u.storeName || `Siêu thị ${u.storeCode}`, u.chain || 'DMX'), createdAt: t });
  }
  await api().update('users', u.uid, { status: 'active', approvedAt: t, approvedBy: by.uid, updatedAt: t, rejectReason: F.del(), ...patch });
  await notify([u.uid], u.storeCode, by, { title: 'Tài khoản đã được duyệt', body: `Chào mừng ${u.fullName} đến với kho ${u.storeCode}.`, link: 'home' });
  await audit(u.storeCode, by, `Duyệt ${ROLE_LABEL[u.role].toLowerCase()}`, u);
}

export async function rejectUser(u: UserProfile, by: Actor, reason: string) {
  await api().update('users', u.uid, { status: 'rejected', rejectReason: reason || 'Không có lý do', updatedAt: now() });
  await audit(u.storeCode, by, 'Từ chối đăng ký', u, reason);
}

/** Người dùng tự sửa họ tên, ảnh đại diện của mình */
export async function updateMyProfile(uid: string, patch: { fullName?: string; photoURL?: string; phone?: string; birthDate?: string }) {
  const p: Record<string, unknown> = { updatedAt: now() };
  if (patch.fullName !== undefined) p.fullName = titleCase(collapse(patch.fullName)).slice(0, 80);
  if (patch.photoURL !== undefined) p.photoURL = patch.photoURL;
  if (patch.phone !== undefined) p.phone = cleanPhone(patch.phone);
  if (patch.birthDate !== undefined) p.birthDate = patch.birthDate;
  await api().update('users', uid, p);
}

/** Tải ảnh đại diện mới (đã thu nhỏ) và gắn vào hồ sơ */
export async function uploadAvatar(uid: string, blob: Blob) {
  const url = await api().upload(`avatars/${uid}/${Date.now()}.jpg`, blob, 'image/jpeg');
  await updateMyProfile(uid, { photoURL: url });
  return url;
}

export async function updateUser(u: UserProfile, by: Actor, patch: Partial<UserProfile>, what = 'Cập nhật hồ sơ') {
  const p: Record<string, unknown> = { ...patch, updatedAt: now() };
  if (patch.brand !== undefined) p.brand = patch.brand ? capitalizeCode(patch.brand) : null;
  if (patch.userCode !== undefined) p.userCode = patch.userCode ? capitalizeCode(patch.userCode) : null;
  if (patch.fullName !== undefined) p.fullName = titleCase(patch.fullName);
  await api().update('users', u.uid, p);
  await audit(u.storeCode, by, what, u);
}

export async function disableUser(u: UserProfile, by: Actor) {
  await api().update('users', u.uid, { status: 'disabled', updatedAt: now() });
  await audit(u.storeCode, by, 'Vô hiệu hoá', u);
}

export async function enableUser(u: UserProfile, by: Actor) {
  await api().update('users', u.uid, { status: 'active', updatedAt: now() });
  await audit(u.storeCode, by, 'Kích hoạt lại', u);
}

export async function deleteUserForever(u: UserProfile, by: Actor) {
  await api().remove('users', u.uid);
  await audit(u.storeCode, by, 'Xoá vĩnh viễn', u);
}

export async function requestTransfer(me: UserProfile, toStore: string) {
  const code = storeCodeOf(toStore);
  if (code === me.storeCode) throw new Error('Bạn đang ở kho này.');
  const exists = await api().get<Store>('stores', code).catch(() => null);
  if (!exists) throw new Error('Mã kho không tồn tại.');
  await api().update('users', me.uid, { transferTo: code, transferAt: now(), updatedAt: now() });
}

export async function cancelTransfer(me: UserProfile) {
  await api().update('users', me.uid, { transferTo: null, transferAt: null, updatedAt: now() });
}

export async function approveTransfer(u: UserProfile, by: Actor) {
  const to = u.transferTo!;
  const from = u.storeCode;
  await api().update('users', u.uid, {
    storeCode: to,
    transferTo: null,
    transferAt: null,
    department: u.role === 'pg' ? 'PG' : u.role === 'manager' ? 'Quản lý' : null,
    permissions: {},
    updatedAt: now(),
  });
  // Khu vực phụ trách ở kho cũ được máy chủ tự gỡ (Cloud Functions: onUserWritten)
  await notify([u.uid], to, by, { title: 'Đã chuyển kho', body: `Bạn đã được chuyển từ kho ${from} sang kho ${to}.`, link: 'home' });
  await audit(to, by, `Duyệt chuyển kho từ ${from}`, u);
  // Nhật ký ở kho cũ do máy chủ ghi (onUserWritten): người duyệt ở kho mới không ghi được vào nhật ký kho khác
}

export async function rejectTransfer(u: UserProfile, by: Actor) {
  await api().update('users', u.uid, { transferTo: null, transferAt: null, updatedAt: now() });
  await notify([u.uid], u.transferTo || u.storeCode, by, { title: 'Yêu cầu chuyển kho bị từ chối', body: `Kho ${u.transferTo} chưa chấp nhận yêu cầu chuyển kho của bạn.` });
}

// ---------------- Công việc ----------------
export interface TaskInput {
  title: string;
  note: string;
  scope: TaskScope;
  assigneeUids: string[];
  role?: Role | null; // scope 'role': Quản lý / Nhân viên AIO / PG (một nhóm)
  roles?: Role[] | null; // nhiều nhóm
  label?: string | null; // nhãn phân loại: Kho, Thu ngân…
  brand?: string | null;
  brief?: Photo[]; // ảnh mô tả chụp lúc giao
  priority: Priority;
  dueAt: number | null;
  /** Hẹn giờ hiện cho người nhận (việc giao trước cho ngày sau); null = hiện ngay */
  showAt?: number | null;
  remindBefore: number | null;
  checklist: string[];
  requirePhoto: boolean;
  requireApproval: boolean;
  completionMode: CompletionMode;
  templateId?: string | null;
  /** mã cố định cho mỗi lần mở trình soạn → bấm lại khi mạng chậm không tạo việc trùng */
  idSeed?: string;
}

/** Giao ngay việc đang hẹn giờ: hiện và báo người nhận luôn */
export async function releaseScheduled(task: Task, by: Actor, members: UserProfile[]) {
  const to = task.scope === 'personal' ? [task.assigneeUid!] : groupOf(task, members).map((m) => m.uid);
  const due = task.dueAt ? dueText(task.dueAt) : '';
  await batchAll([
    { type: 'update', col: 'tasks', id: task.id, data: { showAt: null, updatedAt: now() } },
    ...notifyOps([...new Set([...to, ...(task.mentions || [])])], task.storeCode, by, { title: `Việc mới · ${task.title}`, body: `${by.name} giao${due ? ` · Hạn ${due}` : ''}`, link: `task:${task.id}`, level: task.priority }),
  ]);
}

/** Lời nhắn lỗi khi lưu không thành công */
export function saveErrorText(e: unknown): string {
  const code = (e as { code?: string })?.code || '';
  if (code === 'timeout') return 'Mạng đang chậm nên máy chủ chưa xác nhận. Bấm lưu lại để gửi tiếp, app không tạo trùng.';
  if (code.includes('permission-denied')) return 'Tài khoản của bạn chưa có quyền làm việc này. Liên hệ quản lý để được cấp quyền.';
  return 'Kiểm tra kết nối mạng rồi thử lại.';
}

function activity(type: Activity['type'], by: Actor, note?: string): Activity {
  return { type, uid: by.uid, name: by.name, at: now(), ...(note ? { note } : {}) };
}

/** Trường nhóm của việc giao theo nhóm: roles (nhiều nhóm) và role (nhóm đầu, cho bản app cũ) */
function groupFields(input: Pick<TaskInput, 'scope' | 'role' | 'roles'>): { role: Role | null; roles: Role[] | null } {
  if (input.scope !== 'role') return { role: null, roles: null };
  const roles = input.roles?.length ? input.roles : input.role ? [input.role] : [];
  return { role: roles[0] || null, roles: roles.length ? roles : null };
}

export async function createTasks(input: TaskInput, storeCode: string, by: Actor, members: UserProfile[]) {
  const t = now();
  // Việc hẹn giờ: lưu lại, chưa báo ai; đến giờ máy chủ mới báo người nhận
  const showAt = input.showAt && input.showAt > t + 60000 ? input.showAt : null;
  const base = {
    storeCode,
    title: input.title.trim(),
    note: input.note.trim(),
    label: input.label || null,
    showAt,
    ...(input.brief?.length ? { brief: input.brief } : {}),
    priority: input.priority,
    dueAt: input.dueAt,
    remindBefore: input.remindBefore,
    checklist: input.checklist.filter((s) => s.trim()).map<ChecklistItem>((text, i) => ({ id: `c${i}${t % 1000}`, text: text.trim(), done: false })),
    requirePhoto: input.requirePhoto,
    requireApproval: input.requireApproval,
    completionMode: input.scope === 'personal' ? 'any' : input.completionMode,
    status: 'open',
    activity: [activity('created', by)],
    seenBy: {},
    completions: {},
    createdBy: by.uid,
    createdByName: by.name,
    createdAt: t,
    updatedAt: t,
    templateId: input.templateId || null,
    reminded: {},
    mentions: extractMentions(input.note, members),
  };
  const ops: BatchOp[] = [];
  let recipients: string[] = [];
  if (input.scope === 'personal') {
    const groupId = input.assigneeUids.length > 1 ? input.idSeed || api().newId() : null;
    for (const uid of input.assigneeUids) {
      const m = members.find((x) => x.uid === uid);
      ops.push({
        type: 'set',
        col: 'tasks',
        id: input.idSeed ? `${input.idSeed}_${uid.slice(0, 8)}` : api().newId(),
        data: { ...base, shared: false, scope: 'personal', assigneeUid: uid, assigneeName: m?.fullName || '', groupId, role: null, department: null, brand: null },
      });
    }
    recipients = input.assigneeUids;
  } else {
    const data = { ...base, shared: true, scope: input.scope, assigneeUid: null, assigneeName: null, ...groupFields(input), department: null, brand: input.scope === 'brand' ? input.brand : null };
    ops.push({ type: 'set', col: 'tasks', id: input.idSeed || api().newId(), data });
    recipients = groupOf(data as unknown as Task, members).map((m) => m.uid);
  }
  const due = input.dueAt ? dueText(input.dueAt) : '';
  const link = ops.length === 1 ? `task:${ops[0].id}` : 'tasks';
  const extra = base.mentions.filter((u) => !recipients.includes(u));
  // Việc và thông báo lưu cùng một lượt: chỉ chờ máy chủ một lần
  await batchAll([
    ...ops,
    ...(showAt ? [] : notifyOps(recipients, storeCode, by, {
      title: `Việc mới · ${base.title}`,
      body: `${by.name} giao${due ? ` · Hạn ${due}` : ''}${input.checklist.filter((x) => x.trim()).length ? ` · ${input.checklist.filter((x) => x.trim()).length} bước` : ''}`,
      link,
      level: input.priority,
    })),
    ...(extra.length && !showAt ? notifyOps(extra, storeCode, by, mentionMsg(by, `việc “${base.title}”`, base.note, link)) : []),
  ], input.idSeed && `tasks:${input.idSeed}:${sig(input)}`);
  return ops.map((o) => o.id);
}

export async function updateTaskFields(task: Task, by: Actor, patch: Partial<Task>) {
  await api().update('tasks', task.id, { ...patch, updatedAt: now(), activity: F.arrayUnion(activity('edited', by)) });
}

export async function markSeen(task: Task, by: Actor) {
  if (task.seenBy?.[by.uid]) return;
  await api().update('tasks', task.id, { [`seenBy.${by.uid}`]: now(), activity: F.arrayUnion(activity('seen', by)) });
}

export async function toggleChecklist(task: Task, itemId: string, by: Actor) {
  const list = task.checklist.map((c) => (c.id === itemId ? { ...c, done: !c.done, by: by.uid, at: now() } : c));
  await api().update('tasks', task.id, { checklist: list, updatedAt: now() });
}

export async function completeTask(task: Task, by: Actor, photos: Photo[] = [], note?: string) {
  const t = now();
  if (task.completionMode === 'each' && task.scope !== 'personal') {
    await api().update('tasks', task.id, {
      [`completions.${by.uid}`]: t,
      updatedAt: t,
      activity: F.arrayUnion(activity('confirmed', by, note)),
      ...(photos.length ? { photos: F.arrayUnion(...photos) } : {}),
    });
    return;
  }
  const status = task.requireApproval ? 'pending_review' : 'done';
  await api().update('tasks', task.id, {
    status,
    completedBy: by.uid,
    completedByName: by.name,
    completedAt: t,
    updatedAt: t,
    activity: F.arrayUnion(activity(task.requireApproval ? 'submitted' : 'done', by, note)),
    ...(photos.length ? { photos: F.arrayUnion(...photos) } : {}),
  });
  if (task.createdBy !== by.uid) {
    await notify([task.createdBy], task.storeCode, by, {
      title: task.requireApproval ? 'Chờ bạn duyệt' : 'Việc đã hoàn tất',
      body: `${by.name}: ${task.title}`,
      link: `task:${task.id}`,
    });
  }
}

export async function reopenTask(task: Task, by: Actor) {
  await api().update('tasks', task.id, {
    status: 'open',
    completedBy: null,
    completedByName: null,
    completedAt: null,
    updatedAt: now(),
    ...(task.completionMode === 'each' ? { [`completions.${by.uid}`]: F.del() } : {}),
    activity: F.arrayUnion(activity('reopened', by)),
  });
}

export async function approveTask(task: Task, by: Actor) {
  await api().update('tasks', task.id, { status: 'done', updatedAt: now(), activity: F.arrayUnion(activity('approved', by)) });
  if (task.completedBy) await notify([task.completedBy], task.storeCode, by, { title: 'Đã duyệt', body: task.title, link: `task:${task.id}` });
}

export async function returnTask(task: Task, by: Actor, reason: string) {
  await api().update('tasks', task.id, { status: 'returned', updatedAt: now(), activity: F.arrayUnion(activity('returned', by, reason)) });
  if (task.completedBy) await notify([task.completedBy], task.storeCode, by, { title: 'Việc bị trả lại', body: `${task.title} — ${reason}`, link: `task:${task.id}`, level: 'high' });
}

export async function commentTask(task: Task, by: Actor, text: string, notifyUids: string[], mentioned: string[] = []) {
  await api().update('tasks', task.id, { updatedAt: now(), activity: F.arrayUnion(activity('comment', by, text.trim())) });
  await notify(notifyUids.filter((u) => !mentioned.includes(u)), task.storeCode, by, { title: `${by.name} đã bình luận`, body: `${task.title}: ${text.trim()}`, link: `task:${task.id}` });
  if (mentioned.length) await notifyMentions(mentioned, task.storeCode, by, `việc “${task.title}”`, text.trim(), `task:${task.id}`);
}

export async function nudgeTask(task: Task, by: Actor, uids: string[]) {
  await api().update('tasks', task.id, { updatedAt: now(), activity: F.arrayUnion(activity('nudged', by)) });
  await notify(uids, task.storeCode, by, { title: 'Nhắc việc', body: `${by.name} nhắc bạn: ${task.title}`, link: `task:${task.id}`, level: task.priority === 'urgent' ? 'urgent' : 'high' });
}

export async function deleteTask(task: Task) {
  await api().remove('tasks', task.id);
}

/** Nhắc những người chưa xong trong một lượt giao (mỗi người một việc): ghi một lượt */
export async function nudgeTasks(tasks: Task[], by: Actor) {
  const t = now();
  const ops: BatchOp[] = tasks.flatMap((task) => [
    { type: 'update' as const, col: 'tasks', id: task.id, data: { updatedAt: t, activity: F.arrayUnion(activity('nudged', by)) } },
    ...notifyOps(task.assigneeUid ? [task.assigneeUid] : [], task.storeCode, by, { title: 'Nhắc việc', body: `${by.name} nhắc bạn: ${task.title}`, link: `task:${task.id}`, level: task.priority === 'urgent' ? 'urgent' : 'high' }),
  ]);
  if (ops.length) await batchAll(ops);
}

/** Xoá cả lượt giao */
export async function deleteTasks(tasks: Task[]) {
  if (tasks.length) await batchAll(tasks.map((x) => ({ type: 'delete' as const, col: 'tasks', id: x.id })));
}

// ---------------- Mẫu việc hay dùng ----------------
export async function savePreset(p: Omit<TaskPreset, 'id' | 'createdAt' | 'createdBy' | 'createdByName'>, by: Actor) {
  const id = api().newId();
  await api().set('taskPresets', id, { ...p, title: p.title.trim().slice(0, 200), uses: 0, createdBy: by.uid, createdByName: by.name, createdAt: now() });
  return id;
}

export async function deletePreset(id: string) {
  await api().remove('taskPresets', id);
}

/** Ghi nhận mẫu vừa được dùng (mẫu hay dùng lên đầu). Không có quyền sửa mẫu thì bỏ qua. */
export function markPresetUsed(p: Pick<TaskPreset, 'id' | 'uses'>) {
  api()
    .update('taskPresets', p.id, { uses: (p.uses || 0) + 1, lastUsedAt: now() })
    .catch(() => {});
}

export async function saveTemplate(tpl: Partial<TaskTemplate> & { storeCode: string }, by: Actor) {
  const id = tpl.id || api().newId();
  await api().set('taskTemplates', id, { ...tpl, id, createdBy: tpl.createdBy || by.uid, createdAt: tpl.createdAt || now(), active: tpl.active ?? true });
  return id;
}

export async function deleteTemplate(id: string) {
  await api().remove('taskTemplates', id);
}

// ---------------- Báo cáo 8NTTT & Thay giá ----------------
export async function submitReport(params: {
  storeCode: string;
  area: Area;
  by: Actor;
  photos: Photo[];
  checks: boolean[];
  note: string;
  geo: Report['geo'];
  existing?: Report | null;
  /** người được gắn tên trong ghi chú: báo cùng một lượt lưu */
  mentions?: string[];
  /** quản lý / người chấm để báo ngay khi nhân viên chụp lại báo cáo bị Không đạt */
  reviewers?: string[];
}) {
  const date = vnDate();
  const id = reportId(params.storeCode, date, params.area.id);
  const t = now();
  const kind = areaKind(params.area);
  const meta = REPORT_META[kind];
  const isRetake = !!params.existing;
  const owners = areaOwners(params.area);
  const data: Partial<Report> = {
    storeCode: params.storeCode,
    kind,
    date,
    areaId: params.area.id,
    areaName: params.area.name,
    uid: params.by.uid,
    userName: params.by.name,
    ...(owners.length ? { ownerUids: owners } : {}),
    photos: params.photos,
    checks: params.checks,
    note: params.note.trim(),
    geo: params.geo,
    submittedAt: t,
    attempt: (params.existing?.attempt || 0) + 1,
    review: null,
    suspect: null,
  };
  if (params.existing) {
    data.previousPhotos = params.existing.photos;
    // Ảnh lỗi người chấm đã khoanh ở lần trước: giữ lại để xem cùng "Ảnh lần trước"
    if (params.existing.marks && Object.keys(params.existing.marks).length) data.previousMarks = params.existing.marks;
    // Kết quả chấm Không đạt lần trước: giữ lại để người chấm thấy rõ lý do cần kiểm tra lại
    if (params.existing.review) data.previousReview = params.existing.review;
  }
  const note = params.note.trim();
  const retakeTargets = isRetake
    ? [...new Set([params.existing?.review?.by || '', ...(params.reviewers || [])].filter((u) => u && u !== params.by.uid))]
    : [];
  const mentionTargets = (params.mentions || []).filter((u) => !retakeTargets.includes(u));
  await batchAll(
    [
      { type: 'set', col: 'reports', id, data: data as Record<string, unknown> },
      ...(retakeTargets.length
        ? notifyOps(retakeTargets, params.storeCode, params.by, {
            title: `Đã chụp lại ${meta.name} · ${params.area.name}`,
            body: `${params.by.name} vừa gửi lại báo cáo (lần ${data.attempt}). Chạm để chấm lại.`,
            link: `report:${id}`,
            level: 'high',
          })
        : []),
      ...(mentionTargets.length && note ? notifyOps(mentionTargets, params.storeCode, params.by, mentionMsg(params.by, `báo cáo ${meta.name} ${params.area.name}`, note, `report:${id}`)) : []),
    ],
    // bấm gửi lại khi mạng chậm: chờ tiếp lượt trước, không gửi trùng
    `report:${id}:${data.attempt}:${sig([params.photos, params.checks, note])}`,
  );
  return id;
}

export async function reviewReport(rep: Report, by: Actor, result: 'pass' | 'fail', failed: number[], note: string, areas?: Area[]) {
  await api().update('reports', rep.id, { review: { result, failed, note: note.trim(), by: by.uid, byName: by.name, at: now() } });
  if (result === 'fail') {
    const meta = REPORT_META[reportKindOf(rep, areas)];
    const area = areas?.find((a) => a.id === rep.areaId);
    const targets = [...new Set([rep.uid, ...areaOwners(area), ...(rep.ownerUids || [])].filter((u) => u && u !== by.uid))];
    if (targets.length) {
      await notify(targets, rep.storeCode, by, {
        title: `Báo cáo ${meta.name} chưa đạt`,
        body: `${rep.areaName}: ${note.trim() || 'Vui lòng chụp lại'}`,
        link: `report:${rep.id}`,
        level: 'high',
      });
    }
  }
}

/** Lưu ảnh lỗi người chấm đã đánh dấu cho ảnh thứ index của báo cáo (thay ảnh lỗi cũ nếu có) */
export async function saveReportMark(
  rep: Report,
  index: number,
  img: { blob: Blob; thumb: Blob; w: number; h: number },
  shapes: MarkShape[],
  note: string,
  by: Actor,
) {
  const at = now();
  const base = `marks/${rep.storeCode}/${rep.date}/${rep.uid}/${rep.areaId}_${index}_${at}`;
  const [url, thumbUrl] = await Promise.all([api().upload(`${base}.jpg`, img.blob, 'image/jpeg'), api().upload(`${base}_t.jpg`, img.thumb, 'image/jpeg')]);
  const mark: PhotoMark = { url, thumbUrl, path: `${base}.jpg`, thumbPath: `${base}_t.jpg`, w: img.w, h: img.h, note: note.trim(), shapes, by: by.uid, byName: by.name, at };
  const old = rep.marks?.[String(index)];
  await api().update('reports', rep.id, { marks: { ...(rep.marks || {}), [String(index)]: mark } });
  if (old) for (const p of [old.path, old.thumbPath]) void api().removeFile(p).catch(() => {});
  return mark;
}

/** Bỏ ảnh lỗi của ảnh thứ index (hiện lại ảnh gốc) */
export async function removeReportMark(rep: Report, index: number) {
  const old = rep.marks?.[String(index)];
  if (!old) return;
  const marks = { ...(rep.marks || {}) };
  delete marks[String(index)];
  await api().update('reports', rep.id, { marks });
  for (const p of [old.path, old.thumbPath]) void api().removeFile(p).catch(() => {});
}

// ---------------- Khu vực ----------------
export async function saveArea(area: Partial<Area> & { storeCode: string }) {
  if (area.id) {
    // Chỉ cập nhật các trường được truyền vào — không ghi đè tiêu chí, thứ tự, ngày tạo
    const { id, ...patch } = area;
    await api().update('areas', id, patch as Record<string, unknown>);
    return id;
  }
  const id = api().newId();
  const t = now();
  await api().set('areas', id, { kind: '8nttt', active: true, order: 999, criteria: [], ownerUid: null, ownerSince: null, backupUid: null, createdAt: t, createdDate: vnDate(t), ...area, id });
  return id;
}

export async function deleteArea(id: string) {
  await api().remove('areas', id);
}

// ---------------- Nghỉ phép ----------------
export async function addLeave(l: Omit<Leave, 'id' | 'createdAt'>, by: Actor, managers: string[]) {
  const id = `${l.storeCode}_${l.uid}_${l.date}`;
  await api().set('leaves', id, { ...l, createdAt: now() });
  if (l.status === 'approved') await notifySubstitute(l, by);
  if (l.status === 'pending') await notify(managers, l.storeCode, by, { title: 'Xin nghỉ', body: `${l.userName} xin nghỉ ngày ${leaveDay(l.date)}${l.reason ? ` · ${l.reason}` : ''}`, link: `user:${l.uid}` });
}

const leaveDay = (date: string) => date.split('-').reverse().join('/');
const leaveDays = (dates: string[]) => [...new Set(dates)].sort().map(leaveDay).join(', ');

export async function decideLeave(l: Leave, by: Actor, ok: boolean) {
  await api().update('leaves', l.id, { status: ok ? 'approved' : 'rejected' });
  await notify([l.uid], l.storeCode, by, { title: ok ? 'Đã duyệt nghỉ' : 'Không duyệt nghỉ', body: `Ngày ${leaveDay(l.date)}` });
  if (ok) await notifySubstitute(l, by);
}

/** Báo người được chọn làm báo cáo thay trong ngày nghỉ */
async function notifySubstitute(l: Omit<Leave, 'id' | 'createdAt'>, by: Actor) {
  const ops = substituteOps([l], by);
  if (ops.length) await batchAll(ops);
}

/** Mỗi cặp người nghỉ – người làm thay một thông báo, gộp các ngày */
function substituteOps(list: Omit<Leave, 'id' | 'createdAt'>[], by: Actor): BatchOp[] {
  const pairs = new Map<string, Omit<Leave, 'id' | 'createdAt'>[]>();
  for (const l of list) {
    if (!l.substituteUid || l.substituteUid === l.uid) continue;
    const key = `${l.substituteUid}|${l.uid}`;
    pairs.set(key, [...(pairs.get(key) || []), l]);
  }
  return [...pairs.values()].flatMap((ls) =>
    notifyOps([ls[0].substituteUid!], ls[0].storeCode, by, {
      title: 'Báo cáo thay trong ngày nghỉ',
      body: `Bạn làm báo cáo thay ${ls[0].userName} ngày ${leaveDays(ls.map((l) => l.date))}.`,
      link: 'home',
      level: 'high',
    }),
  );
}

/** Duyệt nhiều đơn nghỉ một lượt. Người xin nhiều ngày chỉ nhận một thông báo ghi đủ các ngày. */
export async function approveLeaves(list: Leave[], by: Actor) {
  if (!list.length) return;
  const people = new Map<string, Leave[]>();
  for (const l of list) people.set(l.uid, [...(people.get(l.uid) || []), l]);
  await batchAll([
    ...list.map((l): BatchOp => ({ type: 'update', col: 'leaves', id: l.id, data: { status: 'approved' } })),
    ...[...people.values()].flatMap((ls) => notifyOps([ls[0].uid], ls[0].storeCode, by, { title: 'Đã duyệt nghỉ', body: `Ngày ${leaveDays(ls.map((l) => l.date))}` })),
    ...substituteOps(list, by),
  ]);
}

export async function removeLeave(l: Leave) {
  await api().remove('leaves', l.id);
}

// ---------------- Thư viện ----------------
export async function savePost(post: Partial<Post> & { storeCode: string }, by: Actor, recipients: string[], bumpVersion: boolean, wasPending = false) {
  const t = now();
  const id = post.id || api().newId();
  const isNew = !post.id;
  // Hẹn giờ gửi: chưa báo ai, đến giờ máy chủ báo; tắt hẹn của bài đang hẹn = đăng ngay
  const later = isPending(post.showAt, t + 60000);
  const data: Partial<Post> = {
    ...post,
    id,
    version: isNew ? 1 : (post.version || 1) + (bumpVersion ? 1 : 0),
    acks: post.acks || {},
    attachments: post.attachments || [],
    createdBy: post.createdBy || by.uid,
    createdByName: post.createdByName || by.name,
    createdAt: post.createdAt || t,
    updatedAt: t,
    ...(isNew || wasPending ? { showAt: later ? post.showAt : null } : {}),
  };
  await api().set('posts', id, data as Record<string, unknown>);
  if ((isNew || bumpVersion || wasPending) && !later) {
    await notify(recipients, post.storeCode, by, {
      title: isNew || wasPending ? (post.requireAck ? 'Bài mới cần xác nhận' : 'Bài mới trong Thư viện') : 'Bài đã được cập nhật',
      body: post.title || '',
      link: `post:${id}`,
      level: post.category === 'notice' ? 'high' : 'normal',
    });
  }
  return id;
}

/** Đăng ngay bài đang hẹn giờ: hiện và báo người đọc luôn */
export async function releasePost(post: Post, by: Actor, recipients: string[]) {
  await batchAll([
    { type: 'update', col: 'posts', id: post.id, data: { showAt: null, updatedAt: now() } },
    ...notifyOps(recipients, post.storeCode, by, {
      title: post.requireAck ? 'Bài mới cần xác nhận' : 'Bài mới trong Thư viện',
      body: post.title || '',
      link: `post:${post.id}`,
      level: post.category === 'notice' ? 'high' : 'normal',
    }),
  ]);
}

export async function ackPost(post: Post, by: Actor) {
  await api().update('posts', post.id, { [`acks.${by.uid}`]: { at: now(), v: post.version, name: by.name } });
}

/** Nhắc người chưa xác nhận đã đọc bài */
export async function nudgePost(post: Post, uids: string[], by: Actor) {
  await notify(uids, post.storeCode, by, { title: 'Nhắc đọc thư viện', body: `Vui lòng đọc và xác nhận: ${post.title}`, link: `post:${post.id}` });
}

export async function deletePost(post: Post) {
  for (const a of post.attachments) if (a.path) await api().removeFile(a.path);
  await api().remove('posts', post.id);
}

// ---------------- Siêu thị ----------------
export async function updateStore(code: string, patch: Partial<Store>) {
  await api().update('stores', code, patch as Record<string, unknown>);
}

export async function createStore(code: string, name: string, chain: Chain) {
  const c = storeCodeOf(code);
  await api().set('stores', c, { ...defaultStore(c, collapse(name), chain), createdAt: now() });
}

// ---------------- Gắn tên @ ----------------
export async function notifyMentions(
  uids: string[],
  storeCode: string,
  by: Actor,
  where: string, // "kiểm quỹ", "bình luận công việc"...
  text: string,
  link?: string,
) {
  await notify(uids, storeCode, by, mentionMsg(by, where, text, link));
}

// ---------------- Kiểm quỹ ----------------
/** `id` cố định cho mỗi lần mở màn hình kiểm quỹ: bấm lưu lại khi mạng chậm không tạo phiếu trùng */
export async function saveCashCount(c: Omit<CashCount, 'id' | 'createdAt' | 'date'>, fixedId?: string) {
  const id = fixedId || api().newId();
  const t = now();
  const by = { uid: c.createdBy, name: c.createdByName };
  // Phiếu kiểm quỹ và thông báo gắn tên lưu cùng một lượt
  await batchAll([
    { type: 'set', col: 'cashCounts', id, data: { ...c, createdAt: t, date: vnDate(t) } },
    ...(c.mentions.length && c.note.trim() ? notifyOps(c.mentions, c.storeCode, by, mentionMsg(by, `kiểm quỹ “${c.name}”`, c.note.trim(), `cash:${id}`)) : []),
  ], fixedId && `cash:${fixedId}`);
  return id;
}

export type CashFields = Pick<CashCount, 'name' | 'counts' | 'other' | 'personal' | 'lent' | 'total' | 'sheets' | 'expected' | 'diff' | 'note' | 'mentions'>;

/**
 * Sửa lần kiểm quỹ đã lưu: giữ nguyên người kiểm, giờ kiểm; ghi lại giờ sửa, người sửa và số liệu trước khi sửa.
 * Người khác sửa thì báo cho người kiểm.
 */
export async function updateCashCount(prev: CashCount, next: CashFields, by: Actor) {
  const t = now();
  const before = { at: t, by: by.uid, byName: by.name.slice(0, 80), total: prev.total, personal: prev.personal || 0, lent: prev.lent || 0, expected: prev.expected ?? null, diff: prev.diff ?? null };
  const edits = [...(prev.edits || []), before].slice(-20);
  const added = next.mentions.filter((u) => !prev.mentions?.includes(u));
  await batchAll([
    { type: 'update', col: 'cashCounts', id: prev.id, data: { ...next, editedAt: t, editedBy: by.uid, editedByName: by.name.slice(0, 80), edits } },
    ...(by.uid !== prev.createdBy
      ? notifyOps([prev.createdBy], prev.storeCode, by, { title: 'Kiểm quỹ của bạn vừa được sửa', body: `${by.name} sửa “${prev.name}”: ${fmt(prev.total)} → ${fmt(next.total)} đ`, link: `cash:${prev.id}` })
      : []),
    ...(added.length && next.note.trim() ? notifyOps(added, prev.storeCode, by, mentionMsg(by, `kiểm quỹ “${next.name}”`, next.note.trim(), `cash:${prev.id}`)) : []),
  ], `cash-edit:${prev.id}:${prev.editedAt || prev.createdAt}:${sig(next)}`);
}

export async function deleteCashCount(id: string) {
  await api().remove('cashCounts', id);
}

// ---------------- Bàn giao ca ----------------
export interface HandoverItem {
  text: string;
  // 'department': bàn giao theo nhãn (Kho, Thu ngân…) — cả kho thấy, nhãn để phân loại. value: tên nhãn hoặc uid
  target: { type: 'department' | 'person' | 'store'; value: string };
  urgent: boolean;
}

export async function submitHandover(storeCode: string, by: Actor, shift: string, items: HandoverItem[], members: UserProfile[], dueAt: number, seed?: string) {
  const t = now();
  const handoverId = seed || api().newId();
  const handover = { id: handoverId, shift, fromUid: by.uid, fromName: by.name, at: t };
  const ops: BatchOp[] = [];
  const notes: { uids: string[]; title: string; body: string; link: string; level: NotifyLevel }[] = [];
  for (const it of items) {
    const text = it.text.trim();
    if (!text) continue;
    const id = seed ? `${seed}_${items.indexOf(it)}` : api().newId();
    const personal = it.target.type === 'person';
    const m = personal ? members.find((x) => x.uid === it.target.value) : undefined;
    const data = {
      storeCode,
      kind: 'handover',
      handover,
      shared: !personal,
      scope: personal ? 'personal' : 'store',
      assigneeUid: personal ? it.target.value : null,
      assigneeName: m?.fullName || null,
      label: it.target.type === 'department' ? it.target.value : null,
      department: null,
      brand: null,
      title: text.split('\n')[0].slice(0, 120),
      note: text,
      priority: it.urgent ? 'urgent' : 'high',
      dueAt,
      remindBefore: 60,
      checklist: [],
      requirePhoto: false,
      requireApproval: false,
      completionMode: 'any',
      status: 'open',
      activity: [{ type: 'created', uid: by.uid, name: by.name, at: t, note: `Bàn giao ${shift}` }],
      seenBy: {},
      completions: {},
      mentions: extractMentions(text, members),
      createdBy: by.uid,
      createdByName: by.name,
      createdAt: t,
      updatedAt: t,
      reminded: {},
    } as unknown as Record<string, unknown>;
    ops.push({ type: 'set', col: 'tasks', id, data });
    const recipients = personal
      ? [it.target.value]
      : groupOf(data as unknown as Task, members).map((x) => x.uid);
    const mentioned = (data.mentions as string[]).filter((u) => !recipients.includes(u));
    notes.push({ uids: [...recipients, ...mentioned], title: `Bàn giao từ ${by.name}`, body: `${text.split('\n')[0]} · ${shift}`, link: `task:${id}`, level: it.urgent ? 'urgent' : 'high' });
  }
  if (!ops.length) return 0;
  // Việc bàn giao và thông báo lưu cùng một lượt
  await batchAll([...ops, ...notes.flatMap((n) => notifyOps(n.uids, storeCode, by, { title: n.title, body: n.body, link: n.link, level: n.level }))], seed && `handover:${seed}:${sig([shift, items, dueAt])}`);
  return ops.length;
}

// ---------------- Điểm danh ----------------
export { inAudience, rollcallDone } from './rollcall';

/** Phần quản lý được sửa; tiến độ (doneBy, progress) không bao giờ ghi đè từ máy người sửa */
const RC_EDITABLE = ['title', 'body', 'media', 'items', 'audience', 'dueAt', 'showAt', 'remindBefore', 'reminded', 'owners', 'repeatMinutes', 'repeatNextAt', 'repeat', 'repeatDate', 'requirePhoto', 'minPhotos', 'photoCheck', 'comments', 'commentsAsk'] as const;

/**
 * Tạo / sửa điểm danh. Người phụ trách mới được báo riêng; người điểm danh được báo khi tạo.
 * prevOwners: người phụ trách trước khi sửa (để chỉ báo người mới thêm).
 */
export async function saveRollcall(rc: Partial<Rollcall> & { storeCode: string }, by: Actor, members: UserProfile[], newId?: string, prevOwners: string[] = []) {
  const t = now();
  const isNew = !rc.id;
  const id = rc.id || newId || api().newId();
  const mentions = extractMentions(rc.body || '', members);
  const owners = (rc.owners || []).slice(0, 20);
  // Hẹn giờ gửi: chưa báo ai, chưa nhắc; đến giờ máy chủ báo người điểm danh và người phụ trách
  const showAt = isPending(rc.showAt, t + 60000) ? rc.showAt : null;
  const repeatNextAt = rc.repeatMinutes !== undefined ? firstRepeatAt(rc.repeatMinutes, Math.max(t, showAt || 0)) : undefined;
  const due = rc.dueAt ? ` · Hạn ${dueText(rc.dueAt)}` : '';
  const audienceOf = (r: Rollcall) => members.filter((m) => inAudienceOf(r, m)).map((m) => m.uid);
  const tellOwners = async (uids: string[], title: string, audience: string[]) => {
    for (const u of uids)
      await notify([u], rc.storeCode, by, {
        title: `Bạn phụ trách điểm danh · ${title}`,
        body: `Theo dõi, nhắc ${audience.length} người hoàn tất${due}${audience.includes(u) ? ' · Bạn cũng cần điểm danh' : ''}`,
        link: `rollcall:${id}`,
        level: 'high',
      });
  };
  if (!isNew) {
    const patch: Record<string, unknown> = { mentions, updatedAt: t, owners };
    for (const k of RC_EDITABLE) if (k !== 'owners' && rc[k] !== undefined) patch[k] = rc[k];
    if (rc.showAt !== undefined) patch.showAt = showAt;
    if (repeatNextAt !== undefined) patch.repeatNextAt = rc.closed ? null : repeatNextAt;
    await api().update('rollcalls', id, patch);
    const added = owners.filter((u) => !prevOwners.includes(u));
    if (added.length && !showAt) await tellOwners(added, rc.title || '', audienceOf({ ...(rc as Rollcall), id }));
    return id;
  }
  const data = {
    media: [],
    items: [],
    remindBefore: 60,
    ...rc,
    owners,
    repeatMinutes: rc.repeatMinutes ?? null,
    repeatNextAt: repeatNextAt ?? null,
    showAt,
    id,
    doneBy: {},
    mentions,
    createdBy: by.uid,
    createdByName: by.name,
    createdAt: t,
    updatedAt: t,
    reminded: {},
  };
  await api().set('rollcalls', id, data as Record<string, unknown>);
  if (!showAt) await announceRollcall(data as unknown as Rollcall, by, members);
  return id;
}

/** Báo điểm danh mới: người điểm danh, người phụ trách (báo riêng), người được gắn tên */
async function announceRollcall(rc: Rollcall, by: Actor, members: UserProfile[]) {
  const due = rc.dueAt ? ` · Hạn ${dueText(rc.dueAt)}` : '';
  const audience = members.filter((m) => inAudienceOf(rc, m)).map((m) => m.uid);
  const owners = (rc.owners || []).filter((u) => u !== by.uid);
  await notify(
    audience.filter((u) => !owners.includes(u)),
    rc.storeCode,
    by,
    { title: `Điểm danh mới · ${rc.title}`, body: `${rc.items.length} việc cần xác nhận${due}`, link: `rollcall:${rc.id}`, level: 'high' },
  );
  for (const u of owners)
    await notify([u], rc.storeCode, by, {
      title: `Bạn phụ trách điểm danh · ${rc.title}`,
      body: `Theo dõi, nhắc ${audience.length} người hoàn tất${due}${audience.includes(u) ? ' · Bạn cũng cần điểm danh' : ''}`,
      link: `rollcall:${rc.id}`,
      level: 'high',
    });
  const extra = (rc.mentions || []).filter((u) => !audience.includes(u) && !(rc.owners || []).includes(u));
  if (extra.length) await notifyMentions(extra, rc.storeCode, by, `điểm danh “${rc.title}”`, rc.body || '', `rollcall:${rc.id}`);
}

/** Gửi ngay điểm danh đang hẹn giờ: hiện và báo mọi người luôn, nhắc lại tính từ bây giờ */
export async function releaseRollcall(rc: Rollcall, by: Actor, members: UserProfile[]) {
  const t = now();
  await api().update('rollcalls', rc.id, { showAt: null, repeatNextAt: firstRepeatAt(rc.repeatMinutes, t), updatedAt: t });
  await announceRollcall({ ...rc, showAt: null }, by, members);
}

const inAudienceOf = (rc: Rollcall, u: UserProfile) => isTarget(rc, u);
export const progressId = (rcId: string, uid: string) => `${rcId}_${uid}`;

/**
 * Tích / bỏ tích một việc. Mỗi người ghi vào bản ghi tiến độ của riêng mình (rollcallProgress):
 * trăm người cùng bấm lúc giao ca cũng không tranh nhau một bản ghi, máy người khác không phải tải lại.
 */
export async function toggleRollcallItem(rc: Rollcall, itemId: string, by: Actor, mine?: RollcallProgress | null) {
  const items = { ...itemsOf(rc, by.uid, mine) };
  const on = !items[itemId];
  if (on) items[itemId] = now();
  else delete items[itemId];
  const allDone = completeNow(rc, items, mine);
  const doneAt = allDone ? now() : null;
  const id = progressId(rc.id, by.uid);
  if (mine) await api().update('rollcallProgress', id, { [`items.${itemId}`]: on ? items[itemId] : F.del(), doneAt, updatedAt: now() });
  else await writeProgress(rc, by, items, doneAt, []);
  return allDone;
}

/**
 * Xác nhận một lần các việc còn lại (một lần lưu), kèm ảnh chung vừa gửi (nếu có).
 * Việc bắt buộc ảnh mà chưa đủ ảnh thì bỏ qua, chưa tính hoàn tất.
 */
export async function confirmAllRollcall(rc: Rollcall, by: Actor, mine?: RollcallProgress | null, added: Photo[] = []) {
  const t = now();
  const items = { ...itemsOf(rc, by.uid, mine) };
  for (const i of rc.items) if (!items[i.id] && !needsItemPhoto(i, countedOf(rc, mine))) items[i.id] = t;
  const all = [...photosOf(mine), ...added.slice(0, photoRoomOf(rc, mine))];
  const done = completeNow(rc, items, { ...mine, photos: all });
  await writeProgress(rc, by, items, done ? t : null, all);
  return done;
}

/**
 * Thêm ảnh xác nhận: ảnh chung, hoặc ảnh của một việc (itemId): đủ số ảnh tối thiểu thì xác nhận luôn việc đó.
 * Đủ việc và đủ ảnh thì tính hoàn tất. Trả về đã hoàn tất chưa.
 */
export async function addRollcallPhotos(rc: Rollcall, by: Actor, mine: RollcallProgress | null | undefined, added: Photo[], itemId?: string) {
  const old = photosOf(mine);
  const fit = added.slice(0, photoRoomOf(rc, mine, itemId));
  const photos = [...old, ...(itemId ? fit.map((p) => ({ ...p, item: itemId })) : fit)];
  const items = { ...itemsOf(rc, by.uid, mine) };
  const it = rc.items.find((x) => x.id === itemId);
  // Đã tích lúc gửi ảnh trước (ảnh đó đang kiểm tra hoặc chưa đạt) thì giữ giờ đó
  if (it && !items[it.id] && !needsItemPhoto(it, { photos })) items[it.id] = mine?.items?.[it.id] || now();
  // Tự kiểm tra ảnh: ảnh vừa gửi chưa tính, máy chủ kiểm tra xong mới ghi hoàn tất
  const sent = { ...mine, items, photos, photosPurged: false } as RollcallProgress;
  const done = completeNow(rc, itemsOf(rc, by.uid, sent), sent);
  const doneAt = done ? mine?.doneAt || now() : null;
  if (mine) await api().update('rollcallProgress', progressId(rc.id, by.uid), { photos, ...(it && items[it.id] ? { [`items.${it.id}`]: items[it.id] } : {}), doneAt, updatedAt: now() });
  else await writeProgress(rc, by, items, doneAt, photos);
  return done;
}

/** Bỏ một ảnh xác nhận (còn ít hơn số ảnh tối thiểu của điểm danh hoặc của một việc thì thôi tính hoàn tất) */
export async function removeRollcallPhoto(rc: Rollcall, by: Actor, mine: RollcallProgress, index: number) {
  const old = photosOf(mine)[index];
  if (!old) return;
  const photos = photosOf(mine).filter((_, i) => i !== index);
  const left = { ...mine, photos };
  // Việc bắt buộc ảnh không còn đủ ảnh: bỏ tích luôn
  const it = rc.items.find((x) => x.id === old.item);
  const untick = it && needsItemPhoto(it, left) ? { [`items.${it.id}`]: F.del() } : {};
  const done = completeNow(rc, itemsOf(rc, by.uid, left), left);
  await api().update('rollcallProgress', progressId(rc.id, by.uid), { photos, ...untick, doneAt: done ? mine.doneAt || now() : null, updatedAt: now() });
  for (const p of [old.path, old.thumbPath]) if (p) void api().removeFile(p).catch(() => {});
}

/** Ghi gộp: giữ kết quả kiểm tra ảnh (checks, accepted) và việc đã tích đang chờ kiểm tra ảnh */
function writeProgress(rc: Rollcall, by: Actor, items: Record<string, number>, doneAt: number | null, photos: Photo[]) {
  const data = {
    rollcallId: rc.id,
    storeCode: rc.storeCode,
    uid: by.uid,
    name: by.name.slice(0, 80),
    items,
    photos,
    doneAt,
    rcCreatedAt: rc.createdAt,
    updatedAt: now(),
  };
  return api().set('rollcallProgress', progressId(rc.id, by.uid), data, true);
}

/** Quản lý, người tạo, người phụ trách xem ảnh máy chấm chưa đạt rồi chấp nhận (hoặc bỏ chấp nhận). Máy chủ tính lại hoàn tất. */
export async function acceptRollcallPhoto(rc: Rollcall, prog: RollcallProgress, photo: Photo, by: Actor, on: boolean) {
  const t = now();
  await api().update('rollcallProgress', prog.id, { [`accepted.${photoKey(photo)}`]: on ? { uid: by.uid, name: by.name.slice(0, 80), at: t } : F.del(), updatedAt: t });
  if (prog.uid !== by.uid)
    await notify([prog.uid], rc.storeCode, by, {
      title: `${on ? 'Ảnh được chấp nhận' : 'Ảnh không được chấp nhận'} · ${rc.title}`,
      body: on ? `${by.name} đã xem và chấp nhận ảnh bạn gửi.` : `${by.name} đã bỏ chấp nhận ảnh bạn gửi. Hãy gửi ảnh khác.`,
      link: `rollcall:${rc.id}`,
      level: on ? 'normal' : 'high',
    });
}

/** Ảnh chờ kiểm tra quá lâu (máy chủ bị ngắt giữa chừng): nhờ máy chủ kiểm tra lại */
export const recheckRollcallPhotos = (prog: RollcallProgress) => api().update('rollcallProgress', prog.id, { updatedAt: now() });

/** Ai trong kho cũng nhắc được người chưa xong; thông báo ghi rõ ai nhắc. Mỗi máy chặn nhắc dồn 10 phút/người. */
export async function nudgeRollcall(rc: Rollcall, by: Actor, uids: string[]) {
  const due = rc.dueAt ? ` · hạn ${dueText(rc.dueAt)}` : '';
  await notify(uids, rc.storeCode, by, { title: `${by.name} nhắc bạn điểm danh`, body: `${rc.title}${due}`, link: `rollcall:${rc.id}`, level: 'high' });
  markNudged(rc.id, uids);
}

/** Lưu danh sách bình luận. Gọi trước khi lưu điểm danh: máy chủ chia câu ngay khi điểm danh được lưu */
export const saveRollcallPool = (id: string, storeCode: string, items: Record<string, string[]>) =>
  api().set('rollcallPools', id, { id, storeCode, items, updatedAt: now() });
/** Chia câu cho người còn thiếu (người mới vào nhóm); câu đã giao giữ nguyên */
export const askRollcallComments = (rc: Rollcall) => api().update('rollcalls', rc.id, { commentsAsk: now(), updatedAt: now() });

/** Đóng / mở lại: quản lý, người tạo hoặc người phụ trách. Mở lại thì nhắc lại tiếp (nếu có bật). */
export async function closeRollcall(rc: Rollcall, closed: boolean, by?: Actor) {
  const t = now();
  await api().update('rollcalls', rc.id, {
    closed,
    closedAt: closed ? t : null,
    closedByName: closed && by ? by.name.slice(0, 80) : null,
    repeatNextAt: closed ? null : firstRepeatAt(rc.repeatMinutes, t),
    updatedAt: t,
  });
}

/** Xoá điểm danh; máy chủ tự xoá các bản ghi tiến độ đi kèm */
export async function deleteRollcall(rc: Rollcall) {
  const paths = (rc.media || []).map((m) => m.path).filter((p): p is string => !!p);
  // Ảnh, video dùng chung với bản nhân bản: chỉ xoá tệp khi không điểm danh nào khác còn dùng
  const inUse = new Set<string>();
  if (paths.length) {
    const others = await api()
      .query<Rollcall>('rollcalls', [['storeCode', '==', rc.storeCode]])
      .catch(() => null);
    if (!others) paths.forEach((p) => inUse.add(p)); // không kiểm tra được thì giữ tệp
    else for (const o of others) if (o.id !== rc.id) for (const m of o.media || []) if (m.path) inUse.add(m.path);
  }
  await api().remove('rollcalls', rc.id);
  for (const p of paths) if (!inUse.has(p)) await api().removeFile(p).catch(() => {});
}

// ---------------- Báo cáo khai thác ----------------
export interface SalesInput {
  storeCode: string;
  by: Actor & { userCode?: string | null };
  revenue: number;
  revenueExpr: string;
  flags: SalesReport['flags'];
  slow: NonNullable<SalesReport['slow']>;
  items: Record<string, number>;
  amounts: Record<string, number>;
  extras: SalesReport['extras'];
  names: Record<string, string>;
  groupOf: SalesReport['groupOf'];
  groupQty: SalesReport['groupQty'];
  qty: number;
  note: string;
  text: string;
  mentions: string[];
}

/** Lưu báo cáo khai thác (tạo mới hoặc sửa). id cố định cho mỗi lần soạn: bấm lại khi mạng chậm không tạo trùng. */
export async function saveSalesReport(input: SalesInput, id: string, existing?: SalesReport | null): Promise<string> {
  const t = now();
  const data: Omit<SalesReport, 'id'> = {
    storeCode: input.storeCode,
    uid: existing?.uid || input.by.uid,
    userName: existing?.userName || input.by.name,
    userCode: existing ? existing.userCode ?? null : input.by.userCode || null,
    date: existing?.date || vnDate(t),
    createdAt: existing?.createdAt || t,
    updatedAt: t,
    revenue: input.revenue,
    revenueExpr: input.revenueExpr,
    flags: input.flags,
    slow: input.slow,
    items: input.items,
    amounts: input.amounts,
    extras: input.extras,
    names: input.names,
    groupOf: Object.fromEntries(Object.entries(input.groupOf).filter(([k]) => k in input.items || k in input.amounts)),
    groupQty: input.groupQty,
    qty: input.qty,
    note: input.note,
    mentions: input.mentions,
    text: input.text,
  };
  await api().set('salesReports', id, data as unknown as Record<string, unknown>);
  if (api().mode === 'demo') await aggregateSalesLocal(data.storeCode, data.uid, data.date);
  const tagged = input.mentions.filter((u) => u !== input.by.uid);
  if (tagged.length && input.note.trim()) await notifyMentions(tagged, input.storeCode, input.by, 'báo cáo khai thác', input.note.trim(), `sales:${id}`);
  return id;
}

export async function deleteSalesReport(r: SalesReport) {
  await api().remove('salesReports', r.id);
  if (api().mode === 'demo') await aggregateSalesLocal(r.storeCode, r.uid, r.date);
}

/** Chế độ xem thử (không có máy chủ): tự cộng dồn số liệu giống Cloud Function onSalesReportWritten */
export async function aggregateSalesLocal(storeCode: string, uid: string, date: string) {
  const ym = date.slice(0, 7);
  const t = now();
  const reports = await api().query<SalesReport>('salesReports', [['storeCode', '==', storeCode], ['uid', '==', uid], ['date', '==', date]]);
  const who = reports[0];
  const day = sumAggs(reports.map(contribOf));
  const dayId = `${storeCode}_${date}_${uid}`;
  if (reports.length) await api().set('salesDaily', dayId, { ...day, storeCode, uid, date, ym, userName: who.userName, userCode: who.userCode || null, updatedAt: t });
  else await api().remove('salesDaily', dayId).catch(() => {});
  const days = await api().query<SalesAgg>('salesDaily', [['storeCode', '==', storeCode], ['uid', '==', uid], ['ym', '==', ym]]);
  const monthId = `${storeCode}_${ym}_${uid}`;
  if (days.length) await api().set('salesMonthly', monthId, { ...sumAggs(days), storeCode, uid, ym, userName: days[0].userName, userCode: days[0].userCode || null, updatedAt: t });
  else await api().remove('salesMonthly', monthId).catch(() => {});
  const storeDays = await api().query<SalesAgg>('salesDaily', [['storeCode', '==', storeCode], ['date', '==', date]]);
  await api().set('salesStoreDaily', `${storeCode}_${date}`, { ...sumAggs(storeDays), storeCode, date, ym, updatedAt: t });
  const months = await api().query<SalesAgg>('salesMonthly', [['storeCode', '==', storeCode], ['ym', '==', ym]]);
  const sorted = [...months].sort((a, b) => b.rev100 - a.rev100);
  await api().set('salesRanks', `${storeCode}_${ym}`, { storeCode, ym, ranks: Object.fromEntries(sorted.map((m, i) => [m.uid!, i + 1])), total: sorted.length, updatedAt: t });
}

// ---------------- Kiểm kê (theo từng đợt) ----------------
export async function saveInventoryArea(area: Partial<InventoryArea> & { storeCode: string }) {
  if (area.id) {
    const { id, ...patch } = area;
    await api().update('inventoryAreas', id, patch as Record<string, unknown>);
    return id;
  }
  const id = api().newId();
  await api().set('inventoryAreas', id, { active: true, order: 999, ownerUids: [], createdAt: now(), ...area, id });
  return id;
}

export async function deleteInventoryArea(id: string) {
  await api().remove('inventoryAreas', id);
}

export async function createInventorySession(
  input: { storeCode: string; title: string; note?: string; startAt?: number | null; dueAt?: number | null; showAt?: number | null; templateId?: string | null; areas: InventorySessionArea[] },
  by: Actor,
) {
  const id = api().newId();
  const t = now();
  // Hẹn giờ gửi: người kiểm kê chưa thấy đợt này, đến giờ máy chủ mới báo
  const showAt = isPending(input.showAt, t + 60000) ? input.showAt : null;
  const data: InventorySession = {
    id,
    storeCode: input.storeCode,
    title: input.title.trim(),
    note: input.note?.trim() || '',
    startAt: input.startAt || null,
    dueAt: input.dueAt || null,
    showAt,
    templateId: input.templateId || null,
    areas: input.areas,
    status: 'open',
    createdBy: by.uid,
    createdByName: by.name,
    createdAt: t,
    updatedAt: t,
  };
  await batchAll([{ type: 'set', col: 'inventorySessions', id, data: data as unknown as Record<string, unknown> }, ...(showAt ? [] : inventoryNoteOps(data, by))]);
  return id;
}

/** Thông báo đợt kiểm kê mới cho người phụ trách các nhóm hàng */
function inventoryNoteOps(ses: InventorySession, by: Actor): BatchOp[] {
  const targets = [...new Set(ses.areas.flatMap((a) => a.ownerUids).filter(Boolean))];
  const start = ses.startAt ? ` · Bắt đầu ${dueText(ses.startAt)}` : '';
  const due = ses.dueAt ? ` · Hạn ${dueText(ses.dueAt)}` : '';
  return notifyOps(targets, ses.storeCode, by, {
    title: `Đợt kiểm kê mới · ${ses.title}`,
    body: `${by.name} vừa mở đợt kiểm kê (${ses.areas.length} nhóm hàng)${start}${due}.`,
    link: `inventory-session:${ses.id}`,
    level: 'high',
  });
}

/** Gửi ngay đợt kiểm kê đang hẹn giờ */
export async function releaseInventorySession(ses: InventorySession, by: Actor) {
  await batchAll([{ type: 'update', col: 'inventorySessions', id: ses.id, data: { showAt: null, updatedAt: now() } }, ...inventoryNoteOps({ ...ses, showAt: null }, by)]);
}

export async function updateInventorySession(id: string, patch: Partial<InventorySession>) {
  await api().update('inventorySessions', id, { ...patch, updatedAt: now() } as Record<string, unknown>);
}

export async function closeInventorySession(session: InventorySession, by: Actor, closed: boolean) {
  await api().update('inventorySessions', session.id, {
    status: closed ? 'closed' : 'open',
    closedAt: closed ? now() : null,
    closedByName: closed ? by.name : null,
    updatedAt: now(),
  });
}

export async function deleteInventorySession(id: string) {
  await api().remove('inventorySessions', id);
}

export async function submitInventoryReport(params: {
  storeCode: string;
  session: InventorySession;
  area: InventorySessionArea;
  by: Actor;
  photos: Photo[];
  surplus: number;
  shortage: number;
  note: string;
  completed: boolean;
  issuePhotos: InventoryIssuePhoto[];
  existing?: InventoryReport | null;
  mentions?: string[];
  reviewers?: string[];
}) {
  const id = inventoryReportId(params.session.id, params.area.id);
  const t = now();
  const prevContributors = params.existing?.contributors || [];
  const contributors = [...prevContributors.filter((c) => c.uid !== params.by.uid), { uid: params.by.uid, name: params.by.name, at: t }].slice(-20);
  const wasFailed = params.existing?.review?.result === 'fail';
  const data: InventoryReport = {
    id,
    storeCode: params.storeCode,
    sessionId: params.session.id,
    areaId: params.area.id,
    areaName: params.area.name,
    uid: params.by.uid,
    userName: params.by.name,
    contributors,
    photos: params.photos,
    surplus: Math.max(0, Math.round(params.surplus || 0)),
    shortage: Math.max(0, Math.round(params.shortage || 0)),
    note: params.note.trim(),
    completed: params.completed,
    issuePhotos: params.issuePhotos,
    submittedAt: params.existing?.submittedAt || t,
    updatedAt: t,
    attempt: (params.existing?.attempt || 0) + 1,
    review: null,
    ...(wasFailed && params.existing?.review ? { previousReview: params.existing.review } : params.existing?.previousReview ? { previousReview: params.existing.previousReview } : {}),
  };

  // Thông báo cho quản lý / người chấm khi: nhân viên hoàn tất hoặc cập nhật lại báo cáo bị yêu cầu làm lại
  const notifyManagers = params.completed || wasFailed;
  const managerTargets = notifyManagers
    ? [...new Set([params.existing?.review?.by || '', ...(params.reviewers || [])].filter((u) => u && u !== params.by.uid))]
    : [];
  const mentionTargets = (params.mentions || []).filter((u) => !managerTargets.includes(u));
  const diffTxt = [data.surplus ? `Dư ${data.surplus}` : '', data.shortage ? `Thiếu ${data.shortage}` : ''].filter(Boolean).join(' · ') || 'Không lệch';

  await batchAll(
    [
      { type: 'set', col: 'inventoryReports', id, data: data as unknown as Record<string, unknown> },
      ...(managerTargets.length
        ? notifyOps(managerTargets, params.storeCode, params.by, {
            title: wasFailed ? `Đã cập nhật Kiểm kê · ${params.area.name}` : `Kiểm kê hoàn tất · ${params.area.name}`,
            body: `${params.by.name} (${params.session.title}) · ${diffTxt}. Chạm để kiểm tra và duyệt.`,
            link: `inventory-report:${id}`,
            level: 'high',
          })
        : []),
      ...(mentionTargets.length && data.note
        ? notifyOps(mentionTargets, params.storeCode, params.by, mentionMsg(params.by, `kiểm kê ${params.area.name}`, data.note, `inventory-report:${id}`))
        : []),
    ],
    `inv:${id}:${data.attempt}:${sig([data.surplus, data.shortage, data.completed, data.note, data.photos.length, data.issuePhotos.length])}`,
  );
  return id;
}

export async function reviewInventoryReport(
  rep: InventoryReport,
  session: InventorySession | undefined,
  by: Actor,
  result: 'pass' | 'fail',
  note: string,
) {
  await api().update('inventoryReports', rep.id, {
    review: { result, note: note.trim(), by: by.uid, byName: by.name, at: now() },
  });
  const area = session?.areas.find((a) => a.id === rep.areaId);
  const targets = [...new Set([rep.uid, ...(area?.ownerUids || [])].filter((u) => u && u !== by.uid))];
  if (targets.length) {
    await notify(targets, rep.storeCode, by, {
      title: result === 'pass' ? `Đã duyệt Kiểm kê · ${rep.areaName}` : `Kiểm kê cần kiểm tra lại · ${rep.areaName}`,
      body: result === 'pass' ? `${by.name} đã duyệt báo cáo kiểm kê khu vực ${rep.areaName}.` : `${by.name}: ${note.trim() || 'Vui lòng kiểm tra và cập nhật lại.'}`,
      link: `inventory-report:${rep.id}`,
      level: result === 'fail' ? 'high' : 'normal',
    });
  }
}
