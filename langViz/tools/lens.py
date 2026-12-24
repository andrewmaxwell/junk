"""
Train the "tuned lens" the prediction river reads through (Belrose et al. 2023,
arXiv 2303.08112). The last vector can be read straight off the output matrix,
but the earlier ones are not written in that form yet: read raw, they mostly
spell the token they came from. So each earlier checkpoint gets one affine map,
trained to make its readout match the model's own final distribution. The model
itself is frozen.

    python3 langViz/tools/lens.py        (about a minute; re-run after a retrain)

Writes lens.bin, float16: ln_f.w (ties the file to these weights; the page
checks it), then for each checkpoint but the last a [d, d] matrix A and a [d]
bias b. The readout of a vector x is that of  x + x @ A + b.
"""

import math
import os
import sys

import numpy as np
import torch
import torch.nn.functional as F

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
import parity
import train

STEPS, BATCH, POSITIONS, LR = 1500, 16, 24, 3e-3
torch.manual_seed(1337)
dev = "mps" if torch.backends.mps.is_available() else "cpu"
cfg, weights = parity.load()
W = {k: torch.tensor(v, device=dev) for k, v in weights.items()}
D, H, L, T = cfg["d_model"], cfg["n_heads"], cfg["n_layers"], cfg["block_size"]

vocab, _, ids, _, _ = train.build_data()
assert vocab == cfg["vocab"], "the corpus no longer matches the model's vocabulary"
n_val = int(len(ids) * train.VAL_FRACTION)
train_ids, val_ids = ids[:-n_val], ids[-n_val:]


def norm(x, name):
    return F.layer_norm(x, (D,), W[name + ".w"], W[name + ".b"], parity.LN_EPS)


def checkpoints(x):
    """The embedding, then the stream after each attention and MLP write."""
    B, n = x.shape
    r = W["tok_emb"][x] + W["pos_emb"][:n]
    out = [r]
    for l in range(L):
        p = f"block.{l}"
        h = norm(r, p + ".ln1")
        q, k, v = [
            (h @ W[f"{p}.attn.W_{c}"] + W[f"{p}.attn.b_{c}"])
            .view(B, n, H, D // H)
            .transpose(1, 2)
            for c in "QKV"
        ]
        mix = F.scaled_dot_product_attention(q, k, v, is_causal=True)
        mix = mix.transpose(1, 2).reshape(B, n, D)
        r = r + mix @ W[p + ".attn.W_O"] + W[p + ".attn.b_O"]
        out.append(r)
        up = norm(r, p + ".ln2") @ W[p + ".mlp.up.w"] + W[p + ".mlp.up.b"]
        up = F.gelu(up, approximate="tanh")
        r = r + up @ W[p + ".mlp.down.w"] + W[p + ".mlp.down.b"]
        out.append(r)
    return torch.stack(out)


def read(x):
    return F.log_softmax(norm(x, "ln_f") @ W["tok_emb"].T, -1)


def windows(data, n, gen=None):
    at = torch.randint(len(data) - T, (n,), generator=gen)
    return torch.stack([data[i : i + T] for i in at]).to(dev)


A = torch.zeros(2 * L, D, D, device=dev, requires_grad=True)
b = torch.zeros(2 * L, D, device=dev, requires_grad=True)


def tuned(points):
    return points + torch.einsum("cbtd,cde->cbte", points, A) + b[:, None, None]


opt = torch.optim.Adam([A, b], lr=LR)
for step in range(STEPS):
    opt.param_groups[0]["lr"] = LR * (1 - step / STEPS)
    with torch.no_grad():
        points = checkpoints(windows(train_ids, BATCH))
        points = points[:, :, torch.randperm(T, device=dev)[:POSITIONS]]
        target = read(points[-1])
    guess = read(tuned(points[:-1]))
    loss = F.kl_div(
        guess, target.expand_as(guess), log_target=True, reduction="sum"
    ) / (BATCH * POSITIONS)
    opt.zero_grad()
    loss.backward()
    opt.step()

with torch.no_grad():
    gen = torch.Generator().manual_seed(5)
    bits, agree, rounds = 0, 0, 12
    for _ in range(rounds):
        points = checkpoints(windows(val_ids, BATCH, gen))
        final = read(points[-1])
        for i, guess in enumerate((read(points[:-1]), read(tuned(points[:-1])))):
            kl = (final.exp() * (final - guess)).sum(-1).mean((1, 2)) / math.log(2)
            same = (guess.argmax(-1) == final.argmax(-1)).float().mean((1, 2))
            pick = torch.tensor([1 - i, i], device=dev)[:, None]
            bits = bits + pick * kl / rounds
            agree = agree + pick * same / rounds
print("\nheld-out text: distance from the final answer in bits, and same top guess")
for c in range(2 * L):
    name = "input" if not c else f"block {(c - 1) // 2} {'attn' if c % 2 else 'MLP'}"
    print(
        f"  {name:13} raw {bits[0, c]:6.2f} {agree[0, c]:6.1%}   "
        f"tuned {bits[1, c]:5.2f} {agree[1, c]:6.1%}"
    )

parts = [W["ln_f.w"]] + [t for c in range(2 * L) for t in (A[c], b[c])]
blob = np.concatenate([p.detach().cpu().numpy().ravel() for p in parts])
path = os.path.join(ROOT, "lens.bin")
blob.astype("<f2").tofile(path)
print(f"lens.bin: {os.path.getsize(path):,} bytes")
