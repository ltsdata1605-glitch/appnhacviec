// In phiếu cho khách, gồm hai loại: phiếu thông tin tài khoản (Gmail, mật khẩu; Facebook, Zalo nếu có)
// và phiếu tính trả chậm (trả góp). Cả hai in ra máy in nhiệt ở quầy.
// Thông tin khách chỉ nằm trong bộ nhớ màn hình này: không lưu nháp, không lưu máy, tự xoá sau khi in
// hoặc khi app nằm nền quá 3 phút. Lệnh in được mã hoá trên iPhone trước khi gửi đi.
import { StatsButton } from '../stats/StatsButton';
import { useEffect, useState } from 'react';
import { useSession } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Empty, Group, Section, Segmented } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { useActor } from '../shared';
import { EMPTY_SLIP, slipHtml, slipIsBlank, type AccountSlip } from '../../lib/slip';
import { sendDoc, sendSlip } from '../../lib/printing';
import { EMPTY_INSTALLMENT, calcInstallment, installmentProblem, type InstallmentForm } from '../../lib/installment';
import { cleanPhone } from '../../lib/contact';
import { contactDocHtml, installmentDocHtml, type ContactCard, type PrintKind } from '../../lib/printDocs';
import { PrintersScreen } from './Printers';
import { HtmlPreview, PrintProgress, PrinterRow, usePrintTarget } from './target';
import { InstallmentFields } from './Installment';
import { ContactFields } from './ContactSlip';

export { usePrinters, useTick } from './target';

const CLEAR_AFTER_HIDDEN_MS = 3 * 60_000;

export function AccountSlipScreen() {
  const s = useSession();
  const ui = useUI();
  const nav = useNav();
  const actor = useActor();
  const t = usePrintTarget();
  const { printer } = t;
  const [slip, setSlip] = useState<AccountSlip>(EMPTY_SLIP);
  const [shown, setShown] = useState(true);
  // Số Zalo tự lấy theo số Facebook cho tới khi người nhập sửa riêng ô Zalo
  const [zaloLinked, setZaloLinked] = useState(true);
  const [kind, setKind] = useState<'account' | 'installment' | 'contact'>('installment');
  // Tên nhân viên tư vấn lấy theo người đang đăng nhập (sửa được)
  // Điện thoại/Zalo mặc định là số đã đăng ký của người đang đăng nhập
  const ownPhone = s.profile?.phone ? cleanPhone(s.profile.phone) : '';
  const [inst, setInst] = useState<InstallmentForm>(() => ({ ...EMPTY_INSTALLMENT, staff: actor.name, staffPhone: ownPhone }));
  // Thông tin liên hệ: tên và SĐT của người đang đăng nhập (sửa được trước khi in)
  const emptyCard = (): ContactCard => ({ staff: actor.name, phone: s.profile?.phone || '', withStaff: true });
  const [card, setCard] = useState<ContactCard>(emptyCard);

  const blank = slipIsBlank(slip);
  const instProblem = installmentProblem(inst);
  // In trực tiếp ra máy đã chọn, cùng cách với phiếu tài khoản
  const printHtml = async (k: PrintKind, title: string, html: string) => {
    if (!printer || !(await t.confirmReady())) return;
    const os = t.osForJob;
    ui.sheet((close) => <PrintProgress printer={printer} osName={t.osChoice} doneText="Đã in phiếu" send={(id) => sendDoc(printer, k, title, html, actor, id, os)} close={close} onPrinted={() => undefined} />, { auto: true });
  };
  const printCard = () => printHtml('contact', 'Thông tin liên hệ', contactDocHtml(card, { storeName: '', storeCode: s.storeCode || '', staffName: '', at: Date.now() }));
  const printInst = () => {
    if (instProblem || !calcInstallment(inst)) return;
    return printHtml('installment', 'Phiếu tính trả chậm', installmentDocHtml(inst, { storeName: s.store?.name || '', storeCode: s.storeCode || '', staffName: '', at: Date.now() }));
  };
  const set = (k: keyof AccountSlip) => (v: string) => setSlip((x) => ({ ...x, [k]: v }));
  const clearSlip = () => {
    setSlip(EMPTY_SLIP);
    setZaloLinked(true);
  };
  const setFb = (v: string) =>
    setSlip((x) => {
      if (!zaloLinked) return { ...x, fbUser: v };
      const phone = /^\+?[\d\s.]*$/.test(v.trim());
      return { ...x, fbUser: v, zaloUser: phone ? v.replace(/[\s.]/g, '') : x.zaloUser };
    });
  const setZalo = (v: string) => {
    setZaloLinked(!v || v === slip.fbUser.replace(/[\s.]/g, ''));
    set('zaloUser')(v);
  };

  // App nằm nền lâu (khách đã đi): xoá thông tin đang nhập
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > CLEAR_AFTER_HIDDEN_MS) {
        setSlip(EMPTY_SLIP);
        setZaloLinked(true);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const print = async () => {
    if (!printer || !(await t.confirmReady())) return;
    const data = slip;
    const os = t.osForJob;
    ui.sheet((close) => <PrintProgress printer={printer} osName={t.osChoice} send={(id) => sendSlip(printer, data, actor, id, os)} close={close} onPrinted={clearSlip} />, { auto: true });
  };

  return (
    <Page
      title="In phiếu"
      large={false}
      right={
        s.isManager ? (
          <>
            <StatsButton feature="print" />
            <button className="glass-btn icon" aria-label="Máy in phiếu" onClick={() => nav.push(<PrintersScreen />)}>
              <Icon name="sliders" size={19} />
            </button>
          </>
        ) : undefined
      }
      footer={
        printer ? (
          <>
            <button className="btn gray" style={{ flex: 1 }} disabled={kind === 'account' && blank} onClick={kind === 'account' ? clearSlip : kind === 'contact' ? () => setCard(emptyCard()) : () => setInst({ ...EMPTY_INSTALLMENT, staff: actor.name, staffPhone: ownPhone })}>
              Xoá
            </button>
            <button className="btn" style={{ flex: 2 }} disabled={kind === 'installment' && !!instProblem} onClick={kind === 'account' ? print : kind === 'contact' ? printCard : printInst}>
              <Icon name="printer" size={19} stroke={2} />
              {kind === 'account' && blank ? 'In phiếu trống' : 'In phiếu'}
            </button>
          </>
        ) : undefined
      }
    >
      <Section>
        <Segmented
          fill
          value={kind}
          onChange={setKind}
          options={[
            { value: 'account', label: 'Tài khoản' },
            { value: 'installment', label: 'Trả góp' },
            { value: 'contact', label: 'Liên hệ' },
          ]}
        />
      </Section>
      {!t.loading && !printer ? (
        <Empty
          icon="printer"
          title="Kho chưa kết nối máy in"
          text={
            s.isManager
              ? 'Trên laptop nối máy in nhiệt, mở app Tools, vào Trạm in › Phiếu, rồi ghép nối bằng mã 8 ký tự.'
              : 'Nhờ quản lý kết nối máy in nhiệt ở quầy với app (mục Nhân sự → Máy in phiếu).'
          }
          action={
            s.isManager ? (
              <button className="btn" onClick={() => nav.push(<PrintersScreen />)}>
                Thiết lập máy in
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <Section>
            <Group>
              <PrinterRow t={t} />
            </Group>
          </Section>
          {kind === 'contact' ? (
            <ContactFields value={card} onChange={setCard} />
          ) : kind === 'installment' ? (
            <InstallmentFields value={inst} onChange={setInst} storeName={s.store?.name || ''} storeCode={s.storeCode || ''} ownUid={s.profile?.uid || ''} ownPhone={ownPhone} />
          ) : (
          <>
            <Section title="Tài khoản Gmail" small>
              <Group>
                <div className="field">
                  <label htmlFor="slip-email">Tài khoản</label>
                  <input
                    id="slip-email"
                    className="slip-input"
                    value={slip.email}
                    onChange={(e) => set('email')(e.target.value.replace(/\s/g, ''))}
                    placeholder="tên gmail"
                    inputMode="email"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={120}
                    enterKeyHint="next"
                  />
                  {!slip.email.includes('@') && <span className="slip-suffix">@gmail.com</span>}
                </div>
                <SecretField id="slip-pass" label="Mật khẩu" value={slip.password} onChange={set('password')} shown={shown} onToggle={() => setShown((x) => !x)} />
              </Group>
            </Section>

            <Section title="Facebook, Zalo · không bắt buộc" small>
              <Group>
                <div className="field">
                  <label htmlFor="slip-fb">Facebook</label>
                  <input id="slip-fb" className="slip-input" value={slip.fbUser} onChange={(e) => setFb(e.target.value)} placeholder="SĐT hoặc email" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} maxLength={120} />
                </div>
                <SecretField id="slip-fbpass" label="Mật khẩu" value={slip.fbPass} onChange={set('fbPass')} shown={shown} onToggle={() => setShown((x) => !x)} />
                <div className="field">
                  <label htmlFor="slip-zalo">Zalo</label>
                  <input id="slip-zalo" className="slip-input" value={slip.zaloUser} onChange={(e) => setZalo(e.target.value)} placeholder={zaloLinked ? 'Tự lấy theo SĐT Facebook' : 'Số điện thoại'} inputMode="tel" autoComplete="off" maxLength={120} />
                </div>
                <SecretField id="slip-zalopass" label="Mật khẩu" value={slip.zaloPass} onChange={set('zaloPass')} shown={shown} onToggle={() => setShown((x) => !x)} />
              </Group>
              <div className="field-hint" style={{ padding: '8px 20px 0' }}>
                Để trống ô nào thì phiếu in dòng chấm để khách tự ghi.
              </div>
            </Section>

            <Section title="Xem trước phiếu in" small>
              <HtmlPreview html={slipHtml(slip, '')} />
              <div className="field-hint" style={{ padding: '10px 20px 0' }}>
                <Icon name="lock" size={13} stroke={2} /> Thông tin được mã hoá trên điện thoại, chỉ máy in của kho đọc được. App không lưu lại sau khi in.
              </div>
            </Section>
          </>
          )}
          <div style={{ height: 12 }} />
        </>
      )}
    </Page>
  );
}

/** Ô mật khẩu: hiện chữ để soát trước khi in; ẩn bằng chấm tròn khi cần. Không dùng type=password để iPhone không gợi ý lưu mật khẩu khách vào Keychain. */
function SecretField({ id, label, value, onChange, shown, onToggle }: { id: string; label: string; value: string; onChange: (v: string) => void; shown: boolean; onToggle: () => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`slip-input mono${shown ? '' : ' masked'}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Mật khẩu"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={120}
        data-lpignore="true"
      />
      <button type="button" className="slip-eye" onClick={onToggle} aria-label={shown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}>
        <Icon name={shown ? 'eye' : 'eyeOff'} size={20} />
      </button>
    </div>
  );
}
