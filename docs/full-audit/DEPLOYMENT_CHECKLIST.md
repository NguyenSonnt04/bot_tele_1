# Điều kiện phát hành BotDesk và phương án quay lui

> **Bổ sung 25/12/2026** — Xem [quyết định phát hành](RELEASE_DECISION.md). Bản mới bắt buộc requestId hoặc Idempotency-Key UUID v4 khi nạp ví đối tác. Đặt NODE_ENV=production và kiểm tra /api/health/ready trước khi chuyển lưu lượng. Không bỏ kiểm tra này để chạy trên DB thiếu trigger hoặc CHECK.

**NO-GO cho vận hành tiền thật.** Checklist dùng cho đợt phát hành có phê duyệt sau này. Phiên audit chỉ diễn tập trên cụm giả. Các ô dưới đây là công việc cần ký xác nhận cho môi trường đích. Không dùng tài liệu này làm lệnh tự triển khai.

## 1. Chốt phạm vi và quyền quyết định

- [ ] Chủ dữ liệu và kế toán đóng hai vấn đề tồn đọng trong [báo cáo bảo mật](SECURITY_REVIEW.md), gồm ảnh hưởng lần E2E cũ và xử lý bí mật đã lộ. Xác nhận bằng chứng độc lập và người duyệt.
- [ ] Kế toán duyệt quy tắc nhận tiền trễ, hoàn và đối chiếu sao kê. Ghi nhận hoàn trên hệ thống không chứng minh ngân hàng đã chuyển tiền hoặc ví đã được cộng. Yêu cầu chứng từ độc lập và phân tách người thao tác với người duyệt.
- [ ] Chốt cách xử lý nguồn chưa rõ kết quả, Telegram gửi chưa chắc chắn, khách đã trả tiền chưa nhận hàng, thời hạn liên hệ khách và người trực. Chốt RPO, RTO, ngưỡng tạm dừng và quyền kích hoạt rollback.
- [ ] Kỹ thuật xử lý hoặc phê duyệt có thời hạn các cảnh báo dependency, kiểm tra quyền, proxy, TLS, CORS, log đã lọc, lưu khóa, cảnh báo và tình trạng đồng bộ đồng hồ. Chưa có bằng chứng chạy nhiều instance an toàn. Dùng một bộ worker và một chủ polling cho mỗi bot tới khi kiểm chứng được cơ chế phân quyền xử lý giữa các instance.

## 2. Chuẩn bị bản phát hành và môi trường thử

- [ ] Đóng gói theo mã phiên bản và lockfile đã duyệt, gồm API, web, shared, Prisma Client đúng schema, tài sản tĩnh và SQL. Đảm bảo tệp mới chưa theo dõi đã được đưa vào gói, đặc biệt `apps/api/prisma/add-shop-event-notices.sql`, `apps/api/prisma/add-payment-search-index.sql`, `scripts/reconciliation-check.sql` và các module mới. Lưu bản trước và checksum riêng.
- [ ] Dựng staging không có đường ra Telegram, ngân hàng hoặc nhà cung cấp thật. Dùng thông tin giả. E2E chỉ chạy trên cụm thử riêng, loopback, tên có thành phần test, e2e hoặc review, cổng riêng ngoài 5432 và 5433. Khai báo TEST_DATABASE_URL và so đường dẫn cụm chính xác ngoài bước kiểm tra của `apps/api/src/test/verify-test-database.ts`. Không chạy E2E trên bản sao chứa thông tin thật.
- [ ] Trên dữ liệu giả, kiểm tra Prisma validate/generate, typecheck, build, unit, E2E và Playwright theo [TEST_REPORT.md](TEST_REPORT.md). Thử cả nâng cấp từ bản đang dùng và quay lại bản trước. Không dùng launcher phát triển, db:setup, db:push, seed hay reset trên DB hiện hữu.
- [ ] Xác nhận client cũ khi nạp đối tác có gửi requestId hoặc Idempotency-Key kiểu UUID v4 và giữ nguyên qua retry. Khi không hỗ trợ, lệnh bị từ chối 400. Nâng client trước khi đưa vào sử dụng. Xác nhận nguồn có hỗ trợ tra cứu đơn theo khóa hoặc ID. Nếu không có, hướng dẫn xử lý REVIEW trước khi mở bán.

## 3. Trước khi thay đổi dữ liệu

- [ ] Mở cửa sổ bảo trì. Chặn đơn và thao tác ghi mới, bảo đảm sự kiện đến được giữ bền vững hoặc có phương án phát lại đã thử. Không phản hồi thành công cho webhook bị bỏ qua. Chờ giao dịch đang ghi kết thúc, ghi nhận đơn đang xử lý và lease. Dừng API ghi, scheduler, polling và worker. Nếu bất kỳ bước nào không kiểm soát được, hoãn thay đổi.
- [ ] DBA đối chiếu môi trường, database, schema, host, port và data_directory với danh mục đã phê duyệt trong phiên riêng. Dùng kết nối chỉ định rõ, không dựa vào mặc định. Đảm bảo Prisma và psql trỏ cùng đích. Không đưa URL, mật khẩu hoặc kết quả nhận diện vào log chung.
- [ ] Lưu mốc thời gian UTC, vị trí WAL nếu có, số giao dịch theo kênh và trạng thái, tổng phân bổ, hoàn, hai loại ví, tồn theo trạng thái, đơn, lượt mua và outbox. Chạy `scripts/reconciliation-check.sql` bằng tài khoản chỉ đọc. Lưu 13 số đếm cùng mốc. Nếu hết hạn truy vấn hoặc replica trễ, kết quả chưa hợp lệ.
- [ ] Sao lưu PostgreSQL dạng custom bằng pg_dump, lưu riêng quyền, role, cấu hình và ảnh trong `apps/api/uploads/category-banners`. Mã hóa và kiểm tra checksum, giữ một bản ngoài máy. Xác nhận phiên bản khóa và pepper có thể lấy từ kho bí mật riêng. Không gộp khóa cùng bản dump. Đảm bảo có đường khôi phục tới thời điểm cần thiết nếu yêu cầu RPO ngắn hơn chu kỳ sao lưu.
- [ ] Thử pg_restore với --single-transaction và --exit-on-error vào DB trống biệt lập, không ghi đè bản đang phục vụ. Kiểm tra số dòng, tổng ví, phân bổ, hoàn, tồn, liên kết, hàng đợi, trigger, CHECK, index và kết quả giải mã dạng số đếm. So thời gian với RTO. Không mở worker trên bản khôi phục. Nếu không đạt, dừng phát hành.

Diễn tập đợt audit dùng 50 dòng kho giả, 10 khách tổng 10.000 VND, 1 job lỗi giả. Dump 0,28 giây, restore 0,43 giây. Giải mã khớp 50/50, đủ 5 trigger, 2 CHECK referral và index thanh toán hợp lệ. Thời gian này không đại diện RPO/RTO trên dữ liệu vận hành.

## 4. Thứ tự migration

Chỉ thực hiện trên đích đã duyệt sau khi qua các điều kiện trên. Các đường dẫn từ gốc repo. Trong ví dụ, DBA cấp trước một cấu hình dịch vụ libpq mang tên `botdesk_approved` cho đúng đích. Đây là tên minh họa. Không dùng kết nối ngầm. Dừng ngay khi có exit code khác 0.

1. So schema thực với bản trước và schema mới. Kiểm kê hai CHECK `referrals_valid_reward`, `bots_valid_reward_quantity`, ba trigger đồng bộ tồn và hai trigger chống trùng nguồn. Xác minh chức năng và trạng thái enabled, không chỉ tên. Prisma schema không mô tả đủ CHECK. Nếu thiếu, tách việc sửa nền thành migration riêng được kiểm chứng trên bản sao. Xem `prepare-referrals.ts`, `triggers.sql` và [quy trình chuẩn hóa nguồn](../nghiem-thu-hai-p0-2026-12-22.md). Không tự chạy chuẩn hóa chế độ ghi hoặc gỡ guard để vượt lỗi.
2. Nếu thiếu cột thông báo, áp dụng SQL tương thích từ thay đổi đã có trước audit. Kiểm tra ba cột `new_orders`, `deposits`, `include_form_answer` của notification_recipients đều boolean NOT NULL DEFAULT FALSE. Giữ nguyên lựa chọn đã có. Kiểm tra đích cũ không tự nhận nội dung nhạy cảm. DDL cần khóa bảng nên đặt giới hạn chờ phù hợp với cửa sổ bảo trì.

```powershell
psql -X -d "service=botdesk_approved" -v ON_ERROR_STOP=1 -1 -f apps/api/prisma/add-shop-event-notices.sql
if ($LASTEXITCODE -ne 0) { throw 'Dừng tại migration cột thông báo' }
```

3. Kiểm tra dung lượng đĩa, WAL, transaction kéo dài và index cùng tên. Tạo index thanh toán **ngoài transaction**, không dùng -1 hay công cụ tự bao transaction. Có thể thực hiện trong cửa sổ riêng trước khi bật bản mới.

```powershell
psql -X -d "service=botdesk_approved" -v ON_ERROR_STOP=1 -f apps/api/prisma/add-payment-search-index.sql
if ($LASTEXITCODE -ne 0) { throw 'Dừng và kiểm tra trạng thái index' }
```

4. Trên schema public đã xác nhận, yêu cầu đúng một dòng, hai cờ đều true, đúng bảng payment_transactions và đúng thứ tự channel_id, direction, amount_vnd, occurred_at.

```sql
SELECT i.indisvalid, i.indisready, pg_get_indexdef(i.indexrelid)
FROM pg_index i
WHERE i.indexrelid = to_regclass('public.payment_channel_amount_time_idx')
  AND i.indrelid = to_regclass('public.payment_transactions');
```

Nếu tạo dở, IF NOT EXISTS có thể bỏ qua index hỏng. Xác minh không còn phiên tạo index và đúng đối tượng do đợt này tạo, xin DBA duyệt gỡ riêng index đó bằng DROP INDEX CONCURRENTLY ngoài transaction rồi tạo lại. Không gỡ index cũ khác định nghĩa khi chưa xác định nguồn gốc. Đã thử gỡ và tạo lại trên bản khôi phục giả. Chưa diễn tập DDL trên quy mô thật.

## 5. Mở lại có kiểm soát

- [ ] Chạy API mới và worker theo cơ chế tách đã xác minh ở staging. Nếu worker tự chạy khi boot, giữ cổng ra bị cô lập tới lúc sẵn sàng xử lý và bảo đảm không có tiến trình cũ cùng nhận việc. Nếu chưa thử được trình tự khởi động an toàn, dừng ở staging.
- [ ] Kiểm tra `GET /api/health/ready` trả 200 và DB ok. Thử 503 khi mất kết nối chỉ ở staging. Đường dẫn cũ `/api/health` có thể trả 200 kèm degraded. Không lấy readiness thay cho kiểm tra queue, khóa, trigger hay webhook.
- [ ] Phát web sau API. Giữ chunk của phiên bản cũ cho tab đang mở. Xác minh đăng nhập, logout, đổi bot, danh sách đơn, lịch sử ví, giới hạn quyền và trang shop trên mobile/desktop. Chỉ chạy mua, callback, hoàn, giao và gửi thử trên dữ liệu giả ở staging.
- [ ] Theo dõi từng nhóm bot đã duyệt trước khi mở rộng. So các sự kiện giữ lại với sao kê và lịch sử phân bổ trước khi phát lại. Không POST mua lại khi chưa rõ kết quả. Đối chiếu các lần gửi chưa xác nhận với người trực.
- [ ] Tại lúc mở, sau 15 phút, 1 giờ và 24 giờ, kiểm tra 5xx, thời gian phản hồi, hàng đợi, số lần thử, lỗi giao, đơn PAID quá 15 phút, nguồn QUEUED quá 5 phút và 13 số đếm. Điều tra mức tăng so với mốc. Số FAILED lịch sử có thể tồn tại. Đối chiếu cuối ngày với sao kê từng kênh và tổng ví. Báo cáo chỉ đọc không thay cho khóa sổ kế toán.

## 6. Dừng và quay lui

1. Dừng nhận ghi nếu phát hiện cộng hoặc giao trùng, sai bot, lệch tiền hay tồn chưa giải thích, mất khả năng giải mã, readiness lỗi kéo dài hoặc queue vượt ngưỡng đã duyệt. Cô lập luồng liên quan, lưu mốc, bảo toàn sự kiện đến và nhật ký đã lọc. Không reset queue hay xóa giao dịch.
2. Nếu lỗi ứng dụng, ngừng tiến trình mới, phục hồi đồng bộ API, web và worker từ artifact trước đã thử tương thích. Giữ cột mới và index hợp lệ nếu không gây lỗi. Tắt tính năng phụ thuộc bản mới. Không bật lại luồng có P0 trên bản cũ. Nếu không cô lập được, duy trì bảo trì tới khi sửa tiến.
3. Nếu chỉ lỗi hiệu năng do index mới, DBA có thể dùng `DROP INDEX CONCURRENTLY public.payment_channel_amount_time_idx` sau khi xác nhận index không có từ trước và đã đánh giá ảnh hưởng. Không xóa cột opt-in vì có thể mất lựa chọn người dùng. Kiểm tra lại kết quả truy vấn và độ trễ.
4. Nếu nghi hỏng dữ liệu, phục hồi sang cụm mới cô lập, áp dụng WAL phù hợp, so mọi khoản phát sinh sau mốc với sao kê, đơn nguồn và bằng chứng giao. Phục hồi DB không đảo ngược giao dịch ngoài hệ thống. Không tự gửi lại, mua lại, ghi có hoặc hoàn. Kế toán và DBA duyệt từng chênh lệch trước khi chuyển đích.
5. Chạy lại checklist kiểm tra sau mở, ghi thời gian thực tế, mất mát nếu có, phiên bản, người duyệt và các sai lệch chưa xử lý. Chỉ mở lại tiền thật khi mọi điều kiện bắt buộc đã đạt.

## 7. Tương thích phiên bản worker giao hàng

Worker mới ghi dấu đang gửi vào lastError trước khi gửi thông tin hàng. Bản cũ không hiểu dấu này. Trước cả nâng cấp lẫn quay lui phải ngừng nhận việc, chờ các lượt gửi đang chạy kết thúc và cách ly mọi job giao hàng chưa rõ kết quả khỏi worker cũ. Không xóa dấu hay reset hàng loạt. Đối chiếu theo bot, khách, đơn và lần gửi. Giao nguồn có thể chuyển REVIEW, đổi bảo hành có thể mở lại ticket khẩn. Mất tiến trình ngay sau khi ghi dấu nhưng trước khi gọi Telegram cũng cần kiểm tra tay. Chỉ gửi lại đúng hàng sau khi xác nhận và lưu người duyệt. Nếu chưa cách ly được, không khởi động worker cũ.
