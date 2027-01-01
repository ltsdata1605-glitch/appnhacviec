// Điểm danh: nội dung (chữ, ảnh, video, link) + nhiều đầu việc; từng người tích đủ mới hoàn tất.
// Mọi người trong kho (kể cả quản lý) cùng điểm danh, cùng xem ai xong ai chưa, ai cũng nhắc được.
// Người phụ trách theo dõi, nhắc và đóng điểm danh khi xong.
import { StatsButton } from '../stats/StatsButton';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, ClearInput, Empty, Group, Img, Loading, NumberStepper, Pill, Ring, SearchBar, Section, Segmented, SkeletonList, Switch, SwipeRow, type SwipeAction } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { MentionInput, MentionText } from '../../ui/Mention';
import { api } from '../../lib/backend';
import { compressImageFile } from '../../lib/image';
import { type Actor, acceptRollcallPhoto, addRollcallPhotos, closeRollcall, confirmAllRollcall, deleteRollcall, nudgeRollcall, progressId, recheckRollcallPhotos, releaseRollcall, removeRollcallPhoto, saveErrorText, saveRollcall, saveRollcallPool, toggleRollcallItem } from '../../lib/actions';
import { PHOTO_CHECKS, checkRule, checksOn, countedOf, isStuck, photoKey, photoProblems, photoState } from '../../lib/photoCheck';
import { uploadShots } from '../../lib/photos';
import { shotFromImageFile, type Shot } from '../../lib/image';
import { useProofCamera } from '../reports/Capture';
import { isPending, rollForward, sendAtProblem, sendAtText } from '../../lib/schedule';
import { ScheduledNotice, SendBadge, SendTimeSection } from '../../ui/Schedule';
import {
  REPEAT_OPTIONS,
  RC_ITEM_MIN_LIMIT,
  RC_MIN_LIMIT,
  RC_TOTAL_PHOTOS,
  clipLinkOf,
  doneAtOf,
  generalPhotoMax,
  generalPhotos,
  generalPhotosLeft,
  inAudience,
  involves,
  isClipLink,
  parseComments,
  isOverdue,
  isOwner,
  isTarget,
  itemLinks,
  itemPhotos,
  itemPhotosLeft,
  itemsOf,
  minPhotosOf,
  myPendingRollcalls,
  needsItemPhoto,
  notDoneText,
  nudgeSplit,
  ownersOf,
  photoRoomOf,
  photosOf,
  type PhotoAt,
  rollcallCount,
  rollcallDone,
  rollcallPeople,
  rollcallStats,
} from '../../lib/rollcall';
import { CommentTip, CommentsCell, TipsBox, useMyComments } from './Comments';
import { shareText } from '../../lib/cashExport';
import { appLink } from '../../lib/deepLink';
import { matches } from '../../lib/text';
import { REMIND_OPTIONS } from '../../lib/constants';
import { repeatText, type Repeat } from '../../lib/repeat';
import { RepeatSection } from '../../ui/RepeatSection';
import { fillQuickTitle, quickTitleOf, type QuickTitle } from '../../lib/quickTask';
import { addDays, dmy, dueLabel, fromInputs, friendly, now, stamp, vnDate, vnTime } from '../../lib/time';
import { PersonPicker, useActor } from '../shared';
import { QuickTitles } from './QuickTitles';
import { contactSwipe } from '../profile/contactActions';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { personGroup } from '../../lib/constants';
import type { Media, Photo, Rollcall, RollcallAudience, RollcallItem, RollcallPool, RollcallProgress, UserProfile } from '../../lib/types';
import { safeUrl, splitLink } from '../../lib/safeUrl';
import { readClip } from '../../lib/clipboard';

export function audienceLabel(a: RollcallAudience, nameOf: (u: string) => string): string {
  switch (a.type) {
    case 'all':
    case 'everyone':
      return 'Tất cả mọi người';
    case 'department':
      return a.value || 'Tất cả mọi người';
    case 'brand':
      return `PG ${a.value}`;
    case 'role':
      return a.value === 'pg' ? 'Tất cả PG' : a.value === 'staff' ? 'Tất cả Nhân viên AIO' : 'Quản lý';
    case 'people':
      return (a.uids || []).length <= 2 ? (a.uids || []).map(nameOf).join(', ') : `${(a.uids || []).length} người`;
  }
  return '';
}

const namesText = (uids: string[], nameOf: (u: string) => string) => (uids.length <= 2 ? uids.map(nameOf).join(', ') : `${nameOf(uids[0])} và ${uids.length - 1} người`);

/** Nhóm hiển thị của một người: Quản lý / Nhân viên AIO / PG theo hãng */
const groupOf = (u: UserProfile) => personGroup(u);

const waitText = (ms: number) => `${Math.max(1, Math.ceil(ms / 60000))} phút`;

/** Tự nhận diện liên kết trong nội dung */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>
            {p}
          </a>
        ) : (
          <MentionText key={i} text={p} />
        ),
      )}
    </>
  );
}

type UIApi = ReturnType<typeof useUI>;
type DataApi = ReturnType<typeof useStoreData>;

/** Đóng / mở lại điểm danh (hỏi trước khi đóng). Dùng chung cho màn chi tiết và thao tác trượt ở danh sách. */
async function toggleRollcallClosed(r: Rollcall, closed: boolean, ui: UIApi, d: DataApi, actor: Actor): Promise<void> {
  if (closed) {
    const { done, total } = rollcallCount(r, d.active, d.leaves);
    const ok = await ui.confirm(
      'Đóng điểm danh?',
      done < total ? `Còn ${total - done}/${total} người chưa xong. Sau khi đóng sẽ không ai xác nhận thêm được và app ngừng nhắc.` : `Mọi người đã xong (${done}/${total}). Đóng để lưu kết quả.`,
      'Đóng',
      done < total,
    );
    if (!ok) return;
  }
  try {
    await closeRollcall(r, closed, actor);
    ui.toast({ text: closed ? 'Đã đóng điểm danh' : 'Đã mở lại', icon: closed ? 'lock' : 'check', color: closed ? undefined : 'green' });
  } catch (e) {
    ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
  }
}

/** Xoá điểm danh (hỏi trước). Trả true nếu đã xoá. */
async function confirmDeleteRollcall(r: Rollcall, ui: UIApi): Promise<boolean> {
  if (!(await ui.confirm('Xoá điểm danh?', 'Xoá cả kết quả điểm danh của mọi người. Không thể hoàn tác.', 'Xoá', true))) return false;
  try {
    await deleteRollcall(r);
    ui.toast({ text: 'Đã xoá điểm danh', icon: 'trash' });
    return true;
  } catch (e) {
    ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    return false;
  }
}

/** Nhắc người chưa xong (người vừa được nhắc thì bỏ qua một lúc). Trả true nếu có gửi. */
async function nudgePeople(r: Rollcall, people: UserProfile[], label: string, ui: UIApi, actor: Actor): Promise<boolean> {
  const uids = people.map((m) => m.uid).filter((u) => u !== actor.uid);
  if (!uids.length || r.closed) return false;
  const { ready, waitMs } = nudgeSplit(r.id, uids);
  if (!ready.length) {
    ui.toast({ text: `Bạn vừa nhắc ${label}. Nhắc lại sau ${waitText(waitMs)}`, icon: 'clock' });
    return false;
  }
  try {
    await nudgeRollcall(r, actor, ready);
    const skipped = uids.length - ready.length;
    ui.toast({ text: skipped ? `Đã nhắc ${ready.length} người · ${skipped} người vừa được nhắc` : `Đã nhắc ${label}`, icon: 'bell', color: 'orange' });
    return true;
  } catch (e) {
    ui.alert({ title: 'Chưa nhắc được', message: saveErrorText(e) });
    return false;
  }
}

/**
 * Thao tác vuốt trên thẻ điểm danh: Nhắc người chưa xong (ai cũng nhắc được), Đóng / Mở lại (người phụ trách, quản lý, người tạo),
 * Xoá (quản lý, người tạo). Dùng cho danh sách điểm danh, Hôm nay và Tổng quan.
 */
export function useRollcallSwipe(): (r: Rollcall) => SwipeAction[] {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  return (r) => {
    const manage = s.isManager || r.createdBy === actor.uid;
    const canClose = manage || isOwner(r, actor.uid);
    const left = r.closed || isPending(r.showAt) ? [] : rollcallPeople(r, d.active, d.leaves).targets.filter((m) => m.uid !== actor.uid && !rollcallDone(r, m.uid));
    const nudge = async () => {
      if (await ui.confirm(`Nhắc ${left.length} người chưa xong?`, r.title, 'Gửi nhắc')) await nudgePeople(r, left, `${left.length} người`, ui, actor);
    };
    return [
      ...(left.length ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'indigo', onClick: () => void nudge() }] : []),
      ...(canClose
        ? [{ label: r.closed ? 'Mở lại' : 'Đóng', icon: 'lock' as const, color: r.closed ? 'green' : 'orange', onClick: () => void toggleRollcallClosed(r, !r.closed, ui, d, actor) }]
        : []),
      ...(manage ? [{ label: 'Xoá', icon: 'trash' as const, color: 'red', onClick: () => void confirmDeleteRollcall(r, ui) }] : []),
    ];
  };
}

export function RollcallListScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const me = s.profile;
  const canCreate = s.can('assign');
  const [seg, setSeg] = useState<'todo' | 'overdue' | 'done' | 'closed'>('todo');
  // Làm tròn theo phút: mục Quá hạn tự cập nhật khi màn hình vẽ lại
  const t = Math.floor(now() / 60000) * 60000;
  const list = useMemo(() => {
    const forMe = (r: Rollcall) => !!me && isTarget(r, me);
    const doneMe = (r: Rollcall) => !!me && rollcallDone(r, me.uid, d.rcMine[r.id]);
    const follow = (r: Rollcall) => !!me && (isOwner(r, me.uid) || r.createdBy === me.uid);
    // Quản lý thấy mọi điểm danh của kho; người khác thấy điểm danh mình phải làm hoặc phụ trách
    const base = canCreate ? d.rollcalls : d.rollcalls.filter((r) => involves(r, me));
    if (seg === 'closed') return base.filter((r) => r.closed);
    // Quá hạn: còn mở mà đã qua hạn chót (lọc riêng để dễ xem)
    if (seg === 'overdue') return base.filter((r) => isOverdue(r, t));
    // Đang mở: mọi điểm danh chưa đóng, kể cả đã quá hạn (quá hạn lên đầu vì hạn sớm nhất)
    const open = base.filter((r) => !r.closed);
    if (seg === 'done') return open.filter((r) => forMe(r) && doneMe(r) && !follow(r));
    // Cần làm: tôi chưa xong, hoặc tôi phụ trách / tạo (theo dõi tới khi đóng)
    return open.filter((r) => (forMe(r) && !doneMe(r)) || follow(r) || (canCreate && !forMe(r)));
  }, [d.rollcalls, d.rcMine, seg, canCreate, me, t]);
  // Quá hạn: hạn gần nhất lên đầu; còn lại: sắp hết hạn lên đầu
  const sorted = [...list].sort((a, b) =>
    seg === 'overdue' ? (b.dueAt || 0) - (a.dueAt || 0) : (a.dueAt || Infinity) - (b.dueAt || Infinity) || b.createdAt - a.createdAt,
  );
  const swipeActions = useRollcallSwipe();
  const pendingMine = myPendingRollcalls(d.rollcalls, me, d.rcMine);
  const overdueMine = pendingMine.filter((r) => isOverdue(r, t)).length;

  return (
    <Page
      title="Điểm danh"
      large={false}
      right={
        <>
          <StatsButton feature="rollcall" />
          {canCreate && (
            <button className="glass-btn icon prominent" aria-label="Tạo điểm danh" onClick={() => ui.sheet((c) => <RollcallEditor close={c} />)}>
              <Icon name="plus" size={22} stroke={2.4} />
            </button>
          )}
        </>
      }
      headerExtra={
        <div className="header-pills">
          <Segmented
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'todo', label: 'Đang mở', count: pendingMine.length },
              { value: 'overdue', label: 'Quá hạn', count: overdueMine, dot: overdueMine ? 'red' : undefined },
              { value: 'done', label: 'Tôi đã xong' },
              { value: 'closed', label: 'Đã đóng' },
            ]}
          />
        </div>
      }
    >
      {sorted.length === 0 ? (
        <Empty
          icon="hand"
          title={seg === 'todo' ? 'Không có điểm danh đang mở' : seg === 'overdue' ? 'Không có điểm danh quá hạn' : 'Chưa có mục nào'}
          text={
            seg === 'overdue'
              ? 'Điểm danh còn mở mà đã qua hạn chót sẽ nằm ở đây cho tới khi được đóng.'
              : canCreate && seg === 'todo'
                ? 'Tạo điểm danh để mọi người xác nhận đã thực hiện từng việc, kèm hình, video, link hướng dẫn.'
                : undefined
          }
        />
      ) : (
        <Section>
          <Group>
            {sorted.map((r) => (
              <SwipeRow key={r.id} actions={swipeActions(r)}>
                <RollcallRow r={r} onClick={() => nav.push(<RollcallDetailScreen id={r.id} />)} />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

function RollcallRow({ r, onClick }: { r: Rollcall; onClick: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const me = s.profile;
  const mine = d.rcMine[r.id];
  const { done, total } = rollcallCount(r, d.active, d.leaves);
  const forMe = !!me && isTarget(r, me);
  const meDone = !!me && rollcallDone(r, me.uid, mine);
  const mineItems = me ? Object.keys(itemsOf(r, me.uid, mine)).length : 0;
  const overdue = !!r.dueAt && r.dueAt < now() && !r.closed && ((forMe && !meDone) || done < total);
  const owner = isOwner(r, me?.uid);
  const full = total > 0 && done >= total;
  const pending = isPending(r.showAt);
  return (
    <Cell
      leading={
        <Ring value={done} total={total || 1} size={40} width={5} color={full ? 'var(--green)' : 'var(--indigo)'}>
          {forMe && meDone ? <Icon name="check" size={17} stroke={2.6} className="c-green" /> : <span className="t-cap2 semibold tnum">{done}</span>}
        </Ring>
      }
      sepInset={68}
      title={r.title}
      sub={
        pending ? (
          <span className="row gap6 wrap">
            <SendBadge at={r.showAt} />
            {r.dueAt && <span>Hạn {dueLabel(r.dueAt)}</span>}
          </span>
        ) : (
        <span className="row gap6 wrap">
          {r.dueAt && <span className={overdue ? 'c-red semibold' : ''}>{overdue ? 'Quá hạn · ' : 'Hạn '}{dueLabel(r.dueAt)}</span>}
          {forMe && <span className={meDone ? 'c-green' : 'semibold'}>· {meDone ? 'Bạn đã xong' : `Bạn ${mineItems}/${r.items.length} việc`}</span>}
          <span>
            · {done}/{total} người xong
          </span>
        </span>
        )
      }
      trailing={owner ? <Pill sm color="purple">Phụ trách</Pill> : undefined}
      chevron
      onClick={onClick}
    />
  );
}

const FOLD_AFTER_MS = 1000;
/**
 * Việc đã xong được thu gọn. Việc vừa xong giữ nguyên chỗ một nhịp: thấy dấu tích, và danh sách không trôi
 * ngay dưới ngón tay làm chạm nhầm việc kế tiếp; xác nhận tiếp việc khác thì chờ thêm. done: id việc -> giờ xác nhận
 */
function useFolded(done: Record<string, number>): (itemId: string) => boolean {
  const [openedAt] = useState(now);
  const [folded, setFolded] = useState<string[]>([]);
  const ids = Object.keys(done).sort().join('|');
  useEffect(() => {
    const list = ids.split('|');
    // Bỏ xác nhận thì quên ngay, để tích lại cũng được giữ chỗ một nhịp
    setFolded((f) => (f.every((x) => list.includes(x)) ? f : f.filter((x) => list.includes(x))));
    const t = setTimeout(() => setFolded(list), FOLD_AFTER_MS);
    return () => clearTimeout(t);
  }, [ids]);
  return (id) => !!done[id] && (done[id] < openedAt || folded.includes(id));
}

export function RollcallDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const { data: r, loading } = useDoc<Rollcall>('rollcalls', id);
  const [viewer, setViewer] = useState<number | null>(null);
  const [proofViewer, setProofViewer] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  // Đang gửi ảnh: id việc, hoặc 'all' khi gửi ảnh chung
  const [uploading, setUploading] = useState<string | null>(null);
  const proof = useProofCamera();
  const fileRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<((files: FileList | null) => void) | null>(null);
  // Tiến độ mới nhất: gửi ảnh mất vài giây, trong lúc đó có thể đã tích thêm việc khác
  const mineRef = useRef<RollcallProgress | null>(null);
  mineRef.current = d.rcMine[id] || null;
  const me = s.profile;
  const tipOf = useMyComments(r, actor.uid, !me || !r || r.closed === true || !isTarget(r, me));
  const myItems = r ? itemsOf(r, actor.uid, d.rcMine[r.id]) : {};
  const isFolded = useFolded(myItems);
  const [showDone, setShowDone] = useState(false);
  if (loading) return <Page title="Điểm danh" large={false}><Loading /></Page>;
  if (!r) return <Page title="Điểm danh" large={false}><Empty icon="hand" title="Không tìm thấy" /></Page>;

  const mine = d.rcMine[r.id] || null;
  const forMe = !!me && isTarget(r, me);
  const myDoneAt = doneAtOf(r, actor.uid, mine);
  const iDone = !!myDoneAt;
  // Tự kiểm tra ảnh: chỉ ảnh đạt mới tính (sure). Ảnh đang kiểm tra coi như sẽ đạt khi tính còn phải gửi mấy ảnh (hoped).
  const checking = checksOn(r).length > 0;
  const sure = countedOf(r, mine);
  const hoped = countedOf(r, mine, false);
  const itemInCheck = (it: RollcallItem) => !myItems[it.id] && needsItemPhoto(it, sure) && !needsItemPhoto(it, hoped);
  // Việc chưa xong: tích được ngay, hoặc chưa đủ ảnh của việc đó
  const wantPhoto = r.items.filter((it) => !mine?.photosPurged && !myItems[it.id] && needsItemPhoto(it, hoped));
  const ready = r.items.filter((it) => !myItems[it.id] && !needsItemPhoto(it, sure));
  const left = ready.length;
  const hasPhotoItems = r.items.some((it) => it.requirePhoto);
  const manage = s.isManager || r.createdBy === actor.uid;
  const owner = isOwner(r, actor.uid);
  const canClose = manage || owner;
  const owners = ownersOf(r);
  const images = r.media.filter((m) => m.type === 'image');
  const videos = r.media.filter((m) => m.type === 'video');
  const links = r.media.filter((m) => m.type === 'link' || m.type === 'file');
  const pending = isPending(r.showAt);
  const canTick = forMe && !r.closed && !pending;
  const myPhotos = photosOf(mine);
  // Ảnh đã được máy chủ dọn theo thời hạn lưu: không xem, không thêm / xoá được nữa
  const purged = !!mine?.photosPurged;
  const myGeneral = generalPhotos(r, myPhotos);
  // Điểm danh bắt buộc ảnh: phần còn phải gửi bằng ảnh chung (ảnh của từng việc cũng được tính). Gửi đủ ảnh từng việc trước rồi mới tới ảnh chung.
  const minAll = minPhotosOf(r);
  const generalLeft = generalPhotosLeft(r, hoped);
  const needPhoto = generalLeft > 0 && !wantPhoto.length && !purged;
  const needGeneral = needsGeneral(r);
  /** Việc bắt buộc ảnh còn thiếu gì */
  const needText = (it: RollcallItem, sent: number) => {
    const min = minPhotosOf(it);
    const bad = purged ? 0 : sent - itemPhotos(photosOf(hoped), it.id).length;
    if (bad) return min > 1 ? `${bad} ảnh chưa đạt · gửi thêm ${itemPhotosLeft(it, hoped)} ảnh để xác nhận` : 'Ảnh chưa đạt · gửi ảnh khác để xác nhận';
    return min > 1 ? `Cần ảnh · đã gửi ${sent}/${min} ảnh` : 'Cần ảnh · gửi ảnh mới xác nhận được';
  };

  /** Chụp trong app (đóng dấu giờ) hoặc chọn ảnh có sẵn trong máy; cho cả điểm danh hoặc cho một việc */
  const pickShots = async (it?: RollcallItem): Promise<Shot[] | null> => {
    const name = it ? it.text.slice(0, 60) : r.title;
    const lack = it ? itemPhotosLeft(it, countedOf(r, mineRef.current, false)) : generalLeft;
    const more = lack > 1 ? ` · cần ${lack} ảnh` : '';
    const v = await ui.actions(
      [
        { label: 'Chụp ảnh', value: 'camera', icon: 'camera' as const },
        { label: 'Chọn ảnh trong máy', value: 'library', icon: 'photo' as const },
      ],
      (it ? `Ảnh xác nhận việc ${r.items.indexOf(it) + 1}: ${it.text}` : 'Ảnh xác nhận hoàn tất') + more,
    );
    if (v === 'camera') return await proof.capture(name, Math.max(1, lack), checking);
    if (v !== 'library') return null;
    const files = await new Promise<FileList | null>((resolve) => {
      pickRef.current = resolve;
      if (fileRef.current) fileRef.current.value = '';
      fileRef.current?.click();
    });
    if (!files?.length) return null;
    const room = photoRoomOf(r, mineRef.current, it?.id);
    const out: Shot[] = [];
    for (const f of [...files].filter((f) => f.type.startsWith('image/')).slice(0, room)) {
      const at = now();
      out.push({ ...(await shotFromImageFile(f, { time: stamp(at), name: actor.name, area: name, store: r.storeCode, tag: 'Nhắc việc · Ảnh tải lên', below: checking }, at)), device: true });
    }
    return out;
  };

  const uploadProof = async (shots: Shot[], it?: RollcallItem): Promise<Photo[]> =>
    uploadShots(shots.slice(0, photoRoomOf(r, mineRef.current, it?.id)), (sh, i) => `rollcallProofs/${r.storeCode}/${r.id}/${actor.uid}/${sh.capturedAt}_${i}`);

  /** Gửi ảnh chung, hoặc ảnh của một việc (gửi đủ ảnh là việc đó được xác nhận) */
  const addPhotos = async (it?: RollcallItem) => {
    if (!canTick || purged || uploading || saving || !photoRoomOf(r, mine, it?.id)) return;
    let shots: Shot[] | null;
    try {
      shots = await pickShots(it);
    } catch (e) {
      ui.alert({ title: 'Không đọc được ảnh', message: (e as Error).message });
      return;
    }
    if (!shots?.length) return;
    setUploading(it?.id || 'all');
    try {
      const photos = await uploadProof(shots, it);
      const lack = Math.max(0, (it ? itemPhotosLeft(it, countedOf(r, mineRef.current, false)) : generalLeft) - photos.length);
      const done = await addRollcallPhotos(r, actor, mineRef.current, photos, it?.id);
      const short = lack ? ` · ${it ? `việc ${r.items.indexOf(it) + 1} ` : ''}còn thiếu ${lack} ảnh` : '';
      const sent = checking
        ? `Đã gửi ${photos.length} ảnh, máy đang kiểm tra${short}`
        : !lack && it && !myItems[it.id]
          ? `Đã xác nhận việc ${r.items.indexOf(it) + 1} kèm ${photos.length} ảnh`
          : `Đã gửi ${photos.length} ảnh${short}`;
      ui.toast(done && !iDone ? { text: 'Đã điểm danh hoàn tất', icon: 'check', color: 'green' } : { text: sent, icon: 'photo', color: lack ? 'orange' : 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được ảnh', message: saveErrorText(e) });
    }
    setUploading(null);
  };

  const photoActions = async (i: number) => {
    const v = await ui.actions(
      [{ label: 'Xem ảnh', value: 'view', icon: 'photo' as const }, ...(canTick && mine ? [{ label: 'Xoá ảnh', value: 'delete', icon: 'trash' as const, destructive: true }] : [])],
      [`Ảnh ${i + 1}/${myPhotos.length}`, ...(photoState(r, mine, myPhotos[i]) === 'bad' ? photoProblems(r, mine?.checks?.[photoKey(myPhotos[i])], actor.uid, actor.name) : [])].join(' · '),
    );
    if (v === 'view') setProofViewer(i);
    if (v === 'delete' && mine) {
      const it = r.items.find((x) => x.id === myPhotos[i].item);
      // Đang vừa đủ số ảnh tối thiểu: xoá thêm là thành chưa xác nhận / chưa hoàn tất
      const counts = photoState(r, mine, myPhotos[i]) === 'ok';
      const lastOfItem = counts && !!it?.requirePhoto && !!myItems[it.id] && itemPhotos(photosOf(sure), it.id).length <= minPhotosOf(it);
      const lastOfAll = counts && !!r.requirePhoto && photosOf(sure).length <= minAll && iDone;
      const warn = lastOfItem ? `Việc ${r.items.indexOf(it!) + 1} cần ít nhất ${minPhotosOf(it!)} ảnh: xoá ảnh này thì việc chưa được xác nhận.` : lastOfAll ? `Điểm danh cần ít nhất ${minAll} ảnh: xoá ảnh này thì bạn chưa được tính hoàn tất.` : undefined;
      if (!(await ui.confirm('Xoá ảnh này?', warn, 'Xoá', true))) return;
      try {
        await removeRollcallPhoto(r, actor, mine, i);
      } catch (e) {
        ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
      }
    }
  };

  const recheck = async () => {
    if (!mine) return;
    try {
      await recheckRollcallPhotos(mine);
      ui.toast({ text: 'Đã nhờ máy kiểm tra lại', icon: 'repeat', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
    }
  };

  const toggle = async (it: RollcallItem) => {
    if (!canTick) return;
    const itemId = it.id;
    // Việc bắt buộc ảnh mà chưa đủ ảnh: mở chụp / chọn ảnh, gửi đủ mới xác nhận
    if (!myItems[itemId] && needsItemPhoto(it, sure)) {
      if (uploading) ui.toast({ text: 'Đang gửi ảnh, chờ một chút', icon: 'clock' });
      else if (itemInCheck(it)) ui.toast({ text: 'Máy đang kiểm tra ảnh, đạt thì tự xác nhận', icon: 'clock' });
      else await addPhotos(it);
      return;
    }
    try {
      const all = await toggleRollcallItem(r, itemId, actor, mine);
      if (all) ui.toast({ text: 'Đã điểm danh hoàn tất', icon: 'check', color: 'green' });
      else if (needPhoto && r.items.every((x) => x.id === itemId || myItems[x.id]) && !myItems[itemId])
        ui.toast({ text: `Đủ việc rồi · gửi ${generalLeft} ảnh xác nhận để hoàn tất`, icon: 'photo', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };

  const confirmAll = async () => {
    if (!canTick) return;
    // Chỉ còn thiếu ảnh: gửi ảnh cho việc kế tiếp, hoặc ảnh chung
    if (!left) {
      if (wantPhoto.length) await addPhotos(wantPhoto[0]);
      else if (needPhoto) await addPhotos();
      return;
    }
    const ok = await ui.confirm(
      left === r.items.length ? `Xác nhận đã làm đủ ${left} việc?` : wantPhoto.length ? `Xác nhận ${left} việc?` : `Xác nhận ${left} việc còn lại?`,
      ready.map((it) => `• ${it.text}`).join('\n') + (needPhoto ? '\n\nĐiểm danh này cần gửi kèm ít nhất ' + generalLeft + ' ảnh xác nhận.' : wantPhoto.length ? `\n\nCòn ${wantPhoto.length} việc phải gửi ảnh riêng mới xác nhận được.` : ''),
      needPhoto ? 'Chụp / chọn ảnh' : 'Xác nhận',
    );
    if (!ok) return;
    let photos: Photo[] = [];
    if (needPhoto) {
      let shots: Shot[] | null;
      try {
        shots = await pickShots();
      } catch (e) {
        ui.alert({ title: 'Không đọc được ảnh', message: (e as Error).message });
        return;
      }
      if (!shots?.length) return;
      setSaving(true);
      try {
        photos = await uploadProof(shots);
      } catch (e) {
        ui.alert({ title: 'Chưa gửi được ảnh', message: saveErrorText(e) });
        setSaving(false);
        return;
      }
    }
    setSaving(true);
    try {
      const done = await confirmAllRollcall(r, actor, mineRef.current, photos);
      const waiting = checking && !wantPhoto.length && generalLeft <= photos.length;
      ui.toast(
        done
          ? { text: 'Đã điểm danh hoàn tất', icon: 'check', color: 'green' }
          : waiting
            ? { text: 'Đã xác nhận việc, máy đang kiểm tra ảnh', icon: 'photo', color: 'green' }
            : { text: wantPhoto.length ? `Đã xác nhận ${left} việc · còn ${wantPhoto.length} việc cần ảnh` : `Đã xác nhận việc · còn thiếu ${Math.max(1, generalLeft - photos.length)} ảnh`, icon: 'photo', color: 'orange' },
      );
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
    setSaving(false);
  };

  const withPhoto = needPhoto ? (generalLeft > 1 ? ` + ${generalLeft} ảnh` : ' + ảnh') : '';
  const wantLeft = wantPhoto.length ? itemPhotosLeft(wantPhoto[0], hoped) : 0;
  const footerLabel = left
    ? wantPhoto.length
      ? `Xác nhận ${left} việc · còn ${wantPhoto.length} việc cần ảnh`
      : left === r.items.length
        ? `Xác nhận tất cả ${left} việc${withPhoto}`
        : `Xác nhận ${left} việc còn lại${withPhoto}`
    : wantPhoto.length
      ? `Gửi ${wantLeft > 1 ? `${wantLeft} ` : ''}ảnh việc ${r.items.indexOf(wantPhoto[0]) + 1} để xác nhận`
      : `Gửi ${generalLeft > 1 ? `${generalLeft} ` : ''}ảnh xác nhận để hoàn tất`;

  const setClosed = (closed: boolean) => toggleRollcallClosed(r, closed, ui, d, actor);

  // Link bấm vào là mở thẳng điểm danh này (gửi vào nhóm Zalo thay vì nhắc mọi người tự vào app)
  const shareLink = async () => {
    const link = appLink(`rollcall:${r.id}`);
    const due = r.dueAt ? `Hạn: ${dueLabel(r.dueAt)}` : '';
    const text = [`📋 Điểm danh: ${r.title}`, due, `👉 Bấm vào link để điểm danh ngay: ${link}`].filter(Boolean).join('\n');
    const res = await shareText(text);
    if (res === 'copied') ui.toast({ text: 'Đã chép link, dán vào nhóm Zalo', icon: 'link', color: 'green' });
  };

  const more = async () => {
    const v = await ui.actions(
      [
        ...(manage ? [{ label: 'Sửa', value: 'edit', icon: 'pencil' as const }] : []),
        ...(s.can('assign') ? [{ label: 'Nhân bản', value: 'copy', icon: 'copy' as const }] : []),
        ...(canClose ? [{ label: r.closed ? 'Mở lại' : 'Đóng điểm danh', value: 'close', icon: 'lock' as const }] : []),
        ...(manage ? [{ label: 'Xoá', value: 'delete', icon: 'trash' as const, destructive: true }] : []),
      ],
      r.title,
    );
    if (v === 'edit') ui.sheet((c) => <RollcallEditor close={c} rc={r} />);
    // Nhân bản: tạo xong quay về danh sách để thấy bản mới
    if (v === 'copy') ui.sheet((c) => <RollcallEditor close={c} copy={r} onCreated={() => nav.pop()} />);
    if (v === 'close') await setClosed(!r.closed);
    if (v === 'delete' && (await confirmDeleteRollcall(r, ui))) nav.pop();
  };

  // Việc đã xong thu vào một dòng cuối danh sách, chạm để mở lại (xem ảnh, bỏ xác nhận); số thứ tự giữ nguyên
  const doneCount = Object.keys(myItems).length;
  const foldedItems = r.items.filter((it) => isFolded(it.id));
  const itemRow = (it: RollcallItem) => {
    const i = r.items.indexOf(it);
    const at = myItems[it.id];
    const clip = r.comments ? clipLinkOf(it) : null;
    const tip = clip && tipOf(it.id);
    // Có câu để dán: nút "Chép và mở clip" thay cho dòng link của clip
    const links = itemLinks(it).filter((u) => !tip || u !== clip);
    const pics = itemPhotos(myPhotos, it.id);
    const canAdd = canTick && !purged && !!it.requirePhoto && photoRoomOf(r, mine, it.id) > 0;
    const busy = uploading === it.id;
    return (
      <div key={it.id} className="rc-row">
        <button className="cell rc-item" onClick={() => toggle(it)} disabled={!canTick}>
          <Check on={!!at} color="green" />
          <div className="cell-body">
            <div className="cell-title" style={{ textDecoration: at ? 'line-through' : undefined, color: at ? 'var(--label-2)' : undefined }}>
              <span className="c2 tnum">{i + 1}. </span>
              {it.text}
            </div>
            {at ? (
              <div className="cell-sub">Đã xác nhận {vnTime(at)}</div>
            ) : itemInCheck(it) ? (
              <div className="cell-sub">Đang kiểm tra ảnh, đạt thì tự xác nhận</div>
            ) : (
              it.requirePhoto && <div className="cell-sub rc-need">{needText(it, pics.length)}</div>
            )}
          </div>
        </button>
        {(links.length > 0 || tip || (forMe && (canAdd || pics.length > 0))) && (
          <div className="rc-extra">
            <ItemLinks links={links} />
            {tip && <CommentTip key={tip} text={tip} link={clip} n={i + 1} />}
            {forMe && purged && pics.length > 0 ? (
              <div className="t-foot c2">Đã gửi {pics.length} ảnh (ảnh đã tự động xoá theo chính sách lưu trữ).</div>
            ) : (
              forMe && (canAdd || pics.length > 0) && (
                <ItemPhotos r={r} prog={mine} name={actor.name} pics={pics} onOpen={photoActions} onRecheck={canTick ? recheck : undefined}>
                  {canAdd && (
                    <button className={pics.length ? 'ph add' : 'btn sm tinted rc-shoot'} onClick={() => addPhotos(it)} disabled={!!uploading || saving} aria-label={`Gửi ảnh việc ${i + 1}`}>
                      {busy ? <span className="spinner" /> : <Icon name={pics.length ? 'plus' : 'camera'} size={pics.length ? 20 : 16} stroke={2.2} />}
                      {!pics.length && (busy ? 'Đang gửi ảnh…' : minPhotosOf(it) > 1 ? `Chụp / tải ${minPhotosOf(it)} ảnh` : 'Chụp / tải ảnh')}
                    </button>
                  )}
                </ItemPhotos>
              )
            )}
          </div>
        )}
      </div>
    );
  };

  // Còn hẹn giờ gửi: người điểm danh chưa xem được (mở từ link gửi sớm)
  if (pending && !manage && !owner)
    return (
      <Page title="Điểm danh" large={false}>
        <Empty icon="clock" title="Chưa đến giờ gửi" text={`Điểm danh này sẽ hiện lúc ${sendAtText(r.showAt!)}.`} />
      </Page>
    );

  return (
    <Page
      title={r.title}
      large={false}
      right={
        canClose || s.can('assign') ? (
          <button className="glass-btn icon" onClick={more} aria-label="Tuỳ chọn">
            <Icon name="ellipsis" size={22} />
          </button>
        ) : undefined
      }
      footer={
        canTick && (left > 0 || wantPhoto.length > 0 || needPhoto) ? (
          <button className="btn" style={{ flex: 1 }} onClick={confirmAll} disabled={saving || !!uploading}>
            {saving || uploading ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name={left ? 'checklist' : 'camera'} size={19} stroke={2} />}
            {footerLabel}
          </button>
        ) : undefined
      }
    >
      <div style={{ padding: '4px 20px 0' }}>
        <div className="row gap8 wrap">
          {r.closed ? <Pill icon="lock">Đã đóng</Pill> : r.dueAt ? <Pill color={r.dueAt < now() ? 'red' : 'orange'} icon="clock">Hạn {dueLabel(r.dueAt)}</Pill> : null}
          <Pill color="purple" icon="people">{audienceLabel(r.audience, d.nameOf)}</Pill>
          {r.repeat ? <Pill color="blue" icon="repeat">{repeatText(r.repeat).split(' · ')[0]}</Pill> : r.seriesOf ? <Pill color="gray" icon="repeat">Kỳ lặp lại</Pill> : null}
          {r.repeatMinutes && !r.closed ? <Pill color="blue" icon="repeat">{REPEAT_OPTIONS.find((o) => o.value === r.repeatMinutes)?.label.replace('Mỗi', 'Nhắc mỗi') || `Nhắc mỗi ${r.repeatMinutes} phút`}</Pill> : null}
        </div>
        <div className="t-title2 mt12">{r.title}</div>
        <div className="t-foot c2" style={{ marginTop: 2 }}>
          {r.createdByName} · {friendly(r.createdAt)}
        </div>
        <div className="rc-owner mt12">
          <Icon name="shieldCheck" size={16} stroke={2} />
          <span className="grow">
            Phụ trách: <b>{namesText(owners, d.nameOf)}</b>
            {owner && <span className="c2"> · bạn</span>}
          </span>
        </div>
        {r.closed && r.closedAt ? (
          <div className="t-foot c2" style={{ marginTop: 6 }}>
            Đã đóng {r.closedByName ? `bởi ${r.closedByName} ` : ''}lúc {vnTime(r.closedAt)} · {friendly(r.closedAt)}
          </div>
        ) : null}
        <ScheduledNotice
          at={r.showAt}
          who="Người điểm danh"
          onSendNow={
            manage
              ? async () => {
                  if (!(await ui.confirm('Gửi điểm danh ngay?', 'Mọi người thấy điểm danh và nhận thông báo liền.', 'Gửi ngay'))) return;
                  try {
                    await releaseRollcall(r, actor, d.active);
                    ui.toast({ text: 'Đã gửi điểm danh', icon: 'send', color: 'green' });
                  } catch (e) {
                    ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
                  }
                }
              : undefined
          }
        />
        {!r.closed && !pending && (
          <button className="btn tinted block mt12 rc-share" onClick={shareLink}>
            <Icon name="link" size={18} stroke={2.2} />
            Gửi link điểm danh vào nhóm Zalo
          </button>
        )}
        {r.body && (
          <div className="t-body mt12" style={{ userSelect: 'text' }}>
            <Linkified text={r.body} />
          </div>
        )}
      </div>

      {images.length > 0 && (
        <Section title="Hình ảnh" small>
          <div className="media-grid">
            {images.map((m, i) => (
              <button key={i} className="m" onClick={() => setViewer(i)}>
                <Img src={m.thumbUrl || m.url} />
              </button>
            ))}
          </div>
        </Section>
      )}
      {videos.length > 0 && (
        <Section title="Video" small>
          <div style={{ display: 'grid', gap: 10 }}>
            {videos.map((m, i) => (
              <video key={i} src={m.url} controls playsInline preload="metadata" style={{ width: '100%', borderRadius: 18, background: '#000', maxHeight: 420 }} />
            ))}
          </div>
        </Section>
      )}
      {links.length > 0 && (
        <Section title="Liên kết, tệp" small>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8 }}>
            {links.map((m, i) => (
              <a key={i} className="link-card" href={safeUrl(m.url) || undefined} target="_blank" rel="noopener noreferrer">
                <span className="cell-icon bg-blue" style={{ width: 34, height: 34, borderRadius: 10 }}>
                  <Icon name={m.type === 'file' ? 'doc' : 'link'} size={18} />
                </span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="t-sub semibold ellipsis" style={{ display: 'block', color: 'var(--label)' }}>
                    {m.name || m.url}
                  </span>
                  <span className="t-foot c2 ellipsis" style={{ display: 'block' }}>
                    {m.url.replace(/^https?:\/\//, '')}
                  </span>
                </span>
                <Icon name="arrowUpRight" size={18} className="c3" />
              </a>
            ))}
          </div>
        </Section>
      )}

      {checking && forMe && !r.closed && !iDone && (
        <div className="notice rc-rule">
          <span className="notice-icon bg-teal">
            <Icon name="shieldCheck" size={18} stroke={2.2} />
          </span>
          <div className="t-sub">
            <b>Ảnh được máy tự kiểm tra.</b> {checkRule(r, actor.name)}
          </div>
        </div>
      )}

      <Section
        title={doneCount < r.items.length ? `Việc cần xác nhận (${r.items.length - doneCount})` : 'Việc đã xác nhận'}
        small
        footer={forMe ? (iDone || r.closed ? undefined : `Chạm từng việc để xác nhận, hoặc bấm nút bên dưới để xác nhận tất cả một lần.${hasPhotoItems ? ' Việc ghi “Cần ảnh” phải gửi đủ ảnh của việc đó mới xác nhận được.' : ''}${needGeneral ? ` Cả điểm danh cần ít nhất ${minAll} ảnh xác nhận.` : ''}`) : owner ? 'Bạn phụ trách theo dõi, không nằm trong danh sách cần điểm danh.' : 'Bạn không nằm trong danh sách cần điểm danh.'}
      >
        <Group>
          {r.items.filter((it) => !isFolded(it.id)).map(itemRow)}
          {foldedItems.length > 0 && (
            <button className="cell rc-fold" onClick={() => setShowDone(!showDone)} aria-expanded={showDone}>
              <Check on color="green" />
              <span className="cell-body cell-title">
                Đã xong {doneCount}/{r.items.length} việc
              </span>
              <Icon name={showDone ? 'chevronUp' : 'chevronDown'} size={16} stroke={2.2} className="c3" />
            </button>
          )}
          {showDone && foldedItems.map(itemRow)}
        </Group>
        {r.comments && !r.closed && s.can('assign') && r.items.some(clipLinkOf) && <CommentsCell r={r} manage={manage} />}
        {forMe && iDone && (
          <div className="notice mt12">
            <span className="notice-icon bg-green">
              <Icon name="check" size={18} stroke={2.4} />
            </span>
            <div className="t-sub">
              Bạn đã điểm danh hoàn tất lúc {vnTime(myDoneAt!)}
              {r.dueAt && myDoneAt! > r.dueAt ? ' (trễ hạn)' : ''}.
            </div>
          </div>
        )}
      </Section>

      {forMe && !pending && (canTick || myGeneral.length > 0) && (
        <Section
          title={`${hasPhotoItems ? 'Ảnh chung' : 'Ảnh xác nhận'} (${generalPhotos(r, photosOf(hoped)).length}/${generalPhotoMax(r)})`}
          small
          footer={needGeneral ? `Bắt buộc: gửi ít nhất ${minAll} ảnh${checking ? ' đạt' : ''}${hasPhotoItems ? ' (tính cả ảnh của từng việc)' : ''} mới được tính hoàn tất.${myPhotos.length > 0 && generalLeft > 0 ? ` Còn thiếu ${generalLeft} ảnh.` : ''}` : 'Không bắt buộc. Gửi ảnh để người phụ trách thấy kết quả bạn đã làm.'}
        >
          {purged ? (
            <div className="card t-sub c2">Đã gửi {myPhotos.length} ảnh. Ảnh đã được tự động xoá theo chính sách lưu trữ.</div>
          ) : myGeneral.length > 0 && (
            <div style={{ marginBottom: canTick && photoRoomOf(r, mine) ? 10 : 0 }}>
              <div className="photo-grid">
                {myGeneral.map(({ p, i }) => (
                  <button key={p.url} className="ph" onClick={() => photoActions(i)}>
                    <Img src={p.thumbUrl} />
                    <PhotoBadge r={r} prog={mine} photo={p} />
                  </button>
                ))}
              </div>
              <PhotoNotes r={r} prog={mine} name={actor.name} pics={myGeneral} onRecheck={canTick ? recheck : undefined} />
            </div>
          )}
          {canTick && !purged && photoRoomOf(r, mine) > 0 && (
            <button className={`btn ${needPhoto ? '' : 'tinted '}md block`} onClick={() => addPhotos()} disabled={!!uploading || saving}>
              {uploading === 'all' ? <span className="spinner" style={needPhoto ? { borderTopColor: '#fff' } : undefined} /> : <Icon name="camera" size={18} stroke={2.2} />}
              {uploading === 'all' ? 'Đang gửi ảnh…' : myGeneral.length ? 'Thêm ảnh' : hasPhotoItems ? 'Gửi ảnh chung' : 'Chụp / tải ảnh xác nhận'}
            </button>
          )}
        </Section>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          pickRef.current?.(e.target.files);
          pickRef.current = null;
        }}
      />

      <ProgressPanel r={r} canClose={canClose} onClose={() => setClosed(true)} />
      {viewer !== null && <PhotoViewer photos={images.map((m) => ({ url: m.url, thumbUrl: m.thumbUrl || m.url, capturedAt: 0 }))} index={viewer} title={r.title} onClose={() => setViewer(null)} />}
      {proofViewer !== null && !purged && myPhotos.length > 0 && (
        <PhotoViewer photos={myPhotos} index={Math.min(proofViewer, myPhotos.length - 1)} title={`Ảnh xác nhận · ${r.title}`} onClose={() => setProofViewer(null)} />
      )}
      {proof.element}
    </Page>
  );
}

/** Link của một việc: bấm là mở, không ảnh hưởng ô tích */
function ItemLinks({ links }: { links: string[] }) {
  return (
    <>
      {links.map((u) => (
        <a key={u} className="rc-link" href={u} target="_blank" rel="noopener noreferrer">
          <Icon name="link" size={16} stroke={2.2} />
          <span className="semibold">Mở link</span>
          <span className="ellipsis grow c2">{linkText(u)}</span>
          <Icon name="arrowUpRight" size={15} />
        </a>
      ))}
    </>
  );
}

/** Dấu trên góc ảnh khi điểm danh bật tự kiểm tra: đang kiểm tra, đạt, chưa đạt */
function PhotoBadge({ r, prog, photo }: { r: Rollcall; prog?: RollcallProgress | null; photo: Photo }) {
  if (!checksOn(r).length || prog?.photosPurged) return null;
  const st = photoState(r, prog, photo);
  return (
    <span className={`ph-badge ${st}`} role="img" aria-label={st === 'ok' ? 'Ảnh đạt' : st === 'bad' ? 'Ảnh chưa đạt' : 'Đang kiểm tra'}>
      {st === 'checking' ? <span className="spinner" /> : <Icon name={st === 'ok' ? 'check' : 'xmark'} size={12} stroke={3} />}
    </span>
  );
}

interface PhotoNotesProps {
  r: Rollcall;
  prog?: RollcallProgress | null;
  /** Tên người gửi ảnh */
  name: string;
  pics: PhotoAt[];
  /** Có quyền chấp nhận ảnh máy chấm chưa đạt */
  onAccept?: (p: Photo, on: boolean) => void;
  onRecheck?: () => void;
}
/** Dưới hàng ảnh: ảnh nào chưa đạt vì sao, ai đã chấp nhận. Ảnh đạt thì không ghi gì. */
function PhotoNotes({ r, prog, name, pics, onAccept, onRecheck }: PhotoNotesProps) {
  const states = prog && checksOn(r).length && !prog.photosPurged ? pics.map((x) => ({ ...x, key: photoKey(x.p), st: photoState(r, prog, x.p) })) : [];
  const waiting = states.some((x) => x.st === 'checking');
  // Chờ quá lâu thì hiện nút kiểm tra lại: vẽ lại mỗi 20 giây trong lúc chờ
  const [, tick] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => tick((n) => n + 1), 20000);
    return () => clearInterval(t);
  }, [waiting]);
  const notes = states.filter((x) => x.st !== 'ok' || prog?.accepted?.[x.key]);
  if (!prog || !notes.length) return null;
  return (
    <ul className="ph-notes">
      {notes.map(({ p, key, st }) => {
        const no = pics.length > 1 ? `Ảnh ${pics.findIndex((x) => x.p === p) + 1}: ` : '';
        const by = prog.accepted?.[key];
        const problems = photoProblems(r, prog.checks?.[key], prog.uid, name);
        const stuck = st === 'checking' && isStuck(prog, p, now());
        return (
          <li key={key || p.url} className={st}>
            <span className="grow">
              {no}
              {st === 'checking' ? (stuck ? 'Kiểm tra lâu hơn thường lệ' : 'Đang kiểm tra…') : by ? `${by.name} đã chấp nhận${problems.length ? ` (${problems.join('; ')})` : ''}` : problems.join('. ')}
            </span>
            {stuck && onRecheck && (
              <button type="button" onClick={onRecheck}>
                Kiểm tra lại
              </button>
            )}
            {onAccept && (by || st === 'bad' || stuck) && (
              <button type="button" onClick={() => onAccept(p, !by)}>
                {by ? 'Bỏ chấp nhận' : 'Chấp nhận'}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Hàng ảnh nhỏ của một việc */
function ItemPhotos({ onOpen, children, ...x }: PhotoNotesProps & { onOpen: (i: number) => void; children?: ReactNode }) {
  return (
    <>
      <div className="rc-pics">
        {x.pics.map(({ p, i }) => (
          <button key={p.url} className="ph" onClick={() => onOpen(i)} aria-label="Xem ảnh xác nhận">
            <Img src={p.thumbUrl} />
            <PhotoBadge r={x.r} prog={x.prog} photo={p} />
          </button>
        ))}
        {children}
      </div>
      <PhotoNotes {...x} />
    </>
  );
}

/** Điểm danh bắt buộc nhiều ảnh hơn tổng ảnh tối thiểu của các việc: phải gửi thêm ảnh chung */
const needsGeneral = (r: Rollcall) => minPhotosOf(r) > r.items.reduce((n, it) => n + minPhotosOf(it), 0);

type PFilter = 'todo' | 'done' | 'leave';

/**
 * Tiến độ chung, ai cũng xem được: thống kê, theo nhóm, từng việc, từng người.
 * Ai cũng nhắc được người chưa xong (thông báo ghi tên người nhắc); người phụ trách đóng điểm danh khi xong.
 */
function ProgressPanel({ r, canClose, onClose }: { r: Rollcall; canClose: boolean; onClose: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const progress = useWatch<RollcallProgress>('rollcallProgress', s.storeCode ? [['storeCode', '==', s.storeCode], ['rollcallId', '==', r.id]] : null, [r.id]);
  const [filter, setFilter] = useState<PFilter>('todo');
  const [q, setQ] = useState('');
  const [, setNudgeTick] = useState(0);
  // Còn hẹn giờ gửi: mọi người chưa thấy điểm danh nên chưa nhắc được
  const held = isPending(r.showAt);
  const byUid = useMemo(() => new Map(progress.data.map((p) => [p.uid, p])), [progress.data]);
  const itemsOfUser = (uid: string) => itemsOf(r, uid, byUid.get(uid));
  const doneAtOfUser = (uid: string) => byUid.get(uid)?.doneAt || r.doneBy?.[uid] || r.progress?.[uid]?.doneAt || null;
  const st = rollcallStats(r, d.active, d.leaves, doneAtOfUser);
  const { targets, done, notDone, onLeave: off } = st;
  // Đã xong: người vừa điểm danh lên đầu
  const list = (filter === 'todo' ? notDone : filter === 'done' ? [...done].sort((a, b) => (doneAtOfUser(b.uid) || 0) - (doneAtOfUser(a.uid) || 0)) : off).filter(
    (m) => !q.trim() || matches(`${m.fullName} ${m.userCode || ''} ${groupOf(m)}`, q),
  );
  const groups = useMemo(() => {
    const g = new Map<string, UserProfile[]>();
    list.forEach((m) => g.set(groupOf(m), [...(g.get(groupOf(m)) || []), m]));
    // Đã xong: giữ thứ tự của list, nhóm có người vừa điểm danh lên đầu; còn lại xếp theo tên nhóm
    if (filter === 'done') return [...g.entries()];
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [list, filter]);
  // Bảng theo nhóm: mỗi nhóm / hãng PG xong bao nhiêu
  const tableMap = new Map<string, { total: number; done: number }>();
  for (const m of targets) {
    const x = tableMap.get(groupOf(m)) || { total: 0, done: 0 };
    x.total++;
    if (doneAtOfUser(m.uid)) x.done++;
    tableMap.set(groupOf(m), x);
  }
  // Nhóm còn nhiều người chưa xong lên đầu
  const table = [...tableMap.entries()].sort((a, b) => a[1].done / a[1].total - b[1].done / b[1].total || a[0].localeCompare(b[0], 'vi'));

  const nudge = async (people: UserProfile[], label: string) => {
    if (await nudgePeople(r, people, label, ui, actor)) setNudgeTick((x) => x + 1);
  };

  const copyList = async () => {
    const text = notDoneText(r, notDone, targets.length, groupOf, appLink(`rollcall:${r.id}`));
    const res = await shareText(text);
    if (res === 'copied') ui.toast({ text: 'Đã chép danh sách chưa xong', icon: 'copy', color: 'green' });
  };

  // Ảnh máy chấm chưa đạt: người phụ trách xem lại, đúng thì chấp nhận
  const review = canClose
    ? progress.data
        .filter((p) => !p.photosPurged)
        .flatMap((p) => photosOf(p).filter((ph) => photoState(r, p, ph) === 'bad').map((ph) => ({ p, ph, name: d.members.find((m) => m.uid === p.uid)?.fullName || p.name })))
    : [];
  const openPerson = (uid: string, name: string) => ui.sheet((c) => <PersonProgressSheet r={r} uid={uid} name={name} first={byUid.get(uid)} canAccept={s.isManager || (canClose && uid !== actor.uid)} close={c} />);

  const person = async (m: UserProfile) => {
    const at = doneAtOfUser(m.uid);
    const items = itemsOfUser(m.uid);
    const v = await ui.actions(
      [
        ...(!at && !r.closed && !held && filter !== 'leave' && m.uid !== actor.uid ? [{ label: `Nhắc ${m.fullName}`, value: 'nudge', icon: 'bell' as const }] : []),
        { label: photosOf(byUid.get(m.uid)).length ? 'Xem việc và ảnh xác nhận' : 'Xem việc đã xác nhận', value: 'items', icon: 'checklist' as const },
      ],
      `${m.fullName} · ${at ? `xong ${vnTime(at)}` : `${Object.keys(items).length}/${r.items.length} việc`}`,
    );
    if (v === 'nudge') await nudge([m], m.fullName);
    if (v === 'items') openPerson(m.uid, m.fullName);
  };

  const others = notDone.filter((m) => m.uid !== actor.uid);

  return (
    <>
      <Section title="Tiến độ chung" small>
        <div className="card rc-sum">
          <div className="row gap12" style={{ alignItems: 'center' }}>
            <Ring value={done.length} total={targets.length || 1} size={64} width={7} color="var(--green)">
              <span className="t-sub semibold tnum">{st.pct}%</span>
            </Ring>
            <div className="grow">
              <div className="t-title3 tnum">
                Hoàn tất {done.length}/{targets.length}
              </div>
              <div className="t-foot c2" style={{ marginTop: 2 }}>
                {!targets.length ? 'Chưa có ai trong danh sách' : notDone.length ? `${notDone.length} người chưa xong` : 'Mọi người đã xong'}
                {r.dueAt && !r.closed ? ` · hạn ${dueLabel(r.dueAt)}` : ''}
              </div>
            </div>
          </div>
          <div className="rc-kpis mt12">
            <div className="rc-kpi green">
              <b className="tnum">{done.length}</b>
              <span>Đã xong</span>
            </div>
            <div className="rc-kpi orange">
              <b className="tnum">{notDone.length}</b>
              <span>Chưa xong</span>
            </div>
            <div className="rc-kpi red">
              <b className="tnum">{st.late}</b>
              <span>Xong trễ</span>
            </div>
            <div className="rc-kpi gray">
              <b className="tnum">{off.length}</b>
              <span>Nghỉ phép</span>
            </div>
          </div>
          {!r.closed && (others.length > 0 || canClose) && (
            <div className="row gap8 mt12">
              {others.length > 0 && !held && (
                <button className="btn sm grow" onClick={() => nudge(others, `${others.length} người`)}>
                  <Icon name="bell" size={16} stroke={2.2} />
                  Nhắc {others.length} người
                </button>
              )}
              {notDone.length > 0 && (
                <button className="btn sm gray grow" onClick={copyList}>
                  <Icon name="copy" size={16} stroke={2.2} />
                  Chép danh sách
                </button>
              )}
              {canClose && !notDone.length && targets.length > 0 && (
                <button className="btn sm green grow" onClick={onClose}>
                  <Icon name="lock" size={16} stroke={2.2} />
                  Đóng điểm danh
                </button>
              )}
            </div>
          )}
          {!r.closed && others.length > 0 && <div className="t-foot c2 mt8">Ai cũng nhắc được. Thông báo ghi tên người nhắc; mỗi người chỉ nhắc một bạn 1 lần trong 10 phút.</div>}
        </div>
      </Section>

      {review.length > 0 && (
        <Section title={`Ảnh chưa đạt (${review.length})`} small footer="Máy có thể đọc sót chữ mờ. Chạm vào để xem ảnh, đúng thì bấm Chấp nhận.">
          <Group>
            {review.map(({ p, ph, name }) => (
              <Cell
                key={ph.url}
                leading={
                  <span className="thumb rc-bad">
                    <Img src={ph.thumbUrl} />
                  </span>
                }
                sepInset={70}
                title={name}
                sub={photoProblems(r, p.checks?.[photoKey(ph)], p.uid, name).join('. ')}
                chevron
                onClick={() => openPerson(p.uid, name)}
              />
            ))}
          </Group>
        </Section>
      )}

      {table.length > 1 && (
        <Section title="Thống kê theo nhóm" small>
          <div className="card rc-table">
            <div className="rc-tr rc-th">
              <span>Nhóm</span>
              <span>Xong</span>
              <span>Chưa</span>
              <span>Tỉ lệ</span>
            </div>
            {table.map(([g, x]) => {
              const pct = Math.round((x.done / x.total) * 100);
              return (
                <div key={g} className="rc-tr">
                  <span className="ellipsis">{g}</span>
                  <span className="tnum c-green semibold">{x.done}</span>
                  <span className={`tnum${x.total - x.done ? ' c-orange semibold' : ' c3'}`}>{x.total - x.done}</span>
                  <span className="rc-pct">
                    <span className="bar">
                      <i style={{ width: `${pct}%`, background: pct === 100 ? 'var(--green)' : 'var(--orange)' }} />
                    </span>
                    <span className="tnum">{pct}%</span>
                  </span>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {r.items.length > 1 && (
        <Section title="Từng việc" small>
          <div className="card rc-items">
            {r.items.map((it, i) => {
              const n = targets.filter((m) => itemsOfUser(m.uid)[it.id]).length;
              return (
                <div key={it.id} className="rc-istat">
                  <div className="row gap8">
                    <span className="grow t-sub ellipsis">
                      <span className="c2 tnum">{i + 1}. </span>
                      {it.text}
                    </span>
                    {it.requirePhoto && <Icon name="camera" size={15} className="c3" />}
                    {minPhotosOf(it) > 1 && <span className="t-foot c2 tnum">{minPhotosOf(it)} ảnh</span>}
                    <span className="t-sub semibold tnum">
                      {n}/{targets.length}
                    </span>
                  </div>
                  <div className="bar" style={{ marginTop: 6 }}>
                    <i style={{ width: `${targets.length ? (n / targets.length) * 100 : 0}%`, background: 'var(--green)' }} />
                  </div>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      <Section title="Từng người" small>
        <div className="header-pills" style={{ paddingBottom: 8 }}>
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'todo', label: `Chưa xong ${notDone.length}`, dot: notDone.length ? 'orange' : undefined },
              { value: 'done', label: `Đã xong ${done.length}` },
              ...(off.length ? [{ value: 'leave' as const, label: `Nghỉ phép ${off.length}` }] : []),
            ]}
          />
        </div>
        {targets.length + off.length > 12 && (
          <div style={{ padding: '0 16px 10px' }}>
            <SearchBar value={q} onChange={setQ} placeholder="Tìm tên, mã nhân viên, nhóm" />
          </div>
        )}
        {progress.loading && !progress.data.length ? (
          <SkeletonList rows={3} title={false} />
        ) : !list.length ? (
          <div className="t-sub c2 center" style={{ padding: '18px 20px' }}>
            {q ? 'Không tìm thấy' : filter === 'todo' ? 'Mọi người đã hoàn tất' : filter === 'done' ? 'Chưa ai hoàn tất' : 'Không ai nghỉ phép'}
          </div>
        ) : (
          groups.map(([g, people]) => {
            const canNudge = people.filter((m) => m.uid !== actor.uid);
            return (
              <div key={g} className="rc-group">
                <div className="section-head" style={{ paddingTop: 10 }}>
                  <div className="h small">
                    {g} · {people.length}
                  </div>
                  {filter === 'todo' && !r.closed && !held && canNudge.length > 0 && (
                    <button className="action" onClick={() => nudge(canNudge, `${canNudge.length} người ${g}`)}>
                      Nhắc {canNudge.length}
                    </button>
                  )}
                </div>
                <Group>
                  {people.map((m) => {
                    const at = doneAtOfUser(m.uid);
                    const n = Object.keys(itemsOfUser(m.uid)).length;
                    const late = !!at && !!r.dueAt && at > r.dueAt;
                    const sent = photosOf(byUid.get(m.uid));
                    const bad = sent.filter((p) => photoState(r, byUid.get(m.uid), p) === 'bad').length;
                    const pics = sent.length ? ` · ${sent.length} ảnh${bad ? `, ${bad} chưa đạt` : ''}` : '';
                    return (
                      <SwipeRow
                        key={m.uid}
                        actions={[
                          ...(!at && !r.closed && !held && filter !== 'leave' && m.uid !== actor.uid ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'orange', onClick: () => void nudge([m], m.fullName) }] : []),
                          ...contactSwipe(m, actor.uid),
                        ]}
                      >
                        <Cell
                          leading={<Avatar name={m.fullName} src={m.photoURL} size={32} />}
                          sepInset={60}
                          title={m.uid === actor.uid ? `${m.fullName} (bạn)` : m.fullName}
                          sub={filter === 'leave' ? 'Nghỉ phép, không tính' : at ? `Xong ${vnTime(at)} · ${friendly(at)}${late ? ' · trễ hạn' : ''}${pics}` : n ? `Đã xác nhận ${n}/${r.items.length} việc${pics}` : 'Chưa xác nhận việc nào'}
                          detail={filter === 'todo' ? `${n}/${r.items.length}` : undefined}
                          trailing={isOwner(r, m.uid) ? <Pill sm color="purple">Phụ trách</Pill> : undefined}
                          chevron
                          onClick={() => person(m)}
                        />
                      </SwipeRow>
                    );
                  })}
                </Group>
              </div>
            );
          })
        )}
      </Section>
    </>
  );
}

/** Việc và ảnh xác nhận của một người (ai trong kho cũng xem được) */
function PersonProgressSheet({ r, uid, name, first, canAccept, close }: { r: Rollcall; uid: string; name: string; first?: RollcallProgress; canAccept: boolean; close: () => void }) {
  const ui = useUI();
  const actor = useActor();
  const { data } = useDoc<RollcallProgress>('rollcallProgress', first ? progressId(r.id, uid) : null);
  const prog = data || first;
  const [viewer, setViewer] = useState<number | null>(null);
  const items = itemsOf(r, uid, prog);
  const at = doneAtOf(r, uid, prog);
  const photos = photosOf(prog);
  const purged = !!prog?.photosPurged;
  const accept = async (p: Photo, on: boolean) => {
    if (!prog) return;
    if (!(await ui.confirm(on ? 'Chấp nhận ảnh này?' : 'Bỏ chấp nhận ảnh này?', on ? `Ảnh được tính là đúng dù máy chấm chưa đạt. ${name} được báo.` : `Ảnh trở lại chưa đạt. ${name} được báo để gửi ảnh khác.`, on ? 'Chấp nhận' : 'Bỏ chấp nhận', !on))) return;
    try {
      await acceptRollcallPhoto(r, prog, p, actor, on);
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };
  const notes = { r, prog, name, onAccept: canAccept ? accept : undefined };
  const general = generalPhotos(r, photos);
  const hasPhotoItems = r.items.some((it) => it.requirePhoto);
  const needGeneral = needsGeneral(r);
  // Bật tự kiểm tra ảnh: chỉ đếm ảnh đạt
  const counted = photosOf(countedOf(r, prog));
  const good = checksOn(r).length ? ' đạt' : '';
  const lack = minPhotosOf(r) - counted.length;
  return (
    <>
      <SheetHead title={name} onCancel={close} />
      <div className="sheet-body">
        <Section small title={at ? `Hoàn tất lúc ${vnTime(at)} · ${friendly(at)}` : `Đã xác nhận ${Object.keys(items).length}/${r.items.length} việc`}>
          <Group>
            {r.items.map((it, i) => {
              const pics = purged ? [] : itemPhotos(photos, it.id);
              return (
                <div key={it.id} className="rc-row">
                  <Cell
                    leading={<Check on={!!items[it.id]} color="green" />}
                    title={`${i + 1}. ${it.text}`}
                    sub={items[it.id] ? `Xác nhận ${vnTime(items[it.id])}` : it.requirePhoto && !purged && itemPhotos(counted, it.id).length < minPhotosOf(it) ? (pics.length ? `Chưa xác nhận · mới có ${itemPhotos(counted, it.id).length}/${minPhotosOf(it)} ảnh${good}` : 'Chưa xác nhận · chưa có ảnh') : 'Chưa xác nhận'}
                  />
                  {pics.length > 0 && (
                    <div className="rc-extra">
                      <ItemPhotos {...notes} pics={pics} onOpen={setViewer} />
                    </div>
                  )}
                </div>
              );
            })}
          </Group>
        </Section>
        {(purged ? photos.length > 0 : general.length > 0 || needGeneral) && (
          <Section
            small
            title={`${hasPhotoItems && !purged ? 'Ảnh chung' : 'Ảnh xác nhận'} (${purged ? photos.length : general.length})`}
            footer={needGeneral && !purged && lack > 0 ? `Cả điểm danh cần ít nhất ${minPhotosOf(r)} ảnh${good}, còn thiếu ${lack} ảnh.` : undefined}
          >
            {purged ? (
              <div className="card t-sub c2">Ảnh đã được tự động xoá theo chính sách lưu trữ.</div>
            ) : general.length ? (
              <>
                <div className="photo-grid">
                  {general.map(({ p, i }) => (
                    <button key={p.url} className="ph" onClick={() => setViewer(i)}>
                      <Img src={p.thumbUrl} />
                      <PhotoBadge r={r} prog={prog} photo={p} />
                    </button>
                  ))}
                </div>
                <PhotoNotes {...notes} pics={general} />
              </>
            ) : (
              <div className="card t-sub c2">Chưa gửi ảnh xác nhận.</div>
            )}
          </Section>
        )}
      </div>
      {viewer !== null && <PhotoViewer photos={photos} index={viewer} title={`${name} · ${r.title}`} onClose={() => setViewer(null)} />}
    </>
  );
}

/** Sửa tên hiển thị và đường link của một liên kết đính kèm */
function LinkEditSheet({ media, close, onSave }: { media: Media; close: () => void; onSave: (v: { url: string; name?: string }) => void }) {
  const [name, setName] = useState(media.name || '');
  const [url, setUrl] = useState(media.url);
  const u = splitLink(url);
  const done = () => {
    if (!u) return;
    onSave({ url: u.url, name: name.trim() || u.rest.slice(0, 120) || undefined });
    close();
  };
  return (
    <>
      <SheetHead title="Sửa liên kết" onCancel={close} onDone={done} doneLabel="Lưu" doneDisabled={!u} />
      <div className="sheet-body">
        <Section footer={u || !url.trim() ? 'Tên hiển thị là chữ mọi người thấy khi mở điểm danh; để trống sẽ hiện đường link.' : 'Chưa thấy đường link trong ô Liên kết. Hãy dán link bắt đầu bằng https://'}>
          <div className="group">
            <div className="field">
              <label>Tên hiển thị</label>
              <ClearInput className="link-name-input" value={name} onChange={setName} placeholder="Ví dụ: Video hướng dẫn" onKeyDown={(e) => e.key === 'Enter' && u && done()} />
            </div>
            <div className="field">
              <label>Liên kết</label>
              <ClearInput className="link-url-input" value={url} onChange={setUrl} placeholder="https://" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onKeyDown={(e) => e.key === 'Enter' && u && done()} />
            </div>
          </div>
        </Section>
      </div>
    </>
  );
}

/** Một việc đang soạn */
type DraftItem = { /** id việc đang sửa: để nạp lại câu bình luận đã dán */ src?: string; text: string; link: string; tips: string; requirePhoto: boolean; minPhotos: number };
const blankItem = (): DraftItem => ({ text: '', link: '', tips: '', requirePhoto: false, minPhotos: 1 });
const linkText = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/** Dán link thẳng vào ô nội dung việc: chuyển link sang ô link của việc (chỉ khi có đúng một link) */
function pullLink(it: DraftItem): DraftItem {
  if (it.link || (it.text.match(/https?:\/\//gi) || []).length !== 1) return it;
  const l = splitLink(it.text);
  return l ? { ...it, text: l.rest, link: l.url } : it;
}

/** Chữ trong ô link → đường link chuẩn; dán cả bài đăng khi việc còn trống thì phần chữ làm nội dung việc. Không thấy link thì giữ nguyên */
function readLink(it: DraftItem, raw = it.link): DraftItem {
  if (!raw.trim()) return { ...it, link: '' };
  const l = splitLink(raw);
  return l ? { ...it, link: l.url, text: it.text.trim() ? it.text : l.rest.slice(0, 200) } : { ...it, link: raw };
}

/**
 * Link của từng việc. Chưa có: nút "Dán link", chạm là lấy link vừa chép. Có rồi: hiện link rút gọn (bỏ https://), chạm để sửa, ⓧ để bỏ.
 * Máy không cho app đọc nội dung vừa chép thì nút đổi thành ô để tự dán
 */
function ItemLinkInput({ n, value, onChange, onRead }: { n: number; value: string; onChange: (v: string) => void; onRead: (raw: string) => void }) {
  const ui = useUI();
  const [editing, setEditing] = useState(false);
  const bad = !editing && !!value.trim() && !splitLink(value);
  const paste = async () => {
    const clip = await readClip();
    if (clip === 'cancelled') return;
    if (clip === 'blocked') return setEditing(true);
    const raw = clip.find((t) => splitLink(t));
    if (raw) onRead(raw);
    else ui.toast({ text: clip.some((t) => t.trim()) ? 'Nội dung vừa chép không có link' : 'Chưa có link nào được chép', icon: 'link', color: 'orange' });
  };
  if (!value && !editing)
    return (
      <button type="button" className="rc-edit-paste" aria-label={`Dán link việc ${n}`} onClick={paste}>
        <Icon name="paste" size={16} stroke={2.1} />
        Dán link
      </button>
    );
  return (
    <>
      <label className={`rc-edit-link${bad ? ' bad' : value ? ' on' : ''}`}>
        <Icon name="link" size={15} stroke={2.2} />
        <input
          value={editing ? value : linkText(value)}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={editing}
          placeholder="Dán link"
          aria-label={`Link việc ${n}`}
          aria-invalid={bad}
          inputMode="url"
          enterKeyHint="done"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setEditing(true)}
          onBlur={() => {
            setEditing(false);
            onRead(value);
          }}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
          onPaste={(e) => {
            // Dán cả bài đăng: lấy link ngay (ô một dòng làm mất chỗ xuống dòng, chữ sau link sẽ dính vào link)
            const clip = e.clipboardData.getData('text');
            if (!/https?:\/\//i.test(clip) || !splitLink(clip)) return;
            e.preventDefault();
            e.currentTarget.blur(); // dán là xong: đóng bàn phím, hiện link rút gọn. Phải trước onRead vì rời ô sẽ đọc lại nội dung cũ
            onRead(clip);
          }}
        />
        {!!value && (
          // Không gọi bàn phím: đang không gõ thì xoá xong hiện lại nút "Dán link"
          <button type="button" className="input-clear" aria-label={`Xoá link việc ${n}`} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => onChange('')}>
            <Icon name="xmark" size={11} stroke={3.4} />
          </button>
        )}
      </label>
      {bad && <span className="rc-edit-bad">Chưa thấy đường link. Hãy chép link bắt đầu bằng https://</span>}
    </>
  );
}

/** `rc`: sửa điểm danh này. `copy`: nhân bản (điền sẵn nội dung, việc, người, nhắc; hạn đã qua thì dời sang hôm nay / ngày mai cùng giờ) */
export function RollcallEditor({ close, rc, copy, onCreated }: { close: () => void; rc?: Rollcall; copy?: Rollcall; onCreated?: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const src = rc || copy;
  const [title, setTitle] = useState(src?.title || '');
  const [body, setBody] = useState(src?.body || '');
  const [media, setMedia] = useState<Media[]>(src?.media || []);
  const [items, setItems] = useState<DraftItem[]>(src ? src.items.map((i) => ({ src: rc ? i.id : undefined, text: i.text, link: i.link || '', tips: '', requirePhoto: !!i.requirePhoto, minPhotos: i.minPhotos || 1 })) : [blankItem(), blankItem()]);
  const [requirePhoto, setRequirePhoto] = useState(!!src?.requirePhoto);
  const [minPhotos, setMinPhotos] = useState(src?.minPhotos || 1);
  const [photoCheck, setPhotoCheck] = useState<NonNullable<Rollcall['photoCheck']>>(src?.photoCheck || {});
  // Câu bình luận đã dán (lưu riêng, nhân viên không đọc được cả danh sách): nạp vào ô khi sửa
  const { data: pool } = useDoc<RollcallPool>('rollcallPools', rc?.comments ? rc.id : null);
  const poolIn = useRef(false);
  useEffect(() => {
    if (!pool || poolIn.current) return;
    poolIn.current = true;
    setItems((l) => l.map((x) => (x.src && !x.tips ? { ...x, tips: (pool.items[x.src] || []).join('\n') } : x)));
  }, [pool]);
  const [audience, setAudience] = useState<RollcallAudience>(src?.audience || { type: 'all' });
  const [hasDue, setHasDue] = useState(src ? !!src.dueAt : true);
  const srcDue = rc?.dueAt || (copy?.dueAt ? rollForward(copy.dueAt) : null);
  const initDue = srcDue || now() + 24 * 3600000;
  const [dueDate, setDueDate] = useState(vnDate(initDue));
  const [dueTime, setDueTime] = useState(srcDue ? vnTime(srcDue) : '18:00');
  const [remind, setRemind] = useState<number | null>(src?.remindBefore ?? 60);
  const [repeat, setRepeat] = useState<number | null>(src?.repeatMinutes ?? null);
  const [series, setSeries] = useState<Repeat | null>(src?.repeat ?? null);
  // Bản sao: bỏ người phụ trách đã nghỉ / chuyển kho
  const [owners, setOwners] = useState<string[]>(copy ? (copy.owners || []).filter((u) => d.active.some((m) => m.uid === u)) : rc?.owners || []);
  // Hẹn giờ gửi: chỉ chọn khi tạo mới hoặc điểm danh còn đang hẹn (đã gửi thì không thu hồi được)
  const wasPending = isPending(rc?.showAt);
  const [showAt, setShowAt] = useState<number | null>(wasPending ? rc!.showAt! : null);
  const [busy, setBusy] = useState(false);
  const [newId] = useState(() => api().newId());
  const [uploading, setUploading] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const dueMs = hasDue ? fromInputs(dueDate, dueTime) : null;
  const valid = title.trim().length >= 3 && items.some((i) => i.text.trim() || i.link) && !sendAtProblem(showAt, dueMs);

  // Tiêu đề nhanh: điền tiêu đề kèm ngày và hạn chót. Điểm danh lặp lại thì không kèm ngày (mỗi kỳ sao nguyên tiêu đề)
  const quick = quickTitleOf(title);
  const applyQuickTitle = (q: QuickTitle) => {
    const f = fillQuickTitle(q);
    setTitle(series ? q.name : f.title);
    setHasDue(true);
    setDueDate(vnDate(f.dueAt));
    setDueTime(vnTime(f.dueAt));
    if (f.tomorrow) ui.toast({ text: `Đã qua ${q.due}: đặt ${series ? 'hạn' : 'ngày và hạn'} sang ngày mai`, icon: 'clock', color: 'orange' });
  };
  const changeSeries = (v: Repeat | null) => {
    if (quick && !v !== !series) setTitle(v ? quick.name : `${quick.name} ${dmy(dueMs || now())}`);
    setSeries(v);
  };

  const pickAudience = async () => {
    const brands = [...new Set(d.active.filter((m) => m.role === 'pg' && m.brand).map((m) => m.brand!))];
    const v = await ui.actions(
      [
        { label: 'Tất cả mọi người trong kho', value: 'all' },
        { label: 'Tất cả Nhân viên AIO', value: 'role:staff' },
        { label: 'Tất cả PG', value: 'role:pg' },
        { label: 'Quản lý', value: 'role:manager' },
        ...brands.map((b) => ({ label: `PG ${b}`, value: `brand:${b}` })),
        { label: 'Chọn từng người…', value: 'people', icon: 'person' as const },
      ],
      'Ai cần điểm danh?',
    );
    if (!v) return;
    if (v === 'all') setAudience({ type: 'all' });
    else if (v === 'people')
      ui.sheet((c) => <PersonPicker title="Người cần điểm danh" people={d.active} selected={audience.uids || []} multi close={c} onDone={(u) => setAudience({ type: 'people', uids: u })} />);
    else {
      const [type, value] = v.split(':');
      setAudience({ type: type as RollcallAudience['type'], value });
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      const isImg = f.type.startsWith('image/');
      const isVid = f.type.startsWith('video/');
      if (!isImg && !isVid) continue;
      if (isVid && f.size > 100 * 1024 * 1024) {
        ui.alert({ title: 'Video quá lớn', message: `${f.name} lớn hơn 100 MB. Hãy cắt ngắn hoặc dán link video (YouTube, Drive) thay thế.` });
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const base = `rollcalls/${store.code}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        if (isImg) {
          const { blob, thumb } = await compressImageFile(f, 1800);
          const url = await api().upload(`${base}.jpg`, blob, 'image/jpeg');
          const thumbUrl = await api().upload(`${base}_t.jpg`, thumb, 'image/jpeg');
          setMedia((m) => [...m, { type: 'image', url, thumbUrl, path: `${base}.jpg`, name: f.name }]);
        } else {
          const ext = (f.name.split('.').pop() || 'mp4').toLowerCase().slice(0, 5);
          const url = await api().upload(`${base}.${ext}`, f, f.type || 'video/mp4');
          setMedia((m) => [...m, { type: 'video', url, path: `${base}.${ext}`, name: f.name }]);
        }
      } catch {
        ui.alert({ title: 'Chưa tải được', message: `${f.name}: kiểm tra kết nối mạng rồi thử lại.` });
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const addLink = async () => {
    const url = await ui.prompt('Thêm liên kết', 'Dán link video YouTube, Google Drive, tài liệu…', 'https://', 'Thêm');
    if (!url?.trim()) return;
    // Dán cả bài đăng: chỉ lấy đường link, phần chữ gợi ý làm tên hiển thị
    const link = splitLink(url);
    if (!link) {
      ui.alert({ title: 'Chưa thấy đường link', message: 'Đoạn vừa dán chỉ có chữ. Hãy chép đường link bắt đầu bằng https://, còn nội dung bài thì dán vào ô mô tả.' });
      return;
    }
    const name = await ui.prompt('Tên hiển thị', undefined, 'Ví dụ: Video hướng dẫn trưng bày', 'Xong', link.rest.slice(0, 120));
    setMedia((m) => [...m, { type: 'link', url: link.url, name: name?.trim() || undefined }]);
  };

  const setItem = (i: number, patch: Partial<DraftItem>) => setItems((x) => x.map((v, k) => (k === i ? { ...v, ...patch } : v)));
  // Việc giữ nguyên nội dung cũ thì không tách link: đổi nội dung là thành việc mới, mọi người phải xác nhận lại
  const tidyItem = (it: DraftItem) => (rc?.items.some((x) => x.text === it.text.trim()) ? it : pullLink(it));

  /** Đọc link vừa gõ / dán của một việc. Link có sẵn không đổi thì giữ nguyên */
  const fixLink = (it: DraftItem, raw?: string) => (src?.items.some((x) => x.link && x.link === (raw ?? it.link)) ? { ...it, link: raw ?? it.link } : readLink(it, raw));

  const editLink = (i: number) => {
    const m = media[i];
    if (!m) return;
    ui.sheet((c) => <LinkEditSheet media={m} close={c} onSave={(v) => setMedia((x) => x.map((y, k) => (k === i ? { ...y, ...v } : y)))} />, { auto: true });
  };

  const removeMedia = async (i: number) => {
    const m = media[i];
    if (!m) return;
    const what = m.type === 'image' ? 'ảnh' : m.type === 'video' ? 'video' : m.type === 'file' ? 'tệp' : 'liên kết';
    if (!(await ui.confirm(`Xoá ${what} này?`, m.type === 'link' ? m.name || m.url : undefined, 'Xoá', true))) return;
    setMedia((x) => x.filter((y) => y !== m));
  };

  // Ảnh phải gửi cho riêng từng việc
  const itemPhotosTotal = items.reduce((n, it) => n + minPhotosOf(it), 0);

  const save = async () => {
    if (itemPhotosTotal > RC_TOTAL_PHOTOS) {
      ui.alert({ title: 'Yêu cầu quá nhiều ảnh', message: `Các việc đang yêu cầu tổng cộng ${itemPhotosTotal} ảnh, mỗi người chỉ gửi được tối đa ${RC_TOTAL_PHOTOS} ảnh cho một điểm danh. Hãy giảm số ảnh hoặc tách thành hai điểm danh.` });
      return;
    }
    const ready = items.map((it) => tidyItem(fixLink(it)));
    const badLink = ready.findIndex((it) => it.link && !/^https?:\/\//i.test(it.link));
    if (badLink >= 0) {
      ui.alert({ title: `Link việc ${badLink + 1} chưa đúng`, message: 'Ô link đang chỉ có chữ. Hãy dán đường link bắt đầu bằng https://, hoặc xoá trắng nếu việc này không cần link.' });
      return;
    }
    const typed = ready.some((it) => it.tips.trim());
    if (rc?.comments && !poolIn.current && typed) {
      ui.alert({ title: 'Đang tải các câu bình luận cũ', message: 'Chờ vài giây rồi bấm lưu lại, để không mất câu đã dán trước đó.' });
      return;
    }
    setBusy(true);
    try {
      const used = new Set<string>();
      const lines: Record<string, string[]> = {};
      let dealt = 0;
      const list = ready
        .filter((it) => it.text.trim() || it.link)
        .map((it, i): RollcallItem => {
          const text = it.text.trim() || 'Mở link và xem nội dung';
          // Nội dung không đổi thì giữ id: ai đã xác nhận vẫn được tính
          const id = rc?.items.find((x) => x.text === text && !used.has(x.id))?.id || `i${i}${Date.now() % 10000}`;
          used.add(id);
          const tips = isClipLink(it.link) ? parseComments(it.tips) : [];
          if (tips.length) lines[id] = tips;
          return { id, text, ...(it.link ? { link: it.link } : {}), ...(it.requirePhoto ? { requirePhoto: true, minPhotos: it.minPhotos } : {}) };
        });
      // Danh sách bình luận: chỉ ghi khi có đổi, rồi máy chủ chia lúc điểm danh được lưu
      const keep = !typed && !!rc?.comments && !poolIn.current;
      const size = Object.values(lines).length;
      if (!keep && JSON.stringify(lines) !== JSON.stringify(pool?.items || {})) {
        await saveRollcallPool(rc?.id || newId, store.code, lines);
        if (rc) dealt = Date.now();
      }
      await saveRollcall(
        {
          ...(rc || {}),
          storeCode: store.code,
          title: title.trim(),
          body: body.trim(),
          media,
          items: list,
          requirePhoto,
          minPhotos: requirePhoto ? minPhotos : null,
          photoCheck,
          ...(keep ? {} : { comments: size > 0 }),
          ...(dealt ? { commentsAsk: dealt } : {}),
          audience,
          dueAt: hasDue ? fromInputs(dueDate, dueTime) : null,
          ...(!rc || wasPending ? { showAt } : {}),
          remindBefore: hasDue ? remind : null,
          repeatMinutes: repeat,
          // Lặp lại cần có hạn chót; kỳ đầu là chính điểm danh này nên đánh dấu hôm nay đã tạo
          repeat: hasDue && series ? { ...series, time: dueTime } : null,
          repeatDate: hasDue && series ? (rc?.repeat ? rc.repeatDate ?? null : vnDate()) : null,
          owners,
          reminded: rc && rc.dueAt === (hasDue ? fromInputs(dueDate, dueTime) : null) ? rc.reminded : {},
        },
        actor,
        d.active,
        newId,
        rc?.owners || [],
      );
      // Bỏ hẹn giờ của điểm danh đang hẹn: gửi ngay cho mọi người
      if (rc && wasPending && !showAt) await releaseRollcall({ ...rc, title: title.trim(), body: body.trim(), audience, owners, dueAt: dueMs, items: rc.items }, actor, d.active);
      ui.toast({ text: showAt ? `Đã hẹn gửi lúc ${sendAtText(showAt)}` : rc ? 'Đã lưu' : copy ? 'Đã tạo bản sao điểm danh' : 'Đã tạo điểm danh', icon: showAt ? 'send' : 'check', color: 'green' });
      close();
      if (!rc) onCreated?.();
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const setCheck = (key: (typeof PHOTO_CHECKS)[number]['key'], on: boolean) => {
    setPhotoCheck((x) => ({ ...x, [key]: on }));
    // Bật kiểm tra mà chưa bắt buộc ảnh ở đâu: bắt buộc luôn, không gửi ảnh thì không có gì để kiểm tra
    if (on && !checksOn({ photoCheck }).length && !requirePhoto && !items.some((it) => it.requirePhoto)) {
      setRequirePhoto(true);
      ui.toast({ text: 'Đã bật luôn “Bắt buộc ảnh xác nhận”', icon: 'camera', color: 'green' });
    }
  };

  const audienceCount = d.active.filter((m) => inAudience(audience, m)).length;
  const pickOwners = () =>
    ui.sheet((c) => <PersonPicker title="Người phụ trách" people={d.active} selected={owners} multi allowNone close={c} onDone={(u) => setOwners(u.slice(0, 20))} />);

  return (
    <>
      <SheetHead title={rc ? 'Sửa điểm danh' : copy ? 'Nhân bản điểm danh' : 'Điểm danh mới'} onCancel={close} onDone={save} doneLabel={rc ? 'Lưu' : showAt ? 'Hẹn gửi' : 'Tạo'} doneDisabled={!valid || uploading > 0} busy={busy} />
      <div className="sheet-body">
        <Section>
          <div className="group">
            <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tiêu đề, ví dụ: Thay POSM Black Friday" value={title} onChange={(e) => setTitle(e.target.value)} />
            <div className="hairline" style={{ marginLeft: 16 }} />
            <MentionInput multiline rows={4} className="textarea" value={body} onChange={setBody} placeholder="Mô tả chi tiết, hướng dẫn. Dán link được tự nhận. Gõ @ để gắn tên." below />
          </div>
          {!src && <QuickTitles current={quick} onPick={applyQuickTitle} />}
        </Section>

        <Section title="Hình ảnh, video, liên kết" small footer="Video tối đa 100 MB; video dài nên dán link YouTube hoặc Google Drive.">
          {media.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8, marginBottom: 10 }}>
              {media.map((m, i) => (
                <div key={i} className="link-card rc-media">
                  {m.type === 'image' ? (
                    <div className="thumb" style={{ width: 40, height: 40, borderRadius: 10 }}>
                      <Img src={m.thumbUrl || m.url} />
                    </div>
                  ) : (
                    <span className={`cell-icon bg-${m.type === 'video' ? 'pink' : 'blue'}`} style={{ width: 40, height: 40, borderRadius: 10 }}>
                      <Icon name={m.type === 'video' ? 'video' : m.type === 'file' ? 'doc' : 'link'} size={20} />
                    </span>
                  )}
                  {m.type === 'link' ? (
                    <button type="button" className="rc-media-main" onClick={() => editLink(i)}>
                      <span className="t-sub ellipsis">{m.name || m.url}</span>
                      {!!m.name && <span className="t-foot c2 ellipsis">{m.url.replace(/^https?:\/\//, '')}</span>}
                    </button>
                  ) : (
                    <span className="rc-media-main">
                      <span className="t-sub ellipsis">{m.name || (m.type === 'video' ? 'Video' : m.type === 'image' ? 'Ảnh' : m.url)}</span>
                    </span>
                  )}
                  {m.type === 'link' && (
                    <button type="button" className="rc-media-btn" onClick={() => editLink(i)} aria-label="Sửa liên kết">
                      <Icon name="pencil" size={18} />
                    </button>
                  )}
                  <button type="button" className="rc-media-btn danger" onClick={() => removeMedia(i)} aria-label="Xoá">
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="row gap8">
            <button className="btn tinted md grow" onClick={() => fileRef.current?.click()} disabled={uploading > 0}>
              {uploading > 0 ? <span className="spinner" /> : <Icon name="photo" size={18} />}
              {uploading > 0 ? `Đang tải ${uploading}…` : 'Ảnh / video'}
            </button>
            <button className="btn tinted md grow" onClick={addLink}>
              <Icon name="link" size={18} />
              Liên kết
            </button>
          </div>
          <input ref={fileRef} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        </Section>

        <Section
          title="Các việc phải xác nhận"
          small
          footer={
            items.some((it) => it.requirePhoto)
              ? `Việc bật “Cần ảnh” phải gửi đủ số ảnh của chính việc đó mới xác nhận được (chạm vào số để nhập, tối đa ${RC_ITEM_MIN_LIMIT}). Thiếu một việc là chưa hoàn tất.${requirePhoto && minPhotos > itemPhotosTotal ? ` Cả điểm danh phải có ít nhất ${minPhotos} ảnh, tính cả ảnh của từng việc.` : ''}`
              : requirePhoto
                ? `Người điểm danh phải tích đủ tất cả việc và gửi ít nhất ${minPhotos} ảnh mới được tính hoàn tất.`
                : 'Người điểm danh phải tích đủ tất cả việc mới được tính hoàn tất. Ai cũng gửi kèm ảnh được (không bắt buộc).'
          }
        >
          <div className="group">
            {items.map((it, i) => (
              <div className="rc-edit" key={i}>
                <div className="field">
                  <span className="step-num" style={{ width: 24, height: 24, fontSize: 13 }}>
                    {i + 1}
                  </span>
                  <input value={it.text} placeholder={`Việc ${i + 1}`} onChange={(e) => setItem(i, { text: e.target.value })} onBlur={() => setItems((x) => x.map((v, k) => (k === i ? tidyItem(v) : v)))} />
                  {items.length > 1 && (
                    <button onClick={() => setItems((x) => x.filter((_, k) => k !== i))} aria-label="Bỏ việc" className="c3">
                      <Icon name="minus" size={20} stroke={2.4} />
                    </button>
                  )}
                </div>
                <div className="rc-edit-opts">
                  <ItemLinkInput n={i + 1} value={it.link} onChange={(link) => setItem(i, { link })} onRead={(raw) => setItems((x) => x.map((v, k) => (k === i ? fixLink(v, raw) : v)))} />
                  <span className="rc-edit-photo">
                    {it.requirePhoto ? (
                      <NumberStepper value={it.minPhotos} max={RC_ITEM_MIN_LIMIT} unit="ảnh" label={`số ảnh tối thiểu việc ${i + 1}`} onChange={(n) => setItem(i, { minPhotos: n })} />
                    ) : (
                      <>
                        <Icon name="camera" size={16} stroke={2} />
                        Cần ảnh
                      </>
                    )}
                    <Switch checked={it.requirePhoto} onChange={(v) => setItem(i, { requirePhoto: v })} label={`Việc ${i + 1} cần ảnh xác nhận`} />
                  </span>
                  {isClipLink(it.link) && <TipsBox value={it.tips} onChange={(tips) => setItem(i, { tips })} need={audienceCount} n={i + 1} />}
                </div>
              </div>
            ))}
            <Cell icon="plus" iconColor="green" title="Thêm việc" onClick={() => setItems((x) => [...x, blankItem()])} />
          </div>
          <div className="group mt12">
            <Cell icon="camera" iconColor="teal" title="Bắt buộc ảnh xác nhận" sub={`Cả điểm danh: gửi ít nhất ${minPhotos} ảnh mới được tính hoàn tất`} trailing={<Switch checked={requirePhoto} onChange={setRequirePhoto} label="Bắt buộc ảnh xác nhận" />} />
            {requirePhoto && <Cell icon="photo" iconColor="indigo" title="Số ảnh tối thiểu" trailing={<NumberStepper value={minPhotos} max={RC_MIN_LIMIT} unit="ảnh" label="số ảnh tối thiểu cả điểm danh" onChange={setMinPhotos} />} />}
          </div>
        </Section>

        <Section
          title="Tự kiểm tra ảnh"
          small
          footer={
            checksOn({ photoCheck }).length
              ? `Áp dụng cho mọi ảnh của điểm danh này. Ảnh chưa đạt không được tính, người gửi được báo lý do để gửi lại; người phụ trách chấp nhận được nếu máy đọc sót. Kho đã cài AI cho Bot LINE thì ảnh máy đọc không ra sẽ nhờ Claude đọc lại.${requirePhoto || items.some((it) => it.requirePhoto) ? '' : ' Điểm danh này chưa bắt buộc ảnh nên chỉ kiểm tra ảnh của ai tự gửi.'}`
              : 'Dùng khi ảnh xác nhận là hoá đơn hoặc màn hình đơn hàng. Máy đọc chữ trong ảnh rồi tự chấm đạt / chưa đạt.'
          }
        >
          <div className="group">
            {PHOTO_CHECKS.map((c) => (
              <Cell key={c.key} icon={c.icon} iconColor={c.color} title={c.label} sub={c.sub} trailing={<Switch checked={!!photoCheck[c.key]} onChange={(v) => setCheck(c.key, v)} label={c.label} />} />
            ))}
          </div>
        </Section>

        <Section
          title="Người điểm danh và hạn chót"
          small
          footer={
            audienceCount === 0
              ? 'Nhóm này chưa có ai trong kho. Vẫn tạo được, người được duyệt vào kho sau sẽ thấy ngay.'
              : 'Quản lý cũng điểm danh nếu thuộc nhóm đã chọn. Người nghỉ phép được duyệt vào ngày hạn chót không bị tính, không bị nhắc. Người phụ trách theo dõi, nhắc, đóng điểm danh và nhận báo cáo khi hết hạn.'
          }
        >
          <div className="group">
            <Cell icon="people" iconColor="indigo" title="Ai cần điểm danh" detail={`${audienceLabel(audience, d.nameOf)} (${audienceCount})`} chevron onClick={pickAudience} />
            <Cell icon="shieldCheck" iconColor="purple" title="Người phụ trách" detail={owners.length ? namesText(owners, d.nameOf) : 'Người tạo'} chevron onClick={pickOwners} />
            <Cell
              icon="repeat"
              iconColor="blue"
              title="Nhắc lại người chưa xong"
              detail={REPEAT_OPTIONS.find((o) => o.value === repeat)?.label}
              chevron
              onClick={async () => {
                const v = await ui.actions(REPEAT_OPTIONS.map((o) => ({ label: o.label, value: String(o.value), icon: o.value === repeat ? 'check' : undefined })), 'Tự nhắc lại tới khi xong (trừ giờ yên lặng)');
                if (v !== null) setRepeat(v === 'null' ? null : Number(v));
              }}
            />
            <Cell icon="calendar" iconColor="red" title="Có hạn chót" trailing={<Switch checked={hasDue} onChange={setHasDue} label="Có hạn chót" />} />
            {hasDue && (
              <>
                <div className="field">
                  <label>Ngày</label>
                  <input type="date" value={dueDate} min={vnDate()} max={addDays(vnDate(), 180)} onChange={(e) => setDueDate(e.target.value)} />
                </div>
                <div className="field">
                  <label>Giờ</label>
                  <input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
                </div>
                <Cell
                  icon="bell"
                  iconColor="orange"
                  title="Nhắc người chưa xong"
                  detail={REMIND_OPTIONS.find((o) => o.value === remind)?.label}
                  chevron
                  onClick={async () => {
                    const v = await ui.actions(REMIND_OPTIONS.map((o) => ({ label: o.label, value: String(o.value), icon: o.value === remind ? 'check' : undefined })), 'Nhắc trước hạn');
                    if (v !== null) setRemind(v === 'null' ? null : Number(v));
                  }}
                />
              </>
            )}
          </div>
        </Section>

        <Section>
          <RepeatSection value={series} onChange={changeSeries} time={dueTime} hasDue={hasDue} />
        </Section>

        {(!rc || wasPending) && (
          <SendTimeSection value={showAt} onChange={setShowAt} dueAt={dueMs} who="Người điểm danh" what="điểm danh này" offText={rc ? 'Tắt hẹn giờ rồi bấm Lưu: gửi ngay cho mọi người.' : undefined} />
        )}
      </div>
    </>
  );
}
