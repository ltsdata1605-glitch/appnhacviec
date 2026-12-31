// Lịch lặp lại cho điểm danh và bài test CTKM. Mỗi kỳ (hằng ngày / tuần / tháng) tạo một bản ghi mới,
// copy từ bản gốc. Bản sao trong src/lib/repeat.ts dùng cùng quy tắc ngày.
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';

type Repeat = { type: 'daily' | 'weekly' | 'monthly'; days?: number[]; time: string };

const VN = 7 * 3600000;
/** Máy chủ bắt đầu tạo kỳ mới từ mốc này (tránh giờ yên lặng 22:00–06:00) */
const SEND_MINUTES = 7 * 60;
const p2 = (n: number) => String(n).padStart(2, '0');
const vnDate = (ms: number) => {
  const d = new Date(ms + VN);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
};
const vnMinutes = (ms: number) => {
  const d = new Date(ms + VN);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const vnAt = (date: string, time: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh || 0, mm || 0) - VN;
};
/** 1 = Thứ Hai … 7 = Chủ Nhật */
const weekdayOf = (date: string) => {
  const wd = new Date(vnAt(date, '12:00') + VN).getUTCDay();
  return wd === 0 ? 7 : wd;
};

export function repeatDueOn(r: Repeat | null | undefined, date: string): boolean {
  if (!r) return false;
  if (r.type === 'daily') return true;
  if (r.type === 'weekly') return (r.days || []).includes(weekdayOf(date));
  return (r.days || []).includes(Number(date.slice(8)));
}

/** Giờ hạn phải dạng HH:mm, không thì bỏ qua (tránh tạo hạn chót sai) */
const validTime = (r: Repeat) => /^\d{2}:\d{2}$/.test(r.time || '');

const db = () => getFirestore();

async function notifyUsers(uids: string[], storeCode: string, msg: { title: string; body: string; link: string }) {
  const uniq = [...new Set(uids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 400) {
    const batch = db().batch();
    for (const uid of uniq.slice(i, i + 400))
      batch.set(db().collection('notifications').doc(), {
        uid,
        storeCode,
        fromUid: 'system',
        fromName: 'Nhắc việc',
        title: msg.title.slice(0, 190),
        body: msg.body.slice(0, 990),
        link: msg.link,
        level: 'high',
        urgent: false,
        read: false,
        createdAt: Date.now(),
      });
    await batch.commit();
  }
}

/** Tạo bản ghi của kỳ; đã có (chạy lại) thì bỏ qua nhờ id cố định theo ngày */
async function createOnce(ref: FirebaseFirestore.DocumentReference, data: Record<string, unknown>): Promise<boolean> {
  try {
    await ref.create(data);
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 6) return false; // ALREADY_EXISTS
    throw e;
  }
}

/** Mỗi 5 phút (sau 07:00): tạo kỳ mới cho điểm danh và bài test có lịch lặp lại */
export async function repeatTick(now: number) {
  if (vnMinutes(now) < SEND_MINUTES) return;
  const today = vnDate(now);

  const rcs = await db().collection('rollcalls').where('repeat', '!=', null).get();
  for (const doc of rcs.docs) {
    const src = doc.data() as Record<string, any>;
    if (src.repeatDate === today || !repeatDueOn(src.repeat, today) || !validTime(src.repeat)) continue;
    try {
      const id = `${doc.id}_${today}`;
      const { repeat: _r, repeatDate: _d, ...rest } = src;
      // Danh sách bình luận nằm riêng: chép trước, tạo điểm danh xong máy chủ chia ngay
      const pool = src.comments ? (await db().doc(`rollcallPools/${doc.id}`).get()).data() : null;
      if (pool) await db().doc(`rollcallPools/${id}`).set({ ...pool, id });
      const created = await createOnce(db().doc(`rollcalls/${id}`), {
        ...rest,
        id,
        seriesOf: doc.id,
        repeat: null,
        repeatDate: null,
        dueAt: vnAt(today, src.repeat.time),
        // Có showAt = bây giờ: máy chủ báo người điểm danh ở lần quét 5 phút tiếp theo
        showAt: now,
        closed: false,
        closedAt: null,
        closedByName: null,
        doneBy: {},
        progress: {},
        reminded: {},
        repeatNextAt: src.repeatMinutes ? now + src.repeatMinutes * 60000 : null,
        createdAt: now,
        updatedAt: now,
      });
      if (created) logger.info('repeat rollcall', id);
      await doc.ref.update({ repeatDate: today });
    } catch (e) {
      logger.error('repeat rollcall', doc.id, e);
    }
  }

  const qs = await db().collection('quizzes').where('repeat', '!=', null).get();
  for (const doc of qs.docs) {
    const src = doc.data() as Record<string, any>;
    if (src.status === 'draft' || src.repeatDate === today || !repeatDueOn(src.repeat, today) || !validTime(src.repeat)) continue;
    try {
      const keys = await db().doc(`quizKeys/${doc.id}`).get();
      const members = (src.assignees || []).length ? await db().getAll(...(src.assignees as string[]).map((u) => db().doc(`users/${u}`))) : [];
      const assignees = members.filter((s) => s.exists && s.get('status') === 'active' && s.get('storeCode') === src.storeCode).map((s) => s.id);
      if (keys.exists && assignees.length) {
        const id = `${doc.id}_${today}`;
        const { repeat: _r, repeatDate: _d, ...rest } = src;
        const created = await createOnce(db().doc(`quizzes/${id}`), {
          ...rest,
          id,
          seriesOf: doc.id,
          repeat: null,
          repeatDate: null,
          status: 'open',
          assignees,
          publishedAt: now,
          openAt: null,
          closedAt: null,
          closedBy: null,
          dueAt: vnAt(today, src.repeat.time),
          reminded: {},
          createdAt: now,
          updatedAt: now,
        });
        if (created) {
          // Đề giống nhau: copy nguyên câu hỏi và đáp án
          await createOnce(db().doc(`quizKeys/${id}`), { ...(keys.data() as Record<string, unknown>), id });
          await notifyUsers(assignees, src.storeCode, {
            title: `Bài test mới: ${src.title}`,
            body: `${src.questionCount || 0} câu${src.timeLimitMin ? ` · ${src.timeLimitMin} phút` : ''} · hạn ${src.repeat.time}`,
            link: `quiz:${id}`,
          });
          logger.info('repeat quiz', id);
        }
      }
      await doc.ref.update({ repeatDate: today });
    } catch (e) {
      logger.error('repeat quiz', doc.id, e);
    }
  }
}
