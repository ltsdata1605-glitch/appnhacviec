// Liên kết tài khoản app với LINE, chỉ làm một lần.
// Đường ngắn nhất: nhắn "pmh" cho bot › bấm "Liên kết ngay" (?open=linelink) › màn này tự tạo mã › bấm "Mở LINE và gửi" ›
// LINE mở khung chat với bot, tin "/lienket <mã>" điền sẵn › bấm gửi. Bot liên kết rồi trả lời tiếp tin vừa nhắn.
// Trong app: ảnh đại diện › Liên kết LINE (quản lý: tab Thêm), cùng một nút.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDoc, useSession } from '../../state/session';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Group, Section, SkeletonList, Spinner } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { FeatureIcon } from '../../ui/QuickTile';
import { isIOS, isStandalone } from '../shared';
import { now as clock, vnDate, vnTime } from '../../lib/time';
import { errText, getLineLinkCode, lineOaUrl, unlinkLine, type LineLink } from '../../lib/lineBot';

type Code = { code: string; expiresAt: number; basicId: string | null; botName: string | null };

/** Tự lấy mã khi mở, tự đổi mã mới khi mã cũ sắp hết hạn mà màn hình còn mở */
function useLinkCode(on: boolean) {
  const [code, setCode] = useState<Code | null>(null);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const issue = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setError('');
    try {
      setCode(await getLineLinkCode());
    } catch (e) {
      setCode(null);
      setError(errText(e));
    } finally {
      busy.current = false;
    }
  }, []);
  useEffect(() => {
    if (on) void issue();
  }, [on, issue]);
  useEffect(() => {
    if (!on || !code) return;
    const check = () => {
      if (document.visibilityState === 'visible' && clock() > code.expiresAt - 60000) void issue();
    };
    const id = setInterval(check, 15000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', check);
    };
  }, [on, code, issue]);
  return { code, error, retry: issue };
}

/** Tin sẽ gửi và nút mở LINE với tin đó điền sẵn */
function LinkCard({ code, error, retry }: ReturnType<typeof useLinkCode>) {
  const ui = useUI();
  if (error)
    return (
      <div className="card ll-card">
        <div className="t-sub">{error}</div>
        <button className="btn gray block mt12" onClick={() => void retry()}>
          Thử lại
        </button>
      </div>
    );
  if (!code)
    return (
      <div className="card ll-card" aria-busy="true">
        <Spinner />
        <div className="t-sub c2 mt8">Đang chuẩn bị tin…</div>
      </div>
    );
  const text = `/lienket ${code.code}`;
  const copy = () => navigator.clipboard.writeText(text);
  const manual = async () => {
    try {
      await copy();
      ui.toast({ text: 'Đã sao chép, dán vào chat với bot', icon: 'copy', color: 'green' });
    } catch {
      await ui.alert({ title: 'Sao chép thủ công', message: text });
    }
  };
  // Trình duyệt điện thoại: mở ngay tại thẻ này để máy chuyển thẳng sang LINE. App đã cài, máy tính: mở thẻ riêng.
  const inTab = !isStandalone() && (isIOS() || /Android/i.test(navigator.userAgent));
  return (
    <div className="card ll-card">
      <div className="t-foot c2">Tin gửi cho {code.botName || 'bot của kho'}</div>
      <div className="ll-bubble">{text}</div>
      {code.basicId ? (
        <>
          {/* Sao chép kèm: khung chat không tự điền thì dán được ngay */}
          <a className="btn block ll-go" href={lineOaUrl(code.basicId, text)} {...(inTab ? {} : { target: '_blank', rel: 'noopener' })} onClick={() => void copy().catch(() => {})}>
            <Icon name="send" size={19} stroke={2} />
            Mở LINE và gửi
          </a>
          <div className="t-foot c2 mt12">LINE mở khung chat với bot, tin đã điền sẵn. Bạn chỉ cần bấm nút gửi.</div>
        </>
      ) : (
        <div className="t-foot c2">Mở chat với bot trong LINE, dán tin này rồi gửi trước {vnTime(code.expiresAt)}.</div>
      )}
      <button className="btn plain sm mt8" onClick={() => void manual()}>
        {code.basicId ? 'Dùng LINE trên máy tính: sao chép tin' : 'Sao chép tin'}
      </button>
    </div>
  );
}

/** Liên kết của tài khoản đang đăng nhập với bot của kho mình */
function useMyLink() {
  const s = useSession();
  const link = useDoc<LineLink>('lineLinks', s.profile?.uid || s.auth?.uid || null);
  const store = s.profile?.storeCode || s.storeCode;
  return { linked: link.data && link.data.storeCode === store ? link.data : null, loading: link.loading };
}

export function LineLinkSheet({ close }: { close: () => void }) {
  const ui = useUI();
  const { linked, loading } = useMyLink();
  const link = useLinkCode(!loading && !linked);
  const unlink = async () => {
    if (!(await ui.confirm('Bỏ liên kết LINE?', 'Bạn không lấy được PMH, bot hiện tên LINE thay vì tên trong app, và bạn không nhận nhắc qua app nữa.', 'Bỏ liên kết', true))) return;
    try {
      await unlinkLine();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };
  const today = linked && vnDate(linked.linkedAt) === vnDate(clock());
  return (
    <>
      <SheetHead title="Liên kết LINE" onDone={close} doneLabel="Xong" />
      <div className="sheet-body">
        {loading ? (
          <SkeletonList rows={1} />
        ) : linked ? (
          <Section footer="Nhắn pmh cho bot để lấy phiếu mua hàng. Khi có yêu cầu cần bạn phản hồi, app nhắc bạn và bạn trả lời được ngay trong app.">
            <Group>
              <Cell icon="link" iconColor="green" title={`Đã liên kết: ${linked.lineName}`} sub={`Từ ${vnTime(linked.linkedAt)}${today ? ' hôm nay' : ` ngày ${vnDate(linked.linkedAt).split('-').reverse().join('/')}`}`} />
              <Cell icon="xmark" iconColor="red" title="Bỏ liên kết" destructive onClick={unlink} />
            </Group>
          </Section>
        ) : (
          <Section footer="Chỉ làm một lần. Liên kết xong bạn lấy được PMH, bot hiện đúng tên bạn và nhắc bạn qua app khi có yêu cầu cần phản hồi.">
            <LinkCard {...link} />
          </Section>
        )}
      </div>
    </>
  );
}

/** Màn mở từ nút "Liên kết ngay" trong LINE. Hiện trước nội dung app nên không vướng bảng nhắc nào khác. */
export function LineLinkScreen({ onDone, onLinked }: { onDone: () => void; onLinked: () => void }) {
  const s = useSession();
  const { linked, loading } = useMyLink();
  // Liên kết có từ trước khi mở màn này: người dùng đang đổi sang LINE khác, vẫn đưa mã
  const [before, setBefore] = useState<number | null>(null);
  useEffect(() => {
    if (!loading && before === null) setBefore(linked?.linkedAt || 0);
  }, [loading, linked, before]);
  const done = before !== null && !!linked && linked.linkedAt !== before;
  const link = useLinkCode(before !== null && !done);
  const told = useRef(false);
  useEffect(() => {
    if (!done || told.current) return;
    told.current = true;
    onLinked();
  }, [done, onLinked]);
  const inSafari = isIOS() && !isStandalone();

  const frame = (children: ReactNode) => (
    <div className="app">
      <div className="app-frame ll-page">
        <div className="ll-page-in">{children}</div>
      </div>
    </div>
  );
  const leave = inSafari ? (
    <div className="t-foot c2 center">{done ? 'Đóng trang này được rồi. Dùng app Nhắc việc ngoài Màn hình chính như thường.' : 'Gửi tin xong thì đóng trang này, dùng app ngoài Màn hình chính như thường.'}</div>
  ) : (
    <button className={`btn block ${done ? '' : 'plain'}`} onClick={onDone}>
      {done ? 'Vào app Nhắc việc' : 'Để sau, vào app'}
    </button>
  );
  if (done)
    return frame(
      <>
        <span className="ll-ok">
          <Icon name="check" size={38} stroke={2.6} />
        </span>
        <div className="t-title1 center">Đã liên kết LINE</div>
        <div className="t-callout c2 center">
          LINE “{linked.lineName}” đã gắn với tài khoản {s.profile?.fullName || s.auth?.email}. Từ nay chỉ cần nhắn pmh cho bot.
        </div>
        {leave}
      </>,
    );
  return frame(
    <>
      <FeatureIcon icon="chat" color="green" />
      <div className="t-title1 center">Liên kết LINE</div>
      <div className="t-callout c2 center">
        Tài khoản app: <b>{s.profile?.fullName || s.auth?.email}</b>
        {before ? <div className="t-foot mt8">Đang liên kết với LINE “{linked?.lineName}”. Gửi tin này từ LINE khác thì chuyển sang LINE đó.</div> : null}
      </div>
      <LinkCard {...link} />
      {leave}
    </>,
  );
}
