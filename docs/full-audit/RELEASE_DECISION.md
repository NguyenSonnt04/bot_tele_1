# Quyết định ngày 25/12/2026

> Mốc lịch sử. Xem [nghiệm thu cuối ngày 26/12](final-review/FINAL_RELEASE_DECISION.md) cho bản làm việc sau tích hợp.

**NO-GO cho người dùng thật và tiền thật.** Cho phép QA nội bộ dùng dữ liệu giả và đầu ra bị cô lập. Đây là kết luận trên mã nguồn và chứng cứ hiện có. Không phát hành hay thay đổi dịch vụ thật.

So với đợt audit đầu, O5 đã đóng trong mã. Sáu mục cũ còn mở gồm O1–O4, O6 và O7. Trong đó O1–O4 ảnh hưởng trực tiếp đến quyết định phát hành. O6 và O7 về thiết lập và phiên bản mẫu tin có thể xử lý sau nếu đã giới hạn phạm vi tính năng.

## Thay đổi và kiểm chứng

|Hạng mục|Kết quả|Giới hạn vận hành|
|---|---|---|
|[O5 — Nạp ví](WALLET_RELEASE.md)|Bắt buộc UUID v4 trong requestId hoặc Idempotency-Key. 100 lần gửi cùng yêu cầu chỉ tạo 1 bút toán và 1 audit. Sai nội dung trả 409|Client cũ thiếu mã nhận 400. Trước phát hành cần kiểm các tích hợp ngoài repo. Không tự sinh mã mới cho lệnh chưa rõ kết quả|
|Kiểm tra khả năng ghi DB|API production kiểm tra trước khi chạy bot. Readiness kiểm tra kết nối, vai trò ghi, 5 trigger, 2 CHECK đã xác thực và 3 cột thông báo. Thử DB chỉ đọc, tắt trigger, thiếu CHECK và thiếu cột trong transaction có rollback|Không đánh giá toàn bộ nội dung hàm trigger, quyền ghi từng bảng hay tính đúng của dữ liệu. Trạng thái 503 sau khởi động cần có cơ chế vận hành dừng nhận việc|
|[O3 — Đối soát](LEDGER_RELEASE.md)|Thử GD01–08 và BH01 trên 2 SKU. D1 thu 240.000 đồng, doanh thu 120.000 và treo 120.000. Sau hoàn giả 80.000 còn 160.000, khớp 95.000 doanh thu ròng và 65.000 treo|Hai chứng từ chi là đầu vào thử. Không ghi chi tự động. Cần chốt kỳ bất biến T21 và bằng chứng ngân hàng|
|[O4 — Phụ thuộc](DEPENDENCIES_RELEASE.md)|Nâng effect 3.21.0 lên 3.22.6 trong nhánh cấu hình Prisma. Tổng cảnh báo 10 xuống 9. Bỏ dev còn 3 high|Chưa có artifact runtime được chứng minh loại bỏ đường phụ thuộc này hoặc phê duyệt ngoại lệ. Cần cài từ lockfile mới, node_modules của workspace gốc không thay đổi|

## Tìm bằng chứng hai sự cố ngày 22/12

Đã kiểm [biên bản gốc](../nghiem-thu-hai-p0-2026-12-22.md), các báo cáo dự án, lịch sử Git khả dụng trên máy, danh mục tài liệu liên quan ở các vị trí thông dụng và kết luận các phiên Codex cùng dự án từ lúc có sự cố. Không đọc đầu ra lệnh cũ chứa bí mật, cấu hình xác thực, bản ghi tài khoản hoặc dữ liệu trong cụm mặc định. Không có bằng chứng từ hệ thống quản lý bí mật hoặc ngân hàng bên ngoài.

- **O1.** Biên bản ghi đã gỡ đối tượng SQL và dừng cụm mặc định. Không tìm thấy xác nhận đối chiếu dữ liệu trước và sau quãng E2E từng chạy trên cụm đó. Không kết luận đã mất dữ liệu hoặc cụm đó là production. Nếu chọn môi trường mới, phải chứng minh dữ liệu và thông tin xác thực cũ không được tái sử dụng ngoài phạm vi đã kiểm tra.
- **O2.** Có dấu vết thay đổi quản trị và thu hồi phiên đăng nhập. Chưa thấy chứng cứ xử lý thông tin kết nối DB cùng khóa mã hóa và pepper. Tách việc thay mật khẩu quản trị khỏi xử lý bí mật dịch vụ. Không tự đổi khóa trên kho đang dùng.

## Chạy lại trên bản cài độc lập

Cài sạch npm ci --ignore-scripts --no-audit --no-fund trong bản sao, 604 gói. Prisma generate ban đầu bị chặn đường tải engine do mạng bị cô lập. Chỉ định hai binary cục bộ cùng Prisma 6.19.3, generate và validate đạt. Không nới chặn mạng để chạy test. Guard kiểm PostgreSQL 17 ở loopback 56379 và đối chiếu data_directory trước chạy. Dừng cụm và kiểm tra pg_ctl xác nhận không còn chạy sau nghiệm thu.

|Lệnh|Kết quả|
|---|---|
|npm run build|Đạt, 39,30 giây|
|npm test|165/165 trong 28 tệp, 9,22 giây|
|npm run test:e2e|152/152 trong 11 tệp, 93,34 giây|
|node --test apps/web/test/*.cjs|18/18, bỏ qua 0, 29,96 giây|
|tsc --noEmit cho API và web|Đạt, lần lượt 11,40 và 11,14 giây|
|Khởi động chế độ production với DB thử trống|Lần đầu trùng lúc pretest đang dựng lại dist, chưa tải được main.js. Chạy lại sau build, thấy lỗi preflight dự kiến, tiến trình thoát mã 1 và không mở cổng|
|Đối chiếu tệp|Mã apps, packages, package.json và lockfile khớp bản thử. git diff --check đạt|

Tổng 335 ca đạt, tăng 4 ca E2E so với 331 trước đó. Không cộng các lượt lặp. Đây là kiểm thử trong môi trường giả, chưa kiểm tải 24 giờ hoặc nhiều replica. Xem [ma trận](../04-nghiem-thu.md).

## Thứ tự để xét mở lại

1. Chủ dữ liệu và DBA xác minh đích vận hành, lịch sử backup, nhật ký, ví, phân bổ, đơn, kho và job của quãng sự cố. Chỉ sử dụng bản sao được phép và lưu báo cáo sai lệch đã duyệt. Không ghi đè dữ liệu.
2. Quản trị xử lý bí mật, kiểm tra phục hồi và khả năng giải mã trước khi chuyển khóa. Có bằng chứng thu hồi và giới hạn quyền truy cập bản ghi cũ. Xem [quy trình](SECURITY_REVIEW.md).
3. Kế toán xác nhận chứng từ chi, quy tắc hoàn một phần, ngày hạch toán và quyền phê duyệt. Triển khai chốt D1 không sửa được và điều chỉnh D2 truy ngược được. Kiểm thử hai người duyệt đồng thời và chênh lệch 1 đồng hoặc 1 dòng.
4. Kỹ thuật xử lý cảnh báo còn lại trên artifact thật, xác nhận client nạp có mã, kiểm tra trên staging biệt lập và diễn tập mất tiến trình, phục hồi, rà soát giao hàng chưa rõ kết quả. Không cho worker cũ và mới xử lý cùng hàng đợi. Dùng [checklist triển khai](DEPLOYMENT_CHECKLIST.md).
5. Chỉ đánh giá GO lại khi có kết quả từng bước. Không nhận tiền để thử xem hệ thống có đúng không.
