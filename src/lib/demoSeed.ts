// Dữ liệu mẫu cho chế độ xem thử. Tên người và mã kho đều là giả lập.
import { CRITERIA, PRICE_CRITERIA_DEFAULT } from './criteria';
import { defaultStore } from './constants';
import { addDays, now, vnAt, vnDate, vnTime, weekRange } from './time';
import { contribOf, DEFAULT_CATALOG, emptyDraft, salesText, sumAggs, summarize, vndText } from './sales';
import type { Area, Leave, Post, Report, SalesReport, Task, UserProfile } from './types';

type Doc = Record<string, unknown> & { id: string };

const STORE = '1234';

function rand(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export const DEMO_PERSONAS = [
  { uid: 'u-quan', label: 'Quản lý + Admin', desc: 'Trần Minh Quân · Quản lý kho 1234' },
  { uid: 'u-nam', label: 'Nhân viên', desc: 'Lê Hoàng Nam · Tư vấn bán hàng' },
  { uid: 'u-tram', label: 'PG', desc: 'Huỳnh Ngọc Trâm · PG Samsung' },
  { uid: 'u-new', label: 'Người mới đăng ký', desc: 'Tài khoản Google chưa có hồ sơ' },
];

const DEMO_COMMENTS = [
  'Nhiều a/c hỏi trả góp cần giấy tờ gì, ib em chỉ cho nhanh nha 😄',
  'Nhà mấy người thì hợp cỡ này, cứ hỏi em lựa giúp ạ',
  'Clip bên em quay đó, ai ở gần ghé xem tận mắt cho dễ chọn',
  'Mn phân vân có tốn điện ko thì nhắn em, em tính thử theo nhà mình luôn',
  'Bếp nhỏ sợ để ko vừa hả, gửi em số đo em check cho ạ',
  'Thắc mắc bảo hành ở đâu, bao lâu thì hỏi em nha',
  'Mẫu này với mẫu bên cạnh khác nhau chỗ nào, ib em so sánh cho dễ hiểu',
  'A/c cần báo giá thì nhắn tin cho em, em rep liền ạ',
  'Ở xa có giao ko? Cho em xin khu vực em kiểm tra lịch giao nha 🚚',
  'Bên em có trưng bày sẵn, qua mở thử cánh tủ cho chắc rồi tính tiếp',
  'Ai hỏi lắp đặt thế nào thì em chỉ từng bước cho nha',
  'Chưa rành chức năng nào trong clip cứ cmt, tụi em giải thích ạ',
  'Đồ cũ ở nhà xử lý sao thì hỏi em, em tư vấn thêm cho',
  'Giặt mền dày được ko là câu hay gặp nhất, nhắn em nói kỹ hơn nha 😆',
  'Nhà có em bé nên chọn chế độ nào, ib em chỉ ạ',
  'Chỗ để máy chật thì đo giúp em bề ngang, em lựa mẫu vừa',
  'Tối nay em trực, mn cần hỏi gì về clip cứ nhắn em',
  'Máy chạy có ồn ko thì ghé bên em nghe thử là biết liền',
  'Muốn đổi mẫu khác sau khi đặt thì sao, để em nói rõ quy định cho ạ',
  'Xem clip xong còn lăn tăn chỗ nào hỏi em nha cả nhà',
];
/** Câu mẫu cho người thứ i, link thứ k */
export const demoComment = (i: number, k: number) => DEMO_COMMENTS[(i + k * 10) % DEMO_COMMENTS.length];

export function seedDemo(): Record<string, Record<string, Doc>> {
  const t = now();
  const today = vnDate(t);
  const r = rand(42);
  const db: Record<string, Record<string, Doc>> = {};
  const put = (col: string, d: Doc) => ((db[col] ||= {})[d.id] = d);

  put('admins', { id: 'quan.demo@gmail.com', email: 'quan.demo@gmail.com' });
  put('_accounts', { id: 'u-new', uid: 'u-new', email: 'moi.demo@gmail.com', displayName: 'Ngô Gia Huy' });

  put('stores', {
    ...defaultStore(STORE, 'ĐMX Mẫu Quận 7', 'DMX'),
    address: '123 Đường Mẫu, Quận 7, TP.HCM',
    location: { lat: 10.7329, lng: 106.7219 },
    createdAt: t - 90 * 86400000,
  } as unknown as Doc);
  put('stores', {
    ...defaultStore('5678', 'TGDĐ Mẫu Thủ Đức', 'TGDD'),
    createdAt: t - 60 * 86400000,
  } as unknown as Doc);

  const people: [string, string, Partial<UserProfile>][] = [
    ['u-quan', 'Trần Minh Quân', { role: 'manager', userCode: 'Quantm', department: 'Quản lý', position: 'Quản lý siêu thị' }],
    ['u-lan', 'Nguyễn Thị Lan', { role: 'staff', userCode: 'Lannt', department: 'Thu ngân', permissions: { assign: true } }],
    ['u-hung', 'Phạm Văn Hùng', { role: 'staff', userCode: 'Hungpv', department: 'Kho', position: 'Thủ kho' }],
    ['u-nam', 'Lê Hoàng Nam', { role: 'staff', userCode: 'Namlh', department: 'Tư vấn bán hàng' }],
    ['u-mai', 'Võ Thị Mai', { role: 'staff', userCode: 'Maivt', department: 'Tư vấn bán hàng', position: 'Trưởng ca', permissions: { review: true, assign: true } }],
    ['u-bao', 'Đặng Quốc Bảo', { role: 'staff', userCode: 'Baodq', department: 'Kỹ thuật – Giao lắp' }],
    ['u-khoa', 'Trịnh Đăng Khoa', { role: 'staff', userCode: 'Khoatd', department: 'Tư vấn bán hàng' }],
    ['u-tram', 'Huỳnh Ngọc Trâm', { role: 'pg', brand: 'Samsung', department: 'PG' }],
    ['u-tu', 'Bùi Thanh Tú', { role: 'pg', brand: 'LG', department: 'PG' }],
    ['u-vy', 'Phan Tường Vy', { role: 'pg', brand: 'Sony', department: 'PG' }],
  ];
  people.forEach(([id, name, extra], i) => {
    put('users', {
      id,
      uid: id,
      email: id === 'u-quan' ? 'quan.demo@gmail.com' : `${id.slice(2)}.demo@gmail.com`,
      fullName: name,
      status: 'active',
      storeCode: STORE,
      createdAt: t - (80 - i) * 86400000,
      approvedAt: t - (79 - i) * 86400000,
      approvedBy: 'u-quan',
      permissions: {},
      ...extra,
    } as unknown as Doc);
  });
  put('users', {
    id: 'u-pending1', uid: 'u-pending1', email: 'ngan.demo@gmail.com', fullName: 'Đỗ Kim Ngân', role: 'pg', brand: 'Panasonic',
    status: 'pending', storeCode: STORE, createdAt: t - 3600000,
  });
  put('users', {
    id: 'u-pending2', uid: 'u-pending2', email: 'phuc.demo@gmail.com', fullName: 'Lâm Hữu Phúc', role: 'staff', userCode: 'Phuclh',
    status: 'active', storeCode: '5678', transferTo: STORE, transferAt: t - 7200000, createdAt: t - 40 * 86400000,
  });
  put('users', {
    id: 'u-mgr2', uid: 'u-mgr2', email: 'tuan.demo@gmail.com', fullName: 'Cao Minh Tuấn', role: 'manager', userCode: 'Tuancm',
    status: 'pending', storeCode: '9012', storeName: 'ĐMX Mẫu Bình Thạnh', chain: 'DMX', createdAt: t - 5400000,
  });

  // Khu vực 8NTTT
  const groups = CRITERIA.DMX;
  const owners: Record<string, string> = {
    TIVI: 'u-nam', TU_LANH: 'u-khoa', MAY_GIAT: 'u-mai', GIA_DUNG: 'u-tu', TU_PHONE: 'u-tram', PHU_KIEN: 'u-vy',
    THU_NGAN: 'u-lan', KHO: 'u-hung', BAI_XE: 'u-bao', MAY_LANH: 'u-khoa', LAPTOP: 'u-mai', TRONG_ST: 'u-quan',
  };
  const areas: Area[] = groups
    .filter((g) => owners[g.key])
    .map((g, i) => ({
      id: `a-${g.key.toLowerCase()}`,
      storeCode: STORE,
      name: g.name,
      templateKey: `DMX:${g.key}`,
      criteria: g.items,
      ownerUid: owners[g.key],
      ownerSince: addDays(today, -60),
      backupUid: owners[g.key] === 'u-nam' ? 'u-khoa' : null,
      minPhotos: null,
      refPhotoUrl: `demo:ref:${g.key}`,
      order: i,
      active: true,
      createdAt: t - 70 * 86400000,
      createdDate: addDays(today, -70),
    }));
  areas.forEach((a) => put('areas', a as unknown as Doc));

  // Khu vực Thay giá mẫu
  const priceAreas: Area[] = [
    { key: 'TIVI', name: 'Tivi', owner: 'u-nam', backup: 'u-khoa' },
    { key: 'TU_LANH', name: 'Tủ lạnh', owner: 'u-khoa', backup: 'u-nam' },
    { key: 'MAY_GIAT', name: 'Máy giặt', owner: 'u-mai', backup: 'u-nam' },
    { key: 'TU_PHONE', name: 'Tủ phone', owner: 'u-tram', backup: 'u-vy' },
    { key: 'PHU_KIEN', name: 'Phụ kiện', owner: 'u-vy', backup: 'u-tram' },
  ].map((g, i) => ({
    id: `p-${g.key.toLowerCase()}`,
    storeCode: STORE,
    kind: 'price',
    name: g.name,
    templateKey: `DMX:PRICE_${g.key}`,
    criteria: [...PRICE_CRITERIA_DEFAULT],
    ownerUid: g.owner,
    ownerSince: addDays(today, -30),
    backupUid: g.backup,
    minPhotos: null,
    refPhotoUrl: null,
    order: i,
    active: true,
    createdAt: t - 35 * 86400000,
    createdDate: addDays(today, -35),
  }));
  priceAreas.forEach((a) => put('areas', a as unknown as Doc));

  const nameOf = (id: string) => people.find((p) => p[0] === id)?.[1] || '';

  // Nghỉ phép
  const leaves: Leave[] = [
    { id: 'l1', storeCode: STORE, uid: 'u-khoa', userName: nameOf('u-khoa'), date: addDays(today, -3), status: 'approved', reason: 'Nghỉ phép năm', createdBy: 'u-quan', createdAt: t - 5 * 86400000 },
    { id: 'l2', storeCode: STORE, uid: 'u-tu', userName: nameOf('u-tu'), date: addDays(today, 2), status: 'pending', reason: 'Việc gia đình', createdBy: 'u-tu', createdAt: t - 7200000 },
  ];
  leaves.forEach((l) => put('leaves', l as unknown as Doc));

  // Báo cáo 30 ngày gần nhất
  const deadline = '21:00';
  for (let back = 30; back >= 0; back--) {
    const date = addDays(today, -back);
    for (const a of areas) {
      if (back === 0 && ['a-gia_dung', 'a-bai_xe', 'a-tivi'].includes(a.id)) continue; // hôm nay chưa nộp
      const roll = r();
      if (back > 0 && roll < 0.07) continue; // bỏ báo cáo
      if (leaves.some((l) => l.uid === a.ownerUid && l.date === date && l.status === 'approved')) continue;
      const late = back > 0 && roll > 0.9;
      const hm = late ? `21:${String(10 + Math.floor(r() * 45)).padStart(2, '0')}` : `${String(8 + Math.floor(r() * 9)).padStart(2, '0')}:${String(Math.floor(r() * 59)).padStart(2, '0')}`;
      const at = vnAt(date, hm);
      if (at > t) continue;
      const n = 2 + (r() > 0.6 ? 1 : 0);
      const fail = back > 0 && r() < 0.06;
      const rep: Report = {
        id: `${STORE}_${date}_${a.id}`,
        storeCode: STORE,
        date,
        areaId: a.id,
        areaName: a.name,
        uid: a.ownerUid!,
        userName: nameOf(a.ownerUid!),
        photos: Array.from({ length: n }, (_, k) => ({
          url: `demo:${a.templateKey}:${date}:${k}:${hm.replace(':', 'h')}`,
          thumbUrl: `demo:${a.templateKey}:${date}:${k}:${hm.replace(':', 'h')}`,
          capturedAt: at - (n - k) * 40000,
        })),
        checks: a.criteria.map(() => r() > 0.05),
        note: r() > 0.85 ? 'Đèn line trên cùng chập chờn, đã báo kỹ thuật.' : '',
        geo: { accuracy: 18, distance: Math.round(5 + r() * 40) },
        submittedAt: at,
        attempt: 1,
        review:
          back > 0 && r() > 0.3
            ? { result: fail ? 'fail' : 'pass', failed: fail ? [0] : [], note: fail ? 'Còn bụi trên mặt kệ, lau lại.' : '', by: 'u-quan', byName: 'Trần Minh Quân', at: at + 3600000 }
            : null,
      };
      put('reports', rep as unknown as Doc);
    }
    for (const a of priceAreas) {
      if (back === 0 && ['p-tivi', 'p-phu_kien'].includes(a.id)) continue; // hôm nay chưa nộp
      const roll = r();
      if (back > 0 && roll < 0.06) continue;
      if (leaves.some((l) => l.uid === a.ownerUid && l.date === date && l.status === 'approved')) continue;
      const late = back > 0 && roll > 0.88;
      const hm = late ? `09:${String(10 + Math.floor(r() * 40)).padStart(2, '0')}` : `08:${String(10 + Math.floor(r() * 45)).padStart(2, '0')}`;
      const at = vnAt(date, hm);
      if (at > t) continue;
      const rep: Report = {
        id: `${STORE}_${date}_${a.id}`,
        storeCode: STORE,
        kind: 'price',
        date,
        areaId: a.id,
        areaName: a.name,
        uid: a.ownerUid!,
        userName: nameOf(a.ownerUid!),
        photos: [0, 1].map((k) => ({
          url: `demo:DMX:${a.id.slice(2).toUpperCase()}:${date}:${k}:${hm.replace(':', 'h')}`,
          thumbUrl: `demo:DMX:${a.id.slice(2).toUpperCase()}:${date}:${k}:${hm.replace(':', 'h')}`,
          capturedAt: at - (2 - k) * 30000,
        })),
        checks: a.criteria.map(() => r() > 0.05),
        note: '',
        geo: { accuracy: 18, distance: Math.round(5 + r() * 35) },
        submittedAt: at,
        attempt: 1,
        review: back > 0 && r() > 0.35 ? { result: 'pass', failed: [], note: '', by: 'u-quan', byName: 'Trần Minh Quân', at: at + 3600000 } : null,
      };
      put('reports', rep as unknown as Doc);
    }
  }
  void deadline;

  // Công việc
  const mk = (id: string, p: Partial<Task>): Task => ({
    id,
    storeCode: STORE,
    shared: p.scope !== 'personal',
    scope: 'personal',
    title: '',
    priority: 'normal',
    checklist: [],
    requirePhoto: false,
    requireApproval: false,
    completionMode: 'any',
    status: 'open',
    activity: [{ type: 'created', uid: 'u-quan', name: 'Trần Minh Quân', at: p.createdAt || t - 3600000 }],
    createdBy: 'u-quan',
    createdByName: 'Trần Minh Quân',
    createdAt: t - 3600000,
    seenBy: {},
    ...p,
  });
  const tasks: Task[] = [
    mk('t1', {
      scope: 'personal', shared: false, assigneeUid: 'u-nam', assigneeName: nameOf('u-nam'),
      title: 'Thay bảng giá CTKM Black Friday line Tivi', note: 'In bảng giá mới từ hệ thống, thay toàn bộ tem giá line Tivi Samsung và LG. Chụp ảnh sau khi thay.',
      priority: 'high', dueAt: vnAt(today, '10:30'), remindBefore: 30, requirePhoto: true,
      checklist: [
        { id: 'c1', text: 'In bảng giá mới', done: true, by: 'u-nam', at: t - 1800000 },
        { id: 'c2', text: 'Thay tem giá line Samsung', done: false },
        { id: 'c3', text: 'Thay tem giá line LG', done: false },
      ],
      seenBy: { 'u-nam': t - 3000000 },
      activity: [
        { type: 'created', uid: 'u-quan', name: 'Trần Minh Quân', at: t - 3600000 },
        { type: 'seen', uid: 'u-nam', name: 'Lê Hoàng Nam', at: t - 3000000 },
      ],
    }),
    mk('t2', {
      scope: 'personal', shared: false, assigneeUid: 'u-nam', assigneeName: nameOf('u-nam'),
      title: 'Gọi lại khách hẹn xem máy giặt Electrolux', priority: 'normal', dueAt: vnAt(today, '15:00'),
      note: 'Khách Hoa, SĐT trong phiếu hẹn. Báo khách hàng đã về.',
    }),
    mk('t3', {
      scope: 'personal', shared: false, assigneeUid: 'u-nam', assigneeName: nameOf('u-nam'),
      title: 'Kiểm tra máy demo bàn trải nghiệm', priority: 'urgent', dueAt: t - 20 * 60000, remindBefore: 15,
      createdAt: t - 4 * 3600000,
    }),
    mk('t4', {
      scope: 'department', department: 'Kho', title: 'Nhận hàng chuyến 2 – Tủ lạnh Aqua', priority: 'high',
      dueAt: vnAt(today, '14:00'), completionMode: 'any', note: '12 thùng, đối chiếu phiếu xuất trước khi ký.',
    }),
    mk('t5', {
      scope: 'department', department: 'Thu ngân', title: 'Kiểm quỹ đầu ca', priority: 'normal', dueAt: vnAt(today, '08:30'),
      status: 'done', completedBy: 'u-lan', completedByName: 'Nguyễn Thị Lan', completedAt: vnAt(today, '08:12'),
      activity: [
        { type: 'created', uid: 'u-quan', name: 'Trần Minh Quân', at: vnAt(today, '00:05') },
        { type: 'done', uid: 'u-lan', name: 'Nguyễn Thị Lan', at: vnAt(today, '08:12') },
      ],
      templateId: 'tpl1', createdAt: vnAt(today, '00:05'),
    }),
    mk('t6', {
      scope: 'store', title: 'Nắm chính sách đổi trả mới áp dụng từ 01/12', priority: 'high', completionMode: 'each',
      dueAt: vnAt(addDays(today, 2), '18:00'), note: 'Đọc bài “Chính sách đổi trả 12/2026” trong Thư viện và bấm xác nhận tại đây.',
      completions: { 'u-lan': t - 7000000, 'u-hung': t - 6000000, 'u-mai': t - 5000000 },
    }),
    mk('t7', {
      scope: 'brand', brand: 'Samsung', title: 'Thay POSM Galaxy mới tại tủ phone', priority: 'normal',
      dueAt: vnAt(addDays(today, 1), '12:00'), requirePhoto: true,
    }),
    mk('t8', {
      scope: 'personal', shared: false, assigneeUid: 'u-hung', assigneeName: nameOf('u-hung'),
      title: 'Sắp xếp lại kệ kho theo bảng định vị mới', priority: 'normal', dueAt: t - 2 * 3600000,
      requireApproval: true, status: 'pending_review', completedBy: 'u-hung', completedByName: nameOf('u-hung'), completedAt: t - 2.5 * 3600000,
    }),
    mk('t9', {
      scope: 'personal', shared: false, assigneeUid: 'u-khoa', assigneeName: nameOf('u-khoa'),
      title: 'Lau mockup tủ lạnh Side by Side', priority: 'normal', dueAt: t - 90 * 60000,
    }),
    mk('t10', {
      scope: 'personal', shared: false, assigneeUid: 'u-tram', assigneeName: nameOf('u-tram'),
      title: 'Cập nhật số lượng máy trưng bày Galaxy S26', priority: 'normal', dueAt: vnAt(today, '17:00'),
    }),
  ];
  tasks.forEach((x) => put('tasks', x as unknown as Doc));

  put('taskTemplates', {
    id: 'tpl1', storeCode: STORE, title: 'Kiểm quỹ đầu ca', scope: 'department', department: 'Thu ngân', priority: 'normal',
    checklist: [], requirePhoto: false, requireApproval: false, completionMode: 'any', remindBefore: 15,
    recurrence: { type: 'daily', time: '08:30' }, active: true, lastGenerated: today, createdBy: 'u-quan', createdAt: t - 30 * 86400000,
  });
  put('taskTemplates', {
    id: 'tpl2', storeCode: STORE, title: 'Checklist đóng cửa siêu thị', scope: 'department', department: 'Quản lý', priority: 'high',
    checklist: ['Tắt đèn pha, máy lạnh', 'Kiểm tra cửa kho', 'Bật hệ thống báo động'], requirePhoto: true, requireApproval: false,
    completionMode: 'any', remindBefore: 30, recurrence: { type: 'daily', time: '22:00' }, active: true, lastGenerated: today,
    createdBy: 'u-quan', createdAt: t - 30 * 86400000,
  });

  // Thư viện
  const posts: Post[] = [
    {
      id: 'p1', storeCode: STORE, category: 'policy', title: 'Chính sách đổi trả 12/2026',
      body: 'Áp dụng từ 01/12/2026 cho toàn bộ ngành hàng điện máy.\n\n**Điểm mới**\n- Lỗi do nhà sản xuất: đổi mới trong 30 ngày đầu.\n- Không lỗi: hoàn tiền 80% trong 7 ngày nếu còn đủ hộp và phụ kiện.\n- Tivi trên 65 inch: kỹ thuật kiểm tra tại nhà trước khi nhận lại.\n\n**Lưu ý khi tư vấn**\nGiải thích rõ điều kiện đổi trả trước khi chốt đơn. Ghi chú vào phiếu bán hàng nếu khách có yêu cầu riêng.',
      attachments: [], audience: { type: 'all' }, pinned: true, requireAck: true, version: 1,
      acks: { 'u-lan': { at: t - 7000000, v: 1, name: 'Nguyễn Thị Lan' }, 'u-hung': { at: t - 6000000, v: 1, name: 'Phạm Văn Hùng' }, 'u-mai': { at: t - 5000000, v: 1, name: 'Võ Thị Mai' }, 'u-quan': { at: t - 9000000, v: 1, name: 'Trần Minh Quân' } },
      effectiveFrom: addDays(today, 6), createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 9000000, updatedAt: t - 9000000,
    },
    {
      id: 'p2', storeCode: STORE, category: 'campaign', title: 'Triển khai Black Friday 2026',
      body: 'Thời gian: 27/11 – 30/11.\n\n- Thay toàn bộ POSM, PP ô kính theo bộ nhận diện mới.\n- Tivi mở video CTKM của hệ thống.\n- Mỗi line chụp ảnh sau khi thay bảng giá và gửi trong mục Công việc.',
      attachments: [
        { name: 'POSM-mau.png', url: '/splash/splash-1179x2556.png', type: 'image/png', size: 92000 },
        { name: 'Bieu-tuong.png', url: '/icons/icon-1024.png', type: 'image/png', size: 64000 },
        { name: 'Huong-dan-trung-bay.pdf', url: '/icons/icon-512.png', type: 'application/pdf', size: 1250000 },
      ],
      audience: { type: 'all' }, pinned: false, requireAck: true, version: 2,
      acks: { 'u-quan': { at: t - 86400000, v: 2, name: 'Trần Minh Quân' }, 'u-mai': { at: t - 80000000, v: 2, name: 'Võ Thị Mai' }, 'u-nam': { at: t - 90000000, v: 1, name: 'Lê Hoàng Nam' } },
      createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 2 * 86400000, updatedAt: t - 86400000,
    },
    {
      id: 'p3', storeCode: STORE, category: 'rules', title: 'Nội quy giờ giấc và đồng phục',
      body: '- Có mặt trước giờ vào ca 10 phút.\n- Đồng phục, thẻ tên đúng quy định.\n- Không sử dụng điện thoại cá nhân khi đang tiếp khách.\n- Báo cáo 8NTTT trước 21:00 mỗi ngày.',
      attachments: [], audience: { type: 'all' }, pinned: false, requireAck: false, version: 1, acks: {},
      createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 20 * 86400000, updatedAt: t - 20 * 86400000,
    },
    {
      id: 'p4', storeCode: STORE, category: 'process', title: 'Quy trình nhận hàng tại kho',
      body: '1. Đối chiếu số phiếu xuất với tài xế.\n2. Kiểm tra ngoại quan thùng, chụp ảnh thùng móp méo.\n3. Đếm số lượng, quét serial.\n4. Ký nhận và cập nhật hệ thống trong 30 phút.',
      attachments: [], audience: { type: 'department', value: 'Kho' }, pinned: false, requireAck: false, version: 1, acks: {},
      createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 12 * 86400000, updatedAt: t - 12 * 86400000,
    },
    {
      id: 'p5', storeCode: STORE, category: 'notice', title: 'Đoàn kiểm tra khu vực ghé siêu thị thứ Sáu',
      body: 'Đoàn kiểm tra 8NTTT sẽ ghé khoảng 9:00 thứ Sáu. Các bạn hoàn tất vệ sinh khu vực trước 8:30.',
      attachments: [], audience: { type: 'all' }, pinned: false, requireAck: true, version: 1,
      acks: { 'u-quan': { at: t - 3600000, v: 1, name: 'Trần Minh Quân' } },
      createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 3600000, updatedAt: t - 3600000,
    },
  ];
  posts.forEach((p) => put('posts', p as unknown as Doc));

  // Thông báo
  const notes = [
    { uid: 'u-nam', title: 'Việc mới từ Trần Minh Quân', body: 'Thay bảng giá CTKM Black Friday line Tivi · Hạn 10:30', link: 'task:t1', at: t - 3600000, read: true },
    { uid: 'u-nam', title: 'Sắp hết hạn', body: 'Kiểm tra máy demo bàn trải nghiệm · còn 15 phút', link: 'task:t3', at: t - 35 * 60000, read: false },
    { uid: 'u-nam', title: 'Bài mới cần xác nhận', body: 'Chính sách đổi trả 12/2026', link: 'post:p1', at: t - 9000000, read: false },
    { uid: 'u-quan', title: 'Có người đăng ký mới', body: 'Đỗ Kim Ngân (PG Panasonic) đang chờ duyệt', link: 'user:u-pending1', at: t - 3600000, read: false },
    { uid: 'u-quan', title: 'Có người đăng ký mới', body: 'Cao Minh Tuấn (Quản lý) xin vào kho 9012', link: 'user:u-mgr2', at: t - 5400000, read: false },
    { uid: 'u-quan', title: 'Chờ duyệt hoàn tất', body: 'Phạm Văn Hùng đã hoàn tất: Sắp xếp lại kệ kho theo bảng định vị mới', link: 'task:t8', at: t - 2.5 * 3600000, read: false },
  ];
  notes.forEach((n, i) =>
    put('notifications', {
      id: `n${i}`, uid: n.uid, storeCode: STORE, fromUid: 'system', fromName: 'Hệ thống', title: n.title, body: n.body,
      link: n.link, read: n.read, createdAt: n.at,
    }),
  );

  // Bàn giao ca
  put('tasks', {
    ...mk('h1', {
      scope: 'department', shared: true, department: 'Kho', kind: 'handover',
      handover: { id: 'hv1', shift: `Ca sáng ${today.slice(8)}/${today.slice(5, 7)}`, fromUid: 'u-khoa', fromName: 'Trịnh Đăng Khoa', at: t - 3 * 3600000 },
      title: 'Khách hẹn lấy hàng: chị Lan lấy tủ lạnh Aqua 9h mai', note: 'Khách hẹn lấy hàng: chị Lan lấy tủ lạnh Aqua 9h mai, đã thu cọc 2.000.000', priority: 'high',
      dueAt: t + 3600000 * 2, createdBy: 'u-khoa', createdByName: 'Trịnh Đăng Khoa',
      activity: [{ type: 'created', uid: 'u-khoa', name: 'Trịnh Đăng Khoa', at: t - 3 * 3600000, note: 'Bàn giao ca sáng' }],
    }),
  } as unknown as Doc);

  // Điểm danh
  put('rollcalls', {
    id: 'rc1', storeCode: STORE, title: 'Triển khai trưng bày Black Friday',
    body: 'Mỗi bạn xem video hướng dẫn, đọc tài liệu và xác nhận đã thực hiện đủ 3 việc tại khu vực mình phụ trách.\nTài liệu: https://example.com/black-friday',
    media: [{ type: 'link', url: 'https://example.com/black-friday', name: 'Tài liệu triển khai Black Friday' }],
    items: [{ id: 'i1', text: 'Thay toàn bộ bảng giá CTKM mới' }, { id: 'i2', text: 'Dán decal Black Friday ô kính' }, { id: 'i3', text: 'Mở video CTKM trên tivi trưng bày', link: 'https://example.com/video-ctkm-black-friday' }],
    audience: { type: 'all' }, dueAt: vnAt(today, '20:00'), remindBefore: 60,
    progress: { 'u-lan': { items: { i1: t - 7000000, i2: t - 6900000, i3: t - 6800000 }, doneAt: t - 6800000, name: 'Nguyễn Thị Lan' }, 'u-nam': { items: { i1: t - 3600000 }, doneAt: null, name: 'Lê Hoàng Nam' } },
    createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 8 * 3600000, updatedAt: t - 8 * 3600000, reminded: {},
  });

  // Điểm danh đã qua hạn mà chưa đóng (nằm ở tab Quá hạn), có việc bắt buộc ảnh xác nhận, có việc kèm link
  put('rollcalls', {
    id: 'rc2', storeCode: STORE, title: 'Chụp ảnh khu trưng bày máy lạnh sau khi sắp xếp',
    body: 'Sắp xếp lại khu máy lạnh theo sơ đồ mới, chụp ảnh gửi kèm để xác nhận.',
    media: [], items: [{ id: 'i1', text: 'Sắp xếp máy lạnh theo sơ đồ', link: 'https://example.com/so-do-may-lanh', requirePhoto: true }, { id: 'i2', text: 'Gắn bảng giá đầy đủ' }],
    audience: { type: 'all' }, dueAt: vnAt(addDays(today, -1), '18:00'), remindBefore: 60,
    createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 30 * 3600000, updatedAt: t - 30 * 3600000, reminded: {},
  });

  // Điểm danh kèm ảnh hoá đơn, bật tự kiểm tra ảnh: một người đạt, hai người chưa đạt
  put('rollcalls', {
    id: 'rc3', storeCode: STORE, title: 'Gửi ảnh đơn mua qua app hôm nay',
    body: 'Mỗi bạn mua một đơn qua app, chụp màn hình chi tiết đơn (thấy rõ ngày mua và họ tên) rồi gửi vào đây.',
    media: [], items: [{ id: 'i1', text: 'Gửi ảnh chi tiết đơn hàng', requirePhoto: true }], photoCheck: { date: true, dup: true, name: true },
    audience: { type: 'all' }, dueAt: vnAt(today, '21:00'), remindBefore: 60, doneBy: { 'u-lan': t - 5000000 },
    createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 6 * 3600000, updatedAt: t - 6 * 3600000, reminded: {},
  });
  const receipt = (uid: string, name: string, ago: number, check: Record<string, unknown>) => {
    const at = t - ago;
    const shot = `demo:DMX:TU_PHONE:${today}:0:${uid}`;
    put('rollcallProgress', {
      id: `rc3_${uid}`, rollcallId: 'rc3', storeCode: STORE, uid, name, items: { i1: at }, doneAt: check.date === 'ok' && check.dup === 'ok' && check.name === 'ok' ? at : null,
      photos: [{ url: shot, thumbUrl: shot, path: `rollcallProofs/${STORE}/rc3/${uid}/${at}_0.jpg`, capturedAt: at, item: 'i1' }], checks: { [`${at}_0`]: { at: at + 4000, ...check } },
      rcCreatedAt: t - 6 * 3600000, updatedAt: at,
    });
  };
  receipt('u-lan', 'Nguyễn Thị Lan', 5000000, { date: 'ok', dup: 'ok', name: 'ok' });
  receipt('u-nam', 'Lê Hoàng Nam', 4000000, { date: 'ok', dup: 'dup', dupUid: 'u-lan', dupName: 'Nguyễn Thị Lan', dupAt: t - 5000000, name: 'other', who: 'Nguyễn Thị Lan' });
  receipt('u-mai', 'Võ Thị Mai', 3000000, { date: 'wrong', seen: addDays(today, -3), dup: 'ok', name: 'ok' });

  // Điểm danh bình luận clip: mỗi người có sẵn một câu ở từng link
  put('rollcalls', {
    id: 'rc4', storeCode: STORE, title: `Bình luận clip của siêu thị ${today.slice(8)}/${today.slice(5, 7)}`, body: 'Mở từng clip, dán câu gợi ý vào ô bình luận rồi xác nhận.', media: [],
    items: [
      { id: 'i1', text: 'Clip 1', link: 'https://www.tiktok.com/@sieuthi.demo/video/7300000000000000001', clip: 'Tủ lạnh 2 cánh cho nhà 3 đến 4 người, hỗ trợ trả góp' },
      { id: 'i2', text: 'Clip 2', link: 'https://www.facebook.com/watch/?v=100000000000001', clip: 'Máy giặt cửa trước, giao lắp tận nhà' },
    ],
    comments: true, audience: { type: 'all' }, dueAt: vnAt(today, '21:30'), remindBefore: 60,
    createdBy: 'u-quan', createdByName: 'Trần Minh Quân', createdAt: t - 2 * 3600000, updatedAt: t - 2 * 3600000, reminded: {},
  });
  people.forEach(([uid], i) =>
    put('rollcallComments', { id: `rc4_${uid}`, rollcallId: 'rc4', storeCode: STORE, uid, items: { i1: demoComment(i, 0), i2: demoComment(i, 1) }, updatedAt: t - 2 * 3600000 }),
  );
  put('rollcallCommentJobs', { id: 'rc4', storeCode: STORE, state: 'done', at: t - 2 * 3600000, made: people.length * 2, missing: 0, vague: [], error: null });

  // Kiểm quỹ
  put('cashCounts', {
    id: 'cc1', storeCode: STORE, name: `Ca sáng ${today.slice(8)}/${today.slice(5, 7)} · Lan`,
    counts: { '500000': 18, '200000': 12, '100000': 9, '50000': 6, '20000': 15, '10000': 8, '5000': 4 }, other: 1500,
    total: 18 * 500000 + 12 * 200000 + 9 * 100000 + 6 * 50000 + 15 * 20000 + 8 * 10000 + 4 * 5000 + 1500, sheets: 72,
    expected: 13041500, diff: 18 * 500000 + 12 * 200000 + 9 * 100000 + 6 * 50000 + 15 * 20000 + 8 * 10000 + 4 * 5000 + 1500 - 13041500,
    note: '@Lê Hoàng Nam mượn 200.000 mua văn phòng phẩm', mentions: ['u-nam'], createdBy: 'u-lan', createdByName: 'Nguyễn Thị Lan',
    createdAt: vnAt(today, '13:58'), date: today,
  });
  // Thêm vài lần kiểm của 3 người trong 4 ngày (thừa, thiếu, khớp) để xem lịch sử và thống kê
  const cashSamples: [string, string, number, string, string, number, number][] = [
    // [uid, tên, ngày lùi, ca, giờ, tổng, chênh lệch]
    ['u-lan', 'Nguyễn Thị Lan', 1, 'Ca tối', '21:40', 8_650_000, 0],
    ['u-nam', 'Lê Hoàng Nam', 1, 'Ca sáng', '13:55', 5_120_000, -50_000],
    ['u-nam', 'Lê Hoàng Nam', 2, 'Ca tối', '21:35', 7_480_000, -200_000],
    ['u-mai', 'Võ Thị Mai', 2, 'Ca sáng', '13:50', 4_300_000, 20_000],
    ['u-lan', 'Nguyễn Thị Lan', 3, 'Ca sáng', '13:58', 6_015_000, 0],
    ['u-mai', 'Võ Thị Mai', 3, 'Ca tối', '21:45', 9_200_000, -10_000],
  ];
  cashSamples.forEach(([uid, name, back, shift, hm, total, diff], k) => {
    const date = addDays(today, -back);
    put('cashCounts', {
      id: `cc-s${k}`, storeCode: STORE, name: `${shift} ${date.slice(8)}/${date.slice(5, 7)} · ${name.split(' ').pop()}`,
      counts: { '500000': Math.floor(total / 500000), '10000': Math.round((total % 500000) / 10000) }, other: 0, personal: 0, lent: 0,
      total, sheets: Math.floor(total / 500000) + Math.round((total % 500000) / 10000), expected: total - diff, diff,
      note: '', mentions: [], createdBy: uid, createdByName: name, createdAt: vnAt(date, hm), date,
    });
  });

  // Báo cáo khai thác mẫu: 21 ngày gần nhất, mỗi người bán 0–5 đơn/ngày
  const sellers = ['u-nam', 'u-mai', 'u-khoa', 'u-tram', 'u-tu', 'u-vy', 'u-quan'];
  const pick = <T,>(arr: T[]) => arr[Math.floor(r() * arr.length)];
  const allReports: SalesReport[] = [];
  for (let back = 20; back >= 0; back--) {
    const date = addDays(today, -back);
    for (const uid of sellers) {
      const n = Math.floor(r() * (uid === 'u-quan' ? 2 : 6));
      for (let k = 0; k < n; k++) {
        const hh = 9 + Math.floor(r() * 12);
        const at = vnAt(date, `${String(hh).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}`);
        if (at > t) continue;
        const draft = emptyDraft();
        const main = pick(DEFAULT_CATALOG[0].items);
        let revenue = [6.5, 8.9, 12.4, 15.9, 9.5, 21.9, 4.8, 32][Math.floor(r() * 8)];
        draft.amounts[main.key] = revenue;
        // Ưu tiên và phụ kiện đều nhập doanh thu (triệu)
        if (r() < 0.45) {
          const acc = pick(DEFAULT_CATALOG[2].items).key;
          draft.amounts[acc] = [0.2, 0.3, 0.5][Math.floor(r() * 3)];
          revenue += draft.amounts[acc];
        }
        if (r() < 0.35) draft.amounts.sim = [0.05, 0.1][Math.floor(r() * 2)];
        if (r() < 0.4) draft.amounts[pick(['bh_roi_vo', 'bh_mo_rong', 'bh_1_doi_1'])] = [0.5, 0.8, 1.2, 1.6][Math.floor(r() * 4)];
        if (r() < 0.3) draft.amounts.vas = 0.3;
        draft.amounts = Object.fromEntries(Object.entries(draft.amounts).map(([k, v]) => [k, Math.round(v * 100) / 100]));
        draft.revenueExpr = vndText(Math.round(revenue * 100) / 100);
        draft.flags = { traGop: r() < 0.3, moVi: r() < 0.25, chienGia: r() < 0.15 };
        if (draft.flags.traGop) draft.slowText.traGop = vndText(Math.round(revenue * (0.3 + r() * 0.4) * 100) / 100);
        if (draft.flags.moVi) draft.slowText.moVi = vndText(Math.round(revenue * 0.1 * 100) / 100);
        const sum = summarize(draft, DEFAULT_CATALOG);
        const u = people.find((x) => x[0] === uid)!;
        const rep: SalesReport = {
          id: `sr-${date}-${uid}-${k}`,
          storeCode: STORE,
          uid,
          userName: u[1],
          userCode: (u[2].userCode as string) || null,
          date,
          createdAt: at,
          updatedAt: at,
          revenue: sum.revenue,
          revenueExpr: draft.revenueExpr,
          flags: draft.flags,
          slow: sum.slow,
          items: sum.items,
          amounts: sum.amounts,
          extras: [],
          names: sum.names,
          groupOf: Object.fromEntries(Object.keys({ ...sum.items, ...sum.amounts }).map((x) => [x, sum.groupOf[x]])),
          groupQty: sum.groupQty,
          qty: sum.qty,
          note: '',
          mentions: [],
          text: salesText(sum, draft, DEFAULT_CATALOG, { userCode: u[2].userCode as string, userName: u[1], storeCode: STORE, at, timeText: `${vnTime(at)} · ${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}` }),
        };
        allReports.push(rep);
        put('salesReports', rep as unknown as Doc);
      }
    }
  }
  // Số liệu cộng dồn (bản chạy thật do máy chủ tính)
  const dayMap = new Map<string, SalesReport[]>();
  allReports.forEach((x) => dayMap.set(`${x.date}_${x.uid}`, [...(dayMap.get(`${x.date}_${x.uid}`) || []), x]));
  const daily: Doc[] = [];
  dayMap.forEach((rs) => {
    const x = rs[0];
    const d = { ...sumAggs(rs.map(contribOf)), id: `${STORE}_${x.date}_${x.uid}`, storeCode: STORE, uid: x.uid, date: x.date, ym: x.date.slice(0, 7), userName: x.userName, userCode: x.userCode, updatedAt: t } as unknown as Doc;
    daily.push(d);
    put('salesDaily', d);
  });
  const months = new Map<string, Doc[]>();
  daily.forEach((d) => months.set(`${d.ym}_${d.uid}`, [...(months.get(`${d.ym}_${d.uid}`) || []), d]));
  const monthly: Doc[] = [];
  months.forEach((ds) => {
    const x = ds[0];
    const m = { ...sumAggs(ds as never[]), id: `${STORE}_${x.ym}_${x.uid}`, storeCode: STORE, uid: x.uid, ym: x.ym, userName: x.userName, userCode: x.userCode, updatedAt: t } as unknown as Doc;
    monthly.push(m);
    put('salesMonthly', m);
  });
  const storeDays = new Map<string, Doc[]>();
  daily.forEach((d) => storeDays.set(d.date as string, [...(storeDays.get(d.date as string) || []), d]));
  storeDays.forEach((ds, date) => put('salesStoreDaily', { ...sumAggs(ds as never[]), id: `${STORE}_${date}`, storeCode: STORE, date, ym: date.slice(0, 7), updatedAt: t } as unknown as Doc));
  const yms = new Set(monthly.map((m) => m.ym as string));
  yms.forEach((ym) => {
    const sorted = monthly.filter((m) => m.ym === ym).sort((a, b) => (b.rev100 as number) - (a.rev100 as number));
    put('salesRanks', { id: `${STORE}_${ym}`, storeCode: STORE, ym, ranks: Object.fromEntries(sorted.map((m, i) => [m.uid as string, i + 1])), total: sorted.length, updatedAt: t } as unknown as Doc);
  });

  // Kiểm kê mẫu (theo đợt, nhiều người phụ trách làm chung)
  const invAreas = [
    { id: 'ia-tivi', storeCode: STORE, name: 'Line Tivi', ownerUids: ['u-nam', 'u-khoa'], order: 0, active: true, createdAt: t - 20 * 86400000 },
    { id: 'ia-phone', storeCode: STORE, name: 'Tủ Phone & Tablet', ownerUids: ['u-tram', 'u-mai'], order: 1, active: true, createdAt: t - 20 * 86400000 },
    { id: 'ia-pk', storeCode: STORE, name: 'Vách Phụ kiện', ownerUids: ['u-vy', 'u-nam'], order: 2, active: true, createdAt: t - 20 * 86400000 },
    { id: 'ia-kho', storeCode: STORE, name: 'Kho tổng', ownerUids: ['u-hung', 'u-bao'], order: 3, active: true, createdAt: t - 20 * 86400000 },
  ];
  invAreas.forEach((a) => put('inventoryAreas', a as unknown as Doc));
  put('inventorySessions', {
    id: 'inv-s1',
    storeCode: STORE,
    title: `Kiểm kê định kỳ ${today.slice(8)}/${today.slice(5, 7)}`,
    note: 'Kiểm đếm toàn bộ hàng trưng bày và kho, đối chiếu số lượng dư/thiếu trước 21:00.',
    dueAt: vnAt(today, '21:00'),
    areas: invAreas.map(({ id, name, ownerUids }) => ({ id, name, ownerUids })),
    status: 'open',
    createdBy: 'u-quan',
    createdByName: 'Trần Minh Quân',
    createdAt: t - 5 * 3600000,
    updatedAt: t - 5 * 3600000,
  } as unknown as Doc);
  put('inventoryReports', {
    id: 'inv-s1_ia-phone',
    storeCode: STORE,
    sessionId: 'inv-s1',
    areaId: 'ia-phone',
    areaName: 'Tủ Phone & Tablet',
    uid: 'u-mai',
    userName: 'Võ Thị Mai',
    contributors: [{ uid: 'u-mai', name: 'Võ Thị Mai', at: t - 2 * 3600000 }],
    photos: [{ url: `demo:DMX:TU_PHONE:${today}:0:14h00`, thumbUrl: `demo:DMX:TU_PHONE:${today}:0:14h00`, capturedAt: t - 2 * 3600000 }],
    surplus: 0,
    shortage: 0,
    note: '',
    completed: true,
    issuePhotos: [],
    submittedAt: t - 2 * 3600000,
    updatedAt: t - 2 * 3600000,
    attempt: 1,
    review: { result: 'pass', note: '', by: 'u-quan', byName: 'Trần Minh Quân', at: t - 3600000 },
  } as unknown as Doc);
  put('inventoryReports', {
    id: 'inv-s1_ia-kho',
    storeCode: STORE,
    sessionId: 'inv-s1',
    areaId: 'ia-kho',
    areaName: 'Kho tổng',
    uid: 'u-hung',
    userName: 'Phạm Văn Hùng',
    contributors: [{ uid: 'u-hung', name: 'Phạm Văn Hùng', at: t - 90 * 60000 }],
    photos: [{ url: `demo:DMX:KHO:${today}:0:15h00`, thumbUrl: `demo:DMX:KHO:${today}:0:15h00`, capturedAt: t - 90 * 60000 }],
    surplus: 1,
    shortage: 2,
    note: 'Thiếu 2 bộ dây HDMI 2m đang đối chiếu phiếu xuất; dư 1 thùng nồi cơm Sharp.',
    completed: false,
    issuePhotos: [
      {
        url: `demo:DMX:GIA_DUNG:${today}:0:15h05`,
        thumbUrl: `demo:DMX:GIA_DUNG:${today}:0:15h05`,
        capturedAt: t - 85 * 60000,
        note: 'Thùng nồi cơm Sharp phát sinh ngoài kệ C2 chưa nhập mã',
      },
    ],
    submittedAt: t - 90 * 60000,
    updatedAt: t - 90 * 60000,
    attempt: 1,
    review: null,
  } as unknown as Doc);

  // ───── Bot LINE + Hộp triển khai (xem thử giao diện) ─────
  put('lineBots', { id: STORE, storeCode: STORE, connected: true, botName: 'Bot Kho 1234', basicId: '@123abcd', webhookOk: true, pushEnabled: false, quota: { limit: 200, used: 0, at: t }, ai: { enabled: true, keyHint: '…x7Qa', updatedByName: 'Trần Minh Quân' }, aiUsage: { month: today.slice(0, 7), vnd: 1240, runs: 46 } });
  // Coupon PMH demo: một lần nạp Giờ Vàng, một số mã đã được nhân viên lấy (để xem Thống kê nhận mã)
  {
    const prods = ['Tủ lạnh Aqua 189L', 'Máy giặt LG 9kg', 'Nồi chiên Philips', 'Quạt Toshiba', 'Tivi Samsung 55"'];
    // Tên LINE dạng "Mã kho_Tên_User" hoặc "Mã kho-Tên-User": 4 Nhân viên AIO + 1 quản lý (không tính trong Thống kê theo nhân viên)
    const who = ['1234_HÙNG_Hungpv', '1234_LAN_Lannt', 'CTH_1234_NAM_Namlh', '1234-BẢO-Baodq', '1234_QUÂN_Quantm'];
    for (let i = 0; i < 30; i++) {
      const usedIdx = i < 18 ? i : -1;
      const by = usedIdx >= 0 ? who[(usedIdx * 7) % 5 === 4 && usedIdx % 3 ? 0 : (usedIdx * 3) % 5] : undefined;
      put('lineCoupons', {
        id: `cp${i}`,
        storeCode: STORE,
        code: `GV${(482910 + i * 37).toString(36).toUpperCase()}`,
        type: 'Giờ Vàng',
        productName: prods[i % 5],
        status: usedIdx >= 0 ? 'USED' : 'UNUSED',
        usedBy: by,
        usedAt: usedIdx >= 0 ? t - usedIdx * (usedIdx < 8 ? 25 : 300) * 60000 : undefined,
        recipient: by || '',
        importBatchId: 'demo1',
        createdByName: 'Trần Minh Quân',
        createdAt: t - 3 * 86400000,
      } as unknown as Doc);
    }
  }
  // Lấy PMH từ admintnb.com: máy đang chạy, một yêu cầu đang lấy, một đang chờ, vài yêu cầu đã xong
  put('linePmhWeb', {
    id: STORE, storeCode: STORE, enabled: true, liffId: '2001234567-AbCdEfGh', gapSec: 30, lastStartAt: t - 4000,
    device: { id: 'demo', name: 'Chrome trên Windows', at: t + 365 * 86400000, state: 'ready' },
  });
  const pmhReq = (n: number, status: string, requesterName: string, name: string, ago: number, extra: Record<string, unknown> = {}) =>
    put('linePmhWebReqs', { id: `${STORE}_0${STORE}SO2612000${1000 + n}`, storeCode: STORE, orderId: `0${STORE}SO2612000${1000 + n}`, group: 'Gia dụng', name, requesterName, status, createdAt: t - ago * 60000, ...(status === 'queued' || status === 'running' ? {} : { doneAt: t - ago * 60000 + 70000 }), ...extra });
  pmhReq(4, 'running', 'Phạm Văn Hùng', 'Nồi cơm Kangaroo 1.8L', 1);
  pmhReq(5, 'queued', 'Lê Hoài Nam', 'Quạt đứng Senko', 0.5);
  pmhReq(1, 'done', 'Nguyễn Thị Lan', 'Nồi chiên Philips 4.1L', 140, { code: 'TNB4K8Q2M7' });
  pmhReq(2, 'done', 'Lê Hoài Nam', 'OPPO A6x', 95, { code: 'TNB9X3C5V1', reused: true });
  pmhReq(3, 'error', 'Phạm Văn Hùng', 'Tivi Samsung 55"', 40, { error: 'Mã đơn hàng không tồn tại' });
  pmhReq(6, 'done', 'Lê Hoài Nam', 'PMH 200.000Đ Mua Vivo Y19s', 60, { group: 'Vivo', code: 'TNB2V7Y1K9' });
  pmhReq(7, 'done', 'Nguyễn Thị Lan', 'PMH 500.000Đ Mua SMF + Tablet Trên 30 Triệu', 50, { group: 'Smartphone', code: 'TNB6R4T8W3' });
  // Lấy sai rồi huỷ: một phiếu đang chưa sử dụng, một phiếu hết hạn, một phiếu đã gửi admin
  const pmhBack = (n: number, status: string, requesterName: string, group: string, name: string, days: number, extra: Record<string, unknown> = {}) =>
    put('linePmhWebReturns', { id: `${STORE}_b${n}`, storeCode: STORE, code: `TNB0H${n}Q7Z${n}`, group, name, expiry: '', expiresAt: t + days * 86400000, status, orderId: `0${STORE}SO2612000${2000 + n}`, siteOrderId: `0${STORE}SO2612000${2000 + n}`, requesterUid: '', requesterName, takenAt: t - 65 * 60000, cancelledAt: t - 61 * 60000, cancelledByName: requesterName, updatedAt: t, ...extra });
  pmhBack(1, 'unused', 'Lê Hoài Nam', 'Samsung', 'PMH 1.000.000Đ Mua SMF Samsung Từ 20 Triệu', 3, { expiry: '03/01' });
  pmhBack(2, 'unused', 'Phạm Văn Hùng', 'Vivo', 'PMH 200.000Đ Mua Vivo Y19s', -1);
  pmhBack(3, 'returned', 'Nguyễn Thị Lan', 'Xiaomi', 'PMH 500.000Đ Mua Xiaomi Redmi Note 17 Pro 5G (8+256G)', 5, { returnedAt: t - 30 * 60000, returnedByName: 'Trần Minh Quân' });
  put('lineGroups', { id: `${STORE}_Cvung`, storeCode: STORE, groupId: 'Cvung', chatType: 'group', name: 'Triển khai Vùng 7', active: true, features: { capture: true }, memberCount: 38, lastEventAt: t - 20 * 60000 });
  const slide = (title: string, line: string) =>
    `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#fff3cd"/><text x="40" y="120" font-size="48" font-family="sans-serif" font-weight="700" fill="#b45309">${title}</text><text x="40" y="220" font-size="34" font-family="sans-serif" fill="#1f2937">${line}</text></svg>`)}`;
  const src = (n: number, kind: 'text' | 'image', text: string, at: number, byName = 'Trần Minh Quân', chatName = 'Chuyển tiếp · Trần Minh Quân') =>
    kind === 'text' ? { n, kind, text, byName, chatName, at } : { n, kind, url: text, mime: 'image/svg+xml', byName, chatName, at };
  put('lineDrafts', {
    id: 'ld1', storeCode: STORE, day: today, status: 'draft', kind: 'post', category: 'campaign',
    title: 'CTKM Tết: Tivi Samsung giảm đến 25%, tặng loa thanh',
    summary: 'Từ 15/12 đến 31/12/2026, tivi Samsung 55 inch trở lên giảm đến 20%, tặng kèm loa thanh HW-B450. Áp dụng mã CTKM2512 khi lên đơn. Không áp dụng đồng thời với trả góp 0%.',
    actions: ['Thay bảng giá khu tivi trước 9h ngày 15/12', 'Nhắc khách nhập mã CTKM2512 khi lên đơn'],
    dueAt: null, audience: 'all', brand: null, imageText: 'TẾT SALE · TIVI SAMSUNG GIẢM ĐẾN 20% · TẶNG LOA THANH HW-B450 · 15/12 – 31/12',
    sources: [src(1, 'text', 'Triển khai CTKM Tết Samsung: tivi 55" trở lên giảm đến 20% + tặng loa thanh HW-B450, từ 15/12 đến 31/12/2026. Mã CTKM2512. Không áp dụng cùng trả góp 0%. ST thay bảng giá trước 9h 15/12.', t - 25 * 60000), src(2, 'image', slide('TẾT SALE', 'Tivi Samsung giảm đến 20%'), t - 25 * 60000)],
    flags: [{ value: '25', level: 'missing' }], duplicateOf: null, model: 'claude-haiku-5-5', chatName: 'Chuyển tiếp · Trần Minh Quân', src: 'dm', createdAt: t - 23 * 60000, updatedAt: t - 23 * 60000,
  });
  put('lineDrafts', {
    id: 'ld2', storeCode: STORE, day: today, status: 'draft', kind: 'task', category: 'process',
    title: 'Báo cáo tồn kho máy lạnh trước 16h hôm nay',
    summary: 'Vùng yêu cầu các siêu thị đếm tồn thực tế máy lạnh Daikin và Panasonic, chụp ảnh kệ và báo cáo trước 16:00 hôm nay.',
    actions: ['Đếm tồn thực tế máy lạnh Daikin, Panasonic', 'Chụp ảnh kệ trưng bày', 'Gửi báo cáo trước 16:00'],
    dueAt: t + 3 * 3600000, audience: 'staff', brand: null, imageText: '',
    sources: [src(1, 'text', '@All Các ST đếm tồn thực tế máy lạnh Daikin + Panasonic, chụp kệ, báo cáo trước 16h hôm nay nhé.', t - 50 * 60000, 'Anh Tuấn QLV', 'Triển khai Vùng 7')],
    flags: [], duplicateOf: null, model: 'claude-haiku-5-5', chatName: 'Triển khai Vùng 7', src: 'group', createdAt: t - 48 * 60000, updatedAt: t - 48 * 60000,
  });
  put('lineDrafts', {
    id: 'ld3', storeCode: STORE, day: today, status: 'approved', kind: 'post', category: 'policy',
    title: 'Chính sách đổi trả mới cho phụ kiện',
    summary: 'Phụ kiện dưới 1.000.000đ được đổi mới trong 30 ngày nếu lỗi nhà sản xuất.',
    actions: [], dueAt: null, audience: 'all', brand: null, imageText: '',
    sources: [src(1, 'text', 'Áp dụng từ hôm nay: phụ kiện dưới 1.000.000đ lỗi NSX đổi mới trong 30 ngày.', t - 4 * 3600000)],
    flags: [], duplicateOf: null, model: 'claude-haiku-5-5', chatName: 'Chuyển tiếp · Trần Minh Quân', src: 'dm', createdAt: t - 4 * 3600000, updatedAt: t - 3 * 3600000,
    approved: { type: 'post', id: 'p1', byName: 'Trần Minh Quân', at: t - 3 * 3600000 }, shareCode: 'K7Q2',
  });

  void vnAt;
  // ---- Phân ca tuần: tuần này đã công bố, tuần sau đang soạn nháp; một yêu cầu đổi ca chờ duyệt ----
  {
    const ws = weekRange(today).from;
    const staff = people.map(([id]) => id).filter((id) => id !== 'u-quan');
    const rota = ['S', 'C', 'S', 'C', 'HC', 'S', 'C'];
    const planOf = (start: string) =>
      Object.fromEntries(
        [['u-quan', 'HC'] as const, ...staff.map((id, i) => [id, rota[i % rota.length]] as const)].map(([id, base], i) => [
          id,
          Object.fromEntries(Array.from({ length: 7 }, (_, k) => [addDays(start, k), (k + i) % 7 === 6 ? 'OFF' : k % 2 && base !== 'HC' ? (base === 'S' ? 'C' : 'S') : base])),
        ]),
      );
    put('shiftWeeks', { id: `${STORE}_${ws}`, storeCode: STORE, weekStart: ws, status: 'published', plan: planOf(ws), updatedAt: t - 3 * 86400000, updatedBy: 'u-quan', updatedByName: 'Trần Minh Quân', publishedAt: t - 3 * 86400000 } as unknown as Doc);
    const next = addDays(ws, 7);
    put('shiftWeeks', { id: `${STORE}_${next}`, storeCode: STORE, weekStart: next, status: 'draft', plan: planOf(next), updatedAt: t - 3600000, updatedBy: 'u-quan', updatedByName: 'Trần Minh Quân', publishedAt: null } as unknown as Doc);
    const swapDay = addDays(today, 1) < addDays(ws, 7) ? addDays(today, 1) : today;
    const cur = planOf(ws) as Record<string, Record<string, string>>;
    put('shiftSwaps', { id: 'sw-1', storeCode: STORE, uid: 'u-nam', userName: 'Lê Hoàng Nam', date: swapDay, weekStart: ws, fromKey: cur['u-nam'][swapDay], toKey: cur['u-nam'][swapDay] === 'S' ? 'C' : 'S', withUid: null, withName: null, reason: 'Có việc gia đình', status: 'pending', createdAt: t - 2 * 3600000 } as unknown as Doc);
  }

  return db;
}
