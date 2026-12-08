/**
 * TEST CTKM — phần máy chủ:
 * - quizStart: mở / làm tiếp lượt làm bài. Đề riêng cho từng người (xáo câu, xáo phương án), giờ bắt đầu lấy theo máy chủ.
 * - quizSubmit: chấm điểm trên máy chủ (đáp án không bao giờ gửi xuống máy người làm trước khi bài test kết thúc).
 * - quizReview: xem đáp án, giải thích sau khi bài test kết thúc hoặc quá hạn.
 * - quizTick (mỗi 5 phút): nhắc trước hạn 2 giờ, báo bài test đã mở, tự đóng khi đến hạn, tự nộp bài hết giờ.
 * - onQuizWritten: khi đóng bài test thì nộp hộ các bài đang làm, báo kết quả cho người tạo và người đã làm;
 *   khi xoá bài test thì xoá đáp án, lượt làm, kết quả.
 */
import { randomInt } from 'node:crypto';
import { getFirestore, type DocumentReference, type Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { logger } from 'firebase-functions/v2';
import {
  attemptQuestions,
  gradeQuiz,
  isExcellent,
  isPassed,
  splitItems,
  decodeItems,
  QUIZ_GRACE_MS,
  QUIZ_LIMITS,
  type QuizAnswers,
  type QuizQuestion,
  type QuizQuestionResult,
} from './quizGrade';

const REGION = { region: 'asia-southeast1' };
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const REMIND_BEFORE_MS = 2 * 3600_000;

interface QuizDoc {
  storeCode: string;
  title: string;
  status: 'draft' | 'open' | 'closed';
  assignees?: string[];
  passPct?: number;
  attemptsAllowed?: number;
  timeLimitMin?: number;
  questionCount?: number;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  openAt?: number | null;
  dueAt?: number | null;
  publishedAt?: number | null;
  createdBy?: string;
  reminded?: { before?: boolean; open?: boolean };
}
interface AttemptDoc {
  id: string;
  quizId: string;
  storeCode: string;
  uid: string;
  n: number;
  questions: QuizQuestion[];
  startedAt: number;
  deadlineAt: number | null;
  answers?: QuizAnswers;
  leftApp?: number;
  submittedAt?: number | null;
}
interface ResultDoc {
  quizId: string;
  storeCode: string;
  uid: string;
  attempts?: number;
  started?: number;
  active?: string | null;
  bestPct?: number | null;
  bestScore?: number;
  bestAttempt?: string;
  bestDurationMs?: number;
  leftApp?: number;
}
interface User {
  uid: string;
  fullName?: string;
  role?: string;
  status?: string;
  storeCode?: string;
  permissions?: Record<string, boolean>;
}

const db = () => getFirestore();
const isMgr = (u: User) => u.role === 'manager' || !!u.permissions?.deputy;

async function activeUser(uid: string | undefined): Promise<User> {
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const snap = await db().doc(`users/${uid}`).get();
  const u = snap.data() as User | undefined;
  if (!u || u.status !== 'active' || !u.storeCode) throw new HttpsError('permission-denied', 'Tài khoản chưa được duyệt');
  return { ...u, uid };
}

const idOf = (data: unknown, field: string): string => {
  const v = String((data as Record<string, unknown> | null)?.[field] ?? '');
  if (!ID_RE.test(v)) throw new HttpsError('invalid-argument', 'Mã không hợp lệ');
  return v;
};

/** Câu trả lời gửi lên: chỉ giữ câu có trong đề, giới hạn độ dài */
function cleanAnswers(raw: unknown, questions: QuizQuestion[]): QuizAnswers {
  const out: QuizAnswers = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const q of questions) {
    const v = src[q.id];
    if (!Array.isArray(v)) continue;
    out[q.id] = v.slice(0, Math.max(QUIZ_LIMITS.options, QUIZ_LIMITS.blanks)).map((x) => String(x ?? '').slice(0, QUIZ_LIMITS.answer));
  }
  return out;
}

async function keyOf(quizId: string, tx?: Transaction) {
  const ref = db().doc(`quizKeys/${quizId}`);
  const snap = tx ? await tx.get(ref) : await ref.get();
  return splitItems(decodeItems(snap.get('items')));
}

const okFlags = (pq: Record<string, QuizQuestionResult>) => Object.fromEntries(Object.entries(pq).map(([k, v]) => [k, v.ok]));

export interface SubmitSummary {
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

/**
 * Nộp một lượt (trong transaction). Quá hạn giờ thì chấm phần đã lưu trên máy chủ, bỏ qua câu trả lời gửi muộn.
 * Kết quả chung giữ lượt điểm cao nhất (bằng điểm thì lượt nhanh hơn).
 */
async function finalize(tx: Transaction, attRef: DocumentReference, att: AttemptDoc, quiz: QuizDoc, sent: QuizAnswers | null, now: number, auto: boolean): Promise<SubmitSummary> {
  const resRef = db().doc(`quizResults/${att.quizId}_${att.uid}`);
  const [resSnap, { key }] = await Promise.all([tx.get(resRef), keyOf(att.quizId, tx)]);
  const res = (resSnap.data() || {}) as Partial<ResultDoc>;
  const late = !!att.deadlineAt && now > att.deadlineAt + QUIZ_GRACE_MS;
  const answers = !late && sent ? sent : att.answers || {};
  const g = gradeQuiz(att.questions, key, answers);
  const end = att.deadlineAt ? Math.min(now, att.deadlineAt) : now;
  const durationMs = Math.max(0, end - att.startedAt);
  const attempts = (res.attempts || 0) + 1;
  const better = res.bestPct == null || g.pct > res.bestPct || (g.pct === res.bestPct && durationMs < (res.bestDurationMs ?? Infinity));
  tx.update(attRef, {
    answers,
    submittedAt: now,
    score: g.score,
    total: g.total,
    pct: g.pct,
    perQuestion: g.perQuestion,
    durationMs,
    auto: auto || late,
  });
  const resData: Record<string, unknown> = {
    quizId: att.quizId,
    storeCode: att.storeCode,
    uid: att.uid,
    attempts,
    started: Math.max(res.started || 0, att.n),
    active: null,
    lastPct: g.pct,
    lastAt: now,
    leftApp: (res.leftApp || 0) + (att.leftApp || 0),
    firstAt: (res as { firstAt?: number }).firstAt || now,
    updatedAt: now,
  };
  if (better) Object.assign(resData, { bestPct: g.pct, bestScore: g.score, total: g.total, bestAttempt: att.id, bestDurationMs: durationMs, bestLeftApp: att.leftApp || 0 });
  tx.set(resRef, resData, { merge: true });
  const allowed = quiz.attemptsAllowed || 0;
  return {
    attemptId: att.id,
    score: g.score,
    total: g.total,
    pct: g.pct,
    passed: isPassed(g.pct, quiz.passPct),
    excellent: isExcellent(g.pct),
    correct: okFlags(g.perQuestion),
    bestPct: better ? g.pct : (res.bestPct ?? g.pct),
    attempts,
    attemptsLeft: allowed > 0 ? Math.max(0, allowed - attempts) : null,
    auto: auto || late,
    durationMs,
  };
}

const cryptoRand = () => randomInt(0, 2 ** 32) / 2 ** 32;

/** Bắt đầu hoặc làm tiếp bài test */
export const quizStart = onCall(REGION, async (req) => {
  const me = await activeUser(req.auth?.uid);
  const quizId = idOf(req.data, 'quizId');
  const quizRef = db().doc(`quizzes/${quizId}`);
  return db().runTransaction(async (tx) => {
    const now = Date.now();
    const qs = await tx.get(quizRef);
    const quiz = qs.data() as QuizDoc | undefined;
    if (!quiz || quiz.storeCode !== me.storeCode || !(quiz.assignees || []).includes(me.uid)) throw new HttpsError('not-found', 'Bạn không có bài test này');
    const resRef = db().doc(`quizResults/${quizId}_${me.uid}`);
    const resSnap = await tx.get(resRef);
    const res = (resSnap.data() || {}) as Partial<ResultDoc>;
    // Đang làm dở: làm tiếp (hết giờ thì nộp hộ phần đã lưu)
    if (res.active) {
      const attRef = db().doc(`quizAttempts/${res.active}`);
      const attSnap = await tx.get(attRef);
      const att = attSnap.data() as AttemptDoc | undefined;
      if (att && !att.submittedAt) {
        const expired = (att.deadlineAt && now > att.deadlineAt + QUIZ_GRACE_MS) || quiz.status !== 'open';
        if (!expired) return { attemptId: att.id, serverNow: now, resumed: true };
        const summary = await finalize(tx, attRef, att, quiz, null, now, true);
        return { attemptId: null, serverNow: now, finalized: summary };
      }
    }
    if (quiz.status !== 'open') throw new HttpsError('failed-precondition', 'Bài test đã kết thúc');
    if (quiz.openAt && now < quiz.openAt) throw new HttpsError('failed-precondition', 'Bài test chưa mở');
    if (quiz.dueAt && now >= quiz.dueAt) throw new HttpsError('failed-precondition', 'Bài test đã hết hạn');
    const used = res.attempts || 0;
    if ((quiz.attemptsAllowed || 0) > 0 && used >= (quiz.attemptsAllowed || 0)) throw new HttpsError('failed-precondition', 'Bạn đã hết lượt làm bài');
    const { questions } = await keyOf(quizId, tx);
    if (!questions.length) throw new HttpsError('failed-precondition', 'Bài test chưa có câu hỏi');
    const n = Math.max(res.started || 0, used) + 1;
    const attemptId = `${quizId}_${me.uid}_${n}`;
    const limit = (quiz.timeLimitMin || 0) * 60_000;
    let deadlineAt: number | null = limit ? now + limit : null;
    if (quiz.dueAt) deadlineAt = deadlineAt ? Math.min(deadlineAt, quiz.dueAt) : quiz.dueAt;
    tx.set(db().doc(`quizAttempts/${attemptId}`), {
      id: attemptId,
      quizId,
      storeCode: quiz.storeCode,
      uid: me.uid,
      name: me.fullName || '',
      n,
      questions: attemptQuestions(questions, { shuffleQuestions: !!quiz.shuffleQuestions, shuffleOptions: !!quiz.shuffleOptions }, cryptoRand),
      startedAt: now,
      deadlineAt,
      timeLimitMs: limit || null,
      answers: {},
      cursor: 0,
      flagged: [],
      leftApp: 0,
      savedAt: now,
      submittedAt: null,
    });
    tx.set(resRef, { quizId, storeCode: quiz.storeCode, uid: me.uid, attempts: used, started: n, active: attemptId, updatedAt: now }, { merge: true });
    return { attemptId, serverNow: now, resumed: false };
  });
});

/** Nộp bài: máy chủ chấm điểm */
export const quizSubmit = onCall(REGION, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Cần đăng nhập');
  const attemptId = idOf(req.data, 'attemptId');
  const attRef = db().doc(`quizAttempts/${attemptId}`);
  return db().runTransaction(async (tx) => {
    const now = Date.now();
    const snap = await tx.get(attRef);
    const att = snap.data() as (AttemptDoc & { score?: number; total?: number; pct?: number; perQuestion?: Record<string, QuizQuestionResult>; durationMs?: number; auto?: boolean }) | undefined;
    if (!att || att.uid !== uid) throw new HttpsError('not-found', 'Không tìm thấy bài làm');
    const quiz = (await tx.get(db().doc(`quizzes/${att.quizId}`))).data() as QuizDoc | undefined;
    if (!quiz) throw new HttpsError('not-found', 'Bài test đã bị xoá');
    if (att.submittedAt) {
      // Bấm nộp hai lần (mạng chập chờn): trả lại kết quả đã chấm
      const res = (await tx.get(db().doc(`quizResults/${att.quizId}_${uid}`))).data() as ResultDoc | undefined;
      const allowed = quiz.attemptsAllowed || 0;
      return {
        attemptId,
        score: att.score || 0,
        total: att.total || 0,
        pct: att.pct || 0,
        passed: isPassed(att.pct, quiz.passPct),
        excellent: isExcellent(att.pct),
        correct: okFlags(att.perQuestion || {}),
        bestPct: res?.bestPct ?? att.pct ?? 0,
        attempts: res?.attempts || 1,
        attemptsLeft: allowed > 0 ? Math.max(0, allowed - (res?.attempts || 1)) : null,
        auto: !!att.auto,
        durationMs: att.durationMs || 0,
      } satisfies SubmitSummary;
    }
    const sent = cleanAnswers((req.data as { answers?: unknown })?.answers, att.questions);
    return finalize(tx, attRef, att, quiz, sent, now, false);
  });
});

/** Đáp án và giải thích: quản lý xem bất cứ lúc nào; người làm xem khi bài test đã kết thúc hoặc quá hạn */
export const quizReview = onCall(REGION, async (req) => {
  const me = await activeUser(req.auth?.uid);
  const quizId = idOf(req.data, 'quizId');
  const quiz = (await db().doc(`quizzes/${quizId}`).get()).data() as QuizDoc | undefined;
  if (!quiz || quiz.storeCode !== me.storeCode) throw new HttpsError('not-found', 'Không tìm thấy bài test');
  const manager = isMgr(me);
  if (!manager && !(quiz.assignees || []).includes(me.uid)) throw new HttpsError('not-found', 'Không tìm thấy bài test');
  const ended = quiz.status === 'closed' || (!!quiz.dueAt && Date.now() >= quiz.dueAt);
  if (!manager && !ended) throw new HttpsError('failed-precondition', 'Đáp án sẽ hiện khi bài test kết thúc');
  const { key } = await keyOf(quizId);
  return { key };
});

// ---------------- Thông báo của hệ thống ----------------

async function notes(uids: string[], storeCode: string, msg: { title: string; body: string; link?: string; level?: 'normal' | 'high' }) {
  const uniq = [...new Set(uids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 400) {
    const batch = db().batch();
    for (const uid of uniq.slice(i, i + 400))
      batch.set(db().collection('notifications').doc(), {
        uid,
        storeCode,
        fromUid: 'system',
        fromName: 'Nhắc việc',
        title: msg.title.slice(0, 190),
        body: msg.body.slice(0, 990),
        link: msg.link || null,
        level: msg.level || 'normal',
        urgent: false,
        read: false,
        createdAt: Date.now(),
      });
    await batch.commit();
  }
}

async function resultsOf(quizId: string): Promise<ResultDoc[]> {
  const snap = await db().collection('quizResults').where('quizId', '==', quizId).get();
  return snap.docs.map((d) => d.data() as ResultDoc);
}

/** Người được giao còn hoạt động trong kho (bỏ người đã nghỉ, chuyển kho) */
async function activeAssignees(quiz: QuizDoc): Promise<string[]> {
  const ids = quiz.assignees || [];
  if (!ids.length) return [];
  const snaps = await db().getAll(...ids.map((u) => db().doc(`users/${u}`)));
  return snaps.filter((s) => s.exists && s.get('status') === 'active' && s.get('storeCode') === quiz.storeCode).map((s) => s.id);
}

const hhmm = (ms: number) => {
  const d = new Date(ms + 7 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

/** Nộp hộ các lượt đang làm của một bài test (hết giờ hoặc bài test đã đóng) */
async function finalizeOpenAttempts(quizId: string, now: number) {
  const snap = await db().collection('quizAttempts').where('quizId', '==', quizId).where('submittedAt', '==', null).get();
  for (const d of snap.docs) await finalizeOne(d.ref, now).catch((e) => logger.error('quiz finalize', d.id, e));
}

async function finalizeOne(ref: DocumentReference, now: number, onlyExpired = false) {
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const att = s.data() as AttemptDoc | undefined;
    if (!att || att.submittedAt) return;
    if (onlyExpired && !(att.deadlineAt && now > att.deadlineAt + QUIZ_GRACE_MS)) return;
    const quiz = (await tx.get(db().doc(`quizzes/${att.quizId}`))).data() as QuizDoc | undefined;
    if (!quiz) return;
    await finalize(tx, ref, att, quiz, null, now, true);
  });
}

/** Mỗi 5 phút: báo bài test đã mở, nhắc trước hạn, tự đóng khi đến hạn, nộp hộ bài hết giờ */
export async function quizTick(now: number) {
  const open = await db().collection('quizzes').where('status', '==', 'open').get();
  for (const d of open.docs) {
    const q = d.data() as QuizDoc;
    const link = `quiz:${d.id}`;
    try {
      if (q.dueAt && now >= q.dueAt) {
        await d.ref.update({ status: 'closed', closedAt: now, closedBy: 'system' });
        continue;
      }
      const published = q.publishedAt || 0;
      if (q.openAt && q.openAt > published && now >= q.openAt && !q.reminded?.open) {
        await d.ref.update({ 'reminded.open': true });
        // Hẹn giờ gửi: đến giờ mới báo bài test mới (người được giao chưa thấy bài trước giờ này)
        const bits = [`${q.questionCount || 0} câu`];
        if (q.timeLimitMin) bits.push(`${q.timeLimitMin} phút`);
        if (q.dueAt) bits.push(`hạn ${hhmm(q.dueAt)} ${new Date(q.dueAt + 7 * 3600_000).toISOString().slice(8, 10)}/${new Date(q.dueAt + 7 * 3600_000).toISOString().slice(5, 7)}`);
        await notes(await activeAssignees(q), q.storeCode, { title: `Bài test mới: ${q.title}`, body: bits.join(' · '), link, level: 'high' });
      }
      const started = Math.max(published, q.openAt || 0);
      if (q.dueAt && !q.reminded?.before && q.dueAt - now <= REMIND_BEFORE_MS && now - started >= 30 * 60_000) {
        await d.ref.update({ 'reminded.before': true });
        const done = new Set((await resultsOf(d.id)).filter((r) => (r.attempts || 0) > 0).map((r) => r.uid));
        const todo = (await activeAssignees(q)).filter((u) => !done.has(u));
        if (todo.length) await notes(todo, q.storeCode, { title: `Sắp hết hạn bài test: ${q.title}`, body: `Bạn chưa làm bài. Hạn chót ${hhmm(q.dueAt)}.`, link, level: 'high' });
      }
    } catch (e) {
      logger.error('quizTick', d.id, e);
    }
  }
  // Lượt làm bài hết giờ mà người làm đã thoát app: nộp hộ phần đã lưu
  const expired = await db().collection('quizAttempts').where('submittedAt', '==', null).where('deadlineAt', '<', now - QUIZ_GRACE_MS).limit(200).get();
  for (const d of expired.docs) await finalizeOne(d.ref, now, true).catch((e) => logger.error('quiz expire', d.id, e));
}

/** Đóng bài test: nộp hộ bài đang làm, báo kết quả. Xoá bài test: dọn đáp án, lượt làm, kết quả. */
export const onQuizWritten = onDocumentWritten({ document: 'quizzes/{id}', ...REGION }, async (event) => {
  const id = event.params.id;
  const before = event.data?.before.data() as QuizDoc | undefined;
  const after = event.data?.after.data() as QuizDoc | undefined;
  if (before && !after) {
    const refs = [db().doc(`quizKeys/${id}`)];
    for (const col of ['quizAttempts', 'quizResults']) {
      const snap = await db().collection(col).where('quizId', '==', id).get();
      refs.push(...snap.docs.map((d) => d.ref));
    }
    for (let i = 0; i < refs.length; i += 400) {
      const b = db().batch();
      refs.slice(i, i + 400).forEach((r) => b.delete(r));
      await b.commit();
    }
    return;
  }
  if (!after || before?.status !== 'open' || after.status !== 'closed') return;
  const now = Date.now();
  await finalizeOpenAttempts(id, now);
  const results = await resultsOf(id);
  const assignees = await activeAssignees(after);
  const byUid = new Map(results.map((r) => [r.uid, r]));
  const doneUids = assignees.filter((u) => (byUid.get(u)?.attempts || 0) > 0);
  const passed = doneUids.filter((u) => isPassed(byUid.get(u)?.bestPct, after.passPct)).length;
  const link = `quiz:${id}`;
  if (after.createdBy)
    await notes([after.createdBy], after.storeCode, {
      title: `Bài test đã kết thúc: ${after.title}`,
      body: `Đạt ${passed}/${assignees.length} · Không đạt ${doneUids.length - passed} · Chưa làm ${assignees.length - doneUids.length}.`,
      link,
    });
  await notes(
    doneUids.filter((u) => u !== after.createdBy),
    after.storeCode,
    { title: `Đã có đáp án: ${after.title}`, body: 'Bài test đã kết thúc. Xem lại đáp án và giải thích từng câu.', link },
  );
});
