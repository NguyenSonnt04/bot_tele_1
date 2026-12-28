# Kiểm thử trước và sau

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

## Kết quả đã chạy

Thời gian tính cả khởi động lệnh nếu có. Bản đầu kỳ là trạng thái thư mục làm việc khi bắt đầu, gồm thay đổi của người dùng. Vòng cuối chỉ thay worker và test API sau vòng trình duyệt. Web giữ nguyên.

|Lệnh hoặc phạm vi|Đầu kỳ|Cuối kỳ|
|---|---|---|
|npm run build|Đạt 31,61 giây|Đạt 34,26 giây|
|npm test|155/155, 27 tệp, 6,88 giây|165/165, 28 tệp, 9,14 giây|
|npm run test:e2e|126/127 lần đầu, 127/127 sau chuẩn bị CHECK, 73,20 giây|148/148, 10 tệp, 76,43 giây|
|node --test apps/web/test/*.cjs|4/4|18/18, bỏ qua 0, khoảng 27,5 giây|
|tsc --noEmit cho API và web|Có build, chưa đo riêng|Đạt, API 11,54 giây với --incremental false, web 10,62 giây|
|Prisma generate và validate với apps/api/prisma/schema.prisma|Đạt|Đạt, validate cuối 3,23 giây|
|git diff --check|Không lấy làm tiêu chí đầu kỳ|Đạt, có cảnh báo chuẩn hóa LF/CRLF trên Windows|

Tổng cuối 331 ca tự động trong ba bộ unit, E2E và browser, tăng 45 so với 286 ca đầu kỳ đã chuẩn bị đúng. Không cộng thêm các lượt chạy lặp, phép đo và kiểm tra thủ công.

## Môi trường và cách lặp lại

1. Sao chép mã nguồn cần kiểm tra vào thư mục trống, không mang theo cấu hình vận hành, thư mục dữ liệu hay đầu ra cũ. Dùng lockfile tương ứng. Đợt này dùng Windows, Node 22.12, npm 10.9 và PostgreSQL 17.11.
2. Tạo cụm PostgreSQL hoàn toàn mới, chỉ loopback, xác thực SCRAM. Phiên này dùng cổng 56379 với botdesk_review, botdesk_e2e_final và botdesk_restore_test. Chỉ cung cấp bí mật giả theo tiến trình. TEST_DATABASE_URL và DATABASE_URL cùng đích thử khi chạy E2E. Không dùng launcher mặc định.
3. So tên DB, địa chỉ, cổng và data_directory từ máy chủ với cụm thử dự định. Chạy guard verify-test-database.ts. Chỉ khi khớp mới chuẩn bị schema trên DB trống dùng một lần, áp dụng triggers.sql, prepare-referrals và dữ liệu giả. Không chạy thiết lập lại trên DB có sẵn.
4. Chặn kết nối dịch vụ thật, giả lập Telegram, ngân hàng và nguồn. Chạy các lệnh trong bảng, dùng -p apps/api/tsconfig.json và -p apps/web/tsconfig.json cho hai lượt tsc. Cung cấp playwright-core và CHROME_PATH tới Chromium thử, kiểm số skip. Bộ browser sử dụng HTTP giả lập, không nối E2E tới API thật.
5. Đối chiếu danh sách spec, số ca, mã thoát và trạng thái fixture. Dừng đúng cụm thử sau khi xác minh lại đường dẫn. Không đưa log thô hoặc dữ liệu xác thực vào báo cáo.

## Diễn biến lỗi và chạy lại

- Baseline thiếu CHECK referral sau khi dựng schema trống, làm hỏng một ca. Cài bước chuẩn bị theo repo rồi chạy đủ 127 ca. Không sửa kỳ vọng.
- Áp test mới lên mã cũ có 10/67 ca lỗi ở tiền, kho, cộng đồng và đối tác. Đợt sau có 3/15 lỗi ở xóa bot, broadcast và nhập đồng thời. Browser có 8 ca mới thất bại trên mã cũ. Đây là các tập con, không cộng dồn vào tổng cuối.
- Một vòng đạt 139/139. Vòng 142/143 để sót bot giả làm sai số bot của nhân viên. Đã dọn fixture trong test, giữ kỳ vọng 1. Hai vòng kế đạt 146/146, một vòng trên DB mới riêng. Sau sửa cửa sổ gửi Telegram và thêm hai ca, chạy lại toàn bộ đạt 148/148.
- E2E cuối gồm sepay 32, inventory 21, product-notice-queue 7, community 20, bot-access 16, p0-concurrency 27, partner-api 5, supplier-duplicates 12, suppliers 7 và payment-history 1.
- Hai P0 nghiệp vụ cũ được kiểm lại. Cùng khoản 7.500 đồng cho đơn 15.000 đồng qua nhiều nguồn chỉ ghi một lần và chưa giao. Hai nguồn trả cùng hàng dưới cạnh tranh chỉ một bên được cấp, bên còn lại cần kiểm tra. Xem T31 và T32.
- Test nguồn mô phỏng sau một POST bị mất phản hồi phải tra cứu bằng GET hoặc chờ xử lý. Không còn dựa vào giả định POST lại cùng khóa luôn an toàn. T46 mô phỏng HttpError và mất quyền ghi sau gửi, hai worker thu hồi không phát lại thông tin hàng. Chưa cưỡng bức tắt cả hệ điều hành.
- Trình duyệt kiểm 28 đường dẫn với lỗi HTTP 503 giả ở 390×860 và 1440×860, không thấy ngoại lệ JS hoặc tràn ngang toàn trang. Có kiểm chức năng ở 768×844. Các ca có tương tác gồm đổi phiên, giữ nháp, điều hướng, đồng ý thông báo, lỗi API và ngăn thao tác cũ. Không suy ra CRUD đầy đủ.

## Phục hồi và đối soát

Dùng pg_dump -Fc trong 0,28 giây và pg_restore --single-transaction trong 0,43 giây trên bộ giả nhỏ. Xác minh 50/50 dòng giải mã được, 50 dòng khả dụng, 10 khách tổng 10.000 đồng, một job FAILED giả, 5 trigger người dùng, 2 CHECK referral, index hợp lệ. Gỡ và tạo lại index trên bản phục hồi, kiểm dữ liệu còn nguyên. Số đo này không đại diện RTO thật.

Chạy scripts/reconciliation-check.sql trên mẫu sạch cho 13 số 0. Dùng cùng phần SELECT trong transaction thử có dữ liệu sai, đặt múi giờ UTC trước khi tạo timestamp. Cả 13 chỉ số đều ra đúng 1, sau ROLLBACK đều về 0. Gồm lệch bộ đếm, giữ kho không có đơn hợp lệ, phân bổ vượt, hoàn vượt, xung đột nạp ví, phân bổ nhầm bot, hai ví âm, nguồn REVIEW và QUEUED quá hạn, PAID quá hạn, lease hết hạn, giao thất bại. Đây là phép kiểm từng dấu hiệu trên cùng mẫu, không chứng minh sổ tài chính khớp toàn bộ.

Ở lần dựng mẫu đầu chỉ 6/8 tín hiệu hiện do thời gian cục bộ được ghi trước khi đặt UTC. Sau sửa fixture đạt 8/8. Khi mở rộng lên 13, một lần ghép SQL thử có ký tự xuống dòng sai và psql dừng trong transaction. Sửa bộ dựng mẫu, chạy lại đạt 13/13 như trên. Không sửa điều kiện phát hiện để hợp thức hóa dữ liệu.

## Chưa nghiệm thu

Xem [T01–T46 và K01–K05](../04-nghiem-thu.md) để phân biệt từng nhánh. Chưa đủ D1/D2, khóa sổ và điều chỉnh kỳ, khôi phục phiên bản mẫu, kiểm sao kê đã được phép, giao dịch thật, dịch vụ thật, kiểm toàn bộ CSV, cắt tiến trình thật, thử đa replica, kiểm tải liên tục 24 giờ hoặc phục hồi đúng quy mô vận hành. Không có kết luận GO từ tổng số test.
