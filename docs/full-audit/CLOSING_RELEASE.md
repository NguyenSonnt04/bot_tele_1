# Chốt đối soát nội địa theo ngày

## Phạm vi

Mỗi bản chốt theo một bot và một ngày Việt Nam đã kết thúc. Chủ bot, kế toán của bot và quản trị hệ thống có thể xem và chốt. Tổng thu gộp các kênh BANK, SEPAY, PAY2S và THUEAPIBANK của bot. Tách doanh thu đơn, tiền nạp ví, thu treo và chi hoàn. Không tính Binance. Cần đối chiếu từng tài khoản nhận tiền và từng mã chi với sao kê ngoài hệ thống, vì chỉ tổng thu và tổng chi hoàn được nhập trên màn hình. Hai giao dịch sai ngược dấu có thể bù trừ khi chỉ so tổng.

Không chuyển khoản, tạo lệnh mua hàng, cộng ví, sửa trạng thái đơn hoặc gửi Telegram từ tính năng này. Bản chốt riêng không làm thay đổi cách Dashboard hiện tại nhóm đơn theo trạng thái mới nhất.

## Cách dùng

1. Mở Thanh toán, chọn **Đối soát ngày**. Lần đầu chọn ngày nhận biên lai nội địa đầu tiên hoặc ngày sớm hơn. Sau đó chốt theo thứ tự liên tiếp. Không tự tạo số dư mang sang cho giao dịch thiếu lịch sử.
2. Kiểm sổ kho, thanh toán, khoản nạp, chứng từ hoàn và giao dịch chưa rõ nguồn. Nhập tổng thu và tổng chi hoàn từ sao kê độc lập, kèm mã tài liệu tham chiếu. Không nhập thông tin đăng nhập, số tài khoản khách hay nội dung sao kê vào mã tài liệu.
3. Nếu số chênh dù 1 đồng, lệch số hàng, chứng từ chưa đủ, ngày chưa kết thúc hoặc dữ liệu đổi sau lúc xem, dừng và kiểm tra. Sau lỗi mạng, truy vấn lại đúng ngày để xác định bản chốt đã tồn tại chưa. Không tự gửi lại khoản tiền.
4. Kỳ cũ đã chốt luôn đọc số liệu đã lưu. Khi phân bổ một biên lai cũ cho đơn hoặc ghi nhận chứng từ hoàn hoàn tất, đối chiếu các khoản điều chỉnh vào ngày tiếp theo. Mỗi điều chỉnh có ngày gốc và mã biên lai. Chỉ chốt khi có đủ bằng chứng.

## API và dấu vết

- GET và POST cùng đường dẫn `/api/admin/payments/reconciliation?bot_id=...&date=YYYY-MM-DD`. Ngày theo UTC+7. GET chưa chốt trả số liệu hiện thời, phiên bản, danh sách lý do chặn và các điều chỉnh. GET đã chốt đọc ảnh bất biến. Số tiền là chuỗi số nguyên VND.
- POST gửi version đã xem cùng requestId UUID v4, bankInVnd, bankOutVnd và statementRef. Dùng đúng mã và dữ liệu đã gửi để thử lại. Mỗi bot có một bản chốt trên mỗi ngày và một lần dùng mỗi mã. Tranh chấp, mã đã dùng với dữ liệu khác và phiên bản cũ trả 409. Nếu hai người đang chốt, người sau cần đọc lại trạng thái.
- API ghi một lần trong giao dịch Serializable, lấy khóa theo bot, lưu số liệu từng sản phẩm tại lúc phê duyệt cùng các dòng biên lai thay đổi, mã đơn, mã hoàn và dấu kiểm chứng các khoản chi. Bảng audit chỉ nhận tổng tiền và phiên bản. Dữ liệu nhạy cảm như thông tin kho, tài khoản ngân hàng và JSON webhook không nằm trong ảnh chốt.
- Dấu thời gian biên lai là occurredAt. Hạch toán phần đã gán theo createdAt của phân bổ và paidAt của đơn, phần ví theo createdAt của bản ghi nạp. Chứng từ BANK phải COMPLETED, có mã chi và hai người yêu cầu, duyệt khác nhau. Mốc hạch toán chi dùng updatedAt của phiếu, nên phải xác nhận nó phản ánh ngày đã chi thực tế và không bị sửa sau hoàn tất. Việc đánh dấu đơn REFUNDED riêng lẻ không chứng minh đã chuyển tiền.
- Nhiều phần của cùng chứng từ chi được phép tách khi cùng biên lai gốc và ngày chi, mỗi đơn hoặc phần dư chỉ một lần. Tiền chi không được lớn hơn phần đủ điều kiện. Phiếu không có mã gốc hợp lệ phải xử lý thủ công.

## Cài đặt và quay lui

Dùng tài khoản migration được phê duyệt trên đích đã xác minh. Cài [add-reconciliation-close.sql](../../apps/api/prisma/add-reconciliation-close.sql) trong một transaction với psql -X -1 -v ON_ERROR_STOP=1 hoặc qua apply-triggers.ts trong quy trình dựng DB sạch. Model ReconciliationClosure nằm trong Prisma schema. Bảng reconciliation_runs cũ giữ nguyên, không tự chuyển số liệu nháp thành bản chốt.

Kiểm tra bảng reconciliation_closures, hai khóa duy nhất trên bot và ngày, bot và mã yêu cầu, hai khóa ngoại RESTRICT cùng trigger trg_reconciliation_immutable và trg_reconciliation_no_truncate. Cấp quyền SELECT và INSERT cho ứng dụng trên bảng này cùng quyền dùng sequence. Không cấp quyền sở hữu hay DDL cho ứng dụng. Trigger từ chối UPDATE, DELETE và TRUNCATE. DBA có quyền tắt trigger vẫn có thể thay đổi dữ liệu, cần sao lưu độc lập và kiểm soát quyền riêng.

Nếu phải quay lui, ngăn ghi yêu cầu mới và quay lại API, web đã kiểm tra tương thích. Giữ nguyên bảng, trigger, ràng buộc và mọi bản chốt. Không dùng db push từ schema cũ để xóa bảng. Diễn tập khôi phục trước khi cho kế toán chốt tiếp.

## Giới hạn trước mở bán

- Ảnh kho phản ánh thời điểm chốt và kiểm tra bộ đếm, số xuất gốc theo đơn kho riêng. Chưa tái dựng tồn đúng lúc 0 giờ cho ngày lịch sử, chưa có số kiểm kê vật lý độc lập hoặc đầy đủ lịch sử mọi lần nhập và xóa.
- Cần [tạo và duyệt chứng từ hoàn](REFUND_RELEASE.md) riêng. Không có nguồn độc lập tự động xác minh khoản chi. Nếu chỉ có trạng thái REFUNDED mà thiếu bằng chứng hoặc phát hiện biên lai mới thuộc ngày đã khóa, hệ thống chặn chốt và cần đối chiếu riêng. Không tự sửa bản chốt cũ để bỏ chặn.
- Các thay đổi có thể diễn ra sau ảnh đọc nhất quán. Chốt tiếp theo phải rà tất cả ngoại lệ, gồm cả giao dịch đến trễ và dấu vết chứng từ đã sửa. Trên bot có nhiều lịch sử cần đo thời gian đọc và dung lượng trước triển khai. Truy vấn chạy theo lô 500 biên lai, có bộ nhớ theo số dòng lịch sử và giới hạn 30 giây cho transaction.
- Xem [test T21](../../apps/api/src/test/reconciliation-close-e2e.spec.ts) để kiểm quyền, sai ngày, chênh lệch, trùng mã, hai kết nối tranh khóa, hoàn có chứng từ, ghép muộn và chặn sửa bản chốt. Test dùng transaction rollback, không vô hiệu hóa ràng buộc bất biến để dọn dữ liệu.
