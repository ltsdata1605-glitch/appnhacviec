// Mở app mà hồ sơ còn thiếu số điện thoại hoặc ngày sinh thì mời cập nhật. Có "Để sau" (đến lần mở app sau sẽ hỏi lại).
import { useEffect, useRef } from 'react';
import { useSession } from '../../state/session';
import { useUI } from '../../ui/Overlay';
import { missingContact } from '../../lib/contact';
import { ContactForm } from './ContactForm';

export function ProfileNudge() {
  const s = useSession();
  const ui = useUI();
  const p = s.profile;
  const shown = useRef(false);
  const missing = missingContact(p).join('|');

  useEffect(() => {
    if (!p || !s.auth || p.uid !== s.auth.uid || p.status !== 'active' || !missing || shown.current) return;
    const key = `nv-contact-later-${p.uid}`;
    if (sessionStorage.getItem(key)) return;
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
