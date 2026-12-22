"""Serialize the benchmark's fitted TF-IDF pipelines for local NestJS inference."""
import base64
import gzip
import hashlib
import json
from pathlib import Path

from sklearn.neural_network import MLPClassifier
from sklearn.svm import SVC

ROOT = Path(__file__).resolve().parents[1]
OUT_JSON_PATH = ROOT.parents[1] / "apps/api/src/modules/messages/linear-svm-weights.json"


def classifier_weights(clf):
    if clf.classes_.tolist() != [0, 1]:
        raise ValueError("Expected binary labels 0, 1")
    if isinstance(clf, SVC) and clf.kernel == "linear":
        return dict(kind="linear", bias=clf.intercept_[0], coef=clf.coef_.toarray()[0].tolist())
    if isinstance(clf, SVC) and clf.kernel == "rbf":
        vectors = clf.support_vectors_.tocsr()
        return dict(kind="rbf", bias=clf.intercept_[0], gamma=float(clf._gamma),
                    dual=clf.dual_coef_.toarray()[0].tolist(), offsets=vectors.indptr.tolist(),
                    indices=vectors.indices.tolist(), values=vectors.data.tolist(),
                    norms=vectors.multiply(vectors).sum(axis=1).A1.tolist())
    if (isinstance(clf, MLPClassifier) and clf.activation == "relu"
            and clf.out_activation_ == "logistic" and len(clf.coefs_) == 2):
        return dict(kind="mlp", hidden=clf.intercepts_[0].tolist(), bias=clf.intercepts_[1][0],
                    inputs=clf.coefs_[0].tolist(), outputs=clf.coefs_[1][:, 0].tolist())
    raise ValueError("Unsupported classifier for embedded inference")


def export_model(pipeline, title):
    tfidf, clf = pipeline.steps[0][1], pipeline.steps[1][1]
    if (tfidf.analyzer, tfidf.ngram_range) not in {("char", (3, 5)), ("word", (1, 1))} or (
            tfidf.norm != "l2" or tfidf.strip_accents or not tfidf.lowercase or
            tfidf.binary or tfidf.sublinear_tf or not tfidf.use_idf):
        raise ValueError("Unsupported TF-IDF settings")
    data = dict(analyzer=tfidf.analyzer, terms=tfidf.get_feature_names_out().tolist(),
                idf=tfidf.idf_.tolist(), classifier=classifier_weights(clf))
    raw = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    return dict(modelName=title, sha256=hashlib.sha256(raw).hexdigest(),
                gzipBase64=base64.b64encode(gzip.compress(raw, mtime=0)).decode())
