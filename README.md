# Đặc tả hệ thống Bot Telegram bán tài khoản số & Web Admin

[Đăng nhập lần đầu, nâng cấp và khôi phục quản trị viên](docs/admin-access.md)

**Nghiệm thu 26/12/2026** — [Quyết định phát hành](docs/full-audit/final-review/FINAL_RELEASE_DECISION.md) · [Chuẩn bị DB và quyền](docs/full-audit/final-review/DATABASE_MIGRATION.md) · [Kết quả kiểm thử](docs/full-audit/final-review/TEST_RESULTS.md).

Dùng Node theo `.nvmrc` và npm 11.21.3 trên bản sao sạch. Sau khi sinh Prisma Client và build, chạy `npm test`, `npm run test:e2e`, `npm run test:browser` và `npm run typecheck -w @bot/api`, `npm run typecheck -w @bot/web`. E2E cần cụm mới trên 127.0.0.1 với `TEST_DATABASE_URL` và `TEST_DATABASE_DIRECTORY` tuyệt đối. Không dùng tài khoản hay DB mặc định. Xem [quy trình CI](.github/workflows/verify.yml) để chuẩn bị schema, Chromium và chạy thử cô lập.

**Cập nhật 28/11/2026 · Bám sát mô hình vận hành thực tế (5 màn hình tham chiếu) · Giai đoạn đặc tả trước khi code**

Hệ thống gồm **Bot Telegram bán hàng tự động** và **Web Admin đa bot** để kinh doanh tài khoản số, key bản quyền và công cụ số (như mô hình trên ảnh tham chiếu `nastele.online`). Quản trị viên tổ chức **Danh mục → Sản phẩm → Kho tài khoản (`user:pass`)**, khách chọn gói trên Telegram, thanh toán **VND (`đ`)** qua **VietQR tự động** (hoặc dùng Điểm thưởng ở giai đoạn mở rộng) và nhận tài khoản ngay lập tức từ kho tự động 4 trạng thái (**Còn lại · Đang giữ · Đã bán · Tổng cộng**).

## Bộ tài liệu đặc tả

| Tài liệu | Câu hỏi trả lời |
|---|---|
| [01 Nghiệp vụ và vận hành](docs/01-nghiep-vu.md) | Khách mua và nhận tài khoản thế nào, các vai trò có quyền gì, công thức Dashboard tính ra sao? |
| [02 Thanh toán VND và đối soát](docs/02-thanh-toan-doi-soat.md) | [Ngân hàng giữ nguyên giá, MoMo cộng 1–99đ](docs/02-thanh-toan-doi-soat.md#chọn-ngân-hàng-hoặc-momo-khi-mua-hàng), xử lý chuyển thiếu/thừa/trễ/sai nội dung và đối soát Tiền ↔ Kho. |
| [03 Kiến trúc và giải pháp công nghệ](docs/03-kien-truc.md) | Chọn stack nào, thiết kế bảng DB ra sao để chống bán trùng, lọc trùng nhanh và bảo mật kho `user:pass`? |
| [04 Ma trận nghiệm thu và ra mắt](docs/04-nghiem-thu.md) | Cần vượt qua 30 ca kiểm thử nào trước khi mở bán tiền thật? |
| [05 Danh mục, sản phẩm và kho tài khoản](docs/05-danh-muc-kho-tai-khoan.md) | Chi tiết từng trường, nút bấm và quy tắc của màn Danh mục, Sản phẩm, Kho tài khoản và Menu Bot? |
| [06 Binance và USDT](docs/06-danh-gia-binance-pay.md) | Cấu hình Binance ID, BEP20, TRC20, ERC20 và kiểm tra mã giao dịch theo từng đơn. |

## Đối chiếu 5 màn hình tham chiếu với phạm vi triển khai

- **P0 (Ra mắt bản đầu)**: Đầy đủ luồng cốt lõi từ cấu hình đa bot, danh mục, sản phẩm, nạp kho đơn/hàng loạt, lọc trùng, ghim sản phẩm nổi bật `★`, báo hàng về `🔔`, giữ kho – thu VietQR – nhả tài khoản tự động, bảo hành đổi tài khoản, dashboard và đối soát Tiền – Kho.
- **P1 (Mở rộng vận hành)**: Khuyến mãi, Nhóm khách hàng, Điểm thưởng (ví điểm), Đơn đặt hàng trước khi hết kho, Chiến dịch gửi tin quảng bá theo tệp.
- **P2 (Mở rộng kênh phân phối)**: Hệ thống Đối tác / Cộng tác viên và đồng bộ nguồn đơn «Qua Chợ».

| Khu vực / Màn hình trên ảnh | Chi tiết nhìn thấy từ 5 ảnh tham chiếu | Phạm vi & Mã yêu cầu |
|---|---|---|
| **Header & Đa Bot** | `Bot đang xem: Nexora Hub Store`, URL `?bot_id=60`, ngày `27/11/2026`, nút chọn bot, chuông cảnh báo, giao diện sáng/tối, ngôn ngữ `VI`, tài khoản admin | **P0** (lọc dữ liệu theo `bot_id`, cảnh báo, tài khoản). **P1** (đa ngôn ngữ, theme tối) · [R01](docs/01-nghiep-vu.md#danh-mục-yêu-cầu), R02, R03, R16 |
| **Tổng quan → Dashboard** | 4 thẻ doanh thu VND (`Hôm nay`, `Tuần này`, `Tháng này`, `Giá trị đơn trung bình`), tách `Trực tiếp` / `Qua Chợ`; 4 thẻ User (`Hôm nay`, `Tuần này` từ Thứ Hai, `Tháng này`, `Tổng user`); 4 thẻ Ticket; biểu đồ doanh thu tiền (loại trừ đơn bằng điểm); thẻ `Đơn chờ thanh toán` | **P0** · R01 |
| **Tổng quan → Thông báo hệ thống** | Cảnh báo lỗi webhook, giao dịch lệch/trễ sau nhả kho, kho cạn, lỗi gửi tin Telegram | **P0** · R02 |
| **Bán hàng → Bots & Giao diện Bot** | Quản lý bot đang kết nối, lời chào `/start`, bố cục nút menu chính, mẫu tin trả tài khoản và hướng dẫn bảo hành | **P0** · R03, R04 |
| **Bán hàng → Danh mục** (`/admin/categories`) | Ảnh danh mục, icon nút, `Danh mục cha`, `Thứ tự sắp xếp`, công tắc bật/tắt, chọn hàng loạt, sắp xếp thứ tự, nút `Sản phẩm / Sửa / Xoá` | **P0** · [R05](docs/05-danh-muc-kho-tai-khoan.md#quản-lý-danh-mục-admincategories) |
| **Bán hàng → Sản phẩm** (`/admin/products`) | Lọc theo `bot_id` + `category_id` + trạng thái + tên, kéo thả thứ tự trong danh mục, giá `VND`, huy hiệu `Kho hàng (Còn lại / Đã bán)`, công tắc bật/tắt, nút `★` ghim ra menu chính, `🔔 Thông báo sản phẩm`, `Tài khoản`, `Sửa`, `Xoá` | **P0** · [R06](docs/05-danh-muc-kho-tai-khoan.md#quản-lý-sản-phẩm-adminproducts), R08 |
| **Kho tài khoản theo sản phẩm** (`/admin/products/:id/accounts`) | 4 thẻ `Còn lại · Đang giữ · Đã bán · Tổng cộng`; form `Thêm 1 tài khoản` & `Thêm tài khoản hàng loạt` (`user:pass`), tuỳ chọn `Kiểm tra tài khoản trùng` và `Gửi thông báo hàng về`; bảng tìm kiếm/lọc theo trạng thái `50 / trang` | **P0** · [R07](docs/05-danh-muc-kho-tai-khoan.md#quản-lý-kho-tài-khoản-adminproductsidaccounts), R08 |
| **Menu mua hàng trên Bot Telegram** | Lưới nút danh mục 2–3 cột theo thứ tự, bên dưới là các sản phẩm được ghim `★` kèm giá `đ` và `(Còn N)` hoặc `(Còn ∞)`, hàng cuối `🔄 Làm mới` và `🏠 Menu chính` | **P0** · R04, R05, R06, R07 |
| **Bán hàng → Khuyến mãi** | Mã giảm giá theo sản phẩm/danh mục, giới hạn lượt và thời hạn | **P1** · R09 |
| **Vận hành → Người dùng & Nhóm KH** | Tra khách Telegram, lịch sử đơn, trạng thái chặn bot (**P0**). Gắn nhóm khách VIP/sỉ để lọc và áp chính sách (**P1**) | **P0** (R10) · **P1** (R11) |
| **Vận hành → Đơn hàng** | Danh sách & chi tiết đơn, mã thanh toán, trạng thái giữ kho/giao hàng, dòng tài khoản đã xuất, nguồn đơn | **P0** · R12 |
| **Vận hành → Đơn đặt hàng** | Đặt trước khi sản phẩm `Còn lại = 0`, tự khớp hoặc báo khách khi nạp kho | **P1** · R13 |
| **Vận hành → Báo lỗi & Bảo hành** | Khách báo lỗi theo hạn gói (`BH2D`, `BHF`...), 4 hàng đợi trên Dashboard, thao tác đổi 1-1 từ kho và cách ly tài khoản lỗi | **P0** · R14 |
| **Công cụ → Thông báo KH, Cài đặt, Điểm thưởng** | Tin giao dịch & báo hàng về (**P0**), chiến dịch hàng loạt (**P1**); phân quyền & nhật ký nhạy cảm (**P0**); ví điểm thưởng (**P1**, tách khỏi doanh thu tiền ngay từ P0) | **P0** (R15, R16) · **P1** (R17) |
| **Đối tác → Chợ mua bán & Quản lý đối tác** | Kết nối Chợ mua bán (`Qua Chợ` trên Dashboard) và quản lý đối tác / Partner API | **P2** (P0 tạo sẵn cột nguồn `DIRECT` mặc định) · R18 |
| **Thanh toán → Cài đặt, Tài khoản ngân hàng & SePay** (`/admin/bank_accounts?bot_id=...`) | Cấu hình tài khoản nhận VietQR theo `bot_id` (`Ngân hàng`, `Số tài khoản`, `Chủ tài khoản`), tiền tố nội dung chuyển khoản và kết nối đối soát biến động số dư chính thống (**SePay** / **payOS** / **Email biến động chỉ đọc**, **không lưu mật khẩu Internet Banking**) | **P0** · [R18](docs/02-thanh-toan-doi-soat.md#tách-bạch-hai-việc-nhận-tiền-thẳng-về-ngân-hàng-và-đọc-biến-động-để-nhả-tài-khoản) |
| **Đối soát Tiền – Kho** *(bổ sung bắt buộc)* | Màn hình đối chiếu giao dịch ngân hàng/cổng với đơn hàng và kiểm chéo số lượng tiền nhận ↔ số dòng tài khoản xuất kho | **P0** · [R18](docs/02-thanh-toan-doi-soat.md#đối-soát-hai-chiều-tiền-và-kho) |

## Các quyết định cần chốt với chủ hệ thống trước khi code

| Mã | Quyết định cần chốt | Đề xuất mặc định làm cơ sở thiết kế | Ảnh hưởng kỹ thuật |
|---|---|---|---|
| **D01** | **Cơ chế đối soát tiền vào ngân hàng (VietQR chảy thẳng về STK của shop)** | Dùng **SePay** (khuyên dùng số 1: tiền chảy thẳng vào STK ngân hàng ngay lập tức, kết nối chính thức qua API/VA, không cần mật khẩu Internet Banking), hoặc **payOS** / **Đọc Email biến động số dư chỉ đọc** cho ngân hàng cá nhân | Cấu trúc form `Thanh toán`, xác thực webhook, độ ổn định 24/7 và an toàn tài khoản ngân hàng |
| **D02** | **Thời gian giữ kho (`Đang giữ`) và số lượng mua mỗi đơn** | Giữ kho **10 phút** kể từ lúc sinh QR; cho phép khách chọn số lượng `1..N` (tối đa theo tồn `Còn lại` hoặc giới hạn cấu hình trên sản phẩm) | Cấu hình cron giải phóng giữ kho và luồng giao nhiều tài khoản (tin nhắn vs tệp `.txt`) |
| **D03** | **Phạm vi kiểm tra trùng khi nạp tài khoản** | Kiểm tra trùng trên **cùng sản phẩm** theo chuỗi chuẩn hóa `trim` (có thể cấu hình mở rộng kiểm trùng toàn bộ sản phẩm cùng danh mục nếu cần) | Thiết kế unique/index trên `credential_hash` trong PostgreSQL |
| **D04** | **Tập người nhận của nút `🔔 Thông báo sản phẩm`** | Bot nhắn riêng cho tất cả khách của bot, trừ khách đã chặn bot hoặc bị quản trị viên chặn. Có thể chọn đăng lên kênh độc lập. | Các đợt của cùng sản phẩm chạy lần lượt. Mỗi tin lỗi tạm thời được tự động gửi lại tối đa một lần. |
| **D05** | **Quy tắc xử lý bảo hành (`BH2D`, `BHF`) và hoàn** | Trong hạn bảo hành: admin kiểm tra rồi bấm **Đổi tài khoản mới** (rút 1 dòng `Còn lại`, đánh dấu dòng cũ `DEFECTIVE`) hoặc **Hoàn tiền/Hoàn điểm** nếu hết kho đổi | Tách số lượng `Đã bán thương mại` và `Đã xuất bảo hành` để đối soát không lệch |
| **D06** | **Chiến lược đối với rủi ro chính sách Telegram** | Vận hành kiến trúc **đa bot (`bot_id`)** tách dữ liệu/token linh hoạt, sao lưu danh sách Telegram ID khách và để sẵn cổng mở rộng `Telegram Stars` / Mini App khi cần | Lưu trữ khách hàng độc lập token và cơ chế thay bot nhanh khi bot bị hạn chế |
| **D07** | **Nghiệp vụ chi tiết của «Đơn đặt hàng» và «Qua Chợ»** | Đưa vào P1/P2 sau khi P0 chạy thật; P0 giữ nguyên trường dữ liệu chờ sẵn trên bảng `orders` | Không phải sửa lại cấu trúc bảng đơn và công thức Dashboard ở giai đoạn sau |

## Trình tự triển khai đề xuất

1. **Chốt D01–D05** (đặc biệt là chọn `SePay` hay `payOS` ở D01 và quy tắc bảo hành ở D05).
2. **Dựng khung dữ liệu & kiểm chứng kỹ thuật P0** ([K01–K05](docs/03-kien-truc.md#kiểm-chứng-kỹ-thuật-trước-khi-mở-bán)): giữ kho `SKIP LOCKED`, nạp lô 10.000 tài khoản lọc trùng, nhận webhook VietQR và giao tự động trên bot thử.
3. **Hoàn thiện Web Admin & Bot**, chạy đủ [30 ca nghiệm thu](docs/04-nghiem-thu.md) và kiểm chéo bằng [bộ số đối soát mẫu](docs/02-thanh-toan-doi-soat.md#bộ-số-mẫu-kiểm-tra-chéo-tiền-và-kho) trước khi nạp kho thật.

## Nguồn hàng API dùng ví trả trước

**Bán hàng → Nguồn hàng API** dùng để kết nối shop và theo dõi số dư. Chủ bot nạp tiền trực tiếp bên shop nguồn. Trong **Sản phẩm & kho**, chọn loại **Nguồn hàng API**, gắn mã hàng và đặt giới hạn giá vốn, hạn sử dụng. Worker đặt hàng sau khi admin xác nhận thu tiền và kiểm tra hạn trước khi giao. Đơn cần đối soát có trạng thái xử lý riêng trong **Đơn hàng**.

### Kết nối shop nguồn

Nếu nâng cấp cơ sở dữ liệu cũ, chạy `node scripts/with-env.mjs npm --workspace @bot/api exec -- prisma db execute --schema prisma/schema.prisma --file prisma/add-supplier-format.sql`, rồi chạy `npm run db:generate` khi API đã dừng. Kết nối cũ giữ nguyên URL và API key.

Với **Clonzen**, chọn **Thêm kết nối → Clonzen**, nhập tên shop và API key rồi chọn **Kiểm tra và lưu**. Trong **Sản phẩm & kho**, chọn mặt hàng theo tên và đặt hạn tối thiểu bằng 0 nếu hàng tính hạn từ lúc kích hoạt. Bot kiểm tra tồn, số dư, số lượng tối thiểu và giá theo bậc trước khi đặt. Nếu giá thực tế vượt trần, đơn sẽ chờ đối soát. Đơn đang xử lý được tra cứu lại theo cùng `request_id`. Xem [tài liệu Clonzen](https://api.clonzen.tech/api-docs).

Nastele có sẵn trong **Thêm kết nối**. Chọn Nastele và nhập API key. Khi tạo sản phẩm dùng nguồn Nastele, chọn mặt hàng theo tên trong danh sách API để hệ thống lưu ID. Chỉ bật giao tự động cho hàng đã xác nhận tính hạn từ lúc kích hoạt bằng cách đặt hạn còn lại tối thiểu bằng 0. Nếu mất phản hồi lúc mua, đối soát trong lịch sử Nastele. Nếu cần đổi key, tạo kết nối mới và cập nhật sản phẩm. Nastele hỗ trợ kiểm tra giá trước khi mua. Trần giá vốn không được gửi kèm lệnh mua, nên cần đối soát nếu giá thực tế vượt trần.

Với **RoboticVN**, chọn **Thêm kết nối → RoboticVN**, nhập tên và API key rồi chọn **Kiểm tra và lưu**. BotDesk dùng [API v2](https://api.roboticvn.com/api/v2/docs) và số dư VND. Trong **Sản phẩm & kho**, chọn sản phẩm rồi chọn gói giao tự động. Gói nâng cấp thủ công hoặc chỉ có giá USD không được hỗ trợ. Đặt hạn tối thiểu bằng 0 cho hàng tính hạn từ lúc kích hoạt. Bot kiểm tra báo giá và tồn trước khi đặt, lưu mã đơn nguồn rồi mới lấy hàng. Khi đã có mã đơn, **Lấy lại hàng theo mã đơn** chỉ đọc lại đơn đó. Nếu mất phản hồi trước khi nhận mã đơn, hãy kiểm tra lịch sử RoboticVN để tránh mua hai lần.

Khi thêm kết nối, chọn một shop có sẵn trong danh sách. Với Clonzen, Nastele và RoboticVN, hãy tạo kết nối mới nếu cần đổi key.

**API chung** yêu cầu định dạng dưới đây và xác thực `Authorization: Bearer <key>`. Máy chủ cũng có thể khai báo sẵn địa chỉ qua `SUPPLIER_API_ENDPOINTS`.

| API | Yêu cầu |
| --- | --- |
| `GET /balance` | Trả `{ walletId, balanceVnd }`. Mã ví cố định theo tài khoản. API key mới phải trỏ về cùng mã ví khi xoay key. |
| `GET /stock?sku=...` | Trả `{ available, unitCostVnd, earliestExpiresAt? }`. Tồn là số nguyên. Trường hạn sớm nhất là mốc có múi giờ nếu có thông tin. |
| `POST /orders` | Nhận `{ sku, quantity, walletId, customerReference, idempotencyKey, maxTotalCostVnd, minRemainingMinutes }`. Trả `{ orderId, costVnd, items: [{ content, expiresAt? }] }`. Phản hồi thành công chứa đủ số lượng ngay. |
| `GET /orders/by-key/{idempotencyKey}` | Tra cứu chỉ đọc trong ví đã xác thực. Trả dữ liệu như khi mua, kèm `idempotencyKey`, `sku` dạng chuỗi, `quantity` dạng số nguyên và `status: "COMPLETED"`. Ba trường định danh và số lượng phải khớp yêu cầu gốc. |

Tiền tính theo VND nguyên và có thể trả dưới dạng chuỗi chữ số. Hạn dùng có định dạng ISO 8601 kèm múi giờ. Với hàng có hạn cố định, cấu hình số phút còn lại tối thiểu lớn hơn 0 để bắt buộc mỗi món có hạn dùng hợp lệ.

Shop hoặc adapter phải kiểm tra mã ví, số dư và trần giá trước khi trừ tiền. Mỗi `idempotencyKey` chỉ được tạo một đơn cho cùng ví, kể cả khi có yêu cầu đồng thời hoặc lần đầu bị mất phản hồi. Gửi lại cùng khóa phải trả đúng hàng của đơn gốc. Có thể tra cứu thủ công theo `customerReference` là mã đơn Web Admin.

**Khi mất phản hồi hoặc khởi động lại**, sau khi đã ghi nhận ý định gửi lệnh mua, BotDesk chỉ tra cứu đơn. Kể cả khi nguồn trả HTTP 404, worker và thao tác thử lại của quản trị viên đều không gửi lại lệnh mua. Nguồn Generic cũ vẫn có thể trả kết quả trực tiếp cho lần mua đầu tiên. Nếu thiếu API tra cứu hoặc phản hồi không khớp, đơn chuyển sang `REVIEW`. Hãy kiểm tra lịch sử ví và đơn nguồn trước khi xử lý. Với Clonzen, chỉ tra cứu theo `request_id`. Với RoboticVN, cần có mã đơn nguồn để lấy lại hàng. Nastele cần đối soát thủ công khi mất phản hồi.

### Phát API cho shop đối tác

Khi mất phản hồi mua hàng, dùng `GET /api/v2/orders/by-key/{idempotencyKey}` với cùng ví. API chỉ trả hàng của đơn đã hoàn tất, đúng với khóa yêu cầu và ví sở hữu. HTTP 404 có thể xuất hiện khi đơn chưa ghi xong. Đối soát với shop trước khi mua tiếp. Giữ kín nội dung trả về và tắt lưu cache ở proxy.

Mục **Bán hàng → API đối tác** cấp một tài khoản ví trả trước và token riêng cho từng shop khác. Trong Telegram, khách bấm **API** để bot tự khởi tạo tài khoản theo user, hiển thị key, số dư và tài liệu tích hợp. Shop đối tác dùng endpoint `/api/v2` và `Authorization: Bearer <token>` để đấu vào bot. Chỉ key gắn với Telegram mới có bản mã hóa để hiện lại trong chat riêng. Key cấp thủ công chỉ hiện một lần. Hệ thống dùng bản băm để xác thực. Sau khi xác nhận **Đổi API Key**, key cũ mất hiệu lực. Ví và đơn hàng được giữ nguyên. Cập nhật key trong kết nối nguồn hàng hiện có.

Trong **API đối tác**, bấm tên đối tác hoặc **Chi tiết** để xem thông tin Telegram, số dư, token đã che, số đơn API và 5 giao dịch gần nhất từ đơn API hoặc điều chỉnh ví đối tác. Chủ bot có thể chọn **Cộng tiền** hoặc **Trừ tiền** trong bảng chi tiết của đối tác đang bật. Nhập số tiền nguyên dương bằng đồng và lý do, kiểm tra loại ví cùng số dư dự kiến rồi xác nhận. Với ví chung, thay đổi có hiệu lực ngay trên Telegram và API. Nếu số dư đã thay đổi, hãy mở lại hộp điều chỉnh để kiểm tra. Hệ thống chặn trừ quá số dư, ghi lý do vào `partner_wallet_entries` và lưu người thực hiện cùng số dư trước, sau vào nhật ký quản trị.

API đối tác chỉ công bố sản phẩm `ACCOUNT_POOL` đang mở bán. `POST /api/v2/orders` khóa tồn bằng `FOR UPDATE SKIP LOCKED`, kiểm tra `walletId`, số dư, giá tối đa và `idempotencyKey`, sau đó trừ ví và xuất đủ tài khoản trong cùng giao dịch. Gửi lại cùng khóa sẽ trả lại đúng đơn cũ. Hàng nội bộ hiện chưa có metadata hạn dùng nên yêu cầu `minRemainingMinutes` lớn hơn 0 sẽ bị từ chối để tránh cam kết sai hạn.

Để hiện lựa chọn **BotDesk Partner** trong màn hình **Nguồn hàng API**, đặt `PARTNER_API_ENDPOINT` thành URL đầy đủ, ví dụ `https://api.example.com/api/v2`, rồi khởi động lại API. Đặt thêm `PARTNER_API_DOCS_URL` nếu tài liệu được public ở địa chỉ riêng. Nếu bỏ trống, bot dùng `${PARTNER_API_ENDPOINT}/docs`. Trang `/api/v2/docs` phục vụ Swagger UI, đặc tả JSON ở `/api/v2/openapi.json`. Nút **📘 Tài liệu API** mở trực tiếp trang web. Nếu cả hai biến trên để trống, bot dùng đường dẫn `/api/v2/docs` trên `SUPPORT_WEB_ORIGIN` nếu có HTTPS. Khi chạy thử với `CORS_ORIGIN` cục bộ, nút mở `http://127.0.0.1:3001/api/v2/docs` trên máy chạy bot (theo `PORT`). Ở môi trường production, nút chỉ hiện khi có URL HTTPS. Sau khi đổi cấu hình, khởi động lại API và mở lại menu **API** của bot. Cấu hình reverse proxy chuyển tiếp cả `/api/v2/` tới API. Khi thử `POST /orders` sẽ trừ tiền thật. Các đường dẫn `/api/partner` cũ vẫn hoạt động. Key tạo trong Telegram dùng chung số dư `bot_users.points_balance` với bot. Nạp qua bot hoặc qua trang đối tác đều cộng vào cùng ví. Mua qua bot hoặc API cùng khóa dòng người dùng trước khi trừ tiền. Tài khoản tạo thủ công không liên kết Telegram vẫn dùng `partner_accounts.wallet_balance_vnd`. Khoản cũ trên tài khoản đã liên kết không tự động cộng vào số dư khả dụng. `partner_wallet_entries` ghi giao dịch qua API và nạp thủ công của đối tác, các khoản nạp từ bot vẫn lưu ở `wallet_deposits`.
