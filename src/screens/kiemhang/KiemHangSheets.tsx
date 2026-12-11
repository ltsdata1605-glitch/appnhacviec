// Báo cáo kiểm hàng và Lịch sử, mở dạng sheet. Nội dung giống bản Tools: MYC đủ / chưa đủ, thiếu bao nhiêu sản phẩm thuộc bao
// nhiêu nhóm, danh sách cụ thể, kho, người chuyển, người kiểm; sao chép thành tin nhắn để gửi Zalo, hoặc xuất Excel.
import { useMemo, useState } from 'react';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { Empty, Switch } from '../../ui/controls';
import type { KiemHangSession } from '../../lib/kiemhang/kiemHangData';
import { sessionTitle, timeText, totalsOf, unknownTotal } from '../../lib/kiemhang/kiemHangData';
import type { InvoiceReport } from '../../lib/kiemhang/kiemHangReport';
import { buildReport, fromStoreText, mycText, reportSummary, reportText, senderText } from '../../lib/kiemhang/kiemHangReport';

/** Chép chữ; trình duyệt cũ không có clipboard thì dùng ô ẩn */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return value ? (
    <div className="kh-info">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  ) : null;
}

/** Một MYC: số nhận, thiếu, các nhóm thiếu và danh sách cụ thể. MYC chưa đủ thì mở sẵn danh sách. */
function InvoiceBlock({ item }: { item: InvoiceReport }) {
  const [open, setOpen] = useState(!item.complete);
  const { invoice, totals } = item;
  return (
    <li className={`kh-myc${item.complete ? ' ok' : ' warn'}`}>
      <button type="button" className="kh-myc-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="kh-myc-tag">{item.complete ? 'ĐỦ' : 'CHƯA ĐỦ'}</span>
        <span className="kh-myc-text">
          <b>MYC {mycText(invoice)}</b>
          <span>{[invoice.invoiceNo && `HĐ ${invoice.invoiceNo}`, `Phiếu ${invoice.transferId}`, invoice.createdAt, senderText(invoice) && `Người chuyển ${senderText(invoice)}`].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="kh-myc-num">
          <b>
            {totals.received}/{totals.expected}
          </b>
          <span>{item.complete ? 'Đủ hàng' : [totals.missing && `Thiếu ${totals.missing} SP · ${item.missingGroups} nhóm`, totals.extra && `Thừa ${totals.extra}`].filter(Boolean).join(' · ')}</span>
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} stroke={2.2} />
      </button>
      {open && item.groups.length > 0 && (
        <div className="kh-myc-groups">
          {item.groups.map((group) => (
            <div key={group.name} className="kh-myc-group">
              <div className="kh-myc-gh">
                {group.name}
                <span>{[group.missing && `thiếu ${group.missing}`, group.extra && `thừa ${group.extra}`].filter(Boolean).join(', ')}</span>
              </div>
              <ul>
                {group.items.map(({ line, received, diff }) => (
                  <li key={line.key}>
                    <span className="kh-myc-code">{line.code}</span>
                    <span className="kh-myc-name">
                      {line.name}
                      {line.imei && <span className="kh-myc-imei"> IMEI {line.imei}</span>}
                    </span>
                    <span className="kh-myc-q">
                      {received}/{line.expected}
                    </span>
                    <b className={diff < 0 ? 'miss' : 'extra'}>{diff < 0 ? `Thiếu ${-diff}` : `Thừa ${diff}`}</b>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

/** Báo cáo kiểm hàng để gửi người chuyển. mode finish: mở từ nút Kết thúc, có nút Kết thúc và lưu. */
export function ReportSheet({
  session,
  mode,
  close,
  onExport,
  onFinish,
  onCheckerChange,
}: {
  session: KiemHangSession;
  mode: 'view' | 'finish';
  close: () => void;
  onExport: () => void;
  onFinish?: () => void;
  /** Có thì sửa được tên người kiểm ngay trong báo cáo (phiên đang kiểm); phiên trong lịch sử chỉ xem */
  onCheckerChange?: (name: string) => void;
}) {
  const ui = useUI();
  const [checker, setChecker] = useState(session.checker ?? '');
  const live = onCheckerChange ? { ...session, checker } : session;
  const report = useMemo(() => buildReport(live), [live]);
  const [compact, setCompact] = useState(true);
  const allGood = report.completeCount === report.invoices.length && report.unknown.length === 0;
  const pending = session.invoices.filter((invoice) => !invoice.hasDetail);
  const firstInvoice = session.invoices.find((invoice) => invoice.hasDetail);

  const copy = async () => {
    const ok = await copyText(reportText(report, { compactComplete: compact }));
    ui.toast(ok ? { text: 'Đã sao chép báo cáo, dán vào Zalo hoặc tin nhắn để gửi', icon: 'check', color: 'green' } : { text: 'Không sao chép được', icon: 'xmark', color: 'red' });
  };

  return (
    <>
      <SheetHead title="Báo cáo kiểm hàng" onCancel={close} />
      <div className="sheet-body kh-report">
        <div className="kh-report-sub">{report.title}</div>
        <div className={`kh-sum${allGood ? ' ok' : ' warn'}`}>
          <Icon name={allGood ? 'check' : 'warning'} size={24} stroke={2.4} />
          <div>
            <b>{allGood ? 'Đã kiểm đủ hàng' : 'Chưa đủ hàng'}</b>
            <p data-testid="bao-cao-tom-tat">
              {reportSummary(report)} Đã nhận {report.totals.received.toLocaleString('vi-VN')}/{report.totals.expected.toLocaleString('vi-VN')} sản phẩm.
            </p>
          </div>
        </div>

        <dl className="kh-infos">
          <InfoRow label="Kho chuyển" value={report.fromStores.join(', ') || (firstInvoice ? fromStoreText(firstInvoice) : '')} />
          <InfoRow label="Kho nhận" value={report.toStores.join(', ')} />
          <InfoRow label="Người chuyển" value={report.senders.join(', ')} />
          {onCheckerChange ? (
            <div className="kh-info">
              <dt>
                <label htmlFor="kh-bao-cao-nguoi-kiem">Người kiểm</label>
              </dt>
              <dd>
                <input
                  id="kh-bao-cao-nguoi-kiem"
                  className={`kh-input${checker.trim() ? '' : ' warn'}`}
                  value={checker}
                  onChange={(e) => {
                    setChecker(e.target.value);
                    onCheckerChange(e.target.value);
                  }}
                  placeholder="Nhập tên người kiểm"
                  autoComplete="off"
                  spellCheck={false}
                />
              </dd>
            </div>
          ) : (
            <InfoRow label="Người kiểm" value={report.checker} />
          )}
          <InfoRow label="Chứng từ vận chuyển" value={report.vouchers.join(', ')} />
          <InfoRow label="Bắt đầu kiểm" value={timeText(session.createdAt)} />
          <InfoRow label="Lập báo cáo" value={timeText(report.at)} />
        </dl>

        {pending.length > 0 && (
          <p className="kh-note warn">
            Còn {pending.length} hoá đơn chưa có file chi tiết nên chưa có trong báo cáo: {pending.map((invoice) => invoice.invoiceNo || invoice.transferId).join(', ')}.
          </p>
        )}

        <ul aria-label="Kết quả theo MYC" className="kh-mycs">
          {report.invoices.map((item) => (
            <InvoiceBlock key={item.invoice.transferId} item={item} />
          ))}
        </ul>

        {report.unknown.length > 0 && (
          <div className="kh-note bad">
            <b>Mã đã quét nhưng không có trong phiếu</b>
            <p className="kh-mono">{report.unknown.map((entry) => `${entry.type === 'imei' ? 'IMEI ' : ''}${entry.value}${entry.count > 1 ? ` (${entry.count} lần)` : ''}`).join(', ')}</p>
          </div>
        )}

        <div className="kh-report-actions">
          <label className="kh-switch-row">
            <span>Gộp MYC đủ hàng vào một dòng</span>
            <Switch checked={compact} onChange={setCompact} label="Gộp MYC đủ hàng vào một dòng" />
          </label>
          <button type="button" className={`btn${mode === 'finish' ? ' gray' : ''}`} onClick={copy}>
            <Icon name="copy" size={17} stroke={2.2} />
            Sao chép để gửi
          </button>
          <button type="button" className="btn gray" onClick={onExport}>
            <Icon name="download" size={17} stroke={2.2} />
            Xuất Excel
          </button>
          {mode === 'finish' && onFinish && (
            <button type="button" className="btn green" onClick={onFinish}>
              <Icon name="check" size={17} stroke={2.4} />
              Kết thúc và lưu
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** Các lần kiểm đã kết thúc: xem kết quả, xuất lại Excel, mở lại để kiểm tiếp, hoặc xoá. */
export function HistorySheet({
  history,
  close,
  onOpen,
  onExport,
  onReport,
  onDelete,
}: {
  history: KiemHangSession[];
  close: () => void;
  onOpen: (session: KiemHangSession) => void;
  onExport: (session: KiemHangSession) => void;
  onReport: (session: KiemHangSession) => void;
  onDelete: (session: KiemHangSession) => void;
}) {
  const ui = useUI();
  const [list, setList] = useState(history);
  return (
    <>
      <SheetHead title="Lịch sử kiểm hàng" onCancel={close} />
      <div className="sheet-body">
        {list.length === 0 ? (
          <Empty icon="clock" title="Chưa có lần kiểm nào" text="Bấm Kết thúc khi kiểm xong, phiên kiểm sẽ được lưu ở đây." />
        ) : (
          <ul className="kh-history">
            {list.map((session) => {
              const totals = totalsOf(session.lines, session.received);
              const unknown = unknownTotal(session);
              const ok = totals.missing === 0 && totals.extra === 0 && unknown === 0;
              return (
                <li key={session.id} className="kh-hist">
                  <b>{sessionTitle(session)}</b>
                  <span className="c2">
                    {timeText(session.finishedAt ?? session.updatedAt)} · {session.invoices.length} hoá đơn · {totals.received}/{totals.expected} sản phẩm
                    {session.checker ? ` · Người kiểm ${session.checker}` : ''}
                  </span>
                  <span className={ok ? 'kh-ok' : 'kh-warn'}>{ok ? 'Đủ hàng' : [totals.missing && `Thiếu ${totals.missing}`, totals.extra && `Thừa ${totals.extra}`, unknown && `${unknown} mã lạ`].filter(Boolean).join(', ')}</span>
                  <div className="kh-hist-actions">
                    <button type="button" className="btn sm gray" onClick={() => onReport(session)}>
                      Báo cáo
                    </button>
                    <button type="button" className="btn sm gray" onClick={() => onExport(session)}>
                      Xuất Excel
                    </button>
                    <button type="button" className="btn sm tinted" onClick={() => onOpen(session)}>
                      Mở lại
                    </button>
                    <button
                      type="button"
                      className="btn sm danger-tinted"
                      aria-label={`Xoá ${sessionTitle(session)}`}
                      onClick={async () => {
                        if (!(await ui.confirm(`Xoá “${sessionTitle(session)}”?`, 'Phiên kiểm này sẽ bị xoá khỏi máy. Nên xuất Excel trước khi xoá.', 'Xoá', true))) return;
                        onDelete(session);
                        setList((l) => l.filter((x) => x.id !== session.id));
                      }}
                    >
                      <Icon name="trash" size={15} stroke={2.2} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
