# Kế hoạch chuyển đổi PostgreSQL

**Chỉ thực hiện trên đích được duyệt sau khi đóng các điều kiện chặn.** Đã kiểm thử cả cài mới, thêm bảng trên schema nền, chạy lại DDL, xác nhận ví mẫu và phục hồi vào database trống. Không chạy migration trên môi trường thật.

## Trước khi thay đổi

1. Trên đúng kết nối sắp dùng, kiểm tra `SELECT current_database(), inet_server_addr(), inet_server_port(), current_setting('data_directory'), current_user`. So từng giá trị với hồ sơ đích và dừng nếu khác. Lặp lại trước mỗi bước ghi hoặc mỗi lần kết nối lại. Không để libpq tự chọn cổng hoặc database mặc định. Không đưa thông tin đăng nhập vào lệnh hay log.
2. Dừng writer cũ, worker, cron và luồng xử lý thanh toán. Giữ khả năng tiếp nhận lại chứng từ từ nguồn. Sao lưu nhất quán bằng pg_dump định dạng custom. Lưu riêng ACL, vai trò, phiên bản ứng dụng, extension, schema, thông tin WAL và bộ khóa trong kho được phân quyền. Kiểm tra checksum và restore thử vào DB trống khác.
3. Đối chiếu số dư âm, liên kết ví, trùng biên lai, phân bổ, lịch sử hoàn, đơn đang gửi và hàng đã cấp. Chạy [SQL cảnh báo](../full-audit/payment-warning-check.sql) trên bản sao. Xác nhận các trigger kho, bảo vệ tài khoản nguồn, ràng buộc referral, bảng reconciliation_closures và chỉ mục hoàn đã tồn tại đúng phiên bản. Không tự động sửa dữ liệu để migration chạy qua.
4. Ghi tổng theo bot của từng bảng tài chính và kho, mốc giao dịch cuối, đầu kỳ dự kiến và thời gian cắt. Kiểm tra dung lượng, khóa chờ và thời lượng tạo index. Nếu tên đối tượng đã tồn tại phải so định nghĩa thực tế. IF NOT EXISTS không nâng cấp một định nghĩa sai.

## Database đang có schema nền

Chạy bằng chủ DDL trong một phiên psql với `-X -1 -v ON_ERROR_STOP=1`, truyền `expected_database` và `runtime_role` đã kiểm tra. Thứ tự tệp từ thư mục gốc như sau.

1. [add-wallet-ledger.sql](../../apps/api/prisma/add-wallet-ledger.sql) tạo wallet_ledger, wallet_openings, refund_settlements, usdt_refund_events, unique index, CHECK và trigger bảo vệ bằng chứng. Không tạo bút toán tự động cho dữ liệu cũ.
2. [add-financial-alerts.sql](../../apps/api/prisma/add-financial-alerts.sql) thêm financial_alerts mặc định false và chỉ mục lịch sử.
3. [restrict-evidence-permissions.sql](../../scripts/restrict-evidence-permissions.sql) thu hẹp quyền runtime. Không chạy dưới chính tài khoản runtime.

Bản nền thiếu đối tượng trước đó phải hoàn tất nâng cấp nền riêng trên bản sao, gồm `apps/api/prisma/add-reconciliation-close.sql` và chỉ mục `add-refund-indexes.sql` khi cần. Chỉ mục CONCURRENTLY phải chạy ngoài giao dịch. Không dùng db push, reset, hoặc tự động sinh lại cả schema trên DB có dữ liệu.

## Cài mới

Trên database trống riêng đã xác minh, sinh SQL bằng Prisma migrate diff từ rỗng tới schema.prisma của phiên bản này. Chạy theo [scripts/ci-test.sh](../../scripts/ci-test.sh) trong một giao dịch gồm new-database-checks.sql, SQL schema vừa sinh, guard-supplier-credentials.sql, triggers.sql, add-reconciliation-close.sql, add-wallet-ledger.sql, add-financial-alerts.sql và new-database-permissions.sql. Chạy add-refund-indexes.sql riêng. Chỉ sử dụng thứ tự DDL này khi đã đáp ứng điều kiện database trống.

## Xác minh sau chuyển đổi

- Dùng client Prisma sinh từ schema mới, build đồng bộ API, Web và worker. Mở API với quyền runtime, chưa bật ghi giao dịch. Kiểm tra readiness, quyền UPDATE theo cột, trigger đang bật và index hợp lệ.
- Hai CHECK chống số dư âm được tạo NOT VALID để không buộc sửa dữ liệu lịch sử khi triển khai. Sau điều tra từng số âm, chạy riêng `ALTER TABLE bot_users VALIDATE CONSTRAINT wallet_no_negative` và `ALTER TABLE partner_accounts VALIDATE CONSTRAINT partner_wallet_no_negative`. Xác minh convalidated. Không trừ hay tăng tiền tự động.
- Thực hiện [xác nhận đầu kỳ](WALLET_LEDGER.md) với verify-wallet-opening.sql khi có đủ hồ sơ. Kiểm tra thời điểm không xâm phạm kỳ đã chốt. Không dùng chung tùy chọn -1 với script tự quản lý transaction.
- So tổng trước và sau, xác minh không tự cấp tiền, thử replay, duyệt hoàn, khóa kỳ và quyền từ chối. Bật từng writer sau quyết định cho phép. Không để hai phiên bản ghi đồng thời. Nếu sai, theo [kế hoạch rollback](ROLLBACK_PLAN.md).
