# Đặc tả Danh mục, Sản phẩm, Kho tài khoản và Giao diện Bot

[Mục lục](../README.md) · [Nghiệp vụ vận hành](01-nghiep-vu.md) · [Kiến trúc dữ liệu](03-kien-truc.md) · [Nghiệm thu](04-nghiem-thu.md)

Tài liệu này mô tả chi tiết cấu trúc dữ liệu hiển thị, nút thao tác và quy tắc kiểm soát cho 4 khu vực trực tiếp phục vụ bán hàng nhìn thấy trên bộ ảnh tham chiếu: **Giao diện mua hàng trên Telegram Bot**, **Quản lý Danh mục**, **Quản lý Sản phẩm** và **Quản lý Kho tài khoản**.

## Giao diện mua hàng trên Telegram Bot

Dựa trên ảnh chụp màn hình chat bot thực tế, menu mua hàng dùng **Inline Keyboard** cập nhật trực tiếp trên cùng tin nhắn (hạn chế gửi tin rác làm trôi khung chat):

| Khu vực trên Inline Keyboard | Quy tắc hiển thị và hoạt động |
|---|---|
| **Lời dẫn đầu menu** | Văn bản có thể tùy chỉnh trong `Giao diện Bot` (mặc định: *«🛒 Dưới đây là danh sách các danh mục sản phẩm của chúng tôi: Vui lòng chọn danh mục bạn muốn xem 👇»*). Nếu danh mục có cấu hình `Ảnh`, khi khách mở vào danh mục đó bot hiển thị ảnh kèm mô tả danh mục |
| **Lưới nút Danh mục** | Lấy các danh mục gốc (`parent_id IS NULL`) có `TRẠNG THÁI = Bật` của bot hiện hành, sắp xếp tăng dần theo `THỨ TỰ SẮP XẾP` (nếu bằng nhau thì xếp theo `ID`). Bố cục **tối đa 3 nút mỗi hàng** (hàng lẻ cuối tự chia đều 1 hoặc 2 nút). Nhãn nút gồm `[Icon/Emoji] [Tên danh mục]`, tự rút gọn nếu tên quá dài |
| **Danh sách Sản phẩm ghim nổi bật (`★`)** | Ngay bên dưới lưới danh mục trên màn chính, hiển thị các sản phẩm đang bật (`is_active = true`) và được đánh dấu ngôi sao vàng **`★`** (`is_featured = true`), **mỗi sản phẩm 1 hàng riêng**. Định dạng nhãn chuẩn: `[Icon] [Tên sản phẩm] [Giá format dấu phẩy]đ (Còn [N \| ∞])` — ví dụ: `ChatGPT Bussiness Offer Gmail (OAICS) 45,000đ (Còn 7)` hoặc `Tool Reg Trial GPT 1,000,000đ (Còn ∞)` |
| **Màn trong từng Danh mục** | Khi bấm vào một danh mục: nếu có **Danh mục con** đang bật thì hiển thị hàng nút danh mục con ở trên, bên dưới là toàn bộ sản phẩm đang bật thuộc danh mục đó theo thứ tự kéo thả đã lưu |
| **Hàng nút điều hướng cuối** | Luôn cố định hàng dưới cùng gồm `🔄 Làm mới` (đọc lại giá, trạng thái bật/tắt và số tồn `Còn lại` mới nhất từ DB; nếu không có thay đổi dữ liệu thì trả callback toast «Đã cập nhật mới nhất» để tránh lỗi `message is not modified` của Telegram) và `🏠 Menu chính` |

### Quy tắc hiển thị tồn kho trên nút Bot

- **Chế độ Kho tài khoản 1-1 (`ACCOUNT_POOL`)**: Số hiển thị trong `(Còn N)` luôn bằng đúng chỉ số **`Còn lại` (`AVAILABLE`)** — tức đã trừ đi các tài khoản đang nằm trong `Đang giữ` của khách khác. Khi `N = 0`:
  - Sản phẩm vẫn hiển thị trong danh mục với nhãn `(Hết hàng)` hoặc `(Còn 0)` nếu `TRẠNG THÁI = Bật` (như các mã ID `3072`, `3180` trên ảnh tham chiếu).
  - Khách bấm vào vẫn xem được mô tả, giá và có nút **🔔 Báo cho tôi khi có hàng**; nút thanh toán bị khóa.
- **Chế độ Kho vô hạn (`INFINITE`)**: Hiển thị `(Còn ∞)`, dùng cho phần mềm/tool, license dùng chung hoặc tài liệu hướng dẫn cố định. Khi thanh toán xong, hệ thống giao nội dung cấu hình sẵn mà không cần nạp từng dòng tài khoản.
- **Khi tắt công tắc `TRẠNG THÁI` của sản phẩm** (như mã ID `3071` còn tồn `18` nhưng công tắc tắt): Sản phẩm ẩn hoàn toàn khỏi bot dù trong kho vẫn còn tài khoản. Nếu khách bấm vào nút cũ còn lưu trên màn hình chat trước đó, bot báo *«Sản phẩm hiện tạm ngưng giao dịch»* và làm mới lại menu.

## Quản lý Danh mục (`/admin/categories`)

| Trường / Nút thao tác | Quy tắc nghiệp vụ |
|---|---|
| `ID` | Mã tự tăng duy nhất của danh mục |
| `Ảnh` & `Icon nút` | Ảnh đại diện/banner danh mục (tùy chọn) và emoji/custom emoji hiển thị trên nút Telegram |
| `Tên danh mục` | Tên hiển thị trên Web Admin và trên nút Bot |
| `Danh mục cha` | Mặc định `—` (danh mục cấp 1). Cho phép chọn danh mục cha để gom nhóm đa cấp (đề xuất giới hạn tối đa **2 cấp** Cha → Con để khách trên Telegram không phải bấm quá sâu) |
| `Thứ tự sắp xếp` & `⇅ Sắp xếp thứ tự` | Số nguyên (`0, 1, 2...`), số nhỏ đứng trước. Bật chế độ `⇅ Sắp xếp thứ tự` cho phép kéo thả và lưu hàng loạt thứ tự mới |
| `Trạng thái` (Toggle) | Bật/tắt tức thì trên bot. Tắt danh mục cha sẽ ẩn luôn lối vào các danh mục con và sản phẩm trực thuộc trên cây danh mục |
| `Thao tác hàng loạt` | Chọn nhiều dòng qua ô kiểm để Bật, Tắt hoặc Xoá hàng loạt |
| `Sản phẩm` / `Sửa` / `Xoá` | Nút `Sản phẩm` mở thẳng `/admin/products?bot_id={botId}&category_id={id}`. Nút `Xoá` kiểm tra điều kiện: nếu danh mục đang chứa sản phẩm hoặc lịch sử đơn hàng thì chặn xoá cứng và gợi ý chuyển sản phẩm sang danh mục khác hoặc dùng công tắc **Tắt** |

## Quản lý Sản phẩm (`/admin/products`)

Màn hình quản lý danh sách SKU theo `bot_id` đang xem, hỗ trợ bộ lọc kết hợp (`Danh mục`, `Trạng thái`, `Tên sản phẩm`) kèm thẻ lọc đang áp dụng (`Danh mục: ChatGPT ×`):

| Thành phần trên dòng sản phẩm | Ý nghĩa và quy tắc xử lý |
|---|---|
| **Kéo thả sắp xếp thứ tự** | Khi đang lọc theo một danh mục cụ thể, quản trị viên kéo thả từng dòng và bấm lưu để quyết định đúng thứ tự nút sản phẩm hiện trong danh mục đó trên Bot |
| **Tên sản phẩm & Quy ước bảo hành** | Tên gói kèm ký hiệu bảo hành quen thuộc (ví dụ `BH2D` = bảo hành 2 ngày / 48 giờ, `BHF` = bảo hành trọn thời hạn gói `Full`, `NoBH` = chỉ bao đăng nhập lần đầu). Trong form tạo/sửa sản phẩm có trường **Thời hạn bảo hành (giờ/ngày)** tường minh để hệ thống tự tính hạn mở ticket thay vì chỉ dựa vào chữ trong tên |
| **Giá (`VND`)** | Số nguyên dương VND (ví dụ `2,000đ`, `45,000đ`, `120,000đ`), không dùng số thập phân. Thay đổi giá chỉ áp dụng cho đơn tạo mới |
| **Kho hàng (`Còn lại / Đã bán`)** | Hiển thị 2 huy hiệu trực quan: huy hiệu xanh lá là số dòng `AVAILABLE` hiện tại, huy hiệu hồng/xám là tổng dòng `SOLD` thương mại của sản phẩm (hoặc ký hiệu `∞` nếu sản phẩm dùng chế độ kho vô hạn) |
| **Ngôi sao ghim (`★` / `☆`)** | Bấm để bật/tắt ghim sản phẩm ra thẳng màn hình Menu chính của Bot ngay dưới khối Danh mục |
| **Nút `🔔 Thông báo sản phẩm`** | Mở hộp thoại soạn tin và xem trước. Chọn nhắn riêng qua bot, đăng lên kênh hoặc cả hai. Sản phẩm đang bật bán vẫn gửi được khi tồn kho bằng 0. |
| **Nút `Tài khoản`** | Điều hướng sang `/admin/products/{id}/accounts` để quản lý kho dòng tài khoản của riêng sản phẩm đó |
| **Nút `Sửa` / `Xoá`** | Cho phép xoá sản phẩm chỉ khi chưa phát sinh đơn hàng và kho trống; nếu đã từng có đơn bán thì chỉ cho phép **Tắt trạng thái** hoặc lưu trữ (soft-archive) để giữ nguyên báo cáo doanh thu cũ |

### Soạn thông báo sản phẩm

Trong danh sách sản phẩm, mở **⚙ → Thông báo sản phẩm**. Chọn một mẫu và kiểm tra bản xem trước.

- **Hàng về** cho phép nhập số lượng hiển thị hoặc để trống để dùng tồn kho hiện tại. Số lượng nhập trong hộp thoại không làm thay đổi kho.
- **Khuyến mãi** hiển thị giá ưu đãi và giá gốc nếu có giảm giá. Hãy kiểm tra giá bán thực tế trước khi gửi vì thông báo không điều chỉnh giá thanh toán.
- **Tùy chỉnh** cho phép nhập tiêu đề và nội dung riêng, ví dụ thông tin bảo hành. Nội dung tối đa 2.000 ký tự.

Chủ bot và quản trị viên hệ thống có thể dùng cả ba mẫu và thêm lời nhắn. Nhân viên kho có thể gửi mẫu hàng về với số lượng tự nhập. Chọn **Mua ngay** hoặc **Xem sản phẩm** để mở đúng sản phẩm trong bot. Nếu kho hết hàng, khách có thể đăng ký chờ.

Mỗi lần bấm **Gửi thông báo** tạo một đợt riêng, kể cả khi nội dung giống nhau. Các sản phẩm khác nhau có thể gửi song song và dùng chung giới hạn tốc độ của bot. Các đợt của cùng sản phẩm được gửi lần lượt, bao gồm cả thông báo khi nhập kho. Tin riêng và bài đăng kênh của đợt trước phải xử lý xong thì đợt sau mới bắt đầu. Tin khuyến mãi và tin tùy chỉnh giữ nguyên danh sách người đăng ký chờ hàng.

Mở lại **Thông báo sản phẩm** để xem 5 đợt gần nhất. Mỗi tin riêng và mỗi bài đăng kênh tính là một tin. Hệ thống tự gửi lại tối đa một lần cho nơi nhận gặp lỗi tạm thời, sau khoảng 5 giây hoặc theo thời gian Telegram yêu cầu. Khách đã chặn bot được bỏ qua. Nếu lần gửi lại vẫn lỗi, hệ thống ghi nhận thất bại và tiếp tục xử lý hàng đợi.

## Quản lý Kho tài khoản (`/admin/products/:id/accounts`)

Đây là màn hình lõi quyết định độ chính xác giữa hàng tồn và doanh thu:

### Bốn thẻ chỉ số tồn kho thời gian thực

$$\text{Tổng cộng} = \text{Còn lại} + \text{Đang giữ} + \text{Đã bán} \quad (+\ \text{Lỗi/Bảo hành nếu lọc riêng})$$

1. **Còn lại (`AVAILABLE`)**: Số tài khoản sạch sẵn sàng bán ngay, khớp 100% với con số `(Còn N)` trên Bot và huy hiệu xanh ở bảng Sản phẩm.
2. **Đang giữ (`RESERVED`)**: Số tài khoản đang tạm khóa cho các đơn `Chờ thanh toán` còn hạn.
3. **Đã bán (`SOLD`)**: Số tài khoản đã giao cho đơn thanh toán thành công (tách rõ nhãn nếu có dòng xuất bù bảo hành `WARRANTY_REPLACED` để kế toán dễ đối chiếu với số lượng bán thu tiền).
4. **Tổng cộng**: Tổng toàn bộ dòng tài khoản đang lưu thuộc sản phẩm.

### Quy tắc nạp kho (Thêm 1 tài khoản & Thêm tài khoản hàng loạt)

- **Chuẩn hóa dữ liệu đầu vào**:
  - Ở ô **Thêm 1 tài khoản**: toàn bộ nội dung sau khi cắt khoảng trắng thừa hai đầu (`trim`) được lưu thành **1 đơn vị tài khoản** (cho phép cả tài khoản nhiều dòng như cookie/token hoặc `user:pass`).
  - Ở ô **Thêm tài khoản hàng loạt**: tách theo ký tự xuống dòng (`\r?\n`), tự động loại bỏ các dòng rỗng hoặc chỉ chứa khoảng trắng; mỗi dòng hợp lệ là **1 đơn vị tài khoản** (ví dụ `mail@domain.com:matkhau123` hoặc `user|pass|secret2fa`).
- **Tùy chọn 1 — «Kiểm tra tài khoản trùng trước khi thêm»**:
  - Trong **Cấu hình nhập kho**, các lựa chọn dùng chung cho nhập lẻ và hàng loạt trong lần mở trang hiện tại. Mặc định hệ thống bỏ khoảng trắng hai đầu, so sánh toàn bộ nội dung có phân biệt chữ hoa, chữ thường và đối chiếu mọi trạng thái của cùng sản phẩm.
  - Ngoài **Toàn bộ nội dung tài khoản**, có bốn cách chọn phần cần so sánh. Nội dung giao cho khách vẫn được giữ nguyên sau khi cắt khoảng trắng hai đầu.
    - **Email trong tài khoản** lấy địa chỉ email đầu tiên tìm thấy.
    - **Một trường theo dấu phân cách** đếm từ 1, kể cả trường rỗng. Ví dụ, với `abc|123|xyz`, chọn dấu `|` và trường 2 để so sánh `123`. Nhập `\t` nếu phân cách bằng tab.
    - **Key trong JSON** nhận key trực tiếp hoặc đường dẫn như `user.email`. Key trùng nguyên tên được ưu tiên hơn đường dẫn lồng nhau. Giá trị có thể là chuỗi khác rỗng, số hoặc boolean.
    - **Biểu thức chính quy (nâng cao)** dùng RE2, không kèm dấu `/` ở hai đầu. Ví dụ, `id=([0-9]+)` lấy `123` từ `id=123`. Hệ thống lấy nhóm bắt thứ nhất hoặc toàn bộ phần khớp đầu tiên nếu mẫu không có nhóm bắt.
  - Nếu không lấy được giá trị cần so sánh từ một tài khoản mới, hệ thống dừng lần nhập và báo số dòng khi nhập hàng loạt. Những tài khoản cũ khác định dạng, không lấy được giá trị, được bỏ qua khi đối chiếu theo tiêu chí đó.
  - **Kho chưa bán và lịch sử đã bán** xét mọi trạng thái của sản phẩm. **Chỉ kho chưa bán** gồm tài khoản còn lại và đang giữ. **Chỉ lịch sử đã bán** gồm tài khoản đã bán, đã đổi bảo hành và tài khoản lỗi từng bán. Cần quyền xem tài khoản đã bán khi chỉ xét lịch sử hoặc khi xét cả hai kho bằng tiêu chí khác mặc định hay bỏ phân biệt hoa thường.
  - Hệ thống cũng kiểm tra các dòng trong cùng lô. Mặc định, hệ thống giữ dòng hợp lệ đầu tiên và bỏ qua dòng trùng. Chọn **Không thêm gì nếu có ít nhất một dòng trùng** để hủy toàn bộ lần nhập nếu có dòng trùng. Lô bị hủy không tạo thông báo hàng về.
  - Kho bán riêng luôn chặn tài khoản có dòng đầu trùng với hàng bán riêng khác, kể cả khi tắt tùy chọn hoặc thu hẹp phạm vi đối chiếu.
  - Kết quả trả về thông báo rõ: *«Đã thêm thành công X tài khoản, bỏ qua Y dòng trùng và Z dòng rỗng»*.
- **Nhắn riêng qua bot** áp dụng cho cả nhập một tài khoản và nhập hàng loạt. Bật tùy chọn này để gửi tới mọi khách của bot, gồm cả người chưa đăng ký chờ. Hệ thống bỏ qua khách đã chặn bot hoặc bị quản trị viên chặn.
- **Đăng lên kênh Telegram** lấy mặc định từ **Kênh thông báo → Tự đăng khi nhập hàng**. Có thể bật hoặc tắt riêng khi nhập kho. Mỗi lô chỉ tạo một bài đăng, dù có bao nhiêu khách nhận tin riêng.
- Khi nhập thành công ít nhất một tài khoản cho sản phẩm đang bán, hệ thống đưa tin vào hàng đợi theo lựa chọn trên. Kết quả nhập cho biết số khách được xếp hàng gửi, trạng thái đăng kênh và lý do bỏ qua nếu có. Việc nhập toàn dòng trùng hoặc rỗng không tạo thông báo.

### Bảng Danh sách tài khoản và quyền thao tác theo trạng thái

**Hiện tất cả** mở nội dung những tài khoản được phép xem trên trang hiện tại, tối đa 50 dòng. Mỗi lần mở đều ghi nhật ký theo từng tài khoản. Bấm **Ẩn tất cả** để che lại, hoặc dùng biểu tượng mắt cho từng dòng. Đổi trang, tìm kiếm hoặc đổi bộ lọc cũng che lại nội dung.

Nút thùng rác xóa một tài khoản. Để xóa nhiều dòng, chọn các ô bên trái rồi bấm **Xóa đã chọn**. Ô trên tiêu đề chỉ chọn các dòng đủ điều kiện trên trang hiện tại, tối đa 50 dòng. Đổi trang, tìm kiếm hoặc đổi bộ lọc sẽ bỏ chọn.

Kiểm tra ID và nội dung đã che trong hộp xác nhận trước khi xóa. Các dòng có ổ khóa không thể chọn hoặc xóa. Nếu một tài khoản vừa được giữ, đã bán hoặc không còn trong kho khi xác nhận, hệ thống hủy toàn bộ lượt xóa. Mỗi tài khoản xóa thành công đều có bản ghi trong nhật ký.

Hỗ trợ tìm kiếm theo nội dung (trên phần định danh đã lập chỉ mục an toàn như email/username), lọc theo trạng thái và chọn kích thước trang (`50 / trang`):

| Trạng thái dòng tài khoản | Cho phép xem nội dung | Cho phép Sửa | Cho phép Xoá |
|---|---|---|---|
| **Còn lại (`AVAILABLE`)** | Xem che mặc định (`abc***@gmail.com:****`), bấm mở xem rõ có ghi log | Được sửa (cập nhật lại `credential_hash` và kiểm trùng) | Được xoá khỏi kho (giảm `Còn lại` và `Tổng cộng`) |
| **Đang giữ (`RESERVED`)** | Xem theo quyền vận hành, hiển thị kèm mã đơn đang giữ và thời gian đếm ngược | **Khóa sửa** (tránh đổi nội dung giữa lúc khách đang chuyển tiền) | **Khóa xoá** (chỉ thu hồi về `Còn lại` khi đơn hết hạn/huỷ) |
| **Đã bán (`SOLD` / `WARRANTY_REPLACED`)** | Chỉ vai trò Hỗ trợ/Admin được mở xem để hỗ trợ khách, gắn kèm `Ngày bán` và liên kết `Mã đơn` | **Cấm sửa** (bảo toàn bằng chứng hàng đã giao) | **Cấm xoá cứng** (bảo toàn đối soát Tiền ↔ Kho) |
| **Lỗi / Bảo hành (`DEFECTIVE`)** | Xem kèm lý do lỗi và mã ticket bảo hành liên quan | Chỉ cho phép ghi chú hoặc khôi phục về `Còn lại` nếu kiểm tra lại thấy tài khoản sống và chưa lộ thông tin | **Cấm xoá cứng** khi đang gắn với lịch sử bảo hành của đơn |

## Quản trị rủi ro thực tế khi vận hành sản phẩm tài khoản số

1. **Tài khoản lỗi hàng loạt từ nguồn cung (Die lô / Checkpoint / Thu hồi offer)**:
   - Cung cấp thao tác **Tạm dừng khẩn cấp sản phẩm** (gạt công tắc tắt bán) và **Thu hồi lô kho chưa bán** theo khoảng `Ngày thêm` để rút nhanh các tài khoản `Còn lại` thuộc lô lỗi ra kiểm tra trước khi khách mua tiếp.
2. **Bảo hành nhanh không làm loạn tồn kho**:
   - Khi khách báo lỗi trong hạn (ví dụ `BH2D` = 48 giờ từ `sold_at`), nhân viên hỗ trợ mở ticket và bấm **Đổi tài khoản mới**: hệ thống tự động rút 1 dòng `AVAILABLE` giao cho khách trong ticket, chuyển dòng cũ sang `DEFECTIVE` và lưu vết nối `old_account_id → new_account_id` ngay trên đơn hàng.
3. **Rủi ro chính sách Telegram đối với hàng hóa số**:
   - Theo điều khoản nhà phát triển bot của Telegram, hàng số bán trực tiếp trong hệ sinh thái Telegram được yêu cầu thanh toán qua Telegram Stars; việc thu chuyển khoản ngoài có nguy cơ khiến bot bị hạn chế nếu có báo cáo vi phạm. Vì vậy kiến trúc hệ thống tách toàn bộ dữ liệu khách (`telegram_user_id`), đơn hàng, tồn kho và điểm thưởng độc lập với token bot — giúp chủ cửa hàng gắn bot dự phòng hoặc bật thêm phương thức thanh toán tuân thủ mà không mất dữ liệu vận hành.
