# Rà soát BotDesk ngày 26/12/2026 · Thanh toán, nạp ví và vận hành

**Cảnh báo đỏ. Chưa nên mở bán bằng tiền thật trên bản đang kiểm tra.** Một biên lai 50.000đ có thể tạo 100.000đ số dư dùng được khi kế toán cộng tay trước và ThueApiBank xác nhận sau. Thử nghiệm mua hàng đã dùng hết 100.000đ, tạo đơn `PAID` và một tác vụ giao. Chưa có bằng chứng về thiệt hại thực tế hay số khách bị ảnh hưởng. Toàn bộ số tiền dưới đây là dữ liệu giả.

## Việc nên làm ngay nếu đang nhận tiền

1. **Dừng dùng ô sửa số dư để xử lý nạp chậm**, kể cả sửa ví chung qua trang đối tác. Đối chiếu sao kê ngân hàng, mã giao dịch, ví, nhật ký sửa tiền, đơn và phiếu hoàn trước khi quyết định. Không yêu cầu khách chuyển lần hai. Không tự trừ lại ví theo kết quả phát hiện nghi vấn.
2. **Tách khoản nghi vấn khỏi luồng giao và hoàn**. Giữ tiếp nhận bằng chứng cho QR đã phát hành. Nếu chưa cô lập được các khoản rủi ro, tạm dừng phát hành QR mới và chi tiêu từ ví liên quan. Tắt trạng thái hoạt động của kênh không ngăn mọi khoản cộng tự động. Chưa thay đổi bất kỳ cài đặt nào trong đợt rà soát này.
3. **Với USDT**, giữ các yêu cầu trùng mã, cùng nơi nhận và chồng thời gian để đối chứng người chuyển bằng nguồn độc lập. Không chọn người nhận chỉ dựa vào TxID hoặc việc nhập lại ID Telegram hiện trên màn hình.
4. **Đối chiếu cả hai chiều**. Tìm khách đã chuyển nhưng chưa nhận ví/hàng, và tiền đã cộng/giao/hoàn nhiều lần. Giữ bản ghi gốc, đối chiếu theo từng biên lai, tránh trả lại lần hai khi chứng từ đến chậm. Ưu tiên khiếu nại và đơn đã thu tiền ở `EXCEPTION` hoặc giao hàng chưa rõ kết quả.

**P0** có đường gây thiệt hại trực tiếp hoặc còn thiếu bằng chứng an toàn để tái sử dụng môi trường. **P1** có thể ghi nhầm người, ghi sai phân bổ, làm kẹt tiền hoặc chặn chốt sổ. **P2** ảnh hưởng việc phát hiện, báo cáo hoặc độ tin cậy của kiểm thử.

## P0 · Một khoản nạp có thể được dùng hai lần

**F01 · Đã tái hiện qua HTTP trên API đóng gói, tài khoản ACCOUNTANT và quyền PostgreSQL giới hạn.** Trên cùng tài khoản ngân hàng, bot có kênh BANK và kênh ThueApiBank chưa bật bán. Ghi nhận biên lai BANK 50.000đ với nội dung nạp đúng người, rồi điều chỉnh ví từ 0đ lên 50.000đ. Trước khi có xác nhận tự động, API hoàn tiền vẫn trả `eligible=true` cho toàn bộ khoản này. Thông báo hợp lệ từ ThueApiBank cho cùng mã, nội dung và số tiền trả HTTP 200, ví lên 100.000đ. Gửi lại thông báo, ví vẫn 100.000đ. DB chỉ có một biên lai 50.000đ. Tài khoản SUPPORT bị từ chối sửa ví với HTTP 403.

Hai phép kiểm riêng ở tầng dịch vụ cho thấy số dư 100.000đ mua được đơn tương ứng, và một biên lai khác đã được cộng tay vẫn lập, duyệt được phiếu hoàn 50.000đ đến `COMPLETED` trong khi ví giữ 50.000đ. Phiếu chỉ ghi nhận khoản chi ngoài hệ thống. Không có lệnh chuyển tiền thật hoặc giao hàng qua Telegram trong thử nghiệm.

[UsersService](../../apps/api/src/modules/users/users.service.ts#L209) ghi số dư và nhật ký nhưng không liên kết biên lai. [PaymentsService](../../apps/api/src/modules/payments/payments.service.ts#L786) chỉ thấy biên lai chưa gán nên có thể dùng lại để [cộng ví](../../apps/api/src/modules/payments/payments.service.ts#L917). [RefundService](../../apps/api/src/modules/payments/refund.service.ts#L41) kiểm tra liên kết nạp ví, không thể biết ý định của lần sửa tay. [Giao diện nạp](../../apps/api/src/modules/telegram/telegram.builder.ts#L1229) hướng dẫn liên hệ shop khi kênh cần kiểm tra. Đây là rủi ro khi xử lý thủ công. Gửi trùng một webhook đơn thuần không tạo ra lỗi trong phép thử.

**Điều kiện mở lại** — Có thao tác riêng “Cộng ví từ biên lai” dùng chung khóa với webhook, ghép đơn và hoàn tiền. Ghi liên kết duy nhất đến biên lai, bút toán và số dư trong một giao dịch DB. Tách điều chỉnh ngoài sao kê, bắt buộc lý do và mã yêu cầu. Kiểm thử cả hai thứ tự và đồng thời. Một biên lai 50.000đ chỉ cho phép dùng tối đa 50.000đ và không còn phần hoàn nếu đã nạp đủ. Thông báo đến sau chỉ bổ sung bằng chứng.

## P0 vận hành · Hai việc lịch sử chưa có bằng chứng đóng

[Biên bản 22/12](../nghiem-thu-hai-p0-2026-12-22.md#sự-cố-môi-trường-cần-xử-lý-trước-khi-phát-hành) ghi nhận từng chạy E2E trên cụm mặc định cổng 5433 khi chưa xác minh mục đích, và thông tin kết nối, khóa mã hóa cùng pepper xuất hiện trong đầu ra phiên cũ. [Hồ sơ phát hành](final-review/FINAL_RELEASE_DECISION.md) còn để mở các mục này. Không kết luận cụm đó là production, dữ liệu đã mất hoặc bí mật hiện vẫn còn hiệu lực.

- Nếu tái sử dụng dữ liệu cũ, cần chủ dữ liệu và kế toán xác nhận phạm vi, đối chiếu bản sao lưu, nhật ký, ví, đơn, giữ kho, công việc nền với nguồn độc lập. Nếu đích tách biệt, lưu bằng chứng phân tách.
- Xác minh ai còn quyền đọc bản ghi, bằng chứng thu hồi thông tin truy cập và khả năng phục hồi. Việc thay khóa dữ liệu cần kế hoạch giải mã, mã hóa lại, tính lại dấu kiểm tra và khôi phục thử. Không thay trực tiếp khóa và pepper trên dữ liệu đang dùng.

## P1 · Các tình huống đã tái hiện riêng

| Mã | Kết quả và tác động | Cách khắc phục và kiểm tra |
|---|---|---|
| F02 · Gửi lại yêu cầu sửa ví | [Sửa số dư](../../apps/api/src/modules/users/users.service.ts#L231) chỉ so số dư cũ. Lần đầu 0 → 50.000đ, khách chi hết, gửi lại đúng yêu cầu cũ đưa ví lên 50.000đ lần nữa. DB có hai nhật ký. Cần có thao tác gửi lại, chưa thấy bằng chứng trình duyệt tự gửi. | Gắn mã yêu cầu duy nhất với tác nhân, bot, người dùng và nội dung, lưu kết quả. Tham khảo [luồng đối tác](../../apps/api/src/modules/partners/partner.service.ts#L435). Yêu cầu cũ sau khi chi hết phải trả kết quả lần trước, số dư hiện tại vẫn bằng 0. |
| F03 · Hai khách khai một khoản USDT | Hai yêu cầu 50.000đ, cùng 2 USDT, mạng, địa chỉ, thời hạn và TxID. Dùng phản hồi Binance giả. Kế toán duyệt B trước thì B nhận 50.000đ, A nhận 409, ví A bằng 0. Không có bằng chứng hệ thống xác định ai là người gửi. [Đơn hàng](../../apps/api/src/modules/orders/orders.service.ts#L1009) kiểm tra mơ hồ, [nạp ví](../../apps/api/src/modules/payments/payments.service.ts#L202) không kiểm như vậy. [UI](../../apps/web/src/pages/BinanceDepositReview.tsx#L87) có cảnh báo và yêu cầu nhập lại ID. | Chặn duyệt thông thường khi có nhiều ứng viên trên cả đơn và ví. Yêu cầu chứng cứ xác minh người chuyển, lưu quyết định độc lập. Xử lý lại vẫn chỉ được một lần. |
| F04 · ThueApiBank không đối chiếu trường tài khoản trong mẫu thử | [Bộ đọc](../../apps/api/src/modules/payments/payments.service.ts#L130) lấy phạm vi từ kênh. [Webhook](../../apps/api/src/modules/payments/payments.service.ts#L684) có token hợp lệ, dữ liệu giả bổ sung `accountNumber` và `bankCode` khác cấu hình vẫn ghi `MATCHED` và cộng 75.000đ. [Kết nối ACB](../../apps/api/src/modules/payments/payments.service.ts#L454) xác nhận đọc được lịch sử. Chưa xác minh nhà cung cấp thực tế có gửi hai trường này hay ý nghĩa của chúng. Đây là rủi ro cấu hình sai nguồn, không chứng minh vượt xác thực. | Xác minh hợp đồng dữ liệu từng nguồn và ràng buộc token với đúng tài khoản nhận. Nếu thông tin đích mâu thuẫn, chỉ lưu chờ kiểm tra. Kiểm tra kết nối phải phân biệt đọc được dữ liệu và đã xác minh đích. |
| F05 · Hoàn đơn hết kho chặn chốt sổ | Đơn kho tài khoản đã hết hạn nhận đủ 25.000đ khi không còn hàng. [Xử lý thu](../../apps/api/src/modules/payments/payments.service.ts#L1198) đưa vào `EXCEPTION` có `paidAt`. Ghi hoàn và duyệt phiếu thành công. [Đối soát kho](../../apps/api/src/modules/payments/reconciliation.service.ts#L64) đòi đủ hàng đã xuất ngay cả khi chưa hề giao. Bản xem trước chỉ còn lỗi kho. | Lưu bằng chứng đã xuất hay chưa xuất. Cho phép hoàn không xuất khi có dấu vết hết hàng, không còn tác vụ giao và đủ chứng từ. Vẫn phải chặn thiếu hàng ở đơn thực sự từng xuất. |
| F06 · Duyệt hoàn qua nửa đêm | Dựng mốc ngày giả theo giờ Việt Nam. Ghi đơn đã hoàn và lập phiếu hôm trước, duyệt hôm sau. Biên lai ngày thu chốt được. Dù phiếu đã `COMPLETED`, ngày ghi hoàn báo chi 0đ, thiếu chứng từ và khi chốt trả 409. [Ngày chi lấy từ updatedAt](../../apps/api/src/modules/payments/reconciliation.service.ts#L207), trong khi [đơn đã đảo trạng thái](../../apps/api/src/modules/payments/reconciliation.service.ts#L278). | Lưu riêng thời điểm chi theo sao kê, duyệt và ngày ghi sổ. Cho phép đối soát khoản chờ xác nhận qua ngày. Kiểm tra 23h59 → 00h01, không tính hai lần hoặc sửa bản đã chốt. |
| F07 · Biên lai mới thuộc ngày đã chốt | Chốt ngày D với 10.000đ rồi ghi thêm biên lai 15.000đ mang ngày D. Bản cũ vẫn 10.000đ. D+1 báo biên lai kỳ trước chưa ghi sổ và trả 409. [Kiểm tra ngày](../../apps/api/src/modules/payments/reconciliation.service.ts#L164) và [quy tắc chốt liên tiếp](../../apps/api/src/modules/payments/reconciliation.service.ts#L313) chặn các kỳ tiếp. Đây là chặn an toàn nhưng chưa tìm thấy quy trình xử lý trong ứng dụng. | Bổ sung chứng từ điều chỉnh kỳ trước có hai người xác nhận, dẫn về biên lai, ghi đúng một lần ở kỳ mở. Giữ bất biến bản cũ. |

## P2 · Giới hạn của báo cáo và cảnh báo

- [Biến động ví](../../apps/web/src/pages/DailyReconciliation.tsx#L117) chỉ phản ánh phần nạp từ biên lai nội địa trong [phép tính](../../apps/api/src/modules/payments/reconciliation.service.ts#L188). Không đủ để xác minh tổng số dư khách. Khoản cộng tay 50.000đ trong thử nghiệm vẫn hiện là tiền treo 50.000đ, biến động ví 0đ và không có cảnh báo ở ngày thu. Cần đối chiếu riêng số dư đầu, nạp nội địa và USDT, điều chỉnh, mua Telegram và API, bút toán hoàn thực có, số dư cuối theo từng ví.
- [Đổi trạng thái hoàn](../../apps/api/src/modules/orders/orders.service.ts#L310) và [duyệt phiếu](../../apps/api/src/modules/payments/refund.service.ts#L162) ghi nhận nghiệp vụ. Không tự chuyển tiền hoặc cộng lại ví. Mã chi được kiểm tra định dạng, trùng lặp và người duyệt. Chưa có đối chiếu tự động từng mã chi với người nhận và dòng tiền ra. Cần chứng từ ngoài hệ thống, nhất là đơn dùng ví, USDT và hoàn gộp.
- [Dashboard](../../apps/api/src/modules/dashboard/dashboard.service.ts#L127) tính đơn đối tác, đơn ngân hàng, Binance và MANUAL_DEV ở trạng thái phù hợp, loại đơn POINTS. Tổng này khác phạm vi sổ thu nội địa. Không dùng chênh lệch hai màn hình làm số thiệt hại.
- [Kiểm tra SQL có sẵn](../../scripts/reconciliation-check.sql) trả 0 cho cả 15 mục trên bộ tình huống thử ban đầu, kể cả trường hợp cộng đôi. Cần bổ sung đối chiếu giữa nhật ký chỉnh ví và biên lai.

## Truy vấn cảnh báo bổ sung

[**payment-warning-check.sql**](payment-warning-check.sql) chạy trong giao dịch chỉ đọc, giới hạn 30 giây, trả 11 bộ đếm gộp mọi bot, không xuất danh tính, khóa hay nội dung chuyển tiền. Đã chạy với quyền DB giới hạn trên dữ liệu giả. Trên DB thử HTTP, `manual_and_linked_credit` báo 1. Trên bộ thử đóng gói thông thường cả 11 mục bằng 0. Đây là truy vấn chạy theo yêu cầu, chưa cài lịch hoặc gửi thông báo.

| Chỉ số | Khi lớn hơn 0 |
|---|---|
| `manual_and_linked_credit`, `manual_and_refund`, `manual_and_unlinked_memo` | Đối chiếu ngay từng khoản sửa tăng ví so với nạp đã liên kết, phiếu hoàn hoặc nội dung nạp chưa gắn ví. |
| `repeated_balance_edit_1h` | Xem lại thao tác cùng người thực hiện và cùng cặp số dư trong một giờ. |
| `binance_multi_user_reference`, `thue_account_field_mismatch` | Xác minh người chuyển, mã giao dịch và tài khoản nhận trước khi ghi có. |
| `receipt_missing_from_closed_days`, `order_refund_confirmed_later_day`, `refunded_pool_without_issue` | Kiểm tra khoản đến muộn, ngày chi và lịch sử xuất kho trước khi chốt. |
| `money_received_in_exception`, `bank_refund_waiting` | Lập danh sách ưu tiên xử lý khách đã trả tiền và khoản hoàn chưa xong. Có thể là trạng thái hợp lệ tạm thời. |

Ba chỉ số sửa tăng ví tìm sửa đổi trong 30 ngày gần nhất, ghép gần đúng cùng bot, người, số tiền và thời điểm tạo biên lai trong ±24 giờ. Không bao phủ hết trường hợp nhập số dư đầu kỳ, chỉnh riêng qua đối tác, nội dung đã dọn hoặc sai định dạng. Các bộ đếm khác có thể gồm dữ liệu lịch sử. Không cộng các chỉ số thành số khách. Không tự thu hồi tiền theo kết quả. Cần so với sao kê độc lập và nhật ký đầy đủ trên bản sao được xác minh.

## Bằng chứng kiểm tra và giới hạn

- Bản đang làm tại `1524333` gồm các thay đổi chưa commit. 319 tệp ứng dụng, gói dùng chung, script và manifest khớp SHA-256 với bản sao kiểm tra. Kiểm tra trọng tâm luồng tiền bằng đọc mã và dựng tình huống. Phần còn lại dựa trên kiểm tra mã có chọn lọc và bộ test của dự án.
- Node 22.23.2, PostgreSQL 17 mới tại loopback cổng 58736, DB riêng cho E2E, thử bổ sung, HTTP, API đóng gói và khôi phục. Khóa thử ngẫu nhiên. Không dùng `.env`, cụm `.pgdata`, khách, tiền, Telegram hay tài khoản nhà cung cấp thật. Dịch vụ thử và cụm DB đã dừng.
- Build shared, API, web đạt. **171/171 unit, 189/189 E2E, 32/32 trình duyệt**. Lượt E2E mặc định đạt 188/189, [ca chuyển kênh](../../apps/api/src/test/sepay-e2e.spec.ts#L1429) hết 5 giây. Chạy lại 17 tệp E2E trên DB mới với thời hạn test và hook 30 giây đạt 189/189. Nên tách ca dài để thấy rõ bước chậm. 392 ca không bao gồm các thử nghiệm chẩn đoán bổ sung.
- Kiểm tra API đóng gói với quyền DB giới hạn, phân quyền, hai người hoàn tiền từ trình duyệt, chốt đồng thời, chênh 1đ, đăng xuất và khởi động lại, sao lưu và khôi phục thử đều đạt. Dữ liệu thử nhận đúng khóa và phát hiện khóa hoặc pepper sai. `npm audit` toàn dự án, bỏ dev và bản đóng gói 190 mục đều trả 0 ở lần chạy này. Kết quả này không chứng nhận môi trường thật.
- Các ca về cạnh tranh ví, cấp kho, thanh toán nhiều nguồn, đối tác, nhà cung cấp, giao hàng, vé hỗ trợ, nhân viên và phân quyền theo bot đều đạt ở lượt cuối. Các lỗi cũ về API hoàn tiền 404, hoàn vượt phần chưa phân bổ và nháp ticket không tái hiện ở bản này. Không kiểm thử dịch vụ bên ngoài, hạ tầng mạng, số dư hay sao kê thật.
- Tiêu chí xử lý thanh toán tham khảo [OWASP về tích hợp cổng thanh toán](https://cheatsheetseries.owasp.org/cheatsheets/Third_Party_Payment_Gateway_Integration_Cheat_Sheet.html). Các kết quả cụ thể của BotDesk đến từ mã và phép thử cục bộ.

**Ưu tiên sửa** — Khóa việc dùng lại biên lai và gửi lại chỉnh ví trước. Tiếp theo xử lý người nhận USDT, xác minh nguồn tiền và ba trường hợp chốt sổ. Tái chạy các tình huống nêu trên với hai tác nhân đồng thời, kiểm tra sổ ví và xác nhận hồ sơ vận hành trước khi nhận tiền thật.
