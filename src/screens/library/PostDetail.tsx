import { useState } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Loading, Pill, Section, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { ImageCarousel, useDownload } from '../../ui/ImageCarousel';
import { POST_CATEGORIES } from '../../lib/constants';
import { dmy, friendly } from '../../lib/time';
import { ackPost, deletePost, nudgePost, releasePost, saveErrorText } from '../../lib/actions';
import { isPending, sendAtText } from '../../lib/schedule';
import { ScheduledNotice } from '../../ui/Schedule';
import { useActor } from '../shared';
import { contactSwipe } from '../profile/contactActions';
import { Prose, audienceText, needsAck } from './Library';
import { visibleTo } from '../../lib/posts';
import { PostEditor } from './PostEditor';
import type { Post, UserProfile } from '../../lib/types';
import { openSafe } from '../../lib/safeUrl';

export function PostDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const { data: p, loading } = useDoc<Post>('posts', id);
  const [viewer, setViewer] = useState<number | null>(null);
  const download = useDownload();
  const images = (p?.attachments || []).filter((a) => a.type.startsWith('image/'));
  const files = (p?.attachments || []).filter((a) => !a.type.startsWith('image/'));
  if (loading) return <Page title="Thư viện" large={false}><Loading /></Page>;
  if (!p) return <Page title="Thư viện" large={false}><Empty icon="doc" title="Không tìm thấy bài viết" /></Page>;

  const cat = POST_CATEGORIES.find((c) => c.key === p.category)!;
  const uid = s.auth?.uid || '';
  const need = needsAck(p, uid);
  const canEdit = s.can('library');
  const audience = d.active.filter((m) => visibleTo(p, m, false));
  const acked = audience.filter((m) => p.acks?.[m.uid] && p.acks[m.uid].v >= p.version);
  const notAcked = audience.filter((m) => !(p.acks?.[m.uid] && p.acks[m.uid].v >= p.version));
  const audienceLabel = audienceText(p.audience);
  // Bài còn hẹn giờ đăng: người đọc chưa xem được (mở từ link gửi sớm)
  if (isPending(p.showAt) && !canEdit && p.createdBy !== uid)
    return (
      <Page title="Thư viện" large={false}>
        <Empty icon="clock" title="Chưa đến giờ đăng" text={`Bài viết này sẽ hiện lúc ${sendAtText(p.showAt)}.`} />
      </Page>
    );

  const nudgeOne = async (m: UserProfile) => {
    try {
      await nudgePost(p, [m.uid], actor);
      ui.toast({ text: `Đã nhắc ${m.fullName}`, icon: 'bell', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa nhắc được', message: saveErrorText(e) });
    }
  };

  const more = async () => {
    const v = await ui.actions(
      [
        { label: 'Sửa bài viết', value: 'edit', icon: 'pencil' },
        ...(p.requireAck && notAcked.length && !isPending(p.showAt) ? [{ label: `Nhắc ${notAcked.length} người chưa đọc`, value: 'nudge', icon: 'bell' as const }] : []),
        { label: 'Xoá bài viết', value: 'delete', icon: 'trash', destructive: true },
      ],
      p.title,
    );
    if (v === 'edit') ui.sheet((c) => <PostEditor close={c} post={p} />);
    if (v === 'nudge') {
      await nudgePost(p, notAcked.map((m) => m.uid), actor);
      ui.toast({ text: `Đã nhắc ${notAcked.length} người`, icon: 'bell', color: 'orange' });
    }
    if (v === 'delete' && (await ui.confirm('Xoá bài viết?', 'Không thể hoàn tác.', 'Xoá', true))) {
      await deletePost(p);
      nav.pop();
    }
  };

  return (
    <Page
      title={p.title}
      large={false}
      right={
        canEdit ? (
          <button className="glass-btn icon" onClick={more} aria-label="Tuỳ chọn">
            <Icon name="ellipsis" size={22} />
          </button>
        ) : undefined
      }
      footer={
        need ? (
          <button
            className="btn block"
            onClick={async () => {
              await ackPost(p, actor);
              ui.toast({ text: 'Đã xác nhận đã đọc', icon: 'check', color: 'green' });
            }}
          >
            <Icon name="check" size={20} stroke={2.4} />
            Tôi đã đọc và hiểu
          </button>
        ) : undefined
      }
    >
      <article style={{ padding: '4px 20px 0' }}>
        <div className="row gap8 wrap">
          <Pill color={cat.color === 'gray' ? 'gray' : cat.color === 'indigo' ? 'purple' : cat.color}>{cat.label}</Pill>
          {p.pinned && <Pill color="orange" icon="flag">Đã ghim</Pill>}
          {p.version > 1 && <Pill>Bản cập nhật {p.version}</Pill>}
        </div>
        <ScheduledNotice
          at={p.showAt}
          who="Người đọc"
          sendLabel="Đăng ngay"
          onSendNow={
            canEdit
              ? async () => {
                  if (!(await ui.confirm('Đăng bài ngay?', 'Mọi người thấy bài viết và nhận thông báo liền.', 'Đăng ngay'))) return;
                  try {
                    await releasePost(p, actor, audience.map((m) => m.uid));
                    ui.toast({ text: 'Đã đăng bài', icon: 'send', color: 'green' });
                  } catch (e) {
                    ui.alert({ title: 'Chưa đăng được', message: saveErrorText(e) });
                  }
                }
              : undefined
          }
        />
        <h1 className="t-title1" style={{ margin: '12px 0 6px', userSelect: 'text' }}>
          {p.title}
        </h1>
        <div className="t-foot c2">
          {p.createdByName} · Cập nhật {friendly(p.updatedAt)}
          {p.effectiveFrom ? ` · Hiệu lực từ ${dmy(p.effectiveFrom)}` : ''}
          {p.expiresOn ? ` · Đến ${dmy(p.expiresOn)}` : ''}
        </div>
        <div className="hairline" style={{ margin: '16px 0' }} />
        <Prose text={p.body} />
      </article>

      {images.length > 0 && (
        <Section title={images.length > 1 ? `Hình ảnh (${images.length})` : 'Hình ảnh'} small action={images.length > 1 ? 'Tải tất cả' : undefined} onAction={() => download(images)}>
          <ImageCarousel images={images} onOpen={setViewer} onSave={(i) => download([images[i]])} />
        </Section>
      )}
      {files.length > 0 && (
        <Section title="Tệp đính kèm" small footer="Chạm để xem, bấm biểu tượng tải để lưu về máy.">
          <Group>
            {files.map((a, i) => (
              <Cell
                key={i}
                icon="doc"
                iconColor={a.type.includes('pdf') ? 'red' : 'blue'}
                title={a.name}
                sub={a.size ? `${a.size >= 1048576 ? `${(a.size / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(a.size / 1024))} KB`}` : undefined}
                trailing={
                  // Nằm trong một dòng bấm được nên dùng span (không lồng nút trong nút)
                  <span
                    role="button"
                    tabIndex={0}
                    className="file-dl"
                    aria-label={`Tải ${a.name} về máy`}
                    onClick={(e) => {
                      e.stopPropagation();
                      void download([a]);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;
                      e.preventDefault();
                      e.stopPropagation();
                      void download([a]);
                    }}
                  >
                    <Icon name="download" size={18} stroke={2.2} />
                  </span>
                }
                // Tệp khác: mở bằng trình xem của máy
                onClick={() => openSafe(a.url)}
              />
            ))}
          </Group>
        </Section>
      )}
      {viewer !== null && (
        <PhotoViewer photos={images.map((a) => ({ url: a.url, thumbUrl: a.url, capturedAt: 0 }))} index={Math.max(0, viewer)} title={p.title} onClose={() => setViewer(null)} onSave={(i) => download([images[i]])} />
      )}

      {p.requireAck && !need && !canEdit && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-green">
              <Icon name="check" size={18} stroke={2.4} />
            </span>
            <div className="t-sub">Bạn đã xác nhận đọc {p.acks[uid] ? friendly(p.acks[uid].at) : ''}.</div>
          </div>
        </Section>
      )}

      {canEdit && p.requireAck && (
        <Section title={`Đã xác nhận ${acked.length}/${audience.length}`} small footer={`Đối tượng: ${audienceLabel}`}>
          <div className="card" style={{ paddingBottom: 12 }}>
            <div className="bar">
              <i style={{ width: `${audience.length ? (acked.length / audience.length) * 100 : 0}%`, background: 'var(--green)' }} />
            </div>
          </div>
          {notAcked.length > 0 && (
            <>
              <div className="section-head" style={{ paddingTop: 16 }}>
                <div className="h small">Chưa xác nhận ({notAcked.length})</div>
              </div>
              <Group>
                {notAcked.map((m) => (
                  <SwipeRow
                    key={m.uid}
                    actions={[
                      ...(m.uid !== actor.uid && !isPending(p.showAt) ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'orange', onClick: () => void nudgeOne(m) }] : []),
                      ...contactSwipe(m, actor.uid),
                    ]}
                  >
                    <Cell leading={<Avatar name={m.fullName} src={m.photoURL} size={32} />} sepInset={60} title={m.fullName} sub={p.acks?.[m.uid] ? 'Đã đọc bản cũ' : undefined} />
                  </SwipeRow>
                ))}
              </Group>
            </>
          )}
          {acked.length > 0 && (
            <>
              <div className="section-head" style={{ paddingTop: 16 }}>
                <div className="h small">Đã xác nhận ({acked.length})</div>
              </div>
              <Group>
                {acked.map((m) => (
                  <Cell key={m.uid} leading={<Avatar name={m.fullName} src={m.photoURL} size={32} />} sepInset={60} title={m.fullName} detail={friendly(p.acks[m.uid].at)} />
                ))}
              </Group>
            </>
          )}
        </Section>
      )}
    </Page>
  );
}
