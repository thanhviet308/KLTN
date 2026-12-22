"""Train a fresh VinAI PhoBERT-base classifier for each outer fold."""
import hashlib
import math
import time

import numpy as np
import torch
from transformers import PhobertTokenizer, RobertaForSequenceClassification, set_seed


def predictor(directory, seed):
    with (directory / "pytorch_model.bin").open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != "a0b0f0912c710147fbaac015b0a4011216a0061a56c03b840b639e40d3bb49cc":
        raise ValueError("Expected the original vinai/phobert-base PyTorch weights")
    tokenizer = PhobertTokenizer.from_pretrained(directory, local_files_only=True)
    device = torch.device("cuda")
    print(torch.cuda.get_device_name(), torch.__version__, flush=True)

    def encode(texts):
        return tokenizer(list(texts), truncation=True, max_length=128,
                         return_attention_mask=False)["input_ids"]

    def inputs(rows):
        padded = tokenizer.pad({"input_ids": rows}, padding=True, return_tensors="pt")
        return padded.to(device)

    def predict(texts, labels, test):
        set_seed(seed)
        model = RobertaForSequenceClassification.from_pretrained(
            directory, local_files_only=True, num_labels=2, weights_only=True
        ).to(device)
        decay, excluded = [], []
        for param in model.parameters():
            (decay if param.ndim > 1 else excluded).append(param)
        optimizer = torch.optim.AdamW(
            [{"params": decay, "weight_decay": 0.01}, {"params": excluded, "weight_decay": 0.0}],
            lr=2e-5, fused=True
        )
        epochs, batch = 4, 16
        steps = epochs * math.ceil(len(labels) / batch)
        scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: 1 - s / steps)
        rows = encode(texts)
        lengths = np.array(list(map(len, rows)))
        y = torch.tensor(labels, dtype=torch.long, device=device)
        rng = np.random.default_rng(seed)
        for epoch in range(epochs):
            model.train()
            start = time.monotonic()
            # Group similar lengths within shuffled pools to reduce GPU padding.
            order = rng.permutation(len(rows))
            batches = []
            for i in range(0, len(order), batch * 12):
                pool = order[i:i + batch * 12]
                pool = pool[lengths[pool].argsort()]
                batches.extend(pool[j:j + batch] for j in range(0, len(pool), batch))
            rng.shuffle(batches)
            loss_sum = torch.zeros((), device=device)
            for step, ids in enumerate(batches):
                optimizer.zero_grad(set_to_none=True)
                # Split long batches to stay within 4 GB, with one optimizer update.
                micro = 8 if lengths[ids].max() > 72 else batch
                for j in range(0, len(ids), micro):
                    part = ids[j:j + micro]
                    features = inputs([rows[k] for k in part])
                    loss = model(**features, labels=y[part]).loss * (len(part) / len(ids))
                    loss.backward()
                    loss_sum += loss.detach()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                optimizer.step()
                scheduler.step()
                if step == 4 and epoch == 0:
                    print("5 steps", round(time.monotonic() - start, 2), "s", flush=True)
            print("epoch", epoch + 1, "loss", loss_sum.item() / len(batches),
                  "seconds", round(time.monotonic() - start, 2),
                  "peak MiB", torch.cuda.max_memory_allocated() // 2**20, flush=True)
            if not torch.isfinite(loss_sum):
                raise ArithmeticError("Non-finite training loss")
        model.eval()
        heldout = encode(test)
        preds = []
        with torch.inference_mode():
            for i in range(0, len(test), batch):
                logits = model(**inputs(heldout[i:i + batch])).logits
                preds.extend(logits.argmax(dim=-1).tolist())
        return np.array(preds)

    return predict
