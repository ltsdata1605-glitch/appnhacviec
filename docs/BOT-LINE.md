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
npm run build && firebase deploy --only hosting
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
1. Mở app bằng tài khoản quản lý kho, vào **Tổng quan › Bot LINE › Kết nối bot**.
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

### Bước 7 — Nhân viên liên kết tài khoản (chỉ một lần)
Cần để lấy PMH, nhận nhắc qua app và trả lời yêu cầu ngay trong app. Nhân viên không phải tìm mục nào trong app:

1. Nhắn `pmh` (hoặc dán mã đơn hàng) cho bot trong chat riêng. Bot gửi thẻ có nút **Liên kết ngay**.
2. Bấm nút, app mở màn **Liên kết LINE** và tự tạo mã. iPhone mở bằng Safari nên lần đầu có thể phải đăng nhập Google.
3. Bấm **Mở LINE và gửi**: LINE mở lại chat với bot, tin `/lienket 123456` điền sẵn. Bấm gửi.
4. Bot liên kết rồi trả lời tiếp luôn tin PMH vừa nhắn (trong vòng 30 phút), không cần nhắn lại.

Đang ở trong app thì vào **ảnh đại diện › Liên kết LINE** (quản lý: tab **Thêm › Liên kết LINE**), cùng một nút như bước 3.

Bot không tự nhận người theo tên LINE, vì tên LINE ai cũng đổi được: đặt tên giống một nhân viên là lấy được PMH của kho. Mã 6 số do app tạo cho đúng người đang đăng nhập, dùng một lần, hết hạn sau 10 phút.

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
| `/lienket` · `/thamgia` · `/id` · `/hd` | Liên kết, đăng ký tên, xem ID, hướng dẫn |

Trả lời: nhắn bất kỳ tin nào (hoặc trả lời trích dẫn thẻ) trong thời gian yêu cầu còn mở → bot ghi nhận. Nút **Xác nhận đã đọc** ghi nhận đã đọc.

**Nhắc ghép (miễn phí)**: khi gần hạn hoặc quá hạn, lần tiếp theo có người nhắn trong nhóm thì bot trả lời kèm câu nhắc liệt kê tên người chưa phản hồi (mỗi giai đoạn 1 lần).

## Trợ lý nói tự nhiên & khen doanh số

**Chỉ trả lời khi được tag (mặc định bật cho mọi nhóm)**: trong nhóm, bot chỉ trò chuyện, trả lời và khen doanh số khi có người **tag @bot**. Các lệnh (`/…`), PMH (`tk`, form xin mã, `DUYỆT`…), từ khoá Chat BOT và thẻ yêu cầu vẫn chạy như cũ. Muốn bot tự khen khi có người báo số như trước thì tắt công tắc này ở từng nhóm.

**Trợ lý AI (khi kho đã cài khoá Claude ở Bot LINE › Cài đặt › AI tóm tắt triển khai)**
- Chat riêng và khi được tag trong nhóm, các câu trò chuyện hay câu hỏi tự do do Claude (Haiku) trả lời: vui tính, ngắn gọn, không bịa dữ liệu của kho.
- Claude tự gọi các chức năng có sẵn khi cần: việc của tôi, ca làm, nhắc việc, xin nghỉ (chỉ chat riêng), và **số tin đã nhắn trong từng nhóm** (ví dụ: “Hôm nay tôi đã nhắn ở những nhóm nào, mỗi nhóm bao nhiêu tin?”). Quản lý hỏi được của người khác hoặc của cả kho.
- Chat riêng: **mọi câu không phải lệnh rõ ràng đều do Claude trả lời**, kể cả câu có chữ giống lệnh (`giúp em viết tin chào khách`, `khách chốt 15tr mà chê đắt thì sao?`) và câu nhắc việc / xin nghỉ còn thiếu giờ, ngày.
- Các câu trợ lý cũ hiểu chắc chắn (`nhắc tôi 15h…`, `việc của tôi`…) vẫn được làm ngay, không tốn tiền AI.
- Chat riêng của quản lý: Claude tự phân biệt câu hỏi với tin triển khai được chuyển tiếp; tin triển khai được đưa vào Hộp triển khai.
- Bot chỉ **đếm** số tin mỗi người nhắn trong từng nhóm, không lưu nội dung; số đếm bắt đầu từ ngày bật tính năng và giữ 35 ngày. Chat riêng giữ vài lượt gần nhất trong 30 phút để bot nhớ mạch chuyện, sau 1 ngày tự xoá.
- Giới hạn chi phí: mỗi người 60 lượt AI/ngày, cả kho 600 lượt/ngày; vượt giới hạn, lỗi mạng hay chưa cài khoá thì trợ lý cũ (không AI) trả lời. Chi phí ước tính khoảng 10–30 đồng mỗi lượt (1.000 lượt ≈ 10.000–30.000 đồng), cộng vào mục chi phí ở Bot LINE › Cài đặt › AI tóm tắt triển khai.
- Nội dung câu hỏi được gửi đến Anthropic để trả lời (chỉ khi kho đã cài khoá).

Bật/tắt theo nhóm: app › Bot LINE › chọn nhóm › **Trợ lý & khen doanh số** (mặc định bật).

**Chat riêng với bot** — nhắn bình thường, có dấu hay không dấu đều hiểu:

| Ví dụ | Bot làm gì |
|---|---|
| `nhắc tôi 15h gọi khách Lan` · `30 phút nữa nhắc kiểm kho` · `nhắc tôi 9h sáng mai họp` | Tạo việc cá nhân cho chính mình; đúng giờ app gửi thông báo **⏰ Nhắc việc** (không báo quản lý khi quá hạn) |
| `mai em xin nghỉ vì đi khám` · `xin off thứ 7` · `cho em nghỉ 20/12 do về quê` | Tạo đơn nghỉ chờ duyệt (giống tạo trong app) và báo quản lý |
| `ca của tôi tuần này` · `mai em làm ca gì` | Đọc lịch Phân ca đã công bố |
| `việc của tôi` | Liệt kê việc đang mở |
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
- Nạp mã: tên sản phẩm tự rút gọn (bỏ hãng và model, giữ model ở Cú pháp), bấm vào tên để đổi trước khi nạp; hai sản phẩm rút ra cùng tên thì giữ tên đầy đủ. Màn chính gộp theo **sản phẩm** (mọi lần nạp); nạp mã của sản phẩm đã có (cùng loại, cùng model hoặc cùng tên) thì tự gộp vào. Muốn nạp thêm cho một sản phẩm: bấm sản phẩm › **Nạp thêm mã**. Xoá một lần nạp nhầm: **Lịch sử nạp**. dán từ Excel (cột Mã · Loại · Sản phẩm · Cú pháp · Hạn) hoặc dòng `Tên: MÃ`. Mã trùng tự bỏ qua. Sửa, trả về kho, đánh dấu đã dùng, xoá trong app.
- **Nơi lấy mã** (app: Bot LINE › PMH › Cú pháp & duyệt › **Cho lấy mã trong nhóm**, mặc định **tắt**): khi tắt, chỉ **chat riêng 1:1 với bot** mới lấy được mã: `tk`, chạm sản phẩm, form xin mã, `nhận phiếu`. Trong nhóm, các lệnh này chỉ nhận một câu nhắc nhắn riêng kèm đường dẫn mở chat với bot có sẵn chữ "tk". `DUYỆT`, `huy`, tra mã, lọc PMH, `csd` và nút trên thẻ đã phát vẫn chạy trong nhóm. Bật lên thì lấy mã được cả trong nhóm như trước.
- `tk` (thẻ tồn kho theo loại, `tk e`, `tk gv`…) → **chạm vào sản phẩm** để xin mã. Thẻ mã có nút chạm để copy và nút **✅ Đã dùng mã này** (chỉ người nhận bấm được).
- Form xin mã (`Form mẫu lấy PMH` / `[PMH] <sản phẩm>` kèm MĐH) → xin mã kèm MĐH; trùng MĐH thì cảnh báo.
- **Bấm "Nhận mã" để lấy mã (Event, Giờ Vàng, PMH)**: quản lý nạp mã trong app → người dùng gõ `tk` → chọn sản phẩm → bot **giữ** một mã và trả thẻ flex có nút **Nhận mã** (chưa hiện mã). Người xin chạm nút trong **15 phút** → bot mở thẻ copy mã (mã + nút 📋 Copy mã của LINE), **ghi nhận người đó đã dùng mã** (trạng thái Đã dùng, cấp số thẻ PMH) và báo tồn kho còn lại của sản phẩm. Chạm lại chỉ báo "Bạn đã lấy mã này rồi" (không mở lại thẻ). Thẻ của lần giữ đã trả hoặc hết hạn thì bấm gì cũng chỉ báo "Thẻ đã hết hiệu lực", kể cả khi mã đó đang được giữ lại cho chính người đó ở lần xin sau. Bấm nút trên thẻ không hiện tin nhắn của người bấm trong chat. Chỉ người xin chạm được thẻ của mình. Chạm **Không lấy, trả mã**, hoặc không chạm quá 15 phút, mã **tự hoàn về kho**: người xin nhận thông báo app; nhóm được báo "↩️ Quá 15 phút, mã đã về kho" ở lần trả lời PMH kế tiếp trong nhóm (`tk`, xin mã), hoặc ngay (lịch 5 phút) nếu kho + nhóm bật push đặc biệt. Trong 15 phút giữ, mã đã được giữ riêng nên không cấp cho người khác. Trong app, mã đang giữ hiện "Đang giữ cho … · chờ bấm "Nhận mã" đến …".
- Mã được duyệt (lệnh `DUYỆT` trên bot hoặc nút Duyệt trong app) cũng chỉ được **giữ**, người xin vẫn phải bấm "Nhận mã" trong 15 phút. `DUYỆT` trên bot trả 1 dòng tóm tắt + thẻ "Nhận mã" cho tối đa 4 người mỗi lần (giới hạn 5 tin của một lần trả lời; còn thì gõ `DUYỆT` lần nữa). Duyệt trong app thì người xin nhận thông báo app, vào nhóm gõ **`nhận phiếu`** để mở thẻ (bot không push). `nhận phiếu` cũng dùng để mở lại thẻ bị trôi. `csd` cũng hiện các mã kho đang giữ cho mình (đứng trước các thẻ PMH lọc chưa dùng); trong nhóm khi tắt lấy mã trong nhóm, `csd` chỉ nhắc số mã đang giữ và nhắn riêng bot để bấm "Nhận mã".
- **Tự duyệt** (mặc định bật). Tắt thì yêu cầu vào hàng chờ: quản lý vuốt duyệt trong app hoặc gõ `DUYỆT` / `DUYỆT <MĐH>` trong nhóm (đổi được lệnh duyệt). Người duyệt: quản lý của kho đã liên kết LINE, hoặc Admin bot vai trò Toàn quyền / Duyệt đơn.
- `huy <mã|MĐH>` trả mã về kho (người nhận hoặc người duyệt; mã đã dùng thì không). `cp` cú pháp, `csd` mã chưa dùng, `hdpmh` hướng dẫn (`pmh` cũng là hướng dẫn khi chưa bật Lấy PMH từ admintnb.com), dán 1 mã → tra trạng thái.
- Tuỳ chọn: tự trả mã về kho sau N phút chưa dùng (mặc định tắt), ngưỡng báo sắp hết.

**Coupon lọc (tin chuyển tiếp)**: chuyển tiếp tin gộp phát mã vào chat riêng với bot → bot chỉ trả các mã đứng tên mình (theo tên LINE, tên app, mã NV). **Trong nhóm** (tính năng Lọc PMH bật): tin phát mã (`TC_910_TÊN_MÃNV` + `➔/➜ PMH … : MÃ`) được tự lọc, mỗi mã gắn cho người trong kho đứng tên; mã không khớp ai thì bot im lặng. Gõ `lọc` + tin để chỉ lấy mã của chính mình. Nhận mọi kiểu mũi tên (➔ ➜ → ▶ -> =>). Thẻ lọc có đầu màu xanh: chạm **Chạm để copy** là chép mã ngay. Dùng xong thì chạm dòng chữ nhỏ **✓ Báo đã dùng** → bot ghi nhận ngay, không hỏi lại, và chỉ trả 1 tin "👉 Tên đã sử dụng PMH ML200 · PMH 0002 lúc …" (nút copy của LINE không báo về bot nên cần dòng này). Popup xác nhận đã gửi từ trước vẫn bấm được. Mỗi thẻ chỉ báo được 1 lần, bấm lại bot im lặng. Mã chưa báo dùng vẫn lưu trong kho; `csd` hiện lại các thẻ chưa dùng đứng tên mình. Mã chưa bấm vẫn lưu trong kho; `csd` hiện lại các thẻ chưa dùng đứng tên mình. Thêm tên/mã NV: `/tenloc Nguyễn Văn A, 12345`. Quản lý xem/xoá trong app.

**Chat BOT tự động**: từ khoá → câu trả lời và/hoặc tối đa 4 ảnh (ảnh nén trong máy rồi lưu vào Storage của app, `lineMedia/<kho>/`). Khớp chính xác hoặc “có trong tin”. `tukhoa` liệt kê từ khoá, `dsbc` liệt kê lệnh lấy ảnh báo cáo. Bot nhớ danh sách 30 giây nên từ khoá mới có hiệu lực sau tối đa 30 giây.

**Admin duyệt mã** (Bot LINE › Cài đặt): chọn người đã nhắn với bot (hoặc dán LINE User ID lấy bằng `/id`), vai trò Toàn quyền / Duyệt đơn / Chỉ xem. Admin Toàn quyền / Duyệt đơn duyệt được cấp mã và `/xinphep` khi kho chưa có quản lý liên kết LINE.

**Nhóm vai trò**: `/nhom vao thu ngan`, `/nhom ra thu ngan`, `/nhom ds`. Gọi `@thu-ngan nội dung` → bot tag tất cả thành viên (tối đa 50). Đây là reply nên miễn phí.

**Lịch gửi tin**: hằng ngày / ngày thường / chọn thứ / một lần, biến `{ngay} {gio} {kho} {ton_kho}`. Đây là **push** (tốn hạn mức) nên chỉ chạy khi bật push đặc biệt ở Bot › Cài đặt và nhóm cho phép push, ngoài giờ yên lặng, còn đủ hạn mức. Kiểm tra mỗi lượt chạy của hàm theo giờ (cửa sổ 10 phút), mỗi mốc gửi 1 lần.

**Không chép (và lý do)**
- **Gọi Gemini** (đọc ảnh/chat AI): theo yêu cầu, và vì không gửi dữ liệu ra dịch vụ AI ngoài.
- **Coupon lấy từ Google Sheet**: gửi/nhận dữ liệu với hệ thống ngoài app. Thay bằng nạp mã trong app.
- **Relay PMH kiểu cũ** (gửi qua phòng chat của admintnb.com): thay bằng mục **Lấy PMH từ admintnb.com** bên dưới, dùng form PMH mới của trang.
- **LIFF** để copy/đánh dấu mã trong kho: thay bằng nút chạm để copy và nút postback **Đã dùng**.
- **Sticker Event / duyệt tài khoản dashboard**: thuộc app in sticker / dashboard của repo `report`, không phải tính năng bot.

**Dữ liệu** (đều theo kho, app chỉ đọc; mọi thay đổi qua hàm `linePmhAdmin` của máy chủ): `lineCoupons`, `lineCouponReqs`, `lineFiltered`, `lineKeywords`, `lineBotAdmins`, `lineSchedules`, `lineTagGroups`, `lineBotConfig`; `lineBotCounters` chỉ máy chủ dùng.

## Lấy PMH từ admintnb.com

Trong **chat riêng** với bot
1. Gửi **mã đơn hàng** (`00910SO26120000001`). Muốn danh sách ngắn thì thêm chữ lọc: `00910SO26120000001 vivo`, `… máy lạnh`, `… 500k`.
2. Bot hiện bảng các loại PMH còn phiếu, cùng kiểu với thẻ Coupon PMH (số tiền, loại, số phiếu, hạn). **Chạm một loại**. Loại người đó hay lấy nằm trên đầu.
3. Mã về ngay trong chat, bấm **Copy**.

Nhắn **`pmh`** thì bot gửi bảng phiếu như trên trang (cả loại đã hết, có giờ số liệu) và nút **Xem trang PMH** mở `admintnb.com/pmh`; xem bảng trên trang không cần đăng nhập. Bảng lấy từ số liệu máy lấy mã gửi về, bot không tự gọi trang. Trang ngừng tự làm mới khi tab nằm dưới nền, nên muốn số liệu mới thì để trang hiện trên màn hình.

**Hướng dẫn cho người mới** (chat riêng): nhắn **`hd`** (hoặc `hướng dẫn`) để xem ba thẻ: cách lấy PMH từng bước, lấy sai loại, cần nhớ; mỗi thẻ có nút gửi sẵn lệnh. Lần đầu một người nhắn `pmh` thì bot gửi hướng dẫn trước, bảng phiếu sau; lần đầu nhắn `/hd` cũng kèm hướng dẫn. Các lần sau không gửi lại (`lineMembers.pmhGuideAt`). Người chưa liên kết thì có thêm bước liên kết, và vẫn được gửi lại cho tới khi liên kết. `hdpmh` gửi hướng dẫn này kèm các lệnh Coupon của kho. Nội dung sửa ở `guideFlex` trong `pmhWebCore.ts`.

Thẻ đầu của bảng phiếu và của thẻ chọn loại luôn có khung **Nghiêm cấm các hành vi sai thiết kế**, đúng ba quy định ghi trên trang (sửa ở `PMH_RULES` trong `pmhWebCore.ts`).

Form LIFF (chọn loại và nhập mã đơn trên một trang) vẫn chạy nhưng bot không gửi ra nữa. Mã lấy từ form cũng về chat; form chỉ liệt kê yêu cầu đang chờ, và chỉ hiện mã khi không nhắn được vào chat. Hai cách vào cùng một hàng đợi của kho. Một máy đã đăng nhập sẵn `admintnb.com/pmh` chạy script Tampermonkey, lấy lần lượt từng mã.

**Lấy sai loại thì huỷ** (chat riêng)
- Nhắn **`huy <MĐH>`** (`huỷ`, `huy + <MĐH>`, `huỷ đơn <MĐH>` đều được; thẻ mã có sẵn dòng này, chạm là chép). Người đã lấy hoặc quản lý mới huỷ được. Quản lý huỷ giúp thì người lấy được báo qua app là đừng dùng mã đó nữa.
- Phiếu đã lấy chuyển sang **chưa sử dụng**, bot hiện lại bảng loại để đơn đó chọn phiếu đúng. Yêu cầu còn chờ trong hàng thì chỉ bỏ khỏi hàng. Máy đang lấy thì đợi có mã rồi huỷ.
- Nhắn **`csd`** để xem các loại PMH chưa sử dụng và số lượng của kho (không hiện mã). Muốn lấy thì gửi mã đơn hàng: phiếu chưa sử dụng nằm đầu bảng, chạm là có mã ngay, không gửi gì lên trang, máy lấy mã tắt vẫn được. Phiếu gần hết hạn đưa ra trước.
- Không đưa cho đơn khác: phiếu hết hạn, và phiếu mà trang báo "đã cấp trước đó" (không chắc loại). Các phiếu này vẫn nằm trong danh sách gửi admin.
- Trên admintnb.com, phiếu vẫn đứng tên **đơn đã lấy lần đầu**; bot không đổi được dữ liệu của trang. Đơn đã huỷ lấy lại mà trang trả về mã cũ thì bot không giao mã đó, báo cần admin hoàn mã cũ trước.

**Thống kê** (quản lý: Bot LINE › PMH › Lấy PMH từ admintnb.com › **Thống kê và phiếu chưa sử dụng**): theo nhân viên và theo loại phiếu, mỗi bên có số đã dùng và số lấy sai (tính cho người chọn sai, không tính cho người huỷ). Mục **Chưa sử dụng** xuất Excel gồm mã PMH, loại, hạn, MĐH đứng tên trên trang, người lấy, để admin hoàn về kho. Gửi xong thì xác nhận **Đã gửi admin**: bot thôi đưa các phiếu đó ra, tránh hai nơi cùng dùng một mã. Đánh dấu nhầm thì vuốt để đưa lại.

**Quy tắc**
- Chỉ người đã `/lienket` và đang hoạt động ở kho mới lấy được. PG mặc định không được, quản lý bật ở mục **Ai được lấy**.
- Mỗi mã đơn chỉ một PMH: người khác gửi lại đơn đó thì bị từ chối kèm tên người đã lấy; chính người đã lấy gửi lại thì nhận lại mã cũ. Muốn loại khác thì huỷ trước.
- Chạm nhầm loại mà máy chưa lấy: chạm loại khác trên cùng thẻ là đổi. Máy đang lấy rồi thì đợi có mã rồi huỷ.
- Mã đơn dán trong nhóm: bot im lặng. Mã đơn của kho khác: thẻ chọn nhắc kiểm tra lại.
- Mỗi lúc chỉ lấy một mã, hai lần cách nhau ít nhất **30 giây** (mặc định; chỉnh được 30, 60, 90, 120, 180). Script giữ nhịp thêm một lớp trên máy, tính cả lần bấm tay.
- Mỗi người tối đa 3 yêu cầu chờ, cả kho 30. Chờ quá 60 phút thì bỏ và báo người xin.
- Trang báo chặn, mất đăng nhập, bảo trì, hoặc nhiều lần liên tiếp không lấy được: **dừng cả hàng đợi** và báo quản lý qua app. Quản lý xem lại trang rồi bấm **Chạy tiếp**. Bot không tìm cách vượt qua hệ thống chống spam của trang.
- Có người đang dùng form trên máy thì script nhường, 60 giây sau lần chạm cuối mới làm tiếp.

**Tốn tin LINE khi nào**: lấy trong chat, có mã trong khoảng 50 giây từ lúc chạm thì bot trả bằng reply, miễn phí (lúc chờ LINE hiện "đang soạn"). Phải chờ lâu hơn (đông người, vừa có người lấy xong) thì bot báo ngay thứ tự và thời gian chờ, có mã thì gửi 1 tin push. Lấy bằng form: form còn mở thì form tự nhắn `Nhận PMH <MĐH>` vào chat, bot trả thẻ mã bằng reply, miễn phí. Form đã đóng thì bot gửi 1 tin push vào chat riêng. Hạn mức sắp hết (dưới số tin chừa lại) thì báo mã qua thông báo app, hoặc người xin dán lại mã đơn để nhận miễn phí. Lỗi không bao giờ tốn tin: báo bằng reply khi còn kịp, không thì qua app.

**Cài một lần** (quản lý, trong app: Bot LINE › PMH › **Lấy PMH từ admintnb.com**)
1. **LIFF ID**. Vào developers.line.biz, mở đúng **Provider đang chứa bot** của kho (LINE cấp mã người dùng theo Provider, khác Provider thì bot không nhận ra nhân viên). Tạo kênh **LINE Login** loại Web app › mục LIFF › Add: Size `Full`, Endpoint URL chép từ app (`https://nhac-viec-90eb7.web.app/pmh.html?s=<mã kho>`), Scopes `openid` và `chat_message.write`. Lưu, bấm **Publish** kênh, dán LIFF ID vào app.
2. **Máy lấy mã**. Cài tiện ích Tampermonkey cho Chrome, bật cho phép chạy script người dùng, mở `https://nhac-viec-90eb7.web.app/scripts/pmh-lay-ma.user.js` và bấm Install. Mở `admintnb.com/pmh`, đăng nhập. Trong app bấm **Ghép nối máy lấy mã**, nhập mã 8 ký tự vào bảng nhỏ góc dưới bên phải của trang.
3. Bật **Cho nhân viên lấy PMH**.

**Giữ máy chạy**: để trang PMH ở cửa sổ riêng, không thu nhỏ, tắt chế độ ngủ của máy. Từ script 1.1.0, tab nằm dưới nền vẫn lấy đúng nhịp (đếm giờ trong Worker); bản 1.0.0 thì Chrome làm chậm còn mỗi phút một lần. Mỗi kho chỉ một máy, ghép máy mới thì máy cũ mất quyền. Trang được mở lại khi rảnh mỗi 6 giờ để phiên không cũ.

**Khi trang admintnb.com đổi giao diện**: script báo "Form của trang đã đổi", sau 3 lần thì hàng đợi tự dừng. Cập nhật các chỗ đọc trang trong `public/scripts/pmh-lay-ma.user.js`, tăng `@version` rồi triển khai hosting; Tampermonkey tự cập nhật.

**Bảo mật**: máy chủ không giữ mật khẩu hay cookie của admintnb.com và không gọi trang đó. Khoá của máy chỉ lưu dạng băm. Form xác thực bằng ID token của LINE, vé vào form hết hạn sau 3 giờ. Form chỉ lưu trên điện thoại LIFF ID, tên và danh sách loại PMH để lần sau mở nhanh, không lưu mã.

**Mã nguồn**: `functions/src/lineBot/pmhWebCore.ts` (hàng đợi, thuần), `pmhWeb.ts` (hàm `pmhWebApi`, chat, trả kết quả), `public/pmh.html` (form), `public/scripts/pmh-lay-ma.user.js` (script), `src/screens/linebot/PmhWeb.tsx` (màn quản lý), `PmhWebStats.tsx` và `src/lib/pmhWebStats.ts` (thống kê, Excel). **Dữ liệu**: `linePmhWeb`, `linePmhWebReqs`, `linePmhWebReturns` (mỗi lần huỷ một dòng) (quản lý chỉ đọc, tự xoá sau 90 ngày), `linePmhWebDevices`, `linePmhWebPairings` (chỉ máy chủ).

## Hộp triển khai (ô "Triển khai" ở Bot LINE; AI tóm tắt tin triển khai)
Gom tin triển khai từ LINE thành nháp **Thông báo** hoặc **Việc** để quản lý duyệt nhanh.

**Cài một lần**
1. Lấy khoá Claude: vào console.anthropic.com, chọn Settings › API Keys › Create Key, rồi nạp ít tiền vào mục Billing (khoảng 5 USD dùng được rất lâu).
2. Trong app, vào Bot LINE › Cài đặt › **AI tóm tắt triển khai**, dán khoá (`sk-ant-…`) rồi bấm Lưu. App thử khoá trước khi lưu. Khoá chỉ lưu trên máy chủ, không ai đọc lại được.
3. Quản lý phải **liên kết tài khoản LINE** (nhắn `/lienket`) thì bot mới nhận tin chuyển tiếp của bạn.

**Cách 1: chuyển tiếp 1-1 (nhanh nhất)**
- Trong nhóm, nhấn giữ tin › Chuyển tiếp, chọn nhiều tin (chữ, ảnh, PDF) rồi gửi cho bot trong chat riêng.
- Câu ngắn một dòng mà trợ lý hiểu được (`nhắc tôi 15h…`, `việc của tôi`) vẫn do trợ lý trả lời. Tin dài, nhiều dòng, ảnh và PDF thì vào Hộp. Khi đang trong một lượt chuyển tiếp, mọi tin đều vào Hộp.
- Bot trả lời "📥 Đã nhận" một lần cho mỗi lượt. AI đọc sau **2 phút không có tin mới** (tối đa 10 phút), hoặc ngay khi bạn gõ `/xong`.
- App báo "Có nháp mới". Mở nháp ra, sửa nếu cần, rồi chọn **Duyệt thành Thông báo** (Thư viện, có xác nhận đã đọc) hoặc **Duyệt thành Việc** (khi có hạn chót).

**Cách 2: Tự thu trong nhóm**
- Bot LINE › chọn nhóm › bật **Tự thu triển khai (AI)**. Bot lặng lẽ lưu mọi tin trong nhóm đó (không trả lời, không tốn hạn mức). AI lọc ra các tin là triển khai, bỏ tin chào hỏi hay "ok", và gộp các tin trùng.
- Nháp mới gửi đến mọi quản lý của kho. Thẻ thống kê ở đầu Hộp triển khai cho biết hôm nay có bao nhiêu triển khai, bao nhiêu đang chờ duyệt và bao nhiêu đã duyệt.

**Độ chính xác**
- AI chỉ được viết lại nội dung có trong tin gốc. Mọi con số, ngày, %, mã mà AI viết ra đều được máy đối chiếu với tin gốc:
  - số tô **cam** là số không có trong tin gốc;
  - số tô **vàng** là số chỉ đọc được từ ảnh.
- Gặp các số này, app bắt bạn xác nhận trước khi duyệt.
- Nút **Đọc kỹ lại** cho model mạnh hơn đọc lại từng ảnh, từng con số. Mất khoảng 20–60 giây và tốn chi phí cao hơn khoảng 20 lần.
- Chi phí mỗi tháng (VNĐ ước tính) hiển thị ở Bot LINE › Cài đặt › AI tóm tắt triển khai.

**Gửi vào nhiều nhóm (miễn phí)**
- Sau khi duyệt, app tạo mã thẻ. Trong **mỗi nhóm** cần gửi, gõ `/gui MÃ` (app mở LINE với tin soạn sẵn).
- Mỗi nhóm nhận một thẻ riêng, có danh sách người chưa xác nhận riêng. Gõ lại trong cùng nhóm sẽ không tạo thẻ trùng.

**Quyền riêng tư**: chỉ khi kho tự cài khoá Claude, tin chuyển tiếp và tin của nhóm bật Tự thu (chữ, ảnh, PDF) mới được gửi đến Anthropic để tóm tắt. Theo điều khoản API của Anthropic, dữ liệu không dùng để huấn luyện. Ảnh / tệp lưu trong Thư viện của kho, tin gốc tự xoá sau 30 ngày. Các tính năng khác của bot (trợ lý, khen doanh số, PMH) vẫn không gửi dữ liệu ra ngoài.

Khoá này cũng được dùng cho **Tự kiểm tra ảnh** của Điểm danh (nếu người tạo bật): máy chủ tự đọc chữ trước, ảnh nào đọc không ra ngày mua hoặc tên thì mới gửi đến Anthropic để chép lại chữ. Chi phí cộng chung vào chi phí AI của kho.

**Gợi ý bình luận** của Điểm danh cũng dùng khoá này (nếu người tạo bật): máy chủ gửi tên việc, mô tả clip người tạo ghi và mô tả công khai của clip TikTok đến Anthropic để viết câu; không gửi tên nhân viên, không gửi hay xem video. Chi phí theo số câu, cộng vào chi phí AI của kho.

Không cài khoá AI thì bot vẫn gom tin thành nháp thô (nguyên văn) để bạn tự soạn.

## Giới hạn đã biết
- Gói miễn phí không lấy được danh sách thành viên nhóm. Danh sách lấy từ người được tag, người từng nhắn và người gõ `/thamgia`.
- Tin chuyển tiếp: tối đa 20 ảnh (≤5 MB) và 3 PDF (≤15 MB) mỗi lượt AI đọc. Tệp Word/Excel chỉ được lưu đính kèm, AI không đọc.
- Thẻ soạn trong app phải gửi bằng `/gui MÃ` (app mở LINE với tin soạn sẵn). Nếu không, phải bật push đặc biệt.
