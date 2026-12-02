// Kiểm quỹ: mệnh giá xếp dọc, vừa một màn hình. Nhập bằng bàn phím số riêng của app (không bật bàn phím iPhone)
// nên không bị mất bàn phím, không giật màn hình khi chuyển ô; laptop gõ phím số như bình thường.
// Khu tổng tiền có Tiền cá nhân (trừ ra), Cho mượn (cộng vào), Đang giữ (đối chiếu) để ra Thừa / Thiếu.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Icon } from '../../ui/Icon';
import { MentionInput } from '../../ui/Mention';
import { DENOMS, DENOM_STYLE, cashBalance, diffColor, diffText, fmt, toWords } from '../../lib/money';
import { cashImage, cashText, shareImage, shareText } from '../../lib/cashExport';
import { saveCashCount, saveErrorText, updateCashCount } from '../../lib/actions';
import { api } from '../../lib/backend';
import { extractMentions } from '../../lib/mentions';
import { dm, now, vnMinutesOfDay, vnTime } from '../../lib/time';
import { shortName } from '../../lib/text';
import { useActor } from '../shared';
import { cashDocHtml } from '../../lib/printDocs';
import { openPrintDoc } from '../print/target';
import { CashHistoryScreen } from './CashHistory';
import type { CashCount } from '../../lib/types';

const MAX_COUNT = 9999;
const MAX_MONEY = 99_999_999_999;
const SHIFTS = ['Ca sáng', 'Ca chiều', 'Ca tối', 'Bàn giao ca', 'Nộp tiền'];

interface Draft {
  counts: number[];
  personal: number;
  lent: number;
  expected: number | null;
  note: string;
  shift: string | null; // null = tự theo giờ
}

/** Ô đang nhập: số thứ tự mệnh giá, hoặc một trong ba ô của khu tổng tiền */
type FieldKey = number | 'personal' | 'lent' | 'expected';
const ORDER: FieldKey[] = [...DENOMS.map((_, i) => i), 'personal', 'lent', 'expected'];
const ADJ: { k: 'personal' | 'lent' | 'expected'; label: string; sign?: string }[] = [
  { k: 'personal', label: 'Tiền cá nhân', sign: '−' },
  { k: 'lent', label: 'Cho mượn', sign: '+' },
  { k: 'expected', label: 'Đang giữ' },
];
const isMoney = (k: FieldKey) => typeof k !== 'number';
const fieldLabel = (k: FieldKey) => (typeof k === 'number' ? `Số tờ ${fmt(DENOMS[k])}` : ADJ.find((a) => a.k === k)!.label);

const empty = (): Draft => ({ counts: DENOMS.map(() => 0), personal: 0, lent: 0, expected: null, note: '', shift: null });

function fromRecord(c: CashCount): Draft {
  const head = c.name.split(' · ')[0] || '';
  const shift = head.replace(/\s+\d{1,2}\/\d{1,2}$/, '') || null;
  return { counts: DENOMS.map((x) => c.counts[String(x)] || 0), personal: c.personal || 0, lent: c.lent || 0, expected: c.expected ?? null, note: c.note || '', shift };
}

function autoShift(): string {
  const m = vnMinutesOfDay();
  return m < 12 * 60 ? 'Ca sáng' : m < 17 * 60 + 30 ? 'Ca chiều' : 'Ca tối';
}

/** Khi bàn phím iPhone mở (chỉ còn ô ghi chú dùng): thu app vào phần màn hình còn nhìn thấy */
function useKeyboardFit() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let raf = 0;
    const apply = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const full = Math.max(root.clientHeight, window.innerHeight);
        const isOpen = full - vv.height > 120;
        root.classList.toggle('kb-fit', isOpen);
        if (isOpen) {
          root.style.setProperty('--vv-top', `${Math.max(0, vv.offsetTop)}px`);
          root.style.setProperty('--vv-h', `${vv.height}px`);
        } else {
          root.style.removeProperty('--vv-top');
          root.style.removeProperty('--vv-h');
          if (window.scrollY) window.scrollTo(0, 0);
        }
        setOpen(isOpen);
      });
    };
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
    apply();
    return () => {
      cancelAnimationFrame(raf);
      vv.removeEventListener('resize', apply);
      vv.removeEventListener('scroll', apply);
      root.classList.remove('kb-fit');
      root.style.removeProperty('--vv-top');
      root.style.removeProperty('--vv-h');
    };
  }, []);
  return open;
}

/** Bàn phím số của app: phím lớn, bấm nhanh liên tục, có Trước / Tiếp để đi qua các ô */
function CashPad({ money, last, onKey }: { money: boolean; last: boolean; onKey: (k: string) => void }) {
  const key = (k: string, children: ReactNode, cls = '', label?: string) => (
    <button type="button" className={`pad-k${cls ? ` ${cls}` : ''}`} data-k={k} aria-label={label || k} onClick={() => onKey(k)}>
      {children}
    </button>
  );
  return (
    <div className="cash-pad" role="group" aria-label="Bàn phím số">
      {key('1', '1')}
      {key('2', '2')}
      {key('3', '3')}
      {key('back', '⌫', 'fn', 'Xoá lùi')}
      {key('4', '4')}
      {key('5', '5')}
      {key('6', '6')}
      {key('prev', <Icon name="chevronUp" size={20} stroke={2.4} />, 'fn', 'Ô trước')}
      {key('7', '7')}
      {key('8', '8')}
      {key('9', '9')}
      {key(
        'next',
        <>
          {last ? 'Xong' : 'Tiếp'}
          {!last && <Icon name="chevronDown" size={17} stroke={2.6} />}
        </>,
        'go',
        last ? 'Xong' : 'Ô tiếp',
      )}
      {key('clear', 'C', 'fn', 'Xoá hết')}
      {key('0', '0')}
      {money ? key('000', '000', 'sm') : key('00', '00', 'sm')}
      {key('done', 'Đóng', 'fn', 'Đóng bàn phím')}
    </div>
  );
}

export function CashCountScreen({ edit }: { edit?: CashCount } = {}) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const nav = useNav();
  const actor = useActor();
  const kb = useKeyboardFit();
  const listRef = useRef<HTMLDivElement>(null);
  const key = `nv-cash-draft-${s.storeCode}-${actor.uid}`;
  const [draft, setDraft] = useState<Draft>(() => {
    if (edit) return fromRecord(edit);
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const v = JSON.parse(raw);
        return { ...empty(), counts: v.counts || empty().counts, personal: v.personal || 0, lent: v.lent || 0, expected: v.expected ?? null, note: v.note || '', shift: v.shift || null };
      }
    } catch {
      /* bỏ qua */
    }
    return empty();
  });
  const [busy, setBusy] = useState(false);
  const lastTry = useRef<{ sig: string; id: string } | null>(null);
  const [active, setActive] = useState<FieldKey | null>(null);
  // Vừa chọn ô: số gõ đầu tiên thay hẳn số cũ (như chọn hết), sau đó gõ tiếp vào cuối
  const fresh = useRef(true);

  // Lưu nháp để mở lại không mất số đang kiểm (sửa phiếu cũ thì không lưu nháp)
  useEffect(() => {
    if (edit) return;
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      /* bỏ qua */
    }
  }, [draft, key, edit]);

  const legacyOther = edit?.other || 0;
  const total = useMemo(() => DENOMS.reduce((sum, x, i) => sum + x * draft.counts[i], 0) + legacyOther, [draft.counts, legacyOther]);
  const sheets = draft.counts.reduce((a, b) => a + b, 0);
  const bal = cashBalance({ total, personal: draft.personal, lent: draft.lent, expected: draft.expected });
  const shift = draft.shift || autoShift();

  const valueOf = (k: FieldKey): number | null => (typeof k === 'number' ? draft.counts[k] || null : k === 'expected' ? draft.expected : draft[k] || null);
  const setValue = (k: FieldKey, v: number | null) =>
    setDraft((x) => {
      if (typeof k === 'number') return { ...x, counts: x.counts.map((c, i) => (i === k ? v || 0 : c)) };
      if (k === 'expected') return { ...x, expected: v };
      return { ...x, [k]: v || 0 };
    });

  const activate = (k: FieldKey | null) => {
    fresh.current = true;
    setActive(k);
  };
  const move = (dir: 1 | -1) => {
    if (active === null) return;
    const i = ORDER.indexOf(active) + dir;
    if (i >= ORDER.length) return activate(null);
    if (i >= 0) activate(ORDER[i]);
  };

  const press = (k: string) => {
    if (active === null) return;
    const money = isMoney(active);
    const cur = valueOf(active);
    if (/^\d+$/.test(k)) {
      const base = fresh.current ? '' : cur ? String(cur) : '';
      const digits = (base + k).replace(/^0+/, '').slice(0, money ? 11 : 4);
      setValue(active, digits ? Math.min(money ? MAX_MONEY : MAX_COUNT, Number(digits)) : null);
      fresh.current = false;
    } else if (k === 'back') {
      const rest = cur ? String(cur).slice(0, -1) : '';
      setValue(active, rest ? Number(rest) : null);
      fresh.current = false;
    } else if (k === 'clear') {
      setValue(active, null);
      fresh.current = false;
    } else if (k === 'next') move(1);
    else if (k === 'prev') move(-1);
    else if (k === 'done') activate(null);
  };

  // Ô đang nhập luôn hiện trong danh sách
  useEffect(() => {
    if (typeof active !== 'number') return;
    listRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // Laptop / bàn phím rời: gõ số, Enter hoặc Tab sang ô tiếp, Esc đóng
  const pressRef = useRef(press);
  pressRef.current = press;
  useEffect(() => {
    if (active === null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const map: Record<string, string> = { Backspace: 'back', Delete: 'clear', Enter: 'next', ArrowDown: 'next', ArrowUp: 'prev', Escape: 'done' };
      const k = /^\d$/.test(e.key) ? e.key : e.key === 'Tab' ? (e.shiftKey ? 'prev' : 'next') : map[e.key];
      if (!k) return;
      e.preventDefault();
      pressRef.current(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  const reset = async () => {
    if (total === 0 && draft.expected === null && !draft.note && !draft.personal && !draft.lent) return;
    if (await ui.confirm('Làm lần kiểm mới?', 'Các số đang nhập sẽ bị xoá.', 'Làm mới', true)) {
      setDraft(empty());
      activate(null);
      listRef.current?.scrollTo(0, 0);
    }
  };

  const pickShift = async () => {
    const v = await ui.actions(
      SHIFTS.map((x) => ({ label: x, value: x, icon: x === shift ? 'check' : undefined })),
      'Tên lần kiểm',
    );
    if (v) setDraft((x) => ({ ...x, shift: v }));
  };

  const record = () => ({
    storeCode: edit?.storeCode || s.storeCode!,
    name: `${shift} ${dm(edit?.createdAt ?? now())} · ${shortName(edit?.createdByName || s.profile?.fullName || actor.name)}`.trim(),
    counts: Object.fromEntries(DENOMS.map((x, i) => [String(x), draft.counts[i]]).filter(([, n]) => n)) as Record<string, number>,
    other: legacyOther,
    personal: draft.personal,
    lent: draft.lent,
    total,
    sheets,
    expected: draft.expected,
    diff: bal.diff,
    note: draft.note.trim(),
    createdByName: edit?.createdByName || actor.name,
    createdAt: edit?.createdAt,
  });

  const share = async () => {
    const r = await shareText(cashText(record()));
    if (r === 'copied') ui.toast({ text: 'Đã sao chép, dán vào Zalo để gửi', icon: 'check', color: 'green' });
  };

  const image = async () => {
    const blob = await cashImage({ ...record(), storeName: s.store?.name });
    await shareImage(blob, `kiem-quy-${Date.now()}.png`);
  };

  /** In phiếu kiểm quỹ ra máy in nhiệt ở quầy */
  const print = () => {
    const staffCode = edit ? d.byUid(edit.createdBy)?.userCode : s.profile?.userCode;
    const html = cashDocHtml(record(), { storeName: s.store?.name || '', storeCode: s.storeCode || '', staffName: record().createdByName, staffCode, at: edit?.createdAt ?? now() });
    openPrintDoc(ui, nav, 'cashCount', 'Phiếu kiểm quỹ', html);
  };

  const save = async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    activate(null);
    setBusy(true);
    try {
      const { createdAt: _c, createdByName, ...r } = record();
      const mentions = extractMentions(r.note, d.active);
      if (edit) {
        await updateCashCount(edit, { ...r, mentions }, actor);
        ui.toast({ text: `Đã lưu thay đổi lúc ${vnTime(now())}`, icon: 'check', color: 'green' });
        nav.pop();
        return;
      }
      // Bấm lưu lại đúng số liệu vừa gửi (mạng chậm): dùng lại mã phiếu cũ để không tạo phiếu trùng
      const sig = JSON.stringify(r);
      if (lastTry.current?.sig !== sig) lastTry.current = { sig, id: api().newId() };
      await saveCashCount({ ...r, createdByName, mentions, createdBy: actor.uid }, lastTry.current.id);
      lastTry.current = null;
      setDraft(empty());
      listRef.current?.scrollTo(0, 0);
      ui.toast({ text: `Đã lưu kiểm quỹ lúc ${vnTime(now())}`, icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: `${saveErrorText(e)} Số liệu vẫn được giữ trên máy.` });
    } finally {
      setBusy(false);
    }
  };

  const show = (k: FieldKey, money: boolean, sign = '') => {
    const v = valueOf(k);
    return (
      <>
        {v ? `${sign}${money ? fmt(v) : v}` : <span className="ph">{money && k === 'expected' ? 'Nhập' : '0'}</span>}
        {active === k && <i className="cash-caret" aria-hidden />}
      </>
    );
  };

  return (
    <Page
      title={edit ? 'Sửa kiểm quỹ' : 'Kiểm quỹ'}
      large={false}
      fixed
      right={
        edit ? undefined : (
          <>
            <button className="glass-btn icon" aria-label="Làm lần kiểm mới" onClick={reset}>
              <Icon name="retake" size={20} />
            </button>
            <button className="glass-btn" aria-label="Lịch sử" onClick={() => nav.push(<CashHistoryScreen />)}>
              <Icon name="clock" size={18} />
              <span className="glass-label">Lịch sử</span>
            </button>
          </>
        )
      }
    >
      <div className={`cash${kb ? ' kb' : ''}${active !== null ? ' pad-on' : ''}`}>
        <div className="cash-sum">
          <div className="cash-sum-top">
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="cash-sum-head">
                <span className="t-foot c2 semibold">Tổng tiền thực tế</span>
                <button className="cash-shift" onClick={pickShift} aria-label="Đổi tên lần kiểm">
                  {shift}
                  <Icon name="chevronDown" size={13} stroke={2.6} />
                </button>
              </div>
              <div className="cash-total tnum">
                {fmt(total)}
                <span> đ</span>
              </div>
              <div className="t-cap c2 cash-words">{toWords(total)}</div>
            </div>
            <div className="cash-sum-side">
              <span className="pill gray tnum">{sheets} tờ</span>
            </div>
          </div>
          <div className="cash-adj">
            {ADJ.map((a) => (
              <button key={a.k} type="button" className={`cash-tile${active === a.k ? ' on' : ''}`} aria-label={a.label} data-field={a.k} onClick={() => activate(active === a.k ? null : a.k)}>
                <span className="cash-tile-l">{a.label}</span>
                <span className="cash-tile-v tnum">{show(a.k, true, a.sign)}</span>
              </button>
            ))}
          </div>
          {(bal.adjusted || bal.diff !== null) && (
            <div className="cash-result">
              <span className="grow t-foot c2" style={{ minWidth: 0 }}>
                Tiền quỹ <b className="tnum c1">{fmt(bal.fund)}</b>
              </span>
              {bal.diff !== null && <span className={`pill tnum ${diffColor(bal.diff)}`}>{bal.diff === 0 ? 'Khớp' : diffText(bal.diff)}</span>}
            </div>
          )}
        </div>

        <div className="cash-list" ref={listRef}>
          {DENOMS.map((x, i) => (
            <div className={`cash-row${active === i ? ' on' : ''}`} key={x} data-row={i} onClick={() => activate(i)}>
              <span className="cash-den" style={{ background: DENOM_STYLE[x].bg, color: DENOM_STYLE[x].fg }}>
                {fmt(x)}
              </span>
              <span className="cash-x">×</span>
              <button type="button" className={`cash-in tnum${active === i ? ' on' : ''}`} aria-label={`Số tờ ${fmt(x)}`}>
                {show(i, false)}
              </button>
              <span className={`cash-amt tnum${draft.counts[i] ? '' : ' zero'}`}>{draft.counts[i] ? fmt(x * draft.counts[i]) : '0'}</span>
            </div>
          ))}
          {legacyOther > 0 && (
            <div className="cash-row">
              <span className="cash-lbl">Tiền khác</span>
              <span className="cash-amt tnum">{fmt(legacyOther)}</span>
            </div>
          )}
        </div>

        {active !== null ? (
          <>
            <div className="cash-pad-cap t-foot c2">
              <span className="semibold c1">{fieldLabel(active)}</span>
              {typeof active !== 'number' && active !== 'expected' && <span>{active === 'personal' ? ' · tiền của bạn đang để chung, được trừ ra' : ' · tiền quỹ đã cho mượn, được cộng vào'}</span>}
              {active === 'expected' && <span> · số tiền quỹ bạn đang phải giữ</span>}
            </div>
            <CashPad money={isMoney(active)} last={ORDER.indexOf(active) === ORDER.length - 1} onKey={press} />
          </>
        ) : (
          <>
            <div className="cash-note" onFocusCapture={() => activate(null)}>
              <Icon name="pencil" size={17} />
              <MentionInput
                value={draft.note}
                onChange={(v) => setDraft((x) => ({ ...x, note: v }))}
                placeholder="Ghi chú · gõ @ để gắn tên người mượn"
                ariaLabel="Ghi chú kiểm quỹ"
                className="cash-note-in"
                enterKeyHint="done"
                onEnter={() => (document.activeElement as HTMLElement | null)?.blur()}
              />
            </div>

            <div className="cash-actions">
              <button className="btn gray md cash-act" onClick={share} aria-label="Gửi">
                <Icon name="share" size={19} />
                Gửi
              </button>
              <button className="btn gray md cash-act" onClick={image} aria-label="Xuất ảnh">
                <Icon name="photo" size={19} />
                Ảnh
              </button>
              <button className="btn gray md cash-act" onClick={print} aria-label="In phiếu" disabled={total === 0}>
                <Icon name="printer" size={19} />
                In
              </button>
              <button className="btn md grow" onClick={save} disabled={total === 0 || busy}>
                {busy ? (
                  <span className="spinner" style={{ borderTopColor: '#fff' }} />
                ) : (
                  <>
                    <Icon name="check" size={19} stroke={2.4} />
                    {edit ? 'Lưu thay đổi' : 'Lưu kiểm quỹ'}
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </Page>
  );
}
