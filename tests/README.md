# Kiểm thử quy tắc bảo mật

Chạy bằng Firebase Emulator (cần Java):

```bash
npm i -D firebase-tools @firebase/rules-unit-testing
```

```bash
npx firebase emulators:exec --only firestore --project demo-nhacviec "node tests/firestore.rules.test.cjs"
```

```bash
npx firebase emulators:exec --only firestore,storage,auth --project demo-nhacviec "node tests/storage.rules.test.cjs"
```

## Kiểm thử toàn bộ app với nhiều vai trò (Firebase Emulator)

Chạy app thật trên Firebase giả lập (không đụng dữ liệu thật) với 5 người dùng cùng lúc: Admin (kiêm Quản lý kho 910), Quản lý kho 911, Nhân viên kho 910, PG Samsung kho 910, Nhân viên kho 911. Kiểm tra đăng ký – duyệt, giao việc và quyền xem việc, báo cáo 8NTTT (camera, GPS, chấm điểm, chụp lại), thư viện, quyền bổ sung, nghỉ phép, chuyển kho, vô hiệu hoá, Admin xem kho khác.

```bash
bash tests/e2e/run.sh
```

Kiểm thử các hàm chạy theo giờ (nhắc hạn, báo quá hạn, nhắc 8NTTT, tóm tắt đầu ngày, việc lặp lại, dọn ảnh):

```bash
bash tests/e2e/run-scheduled.sh
```

## File mã (Tạo - Quét QR) và mục Danh sách của app Tools

Luật của `scanLists` (chỉ chủ tài khoản đọc / ghi, chỉ gắn được mã kho của mình) và hàm `toolsApi` `/files`, `/file` (máy Tools chỉ thấy file của kho đã ghép nối, kèm tên người lưu):

```bash
npm --prefix functions run build
npx firebase emulators:exec --only firestore --project demo-nhacviec "node tests/scanLists.rules.test.cjs && node tests/toolsFiles.emu.cjs"
```

## Điểm danh: việc bắt buộc ảnh riêng, số ảnh tối thiểu

Máy chủ tự kiểm lại người điểm danh đã gửi đủ số ảnh của đúng việc và của cả điểm danh chưa, tính lại khi quản lý bật / tắt "Cần ảnh" hoặc đổi số ảnh:

```bash
npm --prefix functions run build
npx firebase emulators:exec --only firestore,functions --project demo-nhacviec "node tests/rollcallPhotos.emu.cjs"
```

Cách tính số ảnh còn thiếu, số ảnh tối đa trong app (logic thuần, không cần emulator):

```bash
node tests/rollcall.unit.cjs
```

## Điểm danh: tự kiểm tra ảnh

Đọc ngày mua, tên người gửi, mã đơn từ chữ trong ảnh (logic thuần, không cần emulator):

```bash
npm --prefix functions run build
node tests/photoRead.unit.cjs
```

Trọn luồng thật: tải ảnh hoá đơn lên, máy chủ đọc chữ, bắt hình cũ, ảnh trùng (cả ảnh đã nén lại qua Zalo, hai người gửi cùng lúc), sai tên, người phụ trách chấp nhận, bật / tắt sau khi đã gửi. Claude được giả lập, không gọi mạng thật:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:9095 npx firebase emulators:exec --only firestore,functions,storage --project demo-nhacviec "node tests/photoCheck.emu.cjs"
```

## Điểm danh: gợi ý bình luận clip

Bộ lọc câu (đóng vai khách, bịa giá hay số không có trong mô tả, chèn link, câu gần giống nhau), logic thuần:

```bash
npm --prefix functions run build
node tests/comments.unit.cjs
```

Trọn luồng máy chủ: mỗi người một câu ở từng link, không trùng, không gửi tên nhân viên, chỉ viết lại phần đổi, người mới, người đã tích, hai lần lưu liền nhau, khoá hỏng, xoá điểm danh. Claude và mô tả TikTok được giả lập, không gọi mạng thật:

```bash
ANTHROPIC_BASE_URL=http://127.0.0.1:9096 TIKTOK_OEMBED=http://127.0.0.1:9096/oembed npx firebase emulators:exec --only firestore,functions --project demo-nhacviec "node tests/comments.emu.cjs"
```

## Thống kê nhân viên (logic thuần, không cần emulator)

Cách tính từng bảng theo ngày, tuần, tháng (đúng hạn, trễ, không làm, nghỉ phép, dòng tổng, sắp xếp):

```bash
node tests/perf.unit.cjs
```

## Bot LINE (logic thuần, không cần emulator)

Kiểm tra cú pháp lệnh, hạn chót, nhận diện trả lời, câu nhắc ghép, điều kiện push đặc biệt, chữ ký webhook và giới hạn thẻ Flex:

```bash
node tests/linebot.unit.cjs
```

Trợ lý nói tự nhiên (nhắc việc, xin nghỉ, ca, số tiền, lời khen):

```bash
node tests/nlu.unit.cjs
```

PMH / Coupon (tồn kho, thẻ mã, form xin mã, lệnh duyệt, lọc tin chuyển tiếp theo tên/mã NV), Chat BOT từ khoá, nhóm vai trò, lịch gửi:

```bash
node tests/pmh.unit.cjs
```

Trợ lý, PMH / Coupon (nạp mã, tk → chạm nhận mã, Đã dùng, huỷ, form + MĐH, tắt tự duyệt + DUYỆT, lọc), từ khoá và nhóm vai trò qua đúng webhook đã biên dịch trên Firestore Emulator (LINE giả lập, đọc chữ ảnh mẫu thật `tests/e2e/fixtures/sales.png`):

```bash
bash tests/e2e/run-linebot.sh
```

Lấy PMH từ admintnb.com: phần thuần (hàng đợi, giãn cách giữa hai lần lấy mã, phân loại lỗi, thẻ chọn loại trong chat), rồi cả luồng dán mã đơn trong chat và form LIFF thật, script Tampermonkey thật trên trang PMH tự dựng `tests/e2e/fixtures/pmh-page.html` và máy chủ thật trên Emulator (cần playwright; không gọi LINE hay admintnb.com). `pmhweb-huy.cjs` chạy cùng lúc, kiểm tra huỷ phiếu lấy sai, `csd`, lấy lại phiếu cho đơn khác và gửi admin hoàn:

```bash
node tests/pmhWeb.unit.cjs
```

```bash
node tests/pmhWebStats.unit.cjs
```

```bash
bash tests/e2e/run-pmhweb.sh
```

Hộp triển khai chạy trọn luồng thật trên emulator: webhook có chữ ký, lưu ảnh vào Storage, gom lượt, gọi AI (giả lập), đối chiếu số, đọc kỹ lại, duyệt và `/gui` nhiều nhóm:

```bash
npm --prefix functions run build
npx firebase emulators:exec --only firestore,storage --project demo-nhacviec "node tests/linebot.inbox.emu.cjs"
```

## Kiểm hàng (phần lõi, chạy bằng bộ kiểm thử của app Tools)

```bash
node tests/kiemhang.unit.cjs
```
