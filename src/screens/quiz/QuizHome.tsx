// TEST CTKM: danh sách bài test (quản lý: đang mở / nháp / đã kết thúc; nhân viên: cần làm / đã làm)
// và màn thống kê của quản lý (đạt, không đạt, chưa làm, điểm trung bình, từng người, từng câu, nhắc nhở, chép báo cáo).
import { StatsButton } from '../stats/StatsButton';
import { useMemo, useState } from 'react';
import { useDoc, useSession, useStoreData, useWatch } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Loading, Pill, Ring, Section, Segmented, SwipeRow } from '../../ui/controls';
import { repeatText } from '../../lib/repeat';
import { Icon } from '../../ui/Icon';
import { dm, vnTime, now } from '../../lib/time';
import { personGroup } from '../../lib/constants';
import { shareText } from '../../lib/cashExport';
import { saveErrorText } from '../../lib/actions';
import {
  closeQuiz,
  deleteQuiz,
  fmtSpent,
  isExcellent,
  myQuizState,
  nudgeQuiz,
  questionStats,
  quizEnded,
  quizReportText,
  quizSummary,
  releaseQuiz,
  reopenQuiz,
  type MyQuizState,
  type QuizPersonRow,
} from '../../lib/quiz';
import { decodeItems, splitItems } from '../../../functions/src/quizGrade';
import type { Quiz, QuizAttempt, QuizKeyDoc, QuizResult } from '../../lib/types';
import { useActor } from '../shared';
import { contactSwipe } from '../profile/contactActions';
import { isPending } from '../../lib/schedule';
import { ScheduledNotice, SendBadge } from '../../ui/Schedule';
import { downloadQuizFile, QuizEditorScreen } from './QuizEditor';
import { QuizReviewScreen, QuizTakeScreen } from './QuizTake';

const STATE_META: Record<MyQuizState, { label: string; color: string }> = {
  upcoming: { label: 'Sắp mở', color: 'gray' },
  todo: { label: 'Chưa làm', color: 'orange' },
  doing: { label: 'Đang làm', color: 'blue' },
  passed: { label: 'Đạt', color: 'green' },
  failed: { label: 'Chưa đạt', color: 'red' },
  missed: { label: 'Không làm', color: 'gray' },
};

const dueLine = (q: Quiz) => {
  const bits = [`${q.questionCount} câu`];
  if (q.timeLimitMin) bits.push(`${q.timeLimitMin} phút`);
  if (q.dueAt) bits.push(`${quizEnded(q) ? 'đã hết hạn' : 'hạn'} ${vnTime(q.dueAt)} ${dm(q.dueAt)}`);
  return bits.join(' · ');
};

/** Mở bài test theo vai trò: quản lý (không được giao) xem thống kê, người được giao vào làm bài */
export function quizScreenFor(q: Pick<Quiz, 'id' | 'assignees' | 'status'> | undefined, id: string, isManager: boolean, uid: string) {
  if (isManager && !(q?.assignees || []).includes(uid)) return q?.status === 'draft' ? <QuizEditorScreen id={id} /> : <QuizDetailScreen id={id} />;
  return <QuizTakeScreen quizId={id} />;
}

export function QuizHomeScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const uid = s.auth?.uid || '';
  const [tab, setTab] = useState<'open' | 'draft' | 'closed'>('open');
  /** Vuốt xoá nhanh một bài test (quản lý): xác nhận trước khi xoá */
  const removeQuiz = async (q: Quiz) => {
    if (!(await ui.confirm('Xoá bài test?', 'Xoá cả câu hỏi và kết quả của mọi người. Không khôi phục được.', 'Xoá', true))) return;
    try {
      await deleteQuiz(q);
      ui.toast({ text: 'Đã xoá bài test', icon: 'trash' });
    } catch (e) {
      ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    }
  };
  const actor = useActor();
  /** Vuốt kết thúc ngay một bài test đang mở */
  const finishQuiz = async (q: Quiz) => {
    if (!(await ui.confirm('Kết thúc bài test?', 'Bài đang làm dở được nộp tự động. Mọi người xem được đáp án và giải thích.', 'Kết thúc'))) return;
    try {
      await closeQuiz(q, actor);
      ui.toast({ text: 'Đã kết thúc bài test', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa thực hiện được', message: saveErrorText(e) });
    }
  };
  const resultOf = (q: Quiz) => d.quizResults.find((r) => r.quizId === q.id && r.uid === uid);
  const mine = d.quizzes.filter((q) => q.status !== 'draft' && q.assignees.includes(uid));

  if (!s.isManager) {
    const states = mine.map((q) => ({ q, st: myQuizState(q, resultOf(q)) }));
    const todo = states.filter((x) => ['todo', 'doing', 'upcoming'].includes(x.st));
    const done = states.filter((x) => !['todo', 'doing', 'upcoming'].includes(x.st));
    return (
      <Page title="Test CTKM">
        {d.loading ? (
          <Loading />
        ) : !states.length ? (
          <Empty icon="quiz" title="Chưa có bài test" text="Khi quản lý giao bài test CTKM, bài sẽ hiện ở đây và bạn nhận được thông báo." />
        ) : (
          <>
            <Section title={`Cần làm (${todo.length})`}>
              {todo.length ? <QuizList rows={todo} onOpen={(q) => nav.push(<QuizTakeScreen quizId={q.id} />)} resultOf={resultOf} /> : <div className="card t-sub c2">Bạn đã làm hết bài test. Giỏi lắm!</div>}
            </Section>
            {!!done.length && (
              <Section title="Đã làm">
                <QuizList rows={done} onOpen={(q) => nav.push(<QuizTakeScreen quizId={q.id} />)} resultOf={resultOf} />
              </Section>
            )}
          </>
        )}
      </Page>
    );
  }

  const list = d.quizzes.filter((q) => (tab === 'closed' ? q.status === 'closed' : q.status === tab));
  const myTodo = mine.map((q) => ({ q, st: myQuizState(q, resultOf(q)) })).filter((x) => x.st === 'todo' || x.st === 'doing');
  const counts = { open: d.quizzes.filter((q) => q.status === 'open').length, draft: d.quizzes.filter((q) => q.status === 'draft').length };
  return (
    <Page
      title="Test CTKM"
      right={
        <>
          <StatsButton feature="quiz" />
          <button className="glass-btn icon prominent" onClick={() => nav.push(<QuizEditorScreen />)} aria-label="Tạo bài test">
            <Icon name="plus" size={22} stroke={2.3} />
          </button>
        </>
      }
      headerExtra={
        <div style={{ padding: '0 16px 8px' }}>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'open', label: 'Đang mở', count: counts.open },
              { value: 'draft', label: 'Nháp', count: counts.draft },
              { value: 'closed', label: 'Đã kết thúc' },
            ]}
          />
        </div>
      }
    >
      {!!myTodo.length && (
        <Section title="Bài test của tôi">
          <QuizList rows={myTodo} onOpen={(q) => nav.push(<QuizTakeScreen quizId={q.id} />)} resultOf={resultOf} />
        </Section>
      )}
      {d.loading ? (
        <Loading />
      ) : !list.length ? (
        <Empty
          icon="quiz"
          title={tab === 'draft' ? 'Không có bản nháp' : tab === 'open' ? 'Chưa có bài test đang mở' : 'Chưa có bài test đã kết thúc'}
          text={tab === 'open' ? 'Tạo bài test CTKM: dán đề từ Zalo / Word hoặc soạn từng câu, chọn người làm và hạn chót.' : undefined}
          action={
            tab !== 'closed' ? (
              <button className="btn sm tinted" onClick={() => nav.push(<QuizEditorScreen />)}>
                <Icon name="plus" size={16} />
                Tạo bài test
              </button>
            ) : undefined
          }
        />
      ) : (
        <Section>
          <div className="quiz-cards">
            {list.map((q) => (
              <SwipeRow
                key={q.id}
                actions={[
                  ...(q.status === 'open' ? [{ label: 'Kết thúc', icon: 'lock' as const, color: 'orange', onClick: () => void finishQuiz(q) }] : []),
                  { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => removeQuiz(q) },
                ]}
              >
                <ManagerQuizCard q={q} onOpen={() => nav.push(q.status === 'draft' ? <QuizEditorScreen id={q.id} /> : <QuizDetailScreen id={q.id} />)} />
              </SwipeRow>
            ))}
          </div>
        </Section>
      )}
    </Page>
  );
}

function QuizList({ rows, onOpen, resultOf }: { rows: { q: Quiz; st: MyQuizState }[]; onOpen: (q: Quiz) => void; resultOf: (q: Quiz) => QuizResult | undefined }) {
  return (
    <Group>
      {rows.map(({ q, st }) => {
        const r = resultOf(q);
        const done = (r?.attempts || 0) > 0;
        return (
          <Cell
            key={q.id}
            leading={
              done ? (
                <Ring value={r?.bestPct || 0} total={100} size={40} width={5} color={st === 'passed' ? 'var(--green)' : 'var(--orange)'}>
                  <span style={{ fontSize: 11, fontWeight: 700 }}>{r?.bestPct}</span>
                </Ring>
              ) : (
                <span className="quiz-cell-icon">
                  <Icon name="quiz" size={20} />
                </span>
              )
            }
            sepInset={68}
            title={q.title}
            sub={dueLine(q)}
            trailing={
              <Pill sm color={STATE_META[st].color} icon={st === 'passed' && isExcellent(r?.bestPct) ? 'trophy' : undefined}>
                {STATE_META[st].label}
              </Pill>
            }
            chevron
            onClick={() => onOpen(q)}
          />
        );
      })}
    </Group>
  );
}

function ManagerQuizCard({ q, onOpen }: { q: Quiz; onOpen: () => void }) {
  const d = useStoreData();
  const sum = q.status === 'open' ? quizSummary(q, d.quizResults, d.byUid) : null;
  return (
    <button className="card quiz-mcard" onClick={onOpen}>
      <div className="row gap12">
        {sum ? (
          <Ring value={sum.done} total={sum.assigned || 1} size={50} width={6} color="var(--tint)">
            <span style={{ fontSize: 12, fontWeight: 700 }}>
              {sum.done}/{sum.assigned}
            </span>
          </Ring>
        ) : (
          <span className="quiz-cell-icon big">
            <Icon name={q.status === 'draft' ? 'pencil' : 'quiz'} size={22} />
          </span>
        )}
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="t-headline ellipsis">{q.title}</div>
          <div className="t-foot c2 ellipsis">{dueLine(q)}</div>
          {q.status === 'open' && isPending(q.openAt) && (
            <div style={{ marginTop: 4 }}>
              <SendBadge at={q.openAt} />
            </div>
          )}
          {sum && !isPending(q.openAt) && (
            <div className="quiz-mini-kpi">
              <span className="c-green">Đạt {sum.passed}</span>
              <span className="c-red">Không đạt {sum.failed}</span>
              <span className="c-orange">Chưa làm {sum.todo}</span>
            </div>
          )}
        </div>
        {q.status === 'draft' ? <Pill sm>Nháp</Pill> : q.status === 'closed' ? <Pill sm>Đã kết thúc</Pill> : <Icon name="chevronRight" size={18} className="c3" />}
      </div>
    </button>
  );
}

// ---------------- Thống kê một bài test (quản lý) ----------------
export function QuizDetailScreen({ id }: { id: string }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const quizDoc = useDoc<Quiz>('quizzes', id);
  const keyDoc = useDoc<QuizKeyDoc>('quizKeys', id);
  const results = useWatch<QuizResult>('quizResults', s.storeCode ? [['storeCode', '==', s.storeCode], ['quizId', '==', id]] : null);
  const attempts = useWatch<QuizAttempt>('quizAttempts', s.storeCode ? [['storeCode', '==', s.storeCode], ['quizId', '==', id]] : null);
  const [group, setGroup] = useState<string>('');
  const [tab, setTab] = useState<'people' | 'questions'>('people');
  const q = quizDoc.data;
  const groups = useMemo(() => [...new Set((q?.assignees || []).map((u) => d.byUid(u)).filter(Boolean).map((u) => personGroup(u!)))].sort((a, b) => a.localeCompare(b, 'vi')), [q, d]);
  if (quizDoc.loading) return <Page title="Bài test" large={false}><Loading /></Page>;
  if (!q) return <Page title="Bài test" large={false}><Empty icon="quiz" title="Không tìm thấy bài test" text="Bài test đã bị xoá." /></Page>;
  const sum = quizSummary(q, results.data, d.byUid, group || null);
  const ended = quizEnded(q);
  const failedUids = sum.rows.filter((r) => r.state === 'failed').map((r) => r.user.uid);
  const todoUids = sum.rows.filter((r) => r.state === 'todo' || r.state === 'doing').map((r) => r.user.uid);

  const menu = async () => {
    const v = await ui.actions(
      [
        { label: 'Sửa bài test', icon: 'pencil', value: 'edit' },
        { label: 'Làm thử', icon: 'play', value: 'try' },
        { label: 'Nhân bản', icon: 'copy', value: 'copy' },
        { label: 'Xuất đề ra Excel', icon: 'download', value: 'xlsx' },
        q.status === 'open' ? { label: 'Kết thúc bài test ngay', icon: 'lock', value: 'close' } : { label: 'Mở lại, gia hạn 1 ngày', icon: 'repeat', value: 'reopen' },
        { label: 'Xoá bài test', icon: 'trash', destructive: true, value: 'del' },
      ],
      q.title,
    );
    try {
      if (v === 'edit') nav.push(<QuizEditorScreen id={q.id} />);
      if (v === 'copy') nav.push(<QuizEditorScreen copyOf={q.id} />);
      if (v === 'xlsx' && keyDoc.data) await downloadQuizFile(ui, decodeItems(keyDoc.data.items), q.title);
      if (v === 'try' && keyDoc.data) nav.push(<QuizTakeScreen preview={{ title: q.title, items: decodeItems(keyDoc.data.items), passPct: q.passPct, timeLimitMin: q.timeLimitMin }} />);
      if (v === 'close' && (await ui.confirm('Kết thúc bài test?', 'Bài đang làm dở được nộp tự động. Mọi người xem được đáp án và giải thích.', 'Kết thúc'))) {
        await closeQuiz(q, actor);
        ui.toast({ text: 'Đã kết thúc bài test', icon: 'check', color: 'green' });
      }
      if (v === 'reopen') {
        await reopenQuiz(q, now() + 86400000);
        ui.toast({ text: 'Đã mở lại bài test thêm 1 ngày', icon: 'check', color: 'green' });
      }
      if (v === 'del' && (await ui.confirm('Xoá bài test?', 'Xoá cả câu hỏi và kết quả của mọi người. Không khôi phục được.', 'Xoá', true))) {
        await deleteQuiz(q);
        ui.toast({ text: 'Đã xoá bài test', icon: 'trash' });
        nav.pop();
      }
    } catch (e) {
      ui.alert({ title: 'Chưa thực hiện được', message: saveErrorText(e) });
    }
  };

  const nudge = async (kind: 'todo' | 'failed') => {
    const uids = kind === 'todo' ? todoUids : failedUids;
    if (!uids.length) return;
    if (!(await ui.confirm(kind === 'todo' ? `Nhắc ${uids.length} người chưa làm?` : `Nhắc ${uids.length} người chưa đạt làm lại?`, undefined, 'Gửi nhắc'))) return;
    try {
      await nudgeQuiz(q, uids, actor, kind);
      ui.toast({ text: `Đã nhắc ${uids.length} người`, icon: 'bell', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
    }
  };

  const nudgeOne = async (r: QuizPersonRow) => {
    try {
      await nudgeQuiz(q, [r.user.uid], actor, r.state === 'failed' ? 'failed' : 'todo');
      ui.toast({ text: `Đã nhắc ${r.user.fullName}`, icon: 'bell', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
    }
  };

  const copyReport = async () => {
    const r = await shareText(quizReportText(q, sum, s.store?.name, group || null));
    if (r === 'copied') ui.toast({ text: 'Đã chép báo cáo, dán vào Zalo', icon: 'copy', color: 'green' });
    else if (r === 'failed') ui.toast({ text: 'Chưa chép được', icon: 'warning' });
  };

  return (
    <Page
      title={q.title}
      large={false}
      right={
        <button className="glass-btn icon" onClick={menu} aria-label="Thao tác bài test">
          <Icon name="ellipsis" size={22} />
        </button>
      }
    >
      <div className="quiz-detail-head">
        <div className="t-title2">{q.title}</div>
        <div className="t-foot c2">{dueLine(q)} · đạt từ {q.passPct}%</div>
        <div className="row gap8" style={{ marginTop: 6 }}>
          {q.status === 'open' && isPending(q.openAt) ? <Pill sm color="purple">Hẹn gửi</Pill> : q.status === 'open' && !ended ? <Pill sm color="green">Đang mở</Pill> : <Pill sm>Đã kết thúc</Pill>}
          <Pill sm color="gray">{q.attemptsAllowed ? `${q.attemptsAllowed} lượt` : 'Không giới hạn lượt'}</Pill>
          {q.repeat ? <Pill sm color="blue">{repeatText(q.repeat).split(' · ')[0]}</Pill> : q.seriesOf ? <Pill sm color="blue">Kỳ lặp lại</Pill> : null}
        </div>
      </div>

      {q.status === 'open' && isPending(q.openAt) && (
        <div style={{ padding: '0 16px 6px' }}>
          <ScheduledNotice
            at={q.openAt}
            who="Người được giao"
            onSendNow={async () => {
              if (!(await ui.confirm('Gửi bài test ngay?', `${q.assignees.length} người nhận thông báo và làm bài được liền.`, 'Gửi ngay'))) return;
              try {
                await releaseQuiz(q, actor);
                ui.toast({ text: 'Đã gửi bài test', icon: 'send', color: 'green' });
              } catch (e) {
                ui.alert({ title: 'Chưa gửi được', message: saveErrorText(e) });
              }
            }}
          />
        </div>
      )}

      {groups.length > 1 && (
        <div className="chip-row" style={{ padding: '4px 16px 10px' }}>
          <button className={`chip${!group ? ' on' : ''}`} onClick={() => setGroup('')}>
            Tất cả
          </button>
          {groups.map((g) => (
            <button key={g} className={`chip${group === g ? ' on' : ''}`} onClick={() => setGroup(g)}>
              {g}
            </button>
          ))}
        </div>
      )}

      <Section>
        <div className="stat-grid quiz-kpis">
          <div className="stat">
            <div className="stat-label">
              <Icon name="people" size={17} className="tint" />
              Đã làm
            </div>
            <div className="row gap12" style={{ marginTop: 10 }}>
              <Ring value={sum.done} total={sum.assigned || 1} size={54} width={7} color="var(--tint)">
                <b style={{ fontSize: 13 }}>{sum.assigned ? Math.round((sum.done / sum.assigned) * 100) : 0}%</b>
              </Ring>
              <div>
                <div className="t-title2 tnum" aria-label="Đã làm">
                  {sum.done}/{sum.assigned}
                </div>
                <div className="t-foot c2">người</div>
              </div>
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">
              <Icon name="chart" size={17} className="c-orange" />
              Điểm trung bình
            </div>
            <div className="t-title2 tnum" style={{ marginTop: 10 }}>{sum.avgPct == null ? '—' : `${sum.avgPct}%`}</div>
            <div className="t-foot c2">{sum.excellent ? `${sum.excellent} người xuất sắc` : 'của người đã làm'}</div>
          </div>
          <div className="stat quiz-kpi pass">
            <div className="stat-label">
              <Icon name="check" size={17} className="c-green" />
              Đạt
            </div>
            <div className="t-title2 tnum c-green" aria-label="Đạt">{sum.passed}</div>
          </div>
          <div className="stat quiz-kpi fail">
            <div className="stat-label">
              <Icon name="xmark" size={17} className="c-red" />
              Không đạt
            </div>
            <div className="t-title2 tnum c-red" aria-label="Không đạt">{sum.failed}</div>
          </div>
          <div className="stat quiz-kpi todo">
            <div className="stat-label">
              <Icon name="clock" size={17} className="c-orange" />
              Chưa làm
            </div>
            <div className="t-title2 tnum c-orange" aria-label="Chưa làm">{sum.todo}</div>
          </div>
          <button className="stat" onClick={copyReport}>
            <div className="stat-label">
              <Icon name="copy" size={17} className="tint" />
              Báo cáo
            </div>
            <div className="t-sub tint" style={{ marginTop: 10, fontWeight: 600 }}>Chép gửi Zalo</div>
          </button>
        </div>
        {!ended && !isPending(q.openAt) && (!!todoUids.length || !!failedUids.length) && (
          <div className="row gap8" style={{ marginTop: 12 }}>
            {!!todoUids.length && (
              <button className="btn sm tinted grow" onClick={() => nudge('todo')}>
                <Icon name="bell" size={16} />
                Nhắc chưa làm ({todoUids.length})
              </button>
            )}
            {!!failedUids.length && (
              <button className="btn sm tinted grow" onClick={() => nudge('failed')}>
                <Icon name="retake" size={16} />
                Nhắc làm lại ({failedUids.length})
              </button>
            )}
          </div>
        )}
      </Section>

      <div style={{ padding: '4px 16px 0' }}>
        <Segmented
          fill
          value={tab}
          onChange={setTab}
          options={[
            { value: 'people', label: 'Nhân viên' },
            { value: 'questions', label: 'Từng câu' },
          ]}
        />
      </div>
      {tab === 'people' ? (
        <PeopleTab rows={sum.rows} quizId={q.id} onNudge={ended || isPending(q.openAt) ? undefined : (r) => void nudgeOne(r)} />
      ) : keyDoc.loading || attempts.loading ? (
        <Loading />
      ) : (
        <QuestionsTab keyDoc={keyDoc.data} attempts={attempts.data} results={results.data} rows={sum.rows} />
      )}
    </Page>
  );
}

function PeopleTab({ rows, quizId, onNudge }: { rows: QuizPersonRow[]; quizId: string; /** Bài đã kết thúc hoặc chưa đến giờ gửi thì không nhắc */ onNudge?: (r: QuizPersonRow) => void }) {
  const s = useSession();
  const nav = useNav();
  const ranked = rows
    .filter((r) => r.state === 'passed')
    .sort((a, b) => (b.result?.bestPct || 0) - (a.result?.bestPct || 0) || (a.result?.bestDurationMs || 0) - (b.result?.bestDurationMs || 0));
  const failed = rows.filter((r) => r.state === 'failed').sort((a, b) => (a.result?.bestPct || 0) - (b.result?.bestPct || 0));
  const todo = rows.filter((r) => r.state === 'todo' || r.state === 'doing').sort((a, b) => a.user.fullName.localeCompare(b.user.fullName, 'vi'));
  const sub = (r: QuizPersonRow) => {
    const x = r.result;
    if (!x || !x.attempts) return r.state === 'doing' ? 'Đang làm bài' : personGroup(r.user);
    const bits = [`${x.attempts} lượt`];
    if (x.bestDurationMs) bits.push(fmtSpent(x.bestDurationMs));
    if (x.leftApp) bits.push(`rời app ${x.leftApp} lần`);
    return bits.join(' · ');
  };
  const open = (r: QuizPersonRow) => r.result?.attempts && nav.push(<QuizReviewScreen quizId={quizId} uid={r.user.uid} />);
  const row = (r: QuizPersonRow, rank?: number) => (
    <SwipeRow
      key={r.user.uid}
      actions={[
        ...(onNudge && r.state !== 'passed' && r.user.uid !== s.auth?.uid ? [{ label: 'Nhắc', icon: 'bell' as const, color: 'orange', onClick: () => onNudge(r) }] : []),
        ...contactSwipe(r.user, s.auth?.uid),
      ]}
    >
      <Cell
        leading={
          <div className="quiz-rank-wrap">
            {rank != null && <span className={`quiz-rank r${rank}`}>{rank}</span>}
            <Avatar name={r.user.fullName} src={r.user.photoURL} size={36} />
          </div>
        }
        sepInset={rank != null ? 86 : 62}
        title={r.user.fullName}
        sub={sub(r)}
        trailing={
          r.result?.attempts ? (
            <span className={`quiz-score ${r.state}`}>
              {isExcellent(r.result.bestPct) && <Icon name="trophy" size={14} />}
              {r.result.bestPct}%
            </span>
          ) : (
            <Pill sm color={r.state === 'doing' ? 'blue' : 'orange'}>
              {r.state === 'doing' ? 'Đang làm' : 'Chưa làm'}
            </Pill>
          )
        }
        chevron={!!r.result?.attempts}
        onClick={r.result?.attempts ? () => open(r) : undefined}
      />
    </SwipeRow>
  );
  if (!rows.length) return <Empty icon="people" title="Chưa giao cho ai" />;
  return (
    <>
      {!!failed.length && (
        <Section title={`Không đạt (${failed.length})`} small>
          <Group>{failed.map((r) => row(r))}</Group>
        </Section>
      )}
      {!!todo.length && (
        <Section title={`Chưa làm (${todo.length})`} small>
          <Group>{todo.map((r) => row(r))}</Group>
        </Section>
      )}
      {!!ranked.length && (
        <Section title={`Đạt — xếp hạng (${ranked.length})`} small footer="Bằng điểm thì ai làm nhanh hơn xếp trên. Bảng xếp hạng chỉ quản lý xem được.">
          <Group>{ranked.map((r, i) => row(r, i + 1))}</Group>
        </Section>
      )}
    </>
  );
}

function QuestionsTab({ keyDoc, attempts, results, rows }: { keyDoc: QuizKeyDoc | null; attempts: QuizAttempt[]; results: QuizResult[]; rows: QuizPersonRow[] }) {
  const inScope = new Set(rows.map((r) => r.user.uid));
  const best = new Set(results.map((r) => r.bestAttempt).filter(Boolean));
  const used = attempts.filter((a) => a.submittedAt && best.has(a.id) && inScope.has(a.uid));
  const { questions } = useMemo(() => splitItems(decodeItems(keyDoc?.items)), [keyDoc]);
  const stats = useMemo(() => questionStats(questions, used), [questions, used]);
  if (!questions.length) return <Empty icon="quiz" title="Chưa có câu hỏi" />;
  if (!used.length) return <Empty icon="chart" title="Chưa có ai nộp bài" text="Tỉ lệ đúng từng câu sẽ hiện khi có người làm xong." />;
  const order = stats.map((st, i) => ({ st, i })).sort((a, b) => a.st.pct - b.st.pct);
  return (
    <Section small footer="Xếp câu khó nhất lên đầu (tính theo lượt điểm cao nhất của mỗi người). Câu nhiều người sai nên nhắc lại trong buổi họp đầu ca.">
      <div className="quiz-qstats">
        {order.map(({ st, i }) => {
          const qn = questions[i];
          return (
            <div key={qn.id} className="card quiz-qstat">
              <div className="row gap8">
                <span className="quiz-qnum">{i + 1}</span>
                <div className="grow quiz-qstat-text">{qn.text}</div>
                <b className={st.pct >= 80 ? 'c-green' : st.pct >= 50 ? 'c-orange' : 'c-red'}>{st.pct}%</b>
              </div>
              <div className="quiz-bar">
                <span style={{ width: `${st.pct}%` }} className={st.pct >= 80 ? 'good' : st.pct >= 50 ? 'mid' : 'low'} />
              </div>
              <div className="t-foot c2">
                {st.correct}/{st.answered} người đúng
                {st.topWrong ? ` · Sai nhiều nhất: “${st.topWrong.label}” (${st.topWrong.count})` : ''}
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/** Thẻ số liệu trên Tổng quan (quản lý): các bài test đang mở — đã làm, đạt, không đạt, chưa làm */
export function QuizKpiCard() {
  const d = useStoreData();
  const nav = useNav();
  const open = d.quizzes.filter((q) => q.status === 'open' && !quizEnded(q) && !isPending(q.openAt));
  const sums = open.map((q) => quizSummary(q, d.quizResults, d.byUid));
  const tot = sums.reduce((a, x) => ({ assigned: a.assigned + x.assigned, done: a.done + x.done, passed: a.passed + x.passed, failed: a.failed + x.failed, todo: a.todo + x.todo }), { assigned: 0, done: 0, passed: 0, failed: 0, todo: 0 });
  const target = open.length === 1 ? <QuizDetailScreen id={open[0].id} /> : <QuizHomeScreen />;
  return (
    <button className="stat quiz-kpi-wide" onClick={() => nav.push(target)} aria-label="Test CTKM">
      <div className="stat-label">
        <Icon name="quiz" size={17} className="c-pink" />
        Test CTKM
      </div>
      <div className="row gap12" style={{ marginTop: 10 }}>
        <Ring value={tot.done} total={tot.assigned || 1} size={54} width={7} color="var(--pink)">
          <span className="t-cap semibold tnum">{tot.assigned ? Math.round((tot.done / tot.assigned) * 100) : 0}%</span>
        </Ring>
        <div style={{ minWidth: 0 }}>
          <div className="t-title2 tnum">
            {tot.done}
            <span className="t-sub c2">/{tot.assigned} đã làm</span>
          </div>
          <div className={`t-foot ${tot.failed || tot.todo ? 'c-orange semibold' : 'c2'} ellipsis`}>
            {!open.length ? 'Chưa có bài test đang mở' : `Đạt ${tot.passed} · Không đạt ${tot.failed} · Chưa làm ${tot.todo}`}
          </div>
        </div>
      </div>
    </button>
  );
}
