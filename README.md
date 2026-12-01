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

## Cây thư mục

```text
.
├── assets/
│   └── images/                 # Hình ảnh và logo
├── backend/
│   ├── config/                 # Cấu hình cơ sở dữ liệu
│   ├── middleware/             # Xác thực và giới hạn yêu cầu
│   ├── models/                 # Mô hình dữ liệu
│   ├── routes/                 # Các API
│   ├── scripts/                # Lệnh quản trị tài khoản và migration
│   ├── services/               # Nghiệp vụ ứng dụng
│   ├── utils/                  # Tiện ích dùng chung
│   ├── validators/             # Kiểm tra dữ liệu đầu vào
│   └── app.js                  # Khởi tạo máy chủ Express
├── css/
│   └── styles.css              # Giao diện dùng chung
├── database/
│   ├── init-mongo.js
│   ├── mysql-schema.sql
│   ├── seed.js
│   └── sqlserver-schema.sql
├── docs/                       # Tài liệu tính năng
├── docx/                       # Báo cáo đồ án
├── js/                         # JavaScript phía trình duyệt
├── main/                       # Các trang HTML chức năng
├── scripts/                    # Công cụ hỗ trợ phát triển
├── test/                       # Unit test và integration test
├── .env.example                # Mẫu cấu hình môi trường
├── compose.yaml                # Cấu hình Docker Compose
├── Dockerfile
├── index.html                  
├── package.json
└── README.md
