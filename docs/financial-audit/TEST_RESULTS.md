# Biên bản kiểm thử · 27/12/2026

**422 đạt, 0 thất bại, 0 bỏ qua** trong các lượt cuối của ba bộ kiểm thử. Không cộng lại các lượt thử trước đó, số dòng SQL, từng assertion hoặc các bước smoke.

| Bộ | Phạm vi | Đạt | Hỏng | Thời gian |
|---|---|---:|---:|---:|
| npm test | 28 tệp Vitest đơn vị | 172 | 0 | 6,25 giây |
| Vitest E2E | 19 tệp, PostgreSQL bd_test_signoff | 218 | 0 | 88,59 giây |
| test:browser | Node test, chạy tuần tự trên trình duyệt | 32 | 0 | 61,20 giây |
| Tổng | | 422 | 0 | |

## Môi trường và cách chạy

- Windows, Node 22.24.0, Vitest 4.1.12, Prisma 6.19.3, PostgreSQL 17.11. Cài bản sao mã nguồn riêng theo package-lock để tránh thay node_modules đang dùng. Không đưa .env vào bản sao. Kiểm tra cấu hình bằng prisma validate, build shared, API và Web đều đạt.
- Cụm PostgreSQL tạm tạo mới trong thư mục Temp, đuôi thư mục `bd-audit-b4539f585d/cluster`. Chỉ lắng nghe 127.0.0.1 cổng 59476. Đối chiếu host, database, port và data_directory trước thao tác. Mỗi lượt E2E tạo database mới từ schema nền sạch. Không truy cập cụm cũ, môi trường thật hoặc cổng bị cấm.
- Dùng dữ liệu giả và chặn kết nối ngoài loopback trong kiểm thử. Mô phỏng Telegram, Binance, ngân hàng và nhà cung cấp. Truy cập kho gói npm khi chuẩn bị bản dựng tách biệt với chạy test.
- Lệnh chạy tương đương trong bản sao đã cấu hình an toàn gồm `npm test`, `vitest run --config vitest.e2e.config.ts --testTimeout=30000 --hookTimeout=30000` trong apps/api và `node --test --test-concurrency=1 apps/web/test/*.cjs`. Sử dụng thời hạn 30 giây cho ca tích hợp và hook để chạy cạnh tranh trên Windows. Không tắt assertion, không lọc bỏ ca.
- Các lần chạy trung gian phát hiện khác biệt thư mục VietQR khi dùng dependency cũ, thời điểm duyệt bị lệch, thiếu thuộc tính TypeScript và dữ liệu mẫu PAID thiếu biên lai. Đã sửa code hoặc bổ sung phân bổ thật trong fixture, giữ nguyên kiểm tra định mức, số lần mua và kết quả giao. Bổ sung test từ chối xác nhận giao tay nếu thiếu chứng từ.

## Ma trận 23 tình huống

Tên rút gọn trong bảng chỉ các tệp `apps/api/src/test/<tên>-e2e.spec.ts`. Các ca giao diện và phục hồi dùng [smoke-runtime.cjs](../../scripts/smoke-runtime.cjs).

| # | Tình huống | Bằng chứng và kết quả |
|---:|---|---|
| 1 | Cộng tay 50.000đ trước webhook | financial-payments F01. Một bút toán 50.000đ, có báo cáo bổ sung từ ba nguồn |
| 2 | Webhook trước cộng tay | financial-payments F01. Từ chối nạp lại, số dư giữ nguyên |
| 3 | 100 webhook trùng | financial-payments F01. Một liên kết và một bút toán. Ca riêng chạy polling ACB cùng webhook |
| 4 | Hai admin cùng biên lai | financial-payments và p0-concurrency. Không dùng quá tiền thu, không tái dùng mã yêu cầu cho biên lai khác |
| 5 | 20 đơn cùng tranh 100.000đ | financial-ledger F02 và inventory. Một đơn trả đủ, số dư 0 |
| 6 | Replay sau khi chi hết | financial-ledger F02. Không tạo thêm bút toán hay cấp lại tiền |
| 7 | Nạp và hoàn cùng lúc | financial-payments F01. Chỉ một nghiệp vụ giữ được khoản tiền, kiểm tra cả thông báo đến sau |
| 8 | Hai khách khai một TxID | financial-payments F03. Chờ xác minh, một người không tự hoàn tất được, chỉ ví được duyệt nhận tiền |
| 9 | Một TxID cho đơn và ví | sepay, ca Binance wallet deposits. Cả hai báo mơ hồ, sau ghi có không có phân bổ cho đơn |
| 10 | Thiếu, thừa, nhiều lần | ledger-daily T19, p0-concurrency, refund. Đúng từng phần và hai khoản bằng nhau có mã độc lập |
| 11 | Đơn hết hạn có tiền về | p0-concurrency. Kiểm tra tiền muộn và giải phóng giữ kho |
| 12 | Chuyển vào đơn đã hủy | sepay và p0-concurrency. Giữ chứng từ và khả năng tra cứu sau 17 ngày |
| 13 | Thu đủ nhưng hết hàng | p0-concurrency và reconciliation-close F05. Chỉ miễn sai lệch khi có bằng chứng chưa cấp và hoàn đủ |
| 14 | Chi trước nửa đêm, duyệt sau | financial-ledger F06. Hai ca có hoặc không gắn đơn. Chi 5.000đ lúc 23 giờ 59, kỳ sau 0đ |
| 15 | Thu thuộc ngày đã chốt | reconciliation-close F07. Hai người duyệt một lần, giữ kỳ gốc, tách số điều chỉnh |
| 16 | Dừng tiến trình khi thanh toán | inventory và checkout-crash-child.cjs. Tiến trình con dừng trong transaction, không để lại trừ tiền hoặc kho dở dang. Thử lại một lần thành công |
| 17 | Dừng worker khi gửi | inventory và delivery-crash-child.cjs. Mất lease, timeout và dừng tiến trình. Không tự gửi lại thông tin chưa rõ kết quả |
| 18 | Nhà cung cấp có thể đã trừ tiền | suppliers, supplier-duplicates. Tra cứu lần cũ, không mua lần nữa, kiểm tra lô trùng ở bốn định dạng |
| 19 | Hai khách mua hàng cuối | inventory. Một người thắng, kiểm tra thêm 100 khách và 30 lượt mua 5 tài khoản |
| 20 | Không đủ quyền hoặc sai bot | bot-access, staff-security, financial-ledger, financial-payments và smoke. Kiểm tra từ chối, phiên cũ, vai trò và bot |
| 21 | So sổ với số dư | financial-ledger. Phát hiện lệch 1đ, từ chối sửa/xóa sổ và số dư âm, kiểm tra đầu kỳ, hoàn ví và số bán sau hoàn |
| 22 | Phục hồi | Smoke. pg_dump định dạng custom và pg_restore trong một transaction sang bd_test_restore2 trống. So kỳ chốt, refunds, refund_settlements và wallet_ledger |
| 23 | Web Admin và API thật | Smoke. Bản dựng Web gọi API đóng gói trên loopback, quyền runtime giới hạn. Đăng nhập, cảnh báo, phiếu hoàn hai người, 1440/820/390 px, đăng xuất và restart |

## Kiểm tra bổ sung ngoài tổng số test

- Smoke trên bd_test_smoke2 đạt, bao gồm hai lần chốt cạnh tranh, sai lệch trả 409, xử lý cảnh báo và kiểm tra phiên sau restart. Gói API xác nhận 190 gói khóa phiên bản, npm audit báo 0 tại lúc đóng gói. Điều này không chứng minh không có lỗi bảo mật.
- Bản restore đọc được 6/6 trường mã hóa và kiểm tra một digest. Thử khóa giả sai phát hiện 6 lỗi, pepper giả sai phát hiện 1 lỗi như dự kiến. Truy vấn payment-warning-check.sql bằng role hạn chế cho 11/11 bộ đếm bằng 0 trên bản sao giả lập.
- bd_test_fresh cài DDL từ rỗng, chạy lại hai tệp bổ sung và ACL, xác nhận hai CHECK số dư đã validate, bốn trigger bất biến hoạt động và bốn index hoàn hợp lệ. Script đầu kỳ xác nhận một ví 50.000đ.
- Luồng USDT kiểm sai số lẻ, tự duyệt, dùng lại mã nhận, đồng thời duyệt cùng phiếu. Cảnh báo kiểm phiên bản đua, lưu lịch sử, mặc định không gửi, chống lặp sau khởi tạo lại và không lộ số dư hay ID khách trong tin nhắn.

## Giới hạn

Không có giao dịch hoặc thông báo thật. Chưa thử mất điện toàn máy, khôi phục theo WAL thật, tải dữ liệu production, xác minh danh tính người chuyển, người thụ hưởng hoặc luồng heartbeat nhà cung cấp. Kết quả không thể dùng để đóng O01, O02, F04 hay A02.

## Trích kết quả chạy cuối

Các dòng dưới đây lấy từ đầu ra của từng bộ kiểm thử, chỉ giữ số đếm và mốc kiểm tra không chứa dữ liệu khách.

```text
[unit3]
Test Files  28 passed (28)
Tests  172 passed (172)
Duration  6.25s (transform 6.69s, setup 0ms, import 38.66s, tests 1.55s, environment 9ms)
[e-signoff]
Test Files  19 passed (19)
Tests  218 passed (218)
Duration  88.59s (transform 1.76s, setup 0ms, import 17.76s, tests 65.49s, environment 3ms)
[browser2]
# tests 32
# pass 32
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 61201.593
[pkg2]
API runtime verified. Locked packages: 190 npm audit findings: 0
[smoke2]
Browser routes 1440
Browser routes 820
Browser routes 390
Browser refund OWNER
Browser refund ACCOUNTANT
Backup and isolated restore
{"schemaReady":true,"checked":6,"failed":0,"digests":1,"hashOnlyTokens":0}
{"schemaReady":true,"checked":6,"failed":6,"digests":1,"hashOnlyTokens":0}
{"schemaReady":true,"checked":6,"failed":1,"digests":1,"hashOnlyTokens":0}
Runtime smoke passed
```
