# Hiệu năng trên dữ liệu giả

Các số dưới đây đo trên máy Windows, Node 22.12, PostgreSQL 17.11 qua loopback. Cùng máy và dữ liệu có cấu trúc tương đương, không kiểm soát được tải nền hay cache hệ điều hành. Không dùng các mẫu này để cam kết SLA.

## Nhập thành viên

Đo thời gian gọi users.importJson bằng quản trị viên giả trên bot thử. 10% số dòng có 200 đồng đầu kỳ. Kiểm số dòng và tổng số dư bằng 20 × N sau mỗi mẫu. Đơn vị ms.

|Số dòng|Trước|Sau|
|---:|---:|---:|
|100|213|21|
|1.000|1.698 / 7.439 / 4.076|180 / 213 / 89|
|5.000|9.589|421|

Trung vị tại 1.000 dòng giảm từ 4.076 xuống 180 ms, tương đương 95,6%. Trước đây mỗi dòng cần nhiều lượt tới DB. users.service.ts gom dữ liệu theo khách, ghi lô 500 trong một transaction, giữ số dư khởi tạo đầu tiên, cập nhật trường hồ sơ có giá trị và ghi dấu vết cho số dư mới. E2E nhập đồng thời kiểm tra không cộng hai lần. Lô lớn vẫn có thể giữ khóa lâu. Cần theo dõi thời gian transaction, deadlock và bộ nhớ khi nhiều bot nhập song song.

## Đối chiếu giao dịch

Bảng TEMP 200.000 dòng, 23 kênh, 400 mức tiền, 180 ngày. Lọc kênh, chiều, số tiền, nhà cung cấp và khoảng thời gian hoặc dữ liệu cũ trong JSON, trả về 3 dòng. Thời gian thực thi trong kế hoạch PostgreSQL, ms.

|Trạng thái|Kế hoạch|Ba lượt|
|---|---|---|
|Chưa có index|Seq Scan|13,460 / 13,091 / 13,585|
|Có payment_channel_amount_time_idx|Bitmap Heap Scan|0,124 / 0,050 / 0,034|

Index B-tree trên channel_id, direction, amount_vnd, occurred_at chiếm 5.808 kB trên mẫu. Đã chạy SQL hai lần và thử gỡ rồi tạo lại trên bản phục hồi. Chưa đo chi phí ghi hoặc mọi nhánh alias JSON của ngân hàng. Trước khi áp dụng rộng cần đo kế hoạch với phân bố giao dịch tương ứng, theo dõi WAL và thời gian ghi. Script reconciliation-check.sql quét nhiều bảng, chỉ nên chạy có giới hạn thời gian ngoài cao điểm.

## JavaScript khi mở trang

Chromium với cache lạnh, tính một lần cho mỗi tệp JS khác nhau được tải, gzip tính trên nội dung tệp. Không tính CSS, hình, phản hồi API hay độ trễ mạng.

|Trang|Trước, byte thô / gzip|Sau, byte thô / gzip|Số tệp sau|
|---|---:|---:|---:|
|/shop/1 và /login, mỗi trang|1.299.128 / 367.922|590.851 / 184.173|2|
|/admin/products?bot_id=1|Chưa đo riêng|716.498 / 226.271|10|
|/admin/orders?bot_id=1|Chưa đo riêng|713.392 / 220.871|10|

Tách mã trang quản trị bằng lazy import giúp giảm 49,94% JS gzip ở shop và login. Đổi lại có thêm request khi mở trang quản trị. Giữ các chunk cũ trong lúc triển khai và kiểm tra tải lại khi mất chunk. Chưa đo LCP hoặc tỷ lệ mua thành công.

## Kho, broadcast và giới hạn kết luận

- K02 có 5 lượt giữ thành công trong 30 người tranh 5 dòng và 1 trong 100 người tranh dòng cuối. Chưa đo thông lượng ổn định.
- K03 nhập 10.100 dòng gồm 500 trùng và 100 trắng, nhận 9.500. Lần đầu 857 ms, các lượt tích hợp 703, 963 và 693 ms. Các mẫu đều đạt mục tiêu dưới 2 giây trong tài liệu. Ngưỡng tự động 8 giây rộng hơn. Chưa có bằng chứng tăng tốc K03.
- Broadcast gom theo 15 chiến dịch gần nhất trong SQL, không cắt ở 500 người. Đã thử 550 người. Chưa đo chi phí nhóm khi lịch sử đạt hàng triệu job.
- Build tăng 31,61 lên 43,92 giây ở vòng tích hợp thứ ba, vòng cuối mất 34,26 giây. Một cặp mẫu chưa đủ quy nguyên nhân. Chưa có p95/p99, soak 24 giờ, RSS dài hạn, dữ liệu sao chép nhiều vùng hay thử nghẽn Telegram.
