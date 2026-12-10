// Thư viện câu nhắc nghỉ ngơi do quản lý gửi cho nhân viên chưa nghỉ trong 7 ngày gần nhất.
// Dùng {ten} để thay bằng tên gọi. Nhắc nhẹ nhàng, không trách móc, không ép buộc.

import { shortName } from './text';

export type RestReminderTone = 'nhẹ nhàng' | 'động viên' | 'quan tâm' | 'vui vẻ';

export interface RestReminder {
  tone: RestReminderTone;
  text: string;
}

export const REST_REMINDERS: RestReminder[] = [
  // Nhẹ nhàng
  { tone: 'nhẹ nhàng', text: '{ten} ơi, đã lâu rồi chưa thấy {ten} xin nghỉ. Sắp xếp một ngày nghỉ để thư giãn nhé!' },
  { tone: 'nhẹ nhàng', text: 'Nhắc nhẹ {ten}: đã một tuần rồi chưa có ngày nghỉ nào. Chọn một ngày phù hợp và báo nghỉ nhé.' },
  { tone: 'nhẹ nhàng', text: 'Chào {ten}, quản lý nhắc bạn xem lại lịch, chọn một ngày nghỉ để nạp lại năng lượng nhé.' },
  { tone: 'nhẹ nhàng', text: '{ten} thấy tuần này kín lịch chưa? Nếu được, hãy dành một ngày để nghỉ ngơi nhé.' },
  { tone: 'nhẹ nhàng', text: 'Gửi {ten} lời nhắc nhỏ: nghỉ một ngày không làm mất việc, mà giúp làm việc tốt hơn về sau.' },
  { tone: 'nhẹ nhàng', text: 'Hi {ten}, dạo này kho vẫn ổn nhờ có bạn. Bạn cũng nhớ sắp xếp ngày nghỉ cho mình nhé.' },
  { tone: 'nhẹ nhàng', text: '{ten} đừng quên lên lịch ngày nghỉ trong tuần tới. Nếu cần đổi ca, cứ nói với quản lý nhé.' },
  { tone: 'nhẹ nhàng', text: 'Nhắc {ten} báo nghỉ một ngày trong thời gian tới để có khoảng thở nhé. Quản lý sẽ sắp xếp ca ổn thoả.' },
  { tone: 'nhẹ nhàng', text: 'Tuần này {ten} có muốn nghỉ một ngày không? Nói với quản lý để mình cùng sắp xếp.' },
  { tone: 'nhẹ nhàng', text: '{ten} ơi, nghỉ ngơi là một phần của công việc khoẻ mạnh. Chọn một ngày rồi báo nghỉ nhé.' },
  // Động viên
  { tone: 'động viên', text: '{ten} làm việc rất chăm chỉ. Giờ là lúc bạn được nghỉ, chọn một ngày rồi báo cho quản lý nhé!' },
  { tone: 'động viên', text: 'Cảm ơn {ten} đã cố gắng suốt thời gian qua. Hãy dành một ngày cho bản thân nhé!' },
  { tone: 'động viên', text: 'Kho đang cần một {ten} tươi tắn và đầy năng lượng. Nạp năng lượng bằng một ngày nghỉ nào!' },
  { tone: 'động viên', text: '{ten} xứng đáng có một ngày nghỉ thật trọn vẹn. Báo nghỉ đi, quản lý ủng hộ bạn!' },
  { tone: 'động viên', text: 'Người làm việc giỏi cũng cần nghỉ để đi tiếp. Chọn ngày nghỉ cho mình nhé {ten}!' },
  { tone: 'động viên', text: 'Đi đường dài cần có lúc dừng chân. {ten} hãy chọn một ngày nghỉ để sạc lại năng lượng nhé.' },
  { tone: 'động viên', text: '{ten} là người quan trọng của cả kho. Hãy giữ sức khoẻ bằng một ngày nghỉ đúng nghĩa nhé!' },
  { tone: 'động viên', text: 'Đã đến lúc {ten} tự thưởng cho mình một ngày nghỉ. Báo nghỉ ngay hôm nay nhé!' },
  { tone: 'động viên', text: 'Mỗi ngày nghỉ là một khoảng sạc để {ten} tiếp tục bứt phá. Chọn ngày phù hợp và báo nghỉ nhé!' },
  { tone: 'động viên', text: 'Cả kho luôn cần {ten} khoẻ mạnh và vui vẻ. Hãy cho mình một ngày nghỉ để tái tạo năng lượng nhé!' },
  // Quan tâm
  { tone: 'quan tâm', text: '{ten} ơi, quản lý muốn hỏi thăm: dạo này bạn có ổn không? Nếu thấy mệt, hãy nghỉ một ngày nhé.' },
  { tone: 'quan tâm', text: 'Sức khoẻ của {ten} quan trọng hơn mọi chỉ tiêu. Nếu cần, hãy nghỉ một ngày và báo quản lý nhé.' },
  { tone: 'quan tâm', text: '{ten} đã làm việc liên tục một thời gian. Có gì cần hỗ trợ thì cứ nói, và nhớ dành thời gian nghỉ ngơi nhé.' },
  { tone: 'quan tâm', text: 'Quản lý muốn bạn luôn khoẻ và vui. {ten} hãy sắp xếp một ngày nghỉ để chăm sóc bản thân nhé.' },
  { tone: 'quan tâm', text: 'Nếu {ten} đang có việc riêng hoặc mệt mỏi, cứ nói với quản lý. Ngày nghỉ luôn có chỗ cho bạn.' },
  { tone: 'quan tâm', text: '{ten} đừng ngại xin nghỉ khi cần. Nghỉ ngơi đúng lúc giúp bạn làm việc lâu dài hơn.' },
  { tone: 'quan tâm', text: 'Gửi {ten} lời nhắc để chăm sóc bản thân: ngủ đủ giấc, ăn đúng bữa và một ngày nghỉ thật thư thái.' },
  { tone: 'quan tâm', text: '{ten} ơi, nếu thấy căng thẳng thì một ngày nghỉ sẽ giúp đầu óc nhẹ hơn. Báo quản lý khi bạn sẵn sàng nhé.' },
  // Vui vẻ
  { tone: 'vui vẻ', text: 'Hey {ten}, lâu rồi không thấy bạn xin nghỉ đó nha! Chọn một ngày đi chơi cho khoẻ nào.' },
  { tone: 'vui vẻ', text: '{ten} ơi, kho nhớ nụ cười của bạn ngoài ca làm đó! Báo nghỉ một ngày để đi chơi nhé.' },
  { tone: 'vui vẻ', text: 'Nhắc {ten} một chút thôi: đừng để lịch nghỉ trống trơn mãi. Chọn ngày rồi báo nghỉ, đi chơi vui nhé!' },
  { tone: 'vui vẻ', text: 'Thông báo khẩn: {ten} cần được nghỉ ngơi! Mở Lịch nghỉ, chọn một ngày và tận hưởng nhé.' },
  { tone: 'vui vẻ', text: '{ten} ơi, đừng để pin cạn trước khi sạc đó! Báo nghỉ một ngày để nạp lại năng lượng nhé.' },
];

/**
 * Chọn một câu nhắc cho nhân viên. Tránh lặp lại câu vừa gửi cho cùng người (nếu quản lý nhắc nhiều lần).
 * `avoid` là các câu đã gửi gần đây cho người này (đã thay {ten}).
 */
export function pickRestReminder(name: string, avoid: string[] = []): string {
  const first = shortName(name);
  const texts = REST_REMINDERS.map((r) => r.text.replaceAll('{ten}', first));
  const fresh = texts.filter((t) => !avoid.includes(t));
  const list = fresh.length ? fresh : texts;
  return list[Math.floor(Math.random() * list.length)];
}

/** Tiêu đề thông báo gửi đi */
export const REST_REMINDER_TITLE = 'Nhắc nghỉ ngơi';
