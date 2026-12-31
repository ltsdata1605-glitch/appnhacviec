// Gợi ý bình luận cho link TikTok, Facebook trong điểm danh: máy chủ (Claude) viết sẵn cho mỗi người một câu ở từng link.
// Nhân viên chép câu của mình rồi dán; người giao điểm danh xem được mọi câu, viết thêm hoặc viết lại.
import { useState } from 'react';
import { useDoc, useStoreData, useWatch } from '../../state/session';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Loading, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { askRollcallComments, saveErrorText } from '../../lib/actions';
import { copyNow, copyText } from '../../lib/clipboard';
import { clipLinkOf, inAudience } from '../../lib/rollcall';
import type { Rollcall, RollcallCommentJob, RollcallComments } from '../../lib/types';

/** Lượt viết quá chừng này chưa xong là đã hỏng giữa chừng: cho bấm viết lại */
const STUCK_MS = 10 * 60000;
const writing = (r: Rollcall, job: RollcallCommentJob | null) =>
  job ? (job.state === 'queued' || job.state === 'running') && Date.now() - job.at < STUCK_MS : Date.now() - r.updatedAt < STUCK_MS;

export interface MyComments {
  text: (itemId: string) => string | undefined;
  busy: boolean;
}
/** Câu của tôi ở từng việc. off: điểm danh không bật gợi ý hoặc tôi không phải điểm danh */
export function useMyComments(r: Rollcall | null, uid: string, off: boolean): MyComments {
  const on = !!r?.comments && !off;
  const mine = useDoc<RollcallComments>('rollcallComments', on ? `${r!.id}_${uid}` : null);
  const job = useDoc<RollcallCommentJob>('rollcallCommentJobs', on ? r!.id : null);
  return { text: (id) => (on ? mine.data?.items[id] : undefined), busy: on && !job.loading && !mine.loading && writing(r!, job.data) };
}

/** Ô câu bình luận trong một việc: chạm chữ hoặc nút để chép, nút chính chép xong mở luôn clip */
export function CommentTip({ text, link, n }: { text: string; link: string; n: number }) {
  const ui = useUI();
  const [copied, setCopied] = useState(false);
  const done = (ok: boolean) => {
    setCopied(ok);
    ui.toast(ok ? { text: 'Đã chép, dán vào ô bình luận', icon: 'check', color: 'green' } : { text: 'Chưa chép được, hãy giữ vào câu để chép', icon: 'warning', color: 'orange' });
  };
  return (
    <div className="rc-tip">
      <button type="button" className="rc-tip-text" onClick={async () => done(await copyText(text))} aria-label={`Chép bình luận việc ${n}`}>
        <span className="t-cap c2">Bình luận gợi ý cho bạn</span>
        <span>{text}</span>
      </button>
      <a
        className="btn sm tinted rc-tip-go"
        href={link}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => {
          // Chép xong ngay trong lúc chạm rồi trình duyệt mới mở link
          if (copyNow(text)) done(true);
          else void copyText(text).then(done);
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={16} stroke={2.2} />
        {copied ? 'Đã chép · Mở lại clip' : 'Chép và mở clip'}
      </a>
    </div>
  );
}

const listText = (ns: number[]) => (ns.length > 6 ? `${ns.slice(0, 6).join(', ')}…` : ns.join(', '));

/** Dòng tóm tắt cho người giao điểm danh; chạm để xem mọi câu */
export function CommentsCell({ r, manage }: { r: Rollcall; manage: boolean }) {
  const ui = useUI();
  const { data: job, loading } = useDoc<RollcallCommentJob>('rollcallCommentJobs', r.id);
  if (loading) return null;
  const busy = writing(r, job);
  const sub = busy ? 'Claude đang viết, thường xong trong một phút' : !job || job.state === 'queued' || job.state === 'running' ? 'Chưa viết xong, chạm để viết lại' : job.error ? `${job.error}${job.made ? ` · đã có ${job.made} câu` : ''}` : `Đã viết ${job.made || 0} câu${job.missing ? `, còn thiếu ${job.missing}` : ''}`;
  return (
    <div className="group mt12">
      <Cell
        icon="sparkles"
        iconColor="purple"
        title="Gợi ý bình luận"
        sub={sub}
        trailing={busy ? <span className="spinner" /> : undefined}
        chevron
        onClick={() => ui.sheet((c) => <CommentsSheet r={r} manage={manage} close={c} />)}
      />
    </div>
  );
}

function CommentsSheet({ r, manage, close }: { r: Rollcall; manage: boolean; close: () => void }) {
  const d = useStoreData();
  const ui = useUI();
  const { data: job } = useDoc<RollcallCommentJob>('rollcallCommentJobs', r.id);
  const { data: all, loading } = useWatch<RollcallComments>('rollcallComments', [['storeCode', '==', r.storeCode], ['rollcallId', '==', r.id]]);
  const [open, setOpen] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const clips = r.items.map((it, i) => ({ it, n: i + 1 })).filter((x) => clipLinkOf(x.it));
  const byUid = new Map(all.map((x) => [x.uid, x.items]));
  // Người mới vào nhóm sau khi viết xong cũng chưa có câu
  const people = d.active.filter((m) => inAudience(r.audience, m));
  const lacking = people.filter((m) => clips.some(({ it }) => !byUid.get(m.uid)?.[it.id]));
  const busy = writing(r, job) || asked;
  const vague = clips.filter(({ it }) => job?.vague?.includes(it.id)).map((x) => x.n);
  const cur = open ?? clips[0]?.it.id;

  const ask = async (fresh: boolean) => {
    if (fresh && !(await ui.confirm('Viết lại tất cả?', 'Mọi người nhận câu mới ở những việc chưa tích. Việc đã tích giữ nguyên câu cũ.', 'Viết lại'))) return;
    try {
      await askRollcallComments(r, fresh);
      // Máy chủ nhận yêu cầu sau một, hai giây
      setAsked(true);
      setTimeout(() => setAsked(false), 5000);
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được yêu cầu', message: saveErrorText(e) });
    }
  };

  return (
    <>
      <SheetHead title="Gợi ý bình luận" onCancel={close} />
      <div className="sheet-body">
        <Section footer="Câu viết theo giọng nhân viên siêu thị, không đóng vai khách mua hàng. Mỗi người chỉ thấy câu của mình.">
          <div className="group">
            {busy ? (
              <Cell icon="sparkles" iconColor="purple" title="Claude đang viết…" sub="Thường xong trong một phút" trailing={<span className="spinner" />} />
            ) : (
              <>
                {job?.error && <Cell icon="warning" iconColor="red" title="Chưa viết xong" sub={job.error} />}
                {lacking.length > 0 && <Cell icon="people" iconColor="orange" title={`${lacking.length} người chưa đủ câu`} sub={manage ? 'Chạm để viết thêm, câu đã có giữ nguyên' : undefined} chevron={manage} onClick={manage ? () => ask(false) : undefined} />}
                {vague.length > 0 && <Cell icon="info" iconColor="blue" title={`Việc ${listText(vague)} chưa có mô tả clip`} sub="Câu chỉ mời hỏi chung. Sửa điểm danh, ghi clip nói về gì để có câu sát hơn." />}
                {manage && all.length > 0 && <Cell icon="repeat" iconColor="purple" title="Viết lại tất cả" onClick={() => ask(true)} />}
                {!job?.error && !lacking.length && !vague.length && !manage && <Cell icon="check" iconColor="green" title="Mọi người đã có câu" />}
              </>
            )}
          </div>
        </Section>
        {loading ? (
          <Loading />
        ) : (
          <Section title="Câu của từng người" small>
            <div className="group">
              {clips.map(({ it, n }) => {
                const list = people.filter((m) => byUid.get(m.uid)?.[it.id]);
                return (
                  <div key={it.id}>
                    <Cell title={`${n}. ${it.text}`} sub={`${list.length} câu`} trailing={<Icon name={cur === it.id ? 'chevronUp' : 'chevronDown'} size={16} className="c3" />} onClick={() => setOpen(cur === it.id ? '' : it.id)} />
                    {cur === it.id &&
                      list.map((m) => (
                        <div key={m.uid} className="rc-tip-row">
                          <span className="t-foot c2">{m.fullName}</span>
                          <span className="t-sub">{byUid.get(m.uid)![it.id]}</span>
                        </div>
                      ))}
                  </div>
                );
              })}
            </div>
          </Section>
        )}
      </div>
    </>
  );
}
