// Điểm danh: nội dung (chữ, ảnh, video, link) + nhiều đầu việc; từng người tích đủ mới hoàn tất.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Img, Loading, Pill, Ring, SearchBar, Section, Segmented, SkeletonList, Switch } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { MentionInput, MentionText } from '../../ui/Mention';
import { api } from '../../lib/backend';
import { compressImageFile } from '../../lib/image';
import { closeRollcall, confirmAllRollcall, deleteRollcall, nudgeRollcall, saveErrorText, saveRollcall, toggleRollcallItem } from '../../lib/actions';
import { doneAtOf, inAudience, isTarget, itemsOf, myPendingRollcalls, notDoneText, rollcallCount, rollcallDone, rollcallPeople } from '../../lib/rollcall';
import { shareText } from '../../lib/cashExport';
import { matches } from '../../lib/text';
import { REMIND_OPTIONS } from '../../lib/constants';
import { addDays, dueLabel, fromInputs, friendly, now, vnDate, vnTime } from '../../lib/time';
import { PersonPicker, useActor } from '../shared';
import { PhotoViewer } from '../../ui/PhotoViewer';
import type { Media, Rollcall, RollcallAudience, RollcallProgress, UserProfile } from '../../lib/types';

export function audienceLabel(a: RollcallAudience, nameOf: (u: string) => string): string {
  switch (a.type) {
    case 'all':
      return 'Tất cả nhân viên, PG';
    case 'everyone':
      return 'Tất cả, kể cả quản lý';
    case 'department':
      return `Bộ phận ${a.value}`;
    case 'brand':
      return `PG ${a.value}`;
    case 'role':
      return a.value === 'pg' ? 'Tất cả PG' : a.value === 'staff' ? 'Tất cả nhân viên' : 'Quản lý';
    case 'people':
      return (a.uids || []).length <= 2 ? (a.uids || []).map(nameOf).join(', ') : `${(a.uids || []).length} người`;
  }
  return '';
}

/** Nhóm hiển thị của một người: bộ phận, PG theo hãng */
const groupOf = (u: UserProfile) => (u.role === 'pg' ? `PG ${u.brand || ''}`.trim() : u.role === 'manager' ? 'Quản lý' : u.department || 'Chưa xếp bộ phận');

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

export function RollcallListScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const me = s.profile;
  const canCreate = s.can('assign');
  const [seg, setSeg] = useState<'todo' | 'done' | 'closed'>('todo');
  const list = useMemo(() => {
    const forMe = (r: Rollcall) => !!me && isTarget(r, me);
    const doneMe = (r: Rollcall) => !!me && rollcallDone(r, me.uid, d.rcMine[r.id]);
    const base = canCreate ? d.rollcalls : d.rollcalls.filter(forMe);
    if (seg === 'closed') return base.filter((r) => r.closed);
    if (seg === 'done') return base.filter((r) => !r.closed && forMe(r) && doneMe(r));
    return base.filter((r) => !r.closed && (canCreate ? !(forMe(r) && doneMe(r)) || r.createdBy === me?.uid : !doneMe(r)));
  }, [d.rollcalls, d.rcMine, seg, canCreate, me]);
  const sorted = [...list].sort((a, b) => (a.dueAt || Infinity) - (b.dueAt || Infinity) || b.createdAt - a.createdAt);

  return (
    <Page
      title="Điểm danh"
      large={false}
      right={
        canCreate ? (
          <button className="glass-btn icon prominent" aria-label="Tạo điểm danh" onClick={() => ui.sheet((c) => <RollcallEditor close={c} />)}>
            <Icon name="plus" size={22} stroke={2.4} />
          </button>
        ) : undefined
      }
      headerExtra={
        <div className="header-pills">
          <Segmented
            value={seg}
            onChange={setSeg}
            options={[
              { value: 'todo', label: 'Cần làm', count: myPendingRollcalls(d.rollcalls, me, d.rcMine).length },
              { value: 'done', label: 'Đã xong' },
              { value: 'closed', label: 'Đã đóng' },
            ]}
          />
        </div>
      }
    >
      {sorted.length === 0 ? (
        <Empty
          icon="hand"
          title={seg === 'todo' ? 'Không có điểm danh cần làm' : 'Chưa có mục nào'}
          text={canCreate && seg === 'todo' ? 'Tạo điểm danh để nhân viên xác nhận đã thực hiện từng việc, kèm hình, video, link hướng dẫn.' : undefined}
        />
      ) : (
        <Section>
          <Group>
            {sorted.map((r) => (
              <RollcallRow key={r.id} r={r} onClick={() => nav.push(<RollcallDetailScreen id={r.id} />)} />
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
  const overdue = r.dueAt && r.dueAt < now() && forMe && !meDone;
  return (
    <Cell
      leading={
        s.can('assign') ? (
          <Ring value={done} total={total || 1} size={40} width={5} color="var(--indigo)">
            <span className="t-cap2 semibold tnum">{done}</span>
          </Ring>
        ) : (
          <span className={`cell-icon bg-${forMe && meDone ? 'green' : 'indigo'}`} style={{ width: 40, height: 40, borderRadius: 12 }}>
            <Icon name={forMe && meDone ? 'check' : 'hand'} size={21} stroke={2} />
          </span>
        )
      }
      sepInset={68}
      title={r.title}
      sub={
        <span className="row gap6 wrap">
          {r.dueAt && <span className={overdue ? 'c-red semibold' : ''}>{overdue ? 'Quá hạn · ' : 'Hạn '}{dueLabel(r.dueAt)}</span>}
          {forMe && !meDone && <span>· {mineItems}/{r.items.length} việc</span>}
          {s.can('assign') && <span>· {done}/{total} người</span>}
        </span>
      }
      chevron
      onClick={onClick}
    />
  );
}

export function RollcallDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const { data: r, loading } = useDoc<Rollcall>('rollcalls', id);
  const [viewer, setViewer] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const me = s.profile;
  if (loading) return <Page title="Điểm danh" large={false}><Loading /></Page>;
  if (!r) return <Page title="Điểm danh" large={false}><Empty icon="hand" title="Không tìm thấy" /></Page>;

  const mine = d.rcMine[r.id] || null;
  const forMe = !!me && isTarget(r, me);
  const myItems = itemsOf(r, actor.uid, mine);
  const myDoneAt = doneAtOf(r, actor.uid, mine);
  const iDone = !!myDoneAt;
  const left = r.items.filter((it) => !myItems[it.id]).length;
  const manage = s.isManager || r.createdBy === actor.uid;
  const images = r.media.filter((m) => m.type === 'image');
  const videos = r.media.filter((m) => m.type === 'video');
  const links = r.media.filter((m) => m.type === 'link' || m.type === 'file');
  const canTick = forMe && !r.closed;

  const toggle = async (itemId: string) => {
    if (!canTick) return;
    try {
      const all = await toggleRollcallItem(r, itemId, actor, mine);
      if (all) ui.toast({ text: 'Đã điểm danh hoàn tất', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };

  const confirmAll = async () => {
    if (!canTick || !left) return;
    const ok = await ui.confirm(
      left === r.items.length ? `Xác nhận đã làm đủ ${left} việc?` : `Xác nhận ${left} việc còn lại?`,
      r.items.filter((it) => !myItems[it.id]).map((it) => `• ${it.text}`).join('\n'),
      'Xác nhận',
    );
    if (!ok) return;
    setSaving(true);
    try {
      await confirmAllRollcall(r, actor, mine);
      ui.toast({ text: 'Đã điểm danh hoàn tất', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setSaving(false);
    }
  };

  const more = async () => {
    const v = await ui.actions(
      [
        { label: 'Sửa', value: 'edit', icon: 'pencil' },
        { label: r.closed ? 'Mở lại' : 'Đóng điểm danh', value: 'close', icon: 'lock' },
        { label: 'Xoá', value: 'delete', icon: 'trash', destructive: true },
      ],
      r.title,
    );
    if (v === 'edit') ui.sheet((c) => <RollcallEditor close={c} rc={r} />);
    if (v === 'close') await closeRollcall(r, !r.closed);
    if (v === 'delete' && (await ui.confirm('Xoá điểm danh?', 'Không thể hoàn tác.', 'Xoá', true))) {
      await deleteRollcall(r);
      nav.pop();
    }
  };

  return (
    <Page
      title={r.title}
      large={false}
      right={
        manage ? (
          <button className="glass-btn icon" onClick={more} aria-label="Tuỳ chọn">
            <Icon name="ellipsis" size={22} />
          </button>
        ) : undefined
      }
      footer={
        canTick && left > 0 ? (
          <button className="btn" style={{ flex: 1 }} onClick={confirmAll} disabled={saving}>
            {saving ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name="checklist" size={19} stroke={2} />}
            {left === r.items.length ? `Xác nhận tất cả ${left} việc` : `Xác nhận ${left} việc còn lại`}
          </button>
        ) : undefined
      }
    >
      <div style={{ padding: '4px 20px 0' }}>
        <div className="row gap8 wrap">
          {r.closed ? <Pill>Đã đóng</Pill> : r.dueAt ? <Pill color={r.dueAt < now() ? 'red' : 'orange'} icon="clock">Hạn {dueLabel(r.dueAt)}</Pill> : null}
          <Pill color="purple" icon="people">{audienceLabel(r.audience, d.nameOf)}</Pill>
        </div>
        <div className="t-title2 mt12">{r.title}</div>
        <div className="t-foot c2" style={{ marginTop: 2 }}>
          {r.createdByName} · {friendly(r.createdAt)}
        </div>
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
          <div style={{ display: 'grid', gap: 8 }}>
            {links.map((m, i) => (
              <a key={i} className="link-card" href={m.url} target="_blank" rel="noopener noreferrer">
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

      <Section
        title={`Việc cần xác nhận (${r.items.length})`}
        small
        footer={forMe ? (iDone || r.closed ? undefined : 'Chạm từng việc để xác nhận, hoặc bấm nút bên dưới để xác nhận tất cả một lần.') : r.createdBy === actor.uid ? 'Bạn là người tạo, không cần tự điểm danh.' : 'Bạn không nằm trong danh sách cần điểm danh.'}
      >
        <Group>
          {r.items.map((it, i) => {
            const at = myItems[it.id];
            return (
              <button key={it.id} className="cell rc-item" style={{ ['--sep-inset' as string]: '58px' }} onClick={() => toggle(it.id)} disabled={!canTick}>
                <Check on={!!at} color="green" />
                <div className="cell-body">
                  <div className="cell-title" style={{ textDecoration: at ? 'line-through' : undefined, color: at ? 'var(--label-2)' : undefined }}>
                    <span className="c2 tnum">{i + 1}. </span>
                    {it.text}
                  </div>
                  {at && <div className="cell-sub">Đã xác nhận {vnTime(at)}</div>}
                </div>
              </button>
            );
          })}
        </Group>
        {forMe && iDone && (
          <div className="notice mt12">
            <span className="notice-icon bg-green">
              <Icon name="check" size={18} stroke={2.4} />
            </span>
            <div className="t-sub">Bạn đã điểm danh hoàn tất lúc {vnTime(myDoneAt!)}.</div>
          </div>
        )}
      </Section>

      {manage && <ProgressPanel r={r} />}
      {viewer !== null && <PhotoViewer photos={images.map((m) => ({ url: m.url, thumbUrl: m.thumbUrl || m.url, capturedAt: 0 }))} index={viewer} title={r.title} onClose={() => setViewer(null)} />}
    </Page>
  );
}

type PFilter = 'todo' | 'done' | 'leave';

/** Tiến độ cho quản lý: tổng quan, từng việc, từng người theo bộ phận, nhắc riêng, chép danh sách */
function ProgressPanel({ r }: { r: Rollcall }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const progress = useWatch<RollcallProgress>('rollcallProgress', s.storeCode ? [['storeCode', '==', s.storeCode], ['rollcallId', '==', r.id]] : null, [r.id]);
  const [filter, setFilter] = useState<PFilter>('todo');
  const [q, setQ] = useState('');
  const byUid = useMemo(() => new Map(progress.data.map((p) => [p.uid, p])), [progress.data]);
  const { targets, onLeave: off } = rollcallPeople(r, d.active, d.leaves);
  const itemsOfUser = (uid: string) => itemsOf(r, uid, byUid.get(uid));
  const doneAtOfUser = (uid: string) => byUid.get(uid)?.doneAt || r.doneBy?.[uid] || r.progress?.[uid]?.doneAt || null;
  const done = targets.filter((m) => doneAtOfUser(m.uid));
  const notDone = targets.filter((m) => !doneAtOfUser(m.uid));
  const pct = targets.length ? Math.round((done.length / targets.length) * 100) : 0;
  const list = (filter === 'todo' ? notDone : filter === 'done' ? done : off).filter((m) => !q.trim() || matches(`${m.fullName} ${m.userCode || ''} ${groupOf(m)}`, q));
  const groups = useMemo(() => {
    const g = new Map<string, UserProfile[]>();
    list.forEach((m) => g.set(groupOf(m), [...(g.get(groupOf(m)) || []), m]));
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [list]);

  const nudge = async (people: UserProfile[], label: string) => {
    if (!people.length || r.closed) return;
    try {
      await nudgeRollcall(r, actor, people.map((m) => m.uid));
      ui.toast({ text: `Đã nhắc ${label}`, icon: 'bell', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa nhắc được', message: saveErrorText(e) });
    }
  };

  const copyList = async () => {
    const text = notDoneText(r, notDone, targets.length, groupOf);
    const res = await shareText(text);
    if (res === 'copied') ui.toast({ text: 'Đã chép danh sách chưa xong', icon: 'copy', color: 'green' });
  };

  const person = async (m: UserProfile) => {
    const at = doneAtOfUser(m.uid);
    const items = itemsOfUser(m.uid);
    const v = await ui.actions(
      [
        ...(!at && !r.closed && filter !== 'leave' ? [{ label: `Nhắc riêng ${m.fullName}`, value: 'nudge', icon: 'bell' as const }] : []),
        { label: 'Xem việc đã xác nhận', value: 'items', icon: 'checklist' as const },
      ],
      `${m.fullName} · ${at ? `xong ${vnTime(at)}` : `${Object.keys(items).length}/${r.items.length} việc`}`,
    );
    if (v === 'nudge') await nudge([m], m.fullName);
    if (v === 'items')
      ui.sheet((c) => (
        <>
          <SheetHead title={m.fullName} onCancel={c} />
          <div className="sheet-body">
            <Section small title={at ? `Hoàn tất lúc ${vnTime(at)} · ${friendly(at)}` : `Đã xác nhận ${Object.keys(items).length}/${r.items.length} việc`}>
              <Group>
                {r.items.map((it, i) => (
                  <Cell key={it.id} leading={<Check on={!!items[it.id]} color="green" />} sepInset={58} title={`${i + 1}. ${it.text}`} sub={items[it.id] ? `Xác nhận ${vnTime(items[it.id])}` : 'Chưa xác nhận'} />
                ))}
              </Group>
            </Section>
          </div>
        </>
      ));
  };

  return (
    <>
      <Section title="Tiến độ" small>
        <div className="card rc-sum">
          <div className="row gap12" style={{ alignItems: 'center' }}>
            <Ring value={done.length} total={targets.length || 1} size={64} width={7} color="var(--green)">
              <span className="t-sub semibold tnum">{pct}%</span>
            </Ring>
            <div className="grow">
              <div className="t-title3 tnum">
                Hoàn tất {done.length}/{targets.length}
              </div>
              <div className="t-foot c2" style={{ marginTop: 2 }}>
                {notDone.length ? `${notDone.length} người chưa xong` : 'Mọi người đã xong'}
                {off.length ? ` · ${off.length} người nghỉ phép không tính` : ''}
              </div>
            </div>
          </div>
          {notDone.length > 0 && !r.closed && (
            <div className="row gap8 mt12">
              <button className="btn sm grow" onClick={() => nudge(notDone, `${notDone.length} người`)}>
                <Icon name="bell" size={16} stroke={2.2} />
                Nhắc {notDone.length} người
              </button>
              <button className="btn sm gray grow" onClick={copyList}>
                <Icon name="copy" size={16} stroke={2.2} />
                Chép danh sách
              </button>
            </div>
          )}
        </div>
      </Section>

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
            <SearchBar value={q} onChange={setQ} placeholder="Tìm tên, mã nhân viên, bộ phận" />
          </div>
        )}
        {progress.loading && !progress.data.length ? (
          <SkeletonList rows={3} title={false} />
        ) : !list.length ? (
          <div className="t-sub c2 center" style={{ padding: '18px 20px' }}>
            {q ? 'Không tìm thấy' : filter === 'todo' ? 'Mọi người đã hoàn tất' : filter === 'done' ? 'Chưa ai hoàn tất' : 'Không ai nghỉ phép'}
          </div>
        ) : (
          groups.map(([g, people]) => (
            <div key={g} className="rc-group">
              <div className="section-head" style={{ paddingTop: 10 }}>
                <div className="h small">
                  {g} · {people.length}
                </div>
                {filter === 'todo' && !r.closed && (
                  <button className="action" onClick={() => nudge(people, `${people.length} người ${g}`)}>
                    Nhắc {people.length}
                  </button>
                )}
              </div>
              <Group>
                {people.map((m) => {
                  const at = doneAtOfUser(m.uid);
                  const n = Object.keys(itemsOfUser(m.uid)).length;
                  return (
                    <Cell
                      key={m.uid}
                      leading={<Avatar name={m.fullName} src={m.photoURL} size={32} />}
                      sepInset={60}
                      title={m.fullName}
                      sub={filter === 'leave' ? 'Nghỉ phép, không tính' : at ? `Xong ${vnTime(at)} · ${friendly(at)}` : n ? `Đã xác nhận ${n}/${r.items.length} việc` : 'Chưa xác nhận việc nào'}
                      detail={filter === 'todo' ? `${n}/${r.items.length}` : undefined}
                      chevron
                      onClick={() => person(m)}
                    />
                  );
                })}
              </Group>
            </div>
          ))
        )}
      </Section>
    </>
  );
}

export function RollcallEditor({ close, rc }: { close: () => void; rc?: Rollcall }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const [title, setTitle] = useState(rc?.title || '');
  const [body, setBody] = useState(rc?.body || '');
  const [media, setMedia] = useState<Media[]>(rc?.media || []);
  const [items, setItems] = useState<string[]>(rc ? rc.items.map((i) => i.text) : ['', '']);
  const [audience, setAudience] = useState<RollcallAudience>(rc?.audience || { type: 'all' });
  const [hasDue, setHasDue] = useState(rc ? !!rc.dueAt : true);
  const initDue = rc?.dueAt || now() + 24 * 3600000;
  const [dueDate, setDueDate] = useState(vnDate(initDue));
  const [dueTime, setDueTime] = useState(rc?.dueAt ? vnTime(rc.dueAt) : '18:00');
  const [remind, setRemind] = useState<number | null>(rc?.remindBefore ?? 60);
  const [busy, setBusy] = useState(false);
  const [newId] = useState(() => api().newId());
  const [uploading, setUploading] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const valid = title.trim().length >= 3 && items.some((i) => i.trim());

  const pickAudience = async () => {
    const brands = [...new Set(d.active.filter((m) => m.role === 'pg' && m.brand).map((m) => m.brand!))];
    const v = await ui.actions(
      [
        { label: 'Tất cả nhân viên, PG', value: 'all' },
        { label: 'Tất cả, kể cả quản lý', value: 'everyone' },
        { label: 'Tất cả nhân viên', value: 'role:staff' },
        { label: 'Tất cả PG', value: 'role:pg' },
        ...store.departments.filter((x) => x !== 'PG').map((x) => ({ label: `Bộ phận ${x}`, value: `department:${x}` })),
        ...brands.map((b) => ({ label: `PG ${b}`, value: `brand:${b}` })),
        { label: 'Chọn từng người…', value: 'people', icon: 'person' as const },
      ],
      'Ai cần điểm danh?',
    );
    if (!v) return;
    if (v === 'all' || v === 'everyone') setAudience({ type: v });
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
    const u = /^https?:\/\//.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    const name = await ui.prompt('Tên hiển thị', undefined, 'Ví dụ: Video hướng dẫn trưng bày', 'Xong');
    setMedia((m) => [...m, { type: 'link', url: u, name: name?.trim() || undefined }]);
  };

  const save = async () => {
    setBusy(true);
    try {
      const list = items.filter((i) => i.trim()).map((text, i) => ({ id: rc?.items.find((x) => x.text === text.trim())?.id || `i${i}${Date.now() % 10000}`, text: text.trim() }));
      await saveRollcall(
        {
          ...(rc || {}),
          storeCode: store.code,
          title: title.trim(),
          body: body.trim(),
          media,
          items: list,
          audience,
          dueAt: hasDue ? fromInputs(dueDate, dueTime) : null,
          remindBefore: hasDue ? remind : null,
          reminded: rc && rc.dueAt === (hasDue ? fromInputs(dueDate, dueTime) : null) ? rc.reminded : {},
        },
        actor,
        d.active,
        newId,
      );
      ui.toast({ text: rc ? 'Đã lưu' : 'Đã tạo điểm danh', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const audienceCount = d.active.filter((m) => inAudience(audience, m, rc?.createdBy || actor.uid)).length;

  return (
    <>
      <SheetHead title={rc ? 'Sửa điểm danh' : 'Điểm danh mới'} onCancel={close} onDone={save} doneLabel={rc ? 'Lưu' : 'Tạo'} doneDisabled={!valid || uploading > 0} busy={busy} />
      <div className="sheet-body">
        <Section>
          <div className="group">
            <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tiêu đề, ví dụ: Thay POSM Black Friday" value={title} onChange={(e) => setTitle(e.target.value)} />
            <div className="hairline" style={{ marginLeft: 16 }} />
            <MentionInput multiline rows={4} className="textarea" value={body} onChange={setBody} placeholder="Mô tả chi tiết, hướng dẫn. Dán link được tự nhận. Gõ @ để gắn tên." below />
          </div>
        </Section>

        <Section title="Hình ảnh, video, liên kết" small footer="Video tối đa 100 MB; video dài nên dán link YouTube hoặc Google Drive.">
          {media.length > 0 && (
            <div style={{ display: 'grid', gap: 8, marginBottom: 10 }}>
              {media.map((m, i) => (
                <div key={i} className="link-card">
                  {m.type === 'image' ? (
                    <div className="thumb" style={{ width: 40, height: 40, borderRadius: 10 }}>
                      <Img src={m.thumbUrl || m.url} />
                    </div>
                  ) : (
                    <span className={`cell-icon bg-${m.type === 'video' ? 'pink' : 'blue'}`} style={{ width: 40, height: 40, borderRadius: 10 }}>
                      <Icon name={m.type === 'video' ? 'video' : 'link'} size={20} />
                    </span>
                  )}
                  <span className="grow t-sub ellipsis">{m.name || m.url}</span>
                  <button className="c3" onClick={() => setMedia((x) => x.filter((_, k) => k !== i))} aria-label="Bỏ">
                    <Icon name="minus" size={20} stroke={2.4} />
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

        <Section title="Các việc phải xác nhận" small footer="Người điểm danh phải tích đủ tất cả việc mới được tính hoàn tất.">
          <div className="group">
            {items.map((it, i) => (
              <div className="field" key={i}>
                <span className="step-num" style={{ width: 24, height: 24, fontSize: 13 }}>
                  {i + 1}
                </span>
                <input value={it} placeholder={`Việc ${i + 1}`} onChange={(e) => setItems((x) => x.map((v, k) => (k === i ? e.target.value : v)))} />
                {items.length > 1 && (
                  <button onClick={() => setItems((x) => x.filter((_, k) => k !== i))} aria-label="Bỏ việc" className="c3">
                    <Icon name="minus" size={20} stroke={2.4} />
                  </button>
                )}
              </div>
            ))}
            <Cell icon="plus" iconColor="green" title="Thêm việc" onClick={() => setItems((x) => [...x, ''])} />
          </div>
        </Section>

        <Section
          title="Người điểm danh và hạn chót"
          small
          footer={audienceCount === 0 ? 'Nhóm này chưa có ai trong kho. Vẫn tạo được, người được duyệt vào kho sau sẽ thấy ngay.' : 'Người tạo không cần tự điểm danh. Người nghỉ phép được duyệt vào ngày hạn chót không bị tính, không bị nhắc.'}
        >
          <div className="group">
            <Cell icon="people" iconColor="indigo" title="Ai cần điểm danh" detail={`${audienceLabel(audience, d.nameOf)} (${audienceCount})`} chevron onClick={pickAudience} />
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
      </div>
    </>
  );
}

export function QuickTile({ icon, color, label, badge, onClick }: { icon: Parameters<typeof Icon>[0]['name']; color: string; label: string; badge?: number; onClick: () => void }): ReactNode {
  return (
    <button onClick={onClick}>
      <span className={`q-icon bg-${color}`}>
        <Icon name={icon} size={24} stroke={2} />
      </span>
      {label}
      {!!badge && <span className="badge">{badge}</span>}
    </button>
  );
}
