// Phiếu tính trả chậm (trả góp): nhập sản phẩm, giá làm hồ sơ, trả trước, lãi suất, số tháng, phí thu hộ.
// Mỗi tháng, tổng tiền, chênh lệch tự tính. Bản xem trước dùng đúng trang sẽ in.
import { Cell, Group, Section, Segmented, Switch } from '../../ui/controls';
import { calcInstallment, digits, downAmount, installmentProblem, INSTALLMENT_MAX_MONTHS, VIP_PACKAGES, type InstallmentForm } from '../../lib/installment';
import { installmentDocHtml } from '../../lib/printDocs';
import { fmt } from '../../lib/money';
import { HtmlPreview } from './target';
import { vnTime } from '../../lib/time';

/** Số đã nhập hiện có dấu chấm nghìn: 12000 → 12.000 */
const shown = (v: string) => (digits(v) ? fmt(digits(v)) : '');

export function InstallmentFields({ value, onChange, storeName, storeCode }: { value: InstallmentForm; onChange: (v: InstallmentForm) => void; storeName: string; storeCode: string }) {
  const set = (k: keyof InstallmentForm) => (v: string) => onChange({ ...value, [k]: v });
  const setNum = (k: keyof InstallmentForm, max = 12) => (e: { target: { value: string } }) => set(k)(e.target.value.replace(/\D/g, '').slice(0, max));
  const r = calcInstallment(value);
  const problem = installmentProblem(value);
  const down = downAmount(value.down, digits(value.price));
  const html = installmentDocHtml(value, { storeName, storeCode, staffName: '', at: Date.now() });

  return (
    <>
      <Section title="Sản phẩm, giá" small>
        <Group>
          <div className="field">
            <label htmlFor="inst-product">Sản phẩm</label>
            <input id="inst-product" className="slip-input" value={value.product} onChange={(e) => set('product')(e.target.value)} placeholder="Tên sản phẩm" autoComplete="off" maxLength={120} enterKeyHint="next" />
          </div>
          <div className="field">
            <label htmlFor="inst-price">Giá làm hồ sơ</label>
            <input id="inst-price" className="slip-input" value={shown(value.price)} onChange={setNum('price')} placeholder="0" inputMode="numeric" autoComplete="off" />
          </div>
        </Group>
      </Section>

      <Section title="Trả góp" small>
        <Group>
          <div className="field">
            <label htmlFor="inst-rate">Lãi suất (%/tháng)</label>
            <input
              id="inst-rate"
              className="slip-input"
              value={value.rate}
              onChange={(e) => set('rate')(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))}
              placeholder="0"
              inputMode="decimal"
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label htmlFor="inst-down">Trả trước</label>
            <input
              id="inst-down"
              className="slip-input"
              value={value.down}
              onChange={(e) => {
                // Nhập % thì giữ nguyên; nhập số tiền thì tự thêm dấu chấm nghìn (41.900.000)
                const v = e.target.value;
                if (v.includes('%')) set('down')(v.replace(/[^\d.,%]/g, '').slice(0, 10));
                else {
                  const d = v.replace(/\D/g, '').slice(0, 12);
                  set('down')(d ? fmt(Number(d)) : '');
                }
              }}
              placeholder="0 đ hoặc 30%"
              inputMode="decimal"
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label htmlFor="inst-months">Số tháng</label>
            <input id="inst-months" className="slip-input" value={value.months} onChange={setNum('months', 2)} placeholder={`Tối đa ${INSTALLMENT_MAX_MONTHS}`} inputMode="numeric" autoComplete="off" />
          </div>
          <div className="field">
            <label htmlFor="inst-fee">Phí thu hộ / tháng</label>
            <input id="inst-fee" className="slip-input" value={shown(value.fee)} onChange={setNum('fee', 9)} placeholder="0" inputMode="numeric" autoComplete="off" />
          </div>
        </Group>
        <div className="field-hint" style={{ padding: '8px 20px 0' }}>
          {value.down.includes('%') && down.pct !== null
            ? `Trả trước = ${down.pct.toLocaleString('vi-VN')}% giá làm hồ sơ = ${fmt(down.amount)} đ`
            : 'Trống trả trước thì tính 0 đ. Nhập số có dấu % để tính theo phần trăm giá làm hồ sơ.'}
        </div>
      </Section>

      <Section title="Tự tính" small>
        <Group>
          <Cell title="Mỗi tháng" trailing={<b>{r ? `${fmt(r.monthly)} đ` : '—'}</b>} sub={r ? `Đã gồm phí thu hộ ${fmt(r.fee)} đ` : undefined} />
          <Cell title="Tổng tiền" trailing={<b>{r ? `${fmt(r.total)} đ` : '—'}</b>} sub={r ? 'Trả trước + mỗi tháng × số tháng' : undefined} />
          <Cell title="Chênh lệch" trailing={<b>{r ? `${fmt(r.diff)} đ` : '—'}</b>} sub={r ? 'Tổng tiền trừ giá làm hồ sơ (gồm lãi và phí thu hộ)' : undefined} />
        </Group>
        {problem && (value.price || value.months || value.down) ? (
          <div className="field-hint" style={{ padding: '8px 20px 0', color: 'var(--red, #d33)' }}>
            {problem}
          </div>
        ) : null}
      </Section>

      <Section title="Nhân viên tư vấn" small>
        <Group>
          <div className="field">
            <label htmlFor="inst-staff">Tên</label>
            <input id="inst-staff" className="slip-input" value={value.staff} onChange={(e) => set('staff')(e.target.value)} placeholder="Tên nhân viên" autoComplete="off" maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="inst-staff-phone">Điện thoại/Zalo</label>
            <input id="inst-staff-phone" className="slip-input" value={value.staffPhone} onChange={(e) => set('staffPhone')(e.target.value.slice(0, 20))} placeholder="SĐT khách" inputMode="tel" autoComplete="off" />
          </div>
          <Cell title="Thời gian tư vấn" trailing={<span>{vnTime(Date.now())}</span>} sub="Tự ghi theo giờ in phiếu" />
        </Group>
      </Section>

      <Section title="Gói bảo vệ VIP" small>
        <Group>
          <Cell title="Có gói bảo vệ VIP" trailing={<Switch checked={!!value.vip} onChange={(on) => set('vip')(on ? VIP_PACKAGES[0] : '')} label="Có gói bảo vệ VIP" />} />
          {value.vip ? (
            <div className="field" style={{ display: 'block' }}>
              <Segmented fill value={value.vip} onChange={set('vip')} options={VIP_PACKAGES.map((x) => ({ value: x, label: x }))} />
            </div>
          ) : null}
          {value.vip ? (
            <div className="field">
              <label htmlFor="inst-vip-value">Trị giá gói</label>
              <input id="inst-vip-value" className="slip-input" value={shown(value.vipValue)} onChange={setNum('vipValue', 12)} placeholder="0" inputMode="numeric" autoComplete="off" />
            </div>
          ) : null}
        </Group>
      </Section>

      <Section title="Xem trước phiếu in" small>
        <HtmlPreview html={html} />
      </Section>
      <div style={{ height: 12 }} />
    </>
  );
}
