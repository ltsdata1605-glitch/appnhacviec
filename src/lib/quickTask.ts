// Giao việc nhanh: chọn hạn bằng nút bấm và hiểu câu giao việc một dòng
// ("Lau kệ tivi @Hoa 15h #Kho") thành người nhận, hạn chót, nhãn, mức ưu tiên.
import { addDays, dmy, now, vnAt, vnDate, vnTime } from './time';
import { extractMentions } from './mentions';
import { strip } from './text';
import type { Priority, Role, TaskScope, UserProfile } from './types';

// ---------------- Hạn nhanh ----------------
export interface DueChoice {
  key: string; // '+60', '+180', '12:00', '17:00', '21:00', 'tmr09:00'
  label: string;
  at: number;
}

const Q = 15 * 60000;
const roundUp = (ms: number) => Math.ceil(ms / Q) * Q;

/** Mốc hạn theo mã: "+60" = 60 phút nữa, "17:00" = hôm nay 17:00 (đã qua thì mai), "tmr09:00" = mai 9:00 */
export function dueFromKey(key: string, t = now()): number | null {
  if (!key) return null;
  if (key.startsWith('+')) return roundUp(t + Number(key.slice(1)) * 60000);
  const today = vnDate(t);
  if (key.startsWith('tmr')) return vnAt(addDays(today, 1), key.slice(3));
  if (/^\d{2}:\d{2}$/.test(key)) {
    const at = vnAt(today, key);
    return at > t ? at : vnAt(addDays(today, 1), key);
  }
  return null;
}

/** Giờ làm việc để đặt hạn mặc định (giờ Việt Nam): ngoài khung này, "3 giờ nữa" rơi vào ban đêm */
const WORK_START = '07:00';
const WORK_END = '21:00';

/**
 * Hạn mặc định khi chưa chọn:
 * - trong ngày: 3 giờ nữa (làm tròn 15 phút);
 * - chiều tối (3 giờ nữa đã quá 21:00): 21:00 hôm nay, trước giờ đóng cửa, nếu còn ít nhất 30 phút;
 * - khuya: 9:00 sáng mai (việc sẽ tự hẹn gửi 07:00 sáng mai, không làm phiền ban đêm);
 * - rạng sáng: 9:00 sáng nay.
 */
export function defaultDue(t = now()): number {
  const plus3 = dueFromKey('+180', t)!;
  const today = vnDate(t);
  const start = vnAt(today, WORK_START);
  const end = vnAt(today, WORK_END);
  if (plus3 >= start && plus3 <= end) return plus3;
  if (t < start) return vnAt(today, '09:00');
  if (end - t >= 30 * 60000) return end;
  return vnAt(addDays(today, 1), '09:00');
}

/** Các nút chọn hạn nhanh, chỉ hiện mốc trong ngày còn ít nhất 30 phút */
export function dueChoices(t = now()): DueChoice[] {
  const today = vnDate(t);
  const list: DueChoice[] = [
    { key: '+60', label: '1 giờ nữa', at: dueFromKey('+60', t)! },
    { key: '+180', label: '3 giờ nữa', at: dueFromKey('+180', t)! },
  ];
  for (const [hm, label] of [
    ['12:00', 'Trưa 12:00'],
    ['17:00', 'Chiều 17:00'],
    ['21:00', 'Tối 21:00'],
  ] as const) {
    const at = vnAt(today, hm);
    if (at - t >= 30 * 60000) list.push({ key: hm, label, at });
  }
  list.push({ key: 'tmr09:00', label: 'Sáng mai 9:00', at: vnAt(addDays(today, 1), '09:00') });
  return list;
}

/** Mô tả hạn ngắn gọn: "15:30 hôm nay", "09:00 mai", "09:00 · 05/12" */
export function dueText(at: number, t = now()): string {
  const d = vnDate(at);
  const today = vnDate(t);
  if (d === today) return `${vnTime(at)} hôm nay`;
  if (d === addDays(today, 1)) return `${vnTime(at)} mai`;
  return `${vnTime(at)} · ${d.slice(8)}/${d.slice(5, 7)}`;
}

// ---------------- Tiêu đề nhanh ----------------
/** Việc siêu thị giao mỗi ngày: chạm một lần là có tiêu đề kèm ngày và hạn chót trong ngày đó */
export interface QuickTitle {
  name: string;
  due: string; // giờ hạn chót 'HH:mm'
}

export const QUICK_TITLES: QuickTitle[] = [
  { name: 'PHÁT TỜ RƠI', due: '15:00' },
  { name: 'TRUYỀN THÔNG ROADSHOW', due: '15:00' },
  { name: 'TEST KTSP', due: '15:00' },
  { name: 'TEST CTKM', due: '15:00' },
];

/**
 * Tiêu đề kèm ngày hiện tại, hạn chót cùng ngày: "PHÁT TỜ RƠI 30/12/2026", hạn 15:00.
 * Tạo sau giờ hạn: ngày trong tiêu đề và hạn cùng chuyển sang mai (không tạo ra việc vừa giao đã quá hạn).
 */
export function fillQuickTitle(q: QuickTitle, t = now()): { title: string; dueAt: number; tomorrow: boolean } {
  const dueAt = dueFromKey(q.due, t)!;
  return { title: `${q.name} ${dmy(dueAt)}`, dueAt, tomorrow: vnDate(dueAt) !== vnDate(t) };
}

/** Tiêu đề đang dùng tiêu đề nhanh nào (có hoặc không kèm ngày) */
export function quickTitleOf(title: string): QuickTitle | null {
  const name = title.trim().replace(/\s+\d{2}\/\d{2}\/\d{4}$/, '');
  return QUICK_TITLES.find((q) => q.name === name) || null;
}

// ---------------- Giao một dòng ----------------
export interface QuickParse {
  title: string;
  scope: TaskScope; // 'personal' | 'role' | 'store'
  assignees: string[]; // uid (scope personal); rỗng = giao cho chính mình
  role: Role | null;
  dueAt: number;
  dueSet: boolean; // người dùng có ghi giờ
  label: string | null;
  priority: Priority;
}

const GROUPS: [RegExp, TaskScope, Role | null][] = [
  [/(^|\s)@(tất cả|tat ca|cả kho|ca kho|toàn kho|toan kho|mọi người|moi nguoi)(?=\s|$)/iu, 'store', null],
  [/(^|\s)@(nhân viên aio|nhan vien aio|aio)(?=\s|$)/iu, 'role', 'staff'],
  [/(^|\s)@(pg)(?=\s|$)/iu, 'role', 'pg'],
  [/(^|\s)@(quản lý|quan ly)(?=\s|$)/iu, 'role', 'manager'],
];

/**
 * Hiểu câu giao việc một dòng.
 * - @Tên (chọn từ gợi ý, hoặc gõ tên gọi nếu chỉ một người trùng): người nhận. Không @ ai: việc của mình.
 *   @AIO, @PG, @Quản lý, @tất cả: giao cả nhóm / cả kho.
 * - Giờ: 15h, 15h30, 15:30, 9 giờ, 3h chiều, 8h tối; kèm "mai" / "ngày kia"; "30 phút", "2 tiếng".
 *   Không ghi giờ: 3 giờ nữa. Ghi "mai" mà không ghi giờ: 9:00 sáng mai.
 * - #Nhãn: nhãn phân loại (Kho, Thu ngân…).
 * - "!" ưu tiên cao, "!!" hoặc chữ "khẩn" / "gấp": khẩn.
 */
export function parseQuick(text: string, people: UserProfile[], labels: string[], meUid: string, t = now()): QuickParse {
  let rest = ` ${text} `;
  let scope: TaskScope = 'personal';
  let role: Role | null = null;

  // Nhóm, cả kho
  for (const [re, sc, r] of GROUPS) {
    if (re.test(rest)) {
      scope = sc;
      role = r;
      rest = rest.replace(re, ' ');
    }
  }

  // Người: "@Họ Tên" đầy đủ, rồi "@tên gọi" nếu chỉ khớp đúng một người
  const others = people.filter((p) => p.status === 'active' && p.uid !== meUid);
  const assignees = new Set(extractMentions(rest, others));
  for (const p of [...others].sort((a, b) => b.fullName.length - a.fullName.length)) {
    if (assignees.has(p.uid)) rest = rest.split(`@${p.fullName}`).join(' ');
  }
  rest = rest.replace(/(^|\s)@([\p{L}\p{N}_.]+)/gu, (all, sp: string, word: string) => {
    const w = strip(word);
    const hit = others.filter((p) => strip(p.fullName).split(' ').includes(w));
    if (hit.length === 1) {
      assignees.add(hit[0].uid);
      return sp;
    }
    return all;
  });

  // Nhãn "#Kho", "#Thu ngân" (khớp nhãn dài nhất, không phân biệt dấu / hoa thường)
  let label: string | null = null;
  rest = rest.replace(/#([^\s#]+(?: [^\s#@!]+){0,2})/u, (all, after: string) => {
    const a = strip(after);
    const hit = [...labels].sort((x, y) => y.length - x.length).find((l) => a === strip(l) || a.startsWith(`${strip(l)} `));
    if (!hit) {
      // nhãn mới chưa có trong danh sách: lấy một từ
      const word = after.split(' ')[0];
      label = word;
      return all.replace(`#${word}`, ' ');
    }
    label = hit;
    const words = hit.split(' ').length;
    const used = after.split(' ').slice(0, words).join(' ');
    return all.replace(`#${used}`, ' ');
  });

  // Ưu tiên
  let priority: Priority = 'normal';
  if (/(^|\s)!!(?=\s|$)/.test(rest) || /(^|\s)(khẩn|gấp)(?=\s|$)/iu.test(rest)) priority = 'urgent';
  else if (/(^|\s)!(?=\s|$)/.test(rest)) priority = 'high';
  rest = rest.replace(/(^|\s)!{1,3}(?=\s|$)/g, ' ');

  // Thời hạn
  const today = vnDate(t);
  const f: { day?: string; hm?: string; relMin?: number } = {};
  /** Khớp mẫu thì đọc; hàm đọc trả về false (ví dụ "50g" không phải giờ) thì giữ nguyên chữ trong tiêu đề */
  const take = (re: RegExp, read: (m: RegExpMatchArray) => boolean | void) => {
    const m = rest.match(re);
    if (m && read(m) !== false) rest = rest.replace(m[0], ' ');
  };
  take(/(^|\s)(trong\s+)?(\d{1,3})\s*(phút|phut|p)(\s+nữa)?(?=\s|$)/iu, (m) => {
    f.relMin = Number(m[3]);
  });
  take(/(^|\s)(?:trong\s+(\d{1,2})\s*(?:tiếng|tieng|giờ|gio)|(\d{1,2})\s*(?:tiếng|tieng)(?:\s+nữa)?|(\d{1,2})\s*(?:giờ|gio)\s+nữa)(?=\s|$)/iu, (m) => {
    f.relMin = Number(m[2] || m[3] || m[4]) * 60;
  });
  take(/(^|\s)(ngày kia|ngay kia|mốt)(?=\s|$)/iu, () => {
    f.day = addDays(today, 2);
  });
  take(/(^|\s)(ngày mai|ngay mai|mai)(?=\s|$)/iu, () => {
    f.day = addDays(today, 1);
  });
  take(/(^|\s)(hôm nay|hom nay)(?=\s|$)/iu, () => {
    f.day = today;
  });
  take(/(^|\s)(lúc\s+|luc\s+)?(\d{1,2})\s*(?:h|g|giờ|gio|:)\s*(\d{2})?(?:\s*(sáng|sang|trưa|trua|chiều|chieu|tối|toi|đêm|dem))?(?=\s|$)/iu, (m) => {
    let h = Number(m[3]);
    const mm = m[4] ? Number(m[4]) : 0;
    const part = strip(m[5] || '');
    if ((part === 'chieu' || part === 'toi' || part === 'dem') && h < 12) h += 12;
    if (part === 'trua' && h < 11) h += 12;
    if (h > 23 || mm > 59) return false;
    f.hm = `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  });

  let dueAt: number;
  let dueSet = true;
  if (f.relMin !== undefined) dueAt = roundUp(t + f.relMin * 60000);
  else if (f.hm) {
    dueAt = vnAt(f.day || today, f.hm);
    if (!f.day && dueAt <= t) dueAt = vnAt(addDays(today, 1), f.hm); // giờ đã qua: hiểu là mai
  } else if (f.day) dueAt = vnAt(f.day, '09:00');
  else {
    dueAt = defaultDue(t);
    dueSet = false;
  }

  const title = rest
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.;:–-]+|[\s,.;:–-]+$/g, '')
    .trim();
  return {
    title: title ? title[0].toUpperCase() + title.slice(1) : '',
    scope,
    assignees: scope === 'personal' ? [...assignees] : [],
    role,
    dueAt,
    dueSet,
    label,
    priority,
  };
}
