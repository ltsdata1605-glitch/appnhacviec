// Yêu cầu nằm trong thông báo (đăng ký mới, chuyển kho, xin nghỉ, đổi ca, việc chờ duyệt, báo cáo chờ chấm, xin duyệt qua LINE…):
// hiện nút xử lý ngay dưới thông báo. Luôn đọc trạng thái mới nhất nên yêu cầu đã có người xử lý thì nút tự mất.
import { useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { isInventoryToReview } from '../../lib/inventory';
import { decideLineApproval, errText, type LineApproval } from '../../lib/lineBot';
import { decideCouponReqs, type LineCouponReq } from '../../lib/lineBotPmh';
import { settleSwap, type ShiftSwap } from '../../lib/shifts';
import { dm } from '../../lib/time';
import { passInventoryReport } from '../inventory/InventoryReportDetail';
import { useDecide } from '../people/decide';
import { useReviewSwipe } from '../reports/areaSwipe';
import { useActor } from '../shared';
import { useTaskSwipe } from '../tasks/taskSwipe';
import type { AppNotification } from '../../lib/types';

export interface NoteAct {
  label: string;
  /** Nút chính (Duyệt, Đạt, Xong…) hoặc nút phụ (Từ chối, Trả lại) */
  main: boolean;
  /** Trả false khi người dùng bỏ ngang hoặc lưu lỗi: thông báo vẫn giữ là chưa đọc */
  run: () => unknown;
}
export interface NoteRequest {
  acts: NoteAct[];
  /** Kết quả khi yêu cầu đã được xử lý */
  done?: { text: string; ok: boolean };
}

const TASK_ACTS = ['Duyệt', 'Trả lại', 'Xong'];

/** `live`: theo dõi thêm yêu cầu đổi ca, xin duyệt qua LINE (chỉ cần khi đang mở danh sách thông báo) */
export function useNoteRequests(live: boolean): (n: AppNotification) => NoteRequest | null {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const decide = useDecide();
  const taskSwipe = useTaskSwipe();
  const review = useReviewSwipe();

  // Chỉ đọc thêm khi trong danh sách có loại thông báo đó
  const pendingOf = (prefix: string) =>
    live && s.isManager && s.storeCode && d.notifications.some((n) => n.link?.startsWith(prefix)) ? [['storeCode', '==', s.storeCode] as ['storeCode', '==', string], ['status', '==', 'pending'] as ['status', '==', string]] : null;
  const swaps = useWatch<ShiftSwap>('shiftSwaps', pendingOf('shifts:'));
  const approvals = useWatch<LineApproval>('lineApprovals', pendingOf('linebot:approvals'));
  const coupons = useWatch<LineCouponReq>('lineCouponReqs', pendingOf('linebot:coupons'));

  // Từ chối thì hỏi lại một lần (chạm nhầm là người xin nhận thông báo ngay); từ chối đăng ký đã có bước ghi lý do
  const yesNo = (n: AppNotification, run: (ok: boolean) => Promise<boolean>, yes = 'Duyệt', ask = true): NoteRequest => ({
    acts: [
      { label: yes, main: true, run: () => run(true) },
      { label: 'Từ chối', main: false, run: async () => (!ask || (await ui.confirm('Từ chối yêu cầu này?', n.body, 'Từ chối', true))) && run(false) },
    ],
  });
  const say = (ok: boolean, text = ok ? 'Đã duyệt' : 'Đã từ chối') => ui.toast({ text, icon: ok ? 'check' : 'xmark', color: ok ? 'green' : 'gray' });

  return (n) => {
    const [kind, id] = (n.link || '').split(':');
    if (kind === 'user' && id) {
      // Mỗi ngày xin nghỉ một thông báo: tìm đúng đơn theo ngày ghi trong thông báo
      if (n.title === 'Xin nghỉ') {
        const l = d.leaves.find((x) => x.uid === id && n.body.includes(`ngày ${dm(x.date)}`));
        if (!l) return null;
        if (l.status !== 'pending') return { acts: [], done: { text: l.status === 'approved' ? 'Đã duyệt' : 'Không duyệt', ok: l.status === 'approved' } };
        return decide.canLeave(l) ? yesNo(n, (ok) => decide.leave(l, ok)) : null;
      }
      const u = d.byUid(id);
      if (!u) return null;
      if (decide.canReg(u)) return yesNo(n, (ok) => decide.reg(u, ok), u.role === 'manager' && u.chain ? 'Duyệt & tạo kho' : 'Duyệt', false);
      if (decide.canTransfer(u)) return yesNo(n, (ok) => decide.transfer(u, ok), 'Nhận');
      if (n.title === 'Có người đăng ký mới' && (u.status === 'active' || u.status === 'rejected')) return { acts: [], done: { text: u.status === 'active' ? 'Đã duyệt' : 'Đã từ chối', ok: u.status === 'active' } };
      return null;
    }
    if (kind === 'task' && id) {
      const t = d.tasks.find((x) => x.id === id);
      const acts = t ? taskSwipe.task(t).filter((a) => TASK_ACTS.includes(a.label)) : [];
      return acts.length ? { acts: acts.map((a) => ({ label: a.label, main: a.label !== 'Trả lại', run: a.onClick })) } : null;
    }
    if (kind === 'report' && id) {
      const r = d.reports.find((x) => x.id === id);
      const acts = r ? review(r) : [];
      return acts.length ? { acts: acts.map((a) => ({ label: a.label, main: true, run: a.onClick })) } : null;
    }
    if (kind === 'inventory-report' && id) {
      const r = d.inventoryReports.find((x) => x.id === id);
      if (!r || !s.can('review') || !isInventoryToReview(r)) return null;
      return { acts: [{ label: 'Duyệt', main: true, run: () => passInventoryReport(ui, r, d.inventorySessions.find((x) => x.id === r.sessionId), actor) }] };
    }
    if (kind === 'shifts' && n.title === 'Xin đổi ca') {
      const sw = swaps.data.find((x) => x.weekStart === id && n.body.startsWith(`${x.userName} xin đổi ca ngày ${dm(x.date)}`));
      return sw
        ? yesNo(n, (ok) =>
            decide.run(async () => {
              const saved = await settleSwap(sw, ok, actor);
              if (saved) say(ok, ok ? 'Đã duyệt, lịch đã cập nhật' : 'Đã từ chối');
              else ui.toast({ text: 'Tuần này chưa có lịch để đổi', icon: 'warning', color: 'orange' });
              return saved;
            }),
          )
        : null;
    }
    if (n.link === 'linebot:approvals') {
      const a = approvals.data.find((x) => n.title.endsWith(x.requesterName) && x.body.trim().startsWith(n.body.replace(/…$/, '')));
      return a
        ? yesNo(n, (ok) =>
            decide.run(async () => {
              await decideLineApproval(a.storeCode, a.id, ok ? 'ok' : 'no');
              say(ok);
            }, errText),
          )
        : null;
    }
    if (n.link === 'linebot:coupons') {
      const c = coupons.data.find((x) => n.title.endsWith(x.requesterName) && n.body === `${x.product}${x.orderId ? ` · MĐH ${x.orderId}` : ''}`);
      return c
        ? yesNo(n, (ok) =>
            decide.run(async () => {
              await decideCouponReqs(c.storeCode, [c.id], ok ? 'ok' : 'no');
              say(ok);
            }, errText),
          )
        : null;
    }
    return null;
  };
}

/** Hàng nút xử lý dưới một thông báo */
export function NoteActions({ req, onDone }: { req: NoteRequest; onDone: () => void }) {
  const [busy, setBusy] = useState(false); // tránh bấm đúp gửi hai lần
  if (req.done)
    return (
      <div className="nreq">
        <span className={`nreq-done${req.done.ok ? ' ok' : ''}`}>
          <Icon name={req.done.ok ? 'check' : 'xmark'} size={14} stroke={2.6} />
          {req.done.text}
        </span>
      </div>
    );
  return (
    <div className="nreq">
      {req.acts.map((a) => (
        <button
          key={a.label}
          className={`btn sm${a.main ? '' : ' gray'}`}
          disabled={busy}
          onClick={async (e) => {
            e.stopPropagation();
            setBusy(true);
            const done = (await a.run()) !== false;
            setBusy(false);
            if (done) onDone();
          }}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}
