import { useMemo, useState } from 'react';
import { useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, SwipeRow, type SwipeAction } from '../../ui/controls';
import { CHAIN_LABEL, CHAIN_SHORT } from '../../lib/criteria';
import { relative } from '../../lib/time';
import { api } from '../../lib/backend';
import { approveTransfer, approveUser, createStore, rejectTransfer, rejectUser, saveErrorText } from '../../lib/actions';
import { storeCodeOf, strip } from '../../lib/text';
import { useActor } from '../shared';
import type { Chain, Store, UserProfile } from '../../lib/types';

const STORE_ROWS = 60;

export function AdminScreen() {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const managers = useWatch<UserProfile>('users', s.isAdmin ? [['role', '==', 'manager']] : null);
  const stores = useWatch<Store>('stores', s.isAdmin ? [] : null);
  const admins = useWatch<{ id: string; email: string }>('admins', s.isAdmin ? [] : null);

  const pending = managers.data.filter((m) => m.status === 'pending');
  const transfers = managers.data.filter((m) => m.status === 'active' && m.transferTo);
  const byStore = (code: string) => managers.data.filter((m) => m.storeCode === code && m.status === 'active');
  // Hàng nghìn kho: tìm theo mã kho, tên siêu thị hoặc tên quản lý; chỉ vẽ tối đa STORE_ROWS dòng một lúc
  const [q, setQ] = useState('');
  const storeRows = useMemo(() => {
    const key = strip(q.trim().toLowerCase());
    const sorted = [...stores.data].sort((a, b) => a.code.localeCompare(b.code));
    if (!key) return sorted;
    return sorted.filter((st) =>
      strip(`${st.code} ${st.name} ${byStore(st.code).map((m) => m.fullName).join(' ')}`.toLowerCase()).includes(key),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, stores.data, managers.data]);

  const onPending = async (u: UserProfile) => {
    const v = await ui.actions(
      [
        { label: u.chain ? `Duyệt & tạo kho ${u.storeCode}` : `Duyệt quản lý kho ${u.storeCode}`, value: 'ok', icon: 'check' },
        { label: 'Từ chối', value: 'no', icon: 'xmark', destructive: true },
      ],
      `${u.fullName} · ${u.userCode || ''}${u.chain ? ` · kho mới ${CHAIN_SHORT[u.chain]}` : ''}`,
    );
    if (v) await decide(u, v === 'ok');
  };

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      ui.alert({ title: 'Chưa thực hiện được', message: saveErrorText(e) });
    }
  };
  const decide = (u: UserProfile, ok: boolean) =>
    run(async () => {
      if (ok) {
        await approveUser(u, actor);
        ui.toast({ text: 'Đã duyệt quản lý', icon: 'check', color: 'green' });
        return;
      }
      const r = await ui.prompt('Lý do từ chối', undefined, 'Lý do', 'Từ chối');
      if (r !== null) await rejectUser(u, actor, r);
    });
  const decideTransfer = (u: UserProfile, ok: boolean) => run(() => (ok ? approveTransfer(u, actor) : rejectTransfer(u, actor)));
  const yesNo = (onDone: (ok: boolean) => void): SwipeAction[] => [
    { label: 'Duyệt', icon: 'check', color: 'green', onClick: () => onDone(true) },
    { label: 'Từ chối', icon: 'xmark', color: 'red', onClick: () => onDone(false) },
  ];
  const viewStore = (st: Store) => {
    s.setViewStore(st.code);
    ui.toast({ text: `Đang xem kho ${st.code}`, icon: 'eye', color: 'blue' });
  };

  const onStore = async (st: Store) => {
    const v = await ui.actions(
      [
        { label: 'Xem kho này', value: 'view', icon: 'eye' },
        { label: `Chuỗi: ${CHAIN_LABEL[st.chain]}`, value: 'chain', icon: 'store' },
      ],
      `${st.name} · Kho ${st.code}`,
    );
    if (v === 'view') viewStore(st);
    if (v === 'chain') {
      const c = await ui.actions((Object.keys(CHAIN_LABEL) as Chain[]).map((k) => ({ label: CHAIN_LABEL[k], value: k })), 'Chuỗi');
      if (c) await api().update('stores', st.code, { chain: c });
    }
  };

  const newStore = async () => {
    const code = await ui.prompt('Mã kho mới', undefined, 'Ví dụ: 1234', 'Tiếp');
    if (!code?.trim()) return;
    const c = storeCodeOf(code);
    if (await api().get('stores', c)) {
      ui.alert({ title: 'Mã kho đã tồn tại' });
      return;
    }
    const name = await ui.prompt('Tên siêu thị', undefined, 'Ví dụ: ĐMX Quận 7', 'Tiếp');
    if (!name?.trim()) return;
    const chain = await ui.actions((Object.keys(CHAIN_LABEL) as Chain[]).map((k) => ({ label: CHAIN_LABEL[k], value: k })), 'Chuỗi');
    if (!chain) return;
    await createStore(c, name, chain as Chain);
    ui.toast({ text: `Đã tạo kho ${c}`, icon: 'check', color: 'green' });
  };

  const addAdmin = async () => {
    const email = await ui.prompt('Thêm Admin', 'Nhập Gmail của người được cấp quyền Admin.', 'ten@gmail.com', 'Thêm');
    if (!email?.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())) return;
    const e = email.trim().toLowerCase();
    await api().set('admins', e, { email: e, addedBy: actor.uid, addedAt: Date.now() });
  };

  if (!s.isAdmin) return <Page title="Quản trị" large={false}><Empty icon="lock" title="Chỉ dành cho Admin" /></Page>;

  return (
    <Page title="Quản trị hệ thống" large={false}>
      <Section title="Quản lý chờ duyệt" small>
        <Group>
          {pending.length ? (
            pending.map((u) => (
              <SwipeRow key={u.uid} actions={yesNo((ok) => void decide(u, ok))}>
                <Cell
                  leading={<Avatar name={u.fullName} src={u.photoURL} size={40} />}
                  sepInset={68}
                  title={u.fullName}
                  sub={`Kho ${u.storeCode}${u.chain ? ` (mới · ${CHAIN_SHORT[u.chain]})` : ''} · ${relative(u.createdAt)}`}
                  trailing={<Pill sm color="blue">Duyệt</Pill>}
                  onClick={() => onPending(u)}
                />
              </SwipeRow>
            ))
          ) : (
            <Cell title={<span className="c2">Không có yêu cầu</span>} />
          )}
          {transfers.map((u) => (
            <SwipeRow key={`t-${u.uid}`} actions={yesNo((ok) => void decideTransfer(u, ok))}>
              <Cell
                leading={<Avatar name={u.fullName} src={u.photoURL} size={40} />}
                sepInset={68}
                title={u.fullName}
                sub={`Quản lý xin chuyển kho ${u.storeCode} → ${u.transferTo}`}
                trailing={<Pill sm color="purple">Chuyển kho</Pill>}
                onClick={async () => {
                  const v = await ui.actions(
                    [
                      { label: 'Duyệt chuyển kho', value: 'ok', icon: 'check' },
                      { label: 'Từ chối', value: 'no', icon: 'xmark', destructive: true },
                    ],
                    u.fullName,
                  );
                  if (v) await decideTransfer(u, v === 'ok');
                }}
              />
            </SwipeRow>
          ))}
        </Group>
      </Section>

      <Section
        title={`Danh sách kho (${stores.data.length})`}
        small
        action="Thêm kho"
        onAction={newStore}
        footer={storeRows.length > STORE_ROWS ? `Đang hiện ${STORE_ROWS}/${storeRows.length} kho. Gõ mã kho, tên siêu thị hoặc tên quản lý để tìm.` : undefined}
      >
        {stores.data.length > 8 && <SearchBar value={q} onChange={setQ} placeholder="Tìm mã kho, tên siêu thị, quản lý" />}
        {stores.data.length && !storeRows.length ? (
          <div className="card t-sub c2">Không có kho khớp “{q.trim()}”.</div>
        ) : stores.data.length ? (
          <Group>
            {storeRows
              .slice(0, STORE_ROWS)
              .map((st) => {
                const mg = byStore(st.code);
                return (
                  <SwipeRow key={st.code} actions={st.code === s.storeCode ? [] : [{ label: 'Xem kho', icon: 'eye', color: 'blue', onClick: () => viewStore(st) }]}>
                    <Cell
                      icon="store"
                      iconColor={st.code === s.storeCode ? 'green' : 'blue'}
                      title={`${st.code} · ${st.name}`}
                      sub={`${CHAIN_SHORT[st.chain]} · ${mg.length ? mg.map((m) => m.fullName).join(', ') : 'Chưa có quản lý'}`}
                      trailing={st.code === s.storeCode ? <Pill sm color="green">Đang xem</Pill> : undefined}
                      chevron
                      onClick={() => onStore(st)}
                    />
                  </SwipeRow>
                );
              })}
          </Group>
        ) : (
          <div className="card t-sub c2">Chưa có kho.</div>
        )}
      </Section>

      <Section title="Admin" small action="Thêm" onAction={addAdmin} footer="Admin duyệt quản lý, tạo kho và xem được mọi kho.">
        <Group>
          {admins.data.map((a) => (
            <Cell key={a.id} icon="shieldCheck" iconColor="indigo" title={a.email || a.id} trailing={a.id === s.auth?.email.toLowerCase() ? <Pill sm>Bạn</Pill> : undefined} />
          ))}
        </Group>
      </Section>
    </Page>
  );
}
