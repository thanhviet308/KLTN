# Hệ thống chat và gọi video realtime đa nền tảng tích hợp AI

Ứng dụng giao tiếp trực tuyến trên Web và Android, hướng đến việc kết hợp nhắn tin, gọi thoại, gọi video và các tiện ích AI trong cùng một hệ thống. Phần mềm được xây dựng trong khuôn khổ đồ án tốt nghiệp của sinh viên Nguyễn Thành Việt.

> Dự án đang trong giai đoạn phát triển. Các chức năng dưới đây là phạm vi dự kiến xây dựng.

## Chạy backend hiện tại

Backend dùng NestJS + TypeORM + SQL Server. Đã có schema đầy đủ theo doc 02 và API đăng ký, đăng nhập, refresh, đăng xuất, lấy tài khoản hiện tại. Hướng dẫn sử dụng và bảo mật nằm trong [Users và Authentication](docs/09-users-authentication.md).

1. Chạy SQL Server; tạo database `pingpong` và tài khoản riêng `realtime_chat_app` có quyền trên database đó.
2. Sao chép `apps/api/.env.example` thành `apps/api/.env`, điền mật khẩu thực vào `DATABASE_URL` (URL-encode ký tự đặc biệt) và sinh `JWT_ACCESS_SECRET` theo doc 09. Không commit `.env`.
3. Chạy các lệnh từ gốc repository:

```powershell
npm.cmd ci
npm.cmd run db:migrate
npm.cmd run dev:api
```

Local đã được tạo lại tại `127.0.0.1:5432`, database `pingpong`, dùng tài khoản riêng `realtime_chat_app` không có quyền superuser. Mật khẩu được sinh ngẫu nhiên và chỉ lưu trong `.env`.

- Liveness: `GET http://127.0.0.1:3000/api/v1/health/live`.
- Readiness: `GET http://127.0.0.1:3000/api/v1/health/ready` kiểm tra DB thật; trả 503 nếu DB không đáp ứng.
- Kiểm tra code: `npm.cmd run check`.
- Xem trạng thái migration: `npm.cmd run db:show`.

`db:migrate` chạy migration TypeORM cho 18 bảng ứng dụng (15 bảng ban đầu, 2 bảng lịch sử và 1 bảng xác minh đăng ký); `typeorm_migrations` theo dõi phiên bản và `typeorm_metadata` lưu thông tin generated columns, tổng cộng 20 bảng. Entity nằm trong `apps/api/src/modules/database/entities`, migration trong `apps/api/src/modules/database/migrations`. Migration chạy trong transaction, có advisory lock chống chạy đồng thời. Không còn runner SQL hoặc bảng `schema_migrations` cũ.

Đăng ký Web có ba bước: email → mã xác minh → tên/mật khẩu/xác nhận mật khẩu. Cấu hình SMTP và hợp đồng API mới xem [doc 10](docs/10-dang-ky-xac-minh-email.md).

Web hỗ trợ quên mật khẩu qua mã email, đặt mật khẩu mới và thu hồi các phiên cũ.
Cần chạy migration `PasswordReset1793577600000`; xem [hướng dẫn và kiểm thử](apps/api/tests/password-reset.md).

Web hỗ trợ biệt danh từng thành viên và 6 nền đoạn chat tại **Thông tin cuộc trò chuyện → Tùy chỉnh đoạn chat**.
Các tùy chỉnh áp dụng chung cho mọi thành viên, lưu riêng theo cuộc trò chuyện; thành viên hiện tại có thể thay đổi hoặc khôi phục mặc định.
Chạy migration `ConversationCustomization1794355200000` trước khi khởi động API mới (`npm run db:migrate`).
Đoạn chat đang mở cập nhật tùy chỉnh mỗi 15 giây hoặc khi quay lại cửa sổ; danh sách hội thoại cập nhật theo chu kỳ sẵn có.
Kiểm thử tính năng: `npm run test:chat-customization`.

Web có trợ lý AI tóm tắt hội thoại, gợi ý trả lời và dịch tin nhắn. Cấu hình
`GEMINI_API_KEY`, `GEMINI_MODEL` trên backend; xem [hướng dẫn AI](apps/api/tests/ai.md).

TypeORM quản lý entity, relation, repository và connection pool. `mssql` là driver SQL Server mà TypeORM sử dụng. Luôn dùng `synchronize: false`, `dropSchema: false`, `migrationsRun: false`; thay đổi schema qua migration được review, chạy riêng trước API theo [hướng dẫn TypeORM](https://typeorm.io/docs/migrations/why/).

Xem [thiết kế database và quy trình migration](docs/08-thiet-ke-database-typeorm.md) cho quan hệ, ràng buộc, quyền truy cập và các giới hạn hiện tại.

Pool tối đa 10 connection mỗi process, có timeout và được TypeORM đóng khi shutdown. Startup dừng nếu không kết nối được database; readiness trả 503 khi database không đáp ứng.

## Mục tiêu

Hệ thống hướng đến nhu cầu trao đổi thông tin cá nhân, học tập và làm việc nhóm. Người dùng có thể trò chuyện và thực hiện cuộc gọi trên nhiều thiết bị, đồng thời sử dụng AI để hỗ trợ tổng hợp nội dung và phản hồi trong quá trình giao tiếp.

## Chức năng dự kiến

### Tài khoản và kết nối

- Đăng ký, đăng nhập, đăng xuất và quản lý thông tin cá nhân.
- Tìm kiếm người dùng, gửi và nhận lời mời kết bạn.
- Quản lý danh sách bạn bè và trạng thái hoạt động.

### Nhắn tin realtime

- Trò chuyện cá nhân và trò chuyện nhóm.
- Gửi, nhận tin nhắn văn bản, hình ảnh và tệp tin.
- Hiển thị trạng thái tin nhắn và xem lịch sử trò chuyện.
- Nhận thông báo và đồng bộ dữ liệu giữa Web và Android.

### Gọi thoại và video

- Gọi thoại, gọi video cá nhân và nhóm.
- Nhận, từ chối và kết thúc cuộc gọi.
- Xem lịch sử cuộc gọi.

### Hỗ trợ bằng AI

- Chatbot hỗ trợ người dùng trong hệ thống.
- Tóm tắt nội dung cuộc trò chuyện.
- Gợi ý nội dung phản hồi tin nhắn.
- Nghiên cứu tích hợp phụ đề trực tiếp và tóm tắt nội dung cuộc gọi.

### Quản trị hệ thống

- Quản lý tài khoản, khóa và mở khóa người dùng.
- Quản lý nhóm trò chuyện và xử lý báo cáo vi phạm.
- Theo dõi thống kê người dùng, tin nhắn và cuộc gọi.

## Công nghệ dự kiến

| Thành phần                        | Công nghệ                   |
| --------------------------------- | --------------------------- |
| Ứng dụng Web                      | React, TypeScript           |
| Ứng dụng Android                  | React Native, TypeScript    |
| Backend                           | NestJS, TypeScript          |
| Nhắn tin realtime                 | Socket.IO                   |
| Gọi thoại và video                | WebRTC, LiveKit             |
| Cơ sở dữ liệu                     | SQL Server                  |
| Bộ nhớ đệm và trạng thái tạm thời | Redis                       |
| Lưu trữ hình ảnh và tệp tin       | AWS S3                      |
| AI hội thoại                      | Google Gemini API           |
| Nhận dạng giọng nói               | Google Cloud Speech-to-Text |

## Thông tin đồ án

- **Tên đề tài:** Xây dựng hệ thống chat và gọi video realtime đa nền tảng tích hợp AI.
- **Sinh viên thực hiện:** Nguyễn Thành Việt.
- **Mã số sinh viên:** 1150080163.
- **Lớp:** 11_ĐH_CNPM2.
- **Giảng viên hướng dẫn:** ThS. Trần Thị Hồng Tường.
- **Đơn vị:** Khoa Công nghệ thông tin — Trường Đại học Tài nguyên và Môi trường TP. Hồ Chí Minh.

## PingPong Business

Trong **Tài khoản → PingPong Business**, người dùng có thể chọn 2 hạng gói bằng chuyển khoản VietQR (hỗ trợ kỳ hạn 30 ngày hoặc 365 ngày, gia hạn thủ công cộng dồn theo từng hạng):

- **Business Lite** (29.000đ/30 ngày · 290.000đ/365 ngày): sở hữu tối đa **1 cộng đồng** (nâng từ nhóm đủ 100 thành viên lên tối đa 1.000 thành viên) và lưu **15 mẫu tin nhắn nhanh**.
- **Business Pro** (59.000đ/30 ngày · 590.000đ/365 ngày): sở hữu tối đa **5 cộng đồng** (1.000 thành viên/cộng đồng), lưu **50 mẫu tin nhắn nhanh**, khung avatar ánh đồng & huy hiệu Business và mở khóa 3 nền đoạn chat độc quyền (Hổ phách, Cẩm thạch, Đêm sao).
  Khi hết hạn, cộng đồng tiếp tục trò chuyện và tạm dừng nhận người mới vượt mốc 100 cho đến khi tài khoản đã nâng nhóm gia hạn.

Mọi tài khoản đều có thể gửi tệp tối đa **10 MB/tệp** trong cuộc trò chuyện thông thường. PingPong Cloud áp dụng giới hạn riêng theo gói Cloud.

Áp dụng migration `BusinessSubscriptions1796342400000` trước khi chạy API mới. Cấu hình `SEPAY_BANK` (mã ngắn ngân hàng), `SEPAY_ACCOUNT` (số tài khoản nhận tiền, giữ nguyên số 0 đầu) và `SEPAY_WEBHOOK_KEY` trong môi trường backend. Tại SePay, chọn tài khoản nhận tiền, giao dịch tiền vào và webhook HTTPS `/api/v1/business/sepay`. Chọn xác thực **API Key**, dùng cùng khóa với backend. Khi lọc theo mã đơn, dùng tiền tố `PPG` và hậu tố 16 ký tự chữ/số. Thanh toán cần khớp số tiền, tài khoản và mã đơn. Hai giao diện tự cập nhật sau khi máy chủ nhận xác nhận.
