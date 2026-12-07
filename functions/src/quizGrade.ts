/**
 * TEST CTKM — phần dùng chung giữa app và Cloud Functions (không phụ thuộc Firebase):
 * - Kiểu câu hỏi, đáp án
 * - Chuẩn hoá câu trả lời điền chỗ trống: không phân biệt hoa thường, dấu tiếng Việt, khoảng trắng, dấu câu;
 *   số viết kiểu "1.990.000" / "1990000" / "1tr990" / "1,99 triệu" / "1990k" coi là bằng nhau
 * - Chấm điểm (máy chủ chấm, app chỉ hiển thị)
 * - Đọc câu hỏi dán từ Zalo / Word: "Câu 1: ...", "A. ...", dấu * đánh dấu đáp án đúng
 */

export type QuizQType = 'single' | 'multi' | 'truefalse' | 'blank';

export interface QuizOption {
  id: string;
  text: string;
}

/** Câu hỏi người làm bài nhìn thấy (không có đáp án) */
export interface QuizQuestion {
  id: string;
  type: QuizQType;
  text: string;
  image?: string | null;
  options?: QuizOption[];
  /** Số ô trống (câu điền chỗ trống) */
  blanks?: number;
  /** Hệ số điểm: 1 hoặc 2 */
  points?: number;
  /** Câu chọn nhiều: cho điểm từng phần (mặc định phải đúng hết) */
  partial?: boolean;
}

/** Đáp án của một câu (chỉ quản lý và máy chủ đọc được) */
export interface QuizKeyEntry {
  /** Mã phương án đúng (câu trắc nghiệm) */
  correct?: string[];
  /** Mỗi ô trống: các cách ghi được chấp nhận */
  blanks?: string[][];
  explain?: string;
}
export type QuizKey = Record<string, QuizKeyEntry>;

/** Câu hỏi đầy đủ khi soạn (câu hỏi + đáp án) */
export interface QuizItem extends QuizQuestion {
  correct?: string[];
  answers?: string[][];
  explain?: string;
}

/** Câu trả lời: mã phương án đã chọn (trắc nghiệm) hoặc nội dung từng ô (điền chỗ trống) */
export type QuizAnswers = Record<string, string[]>;

export interface QuizQuestionResult {
  got: number;
  max: number;
  ok: boolean;
}
export interface QuizGrade {
  score: number;
  total: number;
  pct: number;
  perQuestion: Record<string, QuizQuestionResult>;
}

export const EXCELLENT_PCT = 90;
export const DEFAULT_PASS_PCT = 80;
export const QUIZ_LIMITS = { questions: 100, options: 8, blanks: 10, text: 1000, option: 300, answer: 200, explain: 1000 };
/** Thời gian cho phép nộp trễ so với hạn giờ làm bài (mạng chậm) */
export const QUIZ_GRACE_MS = 30_000;

export const isPassed = (pct: number | null | undefined, passPct: number | null | undefined): boolean =>
  typeof pct === 'number' && pct >= (typeof passPct === 'number' ? passPct : DEFAULT_PASS_PCT);
export const isExcellent = (pct: number | null | undefined): boolean => typeof pct === 'number' && pct >= EXCELLENT_PCT;

// ---------------- Chuẩn hoá ----------------

/** Bỏ dấu tiếng Việt (kể cả đ), viết thường */
export function foldVi(s: string): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/** Chuẩn hoá chữ để so sánh: bỏ dấu, viết thường, bỏ dấu câu, gộp khoảng trắng */
export function normText(s: string): string {
  return foldVi(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Đọc một con số kiểu Việt Nam. Trả null nếu không phải số. */
export function parseVnNumber(input: string): number | null {
  let s = foldVi(input).replace(/\s+/g, '');
  if (!s) return null;
  s = s.replace(/(₫|vnd|dong|d)$/, '');
  let mul = 1;
  let pct = false;
  if (s.endsWith('%')) {
    pct = true;
    s = s.slice(0, -1);
  }
  // 1tr990, 1tr9 (1,99 triệu / 1,9 triệu); 2ty5
  const short = s.match(/^(\d+)(tr|trieu|ty|ti|k|ngan|nghin)(\d+)$/);
  if (short) {
    const unit = /^t[ry]|^ti/.test(short[2]) ? (short[2].startsWith('tr') ? 1e6 : 1e9) : 1e3;
    const frac = Number(short[3]) / 10 ** short[3].length;
    return (Number(short[1]) + frac) * unit;
  }
  const suf = s.match(/(trieu|tr|ty|ti|k|ngan|nghin)$/);
  if (suf) {
    mul = suf[1] === 'trieu' || suf[1] === 'tr' ? 1e6 : suf[1] === 'ty' || suf[1] === 'ti' ? 1e9 : 1e3;
    s = s.slice(0, -suf[1].length);
  }
  if (!/^[+-]?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const sign = s.startsWith('-') ? -1 : 1;
  s = s.replace(/^[+-]/, '');
  const dots = (s.match(/\./g) || []).length;
  const commas = (s.match(/,/g) || []).length;
  let num: string;
  if (dots && commas) {
    // Dấu xuất hiện sau cùng là dấu thập phân
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    const [intPart, decPart, extra] = s.split(dec);
    if (extra !== undefined || !new RegExp(`^\\d{1,3}(\\${thou}\\d{3})*$`).test(intPart)) return null;
    num = `${intPart.split(thou).join('')}.${decPart}`;
  } else if (dots || commas) {
    const sep = dots ? '.' : ',';
    if (new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s)) num = s.split(sep).join('');
    else if ((dots || commas) === 1) num = s.replace(sep, '.');
    else return null;
  } else num = s;
  const n = Number(num);
  if (!Number.isFinite(n)) return null;
  void pct;
  return sign * n * mul;
}

/** Một câu trả lời điền chỗ trống có khớp một trong các cách ghi được chấp nhận */
export function blankMatches(input: string, accepted: string[]): boolean {
  const t = normText(input);
  if (!t) return false;
  const n = parseVnNumber(input);
  return accepted.some((a) => {
    if (normText(a) === t) return true;
    const m = parseVnNumber(a);
    return n !== null && m !== null && Math.abs(n - m) < 1e-6;
  });
}

// ---------------- Chấm điểm ----------------

const pointsOf = (q: Pick<QuizQuestion, 'points'>): number => (q.points === 2 ? 2 : 1);
const blankCount = (q: Pick<QuizQuestion, 'blanks'>, k?: QuizKeyEntry): number => Math.max(1, q.blanks || k?.blanks?.length || 1);

export function gradeQuestion(q: QuizQuestion, key: QuizKeyEntry | undefined, answer: string[] | undefined): QuizQuestionResult {
  const max = pointsOf(q);
  const ans = Array.isArray(answer) ? answer.map((x) => String(x ?? '')) : [];
  if (!key) return { got: 0, max, ok: false };
  if (q.type === 'blank') {
    const n = blankCount(q, key);
    let hit = 0;
    for (let i = 0; i < n; i++) if (blankMatches(ans[i] || '', key.blanks?.[i] || [])) hit++;
    return { got: Math.round((max * hit * 1000) / n) / 1000, max, ok: hit === n };
  }
  const correct = new Set(key.correct || []);
  const chosen = new Set(ans.filter(Boolean));
  if (q.type === 'multi') {
    const right = [...chosen].filter((x) => correct.has(x)).length;
    const wrong = chosen.size - right;
    const ok = right === correct.size && wrong === 0 && correct.size > 0;
    if (ok) return { got: max, max, ok };
    if (!q.partial || !correct.size) return { got: 0, max, ok };
    const part = Math.max(0, (right - wrong) / correct.size);
    return { got: Math.round(max * part * 1000) / 1000, max, ok };
  }
  // Chọn một / Đúng-Sai
  const ok = chosen.size === 1 && correct.has([...chosen][0]);
  return { got: ok ? max : 0, max, ok };
}

export function gradeQuiz(questions: QuizQuestion[], key: QuizKey, answers: QuizAnswers | null | undefined): QuizGrade {
  let score = 0;
  let total = 0;
  const perQuestion: Record<string, QuizQuestionResult> = {};
  for (const q of questions) {
    const r = gradeQuestion(q, key[q.id], answers?.[q.id]);
    perQuestion[q.id] = r;
    score += r.got;
    total += r.max;
  }
  score = Math.round(score * 1000) / 1000;
  // Làm tròn xuống: 79,9% không thành 80% (hiển thị và xét đạt luôn khớp nhau)
  const pct = total ? Math.floor((score / total) * 100 + 1e-9) : 0;
  return { score, total, pct, perQuestion };
}

export const totalPoints = (qs: Pick<QuizQuestion, 'points'>[]): number => qs.reduce((s, q) => s + pointsOf(q), 0);

// ---------------- Soạn đề ----------------

/** Tách đề khi lưu: câu hỏi (người làm thấy) và đáp án (chỉ quản lý, máy chủ) */
export function splitItems(items: QuizItem[]): { questions: QuizQuestion[]; key: QuizKey } {
  const questions: QuizQuestion[] = [];
  const key: QuizKey = {};
  for (const it of items) {
    const q: QuizQuestion = { id: it.id, type: it.type, text: it.text, points: pointsOf(it) };
    if (it.image) q.image = it.image;
    if (it.type === 'blank') q.blanks = Math.max(1, it.answers?.length || 1);
    else q.options = (it.options || []).map((o) => ({ id: o.id, text: o.text }));
    if (it.type === 'multi' && it.partial) q.partial = true;
    questions.push(q);
    const k: QuizKeyEntry = it.type === 'blank' ? { blanks: (it.answers || []).map((a) => a.filter((x) => x.trim())) } : { correct: [...(it.correct || [])] };
    if (it.explain?.trim()) k.explain = it.explain.trim();
    key[it.id] = k;
  }
  return { questions, key };
}

/**
 * Firestore không lưu được mảng lồng mảng, nên đáp án ô trống (string[][]) lưu dạng [{ alts: [...] }].
 * encodeItems trước khi ghi quizKeys, decodeItems sau khi đọc.
 */
export type StoredQuizItem = Omit<QuizItem, 'answers'> & { answers?: { alts: string[] }[] };

export function encodeItems(items: QuizItem[]): StoredQuizItem[] {
  return items.map((it) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(it)) {
      if (v === undefined) continue;
      out[k] = k === 'answers' && Array.isArray(v) ? (v as string[][]).map((a) => ({ alts: [...a] })) : JSON.parse(JSON.stringify(v));
    }
    return out as StoredQuizItem;
  });
}

export function decodeItems(raw: unknown): QuizItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => {
    const it = { ...(x as Record<string, unknown>) } as unknown as QuizItem & { answers?: unknown };
    const a = (x as { answers?: unknown }).answers;
    if (Array.isArray(a)) {
      it.answers = a.map((b) =>
        Array.isArray(b) ? b.map(String) : Array.isArray((b as { alts?: unknown })?.alts) ? (b as { alts: unknown[] }).alts.map(String) : [],
      );
    } else delete it.answers;
    return it as QuizItem;
  });
}

/** Số ô trống trong nội dung câu hỏi (___) */
export const BLANK_RE = /_{3,}/g;
export const blanksInText = (text: string): number => (String(text || '').match(BLANK_RE) || []).length;

/** Lỗi của một câu khi soạn (null = hợp lệ) */
export function itemProblem(it: QuizItem): string | null {
  if (!it.text?.trim() && !it.image) return 'Chưa có nội dung câu hỏi';
  if (it.type === 'blank') {
    const n = it.answers?.length || 0;
    if (!n) return 'Chưa có đáp án cho ô trống';
    if (it.answers!.some((a) => !a.some((x) => x.trim()))) return 'Có ô trống chưa nhập đáp án';
    const marks = blanksInText(it.text);
    if (marks > 1 && marks !== n) return `Câu hỏi có ${marks} chỗ trống nhưng có ${n} đáp án`;
    return null;
  }
  const opts = it.options || [];
  if (opts.length < 2) return 'Cần ít nhất 2 phương án';
  if (opts.some((o) => !o.text.trim())) return 'Có phương án để trống';
  const c = (it.correct || []).filter((id) => opts.some((o) => o.id === id));
  if (!c.length) return 'Chưa chọn đáp án đúng';
  if ((it.type === 'single' || it.type === 'truefalse') && c.length > 1) return 'Câu chọn một chỉ có một đáp án đúng';
  if (it.type === 'multi' && c.length < 2) return 'Câu chọn nhiều cần ít nhất 2 đáp án đúng';
  return null;
}

export const TRUE_FALSE: QuizOption[] = [
  { id: 'dung', text: 'Đúng' },
  { id: 'sai', text: 'Sai' },
];

const LETTERS = 'abcdefgh';

/** Xáo trộn (Fisher–Yates) với hàm ngẫu nhiên truyền vào */
export function shuffled<T>(arr: T[], rand: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Đề riêng cho một lượt làm bài: xáo câu, xáo phương án (trừ Đúng/Sai) */
export function attemptQuestions(questions: QuizQuestion[], opts: { shuffleQuestions?: boolean; shuffleOptions?: boolean }, rand: () => number = Math.random): QuizQuestion[] {
  const qs = opts.shuffleQuestions ? shuffled(questions, rand) : [...questions];
  return qs.map((q) => (opts.shuffleOptions && q.options && q.type !== 'truefalse' ? { ...q, options: shuffled(q.options, rand) } : { ...q }));
}

// ---------------- Dán đề ----------------

export interface ParsedQuiz {
  items: QuizItem[];
  problems: string[];
}

const Q_START = /^\s*(?:c[aâ]u|cau)\s*(\d+)\s*[:.)\-–]\s*/i;
const Q_NUM = /^\s*(\d{1,3})\s*[.)]\s+(?=\S)/;
const OPT = /^\s*(\*?)\s*([A-Ha-h])\s*[.)/:]\s*(.*?)\s*$/;
const KEY_LINE = /^\s*(?:đáp án|dap an|đ\/a|da|key)\s*[:：]\s*(.*)$/i;
const EXPLAIN_LINE = /^\s*(?:giải thích|giai thich|gt|ghi chú|lưu ý)\s*[:：]\s*(.*)$/i;
const POINTS_MARK = /\s*\((?:x\s*2|2\s*(?:điểm|diem|đ))\)\s*/i;

const isTF = (opts: string[]) => opts.length === 2 && normText(opts[0]) === 'dung' && normText(opts[1]) === 'sai';

/**
 * Đọc đề dán vào. Mẫu:
 *   Câu 1: Giá máy lạnh 1HP trong CTKM? (x2)
 *   A. 7.990.000
 *   *B. 8.490.000
 *   Giải thích: Giảm 500k
 *
 *   Câu 2: Khách được tặng ___ khi mua máy lạnh
 *   Đáp án: ống đồng / ong dong
 * Câu chọn nhiều: đánh * nhiều phương án. Đúng/Sai: hai phương án "Đúng", "Sai" hoặc "Đáp án: Đúng".
 * Nhiều ô trống: "Đáp án: ô 1 | ô 2", mỗi ô có thể nhiều cách ghi cách nhau bởi "/".
 */
export function parseQuizText(text: string, newId: (i: number) => string = (i) => `q${i + 1}`): ParsedQuiz {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const hasMarkers = lines.some((l) => Q_START.test(l) || Q_NUM.test(l));
  const blocks: { num: number; lines: string[] }[] = [];
  let cur: { num: number; lines: string[] } | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\t/g, ' ');
    const start = hasMarkers && (Q_START.test(line) || (Q_NUM.test(line) && !OPT.test(line)));
    if (start || (!hasMarkers && !cur)) {
      if (!line.trim() && !start) continue;
      cur = { num: blocks.length + 1, lines: [start ? line.replace(Q_START, '').replace(Q_NUM, '') : line] };
      blocks.push(cur);
      continue;
    }
    if (!line.trim()) {
      if (!hasMarkers) cur = null;
      else cur?.lines.push('');
      continue;
    }
    cur?.lines.push(line);
  }
  const items: QuizItem[] = [];
  const problems: string[] = [];
  for (const b of blocks) {
    const textLines: string[] = [];
    const options: { text: string; star: boolean; letter: string }[] = [];
    let keyText: string | null = null;
    const explain: string[] = [];
    let mode: 'text' | 'opts' | 'explain' = 'text';
    for (const l of b.lines) {
      const k = l.match(KEY_LINE);
      const e = l.match(EXPLAIN_LINE);
      const o = l.match(OPT);
      if (k) {
        keyText = k[1].trim();
        mode = 'opts';
      } else if (e) {
        explain.push(e[1].trim());
        mode = 'explain';
      } else if (o && mode !== 'explain' && (options.length || textLines.some((t) => t.trim()))) {
        let t = o[3];
        let star = !!o[1];
        if (/\*\s*$/.test(t)) {
          star = true;
          t = t.replace(/\s*\*\s*$/, '');
        }
        options.push({ text: t.trim(), star, letter: o[2].toLowerCase() });
        mode = 'opts';
      } else if (mode === 'explain') explain.push(l.trim());
      else if (mode === 'opts' && options.length && l.trim()) options[options.length - 1].text += ` ${l.trim()}`;
      else textLines.push(l);
    }
    let qText = textLines.join('\n').trim();
    if (!qText && !options.length && !keyText) continue;
    let points = 1;
    if (POINTS_MARK.test(qText)) {
      points = 2;
      qText = qText.replace(POINTS_MARK, ' ').trim();
    }
    const id = newId(items.length);
    const base = { id, text: qText, points, explain: explain.join('\n').trim() || undefined };
    const label = `Câu ${b.num}`;
    if (options.length) {
      const opts = options.slice(0, QUIZ_LIMITS.options);
      const tf = isTF(opts.map((o) => o.text));
      const ids = tf ? TRUE_FALSE.map((o) => o.id) : opts.map((_, i) => LETTERS[i]);
      let correct = opts.map((o, i) => (o.star ? ids[i] : '')).filter(Boolean);
      if (!correct.length && keyText) {
        // "Đáp án: B" hoặc "Đáp án: A, C"
        const letters = foldVi(keyText).match(/\b[a-h]\b/g) || [];
        correct = letters.map((x) => opts.findIndex((o) => o.letter === x)).filter((i) => i >= 0).map((i) => ids[i]);
        if (tf && !correct.length) correct = normText(keyText) === 'dung' ? ['dung'] : normText(keyText) === 'sai' ? ['sai'] : [];
      }
      const it: QuizItem = {
        ...base,
        type: tf ? 'truefalse' : correct.length > 1 ? 'multi' : 'single',
        options: opts.map((o, i) => ({ id: ids[i], text: tf ? TRUE_FALSE[i].text : o.text })),
        correct,
      };
      if (!correct.length) problems.push(`${label}: chưa đánh dấu đáp án đúng (thêm dấu * trước phương án đúng)`);
      items.push(it);
      continue;
    }
    if (keyText !== null && (normText(keyText) === 'dung' || normText(keyText) === 'sai') && !blanksInText(qText)) {
      items.push({ ...base, type: 'truefalse', options: TRUE_FALSE.map((o) => ({ ...o })), correct: [normText(keyText) === 'dung' ? 'dung' : 'sai'] });
      continue;
    }
    const answers = (keyText || '')
      .split('|')
      .map((part) => part.split('/').map((x) => x.trim()).filter(Boolean))
      .filter((a) => a.length);
    const marks = blanksInText(qText);
    if (!answers.length) problems.push(`${label}: chưa có đáp án (thêm dòng "Đáp án: ..." hoặc các phương án A. B. C.)`);
    else if (marks > 1 && marks !== answers.length) problems.push(`${label}: có ${marks} chỗ trống nhưng ${answers.length} đáp án (ngăn cách bằng dấu |)`);
    items.push({ ...base, type: 'blank', answers: answers.length ? answers : [[]], blanks: Math.max(1, answers.length) });
  }
  if (items.length > QUIZ_LIMITS.questions) problems.push(`Tối đa ${QUIZ_LIMITS.questions} câu`);
  return { items: items.slice(0, QUIZ_LIMITS.questions), problems };
}

// ---------------- Thống kê ----------------

export interface QuestionStat {
  id: string;
  answered: number;
  correct: number;
  pct: number;
  /** Phương án sai được chọn nhiều nhất (trắc nghiệm) hoặc câu trả lời sai hay gặp (điền chỗ trống) */
  topWrong: { label: string; count: number } | null;
}

/** Tỉ lệ đúng từng câu từ các lượt đã nộp (mỗi người lấy lượt điểm cao nhất) */
export function questionStats(
  questions: QuizQuestion[],
  attempts: { answers?: QuizAnswers; perQuestion?: Record<string, QuizQuestionResult> }[],
): QuestionStat[] {
  return questions.map((q) => {
    let answered = 0;
    let correct = 0;
    const wrong = new Map<string, number>();
    for (const a of attempts) {
      const r = a.perQuestion?.[q.id];
      if (!r) continue;
      answered++;
      if (r.ok) {
        correct++;
        continue;
      }
      const ans = a.answers?.[q.id] || [];
      if (q.type === 'blank') {
        const t = ans.map((x) => x.trim()).filter(Boolean).join(' | ');
        const k = t || '(bỏ trống)';
        wrong.set(k, (wrong.get(k) || 0) + 1);
      } else if (!ans.length) wrong.set('(bỏ trống)', (wrong.get('(bỏ trống)') || 0) + 1);
      else
        for (const id of ans) {
          const o = q.options?.find((x) => x.id === id);
          if (o) wrong.set(o.text, (wrong.get(o.text) || 0) + 1);
        }
    }
    let top: QuestionStat['topWrong'] = null;
    for (const [label, count] of wrong) if (!top || count > top.count) top = { label, count };
    return { id: q.id, answered, correct, pct: answered ? Math.round((correct / answered) * 100) : 0, topWrong: top };
  });
}
