# TVU học phần, chuyên ngành và bộ câu hỏi

## Danh mục và quyền truy cập

- Quản trị viên quản lý chuyên ngành, học phần, gán tối đa một chuyên ngành cho mỗi học phần, thư viện câu hỏi dùng chung và bộ câu hỏi riêng của từng học phần.
- Sinh viên và giảng viên đã đăng nhập có thể tra cứu danh mục tại `/main/catalog.html`.
- Một học phần có thể được phân công cho nhiều giảng viên qua các phân công giảng dạy. Báo cáo giảng viên vẫn chỉ truy vấn các phân công thuộc hồ sơ của giảng viên đang đăng nhập.
- Trang sinh viên hiển thị tất cả học phần và khảo sát đã tạo cho chuyên ngành khớp chính xác với tên/mã trong trường **Khoa** của tài khoản. Khảo sát tự mở theo lịch đã cấu hình, trừ khi quản trị viên đóng thủ công; khảo sát không mở chỉ xem trước, khảo sát đang mở cho phép gửi theo chính sách lượt đánh giá, không cần ghi danh vào lớp cụ thể. Học phần chưa có đợt khảo sát vẫn hiển thị câu hỏi ở chế độ xem trước.
- Giảng viên chỉ xem được khảo sát, điểm và báo cáo của các phân công thuộc hồ sơ mình; trang giảng viên tổng hợp trạng thái các khảo sát và liên kết tới báo cáo Excel đã lọc theo quyền đó.
- Sau khi khảo sát được đóng hoặc hết hạn, sinh viên có thể xem lại câu hỏi, câu trả lời cá nhân và kết quả thang điểm tổng hợp. Bản câu trả lời riêng gắn với tài khoản chỉ được cung cấp cho chính sinh viên; báo cáo giảng viên/quản trị không hiển thị bản này. Kết quả tổng hợp chỉ hiện khi đạt ngưỡng phản hồi tối thiểu và không bao gồm ý kiến văn bản. Các lượt gửi cũ không có bản riêng để khôi phục.

## Quản lý bộ câu hỏi

Trong trang quản trị, mục **Bộ câu hỏi** liệt kê các bộ dùng chung; nút **Xem chi tiết** mở trang câu hỏi theo nhóm. Mỗi học phần dùng đúng một bộ tại một thời điểm. Nút **Xem chi tiết** trong danh sách học phần mở trang hiển thị bộ hiện tại và các câu hỏi, có liên kết quay lại. Khi đổi bộ, câu hỏi của học phần được thay bằng bản sao từ bộ mới; không thể đổi khi học phần có khảo sát đang mở.

Migration `014-tvu-course-question-sets` tạo 10 bộ theo nhóm học phần. Mỗi bộ có đúng 20 câu:

- 15 câu lõi thang điểm 1–5: 10 câu bắt buộc và 5 câu không bắt buộc.
- 3 câu trả lời văn bản riêng về học phần và 2 câu trả lời văn bản riêng về giảng viên; cả 5 câu không bắt buộc.

Câu bắt buộc được đánh dấu `*`; câu không bắt buộc không có dấu này. Câu hỏi văn bản giới hạn tối đa 200 từ; báo cáo tổng hợp không công khai câu trả lời văn bản. Học phần mới được gán bộ **Lập trình và phát triển phần mềm** mặc định; quản trị viên có thể chọn bộ phù hợp hơn.

## Lịch đánh giá theo học phần

Quản trị viên có thể nhập cặp thời gian bắt đầu/kết thúc tại biểu mẫu học phần; phải nhập cả hai hoặc để trống cả hai, và thời gian bắt đầu phải trước thời gian kết thúc. Danh sách chuyên ngành là dropdown có thể tìm kiếm; mỗi học phần chỉ gán được một chuyên ngành.

Thời gian của học phần chỉ được lưu và điền làm mặc định khi quản trị viên tạo khảo sát cho một phân công; mỗi đợt khảo sát dùng lịch riêng của nó. Trong biểu mẫu khảo sát, quản trị viên chọn **Bộ câu hỏi áp dụng**. Mặc định là bộ hiện dùng của học phần, nhưng có thể chọn bộ khác chỉ cho đợt mới; bộ mặc định của học phần và các đợt cũ không bị thay đổi. Tên khảo sát được hệ thống tạo từ tên học phần, năm học và học kỳ; mô tả để trống. Nút **Tạo đợt mới** trong danh sách khảo sát điền sẵn phân công và bộ câu hỏi của đợt đó. Đợt mới có mã khảo sát riêng nên kết quả được lưu riêng; lượt gửi vẫn tuân theo chính sách hiện hành và đợt cũ không bị thay đổi. Khảo sát tự nhận trạng thái **Đang mở** khi ngày giờ hiện tại nằm trong lịch và trạng thái chưa bị quản trị viên đóng thủ công. Trạng thái **Đã đóng** luôn chặn gửi bài, kể cả trong lịch; khảo sát ngoài lịch không nhận đánh giá và chỉ cho xem trước. Có thể mở đồng thời nhiều khảo sát, bao gồm nhiều đợt trên cùng phân công; quản trị viên có thể mở/đóng cả khảo sát liên tục. Sinh viên thuộc chuyên ngành được gán cho học phần thấy mọi khảo sát đã tạo, còn lượt gửi vẫn tuân theo chính sách hiện hành. Khi tạo khảo sát, quản trị viên có thể nhập mốc thời gian khác với mặc định của học phần.

Migration `015-course-survey-schedule` thêm cột thời gian cho học phần hiện có. Migration `016-single-major-per-course` giới hạn mỗi học phần còn tối đa một chuyên ngành; migration dừng an toàn nếu phát hiện liên kết trùng cần xử lý. Migration `017-student-response-archive` bổ sung vùng lưu riêng cho sinh viên xem lại lượt gửi mới. Migration `018-survey-question-set` gắn bộ câu hỏi riêng cho từng đợt khảo sát. Chạy `npm run migrate:mysql` để áp dụng migration mới.

## Nạp dữ liệu TVU

Migration `013-tvu-catalog-and-course-question-bank` nạp snapshot gồm 54 mục đại học từ TVU, trong đó các mục chưa có mã được lưu với mã `NULL` và các mục đang cập nhật được lưu nhưng không công khai. Mã ngành có thể để trống trong quản trị; các ngành đang công khai có thể được tìm kiếm cùng học phần.

Trong mục **Chuyên ngành** của trang quản trị, nút **Đồng bộ ngành TVU** đọc danh mục công khai từ [Danh mục ngành tuyển sinh TVU](https://tuyensinh.tvu.edu.vn/danh-muc-nganh/) qua WordPress REST API. Đồng bộ giữ cả các mục chưa có mã và đang cập nhật, ghi trạng thái công khai theo nguồn, và không xóa dữ liệu thủ công.

Danh sách 59 học phần Công nghệ thông tin được đóng gói trong `database/tvu-information-technology-courses.json` từ tệp do người dùng cung cấp. Migration `012-tvu-information-technology-courses` tự tạo/cập nhật chuyên ngành Công nghệ thông tin (mã `7480201`), thêm các học phần còn thiếu và liên kết chúng với ngành đó. Migration giữ nguyên mã định danh/giảng viên của các học phần đã tồn tại; học phần mới chưa gán giảng viên nên quản trị viên cần phân công sau đó. Migration `013` bổ sung danh mục ngành và thư viện câu hỏi ban đầu; migration `014` đóng gói câu hỏi thành 10 bộ và gán bộ mặc định cho học phần không có khảo sát mở. Học phần đang có khảo sát mở được giữ nguyên cho tới khi khảo sát đóng; sau đó quản trị viên có thể gán một bộ trong trang chi tiết học phần. Chạy `npm run migrate:mysql` để áp dụng các migration chưa chạy.

Trang [TTSV](https://ttsv.tvu.edu.vn/) hiện chưa cung cấp danh mục học phần công khai có thể xác minh. Không tự động truy cập dữ liệu sau đăng nhập. Không gửi thông tin đăng nhập.
