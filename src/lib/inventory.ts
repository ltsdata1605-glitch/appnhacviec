// Nghiệp vụ Kiểm kê: tính KPI tiến độ hoàn tất/chưa hoàn tất, dư/thiếu, vẽ khung ghi chú lên ảnh sản phẩm phát sinh.
import { encodeSmart, resample, scaled } from './image';
import { wrapText } from './marks';
import { stamp } from './time';
import type { InventoryReport, InventorySession, InventorySessionArea } from './types';

export function inventoryReportId(sessionId: string, areaId: string): string {
  return `${sessionId}_${areaId}`;
}

export type InventoryAreaState = 'approved' | 'retaken' | 'review' | 'incomplete' | 'fail' | 'none';

export const INV_STATE_META: Record<InventoryAreaState, { label: string; color: string }> = {
  approved: { label: 'Đã duyệt', color: 'green' },
  retaken: { label: 'Đã cập nhật', color: 'blue' },
  review: { label: 'Hoàn tất · chờ duyệt', color: 'purple' },
  incomplete: { label: 'Chưa hoàn tất', color: 'orange' },
  fail: { label: 'Làm lại', color: 'red' },
  none: { label: 'Chưa báo cáo', color: 'gray' },
};

/** Trạng thái của 1 khu vực trong đợt kiểm kê */
export function inventoryStateOf(r?: InventoryReport | null): InventoryAreaState {
  if (!r) return 'none';
  if (r.review?.result === 'pass') return 'approved';
  if (r.review?.result === 'fail') return 'fail';
  if (!r.completed) return 'incomplete';
  if ((r.attempt || 1) > 1 && r.previousReview?.result === 'fail') return 'retaken';
  return 'review';
}

/** Khu vực đã tính là hoàn tất tiến độ: nhân viên đã chọn Hoàn tất và không bị quản lý yêu cầu làm lại */
export function isInventoryDone(r?: InventoryReport | null): boolean {
  return !!r && r.completed && r.review?.result !== 'fail';
}

/** Khu vực đang cần nhân viên làm / cập nhật tiếp */
export function isInventoryPending(r?: InventoryReport | null): boolean {
  return !r || !r.completed || r.review?.result === 'fail';
}

/** Khu vực đang chờ quản lý duyệt */
export function isInventoryToReview(r?: InventoryReport | null): boolean {
  return !!r && r.completed && !r.review;
}

export interface InventoryRow {
  area: InventorySessionArea;
  report?: InventoryReport;
  state: InventoryAreaState;
}

export function sessionBoard(session: InventorySession, reports: InventoryReport[]): InventoryRow[] {
  const byArea = new Map(reports.filter((r) => r.sessionId === session.id).map((r) => [r.areaId, r]));
  return session.areas.map((area) => {
    const report = byArea.get(area.id);
    return { area, report, state: inventoryStateOf(report) };
  });
}

export interface InventoryKpi {
  total: number;
  done: number; // Hoàn tất (đã duyệt + chờ duyệt)
  approved: number; // Đã duyệt
  pendingReview: number; // Hoàn tất, chờ duyệt
  incomplete: number; // Chưa hoàn tất (chưa báo cáo + đang xử lý + làm lại)
  inProgress: number; // Đã gửi nhưng chọn Chưa hoàn tất
  notReported: number; // Chưa báo cáo
  failed: number; // Bị yêu cầu làm lại
  retaken: number; // Đã gửi lại sau khi bị yêu cầu làm lại
  surplus: number; // Tổng SL dư
  shortage: number; // Tổng SL thiếu
  surplusAreas: number; // Số khu vực có dư > 0
  shortageAreas: number; // Số khu vực có thiếu > 0
  issuePhotos: number; // Tổng ảnh sản phẩm phát sinh
  progressPct: number;
}

export function sessionKpi(session: InventorySession, reports: InventoryReport[]): InventoryKpi {
  const rows = sessionBoard(session, reports);
  let done = 0;
  let approved = 0;
  let pendingReview = 0;
  let inProgress = 0;
  let notReported = 0;
  let failed = 0;
  let retaken = 0;
  let surplus = 0;
  let shortage = 0;
  let surplusAreas = 0;
  let shortageAreas = 0;
  let issuePhotos = 0;

  for (const { report: r, state } of rows) {
    if (state === 'approved') {
      done++;
      approved++;
    } else if (state === 'review' || state === 'retaken') {
      done++;
      pendingReview++;
      if (state === 'retaken') retaken++;
    } else if (state === 'incomplete') {
      inProgress++;
    } else if (state === 'fail') {
      failed++;
    } else {
      notReported++;
    }
    if (r) {
      surplus += r.surplus || 0;
      shortage += r.shortage || 0;
      if ((r.surplus || 0) > 0) surplusAreas++;
      if ((r.shortage || 0) > 0) shortageAreas++;
      issuePhotos += r.issuePhotos?.length || 0;
    }
  }
  const total = rows.length;
  const incomplete = total - done;
  return {
    total,
    done,
    approved,
    pendingReview,
    incomplete,
    inProgress,
    notReported,
    failed,
    retaken,
    surplus,
    shortage,
    surplusAreas,
    shortageAreas,
    issuePhotos,
    progressPct: total ? Math.round((done / total) * 100) : 0,
  };
}

export function aggregateInventoryKpi(sessions: InventorySession[], reports: InventoryReport[]): InventoryKpi {
  const out: InventoryKpi = {
    total: 0,
    done: 0,
    approved: 0,
    pendingReview: 0,
    incomplete: 0,
    inProgress: 0,
    notReported: 0,
    failed: 0,
    retaken: 0,
    surplus: 0,
    shortage: 0,
    surplusAreas: 0,
    shortageAreas: 0,
    issuePhotos: 0,
    progressPct: 0,
  };
  for (const s of sessions) {
    const k = sessionKpi(s, reports);
    out.total += k.total;
    out.done += k.done;
    out.approved += k.approved;
    out.pendingReview += k.pendingReview;
    out.incomplete += k.incomplete;
    out.inProgress += k.inProgress;
    out.notReported += k.notReported;
    out.failed += k.failed;
    out.retaken += k.retaken;
    out.surplus += k.surplus;
    out.shortage += k.shortage;
    out.surplusAreas += k.surplusAreas;
    out.shortageAreas += k.shortageAreas;
    out.issuePhotos += k.issuePhotos;
  }
  out.progressPct = out.total ? Math.round((out.done / out.total) * 100) : 0;
  return out;
}

/** Danh sách UID & khu vực chưa hoàn tất trong đợt để gửi nhắc nhở */
export function incompleteTargets(session: InventorySession, reports: InventoryReport[]): { uids: string[]; rows: InventoryRow[] } {
  const rows = sessionBoard(session, reports).filter((x) => isInventoryPending(x.report));
  const uids = [...new Set(rows.flatMap((x) => x.area.ownerUids).filter(Boolean))];
  return { uids, rows };
}

/** Nội dung tóm tắt KPI kiểm kê gửi Zalo */
export function inventorySummaryText(session: InventorySession, reports: InventoryReport[], storeName: string, by: string): string {
  const k = sessionKpi(session, reports);
  const rows = sessionBoard(session, reports);
  const L: string[] = [];
  L.push(`BÁO CÁO KPI KIỂM KÊ · ${session.title.toUpperCase()}`);
  L.push(`${storeName} · ${stamp(Date.now()).slice(0, 16)}`);
  L.push('');
  L.push('TỔNG QUAN KPI');
  L.push(`• Tiến độ hoàn tất: ${k.done}/${k.total} khu vực (${k.progressPct}%) · Đã duyệt: ${k.approved}`);
  L.push(`• Chưa hoàn tất: ${k.incomplete} (chưa báo cáo ${k.notReported}, đang xử lý ${k.inProgress}, làm lại ${k.failed})`);
  L.push(`• Tổng Dư: ${k.surplus} (${k.surplusAreas} khu vực) · Tổng Thiếu: ${k.shortage} (${k.shortageAreas} khu vực)`);
  if (k.issuePhotos) L.push(`• Ảnh sản phẩm phát sinh: ${k.issuePhotos} ảnh`);

  const issues = rows.filter((x) => x.report && (x.report.surplus > 0 || x.report.shortage > 0 || !x.report.completed));
  if (issues.length) {
    L.push('');
    L.push('KHU VỰC CÓ DƯ / THIẾU HOẶC CHƯA HOÀN TẤT');
    issues.forEach((x, i) => {
      const r = x.report!;
      const parts = [
        r.surplus ? `Dư ${r.surplus}` : '',
        r.shortage ? `Thiếu ${r.shortage}` : '',
        !r.completed ? 'Chưa hoàn tất' : '',
        r.note ? r.note.replace(/\s+/g, ' ').slice(0, 80) : '',
      ].filter(Boolean);
      L.push(`${i + 1}. ${x.area.name}: ${parts.join(' · ')}`);
    });
  }
  const missing = rows.filter((x) => !x.report);
  if (missing.length) {
    L.push('');
    L.push(`CHƯA BÁO CÁO (${missing.length}): ${missing.map((x) => x.area.name).join(', ')}`);
  }
  L.push('');
  L.push(`(${by})`);
  return L.join('\n');
}

// ---------------- In khung ghi chú lên ảnh sản phẩm phát sinh ----------------
const MAX_EDGE = 1920;
const THUMB_EDGE = 480;
const FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';

export interface IssuePhotoInfo {
  area: string;
  sessionTitle: string;
  userName: string;
  at: number;
  note: string;
}

/**
 * In sẵn khung ghi chú bên dưới ảnh sản phẩm phát sinh (không che phần nào của ảnh):
 * nhãn "SẢN PHẨM PHÁT SINH" + tên khu vực, tên đợt, người chụp, giờ chụp và ghi chú sản phẩm.
 */
export async function renderIssuePhoto(
  file: Blob,
  info: IssuePhotoInfo,
): Promise<{ blob: Blob; thumb: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  try {
    const { w: W, h: H } = scaled(bmp.width, bmp.height, MAX_EDGE);
    const base = Math.max(16, Math.round(W / 34));
    const pad = Math.round(base * 0.9);
    const lh = Math.round(base * 1.4);
    const measureCtx = document.createElement('canvas').getContext('2d')!;
    measureCtx.font = `600 ${base}px ${FONT}`;
    const noteText = info.note.trim();
    const noteLines = noteText ? wrapText(`Ghi chú: ${noteText}`, W - pad * 2.6, (s) => measureCtx.measureText(s).width, 8) : [];
    const meta = [`${info.sessionTitle} · ${info.userName} · ${stamp(info.at).slice(0, 16)}`];
    const titleH = Math.round(base * 1.9);
    const panelH = pad * 2 + titleH + Math.round(base * 0.5) + lh * (meta.length + noteLines.length) + (noteLines.length ? Math.round(base * 0.4) : 0);

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H + panelH;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(resample(bmp, bmp.width, bmp.height, W, H), 0, 0);

    ctx.fillStyle = '#141416';
    ctx.fillRect(0, H, W, panelH);
    ctx.fillStyle = '#ff9500';
    ctx.fillRect(0, H, Math.round(pad * 0.45), panelH);
    let y = H + pad;
    const x = Math.round(pad * 1.3);

    ctx.font = `800 ${Math.round(base * 0.9)}px ${FONT}`;
    const tag = 'SẢN PHẨM PHÁT SINH';
    const tw = ctx.measureText(tag).width + base * 1.2;
    ctx.fillStyle = '#ff9500';
    ctx.beginPath();
    ctx.roundRect(x, y, tw, titleH, titleH / 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, x + base * 0.6, y + titleH / 2);

    ctx.fillStyle = '#fff';
    ctx.font = `700 ${Math.round(base * 1.2)}px ${FONT}`;
    ctx.fillText(info.area, x + tw + base * 0.6, y + titleH / 2, W - x - tw - base * 0.6 - pad);
    y += titleH + Math.round(base * 0.5);

    ctx.textBaseline = 'top';
    ctx.font = `500 ${base}px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    for (const m of meta) {
      ctx.fillText(m, x, y, W - x - pad);
      y += lh;
    }
    if (noteLines.length) {
      y += Math.round(base * 0.4);
      ctx.fillStyle = '#ffd60a';
      ctx.font = `600 ${base}px ${FONT}`;
      for (const l of noteLines) {
        ctx.fillText(l, x, y, W - x - pad);
        y += lh;
      }
    }

    const { blob } = await encodeSmart(c);
    const t = scaled(c.width, c.height, THUMB_EDGE);
    const thumb = await new Promise<Blob>((resolve, reject) =>
      resample(c, c.width, c.height, t.w, t.h).toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/jpeg', 0.72),
    );
    return { blob, thumb, w: c.width, h: c.height };
  } finally {
    bmp.close?.();
  }
}

/** Nén ảnh chọn từ bộ sưu tập thành bản nét + ảnh thu nhỏ */
export async function compressGalleryImage(file: File): Promise<{ blob: Blob; thumb: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  try {
    const { w, h } = scaled(bmp.width, bmp.height, MAX_EDGE);
    const fullCanvas = resample(bmp, bmp.width, bmp.height, w, h);
    const { blob } = await encodeSmart(fullCanvas);
    const t = scaled(w, h, THUMB_EDGE);
    const thumb = await new Promise<Blob>((resolve, reject) =>
      resample(fullCanvas, w, h, t.w, t.h).toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh'))), 'image/jpeg', 0.72),
    );
    return { blob, thumb, w, h };
  } finally {
    bmp.close?.();
  }
}
