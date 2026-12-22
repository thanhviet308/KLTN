# Phát hiện tin nhắn spam và lừa đảo

Quy trình phát hành so sánh PhoBERT-base, Character N-gram SVM, RBF SVM, Linear SVM và MLP bằng kiểm định chéo 5 phần có phân tầng. Mỗi lần đánh giá chỉ học đặc trưng từ phần huấn luyện. [Báo cáo thực nghiệm](reports/benchmark_sms/README.md) mô tả nguồn dữ liệu, cách lọc gần trùng, cấu hình và khác biệt với kết quả công bố.

## Huấn luyện trên máy cá nhân

Chạy các lệnh từ thư mục gốc của kho mã. Môi trường Python chính dùng scikit-learn 1.9.1 để huấn luyện và đọc tệp Joblib của lần phát hành này.

```powershell
python -m venv ml/spam_detection/.venv
ml/spam_detection/.venv/Scripts/python.exe -m pip install -r ml/spam_detection/requirements.txt scikit-learn==1.9.1
```

Khi đã có đủ 25 kết quả trong `reports/benchmark_sms` cho phiên bản CSV hiện tại, dùng lệnh sau để kiểm tra từng phần, chọn mô hình và huấn luyện lại trên toàn bộ tin đã lọc.

```powershell
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/src/train.py --reuse-folds
```

Khi thay đổi cấu hình mô hình hoặc cách chia dữ liệu, chạy lại toàn bộ 5 mô hình. Cần thêm môi trường CUDA và trọng số PhoBERT-base như [hướng dẫn thực nghiệm](reports/benchmark_sms/README.md#chạy-lại). Hai tham số đường dẫn dưới đây cũng là giá trị mặc định trên máy Windows đã chạy.

```powershell
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/src/train.py --phobert-python .tmp/sms-env/Scripts/python.exe --phobert .tmp/sms-phobert
```

Mô hình có F1 trung bình cao nhất cho nhãn 1 được chọn bằng số liệu chưa làm tròn. Nếu bằng điểm, ưu tiên Recall rồi Accuracy. Mã kiểm tra phiên bản dữ liệu trong `benchmark_sms.py` giúp tránh sử dụng nhầm báo cáo cho CSV khác.

## Phát hành

- `src/train.py` ghi mô hình Python và thông tin phiên bản vào `artifacts/`, cập nhật dashboard và xuất trọng số cho API vào `apps/api/src/modules/messages/linear-svm-weights.json`. Tên tệp này được giữ để tương thích với cấu hình của kho mã.
- NestJS chạy trực tiếp bốn loại mô hình TF-IDF. Nếu PhoBERT đứng đầu, quy trình dừng trước khi thay trọng số. Cần môi trường suy luận Transformer riêng để triển khai PhoBERT.
- Chạy `npm run test:api` để đối chiếu kết quả 25 phần, phiên bản mô hình, điểm dự đoán mẫu và các quy tắc cảnh báo. Đưa báo cáo, mô hình, metadata, dữ liệu dashboard và trọng số API vào cùng commit.
- Khi đẩy thay đổi trọng số trong `apps/api/` lên `main`, GitHub Actions kiểm thử, đóng gói và triển khai API lên VPS. Máy chủ chỉ chạy dự đoán. Đẩy riêng các tệp trong `ml/` không kích hoạt triển khai backend trong quy trình thông thường.
- `src/train_holdout.py` giữ lại thí nghiệm 70/15/15 trước đây, ghi mô hình riêng vào `artifacts/holdout/`. Các biểu đồ và báo cáo cũ ở thư mục gốc `reports/` thuộc thí nghiệm đó.

## Dự đoán và dashboard

```powershell
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/src/predict.py "Chúc mừng bạn nhận thưởng, bấm link để xác nhận"
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/serve.py --no-browser
```

Dashboard tại http://127.0.0.1:8501 hiển thị kết quả kiểm định chéo. Khi chạy dịch vụ Python, khởi động lại sau mỗi lần thay trọng số. API chỉ dùng điểm từ `SPAM_DETECTION_URL` khi tên và mã SHA-256 của phiên bản khớp với mô hình nhúng. Nếu không khớp hoặc dịch vụ ngừng phản hồi, API tự dùng trọng số nhúng.

Điểm mô hình được xử lý thêm theo ngữ cảnh trò chuyện và quy tắc Scam Shield. Accuracy và F1 trong báo cáo đo khả năng phân loại SMS trước các quy tắc này.
