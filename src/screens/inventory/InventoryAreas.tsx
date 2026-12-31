// Quản lý danh sách khu vực Kiểm kê của kho (31 khu vực mặc định + tuỳ chỉnh, hỗ trợ nhiều người phụ trách làm chung).
import { useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Pill, SearchBar, Section, SwipeRow, Switch, type SwipeAction } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { matches } from '../../lib/text';
import { areasOfKind } from '../../lib/reports';
import { DEFAULT_INVENTORY_AREAS, DEFAULT_INVENTORY_TEMPLATES } from '../../lib/inventory';
import { deleteInventoryArea, saveErrorText, saveInventoryArea } from '../../lib/actions';
import { PersonPicker } from '../shared';
import type { InventoryArea, UserProfile } from '../../lib/types';

type UIApi = ReturnType<typeof useUI>;

/** Chọn nhóm người phụ trách một khu vực kiểm kê */
function pickInvOwners(ui: UIApi, people: UserProfile[], a: InventoryArea) {
  ui.sheet((c) => (
    <PersonPicker
      title="Người phụ trách (chọn nhiều)"
      people={people}
      selected={a.ownerUids}
      multi
      allowNone
      close={c}
      onDone={(uids) => void saveInventoryArea({ id: a.id, storeCode: a.storeCode, ownerUids: uids }).catch((e) => ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) }))}
    />
  ));
}

/** Xoá khu vực kiểm kê (hỏi trước). Trả true nếu đã xoá. */
async function confirmDeleteInvArea(ui: UIApi, a: InventoryArea): Promise<boolean> {
  if (!(await ui.confirm(`Xoá khu vực “${a.name}”?`, 'Các đợt kiểm kê đã mở trước đây không bị ảnh hưởng.', 'Xoá', true))) return false;
  try {
    await deleteInventoryArea(a.id);
    return true;
  } catch (e) {
    ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    return false;
  }
}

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
      { label: `Chọn từ danh mục mặc định (${DEFAULT_INVENTORY_AREAS.length} nhóm)`, value: 'default', icon: 'box' },
      { label: 'Tạo khu vực mới (tuỳ chỉnh)', value: 'custom', icon: 'plus' },
      ...(base8.length ? [{ label: 'Sao chép khu vực từ 8NTTT', value: 'copy8', icon: 'copy' }] : []),
      ...(basePrice.length ? [{ label: 'Sao chép khu vực từ Thay giá', value: 'copyP', icon: 'tag' }] : []),
    ];
    const v = await ui.actions(opts, 'Thêm khu vực Kiểm kê');
    if (v === 'default') ui.sheet((c) => <DefaultInventoryAreasPicker close={c} />);
    if (v === 'copy8') ui.sheet((c) => <CopyAreasPicker source="8nttt" close={c} />);
    if (v === 'copyP') ui.sheet((c) => <CopyAreasPicker source="price" close={c} />);
    if (v === 'custom') {
      const name = await ui.prompt('Tên khu vực kiểm kê', 'Ví dụ: Điện thoại, Laptop, Kho tổng…', 'Tên khu vực', 'Tạo');
      if (name?.trim()) {
        const id = await saveInventoryArea({ storeCode: store.code, name: name.trim(), ownerUids: [], order: areas.length });
        nav.push(<InventoryAreaEditScreen id={id} />);
      }
    }
  };

  const unassigned = areas.filter((a) => a.active && !a.ownerUids.length).length;

  const toggle = async (a: InventoryArea) => {
    try {
      await saveInventoryArea({ id: a.id, storeCode: a.storeCode, active: !a.active });
      ui.toast({ text: a.active ? `Đã tạm dừng ${a.name}` : `Đã bật lại ${a.name}`, icon: 'check', color: a.active ? 'orange' : 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };
  // Vuốt trái: phân công, tạm dừng / bật lại, xoá
  const swipe = (a: InventoryArea): SwipeAction[] => [
    { label: 'Giao', icon: 'people', color: 'blue', onClick: () => pickInvOwners(ui, d.active, a) },
    { label: a.active ? 'Tạm dừng' : 'Bật lại', icon: a.active ? 'lock' : 'check', color: a.active ? 'orange' : 'green', onClick: () => void toggle(a) },
    { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void confirmDeleteInvArea(ui, a) },
  ];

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
          text={`Chọn nhanh từ danh mục ${DEFAULT_INVENTORY_AREAS.length} khu vực kiểm kê mặc định (chia sẵn theo Tuần 1–4) hoặc tạo mới, sau đó phân công nhiều người phụ trách làm chung.`}
          action={
            <button className="btn" onClick={() => ui.sheet((c) => <DefaultInventoryAreasPicker close={c} />)}>
              Chọn từ danh mục mặc định ({DEFAULT_INVENTORY_AREAS.length})
            </button>
          }
        />
      ) : (
        <Section footer={unassigned ? `${unassigned} khu vực chưa có người phụ trách.` : 'Mỗi khu vực kiểm kê có thể chọn nhiều người phụ trách làm chung.'}>
          <Group>
            {shown.map((a) => (
              <SwipeRow key={a.id} actions={swipe(a)}>
                <Cell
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
              </SwipeRow>
            ))}
            {!shown.length && <div className="cell t-sub c2">Không có khu vực nào khớp “{q.trim()}”.</div>}
          </Group>
        </Section>
      )}
    </Page>
  );
}

/** Chọn nhanh nhiều nhóm hàng từ danh mục Kiểm kê mặc định (31 nhóm, chia theo Tuần 1–4) hoặc tạo nhóm mới */
export function InventoryNamePicker({
  title = 'Chọn nhóm hàng kiểm kê',
  taken = [],
  doneLabel = 'Thêm',
  allowCustom = true,
  close,
  onDone,
}: {
  title?: string;
  taken?: string[];
  doneLabel?: string;
  allowCustom?: boolean;
  close: () => void;
  onDone: (names: string[]) => void | Promise<void>;
}) {
  const ui = useUI();
  const takenSet = new Set(taken.map((x) => x.trim().toLowerCase()));
  const [sel, setSel] = useState<string[]>(() => DEFAULT_INVENTORY_AREAS.filter((n) => !takenSet.has(n.toLowerCase())));
  const [customs, setCustoms] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const toggle = (name: string) => setSel((x) => (x.includes(name) ? x.filter((k) => k !== name) : [...x, name]));
  const toggleMany = (names: string[]) =>
    setSel((x) => (names.every((n) => x.includes(n)) ? x.filter((k) => !names.includes(k)) : [...new Set([...x, ...names])]));

  const addCustom = async () => {
    const v = (await ui.prompt('Tên nhóm hàng mới', 'Nhập tên khu vực/nhóm hàng muốn thêm', 'Tên nhóm hàng', 'Thêm'))?.trim();
    if (!v) return;
    if (!DEFAULT_INVENTORY_AREAS.includes(v) && !customs.includes(v)) setCustoms((x) => [...x, v]);
    if (!sel.includes(v)) setSel((x) => [...x, v]);
  };

  const allDefaults = DEFAULT_INVENTORY_AREAS;
  const allOn = allDefaults.every((n) => sel.includes(n));

  return (
    <>
      <SheetHead
        title={title}
        onCancel={close}
        doneLabel={`${doneLabel}${sel.length ? ` (${sel.length})` : ''}`}
        doneDisabled={!sel.length}
        busy={busy}
        onDone={async () => {
          setBusy(true);
          try {
            await onDone(sel);
            close();
          } finally {
            setBusy(false);
          }
        }}
      />
      <div className="sheet-body">
        <div style={{ padding: '4px 16px 0' }}>
          <SearchBar value={q} onChange={setQ} placeholder="Tìm nhóm hàng kiểm kê" />
        </div>
        <div className="pick-groups">
          <button type="button" className={`chip${allOn ? ' on' : ''}`} onClick={() => toggleMany(allDefaults)}>
            {allOn ? 'Bỏ chọn tất cả' : `Chọn tất cả (${allDefaults.length})`}
          </button>
          {allowCustom && (
            <button type="button" className="chip" onClick={() => void addCustom()}>
              + Tạo mới
            </button>
          )}
        </div>

        {customs.length > 0 && (
          <Section title="Nhóm hàng vừa tạo" small>
            <Group>
              {customs
                .filter((n) => !q.trim() || matches(n, q))
                .map((name) => (
                  <button key={name} type="button" className="cell" onClick={() => toggle(name)} style={{ ['--sep-inset' as string]: '54px' }}>
                    <Check on={sel.includes(name)} />
                    <div className="cell-body">
                      <div className="cell-title">{name}</div>
                      <div className="cell-sub">Tuỳ chỉnh</div>
                    </div>
                  </button>
                ))}
            </Group>
          </Section>
        )}

        {DEFAULT_INVENTORY_TEMPLATES.map((tpl) => {
          const items = tpl.areas.filter((n) => !q.trim() || matches(n, q));
          if (!items.length) return null;
          const groupOn = items.every((n) => sel.includes(n));
          return (
            <Section
              key={tpl.id}
              title={tpl.title}
              small
              action={groupOn ? 'Bỏ tuần' : 'Chọn tuần'}
              onAction={() => toggleMany(items)}
            >
              <Group>
                {items.map((name) => {
                  const has = takenSet.has(name.toLowerCase());
                  return (
                    <button key={name} type="button" className="cell" onClick={() => toggle(name)} style={{ ['--sep-inset' as string]: '54px' }}>
                      <Check on={sel.includes(name)} />
                      <div className="cell-body">
                        <div className="cell-title">{name}</div>
                        {has && <div className="cell-sub">Đã có</div>}
                      </div>
                    </button>
                  );
                })}
              </Group>
            </Section>
          );
        })}
      </div>
    </>
  );
}

function DefaultInventoryAreasPicker({ close }: { close: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const store = s.store!;
  const existing = d.inventoryAreas.map((a) => a.name);
  const existingSet = new Set(existing.map((x) => x.trim().toLowerCase()));

  return (
    <InventoryNamePicker
      title="Danh mục Kiểm kê mặc định"
      taken={existing}
      doneLabel="Thêm"
      close={close}
      onDone={async (names) => {
        const toAdd = names.filter((n) => !existingSet.has(n.trim().toLowerCase()));
        let order = d.inventoryAreas.length;
        for (const name of toAdd) {
          await saveInventoryArea({ storeCode: store.code, name, ownerUids: [], order: order++ });
        }
        ui.toast({
          text: toAdd.length ? `Đã thêm ${toAdd.length} khu vực Kiểm kê` : 'Các khu vực đã chọn đều đã tồn tại',
          icon: 'check',
          color: 'green',
        });
      }}
    />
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

  const pickOwners = () => pickInvOwners(ui, d.active, a);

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
              if (await confirmDeleteInvArea(ui, a)) nav.pop();
            }}
          />
        </Group>
      </Section>
    </Page>
  );
}
