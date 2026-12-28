# Chốt kỳ theo ngày Việt Nam

GET và POST /api/admin/payments/reconciliation dùng bot_id và date dạng YYYY-MM-DD. Chỉ chốt ngày đã kết thúc, liên tiếp sau ngày đã khóa. GET trả blockers khi không đủ điều kiện. POST cần requestId UUID v4, version, bankInVnd, bankOutVnd và statementRef. Lệch số liệu hoặc phiên bản cũ trả 409 và không ghi kỳ. Tải lại khi có tranh chấp. Chỉ phát lại chính xác một lần chốt đã biết để đọc lại kết quả.

## Số liệu đối chiếu

Mỗi dòng thu kiểm độc lập nguồn, kênh, bot, chiều, tổng thu, từng phân bổ, khoản nạp ví và phiếu hoàn. Phần dư thực bằng giá trị biên lai trừ phân bổ và nạp ví. Tiền đã gán cho đơn thiếu tiền có thể vẫn nằm trong tiền treo kế toán. Nó không phải phần dư để lập phiếu không gắn đơn.

| Ca | Thu | Chi hoàn | Doanh thu ròng | Biến động treo | Nạp ví |
|---|---:|---:|---:|---:|---:|
| T19 D1 | 240.000 | 0 | 120.000 | 120.000 | 0 |
| T19 D2 | 0 | 80.000 | −25.000 | −55.000 | 0 |
| API đóng gói D1 | 35.000 | 0 | 0 | 35.000 | 0 |
| API đóng gói D2 | 0 | 10.000 | 25.000 | −35.000 | 0 |
| Nạp BANK xác nhận qua ThueApiBank cùng tài khoản | 7.500 | 0 | 0 | 0 | 7.500 |

Từng dòng thỏa **thu − chi hoàn = doanh thu ròng + biến động treo + nạp ví**. T19 có ba phiếu và hai mã chi. D2 liên kết hai điều chỉnh về kỳ gốc. Ca 10.000đ gán hết cho đơn 25.000đ hết hạn rồi hoàn không gắn đơn bị chặn dù tổng thu trừ chi bằng 0. Trên HTTP, GET nêu sai phần chưa phân bổ, POST trả 409 và số bản chốt vẫn bằng 0.

## Bảo toàn

- Khóa tư vấn theo bot, transaction Serializable, hai khóa duy nhất, khóa ngoại RESTRICT và hai trigger bảo vệ kỳ. Chặn UPDATE, DELETE, TRUNCATE, xóa bot, sao kê sai 1đ, kho lệch 1 dòng, biên lai đến muộn thuộc kỳ đã khóa, thay đổi chứng từ hoặc phân bổ đã lưu dấu. Kiểm đọc D1 sau khi chốt D2.
- Phân biệt biên lai cũ được ghép muộn hợp lệ với biên lai mới chưa từng ghi sổ nhưng mang ngày đã chốt. Trường hợp thứ hai cần kế toán xử lý ngoại lệ, không sửa ảnh chốt cũ.
- Tồn kho là ảnh tại thời điểm chốt. Không có nguồn để tái dựng chính xác tồn lúc nửa đêm. Kỳ cũ thiếu dấu chi tiết không được ghi đè. Kiểm tra hiện tại không chứng minh được mọi thay đổi trước khi nâng cấp. Binance nằm ngoài sổ VND này. Đối chiếu tổng không thay thế đối chiếu từng tài khoản và từng mã chi.
