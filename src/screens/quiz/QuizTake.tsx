// Làm bài test CTKM: giới thiệu → đếm ngược 3-2-1 → từng câu một (đồng hồ theo máy chủ, đánh dấu xem lại, tự lưu,
// chọn 1 đáp án là tự sang câu) → xem lại → nộp → kết quả có hiệu ứng (sao, pháo giấy, âm thanh).
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Empty, Group, Img, Loading, Pill, Ring, Section } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/Icon';
import { dm, vnTime } from '../../lib/time';
import { confetti, reducedMotion } from '../../lib/confetti';
import { playQuizCount, playQuizTap, playResultSound } from '../../lib/sound';
import {
  canTake,
  fmtClock,
  fmtSpent,
  isExcellent,
  isPassed,
  quizEnded,
  quizErrorText,
  reviewQuiz,
  saveAttemptDraft,
  startQuiz,
  submitQuiz,
  type SubmitResult,
} from '../../lib/quiz';
import { gradeQuiz, splitItems, type QuizKeyEntry, type QuizQType } from '../../../functions/src/quizGrade';
import type { Quiz, QuizAnswers, QuizAttempt, QuizItem, QuizQuestion, QuizResult } from '../../lib/types';

const LETTER = 'ABCDEFGH';
const BLANK_SPLIT = /_{3,}/;
/** Màu riêng cho từng phương án A–H (đủ đậm để chữ trắng đọc rõ khi được chọn) */
const OPT_COLORS = ['#2563eb', '#e11d48', '#ea580c', '#059669', '#7c3aed', '#0891b2', '#db2777', '#65a30d'];
const TF_COLORS = ['#059669', '#e11d48'];
/** Màu chủ đạo đổi theo từng câu cho đỡ nhàm */
const Q_COLORS = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#06b6d4', '#8b5cf6', '#f43f5e', '#3b82f6'];
const KIND: Record<QuizQType, [IconName, string]> = {
  single: ['target', 'Chọn 1 đáp án'],
  multi: ['checklist', 'Chọn nhiều đáp án'],
  truefalse: ['sparkles', 'Đúng hay sai?'],
  blank: ['pencil', 'Điền vào chỗ trống'],
};
/** Chọn xong câu 1 đáp án thì chờ chừng này rồi tự sang câu tiếp */
const AUTO_NEXT_MS = 650;

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const vars = (v: Record<string, string | number>) => v as CSSProperties;
/** Chờ một nhịp "đang chấm bài" cho có không khí (tắt khi người dùng giảm chuyển động) */
const suspense = () => wait(reducedMotion() ? 0 : 900);
/** 3 sao: xuất sắc · 2 sao: đạt · 1 sao: được nửa điểm đạt trở lên */
const starsOf = (pct: number, passPct: number) => (isExcellent(pct) ? 3 : isPassed(pct, passPct) ? 2 : pct >= passPct / 2 ? 1 : 0);

export interface QuizPreview {
  title: string;
  items: QuizItem[];
  passPct: number;
  timeLimitMin: number;
}

const answered = (q: QuizQuestion, a?: string[]) => !!a && (q.type === 'blank' ? a.some((x) => x.trim()) : a.length > 0);

/** Màn làm bài. `preview`: quản lý làm thử ngay trên máy (không lưu, không tính điểm) */
export function QuizTakeScreen({ quizId, preview }: { quizId?: string; preview?: QuizPreview }) {
  if (preview) return <PreviewRun preview={preview} />;
  return <QuizTakeReal quizId={quizId!} />;
}

// ---------------- Làm thật ----------------
function QuizTakeReal({ quizId }: { quizId: string }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const nav = useNav();
  const quizDoc = useDoc<Quiz>('quizzes', quizId);
  const quiz = quizDoc.data;
  const uid = s.auth?.uid || '';
  const result = d.quizResults.find((r) => r.quizId === quizId && r.uid === uid);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [skew, setSkew] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<SubmitResult | null>(null);
  /** Đếm ngược trước lượt mới: 3, 2, 1, 0 = "Bắt đầu!" */
  const [count, setCount] = useState<number | null>(null);
  const alive = useRef(true);
  const attempt = useDoc<QuizAttempt>('quizAttempts', attemptId);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const begin = async (fresh: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      // Đếm ngược trước khi gọi máy chủ để không ăn vào thời gian làm bài
      if (fresh && !reducedMotion()) {
        for (const n of [3, 2, 1, 0]) {
          if (!alive.current) return;
          setCount(n);
          playQuizCount(n);
          if (n) await wait(700);
        }
      }
      const r = await startQuiz(quizId);
      if (!alive.current) return;
      setSkew(r.serverNow - Date.now());
      if (r.finalized) {
        ui.toast({ text: 'Lượt trước đã hết giờ và được nộp tự động', icon: 'clock' });
        setAttemptId(r.finalized.attemptId);
        setOutcome(r.finalized);
      } else if (r.attemptId) {
        setOutcome(null);
        setAttemptId(r.attemptId);
      }
    } catch (e) {
      if (alive.current) ui.alert({ title: 'Chưa vào được bài test', message: quizErrorText(e) });
    } finally {
      if (alive.current) {
        setBusy(false);
        setCount(null);
      }
    }
  };

  if (quizDoc.loading) return <Page title="Bài test" large={false}><Loading /></Page>;
  if (!quiz) return <Page title="Bài test" large={false}><Empty icon="quiz" title="Không tìm thấy bài test" text="Bài test đã bị xoá hoặc bạn không được giao bài này." /></Page>;

  if (outcome)
    return (
      <ResultView
        title={quiz.title}
        passPct={quiz.passPct}
        outcome={outcome}
        questions={attempt.data?.questions || []}
        canRetry={canTake(quiz, { ...(result || ({} as QuizResult)), attempts: outcome.attempts, active: null })}
        onRetry={() => {
          setOutcome(null);
          setAttemptId(null);
          void begin(true);
        }}
        onClose={() => {
          setOutcome(null);
          setAttemptId(null);
        }}
      />
    );

  if (attemptId) {
    if (attempt.loading || !attempt.data) return <Page title={quiz.title} large={false}><Loading /></Page>;
    if (attempt.data.submittedAt && !sending)
      return (
        <Page title={quiz.title} large={false}>
          <Empty icon="check" title="Bài làm đã được nộp" action={<button className="btn sm tinted" onClick={() => setAttemptId(null)}>Quay lại</button>} />
        </Page>
      );
    return (
      <Runner
        key={attemptId}
        title={quiz.title}
        questions={attempt.data.questions}
        initial={attempt.data}
        deadlineAt={attempt.data.deadlineAt}
        showTimer={!!attempt.data.timeLimitMs || (!!attempt.data.deadlineAt && attempt.data.deadlineAt - (Date.now() + skew) < 3600_000)}
        skew={skew}
        onSave={(st) => saveAttemptDraft(attemptId, st).catch(() => {})}
        onExit={() => {
          setAttemptId(null);
          nav.pop();
        }}
        onSubmit={async (answers) => {
          setSending(true);
          try {
            const [r] = await Promise.all([submitQuiz(attemptId, answers), suspense()]);
            setOutcome(r);
          } finally {
            setSending(false);
          }
        }}
      />
    );
  }

  return (
    <>
      <Intro quiz={quiz} result={result} busy={busy} onStart={() => begin(!result?.active || quizEnded(quiz))} />
      {count !== null && <Countdown n={count} />}
    </>
  );
}

/** Màn đếm ngược 3-2-1 trước khi vào bài */
function Countdown({ n }: { n: number }) {
  return (
    <div className="quiz-count" role="status" aria-live="assertive">
      <div className="quiz-count-stage">
        <div key={`r${n}`} className="quiz-count-ring" />
        <div key={n} className={`quiz-count-n${n ? '' : ' go'}`}>
          {n || 'Bắt đầu!'}
        </div>
      </div>
      <div className="quiz-count-sub">{n ? 'Sẵn sàng chưa nào?' : 'Chúc bạn làm bài thật tốt!'}</div>
    </div>
  );
}

function Stars({ n, size = 30, animate }: { n: number; size?: number; animate?: boolean }) {
  return (
    <div className={`quiz-stars${animate ? ' anim' : ''}`} role="img" aria-label={`${n}/3 sao`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={`quiz-star${i < n ? ' on' : ''}`} style={vars({ '--i': i })}>
          <Icon name="star" size={size} stroke={1.4} />
        </span>
      ))}
    </div>
  );
}

function Intro({ quiz, result, busy, onStart }: { quiz: Quiz; result?: QuizResult; busy: boolean; onStart: () => void }) {
  const nav = useNav();
  const ui = useUI();
  const ended = quizEnded(quiz);
  const used = result?.attempts || 0;
  const left = quiz.attemptsAllowed ? Math.max(0, quiz.attemptsAllowed - used) : null;
  const can = canTake(quiz, result);
  const notYet = quiz.status === 'open' && !!quiz.openAt && Date.now() < quiz.openAt;
  const done = used > 0;
  const pass = isPassed(result?.bestPct, quiz.passPct);
  const resuming = !!result?.active && !ended;
  const label = resuming ? 'Làm tiếp' : done ? `Làm lại${left !== null ? ` (còn ${left} lượt)` : ''}` : 'Bắt đầu làm bài';
  const viewImage = (src: string) =>
    ui.sheet((c) => (
      <div className="quiz-image-view" onClick={c}>
        <Img src={src} />
      </div>
    ));
  const rules: [IconName, string, string][] = [
    ['target', '#6366f1', 'Mỗi câu một màn hình. Chọn 1 đáp án là tự sang câu tiếp.'],
    ['flag', '#ff9500', 'Chưa chắc thì gắn cờ, xem lại tất cả trước khi nộp.'],
    quiz.timeLimitMin
      ? ['clock', '#ec4899', `Có ${quiz.timeLimitMin} phút, tính theo máy chủ: thoát app thời gian vẫn chạy, hết giờ bài tự nộp.`]
      : ['clock', '#ec4899', 'Không giới hạn thời gian. Thoát app giữa chừng vẫn vào làm tiếp được.'],
    ['eye', '#06b6d4', 'Số lần rời khỏi app khi đang làm bài được ghi lại.'],
  ];
  return (
    <Page
      title={quiz.title}
      large={false}
      footer={
        can ? (
          <button className="btn block quiz-cta" disabled={busy} onClick={onStart}>
            {busy ? (
              <span className="spinner" />
            ) : (
              <>
                <Icon name={done && !resuming ? 'repeat' : 'play'} size={18} stroke={2.4} />
                {label}
              </>
            )}
          </button>
        ) : ended && done ? (
          <button className="btn block tinted" onClick={() => nav.push(<QuizReviewScreen quizId={quiz.id} />)}>
            Xem đáp án và giải thích
          </button>
        ) : undefined
      }
    >
      <div className="quiz-intro">
        <div className="quiz-intro-deco" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="quiz-intro-icon">
          <Icon name={done && pass ? 'trophy' : 'quiz'} size={38} stroke={1.8} />
        </div>
        <div className="quiz-intro-kicker">Test CTKM</div>
        <div className="quiz-intro-title">{quiz.title}</div>
        <div className="quiz-facts">
          <span>
            <Icon name="list" size={15} stroke={2.2} />
            {quiz.questionCount} câu
          </span>
          {!!quiz.timeLimitMin && (
            <span>
              <Icon name="clock" size={15} stroke={2.2} />
              {quiz.timeLimitMin} phút
            </span>
          )}
          <span>
            <Icon name="star" size={15} stroke={2.2} />
            Đạt từ {quiz.passPct}%
          </span>
          <span>
            <Icon name="repeat" size={15} stroke={2.2} />
            {quiz.attemptsAllowed ? `${quiz.attemptsAllowed} lượt` : 'Không giới hạn lượt'}
          </span>
        </div>
        {quiz.dueAt && (
          <div className={`quiz-intro-due${ended ? ' ended' : ''}`}>
            {ended ? 'Đã kết thúc' : 'Hạn chót'} {vnTime(quiz.dueAt)} · {dm(quiz.dueAt)}
          </div>
        )}
      </div>

      {done && (
        <Section title="Kết quả của bạn" small>
          <div className="card row gap12 quiz-mine">
            <Ring value={result?.bestPct || 0} total={100} size={58} width={7} color={pass ? 'var(--green)' : 'var(--orange)'}>
              <b>{result?.bestPct ?? 0}%</b>
            </Ring>
            <div className="grow">
              <div className="t-headline">{isExcellent(result?.bestPct) ? 'Xuất sắc' : pass ? 'Đạt' : 'Chưa đạt'}</div>
              <div className="t-foot c2">
                Điểm cao nhất · {used} lượt đã làm{result?.bestDurationMs ? ` · ${fmtSpent(result.bestDurationMs)}` : ''}
              </div>
            </div>
            <Stars n={starsOf(result?.bestPct || 0, quiz.passPct)} size={18} />
          </div>
        </Section>
      )}

      {(quiz.promo || quiz.images?.length) && (
        <Section title="Nội dung CTKM — đọc kỹ trước khi làm" small>
          <div className="card">
            {quiz.promo && <div className="quiz-promo">{quiz.promo}</div>}
            {!!quiz.images?.length && (
              <div className="quiz-thumbs" style={{ padding: 0, marginTop: quiz.promo ? 12 : 0 }}>
                {quiz.images.map((u) => (
                  <button key={u} className="quiz-thumb big" onClick={() => viewImage(u)} aria-label="Xem hình CTKM">
                    <Img src={u} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </Section>
      )}

      {can ? (
        <Section title="Cách làm bài" small>
          <div className="card quiz-rules">
            {rules.map(([icon, color, text]) => (
              <div key={icon} className="quiz-rule">
                <span className="quiz-rule-ic" style={vars({ '--rc': color })}>
                  <Icon name={icon} size={17} stroke={2.2} />
                </span>
                <span>{text}</span>
              </div>
            ))}
          </div>
        </Section>
      ) : (
        <Section small>
          <div className="t-foot c2" style={{ padding: '0 4px' }}>
            {notYet
              ? `Bài test mở lúc ${vnTime(quiz.openAt!)} · ${dm(quiz.openAt!)}.`
              : ended
                ? done
                  ? 'Bài test đã kết thúc. Bạn xem lại đáp án và giải thích từng câu ở nút bên dưới.'
                  : 'Bài test đã kết thúc, bạn chưa làm bài.'
                : 'Bạn đã dùng hết lượt làm bài.'}
          </div>
        </Section>
      )}
    </Page>
  );
}

// ---------------- Làm bài (dùng chung làm thật / làm thử) ----------------
interface RunnerState {
  answers: QuizAnswers;
  cursor: number;
  flagged: string[];
  leftApp: number;
}

function Runner({
  title,
  questions,
  initial,
  deadlineAt,
  showTimer,
  skew = 0,
  onSave,
  onSubmit,
  onExit,
  preview,
}: {
  title: string;
  questions: QuizQuestion[];
  initial?: Partial<RunnerState>;
  deadlineAt: number | null;
  showTimer: boolean;
  skew?: number;
  onSave?: (st: RunnerState) => void;
  onSubmit: (answers: QuizAnswers) => Promise<void>;
  onExit: () => void;
  preview?: boolean;
}) {
  const ui = useUI();
  const [answers, setAnswers] = useState<QuizAnswers>(initial?.answers || {});
  const [cursor, setCursor] = useState(Math.min(initial?.cursor || 0, Math.max(0, questions.length - 1)));
  const [flagged, setFlagged] = useState<string[]>(initial?.flagged || []);
  const [leftApp, setLeftApp] = useState(initial?.leftApp || 0);
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState<false | 'manual' | 'auto'>(false);
  const [nowMs, setNowMs] = useState(() => Date.now() + skew);
  /** Hướng chuyển câu để thẻ câu hỏi trượt vào đúng phía */
  const [dir, setDir] = useState(1);
  const [cheer, setCheer] = useState<{ text: string; n: number } | null>(null);
  const state = useRef<RunnerState>({ answers, cursor, flagged, leftApp });
  state.current = { answers, cursor, flagged, leftApp };
  const saveTimer = useRef(0);
  const nextTimer = useRef(0);
  const submitted = useRef(false);
  const warned = useRef(false);
  const cheered = useRef(new Set<string>());
  const jumpRef = useRef<HTMLDivElement>(null);
  const total = questions.length;
  const q = questions[cursor];
  const remaining = deadlineAt ? deadlineAt - nowMs : null;
  const doneCount = questions.filter((x) => answered(x, answers[x.id])).length;
  const prevDone = useRef(doneCount);

  const flush = () => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = 0;
    if (!submitted.current) onSave?.(state.current);
  };
  const scheduleSave = () => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flush, 900);
  };
  const cancelNext = () => {
    window.clearTimeout(nextTimer.current);
    nextTimer.current = 0;
  };
  const go = (i: number) => {
    cancelNext();
    if (i < 0 || i >= total) return;
    setDir(i >= state.current.cursor ? 1 : -1);
    setCursor(i);
  };
  useEffect(() => {
    if (onSave) scheduleSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, cursor, flagged]);
  // Lưu ngay khi rời app; đếm số lần rời app
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden' && !submitted.current) {
        state.current = { ...state.current, leftApp: state.current.leftApp + 1 };
        setLeftApp((n) => n + 1);
        flush();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearTimeout(nextTimer.current);
      if (saveTimer.current) flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Đồng hồ
  useEffect(() => {
    if (!deadlineAt) return;
    const t = window.setInterval(() => setNowMs(Date.now() + skew), 500);
    return () => window.clearInterval(t);
  }, [deadlineAt, skew]);

  // Lời cổ vũ: xong một nửa, tới câu cuối, trả lời hết — mỗi lời một lần
  const say = (key: string, text: string) => {
    if (cheered.current.has(key)) return;
    cheered.current.add(key);
    setCheer({ text, n: Date.now() });
  };
  useEffect(() => {
    const prev = prevDone.current;
    prevDone.current = doneCount;
    if (doneCount <= prev) return;
    const half = Math.ceil(total / 2);
    if (doneCount === total && total > 1) say('all', 'Trả lời hết rồi! Xem lại rồi nộp bài nhé 🎉');
    else if (total >= 4 && prev < half && doneCount >= half) say('half', 'Xong một nửa rồi, cố lên! 💪');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doneCount]);
  useEffect(() => {
    if (total >= 3 && cursor === total - 1 && doneCount < total) say('last', 'Câu cuối rồi, về đích thôi! 🏁');
    // Dải số câu: đưa câu đang làm vào giữa
    const box = jumpRef.current;
    const el = box?.querySelector<HTMLElement>('.quiz-mini.cur');
    if (box && el && box.scrollWidth > box.clientWidth) box.scrollTo({ left: Math.max(0, el.offsetLeft - box.clientWidth / 2 + el.offsetWidth / 2), behavior: reducedMotion() ? 'auto' : 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, reviewing]);
  useEffect(() => {
    if (!cheer) return;
    const t = window.setTimeout(() => setCheer(null), 2400);
    return () => window.clearTimeout(t);
  }, [cheer]);

  const doSubmit = async (auto = false) => {
    if (submitted.current) return;
    submitted.current = true;
    cancelNext();
    window.clearTimeout(saveTimer.current);
    setSubmitting(auto ? 'auto' : 'manual');
    try {
      await onSubmit(state.current.answers);
    } catch (e) {
      submitted.current = false;
      setSubmitting(false);
      ui.alert({ title: auto ? 'Hết giờ — chưa nộp được bài' : 'Chưa nộp được bài', message: `${quizErrorText(e)} Bài làm vẫn được lưu, bấm Nộp bài để thử lại.` });
    }
  };

  useEffect(() => {
    if (remaining === null || submitted.current) return;
    if (remaining <= 60_000 && remaining > 0 && !warned.current && (deadlineAt || 0) - (Date.now() + skew) > 0) {
      warned.current = true;
      ui.toast({ text: 'Còn 1 phút', icon: 'clock', color: 'orange' });
    }
    if (remaining <= 0) void doSubmit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining]);

  /** Trả lời câu đang hiện. `tap`: chạm chọn phương án (có tiếng, có thể tự sang câu) */
  const answer = (v: string[], tap?: boolean) => {
    const had = answered(q, answers[q.id]);
    setAnswers((a) => ({ ...a, [q.id]: v }));
    if (!tap) return;
    playQuizTap();
    cancelNext();
    // Câu chọn 1 đáp án, lần đầu trả lời, chưa phải câu cuối → tự sang câu tiếp
    if (!had && v.length && (q.type === 'single' || q.type === 'truefalse') && cursor < total - 1) {
      const to = cursor + 1;
      nextTimer.current = window.setTimeout(() => {
        nextTimer.current = 0;
        if (submitted.current) return;
        setDir(1);
        setCursor(to);
      }, AUTO_NEXT_MS);
    }
  };
  const toggleFlag = () => {
    cancelNext();
    setFlagged((f) => (f.includes(q.id) ? f.filter((x) => x !== q.id) : [...f, q.id]));
  };
  const unanswered = total - doneCount;

  const exit = async () => {
    if (submitting) return;
    cancelNext();
    if (preview || (await ui.confirm('Tạm thoát bài làm?', deadlineAt ? 'Câu trả lời đã được lưu. Đồng hồ vẫn chạy, hết giờ bài được nộp tự động.' : 'Câu trả lời đã được lưu, vào lại để làm tiếp.', 'Thoát'))) {
      flush();
      onExit();
    }
  };

  const confirmSubmit = async () => {
    const msg = unanswered ? `Còn ${unanswered} câu chưa trả lời. Câu bỏ trống không có điểm.` : 'Nộp xong không sửa được nữa.';
    if (await ui.confirm('Nộp bài?', msg, 'Nộp bài')) void doSubmit();
  };

  const timer =
    showTimer && remaining !== null ? (
      <span className={`quiz-timer${remaining < 60_000 ? ' danger' : remaining < 3 * 60_000 ? ' warn' : ''}`} role="timer" aria-label="Thời gian còn lại">
        <Icon name="clock" size={15} stroke={2.2} />
        {fmtClock(remaining)}
      </span>
    ) : undefined;

  const grading = submitting ? (
    <div className="quiz-grading" role="status" aria-live="polite">
      <div className="quiz-grading-icon">
        <Icon name="quiz" size={42} stroke={1.8} />
      </div>
      <div className="quiz-grading-text">
        {submitting === 'auto' ? 'Hết giờ! Đang nộp bài' : 'Đang chấm bài'}
        <span className="quiz-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </div>
    </div>
  ) : null;

  const cheerEl = cheer && (
    <div key={cheer.n} className="quiz-cheer" role="status">
      {cheer.text}
    </div>
  );

  if (!q) return <Page title={title} large={false}><Empty icon="quiz" title="Bài test chưa có câu hỏi" /></Page>;

  if (reviewing)
    return (
      <Page
        title="Xem lại trước khi nộp"
        large={false}
        back={false}
        left={
          <button className="glass-btn icon" onClick={() => setReviewing(false)} aria-label="Quay lại làm bài">
            <Icon name="chevronLeft" size={22} stroke={2.3} />
          </button>
        }
        right={timer}
        footer={
          <button className={`btn block quiz-go${unanswered ? '' : ' ready'}`} disabled={!!submitting} onClick={confirmSubmit}>
            {submitting ? (
              <span className="spinner" />
            ) : (
              <>
                <Icon name="send" size={18} stroke={2.2} />
                Nộp bài
              </>
            )}
          </button>
        }
      >
        <div className="quiz-stage" style={vars({ '--qc': unanswered ? '#ff9500' : '#10b981' })}>
          <div className="quiz-review-hero">
            <Ring value={doneCount} total={total} size={104} width={10} color={unanswered ? 'var(--orange)' : 'var(--green)'}>
              <div className="quiz-review-n">
                {doneCount}
                <span>/{total}</span>
              </div>
            </Ring>
            <div className="quiz-review-title">{unanswered ? `Còn ${unanswered} câu chưa trả lời` : 'Bạn đã trả lời hết! 🎉'}</div>
            <div className="quiz-review-sum">
              <span>
                <b>{doneCount}</b>/{total} câu đã trả lời
              </span>
              {!!flagged.length && <span className="c-orange">· {flagged.length} câu đánh dấu</span>}
            </div>
          </div>
        </div>
        <Section small footer="Bấm vào số câu để quay lại sửa. Chấm cam là câu bạn đã đánh dấu xem lại.">
          <div className="quiz-grid">
            {questions.map((x, i) => (
              <button
                key={x.id}
                className={`quiz-dot${answered(x, answers[x.id]) ? ' done' : ''}${flagged.includes(x.id) ? ' flag' : ''}`}
                style={vars({ '--qc': Q_COLORS[i % Q_COLORS.length], '--d': `${Math.min(i, 24) * 25}ms` })}
                onClick={() => {
                  go(i);
                  setReviewing(false);
                }}
                aria-label={`Câu ${i + 1}${answered(x, answers[x.id]) ? ', đã trả lời' : ', chưa trả lời'}${flagged.includes(x.id) ? ', đã đánh dấu' : ''}`}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </Section>
        {grading}
      </Page>
    );

  const last = cursor === total - 1;
  const isFlagged = flagged.includes(q.id);
  return (
    <Page
      title={`Câu ${cursor + 1}/${total}`}
      large={false}
      back={false}
      left={
        <button className="glass-btn icon" onClick={exit} aria-label="Tạm thoát">
          <Icon name="xmark" size={20} stroke={2.2} />
        </button>
      }
      right={timer}
      footer={
        <>
          <button className={`btn gray quiz-nav quiz-flag${isFlagged ? ' on' : ''}`} onClick={toggleFlag} aria-label="Đánh dấu xem lại" aria-pressed={isFlagged}>
            <Icon name="flag" size={18} stroke={2.2} />
          </button>
          <button className="btn gray quiz-nav" disabled={cursor === 0} onClick={() => go(cursor - 1)} aria-label="Câu trước">
            <Icon name="chevronLeft" size={20} stroke={2.4} />
          </button>
          {last ? (
            <button className={`btn block quiz-go${unanswered ? '' : ' ready'}`} onClick={() => (cancelNext(), flush(), setReviewing(true))}>
              Xem lại và nộp
            </button>
          ) : (
            <button className="btn block quiz-go" onClick={() => go(cursor + 1)}>
              Câu tiếp
              <Icon name="chevronRight" size={18} stroke={2.4} />
            </button>
          )}
        </>
      }
    >
      <div className="quiz-stage" style={vars({ '--qc': Q_COLORS[cursor % Q_COLORS.length] })}>
        <div className="quiz-progress" role="progressbar" aria-label="Số câu đã trả lời" aria-valuemin={0} aria-valuemax={total} aria-valuenow={doneCount}>
          <span style={{ width: `${(doneCount / total) * 100}%` }} />
        </div>
        {preview && (
          <div className="quiz-preview-note">
            <Icon name="eye" size={14} />
            Làm thử — không lưu kết quả
          </div>
        )}
        <QuestionView key={q.id} q={q} index={cursor} back={dir < 0} value={answers[q.id] || []} onChange={answer} />
        <div className="quiz-jump" ref={jumpRef}>
          <div className="quiz-jump-in">
            {questions.map((x, i) => (
              <button
                key={x.id}
                className={`quiz-mini${i === cursor ? ' cur' : ''}${answered(x, answers[x.id]) ? ' done' : ''}${flagged.includes(x.id) ? ' flag' : ''}`}
                onClick={() => go(i)}
                aria-label={`Đến câu ${i + 1}`}
                aria-current={i === cursor ? 'step' : undefined}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </div>
      </div>
      {cheerEl}
      {grading}
    </Page>
  );
}

function QuestionView({ q, index, back, value, onChange }: { q: QuizQuestion; index: number; back?: boolean; value: string[]; onChange: (v: string[], tap?: boolean) => void }) {
  const ui = useUI();
  const parts = q.type === 'blank' ? q.text.split(BLANK_SPLIT) : [];
  const inline = q.type === 'blank' && parts.length > 1;
  const nBlanks = Math.max(1, q.blanks || 1);
  const tf = q.type === 'truefalse';
  const [kindIcon, kindText] = KIND[q.type] || KIND.single;
  const setBlank = (k: number, v: string) => {
    const next = Array.from({ length: nBlanks }, (_, i) => value[i] || '');
    next[k] = v;
    onChange(next);
  };
  return (
    <div className={`quiz-q play${back ? ' back' : ''}`}>
      <div className="quiz-q-head">
        <span className="quiz-q-num" aria-label={`Câu ${index + 1}`}>
          {index + 1}
        </span>
        <span className="quiz-q-kind">
          <Icon name={kindIcon} size={14} stroke={2.3} />
          {kindText}
        </span>
        {q.points === 2 && (
          <span className="quiz-q-bonus">
            <Icon name="bolt" size={13} stroke={2.4} />
            x2 điểm
          </span>
        )}
      </div>
      {q.image && (
        <button
          className="quiz-q-img"
          onClick={() =>
            ui.sheet((c) => (
              <div className="quiz-image-view" onClick={c}>
                <Img src={q.image!} />
              </div>
            ))
          }
          aria-label="Phóng to hình"
        >
          <Img src={q.image} />
        </button>
      )}
      {inline ? (
        <div className="quiz-q-text">
          {parts.map((p, k) => (
            <Fragment key={k}>
              {p}
              {k < parts.length - 1 && (
                <input
                  className={`quiz-blank${value[k]?.trim() ? ' filled' : ''}`}
                  value={value[k] || ''}
                  onChange={(e) => setBlank(k, e.target.value)}
                  aria-label={`Ô trống ${k + 1}`}
                  autoCapitalize="off"
                  autoComplete="off"
                  enterKeyHint="next"
                  maxLength={200}
                  size={Math.max(6, (value[k] || '').length + 1)}
                />
              )}
            </Fragment>
          ))}
        </div>
      ) : (
        <div className="quiz-q-text">{q.text}</div>
      )}
      {q.type === 'blank' && !inline && (
        <input className={`quiz-blank block${value[0]?.trim() ? ' filled' : ''}`} value={value[0] || ''} onChange={(e) => setBlank(0, e.target.value)} placeholder="Nhập câu trả lời" aria-label="Câu trả lời" autoComplete="off" maxLength={200} />
      )}
      {q.type !== 'blank' && (
        <div className={`quiz-opts play${tf ? ' tf' : ''}`} role={q.type === 'multi' ? 'group' : 'radiogroup'}>
          {(q.options || []).map((o, k) => {
            const on = value.includes(o.id);
            return (
              <button
                key={o.id}
                className={`quiz-opt${on ? ' on' : ''}${q.type === 'multi' ? ' multi' : ''}`}
                style={vars({ '--oc': (tf ? TF_COLORS : OPT_COLORS)[k % OPT_COLORS.length], '--d': `${90 + k * 55}ms` })}
                role={q.type === 'multi' ? 'checkbox' : 'radio'}
                aria-checked={on}
                onClick={() => onChange(q.type === 'multi' ? (on ? value.filter((x) => x !== o.id) : [...value, o.id]) : [o.id], true)}
              >
                <span className="quiz-opt-key">{tf ? <Icon name={k === 0 ? 'check' : 'xmark'} size={24} stroke={3} /> : LETTER[k]}</span>
                <span className="quiz-opt-text">{o.text}</span>
                {!tf && <span className="quiz-opt-check">{on && <Icon name="check" size={15} stroke={3.2} />}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------- Kết quả ----------------
/** Số chạy từ 0 lên `target` trong `ms` mili giây */
function useCountUp(target: number, ms: number, delay = 0) {
  const [v, setV] = useState(ms ? 0 : target);
  useEffect(() => {
    if (!ms) {
      setV(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now() + delay;
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      setV(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, delay]);
  return v;
}

function ResultView({
  title,
  passPct,
  outcome,
  questions,
  canRetry,
  onRetry,
  onClose,
  preview,
  reveal,
}: {
  title: string;
  passPct: number;
  outcome: SubmitResult;
  questions: QuizQuestion[];
  canRetry: boolean;
  onRetry: () => void;
  onClose: () => void;
  preview?: boolean;
  /** Làm thử: hiện luôn đáp án đúng của câu sai */
  reveal?: Record<string, QuizKeyEntry>;
}) {
  const nav = useNav();
  const still = reducedMotion();
  const tier = outcome.excellent ? 'excellent' : outcome.passed ? 'pass' : 'fail';
  const wrong = questions.map((q, i) => ({ q, i })).filter(({ q }) => outcome.correct[q.id] === false);
  const nQ = questions.length || Object.keys(outcome.correct).length;
  const nRight = Object.values(outcome.correct).filter(Boolean).length;
  const shownPct = useCountUp(outcome.pct, still ? 0 : 1100, 150);
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    const t = window.setTimeout(() => {
      playResultSound(tier);
      if (tier === 'excellent') confetti({ count: 220, duration: 3400 });
      else if (tier === 'pass') confetti({ count: 80, duration: 2200 });
    }, 250);
    return () => window.clearTimeout(t);
  }, [tier]);
  const color = tier === 'excellent' ? '#ffb800' : tier === 'pass' ? 'var(--green)' : 'var(--orange)';
  const heading = tier === 'excellent' ? 'Xuất sắc!' : tier === 'pass' ? 'Chúc mừng, bạn đã đạt!' : 'Chưa đạt rồi';
  const sub =
    tier === 'excellent'
      ? 'Bạn nắm CTKM rất chắc. Tư vấn khách thật tự tin nhé!'
      : tier === 'pass'
        ? 'Bạn đã nắm được nội dung CTKM. Cố thêm chút nữa là xuất sắc!'
        : `Cần đạt từ ${passPct}%. Đọc lại nội dung CTKM rồi thử lại nhé — bạn làm được mà!`;
  return (
    <Page
      title={preview ? 'Kết quả làm thử' : 'Kết quả'}
      large={false}
      back={false}
      left={
        <button className="glass-btn icon" onClick={() => (preview ? nav.pop() : onClose())} aria-label="Đóng">
          <Icon name="xmark" size={20} stroke={2.2} />
        </button>
      }
      footer={
        <>
          <button className="btn gray block" onClick={() => (preview ? nav.pop() : onClose())}>
            Xong
          </button>
          {canRetry && !outcome.passed && (
            <button className="btn block quiz-go" onClick={onRetry}>
              <Icon name="repeat" size={18} stroke={2.4} />
              Làm lại{outcome.attemptsLeft != null ? ` (còn ${outcome.attemptsLeft})` : ''}
            </button>
          )}
        </>
      }
    >
      <div className={`quiz-result ${tier}${still ? ' still' : ''}`} data-tier={tier}>
        <div className="quiz-result-glow" aria-hidden="true" />
        <div className="quiz-result-badge">
          {tier === 'excellent' ? <Icon name="trophy" size={48} stroke={1.8} /> : tier === 'pass' ? <Icon name="check" size={48} stroke={2.6} /> : <Icon name="retake" size={42} stroke={2.2} />}
        </div>
        <Stars n={starsOf(outcome.pct, passPct)} size={34} animate={!still} />
        <div className="quiz-result-title">{heading}</div>
        <div className="quiz-result-sub">{sub}</div>
        <Ring value={outcome.pct} total={100} size={136} width={12} color={color}>
          <div className="quiz-result-pct">{shownPct}%</div>
        </Ring>
        <div className="quiz-result-tiles">
          <div className="quiz-stat-tile" style={vars({ '--tc': 'var(--green)', '--i': 0 })}>
            <Icon name="check" size={18} stroke={2.6} />
            <div className="v">
              {nRight}/{nQ}
            </div>
            <div className="l">câu đúng</div>
          </div>
          <div className="quiz-stat-tile" style={vars({ '--tc': '#ffb800', '--i': 1 })}>
            <Icon name="star" size={18} stroke={2.2} />
            <div className="v">
              {fmtNum(outcome.score)}/{outcome.total}
            </div>
            <div className="l">điểm</div>
          </div>
          {outcome.durationMs > 0 && (
            <div className="quiz-stat-tile" style={vars({ '--tc': '#6366f1', '--i': 2 })}>
              <Icon name="clock" size={18} stroke={2.2} />
              <div className="v">{fmtClock(outcome.durationMs)}</div>
              <div className="l">thời gian</div>
            </div>
          )}
        </div>
        {outcome.attempts > 1 && (
          <div className="quiz-result-best">
            <Icon name="trophy" size={14} stroke={2.2} />
            Cao nhất {outcome.bestPct}% · lượt {outcome.attempts}
          </div>
        )}
        {outcome.auto && <div className="t-foot c-orange">Hết giờ — bài được nộp tự động</div>}
        <div className="t-foot c2">{title}</div>
      </div>
      {!!wrong.length && (
        <Section title={`Câu chưa đúng (${wrong.length})`} small footer={reveal ? undefined : 'Đáp án đúng và giải thích sẽ hiện khi bài test kết thúc.'}>
          <Group>
            {wrong.map(({ q, i }) => (
              <div key={q.id} className="quiz-wrong">
                <span className="quiz-wrong-n">{i + 1}</span>
                <div className="grow">
                  <div>{q.text.replace(/_{3,}/g, '___') || '(Câu hỏi hình)'}</div>
                  {reveal?.[q.id] && <div className="t-foot c-green" style={{ marginTop: 4 }}>Đáp án: {keyText(q, reveal[q.id])}</div>}
                </div>
              </div>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));

function keyText(q: QuizQuestion, k: QuizKeyEntry): string {
  if (q.type === 'blank') return (k.blanks || []).map((a) => a.join(' / ')).join(' | ');
  return (q.options || [])
    .map((o, i) => ((k.correct || []).includes(o.id) ? (q.type === 'truefalse' ? o.text : `${LETTER[i]}. ${o.text}`) : null))
    .filter(Boolean)
    .join('; ');
}

// ---------------- Làm thử (quản lý) ----------------
function PreviewRun({ preview }: { preview: QuizPreview }) {
  const nav = useNav();
  const { questions, key } = useMemo(() => splitItems(preview.items), [preview.items]);
  const [deadline] = useState(() => (preview.timeLimitMin ? Date.now() + preview.timeLimitMin * 60_000 : null));
  const [startedAt] = useState(() => Date.now());
  const [outcome, setOutcome] = useState<SubmitResult | null>(null);
  const [round, setRound] = useState(0);
  if (outcome)
    return (
      <ResultView
        preview
        title={preview.title}
        passPct={preview.passPct}
        outcome={outcome}
        questions={questions}
        reveal={key}
        canRetry
        onRetry={() => {
          setOutcome(null);
          setRound((r) => r + 1);
        }}
        onClose={() => nav.pop()}
      />
    );
  return (
    <Runner
      key={round}
      preview
      title={preview.title}
      questions={questions}
      deadlineAt={deadline}
      showTimer={!!deadline}
      onExit={() => nav.pop()}
      onSubmit={async (answers) => {
        const g = gradeQuiz(questions, key, answers);
        const durationMs = Date.now() - startedAt;
        await suspense();
        setOutcome({
          attemptId: 'preview',
          score: g.score,
          total: g.total,
          pct: g.pct,
          passed: isPassed(g.pct, preview.passPct),
          excellent: isExcellent(g.pct),
          correct: Object.fromEntries(Object.entries(g.perQuestion).map(([k, v]) => [k, v.ok])),
          bestPct: g.pct,
          attempts: 1,
          attemptsLeft: null,
          auto: false,
          durationMs,
        });
      }}
    />
  );
}

// ---------------- Xem đáp án sau khi bài test kết thúc ----------------
export function QuizReviewScreen({ quizId, uid: forUid }: { quizId: string; uid?: string }) {
  const s = useSession();
  const d = useStoreData();
  const uid = forUid || s.auth?.uid || '';
  const quiz = useDoc<Quiz>('quizzes', quizId).data;
  const attempts = useWatch<QuizAttempt>('quizAttempts', s.storeCode && uid ? [['storeCode', '==', s.storeCode], ['quizId', '==', quizId], ['uid', '==', uid]] : null, [uid]);
  const results = useWatch<QuizResult>('quizResults', s.storeCode && uid ? [['storeCode', '==', s.storeCode], ['uid', '==', uid], ['quizId', '==', quizId]] : null, [uid]);
  const [key, setKey] = useState<Record<string, QuizKeyEntry> | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    reviewQuiz(quizId)
      .then((r) => setKey(r.key))
      .catch((e) => setErr(quizErrorText(e)));
  }, [quizId]);
  const submitted = attempts.data.filter((a) => a.submittedAt).sort((a, b) => a.n - b.n);
  const bestId = results.data[0]?.bestAttempt;
  const [pick, setPick] = useState<string | null>(null);
  const att = submitted.find((a) => a.id === (pick || bestId)) || submitted[submitted.length - 1];
  const name = forUid ? d.nameOf(forUid) : '';
  let body: ReactNode;
  if (err) body = <Empty icon="lock" title="Chưa xem được đáp án" text={err} />;
  else if (!key || attempts.loading) body = <Loading />;
  else if (!att) body = <Empty icon="quiz" title="Chưa có bài làm" />;
  else
    body = (
      <>
        {submitted.length > 1 && (
          <div className="chip-row" style={{ padding: '4px 16px 8px' }}>
            {submitted.map((a) => (
              <button key={a.id} className={`chip${a.id === att.id ? ' on' : ''}`} onClick={() => setPick(a.id)}>
                Lượt {a.n}: {a.pct}%{a.id === bestId ? ' ★' : ''}
              </button>
            ))}
          </div>
        )}
        <Section small>
          <div className="card row gap12">
            <Ring value={att.pct || 0} total={100} size={52} width={6} color={isPassed(att.pct, quiz?.passPct) ? 'var(--green)' : 'var(--orange)'}>
              <b style={{ fontSize: 13 }}>{att.pct}%</b>
            </Ring>
            <div className="grow">
              <div className="t-headline">
                {fmtNum(att.score || 0)}/{att.total} điểm · {Object.values(att.perQuestion || {}).filter((x) => x.ok).length}/{att.questions.length} câu đúng
              </div>
              <div className="t-foot c2">
                {fmtSpent(att.durationMs)}
                {att.leftApp ? ` · rời app ${att.leftApp} lần` : ''}
                {att.auto ? ' · nộp tự động' : ''}
              </div>
            </div>
          </div>
        </Section>
        {att.questions.map((q, i) => (
          <ReviewQuestion key={q.id} q={q} i={i} mine={att.answers?.[q.id] || []} ok={!!att.perQuestion?.[q.id]?.ok} k={key[q.id]} />
        ))}
      </>
    );
  return (
    <Page title={name ? `Bài làm · ${name}` : 'Đáp án và giải thích'} large={false}>
      {quiz && <div className="t-foot c2" style={{ padding: '0 20px 8px' }}>{quiz.title}</div>}
      {body}
    </Page>
  );
}

function ReviewQuestion({ q, i, mine, ok, k }: { q: QuizQuestion; i: number; mine: string[]; ok: boolean; k?: QuizKeyEntry }) {
  return (
    <Section small>
      <div className={`card quiz-rq ${ok ? 'ok' : 'bad'}`}>
        <div className="quiz-q-head">
          <span>Câu {i + 1}</span>
          <Pill sm color={ok ? 'green' : 'red'} icon={ok ? 'check' : 'xmark'}>
            {ok ? 'Đúng' : 'Sai'}
          </Pill>
        </div>
        {q.image && <Img src={q.image} className="quiz-rq-img" />}
        <div className="quiz-q-text" style={{ fontSize: 16 }}>{q.text}</div>
        {q.type === 'blank' ? (
          <div className="quiz-rq-blanks">
            {Array.from({ length: Math.max(1, q.blanks || 1) }, (_, b) => {
              const good = (k?.blanks?.[b] || []).join(' / ');
              return (
                <div key={b} className="t-sub">
                  {(q.blanks || 1) > 1 ? `Ô ${b + 1}: ` : ''}Bạn ghi “<b>{mine[b] || '—'}</b>”{!ok && good ? <span className="c-green"> · Đáp án: {good}</span> : null}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="quiz-opts review">
            {(q.options || []).map((o, n) => {
              const right = !!k?.correct?.includes(o.id);
              const chosen = mine.includes(o.id);
              return (
                <div key={o.id} className={`quiz-opt${right ? ' right' : ''}${chosen && !right ? ' wrong' : ''}${chosen ? ' on' : ''}`}>
                  <span className="quiz-opt-key">{q.type === 'truefalse' ? (n === 0 ? 'Đ' : 'S') : LETTER[n]}</span>
                  <span className="quiz-opt-text">{o.text}</span>
                  <span className="quiz-opt-check">{right ? <Icon name="check" size={16} stroke={3} /> : chosen ? <Icon name="xmark" size={14} stroke={3} /> : null}</span>
                </div>
              );
            })}
          </div>
        )}
        {k?.explain && (
          <div className="quiz-explain">
            <Icon name="info" size={15} />
            {k.explain}
          </div>
        )}
      </div>
    </Section>
  );
}
