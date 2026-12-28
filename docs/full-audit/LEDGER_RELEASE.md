# Đối soát bộ số D1 và D2 trước khi mở bán

**O3 vẫn mở.** Đã bổ sung [E2E T19](../../apps/api/src/test/ledger-daily-e2e.spec.ts) cho bộ số trong [đặc tả thanh toán](../02-thanh-toan-doi-soat.md). Bộ kiểm tra phát hiện chênh lệch thu, phân bổ, doanh thu, hoàn và kho trên dữ liệu giả. Chưa có quy trình chốt kỳ D1 bất biến và ghi điều chỉnh D2 trong ứng dụng.

## Phần đã kiểm tra tự động

- Khởi tạo riêng bot tắt, hai sản phẩm, 15 dòng kho mã hóa bằng khóa thử, bốn đơn và các lượt giữ. Chạy dịch vụ ghi nhận BANK với sáu tham chiếu riêng, thử lặp GD01, để GD04 hết hạn và chạy nhả giữ. Giao qua worker với Telegram giả. Có ba job giao và ba đơn đã giao.
- Kiểm các khoản treo từ **từng biên lai**. GD03 chuyển lần hai có tham chiếu riêng. GD04 vẫn có phân bổ tạm nhưng đơn hết hạn nên không tính vào doanh thu. GD05 chỉ ghi nhận phần đủ tiền, GD06 không ghép đơn.
- So số liệu Dashboard tại D1 với tổng biên lai và phân bổ. Đối chiếu từng trạng thái kho ở cả hai mốc bằng cách đếm dòng thực tế và đọc bộ đếm do trigger cập nhật.
- Đổi BH01 qua TicketsService. Ghi nhận ORD-04 đã hoàn qua OrdersService, kiểm audit và cách ly hàng. Kiểm GD07 truy về GD03 và GD08 truy về GD05. Hai khoản chi là **dữ liệu sao kê giả đưa vào test**, chưa qua API tạo hoặc duyệt phiếu hoàn. Không có lệnh chuyển khoản.
- Đọc Dashboard tại mốc D2 bằng giờ báo cáo cộng 24 giờ. Kiểm tổng hai ngày theo đơn còn hiệu lực. Không có doanh số bán mới D2. Hai mốc là hai bước kiểm thử liên tiếp, không mô phỏng sự thay đổi đồng hồ hệ thống, khóa sổ hoặc tách ngày thực tế của từng bút toán.

|Chỉ tiêu kỳ vọng|D1|D2|
|---|---:|---:|
|Thu ngân hàng trong kỳ|240.000 đ|0 đ|
|Hoàn theo sao kê giả trong kỳ|0 đ|80.000 đ|
|Doanh thu ròng lũy kế|120.000 đ|95.000 đ|
|Thu treo còn lại|120.000 đ|65.000 đ|
|Tiền ròng lũy kế|240.000 đ|160.000 đ|
|SP 3211, còn / giữ / bán / bảo hành / cách ly|9 / 0 / 1 / 0 / 0|8 / 0 / 0 / 1 / 1|
|SP 3207, cùng thứ tự|2 / 0 / 3 / 0 / 0|2 / 0 / 2 / 0 / 1|

Khoản hoàn D2 gồm 25.000 đ doanh thu ORD-04 và 55.000 đ tiền treo. Ba đơn D1 có giá trị trung bình 40.000 đ. Kế toán có thể truy ngược số treo cuối kỳ về 40.000 đ GD04 và 25.000 đ GD06 trong bộ dữ liệu thử.

## Cách chạy lại

Chỉ chạy trên **cụm PostgreSQL thử riêng** đã xác minh theo [báo cáo kiểm thử](TEST_REPORT.md), sau khi chuẩn bị trigger và tài khoản quản trị giả. Dùng lệnh `npm run test:e2e` ở gốc dự án. Bộ test tự nhận tệp `src/test/ledger-daily-e2e.spec.ts` của workspace API. Giữ nguyên guard, không dùng URL mặc định, không mở kết nối dịch vụ thật. Cron nhả giữ có thể quét các đơn khác trong cùng DB thử nên cần môi trường trống chỉ có fixture của bộ kiểm thử.

## Vì sao chưa thể đóng T21

1. Dashboard lấy trạng thái đơn **hiện tại** và nhóm theo ngày thanh toán. Khi hoàn D2, đơn REFUNDED bị loại khỏi tập bán của D1. Tổng hiện hành có thể đúng trong khi báo cáo lịch sử không còn là bản chốt. Không dùng biểu đồ để thay bản chốt.
2. OrdersService.recordStatus ghi trạng thái và audit. Không có đủ bằng chứng ngân hàng độc lập để tự nhận diện phần hoàn dư hoặc hoàn khoản chuyển trùng. Không tự tạo bản ghi chi từ thay đổi trạng thái đơn.
3. Bảng reconciliation_runs có khóa duy nhất theo bot và ngày nhưng chưa mô tả đủ liên kết điều chỉnh, phần hoàn tiền treo và bằng chứng chi. Cần thống nhất với kế toán cách ghi thời điểm chi thực, định danh sao kê độc lập, hoàn một phần, kỳ điều chỉnh và quyền duyệt trước khi triển khai.
4. Điều kiện đóng gồm lưu D1 với số liệu theo bot và SKU, cấm sửa hoặc xóa sau chốt, ghi điều chỉnh ở D2 liên kết tới chứng từ gốc, ngăn ghi trùng khi retry và chặn chốt khi lệch 1 đồng hoặc 1 dòng. Thử đồng thời hai người duyệt, kiểm phục hồi và xuất CSV đối chiếu trước khi mở bán.
