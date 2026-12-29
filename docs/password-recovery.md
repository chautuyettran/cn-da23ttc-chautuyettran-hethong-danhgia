# Khôi phục tài khoản sinh viên và giảng viên

Tính năng khôi phục mật khẩu xác minh người dùng bằng CAPTCHA và mã OTP gửi
qua SMS. Tài khoản quản trị không sử dụng luồng khôi phục này.

## Cấu hình gửi OTP qua SMS

Ứng dụng hỗ trợ Twilio. Khi chạy cục bộ với XAMPP, bật dịch vụ MySQL trong
XAMPP, sau đó thêm các biến sau vào `.env.mysql` ở thư mục gốc dự án:

```dotenv
SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=<Twilio Account SID>
TWILIO_AUTH_TOKEN=<Twilio Auth Token>
TWILIO_FROM_NUMBER=<số gửi SMS do Twilio cấp, định dạng E.164>
```

`.env.mysql` đã được Git bỏ qua. Không commit file này hoặc chia sẻ thông tin
xác thực Twilio. Sau khi cập nhật cấu hình, khởi động lại máy chủ Node.js:

```powershell
npm start
```

Ứng dụng chạy tại `http://localhost:3000`; không cần dùng Apache để phục vụ
trang web. Khi thiếu một trong các giá trị cấu hình, tính năng báo dịch vụ SMS
chưa sẵn sàng và không in OTP thử nghiệm vào log. Tin nhắn chỉ được xem là gửi
thành công khi Twilio xác nhận. Lỗi gửi được ghi log mà không kèm nội dung tin
nhắn, OTP, thông tin xác thực hoặc token.

## Điều kiện xác minh

- Tài khoản sinh viên hoặc giảng viên phải đang hoạt động.
- Tài khoản phải có số điện thoại quốc tế hợp lệ (định dạng E.164, bắt đầu
  bằng `+`) và số điện thoại đó đã được xác minh.
- Sinh viên xác minh bằng email đăng nhập và số điện thoại đã xác minh.
- Giảng viên xác minh bằng họ tên, khoa/bộ môn và email đăng nhập trong hồ sơ.
- Email đăng nhập là bắt buộc cho cả luồng lấy lại mật khẩu và đổi mật khẩu.
- Sau khi xác minh OTP, người dùng có thể xem email và một số thông tin hồ sơ
  đã lưu hoặc tiếp tục đặt lại mật khẩu.
- Mật khẩu mới của sinh viên/giảng viên dài từ 8 đến 20 ký tự. Mật khẩu quản
  trị viên được xử lý riêng.

Số điện thoại và trạng thái xác minh được lưu trong bảng MySQL `users`. Người
dùng có thể tự thêm hoặc đổi số điện thoại ở trang hồ sơ; khi số điện thoại
thay đổi, trạng thái xác minh được đặt lại. Quản trị viên chỉ đánh dấu số điện
thoại đã xác minh sau khi kiểm tra theo quy trình được đơn vị phê duyệt; không
nhập hoặc đổi số thay người dùng.

## Bảo vệ tài khoản

- CAPTCHA và OTP hết hạn sau 5 phút; OTP bị giới hạn số lần thử và thời gian
  gửi lại.
- Mã CAPTCHA, OTP và thông tin định danh nhạy cảm trong các thử thách được
  lưu dưới dạng HMAC, không lưu mã OTP dạng rõ.
- Quyền đặt lại mật khẩu hết hạn sau 10 phút.
- Sau khi đổi mật khẩu, các phiên đăng nhập hiện có bị thu hồi.

## Kiểm thử với XAMPP

Chạy unit test:

```powershell
npm test
```

Kiểm thử tích hợp cần một cơ sở dữ liệu MySQL thử nghiệm riêng có tên kết thúc
bằng `_test`; không dùng cơ sở dữ liệu chứa dữ liệu thật. Tài khoản MySQL cấu
hình trong `.env.mysql` cần quyền trên cơ sở dữ liệu thử nghiệm đó. Sau khi
tạo cơ sở dữ liệu, chạy:

```powershell
$env:MYSQL_DATABASE = 'teaching_quality_test'
$env:MYSQL_INTEGRATION_TESTS = 'true'
npm run test:integration
```

Các kiểm thử tích hợp dùng SMS provider giả, không gửi tin nhắn thật. Việc
kiểm thử gửi SMS thật cần cấu hình Twilio hợp lệ và dùng tài khoản/số điện
thoại thử nghiệm được cho phép.
