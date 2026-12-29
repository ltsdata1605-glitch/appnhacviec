// Quản lý máy in phiếu của kho: thêm máy in, ghép nối với laptop bằng mã 8 ký tự, đổi tên, ngắt kết nối.
import { useEffect, useRef, useState } from 'react';
import { useDoc, useSession } from '../../state/session';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Pill, Section, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { useActor } from '../shared';
import { saveErrorText } from '../../lib/actions';
import { keyFingerprint } from '../../lib/printCrypto';
import {
  BRIDGE_DOWNLOAD,
  BRIDGE_RELEASES,
  cancelPairing,
  createPairing,
  createPrinter,
  fmtPairCode,
  printerState,
  removePrinter,
  renamePrinter,
  unpairPrinter,
} from '../../lib/printing';
import { stamp } from '../../lib/time';
import type { Printer } from '../../lib/types';
import { usePrinters, useTick } from './target';

const PLATFORM: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };

export function PrintersScreen() {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const now = useTick(15_000);
  const printers = usePrinters();

  const pair = async (p: Pick<Printer, 'id' | 'storeCode' | 'name'>) => {
    try {
      const pr = await createPairing(p, actor.uid);
      ui.sheet((close) => <PairSheet printerId={p.id} printerName={p.name} code={pr.code} expiresAt={pr.expiresAt} close={close} />, { auto: true });
    } catch (e) {
      ui.alert({ title: 'Chưa tạo được mã', message: saveErrorText(e) });
    }
  };

  const add = async () => {
    const name = (await ui.prompt('Thêm máy in', 'Đặt tên để nhân viên chọn đúng máy, ví dụ: Quầy thu ngân.', 'Tên máy in', 'Tiếp', printers.list.length ? '' : 'Quầy thu ngân'))?.trim();
    if (!name || !s.storeCode) return;
    try {
      const id = await createPrinter(s.storeCode, actor.uid, name);
      await pair({ id, storeCode: s.storeCode, name });
    } catch (e) {
      ui.alert({ title: 'Chưa thêm được máy in', message: saveErrorText(e) });
    }
  };

  const manage = async (p: Printer) => {
    const v = await ui.actions(
      [
        { label: p.paired ? 'Ghép nối laptop khác' : 'Lấy mã ghép nối', value: 'pair', icon: 'laptop' },
        { label: 'Đổi tên', value: 'rename', icon: 'pencil' },
        ...(p.paired ? [{ label: 'Ngắt kết nối laptop', value: 'unpair', icon: 'xmark' as const, destructive: true }] : []),
        { label: 'Xoá máy in', value: 'del', icon: 'trash', destructive: true },
      ],
      p.name,
    );
    await act(p, v);
  };

  const act = async (p: Printer, v: string | null) => {
    try {
      if (v === 'pair') await pair(p);
      if (v === 'rename') {
        const name = (await ui.prompt('Đổi tên máy in', undefined, 'Tên máy in', 'Lưu', p.name))?.trim();
        if (name) await renamePrinter(p, name);
      }
      if (v === 'unpair' && (await ui.confirm('Ngắt kết nối laptop?', 'Laptop này sẽ không nhận lệnh in nữa. Muốn dùng lại phải ghép nối bằng mã mới.', 'Ngắt kết nối', true))) {
        await unpairPrinter(p);
        ui.toast({ text: 'Đã ngắt kết nối', icon: 'check' });
      }
      if (v === 'del' && (await ui.confirm(`Xoá "${p.name}"?`, 'Laptop đang nối sẽ không nhận lệnh in nữa.', 'Xoá', true))) {
        await removePrinter(p);
        ui.toast({ text: 'Đã xoá máy in', icon: 'trash' });
      }
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };

  return (
    <Page
      title="Máy in phiếu"
      large={false}
      right={
        <button className="glass-btn icon" aria-label="Thêm máy in" onClick={add}>
          <Icon name="plus" size={21} stroke={2.2} />
        </button>
      }
    >
      {printers.loading ? (
        <SkeletonList rows={2} />
      ) : !printers.list.length ? (
        <Empty
          icon="printer"
          title="Chưa có máy in"
          text="Máy in nhiệt (Epson TM-T82…) cắm vào laptop ở quầy. Cài app Cầu nối in trên laptop đó rồi ghép nối với kho."
          action={
            <button className="btn" onClick={add}>
              Thêm máy in
            </button>
          }
        />
      ) : (
        <Section title="Máy in của kho" small>
          <Group cards>
            {printers.list.map((p) => {
              const st = printerState(p, now);
              const sub = p.paired
                ? [p.deviceName && `${p.deviceName}${p.platform ? ` · ${PLATFORM[p.platform] || p.platform}` : ''}`, p.osPrinter, st.ready ? null : p.lastSeen ? `Lần cuối ${stamp(p.lastSeen)}` : null]
                    .filter(Boolean)
                    .join(' · ')
                : 'Chạm để lấy mã ghép nối';
              return (
                <SwipeRow
                  key={p.id}
                  actions={[
                    { label: 'Ghép nối', icon: 'laptop', color: 'blue', onClick: () => void act(p, 'pair') },
                    { label: 'Đổi tên', icon: 'pencil', color: 'indigo', onClick: () => void act(p, 'rename') },
                    { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void act(p, 'del') },
                  ]}
                >
                  <Cell icon="printer" iconColor={st.color === 'green' ? 'green' : st.color === 'orange' ? 'orange' : 'gray'} title={p.name} sub={sub} trailing={<Pill sm color={st.color}>{st.ready ? 'Sẵn sàng' : p.paired ? 'Tắt' : 'Chưa nối'}</Pill>} chevron onClick={() => manage(p)} />
                </SwipeRow>
              );
            })}
          </Group>
        </Section>
      )}

      <Section title="App Cầu nối in cho laptop" small>
        <Group>
          <Cell icon="download" iconColor="blue" title="Windows" sub="Windows 10, 11 · tải bộ cài .exe" chevron onClick={() => window.open(BRIDGE_DOWNLOAD.windows, '_blank')} />
          <Cell icon="download" iconColor="gray" title="macOS · chip Apple" sub="MacBook M1 trở lên" chevron onClick={() => window.open(BRIDGE_DOWNLOAD.macArm, '_blank')} />
          <Cell icon="download" iconColor="gray" title="macOS · chip Intel" sub="MacBook đời 2020 trở về trước" chevron onClick={() => window.open(BRIDGE_DOWNLOAD.macIntel, '_blank')} />
          <Cell icon="info" iconColor="indigo" title="Ghi chú phát hành" chevron onClick={() => window.open(BRIDGE_RELEASES, '_blank')} />
        </Group>
        <div className="field-hint" style={{ padding: '8px 20px 0' }}>
          Mở link này trên laptop nối máy in. Cài máy in Epson trên laptop như bình thường, sau đó mở app Cầu nối in và nhập mã ghép nối.
        </div>
      </Section>
      <div style={{ height: 24 }} />
    </Page>
  );
}

/** Hiện mã ghép nối, tự báo khi laptop đã nhập mã */
function PairSheet({ printerId, printerName, code, expiresAt, close }: { printerId: string; printerName: string; code: string; expiresAt: number; close: () => void }) {
  const ui = useUI();
  const now = useTick(1000);
  const { data: p } = useDoc<Printer>('printers', printerId);
  const startGen = useRef<string | null | undefined>(undefined);
  const [fp, setFp] = useState('');
  if (p && startGen.current === undefined) startGen.current = p.pairGen || null;
  const done = !!p?.paired && startGen.current !== undefined && (p.pairGen || null) !== startGen.current;
  const left = Math.max(0, expiresAt - now);
  const expired = !done && left === 0;

  useEffect(() => {
    if (done && p?.publicKey) void keyFingerprint(p.publicKey).then(setFp);
  }, [done, p?.publicKey]);

  // Đóng mà chưa ghép: xoá mã để không ai dùng lại được
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => () => void (doneRef.current ? undefined : cancelPairing(code)), [code]);

  return (
    <div className="pair-sheet">
      <div className={`pp-icon${done ? ' done' : ''}`}>{done ? <Icon name="check" size={34} stroke={2.6} /> : <Icon name="laptop" size={32} stroke={1.9} />}</div>
      {done ? (
        <>
          <div className="t-title3" style={{ marginTop: 14 }}>
            Đã kết nối {printerName}
          </div>
          <div className="t-sub c2" style={{ marginTop: 6 }}>
            {[p?.deviceName, p?.platform && (PLATFORM[p.platform] || p.platform)].filter(Boolean).join(' · ')}
          </div>
          {fp && (
            <div className="pair-fp">
              Mã khoá <b>{fp}</b> — phải trùng với mã hiện trên laptop
            </div>
          )}
          <button className="btn block" style={{ marginTop: 20 }} onClick={close}>
            Xong
          </button>
        </>
      ) : (
        <>
          <div className="t-title3" style={{ marginTop: 14 }}>
            Ghép nối {printerName}
          </div>
          <ol className="pair-steps">
            <li>Trên laptop nối máy in, mở app <b>Nhắc việc – Cầu nối in</b>.</li>
            <li>Nhập mã dưới đây rồi bấm Kết nối.</li>
          </ol>
          <button
            className={`pair-code${expired ? ' expired' : ''}`}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(code);
                ui.toast({ text: 'Đã chép mã', icon: 'copy' });
              } catch {
                /* không chép được thì đọc mã trên màn hình */
              }
            }}
            aria-label="Mã ghép nối"
          >
            {fmtPairCode(code)}
          </button>
          <div className="t-foot c2" style={{ marginTop: 8 }}>
            {expired ? 'Mã đã hết hạn' : `Mã dùng được một lần, còn ${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`}
          </div>
          <button className="btn gray block" style={{ marginTop: 20 }} onClick={close}>
            {expired ? 'Đóng' : 'Huỷ'}
          </button>
        </>
      )}
    </div>
  );
}
