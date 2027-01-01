# Nhắc việc

Ứng dụng giao việc, nhắc việc và báo cáo hình ảnh 8NTTT cho siêu thị (TGDĐ, ĐMX, TopZone). Thiết kế theo chuẩn iOS cho iPhone 15 Pro Max trở lên, cài lên Màn hình chính như app thật (PWA), nhận thông báo đẩy và số đỏ trên biểu tượng.

- **Địa chỉ app:** <https://nhac-viec-90eb7.firebaseapp.com> — mở bằng Safari trên iPhone, chọn Chia sẻ › Thêm vào MH chính.
- **Hướng dẫn cài đặt từng bước:** [`docs/HUONG-DAN-CAI-DAT.md`](docs/HUONG-DAN-CAI-DAT.md)
- **In phiếu tài khoản ra máy in nhiệt (app Tools trên laptop, Trạm in › Phiếu):** [`docs/CAU-NOI-IN.md`](docs/CAU-NOI-IN.md)
- **Xem thử với dữ liệu mẫu:** chạy app khi chưa có file `.env`, hoặc thêm `?demo=1` vào đường link.

## Tính năng

| Phần | Nội dung |
|---|---|
| Đăng ký & duyệt | Đăng nhập Google. Lần đầu chọn **Quản lý / Nhân viên / PG**, nhập User hoặc Hãng (tự viết hoa chữ cái đầu), Họ tên, Mã kho. Admin duyệt Quản lý; Quản lý duyệt Nhân viên, PG của kho mình. Chuyển kho cũng phải duyệt theo cấp. |
| Công việc | Giao cho **cá nhân** (chỉ quản lý và người đó thấy), **bộ phận**, **PG theo hãng** hoặc **toàn siêu thị** (mọi nhân viên kho đều thấy). Hạn chót, nhắc trước hạn, mức ưu tiên, checklist, bắt buộc chụp ảnh khi hoàn tất, cần quản lý duyệt, chế độ "từng người phải xác nhận". Có dòng thời gian ai đã xem, ai làm, lúc nào. Có việc lặp lại hằng ngày/tuần/tháng. |
| Báo cáo 8NTTT | Bộ tiêu chí của 3 chuỗi có sẵn. Mỗi khu vực có người phụ trách và người dự phòng. Ảnh **chỉ chụp trực tiếp bằng camera trong app**, đóng dấu giờ máy chủ, tên, khu vực, mã kho, khoảng cách tới siêu thị. Kiểm tra GPS. Ảnh phải gửi trong 15 phút sau khi chụp. Máy chủ gắn cờ nghi vấn khi ảnh trùng ảnh cũ hoặc vị trí xa. Mỗi ngày 1 lần, sau 21:00 tính trễ. |
| Thống kê | Hôm nay: đã nộp, đúng giờ, trễ, quá giờ chưa báo cáo, chờ chấm; nút nhắc tất cả. Theo tháng: tỷ lệ đúng giờ, **số ngày thiếu báo cáo** của từng người, số ngày thiếu liên tiếp, lịch tô màu từng ngày. Ngày nghỉ được duyệt không tính. |
| Chấm ảnh | Quản lý (hoặc người được cấp quyền) xem ảnh toàn màn hình, so với ảnh chuẩn, chấm Đạt/Không đạt theo tiêu chí. Chấm xong một bạn thì tự sang bài chờ chấm kế tiếp cho đến hết. Khi Không đạt, nhân viên nhận thông báo chụp lại. |
| Điểm danh | Danh sách việc mọi người phải xác nhận, việc nào cần thì bắt buộc gửi ảnh. Việc đã xong tự thu gọn vào một dòng "Đã xong 2/6 việc", chạm để mở lại. Bật được **tự kiểm tra ảnh** theo từng mục: **đúng ngày mua** (chặn hình cũ), **không trùng ảnh** (chặn lấy hình của người khác, kể cả đã gửi qua Zalo), **đúng tên người gửi** (giống tên đăng ký). Ảnh chưa đạt không được tính; người gửi được báo lý do, người phụ trách xem lại và chấp nhận được. **Tiêu đề nhanh** (Phát tờ rơi, Truyền thông Roadshow, Test KTSP, Test CTKM) ở màn Điểm danh mới: chạm là điền tiêu đề kèm ngày hiện tại và hạn 15:00. **Link của từng việc**: chép link rồi chạm nút **Dán link** là xong, không cần gõ. **Bình luận có sẵn**: người tạo dán danh sách câu dưới link TikTok, Facebook, app chia ngẫu nhiên mỗi người một câu, không ai trùng ai; nhân viên chạm **Chép và mở clip** rồi dán. |
| Thư viện | Nội quy, Triển khai – CTKM, Chính sách, Quy trình, Biểu mẫu, Thông báo, Tiêu chí 8NTTT. Đính kèm ảnh/PDF, chọn đối tượng đọc, ghim, ngày hiệu lực, **xác nhận đã đọc** và nhắc người chưa đọc, đánh số phiên bản khi cập nhật. |
| Thêm (tab của quản lý) | Duyệt đăng ký, chuyển kho, đơn nghỉ. **Nhân sự**: danh sách theo nhóm, sửa bộ phận/hãng/chức vụ/chức danh, **quyền bổ sung** (giao việc, chấm ảnh, đăng thư viện, duyệt nhân viên), vô hiệu hoá/xoá. Khu vực, lịch nghỉ, cài đặt siêu thị, máy in phiếu, liên kết LINE. |
| In phiếu tài khoản | Nhập Gmail, mật khẩu (Facebook, Zalo không bắt buộc) trên iPhone, bấm In: laptop ở quầy in phiếu 80mm ra máy in nhiệt Epson TM-T82 qua app **Tools** (Trạm in › Phiếu; Windows, macOS). Mã hoá đầu-cuối, không lưu thông tin khách. Xem [`docs/CAU-NOI-IN.md`](docs/CAU-NOI-IN.md). |
| Tạo - Quét QR | Quét mã bằng camera hoặc nhập tay vào danh sách (cộng dồn số lượng), tạo mã QR / Barcode từ một hoặc nhiều mã. Quét hoặc tạo xong là **tự lưu thành file** trên tài khoản, và tự đồng bộ sang mục **Danh sách** trên app Tools của kho (máy đã ghép nối), kèm tên người lưu. File lưu trước khi có tính năng này sang Tools sau lần sửa kế tiếp. |
| Thông báo | Việc mới, sắp đến hạn, đến hạn, quá hạn (báo quản lý), nhắc báo cáo 8NTTT theo giờ, tổng hợp quá giờ lúc 21:00, tóm tắt đầu ngày. Giờ yên lặng 22:00–06:00 (trừ việc khẩn). |

## Công nghệ

- **Giao diện:** React 18 + TypeScript + Vite. Bộ thành phần iOS tự xây: thanh tab kính mờ, tiêu đề lớn, danh sách nhóm, sheet, vuốt để quay lại, vuốt hàng để thao tác. Chế độ Sáng/Tối, cỡ chữ theo máy.
- **Máy chủ:** Firebase gồm Authentication (Google), Firestore, Storage, Cloud Functions (asia-southeast1), Cloud Messaging, Hosting.
- **Bảo mật:** [`firestore.rules`](firestore.rules) và [`storage.rules`](storage.rules) phân quyền theo vai trò và mã kho.

```
src/
  lib/        nghiệp vụ, thời gian VN, tiêu chí 8NTTT, ảnh, GPS, Firebase/dữ liệu mẫu
  state/      phiên đăng nhập, dữ liệu kho dùng chung
  ui/         hệ thống giao diện iOS (Icon, Page, Nav, Overlay, controls)
  screens/    auth, home, tasks, reports, library, people, admin, profile
functions/    Cloud Functions: thông báo đẩy, nhắc việc theo giờ, việc lặp lại, dọn ảnh, ghép nối máy in
bridge/       app Cầu nối in cũ cho laptop (Electron, Windows + macOS), nay thay bằng Tools
public/       biểu tượng app, màn hình khởi động iPhone, service worker
```

Icon hai tông màu ở lưới tính năng (`src/ui/duoIcons.ts`): [Solar Icons](https://www.figma.com/community/file/1166831539721848736) của 480 Design, giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), đã làm tròn toạ độ.

## Vì sao dùng Firebase Hosting, không dùng GitHub Pages

- **Đăng nhập Google trên iPhone:** Safari chặn cookie giữa hai tên miền khác nhau. App phải chạy trên cùng tên miền với trang đăng nhập Firebase (`*.firebaseapp.com`) thì đăng nhập bằng Google mới ổn định trong app cài trên Màn hình chính. GitHub Pages (`*.github.io`) là tên miền khác nên dễ bị kẹt đăng nhập.
- **Mã nguồn cần được build:** thư mục gốc của repo là mã nguồn React/TypeScript, không phải trang web chạy được. GitHub Pages bật ở nhánh `main` / `(root)` sẽ chỉ hiện trang trắng.
- **Một nơi quản lý:** dữ liệu, ảnh, nhắc việc tự động và app cùng nằm trong một dự án Firebase. Hosting của Firebase miễn phí ở mức dùng của siêu thị, hỗ trợ đường dẫn của app một trang (SPA) và tiêu đề bảo mật.

GitHub chỉ dùng để **lưu mã nguồn**. Nên tắt GitHub Pages (Settings › Pages › Branch: None) để nhân viên không mở nhầm link trắng.

## Chạy trên máy

```bash
npm install
```

```bash
npm run dev
```

Khi chưa có file `.env`, app chạy với dữ liệu mẫu. Để nối Firebase, sao chép `.env.example` thành `.env` rồi điền cấu hình.

```bash
npm run build && npx firebase-tools deploy
```
