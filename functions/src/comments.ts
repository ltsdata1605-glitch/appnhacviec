/**
 * Bình luận có sẵn cho clip TikTok, Facebook trong điểm danh: người tạo dán danh sách câu, máy chủ chia ngẫu nhiên.
 *
 *  rollcalls/{id}.comments             có câu để chia
 *  rollcallPools/{id}.items            câu người tạo dán cho từng việc (chỉ người được giao việc đọc được)
 *  rollcallComments/{id}_{uid}.items   câu của một người ở từng việc (chỉ người đó và người được giao việc xem được)
 *
 * Một câu chỉ giao cho một người trong cả điểm danh. Hết câu thì người còn lại chưa có, không giao trùng.
 */
import { randomInt } from 'crypto';
import { getFirestore, type DocumentReference } from 'firebase-admin/firestore';

export interface DealItem {
  id: string;
  text: string;
  link?: string;
}
export interface DealConfig {
  storeCode?: string;
  comments?: boolean;
  /** Đổi mốc này: chia lại cho người còn thiếu (vừa dán thêm câu, có người mới) */
  commentsAsk?: number | null;
  items?: DealItem[];
  audience?: unknown;
  closed?: boolean;
}
type Texts = Record<string, string>;

/** So trùng: không kể hoa thường, dấu câu, biểu tượng, khoảng trắng. Câu chỉ có biểu tượng thì so nguyên văn */
export const sameKey = (s: string): string => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || s.trim();

const keyOf = (r: DealConfig) => JSON.stringify([!!r.comments && !r.closed, r.commentsAsk || 0, r.audience || null, (r.items || []).map((i) => i.id)]);
export const wantsDeal = (a: DealConfig, b: DealConfig | null): boolean => !!a.comments && !a.closed && (!b || keyOf(a) !== keyOf(b));

/**
 * Chia câu. old: câu đã giao trước đây (kể cả người đã rời nhóm: câu của họ có thể đã đăng, không giao lại).
 * Giữ câu cũ khi việc đã tích hoặc câu vẫn còn trong danh sách; còn lại bốc ngẫu nhiên câu chưa ai có.
 */
export function deal(itemIds: string[], uids: string[], pool: Record<string, string[]>, old: Map<string, Texts>, ticked: Map<string, Record<string, number>>, rand: (n: number) => number = (n) => randomInt(n)): Map<string, Texts> {
  const out = new Map<string, Texts>(uids.map((u) => [u, {}]));
  const used = new Set<string>();
  for (const [uid, texts] of old) if (!out.has(uid)) Object.values(texts).forEach((t) => used.add(sameKey(t)));
  const inPool = new Map(itemIds.map((id) => [id, new Set((pool[id] || []).map(sameKey))]));
  // Câu đã dùng rồi (việc đã tích) giữ trước, rồi mới tới câu chưa dùng
  for (const done of [true, false])
    for (const [uid, mine] of out)
      for (const id of itemIds) {
        const t = old.get(uid)?.[id];
        if (!t || mine[id] || !!ticked.get(uid)?.[id] !== done || used.has(sameKey(t)) || (!done && !inPool.get(id)!.has(sameKey(t)))) continue;
        mine[id] = t;
        used.add(sameKey(t));
      }
  for (const id of itemIds) {
    const left = [...(pool[id] || [])];
    for (const mine of out.values()) {
      while (!mine[id] && left.length) {
        const [t] = left.splice(rand(left.length), 1);
        if (used.has(sameKey(t))) continue;
        mine[id] = t;
        used.add(sameKey(t));
      }
    }
  }
  return out;
}

/** Chia trong một giao dịch: hai lần lưu liền nhau không giao trùng câu */
export async function dealComments(id: string, uids: string[]) {
  const db = getFirestore();
  await db.runTransaction(async (tx) => {
    const [rcSnap, poolSnap, olds, progress] = await Promise.all([
      tx.get(db.doc(`rollcalls/${id}`)),
      tx.get(db.doc(`rollcallPools/${id}`)),
      tx.get(db.collection('rollcallComments').where('rollcallId', '==', id)),
      tx.get(db.collection('rollcallProgress').where('rollcallId', '==', id)),
    ]);
    const rc = rcSnap.data() as DealConfig | undefined;
    if (!rc?.comments || rc.closed) return;
    const pool = (poolSnap.get('items') || {}) as Record<string, string[]>;
    const old = new Map(olds.docs.map((d) => [d.get('uid') as string, (d.get('items') || {}) as Texts]));
    const ticked = new Map(progress.docs.map((d) => [d.get('uid') as string, (d.get('items') || {}) as Record<string, number>]));
    const out = deal((rc.items || []).map((i) => i.id), uids, pool, old, ticked);
    for (const [uid, items] of out) {
      const was = old.get(uid) || {};
      const keys = Object.keys(items);
      if (keys.length === Object.keys(was).length && keys.every((k) => was[k] === items[k])) continue;
      tx.set(db.doc(`rollcallComments/${id}_${uid}`), { id: `${id}_${uid}`, rollcallId: id, storeCode: rc.storeCode, uid, items, updatedAt: Date.now() });
    }
  });
}

export async function dropComments(id: string) {
  const db = getFirestore();
  const snap = await db.collection('rollcallComments').where('rollcallId', '==', id).get();
  const refs: DocumentReference[] = [...snap.docs.map((d) => d.ref), db.doc(`rollcallPools/${id}`)];
  for (let i = 0; i < refs.length; i += 400) {
    const batch = db.batch();
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
}
