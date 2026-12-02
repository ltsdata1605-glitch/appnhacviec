# In phiếu tài khoản qua máy in nhiệt (app Cầu nối in)

Nhân viên nhập **Gmail, mật khẩu** (thêm Facebook, Zalo nếu có) trên app Nhắc việc, bấm **In phiếu**. Laptop ở quầy nhận lệnh và in phiếu khổ 80mm ra máy in nhiệt Epson TM-T82, giống mẫu phiếu giấy đang dùng.

![Phiếu in](phieu-tai-khoan.png)

## Cách hoạt động

```
iPhone (app Nhắc việc)  ──lệnh in đã mã hoá──▶  Firebase  ──▶  Laptop (app Cầu nối in)  ──▶  Máy in TM-T82
```

- **Mã hoá ngay trên iPhone.** Thông tin được khoá bằng khoá riêng của máy in trước khi gửi. Chỉ app Cầu nối trên laptop đã ghép nối mới mở được. Firebase, quản lý hay người khác trong kho đều không đọc được.
- **Không lưu thông tin khách.** App không lưu nháp. Ô nhập tự xoá sau khi in, hoặc khi app nằm nền quá 3 phút. Laptop in xong thì xoá nội dung lệnh in ngay. Lệnh chưa in được sẽ tự xoá sau 10 phút. Đúng với dòng "TGDD/DMX không lưu trữ thông tin tài khoản khách hàng" trên phiếu.
- **Không cần chung Wi-Fi.** iPhone và laptop chỉ cần có mạng. Safari trên iPhone không cho trang web gửi thẳng tới máy tính trong mạng nội bộ, nên lệnh in đi qua Firebase.
- **Ai được in:** mọi nhân viên, PG, quản lý trong kho. Người kho khác không gửi được lệnh tới máy in của kho mình.

## Bước 1. Cài máy in trên laptop

Cắm máy in Epson TM-T82 vào laptop và cài driver của Epson như bình thường. In thử một trang từ Windows hoặc macOS để chắc máy in đã chạy.

- Windows: driver **EPSON Advanced Printer Driver (APD) for TM-T82**. Trong Printing Preferences, chọn khổ **Roll Paper 80 x 297 mm** và bật **cắt giấy sau mỗi tài liệu** (Paper Cut: Feed, Cut / Document).
- macOS: driver **TM Printer Driver for Mac** của Epson.

## Bước 2. Cài app Cầu nối in

Mở link tải trên chính laptop đó. Link cũng có trong app Nhắc việc: **Nhân sự → Máy in phiếu**.

| Máy | Tải về |
|---|---|
| Windows 10, 11 | [Cau-noi-in-Windows.exe](https://github.com/ltsdata1605-glitch/appnhacviec/releases/latest/download/Cau-noi-in-Windows.exe) |
| Mac chip Apple (M1 trở lên) | [Cau-noi-in-Mac-arm64.zip](https://github.com/ltsdata1605-glitch/appnhacviec/releases/latest/download/Cau-noi-in-Mac-arm64.zip) |
| Mac chip Intel | [Cau-noi-in-Mac-x64.zip](https://github.com/ltsdata1605-glitch/appnhacviec/releases/latest/download/Cau-noi-in-Mac-x64.zip) |

**Windows:** mở tệp `.exe`. Nếu Windows báo **"Windows protected your PC"**, bấm **More info → Run anyway**. App chưa mua chứng chỉ ký số nên Windows hỏi lại, không phải lỗi.

**Mac:** giải nén, kéo app **Nhac viec - Cau noi in** vào thư mục **Applications**. Lần đầu mở, chuột phải vào app → **Open** → **Open**. Nếu macOS vẫn chặn: **System Settings → Privacy & Security**, kéo xuống, bấm **Open Anyway**.

App tự mở cùng máy và chạy nền. Biểu tượng máy in nằm ở khay hệ thống (Windows, góc phải dưới) hoặc thanh menu (Mac, góc phải trên). Đóng cửa sổ thì app vẫn chạy. Muốn tắt hẳn: bấm vào biểu tượng → **Thoát**.

## Bước 3. Ghép nối laptop với kho

1. Quản lý mở app Nhắc việc trên iPhone: **Nhân sự → Máy in phiếu → Thêm máy in**, đặt tên (ví dụ *Quầy thu ngân*).
2. App hiện **mã 8 ký tự**, ví dụ `K7P2-9QXM`. Mã dùng một lần, hết hạn sau 15 phút.
3. Trên laptop, nhập mã vào app Cầu nối in, bấm **Kết nối**.
4. iPhone báo **Đã kết nối**. Kiểm tra **Mã khoá** trên iPhone trùng với mã khoá trên laptop.
5. Trên laptop, chọn đúng máy in (ví dụ *EPSON TM-T82 Receipt*), bấm **In thử**. Kiểm tra phiếu: chữ rõ, không lệch lề, máy tự cắt giấy.

Một kho có thể ghép nhiều máy in (nhiều quầy). Nhân viên chọn máy in ở đầu màn hình In phiếu.

## Bước 4. In phiếu

1. Trên app Nhắc việc, bấm ô **In phiếu TK** ở trang chủ.
2. Chạm dòng máy in ở đầu màn hình để chọn máy in của laptop (ví dụ *May In Nhiet 1*, *May In Nhiet 2*). App nhớ lựa chọn cho lần sau.
3. Nhập Gmail (chỉ cần gõ tên, app tự thêm `@gmail.com`), mật khẩu. Facebook, Zalo không bắt buộc; nhập số điện thoại Facebook thì ô Zalo tự điền cùng số. Ô nào để trống thì phiếu in dòng chấm để khách tự ghi.
4. Soát bản xem trước, bấm **In phiếu**. Laptop in đúng như bản xem trước. App báo **Đã in phiếu** khi laptop in xong.

Để trống hết rồi bấm **In phiếu trống** để in phiếu cho khách tự ghi tay.

## In phiếu kiểm quỹ và báo cáo khai thác

Cùng máy in nhiệt, cùng app Cầu nối in, không cần cài thêm gì.

- **Phiếu kiểm quỹ**: trong **Kiểm quỹ**, nhập xong bấm **In** (hoặc mở một lần kiểm cũ trong lịch sử rồi bấm **In**). Phiếu có tên siêu thị, mã kho, lần kiểm, người kiểm (mã và tên), ngày giờ, bảng mệnh giá – số tờ – thành tiền, tổng cộng, số tiền bằng chữ, chênh lệch so với sổ, ghi chú, chỗ ký của người kiểm và người nhận.
- **Báo cáo khai thác**: trong màn nhập báo cáo khai thác bấm nút máy in trên thanh dưới, hoặc mở một báo cáo đã gửi rồi bấm **In**. Phiếu có nhân viên, ngày giờ, doanh thu, hình thức, từng nhóm sản phẩm và số lượng, tổng số món, ghi chú.

Trước khi in, app hiện bản xem trước và cho chọn máy in. Bản in giống hệt bản xem trước.

## Căn chỉnh bản in (làm một lần trên laptop)

Trong app Cầu nối in, mục **Căn chỉnh bản in**:

- **Trang dài 297 mm** (nên bật): driver Epson dùng khổ cuộn 80 × 297 mm. Bật mục này thì phiếu nằm sát mép trên, máy tự cắt phần trắng phía dưới. Nếu máy in ra cả đoạn giấy trắng dài: mở cài đặt driver máy in (Printing Preferences), bật **Paper Reduction: Bottom margin**, hoặc tắt mục này.
- **Dịch nội dung ngang**: lề phải sát mép giấy thì bấm ◀, lề trái sát thì bấm ▶ (mỗi lần 0,5 mm), rồi bấm **In thử** đến khi hai lề đều nhau. Mặc định dịch sang trái 2,5 mm theo phiếu in thử trên TM-T82 (từ bản 1.2.1; laptop đang để mặc định cũ 2 mm tự chuyển sang 2,5 mm khi cập nhật).

## Khi có sự cố

| App báo | Cách xử lý |
|---|---|
| Laptop đang tắt hoặc mất mạng | Bật laptop, kiểm tra mạng, mở app Cầu nối in. Lệnh đã gửi sẽ in ngay khi laptop có mạng (trong 5 phút). |
| Laptop chưa thấy máy in | Cắm lại máy in, bấm **Làm mới** trong app Cầu nối in và chọn lại máy in. |
| Máy in báo lỗi | Kiểm tra giấy, nắp máy in, đèn báo lỗi. In thử từ app Cầu nối. |
| Laptop về màn ghép nối | Quản lý đã ngắt kết nối hoặc ghép nối laptop khác. Lấy mã mới ở **Máy in phiếu**. |
| Đổi laptop | Cài app trên laptop mới. Quản lý chạm vào máy in → **Ghép nối laptop khác**, nhập mã mới. Laptop cũ mất quyền ngay. |
| Mất laptop | Quản lý chạm vào máy in → **Ngắt kết nối laptop** hoặc **Xoá máy in**. |

## Tự cập nhật

Từ bản 1.1.0, app Cầu nối tự cập nhật giống app Tools:

- Mỗi giờ app kiểm tra bản mới trên GitHub. Có bản mới thì tự tải về và kiểm tra tệp (dung lượng, mã SHA-512) trước khi cài.
- Đang in phiếu thì chờ in xong mới cài. Windows chạy bộ cài im lặng; Mac thay app tại chỗ. Xong app tự mở lại và vẫn chạy nền nếu trước đó đang chạy nền. Lệnh in gửi trong lúc cập nhật (khoảng nửa phút) vẫn được in sau khi app mở lại.
- Mở lại sau khi cập nhật, cửa sổ báo "Đã tự cập nhật từ bản … lên …". Dòng cuối cửa sổ cho biết phiên bản và tình trạng cập nhật.
- Nếu không tự cài được, app báo lý do và có nút **Tải về cài tay**. Trên Mac, app phải nằm trong thư mục **Applications** mới tự cập nhật được.
- Máy đang dùng bản 1.0.0 (chưa có tự cập nhật): cài bản mới một lần bằng link tải ở trên, các lần sau app tự cập nhật.

## Dành cho người phát triển

- Mã nguồn app Cầu nối: [`bridge/`](../bridge). Electron, giao diện nạp Firebase JS SDK, tiến trình chính in im lặng qua `webContents.print`.
- Mẫu phiếu dùng chung cho xem trước trên iPhone và bản in: [`src/lib/slip.ts`](../src/lib/slip.ts) (phiếu tài khoản), [`src/lib/printDocs.ts`](../src/lib/printDocs.ts) (kiểm quỹ, khai thác). Mã hoá: [`src/lib/printCrypto.ts`](../src/lib/printCrypto.ts) (ECDH P-256, HKDF-SHA256, AES-GCM 256).
- Ghép nối: Cloud Function `pairPrinter` cấp vé đăng nhập riêng cho máy in (claim `printer`, `pg`). Ghép lại hoặc ngắt kết nối thì đổi `pg`, vé cũ mất quyền ngay.
- Đẩy lên nhánh `main`: GitHub Actions đóng gói bản Windows và Mac và chạy thử tự cập nhật thật trên cả hai, **không phát hành**. Bộ cài thử tải ở mục **Artifacts** của lượt chạy, cài tay lên laptop để kiểm thử.
- Phát hành (mọi laptop tự cập nhật): **chỉ khi chủ app đã kiểm thử và yêu cầu**. Vào Actions → workflow `cau-noi-in` → **Run workflow**, đánh dấu `phat_hanh`. Tạo bản phát hành `bridge-v<phiên bản>` theo `bridge/package.json`, kèm `latest.yml`, `latest-mac.yml`.
- Mẫu phiếu ([`src/lib/slip.ts`](../src/lib/slip.ts)) dựng trên điện thoại và gửi kèm lệnh in (đã mã hoá), nên laptop in đúng bản xem trước; sửa mẫu phiếu chỉ cần cập nhật app web.
- Kiểm thử trên máy: `npm test` (đọc tệp mô tả), `xvfb-run -a node tests/cap-nhat-thu.cjs` sau `npm run build` (chạy app thật với máy chủ cập nhật giả).
