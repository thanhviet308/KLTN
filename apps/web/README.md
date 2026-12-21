# Giao diện tài khoản PingPong

Mục Đoạn chat dùng bố cục hai cột: danh sách trò chuyện bên trái và nội dung bên phải.
Nhấn Nhắn mới rồi chọn một người bạn để mở trò chuyện riêng ngay.
Tạo nhóm là hành động phụ; quản lý thành viên nằm trong nút Thông tin.
Trên điện thoại, danh sách và nội dung được hiển thị lần lượt, có nút Quay lại.
Các API theo doc 12: danh sách có phân trang, tạo trò chuyện riêng từ bạn bè,
tạo nhóm với 1–99 người bạn, xem thành viên, đổi tên, thêm/xóa thành viên,
cấp/gỡ quản trị, chuyển chủ nhóm và rời nhóm. Các thao tác quản lý hiện theo vai trò
owner/admin/member; hành động xóa, chuyển quyền và rời nhóm cần xác nhận.
Tạo nhóm giữ cùng clientRequestId khi thử lại cùng nội dung trong biểu mẫu.
Danh sách thành viên và danh sách chọn bạn tải đủ các trang.
Theo doc 13–14, đoạn chat hỗ trợ gửi tin văn bản, lịch sử theo sequence,
tải tin cũ, nhận tin realtime, đang nhập, xác nhận nhận/đọc và xem receipt.
Enter để gửi, Shift + Enter để xuống dòng. Tin gửi lỗi giữ nội dung và có nút Gửi lại
với cùng clientMessageId. Bản nháp giữ trong bộ nhớ khi chuyển hội thoại, mất khi tải lại trang.
Socket subscribe trước đồng bộ bù; REST đồng bộ định kỳ 15 giây để phục hồi sự kiện bị lỡ.
Sequence được so sánh bằng BigInt, nội dung tin được render dạng text.
Chỉ ACK đọc khi tin nằm trong vùng đang xem và cửa sổ đang được lấy nét.
Trạng thái nhận/đọc được lấy lại cho 10 tin gửi gần nhất và khi mở chi tiết trạng thái.

Sau đăng nhập, PingPong có các mục Bạn bè, Lời mời nhận, Lời mời đã gửi,
Tìm bạn (theo tên hiển thị) và Tài khoản (sửa tên hiển thị).
Danh sách hỗ trợ Xem thêm theo cursor của API. Có gửi, chấp nhận, từ chối,
thu hồi lời mời và xác nhận trước khi hủy kết bạn.
Các thao tác dùng access token trong bộ nhớ, gia hạn phiên và thử lại một lần khi nhận 401.
Nút Tải lại cập nhật thay đổi từ người khác; backend hiện chưa có sự kiện realtime cho bạn bè.

React + TypeScript + Vite. Chạy từ thư mục gốc:

```powershell
npm.cmd install
npm.cmd run dev:web
```

Mở **http://localhost:5173**. Backend cần `WEB_ORIGIN=http://localhost:5173`.
Vite chuyển tiếp `/api` và WebSocket `/socket.io` đến `http://127.0.0.1:3000`;
trình duyệt gửi Origin thật để backend xác thực client web. Restart Vite sau khi cập nhật cấu hình proxy.
Chạy backend bằng `npm run dev:api` ở một terminal riêng. Nếu backend dùng cổng khác,
đặt `$env:DEV_API_TARGET='http://127.0.0.1:4000'` trước khi chạy `npm run dev:web`.
Backend cần database dành cho test và các migration đã được áp dụng. Cấu hình production
trong `src/config.ts` không thay đổi khi chạy local.

Giao diện gồm đăng ký nhiều bước (email → xác minh mã → tên/mật khẩu/xác nhận mật khẩu), đăng nhập và thông tin tài khoản từ `/users/me`. Cần cấu hình SMTP trong `apps/api/.env` để nhận mã email thật; xem [doc 10](../../docs/10-dang-ky-xac-minh-email.md).
Đăng ký thành công chuyển về đăng nhập và giữ email. Không lưu mật khẩu hay token trong localStorage.
Access token chỉ tồn tại trong bộ nhớ; refresh token nằm trong cookie HttpOnly do backend quản lý.
Ứng dụng khôi phục phiên khi tải trang, kiểm tra phiên mỗi phút và khi cửa sổ được lấy nét,
gia hạn trước khi access token hết hạn và thử lại một lần khi `/users/me` trả 401.
Lỗi kết nối giữ nguyên biểu mẫu hoặc tài khoản để người dùng thử lại; đăng xuất chỉ hoàn tất sau phản hồi backend.

Build: `npm.cmd run build --workspace=@chat/web`.
Domain BE được đặt chung tại `src/config.ts`: `https://pingpongapi.id.vn`.
Bản production gọi trực tiếp API cho Socket.IO và REST, ngoại trừ luồng xác thực trên Safari và iOS.
Các thiết bị này gọi `/api/v1/auth/*` cùng origin với web để tránh việc Safari chặn cookie bên thứ ba.
Hai tệp `vercel.json` ở thư mục gốc và `apps/web` chuyển tiếp đường dẫn này đến API trước quy tắc trả `index.html`.
Nếu đổi nền tảng triển khai, cần giữ đường dẫn, header `Origin`, `X-Auth-Client`, `Cookie`, `Set-Cookie` và `Cache-Control: no-store`.
Đặt `WEB_ORIGIN` đúng địa chỉ HTTPS của web và `NODE_ENV=production` trên API.
Cookie production giữ `HttpOnly`, `SameSite=None`, `Secure` và đường dẫn `/api/v1/auth`.

## PingPong Cloud

Mở **Đoạn chat → Tất cả → PingPong Cloud** để gửi ghi chú hoặc tệp cho chính mình.
Trong một cuộc trò chuyện khác, chọn **Thêm thao tác → Lưu vào Cloud** để giữ một bản sao.
Bấm tên Cloud để tìm theo tên tệp hoặc xem từng mục **Tệp**, **Ảnh**, **Video**, **Liên kết**.
Chọn **Tải thêm** để tìm tiếp trong các trang cũ.

Mỗi tài khoản có 500 MB (524.288.000 byte) riêng cho tệp đính kèm, gồm cả ảnh và ghi âm.
Ghi chú văn bản không tính vào hạn mức này. Giới hạn mỗi tệp vẫn theo gói hiện tại.
Chọn **Xóa khỏi Cloud** trên tin nhắn để giải phóng dung lượng trên mọi thiết bị.

Khi triển khai, chạy migration SQL Server `1796601600000-personal-cloud` trước khi khởi động API mới.
Để kiểm tra tích hợp, build API và chạy `node --test apps/api/tests/cloud.integration.cjs`
với `CLOUD_TEST_DATABASE_URL` trỏ tới một database SQL Server thử nghiệm trống và riêng biệt.

## Cài PingPong bằng Safari trên iPhone và iPad

1. Mở [trang tải PingPong](https://www.pingpong.id.vn/download#ios) trong Safari. Trên máy tính, có thể quét mã QR ở mục **iPhone và iPad**.
2. Chọn **Chia sẻ** → **Thêm vào Màn hình chính**. Bật **Mở dưới dạng ứng dụng web** nếu có rồi nhấn **Thêm**.
3. Chạm biểu tượng PingPong để vào màn hình đăng nhập hoặc trò chuyện. Có thể cần đăng nhập lần đầu trong ứng dụng.
4. Trên iOS hoặc iPadOS 16.4 trở lên, mở **Tài khoản của tôi** → **Thông báo tin nhắn và cuộc gọi** → **Bật** rồi chọn **Cho phép**. Chạm vào thông báo cuộc gọi để mở PingPong khi có người gọi đến.
5. Nếu muốn hiện số tin chưa đọc trên biểu tượng, bật riêng tùy chọn huy hiệu trên thiết bị hỗ trợ. Huy hiệu cập nhật khi ứng dụng đang hoạt động.

## Nhận thông báo khi đóng trang

Trên trình duyệt máy tính hỗ trợ Web Push, đăng nhập và bật thông báo như ở bước 4. Bật riêng trên từng trình duyệt hoặc thiết bị. Trên iPhone và iPad, thực hiện từ biểu tượng PingPong trên Màn hình chính.

Để kiểm tra, đóng trang hoặc đưa ứng dụng về nền rồi dùng tài khoản khác gửi tin nhắn và gọi đến. Nếu không thấy thông báo, kiểm tra quyền của PingPong trong hệ điều hành và trình duyệt, chế độ Không làm phiền và cài đặt tắt thông báo của hội thoại.

Bản web dùng chung tên miền và quy trình triển khai hiện tại. Sau khi triển khai, tải lại trang để nhận bản mới.
Service worker chỉ đăng ký trên bản production. Sau lần tải thành công, khi mất mạng lúc mở `/` hoặc `/download`, ứng dụng hiển thị trang thử lại.
Service worker chỉ lưu `offline.html` và biểu tượng. Khi thay đổi hai tệp này, tăng phiên bản cache trong `public/sw.js`.

Sau khi triển khai, kiểm tra trên iPhone thật bằng cách mở từ Màn hình chính, đăng nhập, đóng và mở lại ứng dụng, sau đó đăng xuất và mở lại để kiểm tra phiên đã bị xóa.
Vite preview không chạy các quy tắc chuyển tiếp của Vercel.

Kiểm tra thực tế với API/DB đang chạy: đăng ký email mới, email trùng, mật khẩu dưới 6 ký tự,
đăng nhập đúng/sai, tải lại trang, hết phiên, mất kết nối, đăng xuất rồi tải lại,
điều hướng bằng bàn phím và màn hình 375px.
