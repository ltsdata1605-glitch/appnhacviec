import { useRef, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Group, Section, Switch } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { POST_CATEGORIES } from '../../lib/constants';
import { api } from '../../lib/backend';
import { saveErrorText, savePost } from '../../lib/actions';
import { compressImageFile } from '../../lib/image';
import { useActor } from '../shared';
import { audienceText } from './Library';
import { visibleTo } from '../../lib/posts';
import { isPending, sendAtProblem, sendAtText } from '../../lib/schedule';
import { SendTimeSection } from '../../ui/Schedule';
import { vnDate } from '../../lib/time';
import type { Attachment, Post, PostCategory } from '../../lib/types';

/**
 * preset: điền sẵn bài MỚI (ví dụ duyệt nháp từ Hộp triển khai). onSaved: gọi sau khi đăng / lưu thành công.
 */
export function PostEditor({ close, post, preset, onSaved }: { close: () => void; post?: Post; preset?: Partial<Post>; onSaved?: (id: string) => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const store = s.store!;
  const init = post || preset;
  const [category, setCategory] = useState<PostCategory>(init?.category || 'notice');
  const [title, setTitle] = useState(init?.title || '');
  const [body, setBody] = useState(init?.body || '');
  const [audience, setAudience] = useState<Post['audience']>(init?.audience || { type: 'all' });
  const [pinned, setPinned] = useState(init?.pinned || false);
  const [requireAck, setRequireAck] = useState(init?.requireAck ?? true);
  const [effectiveFrom, setEffectiveFrom] = useState(init?.effectiveFrom || '');
  const [expiresOn, setExpiresOn] = useState(init?.expiresOn || '');
  // Bật/tắt ngày hết hiệu lực: tắt thì bài không tự hết hạn
  const [hasExpiry, setHasExpiry] = useState(!!init?.expiresOn);
  const [attachments, setAttachments] = useState<Attachment[]>(init?.attachments || []);
  const [bump, setBump] = useState(true);
  // Hẹn giờ gửi: chọn khi đăng bài mới hoặc bài còn đang hẹn
  const wasPending = isPending(post?.showAt);
  const [showAt, setShowAt] = useState<number | null>(wasPending ? post!.showAt! : null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const cat = POST_CATEGORIES.find((c) => c.key === category)!;
  const audienceLabel = audienceText(audience);

  const pickAudience = async () => {
    const v = await ui.actions(
      [
        { label: 'Toàn siêu thị', value: 'all' },
        { label: 'Nhân viên AIO', value: 'role:staff' },
        { label: 'Tất cả PG', value: 'role:pg' },
        { label: 'Quản lý', value: 'role:manager' },
        ...[...new Set(d.active.filter((m) => m.role === 'pg' && m.brand).map((m) => m.brand!))].map((b) => ({ label: `PG ${b}`, value: `brand:${b}` })),
      ],
      'Ai cần đọc bài này?',
    );
    if (!v) return;
    if (v === 'all') setAudience({ type: 'all' });
    else {
      const [type, value] = v.split(':');
      setAudience({ type: type as 'role' | 'brand', value });
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(files)) {
        if (f.size > 15 * 1024 * 1024) {
          ui.alert({ title: 'Tệp quá lớn', message: `${f.name} lớn hơn 15 MB.` });
          continue;
        }
        const isImg = f.type.startsWith('image/');
        const blob = isImg ? (await compressImageFile(f, 2000)).blob : f;
        const safe = f.name.replace(/[^\w.\-]+/g, '_').slice(-80);
        const path = `library/${store.code}/${Date.now()}_${safe}${isImg && !/\.jpe?g$/i.test(safe) ? '.jpg' : ''}`;
        const url = await api().upload(path, blob, isImg ? 'image/jpeg' : f.type || 'application/octet-stream');
        setAttachments((a) => [...a, { name: f.name, url, type: isImg ? 'image/jpeg' : f.type, path, size: blob.size }]);
      }
    } catch {
      ui.alert({ title: 'Chưa tải được tệp', message: 'Kiểm tra kết nối mạng rồi thử lại.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const data: Partial<Post> & { storeCode: string } = {
        ...(post || {}),
        storeCode: store.code,
        category,
        title: title.trim(),
        body: body.trim(),
        audience,
        pinned,
        requireAck,
        effectiveFrom: effectiveFrom || null,
        expiresOn: hasExpiry ? expiresOn || null : null,
        attachments,
        showAt,
      };
      const recipients = d.active.filter((m) => visibleTo(data as Post, m, false)).map((m) => m.uid);
      const id = await savePost(data, actor, recipients, !!post && bump && !wasPending, wasPending);
      ui.toast({ text: showAt ? `Đã hẹn đăng lúc ${sendAtText(showAt)}` : post && !wasPending ? 'Đã cập nhật bài viết' : 'Đã đăng bài', icon: showAt ? 'send' : 'check', color: 'green' });
      close();
      onSaved?.(id);
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead title={post ? 'Sửa bài viết' : 'Bài viết mới'} onCancel={close} onDone={save} doneLabel={post ? 'Lưu' : showAt ? 'Hẹn đăng' : 'Đăng'} doneDisabled={title.trim().length < 3 || !body.trim() || uploading || !!sendAtProblem(showAt)} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <Cell
              icon={cat.icon as IconName}
              iconColor={cat.color}
              title="Danh mục"
              detail={cat.label}
              chevron
              onClick={async () => {
                const v = await ui.actions(POST_CATEGORIES.map((c) => ({ label: c.label, value: c.key, icon: c.key === category ? 'check' : undefined })), 'Danh mục');
                if (v) setCategory(v as PostCategory);
              }}
            />
            <Cell icon="people" iconColor="blue" title="Đối tượng" detail={audienceLabel} chevron onClick={pickAudience} />
          </Group>
        </Section>
        <Section>
          <Group>
            <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tiêu đề" value={title} onChange={(e) => setTitle(e.target.value)} />
            <div className="hairline" style={{ marginLeft: 16 }} />
            <textarea className="textarea" style={{ minHeight: 220 }} placeholder={'Nội dung\n\nMẹo: dòng bắt đầu bằng “- ” để tạo danh sách, **chữ** để in đậm.'} value={body} onChange={(e) => setBody(e.target.value)} />
          </Group>
        </Section>
        <Section title="Tệp đính kèm" small footer="Ảnh, PDF tối đa 15 MB mỗi tệp.">
          <Group>
            {attachments.map((a, i) => (
              <Cell
                key={i}
                icon={a.type.startsWith('image/') ? 'photo' : 'doc'}
                iconColor={a.type.includes('pdf') ? 'red' : 'blue'}
                title={a.name}
                trailing={
                  <button onClick={() => setAttachments((x) => x.filter((_, k) => k !== i))} aria-label="Bỏ tệp" className="c3">
                    <Icon name="minus" size={20} stroke={2.4} />
                  </button>
                }
              />
            ))}
            <Cell icon="paperclip" iconColor="gray" title={uploading ? 'Đang tải lên…' : 'Thêm tệp'} onClick={() => fileRef.current?.click()} trailing={uploading ? <span className="spinner" /> : undefined} />
          </Group>
          <input ref={fileRef} type="file" accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" multiple hidden onChange={(e) => onFiles(e.target.files)} />
        </Section>
        <Section title="Tuỳ chọn" small>
          <Group>
            <Cell icon="check" iconColor="green" title="Yêu cầu xác nhận đã đọc" trailing={<Switch checked={requireAck} onChange={setRequireAck} label="Yêu cầu xác nhận" />} />
            <Cell icon="flag" iconColor="orange" title="Ghim lên đầu" trailing={<Switch checked={pinned} onChange={setPinned} label="Ghim" />} />
            <div className="field">
              <label>Hiệu lực từ</label>
              <input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </div>
            <Cell
              icon="calendar"
              iconColor="red"
              title="Có ngày hết hiệu lực"
              sub={hasExpiry ? undefined : 'Bài sẽ không tự hết hạn'}
              trailing={
                <Switch
                  checked={hasExpiry}
                  onChange={(on) => {
                    setHasExpiry(on);
                    if (on && !expiresOn) setExpiresOn(vnDate());
                  }}
                  label="Ngày hết hiệu lực"
                />
              }
            />
            {hasExpiry && (
              <div className="field">
                <label>Hết hiệu lực</label>
                <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
              </div>
            )}
            {post && !wasPending && (
              <Cell title="Báo cập nhật mới" sub="Mọi người nhận thông báo và xác nhận lại" trailing={<Switch checked={bump} onChange={setBump} label="Báo cập nhật" />} />
            )}
          </Group>
        </Section>
        {(!post || wasPending) && (
          <SendTimeSection value={showAt} onChange={setShowAt} title="Thời gian đăng" who="Người đọc" what="bài viết này" offText={post ? 'Tắt hẹn giờ rồi bấm Lưu: đăng ngay và báo mọi người.' : 'Đăng ngay khi bấm Đăng: mọi người thấy bài và nhận thông báo liền.'} />
        )}
      </div>
    </>
  );
}
