# Sổ lỗi và bằng chứng

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

Đơn vị đếm là một nguyên nhân hoặc một nhóm có cùng bất biến và cách khắc phục. Không đếm số lần xuất hiện, số assertion hay từng advisory npm. Hai sự cố lịch sử được giữ riêng trong P0 mở. Hai lỗi nghiệp vụ P0 cũ ở T31 và T32 đã được sửa trước mốc đầu kỳ, chỉ kiểm lại, không tính là sửa mới.

|Mức|Đã sửa|Có ca chạy trực tiếp|Rà diff và build, chưa có ca riêng đủ phạm vi|Còn mở|Tổng|
|---|---:|---:|---:|---:|---:|
|P0|5|5|0|2|7|
|P1|13|12|1|3|16|
|P2|10|7|3|2|12|
|P3|2|1|1|0|2|
|Tổng|30|25|5|7|37|

Đường dẫn API tính từ apps/api/src/modules, web từ apps/web/src. Tên tệp spec E2E được rút gọn, xem [ma trận](../04-nghiem-thu.md). Ký hiệu R là kiểm tĩnh và build. Ca trực tiếp kiểm nhánh tiêu biểu, không chứng minh mọi tổ hợp hoặc nhà cung cấp thật.

## P0 đã sửa

|Mã|Nguyên nhân và hậu quả|Tệp và cách sửa|Kiểm tra|
|---|---|---|---|
|A01|Biên lai BANK đã đưa vào quy trình hoàn vẫn có thể nạp ví, kể cả qua bản trùng cũ|payments/payments.service.ts, bank-reconciliation.ts khóa biên lai, kiểm cả lịch sử hoàn chưa bị từ chối|T33, từ chối hoàn mới cho nạp một lần|
|A02|Đổi INFINITE sang ACCOUNT_POOL có thể đưa cùng hàng vào hai kho riêng|products/products.service.ts và suppliers/supplier-credentials.ts khóa cùng nhóm dấu nhận diện, kiểm trùng trước đổi|T36, hai yêu cầu đồng thời|
|A03|Nguồn báo thành công nhưng nội dung sai vẫn có thể giao nhầm|suppliers/supplier-api.ts kiểm trạng thái lồng, mã hàng, số lượng và metadata liên quan theo adapter|T38, Generic và Nastele|
|A04|Mất phản hồi mua nguồn dẫn đến phát lại lệnh chưa rõ đã trừ tiền chưa|suppliers/supplier-fulfillment.ts, supplier-api.ts, partners/partner.controller.ts và partner.service.ts chỉ tra cứu theo mã được hỗ trợ, thiếu bằng chứng đưa vào REVIEW|T37, kiểm một POST, tra cứu đọc và thử lại từ admin|
|A05|Xóa bot có thể cascade mất ví đối tác hoặc sổ có số dư hiện tại bằng 0|bots/bots.service.ts khóa và chặn khi còn giá trị hoặc lịch sử. users/users.service.ts bảo vệ liên kết|T40, bot-access|

## P1 đã sửa

|Mã|Nguyên nhân và hậu quả|Tệp và cách sửa|Kiểm tra|
|---|---|---|---|
|B01|Xử lý tiền trễ bị kẹt 409|payments/payments.service.ts cho giải quyết LATE_EXPIRED, giữ trạng thái hủy|T34|
|B02|Xung đột một dòng che lỗi lưu dòng khác, bên gửi có thể dừng retry|payments/payments.service.ts ưu tiên lỗi lưu tạm thời|T45|
|B03|Thời điểm ngân hàng trong tương lai có thể được nhận|payments/bank-reconciliation.ts và payments.service.ts loại dòng vượt dung sai 60 giây|T45|
|B04|Dùng lại mã checkout với nội dung khác có thể trả nhầm đơn|orders/orders.service.ts và payments/shop.service.ts kiểm sản phẩm, lượng, giá và phương thức theo luồng|T35, trực tiếp đổi sản phẩm|
|B05|Hóa đơn chưa giữ hàng có thể nhận hàng chung sau khi đổi chế độ|orders/orders.service.ts, tickets/tickets.service.ts, telegram/community.ts khóa và kiểm chế độ hiện hành khi cấp hàng|T36, nhánh hóa đơn cũ. Chưa ép mọi thứ tự bảo hành|
|B06|Lệnh nạp đối tác cũ thiếu khả năng nhận diện retry|partners/partner.controller.ts, partner.service.ts nhận UUID, kiểm nội dung dưới khóa và kiểm kiểu đầu vào|partner-api với mã yêu cầu. Client bỏ mã xem O5|
|B07|Nhập đồng thời có thể làm sai dấu vết số dư mở đầu|users/users.service.ts ghi lô và audit một lần, partners/partner-report.ts đọc cả phát sinh mở đầu|T40, bot-access|
|B08|Đồng ý gửi nội dung form còn sót khi hủy, đổi đích, tắt rồi bật lại hoặc truyền chuỗi|bots/recipients.controller.ts và web pages/TelegramRecipients.tsx yêu cầu boolean, xóa lựa chọn và kiểm lại ở worker|T41|
|B09|Sau lỗi làm mới, khách còn thao tác trên mã thanh toán cũ|web pages/ShopPage.tsx khóa thao tác lỗi và giữ nháp|T43|
|B10|Khởi tạo bot đồng thời tạo nhiều instance hoặc thiếu secret webhook|telegram/telegram-manager.service.ts chia sẻ khởi tạo, từ chối thiếu cấu hình|community|
|B11|Đăng nhập đồng thời vượt giới hạn nếu chỉ đếm sau xử lý|auth/auth.controller.ts giữ lượt trước khi chờ, giới hạn IP và tài khoản theo IP|T44, giới hạn trong process|
|B12|Có thể gửi lại hàng khi mất xác nhận mạng hoặc mất quyền ghi DONE|telegram/outbox.worker.ts ghi dấu trước khi gửi, kiểm lease và đưa kết quả mơ hồ vào FAILED|T46, không bảo đảm exactly-once|
|B13|Spec có thể nạp môi trường mặc định, làm lẫn cấu hình vận hành|app.module.ts, vitest.e2e.config.ts và src/test bỏ nạp tệp, tạo bí mật thử, giữ xác minh DB|R, toàn bộ E2E chạy ở bản sao sạch, không thử với bí mật thật|

## P2 và P3 đã sửa

|Mã|Nguyên nhân và tác động|Tệp và thay đổi|Kiểm tra|
|---|---|---|---|
|C01|Ghi chú QR lẫn nội dung nạp ví|payments/payment-settings.ts, shop.service.ts chặn ghi chú mới và bỏ phần cũ khi dựng QR|T34, deposit-amount|
|C02|Va chạm mã đơn gây lỗi mua|orders/orders.service.ts chỉ thử lại khi đúng ràng buộc mã|T35|
|C03|Response sửa sản phẩm trả cả dữ liệu mã hóa|products/products.service.ts loại trường dư|inventory|
|C04|Thống kê chiến dịch chỉ tính 500 job và gộp bỏ qua với thành công|operations/operations.service.ts và web pages/BroadcastPage.tsx đếm toàn chiến dịch, tách bỏ qua|T42|
|C05|Khách bị chặn sau xếp hàng vẫn nhận tiếp thị|telegram/outbox.worker.ts kiểm lại trước gửi|T42|
|C06|Cache lưu danh tính và danh sách khách lâu hơn cần thiết|web lib/queryCache.ts, App.tsx giới hạn cache và xóa khi đổi phiên|T43|
|C07|Lỗi API giống danh sách trống, thao tác lỗi làm mất bản nháp|web components/ui.tsx và các trang tài khoản, danh mục, ticket, khách, broadcast thêm báo lỗi và thử lại|admin-reliability|
|C08|Callback nạp cũ có thể bỏ qua bối cảnh chat|telegram/telegram.builder.ts xét chat riêng và chặn khách ở điểm vào cũ|R, có test bàn phím cũ chung|
|C09|Bộ lọc khách đổi nhưng danh sách trước còn thao tác được|web pages/UsersPage.tsx chặn dữ liệu cũ trong lúc đổi bộ lọc|R, chưa ép phản hồi đảo thứ tự|
|C10|Khó tách trạng thái sống và sẵn sàng, thiếu xử lý dừng đồng bộ|health/health.controller.ts, main.ts thêm readiness và shutdown hooks|R cho dừng tiến trình, T44 trực tiếp xác nhận 503|
|D01|Sau đăng nhập bỏ qua trang đích|web pages/LoginPage.tsx và App.tsx chờ cấu hình, giữ bot|admin-reliability|
|D02|Thông báo và xác nhận callback cũ thiếu hướng dẫn hoặc lặp|telegram/telegram.builder.ts hướng dẫn về menu, giảm xác nhận lặp|R cho câu chữ, community kiểm callback cũ|

## Còn mở

|Mã|Mức|Bằng chứng và phạm vi|Điều kiện đóng|
|---|---|---|---|
|O1|P0|Biên bản 22/12 ghi lần chạy trước chạm cụm mặc định. Chưa biết chênh lệch thực|Chủ dữ liệu và kế toán đối chiếu bản sao được phép, ký xác nhận|
|O2|P0|Biên bản đó ghi lộ thông tin xác thực. Chưa có xác nhận thu hồi|Quản trị hoàn tất điều tra, thu hồi và diễn tập phục hồi theo SECURITY_REVIEW|
|O3|P1|Có bảng reconciliation_runs nhưng chưa hoàn tất chốt kỳ và đối soát độc lập|T19, T21, K05, xác nhận quy tắc hoàn T29|
|O4|P1|Cảnh báo phụ thuộc và chưa xác minh tuyến mã sử dụng|Phân loại và nâng phiên bản có hồi quy, xem SECURITY_REVIEW|
|O5|P1|Client nạp cũ thiếu requestId vẫn có thể lặp sau timeout|Chuyển client, cưỡng chế mã sau thời gian tương thích|
|O6|P2|Một số lựa chọn thông báo SettingsPage chỉ ở trình duyệt, ngôn ngữ, tiền tệ và múi giờ chưa đồng bộ|Duyệt phạm vi theo tài khoản hoặc bot rồi kiểm đa thiết bị|
|O7|P2|Chưa có đủ lịch sử phiên bản và khôi phục mẫu tin theo T27|Thử lưu phiên bản, xem diff, khôi phục và audit|

Các khoảng trống tải dài hạn, điều phối nhiều máy và sandbox ngoài là rủi ro chưa đo. Không đếm chúng như lỗi đã tái hiện.
