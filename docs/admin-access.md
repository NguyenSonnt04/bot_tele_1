# Đăng nhập Web Admin

## Cài mới

Khi chạy `npm run dev` lần đầu trên máy cục bộ chưa có `.env`, trình cài đặt tạo khoá riêng và mật khẩu ngẫu nhiên. Đọc `SEED_ADMIN_USERNAME` và `SEED_ADMIN_PASSWORD` trong `.env` tại thư mục gốc. Đăng nhập từ máy tin cậy, đổi mật khẩu trong hồ sơ rồi xoá giá trị `SEED_ADMIN_PASSWORD`. Không gửi tệp này qua chat hoặc lưu trong Git.

Nếu tự tạo `.env`, đặt `DATABASE_URL` trước khi chạy thiết lập. Chạy lệnh dưới đây bốn lần và dùng một kết quả riêng cho mỗi biến `JWT_SECRET`, `APP_ENCRYPTION_KEY`, `APP_HASH_PEPPER` và `SEED_ADMIN_PASSWORD`.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## Nâng cấp

Dừng API và các tiến trình giao hàng trước khi nâng cấp. Sau khi sao lưu và kiểm tra các biến môi trường bên dưới, chạy từ thư mục gốc với đúng cơ sở dữ liệu đích. Cập nhật API và web cùng phiên bản.

```sh
npm run db:generate
npm run db:push
npm run db:triggers
npm run build
```

Dùng lệnh `npm run db:push` của dự án để khôi phục cờ chặn thủ công theo nhật ký trước khi đồng bộ schema. Kiểm tra lại các trường hợp thiếu nhật ký, nhãn Đã hoàn tiền cũ chưa có trạng thái hệ thống tương ứng và đơn còn chờ giao. Đơn kho vô hạn tạo từ bản này lưu riêng nội dung đã mã hoá. Đơn cũ thiếu bản lưu vẫn đọc nội dung sản phẩm hiện tại. Đối chiếu các đơn đó trước khi thay đổi sản phẩm.

Ứng dụng tích hợp ngoài cần gửi `expectedBalance` khi sửa ví, `expectedRefundVnd` khi ghi nhận hoàn khoản thu một phần và `orderCode` khi gửi câu trả lời nhận hàng trên web.

Sao lưu cơ sở dữ liệu cùng khoá mã hoá và pepper vào nơi an toàn. Giữ nguyên `APP_ENCRYPTION_KEY` và `APP_HASH_PEPPER` để đọc được dữ liệu cũ và kiểm tra trùng. Nếu trước đây dùng giá trị dự phòng trong mã nguồn, cần khôi phục đúng giá trị cũ từ bản triển khai trước khi nâng cấp. Đổi khoá mã hoá cần quy trình mã hoá lại dữ liệu. Đổi pepper cần tính lại mã kiểm tra trùng.

Thiết lập `JWT_SECRET` riêng bằng lệnh trên nếu đang dùng khoá mẫu hoặc khoá ngắn hơn 32 ký tự. Sau khi nâng cấp, tất cả quản trị viên phải đăng nhập lại. Mật khẩu mẫu cũ đã bị chặn. Chạy lại seed không đổi mật khẩu của tài khoản đã tồn tại.

## Đồng bộ mật khẩu từ `.env`

Khi cần đặt lại mật khẩu cho Super Admin đang hoạt động, kiểm tra `DATABASE_URL` trong `.env` ở thư mục gốc. Đặt `SEED_ADMIN_USERNAME` đúng tên đăng nhập. Nếu đã đặt `INTERNAL_ADMIN_USERNAME`, tên này cũng phải trùng khớp.

Đặt `SEED_ADMIN_PASSWORD` theo quy tắc đổi mật khẩu trong hồ sơ. Mật khẩu phải có ít nhất 6 ký tự, tối đa 72 byte, không có khoảng trắng ở hai đầu và khác mật khẩu mẫu đã công khai. Nên dùng mật khẩu riêng có ít nhất 16 ký tự. Khi tạo tài khoản lần đầu, hệ thống vẫn yêu cầu tối thiểu 16 ký tự. Nếu mật khẩu chứa dấu `#`, đặt toàn bộ giá trị trong dấu ngoặc kép.

Chạy `npm run admin:sync-env -- admin` tại thư mục gốc, thay `admin` bằng tên tài khoản cần đồng bộ. Lệnh cập nhật mật khẩu, thu hồi mọi phiên của tài khoản và ghi nhật ký trong cùng một giao dịch. Lệnh không in mật khẩu. Đăng nhập bằng giá trị bên trong dấu ngoặc kép rồi lưu mật khẩu vào nơi an toàn. Bạn có thể xoá giá trị này khỏi `.env` sau đó.

Đăng nhập luôn kiểm tra mật khẩu trong cơ sở dữ liệu. Chỉ sửa `.env` hoặc khởi động lại ứng dụng sẽ không ghi đè mật khẩu đã đổi trong hồ sơ.

## Khôi phục Super Admin

Trên máy chủ tin cậy, kiểm tra `DATABASE_URL` trỏ đúng cơ sở dữ liệu. Trong cửa sổ terminal riêng không ghi nhật ký, từ thư mục gốc chạy `npm run admin:reset -- admin`, thay `admin` bằng đúng tên đăng nhập Super Admin đang hoạt động.

Lệnh đặt mật khẩu ngẫu nhiên, thu hồi mọi phiên của tài khoản, ghi nhật ký khôi phục và hiển thị mật khẩu mới một lần. Đăng nhập và đổi mật khẩu trong hồ sơ. Nếu bật `INTERNAL_ADMIN_USERNAME`, chỉ tài khoản được cấu hình mới được phép đăng nhập. Nếu từng dùng mật khẩu mặc định trên máy chủ công khai, hãy kiểm tra nhật ký truy cập, quyền nhân viên và tài khoản nhận tiền trước khi mở bán lại.
