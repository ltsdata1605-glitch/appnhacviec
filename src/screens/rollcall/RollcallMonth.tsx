// Thống kê điểm danh theo tháng: từng nhân viên hoàn tất bao nhiêu trên tổng số điểm danh.
// Quản lý và người được giao việc thấy cả kho; người khác thấy số liệu của mình.
import { useMemo, useState } from 'react';
import { useSession, useStoreData, useWatch } from '../../state/session';
import { Page } from '../../ui/Page';
import { SheetHead, useUI } from '../../ui/Overlay';
import { Avatar, Cell, Empty, Group, Ring, SearchBar, Section, Segmented, SkeletonList } from '../../ui/controls';
import { personGroup } from '../../lib/constants';
import { rollcallMonthStats, type RollcallMonthStatus, type RollcallPersonMonth } from '../../lib/rollcall';
import { matches } from '../../lib/text';
import { dm, monthRange, now, vnAt, vnDate, vnTime } from '../../lib/time';
import type { Leave, Rollcall } from '../../lib/types';

const DAY = 86400000;
const short = (ms: number) => `${vnTime(ms)} ${dm(ms)}`;
const pctColor = (p: RollcallPersonMonth) => (p.done === p.total ? 'var(--green)' : p.missed ? 'var(--orange)' : 'var(--indigo)');
const STATUS: Record<RollcallMonthStatus, { label: string; cls: string }> = {
  done: { label: 'Đã xong', cls: 'c-green' },
  late: { label: 'Xong trễ', cls: 'c-orange' },
  missed: { label: 'Chưa làm', cls: 'c-red' },
  open: { label: 'Còn hạn', cls: 'c2' },
};

export function RollcallMonthScreen() {
  const s = useSession();
  const d = useStoreData();
  const ui = useUI();
  const me = s.profile;
  const all = s.can('assign');
  const thisMonth = vnDate().slice(0, 7);
  const [ym, setYm] = useState(thisMonth);
  const [filter, setFilter] = useState<'all' | 'missing' | 'full'>('all');
  const [q, setQ] = useState('');
  const { from, to } = monthRange(ym);
  const code = s.storeCode;
  // Tải riêng theo tháng (dữ liệu chung của app chỉ giữ 60 ngày). Lấy lùi 60 ngày vì điểm danh tạo tháng trước có thể tới hạn trong tháng này.
  const rollcalls = useWatch<Rollcall>('rollcalls', code ? [['storeCode', '==', code], ['createdAt', '>=', vnAt(from) - 60 * DAY], ['createdAt', '<', vnAt(to) + DAY]] : null);
  const leaves = useWatch<Leave>('leaves', code ? [['storeCode', '==', code], ['date', '>=', from], ['date', '<=', to]] : null);
  // Làm tròn theo phút để không tính lại mỗi lần vẽ
  const t = Math.floor(now() / 60000) * 60000;
  const rows = useMemo(() => {
    const people = all ? d.active : d.active.filter((m) => m.uid === me?.uid);
    return rollcallMonthStats(rollcalls.data, people, leaves.data, ym, t, me ? { uid: me.uid, progress: d.rcMine } : undefined);
  }, [rollcalls.data, leaves.data, d.active, d.rcMine, all, me, ym, t]);

  const sum = (k: 'done' | 'total' | 'late' | 'missed' | 'open') => rows.reduce((n, r) => n + r[k], 0);
  const done = sum('done');
  const total = sum('total');
  const full = rows.filter((r) => r.done === r.total).length;
  const shown = rows.filter((r) => (filter === 'all' || (filter === 'full') === (r.done === r.total)) && (!q || matches(`${r.user.fullName} ${r.user.userCode || ''} ${personGroup(r.user)}`, q)));
  const monthText = `tháng ${Number(ym.slice(5))}/${ym.slice(0, 4)}`;
  const loading = rollcalls.loading || leaves.loading;

  const detailCells = (p: RollcallPersonMonth) =>
    p.list.map(({ rc, status, doneAt }) => (
      <Cell
        key={rc.id}
        title={rc.title}
        sub={[rc.dueAt ? `Hạn ${short(rc.dueAt)}` : `Gửi ${dm(rc.createdAt)}`, doneAt ? `Xong ${short(doneAt)}` : null].filter(Boolean).join(' · ')}
        detail={<span className={`semibold ${STATUS[status].cls}`}>{STATUS[status].label}</span>}
      />
    ));
  const open = (p: RollcallPersonMonth) =>
    ui.sheet((close) => (
      <>
        <SheetHead title={p.user.fullName} onCancel={close} />
        <Section title={`Hoàn tất ${p.done}/${p.total} · ${monthText}`} small>
          <Group>{detailCells(p)}</Group>
        </Section>
      </>
    ));

  return (
    <Page title="Thống kê điểm danh" large={false}>
      <Section>
        <div className="card">
          <div className="leave-stat-head rcm-head">
            <span className="semibold">{all ? 'Cả kho' : 'Của tôi'}</span>
            <input type="month" aria-label="Chọn tháng" value={ym} max={thisMonth} onChange={(e) => e.target.value && e.target.value <= thisMonth && setYm(e.target.value)} />
          </div>
          {!loading && total > 0 && (
            <>
              <div className="row gap12 rc-sum">
                <Ring value={done} total={total} size={64} width={7} color={done === total ? 'var(--green)' : 'var(--indigo)'}>
                  <span className="t-foot semibold tnum">{Math.floor((done / total) * 100)}%</span>
                </Ring>
                <div className="grow">
                  <div className="t-head tnum">
                    Hoàn tất {done}/{total} lượt
                  </div>
                  <div className="t-foot c2">{all ? `${full}/${rows.length} người hoàn tất đủ` : monthText}</div>
                </div>
              </div>
              <div className="rc-kpis mt12">
                <div className="rc-kpi green">
                  <b className="tnum">{done - sum('late')}</b>
                  <span>Đúng hạn</span>
                </div>
                <div className="rc-kpi orange">
                  <b className="tnum">{sum('late')}</b>
                  <span>Xong trễ</span>
                </div>
                <div className="rc-kpi red">
                  <b className="tnum">{sum('missed')}</b>
                  <span>Chưa làm</span>
                </div>
                <div className="rc-kpi gray">
                  <b className="tnum">{sum('open')}</b>
                  <span>Còn hạn</span>
                </div>
              </div>
            </>
          )}
        </div>
      </Section>
      {loading ? (
        <SkeletonList rows={5} />
      ) : !rows.length ? (
        <Empty icon="chart" title="Chưa có điểm danh" text={`Không có điểm danh nào trong ${monthText}.`} />
      ) : !all ? (
        <Section title="Từng điểm danh" small footer={FOOTER}>
          <Group>{detailCells(rows[0])}</Group>
        </Section>
      ) : (
        <Section title="Theo nhân viên" small footer={`Bấm tên để xem từng điểm danh. ${FOOTER}`}>
          <div className="header-pills" style={{ paddingBottom: 8 }}>
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `Tất cả ${rows.length}` },
                { value: 'missing', label: `Chưa đủ ${rows.length - full}` },
                { value: 'full', label: `Đủ ${full}` },
              ]}
            />
          </div>
          {rows.length > 12 && (
            <div style={{ padding: '0 16px 10px' }}>
              <SearchBar value={q} onChange={setQ} placeholder="Tìm tên, mã nhân viên, nhóm" />
            </div>
          )}
          {!shown.length ? (
            <div className="t-sub c2 center" style={{ padding: '18px 20px' }}>
              {q ? 'Không tìm thấy' : 'Không có ai'}
            </div>
          ) : (
            <Group>
              {shown.map((p) => (
                <Cell
                  key={p.user.uid}
                  leading={<Avatar name={p.user.fullName} src={p.user.photoURL} size={40} />}
                  sepInset={68}
                  title={p.user.fullName}
                  sub={
                    <>
                      <span>{[personGroup(p.user), p.missed ? `${p.missed} chưa làm` : null, p.late ? `${p.late} trễ` : null, p.open ? `${p.open} còn hạn` : null].filter(Boolean).join(' · ')}</span>
                      <span className="bar rcm-bar">
                        <i style={{ width: `${p.pct}%`, background: pctColor(p) }} />
                      </span>
                    </>
                  }
                  detail={
                    <span className="rcm-num tnum">
                      <b style={{ color: pctColor(p) }}>
                        {p.done}/{p.total}
                      </b>
                      <span>{p.pct}%</span>
                    </span>
                  }
                  chevron
                  onClick={() => open(p)}
                />
              ))}
            </Group>
          )}
        </Section>
      )}
    </Page>
  );
}

const FOOTER = 'Tính theo tháng của hạn chót (không có hạn thì theo ngày gửi). Không tính ngày nghỉ phép đã duyệt và điểm danh đã xoá.';
