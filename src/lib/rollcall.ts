// Điểm danh: ai cần làm, ai đã xong, ai nghỉ phép. Dùng chung cho màn hình, thông báo và máy chủ (bản sao trong functions).
import { onLeave } from './reports';
import { vnDate, vnTime } from './time';
import type { Leave, Photo, Rollcall, RollcallAudience, RollcallItem, RollcallProgress, UserProfile } from './types';
import { safeUrl, splitLink } from './safeUrl';
import { isPending } from './schedule';
import { okPhotos } from './photoCheck';

/**
 * Người thuộc nhóm cần điểm danh. Quản lý, admin điểm danh như mọi người (kể cả người tạo):
 * "Tất cả" là mọi người đang làm trong kho; muốn riêng nhóm nào thì chọn nhóm (Quản lý / Nhân viên AIO / PG), hãng hoặc từng người.
 */
export function inAudience(a: RollcallAudience, u: UserProfile): boolean {
  if (u.status !== 'active') return false;
  switch (a.type) {
    case 'all':
    case 'everyone':
      return true;
    case 'department':
      return u.department === a.value;
    case 'brand':
      return u.role === 'pg' && u.brand === a.value;
    case 'role':
      return u.role === a.value;
    case 'people':
      return (a.uids || []).includes(u.uid);
  }
  return false;
}

export const isTarget = (rc: Rollcall, u: UserProfile) => inAudience(rc.audience, u);

/** Người phụ trách: theo dõi, nhắc và đóng điểm danh. Chưa chọn ai thì người tạo phụ trách. */
export const ownersOf = (rc: Pick<Rollcall, 'owners' | 'createdBy'>) => (rc.owners?.length ? rc.owners : [rc.createdBy]);
export const isOwner = (rc: Pick<Rollcall, 'owners' | 'createdBy'>, uid?: string | null) => !!uid && ownersOf(rc).includes(uid);

/** Điểm danh có liên quan tới tôi: phải điểm danh, phụ trách hoặc đã tạo */
export const involves = (rc: Rollcall, u: UserProfile | null) => !!u && (isTarget(rc, u) || isOwner(rc, u.uid) || rc.createdBy === u.uid);

/** Lựa chọn nhắc lại người chưa xong */
export const REPEAT_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: 'Không nhắc lại' },
  { value: 30, label: 'Mỗi 30 phút' },
  { value: 60, label: 'Mỗi 1 giờ' },
  { value: 120, label: 'Mỗi 2 giờ' },
  { value: 240, label: 'Mỗi 4 giờ' },
];

/** Lần nhắc lại đầu tiên tính từ lúc lưu (không nhắc nếu đã quá hạn hoặc tắt nhắc lại) */
export function firstRepeatAt(repeatMinutes: number | null | undefined, at: number): number | null {
  return repeatMinutes ? at + repeatMinutes * 60_000 : null;
}

/** Thống kê đầy đủ: ai xong, ai chưa, ai nghỉ; tỉ lệ, người xong trễ hạn */
export interface RollcallStats {
  targets: UserProfile[];
  done: UserProfile[];
  notDone: UserProfile[];
  onLeave: UserProfile[];
  late: number;
  pct: number;
}

export function rollcallStats(rc: Rollcall, members: UserProfile[], leaves: Leave[], doneAt: (uid: string) => number | null): RollcallStats {
  const { targets, onLeave: off } = rollcallPeople(rc, members, leaves);
  const done = targets.filter((m) => doneAt(m.uid));
  const notDone = targets.filter((m) => !doneAt(m.uid));
  const late = rc.dueAt ? done.filter((m) => (doneAt(m.uid) || 0) > rc.dueAt!).length : 0;
  return { targets, done, notDone, onLeave: off, late, pct: targets.length ? Math.round((done.length / targets.length) * 100) : 0 };
}

// ---- Chống nhắc dồn: mỗi máy nhắc một người tối đa 1 lần mỗi 10 phút cho một điểm danh ----
export const NUDGE_GAP_MS = 10 * 60_000;
const nudgeKey = (rcId: string) => `nv-rc-nudge-${rcId}`;

export function nudgedAt(rcId: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(nudgeKey(rcId)) || '{}') || {};
  } catch {
    return {};
  }
}

/** Chia danh sách thành người nhắc được ngay và người vừa được nhắc (còn chờ bao lâu) */
export function nudgeSplit(rcId: string, uids: string[], at = Date.now()): { ready: string[]; waitMs: number } {
  const last = nudgedAt(rcId);
  const ready = uids.filter((u) => !last[u] || at - last[u] >= NUDGE_GAP_MS);
  const waits = uids.filter((u) => !ready.includes(u)).map((u) => NUDGE_GAP_MS - (at - last[u]));
  return { ready, waitMs: waits.length ? Math.max(0, Math.min(...waits)) : 0 };
}

export function markNudged(rcId: string, uids: string[], at = Date.now()) {
  try {
    const last = nudgedAt(rcId);
    // Bỏ mốc cũ để bộ nhớ không phình
    for (const [u, t] of Object.entries(last)) if (at - t > NUDGE_GAP_MS) delete last[u];
    for (const u of uids) last[u] = at;
    localStorage.setItem(nudgeKey(rcId), JSON.stringify(last));
  } catch {
    /* trình duyệt chặn bộ nhớ: vẫn nhắc được, chỉ không chặn nhắc dồn */
  }
}

/** Ngày xét nghỉ phép: ngày hạn chót (không có hạn thì hôm nay) */
export const leaveDateOf = (rc: Rollcall) => vnDate(rc.dueAt || Date.now());

/** Người cần điểm danh (đã bỏ người nghỉ phép được duyệt) và người nghỉ */
export function rollcallPeople(rc: Rollcall, members: UserProfile[], leaves: Leave[]): { targets: UserProfile[]; onLeave: UserProfile[] } {
  const date = leaveDateOf(rc);
  const all = members.filter((m) => isTarget(rc, m));
  const off = all.filter((m) => onLeave(leaves, m.uid, date));
  return { targets: all.filter((m) => !off.includes(m)), onLeave: off };
}

/**
 * Việc bắt buộc ảnh mà người này chưa gửi ảnh của việc đó (ảnh đã bị dọn theo thời hạn lưu thì coi như đã gửi).
 * Điểm danh bật tự kiểm tra ảnh: chỉ ảnh đạt mới tính, ảnh đang kiểm tra hoặc chưa đạt thì việc vẫn còn thiếu ảnh.
 */
export function needsItemPhoto(rc: Rollcall, it: RollcallItem, mine?: RollcallProgress | null): boolean {
  if (!it.requirePhoto || okPhotos(rc, mine).some((p) => p.item === it.id)) return false;
  return !(mine?.photosPurged && !photosOf(mine).some((p) => p.item === it.id));
}

/**
 * Việc đã xác nhận của một người: bản ghi mới, không có thì đọc kiểu cũ.
 * Việc bắt buộc ảnh mà chưa có ảnh thì chưa tính, kể cả đã tích từ trước khi quản lý bật yêu cầu ảnh.
 */
export function itemsOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): Record<string, number> {
  const ticks = mine?.items ?? rc.progress?.[uid]?.items ?? {};
  return Object.fromEntries(rc.items.filter((it) => ticks[it.id] && !needsItemPhoto(rc, it, mine)).map((it) => [it.id, ticks[it.id]]));
}

export function doneAtOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): number | null {
  if (mine) return mine.doneAt || null;
  return rc.doneBy?.[uid] || rc.progress?.[uid]?.doneAt || null;
}

/** Ảnh chung tối đa mỗi người gửi cho một điểm danh */
export const RC_MAX_PHOTOS = 6;
/** Ảnh tối đa mỗi người gửi cho một việc bắt buộc ảnh */
export const RC_ITEM_PHOTOS = 3;
/** Tổng số ảnh của một người trong một điểm danh (giới hạn trong firestore.rules) */
export const RC_TOTAL_PHOTOS = 100;

export const photosOf = (mine?: RollcallProgress | null) => mine?.photos || [];

/** Ảnh kèm vị trí trong danh sách ảnh của người đó (để xem, xoá đúng ảnh) */
export interface PhotoAt {
  p: Photo;
  i: number;
}
export const itemPhotos = (photos: Photo[], itemId: string): PhotoAt[] => photos.map((p, i) => ({ p, i })).filter((x) => x.p.item === itemId);
/** Ảnh chung: không gắn việc nào, hoặc việc đó đã bị bỏ khỏi điểm danh */
export const generalPhotos = (rc: Pick<Rollcall, 'items'>, photos: Photo[]): PhotoAt[] => photos.map((p, i) => ({ p, i })).filter((x) => !x.p.item || !rc.items.some((it) => it.id === x.p.item));

/** Còn gửi thêm được bao nhiêu ảnh cho một việc (itemId) hoặc ảnh chung */
export function photoRoom(rc: Pick<Rollcall, 'items'>, photos: Photo[], itemId?: string): number {
  const room = itemId ? RC_ITEM_PHOTOS - itemPhotos(photos, itemId).length : RC_MAX_PHOTOS - generalPhotos(rc, photos).length;
  return Math.max(0, Math.min(room, RC_TOTAL_PHOTOS - photos.length));
}

/** Các link mở được của một việc: link đã gắn và link nằm sẵn trong nội dung việc */
export function itemLinks(it: RollcallItem): string[] {
  const inText = [...it.text.matchAll(/https?:\/\/\S+/gi)].map((m) => splitLink(m[0])?.url);
  return [...new Set([it.link, ...inText].map(safeUrl).filter(Boolean))];
}

/** Đủ điều kiện hoàn tất: tích đủ mọi việc (items lấy từ itemsOf: việc thiếu ảnh không tính), và có ảnh được tính (okPhotos) nếu điểm danh bắt buộc ảnh */
export function completeNow(rc: Pick<Rollcall, 'items' | 'requirePhoto'>, items: Record<string, number>, photoCount: number): boolean {
  return rc.items.length > 0 && rc.items.every((i) => items[i.id]) && (!rc.requirePhoto || photoCount > 0);
}

/** Quá hạn: còn mở, đã qua hạn chót */
export const isOverdue = (rc: Rollcall, at = Date.now()) => !rc.closed && !!rc.dueAt && rc.dueAt < at;

export const rollcallDone = (rc: Rollcall, uid: string, mine?: RollcallProgress | null) => !!doneAtOf(rc, uid, mine);

/** Điểm danh tôi còn phải làm (chưa xong, chưa đóng) */
export function myPendingRollcalls(list: Rollcall[], me: UserProfile | null, mine: Record<string, RollcallProgress> = {}): Rollcall[] {
  if (!me) return [];
  return list.filter((r) => !r.closed && !isPending(r.showAt) && isTarget(r, me) && !rollcallDone(r, me.uid, mine[r.id]));
}

/** Đếm người đã xong trong số người cần làm (không tính người nghỉ) */
export function rollcallCount(rc: Rollcall, members: UserProfile[], leaves: Leave[]): { done: number; total: number; onLeave: number } {
  const { targets, onLeave: off } = rollcallPeople(rc, members, leaves);
  return { done: targets.filter((m) => rollcallDone(rc, m.uid)).length, total: targets.length, onLeave: off.length };
}

/** Tin nhắn danh sách chưa điểm danh, chia theo nhóm, để dán vào nhóm Zalo */
export function notDoneText(rc: Rollcall, notDone: UserProfile[], total: number, groupOf: (u: UserProfile) => string, link?: string): string {
  const groups = new Map<string, string[]>();
  notDone.forEach((u) => groups.set(groupOf(u), [...(groups.get(groupOf(u)) || []), u.fullName]));
  const lines = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([g, names]) => `• ${g} (${names.length}): ${names.join(', ')}`);
  const d = rc.dueAt ? vnDate(rc.dueAt) : '';
  const due = rc.dueAt ? `Hạn: ${vnTime(rc.dueAt)} ${d.slice(8)}/${d.slice(5, 7)}` : null;
  return [`📋 Điểm danh: ${rc.title}`, ...(due ? [due] : []), `Chưa hoàn tất ${notDone.length}/${total} người:`, ...lines, link ? `👉 Bấm vào link để điểm danh ngay: ${link}` : '👉 Mở app Nhắc việc → Điểm danh để xác nhận.'].join('\n');
}
