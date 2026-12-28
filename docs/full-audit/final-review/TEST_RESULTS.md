# Kết quả nghiệm thu ngày 26/12/2026

**392/392 đạt, 0 bỏ qua.** Lượt chính dùng bản sao sạch có cả tệp mới trong cây làm việc. Mốc cũ lấy từ [đánh giá 26/12](../REVIEW-2026-12-26.md). Số lần chạy lại, smoke và phép đo SQL không cộng vào tổng số ca.

| Bộ kiểm thử | Trước | Sau | Thời gian lệnh |
|---|---:|---:|---:|
| npm test | 165/165 | 171/171 trong 28 tệp | 13,8 giây |
| npm run test:e2e | 154/154 | 189/189 trong 17 tệp | 158,8 giây, gồm build API |
| node --test apps/web/test/*.cjs | 20/24 | 32/32 | 57,3 giây |
| **Tổng** | **339/343** | **392/392** | **0 lỗi** |

## Môi trường và các bước độc lập

Windows x64, Node 22.24.0, npm 11.21.3, Prisma 6.19.3, PostgreSQL 17.11, Chrome 159.0.8154.113 và playwright-core 1.66.1. Cụm mới chỉ nghe 127.0.0.1 cổng 57184. Dùng TEST_DATABASE_URL, TEST_DATABASE_DIRECTORY và [kiểm tra đích thật](../../../apps/api/src/test/verify-test-database.ts) cho tên DB, host, cổng và thư mục. Đăng nhập giả, dữ liệu tổng hợp. Các dịch vụ ngoài được giả lập hoặc chặn. Hoạt động tải công cụ và kiểm npm audit tách khỏi kiểm thử nghiệp vụ.

| Kiểm tra | Kết quả |
|---|---|
| npm ci --offline --no-fund --no-audit | 510 gói từ cache, 48,8 giây. npm ls --all đạt trong 2,3 giây |
| Prisma validate, generate và migrate diff từ rỗng | Đạt. Kiểm DDL, 35 bảng, 7 trigger, 2 CHECK và 4 index cho phiếu hoàn |
| Thử rollback index trên bản khôi phục | Gỡ và cài lại, chạy lại SQL, so phiếu và kỳ chốt. Không thay đổi bằng chứng. [Chi tiết](DATABASE_MIGRATION.md) |
| npm run build | Shared, Nest và Vite đạt trong 68,6 giây |
| npm run typecheck -w @bot/api và -w @bot/web | Hai lệnh noEmit đạt trong 24,5 và 24,3 giây. Dùng TypeScript 5.9.3 theo workspace |
| npm audit và npm audit --omit=dev | Cả hai bằng 0. Toàn cây 625 mục, giảm từ 2 critical, 3 high và 4 moderate |
| Đóng gói API độc lập | 0 cảnh báo trên 190 mục, bằng mốc trước. Kiểm phụ thuộc, nạp thư viện và xuất ảnh VietQR |
| Kiểm lại E2E | 117/117 trong 10 tệp trên review_races, 104,56 giây trong Vitest. Bao gồm tranh chấp, SePay, quyền, kho và nghiệp vụ tiền |
| Kiểm lại trình duyệt tuần tự | 32/32 trong 79,8 giây. Không hủy, bỏ qua hay đánh dấu chờ |
| Kiểm tra tệp | git diff --check và kiểm tệp mới bằng index tạm. Kiểm cú pháp Bash và đọc YAML của workflow. GitHub Actions trên Ubuntu chưa chạy |

npm 11 còn thông báo về 6 mục có script cài đặt chưa có chính sách allowScripts. Không cấp phép hàng loạt. Thông báo này độc lập với kết quả kiểm lỗ hổng. Cần duyệt script trước khi đổi chính sách cài trên runner.

## Smoke trên gói API và web đã build

Dùng [package-api-runtime.mjs](../../../scripts/package-api-runtime.mjs) tạo thư mục mới ngoài cây build và [smoke-runtime.cjs](../../../scripts/smoke-runtime.cjs) chạy API từ gói đó. NODE_ENV=production, BOTDESK_ENV_ONLY=true, API_BIND_HOST=127.0.0.1, cổng 47861. Tài khoản chuẩn bị dữ liệu tách khỏi tài khoản runtime. Trình duyệt nhận tệp tĩnh từ bản build qua Playwright và gửi HTTP thật đến API localhost.

- Readiness đạt với login giới hạn. Thử khởi động riêng bằng chủ DB trên review_spare bị chặn trước khi mở cổng, tiến trình thoát mã 1. Đăng nhập, kiểm header, từ chối SUPPORT bằng 403 và yêu cầu chéo bot bằng 404.
- Chạy 17 địa chỉ ở 1440, 820 và 390 px. Bao gồm dashboard, bot, danh mục, sản phẩm, kho, đơn, khách, ticket, phát tin, nguồn, đối tác, cài đặt, hồ sơ, hoạt động, gói, thanh toán và shop. Không thấy lỗi console, lỗi trang, phản hồi HTTP lỗi hoặc tràn ngang trong lượt duyệt. OWNER mở đối soát và lập phiếu ở 390 px, ACCOUNTANT xác nhận ở 820 px. Đúng hai audit và một phiếu, không phát sinh nạp ví hay job.
- Tạo phiên bản mẫu tin, đọc lại và khôi phục qua API. Hai bản mã hóa không lộ trong phản hồi nhật ký.
- Tái hiện 10.000đ đã phân bổ hết cho đơn 25.000đ hết hạn. GET chỉ rõ sai phần chưa phân bổ, POST 409, không ghi bản chốt. D1 có 35.000đ, lệch 1đ bị chặn. Hai yêu cầu đồng thời trả 201 và 409. D2 ghi chi hoàn 10.000đ, ghép muộn 25.000đ, tiền treo giảm 35.000đ, hai điều chỉnh và D1 giữ nguyên.
- Logout trả phiên về trạng thái không hợp lệ, yêu cầu dùng lại nhận 401. Dừng tiến trình và khởi động lại vẫn giữ thu hồi phiên, phiếu hoàn và kỳ chốt. Phép thử này chưa đo việc chờ xử lý hết yêu cầu đang chạy khi tắt dịch vụ.
- pg_dump từ review_livecheck và pg_restore --single-transaction --exit-on-error vào review_restored trống. So toàn bộ phiếu và kỳ chốt bằng nhau. Giải mã 6/6 trường, gồm hai bản mẫu, khớp 1 dấu nhận diện. Khóa giả sai làm hỏng kiểm tra 6/6 trường, pepper giả sai gây 1 sai lệch. Cả hai lượt âm đều trả mã lỗi dự kiến. Truy vấn giám sát phát hiện đúng một dòng sai cố ý, 14 chỉ số khác bằng 0.

## Các lần chạy cần lưu ý

Đã so SHA-256 của 325 tệp ngoài tài liệu và cấu hình môi trường với bản chạy chính. Hai tệp điều phối CI thay đổi sau lượt này để thêm bước smoke trên schema sao chép trước E2E. Đã kiểm lại cú pháp và chạy lại gói thành công trên review_ciclone và review_cirestore, gồm cả các trường hợp sai khóa và pepper. Khi chuẩn bị lượt lặp, một lần truyền lặp tiền tố tên DB bị dừng ở bước kiểm tra kết nối trước khi tạo dữ liệu.

- Hai tác vụ khởi tạo ban đầu cùng chọn một DB giả. Một giao dịch DDL bị hủy. Đã tạo lại theo thứ tự và xác minh đích trước khi chạy các bộ thử. Đích phục hồi đầu có sẵn schema được giữ riêng, tạo DB trống khác để phục hồi.
- Bản trung gian có 37 E2E lỗi và 61 bị bỏ qua. Đã bỏ phụ thuộc tài khoản có sẵn bằng actor thử không đăng nhập được và sửa đường dẫn tài nguyên Nest CLI 12 khiến thẻ VietQR rơi về kích thước dự phòng. Đã kiểm lại toàn bộ.
- Một lượt 185/186 có ca chuyển kênh vượt 5 giây khi nhiều build cùng chạy. Không tăng timeout hay hạ yêu cầu. Ca này đạt ở cả lượt chính và lượt chạy lại. Chưa đủ dữ liệu để loại trừ hoàn toàn sự phụ thuộc tải máy.
- Lượt đầu trong trình duyệt cách ly phát hiện font tải từ Google. Đã đóng gói Inter cùng web, duyệt lại cả ba kích thước. Các ca ticket, bộ lọc review và lý do từ chối đều đạt sau khi sửa.

## Gói QA trên Windows x64

| Tệp | Byte | Số tệp | SHA-256 |
|---|---:|---:|---|
| BotDesk-API-QA-20261226.zip | 77.002.900 | 8.896 | `289E099DF930C275E246643E39C6AA1F190FFE98384BCAC068402DE0934EFBAF` |
| BotDesk-Web-QA-20261226.zip | 1.337.375 | 90 | `AE316C01B9DDE012E396E7EF206674094E46B6CC698975196F45418172525351` |

Đã kiểm cấu trúc ZIP và tính lại SHA-256. Gói dùng để kiểm tra nội bộ. Phải tạo lại và xác minh trên nền tảng triển khai. Xem [quyết định phát hành](FINAL_RELEASE_DECISION.md).
