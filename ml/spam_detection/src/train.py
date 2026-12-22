"""Local training and promotion. Deployment only consumes the selected weights."""
import argparse
import hashlib
import json
import subprocess
import sys
from contextlib import ExitStack
from pathlib import Path
from tempfile import NamedTemporaryFile

import joblib
import numpy as np
from threadpoolctl import threadpool_limits

from benchmark_sms import ROOT, SEED, baseline, summarize, unique_data
from export_ts_model import OUT_JSON_PATH, export_model

ARTIFACTS = ROOT / "artifacts"
DASHBOARD = ROOT / "web/data/dashboard_data.json"
BENCHMARK = ROOT / "src/benchmark_sms.py"
LOCAL = ROOT.parents[1] / ".tmp"


def promote():
    texts, labels = unique_data()
    models, splits = summarize(labels)
    winner = models[0]
    print(f"Winner: {winner['model']} (mean F1 = {winner['f1']:.6f})")
    if winner["key"] == "phobert":
        raise RuntimeError("PhoBERT won. A Transformer runtime is required. "
                           "The embedded release was left unchanged.")
    with threadpool_limits(limits=2):
        pipeline = baseline(winner["key"]).fit(texts, labels)
    weights = export_model(pipeline, winner["model"])
    pos = int(labels.sum())
    fn, fp = winner["misses"], winner["false_alarms"]
    metadata = dict(best_model=winner["model"], selection_metric="mean_f1_5fold",
                    random_state=SEED, source_rows=len(labels), cv_metrics=winner,
                    weights_sha256=weights["sha256"], label_mapping={0: "normal", 1: "spam_or_scam"})
    checks = ["Xin chào, tối nay gặp nhau nhé!", "Xác minh 🔔 ngay", "Quà   tặng tặng tặng",
              "Đăng nhập\tđể nhận thưởng", "Nhap OTP tai https://example.org", "a"]
    if hasattr(pipeline, "predict_proba"):
        scores = pipeline.predict_proba(checks)[:, 1]
    else:
        scores = 1 / (1 + np.exp(-np.clip(pipeline.decision_function(checks), -30, 30)))
    metadata["prediction_checks"] = list(zip(checks, scores.round(6).tolist()))
    dashboard = dict(best_model=winner["model"], source_rows=len(labels), models=models,
                     splits=splits, confusion_matrix=[[len(labels) - pos - fp, fp], [fn, pos - fn]])
    ARTIFACTS.mkdir(exist_ok=True)
    DASHBOARD.parent.mkdir(parents=True, exist_ok=True)
    with ExitStack() as cleanup:
        # Inherit the destination folder's permissions, including on Windows.
        staged = []

        def stage(dest):
            with NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
                path = Path(tmp.name)
            cleanup.callback(path.unlink, missing_ok=True)
            staged.append((path, dest))
            return path

        job = stage(ARTIFACTS / "best_spam_model.joblib")
        joblib.dump(pipeline, job, compress=3)
        metadata["joblib_sha256"] = hashlib.sha256(job.read_bytes()).hexdigest()
        # Stage all outputs before replacing any files. Publish API weights last.
        for dest, obj in [(ARTIFACTS / "model_metadata.json", metadata),
                          (DASHBOARD, dashboard), (OUT_JSON_PATH, weights)]:
            path = stage(dest)
            path.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2) + "\n",
                            encoding="utf-8", newline="\n")
        for path, dest in staged:
            path.replace(dest)
    print(f"Exported {len(labels)} rows -> {OUT_JSON_PATH.name}, SHA-256 {weights['sha256']}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse-folds", action="store_true",
                        help="Reuse all 25 completed folds of this benchmark")
    parser.add_argument("--phobert-python", type=Path, default=LOCAL / "sms-env/Scripts/python.exe")
    parser.add_argument("--phobert", type=Path, default=LOCAL / "sms-phobert")
    args = parser.parse_args()
    if not args.reuse_folds:
        subprocess.run([args.phobert_python, BENCHMARK, "--phobert", args.phobert], check=True)
        subprocess.run([sys.executable, BENCHMARK], check=True)
    promote()


if __name__ == "__main__":
    main()
