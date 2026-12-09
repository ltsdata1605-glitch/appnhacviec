// Nhập báo cáo khai thác (một đơn hàng): doanh thu gõ được phép tính, bấm −/+ số lượng, xem trước tin gửi Zalo.
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useSession, useStoreData } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Icon, type IconName } from '../../ui/Icon';
import { MentionInput } from '../../ui/Mention';
import { api } from '../../lib/backend';
import { saveErrorText, saveSalesReport } from '../../lib/actions';
import { extractMentions } from '../../lib/mentions';
import { catalogOf, cleanExpr, draftFromReport, emptyDraft, evalRevenue, fmtTr, fmtVnd, GROUP_META, pct, SLOW_KEYS, salesText, slowTotal, summarize, type SalesDraft, type SlowKey } from '../../lib/sales';
import { now, stamp, vnTime, dm } from '../../lib/time';
import { shareImage, shareText } from '../../lib/cashExport';
import { salesCard } from './salesCard';
import { useActor } from '../shared';
import { salesDocHtml } from '../../lib/printDocs';
import { openPrintDoc } from '../print/target';
import { useOptionalNav } from '../../ui/Nav';
import { FloatSlotCtx } from '../../ui/Page';
import type { SalesGroupKey, SalesReport } from '../../lib/types';

const MAX_QTY = 999;
const EXTRA_DEFAULT: SalesGroupKey[] = ['main', 'accessory', 'appliance', 'vas'];

function Stepper({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <span className={`stepper${value ? ' has' : ''}`}>
      <button type="button" onClick={() => onChange(Math.max(0, value - 1))} disabled={!value} aria-label={`Bớt ${label}`}>
        <Icon name="minus" size={15} stroke={2.4} />
      </button>
      <span className="stepper-n tnum" aria-label={`${label}: ${value}`}>
        {value}
      </span>
      <button type="button" onClick={() => onChange(Math.min(MAX_QTY, value + 1))} aria-label={`Thêm ${label}`}>
        <Icon name="plus" size={15} stroke={2.4} />
      </button>
    </span>
  );
}

/**
 * Ô nhập doanh thu theo triệu, gõ rút gọn: 9 = 9.000.000 đ, 0,56 = 560.000 đ.
 * Khi đang gõ hiện đúng chữ đã gõ; rời ô thì hiện đủ số đồng có dấu chấm.
 */
function RevInput({ value, onChange, label, inputRef, invalid }: { value: string; onChange: (v: string) => void; label: string; inputRef?: Ref<HTMLInputElement>; invalid?: boolean }) {
  const [focus, setFocus] = useState(false);
  const v = evalRevenue(value);
  const shown = !focus && value && v !== null ? fmtVnd(v) : value;
  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="done"
      placeholder="0"
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={shown}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      onChange={(e) => onChange(cleanExpr(e.target.value).slice(0, 60))}
    />
  );
}

/** Ô tiền một mục (ưu tiên, phụ kiện): đơn vị đồng */
function MoneyField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <span className="money-field">
      <RevInput value={value} onChange={onChange} label={`${label} (triệu đồng)`} invalid={evalRevenue(value) === null} />
      <span className="money-unit">đ</span>
    </span>
  );
}

export function SalesForm({ report, onSaved }: { report?: SalesReport | null; onSaved?: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const nav = useOptionalNav();
  // Thanh tổng nổi sát đáy màn hình, nằm trên nội dung (đặt vào chỗ thanh nổi của trang)
  const slot = useContext(FloatSlotCtx);
  const portal = (node: ReactNode) => (slot ? createPortal(node, slot) : node);
  const actor = useActor();
  const editing = !!report;
  const key = `nv-sales-draft-${s.storeCode}-${actor.uid}`;
  const catalog = useMemo(() => catalogOf(s.store?.salesCatalog), [s.store?.salesCatalog]);
  const [draft, setDraft] = useState<SalesDraft>(() => {
    if (report) return draftFromReport(report);
    try {
      const raw = localStorage.getItem(key);
      if (raw) return { ...emptyDraft(), ...JSON.parse(raw) };
    } catch {
      /* bỏ qua */
    }
    return emptyDraft();
  });
  const [id, setId] = useState(() => report?.id || api().newId());
  const [busy, setBusy] = useState(false);
  const [openGroups, setOpenGroups] = useState<Partial<Record<SalesGroupKey, boolean>>>({});
  const revRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) return;
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      /* bỏ qua */
    }
  }, [draft, key, editing]);

  const revenue = evalRevenue(draft.revenueExpr);
  const sum = useMemo(() => summarize(draft, catalog), [draft, catalog]);
  // Trả chậm = doanh thu trả góp + Ví, không được vượt tổng doanh thu
  const slowBad = SLOW_KEYS.some((k) => draft.flags[k] && evalRevenue(draft.slowText[k]) === null);
  const slowSum = slowTotal(sum.slow);
  const slowOver = slowSum > sum.revenue;
  const at = report?.createdAt || now();
  const text = useMemo(
    () =>
      salesText(sum, draft, catalog, {
        userCode: report ? report.userCode : s.profile?.userCode,
        userName: report?.userName || actor.name,
        storeCode: s.storeCode || '',
        at,
        timeText: `${vnTime(at)} · ${stamp(at).slice(0, 10)}`,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sum, draft, catalog, report, s.profile?.userCode, actor.name, s.storeCode],
  );
  const canSave = revenue !== null && !slowBad && !slowOver && (sum.revenue > 0 || sum.qty > 0) && !busy;

  const set = (patch: Partial<SalesDraft>) => setDraft((x) => ({ ...x, ...patch }));
  const setQty = (k: string, v: number) => setDraft((x) => ({ ...x, items: { ...x.items, [k]: v } }));
  const setMoney = (k: string, txt: string) => setDraft((x) => ({ ...x, amountText: { ...x.amountText, [k]: txt }, amounts: { ...x.amounts, [k]: evalRevenue(txt) ?? 0 } }));
  const setSlow = (k: SlowKey, txt: string) => setDraft((x) => ({ ...x, slowText: { ...x.slowText, [k]: txt } }));
  const extrasOf = (g: SalesGroupKey) => draft.extras.map((e, i) => ({ e, i })).filter((x) => x.e.group === g);
  const setExtra = (i: number, patch: Partial<SalesDraft['extras'][number]>) =>
    setDraft((x) => ({ ...x, extras: x.extras.map((e, j) => (j === i ? { ...e, ...patch } : e)) }));
  const addExtra = (g: SalesGroupKey) => setDraft((x) => ({ ...x, extras: [...x.extras, { group: g, name: '', qty: 0 }] }));
  const removeExtra = (i: number) => setDraft((x) => ({ ...x, extras: x.extras.filter((_, j) => j !== i) }));

  const reset = async () => {
    if (!sum.qty && !draft.revenueExpr && !draft.note) return;
    if (await ui.confirm('Làm mới báo cáo?', 'Các số đang nhập sẽ bị xoá.', 'Làm mới', true)) setDraft(emptyDraft());
  };

  /** In báo cáo đơn này ra máy in nhiệt ở quầy */
  const print = () => {
    const html = salesDocHtml(sum, draft, catalog, {
      storeName: s.store?.name || '',
      storeCode: s.storeCode || '',
      staffName: report?.userName || actor.name,
      staffCode: report ? report.userCode : s.profile?.userCode,
      at,
    });
    openPrintDoc(ui, nav, 'salesReport', 'Báo cáo khai thác', html);
  };

  const image = async () => {
    const blob = await salesCard(text, sum, draft, { name: report?.userName || actor.name, code: report ? report.userCode : s.profile?.userCode, store: s.store?.name || `Kho ${s.storeCode}`, at });
    await shareImage(blob, `khai-thac-${dm(at).replace('/', '-')}-${vnTime(at).replace(':', 'h')}.png`);
  };

  const submit = async () => {
    if (!canSave || !s.storeCode) return;
    // Chép tin ngay trong lúc chạm (iPhone chỉ cho chép khi đang thao tác), rồi mới lưu
    const copied = navigator.clipboard?.writeText(text).then(
      () => true,
      () => false,
    );
    setBusy(true);
    try {
      await saveSalesReport(
        {
          storeCode: s.storeCode,
          by: { ...actor, userCode: s.profile?.userCode || null },
          revenue: sum.revenue,
          revenueExpr: draft.revenueExpr.trim(),
          flags: draft.flags,
          slow: sum.slow,
          items: sum.items,
          amounts: sum.amounts,
          extras: sum.extras,
          names: sum.names,
          groupOf: sum.groupOf,
          groupQty: sum.groupQty,
          qty: sum.qty,
          note: draft.note.trim(),
          text,
          mentions: extractMentions(draft.note, d.active),
        },
        id,
        report,
      );
      const ok = await copied;
      if (editing) {
        ui.toast({ text: ok ? 'Đã lưu và chép báo cáo' : 'Đã lưu báo cáo', icon: 'check', color: 'green' });
        onSaved?.();
        return;
      }
      const savedText = text;
      const savedSum = sum;
      const savedDraft = draft;
      setDraft(emptyDraft());
      setId(api().newId());
      ui.sheet(
        (close) => (
          <SavedSheet
            close={close}
            copied={!!ok}
            revenue={savedSum.revenue}
            qty={savedSum.qty}
            onShare={() => shareText(savedText)}
            onImage={async () => {
              const blob = await salesCard(savedText, savedSum, savedDraft, { name: actor.name, code: s.profile?.userCode, store: s.store?.name || `Kho ${s.storeCode}`, at });
              await shareImage(blob, `khai-thac-${dm(at).replace('/', '-')}-${vnTime(at).replace(':', 'h')}.png`);
            }}
          />
        ),
        { auto: true },
      );
      onSaved?.();
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: `${saveErrorText(e)} Số liệu vẫn được giữ trên máy.` });
    } finally {
      setBusy(false);
    }
  };


  return (
    <div className="sales">
      {editing && (
        <div className="sales-who">
          <span className="pill orange sm">Đang sửa · {vnTime(report!.createdAt)}</span>
        </div>
      )}

      <section className="sales-card">
        <div className="sales-card-head">
          <span className="cell-icon bg-blue sales-gi">
            <Icon name="banknote" size={18} stroke={2} />
          </span>
          <span className="sales-card-title">Doanh thu đơn hàng</span>
        </div>
        <div className="sales-rev">
          <RevInput inputRef={revRef} value={draft.revenueExpr} onChange={(v) => set({ revenueExpr: v })} label="Tổng doanh thu thực (triệu đồng)" invalid={revenue === null} />
          <span className="money-unit">đ</span>
          <button
            type="button"
            className="sales-plus"
            aria-label="Thêm dấu cộng"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              set({ revenueExpr: draft.revenueExpr && !/[+-]$/.test(draft.revenueExpr) ? `${draft.revenueExpr}+` : draft.revenueExpr });
              revRef.current?.focus();
            }}
          >
            +
          </button>
        </div>
        <div className={`sales-rev-hint${revenue === null ? ' bad' : ''}`}>
          {revenue === null ? 'Phép tính chưa đúng, ví dụ 5+3+4' : draft.revenueExpr ? `= ${fmtVnd(revenue)} đ` : 'Gõ theo triệu: 9 = 9.000.000 đ · 0,56 = 560.000 đ'}
        </div>
        <div className="sales-flags">
          {(
            [
              ['traGop', 'Trả góp', 'banknote'],
              ['moVi', 'Mở Ví', 'key'],
              ['chienGia', 'Chiến giá', 'bolt'],
            ] as [keyof SalesDraft['flags'], string, IconName][]
          ).map(([k, label, icon]) => (
            <button key={k} type="button" className={`sales-flag${draft.flags[k] ? ' on' : ''}`} aria-pressed={draft.flags[k]} onClick={() => set({ flags: { ...draft.flags, [k]: !draft.flags[k] } })}>
              <span className="sales-check">{draft.flags[k] && <Icon name="check" size={13} stroke={3} />}</span>
              <Icon name={icon} size={16} />
              {label}
            </button>
          ))}
        </div>
        {(draft.flags.traGop || draft.flags.moVi) && (
          <div className="sales-slow">
            {SLOW_KEYS.filter((k) => draft.flags[k]).map((k) => (
              <label className="sales-slow-row" key={k}>
                <span>{k === 'traGop' ? 'Doanh thu trả góp' : 'Doanh thu Ví'}</span>
                <span className="money-field">
                  <RevInput value={draft.slowText[k]} onChange={(v) => setSlow(k, v)} label={`${k === 'traGop' ? 'Doanh thu trả góp' : 'Doanh thu Ví'} (triệu đồng)`} invalid={evalRevenue(draft.slowText[k]) === null} />
                  <span className="money-unit">đ</span>
                </span>
              </label>
            ))}
            {slowBad ? (
              <div className="sales-rev-hint bad">Số tiền trả góp / Ví chưa đúng, ví dụ 3 hoặc 0,56</div>
            ) : slowOver ? (
              <div className="sales-rev-hint bad">Trả góp + Ví ({fmtTr(slowSum)} Tr) lớn hơn tổng doanh thu</div>
            ) : (
              <div className="sales-rev-hint">Trả chậm: {pct(slowSum, sum.revenue)}% doanh thu</div>
            )}
          </div>
        )}
      </section>

      {catalog.map((g) => {
        const meta = GROUP_META[g.key];
        const items = g.items.filter((x) => !x.hidden || draft.items[x.key] || draft.amounts[x.key]);
        const extras = extrasOf(g.key);
        const showBlankExtra = EXTRA_DEFAULT.includes(g.key) && extras.length === 0;
        const n = sum.groupQty[g.key] || 0;
        // Mặc định: chỉ mở Sản phẩm chính; nhóm khác mở khi đã có số liệu. Người dùng chạm tiêu đề để đổi.
        const isOpen = openGroups[g.key] ?? (g.key === 'main' || n > 0);
        return (
          <section className="sales-card" key={g.key} aria-label={g.name}>
            <div className={`sales-card-head${isOpen ? '' : ' closed'}`}>
              <button type="button" className="sales-card-toggle" aria-expanded={isOpen} onClick={() => setOpenGroups((x) => ({ ...x, [g.key]: !isOpen }))}>
                <span className={`cell-icon bg-${meta.color} sales-gi`}>
                  <Icon name={meta.icon as IconName} size={18} stroke={2} />
                </span>
                <span className="sales-card-title">{g.name}</span>
                {n > 0 && <span className="pill blue sm tnum">{n}</span>}
                <Icon name="chevronDown" size={16} stroke={2.4} className="sales-chev" />
              </button>
              <button
                type="button"
                className="sales-add"
                onClick={() => {
                  setOpenGroups((x) => ({ ...x, [g.key]: true }));
                  addExtra(g.key);
                }}
              >
                <Icon name="plus" size={15} stroke={2.4} />
                Thêm mục
              </button>
            </div>
            {isOpen && (
            <>
            <div className="sales-grid">
              {items.map((x) => (
                <div className={`sales-item${x.money ? ' money' : ''}${(x.money ? draft.amounts[x.key] : draft.items[x.key]) ? ' has' : ''}`} key={x.key}>
                  <span className="sales-name">{x.name}</span>
                  {x.money ? (
                    <MoneyField value={draft.amountText[x.key] || ''} onChange={(v) => setMoney(x.key, v)} label={x.name} />
                  ) : (
                    <Stepper value={draft.items[x.key] || 0} onChange={(v) => setQty(x.key, v)} label={x.name} />
                  )}
                </div>
              ))}
            </div>
            {/* khoá theo vị trí trong nhóm: dòng trống biến thành dòng thật vẫn giữ con trỏ đang gõ */}
            {[...extras, ...(showBlankExtra ? [{ e: null, i: -1 }] : [])].map(({ e, i }, pos) => (
              <div className="sales-extra" key={`${g.key}-${pos}`}>
                <input
                  type="text"
                  value={e?.name || ''}
                  placeholder={`${meta.short} khác…`}
                  aria-label={`Tên ${meta.short.toLowerCase()} khác`}
                  onChange={(ev) => {
                    if (i < 0) setDraft((x) => ({ ...x, extras: [...x.extras, { group: g.key, name: ev.target.value, qty: 1 }] }));
                    else setExtra(i, { name: ev.target.value });
                  }}
                />
                <Stepper
                  value={e?.qty || 0}
                  label={e?.name || `${meta.short} khác`}
                  onChange={(v) => {
                    if (i < 0) setDraft((x) => ({ ...x, extras: [...x.extras, { group: g.key, name: '', qty: v }] }));
                    else if (v === 0 && !e?.name) removeExtra(i);
                    else setExtra(i, { qty: v });
                  }}
                />
              </div>
            ))}
            </>
            )}
          </section>
        );
      })}

      <section className="sales-card">
        <div className="sales-card-head">
          <span className="cell-icon bg-gray sales-gi">
            <Icon name="pencil" size={17} stroke={2} />
          </span>
          <span className="sales-card-title">Ghi chú</span>
        </div>
        <MentionInput multiline rows={2} className="textarea sales-note" value={draft.note} onChange={(v) => set({ note: v })} placeholder="Ghi chú thêm cho đơn hàng… gõ @ để gắn tên" />
      </section>

      <section className="sales-card">
        <div className="sales-card-head">
          <span className="cell-icon bg-teal sales-gi">
            <Icon name="doc" size={17} stroke={2} />
          </span>
          <span className="sales-card-title">Xem trước báo cáo</span>
          <span className="t-foot c2 tnum" style={{ marginLeft: 'auto' }}>
            {text.length} ký tự
          </span>
        </div>
        <pre className="sales-preview">{text}</pre>
      </section>

      {/* Chừa chỗ để ô cuối không bị thanh tổng che */}
      <div className="sales-bar-space" aria-hidden="true" />
      {portal(
      <div className="sales-bar">
        <div className="sales-bar-sum">
          <span className="tnum">{fmtTr(sum.revenue)} Tr</span>
          <span className="t-foot c2 tnum">{sum.qty} món</span>
        </div>
        <button type="button" className="glass-btn icon" onClick={reset} aria-label="Làm mới">
          <Icon name="retake" size={19} />
        </button>
        <button type="button" className="glass-btn icon" onClick={image} aria-label="Xuất ảnh báo cáo" disabled={!canSave}>
          <Icon name="photo" size={19} />
        </button>
        <button type="button" className="glass-btn icon" onClick={print} aria-label="In báo cáo" disabled={!canSave}>
          <Icon name="printer" size={19} />
        </button>
        <button type="button" className="btn md sales-send" onClick={submit} disabled={!canSave}>
          {busy ? (
            <span className="spinner" style={{ borderTopColor: '#fff' }} />
          ) : (
            <>
              <Icon name="copy" size={18} stroke={2.2} />
              {editing ? 'Lưu' : 'Báo cáo'}
            </>
          )}
        </button>
      </div>,
      )}
    </div>
  );
}

function SavedSheet({ close, copied, revenue, qty, onShare, onImage }: { close: () => void; copied: boolean; revenue: number; qty: number; onShare: () => void; onImage: () => void }) {
  return (
    <>
      <SheetHead title="Đã lưu báo cáo" onCancel={close} />
      <div className="sheet-body" style={{ padding: '4px 20px calc(var(--safe-bottom) + 20px)' }}>
        <div className="center" style={{ padding: '6px 0 18px' }}>
          <div className="saved-check">
            <Icon name="check" size={34} stroke={3} />
          </div>
          <div className="t-title2 tnum" style={{ marginTop: 12 }}>
            {fmtTr(revenue)} Tr · {qty} món
          </div>
          <div className="t-sub c2" style={{ marginTop: 4 }}>
            {copied ? 'Đã chép nội dung, mở Zalo và dán để gửi nhóm.' : 'Chạm "Gửi Zalo" để chia sẻ nội dung báo cáo.'}
          </div>
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          <button className="btn block" onClick={onShare}>
            <Icon name="share" size={19} />
            Gửi Zalo
          </button>
          <button className="btn block gray" onClick={onImage}>
            <Icon name="photo" size={19} />
            Xuất ảnh báo cáo
          </button>
          <button className="btn block plain" onClick={close}>
            Báo cáo đơn tiếp theo
          </button>
        </div>
      </div>
    </>
  );
}
