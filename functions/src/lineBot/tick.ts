/**
 * Mỗi 5 phút:
 *  - Gần hạn: thông báo app (miễn phí) cho người nhận đã liên kết mà chưa phản hồi.
 *            Push LINE đặc biệt: CHỈ khi bot + nhóm + yêu cầu đều bật, ngoài giờ yên lặng, đủ hạn mức + dự trữ. Tối đa 1 lần.
 *  - Hết hạn: đóng yêu cầu, gửi tóm tắt cho người tạo qua app (miễn phí).
 *  - Lịch gửi tin vào nhóm (push, mặc định không gửi: cần bật push đặc biệt cho bot và nhóm).
 *  - Mã PMH đang giữ quá 15 phút người xin chưa bấm "Nhận mã": hoàn về kho, báo người xin qua app; báo nhóm bằng push
 *    CHỈ khi kho + nhóm bật push đặc biệt (không thì báo ở lần trả lời PMH kế tiếp trong nhóm, miễn phí).
 *  - Mã PMH hết hạn còn trong kho (chưa cấp / chưa dùng): tự xoá, không hỏi.
 *  - Lấy mã từ admintnb.com: báo kết quả cho người đã đóng form, bỏ yêu cầu chờ quá 60 phút.
 *  - Dọn: bản nháp quá 24 giờ, mã liên kết hết hạn, dấu chống trùng cũ.
 */
import { cleanupChat } from './chat';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { clip, isQuiet, lineText, nameList, nudgeText, phaseOf, progressOf, pushDecision, remainText, statusOf, vnMinutesOf, type RequestDoc } from './core';
import { getQuota, groupMemberCount, pushGuarded } from './line';
import { runSchedules } from './extras';
import { purgeExpired, releaseHolds, takeReturnNotices } from './coupons';
import { webTick } from './pmhWeb';
import { fs, loadBot, loadGroup, loadSecrets, loadStore, notifyApp } from './store';

// 1000 kho: lấy hết yêu cầu đang mở (trước đây chỉ 500, phần còn lại không được nhắc / đóng), xử lý 20 yêu cầu cùng lúc
export const lineBotTick = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Asia/Ho_Chi_Minh', region: 'asia-southeast1', retryCount: 0, timeoutSeconds: 300 }, async () => {
  const now = Date.now();
  const open = await fs().collection('lineRequests').where('status', '==', 'open').get();
  const docs = open.docs;
  let next = 0;
  const worker = async () => {
    while (next < docs.length) {
      const doc = docs[next++];
      const r = { ...(doc.data() as RequestDoc), id: doc.id };
      try {
        await tickRequest(r, now);
      } catch (e) {
        logger.error('[lineBot] tick lỗi', { id: r.id, message: (e as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(20, docs.length) }, worker));
  // Mã PMH xin qua bot mà người xin không bấm "Nhận mã" trong 15 phút: hoàn về kho (báo người xin qua app)
  const released = await releaseHolds(now).catch((e) => {
    logger.warn('[lineBot] hoàn mã giữ lỗi', { message: (e as Error).message });
    return [];
  });
  await pushReturnNotices(released, now).catch((e) => logger.warn('[lineBot] báo hoàn mã lỗi', { message: (e as Error).message }));
  await runSchedules(now).catch((e) => logger.warn('[lineBot] lịch gửi lỗi', { message: (e as Error).message }));
  // Mã PMH hết hạn còn trong kho: tự xoá, không hỏi
  await purgeExpired(now).catch((e) => logger.warn('[lineBot] dọn mã hết hạn lỗi', { message: (e as Error).message }));
  await webTick(now).catch((e) => logger.warn('[lineBot] hàng đợi PMH lỗi', { message: (e as Error).message }));
  await cleanupChat(now).catch((e) => logger.warn('[lineBot] dọn trợ lý lỗi', { message: (e as Error).message }));
  await cleanup(now).catch((e) => logger.warn('[lineBot] dọn dẹp lỗi', { message: (e as Error).message }));
});

/** Người còn phải phản hồi (loại cần trả lời: chưa trả lời; loại xác nhận: chưa bấm) */
const waiting = (r: RequestDoc) => r.targets.filter((t) => statusOf(r, t.key) !== 'replied');

async function tickRequest(r: RequestDoc, now: number) {
  const ref = fs().doc(`lineRequests/${r.id}`);
  const phase = phaseOf(r, now);

  if (phase === 'after') {
    const p = progressOf(r);
    await ref.update({ status: 'closed', closedAt: now, closedByName: 'Hết hạn', 'reminded.appAfter': now });
    if (r.createdByUid) {
      const missing = waiting(r).map((t) => t.name);
      await notifyApp([r.createdByUid], r.storeCode, {
        title: `🔒 Hết hạn · ${clip(r.title, 80)}`,
        body: `${p.done}/${p.total} đã ${r.mode === 'ack' ? 'xác nhận' : 'trả lời'}.${missing.length ? ` Chưa phản hồi: ${nameList(missing, 15)}` : ' Đủ cả rồi 🎉'}`,
        link: `linereq:${r.id}`,
      });
    }
    return;
  }
  if (phase !== 'before') return;

  if (!r.reminded?.appBefore) {
    const uids = waiting(r)
      .map((t) => t.uid)
      .filter((u): u is string => !!u && u !== r.createdByUid);
    await ref.update({ 'reminded.appBefore': now });
    if (uids.length)
      await notifyApp(uids, r.storeCode, {
        title: `⏰ Sắp hết hạn · ${clip(r.title, 80)}`,
        body: `${remainText(r.deadline, now)}. Bạn chưa ${r.mode === 'ack' ? 'xác nhận' : 'phản hồi'} trong nhóm “${r.groupName || 'LINE'}”.`,
        link: `linereq:${r.id}`,
        level: 'high',
      });
  }

  // Push LINE đặc biệt (tốn hạn mức): mặc định không chạy
  if (r.push && !r.reminded?.pushBefore && !r.reminded?.pushSkip) {
    const text = nudgeText(r, now);
    if (!text) return;
    const [bot, group, store, sec] = await Promise.all([loadBot(r.storeCode), loadGroup(r.storeCode, r.groupId), loadStore(r.storeCode), loadSecrets(r.storeCode)]);
    if (!sec) return;
    const quota = await getQuota(sec.token);
    const recipients = group?.chatType === 'group' ? await groupMemberCount(sec.token, r.groupId) : null;
    const decision = pushDecision({
      botEnabled: !!bot?.pushEnabled,
      groupEnabled: !!group?.pushEnabled,
      requestEnabled: true,
      quiet: isQuiet(vnMinutesOf(now), store?.quietStart, store?.quietEnd),
      quota,
      recipients,
      reserve: bot?.quotaReserve ?? 50,
    });
    await fs().doc(`lineBots/${r.storeCode}`).set({ quota: { ...quota, at: now } }, { merge: true });
    if (!decision.ok) {
      await ref.update({ 'reminded.pushSkip': decision.reason });
      logger.info('[lineBot] bỏ push đặc biệt', { id: r.id, reason: decision.reason });
      return;
    }
    // Ghi mốc trước khi gửi: lỗi mạng cũng không gửi lần hai (thà thiếu một lần nhắc còn hơn tốn hạn mức gấp đôi)
    await ref.update({ 'reminded.pushBefore': now });
    await pushGuarded(sec.token, r.groupId, [lineText(text)]);
  }
}

async function cleanup(now: number) {
  const drafts = await fs().collection('lineRequests').where('status', '==', 'draft').where('createdAt', '<', now - 86400000).limit(200).get();
  const codes = await fs().collection('lineLinkCodes').where('expiresAt', '<', now).limit(200).get();
  const events = await fs().collection('lineEvents').where('at', '<', now - 3 * 86400000).limit(400).get();
  // Bộ đếm khen/đọc ảnh theo ngày: chỉ cần trong ngày, giữ 3 ngày rồi xoá
  const praise = await fs().collection('linePraise').where('expireAt', '<', now).limit(200).get();
  const batch = fs().batch();
  praise.docs.forEach((d) => batch.delete(d.ref));
  drafts.docs.filter((d) => !(d.get('multi') && Number(d.get('deadline')) > now)).forEach((d) => batch.update(d.ref, { status: 'cancelled', closedAt: now, closedByName: 'Bản nháp quá 24 giờ' }));
  codes.docs.forEach((d) => batch.delete(d.ref));
  events.docs.forEach((d) => batch.delete(d.ref));
  if (drafts.size + codes.size + events.size + praise.size) await batch.commit();
}

/** Push báo "mã đã hoàn về kho" vào nhóm — chỉ khi bot + nhóm bật push đặc biệt, ngoài giờ yên lặng, đủ hạn mức + dự trữ */
async function pushReturnNotices(released: { storeCode: string; chatId: string }[], now: number) {
  const chats = [...new Set(released.filter((r) => r.chatId).map((r) => `${r.storeCode}|${r.chatId}`))];
  for (const key of chats) {
    const [storeCode, chatId] = key.split('|');
    const [bot, group, store, sec] = await Promise.all([loadBot(storeCode), loadGroup(storeCode, chatId), loadStore(storeCode), loadSecrets(storeCode)]);
    if (!sec || !bot?.pushEnabled || !group?.pushEnabled) continue; // mặc định: báo ở lần trả lời kế tiếp
    const quota = await getQuota(sec.token);
    const recipients = group.chatType === 'group' ? await groupMemberCount(sec.token, chatId) : null;
    const decision = pushDecision({ botEnabled: true, groupEnabled: true, requestEnabled: true, quiet: isQuiet(vnMinutesOf(now), store?.quietStart, store?.quietEnd), quota, recipients, reserve: bot.quotaReserve ?? 50 });
    if (!decision.ok) continue;
    // Lấy (và xoá) báo trước khi gửi: lỗi mạng cũng không gửi lần hai
    const text = await takeReturnNotices(storeCode, chatId);
    if (text) await pushGuarded(sec.token, chatId, [lineText(text)]);
  }
}
