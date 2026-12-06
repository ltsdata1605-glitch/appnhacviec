// Form báo cáo Kiểm kê:
// 1. Chọn ảnh từ bộ sưu tập (KHÔNG mở camera chụp ảnh cho ảnh báo cáo chính)
// 2. Nhập số lượng Dư, Thiếu
// 3. Nhập ghi chú: Nội dung chưa xử lý và danh sách sản phẩm cần xử lý
// 4. Chọn Hoàn tất / Chưa hoàn tất
// 5. Chụp hình sản phẩm phát sinh + note ghi chú in sẵn lên ảnh để quản lý xem và tải về
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSession, useStoreData } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Page } from '../../ui/Page';
import { useNav } from '../../ui/Nav';
import { Cell, Group, Img, Pill, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { MentionInput } from '../../ui/Mention';
import { api } from '../../lib/backend';
import { now } from '../../lib/time';
import { extractMentions } from '../../lib/mentions';
import { compressGalleryImage, renderIssuePhoto } from '../../lib/inventory';
import { saveErrorText, submitInventoryReport } from '../../lib/actions';
import { useActor } from '../shared';
import type { InventoryIssuePhoto, InventoryReport, InventorySession, InventorySessionArea, Photo } from '../../lib/types';

const MAX_GALLERY_PHOTOS = 12;
const MAX_ISSUE_PHOTOS = 12;

interface PendingGallery {
  kind: 'new';
  key: string;
  file: File;
  previewUrl: string;
}
interface KeptGallery {
  kind: 'kept';
  key: string;
  photo: Photo;
}
type GalleryItem = PendingGallery | KeptGallery;

interface PendingIssue {
  kind: 'new';
  key: string;
  blob: Blob;
  thumb: Blob;
  w: number;
  h: number;
  previewUrl: string;
  note: string;
  capturedAt: number;
}
interface KeptIssue {
  kind: 'kept';
  key: string;
  photo: InventoryIssuePhoto;
}
type IssueItem = PendingIssue | KeptIssue;

export function InventoryReportFormScreen({
  session,
  area,
  existing,
}: {
  session: InventorySession;
  area: InventorySessionArea;
  existing?: InventoryReport | null;
}) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const galleryRef = useRef<HTMLInputElement>(null);
  const issueCamRef = useRef<HTMLInputElement>(null);

  const [gallery, setGallery] = useState<GalleryItem[]>(() =>
    (existing?.photos || []).map((photo, i) => ({ kind: 'kept', key: `k-${i}-${photo.url}`, photo })),
  );
  const [surplus, setSurplus] = useState<string>(() => (existing ? String(existing.surplus || 0) : '0'));
  const [shortage, setShortage] = useState<string>(() => (existing ? String(existing.shortage || 0) : '0'));
  const [note, setNote] = useState<string>(() => existing?.note || '');
  const [completed, setCompleted] = useState<boolean>(() => (existing ? existing.completed : false));
  const [issues, setIssues] = useState<IssueItem[]>(() =>
    (existing?.issuePhotos || []).map((photo, i) => ({ kind: 'kept', key: `ik-${i}-${photo.url}`, photo })),
  );
  const [draftIssue, setDraftIssue] = useState<{ file: File; previewUrl: string; note: string } | null>(null);
  const [renderingIssue, setRenderingIssue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');

  // Dọn URL tạm khi rời màn hình
  const urlsRef = useRef<string[]>([]);
  useEffect(
    () => () => {
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );

  const trackUrl = (b: Blob) => {
    const u = URL.createObjectURL(b);
    urlsRef.current.push(u);
    return u;
  };

  // Mục 1: Chọn hình từ bộ sưu tập (không cho chụp ảnh)
  const onPickGallery = (files: FileList | null) => {
    if (!files?.length) return;
    const remain = MAX_GALLERY_PHOTOS - gallery.length;
    if (remain <= 0) {
      ui.toast({ text: `Tối đa ${MAX_GALLERY_PHOTOS} ảnh báo cáo`, icon: 'warning', color: 'orange' });
      return;
    }
    const added: GalleryItem[] = [];
    for (const f of Array.from(files).slice(0, remain)) {
      if (!f.type.startsWith('image/')) continue;
      added.push({ kind: 'new', key: `g-${Date.now()}-${Math.random()}`, file: f, previewUrl: trackUrl(f) });
    }
    if (added.length) setGallery((x) => [...x, ...added]);
    if (galleryRef.current) galleryRef.current.value = '';
  };

  // Mục 5: Chụp hình sản phẩm phát sinh → mở khung nhập ghi chú để in sẵn lên ảnh
  const onSnapIssue = (files: FileList | null) => {
    const f = files?.[0];
    if (issueCamRef.current) issueCamRef.current.value = '';
    if (!f) return;
    if (issues.length >= MAX_ISSUE_PHOTOS) {
      ui.toast({ text: `Tối đa ${MAX_ISSUE_PHOTOS} ảnh sản phẩm phát sinh`, icon: 'warning', color: 'orange' });
      return;
    }
    setDraftIssue({ file: f, previewUrl: trackUrl(f), note: '' });
  };

  const confirmDraftIssue = async () => {
    if (!draftIssue || renderingIssue) return;
    setRenderingIssue(true);
    try {
      const capturedAt = now();
      const rendered = await renderIssuePhoto(draftIssue.file, {
        area: area.name,
        sessionTitle: session.title,
        userName: actor.name,
        at: capturedAt,
        note: draftIssue.note,
      });
      setIssues((x) => [
        ...x,
        {
          kind: 'new',
          key: `is-${capturedAt}-${Math.random()}`,
          blob: rendered.blob,
          thumb: rendered.thumb,
          w: rendered.w,
          h: rendered.h,
          previewUrl: trackUrl(rendered.blob),
          note: draftIssue.note.trim(),
          capturedAt,
        },
      ]);
      setDraftIssue(null);
    } catch (e) {
      console.error(e);
      ui.alert({ title: 'Không xử lý được ảnh', message: 'Hãy thử chụp lại ảnh sản phẩm phát sinh.' });
    } finally {
      setRenderingIssue(false);
    }
  };

  const surplusNum = Math.max(0, parseInt(surplus || '0', 10) || 0);
  const shortageNum = Math.max(0, parseInt(shortage || '0', 10) || 0);
  const bump = (cur: string, delta: number, set: (v: string) => void) => set(String(Math.max(0, (parseInt(cur || '0', 10) || 0) + delta)));

  const canSend = gallery.length >= 1 && !busy;

  const submit = async () => {
    if (!canSend || !s.storeCode) return;
    if (completed && (surplusNum > 0 || shortageNum > 0) && !note.trim()) {
      const ok = await ui.confirm(
        'Còn số lượng Dư/Thiếu chưa ghi chú',
        'Bạn đã nhập số lượng Dư/Thiếu nhưng chưa ghi chú danh sách sản phẩm hoặc cách xử lý. Vẫn gửi báo cáo?',
        'Vẫn gửi',
      );
      if (!ok) return;
    }
    setBusy(true);
    try {
      const uploadedGallery: Photo[] = [];
      const newGalCount = gallery.filter((g) => g.kind === 'new').length;
      const newIssCount = issues.filter((i) => i.kind === 'new').length;
      const totalUp = newGalCount + newIssCount;
      let doneUp = 0;

      for (let i = 0; i < gallery.length; i++) {
        const g = gallery[i];
        if (g.kind === 'kept') {
          uploadedGallery.push(g.photo);
          continue;
        }
        setProgress(`Đang tải ảnh ${++doneUp}/${totalUp}…`);
        const { blob, thumb, w, h } = await compressGalleryImage(g.file);
        const at = g.file.lastModified || now();
        const base = `inventory/${s.storeCode}/${session.id}/${area.id}/${actor.uid}/gal_${now()}_${i}`;
        const [url, thumbUrl] = await Promise.all([api().upload(`${base}.jpg`, blob, 'image/jpeg'), api().upload(`${base}_t.jpg`, thumb, 'image/jpeg')]);
        uploadedGallery.push({ url, thumbUrl, path: `${base}.jpg`, thumbPath: `${base}_t.jpg`, capturedAt: at, w, h });
      }

      const uploadedIssues: InventoryIssuePhoto[] = [];
      for (let i = 0; i < issues.length; i++) {
        const it = issues[i];
        if (it.kind === 'kept') {
          uploadedIssues.push(it.photo);
          continue;
        }
        setProgress(`Đang tải ảnh ${++doneUp}/${totalUp}…`);
        const base = `inventory/${s.storeCode}/${session.id}/${area.id}/${actor.uid}/issue_${it.capturedAt}_${i}`;
        const [url, thumbUrl] = await Promise.all([api().upload(`${base}.jpg`, it.blob, 'image/jpeg'), api().upload(`${base}_t.jpg`, it.thumb, 'image/jpeg')]);
        uploadedIssues.push({
          url,
          thumbUrl,
          path: `${base}.jpg`,
          thumbPath: `${base}_t.jpg`,
          capturedAt: it.capturedAt,
          w: it.w,
          h: it.h,
          note: it.note,
        });
      }

      setProgress('Đang lưu báo cáo…');
      const reviewers = d.active.filter((m) => m.role === 'manager' || m.permissions?.deputy || m.permissions?.review).map((m) => m.uid);
      await submitInventoryReport({
        storeCode: s.storeCode,
        session,
        area,
        by: actor,
        photos: uploadedGallery,
        surplus: surplusNum,
        shortage: shortageNum,
        note,
        completed,
        issuePhotos: uploadedIssues,
        existing,
        mentions: extractMentions(note, d.active).filter((u) => u !== actor.uid),
        reviewers,
      });
      ui.toast({
        text: completed ? 'Đã gửi báo cáo Kiểm kê (Hoàn tất)' : 'Đã lưu báo cáo Kiểm kê (Chưa hoàn tất)',
        icon: 'check',
        color: completed ? 'green' : 'orange',
      });
      nav.pop();
    } catch (e) {
      console.error(e);
      ui.alert({ title: 'Chưa gửi được báo cáo', message: saveErrorText(e) });
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  return (
    <Page
      title={area.name}
      kicker={`Kiểm kê · ${session.title}`}
      large={false}
      footer={
        <button className="btn block" disabled={!canSend} onClick={submit}>
          {busy ? (
            <>
              <span className="spinner" style={{ borderTopColor: '#fff', borderColor: 'rgba(255,255,255,0.3)' }} />
              {progress || 'Đang gửi…'}
            </>
          ) : !gallery.length ? (
            'Chọn ít nhất 1 ảnh từ bộ sưu tập'
          ) : existing ? (
            completed ? 'Cập nhật · Hoàn tất' : 'Cập nhật · Chưa hoàn tất'
          ) : completed ? (
            'Gửi báo cáo · Hoàn tất'
          ) : (
            'Gửi báo cáo · Chưa hoàn tất'
          )}
        </button>
      }
    >
      {existing?.review?.result === 'fail' && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-red">
              <Icon name="retake" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">
              <b>{existing.review.byName}</b> yêu cầu kiểm tra lại:{' '}
              {existing.review.note?.trim() || 'Vui lòng đối chiếu lại số lượng và cập nhật.'}
            </div>
          </div>
        </Section>
      )}

      {/* Mục 1: Chọn hình từ bộ sưu tập (không cho chụp trực tiếp) */}
      <Section
        title={`1. Ảnh báo cáo kiểm kê (${gallery.length}/${MAX_GALLERY_PHOTOS})`}
        small
        action={gallery.length < MAX_GALLERY_PHOTOS ? 'Chọn từ thư viện' : undefined}
        onAction={() => galleryRef.current?.click()}
        footer="Chỉ chọn hình đã chụp trước từ bộ sưu tập/thư viện ảnh của máy (không chụp trực tiếp)."
      >
        <div className="photo-grid">
          {gallery.map((g, i) => (
            <div className="ph" key={g.key}>
              {g.kind === 'kept' ? <Img src={g.photo.thumbUrl || g.photo.url} /> : <img src={g.previewUrl} alt={`Ảnh ${i + 1}`} />}
              <button
                type="button"
                onClick={() => setGallery((x) => x.filter((_, k) => k !== i))}
                aria-label="Xoá ảnh"
                disabled={busy}
                style={{ position: 'absolute', top: 6, right: 6, width: 28, height: 28, borderRadius: 14, background: 'rgba(0,0,0,0.58)', color: '#fff', display: 'grid', placeItems: 'center' }}
              >
                <Icon name="xmark" size={14} stroke={2.8} />
              </button>
            </div>
          ))}
          {gallery.length < MAX_GALLERY_PHOTOS && (
            <button type="button" className="ph" onClick={() => galleryRef.current?.click()} disabled={busy} style={{ display: 'grid', placeItems: 'center', color: 'var(--tint)' }}>
              <div className="center">
                <Icon name="photo" size={28} />
                <div className="t-foot semibold mt8">Chọn từ thư viện</div>
              </div>
            </button>
          )}
        </div>
        {/* Không đặt thuộc tính capture để chỉ mở bộ sưu tập ảnh */}
        <input ref={galleryRef} type="file" accept="image/*" multiple hidden onChange={(e) => onPickGallery(e.target.files)} />
      </Section>

      {/* Mục 2: 2 ô nhập liệu Dư, Thiếu */}
      <Section title="2. Chênh lệch kiểm kê" small>
        <div className="inv-diff-grid">
          <div className={`inv-diff-card${surplusNum > 0 ? ' orange' : ''}`}>
            <div className="row gap6" style={{ justifyContent: 'space-between' }}>
              <span className="t-sub semibold">Dư</span>
              <Pill sm color={surplusNum > 0 ? 'orange' : 'gray'}>{surplusNum}</Pill>
            </div>
            <div className="inv-num-row">
              <button type="button" className="inv-step" onClick={() => bump(surplus, -1, setSurplus)} disabled={surplusNum <= 0 || busy} aria-label="Giảm số lượng dư">
                <Icon name="minus" size={16} stroke={2.4} />
              </button>
              <input
                type="text"
                inputMode="numeric"
                className="inv-num-input tnum"
                aria-label="Số lượng dư"
                value={surplus}
                onChange={(e) => setSurplus(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                disabled={busy}
              />
              <button type="button" className="inv-step" onClick={() => bump(surplus, 1, setSurplus)} disabled={busy} aria-label="Tăng số lượng dư">
                <Icon name="plus" size={16} stroke={2.4} />
              </button>
            </div>
          </div>
          <div className={`inv-diff-card${shortageNum > 0 ? ' red' : ''}`}>
            <div className="row gap6" style={{ justifyContent: 'space-between' }}>
              <span className="t-sub semibold">Thiếu</span>
              <Pill sm color={shortageNum > 0 ? 'red' : 'gray'}>{shortageNum}</Pill>
            </div>
            <div className="inv-num-row">
              <button type="button" className="inv-step" onClick={() => bump(shortage, -1, setShortage)} disabled={shortageNum <= 0 || busy} aria-label="Giảm số lượng thiếu">
                <Icon name="minus" size={16} stroke={2.4} />
              </button>
              <input
                type="text"
                inputMode="numeric"
                className="inv-num-input tnum"
                aria-label="Số lượng thiếu"
                value={shortage}
                onChange={(e) => setShortage(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                disabled={busy}
              />
              <button type="button" className="inv-step" onClick={() => bump(shortage, 1, setShortage)} disabled={busy} aria-label="Tăng số lượng thiếu">
                <Icon name="plus" size={16} stroke={2.4} />
              </button>
            </div>
          </div>
        </div>
      </Section>

      {/* Mục 3: Ghi chú nội dung chưa xử lý và danh sách sản phẩm cần xử lý */}
      <Section title="3. Nội dung chưa xử lý & danh sách sản phẩm" small>
        <Group>
          <MentionInput
            multiline
            rows={4}
            className="textarea"
            placeholder="Nhập nội dung chưa xử lý và danh sách sản phẩm dư, thiếu cần xử lý (gõ @ để gắn tên)…"
            value={note}
            onChange={setNote}
          />
        </Group>
      </Section>

      {/* Mục 4: Chọn Hoàn tất / Chưa hoàn tất */}
      <Section title="4. Trạng thái xử lý" small footer="Chọn Hoàn tất khi đã kiểm tra lại xong các sản phẩm dư, thiếu. Nếu chọn Chưa hoàn tất, bạn hoặc đồng đội trong nhóm phụ trách có thể cập nhật tiếp.">
        <div className="inv-status-grid">
          <button type="button" className={`inv-status-btn${!completed ? ' on orange' : ''}`} onClick={() => setCompleted(false)} disabled={busy}>
            <Icon name="clock" size={20} stroke={2.2} />
            <div>
              <div className="t-headline">Chưa hoàn tất</div>
              <div className="t-foot c2">Còn sản phẩm đang xử lý</div>
            </div>
          </button>
          <button type="button" className={`inv-status-btn${completed ? ' on green' : ''}`} onClick={() => setCompleted(true)} disabled={busy}>
            <Icon name="check" size={20} stroke={2.4} />
            <div>
              <div className="t-headline">Hoàn tất</div>
              <div className="t-foot c2">Đã kiểm tra lại dư, thiếu</div>
            </div>
          </button>
        </div>
      </Section>

      {/* Mục 5: Chụp hình sản phẩm phát sinh + note ghi chú in sẵn vào ảnh */}
      <Section
        title={`5. Ảnh sản phẩm phát sinh (${issues.length}/${MAX_ISSUE_PHOTOS})`}
        small
        footer="Chụp trực tiếp sản phẩm phát sinh và nhập ghi chú. Ghi chú sẽ được in sẵn vào khung dưới ảnh để quản lý xem và tải về."
      >
        <Group>
          <Cell
            icon="camera"
            iconColor="orange"
            title="Chụp hình sản phẩm phát sinh"
            sub="Chụp xong nhập ghi chú gắn trực tiếp lên ảnh"
            chevron
            onClick={() => issueCamRef.current?.click()}
          />
        </Group>
        <input ref={issueCamRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onSnapIssue(e.target.files)} />

        {issues.length > 0 && (
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            {issues.map((it, i) => (
              <div key={it.key} className="card" style={{ padding: 10 }}>
                <div className="row gap12" style={{ alignItems: 'flex-start' }}>
                  <div className="thumb" style={{ width: 76, height: 92, borderRadius: 12, flex: 'none' }}>
                    {it.kind === 'kept' ? <Img src={it.photo.thumbUrl || it.photo.url} /> : <img src={it.previewUrl} alt={`Phát sinh ${i + 1}`} />}
                  </div>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="t-foot semibold c-orange">Sản phẩm phát sinh #{i + 1}</div>
                    <div className="t-sub mt4" style={{ whiteSpace: 'pre-wrap' }}>
                      {(it.kind === 'kept' ? it.photo.note : it.note) || 'Không có ghi chú'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="glass-btn icon"
                    aria-label="Xoá ảnh phát sinh"
                    disabled={busy}
                    onClick={() => setIssues((x) => x.filter((_, k) => k !== i))}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Hộp nhập ghi chú ngay sau khi chụp ảnh sản phẩm phát sinh */}
      {draftIssue &&
        createPortal(
          <div className="sheet-back" role="dialog" aria-modal="true" aria-label="Ghi chú ảnh sản phẩm phát sinh">
            <div className="sheet">
              <SheetHead
                title="Ghi chú sản phẩm phát sinh"
                onCancel={() => !renderingIssue && setDraftIssue(null)}
                doneLabel="Lưu ảnh"
                busy={renderingIssue}
                onDone={confirmDraftIssue}
              />
              <div className="sheet-body">
                <div style={{ padding: '4px 16px 0' }}>
                  <div className="thumb" style={{ width: '100%', maxHeight: 280, borderRadius: 18 }}>
                    <img src={draftIssue.previewUrl} alt="Ảnh vừa chụp" style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
                  </div>
                </div>
                <Section title="Ghi chú gắn lên ảnh" small footer="Nội dung này sẽ được in trực tiếp vào khung bên dưới ảnh cùng tên khu vực và giờ chụp.">
                  <Group>
                    <textarea
                      className="textarea"
                      rows={3}
                      autoFocus
                      placeholder="VD: Máy lạnh Daikin 1.5HP thiếu remote, phát sinh thêm 1 thùng phụ kiện…"
                      value={draftIssue.note}
                      onChange={(e) => setDraftIssue((x) => (x ? { ...x, note: e.target.value } : null))}
                      disabled={renderingIssue}
                    />
                  </Group>
                </Section>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </Page>
  );
}
