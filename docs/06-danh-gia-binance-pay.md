# Nhận USDT qua Binance ID, BEP20, TRC20 và ERC20

**Kiểm tra mã qua Binance API luôn bật.** Shop nhập mã giao dịch trong Web Admin. Máy chủ chỉ xác nhận đơn và giao hàng sau khi tìm được khoản thu phù hợp. Không có chế độ xác nhận thủ công, tác vụ quét nền hoặc tự ghép đơn dựa trên số tiền. Cổng nhận USDT vẫn có công tắc riêng theo bot.

**Phạm vi sử dụng.** [Telegram yêu cầu Stars cho hàng hóa và dịch vụ số trong bot và Mini App](https://core.telegram.org/bots/payments-stars). Dự án có [bán tài khoản số](01-nghiep-vu.md), nên giữ USDT tắt cho các giao dịch này. Đây là cài đặt theo bot, không tự lọc loại sản phẩm. Chỉ dùng khi kênh, mặt hàng, tài khoản nhận và quy định tại nơi kinh doanh cho phép.

## Cài đặt

1. Khi nâng cấp cơ sở dữ liệu PostgreSQL hiện có, chạy `node scripts/with-env.mjs npx prisma db execute --schema apps/api/prisma/schema.prisma --file apps/api/prisma/add-binance.sql` ở thư mục gốc. Tệp chỉ thêm hai giá trị enum. Bản cài mới dùng schema Prisma đã cập nhật. Dừng tiến trình API đang giữ thư viện Prisma trên Windows trước khi chạy `npm run db:generate`, sau đó build và khởi động lại ứng dụng.
2. Chủ bot hoặc Super Admin chọn đúng bot, vào **Thanh toán → Thanh toán quốc tế → Kiểm tra mã qua Binance API**. Dùng trang quản trị qua HTTPS hoặc localhost. Nhập **API Key** và **Secret Key** loại HMAC của tài khoản Binance nhận tiền. Chỉ cấp quyền đọc, giới hạn IP máy chủ nếu có thể. Không gửi khóa qua chat.
3. Bấm **Kiểm tra và lưu khóa**. Máy chủ gọi [Get API Key Permission](https://developers.binance.com/docs/wallet/account/api-key-permission) để kiểm tra kết nối và quyền đọc. Khóa có quyền giao dịch, chuyển hoặc rút tiền sẽ bị từ chối. Khi hợp lệ, cặp khóa được mã hóa bằng AES-256-GCM với `APP_ENCRYPTION_KEY` và lưu theo bot. Không cần khởi động lại API. Để trống cả hai ô và bấm lại để thử kết nối đang dùng. Nếu thay khóa thất bại, khóa đã lưu vẫn được giữ nguyên.
4. Nhập tỷ giá VND cho 1 USDT và chọn phương thức nhận. Kiểm tra UID và từng địa chỉ nạp thuộc đúng tài khoản Binance kết nối. Ví ngoài Binance không được hỗ trợ. Bật **USDT / Binance** và bấm **Lưu cài đặt** cho giao dịch đủ điều kiện. Bot ẩn USDT khi thiếu khóa hoặc không giải mã được. Kiểm tra quyền đọc thành công chưa đảm bảo UID và địa chỉ nhận đã đúng.
5. Nếu cấu hình từ máy chủ, đặt `BINANCE_API_KEY_123` và `BINANCE_API_SECRET_123` trong môi trường backend, thay `123` bằng ID bot nội bộ trong `bot_id`, rồi khởi động lại API. Khóa đã lưu qua Web Admin được ưu tiên. Khi không giải mã được khóa đã lưu, hệ thống dừng xác nhận và không tự chuyển sang tài khoản khác.
6. Đơn Binance đang chờ vẫn phải xác minh dù cấu hình cũ từng cho phép xác nhận thủ công. Đơn quá cũ thiếu phương thức nhận cần kiểm tra riêng với khách, không xác nhận thu tiền bằng nút thủ công.

## Bốn lựa chọn nhận USDT

| Khách chọn | Thông tin nhận | Nguồn kiểm tra khi tiền về Binance |
|---|---|---|
| Binance ID | UID tài khoản Binance của người nhận, kèm tên để kiểm tra | Lịch sử Binance Pay, đối chiếu giao dịch nhận và `transactionId` |
| USDT · BEP20 | Địa chỉ nạp trên BNB Smart Chain, mã mạng `BSC` | Lịch sử nạp USDT, khớp mạng `BSC` |
| USDT · TRC20 | Địa chỉ nạp trên TRON, mã mạng `TRX` | Lịch sử nạp USDT, khớp mạng `TRX` |
| USDT · ERC20 | Địa chỉ nạp trên Ethereum, mã mạng `ETH` | Lịch sử nạp USDT, khớp mạng `ETH` |

[Binance ngừng hỗ trợ Pay ID từ 01/01/2025](https://www.binance.com/en/support/announcement/detail/30b04a8d8c7b4d51a974c6ba094f2f92). [Binance ID vẫn dùng được để nhận tiền](https://www.binance.com/en/support/faq/detail/c92c2a2daf5a457cb1adc08c4ad8315c). Không tự gán giá trị cũ của `binancePayId` thành UID khi chưa xác nhận. Theo [hướng dẫn nạp của Binance](https://www.binance.com/en/support/faq/detail/115003764971), mạng gửi và mạng nhận phải trùng nhau. BEP20 và ERC20 có thể cùng dùng địa chỉ dạng `0x…`, vì vậy không suy ra mạng từ địa chỉ.

## Nạp ví trên Telegram

Với cơ sở dữ liệu đã có bảng `wallet_deposits`, chạy `node scripts/with-env.mjs npx prisma db execute --schema apps/api/prisma/schema.prisma --file apps/api/prisma/add-binance-wallet-deposits.sql`, tạo lại Prisma Client bằng `npm run db:generate` rồi build và khởi động lại API. Cài mới dùng schema Prisma hiện tại.

1. Trong chat riêng, khách mở **Nạp tiền → Binance / USDT**. Bot chỉ hiện các cách nhận đang bật trong ba lựa chọn Binance ID, BEP20, TRC20. ERC20 chỉ dành cho đơn hàng.
2. Khách nhập số tiền muốn nạp bằng VND trong chat. Bot kiểm tra nơi nhận qua Binance API, chốt tỷ giá và hạn chuyển tiền rồi gửi số USDT cùng UID hoặc QR địa chỉ ví. Khách phải chọn đúng mạng và kiểm tra số USDT thực nhận sau phí.
3. Khách bấm **Gửi mã giao dịch Binance** hoặc **Gửi TxID** trên tin nhắn nạp ví và gửi đúng mã. Có thể bấm lại để sửa mã trước khi shop xác nhận. Shop chưa cộng ví ở bước này.
4. Chủ bot hoặc kế toán vào **Thanh toán quốc tế → Nạp ví USDT chờ đối soát**. Chọn **Đối soát**, xác minh người chuyển với khách, nhập lại ID Telegram rồi bấm **Kiểm tra Binance và cộng ví**. TxID công khai không chứng minh ai đã chuyển tiền.
5. Hệ thống kiểm tra giao dịch theo thông tin đã chốt. Thời điểm chuyển phải nằm trong hạn, shop có thể đối soát sau đó. Khi khớp, hệ thống ghi nhận thanh toán, cộng số dư VND và gửi thông báo cho khách. Mã đã dùng cho đơn hàng hoặc yêu cầu nạp khác không thể dùng lại.

## Đối soát một đơn

1. Khách chọn **Binance / USDT** rồi chọn một cách chuyển. Bot chỉ giữ hàng sau khi khách chọn phương thức cụ thể. Số USDT được làm tròn lên đến 0,01 USDT. Ví dụ 27.501 VND với tỷ giá 25.000 thành 1,11 USDT. Đơn lưu nơi nhận, tỷ giá, số tiền, cách xác minh và thời hạn. Đổi cấu hình không thay đổi đơn đã tạo.
2. Với ví, QR chỉ mã hóa địa chỉ. Khách tự chọn đúng mạng, kiểm tra số thực nhận sau phí và gửi TxID qua nút trên hóa đơn. Với UID, khách gửi mã giao dịch nội bộ. Tin nhắn tạo yêu cầu hỗ trợ gắn với đơn. Mã do khách gửi chưa chứng minh danh tính người trả.
3. Chủ bot hoặc kế toán mở **Đơn hàng → Chi tiết**, kiểm tra người gửi và nhập mã giao dịch. Ảnh chụp hoặc TxID công khai không đủ để xác nhận người mua.
4. Nút **Kiểm tra và giao hàng** gọi `POST /api/admin/orders/:id/confirm-binance` với trường `reference`. Máy chủ kiểm tra khoản thu theo thông tin trên đơn. Không có tác vụ tự động quét nền. Nếu đọc API lỗi hoặc không khớp, đơn không được đánh dấu đã trả. Không tự chuyển sang xác nhận thủ công khi API lỗi.
5. Khi xác nhận thành công, hệ thống khóa đơn, ghi mã giao dịch duy nhất theo phương thức trên toàn hệ thống, phân bổ VND theo giá đã chốt, ghi nhật ký và tạo tác vụ giao hàng trong cùng giao dịch PostgreSQL. Hai xác nhận đồng thời chỉ được giao một lần. Đơn hủy, hết hạn, khoản chuyển thiếu/thừa hoặc còn chờ ghi có cần xử lý riêng với khách. Hủy đơn không hoàn lại USDT.

## Giới hạn kiểm tra qua API

- [Lịch sử Binance Pay](https://developers.binance.com/docs/pay/rest-api) dùng `GET /sapi/v1/pay/transactions`. Chỉ xét tối đa 100 giao dịch trả về từ thời điểm tạo đơn đến lúc kiểm tra, loại C2C hoặc PAY, đúng UID nhận và mã giao dịch, số USDT dương khớp chính xác. Tài khoản có lưu lượng cao có thể không tìm thấy giao dịch trong cửa sổ này.
- [Lịch sử nạp](https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/capital) dùng `GET /sapi/v1/capital/deposit/hisrec` với USDT và TxID. Chỉ chấp nhận đúng một bản ghi khớp địa chỉ, mạng, thời gian, số tiền, `status=1`, `travelRuleStatus=0` và không có tag. Không hỗ trợ nhiều khoản nạp trong một TxID trên cùng mạng.
- Với giao dịch đã thanh toán nhưng đơn hết hạn trước khi shop xác nhận, kiểm tra tài khoản nhận và xử lý hỗ trợ riêng. Không yêu cầu khách gửi lại. Chưa có luồng tự động hoàn tiền USDT.

---

# Phụ lục nghiên cứu Binance Pay Merchant cho web (chưa triển khai)

**Khuyến nghị** — Dùng Telegram Stars cho sản phẩm số bán trong bot. Chỉ xem xét Binance Pay Merchant cho giao dịch phát sinh độc lập trên web sau khi xác minh điều kiện của bên nhận tiền. Đây là đề xuất kỹ thuật, chưa có kết nối Merchant hay giao dịch thật.

## 1. Quyết định theo kênh bán

| Kênh | Hiện trạng trong dự án | Hướng xử lý |
|---|---|---|
| Bot Telegram bán tài khoản và sản phẩm số | Đã có lựa chọn theo UID hoặc mạng cho bot được phép. | Đối với hàng số trong Telegram, sử dụng Stars với `XTR`. |
| Cửa hàng web `/shop/:botId` | [ShopService](../apps/api/src/modules/payments/shop.service.ts) yêu cầu kênh nội địa, liên kết tài khoản Telegram và hỗ trợ tiếp tục hóa đơn đã tạo trong bot. | Nếu đủ điều kiện, thử nghiệm với đơn khởi tạo độc lập trên web, gắn đúng phiên và đúng bên bán. Không chuyển đơn hàng số trong bot sang web để thanh toán bằng USDT. |
| Gói dịch vụ của nền tảng trên Web Admin | [AccountSubscriptionPage](../apps/web/src/pages/AccountSubscriptionPage.tsx) dùng `DEMO_TRC20_ADDRESS` và tỷ giá cố định 25.500 VND. [AccountService](../apps/api/src/modules/account/account.service.ts) giới hạn đổi gói cho Super Admin và chỉ ghi phương thức vào nhật ký. | **Không chuyển tiền vào QR demo.** Nếu bán gói tự phục vụ, tạo hóa đơn riêng cho tài khoản quản trị và kích hoạt một lần sau đối soát. Giữ nguyên phân quyền thao tác quản trị. |

[Telegram quy định về hàng hóa số](https://core.telegram.org/bots/payments-stars) yêu cầu Stars cho giao dịch trong bot hoặc Mini App, kể cả khi chủ shop có website khác. Cần đánh giá riêng nguồn tạo đơn và trải nghiệm mua hàng của web hiện tại vì có liên kết với bot.

## 2. Điều kiện trước khi tích hợp thật

- Xác định ai nhận tiền từng đơn. Nền tảng thu phí dịch vụ của chính mình và từng shop thu tiền bán hàng là hai trường hợp riêng. Nếu thu hộ nhiều shop, xác minh mô hình đối tác và `subMerchantId` với Binance trước khi dùng chung tài khoản.
- [Hướng dẫn đăng ký Merchant](https://www.binance.com/en/support/faq/detail/7a49148912214defa816f14ee51b9f9f) yêu cầu tài khoản tổ chức và xác minh. [Danh sách hạn chế Merchant B2C](https://www.binance.com/en/support/faq/detail/942c5c12e00b494e9bc3e2ab31f7da19) có Việt Nam. Vì API thu tiền thuộc C2B, cần xác nhận trực tiếp với Binance về quốc gia đăng ký, ngành hàng, quyền nhận USDT và mô hình nhiều shop. Nếu vận hành tại Việt Nam, cần kiểm tra thêm quy định áp dụng cho việc nhận USDT để bán hàng trước khi mở thanh toán thật.
- [Khóa Merchant](https://developers.binance.com/en/docs/products/binance-pay-merchant/authentication) gồm API identity key và secret key do Merchant Portal cấp. Chỉ dùng phía máy chủ. Pay ID, UID và địa chỉ TRC20 hiện có không cấp quyền tạo hóa đơn Merchant.
- [API lịch sử Binance Pay](https://developers.binance.com/docs/pay/rest-api) có mã giao dịch, thời điểm, số tiền và loại tiền. Tài liệu không đảm bảo có mã đơn của shop cho từng khoản chuyển cá nhân. Hai người cùng trả 1,10 USDT có thể bị ghép nhầm nếu chỉ dựa vào số tiền và giờ chuyển. Không dùng cách này để tự giao hàng. Chuyển USDT qua TRC20 cũng là luồng riêng, không sinh webhook đơn Merchant.

## 3. Luồng đề xuất cho đơn web đủ điều kiện

1. **Tạo đơn nội bộ.** Mở rộng `POST /api/shop/:botId/checkout` để chọn phương thức. Backend kiểm tra bot, người mua, giá, hàng và quyền dùng cổng. Dùng lại `createAndReserve`, khóa chống tạo trùng theo phiên và [formatUsdtAmount](../apps/api/src/modules/payments/payment-settings.ts). Chốt VND, tỷ giá, số USDT và hạn giữ hàng trong cùng giao dịch cơ sở dữ liệu. Ví dụ 27.501 VND ở tỷ giá 25.000 cho kết quả 1,11 USDT theo quy tắc hiện tại. Không tính lại lúc nhận tiền.
2. **Tạo hóa đơn Binance sau khi đã lưu đơn.** Gọi [Create Order V3](https://developers.binance.com/en/docs/products/binance-pay-merchant/api-order-create-v3) bằng `POST /binancepay/openapi/v3/order`. Gửi `merchantTradeNo` duy nhất gồm tối đa 32 chữ hoặc số, `env.terminalType` là `WEB` hoặc `WAP`, `goodsDetails`, `currency=USDT`, `orderAmount`, `orderExpireTime` theo `reservedUntil` tính bằng mili giây và `webhookUrl` HTTPS do backend cấu hình. Nếu chỉ cho phép khách trả bằng USDT, đặt thêm `supportPayCurrency=USDT`. Lưu `prepayId` dạng chuỗi và trả `checkoutUrl` hoặc `qrContent` cho đúng phiên. Nếu mất phản hồi, truy vấn mã đã lưu trước khi tạo lại. Không giữ khóa PostgreSQL trong lúc gọi mạng.
3. **Nhận sự kiện.** Thêm `POST /api/webhooks/binance-pay`. [Nest đã giữ raw body](../apps/api/src/main.ts). Xác minh chữ ký trước khi đọc dữ liệu nghiệp vụ. Theo [Order Notification](https://developers.binance.com/en/docs/products/binance-pay-merchant/order-notification), kiểm tra `bizType=PAY`, dùng `bizIdStr` để tránh mất độ chính xác, giải mã trường `data` dạng chuỗi JSON và đối chiếu `merchantTradeNo`. Ghi bền vững sự kiện cùng tác vụ xử lý trước khi trả HTTP 200 với `{"returnCode":"SUCCESS","returnMessage":null}`. Sự kiện trùng đã lưu được trả thành công. Không xác nhận thành công nếu chữ ký sai hoặc lưu thất bại.
4. **Xác nhận với Binance.** Khi nhận `PAY_SUCCESS` hoặc khi tác vụ định kỳ phát hiện đơn thiếu webhook, dùng [Query Order V2](https://developers.binance.com/en/docs/products/binance-pay-merchant/api-order-query-v2) qua `POST /binancepay/openapi/v2/order/query`. Chỉ ghi nhận khi `data.status=PAID`, đúng merchant, mã đơn, `prepayId`, `currency`, `orderAmount` và có `transactionId` chưa dùng cho đơn khác. So sánh số thập phân chính xác. `status=SUCCESS` ở ngoài cùng chỉ cho biết truy vấn thành công. Trang chuyển hướng và nút “đã thanh toán” chỉ được yêu cầu cập nhật trạng thái.
5. **Giao một lần.** Trong một giao dịch PostgreSQL, dùng `lockOrderForPayment`, kiểm tra lại phạm vi bot và trạng thái, ghi giao dịch cùng phân bổ VND theo giá đã chốt, rồi gọi `fulfillPaidOrder` để ghi tác vụ giao hàng vào outbox. Nếu đã thu nhưng thiếu hàng, ghi nhận tiền và chuyển xử lý ngoại lệ. Đơn đã hủy, quá hạn hoặc sai số tiền cần đối soát, không tự giao. Với gói dịch vụ, thay bước giao hàng bằng cập nhật gói và ghi nhận coupon một lần.
6. **Hủy và hết hạn.** Đồng bộ với [Close Order](https://developers.binance.com/en/docs/products/binance-pay-merchant/api-order-close) khi có thể. Yêu cầu đóng được tiếp nhận chưa đảm bảo đơn đã đóng. Xử lý `PAY_CLOSED` và truy vấn lại nếu có xung đột. Không hạ trạng thái đơn đã thanh toán khi sự kiện cũ đến muộn.

## 4. Các thay đổi cần thiết trong mã

| Vị trí | Thay đổi đề xuất |
|---|---|
| [Prisma](../apps/api/prisma/schema.prisma) | Thêm `BINANCE_PAY` vào `PaymentMethod` và `PaymentProvider`. Tạo bảng hóa đơn liên kết đơn, bên nhận, mã giao dịch và số USDT bằng Decimal. Ràng buộc duy nhất cho `merchantTradeNo`, `prepayId` và giao dịch theo merchant. Giữ `PaymentTransaction.amountVnd` để báo cáo. `PaymentChannel` đang bắt buộc thông tin ngân hàng nên tách cấu hình Merchant riêng. |
| [PaymentsModule](../apps/api/src/modules/payments/payments.module.ts) | Tách client Binance, webhook và tác vụ đối soát khỏi bộ đọc sao kê ngân hàng. Lưu bí mật được mã hóa hoặc tham chiếu kho bí mật. Không trả khóa về giao diện, ghi vào snapshot hay nhật ký. |
| [ShopService](../apps/api/src/modules/payments/shop.service.ts) và [ShopPage](../apps/web/src/pages/ShopPage.tsx) | Sửa điều kiện mở shop, tạo phiên, tạo đơn và đọc trạng thái. Hiện `order()` trả về rỗng khi thiếu `paymentChannel`. Giữ truy vấn theo `shop:${tokenHash}`, không dùng đơn Telegram gần nhất làm dự phòng cho Binance. |
| [OrdersService](../apps/api/src/modules/orders/orders.service.ts) | Rà soát `statusOptions`, `confirmManualPayment`, `retryPaidException` và hủy đơn vì đang suy luận từ `paymentChannelId`. Chặn xác nhận tay cho hóa đơn Merchant, giữ khả năng đọc các đơn thủ công cũ. |

### Chữ ký và chứng thư

- [Yêu cầu gửi đi](https://developers.binance.com/en/docs/products/binance-pay-merchant/api-common) dùng host `https://bpay.binanceapi.com`. Ký đúng chuỗi `timestamp\nnonce\nbody\n` bằng HMAC-SHA512 với secret, xuất hex chữ hoa. Gửi đúng nội dung đã ký, nonce ngẫu nhiên 32 ký tự, thời gian mili giây và API identity key trong `BinancePay-Certificate-SN`. Đồng bộ đồng hồ máy chủ.
- [Webhook gửi đến](https://developers.binance.com/en/docs/products/binance-pay-merchant/webhook-common) dùng RSA-SHA256 và chữ ký Base64. Khi Binance bật chứng thư mới, lấy danh sách bằng `POST /binancepay/openapi/certificates-new`, chọn `certPublic` theo `BinancePay-Certificate-SN-New` và xác minh `BinancePay-Signature-New`. Làm mới bộ nhớ đệm ít nhất mỗi ngày, hạn chế truy vấn khi gặp serial lạ. Trước khi chứng thư mới được bật, áp dụng quy trình cũ theo hướng dẫn chuyển đổi. Nếu chữ ký mới có mặt nhưng sai, từ chối ngay.

## 5. Điều kiện nghiệm thu

- Hai bot có đơn cùng số USDT, hai phiên của cùng người mua và hai lần bấm tạo đơn không gây ghép chéo hoặc tạo hai hóa đơn cho một phiên.
- Thử chữ ký sai, nội dung bị đổi một byte, xoay chứng thư, mã dài vượt giới hạn số nguyên JavaScript, sai merchant, sai số tiền và sai tiền tệ.
- Gửi webhook trùng, cho tác vụ truy vấn chạy đồng thời và mô phỏng mất webhook hoặc mất phản hồi tạo đơn. Mỗi khoản thu hợp lệ chỉ tạo một lần phân bổ và một lần giao.
- Kiểm tra khách trả sát hạn, đơn đã hủy, hết kho, hoàn tiền và sự kiện đến sai thứ tự. Xác nhận luồng ngân hàng, ví và dữ liệu đơn cũ không bị ảnh hưởng.
- Các kiểm thử cho luồng UID và ví nằm trong [kiểm tra đơn](../apps/api/src/modules/payments/binance-checkout.spec.ts), [lịch sử giao dịch](../apps/api/src/modules/payments/binance-history.spec.ts) và [kiểm thử tích hợp](../apps/api/src/test/sepay-e2e.spec.ts). Chưa kiểm tra bằng tiền thật.
# Cập nhật triển khai và rà soát bảo mật

> Phần này mô tả hành vi đang được triển khai trong mã nguồn. Các đoạn bên dưới có nhãn "đề xuất" chỉ là hướng phát triển, không phải chức năng đã bật trong hệ thống.

## Trạng thái hiện tại

Hệ thống nhận thanh toán USDT qua bot với các phương thức đích sau:

- Binance UID
- BNB Smart Chain (BEP20)
- TRON (TRC20)
- Ethereum (ERC20)

Kiểm tra mã qua Binance API luôn được bật. API key chỉ có quyền đọc lịch sử giao dịch và số dư cần thiết cho đối soát. Trước khi tạo hóa đơn, hệ thống kiểm tra quyền sở hữu đích nhận tiền và mạng lưới tương ứng. Một địa chỉ hoặc UID không hợp lệ sẽ bị từ chối trước khi tạo hóa đơn.

## Đối soát Binance

- Lịch sử giao dịch được truy vấn theo trang với giới hạn thời gian và số lượng bản ghi rõ ràng.
- Nếu API trả về dữ liệu chưa đầy đủ, lỗi phân trang hoặc không thể xác nhận toàn bộ phạm vi cần kiểm tra, hệ thống đóng thất bại an toàn và không tự xác nhận thanh toán.
- Một receipt khớp nhiều đơn hoặc có dấu hiệu không đủ duy nhất được đánh dấu `AMBIGUOUS`. Admin phải xác nhận bằng mã đơn trước khi giao hàng.
- Payment đã xác minh nhưng đơn hết hạn hoặc hết hàng được giữ ở trạng thái `EXCEPTION`, receipt vẫn được lưu để đối soát. Hệ thống không tự giao hàng trong trường hợp này.
- Retry giao hàng và hoàn tiền có khóa chống chạy đua, tránh giao trùng hoặc tạo nhiều lần xử lý cho cùng một receipt.

Việc xác minh qua Binance API không chuyển tiền tự động. Chức năng hoàn tiền chỉ ghi nhận yêu cầu, phương thức, số tiền USDT và metadata audit. Việc chuyển USDT thực tế phải được thực hiện qua quy trình vận hành được phê duyệt.

## Đối soát thanh toán nội địa và Telegram

- Webhook của provider nội địa được cô lập theo từng batch, vì vậy một bản ghi lỗi không làm mất các bản ghi hợp lệ khác.
- Mã tham chiếu và alias được chuẩn hóa trước khi chống trùng. Một giao dịch ngân hàng không thể được dùng để xác nhận hai provider khác nhau.
- Tin nhắn thanh toán trên Telegram được dọn dẹp có retry. Lỗi dọn dẹp không làm thay đổi trạng thái thanh toán đã xác nhận.
- Giao diện admin hiển thị riêng receipt Binance mơ hồ và hướng dẫn hoàn USDT theo phương thức đã chọn.

## Mã nguồn và kiểm thử

Các điểm chính:

- `apps/api/src/modules/payments/binance-history.ts`
- `apps/api/src/modules/payments/binance-conflicts.ts`
- `apps/api/src/modules/orders/orders.service.ts`
- `apps/api/src/modules/payments/payments.service.ts`
- `apps/api/src/modules/telegram/outbox.worker.ts`
- `apps/api/src/modules/telegram/payment-message.ts`

Đã chạy thành công các nhóm kiểm thử sau:

- API unit tests: 106/106
- Binance tests: 17/17
- Binance checkout tests: 9/9
- API E2E: 62/62
- SePay/Binance E2E: 26/26
- Build API và web
- `git diff --check`

> Các kiểm thử trên dùng mock/local fixture. Chưa thực hiện giao dịch tiền thật trên Binance, vì vậy cần chạy thêm một lần kiểm tra có kiểm soát trên tài khoản sandbox hoặc tài khoản vận hành giới hạn trước khi mở rộng sử dụng.
