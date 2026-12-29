// Màn hình chúc mừng khi báo nghỉ (toàn màn hình, pháo giấy, âm thanh) và lời chào đầu ngày (banner ngắn).
// Các màn hình khác gọi celebrate(); lớp này đặt một lần ở trên cùng, sau đăng nhập.
import { useCallback, useEffect, useState } from 'react';
import { useSession } from '../state/session';
import { confetti } from '../lib/confetti';
import { greetedToday, kindInfo, markGreeted, pickGreetingLine } from '../lib/leaves';
import { playCelebrate } from '../lib/sound';
import { greeting } from '../lib/time';
import { shortName } from '../lib/text';
import type { LeaveKind } from '../lib/types';
import { Icon } from './Icon';

export type CelebrateDetail =
  | { variant: 'leave'; kind: LeaveKind; title: string; name: string; dates: string; wish: string; sound?: boolean }
  | { variant: 'greet'; title: string; line: string };

const EVENT = 'nv-celebrate';

/** Mở màn hình chúc mừng (báo nghỉ) hoặc banner chào đầu ngày */
export function celebrate(detail: CelebrateDetail) {
  window.dispatchEvent(new CustomEvent<CelebrateDetail>(EVENT, { detail }));
}

export function CelebrationLayer() {
  const s = useSession();
  const [item, setItem] = useState<CelebrateDetail | null>(null);
  const uid = s.profile?.uid;
  const fullName = s.profile?.fullName || '';
  const close = useCallback(() => setItem(null), []);

  useEffect(() => {
    const on = (e: Event) => setItem((e as CustomEvent<CelebrateDetail>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  // Lời chào: lần đầu mở app trong ngày (trên máy này). Chờ app vào xong rồi mới hiện.
  useEffect(() => {
    if (!uid || greetedToday(uid)) return;
    const t = window.setTimeout(() => {
      markGreeted(uid);
      celebrate({ variant: 'greet', title: `${greeting()}, ${shortName(fullName)}!`, line: pickGreetingLine() });
    }, 1600);
    return () => clearTimeout(t);
  }, [uid, fullName]);

  if (!item) return null;
  return item.variant === 'leave' ? (
    <LeaveCelebration key={`l-${item.wish}-${item.dates}`} item={item} onClose={close} />
  ) : (
    <GreetBanner key={`g-${item.line}`} item={item} onClose={close} />
  );
}

function LeaveCelebration({ item, onClose }: { item: Extract<CelebrateDetail, { variant: 'leave' }>; onClose: () => void }) {
  const info = kindInfo(item.kind);
  useEffect(() => {
    if (item.sound !== false) playCelebrate();
    const stop = confetti({ count: 200, duration: 3200 });
    return stop;
  }, [item]);
  return (
    <div className="celebrate" style={{ background: info.grad }} role="dialog" aria-modal="true" aria-label={item.title}>
      <div className="celebrate-badge">
        <Icon name={info.icon} size={44} stroke={2} />
      </div>
      <div className="celebrate-kind">{info.label}</div>
      <div className="celebrate-title">{item.title}</div>
      <div className="celebrate-name">
        {item.name} · {item.dates}
      </div>
      <div className="celebrate-wish">{item.wish}</div>
      <button className="celebrate-btn" onClick={onClose}>
        Cảm ơn, đóng
      </button>
    </div>
  );
}

function GreetBanner({ item, onClose }: { item: Extract<CelebrateDetail, { variant: 'greet' }>; onClose: () => void }) {
  const [out, setOut] = useState(false);
  useEffect(() => {
    // Che phần đầu màn hình (tiêu đề, nút Giao, chuông) nên chỉ hiện 5 giây; chạm vào đâu cũng tắt ngay để làm việc
    const t1 = window.setTimeout(() => setOut(true), 4500);
    const t2 = window.setTimeout(onClose, 5000);
    let t3 = 0;
    const touch = () => {
      setOut(true);
      if (!t3) t3 = window.setTimeout(onClose, 400);
    };
    window.addEventListener('pointerdown', touch, true);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      window.removeEventListener('pointerdown', touch, true);
    };
  }, [onClose]);
  return (
    <div className={`greet-banner${out ? ' out' : ''}`} role="status" onClick={onClose}>
      <div className="greet-icon">
        <Icon name="sun" size={22} stroke={2} />
      </div>
      <div className="greet-text">
        <div className="greet-title">{item.title}</div>
        <div className="greet-line">{item.line}</div>
      </div>
    </div>
  );
}
