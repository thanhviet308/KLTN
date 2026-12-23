# PingPong Android

Ứng dụng React Native Android dùng chung API và Socket.IO với Web. Bản đầu hỗ trợ:

- đăng nhập và khôi phục phiên bằng refresh token lưu trong Android Keystore;
- danh sách hội thoại, unread count và preview tin mới nhất;
- lịch sử tin nhắn, gửi text, reconnect WebSocket và đồng bộ bù theo sequence;
- ACK đọc tin mới nhất khi đang mở hội thoại;
- đăng xuất và thu hồi refresh token.
- gọi thoại/video 1–1 hoặc nhóm nhỏ với Web hoặc Android qua WebRTC thuần (Signaling qua Socket.IO), nhận/từ chối/kết thúc;
- bật/tắt micro và camera, chuyển loa trong/ngoài, xem lịch sử cuộc gọi trong chat.

## PingPong Cloud

Mở **PingPong Cloud** ở đầu danh sách **Tất cả** để gửi ghi chú và tệp cho chính mình.
Nhấn giữ tin nhắn trong cuộc trò chuyện khác rồi chọn **Lưu vào Cloud**.
Chạm tên Cloud để tìm tệp, ảnh, video hoặc liên kết. Nhấn giữ một tin trong Cloud
và chọn **Xóa khỏi Cloud** để giải phóng dung lượng. Kho riêng có 500 MB cho mỗi tài khoản
và đồng bộ với bản web.

## Gọi thoại và video

Trong hội thoại cá nhân, chọn **Gọi** hoặc **Video**. Android hỏi quyền micro,
và hỏi thêm camera cho cuộc gọi video, trước khi tạo hoặc nhận cuộc gọi.
Cuộc gọi đến xuất hiện ở mọi màn hình sau đăng nhập, kèm rung báo.
Nếu mất mạng, SDK tự kết nối lại; sau khi ngắt hẳn, dùng **Kết nối lại**
hoặc **Kết thúc**. Khi quay lại ứng dụng, trạng thái được đối chiếu với máy chủ.

Backend cần cấu hình `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
cùng project mà Web đang sử dụng. Ứng dụng lấy token ngắn hạn từ backend;
không đưa API secret vào ứng dụng. Tích hợp native theo
[hướng dẫn LiveKit React Native](https://docs.livekit.io/transport/sdk-platforms/react-native/).

Sau khi đăng nhập, cho phép PingPong gửi thông báo. Android dùng FCM cho tin nhắn và cuộc gọi khi chạy nền. Chạm thông báo tin nhắn để mở hội thoại. Nút nghe hoặc từ chối mở ứng dụng và kiểm tra trạng thái cuộc gọi trước khi xử lý. Android có thể yêu cầu mở khóa màn hình. Nếu đã chọn Buộc dừng, hãy mở lại ứng dụng. Kiểm tra quyền thông báo, kênh Cuộc gọi đến và chế độ Không làm phiền nếu không nghe chuông.

### Kiểm thử trên thiết bị

Dùng hai tài khoản đã kết bạn, một trên Web và một trên Android:

1. Gọi thoại hai chiều; nhận, từ chối, hủy khi đang đổ chuông và kết thúc từ mỗi bên.
2. Gọi video hai chiều; kiểm tra hình/tiếng, bật/tắt mic/camera và đổi loa.
3. Từ chối quyền mic/camera: máy nhận chưa chấp nhận cuộc gọi; cấp lại quyền rồi thử lại.
4. Nhận cuộc gọi khi đang ở màn hình bạn bè/tài khoản; kiểm tra tên người gọi.
5. Tắt mạng rồi bật lại; kiểm tra nhãn kết nối lại và không xuất hiện cuộc gọi trùng.
6. Cúp từ Web trong lúc Android đang kết nối: Android phải dừng mic/camera.
7. Kiểm tra thẻ lịch sử cuộc gọi nhỡ/từ chối/kết thúc và thời lượng trong chat.

## Cấu hình Firebase Cloud Messaging

Tải `google-services.json` cho ứng dụng `com.pingpong.android` từ Firebase Console và đặt tại `apps/android/android/app/google-services.json` tính từ gốc repo. Gradle chỉ bật Firebase Messaging khi có tệp này. Có thể chạy bản debug không dùng Firebase nếu thiếu tệp.

Khi khóa máy, Android có thể hiện màn hình cuộc gọi riêng với **Trả lời** và **Từ chối**. Trên Android 14 trở lên, mở **Tài khoản → Cuộc gọi toàn màn hình** để kiểm tra quyền trong cài đặt hệ thống. Khi đang dùng máy hoặc khi quyền này tắt, Android có thể chỉ hiện thông báo cuộc gọi có hai nút. Màn hình cuộc gọi tự đóng khi hết hạn hoặc khi nhận được sự kiện kết thúc. Thử cả hai trạng thái khóa và mở máy, từ chối, nghe máy và hủy cuộc gọi từ phía người gọi.

### Bong bóng chat trên Android 11 trở lên

1. Cho phép PingPong gửi thông báo. Trong cuộc trò chuyện riêng hoặc nhóm, nhấn **⋯ → Bật bong bóng chat**.
2. Chọn **Mở cài đặt** rồi cho phép tất cả cuộc trò chuyện tạo bong bóng trong Android. PingPong chỉ yêu cầu bong bóng cho các cuộc trò chuyện bạn đã bật trên thiết bị này.
3. Đưa ứng dụng về nền và nhận tin nhắn mới. Nhấn vào ảnh đại diện để đọc và trả lời, kéo bong bóng để di chuyển hoặc kéo xuống để ẩn. Khi Android không cho phép bong bóng, tin nhắn vẫn dùng thông báo thường nếu bạn đã cấp quyền thông báo.
4. Để ngừng tạo bong bóng cho cuộc trò chuyện đó, nhấn **⋯ → Tắt bong bóng chat**. Đăng xuất hoặc đổi tài khoản sẽ xóa các lối tắt và tùy chọn bong bóng trên thiết bị.

Khóa riêng của tài khoản dịch vụ FCM chỉ dùng trên [máy chủ](../../deploy/vps/README.md#firebase-cloud-messaging). Không đưa khóa đó vào Android hoặc GitHub Actions.

## Chạy debug

Project dùng React Native 0.87.1, Node 24 và JDK 21 đi kèm Android Studio. Trên
Windows, đặt biến cho terminal hiện tại rồi chạy emulator hoặc kết nối thiết bị:

```powershell
$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
$env:Path="$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
npm.cmd run start --workspace=@chat/android
npm.cmd run android --workspace=@chat/android
```

Cả bản debug và release mặc định gọi backend production tại
`https://pingpongapi.id.vn`. Nếu cần kiểm thử với backend local trên Android
Emulator, tạm đổi `API_ORIGIN` trong `src/api.ts` thành
`http://10.0.2.2:3000`; thiết bị thật phải dùng IP LAN HTTPS/tunnel phù hợp.

## Kiểm tra

```powershell
npm.cmd run typecheck --workspace=@chat/android
npm.cmd run lint --workspace=@chat/android
npm.cmd test --workspace=@chat/android -- --runInBand
```

## Phát hành APK và cập nhật

### Thiết lập lần đầu

1. Dùng khóa phát hành hiện có nếu đã từng phân phối APK chính thức. Nếu đây là
   lần phát hành đầu tiên, có thể tạo khóa mới bằng PowerShell. Lệnh sẽ hỏi mật
   khẩu trong terminal. Giữ bản sao lưu khóa và mật khẩu ở nơi riêng, an toàn.

   ```powershell
   $store = Join-Path $HOME 'pingpong-release.p12'
   & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore $store -storetype PKCS12 -alias pingpong -keyalg RSA -keysize 3072 -validity 10000
   ```

2. Trong GitHub, mở **Settings → Secrets and variables → Actions** của repository.
   Tạo các repository secrets sau. Không đưa giá trị vào Git hoặc log.

   | Secret                         | Giá trị                                                           |
   | ------------------------------ | ----------------------------------------------------------------- |
   | `ANDROID_KEYSTORE_BASE64`      | Nội dung nhị phân của kho khóa đã mã hóa Base64                   |
   | `ANDROID_KEYSTORE_PASSWORD`    | Mật khẩu kho khóa                                                 |
   | `ANDROID_KEY_ALIAS`            | Tên khóa, ví dụ `pingpong`                                        |
   | `ANDROID_KEY_PASSWORD`         | Mật khẩu khóa, giống mật khẩu kho với lệnh PKCS12 trên            |
   | `ANDROID_GOOGLE_SERVICES_JSON` | Nội dung JSON gốc của tệp `google-services.json` dành cho Android |

   Nếu đã đăng nhập GitHub CLI, có thể đưa trực tiếp kho khóa vào secret bằng
   PowerShell mà không in nội dung ra màn hình.

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes($store)) | gh secret set ANDROID_KEYSTORE_BASE64 --repo thanhviet308/KLTN
   ```

3. Chạy **Actions → Release PingPong Android → Run workflow** từ `main`.
   Bản phát hành cần truy cập công khai được từ thiết bị. Web sẽ hiển thị liên kết
   khi GitHub trả về APK đã tải lên tại tag `android-latest`. Nếu GitHub không
   phản hồi hoặc giới hạn truy vấn, nút tải tạm ẩn. Tải lại trang để kiểm tra lại.

Máy đã cài bản thử ký bằng debug keystore phải gỡ bản đó trước khi cài bản
chính thức có chữ ký khác. Việc gỡ sẽ xóa dữ liệu ứng dụng trên máy.
Người đang dùng APK cũ chưa tích hợp tính năng cập nhật cần cài bản mới thủ công
lần đầu. Các bản tiếp theo dùng cùng mã ứng dụng và cùng khóa để cài đè.

### Các lần phát hành sau

- Thay đổi Android, hợp đồng dùng chung, lockfile hoặc workflow trên `main`
  sẽ tạo bản cập nhật tùy chọn và tăng số cuối (`1.0.10` → `1.0.11`). Gradle tạo
  APK chưa ký, sau đó GitHub Actions ký và kiểm tra trước khi đăng.
- Khi chạy **Release PingPong Android** thủ công, chọn `version_change`.
  Từ `1.0.10`, chọn `patch` để lên `1.0.11`, `minor` để lên `1.1.0` hoặc
  `major` để lên `2.0.0`. Sau `2.0.0`, bản tự động kế tiếp là `2.0.1`.
  Mã cài đặt Android (`versionCode`) vẫn tăng theo lượt chạy GitHub Actions.
- Nhập `notes` để mô tả thay đổi. Trang tải hiển thị tóm tắt tối đa 180 ký tự
  từ nhãn của từng APK trên GitHub. Ứng dụng nhận nội dung đầy đủ qua `android.json`.
- Để yêu cầu mọi bản cũ cập nhật, chạy workflow thủ công, chọn
  `required_update` và nhập `notes` (tối đa 1.500 ký tự). Bản tùy chọn kế
  tiếp giữ nguyên ngưỡng bắt buộc. Không xóa tag hoặc tệp `android.json`
  vì chúng lưu ngưỡng này, số phiên bản và dấu vân tay chứng thư.
- App release kiểm tra khi mở và khi quay lại sau ít nhất một giờ. Khi không
  kết nối được, app chỉ chặn nếu đã lưu yêu cầu bắt buộc từ lần trước.
  Bản debug bỏ qua bước kiểm tra. Đây là kiểm soát tại giao diện ứng dụng.
- Khi người dùng nhấn **Cập nhật ngay**, app kiểm tra SHA-256, mã ứng dụng,
  số phiên bản và chữ ký APK. Nếu Android mở cài đặt quyền, cho phép PingPong
  cài ứng dụng từ nguồn này, quay lại, nhấn **Cài đặt** và xác nhận trên Android.

Kiểm thử trên thiết bị bằng hai bản ký cùng khóa. Cài bản đầu, đăng nhập,
phát hành bản sau, thử **Để sau**, mở lại app rồi cập nhật. Kiểm tra phiên
đăng nhập, phiên bản mới và việc thông báo biến mất. Lặp lại với bản bắt buộc
để kiểm tra nút Quay lại và trường hợp mất mạng.
