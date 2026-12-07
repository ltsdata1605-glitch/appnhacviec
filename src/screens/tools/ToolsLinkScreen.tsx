// Giao việc cho app Tools (máy kho, thu ngân): quản lý tạo việc, huỷ việc và ghép nối máy. Chỉ quản lý của kho thấy màn này.
import { useEffect, useMemo, useState } from 'react';
import { useSession, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useUI, SheetHead } from '../../ui/Overlay';
import { Cell, Empty, Group, Section, Segmented, SwipeRow, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { vnDate, vnTime } from '../../lib/time';
import { cancelToolsTask, createToolsTask, issueToolsPairCode, revokeToolsDevice, type ToolsDevice, type ToolsTask } from '../../lib/toolsLink';

const PRIORITY_NAME: Record<ToolsTask['priority'], string> = { normal: 'Thường', important: 'Quan trọng', urgent: 'Khẩn' };
const when = (ms: number) => `${vnTime(ms)} ${new Date(ms).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' })}`;
const DONE_SHOWN = 15;

export function ToolsLinkScreen() {
  const s = useSession();
  const ui = useUI();
  const tasks = useWatch<ToolsTask>('toolsTasks', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const devices = useWatch<ToolsDevice>('toolsDevices', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);

  const open = useMemo(() => tasks.data.filter((t) => t.status === 'open').sort((a, b) => a.dueAt - b.dueAt), [tasks.data]);
  const closed = useMemo(
    () => tasks.data.filter((t) => t.status !== 'open').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, DONE_SHOWN),
    [tasks.data],
  );

  const compose = () => ui.sheet((close) => <ToolsTaskEditor close={close} />);

  const pair = () => ui.sheet((close) => <PairSheet close={close} />);

  const cancel = async (t: ToolsTask) => {
    if (!(await ui.confirm(`Huỷ việc “${t.title}”?`, 'Máy Tools sẽ bỏ việc này ở lần đồng bộ sau.', 'Huỷ việc', true))) return;
    try {
      await cancelToolsTask(t.id);
    } catch (e) {
      ui.toast({ text: errorText(e), icon: 'xmark', color: 'red' });
    }
  };

  const revoke = async (d: ToolsDevice) => {
    if (!(await ui.confirm(`Thu hồi máy “${d.deviceName || 'Tools'}”?`, 'Máy này mất quyền nhận việc ngay, phải ghép nối lại.', 'Thu hồi', true))) return;
    try {
      await revokeToolsDevice(d.id);
    } catch (e) {
      ui.toast({ text: errorText(e), icon: 'xmark', color: 'red' });
    }
  };

  return (
    <Page
      title="Giao việc cho Tools"
      large={false}
      right={
        <button className="glass-btn icon prominent" aria-label="Giao việc mới" onClick={compose}>
          <Icon name="plus" size={22} stroke={2.4} />
        </button>
      }
    >
      {tasks.loading ? (
        <SkeletonList rows={3} />
      ) : (
        <>
          <Section title="Việc đang giao" footer="Việc gửi cho mọi máy Tools của kho. Máy nào bấm Đã xong thì việc chuyển sang mục bên dưới.">
            {open.length ? (
              <Group cards>
                {open.map((t) => (
                  <SwipeRow key={t.id} actions={[{ label: 'Huỷ', icon: 'trash', color: 'red', onClick: () => cancel(t) }]}>
                    <Cell
                      icon="checklist"
                      iconColor={t.priority === 'urgent' ? 'red' : t.priority === 'important' ? 'orange' : 'blue'}
                      title={t.title}
                      sub={[`Hạn ${when(t.dueAt)}`, PRIORITY_NAME[t.priority], t.department].filter(Boolean).join(' · ')}
                      detail={t.note ? 'Có ghi chú' : undefined}
                    />
                  </SwipeRow>
                ))}
              </Group>
            ) : (
              <Empty icon="checklist" title="Chưa có việc nào" text="Bấm + để giao việc cho các máy Tools của kho." />
            )}
          </Section>

          {closed.length > 0 && (
            <Section title="Gần đây">
              <Group cards>
                {closed.map((t) => (
                  <Cell
                    key={t.id}
                    icon={t.status === 'done' ? 'check' : 'xmark'}
                    iconColor={t.status === 'done' ? 'green' : 'gray'}
                    title={t.title}
                    sub={
                      t.status === 'done'
                        ? `Xong ${t.doneAt ? when(t.doneAt) : ''}${t.doneByName ? ` · ${t.doneByName}` : ''}`
                        : 'Đã huỷ'
                    }
                  />
                ))}
              </Group>
            </Section>
          )}

          <Section
            title="Máy Tools"
            footer="Mỗi máy ghép nối bằng mã một lần trong app Tools. Mã hết hạn sau 10 phút. Thu hồi để máy mất quyền nhận việc."
          >
            <Group cards>
              <Cell icon="link" iconColor="indigo" title="Ghép nối máy mới" sub="Tạo mã để nhập vào app Tools" chevron onClick={pair} />
              {devices.data.map((d) => (
                <SwipeRow key={d.id} actions={[{ label: 'Thu hồi', icon: 'trash', color: 'red', onClick: () => revoke(d) }]}>
                  <Cell
                    icon="display"
                    iconColor="green"
                    title={d.deviceName || 'Máy Tools'}
                    sub={[d.pairedByName ? `Ghép nối bởi ${d.pairedByName}` : null, d.lastSeen ? `Lần cuối ${when(d.lastSeen)}` : null].filter(Boolean).join(' · ')}
                  />
                </SwipeRow>
              ))}
            </Group>
          </Section>
        </>
      )}
    </Page>
  );
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Có lỗi, thử lại sau';
}

function ToolsTaskEditor({ close }: { close: () => void }) {
  const ui = useUI();
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(() => vnDate(Date.now() + 86_400_000));
  const [time, setTime] = useState('17:00');
  const [priority, setPriority] = useState<ToolsTask['priority']>('normal');
  const [department, setDepartment] = useState('');
  const [busy, setBusy] = useState(false);

  const dueAt = Date.parse(`${date}T${time}:00+07:00`);
  const valid = title.trim().length >= 2 && Number.isFinite(dueAt);

  const save = async () => {
    setBusy(true);
    try {
      await createToolsTask({ title: title.trim(), note: note.trim(), dueAt, priority, department: department.trim() });
      ui.toast({ text: 'Đã giao việc cho các máy Tools', icon: 'check', color: 'green' });
      close();
    } catch (e) {
      ui.toast({ text: errorText(e), icon: 'xmark', color: 'red' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SheetHead title="Giao việc cho Tools" onCancel={close} onDone={save} doneLabel="Giao" doneDisabled={!valid} busy={busy} />
      <div className="sheet-body">
        <Section>
          <Group>
            <div style={{ padding: 12 }}>
              <input className="textarea" style={{ minHeight: 0, height: 54, fontWeight: 600 }} placeholder="Tên việc" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </div>
            <div style={{ padding: 12 }}>
              <textarea className="textarea" style={{ minHeight: 80 }} placeholder="Ghi chú (tuỳ chọn)" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </Group>
        </Section>
        <Section title="Hạn hoàn tất">
          <Group>
            <div style={{ padding: 12, display: 'flex', gap: 8 }}>
              <input type="date" value={date} min={vnDate()} onChange={(e) => setDate(e.target.value)} />
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </Group>
        </Section>
        <Section title="Mức ưu tiên">
          <Segmented
            value={priority}
            onChange={setPriority}
            options={(Object.keys(PRIORITY_NAME) as ToolsTask['priority'][]).map((value) => ({ value, label: PRIORITY_NAME[value] }))}
          />
        </Section>
        <Section title="Bộ phận" footer="Ghi tên bộ phận để máy có bộ phận đó nhận việc (ví dụ Kho, Thu ngân). Để trống là mọi máy đều nhận.">
          <Group>
            <div style={{ padding: 12 }}>
              <input placeholder="Ví dụ: Kho" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </div>
          </Group>
        </Section>
      </div>
    </>
  );
}

function PairSheet({ close }: { close: () => void }) {
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    issueToolsPairCode()
      .then((res) => alive && setCode(res))
      .catch((e: unknown) => alive && setFailed(errorText(e)));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <>
      <SheetHead title="Ghép nối máy Tools" onCancel={close} onDone={close} doneLabel="Xong" />
      <div className="sheet-body">
        {failed ? (
          <Empty icon="xmark" title="Không tạo được mã" text={failed} />
        ) : !code ? (
          <SkeletonList rows={1} />
        ) : (
          <Section footer="Trên máy Tools: mở Nhắc việc, chọn Ghép nối với app Nhắc việc, nhập mã này trong vòng 10 phút. Mã chỉ dùng được một lần.">
            <Group>
              <div style={{ padding: 20, textAlign: 'center' }}>
                <div style={{ fontFamily: 'monospace', fontSize: 34, fontWeight: 800, letterSpacing: 4 }}>{code.code}</div>
                <div style={{ marginTop: 8, opacity: 0.7 }}>Hết hạn lúc {vnTime(code.expiresAt)}</div>
              </div>
            </Group>
          </Section>
        )}
      </div>
    </>
  );
}
