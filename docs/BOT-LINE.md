# Bot LINE — hướng dẫn cài đặt và sử dụng

Đặc tả đầy đủ: `docs/BOT-LINE-DAC-TA.md` trong repo `report`. Tài liệu này chỉ nói cách triển khai và dùng.

## Nguyên tắc
- **Miễn phí**: mọi tin của bot là *reply* (không tính hạn mức). Nhắc việc ngoài LINE đi qua thông báo của app (FCM, miễn phí).
- **Liệt kê tên, không tag.** Ngoại lệ duy nhất: khi có người gọi nhóm vai trò (`@thu-ngan …`), bot tag đúng những người đã tự vào nhóm đó.
- **Push đặc biệt** (tốn hạn mức) **tắt mặc định**. Chỉ chạy khi bật cả 3 công tắc: Bot › Cài đặt, Nhóm, và từng yêu cầu; ngoài giờ yên lặng; còn đủ hạn mức (thành viên nhóm + dự phòng, mặc định 50). Tối đa 1 lần cho mỗi yêu cầu.
- **Kế thừa theo kho**: bot gắn với `storeCode`. Ai là quản lý của kho đó đều thấy và quản lý bot.

## Triển khai
Deploy functions, rules và indexes (đã làm cho `nhac-viec-90eb7`, chỉ cần chạy lại khi code đổi):

```bash
firebase deploy --only functions,firestore
```

## Tạo kênh LINE Messaging API (từng bước)
Từ năm 2024, LINE không cho tạo kênh Messaging API trực tiếp trên trang Developers nữa. Phải tạo **Tài khoản chính thức LINE (LINE Official Account)** trước, rồi bật Messaging API cho tài khoản đó. Làm trên máy tính sẽ dễ hơn.

> Giao diện và tên các mục trên trang LINE thay đổi theo thời gian, nên có thể khác đôi chút so với mô tả dưới đây.

### Bước 1 — Tạo tài khoản chính thức (tên bot)
1. Vào **developers.line.biz/console** và đăng nhập bằng tài khoản LINE.
2. Chọn **Create a new provider**, đặt tên, ví dụ "Kho 1234". Provider là nơi gom các bot.
3. Trong provider vừa tạo, chọn **Create a Messaging API channel**. LINE sẽ chuyển sang **Create a LINE Official Account**.
4. Điền form:
   - **Tên tài khoản**: tên sẽ hiện trong nhóm, ví dụ "Bot Kho 1234".
   - **Email**, **quốc gia/khu vực**, **ngành nghề**: chọn theo các lựa chọn LINE đưa ra.
5. Bấm xác nhận. Gói mặc định là **gói miễn phí**, không cần đăng ký thêm gì và không nhập thẻ thanh toán.

### Bước 2 — Bật Messaging API
1. Vào **manager.line.biz** và chọn tài khoản vừa tạo.
2. Mở **Cài đặt (Settings) › Messaging API**, bấm **Bật Messaging API (Enable Messaging API)**.
3. Chọn đúng **provider** đã tạo ở Bước 1 rồi bấm xác nhận.
4. Ở mục **Webhook URL**: **bỏ trống**. App sẽ tự điền ở Bước 5.

### Bước 3 — Cài đặt tài khoản (rất quan trọng)
Vẫn trong **manager.line.biz › Cài đặt**:

1. **Cài đặt tài khoản (Account settings)**: ở mục **Trò chuyện nhóm (Group and multi-person chats)**, chọn **Cho phép tham gia (Accept invitations)**. Thiếu bước này sẽ không thêm được bot vào nhóm.
2. **Cài đặt phản hồi (Response settings)**:
   - **Webhook**: **Bật**.
   - **Tin nhắn trả lời tự động (Auto-response)**: **Tắt**. Nếu để bật, LINE sẽ chen tin mẫu vào nhóm.
   - **Tin nhắn chào mừng (Greeting)**: tắt nếu không cần.

### Bước 4 — Lấy 2 mã khoá
1. Quay lại **developers.line.biz/console**, chọn provider rồi chọn kênh (có tên bot).
2. Tab **Basic settings**: kéo xuống **Channel secret** và sao chép. Đây là chuỗi **32 ký tự**.
3. Tab **Messaging API**: kéo xuống cuối, ở **Channel access token (long-lived)** bấm **Issue** rồi sao chép. Đây là chuỗi rất dài.
4. Cũng trong tab **Messaging API**:
   - Kiểm tra **Use webhook** đang **bật**.
   - Kiểm tra **Allow bot to join group chats** là **Enabled**. Nếu thấy Disabled, bấm **Edit** để mở lại cài đặt ở Bước 3.

⚠️ Hai mã này giống như mật khẩu của bot. Chỉ dán vào app, **không** gửi qua chat hay nhóm. Lỡ lộ thì bấm **Reissue** để lấy mã mới, rồi kết nối lại trong app.

### Bước 5 — Kết nối trong app Nhắc việc
1. Mở app bằng tài khoản quản lý kho, vào **Công việc › Bot LINE › Kết nối**.
2. Dán **Channel access token** và **Channel secret**, rồi bấm **Kết nối**.
3. App sẽ tự kiểm tra mã, tự đặt **Webhook URL** (`…/lineWebhook?s=<mã kho>`) và gửi thử. Thấy nhãn **Webhook ✓** là xong.

Nếu báo lỗi webhook: vào tab **Messaging API** trên developers.line.biz, bật **Use webhook**, rồi trong app bấm vào thẻ trạng thái để làm mới.

### Bước 6 — Đưa bot vào nhóm
1. Kết bạn với bot bằng một trong hai cách:
   - Quét **QR code** trong tab **Messaging API**.
   - Tìm theo **Basic ID**, dạng `@xxxx`.
2. Vào nhóm LINE, chọn **Mời (Invite)**, rồi chọn bot.
3. Nhắn vào nhóm: **mọi người gõ `/thamgia` một lần** để bot biết tên. Gõ `/hd` để xem danh sách lệnh.
4. Thử: `/yeucau Kiểm tra trưng bày 30`. Bot sẽ trả lời bằng thẻ có nút **Xác nhận đã đọc**.

### Bước 7 — Nhân viên liên kết tài khoản (không bắt buộc, nên làm)
Liên kết để nhân viên nhận nhắc qua app và trả lời yêu cầu ngay trong app.

1. Nhân viên vào app, chọn **Cá nhân › Liên kết LINE › Lấy mã**.
2. Nhắn `/lienket 123456` cho bot. Nhắn trong chat riêng hay trong nhóm đều được.

### Lỗi thường gặp
| Hiện tượng | Cách xử lý |
|---|---|
| Không mời được bot vào nhóm | Bật **Cho phép tham gia nhóm** (Bước 3.1) |
| Bot im lặng khi gõ lệnh | Webhook chưa bật (Bước 3.2 / 4.4), hoặc lệnh thiếu dấu `/` |
| Bot gửi tin mẫu lạ | Tắt **Tin nhắn trả lời tự động** |
| Báo sai token/secret | Token là chuỗi dài ở tab Messaging API. Secret là chuỗi 32 ký tự ở tab Basic settings, đừng dán nhầm chỗ |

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

## Trợ lý nói tự nhiên & khen doanh số

Bật/tắt theo nhóm: app › Bot LINE › chọn nhóm › **Trợ lý & khen doanh số** (mặc định bật).

**Chat riêng với bot** — nhắn bình thường, có dấu hay không dấu đều hiểu:

| Ví dụ | Bot làm gì |
|---|---|
| `nhắc tôi 15h gọi khách Lan` · `30 phút nữa nhắc kiểm kho` · `nhắc tôi 9h sáng mai họp` | Tạo việc cá nhân cho chính mình; đúng giờ app gửi thông báo **⏰ Nhắc việc** (không báo quản lý khi quá hạn) |
| `mai em xin nghỉ vì đi khám` · `xin off thứ 7` · `cho em nghỉ 20/12 do về quê` | Tạo đơn nghỉ chờ duyệt (giống tạo trong app) và báo quản lý |
| `ca của tôi tuần này` · `mai em làm ca gì` | Đọc lịch Phân ca đã công bố |
| `việc của tôi` | Liệt kê việc đang mở |
| `sp 123456` · `mã SM-A556` | Ghi chú bán hàng của sản phẩm |
| `chào bot` · `cảm ơn` · `giúp` | Chào hỏi theo buổi, hướng dẫn |

Các việc cần tài khoản app (nhắc việc, xin nghỉ, xem ca, việc của tôi) yêu cầu đã liên kết bằng `/lienket`.

**Trong nhóm**
- Nhân viên báo kết quả bán được bằng chữ (`DT 25tr5`, `bán được 18 triệu`, hoặc tin “📊 BÁO CÁO KHAI THÁC” do app tạo) → bot khen ngay: gọi tên, số tiền, % chỉ tiêu nếu có, người báo đầu tiên trong ngày, hạng của chính người đó nếu trong top 3 tháng (không bao giờ nhắc doanh số người khác).
- Gửi **ảnh** báo cáo bán hàng → bot đọc chữ trong ảnh rồi khen. Ảnh không phải báo cáo thì bot im lặng.
- Gọi `bot ơi …` hoặc tag bot → bot trả lời như chat riêng.
- Giới hạn để không làm loãng nhóm: mỗi người tối đa 6 lần khen/ngày và cách nhau ít nhất 3 phút; đọc ảnh 7h–23h, mỗi người 8 ảnh/ngày, mỗi kho 60 ảnh/ngày.

**Quyền riêng tư**: chữ trong ảnh được đọc **ngay trong máy chủ Cloud Functions của app** (thư viện tesseract kèm dữ liệu tiếng Việt), không gửi cho dịch vụ AI hay bên nào khác. Ảnh chỉ nằm trong bộ nhớ lúc đọc, không ghi xuống đĩa hay cơ sở dữ liệu. Nội dung tin nhắn cũng không lưu; chỉ lưu bộ đếm theo ngày (`linePraise`, tự xoá sau 3 ngày). Tất cả câu trả lời là **reply** (miễn phí).

## PMH / Coupon, Chat BOT, Admin, Lịch gửi, Nhóm vai trò

Chép từ Bot LINE của repo `report` (màn hình “BOT LINE PMH”), **trừ phần gọi Gemini**. Quản lý trong app: Bot LINE › mục **PMH / Coupon & Chat BOT**. Bật/tắt từng tính năng theo nhóm: chọn nhóm › Tính năng.

**Coupon PMH (kho mã của kho)**
- Nạp mã: dán từ Excel (cột Mã · Loại · Sản phẩm · Cú pháp · Hạn) hoặc dòng `Tên: MÃ`. Mã trùng tự bỏ qua. Sửa, trả về kho, đánh dấu đã dùng, xoá trong app.
- Trong nhóm: `tk` (thẻ tồn kho theo loại, `tk e`, `tk gv`…) → **chạm vào sản phẩm** để nhận mã. Thẻ mã có nút chạm để copy và nút **✅ Đã dùng mã này** (chỉ người nhận bấm được).
- Form xin mã (`Form mẫu lấy PMH` / `[PMH] <sản phẩm>` kèm MĐH) → cấp mã kèm MĐH; trùng MĐH thì cảnh báo.
- **Tự duyệt** (mặc định bật). Tắt thì yêu cầu vào hàng chờ: quản lý vuốt duyệt trong app hoặc gõ `DUYỆT` / `DUYỆT <MĐH>` trong nhóm (đổi được lệnh duyệt). Người duyệt: quản lý của kho đã liên kết LINE, hoặc Admin bot vai trò Toàn quyền / Duyệt đơn.
- `huy <mã|MĐH>` trả mã về kho (người nhận hoặc người duyệt; mã đã dùng thì không). `cp` cú pháp, `csd` mã chưa dùng, `pmh` hướng dẫn, dán 1 mã → tra trạng thái.
- Tuỳ chọn: tự trả mã về kho sau N phút chưa dùng (mặc định tắt), ngưỡng báo sắp hết.

**Coupon lọc (tin chuyển tiếp)**: chuyển tiếp tin gộp phát mã vào chat riêng với bot (trong nhóm thì bắt đầu bằng `lọc`) → bot chỉ trả các mã đứng tên mình (theo tên LINE, tên app, mã NV). Thêm tên/mã NV: `/tenloc Nguyễn Văn A, 12345`. Quản lý xem/xoá trong app.

**Chat BOT tự động**: từ khoá → câu trả lời và/hoặc tối đa 4 ảnh (ảnh nén trong máy rồi lưu vào Storage của app, `lineMedia/<kho>/`). Khớp chính xác hoặc “có trong tin”. `tukhoa` liệt kê từ khoá, `dsbc` liệt kê lệnh lấy ảnh báo cáo. Bot nhớ danh sách 30 giây nên từ khoá mới có hiệu lực sau tối đa 30 giây.

**Khai báo Admin bot**: chọn người đã nhắn với bot (hoặc dán LINE User ID lấy bằng `/id`), vai trò Toàn quyền / Duyệt đơn / Chỉ xem. Admin Toàn quyền / Duyệt đơn duyệt được cấp mã và `/xinphep` khi kho chưa có quản lý liên kết LINE.

**Nhóm vai trò**: `/nhom vao thu ngan`, `/nhom ra thu ngan`, `/nhom ds`. Gọi `@thu-ngan nội dung` → bot tag tất cả thành viên (tối đa 50). Đây là reply nên miễn phí.

**Lịch gửi tin**: hằng ngày / ngày thường / chọn thứ / một lần, biến `{ngay} {gio} {kho} {ton_kho}`. Đây là **push** (tốn hạn mức) nên chỉ chạy khi bật push đặc biệt ở Bot › Cài đặt và nhóm cho phép push, ngoài giờ yên lặng, còn đủ hạn mức. Kiểm tra mỗi lượt chạy của hàm theo giờ (cửa sổ 10 phút), mỗi mốc gửi 1 lần.

**Không chép (và lý do)**
- **Gọi Gemini** (đọc ảnh/chat AI): theo yêu cầu, và vì không gửi dữ liệu ra dịch vụ AI ngoài.
- **Chuyển tiếp PMH sang admintnb.com** (userscript relay), **Coupon lấy từ Google Sheet**: gửi/nhận dữ liệu với hệ thống ngoài app. Thay bằng nạp mã trong app.
- **LIFF** (trang LINE mở để copy/đánh dấu): thay bằng nút chạm để copy và nút postback **Đã dùng**.
- **Sticker Event / duyệt tài khoản dashboard**: thuộc app in sticker / dashboard của repo `report`, không phải tính năng bot.

**Dữ liệu** (đều theo kho, app chỉ đọc; mọi thay đổi qua hàm `linePmhAdmin` của máy chủ): `lineCoupons`, `lineCouponReqs`, `lineFiltered`, `lineKeywords`, `lineBotAdmins`, `lineSchedules`, `lineTagGroups`, `lineBotConfig`; `lineBotCounters` chỉ máy chủ dùng.

## Giới hạn đã biết
- Gói miễn phí không lấy được danh sách thành viên nhóm. Danh sách lấy từ người được tag, người từng nhắn và người gõ `/thamgia`.
- Thẻ soạn trong app phải gửi bằng `/gui MÃ` (app mở LINE với tin soạn sẵn). Nếu không, phải bật push đặc biệt.
