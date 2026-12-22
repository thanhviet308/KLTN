# Kiểm tra lại 5 mô hình nhận diện SMS lừa đảo tiếng Việt

## Kết quả ngày 22/12/2026

**Character N-gram SVM và Linear SVM đạt độ chính xác sát công bố**, chênh lần lượt +0,04 và −0,04 điểm phần trăm. Ba mô hình còn lại thấp hơn từ 0,76 đến 1,04 điểm phần trăm. PhoBERT-base có mức chênh F1 lớn nhất, thấp hơn 3,49 điểm phần trăm.

| Mô hình | Accuracy công bố | Accuracy chạy lại ± SD | Chênh lệch (điểm %) | F1 công bố | F1 chạy lại ± SD | Bỏ sót | Cảnh báo nhầm |
|---|---:|---:|---:|---:|---:|---:|---:|
| PhoBERT-base | 97,28% | 96,24 ± 1,35% | −1,04 | 96,63% | 93,14 ± 2,51% | 46 | 32 |
| Character N-gram SVM | 96,34% | 96,38 ± 1,05% | +0,04 | 93,40% | 93,49 ± 1,98% | 38 | 37 |
| RBF SVM | 95,93% | 95,17 ± 1,01% | −0,76 | 92,42% | 91,31 ± 1,92% | 51 | 49 |
| Linear SVM | 95,79% | 95,75 ± 0,71% | −0,04 | 92,30% | 92,37 ± 1,38% | 44 | 44 |
| MLP | 95,52% | 94,64 ± 0,49% | −0,88 | 91,92% | 90,18 ± 0,95% | 68 | 43 |

Trong 578 tin rác/lừa đảo, Character N-gram SVM phát hiện 540 tin và PhoBERT phát hiện 532 tin. Trong 1.494 tin hợp lệ, PhoBERT cảnh báo nhầm ít hơn 5 tin. Tổng cộng Character N-gram SVM phân loại đúng nhiều hơn 3 tin. Khoảng cách nhỏ này chưa đủ để kết luận mô hình nào luôn tốt hơn.

Thứ tự mô hình trong lần chạy này khác công bố. Kho dữ liệu chưa mô tả đầy đủ cách tạo tập mẫu duy nhất, chỉ số từng phần và mọi siêu tham số. Đây là phép kiểm tra độc lập theo các thông tin công khai. Chưa thể quy chênh lệch cho một nguyên nhân cụ thể hay kết luận công bố sai. Nhãn 1 gộp tin rác và lừa đảo nên kết quả không đo riêng khả năng phát hiện lừa đảo trong hội thoại.

## Thiết kế thực nghiệm

- Dữ liệu của Trần Nguyễn Thái Tuấn và cộng sự, [Vietnamese SMS Dataset with Quality Assurance](https://huggingface.co/datasets/trannguyenthaituan/vietnamese_sms_dataset/tree/a90e2bd7e8df2376939658075ba8094dcee488ad), giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Bản `full_dataset.csv` tại máy trùng từng byte với tệp công bố, gồm 2.991 dòng dữ liệu.
- [Bảng tham chiếu](https://huggingface.co/datasets/trannguyenthaituan/vietnamese_sms_dataset/blob/a90e2bd7e8df2376939658075ba8094dcee488ad/README.md) dùng kiểm định chéo 5 phần sau khi loại tin gần trùng với Jaccard ≥ 0,85. Kho dữ liệu có cả `train.csv` và `test.csv` nhưng không kèm danh sách mẫu của từng phần kiểm định.
- **Giả định lọc trùng**. Duyệt theo thứ tự CSV, bỏ khoảng trắng ở hai đầu, chuyển chữ thường và tách theo khoảng trắng để lập tập từ. Bỏ tin nếu tỷ lệ kích thước giao trên kích thước hợp với bất kỳ tin đã giữ nào đạt ít nhất 0,85. Thao tác so trùng độc lập với nhãn. Kết quả còn 2.072 tin, gồm 1.494 tin hợp lệ và 578 tin rác/lừa đảo.
- **Chia dữ liệu**. Dùng `StratifiedKFold(5, shuffle=True, random_state=42)`. Mỗi tin được kiểm tra một lần. Các mô hình nhận cùng chỉ số mẫu cho từng lần chia. Mỗi lần đều học lại từ đầu, chỉ dùng dữ liệu huấn luyện để khớp TF-IDF và mô hình. Không dùng tập kiểm tra để chọn tham số.
- **Cách tính**. Accuracy là tỷ lệ phân loại đúng cả hai lớp. Precision, Recall và F1 tính cho nhãn 1. Báo cáo trung bình không trọng số của 5 phần và độ lệch chuẩn mẫu giữa các phần. Chênh lệch tính bằng điểm phần trăm, lấy kết quả chạy lại trừ công bố. Số tin bỏ sót và cảnh báo nhầm là tổng qua 5 phần.

## Cấu hình

Theo [hướng dẫn của nhóm tác giả](https://huggingface.co/datasets/trannguyenthaituan/vietnamese_sms_dataset/blob/a90e2bd7e8df2376939658075ba8094dcee488ad/QUICKSTART_GUIDE.md), Character N-gram SVM dùng TF-IDF ký tự 3–5, tối đa 10.000 đặc trưng, SVC tuyến tính với C = 1. Mô hình này khác Linear SVM dùng TF-IDF từ trong bảng dưới đây.

| Mô hình | Cấu hình chạy lại |
|---|---|
| PhoBERT-base | Tinh chỉnh toàn bộ mô hình, tối đa 128 token, 4 epoch, batch hiệu dụng 16, AdamW, learning rate 2e-5 giảm tuyến tính, weight decay 0,01 |
| Character N-gram SVM | TF-IDF ký tự và SVC theo hướng dẫn trên |
| RBF SVM | TF-IDF từ đơn, tối đa 10.000 đặc trưng, SVC với C = 1 và gamma = scale |
| Linear SVM | Cùng TF-IDF từ đơn, SVC tuyến tính với C = 1 |
| MLP | Cùng TF-IDF từ đơn, một lớp ẩn 100 nơ-ron, ReLU, Adam, tối đa 200 vòng lặp |

Ba cấu hình cuối là lựa chọn cho lần thử này. Hướng dẫn chỉ minh họa trực tiếp hai mô hình đầu trên một lần chia train/test. Với PhoBERT, dùng văn bản trực tiếp như ví dụ, không thêm bộ tách từ tiếng Việt. Để vừa GPU 4 GB, nhóm các chuỗi có độ dài gần nhau, đệm theo batch và cộng dồn gradient cho batch dài. Đánh giá sau epoch thứ 4 cố định để tránh dùng nhãn kiểm tra chọn epoch tốt nhất.

Trọng số [PhoBERT-base của VinAI](https://github.com/VinAIResearch/PhoBERT) theo giấy phép MIT, Nguyễn và Nguyễn ([2020](https://aclanthology.org/2020.findings-emnlp.92/)). Lấy [bản sao phân phối trên Kaggle](https://www.kaggle.com/datasets/laamegg/vinaiphobert-base-135m-max-length-256), đối chiếu mã tệp với [VinAI trên Hugging Face](https://huggingface.co/vinai/phobert-base/tree/ce23bbd954438fd5299906435183a8f9c93d009a). SHA-256 của `pytorch_model.bin` là `a0b0f0912c710147fbaac015b0a4011216a0061a56c03b840b639e40d3bb49cc`.

## Chạy lại

Từ thư mục gốc dự án, dùng PowerShell. Lệnh thứ nhất thực hiện 4 mô hình truyền thống với Python 3.14 và scikit-learn 1.9.1. Lệnh thứ hai cần NVIDIA CUDA, Python 3.12, PyTorch 2.8.0+cu126, Transformers 4.57.6 và scikit-learn 1.7.2. Đặt `config.json`, `vocab.txt`, `bpe.codes` và `pytorch_model.bin` của VinAI tại `.tmp/sms-phobert`. Môi trường và trọng số trong `.tmp` chỉ có trên máy đã chạy.

```powershell
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/src/benchmark_sms.py
.tmp/sms-env/Scripts/python.exe ml/spam_detection/src/benchmark_sms.py --phobert .tmp/sms-phobert
ml/spam_detection/.venv/Scripts/python.exe ml/spam_detection/src/benchmark_sms.py --summary
```

Mỗi lệnh huấn luyện ghi lại các CSV tương ứng tại đây. Lệnh cuối tổng hợp [summary.csv](summary.csv). Các tệp [phobert](phobert.csv), [char](char.csv), [rbf](rbf.csv), [linear](linear.csv) và [mlp](mlp.csv) lưu từng phần, với các tỷ lệ từ 0 đến 1. Thực nghiệm này không ghi đè mô hình ứng dụng hay kết quả của quy trình chia 70/15/15.
