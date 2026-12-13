// Mở app mà hồ sơ còn thiếu số điện thoại hoặc ngày sinh thì mời cập nhật. Có "Để sau" (đến lần mở app sau sẽ hỏi lại).
// Mỗi lần mở app chỉ hỏi một việc: còn đang nhắc bật thông báo (quan trọng hơn) thì để lần mở sau mới mời cập nhật.
import { useEffect, useRef } from 'react';
import { useSession } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { missingContact } from '../../lib/contact';
import { api } from '../../lib/backend';
import { isIOS, isStandalone } from '../shared';
import { ContactForm } from './ContactForm';

/** Lần mở app này có hiện bảng yêu cầu bật thông báo không (xem PushRequired) */
function pushAskPending(): boolean {
  if (isIOS() && !isStandalone()) return false;
  const st = api().pushStatus();
  return st !== 'granted' && st !== 'unsupported';
}

export function ProfileNudge() {
  const s = useSession();
  const ui = useUI();
  const p = s.profile;
  const shown = useRef(false);
  const missing = missingContact(p).join('|');

  useEffect(() => {
    if (!p || !s.auth || p.uid !== s.auth.uid || p.status !== 'active' || !missing || shown.current) return;
    const key = `nv-contact-later-${p.uid}`;
    if (sessionStorage.getItem(key) || pushAskPending()) return;
    shown.current = true;
    ui.sheet(
      (close) => (
        <ContactForm
          profile={p}
          required
          close={close}
          onLater={() => {
            sessionStorage.setItem(key, '1');
            close();
          }}
        />
      ),
      { auto: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.uid, p?.status, missing]);

  return null;
}
