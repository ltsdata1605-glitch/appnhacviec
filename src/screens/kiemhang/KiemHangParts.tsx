// Các phần giao diện của Kiểm hàng (bản điện thoại của Tools): thẻ kết quả quét, ô số liệu, báo mã lạ, danh sách hàng, mã lạ.
// Nội dung chữ, màu báo và quy tắc hiển thị giữ như bản Tools; bố cục đổi sang thẻ dọc cho màn hình iPhone.
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../../ui/Icon';
import { beep } from '../../lib/kiemhang/beep';
import type { KiemHangInvoice, KiemHangLine, LineState, ScanOutcome, UnknownEntry } from '../../lib/kiemhang/kiemHangData';
import { lineState, timeText } from '../../lib/kiemhang/kiemHangData';

/** Số ký tự cuối được tô to: người kiểm thường dò 6 số cuối trên tem hộp với màn hình. */
export const TAIL_LENGTH = 6;

export const splitTail = (value: string, tail = TAIL_LENGTH): [string, string] => (value.length > tail ? [value.slice(0, -tail), value.slice(-tail)] : ['', value]);

/** Mã sản phẩm hoặc IMEI: phần đầu bình thường, 6 ký tự cuối to và nổi màu. Hai phần liền nhau nên chép và tìm vẫn nguyên mã. */
export function CodeText({ value, className = '', tail = 'kh-tail' }: { value: string; className?: string; tail?: string }) {
  const [head, end] = splitTail(value);
  return (
    <span className={`kh-code ${className}`}>
      {head}
      <span className={tail}>{end}</span>
    </span>
  );
}

export interface Feedback {
  outcome: ScanOutcome;
  input: string;
  tick: number;
}

const IMEI_KINDS: ScanOutcome['kind'][] = ['imei-ok', 'imei-dup', 'imei-unknown'];

const TONE: Record<ScanOutcome['kind'], 'ok' | 'info' | 'warn' | 'bad'> = {
  ok: 'ok',
  'imei-ok': 'ok',
  'need-imei': 'info',
  over: 'warn',
  'imei-dup': 'warn',
  'imei-unknown': 'bad',
  unknown: 'bad',
};

const BADGE: Record<ScanOutcome['kind'], string> = {
  ok: 'Đã nhận',
  'imei-ok': 'IMEI khớp',
  'need-imei': 'Quét IMEI',
  over: 'Thừa',
  'imei-dup': 'IMEI đã quét rồi',
  'imei-unknown': 'IMEI lạ',
  unknown: 'Mã lạ',
};

/**
 * Thẻ kết quả lần quét vừa rồi: xanh là nhận, vàng là cần chú ý, đỏ là sai phải quét lại, xanh dương là chờ IMEI.
 * Mã (hoặc IMEI) to hơn tên, 6 ký tự cuối đỏ và to nhất để dò nhanh với tem trên hộp.
 */
export function ResultBanner({ feedback, invoiceCount, invoiceOf, compact }: { feedback: Feedback | null; invoiceCount: number; invoiceOf: (transferId: string) => string; compact?: boolean }) {
  if (!feedback) {
    return (
      <div className="kh-banner empty">
        <Icon name="camera" size={20} stroke={2} />
        <span>Quét mã sản phẩm hoặc IMEI bằng camera, súng quét Bluetooth, hoặc gõ mã rồi bấm Nhập.</span>
      </div>
    );
  }
  const { outcome, input } = feedback;
  const line = outcome.line;
  const count = outcome.codeExpected !== undefined ? `${outcome.codeReceived}/${outcome.codeExpected}` : '';
  const where = line ? invoiceOf(line.transferId) : '';
  const isImei = IMEI_KINDS.includes(outcome.kind);
  const tone = TONE[outcome.kind];
  const icon: IconName = tone === 'ok' ? 'check' : tone === 'info' ? 'camera' : tone === 'bad' ? 'xmark' : 'warning';
  // Dòng tên: sản phẩm của mã; mã lạ thì không có tên nên ghi lý do
  const title = outcome.kind === 'unknown' ? `Mã này không có trong ${invoiceCount} hoá đơn` : (line?.name ?? '');
  const detail = {
    ok: where,
    'imei-ok': [line?.code && `Mã ${line.code}`, where].filter(Boolean).join(' · '),
    'need-imei': 'Sản phẩm này có IMEI trong hoá đơn. Quét IMEI trên thân máy hoặc hộp để xác nhận. Bấm Bỏ chờ để thôi.',
    over: 'Đã đủ số lượng theo file, đang nhận dư. Kiểm tra lại hàng hoặc bấm Hoàn tác.',
    'imei-dup': [line?.code && `Mã ${line.code}`, where].filter(Boolean).join(' · '),
    'imei-unknown': `Không khớp IMEI nào của ${line?.name ?? 'sản phẩm này'}. Quét lại IMEI.`,
    unknown: 'Mã đã được ghi vào danh sách Mã lạ.',
  }[outcome.kind];
  // IMEI vừa quét, hoặc mã sản phẩm (mã lạ thì là mã vừa quét)
  const shown = isImei || outcome.kind === 'unknown' ? input : (line?.code ?? input);
  const state = outcome.codeReceived === outcome.codeExpected ? 'Đủ' : (outcome.codeReceived ?? 0) > (outcome.codeExpected ?? 0) ? 'Thừa' : 'đã nhận / file';
  return (
    <div key={feedback.tick} className={`kh-banner ${tone}${compact ? ' compact' : ''}`} role={tone === 'bad' ? 'alert' : 'status'} data-kind={outcome.kind} data-testid="kiem-hang-ket-qua">
      <div className="kh-banner-main">
        <div className="kh-banner-top">
          <span className="kh-badge">
            <Icon name={icon} size={12} stroke={3} />
            {BADGE[outcome.kind]}
          </span>
          {isImei && <span className="kh-imei-tag">IMEI</span>}
        </div>
        <CodeText value={shown} className="kh-banner-code" />
        {title && <div className="kh-banner-title">{title}</div>}
        {detail && <div className="kh-banner-detail">{detail}</div>}
      </div>
      {count && outcome.kind !== 'unknown' && (
        // Số đã nhận / theo file to gần bằng cả khung để nhìn từ xa vẫn thấy
        <div className="kh-banner-count" data-testid="kiem-hang-dem">
          <div className="n">{count}</div>
          <div className="s">{state}</div>
        </div>
      )}
    </div>
  );
}

export type KpiTone = 'neutral' | 'good' | 'missing' | 'extra' | 'unknown';

/** Ô số liệu, chạm vào thì lọc danh sách theo ô đó (như các nút lọc). Có số (khác 0) thì ô cần chú ý tô màu. */
export function Kpi({ label, value, tone, selected, onClick, testId }: { label: string; value: number; tone: KpiTone; selected: boolean; onClick: () => void; testId: string }) {
  return (
    <button type="button" className={`kh-kpi ${tone}${value > 0 ? ' has' : ''}${selected ? ' on' : ''}`} aria-pressed={selected} onClick={onClick} aria-label={`Lọc danh sách: ${label}`}>
      <span className="l">{label}</span>
      <span className="v" data-testid={testId}>
        {value.toLocaleString('vi-VN')}
      </span>
    </button>
  );
}

export interface UnknownAlertState {
  value: string;
  kind: 'unknown' | 'imei-unknown';
  /** Sản phẩm đang chờ IMEI, khi là IMEI lạ */
  forName?: string;
}

/**
 * Báo mã lạ chặn màn: người kiểm phải tự xác nhận mới quét tiếp, để không lỡ tay quét tiếp mà bỏ quên sản phẩm lạ.
 * Súng quét cũng gõ Enter sau mỗi mã, nên Enter đi liền sau các ký tự vừa gõ (tức là vừa bắn thêm một mã) không được tính: mã
 * đó bị bỏ, màn báo phải xác nhận trước rồi quét lại. (Giữ đúng như bản Tools.)
 */
export function UnknownAlert({
  alert,
  invoiceCount,
  hasTypedInput,
  onBlocked,
  onConfirm,
  onDiscard,
  blockedTick,
}: {
  alert: UnknownAlertState;
  invoiceCount: number;
  hasTypedInput: () => boolean;
  onBlocked: () => void;
  onConfirm: () => void;
  onDiscard: () => void;
  /** Số lần camera bắt được mã trong lúc chưa xác nhận */
  blockedTick: number;
}) {
  const [blocked, setBlocked] = useState(0);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const handlers = useRef({ hasTypedInput, onBlocked, onConfirm });
  handlers.current = { hasTypedInput, onBlocked, onConfirm };

  useEffect(() => {
    confirmRef.current?.focus();
    let typed = '';
    const onKeyDown = (event: KeyboardEvent) => {
      // Phím tắt hệ thống (chép, thoát app...) vẫn dùng được; chỉ chặn hoàn tác để không đổi số khi màn báo đang mở
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() !== 'z') return;
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key !== 'Enter') {
        if (event.key.length === 1) typed += event.key;
        return;
      }
      if (event.repeat) return;
      if (typed || handlers.current.hasTypedInput()) {
        typed = '';
        handlers.current.onBlocked();
        setBlocked((count) => count + 1);
        beep('error');
        return;
      }
      handlers.current.onConfirm();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const imei = alert.kind === 'imei-unknown';
  return (
    <div className="kh-alert-back">
      <div className="kh-alert" role="alertdialog" aria-modal="true" aria-labelledby="kh-ma-la-tieu-de" aria-describedby="kh-ma-la-mo-ta">
        <div className="kh-alert-head">
          <Icon name="warning" size={26} stroke={2.4} />
          <h2 id="kh-ma-la-tieu-de">{imei ? 'IMEI lạ' : 'Mã lạ'}: không có trong hoá đơn</h2>
        </div>
        <div className="kh-alert-body">
          <div className="kh-alert-code">
            {imei && <span className="kh-imei-tag">IMEI</span>}
            <CodeText value={alert.value} />
          </div>
          <p id="kh-ma-la-mo-ta">
            {imei ? (
              <>
                IMEI này không khớp chiếc nào của <b>{alert.forName ?? 'sản phẩm đang quét'}</b>.
              </>
            ) : (
              <>Mã này không có trong {invoiceCount} hoá đơn đang kiểm.</>
            )}{' '}
            Đã ghi vào danh sách <b>Mã lạ</b>. <b>Để riêng sản phẩm này ra</b> rồi bấm <b>Đã để riêng, quét tiếp</b>.
          </p>
          {blocked + blockedTick > 0 && (
            <p role="status" data-testid="ma-la-chan" className="kh-alert-blocked">
              Vừa có mã quét vào nhưng chưa được tính. Xác nhận mã lạ trước, rồi quét lại sản phẩm đó.
            </p>
          )}
        </div>
        <div className="kh-alert-actions">
          <button ref={confirmRef} type="button" className="btn kh-red" onClick={onConfirm}>
            Đã để riêng, quét tiếp
          </button>
          <button type="button" className="btn gray" onClick={onDiscard}>
            Quét nhầm, bỏ mã này
          </button>
        </div>
      </div>
    </div>
  );
}

const STATE_LABEL: Record<LineState, (diff: number) => string> = {
  pending: () => 'Chưa kiểm',
  partial: (diff) => `Thiếu ${-diff}`,
  ok: () => 'Đủ',
  over: (diff) => `Thừa ${diff}`,
};

/** Ô sửa tay số thực nhận: − số + */
function ReceivedStepper({ value, label, onChange }: { value: number; label: string; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft != null) onChange(Number(draft) || 0);
    setDraft(null);
  };
  return (
    <div className="kh-step" role="group" aria-label={label}>
      <button type="button" aria-label="Giảm 1" onClick={() => onChange(value - 1)} disabled={value <= 0}>
        <Icon name="minus" size={16} stroke={2.4} />
      </button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onFocus={(e) => {
          setDraft(String(value));
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <button type="button" aria-label="Tăng 1" onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={16} stroke={2.4} />
      </button>
    </div>
  );
}

/** Danh sách hàng: mỗi dòng một thẻ. Dòng vừa quét tô màu theo kết quả, có nhãn "Vừa quét" và được cuộn tới. */
export function LineList({
  lines,
  received,
  invoices,
  highlightKey,
  highlightTick,
  onSetReceived,
}: {
  lines: KiemHangLine[];
  received: Record<string, number>;
  invoices: Map<string, KiemHangInvoice>;
  highlightKey?: string;
  highlightTick: number;
  onSetReceived: (lineKey: string, value: number) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!highlightKey) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-line-key="${CSS.escape(highlightKey)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [highlightKey, highlightTick]);

  if (lines.length === 0) return <p className="kh-none">Không có sản phẩm nào khớp bộ lọc.</p>;

  return (
    <ul className="kh-lines" ref={listRef}>
      {lines.map((line, index) => {
        const got = received[line.key] ?? 0;
        const state = lineState(line.expected, got);
        const invoice = invoices.get(line.transferId);
        const hl = line.key === highlightKey;
        return (
          <li key={line.key} data-line-key={line.key} data-state={state} data-highlighted={hl ? 'true' : undefined} className={`kh-line ${state}${hl ? ' hl' : ''}`}>
            <div className="kh-line-head">
              <span className="kh-line-no">{index + 1}</span>
              <CodeText value={line.code} className="kh-line-code" />
              <span className={`kh-state ${state}`}>{STATE_LABEL[state](got - line.expected)}</span>
            </div>
            <div className="kh-line-name">
              {hl && <span className="kh-just">Vừa quét</span>}
              {line.name}
            </div>
            <div className="kh-line-meta">
              <span>{line.group}</span>
              <b title={line.transferId}>{invoice?.invoiceNo ? `HĐ ${invoice.invoiceNo}` : line.transferId}</b>
            </div>
            <div className="kh-line-foot">
              {line.imei ? (
                <span className="kh-imei">
                  <span className="kh-imei-tag">IMEI</span>
                  <CodeText value={line.imei} tail="kh-tail-v" />
                </span>
              ) : (
                <span />
              )}
              {line.imei ? (
                <span className="kh-got">
                  {got} / {line.expected}
                  {got > 0 && (
                    <button type="button" className="kh-x" aria-label={`Bỏ nhận IMEI ${line.imei}`} onClick={() => onSetReceived(line.key, 0)}>
                      <Icon name="xmark" size={13} stroke={2.6} />
                    </button>
                  )}
                </span>
              ) : (
                <span className="kh-got">
                  <ReceivedStepper value={got} label={`Thực nhận của ${line.code}`} onChange={(value) => onSetReceived(line.key, value)} />
                  <span className="c2">/ {line.expected}</span>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Danh sách mã lạ, hiện khi chạm ô Mã lạ: mã nào, quét mấy lần, lúc nào, để tìm lại sản phẩm lạ trong kiện. */
export function UnknownList({ entries, nameOf, onRemove }: { entries: UnknownEntry[]; nameOf: (code: string) => string; onRemove: (value: string, type: UnknownEntry['type']) => void }) {
  if (entries.length === 0) return <p className="kh-none">Chưa quét mã lạ nào.</p>;
  return (
    <ul className="kh-lines" aria-label="Mã lạ đã quét">
      {entries.map((entry, index) => (
        <li key={`${entry.type}:${entry.value}`} className="kh-line unknown">
          <div className="kh-line-head">
            <span className="kh-line-no">{index + 1}</span>
            <CodeText value={entry.value} className="kh-line-code" />
            <span className="kh-state over">{entry.count} lần</span>
          </div>
          <div className="kh-line-meta">
            <span>
              {entry.type === 'imei' ? (
                <>
                  IMEI lạ{entry.forCode ? <> khi quét {nameOf(entry.forCode) || entry.forCode}</> : null}
                </>
              ) : (
                'Mã không có trong hoá đơn'
              )}
            </span>
            <span className="c2">Lần cuối {timeText(entry.lastAt)}</span>
          </div>
          <button type="button" className="kh-x kh-x-abs" aria-label={`Xoá ${entry.value} khỏi mã lạ`} onClick={() => onRemove(entry.value, entry.type)}>
            <Icon name="xmark" size={13} stroke={2.6} />
          </button>
        </li>
      ))}
    </ul>
  );
}
