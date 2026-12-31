// Chi tiết báo cáo Kiểm kê: xem ảnh bộ sưu tập, số lượng Dư/Thiếu, ghi chú, ảnh sản phẩm phát sinh (xem & tải về), duyệt báo cáo.
import { useState } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Img, Loading, Pill, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { MentionInput, MentionText } from '../../ui/Mention';
import { stamp, vnTime } from '../../lib/time';
import { saveFiles, toFiles } from '../../lib/download';
import { resolveSrc } from '../../lib/image';
import { slug } from '../../lib/marks';
import { INV_STATE_META, inventoryStateOf } from '../../lib/inventory';
import { reviewInventoryReport, saveErrorText, type Actor } from '../../lib/actions';
import { useActor } from '../shared';
import { InventoryReportFormScreen } from './InventoryReportForm';
import type { InventoryReport, InventorySession, Photo } from '../../lib/types';

/** Duyệt Đạt một báo cáo kiểm kê; báo cáo còn dở thì hỏi lại trước */
export async function passInventoryReport(ui: ReturnType<typeof useUI>, r: InventoryReport, session: InventorySession | undefined, actor: Actor): Promise<boolean> {
  if (!r.completed && !(await ui.confirm('Báo cáo đang ở trạng thái Chưa hoàn tất', 'Nhân viên báo khu vực này vẫn đang xử lý dở. Bạn vẫn muốn duyệt Đạt ngay?', 'Vẫn duyệt'))) return false;
  try {
    await reviewInventoryReport(r, session, actor, 'pass', '');
    ui.toast({ text: 'Đã duyệt báo cáo Kiểm kê', icon: 'check', color: 'green' });
    return true;
  } catch (e) {
    ui.alert({ title: 'Chưa duyệt được', message: saveErrorText(e) });
    return false;
  }
}

export function InventoryReportDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const { data: r, loading } = useDoc<InventoryReport>('inventoryReports', id);
  const cachedSession = r ? d.inventorySessions.find((x) => x.id === r.sessionId) : undefined;
  const { data: fetchedSession } = useDoc<InventorySession>('inventorySessions', r && !cachedSession ? r.sessionId : null);
  const session = cachedSession || fetchedSession || undefined;

  const [viewer, setViewer] = useState<{ photos: (Photo & { label?: string })[]; index: number; title: string; prefix: string } | null>(null);
  const [downloading, setDownloading] = useState(false);

  if (loading) return <Page title="Kiểm kê" large={false}><Loading /></Page>;
  if (!r) return <Page title="Kiểm kê" large={false}><Empty icon="box" title="Không tìm thấy báo cáo" text="Báo cáo có thể đã bị xoá hoặc bạn không có quyền xem." /></Page>;

  const area = session?.areas.find((a) => a.id === r.areaId);
  const state = inventoryStateOf(r);
  const meta = INV_STATE_META[state];
  const rv = r.review;
  const canReview = s.can('review');
  const isOwner = !!s.auth?.uid && (area?.ownerUids.includes(s.auth.uid) || r.uid === s.auth.uid);
  const canEdit = session?.status === 'open' && (isOwner || s.isManager) && rv?.result !== 'pass';
  const user = d.byUid(r.uid);

  const downloadPhotos = async (list: Photo[], prefix: string) => {
    if (downloading || !list.length) return;
    setDownloading(true);
    try {
      const files = await toFiles(
        list.map((p, idx) => ({
          url: resolveSrc(p.url),
          name: `${prefix}-${slug(r.areaName)}-${idx + 1}.jpg`,
          type: 'image/jpeg',
        })),
      );
      const res = await saveFiles(files);
      if (res !== 'cancelled') ui.toast({ text: list.length > 1 ? `Đã lưu ${list.length} ảnh` : 'Đã lưu ảnh về máy', icon: 'download', color: 'green' });
    } catch (e) {
      console.error(e);
      ui.toast({ text: 'Chưa tải được ảnh, kiểm tra mạng rồi thử lại', icon: 'warning', color: 'red' });
    } finally {
      setDownloading(false);
    }
  };

  const pass = () => passInventoryReport(ui, r, session, actor);

  const fail = () =>
    ui.sheet((close) => (
      <InvFailSheet
        initialNote={rv?.result === 'fail' ? rv.note || '' : ''}
        close={close}
        onSubmit={async (note) => {
          await reviewInventoryReport(r, session, actor, 'fail', note);
          ui.toast({ text: 'Đã yêu cầu kiểm tra lại', icon: 'retake', color: 'red' });
        }}
      />
    ));

  const openEdit = () => {
    if (!session || !area) return;
    nav.push(<InventoryReportFormScreen session={session} area={area} existing={r} />);
  };

  return (
    <Page
      title={r.areaName}
      kicker={session ? `Kiểm kê · ${session.title}` : 'Báo cáo Kiểm kê'}
      large={false}
      right={
        canEdit && canReview ? (
          <button className="glass-btn" onClick={openEdit}>
            <Icon name="pencil" size={17} />
            <span className="glass-label">Cập nhật</span>
          </button>
        ) : undefined
      }
      footer={
        canReview ? (
          rv?.result === 'fail' ? (
            <button className="btn danger-tinted block" onClick={fail}>
              <Icon name="pencil" size={18} stroke={2.2} />
              Sửa nhận xét yêu cầu làm lại
            </button>
          ) : (
            <>
              <button className="btn danger-tinted" style={{ flex: 1 }} onClick={fail}>
                <Icon name="xmark" size={19} stroke={2.4} />
                Chưa đạt
              </button>
              <button className="btn green" style={{ flex: 1.3 }} onClick={pass} disabled={rv?.result === 'pass'}>
                <Icon name="check" size={19} stroke={2.4} />
                {rv?.result === 'pass' ? 'Đã duyệt' : 'Duyệt báo cáo'}
              </button>
            </>
          )
        ) : canEdit ? (
          <button className="btn block" onClick={openEdit}>
            <Icon name="pencil" size={19} />
            {rv?.result === 'fail' ? 'Kiểm tra & cập nhật lại' : r.completed ? 'Chỉnh sửa báo cáo' : 'Cập nhật tiến độ kiểm kê'}
          </button>
        ) : undefined
      }
    >
      <div style={{ padding: '4px 20px 0' }}>
        <div className="t-title2">{r.areaName}</div>
        <div className="row gap8 mt8 wrap">
          <Pill color={meta.color} icon={state === 'retaken' ? 'retake' : state === 'approved' ? 'check' : undefined}>
            {meta.label}
          </Pill>
          <Pill color={r.completed ? 'green' : 'orange'}>{r.completed ? 'Hoàn tất' : 'Chưa hoàn tất'}</Pill>
          {r.attempt > 1 && <Pill color="gray">Lần {r.attempt}</Pill>}
        </div>
      </div>

      {state === 'retaken' && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-blue">
              <Icon name="retake" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">
              <b>{r.userName}</b> đã cập nhật lại báo cáo (lần {r.attempt}) lúc {vnTime(r.updatedAt)}, đang chờ duyệt lại.
              {r.previousReview && (
                <div className="c2 mt4">
                  Nhận xét lần trước ({r.previousReview.byName}): {r.previousReview.note?.trim() || 'Yêu cầu kiểm tra lại'}
                </div>
              )}
            </div>
          </div>
        </Section>
      )}

      {rv?.result === 'fail' && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-red">
              <Icon name="retake" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">
              <b>{rv.byName}</b> yêu cầu làm lại: {rv.note?.trim() || 'Vui lòng kiểm tra và cập nhật lại.'}
            </div>
          </div>
        </Section>
      )}

      {/* KPI Dư / Thiếu */}
      <Section>
        <div className="stat-grid">
          <div className="stat">
            <div className="stat-label">
              <Icon name="plus" size={16} className="c-orange" stroke={2.4} />
              Sản phẩm dư
            </div>
            <div className={`stat-value tnum${r.surplus > 0 ? ' c-orange' : ' c-green'}`}>{r.surplus}</div>
          </div>
          <div className="stat">
            <div className="stat-label">
              <Icon name="minus" size={16} className="c-red" stroke={2.4} />
              Sản phẩm thiếu
            </div>
            <div className={`stat-value tnum${r.shortage > 0 ? ' c-red' : ' c-green'}`}>{r.shortage}</div>
          </div>
        </div>
      </Section>

      {/* Ảnh báo cáo kiểm kê (từ bộ sưu tập) */}
      <Section
        title={`Ảnh báo cáo kiểm kê (${r.photos.length})`}
        small
        action={r.photos.length ? (downloading ? 'Đang tải…' : 'Tải về') : undefined}
        onAction={() => void downloadPhotos(r.photos, 'kiem-ke')}
      >
        <div className="photo-grid" style={{ gridTemplateColumns: r.photos.length === 1 ? '1fr' : 'repeat(2, 1fr)' }}>
          {r.photos.map((p, i) => (
            <button
              key={i}
              className="ph"
              onClick={() => setViewer({ photos: r.photos, index: i, title: `Kiểm kê · ${r.areaName}`, prefix: 'kiem-ke' })}
              aria-label={`Xem ảnh ${i + 1}`}
            >
              <Img src={p.thumbUrl || p.url} />
            </button>
          ))}
        </div>
      </Section>

      {/* Nội dung chưa xử lý & danh sách sản phẩm */}
      <Section title="Nội dung chưa xử lý & danh sách sản phẩm" small>
        <div className="card t-body">
          {r.note?.trim() ? <MentionText text={r.note} /> : <span className="c2">Không có nội dung chưa xử lý.</span>}
        </div>
      </Section>

      {/* Ảnh sản phẩm phát sinh + note + nút tải về */}
      <Section
        title={`Ảnh sản phẩm phát sinh (${r.issuePhotos?.length || 0})`}
        small
        action={r.issuePhotos?.length ? (downloading ? 'Đang tải…' : 'Tải tất cả') : undefined}
        onAction={() => void downloadPhotos(r.issuePhotos || [], 'phat-sinh')}
        footer={r.issuePhotos?.length ? 'Ghi chú đã được in sẵn vào ảnh. Chạm ảnh để phóng to hoặc bấm Tải về để lưu ảnh về máy.' : undefined}
      >
        {r.issuePhotos?.length ? (
          <div style={{ display: 'grid', gap: 10 }}>
            {r.issuePhotos.map((p, i) => (
              <div key={i} className="card" style={{ padding: 10 }}>
                <div className="row gap12" style={{ alignItems: 'flex-start' }}>
                  <button
                    className="thumb"
                    style={{ width: 84, height: 102, borderRadius: 12, flex: 'none' }}
                    onClick={() =>
                      setViewer({
                        photos: r.issuePhotos.map((x, k) => ({ ...x, label: x.note || `Phát sinh #${k + 1}` })),
                        index: i,
                        title: `Sản phẩm phát sinh · ${r.areaName}`,
                        prefix: 'phat-sinh',
                      })
                    }
                    aria-label={`Xem ảnh phát sinh ${i + 1}`}
                  >
                    <Img src={p.thumbUrl || p.url} />
                  </button>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="t-foot semibold c-orange">Sản phẩm phát sinh #{i + 1}</div>
                    <div className="t-sub mt4" style={{ whiteSpace: 'pre-wrap' }}>
                      {p.note || 'Không có ghi chú'}
                    </div>
                    <div className="row gap8 mt8">
                      <button
                        className="btn sm tinted"
                        disabled={downloading}
                        onClick={() => void downloadPhotos([p], `phat-sinh-${i + 1}`)}
                      >
                        <Icon name="download" size={15} stroke={2.2} />
                        Tải ảnh
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="card t-sub c2">Không có ảnh sản phẩm phát sinh.</div>
        )}
      </Section>

      {/* Thông tin cập nhật & nhóm làm chung */}
      <Section title="Thông tin thực hiện" small>
        <Group>
          <Cell
            leading={<Avatar name={r.userName} src={user?.photoURL} size={36} />}
            sepInset={64}
            title={r.userName}
            sub="Cập nhật gần nhất"
            detail={stamp(r.updatedAt).slice(0, 16)}
          />
          {area && area.ownerUids.length > 0 && (
            <Cell
              icon="people"
              iconColor="indigo"
              title={`Nhóm phụ trách (${area.ownerUids.length})`}
              sub={area.ownerUids.map((u) => d.nameOf(u)).join(', ')}
            />
          )}
          {r.contributors && r.contributors.length > 1 && (
            <Cell
              icon="list"
              iconColor="gray"
              title="Người đã tham gia cập nhật"
              sub={r.contributors.map((c) => `${c.name} (${vnTime(c.at)})`).join(' · ')}
            />
          )}
        </Group>
      </Section>

      {rv && (
        <Section title="Kết quả duyệt của quản lý" small>
          <div className="card">
            <div className="row gap8">
              <Pill color={rv.result === 'pass' ? 'green' : 'red'}>{rv.result === 'pass' ? 'Đã duyệt' : 'Yêu cầu làm lại'}</Pill>
              <span className="t-foot c2">
                {rv.byName} · {stamp(rv.at)}
              </span>
            </div>
            {rv.note && <div className="t-body mt8">{rv.note}</div>}
          </div>
        </Section>
      )}

      {viewer && (
        <PhotoViewer
          photos={viewer.photos}
          index={viewer.index}
          title={viewer.title}
          onClose={() => setViewer(null)}
          onSave={(idx) => void downloadPhotos([viewer.photos[idx]], `${viewer.prefix}-${idx + 1}`)}
        />
      )}
    </Page>
  );
}

function InvFailSheet({
  initialNote,
  close,
  onSubmit,
}: {
  initialNote?: string;
  close: () => void;
  onSubmit: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState(initialNote || '');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <SheetHead
        title="Yêu cầu kiểm tra lại"
        onCancel={close}
        doneLabel="Gửi"
        busy={busy}
        doneDisabled={!note.trim()}
        onDone={async () => {
          setBusy(true);
          await onSubmit(note);
          close();
        }}
      />
      <div className="sheet-body">
        <Section title="Nhận xét / yêu cầu xử lý" small footer="Tất cả nhân viên phụ trách khu vực này sẽ nhận được thông báo để kiểm tra và cập nhật lại.">
          <Group>
            <MentionInput
              multiline
              rows={4}
              className="textarea"
              placeholder="Ví dụ: Đối chiếu lại mã hàng thiếu trên hệ thống, bổ sung ảnh phiếu xuất kho…"
              value={note}
              onChange={setNote}
              autoFocus
              below
            />
          </Group>
        </Section>
      </div>
    </>
  );
}
