import { useRef, useState } from 'react';
import { useDoc, useSession, useStoreData } from '../../state/session';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Avatar, Cell, Group, Pill, Section } from '../../ui/controls';
import { api } from '../../lib/backend';
import { addLeave, cancelTransfer, requestTransfer, saveErrorText, updateMyProfile, uploadAvatar } from '../../lib/actions';
import { compressImageFile } from '../../lib/image';
import { Icon } from '../../ui/Icon';
import { APP_NAME } from '../../lib/constants';
import { CHAIN_LABEL } from '../../lib/criteria';
import { InstallGuide, isIOS, isStandalone, roleLine, useActor } from '../shared';
import { LeaveSheet } from '../people/Leaves';
import { birthText, cleanPhone, validBirth, validPhone } from '../../lib/contact';
import { ContactForm } from './ContactForm';
import { contactItems, runContact } from './contactActions';
import { LineLinkSheet } from '../linebot/LineBot';
import type { LineBotDoc } from '../../lib/lineBot';

export function ProfileSheet({ close, onScan }: { close: () => void; onScan: () => void }) {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const actor = useActor();
  const p = s.profile;
  // Kho đã kết nối Bot LINE thì hiện mục Liên kết LINE
  const lineBot = useDoc<LineBotDoc>('lineBots', s.storeCode);
  const [push, setPush] = useState(() => api().pushStatus());
  const viewingOther = s.isAdmin && p && s.storeCode !== p.storeCode;

  const enablePush = async () => {
    if (isIOS() && !isStandalone()) {
      ui.sheet((c) => <InstallGuide close={c} />);
      return;
    }
    const r = await api().enablePush(s.auth!.uid);
    setPush(api().pushStatus());
    if (r === 'granted') ui.toast({ text: 'Đã bật thông báo', icon: 'bell', color: 'green' });
    else if (r === 'denied') ui.alert({ title: 'Thông báo đang tắt', message: 'Vào Cài đặt › Thông báo › Nhắc việc để bật lại.' });
    else if (r === 'unsupported') ui.alert({ title: 'Chưa hỗ trợ', message: 'Hãy thêm app vào Màn hình chính rồi mở từ biểu tượng app.' });
    else ui.alert({ title: 'Chưa bật được', message: 'Thử lại sau ít phút.' });
  };

  const transfer = async () => {
    if (!p) return;
    if (p.transferTo) {
      if (await ui.confirm(`Huỷ yêu cầu chuyển sang kho ${p.transferTo}?`, undefined, 'Huỷ yêu cầu', true)) await cancelTransfer(p);
      return;
    }
    const code = await ui.prompt('Chuyển kho', p.role === 'manager' ? 'Admin sẽ duyệt yêu cầu chuyển kho của quản lý.' : 'Quản lý kho mới sẽ duyệt yêu cầu của bạn.', 'Mã kho mới', 'Gửi yêu cầu');
    if (!code?.trim()) return;
    try {
      await requestTransfer(p, code);
      ui.toast({ text: 'Đã gửi yêu cầu chuyển kho', icon: 'transfer', color: 'blue' });
    } catch (e) {
      ui.alert({ title: 'Chưa gửi được', message: (e as Error).message });
    }
  };

  const managers = d.active.filter((m) => m.role === 'manager' || m.permissions?.approve).map((m) => m.uid);

  // Tự đổi họ tên, ảnh đại diện (tài khoản đã được duyệt)
  const canEditSelf = !!p && p.status === 'active' && p.uid === s.auth?.uid;
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const editName = async () => {
    if (!p) return;
    const v = await ui.prompt('Họ và tên', 'Tên này hiện với mọi người trong kho.', 'Ví dụ: Phùng Minh Lâm', 'Lưu', p.fullName);
    if (v === null) return;
    if (v.trim().split(/\s+/).length < 2) {
      ui.alert({ title: 'Nhập đủ họ và tên', message: 'Ít nhất 2 chữ, ví dụ: Phùng Minh Lâm.' });
      return;
    }
    try {
      await updateMyProfile(p.uid, { fullName: v });
      ui.toast({ text: 'Đã đổi tên', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
    }
  };
  const onPhoto = async (f: File | undefined) => {
    if (!f || !p) return;
    setUploading(true);
    try {
      const { blob } = await compressImageFile(f, 512);
      await uploadAvatar(p.uid, blob);
      ui.toast({ text: 'Đã đổi ảnh đại diện', icon: 'check', color: 'green' });
    } catch (e) {
      ui.alert({ title: 'Chưa đổi được ảnh', message: saveErrorText(e) });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  const editPhoto = async () => {
    if (!p) return;
    const google = s.auth?.photoURL;
    const v = await ui.actions(
      [
        { label: 'Chọn ảnh mới', value: 'pick', icon: 'photo' },
        ...(google && google !== p.photoURL ? [{ label: 'Dùng ảnh tài khoản Google', value: 'google', icon: 'person' as const }] : []),
        ...(p.photoURL ? [{ label: 'Bỏ ảnh (dùng chữ cái tên)', value: 'none', icon: 'xmark' as const, destructive: true }] : []),
      ],
      'Ảnh đại diện',
    );
    if (v === 'pick') fileRef.current?.click();
    else if (v === 'google' || v === 'none') {
      try {
        await updateMyProfile(p.uid, { photoURL: v === 'google' ? google || '' : '' });
        ui.toast({ text: 'Đã đổi ảnh đại diện', icon: 'check', color: 'green' });
      } catch (e) {
        ui.alert({ title: 'Chưa lưu được', message: saveErrorText(e) });
      }
    }
  };

  // Số điện thoại, ngày sinh: tự sửa; người khác thì chạm để gọi / nhắn Zalo
  const editContact = () => p && ui.sheet((c) => <ContactForm profile={p} close={c} />);
  const contactOther = async () => {
    if (!p) return;
    const v = await ui.actions(contactItems([p.uid], d.byUid), p.fullName);
    runContact(v, d.byUid);
  };
  const showBirth = !!p && validBirth(p.birthDate || '') && (canEditSelf || s.isManager);

  return (
    <>
      <SheetHead title="Tài khoản" onCancel={close} />
      <div className="sheet-body">
        <div className="center" style={{ padding: '4px 20px 0' }}>
          {canEditSelf ? (
            <button className="avatar-edit" onClick={editPhoto} aria-label="Đổi ảnh đại diện" disabled={uploading}>
              <Avatar name={p!.fullName} src={p!.photoURL} size={84} />
              <span className="avatar-cam">{uploading ? <span className="spinner" style={{ width: 14, height: 14, borderTopColor: '#fff' }} /> : <Icon name="camera" size={15} stroke={2.2} />}</span>
            </button>
          ) : (
            <div style={{ display: 'inline-block' }}>
              <Avatar name={p?.fullName || s.auth?.displayName || '?'} src={p?.photoURL || s.auth?.photoURL} size={84} />
            </div>
          )}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
          {canEditSelf ? (
            <button className="name-edit t-title2 mt8" onClick={editName} aria-label="Đổi họ tên">
              {p!.fullName}
              <Icon name="pencil" size={16} stroke={2.2} className="tint" />
            </button>
          ) : (
            <div className="t-title2 mt8">{p?.fullName || s.auth?.displayName}</div>
          )}
          <div className="t-sub c2">{p ? roleLine(p) : 'Admin'}</div>
          <div className="t-foot c3">{s.auth?.email}</div>
        </div>

        <Section>
          <Group>
            <Cell
              icon="phone"
              iconColor="green"
              title="Điện thoại / Zalo"
              sub={p?.phone && validPhone(p.phone) ? cleanPhone(p.phone) : 'Chưa có, bấm để cập nhật'}
              chevron={canEditSelf || !!p?.phone}
              onClick={canEditSelf ? editContact : p?.phone ? contactOther : undefined}
            />
            {(canEditSelf || showBirth) && (
              <Cell
                icon="calendar"
                iconColor="orange"
                title="Ngày sinh"
                sub={showBirth ? birthText(p!.birthDate) : 'Chưa có'}
                chevron={canEditSelf}
                onClick={canEditSelf ? editContact : undefined}
              />
            )}
          </Group>
        </Section>

        {viewingOther && (
          <Section>
            <div className="notice">
              <div className="grow t-sub">
                Đang xem kho <b>{s.storeCode}</b> với quyền Admin.
              </div>
              <button
                className="btn sm"
                onClick={() => {
                  s.setViewStore(null);
                  close();
                }}
              >
                Về kho của tôi
              </button>
            </div>
          </Section>
        )}

        <Section>
          <Group>
            <Cell icon="store" iconColor="blue" title={s.store?.name || 'Siêu thị'} sub={s.store ? `Kho ${s.store.code} · ${CHAIN_LABEL[s.store.chain]}` : undefined} />
            {s.isAdmin && <Cell icon="shieldCheck" iconColor="indigo" title="Quyền Admin" trailing={<Pill sm color="purple">Admin</Pill>} />}
          </Group>
        </Section>

        <Section title="Thông báo" small>
          <Group>
            <Cell
              icon="bell"
              iconColor="red"
              title="Thông báo & âm thanh"
              detail={push === 'granted' ? 'Đang bật' : push === 'denied' ? 'Đang tắt' : 'Chưa bật'}
              chevron
              onClick={async () => {
                const { NotifySettingsSheet } = await import('../notify/Notifications');
                ui.sheet((c) => <NotifySettingsSheet close={c} />);
              }}
            />
            {push !== 'granted' && push !== 'unsupported' && <Cell icon="bolt" iconColor="orange" title="Bật thông báo đẩy ngay" chevron onClick={enablePush} />}
            {isIOS() && !isStandalone() && <Cell icon="plusSquare" iconColor="blue" title="Cài app lên Màn hình chính" chevron onClick={() => ui.sheet((c) => <InstallGuide close={c} />)} />}
          </Group>
        </Section>

        <Section>
          <Group>
            <Cell icon="box" iconColor="blue" title="Quét & tạo mã QR / Barcode" sub="Quét mã, đếm số lượng, xuất Excel" chevron onClick={() => {
                close();
                onScan();
              }} />
            {lineBot.data?.connected && p?.status === 'active' && (
              <Cell icon="message" iconColor="green" title="Liên kết LINE" sub="Nhận nhắc yêu cầu từ nhóm LINE qua app" chevron onClick={() => ui.sheet((c) => <LineLinkSheet close={c} />)} />
            )}
          </Group>
        </Section>

        {p && p.status === 'active' && (
          <Section>
            <Group>
              <Cell icon="calendar" iconColor="orange" title="Xin nghỉ" chevron onClick={() => ui.sheet((c) => <LeaveSheet close={c} self onSave={(l) => addLeave(l, actor, managers)} />)} />
              <Cell
                icon="transfer"
                iconColor="purple"
                title="Chuyển kho"
                detail={p.transferTo ? `Chờ duyệt → ${p.transferTo}` : undefined}
                chevron
                onClick={transfer}
              />
            </Group>
          </Section>
        )}

        <Section footer={`${APP_NAME} · phiên bản 1.0${api().mode === 'demo' ? ' · dữ liệu mẫu' : ''}`}>
          <Group>
            {api().mode === 'demo' && (
              <Cell
                centered
                title="Khôi phục dữ liệu mẫu"
                onClick={async () => {
                  const { resetDemo } = await import('../../lib/demoBackend');
                  resetDemo();
                  location.reload();
                }}
              />
            )}
            <Cell
              destructive
              centered
              title="Đăng xuất"
              onClick={async () => {
                if (await ui.confirm('Đăng xuất?', undefined, 'Đăng xuất', true)) {
                  close();
                  await api().signOut();
                }
              }}
            />
          </Group>
        </Section>
      </div>
    </>
  );
}
