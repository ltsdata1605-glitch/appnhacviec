/**
 * TEST CTKM — file Excel câu hỏi: tải file mẫu, xuất đề đang có, nhập đề từ file / bảng tính.
 * Mỗi dòng một câu: STT | Loại câu | Câu hỏi | Phương án A…H | Đáp án đúng | Điểm | Giải thích
 */
import { blanksInText, foldVi, itemProblem, normText, QUIZ_LIMITS, TRUE_FALSE, type QuizItem, type QuizQType } from '../../functions/src/quizGrade';
import { buildXlsx, type XlsxSheet } from './xlsx';

const LETTERS = 'abcdefgh';
const OPT_COUNT = QUIZ_LIMITS.options; // 8

export const QUIZ_TYPE_NAMES = ['Chọn 1', 'Chọn nhiều', 'Chọn nhiều (từng phần)', 'Đúng/Sai', 'Điền chỗ trống'];

export const QUIZ_FILE_HEADER = ['STT', 'Loại câu', 'Câu hỏi', ...Array.from({ length: OPT_COUNT }, (_, i) => `Phương án ${'ABCDEFGH'[i]}`), 'Đáp án đúng', 'Điểm', 'Giải thích'];

const COL = { stt: 0, type: 1, text: 2, opt0: 3, correct: 3 + OPT_COUNT, points: 4 + OPT_COUNT, explain: 5 + OPT_COUNT };

const typeName = (it: QuizItem) =>
  it.type === 'single' ? 'Chọn 1' : it.type === 'multi' ? (it.partial ? 'Chọn nhiều (từng phần)' : 'Chọn nhiều') : it.type === 'truefalse' ? 'Đúng/Sai' : 'Điền chỗ trống';

/** Một câu → một dòng */
export function itemToRow(it: QuizItem, stt: string): string[] {
  const row: string[] = Array(QUIZ_FILE_HEADER.length).fill('');
  row[COL.stt] = stt;
  row[COL.type] = typeName(it);
  row[COL.text] = it.text || '';
  if (it.type === 'blank') {
    row[COL.correct] = (it.answers || []).map((a) => a.filter((x) => x.trim()).join(' / ')).join(' | ');
  } else if (it.type === 'truefalse') {
    row[COL.correct] = it.correct?.[0] === 'dung' ? 'Đúng' : it.correct?.[0] === 'sai' ? 'Sai' : '';
  } else {
    const opts = (it.options || []).slice(0, OPT_COUNT);
    opts.forEach((o, i) => (row[COL.opt0 + i] = o.text));
    row[COL.correct] = opts
      .map((o, i) => (it.correct?.includes(o.id) ? 'ABCDEFGH'[i] : ''))
      .filter(Boolean)
      .join(', ');
  }
  row[COL.points] = String(it.points === 2 ? 2 : 1);
  row[COL.explain] = it.explain || '';
  return row;
}

export const QUIZ_SAMPLE_ROWS: string[][] = [
  ['VD1', 'Chọn 1', 'Giá máy lạnh Daikin 1HP trong CTKM là bao nhiêu?', '7.990.000', '8.490.000', '8.990.000', '', '', '', '', '', 'B', '2', 'Giảm 500.000đ so với giá niêm yết 8.990.000'],
  ['VD2', 'Chọn nhiều', 'Mua máy lạnh được tặng kèm những gì?', 'Ống đồng 3m', 'Quạt đứng', 'Công lắp đặt', 'Phiếu mua hàng 200.000', '', '', '', '', 'A, C', '1', ''],
  ['VD3', 'Đúng/Sai', 'Khách trả góp 0% vẫn được giảm thêm 10%.', '', '', '', '', '', '', '', '', 'Sai', '1', 'Trả góp 0% không áp dụng cùng giảm thêm 10%.'],
  ['VD4', 'Điền chỗ trống', 'Thanh toán bằng thẻ ___ được giảm thêm ___', '', '', '', '', '', '', '', '', 'VPBank / VP Bank | 500.000', '1', 'Nhiều cách ghi được chấp nhận cách nhau dấu /, các ô cách nhau dấu |'],
];

const GUIDE: string[] = [
  'CÁCH ĐIỀN FILE CÂU HỎI TEST CTKM',
  '',
  '1. Mỗi dòng ở trang “Câu hỏi” là một câu. Các dòng ví dụ có STT bắt đầu bằng VD: xoá đi hoặc để nguyên (khi nhập, app tự bỏ qua).',
  '2. Loại câu: Chọn 1 · Chọn nhiều · Chọn nhiều (từng phần) · Đúng/Sai · Điền chỗ trống. Bấm vào ô để chọn trong danh sách. Để trống thì app tự nhận theo đáp án.',
  '3. Phương án A–H: điền các lựa chọn của câu trắc nghiệm (tối đa 8). Câu Đúng/Sai và Điền chỗ trống bỏ trống các cột này.',
  '4. Đáp án đúng:',
  '    • Chọn 1: ghi chữ cái của phương án đúng, ví dụ B',
  '    • Chọn nhiều: ghi các chữ cái cách nhau dấu phẩy, ví dụ A, C',
  '    • Đúng/Sai: ghi Đúng hoặc Sai',
  '    • Điền chỗ trống: trong câu hỏi gõ ___ (3 dấu gạch dưới) ở mỗi chỗ trống. Đáp án các ô cách nhau dấu |, các cách ghi đều đúng cách nhau dấu /',
  '      Ví dụ: ống đồng / bộ ống đồng | 500.000   (app không phân biệt hoa thường, có dấu hay không; 500k = 500.000)',
  '5. Điểm: 1 hoặc 2 (câu quan trọng tính gấp đôi). Để trống = 1 điểm.',
  '6. Giải thích: hiện cho nhân viên sau khi bài test kết thúc (có thể để trống).',
  '7. Tối đa 100 câu. Hình minh hoạ thêm trong app sau khi nhập.',
  '8. Lưu file dạng Excel (.xlsx) hoặc CSV. Google Sheets: Tệp › Tải xuống › Microsoft Excel (.xlsx).',
  '9. Trong app: Test CTKM › Tạo bài test (hoặc Sửa) › Nhập file Excel › chọn file › kiểm tra lại › Thêm câu.',
  '',
  'Mẹo: trên máy tính có thể chọn các dòng trong Excel / Google Sheets, bấm Chép rồi dán vào ô “Dán đề” của app.',
];

/** File Excel: trang Câu hỏi (các câu đang có, hoặc dòng ví dụ) + trang Hướng dẫn */
export function quizWorkbook(items: QuizItem[] = []): Uint8Array {
  const rows = items.length ? items.map((it, i) => itemToRow(it, String(i + 1))) : QUIZ_SAMPLE_ROWS;
  const questions: XlsxSheet = {
    name: 'Câu hỏi',
    header: true,
    rows: [QUIZ_FILE_HEADER, ...rows],
    widths: [6, 16, 48, ...Array(OPT_COUNT).fill(18), 26, 7, 36],
    lists: [
      { col: COL.type, items: QUIZ_TYPE_NAMES, rows: 201 },
      { col: COL.points, items: ['1', '2'], rows: 201 },
    ],
  };
  const guide: XlsxSheet = { name: 'Hướng dẫn', rows: GUIDE.map((l) => [l]), widths: [130], titleRows: [0] };
  return buildXlsx([questions, guide]);
}

export const quizFileName = (title: string, sample: boolean) => {
  const base = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return sample ? 'Mau-cau-hoi-Test-CTKM.xlsx' : `De-test-${base || 'CTKM'}.xlsx`;
};

// ---------------- Nhập ----------------

type ColMap = { stt: number; type: number; text: number; opts: number[]; correct: number; points: number; explain: number };

const DEFAULT_MAP: ColMap = {
  stt: COL.stt,
  type: COL.type,
  text: COL.text,
  opts: Array.from({ length: OPT_COUNT }, (_, i) => COL.opt0 + i),
  correct: COL.correct,
  points: COL.points,
  explain: COL.explain,
};

function headerMap(row: string[]): ColMap | null {
  const m: ColMap = { stt: -1, type: -1, text: -1, opts: Array(OPT_COUNT).fill(-1), correct: -1, points: -1, explain: -1 };
  row.forEach((cell, j) => {
    const k = normText(cell);
    if (!k) return;
    const opt = /^(?:phuong an|lua chon|dap an|pa|cau tra loi)?\s*([a-h])$/.exec(k);
    if (opt) m.opts[LETTERS.indexOf(opt[1])] = j;
    else if (k === 'stt' || k === 'tt' || k === 'so thu tu' || k === 'cau') m.stt = j;
    else if (k.startsWith('loai')) m.type = j;
    else if (k === 'cau hoi' || k.startsWith('cau hoi') || k.startsWith('noi dung')) m.text = j;
    else if (k.startsWith('dap an') || k.startsWith('dung la') || k === 'key') m.correct = j;
    else if (k.startsWith('diem') || k.startsWith('he so')) m.points = j;
    else if (k.startsWith('giai thich') || k.startsWith('ghi chu')) m.explain = j;
  });
  return m.text >= 0 ? m : null;
}

function typeOf(label: string): { type: QuizQType; partial?: boolean } | null {
  const k = normText(label);
  if (!k) return null;
  if (/dung.*sai|^(dung sai|d s|true false|tf)$/.test(k)) return { type: 'truefalse' };
  if (/dien|trong|blank|^dien$/.test(k)) return { type: 'blank' };
  if (/nhieu|multi/.test(k)) return { type: 'multi', partial: /tung phan|partial/.test(k) };
  if (/chon|mot|1|single/.test(k)) return { type: 'single' };
  return null;
}

const TRUE_WORDS = new Set(['dung', 'd', 'true', 'yes', 'co', 'x', '1']);
const FALSE_WORDS = new Set(['sai', 's', 'false', 'no', 'khong', '0']);
const tfOf = (s: string): 'dung' | 'sai' | null => {
  const k = normText(s);
  return TRUE_WORDS.has(k) ? 'dung' : FALSE_WORDS.has(k) ? 'sai' : null;
};

/** Chữ cái đáp án: "B", "A, C", "AC", "A+C", "a;c" */
function lettersOf(s: string): string[] | null {
  const k = foldVi(s).replace(/\s+/g, '');
  if (!k) return [];
  if (/^[a-h]([,;+&/.-]?[a-h])*$/.test(k)) return [...new Set(k.replace(/[^a-h]/g, '').split(''))];
  return null;
}

export interface QuizFileResult {
  items: QuizItem[];
  problems: string[];
  /** Số dòng ví dụ (VD…) đã bỏ qua */
  skipped: number;
}

/** Bảng (các dòng, mỗi dòng các ô) → câu hỏi. Có dòng tiêu đề thì nhận cột theo tên, không thì theo thứ tự file mẫu. */
export function rowsToItems(rows: string[][], newId: (i: number) => string): QuizFileResult {
  const items: QuizItem[] = [];
  const problems: string[] = [];
  let skipped = 0;
  let start = 0;
  let map = DEFAULT_MAP;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const m = headerMap(rows[i] || []);
    if (m) {
      map = m;
      start = i + 1;
      break;
    }
  }
  const cell = (r: string[], j: number) => (j >= 0 ? String(r[j] ?? '').replace(/\r\n?/g, '\n').trim() : '');
  for (let ri = start; ri < rows.length; ri++) {
    const r = rows[ri] || [];
    if (!r.some((c) => String(c ?? '').trim())) continue;
    const label = `Dòng ${ri + 1}`;
    if (/^vd/.test(foldVi(cell(r, map.stt)))) {
      skipped++;
      continue;
    }
    const text = cell(r, map.text).slice(0, QUIZ_LIMITS.text);
    const optCells = map.opts.map((j, i) => ({ letter: LETTERS[i], text: cell(r, j).slice(0, QUIZ_LIMITS.option) })).filter((o) => o.text);
    const key = cell(r, map.correct);
    const explain = cell(r, map.explain).slice(0, QUIZ_LIMITS.explain);
    if (!text && !optCells.length && !key) continue;
    if (items.length >= QUIZ_LIMITS.questions) {
      problems.push(`Chỉ lấy ${QUIZ_LIMITS.questions} câu đầu, bỏ từ ${label}`);
      break;
    }
    const points = /2/.test(cell(r, map.points)) ? 2 : 1;
    const base = { id: newId(items.length), text, points, ...(explain ? { explain } : {}) };
    let kind = typeOf(cell(r, map.type));
    if (!kind) {
      // Tự nhận loại câu
      const letters = lettersOf(key);
      if (optCells.length >= 2 && !(optCells.length === 2 && optCells.every((o) => tfOf(o.text)))) kind = { type: letters && letters.length > 1 ? 'multi' : 'single' };
      else if (tfOf(key) && !blanksInText(text)) kind = { type: 'truefalse' };
      else if (optCells.length === 2) kind = { type: 'truefalse' };
      else kind = { type: 'blank' };
    }
    let it: QuizItem;
    if (kind.type === 'truefalse') {
      let v = tfOf(key);
      if (!v) {
        // Ghi chữ cái của phương án "Đúng" / "Sai"
        const l = lettersOf(key);
        const o = l?.length === 1 ? optCells.find((x) => x.letter === l[0]) : undefined;
        v = o ? tfOf(o.text) : null;
      }
      it = { ...base, type: 'truefalse', options: TRUE_FALSE.map((o) => ({ ...o })), correct: v ? [v] : [] };
    } else if (kind.type === 'blank') {
      const answers = key
        .split('|')
        .map((part) => part.split('/').map((x) => x.trim().slice(0, QUIZ_LIMITS.answer)).filter(Boolean))
        .filter((a) => a.length)
        .slice(0, QUIZ_LIMITS.blanks);
      it = { ...base, type: 'blank', answers: answers.length ? answers : [[]], blanks: Math.max(1, answers.length) };
    } else {
      const options = optCells.map((o, i) => ({ id: LETTERS[i], text: o.text }));
      const idOfLetter = (l: string) => options[optCells.findIndex((o) => o.letter === l)]?.id;
      let correct = (lettersOf(key) || []).map(idOfLetter).filter((x): x is string => !!x);
      if (!correct.length && key) {
        // Ghi thẳng nội dung phương án đúng
        const parts = key.split(/[;|\n]|,(?!\d)/).map(normText).filter(Boolean);
        correct = options.filter((o) => parts.includes(normText(o.text))).map((o) => o.id);
      }
      it = { ...base, type: kind.type, options, correct };
      if (kind.type === 'multi' && kind.partial) it.partial = true;
    }
    const p = itemProblem(it);
    if (p) problems.push(`${label}: ${p}`);
    items.push(it);
  }
  return { items, problems, skipped };
}

/** Văn bản dán vào là dữ liệu chép từ bảng tính (các cột cách nhau dấu tab) */
export const looksTabular = (text: string) => {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.length > 0 && lines.filter((l) => (l.match(/\t/g) || []).length >= 2).length >= Math.ceil(lines.length * 0.6);
};
