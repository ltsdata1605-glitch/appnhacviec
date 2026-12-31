// Bình luận có sẵn cho link TikTok, Facebook trong điểm danh: người tạo dán danh sách câu, máy chủ chia ngẫu nhiên mỗi người một câu.
// Nhân viên chép câu của mình rồi dán; người được giao việc xem được ai giữ câu nào.
import { useMemo, useState } from 'react';
import { useDoc, useStoreData, useWatch } from '../../state/session';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Loading, Section } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { askRollcallComments, saveErrorText } from '../../lib/actions';
import { copyNow, copyText } from '../../lib/clipboard';
import { inAudience, parseComments } from '../../lib/rollcall';
import type { Rollcall, RollcallComments, RollcallPool } from '../../lib/types';

/** Câu của tôi ở từng việc. off: tôi không phải điểm danh hoặc điểm danh đã đóng */
export function useMyComments(r: Rollcall | null, uid: string, off: boolean): (itemId: string) => string | undefined {
  const on = !!r?.comments && !off;
  const mine = useDoc<RollcallComments>('rollcallComments', on ? `${r!.id}_${uid}` : null);
  return (id) => (on ? mine.data?.items[id] : undefined);
}

/** Ô dán danh sách bình luận dưới link clip khi soạn điểm danh. need: số người được giao */
export function TipsBox({ value, onChange, need, n }: { value: string; onChange: (v: string) => void; need: number; n: number }) {
  const count = useMemo(() => parseComments(value).length, [value]);
  const short = count > 0 && count < need;
  return (
    <div className="rc-edit-tips">
      <textarea rows={value ? 4 : 2} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Dán các câu bình luận, mỗi dòng một câu (không bắt buộc)" aria-label={`Bình luận cho clip việc ${n}`} />
      {count > 0 && <span className={`t-cap ${short ? 'warn' : 'c2'}`}>{short ? `${count} câu, còn thiếu ${need - count} câu cho ${need} người` : `${count} câu, đủ cho ${need} người`}</span>}
    </div>
  );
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
        <span className="t-cap c2">Bình luận của bạn</span>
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

type Dealt = { r: Rollcall; manage: boolean };
function useDealt(r: Rollcall) {
  const d = useStoreData();
  const { data: all, loading } = useWatch<RollcallComments>('rollcallComments', [['storeCode', '==', r.storeCode], ['rollcallId', '==', r.id]]);
  const { data: pool } = useDoc<RollcallPool>('rollcallPools', r.id);
  const clips = r.items.map((it, i) => ({ it, n: i + 1, lines: pool?.items[it.id]?.length || 0 })).filter((x) => x.lines);
  const byUid = new Map(all.map((x) => [x.uid, x.items]));
  // Người mới vào nhóm sau khi chia xong cũng chưa có câu
  const people = d.active.filter((m) => inAudience(r.audience, m));
  const lacking = people.filter((m) => clips.some(({ it }) => !byUid.get(m.uid)?.[it.id]));
  return { clips, byUid, people, lacking, loading: loading || !pool };
}

/** Dòng tóm tắt cho người được giao việc; chạm để xem ai giữ câu nào */
export function CommentsCell({ r, manage }: Dealt) {
  const ui = useUI();
  const { people, lacking, loading } = useDealt(r);
  if (loading) return null;
  return (
    <div className="group mt12">
      <Cell
        icon="copy"
        iconColor="purple"
        title="Bình luận đã chia"
        sub={lacking.length ? `${lacking.length} người chưa đủ câu` : `${people.length} người đều có câu riêng`}
        chevron
        onClick={() => ui.sheet((c) => <CommentsSheet r={r} manage={manage} close={c} />)}
      />
    </div>
  );
}

function CommentsSheet({ r, manage, close }: Dealt & { close: () => void }) {
  const ui = useUI();
  const { clips, byUid, people, lacking, loading } = useDealt(r);
  const [open, setOpen] = useState<string | null>(null);
  const cur = open ?? clips[0]?.it.id;
  const more = async () => {
    try {
      await askRollcallComments(r);
      ui.toast({ text: 'Đang chia cho người chưa có câu', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa chia được', message: saveErrorText(e) });
    }
  };
  return (
    <>
      <SheetHead title="Bình luận đã chia" onCancel={close} />
      <div className="sheet-body">
        {lacking.length > 0 && (
          <Section footer="Vẫn còn thiếu sau khi chia là đã hết câu: sửa điểm danh, dán thêm câu vào ô của clip.">
            <div className="group">
              <Cell icon="people" iconColor="orange" title={`${lacking.length} người chưa đủ câu`} sub={manage ? 'Chạm để chia, câu đã giao giữ nguyên' : undefined} chevron={manage} onClick={manage ? more : undefined} />
            </div>
          </Section>
        )}
        {loading ? (
          <Loading />
        ) : (
          <Section title="Câu của từng người" small footer="Mỗi nhân viên chỉ thấy câu của mình.">
            <div className="group">
              {clips.map(({ it, n, lines }) => {
                const list = people.filter((m) => byUid.get(m.uid)?.[it.id]);
                return (
                  <div key={it.id}>
                    <Cell title={`${n}. ${it.text}`} sub={`Đã chia ${list.length} trong ${lines} câu`} trailing={<Icon name={cur === it.id ? 'chevronUp' : 'chevronDown'} size={16} className="c3" />} onClick={() => setOpen(cur === it.id ? '' : it.id)} />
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
