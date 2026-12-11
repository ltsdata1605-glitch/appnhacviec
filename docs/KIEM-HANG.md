# Kiểm hàng nhận

Chép từ chức năng **Kiểm hàng** của app Tools (repo `insticker-offline`, `src/features/kiem-hang`). Dùng khi nhận kiện hàng kèm file Excel phiếu chuyển kho: đối chiếu số thực nhận với số trên file.

**Mở:** Trang chủ › **Kiểm hàng**, hoặc Quét mã › **Kiểm hàng nhận**.

## Giữ giống Tools
- `src/lib/kiemhang/kiemHangData.ts`, `kiemHangReport.ts`, `kiemHangFiles.ts`, `beep.ts`: chép nguyên từ Tools.
- `kiemHangExport.ts`: giữ nguyên các trang và cột Excel. Chỉ đổi bước cuối: trả về File để mở bảng chia sẻ trên iPhone (Lưu vào Tệp, gửi Zalo) thay vì ghi vào thư mục Tải về.
- Đọc Excel bằng SheetJS cùng bản 0.20.3 với Tools, nên đọc được `.xlsx`, `.xls`, `.xlsm`, `.csv` và giá trị ô giống hệt.
- Bộ kiểm thử của Tools chạy trên phần lõi này:
  ```bash
  node tests/kiemhang.unit.cjs
  ```

## Khác bản laptop (do dùng trên điện thoại)
- **Camera điện thoại** là cách quét chính: màn camera hiện luôn thẻ kết quả, số đã kiểm, thiếu, thừa, mã lạ, ô SL, Hoàn tác và Nhập mã tay. Sau mỗi mã nghỉ 1,2 giây như Tools. Có đèn pin trên máy hỗ trợ (Android).
- Súng quét Bluetooth vẫn dùng được như súng quét trên laptop (gõ như bàn phím, Enter để nhận).
- Báo mã lạ: bấm **Đã để riêng, quét tiếp** thay cho phím Enter. Enter vẫn dùng được với súng quét/bàn phím.
- Chờ IMEI: có nút **Bỏ chờ** thay cho phím Esc.
- Cột phải của Tools (phiên, người kiểm, hoá đơn, nút) thành thẻ "Đang kiểm" phía trên danh sách. Danh sách hoá đơn gập lại, chạm để mở.
- Xoá một phiên trong Lịch sử phải xác nhận trước.

## Lưu trữ
Lưu trên chính máy (IndexedDB), không gửi lên máy chủ, giống Tools. Mỗi tài khoản một ngăn riêng. Xoá dữ liệu trình duyệt hoặc gỡ app thì mất, nên xuất Excel các phiên cần giữ.
