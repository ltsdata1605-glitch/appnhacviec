// Bot LINE Kho: kiểu dữ liệu và các hàm gọi Cloud Functions trong functions/src/lineBot (docs/BOT-LINE.md).
// Chỉ dùng gói miễn phí của LINE: bot trả lời ngay khi có người nhắn / bấm nút; push là tính năng đặc biệt, mặc định tắt.
import { api } from './backend';

export interface LineBotDoc {
  storeCode: string;
  connected: boolean;
  botName?: string;
  basicId?: string;
  pictureUrl?: string | null;
  webhookUrl?: string;
  webhookOk?: boolean;
  pushEnabled?: boolean;
  quotaReserve?: number;
  quota?: { limit: number | null; used: number | null; at: number } | null;
  connectedByName?: string;
  connectedAt?: number;
  lastEventAt?: number;
  /** Hộp triển khai: khoá Claude của kho (khoá thật chỉ ở máy chủ) */
  ai?: { enabled?: boolean; keyHint?: string | null; updatedAt?: number; updatedByName?: string } | null;
  aiUsage?: { month?: string; vnd?: number; runs?: number } | null;
}

export interface LineGroupFeatures {
  requests: boolean;
  ack: boolean;
  tasks: boolean;
  approvals: boolean;
  notes: boolean;
  nudge: boolean;
  managersOnly: boolean;
  /** Tự thu: bot lưu tin của nhóm để AI lọc thành nháp triển khai (mặc định tắt) */
  capture: boolean;
  /** Chỉ trò chuyện / khen khi được tag bot (lệnh, PMH, từ khoá, thẻ yêu cầu vẫn chạy) */
  tagOnly: boolean;
  /** Khen ghi nhận khi có người báo kết quả bán hàng (chữ hoặc ảnh) + trả lời khi gọi "bot ơi …" */
  praise: boolean;
  /** PMH / Coupon (chuyển từ Bot LINE PMH của Dashboard YCX) */
  pmhStock: boolean;
  pmhIssue: boolean;
  pmhCancel: boolean;
  pmhLookup: boolean;
  pmhFilter: boolean;
  /** Chat BOT: trả lời theo thư viện từ khoá */
  keywords: boolean;
  /** Nhóm vai trò: /nhom, @tên-nhóm */
  tagGroups: boolean;
}
export const DEFAULT_FEATURES: LineGroupFeatures = {
  requests: true,
  ack: true,
  tasks: true,
  approvals: true,
  notes: true,
  nudge: true,
  managersOnly: false,
  praise: true,
  pmhStock: true,
  pmhIssue: true,
  pmhCancel: true,
  pmhLookup: true,
  pmhFilter: true,
  keywords: true,
  tagGroups: true,
  capture: false,
  tagOnly: true,
};

export interface LineGroup {
  id: string;
  storeCode: string;
  groupId: string;
  chatType: 'group' | 'room';
  name: string;
  active: boolean;
  features?: Partial<LineGroupFeatures>;
  pushEnabled?: boolean;
  memberCount?: number | null;
  activeUntil?: number;
  lastEventAt?: number;
}

export interface LineMember {
  id: string;
  storeCode: string;
  lineUserId: string;
  lineName: string;
  uid?: string | null;
  appName?: string | null;
  groups?: string[];
  lastSeen?: number;
}
export const memberName = (m: Pick<LineMember, 'appName' | 'lineName'>) => m.appName || m.lineName || 'Thành viên';

export interface LineTarget {
  key: string;
  name: string;
  uid?: string | null;
}
export interface LineAnswer {
  name: string;
  read?: number;
  replied?: number;
  text?: string;
  late?: boolean;
  via?: 'line' | 'app';
  uid?: string | null;
}
export interface LineRequest {
  id: string;
  code: string;
  storeCode: string;
  groupId: string;
  groupName?: string;
  mode: 'reply' | 'ack';
  title: string;
  body: string;
  deadline: number;
  durationMin?: number | null;
  openedAt?: number;
  createdAt: number;
  createdByKey: string;
  createdByName: string;
  createdByUid?: string | null;
  targets: LineTarget[];
  targetUids: string[];
  openAudience?: boolean;
  answers: Record<string, LineAnswer>;
  status: 'draft' | 'open' | 'closed' | 'cancelled';
  /** Mẫu thẻ gửi được vào nhiều nhóm (tạo từ Hộp triển khai) */
  multi?: boolean;
  draftId?: string | null;
  parentId?: string | null;
  push?: boolean;
  reminded?: { appBefore?: number; appAfter?: number; nudgeBefore?: number; nudgeAfter?: number; pushBefore?: number; pushSkip?: string };
  closedAt?: number | null;
  closedByName?: string | null;
}

export interface LineApproval {
  id: string;
  code: string;
  storeCode: string;
  body: string;
  requesterName: string;
  requesterUid?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  decidedByName?: string | null;
  decidedAt?: number | null;
  log?: { at: number; who: string; action: string }[];
  createdAt: number;
}

export interface LineNote {
  id: string;
  storeCode: string;
  chatName?: string;
  text: string;
  byName: string;
  createdAt: number;
}

export interface LineLink {
  uid: string;
  storeCode: string;
  lineUserId: string;
  lineName: string;
  linkedAt: number;
}

// ───────── Hộp triển khai (functions/src/lineBot/digest.ts) ─────────
export type DraftCategory = 'campaign' | 'policy' | 'process' | 'notice' | 'rules' | 'forms';
export interface DraftSource {
  n: number;
  kind: 'text' | 'image' | 'file';
  text?: string;
  url?: string | null;
  path?: string | null;
  mime?: string | null;
  fileName?: string | null;
  byName: string;
  chatName: string;
  at: number;
}
export interface FactFlag {
  value: string;
  level: 'missing' | 'image';
}
export interface LineDraft {
  id: string;
  storeCode: string;
  day: string;
  status: 'draft' | 'approved' | 'discarded';
  kind: 'post' | 'task';
  category: DraftCategory;
  title: string;
  summary: string;
  actions: string[];
  dueAt: number | null;
  audience: 'all' | 'staff' | 'pg' | 'manager';
  brand: string | null;
  imageText: string;
  sources: DraftSource[];
  flags: FactFlag[];
  duplicateOf: { id: string; title: string } | null;
  model: string;
  chatName: string;
  src: 'dm' | 'group';
  createdAt: number;
  updatedAt: number;
  reread?: boolean;
  aiError?: string | null;
  approved?: { type: 'post' | 'task'; id: string; byName: string; at: number } | null;
  discardedByName?: string | null;
  shareCode?: string | null;
}
export const modelLabel = (m: string) => (m.includes('sonnet') ? 'Claude Sonnet 5.5' : m.includes('haiku') ? 'Claude Haiku 5.5' : 'Chưa qua AI');

// ───────── Trạng thái phản hồi (giống functions/src/lineBot/core.ts) ─────────
const answerKey = (key: string) => key.replace(/[.\/\[\]*`~]/g, '_');
export type ReplyStatus = 'pending' | 'read' | 'replied';
export function statusOf(r: Pick<LineRequest, 'answers' | 'mode'>, key: string): ReplyStatus {
  const a = r.answers?.[answerKey(key)];
  if (!a) return 'pending';
  if (a.replied || (r.mode === 'ack' && a.read)) return 'replied';
  return a.read ? 'read' : 'pending';
}
export interface ProgressRow {
  key: string;
  name: string;
  status: ReplyStatus;
  answer?: LineAnswer;
  extra?: boolean; // người ngoài danh sách đã phản hồi
}
export function progressRows(r: LineRequest): ProgressRow[] {
  const rows: ProgressRow[] = [];
  const seen = new Set<string>();
  for (const t of r.targets) {
    const k = answerKey(t.key);
    seen.add(k);
    rows.push({ key: k, name: t.name, status: statusOf(r, t.key), answer: r.answers?.[k] });
  }
  for (const [k, a] of Object.entries(r.answers || {})) {
    if (seen.has(k)) continue;
    rows.push({ key: k, name: a.name, status: a.replied || (r.mode === 'ack' && a.read) ? 'replied' : a.read ? 'read' : 'pending', answer: a, extra: true });
  }
  return rows;
}
export function progressOf(r: LineRequest) {
  const rows = progressRows(r);
  const done = rows.filter((x) => x.status === 'replied').length;
  const total = r.openAudience ? rows.length : r.targets.length;
  return { rows, done, total, read: rows.filter((x) => x.status === 'read').length, pending: rows.filter((x) => x.status === 'pending').length };
}

/** Kết quả dạng chữ để dán vào Zalo / LINE / Excel */
export function resultText(r: LineRequest): string {
  const { rows, done, total } = progressOf(r);
  const label = (s: ReplyStatus) => (s === 'replied' ? (r.mode === 'ack' ? 'Đã xác nhận' : 'Đã trả lời') : s === 'read' ? 'Đã đọc' : 'Chưa phản hồi');
  return [
    `${r.title} (mã ${r.code}) — ${done}/${total}`,
    ...rows.map((x, i) => `${i + 1}. ${x.name}: ${label(x.status)}${x.answer?.text ? ` — ${x.answer.text.replace(/\n/g, ' / ')}` : ''}${x.answer?.late ? ' (trễ)' : ''}`),
  ].join('\n');
}

/** Mở LINE với sẵn nội dung để chọn nhóm và gửi (dùng gửi "/gui MÃ" — bot trả thẻ miễn phí) */
export const lineShareUrl = (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;
/** Mở chat riêng với bot, tin điền sẵn, người dùng chỉ bấm gửi */
export const lineOaUrl = (basicId: string, text: string) => `https://line.me/R/oaMessage/${encodeURIComponent(basicId)}/?${encodeURIComponent(text)}`;

export const quotaLeft = (b: LineBotDoc | null | undefined) =>
  b?.quota && b.quota.limit !== null && b.quota.used !== null ? Math.max(0, b.quota.limit - b.quota.used) : null;

// ───────── Gọi máy chủ ─────────
const scope = (storeCode: string | null | undefined) => (storeCode ? { storeCode } : {});

export const connectLineBot = (storeCode: string, token: string, secret: string) =>
  api().call<{ botName: string; basicId: string; webhookUrl: string; webhookOk: boolean; webhookDetail: string | null }>('lineBotConnect', { ...scope(storeCode), token, secret });
export const disconnectLineBot = (storeCode: string) => api().call<{ ok: boolean }>('lineBotDisconnect', scope(storeCode));
export const refreshLineBot = (storeCode: string) =>
  api().call<{ quota: { limit: number | null; used: number | null }; webhookOk: boolean; webhookDetail: string | null }>('lineBotRefresh', scope(storeCode));
export const updateLineBotSettings = (storeCode: string, patch: { pushEnabled?: boolean; quotaReserve?: number }) =>
  api().call<{ ok: boolean }>('lineBotSettings', { ...scope(storeCode), ...patch });
export const updateLineGroup = (storeCode: string, groupId: string, patch: { features?: Partial<LineGroupFeatures>; pushEnabled?: boolean; name?: string }) =>
  api().call<{ ok: boolean }>('lineGroupUpdate', { ...scope(storeCode), groupId, ...patch });

export interface DraftInput {
  groupId: string;
  title: string;
  body: string;
  mode: 'reply' | 'ack';
  targets: string[];
  durationMin?: number | null;
  deadline?: number | null;
  push?: boolean;
  sendNow?: boolean;
}
export const createLineDraft = (storeCode: string, input: DraftInput) =>
  api().call<{ id: string; code: string; sent: boolean; reason?: string; cost?: number | null }>('lineRequestDraft', { ...scope(storeCode), ...input });
export const closeLineRequest = (storeCode: string, id: string, cancel = false) => api().call<{ ok: boolean }>('lineRequestClose', { ...scope(storeCode), id, cancel });
export const respondLineRequest = (id: string, text?: string) => api().call<{ changed: boolean }>('lineRequestRespond', { id, text: text || '' });
export const getLineLinkCode = () => api().call<{ code: string; expiresAt: number; basicId: string | null; botName: string | null }>('lineLinkCode');
export const unlinkLine = () => api().call<{ ok: boolean }>('lineUnlink');
export const decideLineApproval = (storeCode: string, id: string, decision: 'ok' | 'no') => api().call<{ ok: boolean }>('lineApprovalDecide', { ...scope(storeCode), id, decision });
export const deleteLineNote = (storeCode: string, id: string) => api().call<{ ok: boolean }>('lineNoteDelete', { ...scope(storeCode), id });

export const setLineAi = (storeCode: string, input: { apiKey?: string; enabled?: boolean; clear?: boolean }) => api().call<{ ok: boolean }>('lineAiSettings', { ...scope(storeCode), ...input });
export const rereadDraft = (storeCode: string, id: string) => api().call<{ ok: boolean; flags: number }>('lineDraftReread', { ...scope(storeCode), id });
export const setDraftStatus = (storeCode: string, id: string, action: 'approve' | 'discard' | 'restore', ref?: { type: 'post' | 'task'; id: string }) =>
  api().call<{ ok: boolean }>('lineDraftSet', { ...scope(storeCode), id, action, type: ref?.type, refId: ref?.id });
export const shareDraft = (storeCode: string, id: string, input: { title?: string; body?: string; deadline?: number | null } = {}) =>
  api().call<{ code: string; deadline: number }>('lineDraftShare', { ...scope(storeCode), id, ...input });

export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : '';
  return m && !/internal/i.test(m) ? m : 'Có lỗi, thử lại sau';
}

export const DURATION_CHOICES: { min: number | 'eod'; label: string }[] = [
  { min: 30, label: '30 phút' },
  { min: 60, label: '1 giờ' },
  { min: 120, label: '2 giờ' },
  { min: 240, label: '4 giờ' },
  { min: 'eod', label: 'Hết ngày' },
];
