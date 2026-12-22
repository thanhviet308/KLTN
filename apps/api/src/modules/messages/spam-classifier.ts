import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import weights from './linear-svm-weights.json';

type Classifier = { bias: number } & (
  | { kind: 'linear'; coef: number[] }
  | {
      kind: 'rbf';
      gamma: number;
      dual: number[];
      offsets: number[];
      indices: number[];
      values: number[];
      norms: number[];
    }
  | { kind: 'mlp'; hidden: number[]; inputs: number[][]; outputs: number[] }
);

interface Model {
  analyzer: 'char' | 'word';
  terms: string[];
  idf: number[];
  classifier: Classifier;
}

export const selectedModel = {
  name: weights.modelName,
  sha256: weights.sha256,
};

function loadModel() {
  const raw = gunzipSync(Buffer.from(weights.gzipBase64, 'base64'));
  if (createHash('sha256').update(raw).digest('hex') !== weights.sha256) {
    throw new Error('Invalid spam model checksum');
  }
  const model = JSON.parse(raw.toString('utf8')) as Model;
  const vocab = new Map(model.terms.map((term, i) => [term, i]));
  return { ...model, vocab };
}

const model = loadModel();

function tfidf(text: string) {
  const vector = new Map<number, number>();
  function count(term: string) {
    const idx = model.vocab.get(term);
    if (idx !== undefined) vector.set(idx, (vector.get(idx) ?? 0) + 1);
  }
  const lower = text.trim().toLowerCase();
  if (model.analyzer === 'char') {
    // sklearn "char" keeps accents and spans word boundaries. Slice Unicode
    // code points, not UTF-16 units. Only runs of >=2 whitespace are collapsed.
    const chars = Array.from(
      // eslint-disable-next-line no-control-regex -- Python whitespace includes U+001C through U+001F.
      lower.replace(/[\p{White_Space}\u001c-\u001f]{2,}/gu, ' '),
    );
    for (let n = 3; n <= 5; n++) {
      for (let i = 0; i + n <= chars.length; i++)
        count(chars.slice(i, i + n).join(''));
    }
  } else {
    for (const word of lower.match(/[\p{L}\p{N}_]{2,}/gu) ?? []) count(word);
  }
  let squares = 0;
  for (const [idx, freq] of vector) {
    const value = freq * model.idf[idx]!;
    squares += value * value;
    vector.set(idx, value);
  }
  const norm = Math.sqrt(squares);
  for (const [idx, value] of vector) vector.set(idx, value / norm);
  return vector;
}

function decision(x: Map<number, number>, clf: Classifier) {
  let score = clf.bias;
  switch (clf.kind) {
    case 'linear':
      for (const [idx, value] of x) score += value * clf.coef[idx]!;
      break;
    case 'rbf': {
      const norm = x.size ? 1 : 0;
      for (let i = 0; i < clf.dual.length; i++) {
        let dot = 0;
        for (let k = clf.offsets[i]!; k < clf.offsets[i + 1]!; k++) {
          dot += (x.get(clf.indices[k]!) ?? 0) * clf.values[k]!;
        }
        score +=
          clf.dual[i]! *
          Math.exp(-clf.gamma * (norm + clf.norms[i]! - 2 * dot));
      }
      break;
    }
    case 'mlp': {
      const h = clf.hidden.slice();
      for (const [idx, value] of x) {
        const row = clf.inputs[idx]!;
        for (let j = 0; j < h.length; j++) h[j] = h[j]! + value * row[j]!;
      }
      for (let j = 0; j < h.length; j++)
        score += Math.max(0, h[j]!) * clf.outputs[j]!;
      break;
    }
    default:
      throw new Error('Unsupported spam model');
  }
  return score;
}

export function embeddedRiskScore(text: string) {
  const margin = decision(tfidf(text), model.classifier);
  const score = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, margin))));
  return Math.round(score * 1_000_000) / 1_000_000;
}

function hasChatSpamStructuralCue(rawMessage: string): boolean {
  const folded = rawMessage
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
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

// Apply the same chat thresholds to local and matching Python predictions.
export function predictChatSpam(
  rawMessage: string,
  rawScore = embeddedRiskScore(rawMessage),
) {
  const label =
    rawScore >= 0.78 ||
    (rawScore >= 0.58 && hasChatSpamStructuralCue(rawMessage));
  const score = label
    ? Math.max(rawScore, 0.72)
    : Math.min(rawScore * 0.45, 0.35);
  return {
    label,
    score: Math.round(score * 1_000_000) / 1_000_000,
    model: selectedModel.name,
  };
}
