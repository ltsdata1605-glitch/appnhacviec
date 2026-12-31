// Bot LINE Kho — màn hình trong app (docs/BOT-LINE.md).
// Quản lý / phó quản lý của kho: kết nối bot, tạo yêu cầu có hạn, xem ai đã/chưa phản hồi, cấu hình nhóm, duyệt.
// Người nhận đã liên kết: phản hồi ngay trong app. Mọi người: liên kết tài khoản LINE (Tài khoản › Liên kết LINE; quản lý: tab Thêm › Liên kết LINE).
import { useEffect, useMemo, useState } from 'react';
import { useDoc, useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useNav } from '../../ui/Nav';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Pill, Ring, SearchBar, Section, Segmented, SkeletonList, Spinner, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { ToggleCell } from '../shared';
import { now as clock, vnDate, vnTime } from '../../lib/time';
import { matches } from '../../lib/text';
import {
  DEFAULT_FEATURES,
  DURATION_CHOICES,
  closeLineRequest,
  connectLineBot,
  createLineDraft,
  decideLineApproval,
  deleteLineNote,
  disconnectLineBot,
  errText,
  getLineLinkCode,
  lineBotUrl,
  lineShareUrl,
  memberName,
  progressOf,
  quotaLeft,
  refreshLineBot,
  respondLineRequest,
  resultText,
  statusOf,
  unlinkLine,
  updateLineBotSettings,
  updateLineGroup,
  type LineApproval,
  type LineBotDoc,
  type LineDraft,
  type LineGroup,
  type LineGroupFeatures,
  type LineLink,
  type LineMember,
  type LineNote,
  type LineRequest,
  type ReplyStatus,
} from '../../lib/lineBot';
import { AiSheet, InboxScreen } from './Inbox';
import { QuickTile } from '../rollcall/Rollcall';
import { openSafe } from '../../lib/safeUrl';
import { AdminsScreen, CouponsScreen, FilteredScreen, KeywordsScreen, SchedulesScreen, TagGroupsScreen, usePendingCouponReqs } from './LineBotPmh';

const MIN = 60000;

/** Đồng hồ đếm ngược: vẽ lại mỗi 30 giây */
function useTick(ms = 30000): number {
  const [t, setT] = useState(() => clock());
  useEffect(() => {
    const id = window.setInterval(() => setT(clock()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t;
}

const hhmm = (ms: number) => vnTime(ms);
function whenText(ms: number, now: number): string {
  if (vnDate(ms) === vnDate(now)) return hhmm(ms);
  if (vnDate(ms) === vnDate(now + 86400000)) return `${hhmm(ms)} mai`;
  const d = vnDate(ms);
  return `${hhmm(ms)} · ${d.slice(8)}/${d.slice(5, 7)}`;
}
function remain(deadline: number, now: number): string {
  const diff = deadline - now;
  const mins = Math.max(1, Math.round(Math.abs(diff) / MIN));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const span = h ? `${h} giờ${m ? ` ${m} phút` : ''}` : `${m} phút`;
  return diff >= 0 ? `còn ${span}` : `quá hạn ${span}`;
}
async function copy(text: string, ui: ReturnType<typeof useUI>, done = 'Đã sao chép') {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast({ text: done, icon: 'copy', color: 'green' });
  } catch {
    await ui.alert({ title: 'Sao chép thủ công', message: text });
  }
}
const openUrl = (url: string) => openSafe(url);

const STATUS_PILL: Record<ReplyStatus, { color: string; label: (ack: boolean) => string }> = {
  replied: { color: 'green', label: (ack) => (ack ? 'Đã nhận' : 'Đã trả lời') },
  read: { color: 'blue', label: () => 'Đã đọc' },
  pending: { color: 'orange', label: () => 'Chưa phản hồi' },
};

// ═════════════════════════ Màn chính ═════════════════════════
export function LineBotScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const now = useTick();
  const code = s.storeCode;
  const bot = useDoc<LineBotDoc>('lineBots', code);
  const groups = useWatch<LineGroup>('lineGroups', code ? [['storeCode', '==', code]] : null);
  // Mốc "30 ngày trước" chỉ đổi mỗi giờ (không đăng ký lại truy vấn mỗi lần đồng hồ chạy)
  const hour = Math.floor(now / 3600000);
  const since = useMemo(() => hour * 3600000 - 30 * 86400000, [hour]);
  const requests = useWatch<LineRequest>('lineRequests', code ? [['storeCode', '==', code], ['createdAt', '>=', since]] : null);
  const approvals = useWatch<LineApproval>('lineApprovals', code ? [['storeCode', '==', code], ['status', '==', 'pending']] : null);
  const members = useWatch<LineMember>('lineMembers', code ? [['storeCode', '==', code]] : null);
  const drafts = useWatch<LineDraft>('lineDrafts', code ? [['storeCode', '==', code], ['createdAt', '>=', since]] : null);
  const couponReqs = usePendingCouponReqs(code);
  const [refreshing, setRefreshing] = useState(false);

  const b = bot.data;
  const activeGroups = useMemo(() => groups.data.filter((g) => g.active).sort((a, c) => (c.lastEventAt || 0) - (a.lastEventAt || 0)), [groups.data]);
  // Mẫu thẻ gửi nhiều nhóm (từ Hộp triển khai) không hiện ở đây: mỗi nhóm nhận có yêu cầu riêng
  const open = useMemo(() => requests.data.filter((r) => (r.status === 'open' || r.status === 'draft') && !r.multi).sort((a, c) => a.deadline - c.deadline), [requests.data]);
  const recent = useMemo(
    () => requests.data.filter((r) => r.status === 'closed').sort((a, c) => (c.closedAt || 0) - (a.closedAt || 0)).slice(0, 10),
    [requests.data],
  );

  // Mở màn là đọc lại hạn mức (API miễn phí), tối đa 10 phút một lần
  useEffect(() => {
    if (!code || !b?.connected) return;
    if (b.quota && clock() - b.quota.at < 10 * MIN) return;
    refreshLineBot(code).catch(() => {});
  }, [code, b?.connected]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Vuốt trên thẻ yêu cầu (quản lý): đóng yêu cầu đang mở, huỷ bản nháp */
  const closeReq = async (r: LineRequest) => {
    const draft = r.status === 'draft';
    const ok = draft
      ? await ui.confirm('Huỷ bản nháp?', r.title, 'Huỷ', true)
      : await ui.confirm('Đóng yêu cầu?', 'Sau khi đóng, trả lời mới vẫn được ghi nhưng tính là trễ.', 'Đóng', true);
    if (!ok) return;
    try {
      await closeLineRequest(r.storeCode, r.id, draft);
      ui.toast({ text: draft ? 'Đã huỷ' : 'Đã đóng', icon: 'check', color: 'green' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const refresh = async () => {
    if (!code) return;
    setRefreshing(true);
    try {
      const r = await refreshLineBot(code);
      ui.toast({ text: r.webhookOk ? 'Bot đang nhận tin bình thường' : `Webhook chưa thông: ${r.webhookDetail || 'kiểm tra cài đặt'}`, icon: r.webhookOk ? 'check' : 'warning', color: r.webhookOk ? 'green' : 'orange' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setRefreshing(false);
    }
  };

  const compose = () => {
    if (!b) return;
    if (!activeGroups.length) {
      ui.alert({ title: 'Chưa có nhóm LINE', message: 'Thêm bot vào nhóm LINE trước (như thêm một thành viên). Bot vào nhóm im lặng, sau đó nhóm hiện ở đây.' });
      return;
    }
    ui.sheet((close) => <RequestEditor close={close} groups={activeGroups} members={members.data} bot={b} onOpen={(id) => nav.push(<LineRequestScreen id={id} />)} />);
  };

  const decide = async (a: LineApproval, d: 'ok' | 'no') => {
    if (!code) return;
    if (!(await ui.confirm(d === 'ok' ? `Duyệt yêu cầu của ${a.requesterName}?` : `Từ chối yêu cầu của ${a.requesterName}?`, a.body, d === 'ok' ? 'Duyệt' : 'Từ chối', d === 'no'))) return;
    try {
      await decideLineApproval(code, a.id, d);
      ui.toast({ text: d === 'ok' ? 'Đã duyệt' : 'Đã từ chối', icon: d === 'ok' ? 'check' : 'xmark', color: d === 'ok' ? 'green' : 'red' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  if (bot.loading) {
    return (
      <Page title="Bot LINE" large={false}>
        <SkeletonList rows={3} />
      </Page>
    );
  }

  if (!b?.connected) {
    return (
      <Page title="Bot LINE">
        <Empty
          icon="message"
          title="Chưa kết nối bot"
          text="Bot LINE của kho giúp gửi yêu cầu có hạn vào nhóm, theo dõi ai đã đọc, ai đã trả lời và nhắc người chưa phản hồi. Dùng gói miễn phí của LINE."
          action={
            <button className="btn" onClick={() => ui.sheet((close) => <ConnectSheet close={close} />)}>
              Kết nối bot
            </button>
          }
        />
        <SetupSteps />
      </Page>
    );
  }

  const left = quotaLeft(b);
  const waitingDrafts = drafts.data.filter((d) => d.status === 'draft').length;
  const limit = b.quota?.limit ?? null;
  const used = b.quota?.used ?? null;

  const closed = requests.data.filter((r) => r.status === 'closed').length;
  const linked = members.data.filter((m) => m.uid).length;
  const settings = () => nav.push(<BotSettingsScreen bot={b} linked={linked} />);

  return (
    <Page
      title="Bot LINE"
      right={
        <button className="glass-btn icon prominent" aria-label="Tạo yêu cầu" onClick={compose}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      <Section>
        <div className="card bot-head">
          <button className="bot-head-main" onClick={settings} aria-label="Cài đặt bot">
            <Avatar name={b.botName || 'Bot'} src={b.pictureUrl || undefined} size={44} />
            <span className="bot-head-text">
              <b>{b.botName || 'Bot LINE'}</b>
              <span className={`bot-head-status ${b.webhookOk ? 'ok' : 'warn'}`}>
                <i />
                {b.webhookOk ? 'Đang nhận tin' : 'Webhook chưa thông · chạm để kiểm tra'}
                <span className="c2"> · {activeGroups.length} nhóm</span>
              </span>
            </span>
          </button>
          <button className="ring-btn" onClick={refresh} aria-label="Đọc lại hạn mức" style={{ background: 'none', border: 0, padding: 0 }}>
            <Ring value={used ?? 0} total={limit ?? 500} size={52} width={6} color={left !== null && left < 100 ? 'var(--orange)' : 'var(--green)'}>
              {refreshing ? <Spinner /> : <span style={{ fontSize: 11, fontWeight: 700, lineHeight: 1.1 }}>{left ?? '—'}<br /><span style={{ fontWeight: 500, opacity: 0.7, fontSize: 9 }}>tin còn</span></span>}
            </Ring>
          </button>
        </div>
      </Section>

      <Section>
        <div className="quick">
          <QuickTile icon="sparkles" color="purple" label="Triển khai" badge={waitingDrafts} onClick={() => nav.push(<InboxScreen />)} />
          <QuickTile icon="tag" color="green" label="Coupon PMH" badge={couponReqs.data.length} onClick={() => nav.push(<CouponsScreen />)} />
          <QuickTile icon="search" color="teal" label="Coupon lọc" onClick={() => nav.push(<FilteredScreen />)} />
          <QuickTile icon="people" color="green" label="Nhóm LINE" onClick={() => nav.push(<GroupsScreen />)} />
          <QuickTile icon="person" color="blue" label="Thành viên" onClick={() => nav.push(<MembersScreen />)} />
          <QuickTile icon="message" color="blue" label="Chat BOT" onClick={() => nav.push(<KeywordsScreen />)} />
          <QuickTile icon="compose" color="orange" label="Ghi nhanh" onClick={() => nav.push(<NotesScreen />)} />
          {b.pushEnabled ? (
            <QuickTile icon="clock" color="orange" label="Lịch gửi" onClick={() => nav.push(<SchedulesScreen bot={b} />)} />
          ) : (
            <QuickTile icon="list" color="indigo" label="Lệnh bot" onClick={() => ui.sheet((close) => <CommandsSheet close={close} />)} />
          )}
          <QuickTile icon="sliders" color="gray" label="Cài đặt" onClick={settings} />
        </div>
      </Section>

      {approvals.data.length > 0 && (
        <Section title="Xin duyệt" footer="Vuốt sang trái để duyệt hoặc từ chối.">
          <Group cards>
            {approvals.data
              .sort((a, c) => c.createdAt - a.createdAt)
              .map((a) => (
                <SwipeRow
                  key={a.id}
                  actions={[
                    { label: 'Duyệt', icon: 'check', color: 'green', onClick: () => decide(a, 'ok') },
                    { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: () => decide(a, 'no') },
                  ]}
                >
                  <Cell icon="hand" iconColor="purple" title={a.body} sub={`${a.requesterName} · ${whenText(a.createdAt, now)} · mã ${a.code}`} />
                </SwipeRow>
              ))}
          </Group>
        </Section>
      )}

      <Section title={`Yêu cầu đang mở${open.length ? ` (${open.length})` : ''}`} footer={open.length ? undefined : 'Bấm + để gửi yêu cầu có hạn vào nhóm, hoặc gõ trong nhóm: /yeucau <tiêu đề> 60 rồi tag người cần trả lời.'}>
        {requests.loading ? (
          <SkeletonList rows={2} title={false} />
        ) : (
          <Group cards>
            {open.map((r) => (
              <SwipeRow
                key={r.id}
                actions={s.isManager ? [{ label: r.status === 'draft' ? 'Huỷ' : 'Đóng', icon: r.status === 'draft' ? 'trash' : 'lock', color: 'red', onClick: () => void closeReq(r) }] : []}
              >
                <RequestRow r={r} now={now} onClick={() => nav.push(<LineRequestScreen id={r.id} />)} />
              </SwipeRow>
            ))}
            {!open.length && <Cell icon="megaphone" iconColor="gray" title="Chưa có yêu cầu nào" sub="Tạo yêu cầu mới" chevron onClick={compose} />}
            {recent.length > 0 && <Cell icon="check" iconColor="green" title="Đã đóng" sub="30 ngày gần đây" detail={closed} chevron onClick={() => nav.push(<ClosedRequestsScreen />)} />}
          </Group>
        )}
      </Section>
    </Page>
  );
}

/** Yêu cầu đã đóng trong 30 ngày */
function ClosedRequestsScreen() {
  const s = useSession();
  const nav = useNav();
  const now = useTick();
  const code = s.storeCode;
  const hour = Math.floor(now / 3600000);
  const since = useMemo(() => hour * 3600000 - 30 * 86400000, [hour]);
  const requests = useWatch<LineRequest>('lineRequests', code ? [['storeCode', '==', code], ['createdAt', '>=', since]] : null);
  const list = useMemo(() => requests.data.filter((r) => r.status === 'closed').sort((a, c) => (c.closedAt || 0) - (a.closedAt || 0)), [requests.data]);
  return (
    <Page title="Yêu cầu đã đóng">
      {requests.loading ? (
        <SkeletonList rows={4} />
      ) : list.length ? (
        <Section footer="Các yêu cầu đã đóng trong 30 ngày gần đây.">
          <Group cards>
            {list.map((r) => (
              <RequestRow key={r.id} r={r} now={now} onClick={() => nav.push(<LineRequestScreen id={r.id} />)} />
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="check" title="Chưa có yêu cầu đã đóng" />
      )}
    </Page>
  );
}

/** Cài đặt & quản trị bot: gom các mục ít dùng ra khỏi màn chính */
function BotSettingsScreen({ bot: initial, linked }: { bot: LineBotDoc; linked: number }) {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const live = useDoc<LineBotDoc>('lineBots', s.storeCode);
  const b = live.data || initial;
  return (
    <Page title="Cài đặt bot">
      <Section footer="Bot chỉ trả lời khi có người nhắn hoặc bấm nút trong nhóm nên không tốn tin của gói miễn phí. Push đặc biệt và Lịch gửi mới tốn hạn mức.">
        <Group cards>
          <Cell icon="sliders" iconColor="gray" title="Kết nối & hạn mức" sub={`${b.webhookOk ? 'Đang nhận tin' : 'Webhook chưa thông'} · ${b.pushEnabled ? 'push đặc biệt: bật' : 'chỉ miễn phí'}`} chevron onClick={() => ui.sheet((close) => <SettingsSheet close={close} bot={b} />)} />
          {!b.pushEnabled && <Cell icon="clock" iconColor="orange" title="Lịch gửi tin" sub="Cần bật push đặc biệt (tốn hạn mức)" chevron onClick={() => nav.push(<SchedulesScreen bot={b} />)} />}
          <Cell icon="sparkles" iconColor="purple" title="AI tóm tắt triển khai" sub={b.ai?.keyHint ? `Khoá ${b.ai.keyHint}${b.ai.enabled === false ? ' · đang tắt' : ''}` : 'Chưa cài khoá'} chevron onClick={() => ui.sheet((close) => <AiSheet close={close} bot={b} />)} />
        </Group>
      </Section>
      <Section title="Quyền & nhóm">
        <Group cards>
          <Cell icon="shield" iconColor="purple" title="Admin duyệt mã" sub="Người được duyệt cấp mã PMH trên LINE" chevron onClick={() => nav.push(<AdminsScreen />)} />
          <Cell icon="people" iconColor="indigo" title="Nhóm vai trò" sub="Tag cả nhóm người: @tên-nhóm" chevron onClick={() => nav.push(<TagGroupsScreen />)} />
          <Cell icon="link" iconColor="green" title="Liên kết LINE của tôi" sub={`${linked} người đã liên kết app`} chevron onClick={() => ui.sheet((close) => <LineLinkSheet close={close} />)} />
        </Group>
      </Section>
      <Section>
        <Group cards>
          <Cell icon="list" iconColor="indigo" title="Lệnh của bot" sub="tk, /yeucau, /nhac, /viec, /ghi…" chevron onClick={() => ui.sheet((close) => <CommandsSheet close={close} />)} />
        </Group>
      </Section>
    </Page>
  );
}

function RequestRow({ r, now, onClick }: { r: LineRequest; now: number; onClick: () => void }) {
  const p = progressOf(r);
  const late = r.status === 'open' && r.deadline < now;
  const sub =
    r.status === 'draft'
      ? `Bản nháp · chưa gửi vào nhóm “${r.groupName || ''}” · mã ${r.code}`
      : r.status === 'open'
        ? `${r.groupName || 'Nhóm'} · hạn ${whenText(r.deadline, now)} · ${remain(r.deadline, now)}`
        : `${r.groupName || 'Nhóm'} · đóng ${r.closedAt ? whenText(r.closedAt, now) : ''}`;
  return (
    <Cell
      icon={r.mode === 'ack' ? 'check' : 'megaphone'}
      iconColor={r.status === 'draft' ? 'gray' : late ? 'red' : r.status === 'open' ? 'blue' : 'green'}
      title={r.title}
      sub={sub}
      detail={r.status === 'draft' ? undefined : `${p.done}/${p.total}`}
      chevron
      onClick={onClick}
    />
  );
}

// ═════════════════════════ Chi tiết yêu cầu ═════════════════════════
export function LineRequestScreen({ id }: { id: string }) {
  const s = useSession();
  const ui = useUI();
  const now = useTick();
  const doc = useDoc<LineRequest>('lineRequests', id);
  const [filter, setFilter] = useState<'all' | ReplyStatus>('all');
  const [busy, setBusy] = useState(false);
  const r = doc.data;

  if (doc.loading) {
    return (
      <Page title="Yêu cầu" large={false}>
        <SkeletonList rows={4} />
      </Page>
    );
  }
  if (!r) {
    return (
      <Page title="Yêu cầu" large={false}>
        <Empty icon="info" title="Không tìm thấy yêu cầu" text="Yêu cầu đã bị xoá hoặc bạn không có quyền xem." />
      </Page>
    );
  }

  const ack = r.mode === 'ack';
  const p = progressOf(r);
  const rows = filter === 'all' ? p.rows : p.rows.filter((x) => x.status === filter);
  const manager = s.isManager && s.storeCode === r.storeCode;
  const uid = s.profile?.uid || s.auth?.uid || '';
  const mine = r.targets.find((t) => t.uid === uid);
  const myStatus = mine ? statusOf(r, mine.key) : null;
  const statusPill =
    r.status === 'draft' ? <Pill color="gray">Bản nháp</Pill> : r.status === 'open' ? <Pill color={r.deadline < now ? 'red' : 'blue'}>{remain(r.deadline, now)}</Pill> : r.status === 'cancelled' ? <Pill color="gray">Đã huỷ</Pill> : <Pill color="green">Đã đóng</Pill>;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      ui.toast({ text: ok, icon: 'check', color: 'green' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const reply = async () => {
    const text = await ui.prompt('Trả lời', `“${r.title}”`, 'Nội dung trả lời', 'Gửi');
    if (text && text.trim()) await act(() => respondLineRequest(r.id, text.trim()), 'Đã gửi trả lời');
  };

  return (
    <Page title={r.title} large={false}>
      <Section>
        <div className="card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <Ring value={p.done} total={Math.max(1, p.total)} size={72} width={8} color={p.done >= p.total && p.total > 0 ? 'var(--green)' : 'var(--blue)'}>
              <span style={{ fontWeight: 800, fontSize: 17 }}>{p.done}/{p.total}</span>
            </Ring>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 18, lineHeight: 1.25 }}>{r.title}</div>
              <div className="t-sub c2" style={{ marginTop: 4 }}>
                {r.groupName || 'Nhóm LINE'} · mã {r.code}
              </div>
              <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {statusPill}
                <Pill sm color="gray" icon="clock">
                  Hạn {whenText(r.deadline, now)}
                </Pill>
                {ack && <Pill sm color="purple">Chỉ xác nhận</Pill>}
              </div>
            </div>
          </div>
          {r.body && <div style={{ marginTop: 14, whiteSpace: 'pre-wrap', fontSize: 15 }}>{r.body}</div>}
          <div className="t-sub c2" style={{ marginTop: 10 }}>
            Người tạo: {r.createdByName}
            {r.push ? ` · Push đặc biệt: ${r.reminded?.pushBefore ? `đã gửi ${hhmm(r.reminded.pushBefore)}` : r.reminded?.pushSkip ? `bỏ qua (${r.reminded.pushSkip})` : 'chờ gần hạn'}` : ''}
          </div>
        </div>
      </Section>

      {mine && r.status !== 'draft' && r.status !== 'cancelled' && (
        <Section title="Phản hồi của bạn" footer={myStatus === 'replied' ? 'Bạn đã phản hồi. Gửi thêm thì nội dung được nối vào câu trả lời trước.' : 'Phản hồi ở đây cũng được tính như trong nhóm LINE.'}>
          <div style={{ display: 'flex', gap: 10, padding: '0 calc(16px + var(--safe-left))' }}>
            {!ack && (
              <button className="btn tinted" style={{ flex: 1 }} disabled={busy || myStatus !== 'pending'} onClick={() => act(() => respondLineRequest(r.id), 'Đã xác nhận đã đọc')}>
                {myStatus === 'pending' ? 'Đã đọc' : 'Đã đọc ✓'}
              </button>
            )}
            {ack ? (
              <button className="btn" style={{ flex: 1 }} disabled={busy || myStatus === 'replied'} onClick={() => act(() => respondLineRequest(r.id), 'Đã xác nhận')}>
                {myStatus === 'replied' ? 'Đã nhận ✓' : 'Đã nhận'}
              </button>
            ) : (
              <button className="btn" style={{ flex: 1 }} disabled={busy} onClick={reply}>
                Trả lời
              </button>
            )}
          </div>
        </Section>
      )}

      {manager && (
        <Section>
          <Group>
            {r.status === 'draft' ? (
              <>
                <Cell icon="send" iconColor="green" title="Gửi vào nhóm qua LINE" sub={`Mở LINE với lệnh /gui ${r.code}, chọn nhóm “${r.groupName || ''}”`} chevron onClick={() => openUrl(lineShareUrl(`/gui ${r.code}`))} />
                <Cell icon="copy" iconColor="blue" title="Sao chép lệnh gửi" sub={`/gui ${r.code}`} onClick={() => copy(`/gui ${r.code}`, ui)} />
                <Cell icon="trash" iconColor="red" title="Huỷ bản nháp" destructive onClick={async () => (await ui.confirm('Huỷ bản nháp?', undefined, 'Huỷ', true)) && act(() => closeLineRequest(r.storeCode, r.id, true), 'Đã huỷ')} />
              </>
            ) : (
              <>
                {r.status === 'open' && (
                  <Cell
                    icon="bell"
                    iconColor="orange"
                    title="Nhắc trong nhóm LINE"
                    sub={`Gửi /nhac ${r.code} — bot liệt kê tên người chưa phản hồi (miễn phí)`}
                    chevron
                    onClick={() => openUrl(lineShareUrl(`/nhac ${r.code}`))}
                  />
                )}
                <Cell icon="copy" iconColor="blue" title="Sao chép kết quả" sub="Danh sách tên và nội dung trả lời" onClick={() => copy(resultText(r), ui, 'Đã sao chép kết quả')} />
                {r.status === 'open' && (
                  <Cell icon="lock" iconColor="red" title="Đóng yêu cầu" destructive onClick={async () => (await ui.confirm('Đóng yêu cầu?', 'Sau khi đóng, trả lời mới vẫn được ghi nhưng tính là trễ.', 'Đóng', true)) && act(() => closeLineRequest(r.storeCode, r.id), 'Đã đóng')} />
                )}
              </>
            )}
          </Group>
        </Section>
      )}

      <Section title={ack ? 'Người cần xác nhận' : 'Người cần phản hồi'} footer={r.openAudience ? 'Yêu cầu không chọn trước người nhận: ai trong nhóm phản hồi cũng được ghi nhận.' : undefined}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Tất cả', count: p.rows.length },
            { value: 'pending', label: 'Chưa', count: p.pending, dot: p.pending ? 'orange' : false },
            ...(ack ? [] : [{ value: 'read' as const, label: 'Đã đọc', count: p.read }]),
            { value: 'replied', label: ack ? 'Đã nhận' : 'Đã trả lời', count: p.done },
          ]}
          style={{ marginBottom: 10 }}
        />
        {rows.length ? (
          <Group>
            {rows.map((x) => (
              <Cell
                key={x.key}
                leading={<Avatar name={x.name} size={36} />}
                title={x.name}
                sub={
                  x.answer?.text
                    ? `“${x.answer.text}”`
                    : x.answer?.read
                      ? `${x.status === 'replied' ? 'Xác nhận' : 'Đọc'} lúc ${hhmm(x.answer.read)}${x.answer.via === 'app' ? ' · trong app' : ''}`
                      : undefined
                }
                trailing={
                  <span style={{ display: 'flex', gap: 4, flexDirection: 'column', alignItems: 'flex-end' }}>
                    <Pill sm color={STATUS_PILL[x.status].color}>{STATUS_PILL[x.status].label(ack)}</Pill>
                    {x.answer?.late && <Pill sm color="red">Trễ</Pill>}
                  </span>
                }
              />
            ))}
          </Group>
        ) : (
          <Empty icon="check" title={filter === 'pending' ? 'Ai cũng đã phản hồi' : 'Chưa có ai'} />
        )}
      </Section>
    </Page>
  );
}

// ═════════════════════════ Tạo yêu cầu ═════════════════════════
function RequestEditor({ close, groups, members, bot, onOpen }: { close: () => void; groups: LineGroup[]; members: LineMember[]; bot: LineBotDoc; onOpen: (id: string) => void }) {
  const s = useSession();
  const ui = useUI();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [mode, setMode] = useState<'reply' | 'ack'>('reply');
  const [groupId, setGroupId] = useState(groups[0]?.groupId || '');
  const [dur, setDur] = useState<number | 'eod' | 'time'>(60);
  const [time, setTime] = useState(() => vnTime(clock() + 2 * 3600000).slice(0, 2) + ':00');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; code: string; sent: boolean; reason?: string; cost?: number | null } | null>(null);

  const group = groups.find((g) => g.groupId === groupId) || null;
  const roster = useMemo(
    () => members.filter((m) => m.groups?.includes(groupId)).sort((a, c) => memberName(a).localeCompare(memberName(c), 'vi')),
    [members, groupId],
  );
  // Đổi nhóm: chọn sẵn tất cả thành viên bot đã biết trong nhóm
  useEffect(() => setPicked(new Set(roster.map((m) => m.lineUserId))), [roster]);
  const shown = q ? roster.filter((m) => memberName(m).toLowerCase().includes(q.toLowerCase()) || m.lineName.toLowerCase().includes(q.toLowerCase())) : roster;
  const pushAllowed = !!bot.pushEnabled && !!group?.pushEnabled;
  const cost = group?.memberCount || null;

  const deadline = (): { durationMin?: number; deadline?: number } => {
    if (dur === 'time') {
      const today = vnDate();
      let at = Date.parse(`${today}T${time}:00+07:00`);
      if (at <= clock() + 5 * MIN) at += 86400000;
      return { deadline: at };
    }
    if (dur === 'eod') {
      const at = Date.parse(`${vnDate()}T22:00:00+07:00`);
      return at - clock() >= 60 * MIN ? { deadline: at } : { durationMin: 60 };
    }
    return { durationMin: dur };
  };

  const save = async (sendNow: boolean) => {
    if (!s.storeCode) return;
    if (sendNow && !(await ui.confirm('Gửi ngay bằng push?', `Tốn khoảng ${cost ?? '?'} tin của hạn mức tháng (mỗi thành viên nhóm tính 1 tin). Cách miễn phí: tạo bản nháp rồi gửi lệnh /gui trong LINE.`, 'Gửi ngay'))) return;
    setBusy(true);
    try {
      const res = await createLineDraft(s.storeCode, { groupId, title: title.trim(), body: body.trim(), mode, targets: [...picked], push: pushAllowed && push, sendNow, ...deadline() });
      setDone(res);
      if (res.sent) ui.toast({ text: `Đã gửi thẻ vào nhóm (tốn ~${res.cost ?? '?'} tin)`, icon: 'check', color: 'green' });
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const cmd = `/gui ${done.code}`;
    return (
      <>
        <SheetHead title={done.sent ? 'Đã gửi' : 'Gửi vào nhóm'} onDone={() => { close(); onOpen(done.id); }} doneLabel="Xem" />
        <div className="sheet-body">
          {done.sent ? (
            <Empty icon="check" title="Thẻ đã vào nhóm" text={`Bot đã gửi yêu cầu vào nhóm “${group?.name}”. Theo dõi ai đã đọc, ai đã trả lời trong mục chi tiết.`} />
          ) : (
            <>
              {done.reason && (
                <Section>
                  <div className="card" style={{ padding: 14, color: 'var(--orange-text, var(--orange))' }}>Chưa gửi bằng push: {done.reason}. Dùng cách miễn phí bên dưới.</div>
                </Section>
              )}
              <Section footer={`Chọn nhóm “${group?.name}” trong LINE rồi bấm Gửi. Bot trả thẻ yêu cầu ngay, không tốn tin. Hạn bắt đầu tính từ lúc gửi.`}>
                <div className="card" style={{ padding: 20, textAlign: 'center' }}>
                  <div className="t-sub c2">Lệnh gửi</div>
                  <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 32, fontWeight: 800, letterSpacing: 2, marginTop: 6 }}>{cmd}</div>
                  <button className="btn block mt12" onClick={() => openUrl(lineShareUrl(cmd))}>
                    Mở LINE để gửi
                  </button>
                  <button className="btn gray block mt8" onClick={() => copy(cmd, ui)}>
                    Sao chép lệnh
                  </button>
                </div>
              </Section>
            </>
          )}
        </div>
      </>
    );
  }

  const valid = title.trim().length >= 2 && !!groupId;
  return (
    <>
      <SheetHead title="Yêu cầu mới" onCancel={close} onDone={() => save(false)} doneLabel="Tạo" doneDisabled={!valid} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <div style={{ padding: 12 }}>
              <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tiêu đề, ví dụ: Mục tiêu OPPO 12/12" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={120} />
            </div>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 80 }} placeholder="Nội dung chi tiết (tuỳ chọn)" value={body} onChange={(e) => setBody(e.target.value)} maxLength={1500} />
            </div>
          </Group>
        </Section>

        <Section title="Cách phản hồi" footer={mode === 'reply' ? 'Mỗi người bấm “Đã đọc”, rồi nhắn câu trả lời trong nhóm. Bot gom câu trả lời thành bảng.' : 'Mỗi người chỉ cần bấm “Đã nhận”.'}>
          <Segmented
            fill
            value={mode}
            onChange={setMode}
            options={[
              { value: 'reply', label: 'Đọc & trả lời' },
              { value: 'ack', label: 'Chỉ xác nhận' },
            ]}
          />
        </Section>

        {groups.length > 1 && (
          <Section title="Nhóm LINE">
            <Group>
              <Cell
                icon="people"
                iconColor="green"
                title={group?.name || 'Chọn nhóm'}
                sub={group?.memberCount ? `${group.memberCount} thành viên` : undefined}
                chevron
                onClick={() => ui.sheet((c) => <GroupPicker groups={groups} members={members} selected={groupId} onPick={setGroupId} close={c} />)}
              />
            </Group>
          </Section>
        )}

        <Section title="Hạn" footer="Hạn tính từ lúc thẻ được gửi vào nhóm.">
          <div className="chip-row">
            {DURATION_CHOICES.map((c) => (
              <button key={String(c.min)} className={`chip${dur === c.min ? ' on' : ''}`} onClick={() => setDur(c.min)}>
                {c.label}
              </button>
            ))}
            <button className={`chip${dur === 'time' ? ' on' : ''}`} onClick={() => setDur('time')}>
              <Icon name="clock" size={15} stroke={2.2} /> Giờ cụ thể
            </button>
          </div>
          {dur === 'time' && (
            <Group style={{ marginTop: 10 }}>
              <div style={{ padding: 12 }}>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            </Group>
          )}
        </Section>

        <Section
          title={`Người cần phản hồi (${picked.size}/${roster.length})`}
          action={roster.length ? (picked.size === roster.length ? 'Bỏ chọn' : 'Chọn tất cả') : undefined}
          onAction={() => setPicked(picked.size === roster.length ? new Set() : new Set(roster.map((m) => m.lineUserId)))}
          footer={
            roster.length
              ? 'Danh sách là những người bot đã thấy nhắn trong nhóm. Không chọn ai: ai trong nhóm phản hồi cũng được ghi nhận.'
              : 'Bot chưa biết ai trong nhóm này. Thành viên được ghi nhận khi họ nhắn trong nhóm hoặc gõ /thamgia. Có thể tạo luôn: ai phản hồi sẽ được ghi nhận.'
          }
        >
          {roster.length > 8 && (
            <div style={{ marginBottom: 8 }}>
              <SearchBar value={q} onChange={setQ} placeholder="Tìm tên" />
            </div>
          )}
          {roster.length > 0 && (
            <Group>
              {shown.map((m) => {
                const on = picked.has(m.lineUserId);
                const toggle = () => {
                  const n = new Set(picked);
                  if (on) n.delete(m.lineUserId);
                  else n.add(m.lineUserId);
                  setPicked(n);
                };
                return (
                  <Cell
                    key={m.lineUserId}
                    leading={<Avatar name={memberName(m)} size={34} />}
                    title={memberName(m)}
                    sub={m.appName ? `LINE: ${m.lineName}` : 'Chưa liên kết app'}
                    trailing={<Check on={on} onClick={toggle} label={memberName(m)} />}
                    onClick={toggle}
                  />
                );
              })}
            </Group>
          )}
        </Section>

        {pushAllowed && (
          <Section title="Push đặc biệt (tốn hạn mức)" footer={`Mỗi lần push vào nhóm tốn khoảng ${cost ?? '?'} tin (bằng số thành viên). Bot chỉ push khi còn đủ hạn mức + ${bot.quotaReserve ?? 50} tin dự trữ và ngoài giờ yên lặng.`}>
            <Group>
              <ToggleCell title="Nhắc bằng push trước hạn (1 lần)" sub="Danh sách tên người chưa phản hồi" checked={push} onChange={setPush} />
              <Cell icon="bolt" iconColor="purple" title="Gửi thẻ ngay bằng push" sub="Không cần gõ /gui trong LINE" chevron onClick={() => valid && save(true)} />
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}

// Chọn nhóm LINE: tìm theo tên, nhóm hoạt động gần nhất lên đầu.
function GroupPicker({ groups, members, selected, onPick, close }: { groups: LineGroup[]; members: LineMember[]; selected: string; onPick: (id: string) => void; close: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(
    () => groups.filter((g) => matches(g.name, q)).sort((a, c) => (c.lastEventAt || 0) - (a.lastEventAt || 0)),
    [groups, q],
  );
  return (
    <>
      <SheetHead title="Chọn nhóm LINE" onCancel={close} />
      <div className="sheet-body">
        <div style={{ padding: '4px 16px 0' }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm nhóm" />
        </div>
        {list.length ? (
          <Section>
            <Group>
              {list.map((g) => {
                const known = members.filter((m) => m.groups?.includes(g.groupId)).length;
                return (
                  <Cell
                    key={g.groupId}
                    title={g.name}
                    sub={[g.memberCount ? `${g.memberCount} TV` : null, `bot biết ${known}`].filter(Boolean).join(' · ')}
                    trailing={g.groupId === selected ? <Icon name="check" size={20} className="tint" stroke={2.4} /> : undefined}
                    onClick={() => {
                      onPick(g.groupId);
                      close();
                    }}
                  />
                );
              })}
            </Group>
          </Section>
        ) : (
          <Empty icon="people" title="Không thấy nhóm" text="Thử tên khác." />
        )}
      </div>
    </>
  );
}

// ═════════════════════════ Cấu hình nhóm ═════════════════════════
const FEATURE_ROWS: { key: keyof LineGroupFeatures; title: string; sub: string }[] = [
  { key: 'requests', title: 'Yêu cầu có hạn', sub: '/yeucau, /gui, /ds, /tiendo, /nhac, /dong' },
  { key: 'ack', title: 'Xác nhận đã nhận', sub: '/xacnhan' },
  { key: 'nudge', title: 'Nhắc ghép (miễn phí)', sub: 'Gần hạn / quá hạn, lần đầu có người nhắn thì bot liệt kê người chưa phản hồi' },
  { key: 'tasks', title: 'Giao việc vào app', sub: '/viec' },
  { key: 'approvals', title: 'Xin duyệt', sub: '/xinphep' },
  { key: 'notes', title: 'Ghi nhanh', sub: '/ghi' },
  { key: 'praise', title: 'Trợ lý & khen doanh số', sub: 'Báo doanh thu bằng chữ hoặc ảnh là bot khen ngay; gọi “bot ơi …” để hỏi ca, việc, xin nghỉ. Ảnh chỉ đọc trong máy chủ của app, không lưu' },
  { key: 'tagOnly', title: 'Chỉ trả lời khi được tag', sub: 'Bot chỉ trò chuyện, khen doanh số khi có người tag @bot. Lệnh, PMH, từ khoá và thẻ yêu cầu vẫn chạy bình thường. Có khoá AI thì bot trả lời bằng Claude.' },
  { key: 'pmhStock', title: 'Tồn kho PMH (tk)', sub: '“tk”, “tk event”, “tk gv”…: thẻ tồn kho' },
  { key: 'pmhIssue', title: 'Xin cấp mã PMH', sub: 'Chạm sản phẩm trên thẻ tồn kho, form xin PMH, “cp”, lệnh DUYỆT' },
  { key: 'pmhCancel', title: 'Trả mã về kho', sub: '“huy <mã | MĐH>”' },
  { key: 'pmhLookup', title: 'Tra cứu mã', sub: 'Dán 1 mã coupon: đã dùng chưa' },
  { key: 'pmhFilter', title: 'Lọc PMH', sub: 'Trong nhóm chỉ khi tin bắt đầu bằng “lọc”; chat riêng luôn lọc. “csd”: thẻ chưa dùng' },
  { key: 'keywords', title: 'Chat BOT tự động', sub: 'Trả lời theo thư viện từ khoá' },
  { key: 'tagGroups', title: 'Nhóm vai trò', sub: '/nhom vao · @tên-nhóm để gọi cả nhóm' },
  { key: 'managersOnly', title: 'Chỉ quản lý được tạo yêu cầu', sub: 'Quản lý phải liên kết LINE với app' },
  { key: 'capture', title: 'Tự thu triển khai (AI)', sub: 'Bot lưu im lặng mọi tin chữ, ảnh, tệp của nhóm; AI lọc thành nháp trong Hộp triển khai. Bật cho nhóm cấp trên gửi triển khai.' },
];

function GroupSheet({ close, group, bot }: { close: () => void; group: LineGroup; bot: LineBotDoc }) {
  const s = useSession();
  const ui = useUI();
  const [f, setF] = useState<LineGroupFeatures>({ ...DEFAULT_FEATURES, ...(group.features || {}) });
  const [push, setPush] = useState(!!group.pushEnabled);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!s.storeCode) return;
    setBusy(true);
    try {
      await updateLineGroup(s.storeCode, group.groupId, { features: f, pushEnabled: push });
      ui.toast({ text: 'Đã lưu cấu hình nhóm', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title={group.name} onCancel={close} onDone={save} busy={busy} />
      <div className="sheet-body">
        <Section title="Tính năng trong nhóm" footer="Tính năng tắt thì bot im lặng với lệnh đó trong nhóm này.">
          <Group>
            {FEATURE_ROWS.map((row) => (
              <ToggleCell key={row.key} title={row.title} sub={row.sub} checked={f[row.key]} onChange={(v) => setF({ ...f, [row.key]: v })} />
            ))}
          </Group>
        </Section>
        <Section
          title="Push đặc biệt"
          footer={
            bot.pushEnabled
              ? `Bật thì khi tạo yêu cầu cho nhóm này mới chọn được push. Mỗi lần push tốn khoảng ${group.memberCount ?? '?'} tin.`
              : 'Push đặc biệt đang tắt ở Cài đặt bot. Bật ở đó trước nếu thật sự cần.'
          }
        >
          <Group>
            <ToggleCell title="Cho phép push trong nhóm này" checked={push} onChange={setPush} />
          </Group>
        </Section>
        <Section footer="Group ID dùng khi cần hỗ trợ kỹ thuật.">
          <Group>
            <Cell icon="info" iconColor="gray" title="Group ID" sub={group.groupId} onClick={() => copy(group.groupId, ui)} />
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Kết nối & cài đặt ═════════════════════════
function SetupSteps() {
  return (
    <Section title="Chuẩn bị (một lần)" footer="Gói miễn phí (Communication) là đủ. Bot không gửi tin tự động nên không tốn hạn mức.">
      <Group>
        {[
          'Vào LINE Developers, tạo kênh Messaging API cho kho (hoặc dùng LINE Official Account sẵn có).',
          'Ở mục Basic settings: sao chép Channel Secret.',
          'Ở mục Messaging API: phát hành Channel Access Token (long-lived) và sao chép.',
          'Trong LINE Official Account Manager: bật Webhook, tắt Tin nhắn tự động trả lời, cho phép bot tham gia nhóm.',
          'Bấm Kết nối bot ở trên, dán Token và Secret. App tự cài địa chỉ webhook.',
          'Thêm bot vào nhóm LINE của kho.',
        ].map((t, i) => (
          <Cell key={i} leading={<span className="cell-icon bg-blue" style={{ fontWeight: 700 }}>{i + 1}</span>} title={<span style={{ whiteSpace: 'normal' }}>{t}</span>} />
        ))}
      </Group>
    </Section>
  );
}

function ConnectSheet({ close }: { close: () => void }) {
  const s = useSession();
  const ui = useUI();
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!s.storeCode) return;
    setBusy(true);
    try {
      const r = await connectLineBot(s.storeCode, token.trim(), secret.trim());
      if (r.webhookOk) ui.toast({ text: `Đã kết nối ${r.botName}`, icon: 'check', color: 'green' });
      else await ui.alert({ title: `Đã lưu ${r.botName}`, message: `Webhook chưa thông (${r.webhookDetail || 'chưa rõ lý do'}). Vào LINE Developers › Messaging API, dán địa chỉ sau vào Webhook URL và bật Use webhook:\n\n${r.webhookUrl}` });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title="Kết nối bot" onCancel={close} onDone={save} doneLabel="Kết nối" doneDisabled={token.trim().length < 40 || !/^[a-f0-9]{32}$/i.test(secret.trim())} busy={busy} />
      <div className="sheet-body">
        <Section footer="Token và Secret được lưu ở máy chủ, app không hiển thị lại. Quản lý nào của kho cũng dùng được bot này, kể cả khi kho đổi quản lý.">
          <Group>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 90, fontFamily: 'ui-monospace, monospace', fontSize: 13 }} placeholder="Channel Access Token" value={token} onChange={(e) => setToken(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </div>
            <div style={{ padding: 12 }}>
              <input style={{ fontFamily: 'ui-monospace, monospace' }} placeholder="Channel Secret (32 ký tự)" value={secret} onChange={(e) => setSecret(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            </div>
          </Group>
        </Section>
        <SetupSteps />
      </div>
    </>
  );
}

function SettingsSheet({ close, bot }: { close: () => void; bot: LineBotDoc }) {
  const s = useSession();
  const ui = useUI();
  const [push, setPush] = useState(!!bot.pushEnabled);
  const [reserve, setReserve] = useState(String(bot.quotaReserve ?? 50));
  const [busy, setBusy] = useState(false);
  const left = quotaLeft(bot);

  const save = async () => {
    if (!s.storeCode) return;
    if (push && !bot.pushEnabled && !(await ui.confirm('Bật push đặc biệt?', 'Push tốn hạn mức tin của gói miễn phí (500 tin/tháng, mỗi thành viên nhóm tính 1 tin). Chỉ dùng cho trường hợp đặc biệt. Còn phải bật ở từng nhóm và chọn khi tạo yêu cầu.', 'Bật'))) return;
    setBusy(true);
    try {
      await updateLineBotSettings(s.storeCode, { pushEnabled: push, quotaReserve: Number(reserve) || 0 });
      ui.toast({ text: 'Đã lưu cài đặt', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!s.storeCode) return;
    if (!(await ui.confirm('Ngắt kết nối bot?', 'Bot sẽ không trả lời trong nhóm nữa. Dữ liệu yêu cầu, nhóm và thành viên vẫn giữ để kết nối lại.', 'Ngắt kết nối', true))) return;
    try {
      await disconnectLineBot(s.storeCode);
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  return (
    <>
      <SheetHead title="Cài đặt bot" onCancel={close} onDone={save} busy={busy} />
      <div className="sheet-body">
        <Section title="Kết nối" footer={bot.connectedByName ? `Kết nối bởi ${bot.connectedByName}${bot.connectedAt ? ` lúc ${whenText(bot.connectedAt, clock())}` : ''}. Bot thuộc kho, mọi quản lý của kho đều dùng được.` : undefined}>
          <Group>
            <Cell icon="message" iconColor="green" title={bot.botName || 'Bot LINE'} sub={bot.basicId} />
            <Cell icon="link" iconColor={bot.webhookOk ? 'green' : 'orange'} title="Địa chỉ webhook" sub={bot.webhookUrl} detail={bot.webhookOk ? 'Đang chạy' : 'Chưa thông'} onClick={() => bot.webhookUrl && copy(bot.webhookUrl, ui)} />
            <Cell icon="key" iconColor="blue" title="Kết nối lại (đổi token)" chevron onClick={() => ui.sheet((c) => <ConnectSheet close={c} />)} />
          </Group>
        </Section>

        <Section title="Hạn mức tin tháng này" footer="Chỉ tin push mới tính hạn mức. Bot trả lời lệnh, nút bấm và nhắc ghép đều miễn phí.">
          <Group>
            <Cell icon="gauge" iconColor="green" title="Còn lại" detail={left === null ? '—' : `${left} / ${bot.quota?.limit ?? '—'}`} sub={bot.quota?.at ? `Cập nhật ${whenText(bot.quota.at, clock())}` : undefined} />
          </Group>
        </Section>

        <Section title="Push đặc biệt" footer="Mặc định tắt. Chỉ khi bật ở đây, bật ở nhóm, và chọn khi tạo yêu cầu thì bot mới push (tối đa 1 lần mỗi yêu cầu), lại phải còn đủ hạn mức + số tin dự trữ.">
          <Group>
            <ToggleCell title="Cho phép push đặc biệt" checked={push} onChange={setPush} />
            <div className="cell" style={{ ['--sep-inset' as string]: '16px' }}>
              <div className="cell-body">
                <div className="cell-title">Số tin dự trữ</div>
                <div className="cell-sub">Bot không bao giờ push vào phần này</div>
              </div>
              <input type="number" inputMode="numeric" min={0} max={500} value={reserve} onChange={(e) => setReserve(e.target.value)} style={{ width: 80, textAlign: 'right' }} />
            </div>
          </Group>
        </Section>

        <Section>
          <Group>
            <Cell icon="logout" iconColor="red" title="Ngắt kết nối bot" destructive onClick={disconnect} />
          </Group>
        </Section>
      </div>
    </>
  );
}

// ═════════════════════════ Thành viên & Ghi nhanh ═════════════════════════
function GroupsScreen() {
  const s = useSession();
  const ui = useUI();
  const [q, setQ] = useState('');
  const bot = useDoc<LineBotDoc>('lineBots', s.storeCode);
  const groups = useWatch<LineGroup>('lineGroups', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const members = useWatch<LineMember>('lineMembers', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const now = clock();
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return groups.data
      .filter((g) => g.active && (!k || g.name.toLowerCase().includes(k)))
      .sort((a, c) => (c.lastEventAt || 0) - (a.lastEventAt || 0));
  }, [groups.data, q]);
  const b = bot.data;
  return (
    <Page title="Nhóm LINE" headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm nhóm" /></div>}>
      {groups.loading ? (
        <SkeletonList rows={5} />
      ) : list.length ? (
        <Section footer="Xếp theo hoạt động gần nhất. Chạm vào nhóm để bật / tắt từng tính năng.">
          <Group>
            {list.map((g) => {
              const known = members.data.filter((m) => m.groups?.includes(g.groupId)).length;
              return (
                <Cell
                  key={g.id}
                  title={g.name}
                  sub={[g.memberCount ? `${g.memberCount} TV` : null, `bot biết ${known}`, g.lastEventAt ? whenText(g.lastEventAt, now) : null].filter(Boolean).join(' · ')}
                  trailing={g.pushEnabled ? <Pill sm color="purple">Push</Pill> : undefined}
                  chevron
                  onClick={b ? () => ui.sheet((close) => <GroupSheet close={close} group={g} bot={b} />) : undefined}
                />
              );
            })}
          </Group>
        </Section>
      ) : (
        <Empty icon="people" title={q ? 'Không thấy nhóm' : 'Chưa có nhóm nào'} text={q ? 'Thử tên khác.' : 'Thêm bot vào nhóm LINE của kho.'} />
      )}
    </Page>
  );
}

function MembersScreen() {
  const s = useSession();
  const [q, setQ] = useState('');
  const members = useWatch<LineMember>('lineMembers', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const list = useMemo(
    () =>
      members.data
        .filter((m) => !q || memberName(m).toLowerCase().includes(q.toLowerCase()) || m.lineName.toLowerCase().includes(q.toLowerCase()))
        .sort((a, c) => Number(!!c.uid) - Number(!!a.uid) || memberName(a).localeCompare(memberName(c), 'vi')),
    [members.data, q],
  );
  return (
    <Page title="Thành viên LINE" headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm tên" /></div>}>
      {members.loading ? (
        <SkeletonList rows={4} />
      ) : list.length ? (
        <Section footer="Bot ghi nhận thành viên khi họ nhắn hoặc bấm nút trong nhóm. Liên kết app: mỗi người chạm ảnh đại diện › Liên kết LINE (quản lý: tab Thêm › Liên kết LINE), lấy mã rồi gõ /lienket <mã> cho bot. Người đã liên kết nhận nhắc qua app (miễn phí) và hiện tên như trong app.">
          <Group>
            {list.map((m) => (
              <Cell
                key={m.id}
                leading={<Avatar name={memberName(m)} size={36} />}
                title={memberName(m)}
                sub={[m.appName ? `LINE: ${m.lineName}` : null, `${m.groups?.length || 0} nhóm`, m.lastSeen ? `thấy lần cuối ${whenText(m.lastSeen, clock())}` : null].filter(Boolean).join(' · ')}
                trailing={m.uid ? <Pill sm color="green" icon="link">App</Pill> : <Pill sm color="gray">Chưa liên kết</Pill>}
              />
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="people" title="Chưa có thành viên" text="Thành viên hiện ở đây khi họ nhắn trong nhóm có bot." />
      )}
    </Page>
  );
}

function NotesScreen() {
  const s = useSession();
  const ui = useUI();
  const [q, setQ] = useState('');
  const notes = useWatch<LineNote>('lineNotes', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const list = useMemo(() => notes.data.filter((n) => !q || n.text.toLowerCase().includes(q.toLowerCase()) || n.byName.toLowerCase().includes(q.toLowerCase())).sort((a, c) => c.createdAt - a.createdAt), [notes.data, q]);
  const remove = async (n: LineNote) => {
    if (!s.storeCode || !(await ui.confirm('Xoá ghi chú?', n.text, 'Xoá', true))) return;
    try {
      await deleteLineNote(s.storeCode, n.id);
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };
  return (
    <Page title="Ghi nhanh" headerExtra={<div style={{ padding: '0 16px', marginBottom: 8 }}><SearchBar value={q} onChange={setQ} placeholder="Tìm ghi chú" /></div>}>
      {notes.loading ? (
        <SkeletonList rows={3} />
      ) : list.length ? (
        <Section footer="Gõ /ghi <nội dung> trong nhóm hoặc chat riêng với bot. Vuốt sang trái để xoá.">
          <Group cards>
            {list.map((n) => (
              <SwipeRow key={n.id} actions={[{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => remove(n) }]}>
                <Cell icon="compose" iconColor="orange" title={<span style={{ whiteSpace: 'normal' }}>{n.text}</span>} sub={`${n.byName} · ${n.chatName || ''} · ${whenText(n.createdAt, clock())}`} />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      ) : (
        <Empty icon="compose" title="Chưa có ghi chú" text="Gõ /ghi <nội dung> trong nhóm có bot." />
      )}
    </Page>
  );
}

function CommandsSheet({ close }: { close: () => void }) {
  const groups: [string, [string, string][]][] = [
    [
      'Coupon PMH của kho',
      [
        ['tk · tk event · tk gv', 'Xem tồn kho, chạm sản phẩm để giữ mã 15 phút, rồi “Nhận mã” (hoặc “Không lấy”).'],
        ['📝 FORM MẪU LẤY PMH', 'Dòng “Loại PMH: <sản phẩm>” và “MĐH Áp dụng: <mã đơn>”: bot cấp mã (hoặc chờ duyệt).'],
        ['huy <mã | MĐH>', 'Trả mã về kho.'],
        ['<dán 1 mã>', 'Tra mã đã dùng chưa, ai dùng, lúc nào.'],
        ['DUYỆT · DUYỆT <MĐH>', 'Người duyệt cấp mã (khi tắt tự động duyệt).'],
        ['cp', 'Cú pháp xin mã của từng sản phẩm.'],
        ['(chuyển tiếp tin gộp) · csd · /tenloc', 'Chat riêng: lọc mã đứng tên bạn; csd = mã chưa dùng tháng này; /tenloc = thêm tên lọc.'],
      ],
    ],
    [
      'PMH từ admintnb.com (chat riêng)',
      [
        ['hd', 'Hướng dẫn lấy PMH từng bước.'],
        ['<mã đơn hàng>', 'Hiện các loại PMH, chạm một loại là có mã. Thêm tên hãng sau mã đơn để lọc.'],
        ['huy <mã đơn hàng>', 'Lấy sai loại: huỷ rồi chọn lại.'],
        ['csd', 'Các phiếu đã huỷ, chưa sử dụng.'],
        ['pmh', 'Bảng loại PMH và số phiếu còn.'],
      ],
    ],
    [
      'Yêu cầu & việc',
      [
        ['/yeucau <tiêu đề> 60 @người…', 'Yêu cầu có hạn (60 · 90p · 2h · 17:00 · hetngay). Không tag ai = mọi người bot biết.'],
        ['/xacnhan <nội dung> [hạn]', 'Chỉ cần bấm “Đã nhận”.'],
        ['/ds · /tiendo · /nhac · /dong [mã]', 'Yêu cầu đang mở · tiến độ · ai chưa phản hồi · đóng sớm.'],
        ['/viec <việc> [hạn] [@người]', 'Tạo việc trong app Nhắc việc.'],
        ['/xinphep <nội dung>', 'Xin quản lý duyệt bằng nút Duyệt / Từ chối.'],
      ],
    ],
    [
      'Khác',
      [
        ['/ghi <nội dung> · /ghi ds', 'Ghi nhanh, xem 10 ghi chú gần nhất.'],
        ['@tên-nhóm nội dung · /nhom vao | ra | ds', 'Gọi cả nhóm vai trò · vào / ra / xem nhóm.'],
        ['dsbc · tukhoa', 'Lệnh ảnh báo cáo / từ khoá của Chat BOT.'],
        ['/lienket <mã> · /thamgia · /id · /hd', 'Liên kết app · báo bot biết bạn · mã nhóm · mọi lệnh.'],
      ],
    ],
  ];
  return (
    <>
      <SheetHead title="Lệnh của bot" onDone={close} doneLabel="Xong" />
      <div className="sheet-body">
        {groups.map(([title, rows], i) => (
          <Section key={title} title={title} footer={i === groups.length - 1 ? 'Tiền tố / . ! # đều được, có dấu hay không dấu đều được. Trả lời yêu cầu bằng cách nhắn bình thường trong nhóm.' : undefined}>
            <Group>
              {rows.map(([cmd, desc]) => (
                <Cell key={cmd} title={<code style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700 }}>{cmd}</code>} sub={<span style={{ whiteSpace: 'normal' }}>{desc}</span>} />
              ))}
            </Group>
          </Section>
        ))}
      </div>
    </>
  );
}

// ═════════════════════════ Liên kết LINE (mọi người) ═════════════════════════
export function LineLinkSheet({ close }: { close: () => void }) {
  const s = useSession();
  const ui = useUI();
  const uid = s.profile?.uid || s.auth?.uid || null;
  const link = useDoc<LineLink>('lineLinks', uid);
  const [code, setCode] = useState<{ code: string; expiresAt: number; basicId: string | null; botName: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const issue = async () => {
    setBusy(true);
    try {
      setCode(await getLineLinkCode());
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const unlink = async () => {
    if (!(await ui.confirm('Bỏ liên kết LINE?', 'Bot sẽ hiện tên LINE thay vì tên trong app, và bạn không nhận nhắc qua app nữa.', 'Bỏ liên kết', true))) return;
    try {
      await unlinkLine();
      setCode(null);
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const linked = link.data && link.data.storeCode === s.storeCode ? link.data : null;
  const cmd = code ? `/lienket ${code.code}` : '';
  return (
    <>
      <SheetHead title="Liên kết LINE" onDone={close} doneLabel="Xong" />
      <div className="sheet-body">
        {link.loading ? (
          <SkeletonList rows={1} />
        ) : linked && !code ? (
          <Section footer="Bot hiện tên bạn như trong app. Khi có yêu cầu cần bạn phản hồi, app nhắc bạn (miễn phí) và bạn trả lời được ngay trong app.">
            <Group>
              <Cell icon="link" iconColor="green" title={`Đã liên kết: ${linked.lineName}`} sub={`Từ ${whenText(linked.linkedAt, clock())}`} />
              <Cell icon="xmark" iconColor="red" title="Bỏ liên kết" destructive onClick={unlink} />
            </Group>
          </Section>
        ) : code ? (
          <Section footer={`Gửi lệnh này cho bot ${code.botName || ''} trong chat riêng hoặc trong nhóm có bot, trước ${vnTime(code.expiresAt)}. Mã dùng một lần.`}>
            <div className="card" style={{ padding: 20, textAlign: 'center' }}>
              <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 32, fontWeight: 800, letterSpacing: 2 }}>{cmd}</div>
              {code.basicId && (
                <button className="btn block mt12" onClick={() => { void copy(cmd, ui, 'Đã sao chép lệnh, dán vào chat với bot'); openUrl(lineBotUrl(code.basicId!)); }}>
                  Sao chép & mở chat với bot
                </button>
              )}
              <button className="btn gray block mt8" onClick={() => copy(cmd, ui)}>
                Sao chép lệnh
              </button>
            </div>
          </Section>
        ) : (
          <Section footer="Liên kết để bot hiện đúng tên bạn, nhắc bạn qua app khi có yêu cầu cần phản hồi, và để bạn dùng /viec, /xinphep.">
            <div className="card" style={{ padding: 20, textAlign: 'center' }}>
              <Icon name="link" size={40} stroke={1.6} />
              <div style={{ fontWeight: 700, fontSize: 17, marginTop: 8 }}>Liên kết tài khoản LINE</div>
              <button className="btn block mt12" onClick={issue} disabled={busy}>
                {busy ? 'Đang tạo mã…' : 'Lấy mã liên kết'}
              </button>
            </div>
          </Section>
        )}
      </div>
    </>
  );
}
