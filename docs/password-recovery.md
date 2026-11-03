# Khôi phục tài khoản sinh viên và giảng viên

## Cấu hình gửi OTP qua SMS

Ứng dụng hỗ trợ Twilio. Đặt các biến sau trong tệp `.env` ở thư mục gốc:

```dotenv
SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=<Twilio Account SID>
TWILIO_AUTH_TOKEN=<Twilio Auth Token>
TWILIO_FROM_NUMBER=<số gửi SMS đã được Twilio cấp, định dạng E.164>
```

Compose chuyển các biến này vào container `app`. Sau khi cập nhật `.env`, áp
dụng cấu hình bằng lệnh `docker compose --env-file .env up --build -d app`.
Không commit `.env` hoặc chia sẻ thông tin xác thực. Khi chưa cấu hình đủ bốn
giá trị, API trả về thông báo dịch vụ SMS chưa sẵn sàng; không có OTP thử nghiệm
nào được in ra log.

Tin nhắn chỉ được gửi sau khi Twilio xác nhận yêu cầu. Lỗi gửi được ghi log
không kèm nội dung tin nhắn, OTP, thông tin xác thực hoặc token.

## Hồ sơ sinh viên và giảng viên

Tài khoản phải đang hoạt động và có số điện thoại E.164 (`+...`) đã được xác
minh. Sinh viên xác minh bằng MSSV và mã lớp đang ghi danh; giảng viên xác minh
bằng họ tên và khoa/bộ môn trong hồ sơ. Email là tùy chọn để hỗ trợ trường hợp
người dùng quên email đăng nhập. Sau khi xác minh OTP, người dùng có thể xem
email và một số thông tin hồ sơ đã lưu hoặc tiếp tục đặt lại mật khẩu. Mật khẩu
mới của sinh viên/giảng viên dài từ 8 đến 20 ký tự. Mật khẩu admin dùng quy
trình riêng và không được khôi phục qua luồng này.

Bảng MySQL `users` lưu số điện thoại và trạng thái xác minh. Hồ sơ không có số
điện thoại hoặc chưa được xác minh không thể dùng để khôi phục. Quản trị viên
đăng ký số điện thoại và chỉ đánh dấu xác minh sau khi kiểm tra theo quy trình
được đơn vị phê duyệt, trong mục quản lý tài khoản. Sinh viên/giảng viên tự
thêm hoặc thay đổi số điện thoại tại trang hồ sơ của mình; admin chỉ xem và
quản lý trạng thái xác minh, không nhập hoặc thay số thay người dùng.

## Bảo vệ và kiểm thử

CAPTCHA, OTP, quyền đặt lại mật khẩu và giới hạn theo tài khoản/số điện thoại/IP
được lưu trong MySQL; các giá trị bí mật chỉ được lưu dưới dạng HMAC. CAPTCHA
và OTP hết hạn sau 5 phút, OTP bị giới hạn số lần thử và quyền đặt lại hết hạn
sau 10 phút. Sau khi đổi mật khẩu, các phiên đăng nhập hiện có bị thu hồi.

Chạy bộ kiểm thử nhanh và bộ kiểm thử MySQL tích hợp trên cơ sở dữ liệu thử
nghiệm chuyên dụng có tên kết thúc bằng `_test`:

```powershell
npm test
docker compose --env-file .env --env-file .env.mysql run --rm `
  -e MYSQL_DATABASE=teaching_quality_test `
  -e MYSQL_INTEGRATION_TESTS=true app npm run test:integration
```

Kiểm thử tích hợp dùng SMS provider giả, không gửi tin nhắn thật. Gửi SMS thật
chỉ có thể được xác nhận sau khi cấu hình thông tin Twilio hợp lệ và kiểm tra
trên một tài khoản/số điện thoại thử nghiệm được cho phép.
