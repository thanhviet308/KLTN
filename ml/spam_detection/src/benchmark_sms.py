"""Independent five-fold comparison with the Vietnamese SMS dataset card."""
import argparse
import csv
import hashlib
import math
import time
from pathlib import Path
from statistics import mean, stdev

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import accuracy_score, precision_recall_fscore_support
from sklearn.model_selection import StratifiedKFold
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.svm import SVC
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data/full_dataset.csv"
OUT = ROOT / "reports/benchmark_sms"
SEED = 42
# Published accuracy and positive-class F1, in percent (dataset card a90e2bd7).
REFERENCE = {
    "phobert": ("PhoBERT-base", 97.28, 96.63),
    "char": ("Character N-gram SVM", 96.34, 93.40),
    "rbf": ("RBF SVM", 95.93, 92.42),
    "linear": ("Linear SVM", 95.79, 92.30),
    "mlp": ("MLP", 95.52, 91.92),
}


def unique_data():
    # Git normalizes the original CSV's record endings on checkout.
    expected = "710cd7b56ef1b4aa82e72c1be0f46a5c89a5fdce8382b30874b3cea494d16e3e"
    if hashlib.sha256(DATA.read_bytes().replace(b"\r\n", b"\n")).hexdigest() != expected:
        raise ValueError("Expected full_dataset.csv from dataset revision a90e2bd7")
    texts, labels, kept = [], [], []
    with DATA.open(encoding="utf-8-sig") as source:
        for row in csv.DictReader(source):
            message = row["message"].strip()
            words = set(message.lower().split())
            if not words:
                continue
            # Keep the first representative, independent of label. Skip pairs
            # whose length ratio makes Jaccard >= 17/20 impossible.
            for other in kept:
                a, b = len(words), len(other)
                if 20 * min(a, b) < 17 * max(a, b):
                    continue
                common = len(words & other)
                if 20 * common >= 17 * (a + b - common):
                    break
            else:
                kept.append(words)
                texts.append(message)
                labels.append(int(row["label"]))
    return np.array(texts, dtype=object), np.array(labels)


def baseline(name):
    if name == "char":
        tfidf = TfidfVectorizer(analyzer="char", ngram_range=(3, 5), max_features=10000)
    else:
        tfidf = TfidfVectorizer(max_features=10000)
    if name == "mlp":
        estimator = MLPClassifier(hidden_layer_sizes=(100,), random_state=SEED, max_iter=200)
    else:
        estimator = SVC(kernel="rbf" if name == "rbf" else "linear", C=1.0, random_state=SEED)
    return make_pipeline(tfidf, estimator)


def summarize(labels):
    """Validate all held-out counts before ranking by unrounded positive-class F1."""
    summary = []
    models = []
    splits = []
    for i, (_, test) in enumerate(StratifiedKFold(5, shuffle=True, random_state=SEED)
                                   .split(np.zeros(len(labels)), labels), 1):
        pos = int(labels[test].sum())
        splits.append(dict(name=f"Fold {i}", total=len(test), normal=len(test) - pos,
                           spam=pos, spam_rate=pos / len(test)))
    for name, (title, ref_acc, ref_f1) in REFERENCE.items():
        with (OUT / f"{name}.csv").open(encoding="utf-8") as stream:
            rows = list(csv.DictReader(stream))
        if [int(row["fold"]) for row in rows] != list(range(1, 6)):
            raise ValueError(f"Incomplete folds for {name}")
        stats = {key: [float(r[key]) * 100 for r in rows]
                 for key in ("accuracy", "precision", "recall", "f1")}
        acc, f1 = mean(stats["accuracy"]), mean(stats["f1"])
        misses = false_alarms = 0
        for r, split in zip(rows, splits):
            n, pos = split["total"], split["spam"]
            correct = int(r["correct"])
            tp = round(float(r["recall"]) * pos)
            fp = n - correct - (pos - tp)
            if (int(r["test"]) != n or int(r["train"]) != len(labels) - n or
                    int(r["positive"]) != pos or not 0 <= tp <= pos or not 0 <= fp <= n - pos):
                raise ValueError(f"Invalid counts for {name}, fold {r['fold']}")
            expected = [correct / n, tp / max(1, tp + fp), tp / pos, 2 * tp / (pos + tp + fp)]
            if not all(math.isclose(float(r[k]), v, abs_tol=1e-12)
                       for k, v in zip(stats, expected)):
                raise ValueError(f"Invalid metrics for {name}, fold {r['fold']}")
            misses += pos - tp
            false_alarms += fp
        models.append(dict(key=name, model=title, misses=misses, false_alarms=false_alarms,
                           **{k: mean(float(r[k]) for r in rows) for k in stats}))
        values = [ref_acc, acc, stdev(stats["accuracy"]), acc - ref_acc,
                  mean(stats["precision"]), mean(stats["recall"]),
                  ref_f1, f1, stdev(stats["f1"]), f1 - ref_f1]
        summary.append([title, *(f"{v:.2f}" for v in values), misses, false_alarms])
    with (OUT / "summary.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["model", "published_accuracy_pct", "accuracy_pct", "accuracy_sd_pp",
                         "accuracy_delta_pp", "precision_pct", "recall_pct", "published_f1_pct",
                         "f1_pct", "f1_sd_pp", "f1_delta_pp", "false_negatives", "false_positives"])
        writer.writerows(summary)
    models.sort(key=lambda m: (m["f1"], m["recall"], m["accuracy"]), reverse=True)
    return models, splits


def evaluate(name, predict, texts, labels):
    splits = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    with (OUT / f"{name}.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["fold", "train", "test", "positive", "correct", "accuracy",
                         "precision", "recall", "f1", "seconds"])
        for fold, (train, test) in enumerate(splits.split(texts, labels), 1):
            start = time.monotonic()
            pred = predict(texts[train], labels[train], texts[test])
            y = labels[test]
            p, r, f, _ = precision_recall_fscore_support(y, pred, average="binary", zero_division=0)
            row = [fold, len(train), len(test), y.sum(), (pred == y).sum(),
                   accuracy_score(y, pred), p, r, f, round(time.monotonic() - start, 2)]
            writer.writerow(row)
            stream.flush()
            print(name, *row, flush=True)


def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--phobert", type=Path, help="Run only PhoBERT from local weights")
    group.add_argument("--summary", action="store_true", help="Summarize all completed folds")
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True, parents=True)
    texts, labels = unique_data()
    if args.summary:
        summarize(labels)
        return
    print("Unique rows by label:", np.bincount(labels), flush=True)
    if args.phobert:
        from phobert_cv import predictor
        evaluate("phobert", predictor(args.phobert, SEED), texts, labels)
    else:
        with threadpool_limits(limits=2):
            for name in ("rbf", "linear", "char", "mlp"):
                def predict(x, y, test):
                    return baseline(name).fit(x, y).predict(test)

                evaluate(name, predict, texts, labels)


if __name__ == "__main__":
    main()
