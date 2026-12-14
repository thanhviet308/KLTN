# PingPong AI — Quy trình Kết hợp RAG + Supervised Fine-Tuning

## 1. Kiểm tra hỗ trợ Fine-Tuning của nhà cung cấp API hiện tại

| Nền tảng / API                                                 | SDK đang dùng trong PingPong       | Hỗ trợ Fine-Tuning?                        | Ghi chú                                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **Gemini Developer API (Google AI Studio + `GEMINI_API_KEY`)** | `@google/genai`                    | **Không còn hỗ trợ (Deprecated)**          | Google đã ngừng hỗ trợ fine-tuning trực tiếp trên Developer API sau khi khai tử `gemini-1.5-flash-001`.                        |
| **Google Cloud Vertex AI**                                     | `@google/genai` (`vertexai: true`) | **Hỗ trợ đầy đủ (Supervised Fine-Tuning)** | Hỗ trợ fine-tune `gemini-2.5-flash` / `gemini-2.5-pro` từ file JSONL trên Google Cloud Storage (GCS) và trả về endpoint riêng. |

Backend PingPong (`apps/api/src/modules/ai/ai-provider.service.ts`) đã được tích hợp sẵn **cả 2 chế độ**:

- **RAG nội bộ (`PingPongRagService`)** hoạt động ngay lập tức với `GEMINI_API_KEY` + `GEMINI_MODEL`.
- **Vertex AI Tuned Model (`GEMINI_CHAT_TUNED_MODEL` + `GEMINI_VERTEX_PROJECT`)** kết hợp cùng RAG, có **fallback tự động về `GEMINI_MODEL`** nếu endpoint tinh chỉnh tạm ngưng hoặc chưa cấu hình.

---

## 2. Cấu trúc kho tri thức & bộ dữ liệu

- Kho tri thức nguồn: `apps/api/src/modules/ai/pingpong-knowledge.ts` (19 nhóm tri thức bám sát mã nguồn thực tế: Chat, Nhóm 100 người, Auth/JWT, AES-256-GCM, Cloudflare R2, WebRTC, 19 Mini-Game, Notes, Business Free/Lite/Pro, VietQR SePay, Lễ tân AI, Scam Risk ML, Admin PDF/CSV, FAQ).
- Bộ truy xuất RAG: `apps/api/src/modules/ai/pingpong-rag.service.ts` (chuẩn hóa tiếng Việt không dấu + chấm điểm BM25/IDF có trọng số tiêu đề/từ khóa).
- Script sinh dữ liệu chuẩn hóa & kiểm tra không trùng lặp (disjoint):
  ```bash
  node ai-training/generate-datasets.mjs
  ```
- Các tập dữ liệu được tạo trong `ai-training/data/`:
  - `train.jsonl` (36 mẫu — định dạng chuẩn Vertex AI Gemini SFT JSONL).
  - `validation.jsonl` (10 mẫu — độc lập hoàn toàn với tập train).
  - `test.jsonl` (16 mẫu — tập đánh giá held-out có `expectedChunkIds`, `expectedKeywords`, `forbiddenKeywords`, `referenceReply`).

---

## 3. Hướng dẫn thực hiện Fine-Tuning trên Vertex AI

### Bước 1: Chuẩn bị Google Cloud & tải dataset lên GCS

```bash
gcloud auth login
gcloud auth application-default login
gcloud config set project <GCP_PROJECT_ID>

# Tạo bucket (nếu chưa có) và upload dữ liệu
gsutil mb -l us-central1 gs://<YOUR_BUCKET>
gsutil cp ai-training/data/train.jsonl gs://<YOUR_BUCKET>/pingpong-ai/train.jsonl
gsutil cp ai-training/data/validation.jsonl gs://<YOUR_BUCKET>/pingpong-ai/validation.jsonl
```

### Bước 2: Chạy job Supervised Fine-Tuning

```bash
GEMINI_VERTEX_PROJECT=<GCP_PROJECT_ID> \
GEMINI_VERTEX_LOCATION=us-central1 \
BASE_TUNING_MODEL=gemini-2.5-flash \
TRAIN_GCS_URI=gs://<YOUR_BUCKET>/pingpong-ai/train.jsonl \
VAL_GCS_URI=gs://<YOUR_BUCKET>/pingpong-ai/validation.jsonl \
node ai-training/submit-vertex-tuning.mjs
```

Khi hoàn tất, script sẽ in ra `GEMINI_CHAT_TUNED_MODEL=projects/.../locations/us-central1/endpoints/...`.

---

## 4. Đánh giá mô hình trước và sau Fine-Tuning

Trước tiên build backend để xuất module RAG ra `dist/`:

```bash
npm run build
```

1. **Kiểm tra độ chính xác truy xuất RAG (chạy offline, không tốn quota API):**
   ```bash
   node ai-training/evaluate-chat-model.mjs --offline-rag-only
   ```
2. **Đánh giá TRƯỚC Fine-Tuning (Base vs Base + RAG):**
   ```bash
   GEMINI_API_KEY=<KEY> GEMINI_MODEL=gemini-2.5-flash \
   node ai-training/evaluate-chat-model.mjs --modes base,base+rag
   ```
3. **Đánh giá SAU Fine-Tuning (so sánh đủ 4 cấu hình: Base, Base+RAG, Tuned, Tuned+RAG):**
   ```bash
   GEMINI_API_KEY=<KEY> GEMINI_MODEL=gemini-2.5-flash \
   GEMINI_VERTEX_PROJECT=<GCP_PROJECT_ID> \
   GEMINI_VERTEX_LOCATION=us-central1 \
   GEMINI_CHAT_TUNED_MODEL=projects/<GCP_PROJECT_ID>/locations/us-central1/endpoints/<ENDPOINT_ID> \
   node ai-training/evaluate-chat-model.mjs --modes base,base+rag,tuned,tuned+rag
   ```

Kết quả chi tiết được lưu tại `ai-training/eval-report.json` với các chỉ số:

- `RAG Hit@4 (%)`
- `JSON Compliance (%)`
- `Avg Keyword / Fact Coverage (%)`
- `Hallucination-Free Rate (%)`
- `Avg Latency (ms)`

---

## 5. Kích hoạt mô hình đã tinh chỉnh trong Backend PingPong

Thêm vào `apps/api/.env`:

```env
GEMINI_VERTEX_PROJECT=<GCP_PROJECT_ID>
GEMINI_VERTEX_LOCATION=us-central1
GEMINI_CHAT_TUNED_MODEL=projects/<GCP_PROJECT_ID>/locations/us-central1/endpoints/<ENDPOINT_ID>
GEMINI_CHAT_RAG_TOP_K=4
```

Sau khi khởi động lại API, kiểm tra endpoint `GET /ai/status` sẽ thấy:

```json
{
  "enabled": true,
  "ragEnabled": true,
  "knowledgeChunks": 19,
  "usingTunedModel": true,
  "chatProvider": "vertex-ai",
  "chatModel": "projects/.../endpoints/..."
}
```
