# Quyết định phát hành · 27/12/2026

## NO-GO cho tiền thật

Đã kiểm chứng các bản sửa trên dữ liệu giả và trình duyệt kết nối API đóng gói. Chưa có bằng chứng loại trừ tác động dữ liệu cũ hoặc chứng minh đã kiểm soát thông tin truy cập bị lộ. Không dùng kết quả test xanh để chấp nhận rủi ro này.

| Mức | Tổng | Đã sửa và kiểm thử | Còn mở |
|---|---:|---:|---|
| P0 | 5 | 3 | 2 · O01, O02 |
| P1 | 9 | 8 | 1 · F04 |
| P2 | 3 | 2 | 1 · A02 |
| **Tổng** | **17** | **13** | **4** |

Trong bảy phát hiện F01–F07 của tài liệu ngày 26/12, sáu đã sửa trong phạm vi thử. F04 đã chặn mẫu mâu thuẫn nhưng còn thiếu xác nhận liên kết token và tài khoản nhận thực tế. Sổ lỗi mở rộng tính cả hai sự cố vận hành, lỗi kho, giao, sổ ví, hoàn và phạm vi quan sát. Hai mươi mã cảnh báo là các kiểm tra vận hành, không cộng thêm vào số lỗi.

**Kết quả cuối** gồm 172 kiểm thử đơn vị, 218 E2E và 32 trình duyệt. Tổng 422 đạt, 0 lỗi, 0 bỏ qua. Smoke API quyền giới hạn, kiểm tra cài mới, nâng cấp và khôi phục độc lập đều đạt. Không dùng tiền thật, không gửi Telegram, không thay credential, không triển khai.

## Hồ sơ cần bổ sung

- **O01**. Biên bản xác định phạm vi thay đổi cụm cũ và đối chiếu từng giao dịch, lệnh giao, kho, ví, hàng đợi trong khoảng nghi vấn.
- **O02**. Bằng chứng hạn chế truy cập bản ghi, thu hồi thông tin lộ, chuyển đổi và thử khôi phục đã xác nhận.
- **F04**. Bằng chứng từ nhà cung cấp và sao kê cho từng kênh được phép ghi có.
- **A02**. Theo dõi độc lập tình trạng giao nhận webhook và quy trình xử lý gián đoạn. Không có giao dịch trong 24 giờ chưa đủ kết luận mất kết nối.
- Hoàn tất kiểm tra đầu kỳ, chứng từ chi ra, trường hợp phát hiện sau chốt và thử rollback trên bản sao phù hợp trước khi xét lại quyết định.

[Danh mục lỗi](CRITICAL_ISSUES.md) · [Kết quả chi tiết](TEST_RESULTS.md) · [Tệp thay đổi](CHANGED_FILES.md) · [Migration](DATABASE_MIGRATION.md) · [Rollback](ROLLBACK_PLAN.md) · [Điều kiện phát hành](DEPLOYMENT_CHECKLIST.md)
