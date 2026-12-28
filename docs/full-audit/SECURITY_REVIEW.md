# Rà soát bảo mật BotDesk

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

**NO-GO cho tiền thật.** Hai việc cần bằng chứng đóng sự cố trước khi mở lại dịch vụ là xác định ảnh hưởng dữ liệu của lần chạy cũ và xử lý thông tin xác thực đã xuất hiện trong đầu ra. Kết quả với dữ liệu giả chỉ áp dụng cho bản mã đang kiểm tra.

## Việc cần xử lý trước tiên

Theo [biên bản ngày 22/12](../nghiem-thu-hai-p0-2026-12-22.md), một phiên trước đã chạy E2E trên cụm mặc định ở cổng 5433 khi chưa xác minh mục đích của cụm. Đã gỡ một số đối tượng SQL nhưng thao tác đó không hoàn tác được thay đổi dữ liệu. Biên bản cũng ghi nhận lộ thông tin kết nối, khóa mã hóa và pepper trong đầu ra. Đây là bằng chứng từ biên bản cũ. Đợt này không mở cụm đó, không đọc tệp cấu hình bí mật và chưa thể xác nhận thiệt hại, việc thu hồi hay mức độ tiếp cận thực tế.

1. Chủ hệ thống hạn chế quyền xem bản ghi phiên và bản xuất liên quan. Ghi nhận người đã truy cập, thời điểm, phạm vi môi trường dùng chung thông tin xác thực. Bảo toàn chứng cứ ở nơi hạn chế quyền. Không đưa bí mật vào ticket.
2. DBA và kế toán dựng riêng bản sao được phép từ trước sự cố, đối chiếu nhật ký thay đổi, sao kê độc lập và các lần chạy worker tới sau sự cố. So từng đơn, giữ kho, xuất kho, phân bổ, hoàn, ví và lần gửi. Lưu danh sách sai lệch cùng người duyệt. Không ghi đè cụm gốc.
3. Quản trị thay thông tin kết nối theo từng dịch vụ, kiểm tra kết nối mới, thu hồi tài khoản hoặc thông tin cũ và xác nhận trạng thái thu hồi. Đánh giá các môi trường dùng chung. Chỉ thay khóa mã hóa và pepper theo kế hoạch có phiên bản, bản sao lưu khóa tách biệt, mã hóa lại, tính lại dấu nhận diện trùng, đối chiếu số dòng và diễn tập quay lui. Thay trực tiếp có thể mất khả năng giải mã hoặc bỏ lọt hàng trùng.
4. Chỉ đóng sự cố khi có biên bản đối chiếu độc lập, bằng chứng thu hồi, diễn tập khôi phục và xác nhận của chủ dữ liệu. Các bước trên chưa thực hiện với dữ liệu thật.

## Kiểm soát đã đối chiếu

Đường dẫn API dưới đây tính từ `apps/api/src/`. Cột cuối phân biệt kiểm thử tự động và giới hạn khi chỉ đọc mã. Các số liệu được tổng hợp trong [báo cáo kiểm thử](TEST_REPORT.md).

| Bề mặt | Hành vi và thay đổi | Căn cứ và giới hạn |
|---|---|---|
| Đăng nhập, JWT | `common/guards/jwt-auth.guard.ts` so phiên, admin, hạn và thu hồi trong DB. `modules/auth/auth.service.ts` có logout từng phiên và mọi phiên. Controller đếm cả yêu cầu đang xử lý trước bcrypt, trả lại suất khi thành công. Cửa sổ 60 giây, 10 theo cặp IP và tên, 100 theo IP, tối đa 20.000 mục. | Unit admin-security và auth.controller. Bộ đếm theo tiến trình, có thể mất sau restart hoặc loại mục cũ. Xác định IP qua proxy chưa được kiểm chứng trên hạ tầng thực. |
| Chủ bot, nhân viên | `common/guards/bot-access.ts` kiểm tra tài khoản đang hoạt động, bot và vai trò, có ngoại lệ super admin. Chặn xóa bot có số dư hoặc lịch sử ví đối tác ngay cả khi số dư đã về 0. Bảo toàn liên kết lúc xóa khách. | E2E bot-access, community, partner-api. Cần ma trận từng route × vai trò × bot trên bản phát hành, đặc biệt khi quyền đổi trong lúc xử lý. Chưa chứng minh hết mọi tổ hợp. |
| Partner API | `modules/partners/partner.controller.ts` xác thực trước khi trả dữ liệu. Tra cứu theo khóa đơn trong phạm vi đối tác, phản hồi private/no-store. Giữ nguyên kiểu JSON trước khi kiểm tra số tiền và boolean. | E2E partner-api. OpenAPI và Swagger của cả hai đường dẫn /api/v2 và /api/partner hiện công khai. Chủ sản phẩm cần chốt phạm vi công bố. Không đưa khóa vào URL. Che cả mã tra cứu trong access log. |
| Thanh toán | `modules/payments/payments.controller.ts` từ chối webhook BANK và nội dung khác JSON, chuyển raw body và trường xác thực đến service theo nhà cung cấp. Khóa giao dịch khi xét hoàn, loại thời điểm tương lai quá ngưỡng, chặn dùng lại khoản đã dành cho hoàn. | E2E sepay, p0-concurrency. Chưa xác minh đồng hồ, proxy giữ nguyên body, khóa của từng kênh hoặc webhook từ dịch vụ thật. POST nạp đối tác cũ thiếu requestId vẫn có nguy cơ lặp. |
| Kho và nguồn | `common/crypto/crypto.service.ts` dùng AES-256-GCM, dấu nhận diện HMAC-SHA256 dùng pepper. Loại trường mã hóa khỏi phản hồi tạo và cập nhật sản phẩm. Chặn đổi kiểu kho nếu lộ hàng riêng bị trùng. Không đặt mua lại khi chưa biết kết quả. | Unit crypto, E2E inventory và supplier-duplicates. Khôi phục và giải mã 50/50 dòng giả với khóa thử. Chưa chứng minh khôi phục bằng khóa vận hành hay an toàn của mọi bản xuất kho. |
| Telegram | Kiểm tra secret webhook, không chấp nhận thiếu secret. Quyền gửi câu trả lời biểu mẫu bị xóa khi tắt lựa chọn hoặc đổi đích, xác minh lại lúc gửi. Broadcast ghi thông tin thao tác, tránh lưu toàn văn vào audit. | Kiểm tra mã manager, recipients và worker, E2E community và Playwright. Đích nhóm có thể thay đổi thành viên. Giữ mặc định tắt nội dung biểu mẫu và rà lại quyền riêng của từng topic. |
| Trình duyệt | `main.ts` tắt x-powered-by, thêm nosniff, no-referrer, DENY và no-store. CORS có credentials và một origin cấu hình, mặc định dev là localhost. `apps/web/src/lib/queryCache.ts` giới hạn dữ liệu lưu theo phiên. | Playwright dùng HTTP giả. JWT admin vẫn trong localStorage, dữ liệu phiên shop trong sessionStorage. Mã độc chạy cùng origin vẫn có thể đọc dữ liệu. Header của API không bảo vệ HTML do máy chủ web khác phục vụ. |
| Upload, import và CSV | Banner tối đa một tệp 5 MiB, nhận diện chữ ký đầu tệp JPG/PNG/GIF/WEBP, tên theo hash. Nhập khách kiểm tra số nguyên an toàn. `common/csv.util.ts` thêm dấu nháy với một số ký tự công thức đầu ô, thoát nháy và dấu phân cách. | Đọc categories.controller, category-banner, csv.util và E2E nhập khách. Chữ ký tệp chưa bảo đảm giải mã ảnh an toàn. Chưa xác minh giới hạn pixel, từng đường xuất CSV hoặc mọi cách phần mềm bảng tính xử lý khoảng trắng. |
| Vận hành và cô lập | `/api/health/ready` trả 503 khi DB lỗi. Endpoint cũ có thể trả 200 degraded. E2E bỏ nạp cấu hình thật, dùng khóa thử và kiểm tra đích PostgreSQL. | Vòng đầu chỉ kiểm SELECT 1. Vòng phát hành đã thêm kiểm tra chế độ ghi, trigger, CHECK và cột thông báo. Cần chặn truy cập thừa tại proxy và giám sát worker riêng. Không dùng HTTP 200 để suy ra đã đối soát hoặc giao xong. |

## Phụ thuộc và rủi ro phát hành

Tại thời điểm chạy trên lockfile, `npm audit --json --ignore-scripts` ghi nhận 10 mục, gồm 2 critical, 4 high và 4 moderate. Hai mục critical liên quan tinypool và vitest trong nhánh phát triển. Với `--omit=dev` còn 4 high trong cây prisma, @prisma/config, effect và deepmerge-ts. Đây là số mục npm trả về, chưa xác định số lỗi độc lập hoặc đường thực thi trong bản đóng gói. Có 24 tên gói được báo cũ qua npm outdated theo workspace.

Thử sửa riêng lockfile trên bản sao với `npm audit fix --package-lock-only --ignore-scripts` vẫn còn 10 mục. Không ép nâng major hay thay lockfile dự án. Cần chủ trì từng nhóm nâng cấp, tách công cụ build khỏi runtime, chạy lại audit trên artifact triển khai, thử build, Prisma generate, hồi quy và restore trên nhánh riêng. Trước phát hành cần đóng hoặc phê duyệt rủi ro còn lại bằng văn bản với phạm vi, kiểm soát thay thế, người chịu trách nhiệm và hạn xử lý.

## Điều kiện hạ tầng cần kiểm chứng

- Giới hạn nguồn truy cập admin, tài liệu và health theo nhu cầu. Xác nhận HTTPS, origin cụ thể, chuỗi proxy tin cậy, giới hạn tốc độ dùng chung và giới hạn dung lượng request. Kiểm tra CSP ở chế độ báo cáo trước khi áp dụng cho web và Swagger.
- Lọc header xác thực, URL có định danh, body webhook, thông tin kho, nội dung support và biểu mẫu khỏi log ứng dụng, proxy và hệ thống theo dõi lỗi. Dùng mã tương quan nội bộ. Rà quyền xem, thời hạn giữ, audit thao tác xuất và tải xuống. Chưa có bằng chứng che dữ liệu xuyên suốt toàn bộ chuỗi này.
- Không dùng chung quyền DDL cho dịch vụ thường trực. Tách quyền DB của ứng dụng, người chạy migration, sao lưu và đối soát. Kiểm tra bản sao không có đường gửi Telegram hay truy cập nhà cung cấp trước khi mở cho đội kiểm thử.
- Chưa thực hiện kiểm thử tấn công, quét hệ thống đang chạy, giao dịch thật hay tác động lên dữ liệu vận hành. Xem [điều kiện phát hành và quay lui](DEPLOYMENT_CHECKLIST.md).
