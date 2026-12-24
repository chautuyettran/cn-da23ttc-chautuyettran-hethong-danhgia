<<<<<<< HEAD
# Hệ thống đánh giá và phản hồi chất lượng giảng dạy
=======
# Đề tài: Xây dựng ứng dụng đánh giá và phản hồi chất lượng giảng dạy dựa trên Chart.js và Express.js
# Giảng viên hướng dẫn:
- ThS. Nguyễn Khắc Quốc
# Sinh viên thực hiện
- Họ và tên: Châu Tuyết Trân
- MSSV: 110122189
- Lớp: DA23TTC
- Số điện thoại: 0342218606
- Mail sinh viên: 110122189@st.tvu.edu.vn
- Mail cá nhân: chautuyettran12@gmail.com
>>>>>>> 1e3d40910ac37f644839dbcefbcef9b00d2a22ab

Ứng dụng web giúp sinh viên gửi đánh giá học phần, giảng viên xem kết quả tổng hợp và quản trị viên quản lý dữ liệu khảo sát. Giao diện được xây dựng bằng HTML, CSS và JavaScript; máy chủ dùng Node.js/Express và cơ sở dữ liệu MySQL.

## Người thực hiện

- **Giảng viên hướng dẫn:** ThS. Nguyễn Khắc Quốc
- **Sinh viên:** Châu Tuyết Trân
- **MSSV:** 110122189
- **Lớp:** DA23TTC

## Chức năng chính

### Sinh viên

- Xem và trả lời các khảo sát dành cho lớp đã ghi danh.
- Quản lý thông tin cá nhân và ảnh đại diện.
- Sử dụng quy trình khôi phục mật khẩu; gửi OTP qua SMS cần cấu hình nhà cung cấp SMS.

### Giảng viên

- Xem các học phần và lớp được phân công.
- Theo dõi kết quả, điểm trung bình và báo cáo đánh giá theo học phần.

### Quản trị viên

- Quản lý tài khoản, giảng viên, sinh viên, lớp và ghi danh.
- Quản lý học phần, câu hỏi, phân công giảng dạy, khảo sát và chính sách gửi đánh giá.
- Xem các bài đánh giá và báo cáo tổng hợp.

Một học phần thuộc về một giảng viên. Mã học phần có thể được dùng lại cho giảng viên khác; cùng giảng viên không thể tạo hai học phần trùng mã. Mỗi học phần có thể được phân công cho nhiều lớp ở các năm học hoặc học kỳ khác nhau.

## Yêu cầu

- Node.js 18 trở lên và npm.
- MySQL hoặc MariaDB. Có thể dùng MySQL đi kèm XAMPP.
- Trình duyệt web hiện đại.

## Chạy cục bộ với XAMPP

Ứng dụng được phục vụ bởi Express tại cổng 3000. Khi dùng XAMPP, chỉ cần bật dịch vụ **MySQL**; không cần bật Apache để phục vụ trang web.

### 1. Tạo cơ sở dữ liệu và tài khoản MySQL

Mở XAMPP Control Panel và khởi động MySQL. Trong phpMyAdmin, mở thẻ **SQL** và tạo cơ sở dữ liệu cùng tài khoản riêng cho ứng dụng. Thay mật khẩu mẫu bên dưới bằng mật khẩu mạnh của bạn:

```sql
CREATE DATABASE teaching_quality
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'tqe_app'@'127.0.0.1'
  IDENTIFIED BY 'ThayBangMatKhauManh';

GRANT ALL PRIVILEGES ON teaching_quality.* TO 'tqe_app'@'127.0.0.1';
```

Nếu cơ sở dữ liệu hoặc tài khoản đã tồn tại, không chạy lại các câu lệnh tạo tương ứng. Đảm bảo MySQL của XAMPP đang dùng cổng 3306 hoặc cập nhật cổng ở bước cấu hình.

### 2. Cấu hình môi trường

Tạo file `.env.mysql` ở thư mục gốc dự án. File này đã được Git bỏ qua; không chia sẻ hoặc đưa thông tin đăng nhập vào Git.

```dotenv
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_DATABASE=teaching_quality
MYSQL_USER=tqe_app
MYSQL_PASSWORD=ThayBangMatKhauManh
MYSQL_POOL_SIZE=10

PORT=3000
NODE_ENV=development
COOKIE_SECURE=false
MIN_REPORT_RESPONSES=5
JWT_SECRET=thay-bang-chuoi-bi-mat-it-nhat-32-ky-tu

ADMIN_NAME=Quan tri vien
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=MatKhauQuanTriItNhat12KyTu
```

`JWT_SECRET` phải có ít nhất 32 ký tự. Email quản trị không được thuộc miền `@st.tvu.edu.vn` hoặc `@tvu.edu.vn`. Mật khẩu quản trị phải dài ít nhất 12 ký tự. Bạn có thể tạo chuỗi bí mật bằng lệnh:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Tạo tài khoản MySQL có mật khẩu không rỗng; ứng dụng yêu cầu biến `MYSQL_PASSWORD` phải được cấu hình.

### 3. Cài đặt, khởi tạo và chạy ứng dụng

Chạy các lệnh sau trong PowerShell tại thư mục dự án:

```powershell
npm install
npm run migrate:mysql
npm run provision-admin
npm start
```

Migration tạo/cập nhật cấu trúc cơ sở dữ liệu. Máy chủ cũng tự kiểm tra migration khi khởi động, nên những lần chạy tiếp theo chỉ cần `npm start`.

Mở [http://localhost:3000](http://localhost:3000). Có thể kiểm tra kết nối máy chủ và cơ sở dữ liệu tại [http://localhost:3000/api/health](http://localhost:3000/api/health).

Nếu cổng 3000 đang được sử dụng, đổi `PORT` trong `.env.mysql`. Nếu MySQL không chạy ở cổng 3306, đổi `MYSQL_PORT` tương ứng.

## Luồng thiết lập dữ liệu

1. Đăng nhập bằng tài khoản quản trị đã tạo.
2. Tạo hồ sơ giảng viên và lớp học.
3. Tạo học phần, chọn giảng viên giảng dạy.
4. Vào **Phân công giảng dạy** để gắn học phần với lớp, năm học và học kỳ.
5. Tạo tài khoản sinh viên và ghi danh sinh viên vào lớp.
6. Tạo khảo sát hoặc dùng khảo sát liên tục theo phân công.
7. Sinh viên đăng nhập để trả lời; giảng viên và quản trị viên xem kết quả theo quyền hạn.

Kết quả tổng hợp của giảng viên tuân theo ngưỡng phản hồi tối thiểu. Mặc định ngưỡng là 5; có thể thay đổi bằng `MIN_REPORT_RESPONSES`.

## Kiểm thử và kiểm tra mã

```powershell
npm run check
npm test
```

Các kiểm thử tích hợp MySQL mặc định bị bỏ qua. Để chạy, cần dùng một cơ sở dữ liệu thử nghiệm riêng có tên kết thúc bằng `_test`, không dùng cơ sở dữ liệu đang chứa dữ liệu thật:

```powershell
$env:MYSQL_DATABASE = 'teaching_quality_test'
$env:MYSQL_INTEGRATION_TESTS = 'true'
npm run test:integration
```

Đảm bảo tài khoản MySQL trong cấu hình có quyền trên cơ sở dữ liệu thử nghiệm đó.

## Cấu hình Docker và các schema khác

`Dockerfile`, `compose.yaml` và các file cấu hình môi trường mẫu được giữ lại cho môi trường Docker. Chạy bằng XAMPP không yêu cầu Docker và không cần xóa các file đó. Khi kết nối XAMPP, dùng `MYSQL_HOST=127.0.0.1`; tên máy chủ `mysql` chỉ dùng trong mạng Docker Compose.

Ứng dụng hiện tại sử dụng MySQL/MariaDB. `database/mysql-schema.sql` là schema do migration sử dụng. Các file MongoDB hoặc SQL Server trong thư mục `database/` không được dùng làm cơ sở dữ liệu runtime của ứng dụng hiện tại.

## Cấu trúc dự án

```text
.
├── assets/                 # Hình ảnh và logo
├── backend/
│   ├── config/             # Cấu hình MySQL
│   ├── middleware/         # Xác thực và giới hạn yêu cầu
│   ├── models/             # Mô hình và truy vấn dữ liệu
│   ├── routes/             # API
│   ├── scripts/            # Migration và quản trị tài khoản
│   ├── services/           # Nghiệp vụ ứng dụng
│   ├── utils/              # Tiện ích dùng chung
│   ├── validators/         # Kiểm tra dữ liệu đầu vào
│   └── app.js              # Máy chủ Express
├── css/                    # Giao diện dùng chung
├── database/               # Schema và dữ liệu mẫu
├── docs/                   # Tài liệu tính năng
├── js/                     # JavaScript phía trình duyệt
├── main/                   # Các trang chức năng
├── scripts/                # Công cụ hỗ trợ phát triển
├── test/                   # Unit test và kiểm thử tích hợp
├── .env.example            # Mẫu biến môi trường
├── .env.mysql.example      # Mẫu biến MySQL cho Docker
├── compose.yaml            # Cấu hình Docker Compose
├── Dockerfile
├── index.html
├── package.json
└── README.md
```

## Tài liệu bổ sung

- [Hồ sơ sinh viên](./docs/student-profile.md)
- [Khôi phục mật khẩu](./docs/password-recovery.md)
