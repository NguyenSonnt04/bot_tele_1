# Kiểm thử hai lỗi P0 về đối soát và cấp hàng API

Ngày 22/12/2026 theo giờ Việt Nam. Phạm vi dựa trên hai báo cáo nội bộ ngày 21/12/2026 về kiểm định thanh toán, hoàn tiền và rà soát giao hàng. Ba agent phụ trách thanh toán, kho và review độc lập. Agent chính tích hợp, chạy kiểm thử và kiểm tra migration. Chưa triển khai lên môi trường vận hành.

## Kết luận

| Lỗi | Kết quả trong môi trường thử | Điều kiện còn lại |
|---|---|---|
| P0-01 | Đạt các kịch bản hồi quy. Một khoản 7.500đ trên đơn 15.000đ chỉ có một phân bổ 7.500đ và không có lệnh giao. | Kế toán phải kiểm chứng các khoản bị giữ. Chưa chứng minh được mọi biến thể dữ liệu từ ngân hàng thực. |
| P0-02 | Đạt các kịch bản hồi quy. Hai worker nhận cùng tài khoản chỉ tạo một lô được phép gửi, một người nhận và một đơn cần đối soát. | Cần kiểm tra và chuẩn hóa dữ liệu ở môi trường đích, rà từng nhóm trùng và cài trigger trước khi mở lại worker. |

**Chưa chốt nghiệm thu vận hành.** Không kiểm thử bằng tiền thật hay tài khoản khách thật. Không coi các vấn đề P1/P2 trong hai báo cáo là đã được giải quyết.

## Sự cố môi trường cần xử lý trước khi phát hành

Trong một phần của phiên làm việc, sau khi mất cụm thử ban đầu, agent chính đã chạy `scripts/pg-local.mjs ensure`, áp dụng phiên bản đầu của ràng buộc và chạy E2E trên cụm mặc định `.pgdata` cổng 5433 khi chưa xác minh mục đích của cụm. Đây là vi phạm yêu cầu chỉ dùng PostgreSQL thử riêng. Chưa có căn cứ xác định đó là production hay khẳng định dữ liệu cũ nguyên vẹn. E2E có tác vụ quét đơn hết hạn và worker đọc hàng đợi ngoài phạm vi từng bot thử.

Đã kiểm tra đường dẫn cụm, gỡ trigger, hàm và index đã thêm lúc đó, xác minh ba đối tượng này không còn và dừng cụm về trạng thái trước khi chạy. Gỡ DDL không khôi phục thay đổi dữ liệu. Không dùng kết quả trên cổng 5433 để nghiệm thu. Cần đối chiếu bản sao lưu, nhật ký, đơn, giữ kho, phân bổ, ví và hàng đợi trong khoảng chạy thử trước khi sử dụng lại. Không tự khôi phục đè dữ liệu.

Thông tin kết nối cùng giá trị `APP_ENCRYPTION_KEY` và `APP_HASH_PEPPER` từ cấu hình dự án đã xuất hiện trong đầu ra công cụ của phiên. Cần hạn chế quyền truy cập bản ghi phiên, đánh giá phạm vi lộ và thay thông tin kết nối theo quy trình. Việc đổi khóa và pepper phải đi kèm sao lưu, mã hóa lại, tính lại hash và kiểm tra khả năng khôi phục. Không thay trực tiếp hai biến trên dữ liệu đang sử dụng. Báo cáo không chứa giá trị bí mật.

## P0-01 · Đối soát ngân hàng

Trước sửa, khóa theo mã nguồn và so sánh tham chiếu không nhận ra cùng khoản tiền khi SePay bỏ mã hoặc trả dấu gạch ngang. Cả hai dòng đều có thể vào cùng đơn. Khóa đơn chỉ giới hạn tổng tiền theo giá đơn, nên hai lần 7.500đ vẫn đủ kích hoạt giao.

- Dùng khóa giao dịch PostgreSQL theo BIN, số tài khoản đã chuẩn hóa và chiều tiền. BANK, SePay, ThueApiBank, Pay2S, đồng bộ ACB và ghép tay cùng kiểm tra mã nguồn, mã ngân hàng, bí danh và báo cáo liên quan.
- Với cùng tài khoản và số tiền, so mã đơn, mã nạp, nội dung, tham chiếu rút gọn và thời điểm. Sao kê chỉ có ngày được xét theo ngày Việt Nam khi thiếu nội dung. Mã khác định dạng là dấu hiệu cần đối soát. Hai mã ngân hàng hợp lệ và khác biệt trong cùng nguồn có thể là hai đợt thanh toán.
- Dòng nghi vấn mang metadata `PENDING` trong JSON, API hiển thị `REVIEW`. Không phân bổ, nạp ví, giao hàng hoặc cho ghép tay khi đang giữ. Không thay enum của DB. Lưu bằng chứng, phản hồi nguồn liên quan và quyết định qua kỳ dọn sao kê 15 ngày. Quy tắc dọn những dòng thông thường vẫn giữ nguyên.
- Với BANK và ThueApiBank, thiếu hoặc sai mã bắt buộc bị từ chối trước phân bổ. Với SePay và Pay2S, ID nguồn hợp lệ vẫn dùng để nhận diện lần gửi lại ngay cả khi không có tham chiếu ngân hàng đáng tin cậy. Không tạo lại giao dịch khi xử lý webhook lặp.

**Kế toán** vào **Thanh toán nội địa → Đối soát → So sánh**. So tài khoản nhận, giờ GMT+7, số tiền, nội dung và mã với sao kê gốc. Nếu chưa rõ, giữ nguyên. Nếu chỉ có một lần chuyển, chọn bản trùng. Chỉ chọn khoản độc lập khi có chứng từ thứ hai vì hệ thống có thể giao hoặc cộng ví ngay. Nhập lý do và mã chứng từ từ 10 đến 500 ký tự, tránh ghi bí mật. Quyết định được khóa và ghi `BANK_TRANSFER_REVIEW` với người thao tác, số tiền, giao dịch liên quan và trạng thái. Hai yêu cầu cùng lúc chỉ một yêu cầu thành công.

## P0-02 · Tài khoản bán riêng

Trước sửa, kiểm tra trong phản hồi và khóa theo đơn không ngăn được hai đơn cùng nhận một tài khoản. Index cũ theo sản phẩm không ràng buộc duy nhất giữa các sản phẩm. Một số nguồn có ghi chú thay đổi sau dòng đăng nhập.

- Dùng `credentialHash` của dòng đầu đã cắt khoảng trắng, vẫn mã hóa toàn bộ nội dung. Khóa theo nhóm hash theo thứ tự cố định, kiểm tra lô, các đơn khác và kho trên toàn hệ thống khi ít nhất một bên là hàng API. Nhập kho nội bộ, sửa tài khoản và trigger DB kiểm tra cả chiều ngược lại.
- Trigger kiểm tra toàn bộ INSERT và các UPDATE đổi hash hoặc sản phẩm. Lỗi trùng hủy cả lô. Savepoint cho phép lưu trạng thái xử lý sau lỗi duy nhất. Nhập kho theo lô dùng một lệnh INSERT với mảng tham số, sau đó kiểm tra lại dưới khóa trước khi commit.
- Một phần bị trùng cũng giữ toàn bộ lô. Đơn giữ `PAID`, phiếu mua chuyển `REVIEW`, giữ mã nguồn, giá vốn, thời điểm thanh toán và lịch sử. Không xếp lệnh giao hoặc mua lại. Có cảnh báo trong đơn, thông báo tới người nhận đã cấu hình và audit `SUPPLIER_DUPLICATE_REVIEW` khi phát hiện lúc mua.
- Kiểm tra lần nữa trước khi gửi Telegram, gửi lại, đổi bảo hành và khi khách xem hoặc tải tài khoản cũ. Nội dung dùng chung trên Product của `INFINITE` không bị băm hoặc chặn. Hàng đã cấp trước khi đổi loại kho vẫn được bảo vệ.
- Các lỗi timeout tuân theo hợp đồng từng nguồn. Generic dùng lại khóa idempotency, Clonzen tra cứu yêu cầu cũ, Nastele và RoboticVN dừng khi chưa rõ kết quả trừ tiền. RoboticVN có mã đơn thì chỉ đọc lại giao hàng.

**Admin** vào **Đơn hàng → Chi tiết → Nguồn hàng API**. Kiểm tra mã đơn nguồn và số tiền đã trừ, yêu cầu nhà cung cấp đổi cả lô. Nhập đủ tài khoản mới, mỗi dòng một tài khoản, cùng hạn sớm nhất nếu có. Chọn **Kiểm tra và gửi hàng đổi**. Hệ thống cách ly hàng cũ từng cấp, ghi `SUPPLIER_REPLACE_DUPLICATES` và xếp một lệnh gửi, không gọi mua. Nếu đã hoàn tiền thực tế, chọn ghi nhận hoàn trong trạng thái đơn. Thao tác này chỉ ghi sổ, không thực hiện chuyển tiền. Không đánh dấu đã giao khi đang giữ lô trùng.

## Bằng chứng kiểm thử

Các ca đỏ ban đầu chạy trên cụm thử riêng trước khi sửa. Nhật ký tạm của cụm đầu không còn sau khi môi trường thay đổi. Số liệu trước sửa dựa trên kết quả đã quan sát trong phiên. Lượt xác nhận cuối dùng PostgreSQL 17 tại 127.0.0.1 cổng 56261, hai DB riêng `p0_suite` và `p0_migration`. Kiểm tra data_directory trước khi chạy. Dịch vụ bên ngoài được giả lập và có chặn kết nối TCP ra ngoài trong tiến trình Node ở các lượt cuối.

| Kiểm tra | Trước sửa hoặc phát hiện trong review | Kết quả sau sửa |
|---|---|---|
| BANK trước và SePay trước | Cả 2 ca HTTP đều phân bổ hai lần | 2/2 chỉ phân bổ một lần trước xác minh. Quyết định trùng không giao. Quyết định độc lập có chứng từ tạo đúng một job. Hai yêu cầu xác nhận trả 201 và 409, một audit. |
| Đồng thời | 4/7 ca đầu thất bại, gồm ví, đơn thường, hết hạn và mua song song | Bốn nguồn, webhook lặp, hai admin ghép lịch sử, mã đơn toàn chữ cạnh dấu gạch dưới, ngày thiếu giờ, nạp ví, hủy, hết hạn và hoàn đều qua. |
| Thanh toán hợp lệ | Rủi ro gộp nhầm hai đợt | Hai tham chiếu riêng cùng nội dung và số tiền tạo hai phân bổ, một lệnh giao. Bộ HTTP kiểm tra cả thiếu, đủ, dư, nhiều đợt và đồng bộ ACB lại. |
| Hàng trùng | 5/5 ca ban đầu thất bại, gồm trùng một phần trên cả bốn nguồn và trùng trong một lô | Generic, Nastele, Clonzen, RoboticVN giữ lô, không cấp một phần, giữ giá vốn và mã đơn. Hai worker, hai người mua chỉ gửi cho một người. |
| Các đường cấp lại | Review phát hiện lệch hash nhiều dòng và đổi loại kho ở cả hai chiều. Đã tái hiện ACQUIRED thay vì REVIEW trước khi sửa từng ca. | Qua kiểm tra thay ghi chú, sửa kho, nhập lô, đổi loại kho, INSERT đồng thời, UPDATE trực tiếp, lệnh giao cũ, hai lần yêu cầu đổi, hoàn, bảo hành và retry sau lỗi Telegram. |
| Lưu bằng chứng | Có nguy cơ dọn mất dòng liên quan | Dòng đang giữ, bằng chứng và báo cáo nguồn qua hai lần dọn, kiểm tra cả múi giờ Việt Nam và UTC. |
| Giao diện | Kiểm thử ứng dụng web đã build bằng Chromium, API giả lập | Qua ở chiều rộng 390 và 1.366 px. Đã mở cảnh báo, so sánh, kiểm tra khóa nút khi thiếu lý do, xác nhận độc lập và gửi đúng hai hàng đổi giả. |

### Các lượt chạy cuối

| Lệnh hoặc nhóm ca | Kết quả |
|---|---|
| `npm run build` ở thư mục gốc | Shared, API, web đều qua. Vite cảnh báo gói admin 821,27 kB sau minify. |
| `npm test` | 135/135 trong 23 tệp, 4,20 giây. |
| Toàn bộ E2E mặc định, bật chạy các tệp song song | 91/91 trong 9 tệp ở cả 3 lượt, lần lượt 19,52, 19,97 và 20,73 giây. |
| Chạy riêng hai tệp P0 trong 3 lượt bổ sung | 23/23 mỗi lượt, gồm 12 ca đồng thời và thanh toán, 11 ca chống trùng nguồn. Thời gian 2,40, 2,33 và 2,37 giây. |
| K02 và K03 | 30 yêu cầu tranh 5 hàng cấp đúng 5. Nhập 9.500 hàng trong 10.100 dòng lần lượt 2.805, 3.637 và 4.838 ms, giới hạn 8.000 ms. |
| Kiểm tra bổ sung | TypeScript của hai script Prisma và `git diff --check` đều qua. Agent độc lập review tĩnh bản cuối, không phát hiện thêm lỗi chặn P0. |

Các lượt trung gian từng gặp timeout do khóa cả lô, một lượt nhập 8.225 ms và một lần RoboticVN chưa giao khi test gọi worker ngay sau khi tạo tác vụ. Đã chuyển sang chèn một lô, tránh tra lại cùng sản phẩm theo từng dòng, chủ động đặt tác vụ thử đến hạn trước khi gọi worker và bổ sung kiểm tra `ACQUIRED` trước khi gửi. Không nới giới hạn hay bỏ ca kiểm thử. Đo riêng bằng EXPLAIN ANALYZE trong giao dịch rollback cho thấy trigger INSERT giảm từ khoảng 1.926 ms xuống 10 ms trên 9.500 dòng.

Để lặp lại, dùng DB thử riêng đã có schema, seed giả, trigger và cấu hình giả, xác minh đúng data_directory và chặn mạng ngoài trước khi chạy. Build API trước vì bộ HTTP nạp từ dist. Từ `apps/api` dùng các lệnh sau, tránh wrapper E2E ở gốc vì wrapper tự khởi động cụm mặc định.

```powershell
../../node_modules/.bin/vitest.cmd run --config vitest.e2e.config.ts
../../node_modules/.bin/vitest.cmd run --config vitest.e2e.config.ts src/test/p0-concurrency-e2e.spec.ts src/test/supplier-duplicates-e2e.spec.ts
```

Nhật ký xác nhận cuối trên máy thử nằm trong `%TEMP%\p0-isolated-56261\result-*.log`. Chỉ dùng các tệp đã lọc thông tin nhạy cảm nếu cần chia sẻ.

## Migration và rollback

Thực hiện trong cửa sổ bảo trì. Kiểm tra đúng cụm đích và quyền truy cập, sao lưu có kiểm chứng, dừng API ghi, worker và cron, xác nhận không còn giao dịch ghi đang chạy. Các câu lệnh dưới đây chạy từ `apps/api` với kết nối PostgreSQL của psql và `DATABASE_URL` cùng trỏ đến đúng DB. Cấp khóa và pepper hiện hữu qua môi trường bí mật. Không in giá trị cấu hình.

```powershell
../../node_modules/.bin/tsx.cmd prisma/normalize-supplier-credentials.ts --dry-run
# Xem số dòng và nhóm xung đột trước khi cho phép áp dụng.
../../node_modules/.bin/tsx.cmd prisma/normalize-supplier-credentials.ts --apply
psql -X -v ON_ERROR_STOP=1 -1 -f prisma/guard-supplier-credentials.sql
../../node_modules/.bin/tsx.cmd prisma/normalize-supplier-credentials.ts --dry-run
```

Dừng ngay khi một lệnh lỗi. Script mặc định chỉ kiểm tra. Nó giải mã trong bộ nhớ theo trang 500 dòng, kiểm tra hash cũ hoặc chuẩn hóa, chỉ in số lượng. Chế độ ghi từ chối chạy nếu guard đã bật. Script SQL cảnh báo số nhóm trùng, tạo index `product_accounts_credential_hash_idx` và hai trigger. Không tạo unique index toàn cục vì kho nội bộ có thể cho phép trùng. Không xóa hoặc tự gộp hàng lịch sử. Trên DB đã có guard và không cần chuẩn hóa, chỉ chạy dry-run và SQL có thể áp dụng lặp. Cài đặt mới qua `apply-triggers.ts` cũng đọc file SQL, cần đóng gói kèm file này.

Nếu có nhóm trùng, giữ worker dừng và kiểm tra trong môi trường hạn chế quyền. Truy vấn chỉ trả ID bản ghi, sản phẩm và đơn liên quan.

```sql
WITH inventory AS (
  SELECT a.id, a.product_id, a.order_id,
    count(*) OVER w AS copies,
    bool_or(p.stock_mode = 'SUPPLIER_API') OVER w AS involves_api
  FROM product_accounts a JOIN products p ON p.id = a.product_id
  WHERE p.stock_mode <> 'INFINITE' OR a.status <> 'AVAILABLE' OR a.sold_at IS NOT NULL
  WINDOW w AS (PARTITION BY a.credential_hash)
)
SELECT id, product_id, order_id FROM inventory WHERE copies > 1 AND involves_api ORDER BY id;
```

Đối chiếu riêng các đơn đã giao, yêu cầu thu hồi hoặc đổi tài khoản nếu cần. Chỉ mở worker sau khi đã cách ly các trường hợp cũ và xác minh cơ chế giữ lô. Với thanh toán, triển khai tất cả worker cùng phiên bản. Phiên bản cũ không hiểu JSON chờ đối soát.

**Rollback** khi luồng ghi đã dừng, giữ đóng luồng thanh toán và API có rủi ro. Lưu bản sao mới, chạy hai lệnh theo thứ tự và kiểm tra kết quả từng lệnh.

```powershell
psql -X -v ON_ERROR_STOP=1 -f prisma/rollback-supplier-credentials.sql
../../node_modules/.bin/tsx.cmd prisma/normalize-supplier-credentials.ts --restore
```

Lệnh thứ hai tính lại hash toàn chuỗi từ dữ liệu mã hóa nếu cần quay về quy tắc cũ. Không xóa metadata chờ đối soát, lịch sử, audit hay tài khoản. Rollback làm mất lớp bảo vệ, không bật lại phần mềm cũ trên đơn hoặc khoản đang giữ khi chưa xử lý. Nếu index cùng tên đã tồn tại độc lập trước migration, giữ lại index đó khi lập kế hoạch rollback.

**Diễn tập** trên DB thử có 5 dòng seed và 4 dòng lịch sử giả. Dry-run phát hiện 2 dòng cần đổi và 2 nhóm trùng sau chuẩn hóa. Áp dụng hai lần lần lượt đổi 2 và 0 dòng. SQL phát cảnh báo 2 nhóm. Rollback khôi phục 2 hash, cả 4 dòng giả và tồn kho còn nguyên. Đối chiếu ID, ciphertext và trạng thái không đổi. Số trigger, hàm và index mới còn lại đều bằng 0.

## Tệp trong phạm vi sửa

Danh sách dưới đây chỉ liệt kê phần công việc P0. Bản sửa phụ thuộc vào các thay đổi có sẵn về định dạng nhà cung cấp và giao diện thanh toán. Khi nâng cấp từ phiên bản chưa có cột `supplier_connections.api_format`, áp dụng `apps/api/prisma/add-supplier-format.sql` và tạo lại Prisma Client theo README trước khi chạy bản mới.

- `apps/api/prisma/` gồm `schema.prisma`, `apply-triggers.ts`, `guard-supplier-credentials.sql`, `rollback-supplier-credentials.sql`, `normalize-supplier-credentials.ts`.
- `apps/api/src/modules/payments/` gồm `bank-reconciliation.ts`, `payment-history.ts`, `payments.controller.ts`, `payments.service.ts`.
- `apps/api/src/modules/` gồm `accounts/accounts.service.ts`, `orders/orders.controller.ts`, `orders/orders.service.ts`, `suppliers/supplier-api.ts`, `suppliers/supplier-credentials.ts`, `suppliers/supplier-fulfillment.ts`, `telegram/outbox.worker.ts`, `telegram/telegram.builder.ts`.
- `apps/api/src/test/` gồm `sepay-e2e.spec.ts`, `payment-history-e2e.spec.ts`, `p0-concurrency-e2e.spec.ts`, `supplier-duplicates-e2e.spec.ts`, `suppliers-e2e.spec.ts`.
- `apps/web/src/pages/` gồm `PaymentsPage.tsx`, `PaymentHistoryDialog.tsx`, `PaymentReview.tsx`, `OrdersPage.tsx`.
- Báo cáo này trong `docs/`.

## Giới hạn còn lại

- Không thể xác định tuyệt đối một giao dịch vật lý chỉ từ các nguồn thay đổi đồng thời mã, số tiền và nội dung. Giả định của bản sửa là mã ngân hàng khác biệt hợp lệ trong cùng nguồn đại diện những khoản riêng. Chứng từ sai hoặc quyết định thủ công sai vẫn có thể dẫn đến ghi nhận sai. Chưa tự sửa những phân bổ lịch sử đã phát sinh.
- Hash nhận diện dòng đăng nhập đã chuẩn hóa, không nhận diện được mọi cách đổi mật khẩu hoặc cách trình bày cùng tài khoản. Nguồn trả nhiều mặt hàng khác nhau có cùng dòng đầu sẽ bị giữ để kiểm tra. Không thể thu hồi thông tin đã gửi trước khi triển khai.
- Kiểm thử dùng PostgreSQL mặc định READ COMMITTED cho các nghiệp vụ. Các hệ thống ghi trực tiếp ngoài ứng dụng phải tuân thủ cùng cách tính hash và khóa. Cần theo dõi chi phí của lô kho nội bộ rất lớn có nhiều dòng giống hệt khi tắt kiểm tra trùng, cùng dung lượng lưu bằng chứng ngân hàng.
- Đã kiểm tra luồng gửi và gửi lại bằng Telegram giả lập. Đường xem lại và tải tệp lịch sử đã được review tĩnh, chưa có kiểm thử giao diện Telegram riêng cho từng callback trên dữ liệu cũ. Kiểm thử trình duyệt dùng API giả lập, không thay thế nghiệm thu end-to-end tại môi trường đích.
