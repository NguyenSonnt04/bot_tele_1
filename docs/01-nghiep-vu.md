# Nghiệp vụ Bot bán hàng, Kho vận hành và Dashboard

[Mục lục](../README.md) · [Thanh toán và đối soát](02-thanh-toan-doi-soat.md) · [Danh mục và kho tài khoản](05-danh-muc-kho-tai-khoan.md) · [Nghiệm thu](04-nghiem-thu.md)

Tài liệu này quy định luồng nghiệp vụ cho hệ thống **bán tài khoản và sản phẩm số tự động trên Telegram**, quản trị qua **Web Admin đa bot**. Múi giờ báo cáo chuẩn là `Asia/Ho_Chi_Minh` (`UTC+7`), đơn vị tiền tệ vận hành là **VND (`đ`)**. Web Admin lọc mọi dữ liệu theo **Bot đang xem (`bot_id`)** ngay từ P0.

## Quy tắc bán hàng đang áp dụng

- Chủ bot tạo hoặc gán nhóm giá tại **Khách hàng → Chi tiết thành viên → Nhóm giá của khách**. Sau đó vào **Sản phẩm → Giá nâng cao & ưu đãi** để đặt giá nhóm.
- Đơn giá VND là mức thấp nhất trong giá gốc, giá nhóm của khách, Flash sale đang hiệu lực và các bậc sỉ đã đạt. Không cộng dồn ưu đãi. Flash sale tính từ lúc bắt đầu đến ngay trước giờ kết thúc. Phí định danh MoMo được cộng một lần sau khi tính giá. Với hàng API, giá ưu đãi phải từ giá vốn tối đa trở lên.
- Web hiển thị giá công khai trước khi kết nối Telegram. Sau khi liên kết, Web cập nhật giá của khách. Bot và Web kiểm tra lại giá và số lượng khi tạo đơn. Hoá đơn đã phát hành giữ nguyên giá. Khách nhập số lượng thủ công và có thể tìm sản phẩm trong chat riêng bằng `/tim tên sản phẩm`.
- Mỗi khách được giữ kho tài khoản cho tối đa 5 đơn trực tuyến chưa thanh toán còn hạn trên mỗi bot. Đơn thử tạo mới chỉ giữ kho đến khi huỷ hoặc hết hạn. Đơn thử không thể xác nhận thu tiền hoặc giao hàng, không xuất hiện trong lịch sử mua của khách và được ghi là TEST khi xuất CSV. Không tự phân loại lại đơn thủ công cũ.
- Khi kho tài khoản dưới mức mua tối thiểu và sản phẩm cho phép đặt trước, khách có thể đăng ký, đổi số lượng hoặc huỷ. Hệ thống chưa thu tiền và chưa giữ hàng. Mỗi phút bot kiểm tra các yêu cầu, mời khách xác nhận giá và thanh toán khi kho đủ số lượng. Hàng có thể hết trước khi khách xác nhận.
- Nếu sản phẩm mới bán yêu cầu thông tin nhận hàng, khách gửi một câu trả lời cho toàn bộ nội dung hướng dẫn. Đơn chỉ được gửi hàng hoặc đặt từ nguồn API sau khi đủ tiền và có câu trả lời. Ghi chú của shop được lưu theo đơn và gửi cùng nội dung giao hàng.
- Danh sách đơn và CSV cùng lọc theo ngày tạo tại Việt Nam, phương thức, trạng thái, mã đơn, tên sản phẩm hoặc username. CSV lấy tối đa 5.000 dòng gần nhất.

Khi nâng cấp, áp dụng [SQL thêm cột đặt trước](../apps/api/prisma/add-preorder.sql) trước khi chạy bản API mới hoặc dùng quy trình đồng bộ Prisma của dự án. Dừng tiến trình API đang giữ DLL Prisma trên Windows trước khi chạy `npm run db:generate`. Build và cập nhật API với Web cùng phiên bản.

## Vai trò và phân quyền

| Vai trò | Phạm vi thao tác | Ràng buộc kiểm soát |
|---|---|---|
| **Khách mua (Telegram)** | Duyệt danh mục/sản phẩm, mua hàng, nhận tài khoản tự động, đăng ký nhận báo hàng về, xem lịch sử đơn, gửi yêu cầu bảo hành | Định danh theo `(bot_id, telegram_user_id)`. Chỉ truy cập được đơn hàng, tài khoản đã mua và ticket của chính mình |
| **Vận hành kho (`INVENTORY`)** | Quản lý danh mục, sản phẩm, nạp tài khoản đơn/hàng loạt, kiểm trùng, sắp xếp thứ tự, bật `🔔 Báo hàng về` | Quyền gắn với từng bot. Giá trị tài khoản trong kho mặc định được che bớt ký tự. |
| **Hỗ trợ & Bảo hành (`SUPPORT`)** | Xử lý ticket, kiểm tra đơn, đổi tài khoản bảo hành, xem khách và chặn hoặc bỏ chặn khách | Khi đổi bảo hành, gắn `order_id` và lý do lỗi. |
| **Kế toán (`ACCOUNTANT`)** | Xử lý đơn hàng, xem dashboard và khách, chỉnh số dư, xuất CSV đơn hoặc khách | Quyền áp dụng trên bot được giao. |
| **Chủ bot (`OWNER`)** | Vận hành bot mình sở hữu, bật/tắt, broadcast, nhập/xoá khách, xem audit log và cấp, đổi hoặc thu hồi vai trò nhân viên | Mỗi quyền nhân viên chỉ áp dụng trên bot được chọn. Nhật ký tổng hợp chỉ chứa bản ghi của các bot đang sở hữu. |
| **Super Admin** | Quản lý tài khoản chủ bot, quyền tạo bot, gói dịch vụ và cấu hình hệ thống. Có quyền vận hành và xem nhật ký toàn hệ thống | Quyền cấp vai trò `OWNER`, cấp quyền Super Admin và thay đổi gói thuộc cấp hệ thống. |

Tài khoản đã có quyền `OWNER` tiếp tục quản lý bot hiện tại. Khi tạo chủ bot chưa có bot, Super Admin bật **Cho phép tạo bot** ở trang Nhân sự & Phân quyền. Đợt cập nhật này cần đồng bộ schema Prisma để thêm cột `admin_users.can_own_bots`.

## Danh mục yêu cầu

| Mã | Mô-đun | Hành vi kiểm tra được |
|---|---|---|
| **R01** | Dashboard | Hiển thị theo `bot_id` đang chọn: doanh thu tiền hôm nay/tuần/tháng, tách `Trực tiếp` và `Qua Chợ`, AOV tháng, user mới hôm nay/tuần/tháng & tổng user, 4 thẻ ticket, biểu đồ doanh thu tiền theo Ngày/Tuần/Tháng/Năm (không tính đơn bằng điểm) và số đơn chờ thanh toán |
| **R02** | Thông báo hệ thống | Tự động phát cảnh báo khi webhook thanh toán lỗi, có tiền vào chưa khớp đơn, tiền đến trễ sau khi hết hạn giữ kho, sản phẩm chủ lực chạm ngưỡng hết hàng, hoặc chênh lệch đối soát Tiền ↔ Kho |
| **R03** | Quản lý Bots | Thêm/cập nhật bot Telegram, kiểm tra kết nối webhook, bật/tắt nhận đơn mới trên từng bot, chuyển đổi nhanh `Bot đang xem` trên thanh điều hướng |
| **R04** | Giao diện Bot | Cấu hình lời chào `/start`, văn bản hướng dẫn thanh toán, mẫu tin trả tài khoản, thông tin liên hệ admin hỗ trợ; xem trước và lưu phiên bản |
| **R05** | Danh mục | Tạo/sửa/xoá danh mục có ảnh, icon, `Danh mục cha`, `Thứ tự sắp xếp`, bật/tắt hiển thị tức thì, thao tác hàng loạt. Danh mục tắt biến mất ngay khỏi menu bot |
| **R06** | Sản phẩm | Lọc theo `bot_id`, `category_id`, trạng thái và từ khóa; kéo thả sắp xếp thứ tự trong danh mục; cấu hình giá `VND`, mô tả, quy tắc bảo hành (`BH2D`, `BHF`...), chế độ kho (`Tài khoản 1-1` hoặc `Kho vô hạn ∞`), nút ghim nổi bật `★` ra menu chính, bật/tắt bán |
| **R07** | Kho tài khoản | Quản lý tại `/admin/products/:id/accounts`: hiển thị đúng 4 thẻ `Còn lại · Đang giữ · Đã bán · Tổng cộng`; nạp 1 hoặc nạp hàng loạt theo dòng (`user:pass`), tùy chọn kiểm tra trùng trước khi thêm; tìm kiếm, lọc theo trạng thái, phân trang `50 / trang`; chặn xoá cứng dòng `Đang giữ` hoặc `Đã bán` |
| **R08** | Báo hàng về | Chọn gửi khi nhập kho hoặc mở `🔔 Thông báo sản phẩm`. Các đợt hàng về, khuyến mãi và tùy chỉnh của cùng sản phẩm chạy lần lượt theo thứ tự xếp hàng. Hệ thống tự gửi lại tối đa một lần cho từng nơi nhận gặp lỗi tạm thời. |
| **R09** | Khuyến mãi *(P1)* | Tạo mã giảm giá theo số tiền/phần trăm, giới hạn sản phẩm, tổng lượt dùng, lượt dùng mỗi khách và thời hạn |
| **R10** | Người dùng | Lưu lần tương tác đầu tiên (`first_seen_at`), username hiện tại, trạng thái chặn bot, tổng chi tiêu và danh sách đơn/ticket của từng khách trong bot |
| **R11** | Nhóm khách hàng *(P1)* | Gắn nhãn phân nhóm khách (VIP, Đại lý, Khách sỉ) để lọc danh sách, gửi thông báo hoặc áp chính sách ưu đãi |
| **R12** | Đơn hàng | Tra cứu theo mã đơn, khách, sản phẩm, nguồn đơn, trạng thái tiền/giao và khoảng ngày; xem chi tiết snapshot giá lúc mua, thông tin VietQR, giao dịch khớp và các dòng tài khoản đã xuất |
| **R13** | Đơn đặt hàng *(P1)* | Cho phép khách gửi yêu cầu đặt trước đối với sản phẩm cho phép đặt hàng khi `Còn lại = 0`; quản lý danh sách chờ và chuyển thành đơn giao khi nạp kho |
| **R14** | Báo lỗi & Bảo hành | Khách mở ticket từ đơn hàng còn hạn bảo hành; phân loại đúng 4 nhóm `Cần phản hồi`, `Chờ khách hàng`, `Ticket khẩn cấp`, `Ticket chưa đọc`; hỗ trợ thao tác đổi tài khoản mới 1-1 từ kho và đánh dấu tài khoản cũ `Lỗi/Cách ly` |
| **R15** | Thông báo khách hàng | P0 gửi tin giao dịch tự động (QR đơn hàng, trả tài khoản, cập nhật bảo hành, báo hàng về). P1 gửi chiến dịch theo nhóm có xem trước và thống kê gửi thành công/chặn bot |
| **R16** | Cài đặt & Nhật ký | Cấu hình tài khoản nhận tiền/webhook, thời gian giữ kho, quyền nhân viên theo bot; ghi audit log mọi thao tác xem mật khẩu tài khoản, nạp/xoá kho, ghép tiền và hoàn tiền |
| **R17** | Điểm thưởng *(P1)* | Sổ cái cộng/trừ điểm có nguồn gốc rõ ràng; đơn thanh toán bằng điểm hạch toán riêng, không cộng vào `Doanh thu tiền` trên Dashboard |
| **R18** | Thanh toán, Đối soát & Đối tác | Quản lý phân hệ `Thanh toán` theo từng `bot_id` (`Cài đặt thanh toán`, cấu hình tài khoản ngân hàng nhận VietQR trực tiếp và kết nối webhook **SePay** / đối soát chỉ đọc an toàn); đối soát Tiền ↔ Kho theo kỳ (**P0**). Mở rộng `Đối tác` (`Chợ mua bán`, `Quản lý đối tác` / Partner API) ở **P2** |

## Luồng mua hàng và nhả tài khoản tự động trên Bot

```mermaid
sequenceDiagram
    actor U as Khách Telegram
    participant B as Bot & Backend API
    participant DB as PostgreSQL (Kho & Đơn)
    participant PG as Cổng VietQR / Ngân hàng

    U->>B: /start hoặc bấm "Menu chính"
    B->>DB: Đọc Danh mục bật + Sản phẩm ghim (★) + tồn "Còn lại"
    B-->>U: Hiển thị lưới Danh mục + SP nổi bật (Giá đ, Còn N / ∞)
    U->>B: Chọn Sản phẩm & xác nhận số lượng Q
    B->>DB: Transaction: Khóa Q dòng AVAILABLE -> RESERVED (giữ 10 phút) + Tạo Đơn
    B-->>U: Gửi ảnh VietQR + số tiền chính xác + nội dung mã đơn + đồng hồ hạn
    PG->>B: Webhook biến động tiền vào (kèm chữ ký xác thực)
    B->>DB: Transaction: Ghi giao dịch -> Gán vào đơn -> Chuyển Q dòng RESERVED -> SOLD
    B-->>U: Trả ngay tài khoản (user:pass) + hướng dẫn & hạn bảo hành
```

1. **Duyệt cửa hàng**: Khi khách gõ `/start` hoặc bấm `🏠 Menu chính`, bot hiển thị các nút Danh mục đang bật (xếp 2–3 cột theo `Thứ tự sắp xếp`), tiếp theo là các sản phẩm được bật ngôi sao `★` hiển thị dạng `[Icon] [Tên sản phẩm] [Giá]đ (Còn N)` (hoặc `(Còn ∞)` với sản phẩm kho vô hạn), cuối cùng là hàng nút `🔄 Làm mới` và `🏠 Menu chính`, kèm lối vào `Đơn của tôi` và `Bảo hành / Hỗ trợ`.
2. **Xem chi tiết & kiểm tồn**: Khách bấm vào danh mục để xem danh sách sản phẩm bên trong, hoặc bấm thẳng vào sản phẩm nổi bật. Nếu sản phẩm có `Còn lại = 0` (với kho 1-1), bot hiển thị trạng thái **Hết hàng** kèm nút **🔔 Báo tôi khi có hàng** (và nút **Đặt trước** khi bật P1), không cho tạo QR thanh toán.
3. **Tạo đơn & giữ kho (`Đang giữ`)**: Khi khách xác nhận mua số lượng `Q` (`Q ≥ 1`):
   - Với sản phẩm **Kho tài khoản 1-1**: hệ thống khóa nguyên tử đúng `Q` dòng `AVAILABLE` chuyển sang `RESERVED` gắn `order_id` và hạn giữ `reserved_until` (mặc định 10 phút). Ngay lập tức bộ đếm `Còn lại` giảm `Q` và `Đang giữ` tăng `Q`. Khách bấm đúp nút xác nhận trong vài giây chỉ nhận lại đúng đơn đang chờ, không bị khóa gấp đôi kho.
   - Với sản phẩm **Kho vô hạn (`∞`)**: tạo đơn gắn snapshot giá và nội dung giao mà không trừ bộ đếm dòng tài khoản.
4. **Thanh toán VietQR**: Bot gửi ảnh mã VietQR chứa sẵn số tài khoản nhận, số tiền VND chính xác và nội dung chuyển khoản chứa mã định danh đơn (ví dụ `NT608392`), kèm nút `Kiểm tra trạng thái` và `Huỷ đơn`. Nếu khách chủ động bấm `Huỷ đơn` khi chưa chuyển tiền, hệ thống nhả ngay `Q` tài khoản từ `Đang giữ` về `Còn lại`.
5. **Khớp tiền & giao tài khoản tức thì**: Ngay khi nhận webhook hợp lệ từ cổng/ngân hàng khớp đúng mã đơn và đủ số tiền trong thời hạn giữ:
   - Hệ thống chuyển trạng thái đơn sang `Đã hoàn tất`, chuyển `Q` dòng tài khoản từ `Đang giữ` sang `Đã bán` (`sold_at = now`), tính mốc hết hạn bảo hành (ví dụ `+48 giờ` cho `BH2D`).
   - Bot gửi tin nhắn giao hàng chứa danh sách tài khoản (`user:pass...`); nếu `Q` lớn (ví dụ `> 10` dòng), bot gửi kèm tệp `.txt` để khách dễ lưu trữ, đồng thời lưu vào mục `Đơn của tôi` để khách tra lại bất cứ lúc nào.
6. **Thu hồi giữ kho khi hết hạn**: Worker quét định kỳ các đơn quá `reserved_until` chưa có giao dịch thanh toán: khóa đơn, chuyển đơn sang `Hết hạn` và trả `Q` dòng `Đang giữ` về `Còn lại`. Trường hợp ngân hàng báo tiền đến trễ sau thời điểm này được xử lý chặt chẽ theo [quy tắc ngoại lệ thanh toán](02-thanh-toan-doi-soat.md#xử-lý-các-trường-hợp-ngoại-lệ).

## Vòng đời trạng thái các thực thể chính

| Nhóm | Đường đi trạng thái chuẩn | Quy tắc nghiệp vụ bắt buộc |
|---|---|---|
| **Đơn hàng** | `Chờ thanh toán` → `Đã hoàn tất` *(giao tự động)*; hoặc `Chờ thanh toán` → `Hết hạn` / `Đã huỷ`. Trường hợp đặc biệt: `Cần xử lý ngoại lệ` (tiền thiếu/trễ hết kho) hoặc `Đã hoàn tiền` | Đơn đã tạo giữ nguyên snapshot tên sản phẩm, đơn giá VND và điều kiện bảo hành tại thời điểm mua dù admin sửa giá sau đó |
| **Kho tài khoản (1-1)** | `Còn lại (AVAILABLE)` → `Đang giữ (RESERVED)` → `Đã bán (SOLD)`. Khi hết hạn/huỷ đơn: `Đang giữ` → `Còn lại`. Khi bảo hành: dòng lỗi `Đã bán` → `Lỗi/Bảo hành (DEFECTIVE)`, dòng mới `Còn lại` → `Đã xuất bảo hành (WARRANTY_REPLACED)` | Một dòng tài khoản không bao giờ được gắn đồng thời cho 2 đơn đang hiệu lực. Cấm xoá cứng dòng đã gắn đơn (`RESERVED`, `SOLD`, `WARRANTY_REPLACED`, `DEFECTIVE`) |
| **Thanh toán** | `Chờ nhận tiền` → `Đủ tiền` / `Thiếu tiền` / `Dư tiền` / `Chưa khớp đơn`. Hoàn tiền: `Yêu cầu hoàn` → `Đã duyệt` → `Đã hoàn` | Tách biệt bảng giao dịch tiền thực nhận từ ngân hàng và bảng phân bổ tiền vào đơn |
| **Ticket bảo hành** | `Cần phản hồi` ↔ `Chờ khách hàng` → `Đã đóng` (+ cờ độc lập `Khẩn cấp` và trạng thái `Chưa đọc` theo admin) | Khách nhắn thêm vào ticket đang `Chờ khách hàng` tự động bật lại `Cần phản hồi` và đánh dấu `Chưa đọc` |

## Công thức tính số liệu Dashboard (khớp màn hình tham chiếu)

Toàn bộ chỉ số trên Dashboard được lọc theo **`bot_id` đang xem** và tính theo múi giờ **`Asia/Ho_Chi_Minh`**:

| Thẻ / Biểu đồ trên Dashboard | Công thức tính chính xác |
|---|---|
| **Doanh thu tiền hôm nay / tuần này / tháng này** | Tổng `total_vnd` của các đơn có `payment_method = 'BANK_TRANSFER'` đã xác nhận đủ tiền (`paid_at` nằm trong kỳ: hôm nay từ `00:00:00`, tuần này từ `00:00:00` **Thứ Hai**, tháng này từ `00:00:00` **ngày mùng 1**). Tách dòng phụ `Trực tiếp` (`source = 'DIRECT'`) và `Qua Chợ` (`source = 'MARKETPLACE'`) |
| **Số đơn tính doanh thu & Giá trị đơn trung bình (AOV)** | Số đơn tính doanh thu là số lượng đơn tiền mặt đủ tiền trong kỳ tương ứng. Thẻ **Giá trị đơn trung bình** tính trên tập đơn đủ tiền của **tháng hiện tại**: `Doanh thu tiền tháng này / Số đơn tính doanh thu tháng này` (như trên ảnh mẫu: `186,000đ / 6 đơn = 31,000đ`; hiển thị `0đ` nếu số đơn bằng `0`) |
| **Biểu đồ doanh thu tiền (Ngày / Tuần / Tháng / Năm)** | Gom nhóm doanh thu theo `paid_at` đúng đơn vị thời gian được chọn; **không bao gồm** các đơn thanh toán bằng Điểm thưởng (`payment_method = 'POINTS'`) |
| **User mới hôm nay / tuần này / tháng này & Tổng user** | Đếm số bản ghi `bot_users` của bot có `first_seen_at` rơi vào kỳ tương ứng (khách bấm `/start` nhiều lần chỉ ghi nhận lần đầu tiên). **Tổng user** là tổng số `telegram_user_id` duy nhất đã từng tương tác với bot đang xem |
| **4 thẻ Báo lỗi & Bảo hành** | Đếm trực tiếp các ticket chưa đóng theo điều kiện lọc của từng thẻ (`status = 'NEED_REPLY'`, `status = 'WAITING_CUSTOMER'`, `is_urgent = true AND status != 'CLOSED'`, `has_unread_customer_msg = true`). Bấm `Mở danh sách đã lọc →` truyền sẵn bộ lọc tương ứng sang trang Ticket |
| **Đơn chờ thanh toán (Tình trạng vận hành)** | Đếm số đơn đang ở trạng thái `PENDING_PAYMENT` còn trong thời hạn giữ kho (kèm cảnh báo nổi bật nếu có đơn đã nhận tiền nhưng đang kẹt ở trạng thái ngoại lệ chờ xử lý) |

> [!IMPORTANT]
> Dashboard hiển thị **Doanh thu gộp các đơn đã thu tiền** theo thời gian thực để phục vụ theo dõi nhịp bán hàng. Các khoản **Hoàn tiền**, **Tiền thừa/thiếu chưa gán** và **Chi phí xuất bù bảo hành** được báo cáo đầy đủ trên màn hình **Đối soát** ([02-thanh-toan-doi-soat.md](02-thanh-toan-doi-soat.md)) để tính **Doanh thu thực nhận ròng**. Mọi con số trên thẻ Dashboard khi bấm vào phải mở ra danh sách đơn khớp đúng tổng tiền đó.
