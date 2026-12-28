# Kiểm tra bảo mật phòng thủ ngày 26/12/2026

**Chưa đủ điều kiện vận hành thật.** Phạm vi gồm mã trong bản làm việc, các bài thử trên dữ liệu tổng hợp và kiểm kê gói. Không có kết luận về dữ liệu thật, tình trạng thu hồi khóa, máy chủ đích hoặc sự an toàn của dịch vụ bên ngoài.

## Thay đổi và bằng chứng

| Vấn đề | Cách xử lý | Phép kiểm |
|---|---|---|
| Có thể xóa người duyệt khiến khóa ngoại đặt người duyệt thành NULL, làm mất chứng cứ trên phiếu | Khi xóa tài khoản toàn hệ thống, StaffService khóa bản ghi người dùng, kiểm vai trò lập hoặc duyệt phiếu, bản chốt và audit gắn bot. Trả 409 nếu có lịch sử. Ghi audit xóa và thay đổi dữ liệu trong cùng giao dịch. Vẫn cho phép khóa tài khoản hoặc thu hồi quyền trên từng bot. | staff-security-e2e, phiếu đã duyệt giữ nguyên người duyệt cả khi bị khóa |
| DTO nhân sự có thể ép chuỗi JSON `"false"` thành giá trị đúng, kể cả cờ Super Admin | Kiểm ba cờ quyền sở hữu, Super Admin và hoạt động bằng kiểu JSON gốc khi tạo hoặc sửa. Client phải gửi boolean. | staff-security-e2e kiểm POST và PATCH, cả cờ hợp lệ và chuỗi |
| Đăng nhập có thể tự đổi số thành chuỗi, chấp nhận phần vượt quá giới hạn bcrypt | Giữ nguyên kiểu JSON ở DTO. Kiểm tối đa 72 byte khi đăng nhập, thống nhất với đăng ký. | staff-security-e2e kiểm dữ liệu số, chuỗi 72 byte và 73 byte |

Quyền xóa trực tiếp trên DB có thể đi ngoài kiểm tra của service. Giới hạn quyền DBA, kiểm soát thao tác thủ công và lưu bằng chứng độc lập. Với tài khoản có lịch sử, dùng thao tác khóa. Chuyển khách hàng API sang kiểu dữ liệu đúng trước cập nhật.

## Đối chiếu mã và phạm vi còn giới hạn

- JWT dùng HS256, kiểm audience, chữ ký, thời hạn, ID phiên và người dùng. Guard đọc lại phiên còn hạn, chưa thu hồi, tài khoản đang hoạt động và quyền quản trị từ DB. Logout một hoặc mọi phiên cập nhật trạng thái phía máy chủ. Giới hạn đăng nhập trong một tiến trình giữ trước lượt đang xử lý. Cần kiểm IP tại proxy và giới hạn dùng chung khi chạy nhiều tiến trình.
- Quyền theo bot xét tài khoản còn hoạt động, quyền tại bot đang thao tác hoặc quyền Super Admin. Xem và xử lý chứng từ yêu cầu OWNER, ACCOUNTANT hoặc Super Admin và cấm người lập tự duyệt. Không suy ra đã thử mọi tổ hợp vai trò ở mọi route.
- SePay xác minh nội dung gốc và thời gian trong khoảng 300 giây. Các kênh dùng khóa tĩnh kiểm độ dài và so sánh bằng timingSafeEqual. Kênh BANK không nhận webhook. Telegram kiểm bot hoạt động và secret đã cấu hình. Chưa kiểm đồng hồ, proxy có giữ nguyên body và việc đổi khóa tại nhà cung cấp thật. Không coi tắt kênh nhận đơn mới là đã thu hồi thông tin xác thực webhook cũ.
- API thêm no-store, nosniff, no-referrer và DENY. Khi triển khai phải chỉ định CORS_ORIGIN đúng origin HTTPS và kiểm cả máy chủ HTML, reverse proxy cùng chính sách CSP. Bộ nhớ phiên của React Query chỉ lưu bots, categories, products và so khớp sid. JWT quản trị vẫn nằm trong localStorage. Mã JavaScript chạy được cùng origin có thể đọc dữ liệu đó.
- Rà thông báo lỗi worker, webhook và đối soát. Không chuyển header xác thực, URL chứa khóa, payload webhook, thông tin kho, ticket, câu trả lời biểu mẫu hoặc bản sao cấu hình vào log. Cần kiểm riêng log ở proxy, APM, công cụ báo lỗi và quyền truy cập bản lưu trên môi trường đích.

## Phụ thuộc

Trên bản tích hợp cuối, Node 22.24.0, npm 11.21.3, cài sạch ngoại tuyến được 510 gói. npm audit trả 0 cảnh báo trên 625 mục phụ thuộc, gồm các mục tùy chọn. Mốc trước là 9 mục, gồm 2 critical, 3 high và 4 moderate. Vitest 4.1.12, Nest CLI 12.1.0 và nhánh @prisma/config 6.19.3 dùng override deepmerge-ts 8.0.0. Cần duy trì kiểm tra validate, generate, build và hồi quy khi thay Prisma. Gói API Windows x64 có 0 cảnh báo trong 190 mục. Kiểm lại trên đúng hệ điều hành đích. Xem [kết quả nghiệm thu](TEST_RESULTS.md).

Khi chạy production, readiness kiểm vai trò DB và quyền trên bảng chứng từ, phiếu hoàn và audit. API không được cấp quyền sửa audit hoặc số tiền hoàn. Các bản mẫu cũ được mã hóa trước khi ghi vào audit. Hai API xem nhật ký loại bỏ dữ liệu mã hóa và danh sách tham chiếu ứng viên đã ghi trước khi áp dụng bộ lọc bot. Bộ phục hồi kiểm thêm trường mẫu tin. Định dạng mã hóa v1 yêu cầu IV 12 byte, nhãn xác thực 16 byte và Base64 chuẩn. Cần quét bản phục hồi được phép trước khi chuyển phiên bản để phát hiện dữ liệu cũ không chuẩn.

## Hai sự cố lịch sử ngày 22/12

Theo [biên bản gốc](../../nghiem-thu-hai-p0-2026-12-22.md), từng có một lượt thử trên cụm mặc định chưa xác minh và thông tin truy cập xuất hiện trong đầu ra. Giữ cả hai sự cố ở trạng thái mở cho đến khi có bằng chứng độc lập.

- [ ] Chủ dữ liệu xác nhận cụm đích, khoảng thời gian ảnh hưởng, phạm vi tái sử dụng dữ liệu và người có quyền duyệt. Nếu dùng môi trường mới, chứng minh độc lập dữ liệu và thông tin xác thực.
- [ ] DBA lưu nguyên chứng cứ có giới hạn truy cập. Dựng bản sao được phê duyệt trong vùng không có kết nối ra ngoài, đối chiếu backup và nhật ký trước, trong và sau thời điểm chạy thử. Không khôi phục đè nguồn.
- [ ] Kế toán và kho đối chiếu từng đơn, giữ và xuất kho, hoàn, phân bổ, số dư ví, bút toán, hàng đợi và kết quả gửi với nguồn độc lập. Lập danh sách sai lệch, quyết định xử lý và chữ ký duyệt.
- [ ] Quản trị xác nhận phạm vi lộ, hạn chế truy cập bản ghi, rà nơi dùng chung, luân chuyển thông tin kết nối, xác minh thu hồi và xem lại phiên đang tồn tại. Chỉ lưu mã bằng chứng, không sao chép bí mật.
- [ ] Phê duyệt riêng kế hoạch khóa có phiên bản, bản sao lưu khóa tách biệt, giải mã toàn bộ dữ liệu thử được phép, mã hóa lại, tính lại dấu nhận diện, kiểm trùng, đối chiếu số dòng và diễn tập quay lui. Không thay trực tiếp APP_ENCRYPTION_KEY hoặc APP_HASH_PEPPER trên kho đang dùng.
- [ ] Chủ dữ liệu và quản trị ký biên bản đóng từng sự cố, ghi thời gian, phạm vi, người chịu trách nhiệm và mã bằng chứng lưu ngoài kho mã.
