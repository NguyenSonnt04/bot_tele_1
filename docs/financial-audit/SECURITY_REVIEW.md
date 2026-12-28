# Kiểm soát quyền và bằng chứng

Ngày 27/12/2026. Phạm vi gồm mã hiện tại, bộ kiểm thử và bản chạy nội bộ với dữ liệu giả. Chưa kiểm tra danh sách nhân sự, quyền DB, cấu hình hạ tầng hay bí mật tại môi trường đích.

## Quyền ứng dụng

| Chủ thể | Quyền và giới hạn đã rà |
|---|---|
| OWNER | Thao tác kế toán, điều chỉnh đối tác, cấu hình thông tin truy cập Binance và quyết định biên lai nghi sai nguồn hoặc cộng tay. Không tự duyệt phiếu của mình |
| ACCOUNTANT | Theo bot được cấp, có thể đối soát, điều chỉnh số dư khách, ghi nhận thu, quản lý cấu hình thanh toán thông thường, duyệt độc lập và xem cảnh báo. Không được thay khóa Binance hoặc xử lý giữ riêng cho OWNER |
| SUPPORT | Nghiệp vụ hỗ trợ và thông tin khách theo quyền. Từ chối sửa số dư và thao tác kế toán |
| INVENTORY | Nghiệp vụ kho theo bot, không nằm trong nhóm accountingRoles |
| SUPER ADMIN | Tài khoản hoạt động có quyền xuyên bot theo hasBotAccess. Vẫn kiểm bot của dữ liệu và điều kiện khác người lập. Phải giám sát tài khoản đặc quyền này |
| Đối tác | Xác thực theo đối tác và trạng thái khóa. Mua và đọc lại kiểm chủ đơn, hàng, ví và chứng từ. Không trả bí mật của lô khác hoặc đã cách ly |

`common/guards/bot-access.ts` kiểm tra tài khoản còn hoạt động và quyền hiện tại. Định danh người thao tác lấy từ phiên. Bot của đối tượng được kiểm tra lại ở phía server. Trường hợp ghép nhiều thao tác lên một người dùng có thể yêu cầu OWNER. Không dựa vào ẩn nút UI để bảo vệ API.

Bằng chứng gồm bot-access-e2e, staff-security-e2e, partner-api-e2e, financial-ledger, financial-payments và smoke-runtime. Đã thử đăng xuất, khởi động lại API và từ chối phiên bị thu hồi. Nhà cung cấp giả trả kết quả trùng, thiếu, vượt giá và không xác định. Không gửi bí mật thực hoặc phát thông báo thật.

## PostgreSQL và nhật ký

- Tách role cài DDL khỏi role chạy. Không superuser, không tạo role/DB, không bypass RLS, không replication, không sở hữu bảng hay tạo đối tượng trong public. Kiểm tra cả quyền thừa kế.
- Runtime chỉ đọc số dư đầu kỳ đã duyệt. Cho phép đọc và thêm vào sổ, chứng từ chi, sự kiện USDT, log và kỳ chốt, chặn sửa hoặc xóa. Bảng refunds chỉ cho sửa các cột ra quyết định. Các bảng nghiệp vụ khác vẫn cần quyền ghi, không suy ra toàn bộ DB là bất biến.
- `database-readiness.ts` kiểm tra trigger, cột mới và ACL theo chế độ chạy. Phân quyền và trigger không ngăn được quản trị viên DB độc quyền thay đổi schema. Tách quản trị, sao lưu và kiểm tra log ngoài ứng dụng.
- Chỉ lưu mã hồ sơ ngắn trong trường xử lý. Không nhập token, mật khẩu, nội dung tài khoản, giấy tờ cá nhân vào lý do hay mã đối chiếu. Dữ liệu ngân hàng gốc và bản sao lưu cần giới hạn truy cập riêng.

## Hai P0 vận hành còn mở

1. **O01**. Xác định chủ sở hữu, khoảng thời gian phiên cũ và mốc trước/sau. Bảo toàn bản gốc. DBA khôi phục bản sao ở môi trường cách ly, đối chiếu WAL, log, số dư, đơn hết hạn, kho giữ và xuất, phân bổ, hoàn, outbox, tác vụ đã gửi và các bot ngoài fixture. Ghi từng chênh lệch, phương án xử lý và chữ ký của chủ dữ liệu cùng kế toán. Thiếu backup phải ghi rõ phạm vi không thể xác minh.
2. **O02**. Hạn chế quyền đọc bản ghi cũ, kiểm kê bản sao và truy cập, xác định thông tin cần thu hồi. Chuẩn bị backup và kịch bản đổi thông tin kết nối, khóa mã hóa và pepper dưới kiểm soát hai người. Thử giải mã, mã hóa lại, tính lại hash và kiểm tra trùng trên bản sao. Token chỉ có hash có thể phải cấp lại. Thử restore bằng bộ mới, kiểm tra bộ sai bị từ chối, ký biên bản rồi mới chuyển đổi và thu hồi theo kế hoạch được duyệt.

Không tự đổi cấu hình hay khôi phục đè dữ liệu. Kiểm tra khôi phục giả lập thành công không đóng hai sự cố trên.
