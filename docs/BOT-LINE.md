# Bot LINE — hướng dẫn cài đặt và sử dụng

Đặc tả đầy đủ: `docs/BOT-LINE-DAC-TA.md` trong repo `report`. Tài liệu này chỉ nói cách triển khai và dùng.

## Nguyên tắc
- **Miễn phí**: mọi tin của bot là *reply* (không tính hạn mức). Nhắc việc ngoài LINE đi qua thông báo của app (FCM, miễn phí).
- **Liệt kê tên, không tag.**
- **Push đặc biệt** (tốn hạn mức) **tắt mặc định**. Chỉ chạy khi bật cả 3 công tắc: Bot › Cài đặt, Nhóm, và từng yêu cầu; ngoài giờ yên lặng; còn đủ hạn mức (thành viên nhóm + dự phòng, mặc định 50). Tối đa 1 lần cho mỗi yêu cầu.
- **Kế thừa theo kho**: bot gắn với `storeCode`. Ai là quản lý của kho đó đều thấy và quản lý bot.

## Triển khai
1. Deploy functions, rules và indexes:
   ```bash
   firebase deploy --only functions,firestore
   ```
2. Tạo kênh **Messaging API** trên LINE Developers (gói miễn phí). Lấy **Channel access token (long-lived)** và **Channel secret**. Trong LINE Official Account Manager: bật *Cho phép tham gia nhóm*, tắt *Tin trả lời tự động*.
3. Trong app: **Công việc › Bot LINE › Kết nối**, dán token và secret. App tự đặt Webhook URL (`…/lineWebhook?s=<mã kho>`) và kiểm tra.
4. Thêm bot vào nhóm LINE. Mọi người gõ `/thamgia` một lần để bot biết tên.
5. Nhân viên: **Cá nhân › Liên kết LINE**, lấy mã 6 số rồi nhắn `/lienket 123456` cho bot (chat riêng hoặc trong nhóm).

## Lệnh trong nhóm
| Lệnh | Tác dụng |
|---|---|
| `/yeucau <tiêu đề> <hạn> @A @B` | Tạo yêu cầu cần trả lời. Hạn: `60`, `2h`, `17:00`, `hetngay`. Không tag ai = cả nhóm |
| `/xacnhan <tiêu đề> …` | Yêu cầu chỉ cần bấm **Đã nhận** (hạn mặc định cuối ngày) |
| `/gui MÃ` | Gửi thẻ yêu cầu soạn từ app vào nhóm |
| `/ds` · `/tiendo MÃ` · `/nhac MÃ` · `/dong MÃ` | Danh sách, tiến độ, nhắc (liệt kê tên), đóng |
| `/viec <nội dung> @A` | Tạo việc trong app |
| `/xinphep <nội dung>` | Gửi đề xuất cho quản lý duyệt bằng nút |
| `/ghi <nội dung>` · `/ghi ds` | Ghi chú nhóm |
| `/lienket 123456` · `/thamgia` · `/id` · `/hd` | Liên kết, đăng ký tên, xem ID, hướng dẫn |

Trả lời: nhắn bất kỳ tin nào (hoặc trả lời trích dẫn thẻ) trong thời gian yêu cầu còn mở → bot ghi nhận. Nút **Xác nhận đã đọc** ghi nhận đã đọc.

**Nhắc ghép (miễn phí)**: khi gần hạn hoặc quá hạn, lần tiếp theo có người nhắn trong nhóm thì bot trả lời kèm câu nhắc liệt kê tên người chưa phản hồi (mỗi giai đoạn 1 lần).

## Giới hạn đã biết
- Gói miễn phí không lấy được danh sách thành viên nhóm. Danh sách lấy từ người được tag, người từng nhắn và người gõ `/thamgia`.
- Thẻ soạn trong app phải gửi bằng `/gui MÃ` (app mở LINE với tin soạn sẵn). Nếu không, phải bật push đặc biệt.
