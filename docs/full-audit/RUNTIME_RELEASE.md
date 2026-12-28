# Bản đóng gói API phục vụ vận hành

## Kết quả ngày 25/12/2026

Trên Windows x64, Node 22.12.0, npm 10.9.0, Prisma Client 6.19.3, đã tạo hai bản API độc lập từ thư mục build cô lập của đợt kiểm tra. Chạy [script đóng gói](../../scripts/package-api-runtime.mjs) đến hết, mỗi lượt đều cài sạch, kiểm tra cây phụ thuộc và chạy smoke test. Bản thứ hai còn kiểm việc khởi tạo PrismaClient và delegate truy vấn đơn, không kết nối DB. Thử xuất lại vào thư mục đã có bị chặn trước khi ghi đè.

|Mục kiểm|Kết quả|
|---|---|
|npm ci với --ignore-scripts và --install-links|179 gói cài trên máy thử|
|npm ls --all --install-links|Đạt. Shared cài cục bộ từ bản biên dịch, không cần junction tới repo|
|npm audit --json --install-links|0 cảnh báo trên 190 mục phụ thuộc trong lockfile của bản API, gồm gói tùy chọn cho nền tảng khác, 0 dev|
|Công cụ build và test|Không có prisma CLI, @prisma/config, deepmerge-ts, @nestjs/cli, TypeScript, Vitest, tinypool trong lockfile đã lọc|
|Kiểm nạp mã|Nạp AppModule, engine native, Prisma Client và Swagger CSS, kiểm vị trí lưu banner, dựng PNG VietQR giả, kiểm module không lấy từ ngoài thư mục phát hành|
|Giới hạn|Có cảnh báo Node DEP0040 về punycode. Chưa đo DB hoặc chạy worker bởi script này. Cần thử bản cuối với DB riêng, kiểm đầu ra thực và lặp lại trên đúng nền tảng máy đích|

**O4 được giảm rủi ro ở bản API đóng gói.** Kết quả này không xóa [9 cảnh báo trong cây phát triển](DEPENDENCIES_RELEASE.md), không bao gồm web, ảnh hệ điều hành, Node, mã nguồn tự viết hay kết quả phân tích mã của engine native. Chỉ dùng kết quả audit của đúng artifact mới tạo, không áp dụng cho bản sao nguyên node_modules từ monorepo. Vẫn cần kế hoạch nâng bộ công cụ và xử lý ngoại lệ build riêng. Chưa đủ tiêu chí mở bán từ kiểm tra này.

## Cách dựng lại

1. Trên máy build độc lập cùng hệ điều hành, kiến trúc và ABI với máy chạy, dùng checkout sạch đã rà soát. Cài theo lockfile, tạo Prisma Client từ đúng schema và biên dịch bằng npm run build. Không đưa tệp bí mật, bản sao DB, uploads hay thư mục dữ liệu vận hành vào máy build. Script cần thư mục dist của API và shared, client đã sinh với một engine native tải được trên máy đích. Nếu có nhiều binary target, cần chuẩn bị bản build riêng. Không coi việc nạp được client là bằng chứng schema đã khớp DB.
2. Chọn thư mục đích hoàn toàn mới, ngoài cây build, có thư mục cha tồn tại. Trong PowerShell ở gốc dự án có thể chạy lệnh sau. Tham số cuối chỉ định gốc của bản build, mặc định là gốc dự án chứa script.

~~~powershell
$artifact = Join-Path ([IO.Path]::GetTempPath()) ("botdesk-release-" + [guid]::NewGuid().ToString("N"))
node scripts/package-api-runtime.mjs $artifact (Get-Location).Path
if ($LASTEXITCODE -ne 0) { throw "Không phát hành bản đóng gói lỗi" }
Get-Content -LiteralPath (Join-Path $artifact "runtime-check.json")
~~~

3. Script chỉ lấy phụ thuộc runtime từ các bản ghi có URL registry npm và integrity của lockfile gốc, theo cả gói lồng, peer bắt buộc và gói tùy chọn. Dùng npm ci trong thư mục mới. Chạy npm ls, npm audit và smoke test. Không có runtime-check.json hoặc mã thoát khác 0 thì loại artifact, kể cả khi lỗi do mất kết nối registry. Muốn kiểm lại, chạy npm ls --all --install-links và npm audit --json --ignore-scripts --install-links từ gốc artifact.
4. Kiểm kê và lưu toàn bộ artifact đã duyệt gồm dist, shared, manifests, lockfile, runtime-check.json, node_modules và **node_modules/.prisma/client**. Với công cụ nén cần bảo đảm thư mục ẩn còn nguyên. Ghi số phiên bản nguồn, checksum bản nén và người duyệt ở nơi độc lập. Không chạy lại npm ci trong thư mục phát hành vì lệnh này sẽ làm mất client được tạo trước. Không dùng API artifact để migrate. Dùng công cụ DBA riêng có quản lý quyền và SQL đã duyệt.
5. Mount vùng lưu banner bền vững tại uploads/category-banners trong gốc artifact. Cô lập quyền ghi vào vùng đó. Cấp bí mật từ môi trường triển khai đã duyệt, đặt NODE_ENV=production và dùng gốc artifact làm thư mục làm việc cho node dist/src/main.js. Không lưu tệp cấu hình thật vào artifact hoặc các thư mục cha mà ứng dụng đọc. Dựng staging cách ly với DB giả đã xác minh, không bật đồng thời worker cũ và mới, kiểm /api/health/ready, truy vấn kho, QR, banner, API đối tác và nạp ví giả trước khi cân nhắc chuyển lưu lượng. Kiểm cả build web tương ứng.

## Quay lui

Nếu audit hoặc kiểm tra runtime thất bại, dừng phát hành và giữ bản cũ. Nếu đã chuyển phiên bản, dừng nhận ghi và worker mới, soát trạng thái đơn và gửi chưa rõ kết quả trước khi chạy lại bản trước có schema tương thích. Dùng nguyên bộ artifact cũ đã kiểm chứng, không ghép thư mục phụ thuộc giữa hai lần build. Không khôi phục đường nạp thiếu mã hoặc cho phép worker cũ phát lại job chưa rõ trạng thái. Thực hiện đủ [checklist phát hành](DEPLOYMENT_CHECKLIST.md).
