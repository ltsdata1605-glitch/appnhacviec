// Quét & tạo mã: trang danh sách các danh sách đã quét, và chi tiết một danh sách (quét camera, nhập tay, số lượng, xuất Excel).
// Danh sách lưu thành file trên tài khoản của từng người, máy Tools của kho xem được ở mục Danh sách (kèm tên người lưu).
import { StatsButton } from '../stats/StatsButton';
import { useState } from 'react';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Loading, Pill, Section, SearchBar, SwipeRow, Switch } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { dm, vnTime } from '../../lib/time';
import { saveFiles } from '../../lib/download';
import { shareText } from '../../lib/cashExport';
import {
  addScanCode,
  createScanList,
  deleteScanList,
  duplicateScanList,
  findScanCode,
  getScanList,
  listTotals,
  removeScanItem,
  renameScanList,
  ScanError,
  searchScanCodes,
  setScanItemQty,
  setScanQtyMode,
  SCAN_LIMITS,
  updateScanItem,
  useScanLists,
  type ScanItem,
  type ScanList,
} from '../../lib/scanStore';
import { scanListWorkbook, xlsxFile } from '../../lib/scanExport';
import { useSession } from '../../state/session';
import { ScannerSheet, prepareScanner, type ScanNote } from './Scanner';
import { CodeGenScreen } from './CodeGenScreen';

const errText = (e: unknown) => (e instanceof ScanError ? e.message : 'Có lỗi, thử lại sau');
const dateTime = (ms: number) => `${vnTime(ms)} ${dm(ms)}`;

// ---------- Ô số lượng: [−] [số] [+] ----------
export function QtyStepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft != null) {
      const n = parseInt(draft, 10);
      if (Number.isFinite(n)) onChange(n);
    }
    setDraft(null);
  };
  return (
    <div className="qty-stepper" role="group" aria-label={label}>
      <button className="qty-btn" aria-label="Giảm số lượng" disabled={value <= 1} onClick={() => onChange(value - 1)}>
        <Icon name="minus" size={18} stroke={2.2} />
      </button>
      <input
        className="qty-input"
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onFocus={() => setDraft(String(value))}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <button className="qty-btn" aria-label="Tăng số lượng" disabled={value >= SCAN_LIMITS.qty} onClick={() => onChange(value + 1)}>
        <Icon name="plus" size={18} stroke={2.2} />
      </button>
    </div>
  );
}

// ---------- Hộp nhập tên ----------
function NameSheet({ title, initial, close, onSave }: { title: string; initial: string; close: () => void; onSave: (name: string) => Promise<unknown> }) {
  const ui = useUI();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const done = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSave(name);
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SheetHead title={title} onCancel={close} onDone={done} doneLabel="Lưu" doneDisabled={!name.trim() || busy} />
      <div className="sheet-body">
        <input className="input" autoFocus maxLength={SCAN_LIMITS.nameLen} placeholder="Ví dụ: Kiểm kho tủ lạnh sáng 9/12" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && done()} aria-label="Tên danh sách" />
      </div>
    </>
  );
}

// ---------- Sửa một mã ----------
function ItemSheet({ listId, item, close }: { listId: string; item: ScanItem; close: () => void }) {
  const ui = useUI();
  const [code, setCode] = useState(item.code);
  const [qty, setQty] = useState(item.qty);
  const save = async () => {
    try {
      await updateScanItem(listId, item.id, code, qty);
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };
  const del = async () => {
    if (!(await ui.confirm('Xoá mã này?', code, 'Xoá', true))) return;
    try {
      await removeScanItem(listId, item.id);
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };
  return (
    <>
      <SheetHead title="Sửa mã" onCancel={close} onDone={save} doneLabel="Lưu" doneDisabled={!code.trim()} />
      <div className="sheet-body">
        <Group>
          <div className="scan-field">
            <label className="t-sub c2" htmlFor="scan-edit-code">Mã</label>
            <input id="scan-edit-code" className="input scan-code" value={code} maxLength={SCAN_LIMITS.codeLen} onChange={(e) => setCode(e.target.value)} />
          </div>
        </Group>
        <Group>
          <div className="scan-field">
            <span className="t-sub c2">Số lượng</span>
            <QtyStepper value={qty} onChange={setQty} label="Số lượng" />
          </div>
        </Group>
        <button className="btn sm gray" style={{ marginTop: 14, width: '100%' }} onClick={del}>
          <Icon name="trash" size={16} />
          Xoá mã này
        </button>
      </div>
    </>
  );
}

// ---------- Trang danh sách các danh sách ----------
export function ScanHomeScreen() {
  const s = useSession();
  const { lists, ready } = useScanLists(s.auth?.uid, s.storeCode);
  const nav = useNav();
  const ui = useUI();
  const [q, setQ] = useState('');
  const query = q.trim();

  // Hộp nhỏ ở giữa màn hình để nhập tên, không mở sheet toàn màn hình
  const create = async () => {
    const name = await ui.prompt('Danh sách mới', undefined, 'Tên danh sách', 'Tạo', `Danh sách ${new Date().toLocaleDateString('vi-VN')}`);
    if (name === null) return;
    try {
      const l = await createScanList(name);
      nav.push(<ScanListScreen id={l.id} />);
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const remove = async (l: ScanList) => {
    if (!(await ui.confirm(`Xoá “${l.name}”?`, `Xoá ${l.items.length} mã trong danh sách này. Nên xuất Excel trước khi xoá.`, 'Xoá', true))) return;
    try {
      await deleteScanList(l.id);
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  // Quét nhanh để tra cứu: mã đã có trong danh sách nào thì hiện ở đó, không thay đổi danh sách
  const quickScan = () => {
    prepareScanner();
    ui.sheet((close) => (
      <ScannerSheet
        close={close}
        onCode={(code): ScanNote => {
          const hits = findScanCode(code);
          if (!hits.length) return { text: 'Chưa có trong danh sách nào', tone: 'warn' };
          return { text: `Có trong: ${hits.map((h) => `${h.list.name} (SL ${h.item.qty})`).join(', ')}`, tone: 'ok' };
        }}
      />
    ));
  };

  const hits = query ? searchScanCodes(query) : [];
  const matchedLists = query ? lists.filter((l) => l.name.toLowerCase().includes(query.toLowerCase())) : lists;

  return (
    <Page
      title="Tạo - Quét QR"
      right={
        <>
          <StatsButton feature="usage" />
          <button className="glass-btn icon prominent" onClick={create} aria-label="Tạo danh sách">
            <Icon name="plus" size={22} stroke={2.3} />
          </button>
        </>
      }
    >
      <Section>
        <div className="scan-toolbar">
          <div className="grow">
            <SearchBar value={q} onChange={setQ} placeholder="Tìm mã hoặc tên danh sách" />
          </div>
          <button className="glass-btn icon prominent" onClick={quickScan} aria-label="Quét nhanh để tra cứu">
            <Icon name="camera" size={21} stroke={2.2} />
          </button>
        </div>
      </Section>
      <Section>
        <Group cards>
          <Cell icon="grid" iconColor="purple" title="Tạo mã QR / Barcode" sub="Từ một mã, nhiều mã hoặc từ danh sách đã quét" chevron onClick={() => nav.push(<CodeGenScreen />)} />
        </Group>
      </Section>
      {query && ready && (
        <Section title={`Mã khớp “${query}” (${hits.length}${hits.length >= 60 ? '+' : ''})`}>
          {!hits.length ? (
            <Empty icon="search" title="Không có mã khớp" text="Thử từ khoá khác, hoặc mã chưa được quét vào danh sách nào." />
          ) : (
            <Group cards>
              {hits.map((h) => (
                <Cell
                  key={`${h.list.id}-${h.item.id}`}
                  icon="box"
                  iconColor="teal"
                  title={h.item.code}
                  sub={`${h.list.name} · SL ${h.item.qty}`}
                  chevron
                  onClick={() => nav.push(<ScanListScreen id={h.list.id} />)}
                />
              ))}
            </Group>
          )}
        </Section>
      )}
      {!ready ? (
        <Loading />
      ) : query && !matchedLists.length ? null : (
        <Section
          title={`${query ? 'File khớp' : 'File đã lưu'}${lists.length ? ` (${query ? matchedLists.length : lists.length})` : ''}`}
          footer="File tự lưu mỗi khi quét hoặc tạo mã, và tự đồng bộ sang mục Danh sách trên app Tools của kho, kèm tên bạn."
        >
          {!lists.length ? (
            <Empty icon="box" title="Chưa có file nào" text="Bấm + để tạo danh sách rồi quét mã bằng camera hoặc nhập tay (số lượng được cộng dồn), hoặc bấm Tạo mã QR / Barcode ở trên." />
          ) : (
            <Group cards>
              {matchedLists.map((l) => {
                const t = listTotals(l);
                return (
                  <SwipeRow key={l.id} actions={[{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => remove(l) }]}>
                    <Cell
                      icon={l.source === 'gen' ? 'grid' : 'camera'}
                      iconColor={l.source === 'gen' ? 'purple' : 'blue'}
                      title={l.name}
                      sub={`${l.source === 'gen' ? 'Tạo mã' : 'Quét'} · ${t.codes} mã · tổng SL ${t.qty} · ${dateTime(l.updatedAt)}`}
                      chevron
                      onClick={() => nav.push(<ScanListScreen id={l.id} />)}
                    />
                  </SwipeRow>
                );
              })}
            </Group>
          )}
        </Section>
      )}
    </Page>
  );
}

// ---------- Chi tiết một danh sách ----------
export function ScanListScreen({ id }: { id: string }) {
  const s = useSession();
  const { lists, ready } = useScanLists(s.auth?.uid, s.storeCode);
  const nav = useNav();
  const ui = useUI();
  const [manual, setManual] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const list = lists.find((l) => l.id === id);

  if (!ready) {
    return (
      <Page title="Danh sách" large={false}>
        <Loading />
      </Page>
    );
  }
  if (!list) {
    return (
      <Page title="Danh sách" large={false}>
        <Empty icon="box" title="Không còn danh sách này" />
      </Page>
    );
  }

  const totals = listTotals(list);
  // Mã vừa quét / nhập: lần quét gần nhất
  const latestId = list.items.length ? list.items.reduce((a, b) => (b.at > a.at ? b : a)).id : null;
  const focus = focusId ? list.items.find((it) => it.id === focusId) : undefined;
  const showQtyPanel = list.qtyMode && !!focus;

  /** Chạy một thao tác ghi; lỗi thì báo cho người dùng */
  const run = (p: Promise<unknown>) => p.catch((e) => ui.toast({ text: errText(e), icon: 'xmark', color: 'red' }));

  /** Thêm một mã (quét hoặc nhập tay). Trả về ghi chú ngắn cho người dùng. */
  const addOne = async (raw: string): Promise<string> => {
    try {
      const { item, added } = await addScanCode(id, raw, 1);
      if (getScanList(id)?.qtyMode) setFocusId(item.id);
      return added ? `Đã thêm: ${item.code}` : `${item.code}: đã có, cộng thành ${item.qty}`;
    } catch (e) {
      return `Chưa thêm được: ${errText(e)}`;
    }
  };

  const addManual = async () => {
    const note = await addOne(manual);
    if (note.startsWith('Chưa thêm')) return void ui.toast({ text: note, icon: 'xmark', color: 'red' });
    setManual('');
    ui.toast({ text: note, icon: 'check', color: 'green' });
  };

  const exportExcel = async () => {
    if (!list.items.length) return void ui.toast({ text: 'Danh sách chưa có mã', icon: 'warning' });
    const { bytes, fileName } = scanListWorkbook(list);
    try {
      const r = await saveFiles([xlsxFile(bytes, fileName)]);
      if (r !== 'cancelled') ui.toast({ text: 'Đã xuất Excel', icon: 'check', color: 'green' });
    } catch {
      // Trình duyệt chặn chia sẻ vì đã quá lâu sau lần chạm: xác nhận lại để mở bảng chia sẻ
      if (!(await ui.confirm(`Đã tạo xong ${fileName}`, 'Bấm Lưu để chọn nơi lưu hoặc chia sẻ (Zalo, Line…).', 'Lưu'))) return;
      try {
        await saveFiles([xlsxFile(bytes, fileName)]);
      } catch {
        ui.alert({ title: 'Chưa xuất được', message: 'Thử lại trên máy tính, hoặc xuất lại sau.' });
      }
    }
  };

  // Chia sẻ danh sách mã dạng chữ qua bảng chia sẻ của điện thoại (Zalo, LINE…); máy không hỗ trợ thì chép vào bộ nhớ
  const share = async () => {
    if (!list.items.length) return void ui.toast({ text: 'Danh sách chưa có mã', icon: 'warning' });
    const items = [...list.items].sort((a, b) => a.at - b.at);
    const total = items.reduce((n, x) => n + x.qty, 0);
    const text = [`${list.name} — ${items.length} mã · tổng SL ${total}`, ...items.map((x) => (x.qty > 1 ? `${x.code} x${x.qty}` : x.code))].join('\n');
    const r = await shareText(text);
    if (r === 'copied') ui.toast({ text: 'Đã chép danh sách, dán vào Zalo/LINE để gửi', icon: 'check', color: 'green' });
  };

  const rename = () => ui.sheet((close) => <NameSheet title="Đổi tên danh sách" initial={list.name} close={close} onSave={(n) => renameScanList(id, n)} />);

  const duplicate = async () => {
    try {
      const copy = await duplicateScanList(id);
      ui.toast({ text: 'Đã nhân bản danh sách', icon: 'check', color: 'green' });
      nav.push(<ScanListScreen id={copy.id} />);
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const remove = async () => {
    if (!(await ui.confirm(`Xoá “${list.name}”?`, 'Mọi mã trong danh sách sẽ mất. Nên xuất Excel trước.', 'Xoá', true))) return;
    try {
      await deleteScanList(id);
      nav.pop();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };

  const menu = async () => {
    const v = await ui.actions(
      [
        { label: 'Đổi tên', icon: 'pencil', value: 'rename' },
        { label: 'Nhân bản danh sách', icon: 'copy', value: 'dup' },
        { label: 'Xoá danh sách', icon: 'trash', destructive: true, value: 'del' },
      ],
      list.name,
    );
    if (v === 'rename') rename();
    if (v === 'dup') void duplicate();
    if (v === 'del') void remove();
  };

  const setQty = (itemId: string, n: number) => void run(setScanItemQty(id, itemId, n));

  const removeItem = (it: ScanItem) => {
    if (focusId === it.id) setFocusId(null);
    void run(removeScanItem(id, it.id));
  };

  return (
    <Page
      title={list.name}
      large={false}
      right={
        <button className="glass-btn icon" onClick={menu} aria-label="Thao tác danh sách">
          <Icon name="ellipsis" size={22} />
        </button>
      }
    >
      <Section>
        <div className="scan-actions">
          <button className="btn sm tinted grow" onClick={() => {
              prepareScanner();
              ui.sheet((close) => (
                <ScannerSheet
                  close={close}
                  onCode={async (code): Promise<ScanNote> => {
                    const note = await addOne(code);
                    return { text: note, tone: note.startsWith('Chưa thêm') ? 'bad' : note.includes('đã có') ? 'warn' : 'ok' };
                  }}
                />
              ));
            }}>
            <Icon name="camera" size={16} />
            Quét
          </button>
          <button className="btn sm tinted grow" onClick={exportExcel}>
            <Icon name="download" size={16} />
            Excel
          </button>
          <button className="btn sm tinted grow" onClick={share}>
            <Icon name="share" size={16} />
            Chia sẻ
          </button>
        </div>

        <form
          className="scan-manual"
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) void addManual();
          }}
        >
          <input className="input scan-code grow" placeholder="Nhập mã bằng tay" value={manual} maxLength={SCAN_LIMITS.codeLen} onChange={(e) => setManual(e.target.value)} aria-label="Nhập mã bằng tay" autoCapitalize="characters" autoCorrect="off" spellCheck={false} />
          <button className="btn sm gray" type="submit" disabled={!manual.trim()}>
            Thêm
          </button>
        </form>

        <Group>
          <Cell
            icon="sliders"
            iconColor="orange"
            title="Nhập số lượng"
            sub={list.qtyMode ? 'Sau mỗi lần quét hiện ô số lượng để nhập hoặc bấm +/−' : 'Tắt: mỗi lần quét trùng chỉ cộng thêm 1'}
            trailing={<Switch checked={list.qtyMode} onChange={(on) => void run(setScanQtyMode(id, on))} />}
          />
        </Group>
      </Section>

      {showQtyPanel && focus && (
        <Section>
          <div className="scan-qty">
            <div className="row gap8">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="t-sub c2">Số lượng cho</div>
                <div className="t-headline scan-code ellipsis">{focus.code}</div>
              </div>
              <button className="btn sm gray" onClick={() => setFocusId(null)}>
                Xong
              </button>
            </div>
            <QtyStepper value={focus.qty} onChange={(n) => setQty(focus.id, n)} label={`Số lượng ${focus.code}`} />
          </div>
        </Section>
      )}

      <Section title={`${list.source === 'gen' ? 'Mã đã tạo' : 'Mã đã quét'} (${totals.codes} mã · tổng SL ${totals.qty})`} footer="Vuốt trái để xoá. Bấm vào một mã để sửa. Mã mới nhất ở trên.">
        {!list.items.length ? (
          <Empty icon="camera" title="Chưa có mã nào" text="Bấm “Quét bằng camera” hoặc nhập mã bằng tay." />
        ) : (
          <Group cards>
            {list.items.map((it) => (
              <SwipeRow key={it.id} actions={[{ label: 'Xoá', icon: 'trash', color: 'red', onClick: () => removeItem(it) }]}>
                {/* Mã vừa quét / nhập (luôn đứng đầu): tô màu để dễ thấy; key theo giờ để nháy lại mỗi lần quét */}
                <div className={`scan-item${it.id === latestId ? ' latest' : ''}`} key={it.id === latestId ? it.at : undefined}>
                  <div className="grow scan-item-cell">
                    <Cell
                      title={<span className="scan-code">{it.code}</span>}
                      sub={it.id === latestId ? <span className="semibold" style={{ color: "var(--tint)" }}>Vừa nhập · {vnTime(it.at)}</span> : `Lúc ${vnTime(it.at)}`}
                      sepInset={16}
                      onClick={() => ui.sheet((close) => <ItemSheet listId={id} item={it} close={close} />)}
                      trailing={
                        list.qtyMode ? (
                          <span onClick={(e) => e.stopPropagation()}>
                            <QtyStepper value={it.qty} onChange={(n) => setQty(it.id, n)} label={`Số lượng ${it.code}`} />
                          </span>
                        ) : (
                          <Pill sm color="blue">
                            × {it.qty}
                          </Pill>
                        )
                      }
                    />
                  </div>
                  <button className="scan-del" aria-label={`Xoá mã ${it.code}`} onClick={() => removeItem(it)}>
                    <Icon name="trash" size={17} stroke={2} />
                  </button>
                </div>
              </SwipeRow>
            ))}
          </Group>
        )}
      </Section>
    </Page>
  );
}
