// Điểm danh: ai cần làm, ai đã xong, ai nghỉ phép. Dùng chung cho màn hình, thông báo và máy chủ (bản sao trong functions).
import { onLeave } from './reports';
import { vnDate, vnTime } from './time';
import type { Leave, Photo, Rollcall, RollcallAudience, RollcallItem, RollcallProgress, UserProfile } from './types';
import { safeUrl, splitLink } from './safeUrl';
import { isPending } from './schedule';
import { countedOf } from './photoCheck';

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

/** Số ảnh tối thiểu của một việc hoặc của cả điểm danh; 0 là không bắt buộc ảnh (bản cũ chưa có minPhotos: 1 ảnh) */
export const minPhotosOf = (x: { requirePhoto?: boolean; minPhotos?: number | null }) => (x.requirePhoto ? Math.max(1, x.minPhotos || 1) : 0);

type Sent = Pick<RollcallProgress, 'photos' | 'photosPurged' | 'checks' | 'accepted'>;

/** Số ảnh còn thiếu của một việc (ảnh đã bị dọn theo thời hạn lưu thì coi như đã gửi đủ) */
export const itemPhotosLeft = (it: RollcallItem, mine?: Sent | null) => (mine?.photosPurged ? 0 : Math.max(0, minPhotosOf(it) - itemPhotos(photosOf(mine), it.id).length));

/** Việc bắt buộc ảnh mà người này chưa gửi đủ ảnh của việc đó */
export const needsItemPhoto = (it: RollcallItem, mine?: Sent | null) => itemPhotosLeft(it, mine) > 0;

/** Số ảnh chung còn phải gửi để đủ mức của cả điểm danh, sau khi mọi việc đã gửi đủ ảnh riêng (ảnh riêng cũng được tính) */
export function generalPhotosLeft(rc: Pick<Rollcall, 'items' | 'requirePhoto' | 'minPhotos'>, mine?: Sent | null): number {
  if (mine?.photosPurged) return 0;
  const coming = rc.items.reduce((n, it) => n + itemPhotosLeft(it, mine), 0);
  return Math.max(0, minPhotosOf(rc) - photosOf(mine).length - coming);
}

/**
 * Việc đã xác nhận của một người: bản ghi mới, không có thì đọc kiểu cũ.
 * Việc bắt buộc ảnh mà chưa đủ ảnh thì chưa tính, kể cả đã tích từ trước khi quản lý bật yêu cầu ảnh.
 */
export function itemsOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): Record<string, number> {
  const ticks = mine?.items ?? rc.progress?.[uid]?.items ?? {};
  const sure = countedOf(rc, mine);
  return Object.fromEntries(rc.items.filter((it) => ticks[it.id] && !needsItemPhoto(it, sure)).map((it) => [it.id, ticks[it.id]]));
}

export function doneAtOf(rc: Rollcall, uid: string, mine?: RollcallProgress | null): number | null {
  if (mine) return mine.doneAt || null;
  return rc.doneBy?.[uid] || rc.progress?.[uid]?.doneAt || null;
}

/** Số ảnh tối thiểu lớn nhất người soạn đặt được cho một việc */
export const RC_ITEM_MIN_LIMIT = 10;
/** Số ảnh tối thiểu lớn nhất người soạn đặt được cho cả điểm danh */
export const RC_MIN_LIMIT = 20;
/** Tổng số ảnh của một người trong một điểm danh (giới hạn trong firestore.rules) */
export const RC_TOTAL_PHOTOS = 100;

/** Ảnh tối đa mỗi người gửi cho một việc bắt buộc ảnh: luôn dư 2 ảnh so với mức tối thiểu */
export const itemPhotoMax = (it: RollcallItem) => Math.max(1, minPhotosOf(it)) + 2;
/** Ảnh chung tối đa mỗi người gửi cho một điểm danh */
export const generalPhotoMax = (rc: Pick<Rollcall, 'requirePhoto' | 'minPhotos'>) => Math.max(6, minPhotosOf(rc) + 2);

export const photosOf = (mine?: Pick<RollcallProgress, 'photos'> | null) => mine?.photos || [];

/** Ảnh kèm vị trí trong danh sách ảnh của người đó (để xem, xoá đúng ảnh) */
export interface PhotoAt {
  p: Photo;
  i: number;
}
export const itemPhotos = (photos: Photo[], itemId: string): PhotoAt[] => photos.map((p, i) => ({ p, i })).filter((x) => x.p.item === itemId);
/** Ảnh chung: không gắn việc nào, hoặc việc đó đã bị bỏ khỏi điểm danh */
export const generalPhotos = (rc: Pick<Rollcall, 'items'>, photos: Photo[]): PhotoAt[] => photos.map((p, i) => ({ p, i })).filter((x) => !x.p.item || !rc.items.some((it) => it.id === x.p.item));

/** Còn gửi thêm được bao nhiêu ảnh cho một việc (itemId) hoặc ảnh chung */
export function photoRoom(rc: Pick<Rollcall, 'items' | 'requirePhoto' | 'minPhotos'>, photos: Photo[], itemId?: string): number {
  const it = rc.items.find((x) => x.id === itemId);
  const room = it ? itemPhotoMax(it) - itemPhotos(photos, it.id).length : generalPhotoMax(rc) - generalPhotos(rc, photos).length;
  // Chừa chỗ cho ảnh bắt buộc còn thiếu của các việc khác: không để hết lượt trước khi đủ ảnh
  const keep = rc.items.reduce((n, x) => n + (x === it ? 0 : itemPhotosLeft(x, { photos })), 0);
  return Math.max(0, Math.min(room, RC_TOTAL_PHOTOS - photos.length - keep));
}

/** Như photoRoom, tính theo tiến độ: ảnh máy chấm chưa đạt không chiếm chỗ, gửi ảnh khác được ngay mà không phải xoá ảnh cũ trước */
export const photoRoomOf = (rc: Pick<Rollcall, 'items' | 'requirePhoto' | 'minPhotos' | 'photoCheck'>, mine?: Sent | null, itemId?: string) =>
  Math.max(0, Math.min(photoRoom(rc, photosOf(countedOf(rc, mine, false)), itemId), RC_TOTAL_PHOTOS - photosOf(mine).length));

/** Các link mở được của một việc: link đã gắn và link nằm sẵn trong nội dung việc */
export function itemLinks(it: RollcallItem): string[] {
  const inText = [...it.text.matchAll(/https?:\/\/\S+/gi)].map((m) => splitLink(m[0])?.url);
  return [...new Set([it.link, ...inText].map(safeUrl).filter(Boolean))];
}

const CLIP_HOSTS = /(^|\.)(tiktok\.com|facebook\.com|fb\.com|fb\.watch)$/;
/** Link TikTok, Facebook: có ô dán bình luận */
export function isClipLink(url: string): boolean {
  try {
    return CLIP_HOSTS.test(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}
/** Danh sách bình luận dán vào: mỗi dòng một câu; bỏ số thứ tự, gạch đầu dòng, ngoặc kép bao quanh, câu trùng */
export function parseComments(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line
      .trim()
      .replace(/^(?:[-•*]|\d{1,3}[.)])\s+/, '')
      .replace(/^["“”]+|["“”]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t || t.startsWith('```') || t.length > 500) continue;
    const key = t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || t;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}
/** Link clip của một việc để mở khi bình luận */
export const clipLinkOf = (it: RollcallItem): string | null => itemLinks(it).find(isClipLink) || null;

/** Đủ điều kiện hoàn tất: tích đủ mọi việc (items lấy từ itemsOf: việc thiếu ảnh không tính), và đủ số ảnh nếu điểm danh bắt buộc ảnh (bật tự kiểm tra thì chỉ đếm ảnh đạt) */
export function completeNow(rc: Pick<Rollcall, 'items' | 'requirePhoto' | 'minPhotos' | 'photoCheck'>, items: Record<string, number>, mine?: Sent | null): boolean {
  const sure = countedOf(rc, mine);
  return rc.items.length > 0 && rc.items.every((i) => items[i.id]) && (!!sure?.photosPurged || photosOf(sure).length >= minPhotosOf(rc));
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
