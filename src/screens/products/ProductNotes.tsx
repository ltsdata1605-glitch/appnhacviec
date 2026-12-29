// Ghi chú bán hàng theo mã sản phẩm: tìm theo mã / tên, quét mã vạch để mở nhanh, cả kho cùng bổ sung.
import { useMemo, useState } from 'react';
import { Page } from '../../ui/Page';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Loading, Pill, Section, SearchBar, SwipeRow, Switch, type SwipeAction } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { useSession, useWatch } from '../../state/session';
import { actorOf } from '../../lib/actions';
import { api } from '../../lib/backend';
import { relative } from '../../lib/time';
import { deleteNote, NOTE_LIMITS, NoteError, noteId, productKey, saveNote, searchNotes, type NoteText, type ProductNote } from '../../lib/productNotes';
import { ScannerSheet, prepareScanner, type ScanNote } from '../scan/Scanner';

const errText = (e: unknown) => (e instanceof NoteError ? e.message : 'Chưa lưu được, thử lại sau');

const FIELDS: { key: keyof NoteText; label: string; placeholder: string; rows: number }[] = [
  { key: 'name', label: 'Tên sản phẩm', placeholder: 'Ví dụ: Tivi Samsung 55" QA55Q60D', rows: 1 },
  { key: 'pitch', label: 'Điểm nhấn để tư vấn', placeholder: 'Ưu điểm nổi bật, so với đối thủ, câu chốt hay…', rows: 4 },
  { key: 'gift', label: 'Khuyến mãi · quà tặng', placeholder: 'Giảm 2 triệu, tặng loa đến 31/12…', rows: 2 },
  { key: 'stock', label: 'Tồn kho · hàng về', placeholder: 'Còn 3 máy trưng bày, hàng về thứ 6…', rows: 1 },
  { key: 'display', label: 'Trưng bày', placeholder: 'Kệ đầu dãy B, cắm demo YouTube 4K…', rows: 1 },
  { key: 'faq', label: 'Khách hay hỏi', placeholder: 'Bảo hành mấy năm? Có trả góp 0%?…', rows: 3 },
];

export function NoteSheet({ close, code: initialCode, note }: { close: () => void; code?: string; note: ProductNote | null }) {
  const s = useSession();
  const ui = useUI();
  const [code, setCode] = useState(note?.code || productKey(initialCode || ''));
  const [text, setText] = useState<NoteText>({ name: note?.name || '', pitch: note?.pitch || '', gift: note?.gift || '', stock: note?.stock || '', display: note?.display || '', faq: note?.faq || '' });
  const [pinned, setPinned] = useState(!!note?.pinned);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy || !s.storeCode) return;
    setBusy(true);
    try {
      // Mã mới trùng ghi chú đã có: hỏi trước khi ghi đè
      if (!note) {
        const cur = await api().get<ProductNote>('productNotes', noteId(s.storeCode, code));
        if (cur && !(await ui.confirm(`Mã ${productKey(code)} đã có ghi chú`, 'Ghi đè bằng nội dung mới?', 'Ghi đè', true))) return;
      }
      await saveNote(s.storeCode, code, text, pinned, actorOf(s.profile, s.auth), note);
      ui.toast({ text: 'Đã lưu ghi chú', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!note || !(await ui.confirm(`Xoá ghi chú ${note.code}?`, undefined, 'Xoá', true))) return;
    try {
      await deleteNote(note.id);
      close();
    } catch {
      ui.toast({ text: 'Chưa xoá được', icon: 'xmark', color: 'red' });
    }
  };
  return (
    <>
      <SheetHead title={note ? `Ghi chú ${note.code}` : 'Ghi chú mới'} onCancel={close} onDone={save} doneLabel="Lưu" doneDisabled={busy || productKey(code).length < 3} busy={busy} />
      <div className="sheet-body">
        <Group>
          <div className="scan-field">
            <label className="t-sub c2" htmlFor="pn-code">Mã sản phẩm</label>
            <input id="pn-code" className="input scan-code" value={code} disabled={!!note} maxLength={NOTE_LIMITS.code} placeholder="Mã vạch hoặc mã hàng" onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </div>
        </Group>
        <Group>
          {FIELDS.map((f, i) => (
            <div key={f.key}>
              {i > 0 && <div className="hairline" style={{ marginLeft: 16 }} />}
              <div className="scan-field">
                <label className="t-sub c2" htmlFor={`pn-${f.key}`}>{f.label}</label>
                {f.rows === 1 ? (
                  <input id={`pn-${f.key}`} className="input" value={text[f.key]} maxLength={NOTE_LIMITS[f.key]} placeholder={f.placeholder} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} />
                ) : (
                  <textarea id={`pn-${f.key}`} className="input pn-area" rows={f.rows} value={text[f.key]} maxLength={NOTE_LIMITS[f.key]} placeholder={f.placeholder} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} />
                )}
              </div>
            </div>
          ))}
        </Group>
        {s.isManager && (
          <Group>
            <Cell icon="star" iconColor="orange" title="Ghim lên đầu (đang đẩy bán)" trailing={<Switch checked={pinned} onChange={setPinned} label="Ghim" />} />
          </Group>
        )}
        {note && (
          <p className="t-foot c3" style={{ margin: '10px 4px' }}>
            Sửa lần cuối {relative(note.updatedAt)} bởi {note.updatedByName}. Bot LINE trả lời khi nhắn “sp {note.code}”.
          </p>
        )}
        {note && s.isManager && (
          <button className="btn sm gray" style={{ marginTop: 8, width: '100%' }} onClick={remove}>
            <Icon name="trash" size={16} />
            Xoá ghi chú
          </button>
        )}
      </div>
    </>
  );
}

export function ProductNotesScreen() {
  const s = useSession();
  const ui = useUI();
  const [q, setQ] = useState('');
  const { data, loading } = useWatch<ProductNote>('productNotes', s.storeCode ? [['storeCode', '==', s.storeCode]] : null, [s.storeCode]);
  const list = useMemo(() => searchNotes(data, q), [data, q]);

  const open = (note: ProductNote | null, code?: string) => ui.sheet((c) => <NoteSheet close={c} note={note} code={code} />);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      ui.toast({ text: errText(e), icon: 'xmark', color: 'red' });
    }
  };
  const togglePin = (n: ProductNote) =>
    run(async () => {
      await saveNote(n.storeCode, n.code, { name: n.name, pitch: n.pitch, gift: n.gift, stock: n.stock, display: n.display, faq: n.faq }, !n.pinned, actorOf(s.profile, s.auth), n);
      ui.toast({ text: n.pinned ? `Đã bỏ ghim ${n.code}` : `Đã ghim ${n.code} lên đầu`, icon: 'star', color: 'orange' });
    });
  const remove = (n: ProductNote) =>
    run(async () => {
      if (await ui.confirm(`Xoá ghi chú ${n.code}?`, undefined, 'Xoá', true)) await deleteNote(n.id);
    });
  // Quản lý vuốt trái: ghim / bỏ ghim, xoá
  const swipe = (n: ProductNote): SwipeAction[] =>
    s.isManager
      ? [
          { label: n.pinned ? 'Bỏ ghim' : 'Ghim', icon: 'star', color: 'orange', onClick: () => void togglePin(n) },
          { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void remove(n) },
        ]
      : [];

  const scan = () => {
    prepareScanner();
    ui.sheet((close) => (
      <ScannerSheet
        close={close}
        onCode={(raw): ScanNote => {
          const code = productKey(raw);
          const hit = data.find((n) => n.code === code) || null;
          close();
          setTimeout(() => open(hit, code), 250);
          return { text: hit ? `Mở ghi chú ${code}` : `Tạo ghi chú cho ${code}`, tone: 'ok' };
        }}
      />
    ));
  };

  const exact = q.trim() && productKey(q).length >= 3 && !data.some((n) => n.code === productKey(q)) ? productKey(q) : '';

  return (
    <Page
      title="Ghi chú sản phẩm"
      right={
        <button className="glass-btn icon prominent" onClick={() => open(null)} aria-label="Thêm ghi chú">
          <Icon name="plus" size={22} stroke={2.3} />
        </button>
      }
    >
      <Section>
        <div className="scan-toolbar">
          <div className="grow">
            <SearchBar value={q} onChange={setQ} placeholder="Tìm mã, tên, khuyến mãi…" />
          </div>
          <button className="glass-btn icon prominent" onClick={scan} aria-label="Quét mã sản phẩm">
            <Icon name="camera" size={21} stroke={2.2} />
          </button>
        </div>
      </Section>
      {exact && (
        <Section>
          <Group cards>
            <Cell icon="plus" iconColor="green" title={`Tạo ghi chú cho mã ${exact}`} chevron onClick={() => open(null, exact)} />
          </Group>
        </Section>
      )}
      {loading ? (
        <Loading />
      ) : !list.length ? (
        <Empty
          icon="tag"
          title={q ? 'Không có ghi chú khớp' : 'Chưa có ghi chú nào'}
          text={q ? 'Thử từ khoá khác, hoặc tạo ghi chú mới cho mã này.' : 'Ghi điểm nhấn tư vấn, khuyến mãi, tồn, trưng bày theo từng mã. Cả kho cùng xem; nhắn Bot LINE “sp <mã>” cũng tra được.'}
        />
      ) : (
        <Section title={`${list.length} sản phẩm`} footer="Quét mã vạch bằng nút máy ảnh để mở nhanh ghi chú của sản phẩm.">
          <Group cards>
            {list.map((n) => (
              <SwipeRow key={n.id} actions={swipe(n)}>
                <Cell
                  icon="tag"
                  iconColor={n.pinned ? 'orange' : 'teal'}
                  title={
                    <span>
                      {n.code}
                      {n.name ? <span className="c2"> · {n.name}</span> : null} {n.pinned && <Pill sm color="orange">Đẩy bán</Pill>}
                    </span>
                  }
                  sub={[n.gift && `🎁 ${n.gift}`, n.pitch].filter(Boolean).join(' · ').slice(0, 140) || undefined}
                  chevron
                  onClick={() => open(n)}
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      )}
    </Page>
  );
}
