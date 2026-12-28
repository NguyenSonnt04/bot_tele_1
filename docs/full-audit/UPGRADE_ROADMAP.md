# 10 nâng cấp theo thứ tự ưu tiên

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

Mốc tính từ khi chủ hệ thống phê duyệt. Chi phí bên dưới là ước lượng tài nguyên tăng thêm, chưa có báo giá, không bao gồm nhân công. Độ phức tạp thấp khoảng 1–2 ngày công, vừa 3–7, cao trên 7. Các ngưỡng thành công là mục tiêu đề xuất. Không tự động chuyển tiền, mua nguồn hay phát lại tin giao hàng trong các thử nghiệm.

## 7 ngày đầu

|Hạng|Vấn đề và bằng chứng|Triển khai và lợi ích|Ưu tiên, độ khó, chi phí|Rủi ro và cách kiểm soát|Nghiệm thu|
|---|---|---|---|---|---|
|1. Khôi phục và quản lý bí mật|Biên bản 22/12 ghi nhận sự cố dữ liệu và bí mật. Mới phục hồi bộ giả|Chủ hệ thống bảo toàn bằng chứng, duyệt bản sao bất biến, phục hồi vào vùng cách ly và đối chiếu số dư, thay thông tin truy cập theo kế hoạch. Giảm nguy cơ mở bán với dữ liệu sai|P0, cao, lưu bản sao ngoài máy và máy phục hồi tạm|Mất khả năng đọc kho nếu đổi khóa sai. Giữ phiên bản khóa, thử giải mã trước khi chuyển|Có biên bản xử lý sự cố, chênh lệch giải thích được 100%, đạt RPO/RTO do chủ duyệt|
|2. Cảnh báo tiền và hàng|SQL có 13 chỉ số, chưa có người trực nhận cảnh báo tự động|Chạy chỉ đọc trên bản sao thử, gửi số đếm đến bảng trực nội bộ, phân trách nhiệm kế toán và kho. Phát hiện sớm đơn đã trả chưa giao|P1, vừa, một lịch chạy và lưu số đếm|Quét nặng hoặc báo trùng. Đặt timeout, kiểm độ trễ replica và gộp theo sự cố|13/13 chỉ số có cả ca dương và âm, phát hiện ca giả trong 5 phút sau khi vượt ngưỡng|
|3. Cổng kiểm thử bản phát hành|Cài schema thuần thiếu CHECK. npm audit còn 10 cảnh báo|CI tạo cụm tạm, chạy trigger, CHECK, guard, build, E2E, browser và audit. Tách nhánh nâng công cụ test và Prisma, khóa phiên bản sau hồi quy. Giảm lỗi do máy cá nhân|P1, vừa, phút CI và dung lượng cache|Nâng major đổi hành vi. Chạy hai bộ song song, giữ artifact cũ|CI từ máy sạch chạy hai lần liên tiếp, không có cảnh báo cao chưa được phân loại và phê duyệt|

## Trong 30 ngày

|Hạng|Vấn đề và bằng chứng|Triển khai và lợi ích|Ưu tiên, độ khó, chi phí|Rủi ro và cách kiểm soát|Nghiệm thu|
|---|---|---|---|---|---|
|4. Chốt sổ theo bot|Có reconciliation_runs nhưng thiếu quy trình ghi kết quả định kỳ. SQL chỉ phát hiện dấu hiệu|Chuẩn hóa mốc UTC và ngày kinh doanh. Chụp tổng đầu kỳ, phát sinh, cuối kỳ, đối chiếu sao kê giả, wallet, phân bổ, hoàn và kho. Kế toán ký duyệt ngoại lệ|P1, cao, lưu snapshot và tác vụ đêm|Chênh do tiền đến trễ. Tạo phiên điều chỉnh có dấu vết, không sửa sổ cũ|Chạy lại cùng kỳ không nhân đôi, 30 kỳ mẫu cân bằng hoặc có hồ sơ ngoại lệ|
|5. Hộp xử lý giao chưa rõ|Nguồn có REVIEW, Telegram có FAILED, chưa có bằng chứng thống nhất cho người trực|Gom mã đơn nội bộ, mã nguồn, lần gửi và quyết định của nhân viên. Thêm xác nhận hai bước trước gửi lại, chỉ trong phạm vi bot. Khách có trạng thái chờ hỗ trợ rõ ràng|P1, cao, lưu audit, không cần dịch vụ mua mới|Lộ tài khoản hoặc mua nhầm. Chỉ hiển thị mã tham chiếu, tách quyền xem và xử lý|Mỗi ca giả có một người nhận xử lý, không có POST mua lại, kiểm được toàn bộ lịch sử|
|6. Bắt buộc mã yêu cầu nạp đối tác|Client cũ có thể bỏ requestId. Retry sau timeout không có khóa chung|Đo tỷ lệ thiếu mã, cập nhật SDK và giao diện, cảnh báo trước khi bắt buộc ở phiên bản mới. Tránh cộng lặp khi mạng lỗi|P1, vừa, lưu chỉ mục lịch sử theo kỳ|Chặn khách cũ. Chạy tương thích đến khi hết client thiếu mã|100% lệnh nạp mới có mã, 100 lần phát lại chỉ một bút toán, đổi số tiền bị từ chối|
|7. Trực vận hành và phân quyền|Readiness đã báo 503 nhưng limiter ở từng tiến trình, chưa có bằng chứng vận hành nhiều máy|Gắn metric thời gian hàng đợi, lỗi DB, số lần giới hạn và hành động nhạy cảm. Tách quyền kế toán, kho, hỗ trợ. Thử từng vai trò trên hai bot|P1, cao, dịch vụ metric và lưu nhật ký đã che dữ liệu|Cảnh báo quá nhiều hoặc khóa nhầm nhân viên. Chạy quan sát trước, giữ đường phục hồi có audit|Diễn tập DB lỗi và worker kẹt có cảnh báo trong 5 phút, quyền chéo bot bị từ chối toàn bộ ma trận|

## Trong 90 ngày

|Hạng|Vấn đề và bằng chứng|Triển khai và lợi ích|Ưu tiên, độ khó, chi phí|Rủi ro và cách kiểm soát|Nghiệm thu|
|---|---|---|---|---|---|
|8. Mở rộng worker an toàn|K02 kiểm tranh kho trong DB, chưa chứng minh polling đa máy và giới hạn chung|Thử hai replica sandbox, lease theo bot có phiên sở hữu, giới hạn dùng chung và backoff. Mô phỏng mất leader, chạy tải 24 giờ trước khi tăng bot|P1, cao, thêm replica và có thể cần bộ nhớ dùng chung|Hai leader cùng gửi. Chặn worker cũ bằng phiên sở hữu, quay về một replica khi lỗi|Không bán trùng hoặc cộng lặp khi chuyển leader, p95 và tài nguyên nằm trong ngân sách đã duyệt|
|9. Lãi thực và tồn nguồn|Đã có giá vốn, nhưng giao dịch REVIEW và hoàn chưa thể coi là lãi chốt|Đối chiếu giá chốt với giá nguồn, phí và hoàn. Thêm cảnh báo tồn theo tốc độ bán, thử gợi ý nguồn ở chế độ chỉ xem. Chủ shop thấy đơn lỗ trước khi tăng doanh số|P2, cao, tác vụ tổng hợp và hạn mức API đọc|Giá cũ làm sai lựa chọn. Gắn thời gian cập nhật, không chuyển nguồn tự động|Khớp 100 đơn mẫu do kế toán duyệt, mọi giá quá hạn đều được gắn nhãn|
|10. Giảm bỏ dở mua hàng|Shop đã giữ nháp khi lỗi, chưa đo khách dừng ở bước nào. Một số tùy chọn chỉ lưu trên máy|Đo ẩn danh các bước chọn hàng, tạo QR, nhận tiền và giao. Đồng bộ tùy chọn được duyệt, thử nhắc hỗ trợ có đồng ý trong nhóm nhỏ|P2, vừa, lưu sự kiện tổng hợp|Theo dõi quá mức hoặc gửi phiền. Không thu nội dung form, cho phép từ chối và giới hạn tần suất|Không gửi khi chưa đồng ý, so sánh tỷ lệ hoàn tất với nhóm đối chứng và tỷ lệ khiếu nại|

## Quyết định cần chủ hệ thống

1. Chọn mốc dữ liệu đáng tin cậy, người phê duyệt khôi phục, RPO/RTO và lịch thay thông tin truy cập. Không tự thay khóa mã hóa hoặc pepper.
2. Xác nhận hoàn tiền là ghi nhận kế toán hay phát sinh chuyển tiền, quy định hoàn một phần, tỷ giá, ngày chốt và người duyệt. Hiện không tự chuyển khoản.
3. Chọn thời điểm ngừng client nạp không có mã yêu cầu, quy định xác nhận khi nguồn hoặc Telegram chưa rõ kết quả.
4. Duyệt ngân sách trực, thời hạn lưu dấu vết, chỉ tiêu tải, quyền nhân viên và phạm vi đồng bộ thiết lập cá nhân.
