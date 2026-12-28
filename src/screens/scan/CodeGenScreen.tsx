// Tạo mã QR / Barcode (Code 128) từ một mã, nhiều mã (mỗi dòng một mã) hoặc từ danh sách đã quét.
// Mã nhập tay tạo xong thì tự lưu thành một file (đồng bộ sang mục Danh sách của app Tools); tạo từ danh sách thì file đã có sẵn.
// Bấm vào một ảnh để chỉ hiện ảnh đó (các ảnh khác ẩn) — tiện cho máy khác quét không lẫn mã.
import { useEffect, useMemo, useState } from 'react';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Section, Segmented } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { saveFiles } from '../../lib/download';
import { BAR_MAX, codePng, pngFile, QR_MAX } from '../../lib/codeImage';
import { generatedWorkbook, KIND_NAME, safeFileBase, xlsxFile, type CodeKind } from '../../lib/scanExport';
import {
  newScanItems,
  newScanListId,
  normalizeCode,
  removeScanItem,
  renameScanList,
  saveGeneratedList,
  SCAN_LIMITS,
  ScanError,
  setScanItemQty,
  useScanLists,
} from '../../lib/scanStore';
import { dm, vnTime } from '../../lib/time';
import { useSession } from '../../state/session';
import { QtyStepper } from './ScanScreens';

interface Entry {
  id: string;
  code: string;
  qty: number;
}

/** Ảnh đã tạo, nhớ lại để đổi qua lại giữa QR và Barcode không phải tạo lại */
const imageCache = new Map<string, string>();

const LIMIT: Record<CodeKind, number> = { qr: QR_MAX, bar: BAR_MAX };

function GenCard({ entry, kind, solo, onSolo, onQty, onRemove }: { entry: Entry; kind: CodeKind; solo: boolean; onSolo: () => void; onQty: (n: number) => void; onRemove: () => void }) {
  const ui = useUI();
  const key = `${kind}|${entry.code}`;
  const [url, setUrl] = useState<string | undefined>(imageCache.get(key));
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    if (imageCache.has(key)) {
      setUrl(imageCache.get(key));
      return;
    }
    codePng(entry.code, kind)
      .then((u) => {
        imageCache.set(key, u);
        if (alive) setUrl(u);
      })
      .catch((e) => {
        if (alive) setErr(e instanceof Error ? e.message : 'Không tạo được mã');
      });
    return () => {
      alive = false;
    };
  }, [key, entry.code, kind]);

  const save = async () => {
    if (!url) return;
    try {
      const file = await pngFile(url, `${safeFileBase(entry.code, 'ma')}-${KIND_NAME[kind]}.png`);
      await saveFiles([file]);
    } catch {
      ui.alert({ title: 'Chưa lưu được ảnh', message: 'Thử lại, hoặc chụp màn hình ảnh này.' });
    }
  };

  return (
    <div className={`gen-card${solo ? ' solo' : ''}`}>
      {err ? (
        <div className="gen-error">{err}</div>
      ) : url ? (
        <button className="gen-img" onClick={onSolo} aria-label={`Hiện riêng mã ${entry.code}`}>
          <img src={url} alt={`${KIND_NAME[kind]} ${entry.code}`} />
        </button>
      ) : (
        <div className="gen-img gen-loading" aria-busy="true" />
      )}
      <div className="gen-code scan-code">{entry.code}</div>
      <div className="gen-tools">
        <QtyStepper value={entry.qty} onChange={onQty} label={`Số lượng ${entry.code}`} />
      </div>
      <div className="gen-tools">
        <button className="btn sm tinted grow" onClick={save} disabled={!url}>
          <Icon name="download" size={15} />
          Lưu ảnh
        </button>
        <button className="glass-btn icon sm" onClick={onRemove} aria-label={`Bỏ mã ${entry.code}`}>
          <Icon name="xmark" size={16} />
        </button>
      </div>
    </div>
  );
}

export function CodeGenScreen() {
  const ui = useUI();
  const s = useSession();
  const { lists } = useScanLists(s.auth?.uid, s.storeCode);
  const [kind, setKind] = useState<CodeKind>('qr');
  const [source, setSource] = useState<'text' | 'list'>('text');
  const [text, setText] = useState('');
  const [listId, setListId] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [title, setTitle] = useState('Ma tao');
  const [solo, setSolo] = useState<string | null>(null);
  // File đã lưu từ lần bấm Tạo gần nhất (chỉ khi nhập mã tay)
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savedFile = savedId ? lists.find((l) => l.id === savedId) : undefined;
  const fail = (e: unknown) => ui.toast({ text: e instanceof ScanError ? e.message : 'Có lỗi, thử lại sau', icon: 'xmark', color: 'red' });

  const chosen = lists.find((l) => l.id === listId) || lists[0];
  // Số mã duy nhất (mã lặp lại được gộp thành một, cộng số lượng)
  const lineCount = useMemo(() => new Set(text.split(/\r?\n/).map(normalizeCode).filter(Boolean)).size, [text]);

  /** Tạo mã từ ô nhập (một dòng một mã, mã lặp thì cộng số lượng) rồi lưu thành file */
  const fromText = async () => {
    if (saving) return;
    const map = new Map<string, number>();
    for (const line of text.split(/\r?\n/)) {
      const c = normalizeCode(line);
      if (!c) continue;
      map.set(c, (map.get(c) || 0) + 1);
    }
    if (!map.size) return void ui.toast({ text: 'Nhập ít nhất một mã', icon: 'warning' });
    if (map.size > SCAN_LIMITS.items) return void ui.toast({ text: `Tối đa ${SCAN_LIMITS.items} mã`, icon: 'warning' });
    setSolo(null);
    // Bấm Tạo lại khi các mã vẫn đúng như file vừa lưu: không lưu thêm một file giống hệt
    if (savedFile && JSON.stringify(savedFile.items.map((it) => [it.code, it.qty])) === JSON.stringify([...map.entries()])) return;
    const now = Date.now();
    const name = `Mã tạo ${dm(now)} ${vnTime(now)}`;
    const items = newScanItems([...map.entries()].map(([code, qty]) => ({ code, qty })));
    const id = newScanListId();
    setEntries(items.map((it) => ({ id: it.id, code: it.code, qty: it.qty })));
    setTitle(name);
    setSavedId(id);
    setSaving(true);
    try {
      await saveGeneratedList(id, name, items);
      ui.toast({ text: 'Đã lưu file, tự đồng bộ sang Tools', icon: 'check', color: 'green' });
    } catch (e) {
      setSavedId(null);
      ui.toast({ text: `Chưa lưu được file: ${e instanceof ScanError ? e.message : 'thử lại sau'}`, icon: 'xmark', color: 'red' });
    } finally {
      setSaving(false);
    }
  };

  const renameFile = async () => {
    if (!savedFile) return;
    const name = await ui.prompt('Đổi tên file', undefined, 'Tên file', 'Lưu', savedFile.name);
    if (name === null) return;
    try {
      await renameScanList(savedFile.id, name);
      setTitle(name.trim());
    } catch (e) {
      fail(e);
    }
  };

  const fromList = () => {
    if (!chosen) return;
    if (!chosen.items.length) return void ui.toast({ text: 'Danh sách chưa có mã', icon: 'warning' });
    setEntries(chosen.items.map((it) => ({ id: it.id, code: it.code, qty: it.qty })));
    setTitle(chosen.name);
    setSolo(null);
    setSavedId(null);
  };

  const tooLong = (entries || []).filter((e) => e.code.length > LIMIT[kind]);

  const exportExcel = async () => {
    if (!entries?.length) return;
    const ok = entries.filter((e) => e.code.length <= LIMIT[kind]);
    const { bytes, fileName } = generatedWorkbook(
      ok.map((e) => ({ kind, code: e.code, qty: e.qty })),
      title,
    );
    try {
      const r = await saveFiles([xlsxFile(bytes, fileName)]);
      if (r !== 'cancelled') ui.toast({ text: 'Đã xuất Excel', icon: 'check', color: 'green' });
    } catch {
      if (!(await ui.confirm(`Đã tạo xong ${fileName}`, 'Bấm Lưu để chọn nơi lưu hoặc chia sẻ.', 'Lưu'))) return;
      try {
        await saveFiles([xlsxFile(bytes, fileName)]);
      } catch {
        ui.alert({ title: 'Chưa xuất được', message: 'Thử lại trên máy tính, hoặc xuất lại sau.' });
      }
    }
  };

  // Xuất tất cả ảnh mã một lần (iPhone: bảng chia sẻ → "Lưu N hình ảnh"; máy tính: tải về từng ảnh)
  const [busyImgs, setBusyImgs] = useState(false);
  const exportImages = async () => {
    if (!entries?.length || busyImgs) return;
    const ok = entries.filter((e) => e.code.length <= LIMIT[kind]);
    if (!ok.length) return;
    setBusyImgs(true);
    let files: File[];
    try {
      files = await Promise.all(
        ok.map(async (e) => {
          const key = `${kind}|${e.code}`;
          let url = imageCache.get(key);
          if (!url) {
            url = await codePng(e.code, kind);
            imageCache.set(key, url);
          }
          return pngFile(url, `${safeFileBase(e.code, 'ma')}-${KIND_NAME[kind]}.png`);
        }),
      );
    } catch {
      setBusyImgs(false);
      return void ui.alert({ title: 'Chưa tạo được ảnh', message: 'Thử lại sau.' });
    }
    setBusyImgs(false);
    try {
      const r = await saveFiles(files);
      if (r !== 'cancelled') ui.toast({ text: `Đã xuất ${files.length} ảnh`, icon: 'check', color: 'green' });
    } catch {
      // Tạo ảnh lâu quá nên trình duyệt chặn mở bảng chia sẻ: hỏi lại để có lần chạm mới
      if (!(await ui.confirm(`Đã tạo xong ${files.length} ảnh`, 'Bấm Lưu để chọn Lưu hình ảnh hoặc chia sẻ (Zalo, Line…).', 'Lưu'))) return;
      try {
        await saveFiles(files);
      } catch {
        ui.alert({ title: 'Chưa xuất được ảnh', message: 'Thử xuất ít mã hơn, hoặc lưu từng ảnh.' });
      }
    }
  };

  // Sửa số lượng, bỏ mã ở đây thì file vừa lưu cũng đổi theo (mã tạo từ danh sách có sẵn thì không đụng tới danh sách)
  const updateQty = (id: string, n: number) => {
    const qty = Math.max(1, Math.min(SCAN_LIMITS.qty, n));
    setEntries((xs) => xs && xs.map((e) => (e.id === id ? { ...e, qty } : e)));
    if (savedFile) setScanItemQty(savedFile.id, id, qty).catch(fail);
  };
  const removeEntry = (id: string) => {
    setEntries((xs) => xs && xs.filter((e) => e.id !== id));
    if (solo === id) setSolo(null);
    if (savedFile) removeScanItem(savedFile.id, id).catch(fail);
  };

  return (
    <Page title="Tạo mã QR / Barcode" large={false}>
      <Section>
        <Segmented
          fill
          value={kind}
          onChange={setKind}
          options={[
            { value: 'qr', label: 'QR code' },
            { value: 'bar', label: 'Barcode' },
          ]}
        />
        <div style={{ height: 10 }} />
        <Segmented
          fill
          value={source}
          onChange={setSource}
          options={[
            { value: 'text', label: 'Nhập mã' },
            { value: 'list', label: 'Từ danh sách' },
          ]}
        />
      </Section>

      {source === 'text' ? (
        <Section footer={`Mỗi dòng một mã. Mã lặp lại sẽ cộng số lượng. Barcode dùng chữ không dấu, số và ký hiệu thường (tối đa ${BAR_MAX} ký tự); QR tối đa ${QR_MAX} ký tự.${lineCount ? ` Đang có ${lineCount} mã.` : ''}`}>
          <Group>
            <textarea className="textarea scan-code" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'8934588012345\nSP-0001\nSP-0002'} aria-label="Danh sách mã cần tạo" spellCheck={false} />
          </Group>
          <button className="btn sm tinted" style={{ marginTop: 10, width: '100%' }} onClick={fromText} disabled={!lineCount || saving}>
            Tạo {lineCount > 1 ? `${lineCount} mã` : 'mã'}
          </button>
        </Section>
      ) : !lists.length ? (
        <Section>
          <Empty icon="box" title="Chưa có danh sách nào" text="Hãy quét mã hoặc nhập tay vào một danh sách trước." />
        </Section>
      ) : (
        <Section title="Chọn danh sách">
          <div className="chip-row">
            {lists.map((l) => (
              <button key={l.id} className={`chip${chosen?.id === l.id ? ' on' : ''}`} onClick={() => setListId(l.id)}>
                {l.name}
              </button>
            ))}
          </div>
          <button className="btn sm tinted" style={{ marginTop: 10, width: '100%' }} onClick={fromList} disabled={!chosen}>
            Tạo mã từ “{chosen?.name}” ({chosen?.items.length || 0} mã)
          </button>
        </Section>
      )}

      {entries && (
        <Section
          title={`Kết quả (${entries.length} mã)`}
          footer={
            tooLong.length
              ? `${tooLong.length} mã quá dài cho kiểu ${KIND_NAME[kind]} nên không tạo được (bị bỏ khi xuất Excel).`
              : solo
                ? 'Đang chỉ hiện một mã. Bấm “Hiện tất cả” để xem lại các mã khác.'
                : 'Bấm vào ảnh để chỉ hiện ảnh đó, các ảnh khác sẽ ẩn. Bấm “Lưu ảnh” để lưu từng ảnh, hoặc “Xuất ảnh” để lưu tất cả.'
          }
        >
          {savedFile && (
            <div style={{ marginBottom: 12 }}>
              <Group>
                <Cell
                  icon={saving ? 'clock' : 'check'}
                  iconColor={saving ? 'gray' : 'green'}
                  title={savedFile.name}
                  sub={saving ? 'Đang lưu file…' : 'Đã lưu file · đồng bộ sang mục Danh sách trên Tools'}
                  detail="Đổi tên"
                  onClick={renameFile}
                />
              </Group>
            </div>
          )}
          <div className="row gap8" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
            {solo && (
              <button className="btn sm gray grow" onClick={() => setSolo(null)}>
                Hiện tất cả
              </button>
            )}
            <button className="btn sm tinted grow" onClick={exportExcel} disabled={!entries.length}>
              <Icon name="download" size={15} />
              Xuất Excel
            </button>
            <button className="btn sm tinted grow" onClick={exportImages} disabled={!entries.length || busyImgs}>
              {busyImgs ? <span className="spinner" /> : <Icon name="photo" size={15} />}
              Xuất ảnh ({entries.length - tooLong.length})
            </button>
          </div>
          <div className="gen-grid">
            {entries.map((e) =>
              solo && solo !== e.id ? null : (
                <GenCard
                  key={e.id}
                  entry={e}
                  kind={kind}
                  solo={solo === e.id}
                  onSolo={() => setSolo(e.id)}
                  onQty={(n) => updateQty(e.id, n)}
                  onRemove={() => removeEntry(e.id)}
                />
              ),
            )}
          </div>
        </Section>
      )}
    </Page>
  );
}
