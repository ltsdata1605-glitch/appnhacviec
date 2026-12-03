// Bắt buộc thêm app vào Màn hình chính trên iPhone, iPad.
// iOS chỉ cho web app nhận thông báo đẩy và hiện số đỏ trên biểu tượng khi được mở từ Màn hình chính.
// App mở từ Màn hình chính có bộ nhớ riêng (khác Safari), nên chặn ngay từ màn đăng nhập: đăng nhập trong app đã cài.
import { useEffect, useState } from 'react';
import { AppIcon } from './AppIcon';
import { Icon, type IconName } from './Icon';
import { peekPendingOpen } from '../lib/deepLink';

export function isIOSDevice(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
export function isStandaloneApp(): boolean {
  return (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}
/** iPhone, iPad đang mở bằng trình duyệt (chưa mở từ Màn hình chính) */
export function needsInstall(): boolean {
  return isIOSDevice() && !isStandaloneApp();
}

const IN_APP: [RegExp, string][] = [
  [/Zalo/i, 'Zalo'],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, 'Facebook'],
  [/Messenger/i, 'Messenger'],
  [/Instagram/i, 'Instagram'],
  [/TikTok|musical_ly|BytedanceWebview/i, 'TikTok'],
  [/Line\//i, 'LINE'],
  [/MicroMessenger/i, 'WeChat'],
  [/GSA\//i, 'Google'],
];

function browserOf(ua: string): { inApp: string | null; other: string | null } {
  const inApp = IN_APP.find(([re]) => re.test(ua))?.[1] ?? null;
  const other = inApp ? null : /CriOS/.test(ua) ? 'Chrome' : /EdgiOS/.test(ua) ? 'Edge' : /FxiOS/.test(ua) ? 'Firefox' : /OPiOS|OPT\//.test(ua) ? 'Opera' : null;
  return { inApp, other };
}

/** iOS dưới 16.4 không có thông báo đẩy cho web app */
function iosTooOld(ua: string): boolean {
  const m = ua.match(/OS (\d+)_(\d+)/);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major < 16 || (major === 16 && minor < 4);
}

function Step({ n, icon, children }: { n: number; icon?: IconName; children: React.ReactNode }) {
  return (
    <li className="ig-step">
      <span className="ig-num">{n}</span>
      <span className="ig-text">{children}</span>
      {icon && (
        <span className="ig-glyph" aria-hidden="true">
          <Icon name={icon} size={20} stroke={2} />
        </span>
      )}
    </li>
  );
}

export function InstallGate() {
  const ua = navigator.userAgent;
  const { inApp, other } = browserOf(ua);
  const [copied, setCopied] = useState(false);
  // Đang mở link điểm danh trong Zalo: chép nguyên link để mở bằng Safari là vào thẳng điểm danh
  const link = peekPendingOpen() ? location.href : `${location.origin}/`;

  // Trang đang mở trong Safari: nếu người dùng đã thêm app, khi mở lại từ Màn hình chính sẽ vào thẳng app
  useEffect(() => {
    document.documentElement.classList.add('ig-on');
    return () => document.documentElement.classList.remove('ig-on');
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      window.prompt('Chép link này rồi dán vào Safari', link);
    }
  };

  return (
    <div className="install-gate" role="dialog" aria-modal="true" aria-labelledby="ig-title">
      <div className="ig-inner">
        <div className="ig-icon">
          <AppIcon size={84} />
        </div>
        {inApp ? (
          <>
            <h1 id="ig-title" className="ig-title">
              Mở bằng Safari để cài app
            </h1>
            <p className="ig-sub">Bạn đang mở link trong {inApp}. Trình duyệt trong {inApp} không thêm được app vào Màn hình chính.</p>
            <ol className="ig-steps">
              <Step n={1} icon="ellipsis">
                Chạm nút <b>•••</b> ở góc màn hình.
              </Step>
              <Step n={2} icon="compass">
                Chọn <b>Mở bằng trình duyệt</b> hoặc <b>Mở trong Safari</b>.
              </Step>
              <Step n={3} icon="plusSquare">
                Trong Safari, làm theo hướng dẫn để thêm vào Màn hình chính.
              </Step>
            </ol>
            <button className="btn block" onClick={copy}>
              <Icon name={copied ? 'check' : 'copy'} size={19} stroke={2} />
              {copied ? 'Đã chép, dán vào Safari' : 'Chép link để dán vào Safari'}
            </button>
          </>
        ) : (
          <>
            <h1 id="ig-title" className="ig-title">
              Thêm Nhắc việc vào Màn hình chính
            </h1>
            <p className="ig-sub">
              Bắt buộc trên iPhone: chỉ app mở từ Màn hình chính mới nhận được <b>thông báo nhắc việc</b>, nhắc báo cáo 8NTTT và số đỏ trên biểu tượng. Làm một lần, khoảng 20 giây.
            </p>
            {other && (
              <p className="ig-note">
                Bạn đang dùng {other}. Nên mở link bằng <b>Safari</b> để cài.{' '}
                <button className="ig-link" onClick={copy}>
                  {copied ? 'Đã chép link' : 'Chép link'}
                </button>
              </p>
            )}
            <ol className="ig-steps">
              <Step n={1} icon="share">
                Chạm nút <b>Chia sẻ</b> ở thanh dưới của Safari. Nếu không thấy, chạm nút <b>•••</b> ở góc dưới bên phải rồi chọn <b>Chia sẻ</b>.
              </Step>
              <Step n={2} icon="plusSquare">
                Kéo xuống, chọn <b>Thêm vào MH chính</b>. Chưa thấy thì chạm <b>Xem thêm</b>.
              </Step>
              <Step n={3} icon="check">
                Giữ bật <b>Mở dưới dạng ứng dụng web</b>, chạm <b>Thêm</b>.
              </Step>
              <Step n={4} icon="bell">
                Mở app <b>Nhắc việc</b> trên Màn hình chính, đăng nhập và bật thông báo.
              </Step>
            </ol>
            {iosTooOld(ua) && <p className="ig-note warn">iPhone của bạn cần cập nhật iOS 16.4 trở lên mới nhận được thông báo: Cài đặt › Cài đặt chung › Cập nhật phần mềm.</p>}
            <p className="ig-foot">Đã thêm rồi? Đóng tab này và mở app từ biểu tượng trên Màn hình chính.</p>
          </>
        )}
      </div>
      {!inApp && (
        <div className="ig-arrow" aria-hidden="true">
          <Icon name="chevronDown" size={26} stroke={2.6} />
        </div>
      )}
    </div>
  );
}
