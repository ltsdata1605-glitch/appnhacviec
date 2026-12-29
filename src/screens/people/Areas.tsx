import { useEffect, useRef, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Check, Empty, Group, Img, Pill, SearchBar, Section, SwipeRow, Switch, type SwipeAction } from '../../ui/controls';
import { matches } from '../../lib/text';
import { Icon } from '../../ui/Icon';
import { CHAIN_LABEL, CRITERIA, PRICE_CRITERIA_DEFAULT, priceTemplatesFor } from '../../lib/criteria';
import { api } from '../../lib/backend';
import { compressImageFile } from '../../lib/image';
import { deleteArea, saveArea, saveErrorText } from '../../lib/actions';
import { areaKind, areaOwners, areasOfKind, minPhotosOf, REPORT_META } from '../../lib/reports';
import { vnDate } from '../../lib/time';
import { PersonPicker } from '../shared';
import type { Area, ReportKind, UserProfile } from '../../lib/types';

type UIApi = ReturnType<typeof useUI>;

/** Chọn người phụ trách khu vực: 8NTTT một người, Thay giá nhiều người làm chung */
function pickAreaOwner(ui: UIApi, people: UserProfile[], a: Area) {
  const save = (p: Partial<Area>) => void saveArea({ id: a.id, storeCode: a.storeCode, ...p }).catch((e) => ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) }));
  const many = areaKind(a) === 'price';
  ui.sheet((c) => (
    <PersonPicker
      title={many ? 'Người phụ trách (chọn nhiều)' : 'Người phụ trách'}
      people={people}
      selected={many ? areaOwners(a) : a.ownerUid ? [a.ownerUid] : []}
      multi={many}
      allowNone
      close={c}
      onDone={(u) => save({ ...(many ? { ownerUids: u } : {}), ownerUid: u[0] || null, ownerSince: u.length ? (many && a.ownerSince) || vnDate() : null })}
    />
  ));
}

/** Xoá khu vực (hỏi trước). Trả true nếu đã xoá. */
async function confirmDeleteArea(ui: UIApi, a: Area): Promise<boolean> {
  if (!(await ui.confirm(`Xoá khu vực “${a.name}”?`, 'Báo cáo cũ vẫn được giữ. Nên dùng “Tạm dừng” nếu chỉ ngưng tạm thời.', 'Xoá', true))) return false;
  try {
    await deleteArea(a.id);
    return true;
  } catch (e) {
    ui.alert({ title: 'Chưa xoá được', message: saveErrorText(e) });
    return false;
  }
}

export function AreasScreen({ kind = '8nttt' }: { kind?: ReportKind }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const store = s.store!;
  const meta = REPORT_META[kind];
  const isPrice = kind === 'price';
  const areas = areasOfKind(d.areas, kind);
  const base8nttt = isPrice ? areasOfKind(d.areas, '8nttt').filter((a) => a.active) : [];
  const [q, setQ] = useState(''); // tìm theo tên khu vực hoặc người phụ trách
  const namesOf = (uids: string[]) => uids.map((u) => d.nameOf(u)).filter(Boolean).join(', ');
  const shown = q.trim() ? areas.filter((a) => matches(`${a.name} ${namesOf(areaOwners(a))} ${d.nameOf(a.backupUid)}`, q)) : areas;

  const add = async () => {
    const opts = isPrice
      ? [
          ...(base8nttt.length ? [{ label: 'Sao chép khu vực từ 8NTTT', value: 'copy8', icon: 'copy' }] : []),
          { label: `Thêm từ mẫu Thay giá ${CHAIN_LABEL[store.chain]}`, value: 'tpl', icon: 'tag' },
          { label: 'Khu vực tuỳ chỉnh', value: 'custom', icon: 'plus' },
        ]
      : [
          { label: `Thêm từ tiêu chí 8NTTT ${CHAIN_LABEL[store.chain]}`, value: 'tpl', icon: 'shieldCheck' },
          { label: 'Khu vực tuỳ chỉnh', value: 'custom', icon: 'plus' },
        ];
    const v = await ui.actions(opts, `Thêm ${meta.areasTitle.toLowerCase()}`);
    if (v === 'copy8') ui.sheet((c) => <CopyFrom8NtttPicker close={c} />);
    if (v === 'tpl') ui.sheet((c) => <TemplatePicker kind={kind} close={c} />);
    if (v === 'custom') {
      const name = await ui.prompt('Tên khu vực', isPrice ? 'Ví dụ: Line Tivi, Tủ Phone, Quầy Phụ kiện' : 'Ví dụ: Line Tivi Samsung, Quầy sim số', 'Tên khu vực', 'Tạo');
      if (name?.trim()) {
        const id = await saveArea({
          storeCode: store.code,
          kind,
          name: name.trim(),
          criteria: isPrice ? [...PRICE_CRITERIA_DEFAULT] : [],
          order: areas.length,
        });
        nav.push(<AreaEditScreen id={id} />);
      }
    }
  };

  const unassigned = areas.filter((a) => a.active && !areaOwners(a).length).length;

  const toggle = async (a: Area) => {
    try {
      await saveArea({ id: a.id, storeCode: a.storeCode, active: !a.active });
      ui.toast({ text: a.active ? `Đã tạm dừng ${a.name}` : `Đã bật lại ${a.name}`, icon: 'check', color: a.active ? 'orange' : 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };
  // Vuốt trái: phân công, tạm dừng / bật lại, xoá
  const swipe = (a: Area): SwipeAction[] => [
    { label: 'Giao', icon: 'person', color: 'blue', onClick: () => pickAreaOwner(ui, d.active, a) },
    { label: a.active ? 'Tạm dừng' : 'Bật lại', icon: a.active ? 'lock' : 'check', color: a.active ? 'orange' : 'green', onClick: () => void toggle(a) },
    { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void confirmDeleteArea(ui, a) },
  ];

  return (
    <Page
      title={meta.areasTitle}
      large={false}
      headerExtra={
        areas.length > 6 ? (
          <div style={{ padding: '6px 16px 0' }}>
            <SearchBar value={q} onChange={setQ} placeholder="Tìm khu vực hoặc người phụ trách" />
          </div>
        ) : undefined
      }
      right={
        <button className="glass-btn icon prominent" onClick={add} aria-label="Thêm khu vực">
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      {areas.length === 0 ? (
        <Empty
          icon={isPrice ? 'tag' : 'grid'}
          title={`Chưa có ${meta.areasTitle.toLowerCase()}`}
          text={
            isPrice
              ? 'Tạo nhanh các khu vực Thay giá từ danh sách 8NTTT hiện có hoặc mẫu gợi ý, sau đó phân công cho nhân viên báo cáo hằng ngày.'
              : `Tạo nhanh các khu vực từ bộ tiêu chí ${CHAIN_LABEL[store.chain]}, sau đó giao mỗi khu vực cho một nhân viên.`
          }
          action={
            <button className="btn" onClick={isPrice ? add : () => ui.sheet((c) => <TemplatePicker kind={kind} close={c} />)}>
              {isPrice ? 'Thêm khu vực Thay giá' : 'Thêm từ tiêu chí 8NTTT'}
            </button>
          }
        />
      ) : (
        <Section
          footer={
            unassigned
              ? `${unassigned} khu vực chưa có người phụ trách.`
              : isPrice
                ? 'Mỗi khu vực Thay giá có thể chọn nhiều người phụ trách làm chung. Người nào chụp sẽ đóng dấu tên người đó lên ảnh.'
                : 'Khi người phụ trách báo nghỉ, khu vực tự hiển thị “Off Phép” và không tính vào báo cáo ngày đó.'
          }
        >
          <Group>
            {shown.map((a) => {
              const owners = areaOwners(a);
              const first = owners[0];
              const ownerText = owners.length > 1 ? `${owners.length} người · ${namesOf(owners)}` : first ? d.nameOf(first) : '';
              return (
                <SwipeRow key={a.id} actions={swipe(a)}>
                  <Cell
                    leading={
                      first ? (
                        <Avatar name={d.nameOf(first)} src={d.byUid(first)?.photoURL} size={38} />
                      ) : (
                        <span className="avatar" style={{ width: 38, height: 38, background: 'var(--fill-3)', color: 'var(--label-3)' }}>
                          <Icon name={isPrice ? 'people' : 'person'} size={20} />
                        </span>
                      )
                    }
                    sepInset={66}
                    title={<span className={a.active ? '' : 'c2'}>{a.name}</span>}
                    sub={owners.length ? `${ownerText}${isPrice && a.backupUid ? ` · Dự phòng: ${d.nameOf(a.backupUid)}` : ''}` : 'Chưa phân công'}
                    trailing={!a.active ? <Pill sm>Tạm dừng</Pill> : !owners.length ? <Pill sm color="red">Trống</Pill> : undefined}
                    chevron
                    onClick={() => nav.push(<AreaEditScreen id={a.id} />)}
                  />
                </SwipeRow>
              );
            })}
            {!shown.length && <div className="cell t-sub c2">Không có khu vực hoặc người phụ trách nào khớp “{q.trim()}”.</div>}
          </Group>
        </Section>
      )}
    </Page>
  );
}

function CopyFrom8NtttPicker({ close }: { close: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const store = s.store!;
  const existingNames = new Set(areasOfKind(d.areas, 'price').map((a) => a.name.toLowerCase()));
  const sources = areasOfKind(d.areas, '8nttt').filter((a) => a.active);
  const [sel, setSel] = useState<string[]>(sources.filter((a) => !existingNames.has(a.name.toLowerCase())).map((a) => a.id));
  const [keepOwners, setKeepOwners] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <SheetHead
        title="Sao chép từ 8NTTT"
        onCancel={close}
        doneLabel="Tạo"
        doneDisabled={!sel.length}
        busy={busy}
        onDone={async () => {
          setBusy(true);
          let order = areasOfKind(d.areas, 'price').length;
          for (const a of sources.filter((x) => sel.includes(x.id))) {
            await saveArea({
              storeCode: store.code,
              kind: 'price',
              name: a.name,
              criteria: [...PRICE_CRITERIA_DEFAULT],
              ownerUid: keepOwners ? a.ownerUid || null : null,
              ownerUids: keepOwners && a.ownerUid ? [a.ownerUid] : [],
              ownerSince: keepOwners && a.ownerUid ? vnDate() : null,
              backupUid: keepOwners ? a.backupUid || null : null,
              order: order++,
            });
          }
          ui.toast({ text: `Đã tạo ${sel.length} khu vực Thay giá`, icon: 'check', color: 'green' });
          close();
        }}
      />
      <div className="sheet-body">
        <Section>
          <Group>
            <Cell
              title="Giữ nguyên người phụ trách"
              sub="Sao chép cả người phụ trách và dự phòng từ 8NTTT"
              trailing={<Switch checked={keepOwners} onChange={setKeepOwners} label="Giữ nguyên người phụ trách" />}
            />
          </Group>
        </Section>
        <Section title="Khu vực 8NTTT hiện có" small footer="Mỗi khu vực tạo mới sẽ được gắn sẵn bộ tiêu chí Thay giá mặc định (có thể sửa lại sau).">
          <Group>
            {sources.map((a) => {
              const has = existingNames.has(a.name.toLowerCase());
              return (
                <button key={a.id} className="cell" onClick={() => setSel((x) => (x.includes(a.id) ? x.filter((k) => k !== a.id) : [...x, a.id]))} style={{ ['--sep-inset' as string]: '54px' }}>
                  <Check on={sel.includes(a.id)} />
                  <div className="cell-body">
                    <div className="cell-title">{a.name}</div>
                    <div className="cell-sub">
                      {a.ownerUid ? d.nameOf(a.ownerUid) : 'Chưa phân công'}
                      {has ? ' · đã có trong Thay giá' : ''}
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

function TemplatePicker({ kind = '8nttt', close }: { kind?: ReportKind; close: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const store = s.store!;
  const isPrice = kind === 'price';
  const curAreas = areasOfKind(d.areas, kind);
  const existing = new Set(curAreas.map((a) => a.templateKey));
  const groups = isPrice ? priceTemplatesFor(store.chain) : CRITERIA[store.chain];
  const [sel, setSel] = useState<string[]>(groups.filter((g) => !existing.has(`${store.chain}:${g.key}`)).map((g) => g.key));
  const [busy, setBusy] = useState(false);
  return (
    <>
      <SheetHead
        title={isPrice ? 'Mẫu khu vực Thay giá' : 'Tiêu chí 8NTTT'}
        onCancel={close}
        doneLabel="Thêm"
        doneDisabled={!sel.length}
        busy={busy}
        onDone={async () => {
          setBusy(true);
          let order = curAreas.length;
          for (const g of groups.filter((x) => sel.includes(x.key))) {
            await saveArea({ storeCode: store.code, kind, name: g.name, templateKey: `${store.chain}:${g.key}`, criteria: g.items, order: order++ });
          }
          ui.toast({ text: `Đã thêm ${sel.length} khu vực`, icon: 'check', color: 'green' });
          close();
        }}
      />
      <div className="sheet-body">
        <Section title={CHAIN_LABEL[store.chain]} small footer="Có thể thêm nhiều lần cùng một nhóm (ví dụ chia Gia dụng thành 2 line) bằng cách đổi tên sau khi thêm.">
          <Group>
            {groups.map((g) => {
              const has = existing.has(`${store.chain}:${g.key}`);
              return (
                <button key={g.key} className="cell" onClick={() => setSel((x) => (x.includes(g.key) ? x.filter((k) => k !== g.key) : [...x, g.key]))} style={{ ['--sep-inset' as string]: '54px' }}>
                  <Check on={sel.includes(g.key)} />
                  <div className="cell-body">
                    <div className="cell-title">{g.name}</div>
                    <div className="cell-sub">
                      {g.items.length} tiêu chí{has ? ' · đã có' : ''}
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

/** Tên gợi ý cho bản sao, không trùng tên đã có: "Tivi" → "Tivi 2", "Tivi 2" → "Tivi 3" */
export function copyName(name: string, taken: string[]): string {
  const m = name.match(/^(.*?)\s+(\d+)$/);
  const base = m ? m[1] : name;
  let n = m ? Number(m[2]) + 1 : 2;
  while (taken.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function AreaEditScreen({ id, pickOwner }: { id: string; pickOwner?: boolean }) {
  const s = useSession();
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const askedOwner = useRef(false);
  const pickRef = useRef<((f: 'ownerUid' | 'backupUid') => void) | null>(null);
  const a = d.areas.find((x) => x.id === id);
  // Vừa nhân bản: mở ngay danh sách chọn người phụ trách
  useEffect(() => {
    if (!pickOwner || !a || askedOwner.current) return;
    askedOwner.current = true;
    pickRef.current?.('ownerUid');
  });
  if (!a) return <Page title="Khu vực" large={false}><Empty icon="grid" title="Không tìm thấy" /></Page>;
  const store = s.store!;
  const kind = areaKind(a);
  const isPrice = kind === 'price';
  const owners = areaOwners(a);
  const sameKind = areasOfKind(d.areas, kind);
  const storeMin = minPhotosOf(store, kind);
  const patch = (p: Partial<Area>) => saveArea({ id: a.id, storeCode: a.storeCode, ...p });

  const pick = (field: 'ownerUid' | 'backupUid') => {
    if (field === 'ownerUid') {
      pickAreaOwner(ui, d.active, a);
      return;
    }
    ui.sheet((c) => (
      <PersonPicker title="Người dự phòng" people={d.active} selected={a.backupUid ? [a.backupUid] : []} allowNone close={c} onDone={(u) => patch({ backupUid: u[0] || null })} />
    ));
  };
  pickRef.current = pick;

  const editCriterion = async (i: number) => {
    const v = await ui.prompt('Sửa tiêu chí', undefined, '', 'Lưu', a.criteria[i]);
    if (v?.trim()) await patch({ criteria: a.criteria.map((x, k) => (k === i ? v.trim() : x)) });
  };

  /** Nhân bản: line mới cùng tiêu chí, số ảnh, ảnh chuẩn; chỉ cần đặt tên và chọn người phụ trách */
  const duplicate = async () => {
    const name = (
      await ui.prompt(
        'Nhân bản khu vực',
        `Tạo khu vực mới giống “${a.name}”: cùng ${a.criteria.length} tiêu chí, số ảnh tối thiểu và ảnh chuẩn. Đặt tên rồi chọn người phụ trách.`,
        'Tên khu vực mới',
        'Tạo',
        copyName(a.name, sameKind.map((x) => x.name)),
      )
    )?.trim();
    if (!name) return;
    // Xếp ngay sau khu vực gốc
    const idx = sameKind.findIndex((x) => x.id === a.id);
    const next = sameKind[idx + 1];
    const order = next ? (a.order + next.order) / 2 : a.order + 1;
    try {
      const newId = await saveArea({
        storeCode: a.storeCode,
        kind,
        name,
        criteria: [...a.criteria],
        order,
        active: true,
        minPhotos: a.minPhotos ?? null,
        refPhotoUrl: a.refPhotoUrl ?? null,
        ...(a.templateKey ? { templateKey: a.templateKey } : {}),
      });
      ui.toast({ text: `Đã tạo “${name}”`, icon: 'copy', color: 'green' });
      nav.push(<AreaEditScreen id={newId} pickOwner />);
    } catch (e) {
      ui.alert({ title: 'Chưa nhân bản được', message: saveErrorText(e) });
    }
  };

  const onRef = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    setUploading(true);
    try {
      const { blob } = await compressImageFile(f, 1400);
      const path = `areas/${store.code}/${a.id}_${Date.now()}.jpg`;
      const url = await api().upload(path, blob, 'image/jpeg');
      await patch({ refPhotoUrl: url });
    } finally {
      setUploading(false);
    }
  };

  return (
    <Page
      title={a.name}
      large={false}
      right={
        <button className="glass-btn" aria-label="Nhân bản khu vực" onClick={duplicate}>
          <Icon name="copy" size={18} />
          <span className="glass-label">Nhân bản</span>
        </button>
      }
    >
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
            detail={isPrice ? (owners.length ? `${owners.length} người` : 'Chưa chọn') : a.ownerUid ? d.nameOf(a.ownerUid) : 'Chưa chọn'}
            chevron
            onClick={() => pick('ownerUid')}
          />
          {isPrice && <Cell title="Người dự phòng" detail={a.backupUid ? d.nameOf(a.backupUid) : 'Không'} chevron onClick={() => pick('backupUid')} />}
          <Cell
            title="Số ảnh tối thiểu"
            detail={a.minPhotos ? `${a.minPhotos} ảnh` : `Mặc định (${storeMin})`}
            chevron
            onClick={async () => {
              const v = await ui.actions([{ label: `Theo cài đặt kho (${storeMin})`, value: '0' }, ...[1, 2, 3, 4, 5, 6].map((n) => ({ label: `${n} ảnh`, value: String(n) }))], 'Số ảnh tối thiểu');
              if (v !== null) patch({ minPhotos: Number(v) || null });
            }}
          />
          <Cell title="Đang áp dụng" trailing={<Switch checked={a.active} onChange={(v) => patch({ active: v })} label="Đang áp dụng" />} />
        </Group>
      </Section>

      {isPrice && (
        <Section
          title={`Nhóm phụ trách (${owners.length})`}
          small
          action="Chỉnh sửa"
          onAction={() => pick('ownerUid')}
          footer="Chọn nhiều người cùng phụ trách khu vực Thay giá. Người nào chụp báo cáo sẽ có tên và mã User đóng dấu trực tiếp trên ảnh."
        >
          <Group>
            {owners.length ? (
              owners.map((uid) => {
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
                        onClick={() => {
                          const next = owners.filter((x) => x !== uid);
                          void patch({ ownerUids: next, ownerUid: next[0] || null, ownerSince: next.length ? a.ownerSince || vnDate() : null });
                        }}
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
      )}

      <Section title="Ảnh chuẩn" small footer="Ảnh mẫu khu vực đạt chuẩn. Nhân viên có thể bật lớp ảnh chuẩn mờ khi chụp để căn đúng góc.">
        {a.refPhotoUrl ? (
          <div style={{ position: 'relative' }}>
            <div className="thumb" style={{ width: '100%', aspectRatio: '4/3', borderRadius: 22 }}>
              <Img src={a.refPhotoUrl} />
            </div>
            <button className="btn sm gray" style={{ position: 'absolute', right: 10, bottom: 10 }} onClick={() => fileRef.current?.click()}>
              Thay ảnh
            </button>
          </div>
        ) : (
          <Group>
            <Cell icon="photo" iconColor="teal" title={uploading ? 'Đang tải lên…' : 'Thêm ảnh chuẩn'} onClick={() => fileRef.current?.click()} trailing={uploading ? <span className="spinner" /> : undefined} />
          </Group>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onRef(e.target.files)} />
      </Section>

      <Section title={`Tiêu chí (${a.criteria.length})`} small action="Thêm" onAction={async () => {
        const v = await ui.prompt('Thêm tiêu chí', undefined, 'Nội dung tiêu chí', 'Thêm');
        if (v?.trim()) patch({ criteria: [...a.criteria, v.trim()] });
      }}>
        <Group>
          {a.criteria.map((c, i) => (
            <SwipeRow
              key={i}
              actions={[
                { label: 'Sửa', icon: 'pencil', color: 'blue', onClick: () => void editCriterion(i) },
                { label: 'Xoá', icon: 'trash', color: 'red', onClick: () => void patch({ criteria: a.criteria.filter((_, k) => k !== i) }) },
              ]}
            >
              <Cell
                leading={<span className="t-sub c2 tnum" style={{ width: 22 }}>{i + 1}.</span>}
                sepInset={50}
                title={<span className="t-sub">{c}</span>}
                style={{ alignItems: 'flex-start' }}
                onClick={async () => {
                  const v = await ui.actions(
                    [
                      { label: 'Sửa', value: 'edit', icon: 'pencil' },
                      { label: 'Xoá tiêu chí', value: 'del', icon: 'trash', destructive: true },
                    ],
                    c,
                  );
                  if (v === 'edit') await editCriterion(i);
                  if (v === 'del') patch({ criteria: a.criteria.filter((_, k) => k !== i) });
                }}
              />
            </SwipeRow>
          ))}
          {!a.criteria.length && <Cell title={<span className="c2">Chưa có tiêu chí</span>} />}
        </Group>
      </Section>

      <Section footer="Nhân bản: tạo line mới cùng tiêu chí, số ảnh và ảnh chuẩn; chỉ cần đổi tên và chọn người phụ trách.">
        <Group>
          <Cell icon="copy" iconColor="blue" title="Nhân bản khu vực" chevron onClick={duplicate} />
        </Group>
      </Section>

      <Section>
        <Group>
          <Cell
            destructive
            centered
            title="Xoá khu vực"
            onClick={async () => {
              if (await confirmDeleteArea(ui, a)) nav.pop();
            }}
          />
        </Group>
      </Section>
    </Page>
  );
}
