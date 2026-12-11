// TEST CTKM — thao tác và tính toán phía app. Chấm điểm luôn do máy chủ làm (functions/src/quiz.ts).
import { api, type BatchOp } from './backend';
import { now, vnTime, dm } from './time';
import { isPending } from './schedule';
import type { Repeat } from './repeat';
import { notifyOps, type Actor } from './actions';
import { personGroup } from './constants';
import { encodeItems, isExcellent, isPassed, splitItems, totalPoints, DEFAULT_PASS_PCT } from '../../functions/src/quizGrade';
import type { Quiz, QuizAnswers, QuizAudience, QuizItem, QuizResult, UserProfile } from './types';

export { isExcellent, isPassed, DEFAULT_PASS_PCT };
export {
  parseQuizText,
  itemProblem,
  normText,
  blanksInText,
  questionStats,
  TRUE_FALSE,
  EXCELLENT_PCT,
  QUIZ_LIMITS,
  QUIZ_GRACE_MS,
  decodeItems,
} from '../../functions/src/quizGrade';

export interface QuizSettings {
  title: string;
  promo: string;
  images: string[];
  audience: QuizAudience;
  passPct: number;
  attemptsAllowed: number;
  timeLimitMin: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  openAt: number | null;
  dueAt: number | null;
  /** Lặp lại theo kỳ (null = không) và ngày đã tạo kỳ gần nhất */
  repeat?: Repeat | null;
  repeatDate?: string | null;
}

export const emptyAudience = (): QuizAudience => ({ all: true, groups: [], uids: [] });

/** Người được giao theo phạm vi chọn (chỉ người đang hoạt động; "Tất cả" trừ người tạo) */
export function resolveAssignees(a: QuizAudience, active: UserProfile[], creatorUid: string): string[] {
  const out = new Set<string>();
  for (const u of active) {
    if (u.status !== 'active') continue;
    if (a.all && u.uid !== creatorUid) out.add(u.uid);
    if (a.groups.includes(personGroup(u))) out.add(u.uid);
  }
  a.uids.forEach((u) => active.some((m) => m.uid === u && m.status === 'active') && out.add(u));
  return [...out];
}

export function audienceLabel(a: QuizAudience, nameOf: (uid: string) => string): string {
  if (a.all) return 'Tất cả nhân viên';
  const parts = [...a.groups];
  if (a.uids.length) parts.push(a.uids.length <= 2 ? a.uids.map(nameOf).join(', ') : `${a.uids.length} người`);
  return parts.join(' · ') || 'Chưa chọn người làm';
}

/** Lưu bài test (nháp hoặc đang mở) kèm câu hỏi + đáp án trong một lượt ghi */
export async function saveQuiz(params: { id?: string; storeCode: string; settings: QuizSettings; items: QuizItem[]; by: Actor; existing?: Quiz | null; assignees?: string[] }) {
  const { storeCode, settings: st, items, by, existing } = params;
  const id = params.id || existing?.id || api().newId();
  const t = now();
  const { questions } = splitItems(items);
  const status = existing?.status || 'draft';
  const data: Record<string, unknown> = {
    id,
    storeCode,
    title: st.title.trim().slice(0, 200),
    promo: st.promo.trim().slice(0, 5000),
    images: st.images.slice(0, 10),
    audience: st.audience,
    passPct: Math.round(Math.min(100, Math.max(1, st.passPct))),
    attemptsAllowed: Math.round(Math.min(20, Math.max(0, st.attemptsAllowed))),
    timeLimitMin: Math.round(Math.min(600, Math.max(0, st.timeLimitMin))),
    shuffleQuestions: st.shuffleQuestions,
    shuffleOptions: st.shuffleOptions,
    openAt: st.openAt,
    dueAt: st.dueAt,
    repeat: st.repeat ?? null,
    repeatDate: st.repeatDate ?? null,
    questionCount: questions.length,
    totalPoints: totalPoints(questions),
    status,
    assignees: status === 'draft' ? [] : params.assignees || existing?.assignees || [],
    createdBy: existing?.createdBy || by.uid,
    createdByName: existing?.createdByName || by.name,
    createdAt: existing?.createdAt || t,
    updatedAt: t,
  };
  const ops: BatchOp[] = [
    { type: 'set', col: 'quizzes', id, data, merge: true },
    { type: 'set', col: 'quizKeys', id, data: { id, storeCode, items: encodeItems(items) } },
  ];
  // Bài đang mở: báo cho người mới được thêm (bài còn hẹn giờ gửi: đến giờ máy chủ báo chung)
  if (existing && existing.status === 'open' && params.assignees) {
    const wasPending = isPending(existing.openAt, t);
    if (wasPending && !isPending(st.openAt, t)) {
      // Tắt hẹn giờ gửi: gửi ngay cho mọi người được giao
      data.reminded = { ...(existing.reminded || {}), open: true };
      ops.push(...notifyOps(params.assignees, storeCode, by, publishMsg(id, data as unknown as Quiz)));
    } else if (!isPending(st.openAt, t)) {
      const added = params.assignees.filter((u) => !existing.assignees.includes(u));
      if (added.length) ops.push(...notifyOps(added, storeCode, by, publishMsg(id, data as unknown as Quiz)));
    }
  }
  await api().batch(ops);
  return id;
}

function publishMsg(id: string, q: Pick<Quiz, 'title' | 'dueAt' | 'openAt' | 'questionCount' | 'timeLimitMin'>) {
  const bits = [`${q.questionCount} câu`];
  if (q.timeLimitMin) bits.push(`${q.timeLimitMin} phút`);
  if (q.dueAt) bits.push(`hạn ${vnTime(q.dueAt)} ${dm(q.dueAt)}`);
  return { title: `Bài test mới: ${q.title}`, body: bits.join(' · '), link: `quiz:${id}`, level: 'high' as const };
}

/** Mở bài test: chốt người được giao và báo cho họ (hẹn giờ gửi: chưa báo, đến giờ máy chủ báo và mở bài) */
export async function publishQuiz(q: Quiz, assignees: string[], by: Actor) {
  const t = now();
  const later = isPending(q.openAt, t + 60000);
  await api().batch([
    { type: 'update', col: 'quizzes', id: q.id, data: { status: 'open', assignees, publishedAt: t, updatedAt: t, closedAt: null, closedBy: null, reminded: {} } },
    ...(later ? [] : notifyOps(assignees, q.storeCode, by, publishMsg(q.id, q))),
  ]);
}

/** Gửi ngay bài test đang hẹn giờ: mở bài và báo người được giao luôn */
export async function releaseQuiz(q: Quiz, by: Actor) {
  const t = now();
  await api().batch([
    { type: 'update', col: 'quizzes', id: q.id, data: { openAt: null, updatedAt: t, 'reminded.open': true } },
    ...notifyOps(q.assignees, q.storeCode, by, publishMsg(q.id, { ...q, openAt: null })),
  ]);
}

export async function closeQuiz(q: Quiz, by: Actor) {
  await api().update('quizzes', q.id, { status: 'closed', closedAt: now(), closedBy: by.uid, updatedAt: now() });
}

/** Mở lại bài test đã kết thúc (gia hạn) */
export async function reopenQuiz(q: Quiz, dueAt: number | null) {
  await api().update('quizzes', q.id, { status: 'open', dueAt, closedAt: null, closedBy: null, updatedAt: now(), reminded: {} });
}

export async function deleteQuiz(q: Quiz) {
  await api().remove('quizzes', q.id);
}

/** Nhắc một nhóm người (chưa làm / không đạt) */
export async function nudgeQuiz(q: Quiz, uids: string[], by: Actor, kind: 'todo' | 'failed') {
  const title = kind === 'todo' ? `Nhắc làm bài test: ${q.title}` : `Làm lại bài test: ${q.title}`;
  const body =
    kind === 'todo'
      ? `Bạn chưa làm bài test.${q.dueAt ? ` Hạn chót ${vnTime(q.dueAt)} ${dm(q.dueAt)}.` : ''}`
      : `Kết quả chưa đạt ${q.passPct}%. Đọc lại nội dung CTKM và làm lại nhé.`;
  const ops = notifyOps(uids, q.storeCode, by, { title, body, link: `quiz:${q.id}`, level: 'high' });
  for (let i = 0; i < ops.length; i += 450) await api().batch(ops.slice(i, i + 450));
}

// ---------------- Làm bài ----------------

export interface SubmitResult {
  attemptId: string;
  score: number;
  total: number;
  pct: number;
  passed: boolean;
  excellent: boolean;
  correct: Record<string, boolean>;
  bestPct: number;
  attempts: number;
  attemptsLeft: number | null;
  auto: boolean;
  durationMs: number;
}

export const startQuiz = (quizId: string) =>
  api().call<{ attemptId: string | null; serverNow: number; resumed?: boolean; finalized?: SubmitResult }>('quizStart', { quizId });
export const submitQuiz = (attemptId: string, answers: QuizAnswers) => api().call<SubmitResult>('quizSubmit', { attemptId, answers });
export const reviewQuiz = (quizId: string) =>
  api().call<{ key: Record<string, { correct?: string[]; blanks?: string[][]; explain?: string }> }>('quizReview', { quizId });

export async function saveAttemptDraft(attemptId: string, d: { answers: QuizAnswers; cursor: number; flagged: string[]; leftApp: number }) {
  await api().update('quizAttempts', attemptId, { ...d, savedAt: now() });
}

/** Lỗi từ máy chủ: lấy câu tiếng Việt (bỏ tiền tố kỹ thuật) */
export function quizErrorText(e: unknown): string {
  const msg = String((e as { message?: string })?.message || '');
  if (/network|unavailable|failed to fetch|deadline/i.test(msg)) return 'Mất kết nối mạng. Kiểm tra mạng rồi thử lại.';
  return msg.replace(/^(FirebaseError|functions\/[\w-]+)[:\s]*/i, '').trim() || 'Có lỗi, thử lại sau.';
}

// ---------------- Trạng thái, thống kê ----------------

export type MyQuizState = 'upcoming' | 'todo' | 'doing' | 'passed' | 'failed' | 'missed';

export function myQuizState(q: Quiz, r: QuizResult | undefined, t = now()): MyQuizState {
  const done = (r?.attempts || 0) > 0;
  if (done) return isPassed(r?.bestPct, q.passPct) ? 'passed' : 'failed';
  if (r?.active && q.status === 'open') return 'doing';
  if (q.status !== 'open' || (q.dueAt && t >= q.dueAt)) return 'missed';
  if (q.openAt && t < q.openAt) return 'upcoming';
  return 'todo';
}

export const quizEnded = (q: Quiz, t = now()) => q.status === 'closed' || (!!q.dueAt && t >= q.dueAt);

/** Còn được làm (lần đầu hoặc làm lại) */
export function canTake(q: Quiz, r: QuizResult | undefined, t = now()): boolean {
  if (q.status !== 'open' || (q.dueAt && t >= q.dueAt) || (q.openAt && t < q.openAt)) return false;
  if (r?.active) return true;
  return !q.attemptsAllowed || (r?.attempts || 0) < q.attemptsAllowed;
}

/** Bài test nhân viên cần làm (Hôm nay, số trên nút) */
export function quizzesToDo(quizzes: Quiz[], results: QuizResult[], uid: string, t = now()): Quiz[] {
  const byQuiz = new Map(results.filter((r) => r.uid === uid).map((r) => [r.quizId, r]));
  return quizzes.filter((q) => q.status === 'open' && q.assignees.includes(uid) && ['todo', 'doing'].includes(myQuizState(q, byQuiz.get(q.id), t)));
}

export interface QuizPersonRow {
  user: UserProfile;
  result?: QuizResult;
  state: 'passed' | 'failed' | 'todo' | 'doing';
}

export interface QuizSummary {
  assigned: number;
  done: number;
  passed: number;
  failed: number;
  todo: number;
  excellent: number;
  avgPct: number | null;
  rows: QuizPersonRow[];
}

export function quizSummary(q: Quiz, results: QuizResult[], byUid: (u: string) => UserProfile | undefined, group?: string | null): QuizSummary {
  const map = new Map(results.filter((r) => r.quizId === q.id).map((r) => [r.uid, r]));
  const rows: QuizPersonRow[] = [];
  for (const uid of q.assignees) {
    const user = byUid(uid);
    if (!user || user.status !== 'active') continue;
    if (group && personGroup(user) !== group) continue;
    const r = map.get(uid);
    const done = (r?.attempts || 0) > 0;
    rows.push({ user, result: r, state: done ? (isPassed(r?.bestPct, q.passPct) ? 'passed' : 'failed') : r?.active ? 'doing' : 'todo' });
  }
  const doneRows = rows.filter((x) => x.state === 'passed' || x.state === 'failed');
  const pcts = doneRows.map((x) => x.result?.bestPct || 0);
  return {
    assigned: rows.length,
    done: doneRows.length,
    passed: rows.filter((x) => x.state === 'passed').length,
    failed: rows.filter((x) => x.state === 'failed').length,
    todo: rows.filter((x) => x.state === 'todo' || x.state === 'doing').length,
    excellent: doneRows.filter((x) => isExcellent(x.result?.bestPct)).length,
    avgPct: pcts.length ? Math.round(pcts.reduce((s, x) => s + x, 0) / pcts.length) : null,
    rows,
  };
}

/** Thời gian làm bài: "4 phút 05 giây" */
export function fmtSpent(ms?: number | null): string {
  if (ms == null) return '';
  const s = Math.round(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m ? `${m} phút ${String(r).padStart(2, '0')} giây` : `${r} giây`;
}

/** Đồng hồ đếm ngược: "09:58" hoặc "1:05:00" */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
}

/** Báo cáo chép gửi Zalo */
export function quizReportText(q: Quiz, sum: QuizSummary, storeName?: string, group?: string | null): string {
  const L: string[] = [];
  L.push(`KẾT QUẢ BÀI TEST: ${q.title.toUpperCase()}`);
  if (storeName) L.push(storeName + (group ? ` · ${group}` : ''));
  else if (group) L.push(group);
  if (q.dueAt) L.push(`Hạn: ${vnTime(q.dueAt)} ${dm(q.dueAt)}`);
  L.push('');
  L.push(`• Đã làm: ${sum.done}/${sum.assigned}`);
  L.push(`• Đạt (≥ ${q.passPct}%): ${sum.passed}${sum.excellent ? ` (xuất sắc ${sum.excellent})` : ''}`);
  L.push(`• Không đạt: ${sum.failed}`);
  L.push(`• Chưa làm: ${sum.todo}`);
  if (sum.avgPct != null) L.push(`• Điểm trung bình: ${sum.avgPct}%`);
  const failed = sum.rows.filter((r) => r.state === 'failed').sort((a, b) => (a.result?.bestPct || 0) - (b.result?.bestPct || 0));
  const todo = sum.rows.filter((r) => r.state === 'todo' || r.state === 'doing');
  if (failed.length) {
    L.push('', `KHÔNG ĐẠT (${failed.length})`);
    failed.forEach((r, i) => L.push(`${i + 1}. ${r.user.fullName}: ${r.result?.bestPct ?? 0}%`));
  }
  if (todo.length) {
    L.push('', `CHƯA LÀM (${todo.length})`);
    todo.forEach((r, i) => L.push(`${i + 1}. ${r.user.fullName}`));
  }
  const top = sum.rows
    .filter((r) => r.state === 'passed')
    .sort((a, b) => (b.result?.bestPct || 0) - (a.result?.bestPct || 0) || (a.result?.bestDurationMs || 0) - (b.result?.bestDurationMs || 0))
    .slice(0, 5);
  if (top.length) {
    L.push('', 'LÀM TỐT NHẤT');
    top.forEach((r, i) => L.push(`${i + 1}. ${r.user.fullName}: ${r.result?.bestPct}%`));
  }
  return L.join('\n');
}
