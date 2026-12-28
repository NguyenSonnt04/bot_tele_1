# Sổ lỗi của vòng nghiệm thu cuối

Đếm theo nhóm nguyên nhân và cách khắc phục của vòng này, gồm cả hai sự cố lịch sử được chuyển tiếp. Không cộng chồng số lỗi từ các vòng trước, số ca test thất bại hay từng gói npm. Mức độ dưới đây là phân loại kỹ thuật phục vụ quyết định phát hành.

| Mức | Tổng | Đã xử lý trong mã | Còn mở |
|---|---:|---:|---:|
| P0 | 6 | 4 | 2 |
| P1 | 8 | 8 | 0 |
| P2 | 6 | 6 | 0 |
| **Tổng** | **20** | **18** | **2** |

| Mã | Phát hiện và cách xử lý | Kiểm chứng |
|---|---|---|
| P0-01 | Có thể chốt khoản hoàn sai nguồn khi tiền đã gán cho đơn thiếu. Tách phần dư, tiền gán và chi hoàn, giữ dấu kiểm chứng từng phần | T19, T21, HTTP đóng gói |
| P0-02 | API phiếu hoàn chưa đăng ký và thiếu kiểm tra xuyên suốt. Nối module, quyền hai người, khóa biên lai, phiên bản chứng từ, audit và retry | refund-e2e, UI thật |
| P0-03 | Tiền đến thêm cho đơn đã trả bị kẹt DUPLICATE. Giữ khoản có căn cứ độc lập ở UNMATCHED, đưa bản cũ chưa kết luận ra đối soát | refund-e2e, T19 |
| P0-04 | Xóa người duyệt có thể làm mất liên kết chứng từ. Khóa bản ghi và từ chối xóa khi có lịch sử | staff-security-e2e |
| P0-05 | O1 ngày 22/12, chưa xác định ảnh hưởng của lượt thử cũ trên cụm mặc định | **Mở**, cần chủ dữ liệu xác nhận |
| P0-06 | O2 ngày 22/12, chưa có bằng chứng xử lý đầy đủ thông tin truy cập đã lộ | **Mở**, cần quản trị xác nhận |
| P1-01 | Nháp có thể theo nhầm khách, gửi lại tạo hai tin. Tách bot, ticket và yêu cầu, bảo vệ phản hồi muộn, ghi audit chống lặp | ticket-e2e, admin-switch, admin-reliability |
| P1-02 | Nạp hợp lệ qua kênh xác nhận khác bị chặn. So bot, BIN và số tài khoản nhận thay vì chỉ ID kênh | qa-regression |
| P1-03 | Mã giao dịch nghi trùng có thể lọt sang bot khác. Lọc theo bot, ẩn mã ứng viên cũ trên hai nguồn audit, bỏ định danh ngân hàng khỏi log | qa-regression, bot-access |
| P1-04 | Ép chuỗi false thành true ở cờ quyền hoặc kích hoạt. Kiểm kiểu JSON gốc | staff-security, template-e2e |
| P1-05 | Xóa bot chưa có đơn có thể xóa kho và job chưa giải quyết. Chặn xóa khi còn dữ liệu này | bot-access |
| P1-06 | Cây công cụ có 9 cảnh báo. Nâng và cố định công cụ, kiểm peer, sửa đường dẫn SVG sau nâng Nest CLI | npm ls, npm audit, VietQR, packaging |
| P1-07 | Runtime có thể sửa audit và tiền trên phiếu bằng quyền DB rộng. Giới hạn grants, kiểm login và quyền khi production khởi động | SQL, readiness và smoke |
| P1-08 | Định dạng mã hóa v1 chưa ép đủ chiều dài nhãn xác thực và biểu diễn chuẩn. Kiểm định dạng trước giải mã | crypto.service.spec, phục hồi |
| P2-01 | Mock review=true sai và selector nhập lý do không duy nhất. Tách contract và xác định đúng textbox | admin-reliability |
| P2-02 | Đăng nhập nhận kiểu dữ liệu bị ép hoặc vượt giới hạn bcrypt. Giữ kiểu gốc, giới hạn 72 byte | staff-security |
| P2-03 | O6 tùy chọn thông báo dùng chung trình duyệt. Tách tài khoản, kiểm phiên, phát hiện lưu lỗi, ghi rõ giới hạn | settings.cjs |
| P2-04 | O7 thiếu so sánh và khôi phục mẫu. Lưu mã hóa 14 trường theo bot, trả 20 bản gần nhất, kiểm biến và phiên bản | template-e2e, template-history, smoke |
| P2-05 | E2E phụ thuộc admin có sẵn và chưa buộc khớp thư mục. Dùng actor thử riêng và xác minh cụm tuyệt đối | verify-test-database, bộ E2E trên DB mới |
| P2-06 | Trình duyệt phụ thuộc font từ xa gây lỗi khi cách ly. Đóng gói Inter cùng web | duyệt 17 địa chỉ ở ba chiều rộng |

Phạm vi đã xử lý O6 là cách ly và mô tả trung thực tùy chọn cục bộ. Chưa triển khai hệ thống cảnh báo đa thiết bị. Danh sách này không xác nhận mọi tính năng kinh doanh hoặc mọi điều kiện vận hành đã được chứng minh.
