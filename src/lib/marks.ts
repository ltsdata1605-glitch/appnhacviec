// Đánh dấu lỗi trên ảnh báo cáo 8NTTT: phần tính toán (không phụ thuộc trình duyệt, kiểm thử được).
import type { MarkShape, Photo, PhotoMark } from './types';

/** Màu nét vẽ: đỏ (mặc định), vàng (dễ thấy trên nền tối/đỏ), trắng */
export const MARK_COLORS = ['#ff3b30', '#ffd60a', '#ffffff'] as const;

/** Hình quá nhỏ (chạm nhầm) thì bỏ: cạnh dài dưới 2% khung ảnh */
export function tinyShape(s: Pick<MarkShape, 'x1' | 'y1' | 'x2' | 'y2'>): boolean {
  return Math.max(Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1)) < 0.02;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Làm tròn toạ độ (4 chữ số) cho gọn dữ liệu */
export function roundShape(s: MarkShape): MarkShape {
  const r = (v: number) => Math.round(clamp01(v) * 10000) / 10000;
  return { t: s.t, x1: r(s.x1), y1: r(s.y1), x2: r(s.x2), y2: r(s.y2), c: s.c };
}

/** Hai cánh đầu mũi tên (điểm cuối x2,y2) */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, len: number): [number, number, number, number] {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  return [x2 - len * Math.cos(a - spread), y2 - len * Math.sin(a - spread), x2 - len * Math.cos(a + spread), y2 - len * Math.sin(a + spread)];
}

/** Ngắt dòng theo bề rộng (đo bằng hàm measure), giữ tối đa maxLines dòng, dòng cuối thêm "…" nếu còn chữ */
export function wrapText(text: string, maxW: number, measure: (s: string) => number, maxLines = 6): string[] {
  const out: string[] = [];
  for (const para of text.split(/\n+/)) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (measure(next) <= maxW || !line) line = next;
      else {
        out.push(line);
        line = w;
      }
    }
    if (line) out.push(line);
  }
  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last && measure(`${last}…`) > maxW) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return out;
}

/** Ảnh hiển thị trong báo cáo: ảnh đã đánh dấu lỗi thay cho ảnh gốc */
export function markedPhotos(photos: Photo[], marks?: Record<string, PhotoMark> | null): (Photo & { marked?: boolean })[] {
  return photos.map((p, i) => {
    const m = marks?.[String(i)];
    return m ? { ...p, url: m.url, thumbUrl: m.thumbUrl, w: m.w, h: m.h, marked: true } : p;
  });
}

/** Nhận xét "Không đạt" gợi ý từ ghi chú trên các ảnh lỗi */
export function failNoteFromMarks(marks?: Record<string, PhotoMark> | null): string {
  if (!marks) return '';
  return Object.keys(marks)
    .map(Number)
    .sort((a, b) => a - b)
    .map((i) => (marks[String(i)].note.trim() ? `Ảnh ${i + 1}: ${marks[String(i)].note.trim()}` : ''))
    .filter(Boolean)
    .join('\n');
}

/** Bỏ dấu tiếng Việt, ký tự lạ: dùng cho tên tệp */
export function slug(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/** Tên tệp ảnh lỗi khi lưu về máy: Loi-8NTTT_Wearable_Dinh-Thi-My-Huong_04-12-2026_anh-4.jpg */
export function markFileName(areaName: string, userName: string, date: string, index: number): string {
  const [y, m, d] = date.split('-');
  return `Loi-8NTTT_${slug(areaName)}_${slug(userName)}_${d}-${m}-${y}_anh-${index + 1}.jpg`;
}
