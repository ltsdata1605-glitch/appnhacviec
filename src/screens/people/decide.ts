// Duyệt / từ chối các yêu cầu nhân sự (đăng ký mới, xin chuyển kho, xin nghỉ). Dùng chung cho Nhân sự, hồ sơ nhân viên,
// lịch nghỉ và danh sách thông báo để cùng một câu hỏi, cùng một thông báo kết quả.
import { useSession } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { approveTransfer, approveUser, decideLeave, rejectTransfer, rejectUser, saveErrorText } from '../../lib/actions';
import { dm } from '../../lib/time';
import { useActor } from '../shared';
import type { Leave, UserProfile } from '../../lib/types';

export function useDecide() {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const canApprove = s.can('approve');

  /** Chạy một lượt duyệt. Trả true khi đã lưu; false khi người dùng bỏ ngang hoặc lưu lỗi (đã báo lỗi). */
  const run = async (fn: () => Promise<unknown>, textOf: (e: unknown) => string = saveErrorText): Promise<boolean> => {
    try {
      return (await fn()) !== false;
    } catch (e) {
      ui.alert({ title: 'Chưa thực hiện được', message: textOf(e) });
      return false;
    }
  };

  return {
    run,
    /** Tài khoản quản lý chỉ Admin duyệt */
    canReg: (u: UserProfile) => u.status === 'pending' && canApprove && (u.role !== 'manager' || s.isAdmin),
    canTransfer: (u: UserProfile) => !!u.transferTo && (s.isAdmin || (canApprove && u.transferTo === s.storeCode && u.role !== 'manager')),
    canLeave: (l: Leave) => l.status === 'pending' && canApprove,

    reg: (u: UserProfile, ok: boolean) =>
      run(async () => {
        if (ok) {
          await approveUser(u, actor);
          ui.toast({ text: `Đã duyệt ${u.fullName}`, icon: 'check', color: 'green' });
          return true;
        }
        const reason = await ui.prompt('Lý do từ chối', 'Người đăng ký sẽ thấy lý do này.', 'Ví dụ: Sai mã kho', 'Từ chối');
        if (reason === null) return false;
        await rejectUser(u, actor, reason);
        ui.toast({ text: `Đã từ chối ${u.fullName}`, icon: 'xmark', color: 'gray' });
        return true;
      }),
    transfer: (u: UserProfile, ok: boolean) =>
      run(async () => {
        if (ok) await approveTransfer(u, actor);
        else await rejectTransfer(u, actor);
        ui.toast({ text: ok ? 'Đã nhận chuyển kho' : 'Đã từ chối chuyển kho', icon: ok ? 'check' : 'xmark', color: ok ? 'green' : 'gray' });
      }),
    leave: (l: Leave, ok: boolean) =>
      run(async () => {
        await decideLeave(l, actor, ok);
        ui.toast({ text: `${ok ? 'Đã duyệt nghỉ' : 'Không duyệt nghỉ'} · ${l.userName} ${dm(l.date)}`, icon: ok ? 'check' : 'xmark', color: ok ? 'green' : 'gray' });
      }),
  };
}
