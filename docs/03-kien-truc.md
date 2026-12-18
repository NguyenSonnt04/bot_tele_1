# Kiến trúc kỹ thuật, Cơ sở dữ liệu và Xử lý đồng thời

[Mục lục](../README.md) · [Nghiệp vụ](01-nghiep-vu.md) · [Thanh toán và đối soát](02-thanh-toan-doi-soat.md) · [Danh mục và kho tài khoản](05-danh-muc-kho-tai-khoan.md)

Hệ thống cần giải quyết đồng thời 4 bài toán kỹ thuật cốt lõi: **(1) Quản lý đa bot (`bot_id`) trên cùng một nền tảng**, **(2) Khóa giữ kho `user:pass` nguyên tử không bán trùng ở tải cao**, **(3) Lọc trùng nhanh khi nạp hàng loạt hàng chục nghìn tài khoản**, và **(4) Điều tiết tốc độ gửi tin Telegram (`🔔 Báo hàng về`, trả đơn) không dính giới hạn `429 Too Many Requests`**.

## Lựa chọn công nghệ đề xuất

| Thành phần | Công nghệ đề xuất (P0) | Lý do chọn cho bài toán bán tài khoản số |
|---|---|---|
| **Backend & Bot Engine** | **Node.js LTS + TypeScript + NestJS + grammY** | `grammY` nhẹ, hỗ trợ định tuyến webhook động cho nhiều bot (`/webhooks/telegram/:botId`), xử lý callback Inline Keyboard mượt; TypeScript dùng chung kiểu dữ liệu giữa API, Worker và Web Admin |
| **Cơ sở dữ liệu chính** | **PostgreSQL 16+** | Hỗ trợ transaction ACID, khóa dòng `SELECT ... FOR UPDATE SKIP LOCKED` lý tưởng để cấp phát kho tài khoản 1-1 không nghẽn và không bao giờ cấp trùng |
| **Hàng đợi & Điều tiết tốc độ** | **PostgreSQL Outbox** *(P0 gọn nhẹ)* hoặc **Redis + BullMQ** *(khuyên dùng ngay nếu gửi `🔔 Báo hàng về` cho > 1.000 user)* | Đảm bảo đơn đã khớp tiền chắc chắn gửi được tin nhắn trả hàng; giới hạn tốc độ gửi Telegram chuẩn (≤ 25 tin/giây mỗi bot, ≤ 1 tin/giây mỗi chat) |
| **Web Admin** | **React + Vite + TypeScript + Tailwind CSS / shadcn/ui + TanStack Query + dnd-kit** | Tái tạo mượt giao diện bảng lọc, kéo thả thứ tự Danh mục/Sản phẩm (`dnd-kit`), cập nhật số liệu kho và Dashboard tức thì |

### So sánh các hướng triển khai

| Phương án | Khi nào phù hợp | Rủi ro cần tránh |
|---|---|---|
| **NestJS Monolith chia mô-đun + PostgreSQL + Redis/BullMQ + React SPA** *(Đề xuất chính)* | Xây hệ thống quản lý bán hàng đa bot như `nastele.online`, cần chủ động 100% logic giữ kho, lọc trùng, đối soát và mở rộng Điểm/Chợ về sau | Phải tách tiến trình `API/Webhook` với `Worker` chạy nền để tác vụ nạp lô lớn hoặc bắn thông báo không làm chậm webhook thanh toán |
| **Next.js Full-stack + Worker riêng + PostgreSQL** | Đội phát triển quen hệ sinh thái Next.js App Router và muốn gộp Admin UI chung repo | Không được chạy cron giữ kho hay broadcast Telegram trong serverless function có timeout ngắn; vẫn bắt buộc tách tiến trình worker chạy dài |
| **Thuê nền tảng SaaS có sẵn** | Chỉ muốn mở 1 shop nhỏ thử thị trường trong vài ngày, chưa muốn đầu tư vận hành máy chủ | Toàn bộ kho tài khoản `user:pass` và danh sách khách nằm trên máy chủ bên thứ ba; khó tùy biến quy tắc đối soát riêng |

## Sơ đồ kiến trúc tổng thể

```mermaid
flowchart LR
    U["Khách trên Telegram"] <--> TG["Telegram Bot API"]
    TG <-->|"Webhook /webhooks/telegram/:botId"| API["Backend API (NestJS)"]
    PGW["Cổng VietQR (SePay / payOS)"] -->|"Webhook biến động tiền"| API
    ADM["Nhân viên trên Web Admin (React)"] <-->|"HTTPS REST + Auth"| API
    API <--> DB[("PostgreSQL\n(Đơn, Kho, Giao dịch)")]
    API <--> Q[("Redis / Hàng đợi công việc")]
    Q <--> WK["Worker nền\n(Nhả giữ kho, Trả hàng, Báo hàng về, Đối soát)"]
    WK --> TG
    WK <--> DB
```

## Thiết kế cơ sở dữ liệu mức vật lý (12 nhóm bảng cốt lõi)

Mọi bảng nghiệp vụ đều có cột `bot_id` (kiểu `BIGINT`, đánh index đầu) để cô lập dữ liệu giữa các bot ngay từ câu truy vấn:

| Bảng | Các cột và ràng buộc quan trọng |
|---|---|
| `bots` | `id`, `name` (*Nexora Hub Store*), `telegram_bot_id`, `token_encrypted`, `webhook_secret`, `is_active`, `ui_config_json` (lời chào, mẫu tin giao hàng), `created_at` |
| `admin_users` & `bot_permissions` | `id`, `username`, `password_hash`, `mfa_secret_encrypted`, `is_super_admin`; bảng quyền nối `(admin_user_id, bot_id, role)` |
| `categories` | `id`, `bot_id`, `parent_id` *(nullable, FK tự tham chiếu cho Danh mục cha)*, `name`, `image_url`, `icon_emoji`, `sort_order` *(INT DEFAULT 0)*, `is_active` *(BOOLEAN)* |
| `products` | `id`, `bot_id`, `category_id`, `name`, `description`, `price_vnd` *(BIGINT > 0)*, `stock_mode` *(`ACCOUNT_POOL` \| `INFINITE`)*, `infinite_content_encrypted`, `warranty_code` (*BH2D*, *BHF*...), `warranty_hours` *(INT)*, `is_featured` *(ngôi sao `★`)*, `is_active`, `sort_order`, `available_count`, `reserved_count`, `sold_count` |
| `product_accounts` | `id`, `bot_id`, `product_id`, `credential_encrypted` *(AES-256-GCM)*, `credential_hash` *(BYTEA/CHAR(64) HMAC-SHA256 để lọc trùng)*, `search_hint` *(phần username đã chuẩn hóa/che để tìm kiếm)*, `status` *(`AVAILABLE`, `RESERVED`, `SOLD`, `WARRANTY_REPLACED`, `DEFECTIVE`)*, `order_id`, `reserved_until`, `replaced_from_id`, `created_at` *(Ngày thêm)*, `sold_at` *(Ngày bán)* |
| `restock_subscriptions` | `id`, `bot_id`, `product_id`, `bot_user_id`, `notified_at`, `status` — lưu khách bấm chờ hàng khi `Còn lại = 0` |
| `bot_users` & `customer_groups` | `id`, `bot_id`, `telegram_user_id` *(BIGINT, UNIQUE cùng `bot_id`)*, `username`, `first_name`, `first_seen_at` *(tính User mới hôm nay/tuần/tháng)*, `is_blocked`, `points_balance` *(BIGINT DEFAULT 0)* |
| `orders` | `id`, `bot_id`, `order_code` *(UNIQUE)*, `bot_user_id`, `product_id`, `product_snapshot_json` *(tên, giá, hạn BH lúc mua)*, `quantity`, `unit_price_vnd`, `total_vnd`, `payment_method` *(`BANK_TRANSFER` \| `POINTS`)*, `source` *(`DIRECT` \| `MARKETPLACE`)*, `status`, `reserved_until`, `paid_at`, `warranty_expires_at`, `idempotency_key` |
| `payment_channels` *(Tài khoản ngân hàng & Cài đặt thanh toán theo bot)* | `id`, `bot_id`, `provider` *(`SEPAY` \| `PAYOS` \| `EMAIL_READONLY`)*, `bank_bin`, `bank_code` (*ACB*, *VCB*, *MB*...), `account_number`, `account_holder`, `memo_prefix` (*NT*...), `webhook_secret_encrypted`, `api_token_encrypted`, `is_active` — **tuyệt đối không có cột mật khẩu Internet Banking** |
| `payment_transactions` & `payment_allocations` | `payment_transactions`: UNIQUE `(provider, provider_tx_id)`, `bot_id`, `channel_id`, `direction` *(`IN` \| `OUT`)*, `amount_vnd`, `transfer_content`, `occurred_at`, `raw_payload_json`, `match_status`. `payment_allocations`: nối `(transaction_id, order_id, allocated_vnd)` |
| `refunds` & `reconciliation_runs` | `refunds`: gắn `transaction_id`, `order_id` *(nullable nếu hoàn tiền treo)*, `amount_vnd`, `refund_method` *(`BANK` \| `POINTS`)*, `bank_ref_code`, `requested_by`, `approved_by`, `status`. `reconciliation_runs`: chốt số liệu Tiền & Kho theo ngày |
| `tickets`, `ticket_messages` & `audit_logs` | `tickets`: `bot_id`, `order_id`, `bot_user_id`, `status` *(`NEED_REPLY`, `WAITING_CUSTOMER`, `CLOSED`)*, `is_urgent`, `unread_by_admin`. `audit_logs`: ghi `actor_id`, `bot_id`, `action`, `target_type`, `target_id`, `metadata_redacted`, `ip_address`, `created_at` |

## Giải pháp kỹ thuật cho 5 bài toán trọng tâm

### 1. Giữ kho nguyên tử chống bán trùng tài khoản cuối cùng (`SKIP LOCKED`)

Khi hai khách cùng bấm mua 1 tài khoản cuối cùng ở cùng mili-giây, tuyệt đối không đọc `COUNT(*)` ở tầng ứng dụng rồi mới `UPDATE`. Thực hiện trong một SQL transaction duy nhất:

```sql
WITH picked AS (
    SELECT id
    FROM product_accounts
    WHERE bot_id = $1
      AND product_id = $2
      AND status = 'AVAILABLE'
    ORDER BY id ASC
    LIMIT $3 -- số lượng Q khách mua
    FOR UPDATE SKIP LOCKED
)
UPDATE product_accounts pa
SET status = 'RESERVED',
    order_id = $4,
    reserved_until = NOW() + INTERVAL '10 minutes'
FROM picked
WHERE pa.id = picked.id
RETURNING pa.id;
```

- Nếu số dòng `RETURNING` nhỏ hơn `Q`, hệ thống `ROLLBACK` ngay lập tức và báo khách *«Số lượng còn lại không đủ (hiện còn X), vui lòng chọn lại»*. Không bao giờ khóa thiếu hoặc cấp trùng một dòng cho hai đơn.

### 2. Kiểm tra trùng tốc độ cao khi nạp hàng loạt (`credential_hash`)

Trên màn hình `Thêm tài khoản hàng loạt`, quản trị viên có thể dán 5.000–20.000 dòng `user:pass` và tích chọn *«Kiểm tra tài khoản trùng trước khi thêm»*:
- **Không giải mã hay so sánh chuỗi thô trên toàn bảng**: Khi chuẩn hóa từng dòng (`line.trim()`), ứng dụng tính `credential_hash = HMAC_SHA256(APP_HASH_PEPPER, normalized_line)` và đánh chỉ mục `(product_id, credential_hash)`.
- Khi bật kiểm tra trùng: loại trùng trên RAM trong mảng đầu vào (`Set`), sau đó chèn theo lô (batch 1.000 dòng) kiểm tra tồn tại qua index `credential_hash`. Nhờ đó thời gian xử lý 10.000 dòng chỉ mất vài trăm mili-giây thay vì treo trình duyệt.

### 3. Đồng bộ tức thì 4 bộ đếm tồn kho (`Còn lại / Đang giữ / Đã bán / Tổng cộng`)

Để màn danh sách Sản phẩm và nút Bot hiển thị `(Còn N)` tức thì mà không phải `GROUP BY` bảng triệu dòng mỗi lượt bấm `/start`:
- Duy trì các cột đếm `available_count`, `reserved_count`, `sold_count` trên bảng `products` thông qua **Database Trigger** trên `product_accounts` (hoặc cập nhật nguyên tử trong cùng hàm kho) kết hợp partial index ` idx_accounts_available ON product_accounts(product_id, id) WHERE status = 'AVAILABLE'`.
- Phiên đối soát hàng ngày kiểm tra lại `products.available_count == COUNT(*) FILTER (WHERE status = 'AVAILABLE')` để đảm bảo không bao giờ trôi số đếm.

### 4. Điều tiết gửi `🔔 Báo hàng về` và tin giao dịch không bị khóa Bot (`429`)

- Chia thành **2 làn hàng đợi riêng**:
  - **Làn ưu tiên cao (Transactional)**: gửi mã VietQR, trả tài khoản sau khi thu tiền, phản hồi bảo hành — luôn được xử lý trước.
  - **Làn thông báo hàng loạt (Broadcast / Restock)**: gửi `🔔 Báo hàng về` và chiến dịch thông báo khách hàng, giới hạn tốc độ tối đa **20–25 tin/giây/bot**.
- Nếu Telegram trả lỗi `429 Too Many Requests`, đọc trường `parameters.retry_after` để tạm dừng đúng số giây yêu cầu. Nếu trả `403 Forbidden` (khách đã chặn bot), tự động cập nhật `bot_users.is_blocked = true` để các lần `Báo hàng về` sau bỏ qua ngay, giữ sạch tỷ lệ gửi.
- Mỗi lần gửi thông báo sản phẩm tạo một `batchId` chung cho tin riêng và bài đăng kênh. Thao tác nhập kho và gửi thủ công cùng khóa dòng sản phẩm khi ghi vào `job_outbox`. Với mỗi cặp bot và sản phẩm, worker chỉ lấy các tin đến hạn thuộc đợt đầu tiên còn `PENDING` hoặc `PROCESSING` theo ID tăng dần.
- Worker chia lượt lấy tin giữa các sản phẩm trước khi áp dụng giới hạn 15 tin mỗi lượt. Các sản phẩm chạy song song và dùng chung giới hạn tốc độ gửi. Khi một sản phẩm đang đợi Telegram phản hồi, lượt quét tiếp theo vẫn có thể bắt đầu gửi cho sản phẩm khác.
- Lỗi tạm thời được tự gửi lại một lần sau 5 giây, hoặc sau `retry_after` cộng 1 giây khi Telegram giới hạn tốc độ. Mỗi tin có bộ đếm riêng. Khi mọi tin đã gửi, bị bỏ qua hoặc thất bại hẳn, worker có thể lấy đợt tiếp theo.

### 5. Bảo mật kho tài khoản `user:pass` và dữ liệu nhạy cảm

- **Mã hóa dữ liệu nghỉ (`Encryption at Rest`)**: Cột `credential_encrypted` và `bots.token_encrypted` mã hóa bằng **AES-256-GCM** với khóa chính đọc từ biến môi trường / trình quản lý bí mật (tách rời khỏi bản sao lưu DB thông thường).
- **Che mặc định & ghi vết truy cập**: API trả danh sách tài khoản ở `/admin/products/:id/accounts` mặc định trả chuỗi đã che mật khẩu (`user123:******`); khi quản trị viên bấm nút xem rõ hoặc sao chép một dòng đã bán, API kiểm quyền và ghi vào `audit_logs`.
- **An toàn tệp xuất CSV**: Loại bỏ hoàn toàn mật khẩu tài khoản khỏi các tệp CSV báo cáo tài chính/đơn hàng; tiền xử lý ký tự đầu `=`, `+`, `-`, `@` trên các trường tên khách/ghi chú để chống CSV Injection khi mở bằng Excel.

## Kiểm chứng kỹ thuật trước khi mở bán

| Mã | Bài kiểm chứng kỹ thuật (PoC) | Tiêu chí đạt |
|---|---|---|
| **K01** | Tích hợp webhook VietQR thực tế (SePay / payOS) trên môi trường staging | Nhận tiền thật mệnh giá nhỏ (`2,000đ – 5,000đ`), xác thực chữ ký, nhả tài khoản trên Telegram dưới **5 giây** kể từ lúc webhook tới; phát lại cùng payload 5 lần không xuất thêm kho |
| **K02** | Đua đồng thời (`Concurrency test`) 30 request mua cùng 1 sản phẩm chỉ còn 5 tài khoản | Đúng 5 đơn giữ được kho (`RESERVED`), 25 request nhận thông báo hết hàng gọn gàng, `available_count = 0`, `reserved_count = 5`, không có deadlock |
| **K03** | Nạp hàng loạt 10.000 dòng `user:pass` chứa 500 dòng trùng và dòng rỗng | Hoàn tất dưới **2 giây**, thêm đúng 9.500 dòng hợp lệ, báo cáo chính xác số dòng trùng bị bỏ qua, mật khẩu lưu trong DB ở dạng đã mã hóa |
| **K04** | Mô phỏng đứt mạng / crash worker ngay sau khi commit thanh toán nhưng trước khi gửi tin Telegram | Khi worker khởi động lại, tin nhắn trả hàng được gửi bù từ outbox dùng đúng tài khoản đã gắn vào đơn, khách bấm `Đơn của tôi` vẫn tự xem được tài khoản |
| **K05** | Chạy phiên đối soát tự động với bộ dữ liệu lệch giả lập và khôi phục bản sao lưu PostgreSQL | Phát hiện 100% ca lệch Tiền ↔ Kho, xuất CSV đúng định dạng tiếng Việt UTF-8, khôi phục DB không kích hoạt gửi hay hoàn tiền lặp |
