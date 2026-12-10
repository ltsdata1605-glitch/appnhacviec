// Phiếu thông tin liên hệ: tổng đài bảo hành và thông tin nhân viên tư vấn (tên, điện thoại/Zalo).
import { Cell, Group, Section, Switch } from '../../ui/controls';
import { cleanPhone } from '../../lib/contact';
import { contactDocHtml, type ContactCard } from '../../lib/printDocs';
import { HtmlPreview } from './target';

export function ContactFields({ value, onChange }: { value: ContactCard; onChange: (v: ContactCard) => void }) {
  return (
    <>
      <Section title="Thông tin cá nhân" small>
        <Group>
          <Cell title="Ẩn thông tin cá nhân" trailing={<Switch checked={!!value.hidePersonal} onChange={(on) => onChange({ ...value, hidePersonal: on })} label="Ẩn thông tin cá nhân" />} />
        </Group>
      </Section>
      {!value.hidePersonal && (
      <Section title="Nhân viên tư vấn" small>
        <Group>
          <div className="field">
            <label htmlFor="cs-staff">Tên</label>
            <input id="cs-staff" className="slip-input" value={value.staff} onChange={(e) => onChange({ ...value, staff: e.target.value })} placeholder="Tên nhân viên" autoComplete="off" maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="cs-phone">Điện thoại/Zalo</label>
            <input id="cs-phone" className="slip-input" value={value.phone} onChange={(e) => onChange({ ...value, phone: cleanPhone(e.target.value) })} placeholder="0912 345 678" inputMode="tel" autoComplete="off" />
          </div>
        </Group>
      </Section>
      )}
      <Section title="Xem trước phiếu in" small>
        <HtmlPreview html={contactDocHtml(value, { storeName: '', storeCode: '', staffName: '', at: Date.now() })} />
      </Section>
      <div style={{ height: 12 }} />
    </>
  );
}
