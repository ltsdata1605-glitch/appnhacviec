// Hộp triển khai (docs/BOT-LINE.md): quản lý chuyển tiếp tin triển khai cho bot LINE (hoặc nhóm bật "Tự thu"),
// AI (Claude Haiku 5.5) tách thành từng NHÁP. Quản lý xem, sửa, chọn người nhận rồi duyệt:
//   - Duyệt thành Thông báo: mở trình soạn bài Thư viện điền sẵn (mặc định cần xác nhận đã đọc)
//   - Duyệt thành Việc: mở trình giao việc điền sẵn (checklist, hạn, ảnh)
// Chống sai số liệu: số / ngày / mã không có trong tin gốc được tô vàng, hỏi lại trước khi duyệt.
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useDoc, useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useNav } from '../../ui/Nav';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, Segmented, SkeletonList, Spinner, SwipeRow } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { PhotoViewer } from '../../ui/PhotoViewer';
import { ToggleCell } from '../shared';
import { PostEditor } from '../library/PostEditor';
import { PostDetailScreen } from '../library/PostDetail';
import { TaskEditor, type EditorPreset } from '../tasks/TaskEditor';
import { TaskDetailScreen } from '../tasks/TaskDetail';
import { POST_CATEGORIES } from '../../lib/constants';
import { now as clock, vnDate, vnTime } from '../../lib/time';
import { errText, lineShareUrl, modelLabel, rereadDraft, setDraftStatus, setLineAi, shareDraft, type LineBotDoc, type LineDraft } from '../../lib/lineBot';
import type { Attachment, Post } from '../../lib/types';

const DAY = 86400000;
const openUrl = (url: string) => window.open(url, '_blank', 'noopener');
/** Màu nhãn (pill) có sẵn trong giao diện */
const pc = (c: string) => (['blue', 'gray', 'green', 'orange', 'purple', 'red'].includes(c) ? c : 'purple');
const catOf = (c: string) => POST_CATEGORIES.find((x) => x.key === c) || POST_CATEGORIES[0];
const AUDIENCE_LABEL: Record<LineDraft['audience'], string> = { all: 'Toàn siêu thị', staff: 'Nhân viên', pg: 'PG', manager: 'Quản lý' };

function whenText(ms: number): string {
  const t = clock();
  if (vnDate(ms) === vnDate(t)) return vnTime(ms);
  if (vnDate(ms) === vnDate(t - DAY)) return `${vnTime(ms)} hôm qua`;
  if (vnDate(ms) === vnDate(t + DAY)) return `${vnTime(ms)} mai`;
  const d = vnDate(ms);
  return `${vnTime(ms)} · ${d.slice(8)}/${d.slice(5, 7)}`;
}
function dayTitle(day: string): string {
  const t = clock();
  if (day === vnDate(t)) return 'Hôm nay';
  if (day === vnDate(t - DAY)) return 'Hôm qua';
  return `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
}
async function copy(text: string, ui: ReturnType<typeof useUI>) {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast({ text: 'Đã sao chép', icon: 'copy', color: 'green' });
  } catch {
    await ui.alert({ title: 'Sao chép thủ công', message: text });
  }
}

/** Nội dung bài thông báo từ nháp: tóm tắt, việc cần làm, hạn */
export function draftBody(d: LineDraft): string {
  const parts = [d.summary.trim()];
  if (d.actions.length) parts.push(['**Việc cần làm:**', ...d.actions.map((a) => `- ${a}`)].join('\n'));
  if (d.dueAt) parts.push(`**Hạn:** ${whenText(d.dueAt)}`);
  return parts.filter(Boolean).join('\n\n');
}
function attachmentsOf(d: LineDraft): Attachment[] {
  return d.sources
    .filter((s) => s.kind !== 'text' && s.url)
    .map((s, i) => ({
      name: s.fileName || `Ảnh triển khai ${i + 1}.${(s.mime || '').includes('png') ? 'png' : 'jpg'}`,
      url: s.url!,
      type: s.mime || (s.kind === 'image' ? 'image/jpeg' : 'application/octet-stream'),
      path: s.path || undefined,
    }));
}
function postPreset(d: LineDraft): Partial<Post> {
  const audience: Post['audience'] =
    d.audience === 'pg' && d.brand ? { type: 'brand', value: d.brand } : d.audience === 'all' ? { type: 'all' } : { type: 'role', value: d.audience };
  return { category: d.category, title: d.title, body: draftBody(d), audience, requireAck: true, pinned: false, attachments: attachmentsOf(d) };
}
function taskPreset(d: LineDraft): EditorPreset {
  const role = d.audience === 'all' ? null : d.audience;
  return {
    title: d.title,
    note: d.summary,
    scope: d.audience === 'pg' && d.brand ? 'brand' : role ? 'role' : 'store',
    role: role && !(d.audience === 'pg' && d.brand) ? role : null,
    roles: role && !(d.audience === 'pg' && d.brand) ? [role] : null,
    brand: d.brand,
    priority: 'normal',
    checklist: d.actions,
    dueAt: d.dueAt || undefined,
    noDue: !d.dueAt,
    remindBefore: 30,
    brief: d.sources.filter((s) => s.kind === 'image' && s.url).map((s) => ({ url: s.url!, thumbUrl: s.url!, capturedAt: s.at })),
  };
}

/** Tô vàng các số / mã cần kiểm tra trong chữ AI viết */
function Marked({ text, flags }: { text: string; flags: LineDraft['flags'] }) {
  if (!flags.length || !text) return <>{text}</>;
  const esc = flags.map((f) => f.value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${esc.join('|')})`, 'g');
  const out: ReactNode[] = [];
  text.split(re).forEach((part, i) => {
    const f = flags.find((x) => x.value === part);
    out.push(
      f ? (
        <mark key={i} title={f.level === 'missing' ? 'Không thấy trong tin gốc' : 'Chỉ thấy trong ảnh'} style={{ background: f.level === 'missing' ? 'rgba(255,149,0,.35)' : 'rgba(255,204,0,.3)', color: 'inherit', borderRadius: 4, padding: '0 2px' }}>
          {part}
        </mark>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );
  });
  return <>{out}</>;
}

function DraftRow({ d, onClick }: { d: LineDraft; onClick: () => void }) {
  const cat = catOf(d.category);
  const missing = d.flags.filter((f) => f.level === 'missing').length;
  return (
    <Cell
      icon={cat.icon as IconName}
      iconColor={d.status === 'discarded' ? 'gray' : cat.color}
      title={d.title}
      sub={[d.src === 'group' ? d.chatName : 'Chuyển tiếp', whenText(d.createdAt), `${d.sources.length} tin gốc`, d.status === 'approved' && d.approved ? `duyệt bởi ${d.approved.byName}` : null].filter(Boolean).join(' · ')}
      trailing={
        <span style={{ display: 'flex', gap: 4, flexDirection: 'column', alignItems: 'flex-end' }}>
          {d.status === 'approved' ? (
            <Pill sm color="green" icon="check">{d.approved?.type === 'task' ? 'Việc' : 'Thông báo'}</Pill>
          ) : d.aiError ? (
            <Pill sm color="red" icon="warning">Chưa qua AI</Pill>
          ) : missing ? (
            <Pill sm color="orange" icon="warning">{missing} cần kiểm</Pill>
          ) : (
            <Pill sm color={d.kind === 'task' ? 'purple' : 'blue'}>{d.kind === 'task' ? 'Việc' : 'Thông báo'}</Pill>
          )}
          {d.duplicateOf && d.status === 'draft' && <Pill sm color="gray">Có thể trùng</Pill>}
        </span>
      }
      chevron
      onClick={onClick}
    />
  );
}

// ═════════════════════════ Danh sách ═════════════════════════
export function InboxScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const code = s.storeCode;
  const bot = useDoc<LineBotDoc>('lineBots', code);
  const hour = Math.floor(clock() / 3600000);
  const since = useMemo(() => hour * 3600000 - 14 * DAY, [hour]);
  const drafts = useWatch<LineDraft>('lineDrafts', code ? [['storeCode', '==', code], ['createdAt', '>=', since]] : null);
  const [tab, setTab] = useState<'draft' | 'approved' | 'discarded'>('draft');

  const today = vnDate(clock());
  const stats = useMemo(() => {
    const list = drafts.data.filter((d) => d.day === today && d.status !== 'discarded');
    return { total: list.length, approved: list.filter((d) => d.status === 'approved').length, waiting: list.filter((d) => d.status === 'draft').length, tasks: list.filter((d) => (d.approved?.type || d.kind) === 'task').length };
  }, [drafts.data, today]);
  const count = (st: LineDraft['status']) => drafts.data.filter((d) => d.status === st).length;
  const groups = useMemo(() => {
    const list = drafts.data.filter((d) => d.status === tab).sort((a, b) => b.createdAt - a.createdAt);
    const map = new Map<string, LineDraft[]>();
    for (const d of list) map.set(d.day, [...(map.get(d.day) || []), d]);
    return [...map.entries()];
  }, [drafts.data, tab]);

  const discard = async (d: LineDraft) => {
    if (!code) return;
    try {
      await setDraftStatus(code, d.id, 'discard');
      ui.toast({ text: 'Đã bỏ nháp', icon: 'trash', color: 'gray' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const b = bot.data;
  const aiOn = !!b?.ai?.keyHint && b.ai.enabled !== false;

  return (
    <Page title="Hộp triển khai">
      <Section footer={`Chuyển tiếp tin triển khai (chữ, ảnh, PDF) cho bot ${b?.botName || 'LINE'} trong chat riêng. Khoảng 2 phút sau tin cuối (hoặc gõ /xong), AI đọc và tạo nháp ở đây.`}>
        <div className="card" style={{ padding: 16 }}>
          <div className="t-sub c2" style={{ marginBottom: 6 }}>Hôm nay</div>
          <div style={{ display: 'flex', gap: 8, textAlign: 'center' }}>
            {[
              { n: stats.total, label: 'triển khai' },
              { n: stats.waiting, label: 'chờ duyệt', color: stats.waiting ? 'var(--orange)' : undefined },
              { n: stats.approved, label: 'đã duyệt', color: 'var(--green)' },
              { n: stats.tasks, label: 'là việc' },
            ].map((x) => (
              <div key={x.label} style={{ flex: 1 }}>
                <div style={{ fontSize: 26, fontWeight: 800, color: x.color }}>{x.n}</div>
                <div className="t-foot c2">{x.label}</div>
              </div>
            ))}
          </div>
          {!aiOn && (
            <button className="btn tinted" style={{ width: '100%', marginTop: 12 }} onClick={() => b && ui.sheet((close) => <AiSheet close={close} bot={b} />)}>
              <Icon name="sparkles" size={18} /> Cài khoá AI để tự tóm tắt
            </button>
          )}
        </div>
      </Section>

      <Section>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'draft', label: 'Chờ duyệt', count: count('draft'), dot: count('draft') ? 'orange' : false },
            { value: 'approved', label: 'Đã duyệt', count: count('approved') },
            { value: 'discarded', label: 'Đã bỏ', count: count('discarded') },
          ]}
        />
      </Section>

      {drafts.loading ? (
        <SkeletonList rows={3} />
      ) : groups.length ? (
        groups.map(([day, list]) => (
          <Section key={day} title={dayTitle(day)} footer={tab === 'draft' ? 'Vuốt sang trái để bỏ nháp.' : undefined}>
            <Group cards>
              {list.map((d) =>
                tab === 'draft' ? (
                  <SwipeRow key={d.id} actions={[{ label: 'Bỏ', icon: 'trash', color: 'red', onClick: () => discard(d) }]}>
                    <DraftRow d={d} onClick={() => nav.push(<DraftScreen id={d.id} />)} />
                  </SwipeRow>
                ) : (
                  <DraftRow key={d.id} d={d} onClick={() => nav.push(<DraftScreen id={d.id} />)} />
                ),
              )}
            </Group>
          </Section>
        ))
      ) : (
        <Empty
          icon={tab === 'draft' ? 'sparkles' : 'list'}
          title={tab === 'draft' ? 'Không có nháp chờ duyệt' : tab === 'approved' ? 'Chưa duyệt mục nào' : 'Không có nháp đã bỏ'}
          text={tab === 'draft' ? 'Trong LINE: giữ tin triển khai › Chuyển tiếp › chọn nhiều tin › gửi cho bot. Nhóm bật “Tự thu” thì bot tự lấy tin.' : undefined}
        />
      )}
    </Page>
  );
}

// ═════════════════════════ Chi tiết nháp ═════════════════════════
export function DraftScreen({ id }: { id: string }) {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const doc = useDoc<LineDraft>('lineDrafts', id);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const d = doc.data;
  const code = s.storeCode;

  if (doc.loading) {
    return (
      <Page title="Nháp" large={false}>
        <SkeletonList rows={4} />
      </Page>
    );
  }
  if (!d || !code) {
    return (
      <Page title="Nháp" large={false}>
        <Empty icon="info" title="Không tìm thấy nháp" text="Nháp đã bị xoá hoặc bạn không có quyền xem." />
      </Page>
    );
  }

  const cat = catOf(d.category);
  const missing = d.flags.filter((f) => f.level === 'missing');
  const fromImage = d.flags.filter((f) => f.level === 'image');
  const images = d.sources.filter((x) => x.kind === 'image' && x.url);
  const files = d.sources.filter((x) => x.kind === 'file' && x.url);
  const texts = d.sources.filter((x) => x.kind === 'text' && x.text);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(null);
    }
  };

  /** Còn số cần kiểm tra: hỏi lại trước khi mở trình soạn */
  const checked = async () => {
    if (!d.flags.length) return true;
    const list = d.flags.map((f) => `• ${f.value} — ${f.level === 'missing' ? 'không thấy trong tin gốc' : 'chỉ thấy trong ảnh'}`).join('\n');
    return ui.confirm('Đã đối chiếu số liệu?', `${list}\n\nKiểm tra lại với tin gốc (phần tô vàng) rồi sửa trong bước tiếp theo nếu sai.`, 'Đã kiểm, tiếp tục');
  };

  const afterApproved = async (type: 'post' | 'task', refId: string) => {
    await setDraftStatus(code, d.id, 'approve', { type, id: refId });
    if (await ui.confirm('Gửi thẻ vào nhóm LINE?', 'Mở LINE với lệnh /gui, chọn một hoặc nhiều nhóm của kho. Bot trả thẻ có nút “Xác nhận đã đọc” trong từng nhóm (miễn phí).', 'Gửi vào LINE')) await share();
  };

  const asPost = async () => {
    if (!(await checked())) return;
    ui.sheet((close) => <PostEditor close={close} preset={postPreset(d)} onSaved={(pid) => void run('approve', () => afterApproved('post', pid))} />);
  };
  const asTask = async () => {
    if (!(await checked())) return;
    ui.sheet((close) => <TaskEditor close={close} preset={taskPreset(d)} onSaved={(ids) => void run('approve', () => afterApproved('task', ids[0]))} />);
  };
  const reread = () =>
    run('reread', async () => {
      const r = await rereadDraft(code, d.id);
      ui.toast({ text: r.flags ? `Đã đọc kỹ lại · còn ${r.flags} số cần kiểm` : 'Đã đọc kỹ lại · số liệu khớp tin gốc', icon: 'sparkles', color: r.flags ? 'orange' : 'green' });
    });
  const share = () =>
    run('share', async () => {
      const r = d.shareCode ? { code: d.shareCode } : await shareDraft(code, d.id);
      openUrl(lineShareUrl(`/gui ${r.code}`));
    });
  const discard = () =>
    run('discard', async () => {
      if (!(await ui.confirm('Bỏ nháp này?', 'Có thể khôi phục ở mục “Đã bỏ”.', 'Bỏ nháp', true))) return;
      await setDraftStatus(code, d.id, 'discard');
      nav.pop();
    });

  return (
    <Page title={d.title} large={false}>
      <Section>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            <Pill sm color={pc(cat.color)} icon={cat.icon as IconName}>{cat.label}</Pill>
            <Pill sm color={d.kind === 'task' ? 'purple' : 'blue'}>{d.kind === 'task' ? 'AI gợi ý: Việc' : 'AI gợi ý: Thông báo'}</Pill>
            <Pill sm color="gray">{AUDIENCE_LABEL[d.audience]}{d.brand ? ` · ${d.brand}` : ''}</Pill>
            <Pill sm color={d.reread ? 'purple' : 'gray'} icon="sparkles">{modelLabel(d.model)}</Pill>
          </div>
          <div style={{ fontWeight: 700, fontSize: 19, lineHeight: 1.3 }}>
            <Marked text={d.title} flags={d.flags} />
          </div>
          {d.summary && (
            <div style={{ marginTop: 10, whiteSpace: 'pre-wrap', fontSize: 15, userSelect: 'text' }}>
              <Marked text={d.summary} flags={d.flags} />
            </div>
          )}
          {d.actions.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Việc cần làm</div>
              {d.actions.map((a, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, fontSize: 15, marginTop: 4 }}>
                  <Icon name="check" size={16} stroke={2.4} className="c-green" />
                  <span>
                    <Marked text={a} flags={d.flags} />
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="t-sub c2" style={{ marginTop: 12 }}>
            {d.dueAt ? `Hạn ${whenText(d.dueAt)} · ` : ''}
            {d.src === 'group' ? `Tự thu từ nhóm “${d.chatName}”` : d.chatName} · {whenText(d.createdAt)}
          </div>
        </div>
      </Section>

      {d.aiError && (
        <Section>
          <Group>
            <Cell icon="warning" iconColor="red" title="AI chưa đọc được" sub={<span style={{ whiteSpace: 'normal' }}>{d.aiError}. Nội dung dưới đây là tin gốc, hãy soạn lại khi duyệt.</span>} />
          </Group>
        </Section>
      )}
      {(missing.length > 0 || fromImage.length > 0) && (
        <Section footer="AI không được tự viết số. Số tô cam không có trong tin gốc; số tô vàng chỉ đọc được từ ảnh. Hãy đối chiếu trước khi duyệt.">
          <Group>
            {missing.length > 0 && <Cell icon="warning" iconColor="orange" title={`${missing.length} số / mã không thấy trong tin gốc`} sub={missing.map((f) => f.value).join(', ')} />}
            {fromImage.length > 0 && <Cell icon="photo" iconColor="yellow" title={`${fromImage.length} số chỉ có trong ảnh`} sub={fromImage.map((f) => f.value).join(', ')} />}
          </Group>
        </Section>
      )}
      {d.duplicateOf && d.status === 'draft' && (
        <Section>
          <Group>
            <Cell icon="copy" iconColor="gray" title="Có thể trùng triển khai trước" sub={d.duplicateOf.title} chevron onClick={() => nav.push(<DraftScreen id={d.duplicateOf!.id} />)} />
          </Group>
        </Section>
      )}

      {d.status === 'draft' && (
        <Section title="Duyệt" footer="Bấm duyệt sẽ mở trình soạn điền sẵn: sửa nội dung, chọn người nhận, rồi Đăng / Giao. Chỉ khi đăng xong nháp mới được tính là đã duyệt.">
          <Group>
            <Cell icon="megaphone" iconColor="red" title="Duyệt thành Thông báo" sub="Thư viện · yêu cầu xác nhận đã đọc" chevron onClick={asPost} trailing={busy === 'approve' ? <Spinner /> : undefined} />
            <Cell icon="checklist" iconColor="indigo" title="Duyệt thành Việc" sub="Giao việc có checklist, hạn chót, ảnh mô tả" chevron onClick={asTask} />
            <Cell
              icon="sparkles"
              iconColor="purple"
              title="Đọc kỹ lại"
              sub="Claude Sonnet 5.5 đọc lại từng ảnh, từng con số (khoảng 20–60 giây)"
              onClick={() => busy || reread()}
              trailing={busy === 'reread' ? <Spinner /> : undefined}
            />
            <Cell icon="trash" iconColor="red" title="Bỏ nháp" destructive onClick={discard} />
          </Group>
        </Section>
      )}
      {d.status === 'approved' && d.approved && (
        <Section title="Đã duyệt" footer={`${d.approved.byName} · ${whenText(d.approved.at)}`}>
          <Group>
            <Cell
              icon={d.approved.type === 'task' ? 'checklist' : 'books'}
              iconColor="green"
              title={d.approved.type === 'task' ? 'Mở việc đã giao' : 'Mở bài trong Thư viện'}
              chevron
              onClick={() => nav.push(d.approved!.type === 'task' ? <TaskDetailScreen id={d.approved!.id} /> : <PostDetailScreen id={d.approved!.id} />)}
            />
            <Cell
              icon="send"
              iconColor="green"
              title="Gửi thẻ vào nhóm LINE"
              sub={d.shareCode ? `Lệnh /gui ${d.shareCode} · chọn được nhiều nhóm` : 'Thẻ “Xác nhận đã đọc”, chọn được nhiều nhóm'}
              chevron
              onClick={() => busy || share()}
              trailing={busy === 'share' ? <Spinner /> : undefined}
            />
            {d.shareCode && <Cell icon="copy" iconColor="blue" title="Sao chép lệnh gửi" sub={`/gui ${d.shareCode}`} onClick={() => copy(`/gui ${d.shareCode}`, ui)} />}
          </Group>
        </Section>
      )}
      {d.status === 'discarded' && (
        <Section footer={d.discardedByName ? `Bỏ bởi ${d.discardedByName}` : undefined}>
          <Group>
            <Cell icon="undo" iconColor="blue" title="Khôi phục nháp" onClick={() => run('restore', () => setDraftStatus(code, d.id, 'restore').then(() => undefined))} />
          </Group>
        </Section>
      )}

      <Section title={`Tin gốc (${d.sources.length})`} footer="Đối chiếu nội dung AI viết với tin gốc trước khi duyệt.">
        {texts.length > 0 && (
          <Group>
            {texts.map((x) => (
              <Cell
                key={x.n}
                title={<span style={{ whiteSpace: 'pre-wrap', fontWeight: 400, userSelect: 'text' }}>{x.text}</span>}
                sub={`#${x.n} · ${x.byName} · ${whenText(x.at)}`}
                onClick={() => copy(x.text || '', ui)}
              />
            ))}
          </Group>
        )}
        {images.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, padding: '10px calc(16px + var(--safe-left)) 0' }}>
            {images.map((x, i) => (
              <button key={x.n} onClick={() => setViewer(i)} aria-label={`Xem ảnh #${x.n}`} style={{ padding: 0, border: 0, background: 'var(--fill)', borderRadius: 10, overflow: 'hidden', aspectRatio: '1' }}>
                <img src={x.url!} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              </button>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <Group>
            {files.map((x) => (
              <Cell key={x.n} icon="doc" iconColor={(x.mime || '').includes('pdf') ? 'red' : 'blue'} title={x.fileName || 'Tệp'} sub={`#${x.n} · ${x.byName}`} chevron onClick={() => openUrl(x.url!)} />
            ))}
          </Group>
        )}
      </Section>
      {d.imageText && (
        <Section title="Chữ AI đọc từ ảnh / tệp" small footer="Dùng để kiểm tra AI có đọc đúng ảnh không.">
          <Group>
            <Cell title={<span style={{ whiteSpace: 'pre-wrap', fontWeight: 400, fontSize: 14, userSelect: 'text' }}>{d.imageText}</span>} />
          </Group>
        </Section>
      )}
      {viewer !== null && <PhotoViewer photos={images.map((x) => ({ url: x.url!, thumbUrl: x.url!, capturedAt: x.at }))} index={viewer} title={d.title} onClose={() => setViewer(null)} />}
    </Page>
  );
}

// ═════════════════════════ Cài đặt AI ═════════════════════════
export function AiSheet({ close, bot }: { close: () => void; bot: LineBotDoc }) {
  const s = useSession();
  const ui = useUI();
  const [key, setKey] = useState('');
  const [enabled, setEnabled] = useState(bot.ai?.enabled !== false);
  const [busy, setBusy] = useState(false);
  const has = !!bot.ai?.keyHint;
  const month = vnDate(clock()).slice(0, 7);
  const usage = bot.aiUsage?.month === month ? bot.aiUsage : null;

  const save = async () => {
    if (!s.storeCode) return;
    setBusy(true);
    try {
      if (key.trim()) await setLineAi(s.storeCode, { apiKey: key.trim() });
      else if (has && enabled !== (bot.ai?.enabled !== false)) await setLineAi(s.storeCode, { enabled });
      ui.toast({ text: key.trim() ? 'Đã lưu khoá AI' : 'Đã lưu', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!s.storeCode || !(await ui.confirm('Xoá khoá AI?', 'Tin chuyển tiếp vẫn được lưu thành nháp nhưng không được tóm tắt.', 'Xoá', true))) return;
    try {
      await setLineAi(s.storeCode, { clear: true });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  return (
    <>
      <SheetHead title="Cài đặt AI" onCancel={close} onDone={save} busy={busy} doneDisabled={!!key.trim() && !/^sk-ant-/.test(key.trim())} />
      <div className="sheet-body">
        <Section
          title="Khoá Claude"
          footer="Khoá được kiểm tra rồi lưu ở máy chủ, app không hiển thị lại. Mọi quản lý của kho dùng chung. Nội dung triển khai được gửi tới Anthropic để đọc; Anthropic không dùng dữ liệu gửi qua API để huấn luyện."
        >
          <Group>
            {has && <Cell icon="key" iconColor="green" title="Đã cài khoá" detail={bot.ai?.keyHint || ''} sub={bot.ai?.updatedByName ? `bởi ${bot.ai.updatedByName}` : undefined} />}
            <div style={{ padding: 12 }}>
              <input style={{ fontFamily: 'ui-monospace, monospace' }} placeholder={has ? 'Dán khoá mới để thay' : 'sk-ant-…'} value={key} onChange={(e) => setKey(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </div>
            {has && <ToggleCell title="Dùng AI tóm tắt" sub="Tắt: tin vẫn vào Hộp triển khai nhưng giữ nguyên tin gốc" checked={enabled} onChange={setEnabled} />}
          </Group>
        </Section>
        <Section title="Chi phí tháng này" footer="Mỗi lượt đọc dùng Claude Haiku 5.5 (khoảng vài chục đồng). “Đọc kỹ lại” dùng Claude Sonnet 5.5, đắt hơn khoảng 20 lần, chỉ chạy khi bấm.">
          <Group>
            <Cell icon="banknote" iconColor="green" title="Ước tính" detail={usage ? `${(usage.vnd || 0).toLocaleString('vi-VN')} đ` : '0 đ'} sub={usage ? `${usage.runs || 0} lượt đọc` : 'Chưa dùng'} />
          </Group>
        </Section>
        <Section title="Lấy khoá (một lần)">
          <Group>
            {[
              'Vào console.anthropic.com, đăng nhập (email bất kỳ).',
              'Billing: nạp trước khoảng 5 USD (dùng được nhiều tháng).',
              'API keys › Create key, đặt tên “Bot kho”, sao chép khoá (bắt đầu bằng sk-ant-).',
              'Dán vào ô trên rồi bấm Lưu.',
            ].map((t, i) => (
              <Cell key={i} leading={<span className="cell-icon bg-blue" style={{ fontWeight: 700 }}>{i + 1}</span>} title={<span style={{ whiteSpace: 'normal' }}>{t}</span>} />
            ))}
            <Cell icon="arrowUpRight" iconColor="blue" title="Mở console.anthropic.com" chevron onClick={() => openUrl('https://console.anthropic.com/settings/keys')} />
          </Group>
        </Section>
        {has && (
          <Section>
            <Group>
              <Cell icon="trash" iconColor="red" title="Xoá khoá AI" destructive onClick={remove} />
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}
