"""Fit drum share from the opposite drum/bass corners of an offline factorial mix batch."""

import argparse
import json
from pathlib import Path

import numpy as np


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def training_corners(directory, key):
    track = directory / key
    meta = read(track / "meta.json")
    if meta["sha256"] != key or meta["split"] != "train":
        raise ValueError(f"Unexpected training input for {key}")
    scores = read(track / "scores.json")
    corners = {}
    slot_times = None
    with np.load(track / "labels.npz", allow_pickle=False) as labels:
        times = labels["time"]
        if not len(times) or not np.isfinite(times).all() or np.any(np.diff(times) <= 0):
            raise ValueError(f"Invalid stem-analysis grid for {key}")
        for corner in ("D", "B"):
            # D raises drums and reduces bass. B makes the opposite change.
            slots = np.asarray(scores[corner]["beats"])[:, :2].ravel()
            if slot_times is not None and not np.array_equal(slot_times, slots):
                raise ValueError(f"Opposite corners use different slots for {key}")
            slot_times = slots
            right = np.minimum(np.searchsorted(times, slots), len(times) - 1)
            left = np.maximum(right - 1, 0)
            idx = np.where(abs(times[left] - slots) < abs(times[right] - slots), left, right)
            aligned = abs(times[idx] - slots) < 0.001
            # Beat maps can extrapolate beyond the first or last annotated beat.
            covered = (slots >= times[0] - 0.001) & (slots <= times[-1] + 0.001)
            if not aligned.any() or np.any(covered & ~aligned):
                raise ValueError(f"Misaligned stem and feature grids for {key}/{corner}")
            drum = labels["d" + corner][idx]
            bass = labels["b" + corner][idx]
            total = drum + bass
            x = np.fromfile(track / (corner + ".f32"), "<f4").reshape(len(slots), 48)
            if not (np.isfinite(x).all() and np.isfinite(total).all()):
                raise ValueError(f"Non-finite training values for {key}/{corner}")
            use = aligned & (total > 0.1 * np.quantile(total[aligned], 0.85))
            if not use.any():
                raise ValueError(f"No audible training slots for {key}/{corner}")
            target = np.zeros_like(total)
            np.divide(drum, total, out=target, where=total > 0)
            corners[corner] = (x, target, use)
    return slot_times, meta["phrases"], corners


def training_slots(directory, key):
    _, _, corners = training_corners(directory, key)
    features, targets = zip(*[(x[use], y[use]) for x, y, use in corners.values()])
    return np.concatenate(features), np.concatenate(targets)


def fit(roster, directory, families):
    fitted, reserved = set(), set()
    keys, features, targets, weights = [], [], [], []
    for track in roster:
        key = track["sha256"]
        family = families[key]
        if track["split"] != "train":
            reserved.add(family)
            continue
        if family in fitted:
            raise ValueError(f"Duplicate training family for {key}")
        fitted.add(family)
        x, y = training_slots(directory, key)
        keys.append(key)
        features.append(x)
        targets.append(y)
        weights.append(np.full(len(y), 1 / len(y)))
    if not keys or fitted & reserved:
        raise ValueError("Training requires a nonempty split with independent recording families")
    x = np.concatenate(features).astype(float)
    y = np.concatenate(targets)
    w = np.concatenate(weights) / len(keys)
    center = w @ x
    scale = np.maximum(1e-8, np.sqrt(w @ (x - center) ** 2))
    standard = (x - center) / scale
    mean = w @ y
    # Fold the centering and scaling into the coefficients used by the TypeScript scorer.
    ridge = standard.T @ (w[:, None] * standard) + 0.01 * np.eye(x.shape[1])
    coef = np.linalg.solve(ridge, standard.T @ (w * (y - mean))) / scale
    return dict(kind="kick-source-share-v1", coefficients=coef.tolist(),
                intercept=float(mean - center @ coef), trainingMean=float(mean),
                trainingSha256=keys, tracks=len(keys), slots=len(y))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("roster", "directory", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--families", type=Path, required=True)
    args = parser.parse_args()
    model = fit(read(args.roster), args.directory, read(args.families)["families"])
    args.output.write_text(json.dumps(model, indent=2, allow_nan=False) + "\n", encoding="utf-8")
