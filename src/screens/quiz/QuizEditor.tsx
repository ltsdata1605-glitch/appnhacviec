// Soạn bài test CTKM (quản lý / phó quản lý): nội dung CTKM, câu hỏi (soạn tay hoặc dán đề), người làm, thời gian, chấm điểm.
import { useMemo, useRef, useState } from 'react';
import { useSession, useStoreData, useWatch, useDoc } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Check, Group, Img, Pill, Section, Segmented, SwipeRow, Switch, Loading } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { api } from '../../lib/backend';
import { compressImageFile } from '../../lib/image';
import { saveErrorText } from '../../lib/actions';
import { saveFiles } from '../../lib/download';
import { FileReadError, parseDelimited, readTableFile, XLSX_MIME } from '../../lib/xlsx';
import { looksTabular, quizFileName, quizWorkbook, rowsToItems, type QuizFileResult } from '../../lib/quizFile';
import { personGroup } from '../../lib/constants';
import { AI_PROMPT_STEPS, AI_PROMPTS } from '../../lib/quizPrompts';
import { vnAt, vnDate, vnTime, now } from '../../lib/time';
import { defaultSendAt, isPending, sendAtText, untilText } from '../../lib/schedule';
import {
  audienceLabel,
  decodeItems,
  blanksInText,
  emptyAudience,
  itemProblem,
  parseQuizText,
  publishQuiz,
  resolveAssignees,
  saveQuiz,
  DEFAULT_PASS_PCT,
  QUIZ_LIMITS,
  TRUE_FALSE,
  type QuizSettings,
} from '../../lib/quiz';
import type { Quiz, QuizAudience, QuizItem, QuizKeyDoc, QuizQType, QuizResult } from '../../lib/types';
import type { Repeat } from '../../lib/repeat';
import { RepeatSection } from '../../ui/RepeatSection';
import { PersonPicker, useActor } from '../shared';
import { QuizTakeScreen } from './QuizTake';

const TYPE_LABEL: Record<QuizQType, string> = { single: 'Chọn 1', multi: 'Chọn nhiều', truefalse: 'Đúng/Sai', blank: 'Điền chỗ trống' };
const LETTER = 'ABCDEFGH';
const rid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const SAMPLE_PASTE = `Câu 1: Giá máy lạnh Daikin 1HP trong CTKM là bao nhiêu? (x2)
A. 7.990.000
*B. 8.490.000
C. 8.990.000
Giải thích: Giảm 500.000đ so với giá niêm yết

Câu 2: Những sản phẩm nào được tặng quà?
*A. Tủ lạnh
B. Tivi
*C. Máy giặt

Câu 3: Khách trả góp 0% được giảm thêm 10%.
A. Đúng
*B. Sai

Câu 4: Mua máy lạnh được tặng ___ và giảm ___ khi thanh toán thẻ
Đáp án: ống đồng / bộ ống đồng | 500.000`;

function newItem(type: QuizQType = 'single'): QuizItem {
  const id = `q${rid()}`;
  if (type === 'truefalse') return { id, type, text: '', points: 1, options: TRUE_FALSE.map((o) => ({ ...o })), correct: [] };
  if (type === 'blank') return { id, type, text: '', points: 1, answers: [[]], blanks: 1 };
  return { id, type, text: '', points: 1, options: [0, 1, 2, 3].map(() => ({ id: `o${rid()}`, text: '' })), correct: [] };
}

/** Tải file Excel: file mẫu (có dòng ví dụ) hoặc các câu đang có. Gọi ngay trong lượt bấm (iPhone chặn chia sẻ nếu chờ lâu). */
export async function downloadQuizFile(ui: ReturnType<typeof useUI>, items: QuizItem[], title: string) {
  const sample = !items.length;
  const file = new File([quizWorkbook(items) as BlobPart], quizFileName(title, sample), { type: XLSX_MIME });
  const done = (r: string) => {
    if (r === 'downloaded') ui.toast({ text: sample ? 'Đã tải file mẫu về máy' : `Đã xuất ${items.length} câu ra file Excel`, icon: 'check', color: 'green' });
  };
  try {
    done(await saveFiles([file]));
  } catch {
    if (!(await ui.confirm(`Đã tạo xong ${file.name}`, 'Bấm Lưu để chọn nơi lưu trên máy.', 'Lưu'))) return;
    try {
      done(await saveFiles([file]));
    } catch {
      ui.alert({ title: 'Chưa lưu được file', message: 'Thử lại trên máy tính, hoặc dùng mục Dán đề.' });
    }
  }
}

/** Đọc file Excel / CSV câu hỏi */
export async function readQuizFile(f: File): Promise<QuizFileResult> {
  const rows = await readTableFile(f, (n) => n.includes('cau hoi'));
  return rowsToItems(rows, () => `q${rid()}`);
}

export const quizFileErrorText = (e: unknown) =>
  e instanceof FileReadError ? e.message : 'Không đọc được file. Chọn file Excel (.xlsx) hoặc CSV theo đúng file mẫu.';

async function uploadQuizImage(storeCode: string, f: File): Promise<string> {
  const { blob } = await compressImageFile(f, 1600);
  return api().upload(`quizzes/${storeCode}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`, blob, 'image/jpeg');
}

/** Màn soạn bài test. `id`: sửa bài đã có; `copyOf`: nhân bản từ bài khác */
export function QuizEditorScreen({ id, copyOf }: { id?: string; copyOf?: string }) {
  const quiz = useDoc<Quiz>('quizzes', id || copyOf);
  const key = useDoc<QuizKeyDoc>('quizKeys', id || copyOf);
  if ((id || copyOf) && (quiz.loading || key.loading)) return <Page title="Bài test" large={false}><Loading /></Page>;
  return <QuizEditorForm existing={id ? quiz.data : null} source={quiz.data} sourceItems={decodeItems(key.data?.items)} copy={!!copyOf} />;
}

function QuizEditorForm({ existing, source, sourceItems, copy }: { existing: Quiz | null; source: Quiz | null; sourceItems: QuizItem[]; copy: boolean }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const actor = useActor();
  const base = source;
  const [title, setTitle] = useState(base ? (copy ? `${base.title} (bản sao)` : base.title) : '');
  const [promo, setPromo] = useState(base?.promo || '');
  const [images, setImages] = useState<string[]>(base?.images || []);
  const [items, setItems] = useState<QuizItem[]>(() => JSON.parse(JSON.stringify(sourceItems)));
  // Nhân bản: giữ người làm bài như bài gốc (cùng nhóm / cùng người đã chọn).
  // Phạm vi cũ nay không còn ai (nhóm đổi tên, người đã nghỉ) thì giao đúng những người bài gốc đã giao còn làm ở kho.
  const [audience, setAudience] = useState<QuizAudience>(() => {
    if (!copy || !base) return base?.audience || emptyAudience();
    const kept = (base.assignees || []).filter((u) => d.active.some((m) => m.uid === u && m.status === 'active'));
    const a = base.audience;
    if (a && resolveAssignees(a, d.active, actor.uid).length) return { all: a.all, groups: [...a.groups], uids: [...a.uids] };
    return kept.length ? { all: false, groups: [], uids: kept } : a || emptyAudience();
  });
  const [passPct, setPassPct] = useState(base?.passPct || DEFAULT_PASS_PCT);
  const [attempts, setAttempts] = useState(base ? base.attemptsAllowed : 2);
  const [timeLimit, setTimeLimit] = useState(base ? base.timeLimitMin : 15);
  const [shuffleQ, setShuffleQ] = useState(base ? base.shuffleQuestions : true);
  const [shuffleO, setShuffleO] = useState(base ? base.shuffleOptions : true);
  const keepTimes = !!existing;
  // Hẹn giờ gửi: người được giao chưa thấy bài test, đến giờ app báo và mở bài. Bài đã gửi thì không hẹn lại.
  const sentAlready = existing?.status === 'open' && !isPending(existing.openAt);
  const [useOpenAt, setUseOpenAt] = useState(keepTimes && isPending(existing?.openAt));
  const firstSend = keepTimes && isPending(existing?.openAt) ? existing!.openAt! : defaultSendAt(null);
  const [openDate, setOpenDate] = useState(vnDate(firstSend));
  const [openTime, setOpenTime] = useState(vnTime(firstSend));
  const [useDue, setUseDue] = useState(keepTimes ? !!existing?.dueAt : true);
  const [dueDate, setDueDate] = useState(keepTimes && existing?.dueAt ? vnDate(existing.dueAt) : vnDate());
  const [dueTime, setDueTime] = useState(keepTimes && existing?.dueAt ? vnTime(existing.dueAt) : '21:00');
  // Lặp lại: mỗi kỳ máy chủ mở một bài test mới cùng đề (bản sao sẽ không lặp lại tiếp)
  const [series, setSeries] = useState<Repeat | null>(copy ? null : base?.repeat ?? null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const xlsRef = useRef<HTMLInputElement>(null);

  // Đã có người làm: khoá câu hỏi (sửa câu hỏi làm sai lệch điểm đã chấm)
  const results = useWatch<QuizResult>('quizResults', existing && s.storeCode ? [['storeCode', '==', s.storeCode], ['quizId', '==', existing.id]] : null);
  const locked = !!existing && results.data.some((r) => (r.started || 0) > 0 || (r.attempts || 0) > 0);

  const groups = useMemo(() => [...new Set(d.active.map(personGroup))].sort((a, b) => a.localeCompare(b, 'vi')), [d.active]);
  const assignees = useMemo(() => resolveAssignees(audience, d.active, existing?.createdBy || actor.uid), [audience, d.active, existing, actor.uid]);
  const problems = items.map(itemProblem);
  const bad = problems.filter(Boolean).length;
  const openAt = useOpenAt && openDate ? vnAt(openDate, openTime || '08:00') : null;
  const dueAt = useDue && dueDate ? vnAt(dueDate, dueTime || '21:00') : null;
  const timeProblem = openAt && openAt <= now() + 60000 ? 'Giờ gửi đã qua: chọn giờ muộn hơn bây giờ' : dueAt && dueAt <= (openAt || now()) ? (openAt ? 'Hạn chót phải sau giờ gửi' : 'Hạn chót phải sau lúc này') : null;

  const settings = (): QuizSettings => ({
    title,
    promo,
    images,
    audience,
    passPct,
    attemptsAllowed: attempts,
    timeLimitMin: timeLimit,
    shuffleQuestions: shuffleQ,
    shuffleOptions: shuffleO,
    openAt,
    dueAt,
    repeat: useDue && series ? { ...series, time: dueTime } : null,
    repeatDate: useDue && series ? (base?.repeat ? base.repeatDate ?? null : vnDate()) : null,
  });

  const editItem = (idx: number | null) => {
    if (locked && idx !== null) return void ui.toast({ text: 'Đã có người làm bài: không sửa câu hỏi được', icon: 'lock' });
    ui.sheet((c) => (
      <QuestionSheet
        item={idx === null ? newItem() : items[idx]}
        index={idx === null ? items.length : idx}
        storeCode={s.storeCode || ''}
        close={c}
        onSave={(it) => setItems((xs) => (idx === null ? [...xs, it] : xs.map((x, k) => (k === idx ? it : x))))}
      />
    ));
  };

  const itemMenu = async (idx: number) => {
    if (locked) return void ui.toast({ text: 'Đã có người làm bài: không sửa câu hỏi được', icon: 'lock' });
    const v = await ui.actions(
      [
        { label: 'Sửa câu hỏi', icon: 'pencil', value: 'edit' },
        { label: 'Nhân bản', icon: 'copy', value: 'dup' },
        ...(idx > 0 ? [{ label: 'Chuyển lên trên', icon: 'chevronUp' as const, value: 'up' }] : []),
        ...(idx < items.length - 1 ? [{ label: 'Chuyển xuống dưới', icon: 'chevronDown' as const, value: 'down' }] : []),
        { label: 'Xoá câu hỏi', icon: 'trash', destructive: true, value: 'del' },
      ],
      `Câu ${idx + 1}`,
    );
    if (v === 'edit') editItem(idx);
    if (v === 'dup') setItems((xs) => [...xs.slice(0, idx + 1), { ...JSON.parse(JSON.stringify(xs[idx])), id: `q${rid()}` }, ...xs.slice(idx + 1)]);
    if (v === 'up' || v === 'down') {
      const j = v === 'up' ? idx - 1 : idx + 1;
      setItems((xs) => {
        const a = [...xs];
        [a[idx], a[j]] = [a[j], a[idx]];
        return a;
      });
    }
    if (v === 'del') await delItem(idx);
  };

  /** Xoá một câu sau khi xác nhận (dùng chung cho menu và vuốt xoá) */
  const delItem = async (idx: number) => {
    if (locked) return void ui.toast({ text: 'Đã có người làm bài: không sửa câu hỏi được', icon: 'lock' });
    if (await ui.confirm(`Xoá câu ${idx + 1}?`, undefined, 'Xoá', true)) setItems((xs) => xs.filter((_, k) => k !== idx));
  };

  const addParsed = (add: QuizItem[], replace: boolean) => setItems((xs) => (replace ? add : [...xs, ...add].slice(0, QUIZ_LIMITS.questions)));
  const pasteImport = () => {
    if (locked) return void ui.toast({ text: 'Đã có người làm bài: không sửa câu hỏi được', icon: 'lock' });
    ui.sheet((c) => <PasteSheet close={c} hasItems={items.length > 0} onAdd={addParsed} />);
  };

  // File Excel: tải file mẫu / xuất các câu đang có; nhập câu hỏi từ file
  const fileMenu = async () => {
    if (!items.length) return downloadQuizFile(ui, [], title);
    const v = await ui.actions(
      [
        { label: 'Tải file mẫu (có ví dụ, hướng dẫn)', icon: 'doc', value: 'sample' },
        { label: `Xuất ${items.length} câu đang có ra Excel`, icon: 'download', value: 'items' },
      ],
      'File Excel câu hỏi',
    );
    if (v) await downloadQuizFile(ui, v === 'items' ? items : [], title);
  };
  const pickFile = () => {
    if (locked) return void ui.toast({ text: 'Đã có người làm bài: không sửa câu hỏi được', icon: 'lock' });
    xlsRef.current?.click();
  };
  const onQuizFile = async (f: File | undefined) => {
    if (xlsRef.current) xlsRef.current.value = '';
    if (!f) return;
    let r: QuizFileResult;
    try {
      r = await readQuizFile(f);
    } catch (e) {
      return void ui.alert({ title: 'Chưa đọc được file', message: quizFileErrorText(e) });
    }
    if (!r.items.length)
      return void ui.alert({
        title: 'File chưa có câu hỏi nào',
        message: r.skipped
          ? `File chỉ có ${r.skipped} dòng ví dụ (STT bắt đầu bằng VD). Điền câu hỏi của bạn vào các dòng bên dưới (hoặc đổi STT thành số) rồi nhập lại.`
          : 'Kiểm tra file theo đúng file mẫu: cột Câu hỏi, Phương án A–H, Đáp án đúng.',
      });
    ui.sheet((c) => <ImportSheet close={c} name={f.name} result={r} hasItems={items.length > 0} onAdd={addParsed} />);
  };

  const pickAudience = () =>
    ui.sheet((c) => <AudienceSheet value={audience} groups={groups} creatorUid={existing?.createdBy || actor.uid} close={c} onDone={setAudience} />);

  const onImages = async (files: FileList | null) => {
    if (!files?.length || !s.storeCode) return;
    setUploading(true);
    try {
      for (const f of Array.from(files).slice(0, 10 - images.length)) {
        const url = await uploadQuizImage(s.storeCode, f);
        setImages((x) => [...x, url]);
      }
    } catch {
      ui.alert({ title: 'Chưa tải được hình', message: 'Kiểm tra kết nối mạng rồi thử lại.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const preview = () => {
    if (!items.length) return void ui.toast({ text: 'Chưa có câu hỏi', icon: 'info' });
    nav.push(<QuizTakeScreen preview={{ title: title || 'Bài test', items, passPct, timeLimitMin: timeLimit }} />);
  };

  const save = async (publish: boolean) => {
    if (busy || !s.storeCode) return;
    if (title.trim().length < 3) return void ui.alert({ title: 'Chưa có tên bài test', message: 'Đặt tên bài test (ít nhất 3 ký tự), ví dụ: CTKM máy lạnh tháng 12.' });
    if (publish || existing?.status === 'open') {
      if (!items.length) return void ui.alert({ title: 'Chưa có câu hỏi', message: 'Thêm câu hỏi hoặc dán đề trước khi mở bài test.' });
      if (bad) return void ui.alert({ title: `Còn ${bad} câu chưa hoàn chỉnh`, message: 'Các câu có dấu đỏ cần sửa trước khi mở bài test.' });
      if (!assignees.length) return void ui.alert({ title: 'Chưa có người làm bài', message: 'Chọn người hoặc nhóm làm bài test.' });
      if (timeProblem) return void ui.alert({ title: 'Kiểm tra lại thời gian', message: timeProblem });
    }
    setBusy(true);
    try {
      const keepOpen = existing?.status === 'open';
      const id = await saveQuiz({ storeCode: s.storeCode, settings: settings(), items, by: actor, existing, assignees: keepOpen ? assignees : undefined });
      if (publish) {
        const later = openAt && openAt > now();
        if (!(await ui.confirm(later ? `Hẹn gửi bài test cho ${assignees.length} người?` : `Mở bài test cho ${assignees.length} người?`, later ? `Mọi người chưa thấy bài test cho đến ${sendAtText(openAt)}. Đến giờ app gửi thông báo và mở bài.` : 'Mọi người nhận thông báo và làm bài được ngay.', later ? 'Hẹn gửi' : 'Mở bài test'))) {
          ui.toast({ text: 'Đã lưu nháp', icon: 'check', color: 'green' });
          nav.pop();
          return;
        }
        const fresh = { ...(existing || {}), ...settings(), id, storeCode: s.storeCode, questionCount: items.length } as unknown as Quiz;
        await publishQuiz(fresh, assignees, actor);
        ui.toast({ text: later ? `Đã hẹn gửi lúc ${sendAtText(openAt)}` : `Đã mở bài test cho ${assignees.length} người`, icon: later ? 'send' : 'check', color: 'green' });
      } else ui.toast({ text: existing ? 'Đã lưu bài test' : 'Đã lưu nháp', icon: 'check', color: 'green' });
      nav.pop();
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được bài test', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const isDraft = !existing || existing.status === 'draft';
  return (
    <Page
      title={existing ? 'Sửa bài test' : copy ? 'Nhân bản bài test' : 'Bài test mới'}
      large={false}
      right={
        <button className="glass-btn" onClick={preview} aria-label="Làm thử">
          <Icon name="play" size={18} />
          Làm thử
        </button>
      }
      footer={
        isDraft ? (
          <>
            <button className="btn gray block" disabled={busy} onClick={() => save(false)}>
              Lưu nháp
            </button>
            <button className="btn block" disabled={busy} onClick={() => save(true)}>
              {busy ? <span className="spinner" /> : openAt ? 'Hẹn gửi' : 'Mở bài test'}
            </button>
          </>
        ) : (
          <button className="btn block" disabled={busy} onClick={() => save(false)}>
            {busy ? <span className="spinner" /> : 'Lưu thay đổi'}
          </button>
        )
      }
    >
      <Section title="Thông tin bài test" small>
        <Group>
          <div className="field">
            <label>Tên bài test</label>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="VD: CTKM máy lạnh tháng 12" aria-label="Tên bài test" />
          </div>
          <textarea
            className="textarea"
            value={promo}
            maxLength={5000}
            onChange={(e) => setPromo(e.target.value)}
            placeholder="Nội dung CTKM để nhân viên đọc trước khi làm (tuỳ chọn): sản phẩm áp dụng, mức giảm, quà tặng, thời gian…"
            aria-label="Nội dung CTKM"
            rows={4}
          />
        </Group>
        <div className="quiz-thumbs">
          {images.map((u, i) => (
            <div key={u} className="quiz-thumb">
              <Img src={u} />
              <button className="quiz-thumb-x" aria-label="Bỏ hình" onClick={() => setImages((x) => x.filter((_, k) => k !== i))}>
                <Icon name="xmark" size={13} stroke={2.6} />
              </button>
            </div>
          ))}
          {images.length < 10 && (
            <button className="quiz-thumb add" onClick={() => fileRef.current?.click()} disabled={uploading} aria-label="Thêm hình CTKM">
              {uploading ? <span className="spinner" /> : <Icon name="photo" size={22} />}
              <span>Hình CTKM</span>
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => onImages(e.target.files)} />
        </div>
      </Section>

      <Section
        title={`Câu hỏi (${items.length})`}
        small
        footer={locked ? 'Đã có người làm bài nên không sửa câu hỏi được. Muốn đổi câu hỏi, hãy nhân bản bài test.' : 'Bấm vào câu hỏi để sửa. Câu x2 được tính gấp đôi điểm.'}
      >
        {!locked && (
          <>
            <div className="row gap8" style={{ marginBottom: 8 }}>
              <button className="btn sm tinted grow" onClick={pasteImport}>
                <Icon name="doc" size={16} />
                Dán đề
              </button>
              <button className="btn sm tinted grow" onClick={() => editItem(null)}>
                <Icon name="plus" size={16} />
                Thêm câu hỏi
              </button>
            </div>
            <div className="row gap8" style={{ marginBottom: 10 }}>
              <button className="btn sm gray grow" onClick={pickFile}>
                <Icon name="arrowUp" size={16} />
                Nhập file Excel
              </button>
              <button className="btn sm gray grow" onClick={fileMenu}>
                <Icon name="download" size={16} />
                Tải file mẫu
              </button>
            </div>
          </>
        )}
        {locked && items.length > 0 && (
          <button className="btn sm gray" style={{ marginBottom: 10 }} onClick={() => downloadQuizFile(ui, items, title)}>
            <Icon name="download" size={16} />
            Xuất đề ra Excel
          </button>
        )}
        <input
          ref={xlsRef}
          type="file"
          accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          hidden
          aria-label="Chọn file câu hỏi"
          onChange={(e) => onQuizFile(e.target.files?.[0])}
        />
        {items.length ? (
          <div className="quiz-qlist">
            {items.map((it, i) => (
              <SwipeRow key={it.id} actions={locked ? [] : [{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => delItem(i) }]}>
                <button className={`quiz-qcard${problems[i] ? ' bad' : ''}`} onClick={() => editItem(i)} onContextMenu={(e) => (e.preventDefault(), itemMenu(i))}>
                  <div className="row gap8">
                    <span className="quiz-qnum">{i + 1}</span>
                    <Pill sm color="gray">
                      {TYPE_LABEL[it.type]}
                    </Pill>
                    {it.points === 2 && (
                      <Pill sm color="orange">
                        x2
                      </Pill>
                    )}
                    {it.image && <Icon name="photo" size={15} className="c2" />}
                    <span className="grow" />
                    <span
                      className="glass-btn icon sm"
                      role="button"
                      aria-label={`Thao tác câu ${i + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        itemMenu(i);
                      }}
                    >
                      <Icon name="ellipsis" size={18} />
                    </span>
                  </div>
                  <div className="quiz-qtext">{it.text || <span className="c3">(Chưa có nội dung)</span>}</div>
                  {it.type === 'blank' ? (
                    <div className="quiz-qkey">
                      {(it.answers || []).map((a, k) => (
                        <span key={k} className="quiz-key-chip ok">
                          {(it.answers?.length || 0) > 1 ? `Ô ${k + 1}: ` : ''}
                          {a.join(' / ') || '…'}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="quiz-qkey">
                      {(it.options || []).map((o, k) => (
                        <span key={o.id} className={`quiz-key-chip${it.correct?.includes(o.id) ? ' ok' : ''}`}>
                          {it.type === 'truefalse' ? '' : `${LETTER[k]}. `}
                          {o.text || '…'}
                        </span>
                      ))}
                    </div>
                  )}
                  {problems[i] && (
                    <div className="quiz-qbad">
                      <Icon name="warning" size={14} />
                      {problems[i]}
                    </div>
                  )}
                </button>
              </SwipeRow>
            ))}
          </div>
        ) : (
          <div className="card center">
            <div className="t-sub c2">Chưa có câu hỏi. Dán đề từ Zalo / Word (đánh dấu * trước đáp án đúng), nhập file Excel theo file mẫu, hoặc thêm từng câu.</div>
          </div>
        )}
      </Section>

      <Section
        title="Người làm bài"
        small
        footer={`${copy ? 'Giữ người làm bài như bài gốc. ' : ''}Sẽ giao cho ${assignees.length} người${existing?.status === 'open' ? '. Người mới được thêm sẽ nhận thông báo.' : '.'}`}
      >
        <Group>
          <Cell icon="people" iconColor="indigo" title="Giao cho" detail={audienceLabel(audience, (u) => d.nameOf(u))} chevron onClick={pickAudience} />
        </Group>
      </Section>

      <Section
        title="Thời gian"
        small
        footer={
          timeProblem ? (
            <span className="c-red semibold send-problem">{timeProblem}</span>
          ) : openAt ? (
            <span className="send-hint">
              Người được giao chưa thấy bài test cho đến <b>{sendAtText(openAt)}</b> ({untilText(openAt)}). Đến giờ app gửi thông báo và mở bài. Hết hạn bài test tự đóng.
            </span>
          ) : (
            'Hết hạn bài test tự đóng, bài đang làm dở được nộp tự động. Nhắc người chưa làm trước hạn 2 giờ.'
          )
        }
      >
        <Group>
          {!sentAlready && (
            <Cell
              icon="send"
              iconColor="indigo"
              title="Hẹn giờ gửi"
              trailing={
                <Switch
                  checked={useOpenAt}
                  onChange={(on) => {
                    if (on && vnAt(openDate, openTime) <= now() + 60000) {
                      const at = defaultSendAt(dueAt);
                      setOpenDate(vnDate(at));
                      setOpenTime(vnTime(at));
                    }
                    setUseOpenAt(on);
                  }}
                  label="Hẹn giờ gửi"
                />
              }
            />
          )}
          {useOpenAt && !sentAlready && (
            <>
              <div className="field">
                <label>Ngày gửi</label>
                <input type="date" className="send-date" value={openDate} min={vnDate()} onChange={(e) => e.target.value && setOpenDate(e.target.value)} />
              </div>
              <div className="field">
                <label>Giờ gửi</label>
                <input type="time" className="send-time" value={openTime} onChange={(e) => e.target.value && setOpenTime(e.target.value)} />
              </div>
            </>
          )}
          <Cell title="Hạn chót" trailing={<Switch checked={useDue} onChange={setUseDue} label="Hạn chót" />} />
          {useDue && (
            <>
              <div className="field">
                <label>Ngày hạn</label>
                <input type="date" value={dueDate} onChange={(e) => e.target.value && setDueDate(e.target.value)} aria-label="Ngày hạn" />
              </div>
              <div className="field">
                <label>Giờ hạn</label>
                <input type="time" value={dueTime} onChange={(e) => e.target.value && setDueTime(e.target.value)} aria-label="Giờ hạn" />
              </div>
            </>
          )}
        </Group>
        <RepeatSection value={series} onChange={setSeries} time={dueTime} hasDue={useDue} />
        <div className="quiz-sublabel">Thời gian làm mỗi lượt</div>
        <Segmented
          fill
          value={String(timeLimit)}
          onChange={(v) => setTimeLimit(Number(v))}
          options={[
            { value: '0', label: 'Không' },
            { value: '5', label: '5 ph' },
            { value: '10', label: '10 ph' },
            { value: '15', label: '15 ph' },
            { value: '20', label: '20 ph' },
            { value: '30', label: '30 ph' },
          ]}
        />
      </Section>

      <Section title="Chấm điểm" small footer={`Đạt khi được từ ${passPct}% điểm trở lên; từ 90% là xuất sắc. Làm nhiều lượt thì lấy lượt điểm cao nhất.`}>
        <div className="quiz-sublabel">Điểm đạt</div>
        <Segmented
          fill
          value={String(passPct)}
          onChange={(v) => setPassPct(Number(v))}
          options={[50, 60, 70, 80, 90, 100].map((n) => ({ value: String(n), label: `${n}%` }))}
        />
        <div className="quiz-sublabel">Số lượt được làm</div>
        <Segmented
          fill
          value={String(attempts)}
          onChange={(v) => setAttempts(Number(v))}
          options={[
            { value: '1', label: '1 lượt' },
            { value: '2', label: '2 lượt' },
            { value: '3', label: '3 lượt' },
            { value: '0', label: 'Không giới hạn' },
          ]}
        />
        <Group style={{ marginTop: 12 }}>
          <Cell title="Xáo trộn thứ tự câu hỏi" sub="Mỗi người một thứ tự khác nhau" trailing={<Switch checked={shuffleQ} onChange={setShuffleQ} label="Xáo trộn câu hỏi" />} />
          <Cell title="Xáo trộn phương án" sub="Trừ câu Đúng/Sai" trailing={<Switch checked={shuffleO} onChange={setShuffleO} label="Xáo trộn phương án" />} />
        </Group>
      </Section>
    </Page>
  );
}

// ---------------- Soạn một câu hỏi ----------------
function QuestionSheet({ item, index, storeCode, close, onSave }: { item: QuizItem; index: number; storeCode: string; close: () => void; onSave: (it: QuizItem) => void }) {
  const ui = useUI();
  const [it, setIt] = useState<QuizItem>(() => JSON.parse(JSON.stringify(item)));
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const problem = itemProblem(it);
  const set = (p: Partial<QuizItem>) => setIt((x) => ({ ...x, ...p }));

  const changeType = (type: QuizQType) => {
    if (type === it.type) return;
    if (type === 'truefalse') return set({ type, options: TRUE_FALSE.map((o) => ({ ...o })), correct: [], answers: undefined, partial: undefined });
    if (type === 'blank') return set({ type, options: undefined, correct: undefined, partial: undefined, answers: it.answers?.length ? it.answers : [[]] });
    const opts = it.type === 'single' || it.type === 'multi' ? it.options : newItem().options;
    set({ type, options: opts, correct: type === 'single' ? (it.correct || []).slice(0, 1) : it.correct || [], answers: undefined, partial: type === 'multi' ? it.partial : undefined });
  };

  const toggleCorrect = (oid: string) => {
    if (it.type === 'multi') set({ correct: it.correct?.includes(oid) ? it.correct.filter((x) => x !== oid) : [...(it.correct || []), oid] });
    else set({ correct: [oid] });
  };

  const syncBlanks = (text: string) => {
    if (it.type !== 'blank') return set({ text });
    const n = Math.max(1, blanksInText(text));
    const answers = [...(it.answers || [])];
    while (answers.length < n) answers.push([]);
    set({ text, answers: answers.slice(0, Math.max(n, 1)), blanks: n });
  };

  const insertBlank = () => {
    const el = textRef.current;
    const pos = el?.selectionStart ?? it.text.length;
    const next = `${it.text.slice(0, pos)}${pos && it.text[pos - 1] !== ' ' ? ' ' : ''}___ ${it.text.slice(pos)}`;
    syncBlanks(next);
    setTimeout(() => el?.focus(), 0);
  };

  const onImage = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      set({ image: await uploadQuizImage(storeCode, f) });
    } catch {
      ui.alert({ title: 'Chưa tải được hình', message: 'Kiểm tra kết nối mạng rồi thử lại.' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const done = () => {
    setTried(true);
    if (problem) return;
    const clean: QuizItem = { ...it, text: it.text.trim(), explain: it.explain?.trim() || undefined };
    if (clean.type === 'blank') clean.answers = (clean.answers || []).map((a) => a.map((x) => x.trim()).filter(Boolean));
    else clean.options = (clean.options || []).map((o) => ({ ...o, text: o.text.trim() }));
    onSave(clean);
    close();
  };

  return (
    <>
      <SheetHead title={`Câu ${index + 1}`} onCancel={close} onDone={done} doneLabel="Xong" />
      <div className="sheet-body">
        <Section small>
          <Segmented<QuizQType> fill value={it.type} onChange={changeType} options={(['single', 'multi', 'truefalse', 'blank'] as QuizQType[]).map((v) => ({ value: v, label: TYPE_LABEL[v] }))} />
        </Section>
        <Section title="Câu hỏi" small footer={it.type === 'blank' ? 'Gõ ___ (3 dấu gạch dưới) ở chỗ cần điền. Không có ___ thì người làm gõ câu trả lời bên dưới câu hỏi.' : undefined}>
          <Group>
            <textarea ref={textRef} className="textarea" rows={3} value={it.text} maxLength={QUIZ_LIMITS.text} onChange={(e) => syncBlanks(e.target.value)} placeholder="Nội dung câu hỏi" aria-label="Nội dung câu hỏi" />
          </Group>
          <div className="row gap8" style={{ marginTop: 8, flexWrap: 'wrap' }}>
            {it.type === 'blank' && (
              <button className="btn sm gray" onClick={insertBlank}>
                <Icon name="plus" size={15} />
                Chèn chỗ trống ___
              </button>
            )}
            {it.image ? (
              <div className="quiz-thumb">
                <Img src={it.image} />
                <button className="quiz-thumb-x" aria-label="Bỏ hình câu hỏi" onClick={() => set({ image: null })}>
                  <Icon name="xmark" size={13} stroke={2.6} />
                </button>
              </div>
            ) : (
              <button className="btn sm gray" onClick={() => fileRef.current?.click()} disabled={uploading}>
                {uploading ? <span className="spinner" /> : <Icon name="photo" size={15} />}
                Thêm hình
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onImage(e.target.files)} />
          </div>
        </Section>

        {it.type === 'blank' ? (
          <Section title="Đáp án" small footer="Nhiều cách ghi đúng thì cách nhau bởi dấu /. Không phân biệt hoa thường, có dấu hay không; số 1.990.000 = 1990000 = 1tr990.">
            <Group>
              {(it.answers || [[]]).map((a, k) => (
                <div key={k} className="field">
                  <label>{(it.answers?.length || 1) > 1 ? `Ô ${k + 1}` : 'Đáp án'}</label>
                  <input
                    value={a.join(' / ')}
                    onChange={(e) => {
                      const v = e.target.value.split('/').map((x) => x.trimStart());
                      set({ answers: (it.answers || [[]]).map((x, j) => (j === k ? v : x)) });
                    }}
                    onBlur={() => set({ answers: (it.answers || []).map((x) => x.map((y) => y.trim())) })}
                    placeholder="VD: ống đồng / bộ ống đồng"
                    aria-label={`Đáp án ô ${k + 1}`}
                  />
                </div>
              ))}
            </Group>
          </Section>
        ) : (
          <Section title={it.type === 'multi' ? 'Phương án (chọn các đáp án đúng)' : 'Phương án (chọn đáp án đúng)'} small>
            <Group>
              {(it.options || []).map((o, k) => (
                <div key={o.id} className="cell quiz-opt-edit">
                  <button type="button" className="quiz-opt-mark" onClick={() => toggleCorrect(o.id)} aria-label={`Đáp án đúng ${it.type === 'truefalse' ? o.text : LETTER[k]}`} aria-pressed={!!it.correct?.includes(o.id)}>
                    <Check on={!!it.correct?.includes(o.id)} />
                  </button>
                  {it.type === 'truefalse' ? (
                    <div className="grow" style={{ fontSize: 17 }}>
                      {o.text}
                    </div>
                  ) : (
                    <>
                      <span className="c2" style={{ width: 18 }}>
                        {LETTER[k]}.
                      </span>
                      <input
                        className="input grow"
                        value={o.text}
                        maxLength={QUIZ_LIMITS.option}
                        onChange={(e) => set({ options: it.options!.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)) })}
                        placeholder={`Phương án ${LETTER[k]}`}
                        aria-label={`Phương án ${LETTER[k]}`}
                      />
                      {(it.options?.length || 0) > 2 && (
                        <button
                          type="button"
                          className="glass-btn icon sm"
                          aria-label={`Bỏ phương án ${LETTER[k]}`}
                          onClick={() => set({ options: it.options!.filter((x) => x.id !== o.id), correct: (it.correct || []).filter((x) => x !== o.id) })}
                        >
                          <Icon name="minus" size={16} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
              {it.type !== 'truefalse' && (it.options?.length || 0) < QUIZ_LIMITS.options && (
                <Cell icon="plus" iconColor="green" title="Thêm phương án" onClick={() => set({ options: [...(it.options || []), { id: `o${rid()}`, text: '' }] })} />
              )}
            </Group>
            {it.type === 'multi' && (
              <Group style={{ marginTop: 12 }}>
                <Cell title="Cho điểm từng phần" sub="Tắt: phải chọn đúng và đủ mới có điểm" trailing={<Switch checked={!!it.partial} onChange={(v) => set({ partial: v })} label="Cho điểm từng phần" />} />
              </Group>
            )}
          </Section>
        )}

        <Section title="Điểm" small>
          <Segmented
            fill
            value={it.points === 2 ? '2' : '1'}
            onChange={(v) => set({ points: Number(v) })}
            options={[
              { value: '1', label: 'Thường (x1)' },
              { value: '2', label: 'Quan trọng (x2)' },
            ]}
          />
        </Section>
        <Section title="Giải thích (hiện sau khi bài test kết thúc)" small>
          <Group>
            <textarea className="textarea" rows={2} value={it.explain || ''} maxLength={QUIZ_LIMITS.explain} onChange={(e) => set({ explain: e.target.value })} placeholder="VD: Giá giảm 500.000đ so với giá niêm yết" aria-label="Giải thích" />
          </Group>
        </Section>
        {tried && problem && (
          <div className="quiz-qbad" style={{ margin: '0 20px 20px' }} role="alert">
            <Icon name="warning" size={15} />
            {problem}
          </div>
        )}
      </div>
    </>
  );
}

// ---------------- Dán đề / nhập file ----------------
/** Hỏi thêm vào cuối hay thay toàn bộ (khi bài đã có câu hỏi), rồi thêm */
function useAddParsed(hasItems: boolean, onAdd: (items: QuizItem[], replace: boolean) => void, close: () => void) {
  const ui = useUI();
  return async (list: QuizItem[]) => {
    const n = list.length;
    if (!n) return;
    let replace = false;
    if (hasItems) {
      const v = await ui.actions(
        [
          { label: `Thêm ${n} câu vào cuối`, icon: 'plus', value: 'append' },
          { label: `Thay toàn bộ câu hỏi bằng ${n} câu này`, icon: 'repeat', destructive: true, value: 'replace' },
        ],
        'Bài test đã có câu hỏi',
      );
      if (!v) return;
      replace = v === 'replace';
    }
    onAdd(list, replace);
    ui.toast({ text: `Đã thêm ${n} câu hỏi`, icon: 'check', color: 'green' });
    close();
  };
}

/** Xem trước các câu đọc được và lỗi từng câu */
function ParsedPreview({ items, problems, title }: { items: QuizItem[]; problems: string[]; title: string }) {
  return (
    <Section title={title} small>
      {problems.map((p) => (
        <div key={p} className="quiz-qbad" style={{ marginBottom: 6 }}>
          <Icon name="warning" size={14} />
          {p}
        </div>
      ))}
      <div className="quiz-qlist">
        {items.map((it, i) => (
          <div key={it.id} className={`quiz-qcard${itemProblem(it) ? ' bad' : ''}`}>
            <div className="row gap8">
              <span className="quiz-qnum">{i + 1}</span>
              <Pill sm color="gray">
                {TYPE_LABEL[it.type]}
              </Pill>
              {it.points === 2 && (
                <Pill sm color="orange">
                  x2
                </Pill>
              )}
            </div>
            <div className="quiz-qtext">{it.text}</div>
            <div className="quiz-qkey">
              {it.type === 'blank'
                ? (it.answers || []).map((a, k) => (
                    <span key={k} className="quiz-key-chip ok">
                      {a.join(' / ') || '…'}
                    </span>
                  ))
                : (it.options || []).map((o, k) => (
                    <span key={o.id} className={`quiz-key-chip${it.correct?.includes(o.id) ? ' ok' : ''}`}>
                      {it.type === 'truefalse' ? '' : `${LETTER[k]}. `}
                      {o.text}
                    </span>
                  ))}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** Hướng dẫn dùng AI và 2 nút chép prompt (Dán đề / Excel) */
function AiPromptSection() {
  const ui = useUI();
  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      ui.toast({ text: `Đã chép ${label}. Dán vào ChatGPT, Gemini hoặc Claude`, icon: 'check', color: 'green' });
    } catch {
      ui.alert({ title: 'Chưa chép được', message: 'Trình duyệt chặn chép tự động. Hãy chọn và chép prompt bằng tay.' });
    }
  };
  return (
    <Section
      small
      title="Nhờ AI soạn câu hỏi"
      footer="Prompt có sẵn yêu cầu AI xuất đúng định dạng của ô Dán đề hoặc file Excel mẫu. Luôn kiểm tra lại đáp án trước khi thêm câu."
    >
      <Group>
        <div className="quiz-ai-steps">
          {AI_PROMPT_STEPS.map((step, i) => (
            <div key={step} className="quiz-ai-step">
              <span className="quiz-qnum">{i + 1}</span>
              <span>{step}</span>
            </div>
          ))}
        </div>
      </Group>
      {AI_PROMPTS.map((p) => (
        <div key={p.key} className="quiz-ai-card">
          <div className="row gap8">
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="t-headline">{p.title}</div>
              <div className="t-foot c2">{p.desc}</div>
            </div>
            <button className="btn sm tinted" onClick={() => copy(p.label, p.text)}>
              Chép
            </button>
          </div>
          <pre className="quiz-ai-text" aria-label={p.title}>
            {p.text}
          </pre>
        </div>
      ))}
    </Section>
  );
}

function PasteSheet({ close, onAdd, hasItems }: { close: () => void; onAdd: (items: QuizItem[], replace: boolean) => void; hasItems: boolean }) {
  const [text, setText] = useState('');
  // Chép các dòng từ Excel / Google Sheets (cột cách nhau dấu tab) cũng đọc được như file mẫu
  const parsed = useMemo(() => (looksTabular(text) ? rowsToItems(parseDelimited(text, '\t'), () => `q${rid()}`) : parseQuizText(text, () => `q${rid()}`)), [text]);
  const n = parsed.items.length;
  const add = useAddParsed(hasItems, onAdd, close);
  return (
    <>
      <SheetHead title="Dán đề" onCancel={close} onDone={() => add(parsed.items)} doneLabel={n ? `Thêm ${n} câu` : 'Thêm'} doneDisabled={!n} />
      <div className="sheet-body">
        <AiPromptSection />
        <Section
          small
          footer="Mỗi câu bắt đầu bằng “Câu 1:” hoặc “1.”; phương án “A. B. C.”; đánh dấu * trước đáp án đúng (nhiều dấu * = câu chọn nhiều). Điền chỗ trống: dùng ___ và dòng “Đáp án: …”, nhiều ô cách nhau bởi |. Thêm (x2) để câu được gấp đôi điểm. Trên máy tính có thể chép các dòng trong file Excel mẫu rồi dán vào đây."
        >
          <Group>
            <textarea className="textarea quiz-paste" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={SAMPLE_PASTE} aria-label="Nội dung đề" />
          </Group>
          {!text && (
            <button className="btn sm gray" style={{ marginTop: 10 }} onClick={() => setText(SAMPLE_PASTE)}>
              Dùng đề mẫu
            </button>
          )}
        </Section>
        {!!text.trim() && <ParsedPreview items={parsed.items} problems={parsed.problems} title={n ? `Đọc được ${n} câu` : 'Chưa đọc được câu nào'} />}
      </div>
    </>
  );
}

function ImportSheet({ close, onAdd, hasItems, name, result }: { close: () => void; onAdd: (items: QuizItem[], replace: boolean) => void; hasItems: boolean; name: string; result: QuizFileResult }) {
  const n = result.items.length;
  const bad = result.items.filter((it) => itemProblem(it)).length;
  const add = useAddParsed(hasItems, onAdd, close);
  const notes = [
    result.skipped ? `Đã bỏ qua ${result.skipped} dòng ví dụ (STT bắt đầu bằng VD).` : '',
    bad ? `${bad} câu cần sửa (viền đỏ): thêm vào rồi bấm vào câu để sửa, hoặc sửa trong file rồi nhập lại.` : 'Các câu đều hợp lệ.',
  ].filter(Boolean);
  return (
    <>
      <SheetHead title="Nhập file Excel" onCancel={close} onDone={() => add(result.items)} doneLabel={`Thêm ${n} câu`} />
      <div className="sheet-body">
        <Section small footer={notes.join(' ')}>
          <Group>
            <Cell icon="doc" iconColor="green" title={name} sub={`Đọc được ${n} câu`} />
          </Group>
        </Section>
        <ParsedPreview items={result.items} problems={result.problems} title={`Đọc được ${n} câu`} />
      </div>
    </>
  );
}

// ---------------- Chọn người làm bài ----------------
function AudienceSheet({ value, groups, creatorUid, close, onDone }: { value: QuizAudience; groups: string[]; creatorUid: string; close: () => void; onDone: (a: QuizAudience) => void }) {
  const d = useStoreData();
  const ui = useUI();
  const [a, setA] = useState<QuizAudience>(value);
  const count = resolveAssignees(a, d.active, creatorUid).length;
  const groupCount = (g: string) => d.active.filter((u) => personGroup(u) === g).length;
  const pickPeople = () =>
    ui.sheet((c) => <PersonPicker title="Chọn người làm bài" people={d.active.filter((u) => u.uid !== creatorUid)} selected={a.uids} multi allowNone close={c} onDone={(uids) => setA((x) => ({ ...x, all: false, uids }))} />);
  return (
    <>
      <SheetHead
        title="Người làm bài"
        onCancel={close}
        doneLabel="Xong"
        doneDisabled={!count}
        onDone={() => {
          onDone(a);
          close();
        }}
      />
      <div className="sheet-body">
        <Section small footer={`Sẽ giao cho ${count} người. Người tạo bài test không cần làm.`}>
          <Group>
            <Cell title="Tất cả nhân viên" sub={`${d.active.filter((u) => u.uid !== creatorUid).length} người`} trailing={<Check on={a.all} />} onClick={() => setA({ all: !a.all, groups: [], uids: [] })} />
          </Group>
        </Section>
        {!a.all && (
          <>
            <Section title="Theo nhóm" small>
              <div className="pick-groups" style={{ padding: 0 }}>
                {groups.map((g) => (
                  <button key={g} className={`chip${a.groups.includes(g) ? ' on' : ''}`} onClick={() => setA((x) => ({ ...x, groups: x.groups.includes(g) ? x.groups.filter((y) => y !== g) : [...x.groups, g] }))}>
                    {g} ({groupCount(g)})
                  </button>
                ))}
              </div>
            </Section>
            <Section title="Từng người" small>
              <Group>
                <Cell icon="person" iconColor="blue" title="Chọn người" detail={a.uids.length ? `${a.uids.length} người` : undefined} chevron onClick={pickPeople} />
              </Group>
            </Section>
          </>
        )}
      </div>
    </>
  );
}
