# Ma trận nghiệm thu và Điều kiện ra mắt

[Mục lục](../README.md) · [Yêu cầu nghiệp vụ](01-nghiep-vu.md#danh-mục-yêu-cầu) · [Bộ số đối soát](02-thanh-toan-doi-soat.md#bộ-số-mẫu-kiểm-tra-chéo-tiền-và-kho) · [Kiểm chứng kỹ thuật](03-kien-truc.md#kiểm-chứng-kỹ-thuật-trước-khi-mở-bán)

Tài liệu này liệt kê **30 ca nghiệm thu bắt buộc** để kiểm tra toàn bộ luồng Danh mục, Sản phẩm, Kho tài khoản `user:pass`, Thanh toán VietQR, Bảo hành và Đối soát trước khi đưa hệ thống vào chạy tiền thật. Các ca `T01`–`T28` áp dụng cho **P0**, `T29`–`T30` áp dụng khi bật các mô-đun mở rộng **P1/P2**.

## Chuẩn bị môi trường và dữ liệu nghiệm thu

- **Đa bot & Phân quyền**: Tạo tối thiểu 2 bot thử (`bot_id = 60` và `bot_id = 61`), 2 tài khoản khách Telegram, 1 tài khoản Chủ hệ thống, 1 nhân viên Vận hành kho (chỉ có quyền ở `bot_id = 60`) và 1 Kế toán.
- **Danh mục & Sản phẩm mẫu**:
  - Danh mục gốc và danh mục con, có ảnh/icon và thứ tự sắp xếp khác nhau (`0, 1, 2...`).
  - Sản phẩm kho 1-1 còn ít tồn (`Còn lại = 2`), sản phẩm hết hàng nhưng vẫn bật (`Còn lại = 0`, `ON` như mã `3072`), sản phẩm còn tồn nhưng tắt bán (`Còn lại = 18`, `OFF` như mã `3071`), sản phẩm ghim ngôi sao `★` ra menu chính, và sản phẩm kho vô hạn `(Còn ∞)`.
  - Sản phẩm có cấu hình bảo hành `BH2D` (48 giờ) và sản phẩm hết hạn bảo hành để thử luồng ticket.
- **Dữ liệu thanh toán & đối soát**: Bộ sự kiện `GD01`–`GD08` và `BH01` theo đúng [bộ số đối soát mẫu](02-thanh-toan-doi-soat.md#bộ-số-mẫu-kiểm-tra-chéo-tiền-và-kho), cộng kịch bản giao dịch phát sinh sát mốc `23:59:59` giờ `Asia/Ho_Chi_Minh`.

## Nhóm 1: Danh mục, Sản phẩm, Kho tài khoản & Giao diện Bot

| Ca | Kịch bản kiểm thử và kết quả mong đợi | Yêu cầu |
|---|---|---|
| **T01** | Khách gõ `/start` nhiều lần trên cùng một tài khoản Telegram. Menu hiển thị đúng lưới Danh mục theo `Thứ tự sắp xếp` (2–3 cột), các sản phẩm ghim `★` hiện ngay bên dưới kèm giá `đ` và `(Còn N)` / `(Còn ∞)`. Thẻ `Tổng user` và `User mới hôm nay` trên Dashboard chỉ tăng đúng `1` | R01, R03, R04, R05, R06, R10 |
| **T02** | Tạo danh mục cha – con, đổi thứ tự sắp xếp và gạt tắt một danh mục trên `/admin/categories`. Bấm `🔄 Làm mới` trên Bot: danh mục bị tắt biến mất ngay; bấm lại nút cũ trên đoạn chat trước đó nhận thông báo danh mục không còn khả dụng | R04, R05 |
| **T03** | Trên `/admin/products`, lọc theo `Danh mục`, kéo thả đổi thứ tự 3 sản phẩm và bật/tắt ngôi sao `★`. Kiểm tra trên Bot: thứ tự sản phẩm trong danh mục và danh sách ghim ngoài Menu chính cập nhật khớp 100% | R06 |
| **T04** | Kiểm tra 2 trạng thái đặc biệt của sản phẩm: (a) `Còn lại = 0` nhưng công tắc `Bật` → Bot vẫn hiện sản phẩm kèm báo hết hàng và nút đăng ký `🔔 Báo khi có hàng`, khóa tạo đơn; (b) `Còn lại = 18` nhưng công tắc `Tắt` → Bot ẩn hoàn toàn và từ chối đặt mua | R06, R07, R08 |
| **T05** | Kiểm tra sản phẩm chế độ **Kho vô hạn (`∞`)**: hiển thị `(Còn ∞)` trên Bot; sau khi 3 khách mua thành công liên tiếp, cả 3 đều nhận đúng nội dung cấu hình sẵn và sản phẩm vẫn giữ trạng thái `(Còn ∞)` | R06, R07, R12 |
| **T06** | Tại `/admin/products/:id/accounts`, thử **Thêm 1 tài khoản** và **Thêm tài khoản hàng loạt** (có dòng trống, khoảng trắng đầu/cuối, dòng trùng trong lô và dòng trùng với tài khoản `Đã bán` trước đó) khi **bật** «Kiểm tra tài khoản trùng». Hệ thống chỉ thêm dòng mới thực sự, báo đúng số dòng bỏ qua | R07 |
| **T07** | Thử nhập kho khi bật và tắt báo hàng về. Mở `🔔 Thông báo sản phẩm` cho sản phẩm đang bật, kể cả khi tồn kho bằng 0. Thử ba mẫu tin, so sánh bản xem trước với tin riêng và bài đăng kênh. Kiểm tra đúng liên kết sản phẩm, giá bán và tồn kho không đổi. Gửi nhiều đợt cùng lúc và mô phỏng lỗi mạng ở một khách. Chỉ khách đó được tự gửi lại một lần. Đợt sau chờ đợt trước kết thúc, kể cả khi lần gửi lại thất bại. Chặn gửi cho sản phẩm đã ngừng bán. | R08, R15 |
| **T08** | Hai khách bấm xác nhận mua cùng lúc vào sản phẩm chỉ còn `1` tài khoản `Còn lại`, và một khách bấm đúp nút mua 3 lần liên tiếp. Đúng 1 đơn giữ được kho (`Còn lại = 0`, `Đang giữ = 1`), khách bấm đúp nhận lại đúng đơn đang chờ, khách còn lại nhận báo hết hàng | R07, R12 |
| **T09** | Thử Sửa và Xoá dòng tài khoản ở các trạng thái khác nhau tại `/admin/products/:id/accounts`: cho phép sửa/xoá dòng `Còn lại` (4 thẻ số liệu cập nhật đúng công thức `Tổng = Còn lại + Đang giữ + Đã bán`), nhưng từ chối sửa/xoá dòng `Đang giữ` và `Đã bán` cả trên giao diện lẫn khi gọi thẳng API | R07, R16 |

## Nhóm 2: Thanh toán VietQR, Giữ kho, Giao tự động & Đối soát

| Ca | Kịch bản kiểm thử và kết quả mong đợi | Yêu cầu |
|---|---|---|
| **T10** | Đơn hợp lệ nhận webhook VietQR đủ tiền trong hạn giữ kho (`GD01`, `GD02`). Đơn chuyển sang `Hoàn tất`, dòng tài khoản từ `Đang giữ` sang `Đã bán` có ghi `Ngày bán`, Bot gửi ngay `user:pass` đúng số lượng `Q` cho đúng chủ đơn | R07, R12, R15, R18 |
| **T11** | Gửi lặp cùng một webhook thanh toán thành công 5 lần đồng thời và gửi thử 1 webhook sai chữ ký/API key. Webhook sai bị từ chối và tạo cảnh báo hệ thống; 5 webhook hợp lệ lặp chỉ tạo 1 bản ghi giao dịch và xuất kho đúng 1 lần | R02, R12, R18 |
| **T12** | Khách tạo đơn rồi sửa giá sản phẩm hoặc tắt sản phẩm trên Admin trong lúc khách đang chuyển tiền. Đơn đang giữ kho vẫn giữ nguyên mức giá VND đã chụp lúc tạo và giao đúng suất đã giữ nếu tiền về trong hạn | R06, R12 |
| **T13** | Khách tạo đơn giữ kho nhưng không chuyển tiền (hoặc bấm `Huỷ đơn`). Khi quá `reserved_until`, worker tự động chuyển đơn sang `Hết hạn` và trả đủ `Q` tài khoản từ `Đang giữ` về `Còn lại` | R07, R12 |
| **T14** | Tranh chấp biên: Webhook báo đủ tiền đến đúng thời điểm worker quét hết hạn đơn. Kiểm tra khóa tuần tự: hoặc đơn được giao thành công từ suất giữ, hoặc rơi vào luồng xử lý tiền đến trễ — tuyệt đối không xảy ra trạng thái «đơn hết hạn mất hàng nhưng tiền không ghi nhận» | R02, R07, R12, R18 |
| **T15** | Tiền về trễ **sau khi** đơn đã hết hạn và nhả kho: thử cả 2 nhánh (a) kho vẫn còn `AVAILABLE >= Q` → tự bù kho giao hàng và ghi log khớp trễ; (b) kho đã hết sạch (`AVAILABLE = 0`) → giữ tiền ở trạng thái ngoại lệ, bắn cảnh báo hệ thống và báo khách chờ xử lý/hoàn | R02, R07, R12, R18 |
| **T16** | Khách chuyển **thiếu tiền** (`GD04`), chuyển **thừa tiền** (`GD05`), chuyển **trùng 2 lần** (`GD03`) và chuyển **sai nội dung** (`GD06`). Chuyển thiếu không nhả hàng; chuyển thừa giao đúng đơn và tách phần dư; chuyển trùng không xuất thêm kho; sai nội dung vào danh sách chưa khớp để kế toán ghép thủ công có lưu chứng từ | R02, R12, R16, R18 |
| **T17** | Giả lập mất kết nối webhook trong 10 phút rồi chạy tiến trình đồng bộ bù lịch sử giao dịch từ cổng thanh toán. Các giao dịch bị sót được kéo về đầy đủ, không nhân đôi các giao dịch đã nhận trước đó | R02, R18 |
| **T18** | Tạo yêu cầu hoàn tiền cho đơn đã giao (`GD08`) và khoản thu trùng (`GD07`). Chặn hoàn vượt số tiền gốc; dòng tài khoản của đơn hoàn bị chuyển sang `DEFECTIVE` (cách ly, không tự quay về `Còn lại`) | R07, R16, R18 |
| **T19** | Chạy đối soát cho toàn bộ bộ số mẫu `D1` và `D2`. Kiểm tra khớp tuyệt đối phương trình Tiền (`240,000đ` vào, `120,000đ` doanh thu đơn D1, `80,000đ` hoàn D2, `65,000đ` treo còn lại) và phương trình Kho của cả 2 sản phẩm (`SP 3211` và `SP 3207`) | R07, R18 |
| **T20** | Đối chiếu toàn bộ thẻ trên **Dashboard** với danh sách đơn chi tiết và tệp CSV xuất ra: kiểm tra `Doanh thu tiền hôm nay / tuần này (từ Thứ Hai) / tháng này`, `AOV` tháng, giao dịch sát nửa đêm `23:59` UTC+7 và xác nhận đơn thanh toán bằng Điểm không bị cộng lẫn vào biểu đồ doanh thu tiền | R01, R12, R17, R18 |
| **T21** | Chốt kỳ đối soát `D1`, sau đó phát sinh hoàn tiền hoặc ghép bù giao dịch muộn ở `D2`. Bản chốt `D1` giữ nguyên lịch sử bất biến, phần thay đổi tạo bản ghi điều chỉnh ở `D2` có liên kết truy ngược | R16, R18 |

## Nhóm 3: Bảo hành, Đa Bot, Bảo mật & Vận hành

| Ca | Kịch bản kiểm thử và kết quả mong đợi | Yêu cầu |
|---|---|---|
| **T22** | Khách mở ticket báo lỗi tài khoản từ đơn còn hạn `BH2D`, nhân viên phản hồi rồi khách nhắn tiếp, đánh dấu khẩn cấp. Kiểm tra 4 thẻ trên Dashboard (`Cần phản hồi`, `Chờ khách hàng`, `Ticket khẩn cấp`, `Ticket chưa đọc`) nhảy số chính xác và bấm mở đúng danh sách đã lọc | R01, R14, R15 |
| **T23** | Trong ticket bảo hành hợp lệ, nhân viên bấm **Đổi tài khoản mới (`BH01`)**: hệ thống rút 1 dòng `Còn lại` giao cho khách, chuyển dòng cũ sang `DEFECTIVE`, không làm tăng khống `Doanh thu tiền`. Thử mở bảo hành cho đơn đã quá 48 giờ của gói `BH2D` → hệ thống cảnh báo hết hạn bảo hành | R07, R14, R18 |
| **T24** | Kiểm tra cô lập đa bot (`?bot_id=60` vs `bot_id=61`) và phân quyền: nhân viên chỉ được cấp quyền `bot_id = 60` sửa URL sang `bot_id = 61` hoặc gọi API trực tiếp đều bị từ chối `403`; khách Telegram A không thể xem đơn/tài khoản/ticket của khách B | R03, R10, R12, R14, R16 |
| **T25** | Kiểm tra che mật khẩu và nhật ký kiểm toán: mở bảng kho tài khoản thấy mật khẩu ở dạng ẩn; bấm «Xem rõ» ghi nhận vào `audit_logs` (người xem, thời gian, IP, ID tài khoản). Xuất CSV đơn hàng không lộ mật khẩu tài khoản và không thực thi công thức độc hại trong Excel | R07, R12, R16 |
| **T26** | Mô phỏng 1 khách đã chặn bot (`403 Forbidden`) và nền tảng trả `429 Too Many Requests` khi bắn `🔔 Báo hàng về` cho danh sách lớn. Tin nhắn trả tài khoản của khách vừa thanh toán vẫn đi qua làn ưu tiên trước; tài khoản chặn bot được đánh dấu `is_blocked = true` | R02, R08, R10, R15 |
| **T27** | Sửa lời chào và mẫu tin giao hàng trong `Giao diện Bot` rồi khôi phục lại phiên bản trước. Mẫu chỉ cho phép chèn các biến hợp lệ (`{order_code}`, `{product_name}`, `{accounts}`, `{warranty_until}`) | R04 |
| **T28** | Sao lưu và khôi phục PostgreSQL trên staging, khởi động lại API & Worker giữa lúc đang giao hàng. Không phát sinh giao lặp tài khoản thứ hai, số đếm 4 thẻ tồn kho khớp 100% với dữ liệu dòng thực tế | R02, R07, R16, R18 |
| **T29** | *(P1 khi bật)* Kiểm tra mã `Khuyến mãi` (lượt cuối khi 2 khách bấm cùng lúc), phân `Nhóm khách hàng`, cộng/trừ `Điểm thưởng`, thanh toán đơn bằng Điểm (không tính vào biểu đồ doanh thu tiền) và đảo điểm khi hoàn đơn | R01, R09, R11, R17 |
| **T30** | *(P1/P2 khi bật)* Kiểm tra luồng `Đơn đặt hàng` khi `Còn lại = 0` (thông báo/khớp khi nạp kho mới) và ghi nhận đơn nguồn `Qua Chợ` / `Đối tác` hiển thị đúng dòng tách doanh thu trên thẻ Dashboard | R01, R13, R18 |

## Lộ trình bàn giao và điều kiện mở bán (Go-Live Gate)

| Mốc | Sản phẩm bàn giao | Điều kiện bắt buộc để qua mốc |
|---|---|---|
| **Mốc 1: Chốt cấu hình P0** | Xác nhận [D01–D05](../README.md#các-quyết-định-cần-chốt-với-chủ-hệ-thống-trước-khi-code), danh sách danh mục/SKU đầu tiên và tài khoản nhận VietQR | Chốt rõ cổng thanh toán (SePay hay payOS), thời gian giữ kho và quy tắc đổi bảo hành |
| **Mốc 2: Kiểm chứng lõi (PoC)** | Bằng chứng chạy đạt `K01`–`K03` trên môi trường thử | Khóa giữ kho `SKIP LOCKED` không trượt ở tải đồng thời, lọc trùng lô 10.000 dòng mượt, webhook VietQR nhả tài khoản tự động |
| **Mốc 3: Nghiệm thu Staging** | Toàn bộ Web Admin + Bot chạy đủ luồng, biên bản vượt qua `T01`–`T28` và `K04`–`K05` | Bộ số mẫu `D1`–`D2` khớp 100% cả Tiền, Dashboard lẫn 4 thẻ Kho; phân quyền đa bot và mã hóa kho đạt yêu cầu |
| **Mốc 4: Mở bán thực tế có kiểm soát** | Vận hành thật với lượng kho nạp theo từng lô nhỏ trong 3–7 ngày đầu, bật cảnh báo trực tuyến | Không có lỗi chặn mở bán; chốt đối soát cuối ngày đầu tiên khớp bằng `0` trước khi nạp kho số lượng lớn |

> [!CAUTION]
> **Các lỗi nghiêm trọng chặn mở bán (Zero-tolerance blockers)**: (1) Xuất cùng một dòng tài khoản `user:pass` cho 2 đơn hàng khác nhau; (2) Nhả tài khoản khi giao dịch chưa đủ tiền; (3) Lệch bộ đếm `Còn lại` so với số dòng `AVAILABLE` thực tế trong DB; (4) Lộ chuỗi tài khoản của đơn người khác hoặc không mã hóa kho trong DB; (5) Chênh lệch giữa tiền nhận và kho xuất không truy được nguyên nhân trên màn hình Đối soát.
# Bổ sung kết quả kiểm thử thanh toán Binance

Đợt rà soát thanh toán đã chạy thành công API unit tests 106/106, Binance tests 17/17, Binance checkout tests 9/9, API E2E 62/62 và SePay/Binance E2E 26/26. Build API và web cũng thành công, `git diff --check` không phát hiện lỗi định dạng.

Các kịch bản quan trọng gồm kiểm tra UID và network trước khi tạo hóa đơn, phân trang lịch sử Binance, fail-closed khi lịch sử chưa đủ, receipt mơ hồ cần admin xác nhận, trạng thái `EXCEPTION` khi không thể giao hàng, chống giao/hoàn tiền trùng và cô lập batch webhook nội địa.

Các kết quả này dùng mock/local fixture. Chưa có giao dịch tiền thật trên Binance trong quá trình kiểm thử.

## Đối chiếu sau đợt kiểm toán toàn hệ thống

Phần Binance phía trên là biên bản cũ. Xem [kết quả chạy hiện tại](full-audit/TEST_REPORT.md) và [điều kiện phát hành](full-audit/DEPLOYMENT_CHECKLIST.md). Giữ nguyên 30 ca gốc để so sánh với các đợt trước. Các ca T31 trở đi bổ sung hồi quy, không thay thế các điều kiện mở bán.

Trong các bảng dưới, tên ngắn như `inventory` trỏ đến `apps/api/src/test/inventory-e2e.spec.ts`. Tên kết thúc bằng `.spec.ts` là unit test dưới `apps/api/src/modules`, còn `.cjs` nằm trong `apps/web/test`. Telegram, ngân hàng và nhà cung cấp đều dùng dữ liệu giả. Mỗi dòng ghi phạm vi có bằng chứng và phần còn cần nghiệm thu. Có test liên quan chưa đủ để công nhận toàn bộ ca.

| Ca | Bằng chứng trong mã kiểm thử | Phần còn phải xác minh |
|---|---|---|
| T01 | `quick-menu.spec.ts`, `community` kiểm tra menu, ngôn ngữ và lời chào | Lặp /start, thứ tự lưới, ghim, tồn và hai số đếm Dashboard trong cùng phiên |
| T02 | `bot-access` kiểm tra quyền danh mục, `community` xử lý nút cũ, `admin-reliability.cjs` giữ thao tác khi lưu lỗi | Tắt danh mục cha và thử lại nút con cũ trên bot |
| T03 | `bot-access` từ chối sắp xếp lẫn bot, `product-save.cjs` giữ bộ lọc sau lưu | Kéo thả, ghim và so thứ tự hai màn hình |
| T04 | `community` thử thông báo khi tồn bằng 0, `inventory` chặn giữ vượt kho | Kiểm cả hai trạng thái bật/tắt trên menu và nút cũ |
| T05 | `community` thử form không giới hạn, `inventory` và `supplier-duplicates` phân biệt nội dung chung với hàng riêng | Giao liên tiếp cho ba khách và xem ký hiệu tồn sau từng lần |
| T06 | `inventory`, `import-duplicates.spec.ts` kiểm lô, lịch sử bán, khoảng trắng, trùng và số dòng nhập | Đối chiếu báo cáo nhập đơn và hàng loạt trên web |
| T07 | `community`, `product-notice-queue` thử preview, khách và kênh, giữ nguyên giá/tồn, retry, thứ tự theo sản phẩm | So sánh đủ ba mẫu với hiển thị Telegram. Các sản phẩm khác nhau có thể chạy song song |
| T08 | `inventory` đua 100 khách mua suất cuối, K02 phát lại cùng khóa nhận cùng đơn | Thử ba lần bấm liên tiếp trong ứng dụng khách và đối chiếu nội dung phản hồi |
| T09 | `inventory` kiểm xóa lô, rollback và trigger theo trạng thái, `community` kiểm quyền | Thử sửa, xóa qua cả UI và API. Khi có bảo hành phải cộng thêm WARRANTY_REPLACED và DEFECTIVE để bảo toàn tổng số dòng |
| T10 | `sepay` kiểm chữ ký, quyền sở hữu, giao một lần. `inventory` kiểm PAID trước DELIVERED | Chạy trọn bộ GD01–02 cùng số lượng, người nhận và thời điểm bán |
| T11 | `sepay` từ chối chữ ký sai, `p0-concurrency` phát lại và nhận trùng từ nhiều nguồn | Xác nhận cảnh báo vận hành và đúng tổ hợp năm webhook song song |
| T12 | `sepay` thử báo giá và hóa đơn cũ khi tạm dừng VietQR | Đổi giá và tắt chính SKU giữa giữ kho và trả tiền, đối chiếu giá chốt và hàng giao |
| T13 | `inventory` hủy, quét hết hạn và kiểm đếm sau nhả kho, `sepay` gỡ QR | Kiểm độ trễ quét định kỳ khi vận hành với tải nền |
| T14 | `p0-concurrency` thử xác nhận thủ công, retry, quét hết hạn và khoản đến trễ. `sepay` thử trước và sau quét | Kiểm đồng hồ nhiều tiến trình đúng ranh giới hết hạn |
| T15 | `sepay` kiểm ghép tay, lấy lại hàng, hết hàng rồi bổ sung. `p0-concurrency` giữ đơn đã hủy | Xác nhận điều kiện tự bù và thông báo hai bên. Không suy từ ghép tay sang tự giao |
| T16 | `sepay`, `p0-concurrency` kiểm trả góp, dư, trùng, ghép tay và trùng tham chiếu | Đối chiếu đủ GD03–06 trên báo cáo và chứng từ kế toán |
| T17 | `payment-polling.spec.ts`, `sepay` thử polling ACB, cô lập từng dòng lỗi và chống trùng nguồn | Mô phỏng đủ mười phút mất webhook, kiểm phân trang và biên đồng bộ |
| T18 | `p0-concurrency` kiểm hai người cùng ghi hoàn, `inventory` kiểm cách ly hàng, `sepay` đua hoàn với giao | Chạy đủ GD07–08 và đối chiếu mức hoàn tối đa. Ghi nhận hoàn ngoài hệ thống không tự chuyển tiền |
| T19 | `ledger-daily` kiểm GD01–08, BH01, tiền treo, doanh thu, hoàn và kho hai SKU. D1 nhận 240.000 đ, D2 còn ròng 160.000 đ | Đã chạy hai người duyệt chứng từ giả và khóa cả hai ngày. Cần [đối chiếu sao kê độc lập](full-audit/final-review/RECONCILIATION.md) |
| T20 | `p0-concurrency` tách nửa đêm Việt Nam và ví, `sepay` đọc CSV, `bot-access` giới hạn phạm vi | Đối chiếu mọi thẻ, đầu tuần, đầu tháng, AOV và CSV với cùng dữ liệu |
| T21 | `reconciliation_closures` lưu kỳ riêng, hai trigger bảo vệ D1 và liên kết điều chỉnh D2 | Đạt hồi quy và HTTP thử. Tồn kho phản ánh lúc chốt, chưa tái dựng lúc 0 giờ |
| T22 | `sepay` định tuyến trả lời, `inventory` kiểm thông báo ticket, `admin-reliability.cjs` giữ nháp khi lỗi | Đối chiếu bốn thẻ Dashboard và liên kết đến đúng bộ lọc |
| T23 | `inventory` thử hạn 48 giờ, báo đúng hạn nhưng xử lý muộn, đổi hàng, lỗi giao và trạng thái kho | Đối chiếu doanh thu trước và sau BH01 với báo cáo tiền |
| T24 | `bot-access`, `partner-api`, `sepay` và `admin-switch.cjs` kiểm quyền, sở hữu và chuyển bot khi yêu cầu đang chạy | Rà hết các tổ hợp vai trò, tài nguyên và màn hình ngoài mẫu đã thử |
| T25 | `inventory` kiểm nhật ký từng dòng khi xem, `bot-access` kiểm phạm vi xuất | Kiểm mặt nạ UI, IP và dữ liệu CSV khi mở bằng phần mềm bảng tính |
| T26 | `product-notice-queue` thử khách bị chặn, lỗi mạng và hết lượt gửi lại | Đo ưu tiên giao đơn trong đợt 403/429 tải lớn và kiểm cờ chặn được lưu |
| T27 | `template-e2e` và `template-history.cjs` kiểm quyền, biến theo trường, so sánh, khôi phục và tranh chấp | Chỉ có bản lưu từ lần sửa sau nâng cấp. Kiểm mẫu cũ trước khi khôi phục |
| T28 | `inventory` kiểm lease, xuất hàng và số đếm. Đã thử sao lưu và khôi phục bộ giả độc lập | Cắt tiến trình thật ở từng bước gửi, khởi động lại với đầu ra giả và kiểm không giao lặp |
| T29 | `sepay` kiểm giá nhóm, sỉ, ví. `p0-concurrency` tách ví khỏi tiền | Chốt quy tắc điểm và hoàn, thử tranh lượt mã cuối, đảo điểm và biểu đồ |
| T30 | `sepay` chờ đủ tồn rồi mời đặt trước, `partner-api` thử mua bằng ví | Đối chiếu doanh thu theo nguồn trên Dashboard và chuỗi giao sau nhập kho |

### Đối chiếu các bài kiểm chứng kỹ thuật

| Ca | Kết quả và giới hạn |
|---|---|
| K01 | Không chạy giao dịch thật. Webhook giả chưa chứng minh thời gian giao dưới 5 giây qua dịch vụ thật |
| K02 | `inventory` ghi nhận 5 lần giữ cho 5 đơn riêng, 25 yêu cầu bị từ chối trên 30 yêu cầu, còn 0 và giữ 5. Cần kiểm thêm câu báo hết hàng hiển thị cho khách |
| K03 | `inventory` nhập 9.500 dòng hợp lệ, 500 trùng và 100 rỗng, tổng đầu vào 10.100. Thời gian đo dưới 2 giây trên máy thử, nhưng ngưỡng chặn trong test là 8 giây. So trực tiếp thời gian với mục tiêu 2 giây mỗi lần nghiệm thu |
| K04 | `inventory`, `sepay` mô phỏng lease và gửi lại hàng đã xuất. Cần thử ngắt tiến trình và xem lại hàng từ Đơn của tôi |
| K05 | Đã thử khôi phục và cấy sai lệch trong transaction được rollback. Cả 13 chỉ số thử đều phát hiện mẫu sai và trở về 0 sau rollback. Chưa chứng minh phát hiện đủ mọi sai lệch, CSV và việc mở lại worker sau khôi phục |

### Ca hồi quy bổ sung

| Ca | Thao tác và điều kiện đạt | Nguồn kiểm tra |
|---|---|---|
| T31 | Gửi cùng khoản 7.500đ cho đơn 15.000đ qua bốn nguồn, đổi thứ tự và phát lại. Chỉ ghi một khoản, chưa giao hàng | `p0-concurrency`, `sepay` |
| T32 | Hai worker nhận cùng thông tin đăng nhập từ nguồn khác nhau. Chỉ một khách được nhận, đơn còn lại cần kiểm tra, không mua lại | `p0-concurrency`, `supplier-duplicates` |
| T33 | Ghép lại biên lai BANK đang chờ hoàn, đã duyệt hoặc đã hoàn, kể cả bản trùng cũ. Ví không tăng. Khi yêu cầu hoàn bị từ chối, khoản hợp lệ chỉ được cộng một lần | `p0-concurrency` |
| T34 | Xử lý khoản trễ đáng ngờ của đơn đã hủy và thử dùng nội dung nạp ví làm ghi chú QR. Không hồi sinh đơn hoặc nhập nhằng hai mục đích | `p0-concurrency` |
| T35 | Dùng lại khóa mua với sản phẩm khác, sau đó mô phỏng trùng mã đơn sinh tự động. Yêu cầu đổi sản phẩm bị từ chối, thử lại mã không trừ tiền hoặc cấp hàng lần hai | `inventory` |
| T36 | Đổi đồng thời hai kho chung có hàng trùng sang kho riêng, trả tiền cho hóa đơn kho riêng cũ sau đổi chế độ và thử bảo hành. Không giao nội dung chung thay suất riêng | `inventory`, `supplier-duplicates` |
| T37 | Mất phản hồi sau lệnh mua nguồn, tra cứu không có kết quả, nhân viên thử lại. Chỉ tra cứu nếu được hỗ trợ, chuyển kiểm tra thủ công khi chưa rõ, không gửi thêm lệnh mua | `suppliers`, `supplier-api.spec.ts` |
| T38 | Nguồn báo thành công nhưng sai sản phẩm, dữ liệu đơn mâu thuẫn hoặc báo lỗi bên trong. Không giao lô đó | `supplier-api.spec.ts` |
| T39 | Đổi hoặc thu hồi khóa đối tác khi đang mua, dùng tài khoản khác tra đơn và chi đồng thời từ Telegram. Không đọc chéo ví, không chi hai lần | `partner-api` |
| T40 | Nhập khách trùng đồng thời rồi thử xóa bot có lịch sử ví đối tác. Số dư mở đầu chỉ ghi một lần, giữ nguyên ví cũ và lịch sử | `bot-access` |
| T41 | Hủy chỉnh sửa người nhận, đổi đích hoặc tắt thông báo form rồi bật lại. Cần đồng ý lại trước khi gửi câu trả lời, chuỗi “false” không hợp lệ | `community`, `bot-access`, `admin-reliability.cjs` |
| T42 | Phát tin cho hơn 500 người, chặn khách sau khi xếp hàng. Đếm toàn bộ chiến dịch, tách lượt bỏ qua và không gửi cho người vừa bị chặn | `bot-access`, `community`, `admin-reliability.cjs` |
| T43 | Mất mạng khi cập nhật đơn, đổi phiên ở tab khác, gửi trả lời ticket gặp lỗi. Khóa thao tác trên dữ liệu cũ, xóa dữ liệu phiên cũ, giữ nháp lỗi trong cùng phiên | `admin-reliability.cjs`, `admin-switch.cjs` |
| T44 | Đăng nhập sai đồng thời và thử lại sau cửa sổ giới hạn. Mô phỏng DB mất kết nối, readiness trả 503, đầu dò tiến trình vẫn phản hồi | `auth.controller.spec.ts`, `bot-access` |
| T45 | Gửi lô webhook có thời gian tương lai hoặc mã xung đột xen lẫn lỗi ghi tạm thời. Không nhận khoản sai, vẫn báo cần thử lại khi chưa lưu được | `payment-webhook.spec.ts` |
| T46 | Mô phỏng mất lease sau khi Telegram giả nhận hàng hoặc timeout không có phản hồi. Chỉ gửi một lần, giữ hàng đã xuất, đơn PAID và job FAILED chờ kiểm tra | `inventory` mô phỏng cả hai tình huống. Cần thử riêng việc ngắt tiến trình thật theo T28 và K04 |
| T47 | Gửi 100 lệnh nạp theo 10 lô với cùng mã UUID v4 qua JSON hoặc header. Chỉ ghi một bút toán và một audit. Thiếu mã trả 400, đổi nội dung cùng mã trả 409 | `sepay`, `partner-api` |
| T48 | Mô phỏng DB chỉ đọc, tắt trigger kho, mất CHECK hoặc thiếu cột thông báo. Readiness phải từ chối và phục hồi sau rollback. Thử khởi động bản production trên DB giả trống, phải thoát trước khi nhận việc | `bot-access` và [diễn tập khởi động](full-audit/RELEASE_DECISION.md) |
