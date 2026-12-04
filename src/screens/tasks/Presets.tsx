// Mẫu việc hay dùng (không lặp lại): chạm để giao ngay với người nhận, hạn, nhãn, checklist điền sẵn.
import { useMemo } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Cell, Empty, Group, Section, SwipeRow, SkeletonList } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { ROLE_LABEL } from '../../lib/constants';
import { deletePreset } from '../../lib/actions';
import { dueChoices } from '../../lib/quickTask';
import { rolesOf } from '../../lib/tasks';
import { TaskEditor } from './TaskEditor';
import type { TaskPreset } from '../../lib/types';

const DUE_LABEL: Record<string, string> = Object.fromEntries(dueChoices(Date.UTC(2026, 0, 1, 0, 0)).map((c) => [c.key, c.label]));

export function presetSummary(p: TaskPreset, nameOf: (uid: string) => string): string {
  const who =
    p.scope === 'personal'
      ? (p.assigneeUids || []).length
        ? (p.assigneeUids || []).map(nameOf).join(', ')
        : 'Chọn người khi giao'
      : p.scope === 'role' && rolesOf(p).length
        ? rolesOf(p).map((r) => ROLE_LABEL[r]).join(' + ')
        : p.scope === 'brand'
          ? `PG ${p.brand}`
          : 'Toàn siêu thị';
  const due = p.dueKey ? DUE_LABEL[p.dueKey] || p.dueKey : null;
  return [who, due, p.label, p.checklist.length ? `${p.checklist.length} bước` : null].filter(Boolean).join(' · ');
}

export function PresetsScreen() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const canEdit = s.can('assign');
  const w = useWatch<TaskPreset>('taskPresets', s.storeCode ? [['storeCode', '==', s.storeCode]] : null);
  const list = useMemo(() => [...w.data].sort((a, b) => (b.uses || 0) - (a.uses || 0) || a.title.localeCompare(b.title, 'vi')), [w.data]);

  const use = (p: TaskPreset) => ui.sheet((close) => <TaskEditor close={close} preset={{ ...p, presetId: p.id }} />);
  const compose = () => ui.sheet((close) => <TaskEditor close={close} />);

  return (
    <Page
      title="Mẫu việc hay dùng"
      large={false}
      right={
        canEdit ? (
          <button className="glass-btn icon prominent" aria-label="Tạo mẫu" onClick={compose}>
            <Icon name="plus" size={22} stroke={2.4} />
          </button>
        ) : undefined
      }
    >
      {w.loading ? (
        <SkeletonList rows={3} />
      ) : list.length ? (
        <Section footer={canEdit ? 'Chạm để giao ngay. Vuốt sang trái để xoá mẫu. Tạo mẫu: giao việc như thường rồi chọn "Lưu thành mẫu việc hay dùng".' : 'Chạm để giao ngay.'}>
          <Group cards>
            {list.map((p) => (
              <SwipeRow
                key={p.id}
                actions={
                  canEdit
                    ? [
                        {
                          label: 'Xoá',
                          icon: 'trash',
                          color: 'red',
                          onClick: async () => {
                            if (await ui.confirm(`Xoá mẫu “${p.title}”?`, undefined, 'Xoá', true)) await deletePreset(p.id);
                          },
                        },
                      ]
                    : []
                }
              >
                <Cell
                  icon="star"
                  iconColor="indigo"
                  title={p.title}
                  sub={presetSummary(p, d.nameOf)}
                  detail={p.uses ? `${p.uses} lần` : undefined}
                  chevron
                  onClick={() => use(p)}
                />
              </SwipeRow>
            ))}
          </Group>
        </Section>
      ) : (
        <Empty
          icon="star"
          title="Chưa có mẫu việc"
          text={canEdit ? 'Giao việc như thường rồi chọn "Lưu thành mẫu việc hay dùng". Lần sau chạm vào mẫu là giao xong.' : 'Quản lý chưa tạo mẫu việc nào.'}
        />
      )}
    </Page>
  );
}
