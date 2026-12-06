// Quản lý danh sách khu vực Kiểm kê của kho (cho phép chọn nhiều người phụ trách làm chung).
import { useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Pill, SearchBar, Section, Switch } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { matches } from '../../lib/text';
import { areasOfKind } from '../../lib/reports';
import { deleteInventoryArea, saveInventoryArea } from '../../lib/actions';
import { PersonPicker } from '../shared';
import type { InventoryArea } from '../../lib/types';

export function InventoryAreasScreen() {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const store = s.store!;
  const areas = d.inventoryAreas;
  const [q, setQ] = useState('');
  const namesOf = (uids: string[]) => uids.map((u) => d.nameOf(u)).filter(Boolean).join(', ');
  const shown = q.trim() ? areas.filter((a) => matches(`${a.name} ${namesOf(a.ownerUids)}`, q)) : areas;

  const base8 = areasOfKind(d.areas, '8nttt').filter((a) => a.active);
  const basePrice = areasOfKind(d.areas, 'price').filter((a) => a.active);

  const add = async () => {
    const opts = [
      ...(base8.length ? [{ label: 'Sao chép khu vực từ 8NTTT', value: 'copy8', icon: 'copy' }] : []),
      ...(basePrice.length ? [{ label: 'Sao chép khu vực từ Thay giá', value: 'copyP', icon: 'tag' }] : []),
      { label: 'Tạo khu vực mới', value: 'custom', icon: 'plus' },
    ];
    const v = await ui.actions(opts, 'Thêm khu vực Kiểm kê');
    if (v === 'copy8') ui.sheet((c) => <CopyAreasPicker source="8nttt" close={c} />);
    if (v === 'copyP') ui.sheet((c) => <CopyAreasPicker source="price" close={c} />);
    if (v === 'custom') {
      const name = await ui.prompt('Tên khu vực kiểm kê', 'Ví dụ: Line Tivi, Kho tổng, Phụ kiện, Tủ Phone', 'Tên khu vực', 'Tạo');
      if (name?.trim()) {
        const id = await saveInventoryArea({ storeCode: store.code, name: name.trim(), ownerUids: [], order: areas.length });
        nav.push(<InventoryAreaEditScreen id={id} />);
      }
    }
  };

  const unassigned = areas.filter((a) => a.active && !a.ownerUids.length).length;

  return (
    <Page
      title="Khu vực Kiểm kê"
      large={false}
      headerExtra={
        areas.length > 6 ? (
          <div style={{ padding: '6px 16px 0' }}>
            <SearchBar value={q} onChange={setQ} placeholder="Tìm khu vực hoặc người phụ trách" />
          </div>
        ) : undefined
      }
      right={
        <button className="glass-btn icon prominent" onClick={add} aria-label="Thêm khu vực kiểm kê">
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      {areas.length === 0 ? (
        <Empty
          icon="box"
          title="Chưa có khu vực kiểm kê"
          text="Tạo danh sách khu vực và chọn nhiều người phụ trách làm chung. Danh sách này sẽ được dùng nhanh khi mở đợt kiểm kê."
          action={
            <button className="btn" onClick={add}>
              Thêm khu vực Kiểm kê
            </button>
          }
        />
      ) : (
        <Section footer={unassigned ? `${unassigned} khu vực chưa có người phụ trách.` : 'Mỗi khu vực kiểm kê có thể chọn nhiều người phụ trách làm chung.'}>
          <Group>
            {shown.map((a) => (
              <Cell
                key={a.id}
                leading={
                  a.ownerUids.length ? (
                    <Avatar name={d.nameOf(a.ownerUids[0])} src={d.byUid(a.ownerUids[0])?.photoURL} size={38} />
                  ) : (
                    <span className="avatar" style={{ width: 38, height: 38, background: 'var(--fill-3)', color: 'var(--label-3)' }}>
                      <Icon name="people" size={20} />
                    </span>
                  )
                }
                sepInset={66}
                title={<span className={a.active ? '' : 'c2'}>{a.name}</span>}
                sub={a.ownerUids.length ? `${a.ownerUids.length} người · ${namesOf(a.ownerUids)}` : 'Chưa phân công'}
                trailing={!a.active ? <Pill sm>Tạm dừng</Pill> : !a.ownerUids.length ? <Pill sm color="red">Trống</Pill> : undefined}
                chevron
                onClick={() => nav.push(<InventoryAreaEditScreen id={a.id} />)}
              />
            ))}
            {!shown.length && <div className="cell t-sub c2">Không có khu vực nào khớp “{q.trim()}”.</div>}
          </Group>
        </Section>
      )}
    </Page>
  );
}

function CopyAreasPicker({ source, close }: { source: '8nttt' | 'price'; close: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const store = s.store!;
  const existing = new Set(d.inventoryAreas.map((a) => a.name.toLowerCase()));
  const list = areasOfKind(d.areas, source).filter((a) => a.active);
  const [sel, setSel] = useState<string[]>(list.filter((a) => !existing.has(a.name.toLowerCase())).map((a) => a.id));
  const [keepOwners, setKeepOwners] = useState(true);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <SheetHead
        title={`Sao chép từ ${source === 'price' ? 'Thay giá' : '8NTTT'}`}
        onCancel={close}
        doneLabel="Tạo"
        doneDisabled={!sel.length}
        busy={busy}
        onDone={async () => {
          setBusy(true);
          let order = d.inventoryAreas.length;
          for (const a of list.filter((x) => sel.includes(x.id))) {
            const owners = keepOwners ? [...new Set([a.ownerUid, a.backupUid].filter((x): x is string => !!x))] : [];
            await saveInventoryArea({ storeCode: store.code, name: a.name, ownerUids: owners, order: order++ });
          }
          ui.toast({ text: `Đã tạo ${sel.length} khu vực Kiểm kê`, icon: 'check', color: 'green' });
          close();
        }}
      />
      <div className="sheet-body">
        <Section>
          <Group>
            <Cell
              title="Giữ nguyên người phụ trách"
              sub="Gộp người phụ trách và dự phòng thành nhóm làm chung"
              trailing={<Switch checked={keepOwners} onChange={setKeepOwners} label="Giữ nguyên người phụ trách" />}
            />
          </Group>
        </Section>
        <Section title={`Khu vực ${source === 'price' ? 'Thay giá' : '8NTTT'}`} small>
          <Group>
            {list.map((a) => {
              const has = existing.has(a.name.toLowerCase());
              return (
                <button key={a.id} className="cell" onClick={() => setSel((x) => (x.includes(a.id) ? x.filter((k) => k !== a.id) : [...x, a.id]))} style={{ ['--sep-inset' as string]: '54px' }}>
                  <Check on={sel.includes(a.id)} />
                  <div className="cell-body">
                    <div className="cell-title">{a.name}</div>
                    <div className="cell-sub">
                      {a.ownerUid ? d.nameOf(a.ownerUid) : 'Chưa phân công'}
                      {has ? ' · đã có trong Kiểm kê' : ''}
                    </div>
                  </div>
                </button>
              );
            })}
          </Group>
        </Section>
      </div>
    </>
  );
}

export function InventoryAreaEditScreen({ id }: { id: string }) {
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const a = d.inventoryAreas.find((x) => x.id === id);
  if (!a) return <Page title="Khu vực" large={false}><Empty icon="box" title="Không tìm thấy" /></Page>;
  const patch = (p: Partial<InventoryArea>) => saveInventoryArea({ id: a.id, storeCode: a.storeCode, ...p });

  const pickOwners = () =>
    ui.sheet((c) => (
      <PersonPicker
        title="Người phụ trách (chọn nhiều)"
        people={d.active}
        selected={a.ownerUids}
        multi
        allowNone
        close={c}
        onDone={(uids) => void patch({ ownerUids: uids })}
      />
    ));

  return (
    <Page title={a.name} large={false}>
      <Section>
        <Group>
          <Cell
            title="Tên khu vực"
            detail={a.name}
            chevron
            onClick={async () => {
              const v = await ui.prompt('Tên khu vực', undefined, 'Tên', 'Lưu', a.name);
              if (v?.trim()) patch({ name: v.trim() });
            }}
          />
          <Cell
            title="Người phụ trách"
            detail={a.ownerUids.length ? `${a.ownerUids.length} người` : 'Chưa chọn'}
            chevron
            onClick={pickOwners}
          />
          <Cell title="Đang áp dụng" trailing={<Switch checked={a.active} onChange={(v) => patch({ active: v })} label="Đang áp dụng" />} />
        </Group>
      </Section>

      <Section title={`Nhóm phụ trách (${a.ownerUids.length})`} small action="Chỉnh sửa" onAction={pickOwners} footer="Tất cả người trong danh sách đều thấy khu vực này khi mở đợt kiểm kê và cùng cập nhật được báo cáo.">
        <Group>
          {a.ownerUids.length ? (
            a.ownerUids.map((uid) => {
              const p = d.byUid(uid);
              return (
                <Cell
                  key={uid}
                  leading={<Avatar name={p?.fullName || d.nameOf(uid)} src={p?.photoURL} size={36} />}
                  sepInset={64}
                  title={p?.fullName || d.nameOf(uid)}
                  trailing={
                    <button
                      className="btn sm gray"
                      onClick={() => void patch({ ownerUids: a.ownerUids.filter((x) => x !== uid) })}
                    >
                      Bỏ
                    </button>
                  }
                />
              );
            })
          ) : (
            <Cell title={<span className="c2">Chưa có người phụ trách</span>} />
          )}
        </Group>
      </Section>

      <Section>
        <Group>
          <Cell
            destructive
            centered
            title="Xoá khu vực"
            onClick={async () => {
              if (await ui.confirm('Xoá khu vực kiểm kê?', 'Các đợt kiểm kê đã mở trước đây không bị ảnh hưởng.', 'Xoá', true)) {
                await deleteInventoryArea(a.id);
                nav.pop();
              }
            }}
          />
        </Group>
      </Section>
    </Page>
  );
}
