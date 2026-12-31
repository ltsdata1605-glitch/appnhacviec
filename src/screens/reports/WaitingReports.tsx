// Báo cáo hôm nay trên Tổng quan: một thẻ gọn (hoàn tất bao nhiêu, bao nhiêu chưa báo cáo, nút nhắc), bấm vào mới mở danh sách đầy đủ.
import { useMemo, useState } from 'react';
import { useSession, useStoreData } from '../../state/session';
import { useNav } from '../../ui/Nav';
import { Page } from '../../ui/Page';
import { useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Pill, SearchBar, Section, Segmented, SkeletonList, SwipeRow } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { vnTime } from '../../lib/time';
import { deadlineOf, failReason, isDoneToday, isRedo, REPORT_META, todayBoard, type AreaToday } from '../../lib/reports';
import { notify, saveErrorText } from '../../lib/actions';
import { matches } from '../../lib/text';
import { useActor } from '../shared';
import { useAreaSwipe } from './areaSwipe';
import { ReportDetailScreen } from './ReportDetail';
import type { ReportKind } from '../../lib/types';

/** Bảng báo cáo hôm nay của một loại, chia theo việc còn phải làm */
function useBoard(kind: ReportKind) {
  const s = useSession();
  const d = useStoreData();
  return useMemo(() => {
    const board = s.store ? todayBoard(d.areas, d.reports, s.store, d.leaves, kind) : [];
    const waiting = board.filter((x) => x.status === 'pending' || x.status === 'overdue');
    return {
      total: board.filter((x) => x.status !== 'none' && x.status !== 'leave').length,
      waiting,
      overdue: waiting.filter((x) => x.status === 'overdue').length,
      redo: board.filter(isRedo),
      done: board.filter(isDoneToday),
    };
  }, [d.areas, d.reports, d.leaves, s.store, kind]);
}

/** Nhắc mọi người chưa báo cáo (mỗi người một thông báo dù phụ trách nhiều khu vực) */
function useNudgeWaiting(kind: ReportKind) {
  const s = useSession();
  const ui = useUI();
  const actor = useActor();
  const meta = REPORT_META[kind];
  return async (waiting: AreaToday[]) => {
    const uids = [...new Set(waiting.flatMap((x) => x.responsibles).filter(Boolean))];
    if (!s.store || !uids.length) return;
    if (!(await ui.confirm(`Nhắc ${uids.length} người chưa báo cáo ${meta.name}?`, undefined, 'Gửi nhắc'))) return;
    try {
      await notify(uids, s.store.code, actor, {
        title: `Nhắc báo cáo ${meta.name}`,
        body: `${actor.name} nhắc bạn chụp báo cáo ${meta.name} trước ${deadlineOf(s.store, kind)}.`,
        link: meta.link,
        level: 'high',
      });
      ui.toast({ text: `Đã nhắc ${uids.length} người`, icon: 'bell', color: 'orange' });
    } catch (e) {
      ui.alert({ title: 'Chưa nhắc được', message: saveErrorText(e) });
    }
  };
}

/** Thẻ một loại báo cáo. Không hiện khi mọi khu vực đã báo cáo. */
export function WaitingReportsCard({ kind }: { kind: ReportKind }) {
  const s = useSession();
  const nav = useNav();
  const nudge = useNudgeWaiting(kind);
  const { total, waiting, overdue, redo, done } = useBoard(kind);
  const meta = REPORT_META[kind];
  if (!waiting.length) return null;
  return (
    <div className="card wr-card">
      <button className="wr-main" onClick={() => nav.push(<WaitingReportsScreen kind={kind} />)} aria-label={`${meta.name}: hoàn tất ${done.length}/${total}, chưa báo cáo ${waiting.length}. Xem danh sách`}>
        <span className="wr-head">
          <span className={`cell-icon bg-${kind === 'price' ? 'teal' : 'green'}`}>
            <Icon name={kind === 'price' ? 'tag' : 'camera'} size={19} stroke={2} />
          </span>
          <span className="grow t-headline">{meta.name}</span>
          <Pill sm color={overdue ? 'red' : 'blue'}>{overdue ? `Quá giờ ${deadlineOf(s.store, kind)}` : `Hạn ${deadlineOf(s.store, kind)}`}</Pill>
          <Icon name="chevronRight" size={16} stroke={2} className="c3" />
        </span>
        <span className="wr-nums">
          <span>
            <b className="c-green tnum">
              {done.length}
              <i>/{total}</i>
            </b>
            Hoàn tất
          </span>
          <span>
            <b className={`tnum ${overdue ? 'c-red' : 'tint'}`}>{waiting.length}</b>
            Chưa báo cáo
          </span>
          {redo.length > 0 && (
            <span>
              <b className="c-orange tnum">{redo.length}</b>
              Cần chụp lại
            </span>
          )}
        </span>
        <span className="wr-bar" aria-hidden="true">
          <span style={{ width: `${Math.round((done.length / (total || 1)) * 100)}%` }} />
        </span>
      </button>
      <button className="btn tinted block" onClick={() => nudge(waiting)}>
        <Icon name="bell" size={18} />
        Nhắc tất cả chưa báo cáo
      </button>
    </div>
  );
}

/** Dòng một khu vực: chưa báo cáo (chạm để nhắc), cần chụp lại (xem hoặc nhắc), đã xong (mở báo cáo) */
export function ReportAreaRow({ x, kind }: { x: AreaToday; kind: ReportKind }) {
  const d = useStoreData();
  const nav = useNav();
  const ui = useUI();
  const { swipe, nudge } = useAreaSwipe(kind);
  const meta = REPORT_META[kind];
  const open = () => nav.push(<ReportDetailScreen id={x.report!.id} />);
  const title = kind === 'price' ? `${x.area.name} · ${meta.name}` : x.area.name;

  if (x.report) {
    const r = x.report;
    const p = d.byUid(r.uid);
    const name = p?.fullName || r.userName;
    const redo = isRedo(x);
    return (
      <SwipeRow actions={swipe(x)}>
        <Cell
          leading={<Avatar name={name} src={p?.photoURL} size={38} />}
          sepInset={66}
          title={name}
          sub={redo ? `${x.area.name} · ${failReason(r)}` : `${x.area.name} · ${vnTime(r.submittedAt)}${x.status === 'late' ? ' · Trễ' : ''}`}
          trailing={redo ? <Pill sm color="red">Chụp lại</Pill> : r.review ? <Pill sm color="green">Đạt</Pill> : <Pill sm color="purple">Chờ chấm</Pill>}
          onClick={
            redo
              ? async () => {
                  const v = await ui.actions(
                    [
                      { label: 'Xem báo cáo', value: 'open', icon: 'photo' },
                      { label: `Nhắc ${name} chụp lại`, value: 'n', icon: 'bell' },
                    ],
                    title,
                  );
                  if (v === 'open') open();
                  if (v === 'n') await nudge(x);
                }
              : open
          }
        />
      </SwipeRow>
    );
  }

  const first = d.byUid(x.responsibles[0]);
  const team = x.responsibles.length > 1;
  return (
    <SwipeRow actions={swipe(x)}>
      <Cell
        leading={<Avatar name={first?.fullName || '?'} src={first?.photoURL} size={38} />}
        sepInset={66}
        title={team ? `${x.area.name} (${x.responsibles.length} người)` : first?.fullName || 'Chưa rõ'}
        sub={team ? x.responsibles.map((u) => d.nameOf(u)).filter(Boolean).join(', ') : x.area.name}
        trailing={<Pill sm color={x.status === 'overdue' ? 'red' : 'blue'}>{x.status === 'overdue' ? 'Quá giờ' : 'Chưa nộp'}</Pill>}
        onClick={async () => {
          const v = await ui.actions([{ label: team ? `Nhắc nhóm (${x.responsibles.length} người)` : `Nhắc ${first?.fullName || 'người phụ trách'}`, value: 'n', icon: 'bell' }], title);
          if (v) await nudge(x);
        }}
      />
    </SwipeRow>
  );
}

type Tab = 'waiting' | 'redo' | 'done';

/** Danh sách đầy đủ mở từ thẻ: chưa báo cáo, cần chụp lại, hoàn tất; tìm theo tên người hoặc khu vực */
export function WaitingReportsScreen({ kind }: { kind: ReportKind }) {
  const d = useStoreData();
  const nudge = useNudgeWaiting(kind);
  const board = useBoard(kind);
  const [tab, setTab] = useState<Tab>('waiting');
  const [q, setQ] = useState('');
  const { waiting, redo, done } = board;
  const list = board[tab].filter((x) => matches(`${x.area.name} ${[...x.responsibles, x.report?.uid || ''].map((u) => d.nameOf(u)).join(' ')} ${x.report?.userName || ''}`, q));
  return (
    <Page
      title={`${REPORT_META[kind].name} hôm nay`}
      large={false}
      headerExtra={
        <>
          <div style={{ padding: '6px 16px 0' }}>
            <SearchBar value={q} onChange={setQ} placeholder="Tìm nhân viên hoặc khu vực" />
          </div>
          <div className="header-pills">
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'waiting', label: 'Chưa báo cáo', count: waiting.length },
                ...(redo.length || tab === 'redo' ? [{ value: 'redo' as const, label: 'Chụp lại', count: redo.length }] : []),
                { value: 'done', label: 'Hoàn tất', count: done.length },
              ]}
            />
          </div>
        </>
      }
    >
      {d.loading ? (
        <SkeletonList rows={6} title={false} />
      ) : (
        <Section>
          {tab === 'waiting' && waiting.length > 0 && !q.trim() && (
            <button className="btn tinted block" style={{ marginBottom: 12 }} onClick={() => nudge(waiting)}>
              <Icon name="bell" size={18} />
              Nhắc tất cả chưa báo cáo
            </button>
          )}
          {list.length ? (
            <Group cards>
              {list.map((x) => (
                <ReportAreaRow key={x.area.id} x={x} kind={kind} />
              ))}
            </Group>
          ) : q.trim() ? (
            <Empty icon="search" title="Không tìm thấy" text="Thử tên khác hoặc chuyển mục ở trên." />
          ) : (
            <Empty icon="check" title={tab === 'waiting' ? 'Mọi khu vực đã báo cáo' : tab === 'redo' ? 'Không có khu vực cần chụp lại' : 'Chưa có báo cáo nào'} />
          )}
        </Section>
      )}
    </Page>
  );
}
