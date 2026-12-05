import { gunzipSync } from 'node:zlib';
import { LINEAR_SVM_GZIP_BASE64 } from './linear-svm-weights';

interface LoadedLinearSvm {
  modelName: string;
  intercept: number;
  ngramMin: number;
  ngramMax: number;
  vocab: Map<string, number>;
  idf: Float32Array;
  coef: Float32Array;
}

let cachedModel: LoadedLinearSvm | null = null;

function loadModel(): LoadedLinearSvm {
  if (cachedModel) return cachedModel;
  const raw = gunzipSync(Buffer.from(LINEAR_SVM_GZIP_BASE64, 'base64'));
  const headerLen = raw.readUInt32LE(0);
  const headerStart = 4;
  const headerEnd = headerStart + headerLen;
  const header = JSON.parse(
    raw.subarray(headerStart, headerEnd).toString('utf8'),
  ) as {
    modelName: string;
    intercept: number;
    nFeatures: number;
    ngramMin: number;
    ngramMax: number;
    terms: string[];
  };
  const n = header.nFeatures;
  const floatsBytes = n * 4;
  const idfBuf = raw.subarray(headerEnd, headerEnd + floatsBytes);
  const coefBuf = raw.subarray(
    headerEnd + floatsBytes,
    headerEnd + floatsBytes * 2,
  );
  const idf = new Float32Array(n);
  const coef = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    idf[i] = idfBuf.readFloatLE(i * 4);
    coef[i] = coefBuf.readFloatLE(i * 4);
  }
  const vocab = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    vocab.set(header.terms[i]!, i);
  }
  cachedModel = {
    modelName: header.modelName,
    intercept: header.intercept,
    ngramMin: header.ngramMin,
    ngramMax: header.ngramMax,
    vocab,
    idf,
    coef,
  };
  return cachedModel;
}

/**
 * Matches scikit-learn's `lowercase=True` + `strip_accents='unicode'` + `analyzer='char_wb'`.
 */
function preprocessScikitText(text: string): string {
  const lower = text.toLowerCase();
  const normalized = lower.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return normalized.replace(/\s+/g, ' ').trim();
}

function hasChatSpamStructuralCue(rawMessage: string): boolean {
  const folded = rawMessage
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
  return (
    /https?:\/\/|www\.|[a-z0-9-]+\.(?:com|vn|net|org|top|vip|xyz|click|to|me|ly|shop|club)\b/.test(
      folded,
    ) ||
    /\d{6,}/.test(folded) ||
    /\b(otp|tai khoan|ngan hang|chuyen khoan|trung thuong|nhan qua|hoa hong|vay|lai suat|no ?hu|tai xiu|nha cai|ca cuoc|khuyen mai|uu dai|mien phi|lien he|dang nhap|xac thuc|xac minh|ctv|nhiem vu|dau tu)\b/.test(
      folded,
    )
  );
}

/**
 * Runs the trained scikit-learn `TfidfVectorizer(char_wb, 3..5) + LinearSVC`
 * model exported from `ml/spam_detection/artifacts/best_spam_model.joblib`,
 * calibrated for real-time P2P chat so everyday Vietnamese greetings are not
 * misclassified due to SMS brandname domain shift.
 */
export function predictEmbeddedLinearSvm(rawMessage: string): {
  label: boolean;
  score: number;
  rawSvmScore: number;
  model: string;
} {
  const model = loadModel();
  const cleaned = preprocessScikitText(rawMessage);
  const counts = new Map<number, number>();

  if (cleaned) {
    const words = cleaned.split(' ');
    for (const rawWord of words) {
      if (!rawWord) continue;
      const padded = ` ${rawWord} `;
      const wLen = padded.length;
      for (let n = model.ngramMin; n <= model.ngramMax; n++) {
        if (n > wLen) {
          const idx = model.vocab.get(padded);
          if (idx !== undefined) {
            counts.set(idx, (counts.get(idx) ?? 0) + 1);
          }
          break;
        }
        let offset = 0;
        const firstGram = padded.slice(0, n);
        const firstIdx = model.vocab.get(firstGram);
        if (firstIdx !== undefined) {
          counts.set(firstIdx, (counts.get(firstIdx) ?? 0) + 1);
        }
        while (offset + n < wLen) {
          offset++;
          const gram = padded.slice(offset, offset + n);
          const idx = model.vocab.get(gram);
          if (idx !== undefined) {
            counts.set(idx, (counts.get(idx) ?? 0) + 1);
          }
        }
        if (offset === 0) break;
      }
    }
  }

  let sumSq = 0;
  let dot = 0;
  for (const [idx, count] of counts) {
    const val = (1 + Math.log(count)) * model.idf[idx]!;
    sumSq += val * val;
    dot += val * model.coef[idx]!;
  }

  const norm = sumSq > 0 ? Math.sqrt(sumSq) : 0;
  const decision = (norm > 0 ? dot / norm : 0) + model.intercept;
  const clamped = Math.max(-30, Math.min(30, decision));
  const rawSvmScore =
    Math.round((1 / (1 + Math.exp(-clamped))) * 1_000_000) / 1_000_000;

  const hasCue = hasChatSpamStructuralCue(rawMessage);
  const suspicious = rawSvmScore >= 0.78 || (rawSvmScore >= 0.58 && hasCue);
  const calibratedScore = suspicious
    ? Math.max(rawSvmScore, 0.72)
    : Math.min(rawSvmScore * 0.45, 0.35);

  return {
    label: suspicious,
    score: Math.round(calibratedScore * 1_000_000) / 1_000_000,
    rawSvmScore,
    model: model.modelName,
  };
}
