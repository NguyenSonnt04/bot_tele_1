# Thanh toán VND (VietQR), Hoàn tiền và Đối soát Tiền – Kho

[Mục lục](../README.md) · [Nghiệp vụ](01-nghiep-vu.md) · [Kiến trúc](03-kien-truc.md) · [Nghiệm thu](04-nghiem-thu.md)

## Quy trình đang dùng trên Web Admin

- **Sửa ví.** Màn hình gửi cả số dư ban đầu và số dư mới. Nếu trong lúc sửa có giao dịch làm thay đổi số dư, tải lại thông tin và đối chiếu trước khi lưu. Không xoá khách hoặc bot còn số dư hay lịch sử nạp.
- **Đơn chuyển thiếu.** Kiểm tra số tiền thực nhận trên sao kê. Nếu tiếp tục mua, khách bấm Kiểm tra thanh toán để lấy QR mới. Nếu hoàn lại, đối chiếu từng giao dịch và số tiền tại thời điểm hoàn. Sau khi đã trả tiền, chọn Đã hoàn tiền trong Đơn hàng. Nếu phát sinh thêm khoản thu, kiểm tra lại lịch sử và chỉ xử lý phần chênh lệch.
- **Ghi nhận hoàn tiền.** Thao tác này lưu trạng thái và nhật ký, không tự chuyển khoản hoặc cộng ví. Số tiền ghi nhận là phần đã gán cho đơn, tối đa bằng giá trị đơn. Khoản thừa hoặc chưa gán cần đối soát riêng. Hệ thống không kiểm chứng được lệnh chuyển tiền bên ngoài. Chỉ một nhân viên phụ trách chuyển tiền cho mỗi yêu cầu. Đối chiếu chứng từ trước khi thử lại.
- **Đổi bảo hành.** Khi gửi Telegram thất bại, dùng nút gửi lại trên ticket gốc để giao đúng tài khoản đã cấp. Đợi gửi xong hoặc xác minh lần gửi thất bại trước khi hoàn tiền. Đơn đã hoàn không được xuất hàng lần nữa. Hàng đã cấp được cách ly, chỉ hàng chưa cấp đang giữ mới được nhả về kho.
- **Giao dịch trùng.** Hai thông báo SePay hoặc Pay2s có ID khác nhau nhưng trùng mã tham chiếu hợp lệ trên cùng tài khoản ngân hàng sẽ được giữ để đối soát. Nếu một giao dịch đã cấp tiền cho ví hoặc đơn, hệ thống chặn ghép lại bản trùng. Kiểm tra trên sao kê khi ngân hàng dùng lại mã tham chiếu.
- **Biểu mẫu giao hàng.** Gửi đúng mã đơn đang hiển thị cùng câu trả lời. Phiên web giữ nguyên đơn đang theo dõi sau khi khách thanh toán, kể cả khi khách còn đơn khác chờ trả tiền.

Các phần mô tả phiếu hoàn, duyệt hoàn và phiên đối soát tự động bên dưới là yêu cầu nghiệp vụ. Nút ghi nhận hoàn hiện tại không thực hiện các bước đó.

## Chọn ngân hàng hoặc MoMo khi mua hàng

Trên web, chọn sản phẩm và ứng dụng thanh toán, liên kết Telegram, rồi bấm tạo đơn. Trên bot, chọn phương thức sau khi nhập số lượng. Ví dụ với đơn 50.000đ, giá hiển thị trên QR phụ thuộc vào lựa chọn của khách.

| Khách chọn | Số tiền trên QR | Cách thanh toán |
|---|---|---|
| Ngân hàng (mặc định trên web) | 50.000đ | Quét bằng ứng dụng ngân hàng, giữ nguyên mã đơn. Hệ thống không tự ghép đơn ngân hàng chỉ theo số tiền. |
| MoMo | 50.001–50.099đ | Quét bằng MoMo, chuyển đúng tổng tiền một lần, không làm tròn. Phần cộng được tính một lần cho cả đơn. |

ZaloPay chưa được bật. Cần xác minh sao kê thực tế trước khi quyết định cách nhận diện. Thanh toán bằng số dư ví bot và Binance giữ quy trình cũ.

- **Đổi phương thức.** Chọn lại trước khi tạo QR. Mỗi phiên đặt hàng web và mỗi tin nhắn chọn QR trên Telegram chỉ tạo một đơn giữa hai lựa chọn trên. Nếu đã có QR, kiểm tra trạng thái đơn. Khi chưa chuyển tiền, khách có thể hủy đơn cũ trên Telegram rồi đặt lại. Nếu đã chuyển, liên hệ shop khi chưa thấy tiền, tránh chuyển lần nữa.
- **Chuyển thiếu.** Dùng QR cập nhật để trả phần còn thiếu bằng ứng dụng ngân hàng, giữ nguyên mã đơn kể cả khi ban đầu chọn MoMo. Không quét lại ảnh cũ. Nếu giao dịch thiếu mã đơn có thể trùng QR thanh toán bổ sung của khách khác, admin phải đối soát.
- **Kiểm tra trên admin.** Trong **Đơn hàng**, xem dưới tổng tiền và trong chi tiết đơn. Nhãn hiển thị phương thức khách chọn lúc tạo QR. Ứng dụng thực tế khách dùng có thể khác. Đơn cũ có tiền lẻ được ghi là **VietQR cũ** và giữ nguyên tổng đã cấp.
- **Sai ứng dụng.** Nếu khách dùng ngân hàng quét QR MoMo và chuyển đúng tổng có mã đơn, hệ thống có thể ghép theo mã. Nếu khách dùng ví quét QR ngân hàng và mất mã đơn, kiểm tra giao dịch chưa ghép trong **Thanh toán**.

### Tích hợp web

`POST /api/shop/:botId/checkout` nhận `productId`, `quantity` và `qrMethod`. Gửi `BANKING` hoặc `MOMO`. Bỏ qua trường này khi tạo đơn mới sẽ dùng `BANKING`. API tính số tiền trên máy chủ và trả về `qrMethod`, `momoOffsetVnd`, `totalVnd`, `dueVnd` và `qrUrl`. Chỉ hiển thị lựa chọn MoMo khi danh mục trả `momoAmounts=true`.

Phương thức không hợp lệ trả HTTP 400. Khi MoMo không khả dụng, đã hết mức hoặc phiên đã tạo QR khác, API trả HTTP 409. Kiểm tra đơn hiện tại trước khi thử lại. Khi chưa có đơn, khách có thể chọn ngân hàng ngay trong phiên đó. Không tự đổi phương thức.

## Nạp tiền vào ví Telegram

Khách mở **Nạp tiền** hoặc gửi `/deposit` trong chat riêng. Bot hiển thị số dư và các phương thức đang hoạt động.

- **Thanh toán QR (VietQR)** yêu cầu khách nhập số tiền VND trong chat, ví dụ `75000` hoặc `75.000`. Bot tạo QR chứa đúng số tiền và nội dung `NAP <Telegram ID>`. Cơ chế đối soát phụ thuộc kênh ngân hàng đang dùng. ThueAPIBank hỗ trợ tự cộng ví theo nội dung.
- **Binance / USDT** cho phép khách chọn Binance ID, BEP20 hoặc TRC20 rồi nhập số tiền VND. Xem [cách cấu hình và đối soát nạp USDT](06-danh-gia-binance-pay.md#nạp-ví-trên-telegram).

## MoMo qua ThueAPIBank ACB

Đồng bộ schema và tạo lại Prisma Client khi cập nhật máy chủ. Đặt `THUEAPIBANK_CHANNEL_ID`, `THUEAPIBANK_ACB_API_TOKEN` và `THUEAPIBANK_MOMO_AMOUNTS=true` cho đúng tài khoản ACB. API phải chạy để đồng bộ lịch sử.

- MoMo chỉ dùng để thanh toán sản phẩm. Nạp ví hỗ trợ VietQR và Binance. QR MoMo đã phát hành cho ví vẫn được đối soát theo thời hạn ban đầu.
- Nếu MoMo làm mất nội dung, bot chỉ tự ghép khi nhận diện được mẫu giao dịch MoMo và đúng một yêu cầu còn hạn có số tiền định danh tương ứng. Bot chọn mức cộng nhỏ nhất còn trống từ 1–99đ, bỏ qua tổng tròn trăm và các mức đã giữ cho QR cũ.
- Chỉ thanh toán một lần và không quét lại QR đã thanh toán. Giao dịch ngân hàng mới phát sinh từ QR đã trả tiền có thể trùng số tiền của người khác sau khi cấp lại. Nếu MoMo bỏ nội dung, ngân hàng không cung cấp đủ thông tin để phân biệt hai trường hợp này.

### Khi có hơn 99 giao dịch cùng giá trong ngày

Từ 18/12/2026, bot có thể cấp lại số tiền đã dùng ngay trong ngày. Ví dụ, nếu đơn 50.001đ đã nhận đủ tiền lúc 09 giờ và ngân hàng cung cấp thời gian chính xác, từ 09 giờ 10 phút bot có thể cấp lại 50.001đ cho yêu cầu thứ 100. Nếu hệ thống ghi nhận đủ tiền muộn hơn, thời gian chờ cũng lùi tương ứng.

| Tình trạng của mức tiền | Khi nào có thể cấp lại |
|---|---|
| Đơn đã trả đủ hoặc ví đã được cộng, có mã tham chiếu hợp lệ và giờ ngân hàng đến giây | Sau ít nhất 10 phút kể từ khi cả giao dịch và việc ghi nhận đủ tiền đã hoàn tất. Với đơn trả nhiều lần, kiểm tra từng khoản. |
| Khoản đã ghi nhận chỉ có ngày, thiếu giờ hoặc không xác minh được thời gian | Chờ sang ngày kế tiếp theo giờ Việt Nam và đủ 10 phút sau khi ghi nhận. |
| QR chưa trả, trả thiếu, đã hủy hoặc hết hạn mà chưa tất toán | Tiếp tục giữ mức cũ để tránh ghép nhầm khi khách chuyển muộn. |

Mỗi khách được giữ tối đa 5 mức MoMo chưa trả trong dải 99đ đang xét. Đơn ngân hàng không tính vào giới hạn này. Bot tránh cấp tổng MoMo trùng số tiền của QR ngân hàng có thể gây nhầm lẫn, kể cả QR thanh toán bổ sung. Khi hết mức, hệ thống dừng tạo QR MoMo và để khách chọn chuyển khoản ngân hàng.

### Đối soát khi MoMo bỏ nội dung

- Khi số tiền đã được cấp lại trong ngày, giao dịch mới phải có mã tham chiếu riêng và giờ ngân hàng nằm trong thời hạn QR mới. Nếu ngân hàng chỉ ghi đến giây và không thể xác định giao dịch xảy ra trước hay sau lúc tạo hoặc hết hạn QR, bot để lại cho admin kiểm tra.
- Nếu sao kê chỉ có ngày, bot chỉ tự ghép khi còn đúng một yêu cầu phù hợp và không có lần dùng khác gây nhầm lẫn trong ngày đó. Nếu thiếu cả ngày, bot không dùng giờ nhận webhook để tự ghép theo số tiền. Quy tắc này không ảnh hưởng giao dịch có mã đơn hoặc nội dung nạp ví hợp lệ.
- Thông báo trùng mã đã xử lý không làm bot cộng tiền hoặc giao hàng lần nữa. Nếu webhook đầu tiên thiếu giờ và giao dịch chưa ghép, bản sao kê có giờ đến sau với cùng mã cũng không tự ghép lại.
- Với khoản chưa ghép, mở **Thanh toán** và đối chiếu tài khoản nhận, mã giao dịch, thời gian, số tiền và chứng từ khách gửi trước khi xử lý. Giao dịch đã nạp ví có ID Telegram của người nhận và không thể ghép tiếp vào đơn. Các giao dịch đã ghi nhận trước khi cập nhật không được tự động xử lý lại.

## Vận hành checkout VietQR trên website

1. Đồng bộ schema bằng `npm run db:push` và chạy lại API. Trong chat riêng với bot, bấm **Mua ngay**, chọn số lượng và quét mã VietQR trong chat. Website khách dùng `/shop/<bot_id>`, không cần đăng nhập admin. Khi triển khai trên tên miền cửa hàng riêng, phục vụ trang này bằng Vite build với SPA fallback và chuyển tiếp `/api/shop/*` đến Nest API.
2. Vào **Thanh toán → Thanh toán nội địa** trong admin. Chọn bot có username và đang hoạt động, sau đó thêm tài khoản đã kết nối SePay. Điền tên ngân hàng đúng theo trường `gateway` của SePay. Khi thu qua VA chính thức, điền số VA nhận được ở `subAccount`. Dùng tài khoản hoặc VA hỗ trợ webhook với nội dung chuyển khoản tự do.
3. Trên SePay, tạo webhook cho tài khoản hoặc VA tương ứng. Dùng URL HTTPS hiển thị trong admin với đường dẫn `/api/payments/sepay/<channel_id>`, chọn JSON và HMAC-SHA256, dùng cùng khóa ký đã lưu trong admin. Bật gửi lại khi lỗi và để trống bộ lọc mã thanh toán để nhận cả giao dịch sai nội dung. Nếu bật nhận diện mã trên SePay, dùng tiền tố đã lưu và hậu tố đúng 14 ký tự, loại số và chữ. [Hướng dẫn webhook SePay](https://developer.sepay.vn/vi/sepay-webhooks/tao-webhook) · [Cấu trúc mã thanh toán](https://developer.sepay.vn/vi/sepay-webhooks/cau-hinh-ma-thanh-toan)
4. Bật tài khoản ở admin và thử đầy đủ luồng với **SePay Test mode**. Mở website, tạo đơn, xác nhận Telegram, rồi tạo giao dịch mô phỏng đúng mã đơn. Kiểm tra giao dịch đã khớp trong admin và tin giao hàng trong Telegram. Trang **Thanh toán → Cài đặt chung** đặt thời hạn hóa đơn và giữ hàng cho đơn mới. Nếu chưa lưu thời hạn riêng cho bot, hệ thống dùng `ORDER_RESERVE_MINUTES` trong phạm vi 1–60 phút. Khách chuyển thiếu lần đầu trong hạn được thêm 5 phút. [Mô phỏng giao dịch SePay](https://developer.sepay.vn/vi/tien-ich-khac/test-mode/mo-phong-giao-dich)
5. Giao dịch thiếu, dư, trùng và chưa khớp hiển thị trong admin. Với khoản chưa gán, người có quyền kế toán có thể ghép vào đơn VietQR cùng tài khoản nhận và ghi lý do. Đơn đã nhận đủ tiền nhưng chưa có hàng có thể cấp lại từ chi tiết đơn sau khi nạp kho. Khi đổi tài khoản nhận, giữ webhook của tài khoản cũ để xử lý các giao dịch đến sau.

Khi cần bổ sung giao dịch SePay bị lỡ, gửi lại từ nhật ký SePay. Hoàn tiền và chốt kỳ đối soát ở các mục sau là phần thiết kế nghiệp vụ.

### Chọn nguồn thanh toán nội địa

- **Ngân hàng** nhận tiền VietQR trực tiếp. Kế toán mở **Ghi giao dịch** trên đúng tài khoản và nhập mã tham chiếu, số tiền, thời điểm cùng nội dung trên sao kê. Hệ thống khớp mã đơn nếu tìm được một đơn phù hợp. **Kiểm tra mã QR** chỉ mở ảnh QR để kiểm tra thông tin nhận tiền.
- **SePay** dùng webhook HMAC-SHA256 theo các bước trên.
- **Pay2s** dùng webhook giao dịch JSON với token Bearer và URL `/api/payments/pay2s/<channel_id>`. Tên ngân hàng phải khớp trường `gateway`. [Tài liệu Pay2s](https://developer.pay2s.vn/docs/webhook/tai-lieu-ky-thuat/)
- **ThueApiBank** dùng webhook JSON với khóa trong header `signature` và URL `/api/payments/thueapibank/<channel_id>`. Gắn từng URL với đúng tài khoản trong trang Webhooks. [Tài liệu ThueApiBank](https://docs.thueapibank.vn/webhook-ngan-hang)

Mỗi bot dùng một tài khoản để phát hành hóa đơn mới. Khi đổi phương thức, giữ cấu hình webhook cũ hoặc ghi sao kê trên đúng tài khoản cũ để đối soát các hóa đơn đã phát hành.

Trong mô hình bán tài khoản số tự động theo giá **VND (`đ`)**, rủi ro lớn nhất là **nhận tiền nhưng không nhả tài khoản**, **nhả trùng tài khoản khi webhook lặp**, hoặc **lệch giữa tiền trong ngân hàng với số tài khoản đã xuất khỏi kho**. Tài liệu này tách bạch 3 lớp dữ liệu độc lập: **Giao dịch tiền thực tế** → **Khoản gán vào đơn** → **Dòng xuất kho tài khoản**.

## Tách bạch hai việc: «Nhận tiền thẳng về ngân hàng» và «Đọc biến động để nhả tài khoản»

Một hiểu lầm rất phổ biến khi nhìn màn hình cấu hình thanh toán là nghĩ phải nhập `Tên đăng nhập + Mật khẩu` Internet Banking thì tiền mới chảy về ngân hàng. Thực tế **hai luồng này hoàn toàn độc lập**:

1. **Nhận tiền chảy thẳng về ngân hàng (VietQR NAPAS)**: Chỉ cần 3 thông tin công khai — **`Ngân hàng` (mã BIN)**, **`Số tài khoản`** và **`Chủ tài khoản`** — là hệ thống tự sinh được mã VietQR kèm số tiền chính xác và nội dung mã đơn. Khi khách quét mã, **100% tiền chảy thẳng vào tài khoản ngân hàng của bạn ngay lập tức** (không qua ví trung gian giữ hộ).
2. **Xác nhận tiền đã về để tự động nhả acc (Đối soát biến động số dư)**: Đây mới là bước cần kết nối kỹ thuật để biết giao dịch vừa cộng tiền vào tài khoản.

> [!CAUTION]
> **Không thiết kế cơ chế nhập `Tên đăng nhập + Mật khẩu` Internet Banking (auto-bank scraping)** như kiểu form đăng nhập trực tiếp vào web ngân hàng (ACB / Vietcombank):
> - **Rủi ro bảo mật nghiêm trọng**: Lưu mật khẩu Internet Banking trong cơ sở dữ liệu web tạo điểm lộ chí mạng cho tài khoản ngân hàng nếu máy chủ/khóa mã hóa bị xâm nhập và vi phạm điều khoản sử dụng dịch vụ ngân hàng.
> - **Dễ gãy và dễ bị khóa tài khoản**: Ngân hàng liên tục áp dụng CAPTCHA đăng nhập, Smart OTP, ràng buộc thiết bị và khóa phiên khi phát hiện truy cập tự động bất thường từ IP máy chủ. Hệ thống sẽ không tích hợp các kỹ thuật vượt CAPTCHA hay giả lập đăng nhập ngân hàng.

## Lựa chọn kênh đối soát biến động số dư an toàn (Tiền vẫn về thẳng ngân hàng)

Trong phân hệ **`Thanh toán`** trên Web Admin (`Cài đặt thanh toán`, `Tài khoản ngân hàng`, `SePay`), mỗi `bot_id` được gắn một hoặc nhiều cấu hình nhận tiền theo các phương án chính thống sau:

| Phương án đối soát | Thông tin cần nhập trên Web Admin | Luồng tiền | Độ ổn định & Phù hợp |
|---|---|---|---|
| **1. SePay *(Khuyên dùng số 1 cho P0)*** | `Ngân hàng`, `Số tài khoản` (hoặc tài khoản ảo VA gắn STK chính), `Chủ tài khoản`, `API Key / Webhook Secret` | **Tiền chảy thẳng 100% về STK ngân hàng của bạn ngay lập tức** | **Rất cao** (webhook 1–3 giây, kết nối đối tác chính thức với ACB, MB, TPBank, VPBank, BIDV, VietinBank, OCB, MSB...); **không cần mật khẩu ngân hàng**; bắt được cả ca khách chuyển thiếu/thừa/sai nội dung |
| **2. payOS *(QR động theo đơn)*** | `Client ID`, `API Key`, `Checksum Key` (tài khoản ngân hàng liên kết cấu hình tại cổng) | **Tiền chảy thẳng về tài khoản ngân hàng liên kết** | **Rất cao**, khớp tuyệt đối `orderCode` trên từng đơn, không sợ khách sửa nhầm nội dung chuyển khoản |
| **3. Đọc Email biến động số dư chỉ đọc *(Tùy chọn tự host cho ngân hàng cá nhân như VCB)*** | `Ngân hàng`, `Số tài khoản`, `Chủ tài khoản` + `App Password / OAuth` của **hộp thư riêng chỉ nhận email thông báo giao dịch** từ ngân hàng | **Tiền chảy thẳng 100% về STK ngân hàng của bạn ngay lập tức** | **Trung bình – Khá** (trễ 5–20 giây tùy email ngân hàng), hoàn toàn **chỉ có quyền đọc thông báo tiền vào**, không nắm mật khẩu hay quyền giao dịch Internet Banking |
| **4. Điểm thưởng nội bộ (`POINTS` - P1)** | Không cần cấu hình ngân hàng; trừ trực tiếp số dư điểm trong DB | Nội bộ hệ thống | Khớp tức thì 0 giây; tiện dùng để hoàn nhanh các đơn mệnh giá nhỏ (`2,000đ – 25,000đ`); **không cộng vào `Doanh thu tiền` trên Dashboard** |
| **5. Telegram Stars (`XTR` - Dự phòng tuân thủ)** | Dùng bot token sẵn có (`sendInvoice`, `successful_payment`) | Thanh toán qua Telegram | Tuân thủ chặt chính sách hàng số của Telegram khi cần phương án dự phòng |

> [!TIP]
> **Trải nghiệm cấu hình trên Web Admin đạt đúng mục tiêu vận hành**: Vào `Thanh toán → Tài khoản ngân hàng` (hoặc mục `SePay`) theo `bot_id`, nhập `Ngân hàng`, `Số tài khoản`, `Chủ tài khoản` và dán `Webhook Secret` của SePay (1 lần duy nhất) → bấm `Kiểm tra kết nối` → bật kích hoạt. Khách quét VietQR, tiền về thẳng ngân hàng ngay lập tức và Bot nhả tài khoản sau 1–3 giây.

## Quy tắc xác nhận tiền và chống xuất trùng kho

1. **Xác thực nguồn webhook**: Kiểm tra chữ ký HMAC (payOS) hoặc API Key / IP allowlist + đối chiếu lại qua API chi tiết giao dịch (SePay) trước khi chấp nhận dữ liệu.
2. **Lưu bền vững & chống lặp (`Idempotency`)**: Ghi sự kiện vào bảng `payment_transactions` với khóa duy nhất `(provider, provider_tx_id)` trước khi trả HTTP `200 OK`. Webhook gửi lặp nhiều lần cho cùng một giao dịch ngân hàng chỉ tạo **1 bản ghi tiền** và không bao giờ kích hoạt giao hàng lần hai.
3. **Điều kiện tự động nhả tài khoản ngay trong P0**:
   - Giao dịch là chiều tiền vào (`IN`), đơn vị `VND`.
   - Tách được `order_code` khớp duy nhất với một đơn hàng của đúng `bot_id`.
   - Tổng tiền hợp lệ gán cho đơn **đủ 100% `total_vnd`** của đơn (`paid_amount == total_vnd` hoặc `paid_amount > total_vnd` theo quy tắc tách phần dư bên dưới).
   - Đơn đang ở trạng thái `PENDING_PAYMENT` và vẫn còn giữ đúng `Q` dòng tài khoản ở trạng thái `RESERVED`.
4. **Giao dịch cơ sở dữ liệu nguyên tử (`ACID`)**: Ghi bản ghi `payment_allocations`, đổi trạng thái đơn sang `DELIVERED`/`PAID`, chuyển `Q` dòng từ `RESERVED` sang `SOLD` và đẩy tin nhắn trả hàng vào `job_outbox` **trong cùng một DB transaction**, khóa theo `orders.id` (`FOR UPDATE`).
5. **Chống tranh chấp giữa Webhook tiền về và Cron hết hạn giữ kho**: Cả luồng xử lý thanh toán và luồng thu hồi đơn quá hạn (`reserved_until < now()`) đều phải khóa dòng `orders` trước khi chạm vào `product_accounts`. Bên nào lấy khóa sau phải đọc lại trạng thái mới nhất của đơn.

## Xử lý các trường hợp ngoại lệ

| Tình huống thực tế | Hành vi tự động của hệ thống | Cách vận hành / kế toán xử lý đóng ca |
|---|---|---|
| **1. Tiền về trễ sau khi đơn hết hạn** *(kho `Đang giữ` đã nhả về `Còn lại`)* | Ghi nhận tiền thật. Kiểm tra ngay trong transaction: nếu sản phẩm vẫn đang bật và còn đủ `Q` dòng `AVAILABLE` thì **khóa bù `Q` dòng mới, giao tự động luôn** và ghi log `Khớp trễ tự bù`. Nếu kho đã hết (`AVAILABLE < Q`), chuyển đơn sang `Ngoại lệ thiếu kho`, báo khách trên bot *«Đã nhận tiền, shop đang bổ sung tài khoản»* và bắn cảnh báo đỏ | Vận hành nạp thêm kho để phát giao bù cho đơn, hoặc Kế toán hoàn tiền / hoàn điểm theo yêu cầu khách |
| **2. Khách chuyển thiếu tiền** *(ví dụ đơn `45,000đ`, chuyển `40,000đ`)* | Ghi nhận `+40,000đ` gắn tạm với đơn ở trạng thái `Thanh toán thiếu`, **tuyệt đối chưa nhả tài khoản**, gia hạn giữ kho thêm một khoảng đệm ngắn và nhắn khách số tiền còn thiếu (`5,000đ`) cùng mã nội dung | Nếu khách chuyển bù đủ `5,000đ` trong hạn đệm → tổng gán đạt `45,000đ` → tự động giao hàng. Nếu quá hạn không bù → nhả kho `RESERVED` về `AVAILABLE`, treo `40,000đ` ở khoản thu chờ hoàn/quy đổi |
| **3. Khách chuyển thừa tiền** *(ví dụ đơn `25,000đ`, chuyển `30,000đ`)* | Nếu đơn còn giữ kho hợp lệ: gán đúng `25,000đ` vào đơn để **giao tài khoản ngay cho khách không phải chờ**, đồng thời tách `5,000đ` vào khoản `Thu dư chưa gán` kèm cảnh báo | Kế toán hoàn lại `5,000đ` hoặc cộng điểm thưởng (khi bật P1) sau khi xác nhận với khách |
| **4. Khách chuyển khoản 2 lần cùng mã đơn** | Giao dịch đầu tiên hoàn tất đơn và xuất `Q` tài khoản. Giao dịch thứ hai (khác `provider_tx_id`) ghi nhận vào `Thu trùng chưa gán`, không xuất thêm kho | Kế toán kiểm tra sao kê và hoàn khoản thu trùng (hoặc gán sang đơn mới do khách tạo nếu khách xác nhận mua thêm) |
| **5. Chuyển sai hoặc quên ghi mã đơn** | Tiền vào bảng `Giao dịch chưa khớp (Unmatched)`, bắn thông báo về Web Admin. Khách bấm «Tôi đã chuyển khoản» hoặc gửi biên lai trên bot sẽ tạo yêu cầu tra soát đính kèm mã đơn | Kế toán đối chiếu số tiền, giờ giao dịch, tên/số tài khoản đối ứng trên sao kê để bấm **Ghép thủ công vào đơn** (bắt buộc nhập lý do + lưu người thao tác) |
| **6. Webhook ngân hàng bị đứt quãng** | Worker đối soát định kỳ gọi API lịch sử giao dịch của cổng (SePay/payOS) quét lùi cửa sổ chồng lấn (ví dụ 30 phút gần nhất) để tự kéo bù các giao dịch bị rớt webhook | Tự động khớp như webhook thường nếu đơn còn giữ kho; nếu đơn đã hết hạn thì đi theo quy tắc số 1 |

## Quy trình hoàn tiền và xử lý tài khoản sau hoàn

- **Nguyên tắc phân quyền & trần hoàn**: Tổng số tiền hoàn của một giao dịch gốc không bao giờ vượt quá số tiền thực nhận của giao dịch đó (`SUM(refunds) <= transaction.amount_vnd`). Yêu cầu hoàn phải ghi rõ: hoàn từ **doanh thu đơn** hay hoàn từ **khoản thu treo chưa gán**.
- **Thực thi hoàn VND**: Do chuyển khoản VietQR vào tài khoản ngân hàng không tự động đảo chiều qua API như thẻ quốc tế, quy trình gồm 2 bước: (1) Tạo phiếu hoàn trên Admin → (2) Chuyển khoản hoàn qua ngân hàng (hoặc quy đổi sang Điểm thưởng) và nhập `Mã giao dịch hoàn (UNC/FT)` để xác nhận `Đã hoàn`.
- **Cách ly tài khoản đã lộ**: Một khi dòng tài khoản (`user:pass`) đã gửi ra khung chat Telegram của khách, dù đơn được hoàn tiền, dòng tài khoản đó phải chuyển sang **`DEFECTIVE` (Cách ly)** — **cấm tự động đưa về `Còn lại`**, trừ khi quản trị viên đã đổi mật khẩu gốc và xác nhận nạp lại thủ công.

## Đối soát hai chiều: Tiền và Kho

Cuối mỗi ngày (theo kỳ `00:00:00` → `24:00:00` giờ `Asia/Ho_Chi_Minh`), hệ thống lập phiên đối soát tự động cho từng bot/tài khoản nhận tiền với **2 phương trình kiểm soát bắt buộc khớp bằng 0**:

### 1. Phương trình đối soát Tiền (VND)

$$\text{Tổng tiền thực vào sao kê kỳ} = \text{Tiền gán cho đơn đủ tiền} + \text{Tiền thu treo chưa gán (thiếu / dư / trùng / sai nội dung)}$$

$$\text{Doanh thu ròng vận hành kỳ} = \text{Doanh thu tiền đơn đủ tiền trong kỳ} - \text{Hoàn tiền thuộc phần doanh thu đơn trong kỳ}$$

### 2. Phương trình đối soát Kho tài khoản (theo từng sản phẩm kho 1-1)

$$\text{Tổng nạp lũy kế} - \text{Xoá hợp lệ (chưa bán)} = \text{Còn lại} + \text{Đang giữ} + \text{Đã bán thương mại} + \text{Đã xuất bảo hành} + \text{Lỗi/Cách ly}$$

$$\sum \text{Số lượng } Q \text{ của các đơn đã thanh toán} = \text{Số dòng Đã bán thương mại đang sống} + \text{Số dòng gốc đã chuyển sang Lỗi/Cách ly sau khi bán}$$

Mọi sai lệch dù chỉ `1đ` hoặc `1 dòng tài khoản` đều khóa nút **Chốt kỳ tự động** và đẩy sang danh sách ngoại lệ bắt buộc có người giải trình.

## Bộ số mẫu kiểm tra chéo (Tiền và Kho)

Giả lập kiểm thử cho `bot_id = 60` với hai sản phẩm kho 1-1:
- **SP 3211** (`45,000đ`), tồn đầu `D1` = **10** tài khoản `Còn lại`.
- **SP 3207** (`25,000đ`), tồn đầu `D1` = **5** tài khoản `Còn lại`.

### Bảng sự kiện giao dịch và bảo hành qua 2 ngày (`D1`, `D2`)

| Mã sự kiện | Đơn | Kỳ | Biến động VND | Biến động Kho | Kết quả xử lý của hệ thống |
|---|---|---:|---:|---|---|
| `GD01` | `ORD-01` (`1 × 3211`) | D1 | `+45,000` | `-1` SP 3211 (`SOLD`) | Khớp đủ tiền, giao 1 tài khoản dù webhook gửi lặp 2 lần |
| `GD02` | `ORD-02` (`2 × 3207`) | D1 | `+50,000` | `-2` SP 3207 (`SOLD`) | Khớp đủ tiền, giao 2 tài khoản |
| `GD03` | `ORD-02` *(chuyển trùng)* | D1 | `+50,000` | `0` | Khoản thu thứ 2 khác mã FT → vào **Thu treo chưa gán**, không xuất thêm kho |
| `GD04` | `ORD-03` (`1 × 3211`) | D1 | `+40,000` | `0` *(hết hạn nhả giữ)* | Khách chuyển thiếu `5,000đ`, quá hạn không bù → nhả kho giữ về `Còn lại`, treo `+40,000đ` |
| `GD05` | `ORD-04` (`1 × 3207`) | D1 | `+30,000` | `-1` SP 3207 (`SOLD`) | Khách chuyển dư `5,000đ` → gán `25,000đ` giao đơn ngay, tách `+5,000đ` vào **Thu treo chưa gán** |
| `GD06` | *(Sai nội dung)* | D1 | `+25,000` | `0` | Không khớp mã đơn → vào **Thu treo chưa gán (`Unmatched`)** |
| `BH01` | `ORD-01` *(đổi `BH2D`)* | D2 | `0` | `-1` SP 3211 (`WARRANTY`) | Đánh dấu dòng cũ của `ORD-01` thành `DEFECTIVE`, rút 1 dòng `Còn lại` cấp đổi bảo hành |
| `GD07` | `ORD-02` *(hoàn trùng)* | D2 | `−50,000` | `0` | Hoàn trả khoản thu trùng `GD03` (giảm tiền treo, không giảm doanh thu đơn) |
| `GD08` | `ORD-04` *(hoàn đơn + dư)* | D2 | `−30,000` | Cách ly 1 dòng `ORD-04` | Hoàn `25,000đ` doanh thu đơn `ORD-04` + `5,000đ` tiền dư `GD05`; dòng tài khoản cũ sang `DEFECTIVE` |

### Kết quả kiểm chứng bắt buộc phải khớp trên hệ thống

- **Cuối ngày D1**:
  - **Tổng tiền thực vào sao kê**: `45,000 + 50,000 + 50,000 + 40,000 + 30,000 + 25,000 = 240,000đ`.
  - **Dashboard D1**: Doanh thu tiền = **`120,000đ`** (`ORD-01` + `ORD-02` + `ORD-04`), số đơn tính doanh thu = **`3 đơn`**, giá trị đơn trung bình = **`40,000đ`**.
  - **Tiền treo chưa gán cuối D1**: `50,000 (GD03) + 40,000 (GD04) + 5,000 (GD05) + 25,000 (GD06) = 120,000đ` (`120,000 + 120,000 = 240,000đ` khớp sao kê).
  - **Tồn kho cuối D1**: **SP 3211** còn **`9`** (`Đã bán = 1`, `Tổng = 10`); **SP 3207** còn **`2`** (`Đã bán = 3`, `Tổng = 5`). Tổng suất đơn đủ tiền = `1 + 2 + 1 = 4` dòng = tổng `Đã bán`.
- **Cuối ngày D2** *(giả sử D2 chưa phát sinh đơn mua mới)*:
  - **Tổng chi hoàn sao kê D2**: **`80,000đ`**, gồm **`25,000đ`** hoàn doanh thu đơn (`ORD-04`) và **`55,000đ`** hoàn tiền treo chưa gán (`50,000đ GD03 + 5,000đ GD05`).
  - **Doanh thu ròng vận hành lũy kế (D1 + D2)**: `120,000đ − 25,000đ = 95,000đ`.
  - **Tiền treo chưa gán còn lại cuối D2**: `120,000đ − 55,000đ = 65,000đ` (đúng bằng `40,000đ GD04 + 25,000đ GD06`).
  - **Tiền ròng ngân hàng lũy kế (D1 + D2)**: `240,000đ − 80,000đ = 160,000đ = 95,000đ (doanh thu ròng) + 65,000đ (tiền treo còn lại)`.
  - **Tồn kho cuối D2**:
    - **SP 3211** (`Tổng = 10`): `Còn lại = 8`, `Đang giữ = 0`, `Đã bán đang hiệu lực = 0`, `Đã xuất bảo hành = 1`, `Lỗi/Cách ly = 1` (`8 + 0 + 0 + 1 + 1 = 10`).
    - **SP 3207** (`Tổng = 5`): `Còn lại = 2`, `Đang giữ = 0`, `Đã bán đang hiệu lực = 2` (`ORD-02`), `Lỗi/Cách ly sau hoàn = 1` (`ORD-04`) (`2 + 0 + 2 + 1 = 5`).
# Phụ lục triển khai thanh toán Binance

Phần này bổ sung trạng thái đang chạy sau đợt rà soát bảo mật. Kiểm tra mã qua Binance API luôn bật cho mọi thanh toán Binance. Hệ thống hỗ trợ Binance UID, BEP20, TRC20 và ERC20, đồng thời kiểm tra ownership và network trước khi tạo hóa đơn.

Đối soát lịch sử Binance dùng phân trang và fail-closed khi dữ liệu không đầy đủ. Receipt mơ hồ được chuyển sang xử lý admin bằng mã đơn. Payment đã xác minh nhưng hết hạn hoặc hết hàng được lưu `EXCEPTION` và không tự giao hàng. Retry giao hàng và hoàn tiền có chống chạy đua. Hoàn tiền Binance hiện chỉ ghi nhận audit gồm số tiền USDT và phương thức, không tự chuyển tiền on-chain.

Chi tiết và giới hạn kiểm thử xem tại [đánh giá Binance Pay](06-danh-gia-binance-pay.md).
