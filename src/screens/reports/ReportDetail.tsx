import { useEffect, useRef, useState } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Img, Loading, Pill, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { dmy, stamp, vnDate, vnTime } from '../../lib/time';
import { areaOwners, deadlineOf, isLate, REPORT_META, reportKindOf, reviewQueue } from '../../lib/reports';
import { formatDistance } from '../../lib/geo';
import { notifyMentions, reviewReport, saveErrorText } from '../../lib/actions';
import { extractMentions } from '../../lib/mentions';
import { ROLE_LABEL } from '../../lib/constants';
import { MentionInput, MentionText } from '../../ui/Mention';
import { useActor } from '../shared';
import { MediaBadge, useCapture } from './Capture';
import { isVideo, mediaLabel } from '../../lib/media';
import { failNoteFromMarks, markedPhotos } from '../../lib/marks';
import { MarkEditor } from './MarkEditor';
import type { Photo, Report } from '../../lib/types';

/** Bài vừa chấm xong trước khi nhảy sang bài đang xem */
interface Graded {
  id: string;
  label: string;
  result: 'pass' | 'fail';
}
/** Lượt chấm liền nhau: on = đã nhảy bài ít nhất một lần, go = mở bài khác ngay trong trang này */
interface Round {
  on: boolean;
  last?: Graded;
  go: (id: string, just?: Graded) => void;
}

/** first: bài này trước đó chưa ai chấm (chấm mới, không phải sửa kết quả) */
type Advance = (result: Graded['result'], first: boolean, toast: { text: string; icon: 'check' | 'retake'; color: string }) => void;

/** Chi tiết báo cáo. Người chấm chấm xong một bài thì tự sang bài chờ chấm kế tiếp (cùng loại, cùng ngày) cho đến hết. */
export function ReportDetailScreen({ id }: { id: string }) {
  const [at, setAt] = useState<{ id: string; on: boolean; last?: Graded }>({ id, on: false });
  const go: Round['go'] = (next, last) => setAt({ id: next, on: true, last });
  return (
    <div className={`review-step${at.on ? ' moved' : ''}`}>
      <ReportDetail key={at.id} id={at.id} round={{ on: at.on, last: at.last, go }} />
    </div>
  );
}

function ReportDetail({ id, round }: { id: string; round: Round }) {
  const s = useSession();
  const nav = useNav();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const { data, loading } = useDoc<Report>('reports', id);
  // Có sẵn trong dữ liệu kho thì hiện ngay, không nháy khung chờ khi nhảy sang bài kế tiếp
  const r = data || (loading ? d.reports.find((x) => x.id === id) || null : null);
  const shownAt = useRef(Date.now());
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const advanceRef = useRef<Advance>(() => undefined);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // live: xem ảnh của báo cáo (luôn theo dữ liệu mới nhất, có nút khoanh lỗi); không live: ảnh chuẩn, ảnh lần trước
  const [viewer, setViewer] = useState<{ photos: (Photo & { label?: string })[]; index: number; title: string; live?: boolean } | null>(null);
  const [markAt, setMarkAt] = useState<number | null>(null);
  const { open, element } = useCapture();

  if (loading && !r) return <Page title="Báo cáo" large={false}><Loading /></Page>;
  if (!r) return <Page title="Báo cáo" large={false}><Empty icon="photo" title="Không tìm thấy báo cáo" text="Báo cáo có thể đã bị xoá hoặc bạn không có quyền xem." /></Page>;

  const area = d.areas.find((a) => a.id === r.areaId);
  const kind = reportKindOf(r, d.areas);
  const meta = REPORT_META[kind];
  const criteria = area?.criteria || [];
  const late = s.store ? isLate(r, deadlineOf(s.store, kind)) : false;
  const canReview = s.can('review');
  const mine = r.uid === s.auth?.uid;
  const coOwner = !!s.auth?.uid && (areaOwners(area).includes(s.auth.uid) || !!r.ownerUids?.includes(s.auth.uid));
  const rv = r.review;
  const user = d.byUid(r.uid);
  const isToday = r.date === vnDate();
  const grader = canReview && !mine;
  const team = areaOwners(area);
  // Ảnh đã khoanh lỗi hiện thay ảnh gốc
  const shown = markedPhotos(r.photos, r.marks);
  const marksCount = Object.keys(r.marks || {}).length;
  const geoOk = r.geo?.distance != null && !!s.store && r.geo.distance <= (s.store.radius || 200) + 100;

  const queue = grader ? reviewQueue(r, kind, d.reports, d.areas, s.auth?.uid) : [];
  /** Chấm xong bài này: sang bài kế tiếp; hết bài thì báo và quay lại. Sửa lại bài đã chấm (mở lẻ) thì ở yên. */
  advanceRef.current = (result, first, toast) => {
    if (!alive.current || !(first || round.on) || (!queue.length && !round.on)) return ui.toast(toast);
    if (queue.length) {
      ui.toast(toast);
      round.go(queue[0].id, { id: r.id, label: `${r.userName} · ${r.areaName}`, result });
    } else {
      ui.toast({ text: `Đã chấm hết báo cáo ${meta.name}`, icon: 'check', color: 'green' });
      nav.pop();
    }
  };
  const pass = async () => {
    // Bấm đúp vào nút Đạt không được chấm luôn bài vừa nhảy tới
    if (busy.current || Date.now() - shownAt.current < 500) return;
    busy.current = true;
    setSaving(true);
    const first = !rv;
    try {
      await reviewReport(r, actor, 'pass', [], '', d.areas);
      advanceRef.current('pass', first, { text: 'Đã chấm Đạt', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa chấm được', message: saveErrorText(e) });
    } finally {
      busy.current = false;
      if (alive.current) setSaving(false);
    }
  };
  const fail = () =>
    ui.sheet((close) => <FailSheet criteria={criteria} checks={r.checks} initial={rv?.result === 'fail' ? { failed: rv.failed, note: rv.note || '' } : { note: failNoteFromMarks(r.marks) }} close={close} onSubmit={async (failed, note) => {
      await reviewReport(r, actor, 'fail', failed, note, d.areas);
      const tagged = extractMentions(note, d.active).filter((u) => u !== actor.uid && u !== r.uid);
      if (tagged.length) await notifyMentions(tagged, r.storeCode, actor, `chấm báo cáo ${meta.name} ${r.areaName}`, note.trim(), `report:${r.id}`);
      advanceRef.current('fail', !rv, { text: 'Đã yêu cầu chụp lại', icon: 'retake', color: 'red' });
    }} />);

  return (
    <Page
      title={r.areaName}
      large={false}
      footer={
        grader && rv?.result === 'fail' ? (
          // Đã chấm Không đạt: chỉ sửa nhận xét; nút Đạt hiện lại khi nhân viên gửi ảnh chụp lại
          <button className="btn danger-tinted block" onClick={fail}>
            <Icon name="pencil" size={18} stroke={2.2} />
            Sửa nhận xét Không đạt
          </button>
        ) : grader ? (
          <>
            <button className="btn danger-tinted" style={{ flex: 1 }} onClick={fail}>
              <Icon name="xmark" size={19} stroke={2.4} />
              Không đạt
            </button>
            <button className="btn green" style={{ flex: 1.3 }} onClick={pass} disabled={saving || rv?.result === 'pass'}>
              <Icon name="check" size={19} stroke={2.4} />
              {rv?.result === 'pass' ? 'Đã chấm Đạt' : 'Đạt'}
            </button>
          </>
        ) : (mine || coOwner) && rv?.result === 'fail' && isToday && area ? (
          <button className="btn block" onClick={() => open(area, r)}>
            <Icon name="camera" size={20} />
            Chụp lại báo cáo
          </button>
        ) : undefined
      }
    >
      {grader && round.on && (round.last || rv) && (
        <div className="review-strip">
          {round.last ? (
            <>
              <span className={`dot ${round.last.result === 'pass' ? 'green' : 'red'}`} />
              <span className="grow ellipsis">
                {round.last.result === 'pass' ? 'Đã Đạt' : 'Không đạt'}: {round.last.label}
              </span>
              <button onClick={() => round.go(round.last!.id)}>Xem lại</button>
            </>
          ) : (
            <>
              <span className="grow">{queue.length ? `Còn ${queue.length} báo cáo chờ chấm` : 'Không còn báo cáo chờ chấm'}</span>
              {queue.length > 0 && <button onClick={() => round.go(queue[0].id)}>Chấm tiếp</button>}
            </>
          )}
        </div>
      )}
      <div style={{ padding: '4px 20px 0' }}>
        <div className="t-title2">{r.areaName}</div>
        <div className="row gap8 mt8 wrap">
          <Pill color={late ? 'orange' : 'green'} icon="clock">
            {late ? 'Nộp trễ' : 'Đúng giờ'} · {vnTime(r.submittedAt)}
          </Pill>
          {rv ? (
            <Pill color={rv.result === 'pass' ? 'green' : 'red'}>{rv.result === 'pass' ? 'Đạt' : 'Không đạt'}</Pill>
          ) : r.attempt > 1 ? (
            <Pill color="blue" icon="retake">Đã chụp lại · Lần {r.attempt}</Pill>
          ) : (
            <Pill color="purple">Chờ chấm</Pill>
          )}
          {rv && r.attempt > 1 && <Pill color="gray">Lần {r.attempt}</Pill>}
          {grader && !rv && queue.length > 0 && <Pill color="gray">Còn {queue.length} bài nữa</Pill>}
        </div>
      </div>

      {/* Người chụp + ngày, giờ gửi, vị trí: gọn trong một thẻ ở đầu */}
      <Section>
        <Group>
          <Cell
            leading={<Avatar name={r.userName} src={user?.photoURL} size={36} />}
            title={r.userName}
            sub={
              <>
                <div>{user ? (user.role === 'pg' ? `PG ${user.brand}` : [ROLE_LABEL[user.role], user.userCode].filter(Boolean).join(' · ')) : 'Người chụp'}</div>
                <div className="row gap8 wrap" style={{ fontSize: 13, marginTop: 4 }}>
                  <span className="row gap4"><Icon name="calendar" size={13} /> {dmy(r.date)}</span>
                  <span className="row gap4"><Icon name="clock" size={13} /> {vnTime(r.submittedAt)}</span>
                  <span className={`row gap4${geoOk ? ' c-green' : ''}`}><Icon name="location" size={13} /> {r.geo ? (r.geo.distance != null ? formatDistance(r.geo.distance) : 'Có vị trí') : 'Không có vị trí'}</span>
                </div>
                {team.length > 1 && <div style={{ marginTop: 4 }}>Nhóm: {team.map((u) => d.nameOf(u)).join(', ')}</div>}
              </>
            }
          />
        </Group>
      </Section>

      {!rv && r.attempt > 1 && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-blue">
              <Icon name="retake" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">
              <b>{r.userName}</b> đã chụp lại (lần {r.attempt}) lúc {vnTime(r.submittedAt)}, đang chờ chấm lại.
              {r.previousReview && (
                <div className="c2 mt4">
                  Lỗi lần trước ({r.previousReview.byName}): {r.previousReview.note?.trim() || (r.previousReview.failed?.length ? `${r.previousReview.failed.length} tiêu chí chưa đạt` : 'Yêu cầu chụp lại')}
                </div>
              )}
            </div>
          </div>
        </Section>
      )}

      {canReview && mine && !rv && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-purple">
              <Icon name="person" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">Báo cáo của bạn. Không tự chấm được, quản lý hoặc người có quyền chấm khác sẽ chấm.</div>
          </div>
        </Section>
      )}

      {grader && rv?.result === 'fail' && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-red">
              <Icon name="retake" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">
              Đã chấm Không đạt. Chờ <b>{r.userName}</b> chụp lại, khi có ảnh mới nút <b>Đạt</b> mới hiện để chấm lại.
            </div>
          </div>
        </Section>
      )}

      {r.suspect && (
        <Section>
          <div className="notice">
            <span className="notice-icon bg-orange">
              <Icon name="warning" size={18} stroke={2.2} />
            </span>
            <div className="t-sub">{r.suspect}</div>
          </div>
        </Section>
      )}

      <Section
        title={mediaLabel(r.photos)}
        small
        footer={grader && !r.photosPurged && r.photos.some((p) => !isVideo(p)) ? `Chạm ảnh rồi bấm Khoanh lỗi để vẽ ô vuông, tròn, mũi tên và ghi chú lỗi.${marksCount ? ` Đã khoanh ${marksCount} ảnh.` : ''}` : marksCount ? `Ảnh có nhãn đỏ: người chấm đã khoanh chỗ lỗi.` : undefined}
      >
        {r.photosPurged ? (
          <div className="card t-sub c2">Ảnh đã được tự động xoá theo chính sách lưu trữ.</div>
        ) : (
          <div className="photo-grid" style={{ gridTemplateColumns: r.photos.length === 1 ? '1fr' : 'repeat(2, 1fr)' }}>
            {shown.map((p, i) => (
              <button key={i} className="ph" onClick={() => setViewer({ photos: shown, index: i, title: r.areaName, live: true })} aria-label={isVideo(p) ? `Xem video ${i + 1}` : `Xem ảnh ${i + 1}`}>
                <Img src={p.thumbUrl || p.url} />
                <MediaBadge item={p} />
                {p.marked && (
                  <span className="mark-tag">
                    <Icon name="pencil" size={11} stroke={2.6} /> Lỗi
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {area?.refPhotoUrl && (
          <button className="btn tinted sm mt12" onClick={() => setViewer({ photos: [{ url: area.refPhotoUrl!, thumbUrl: area.refPhotoUrl!, capturedAt: 0, label: 'Ảnh chuẩn' }, ...r.photos], index: 0, title: 'So với ảnh chuẩn' })}>
            <Icon name="photo" size={17} />
            So với ảnh chuẩn
          </button>
        )}
      </Section>

      {criteria.length > 0 && (
        <Section title={`Tự kiểm tra ${r.checks.filter(Boolean).length}/${criteria.length}`} small footer={rv?.result === 'fail' ? 'Viền đỏ: tiêu chí quản lý chấm không đạt.' : undefined}>
          <Group>
            {criteria.map((c, i) => {
              const bad = rv?.failed.includes(i);
              return (
                <Cell
                  key={i}
                  leading={<Check on={!!r.checks[i] && !bad} color={bad ? 'red' : 'green'} ring={bad ? 'red' : undefined} size={22} />}
                  sepInset={50}
                  title={
                    <span className={`t-sub${bad ? ' c-red' : ''}`}>
                      <span className="c2 tnum">{i + 1}. </span>
                      {c}
                    </span>
                  }
                  style={{ alignItems: 'flex-start' }}
                />
              );
            })}
          </Group>
        </Section>
      )}

      {r.note && (
        <Section title="Ghi chú của nhân viên" small>
          <div className="card t-body">
            <MentionText text={r.note} />
          </div>
        </Section>
      )}

      {rv && (
        <Section title="Kết quả chấm" small>
          <div className="card">
            <div className="row gap8">
              <Pill color={rv.result === 'pass' ? 'green' : 'red'}>{rv.result === 'pass' ? 'Đạt' : 'Không đạt'}</Pill>
              <span className="t-foot c2">
                {rv.byName} · {stamp(rv.at)}
              </span>
            </div>
            {rv.note && <div className="t-body mt8">{rv.note}</div>}
          </div>
        </Section>
      )}

      {r.previousPhotos && r.previousPhotos.length > 0 && (
        <Section title="Ảnh lần trước" small>
          <div className="row gap6">
            {markedPhotos(r.previousPhotos, r.previousMarks).map((p, i, all) => (
              <button key={i} className="thumb" style={{ width: 72, height: 72 }} onClick={() => setViewer({ photos: all, index: i, title: 'Ảnh lần trước' })}>
                <Img src={p.thumbUrl} />
                {p.marked && <span className="mark-tag" style={{ top: 3, left: 3, padding: '1px 5px', fontSize: 10 }}>Lỗi</span>}
              </button>
            ))}
          </div>
        </Section>
      )}

      {viewer && (
        <PhotoViewer
          photos={viewer.live ? shown : viewer.photos}
          index={viewer.index}
          title={viewer.title}
          onClose={() => setViewer(null)}
          onMark={viewer.live && grader && !r.photosPurged ? (i) => setMarkAt(i) : undefined}
        />
      )}
      {markAt !== null && r.photos[markAt] && <MarkEditor key={markAt} report={r} index={markAt} onClose={() => setMarkAt(null)} />}
      {element}
    </Page>
  );
}

function FailSheet({
  criteria,
  checks,
  initial,
  close,
  onSubmit,
}: {
  criteria: string[];
  checks: boolean[];
  /** Sửa lần chấm Không đạt trước, hoặc gợi ý nhận xét từ ghi chú trên ảnh lỗi */
  initial?: { failed?: number[]; note?: string };
  close: () => void;
  onSubmit: (failed: number[], note: string) => Promise<void>;
}) {
  const [failed, setFailed] = useState<number[]>(() => initial?.failed || criteria.map((_, i) => i).filter((i) => !checks[i]));
  const [note, setNote] = useState(initial?.note || '');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <SheetHead
        title="Không đạt"
        onCancel={close}
        doneLabel="Gửi"
        busy={busy}
        doneDisabled={!failed.length && !note.trim()}
        onDone={async () => {
          setBusy(true);
          await onSubmit(failed, note);
          close();
        }}
      />
      <div className="sheet-body">
        <Section title="Nhận xét" small footer="Nhân viên sẽ nhận thông báo và chụp lại báo cáo.">
          <Group>
            <MentionInput multiline rows={3} className="textarea" placeholder="Ví dụ: Còn bụi mặt kệ, thiếu bảng giá tivi 55 inch" value={note} onChange={setNote} autoFocus below />
          </Group>
        </Section>
        {criteria.length > 0 && (
          <Section title="Tiêu chí không đạt" small>
            <Group>
              {criteria.map((c, i) => (
                <button key={i} className="cell" style={{ alignItems: 'flex-start', ['--sep-inset' as string]: '54px' }} onClick={() => setFailed((f) => (f.includes(i) ? f.filter((x) => x !== i) : [...f, i]))}>
                  <Check on={failed.includes(i)} color="red" />
                  <div className="cell-body t-sub">
                    <span className="c2 tnum">{i + 1}. </span>
                    {c}
                  </div>
                </button>
              ))}
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}
