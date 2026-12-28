# Việc còn mở

| Chủ trì | Bằng chứng cần có |
|---|---|
| Chủ dữ liệu, DBA và kế toán | Đóng O1 sau đối chiếu phạm vi bị ảnh hưởng ngày 22/12 hoặc chứng minh môi trường hoàn toàn độc lập. Chưa xác định có mất dữ liệu hay không |
| Quản trị bảo mật | Đóng O2 sau xác minh phạm vi lộ, thu hồi thông tin kết nối, xử lý bản ghi cũ và phê duyệt kế hoạch bảo toàn khả năng giải mã, nhận diện trùng |
| Kế toán | Sao kê thật độc lập, quy tắc ngày chi, hai người duyệt, giải quyết phiếu cũ, giao dịch đến muộn và ngoại lệ lịch sử. Ảnh kho lúc chốt không thay kiểm kê nửa đêm |
| Kỹ thuật vận hành | CI trên GitHub thực, kiểm artifact đúng máy đích, proxy, log, backup, phục hồi, RPO/RTO, tải dài hạn và điều phối worker |
| Chủ sản phẩm và tích hợp | Xác nhận kênh được bật, API khách cũ, yêu cầu cảnh báo, ngôn ngữ, tiền tệ, múi giờ và phạm vi mở tính năng. Chỉ thử dịch vụ ngoài trong môi trường được cho phép |

## Giới hạn mã và phạm vi thử

- Không thể suy ra mọi biến thể webhook, phản hồi nhà cung cấp hoặc hành vi Telegram từ dữ liệu tổng hợp. Sau mất phản hồi, kiểm tra trước khi gửi hoặc mua lại. Không có bảo đảm giao đúng một lần xuyên hệ thống bên ngoài.
- Chống lặp ticket yêu cầu client gửi requestId. Lịch sử trước khi áp dụng cơ chế mới không có bằng chứng để tự suy diễn. Không xóa audit dùng cho chống lặp. Chưa sửa các bản ghi lịch sử thật.
- Lịch sử mẫu bắt đầu từ lần sửa tiếp theo, không tạo hồi tố. Mẫu cũ sai biến phải sửa trước khi dùng lại. Dữ liệu cục bộ không xác định chủ sở hữu bị bỏ qua. Tùy chọn thông báo chưa đồng bộ đa thiết bị và không tự gửi cảnh báo.
- Cần kiểm lại các bản chốt cũ không có dấu chi tiết phân bổ. Không có đủ sự kiện để tái dựng tồn lúc 0 giờ. Chưa nghiệm thu mọi thao tác CRUD, mọi ma trận quyền, thiết bị vật lý, tải kéo dài hoặc nhiều replica.
- Không push, triển khai hay mở bán trong vòng này. Mọi kiểm tra vận hành thật nằm ngoài phạm vi đã cho phép.
