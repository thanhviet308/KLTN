from __future__ import annotations

import base64
import gzip
import json
import struct
from pathlib import Path

import joblib
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = ROOT.parents[1]
MODEL_PATH = ROOT / "artifacts" / "best_spam_model.joblib"
METADATA_PATH = ROOT / "artifacts" / "model_metadata.json"
OUT_JSON_PATH = (
    REPO_ROOT
    / "apps"
    / "api"
    / "src"
    / "modules"
    / "messages"
    / "linear-svm-weights.json"
)


def main() -> None:
    pipeline = joblib.load(MODEL_PATH)
    metadata = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
    tfidf = pipeline.named_steps["tfidf"]
    clf = pipeline.named_steps["classifier"]

    vocab: dict[str, int] = tfidf.vocabulary_
    idf = np.asarray(tfidf.idf_, dtype=np.float32)
    coef = np.asarray(clf.coef_[0], dtype=np.float32)
    intercept = float(clf.intercept_[0])
    n_features = len(vocab)

    ordered_terms = [""] * n_features
    for term, idx in vocab.items():
        ordered_terms[int(idx)] = term

    header_json = json.dumps(
        {
            "modelName": metadata.get("best_model", "Linear SVM"),
            "intercept": round(intercept, 8),
            "nFeatures": n_features,
            "ngramMin": int(tfidf.ngram_range[0]),
            "ngramMax": int(tfidf.ngram_range[1]),
            "terms": ordered_terms,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")

    # Binary layout: [uint32LE headerByteLen][headerUtf8][float32LE idf * N][float32LE coef * N]
    raw_payload = (
        struct.pack("<I", len(header_json))
        + header_json
        + idf.astype("<f4").tobytes()
        + coef.astype("<f4").tobytes()
    )
    compressed = gzip.compress(raw_payload, compresslevel=9, mtime=0)
    b64 = base64.b64encode(compressed).decode("ascii")

    json_payload = json.dumps({"gzipBase64": b64}, indent=2) + "\n"
    OUT_JSON_PATH.write_text(json_payload, encoding="utf-8")
    print(
        f"Exported {n_features} features ({len(compressed) / 1024:.1f} KB gzip) -> {OUT_JSON_PATH}"
    )


if __name__ == "__main__":
    main()
