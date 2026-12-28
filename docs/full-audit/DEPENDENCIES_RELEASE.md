# O4 — Cập nhật phụ thuộc trước phát hành

**Chưa đóng O4.** Đã khắc phục một cảnh báo mức cao của effect. Ba mục mức cao còn trong bản cài bỏ phụ thuộc phát triển thuộc cùng cây Prisma. Không nên suy ra có ba lỗ hổng độc lập hay kết luận khai thác được qua HTTP từ số đếm của npm.

## Thay đổi đã áp dụng

Trong package.json ở gốc, overrides chỉ áp dụng cho @prisma/config phiên bản 6.19.3. Chuyển effect từ 3.21.0 sang 3.22.6. Lockfile chỉ đổi phiên bản, nguồn gói và checksum của effect. Không sửa node_modules của thư mục làm việc. Không thay phiên bản Prisma, định dạng schema, code khởi động hoặc API. Khi nâng Prisma cần đánh giá lại và bỏ override nếu gói mẹ đã dùng bản phù hợp.

|Phạm vi audit|Trước|Sau|
|---|---|---|
|Đầy đủ|10 mục gồm 2 critical, 4 high, 4 moderate|9 mục gồm 2 critical, 3 high, 4 moderate|
|Bỏ dev|4 high|3 high|

Kiểm trên bản sao manifest và lockfile sạch với Node 22.12.0, npm 10.9.0. Chạy npm audit --ignore-scripts --json và thêm --omit=dev ở lượt thứ hai. npm audit vẫn trả mã khác 0 do các mục còn lại. Số liệu là kết quả của đợt kiểm tra này, có thể thay đổi theo dữ liệu tư vấn của registry.

## Bằng chứng và giới hạn

- npm update effect --package-lock-only --ignore-scripts tạo lockfile ứng viên. npm ci --ignore-scripts --no-audit --no-fund cài sạch thành công. npm ls effect --all trả đúng 3.22.6 dưới @prisma/config. Gọi defineConfig và loadConfigFromFile với cấu hình giả, đối chiếu đường dẫn schema, đều đạt. git diff --check đạt.
- Thử nghiệm ban đầu chỉ tạo lại phần lockfile thiếu effect bằng npm install làm mất cả dependency trong một bản tạm. npm ci vẫn trả thành công nhưng kiểm tra resolve thất bại. Loại bỏ kết quả thử đó. Bản đã lưu dùng npm update và có xác minh tải module thực tế.
- Trên bản sao riêng, npm ci --omit=dev --ignore-scripts --no-audit --no-fund vẫn cài prisma 6.19.3 qua peer tùy chọn của @prisma/client. npm ls và kiểm tệp xác nhận có @prisma/config 6.19.3 và deepmerge-ts 7.1.5. Vitest, tinypool và Nest CLI vắng mặt ở bản cài này. Chỉ rà mã nguồn API không thấy import trực tiếp deepmerge-ts. Chưa xác minh mọi đường gọi gián tiếp hoặc artifact phát hành.
- Đợt kiểm phụ thuộc không khởi động DB, không gọi dịch vụ nghiệp vụ và không dùng cấu hình vận hành. Kiểm thử Prisma generate, validate, build và E2E thuộc vòng tích hợp chung.

## Điều kiện xử lý tiếp

1. Nhóm Prisma còn deepmerge-ts, @prisma/config và prisma. Registry báo dải deepmerge-ts dưới 8.0.0, trong khi @prisma/config 6.19.3 ghim 7.1.5. Không ép đổi major của thư viện con. Thử nhánh Prisma mới với schema, engine, generation, transaction, restore và hồi quy tiền trước khi đổi. Phương án khác là đóng gói runtime riêng, có kiểm kê tệp và kiểm thử khởi động chứng minh CLI cùng cấu hình chỉ có ở giai đoạn build.
2. Nhóm kiểm thử còn tinypool và vitest mức critical cùng @vitest/mocker mức moderate. Nhóm CLI còn @nestjs/cli, glob, minimatch mức moderate. Vitest 3.2.7 và Nest CLI 11.0.24 đã ở cuối nhánh major theo registry khi kiểm tra. Thử nâng từng nhóm trên nhánh riêng, kiểm yêu cầu Node, bộ test, watch, build và rollback. Trong lúc chờ, không mở test server ra mạng hay chạy mã không tin cậy trên máy có bí mật.
3. Chỉ chấp nhận phát hành khi artifact thực tế được kiểm lại và các rủi ro còn lại đã được xử lý hoặc có phê duyệt ngoại lệ có chủ sở hữu, biện pháp giới hạn và thời hạn. Nếu cần quay lui bản cập nhật effect, phục hồi đồng bộ package.json gốc và lockfile tương ứng từ artifact trước, cài lại trong thư mục trống, chạy kiểm thử và ghi nhận cảnh báo trở lại.
