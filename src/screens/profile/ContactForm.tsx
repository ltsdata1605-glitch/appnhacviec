// Cập nhật số điện thoại / Zalo và ngày sinh của chính mình. Dùng ở mục Tài khoản và khi mở app thấy còn thiếu.
import { useState } from 'react';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Group, Section } from '../../ui/controls';
import { birthText, cleanPhone, validBirth, validPhone } from '../../lib/contact';
import { saveErrorText, updateMyProfile } from '../../lib/actions';
import type { UserProfile } from '../../lib/types';

export function ContactForm({ profile, close, required = false, onLater }: { profile: UserProfile; close: () => void; required?: boolean; onLater?: () => void }) {
  const ui = useUI();
  const [phone, setPhone] = useState(profile.phone || '');
  const [birth, setBirth] = useState(profile.birthDate || '');
  const [busy, setBusy] = useState(false);
  const phoneOk = validPhone(phone);
  const birthOk = validBirth(birth);

  const save = async () => {
    if (!phoneOk || !birthOk) return;
    setBusy(true);
    try {
      await updateMyProfile(profile.uid, { phone: cleanPhone(phone), birthDate: birth });
      ui.toast({ text: 'Đã lưu thông tin liên hệ', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead title="Thông tin liên hệ" onCancel={close} onDone={save} doneLabel="Lưu" doneDisabled={!phoneOk || !birthOk} busy={busy} />
      <div className="sheet-body">
        <div className="t-sub c2" style={{ padding: '4px 20px 0' }}>
          {required
            ? 'Vui lòng cập nhật số điện thoại và ngày sinh để quản lý và đồng nghiệp liên hệ nhanh khi cần.'
            : 'Số điện thoại dùng để đồng nghiệp gọi hoặc nhắn Zalo nhanh từ báo cáo.'}
        </div>
        <Section>
          <Group>
            <div className="field">
              <label htmlFor="ct-phone">Điện thoại / Zalo</label>
              <input id="ct-phone" className="slip-input" value={phone} onChange={(e) => setPhone(cleanPhone(e.target.value))} placeholder="0912 345 678" inputMode="tel" autoComplete="tel" />
            </div>
            <div className="field">
              <label htmlFor="ct-birth">Ngày sinh</label>
              <input id="ct-birth" className="slip-input" type="date" value={birth} max={new Date(Date.now() - 14 * 365.25 * 86400_000).toISOString().slice(0, 10)} onChange={(e) => setBirth(e.target.value)} />
            </div>
          </Group>
        </Section>
        {phone && !phoneOk && <div className="field-hint" style={{ padding: '0 20px' }}>Số điện thoại gồm 10–11 chữ số, bắt đầu bằng 0.</div>}
        {birth && !birthOk && <div className="field-hint" style={{ padding: '0 20px' }}>Ngày sinh không hợp lệ (phải từ 14 tuổi trở lên).</div>}
        {birthOk && <div className="field-hint" style={{ padding: '0 20px' }}>Ngày sinh: {birthText(birth)}</div>}
        {required && onLater && (
          <div style={{ padding: '16px 20px 0' }}>
            <button className="btn gray block" onClick={onLater}>
              Để sau
            </button>
          </div>
        )}
        <div style={{ height: 16 }} />
      </div>
    </>
  );
}
