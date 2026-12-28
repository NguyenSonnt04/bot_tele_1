# BotDesk — Kết luận tổng kiểm tra

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

**NO-GO cho vận hành tiền thật.** Có thể tiếp tục kiểm thử biệt lập. Trước khi mở bán cần đóng hai sự cố lịch sử về dữ liệu và thông tin xác thực, đối soát được tiền theo kỳ, kiểm soát retry nạp ví và nghiệm thu quy trình phục hồi. Xem [điều kiện phát hành](DEPLOYMENT_CHECKLIST.md).

Kiểm tra 16 module API và 4 phạm vi dùng chung. Bản đầu kỳ gồm cả mã đang sửa và tệp chưa theo dõi. Kết quả tính theo [sổ lỗi](BUGS_AND_FIXES.md) gồm 37 mục, sửa 30, trong đó 25 có ca trực tiếp và 5 có bằng chứng một phần. Còn 7 mục mở. Phạm vi trải từ rà tĩnh đến chạy đồng thời trên PostgreSQL. Không suy ra rằng đã đọc từng dòng của mọi tệp, thử mọi tổ hợp quyền hay thao tác CRUD trên mọi trang.

## Luồng chính và ranh giới trách nhiệm

Web và Telegram vào cùng dịch vụ nghiệp vụ NestJS. JWT của nhân viên, danh tính khách Telegram và khóa đối tác là ba ngữ cảnh khác nhau. Phải kiểm phạm vi bot khi lấy tài nguyên và khi worker đọc lại. Prisma và SQL quản lý đơn, biên lai, phân bổ, số dư, hàng và outbox. Giao dịch DB có thể hoàn tác cập nhật nội bộ nhưng không hoàn tác được một POST mua hàng hoặc tin Telegram đã đi. Sau timeout cần tra cứu hoặc đối soát trước khi phát lại.

VietQR cung cấp thông tin chuyển khoản, không phải bằng chứng đã nhận tiền. Các nhánh SePay, ngân hàng, ACB, MoMo và Binance cần đối chiếu mã, bên nhận, chiều, thời điểm, đơn vị và số tiền theo kênh. Không tổng hợp số liệu USDT và VND như cùng đơn vị. Đơn trả thiếu, trả trễ, nạp ví và hoàn phải được phân loại riêng. Theo tài liệu nghiệp vụ hiện hành, bản ghi hoàn không tự chuyển tiền ngoài hệ thống hoặc tự cộng ví. Chưa có xác nhận thay đổi quy tắc này.

## Bản đồ kiểm tra

|Module hoặc phạm vi|Đã rà và bằng chứng|Giới hạn hoặc việc tiếp theo|
|---|---|---|
|account|Hồ sơ, hoạt động và gói cá nhân, kiểm lỗi tải bằng trình duyệt|Chưa nghiệm thu toàn bộ thay đổi gói|
|accounts|Phạm vi tài khoản quản trị, phân biệt nhân viên và chủ, bot-access|Cần ma trận quyền chi tiết theo thao tác nhạy cảm|
|auth|Guard, phiên, JWT, hạn mức đăng nhập, kiểm đồng thời và đổi phiên tab|Hạn mức cục bộ, kiểm lại khi có proxy hoặc nhiều máy|
|bots|Vòng đời bot, liên kết đối tác, người nhận và chấp thuận gửi nội dung. T40–T42|Chưa xoay token thật|
|categories|Giao diện sửa, ngăn bấm lặp, hiển thị lỗi lưu, kiểm quyền theo bot|Chưa kiểm CRUD đầy đủ trên thiết bị thật|
|dashboard|Mốc ngày, doanh thu, lọc ví, báo cáo giao dịch|T19–T21 còn thiếu bộ sổ đối chiếu|
|health|Đầu dò sẵn sàng trả 503 khi DB lỗi, duy trì đầu dò cũ|Cần cấu hình bên cân bằng tải|
|operations|Đếm người nhận theo chiến dịch và audit broadcast, thử 550 người|Chưa thử hàng triệu job|
|orders|Khóa giữ và nhả, hết hạn, mã lặp, form, giá và điều kiện xuất. K02, T35–T36|Chưa diễn tập ngắt máy ở từng bước|
|partners|Ví dùng chung hoặc riêng, nạp có mã, thu hồi khóa và GET /api/v2/orders/by-key/:idempotencyKey giới hạn theo đối tác|Client cũ có thể bỏ mã nạp. Tra cứu có dữ liệu nhạy cảm, cấm cache và log body|
|payments|Biên lai trùng, phân bổ một phần, ghi chú QR, thời gian, hoàn, webhook, lịch sử và CSV. T31, T33, T34, T45|Không thử chuyển tiền thật. Chưa chứng minh khớp sao kê từng nhà cung cấp|
|products|Chuyển chế độ kho, dữ liệu mã hóa, bộ đếm, nhiều người mua và nhập lớn|Cần thử tải trộn nhập, mua và sửa đồng thời thời gian dài|
|suppliers|Generic và Partner chỉ đọc lại bằng mã, Clonzen không mua lại khi 404, Nastele giữ chờ, RoboticVN cần mã nguồn đã lưu. T32, T37–T38|Adapter cũ thiếu lookup có thể tăng REVIEW. Chưa thử hợp đồng live|
|telegram|Khởi tạo bot, menu cũ, callback, opt-in, hàng đợi, gửi hàng và bảo hành. T41–T42, T46|Có thể lặp tin tóm tắt. Ghi dấu trước khi gửi rồi crash có thể phải xử lý tay dù chưa gửi|
|tickets|Đổi bảo hành đúng hàng, chống cấp tiếp qua yêu cầu cũ, phản hồi lỗi giữ nháp|Chưa diễn tập nhân viên xử lý hàng loạt|
|users|Chặn nhận tiếp thị, kiểm nhập JSON theo lô, chỉ ghi một lần số dư đầu kỳ|Lịch sử cũ thiếu số dư sau giao dịch không được suy diễn|
|apps/web|React, Vite, tải theo trang, cache theo phiên, trang đích, shop mất mạng, 28 route kiểm lỗi|Mock API. Chưa đo chuyển đổi hoặc kiểm đầy đủ trợ năng|
|packages/shared|Kiểu cấu hình, định dạng tiền, phần dùng chung khi build API và web|Chưa có bộ kiểm tương thích độc lập qua nhiều phiên bản|
|Prisma và PostgreSQL|Trigger kho, CHECK referral, khóa, index, truy vấn 13 dấu hiệu và restore|Chưa đánh giá phân bố dữ liệu thật và chi phí ghi lâu dài|
|Scripts và vận hành|Tách test khỏi launcher mặc định, kiểm URL và máy chủ, audit phụ thuộc, kế hoạch quay lui|Chưa deploy, chưa thử tự khởi động sau mất điện hoặc failover|

Các service thanh toán, đơn hàng và Telegram vẫn gộp nhiều trách nhiệm. Ưu tiên tách hàm quyết định trạng thái thuần có bộ test hợp đồng trước khi thay đổi ranh giới transaction. Không có kết luận tuyệt đối về vòng phụ thuộc, rò bộ nhớ hoặc mã chết trên toàn dự án.

## Thang điểm có thể kiểm lại

Mỗi hàng là bốn tiêu chí hẹp, mỗi tiêu chí đạt 25 điểm. Chuỗi bốn số theo đúng thứ tự tiêu chí, 1 là có bằng chứng đạt, 0 là tiêu chí chưa đạt ở bản tương ứng. Không dùng điểm này như xác suất an toàn. Khi thiếu dữ liệu đo đại diện cho cả hạng mục, không chấm điểm. Bằng chứng lấy từ [kiểm thử](TEST_REPORT.md), [hiệu năng](PERFORMANCE_REPORT.md) và mã lỗi trong sổ.

|Hạng mục|Bốn tiêu chí theo thứ tự|Trước → sau|Bằng chứng|
|---|---|---|---|
|Kiến trúc|Phân module, outbox bền vững, tra cứu mua nguồn không phát lại, điều phối đa máy đã nghiệm thu|50 → 75 (1100 → 1110)|Cấu trúc API, job_outbox, A04, chưa có thử đa máy|
|Chất lượng code|Build kiểu, tách adapter nguồn, giới hạn thử lại đúng lỗi mã đơn, tách hết luồng Telegram khỏi builder lớn|50 → 75 (1100 → 1110)|Build, supplier-api, C02, telegram.builder|
|Bảo mật|Guard phạm vi bot, đồng ý form chặt, giới hạn đăng nhập đồng thời, hết cảnh báo cao|25 → 75 (1000 → 1110)|bot-access, B08, B11, O4|
|Chính xác nghiệp vụ|Tranh hàng cuối, chống hai nguồn trùng, chặn sai SKU, không dùng sai chế độ kho|50 → 100 (1100 → 1111)|K02, T32, A03, B05. Chỉ áp dụng bốn bất biến|
|Thanh toán và đối soát|Chống trùng một phần, chặn tái dùng biên lai hoàn, xử lý tiền trễ không hồi sinh đơn, chốt D1/D2|25 → 75 (1000 → 1110)|T31, A01, B01, O3|
|Toàn vẹn dữ liệu|Trigger bộ đếm, CHECK sau chuẩn bị schema, chặn xóa sổ ví, giữ duy nhất hàng riêng khi đổi chế độ|50 → 100 (1100 → 1111)|K03, prepare-referrals, A05, A02. Không xác nhận dữ liệu lịch sử|
|Hiệu năng|K03 dưới 2 giây, trung vị nhập 1.000 khách dưới 1 giây, shop dưới 200 kB gzip JS, đạt tải dài hạn đã duyệt|25 → 75 (1000 → 1110)|Mốc nhập khách và JS là ngân sách đề xuất của đợt rà soát, xem số đo|
|UI/UX|Đổi bot, giữ nháp khi lỗi ticket, chặn thao tác QR cũ, đồng bộ thiết lập đa thiết bị|25 → 75 (1000 → 1110)|admin-switch, C07, B09, O6|
|Khả năng mở rộng|Thông lượng bền vững, p95 nhiều bot, mất leader, hạn mức phân tán|Chưa thể đánh giá cả hai|K02 chỉ đo cạnh tranh trong một cụm|
|Khả năng vận hành|Guard DB test, readiness phân biệt lỗi, truy vấn phát hiện sai lệch, đạt RTO thật|25 → 75 (1000 → 1110)|verify-test-database, C10, script SQL, chưa có RTO duyệt|
|Chất lượng kiểm thử|Unit, E2E với DB, browser mô phỏng lỗi và đổi phiên, diễn tập ngắt tiến trình thật|50 → 75 (1100 → 1110)|Nhật ký chạy, admin-reliability, T28|

## Quyết định phát hành

Chủ shop cần duyệt nguồn số liệu chuẩn và quy tắc hoàn. Kế toán cần ký đối chiếu kỳ. Người trực cần có quy trình phân loại FAILED và REVIEW trước khi gửi lại. Nhóm kỹ thuật cần khép sự cố bí mật, chốt phiên bản phụ thuộc và diễn tập phục hồi. Xem [10 đề xuất và tiêu chí nghiệm thu](UPGRADE_ROADMAP.md), [đánh giá bảo mật](SECURITY_REVIEW.md) và [danh mục tệp](AUDIT_PROGRESS.md).
