"""Compare onset strength before and on the next beat, with the earlier matched-pair protocol."""
import argparse
import json
from pathlib import Path

import numpy as np

from evaluate_song_groove_accents import cohort, evaluate, pairs, read_csv


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("ratings", "train", "review", "previous", "unseen", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    ratings = {r["Stimulus"]: r for r in read_csv(args.ratings)}
    extra = ("nextBeatGap", "nextBeatGapExcess")
    groups = {k: cohort(getattr(args, k), ratings, extra) for k in ("train", "review", "previous", "unseen")}
    for key in ("labels", "bands", "hashes"):
        identities = [v for group in groups.values() for v in group[key]]
        if len(identities) != len(set(identities)):
            raise ValueError("Repeated " + key)

    train = groups["train"]
    center, scale = train["x"].mean(axis=0), train["x"].std(axis=0)
    i, j = pairs(train)
    if not len(i) or np.any(scale == 0):
        raise ValueError("Insufficient training contrasts")
    dx = (train["x"][i] - train["x"][j]) / scale
    dy = train["mov"][i] - train["mov"][j]
    models = {}
    for name, columns in {
        "between": [0, 2],
        "rawGap": [0, 2, 3],
        "orderedGap": [0, 2, 4],
    }.items():
        a = dx[:, columns]
        w = np.linalg.solve(a.T @ a + .1 * len(i) * np.eye(len(columns)), a.T @ dy)
        models[name] = (columns, w)
    report = {
        "protocol": {"maxRegGap": .25, "minMovGap": .5, "tempoRatio": 1.1, "ridge": .1,
                     "primary": "orderedGap", "features": ["v14", "backbeat", "betweenBeat", *extra],
                     "center": center.tolist(), "scale": scale.tolist(),
                     "models": {k: {"columns": cols, "weights": w.tolist()} for k, (cols, w) in models.items()}},
        "cohorts": {},
    }
    # Secondary pooled check, including pairs spanning evaluation batches. Training is excluded.
    validation = [groups[k] for k in ("review", "previous", "unseen")]
    groups["pooledValidation"] = {
        key: np.concatenate([group[key] for group in validation])
        for key in ("x", "labels", "mov", "reg", "tempo")
    }
    for name, group in groups.items():
        x = (group["x"] - center) / scale
        pred = {k: x[:, cols] @ w for k, (cols, w) in models.items()}
        pred["v14"] = group["x"][:, 0]
        result = {"n": len(x)}
        for key, close in (("matched", False), ("similarTempo", True)):
            scored = evaluate(group, pred, close, "orderedGap", "v14")
            if scored["pairs"]:
                scored["deltaVsBetween95"] = evaluate(group, pred, close, "orderedGap", "between")["pairedDelta95"]
            result[key] = scored
        report["cohorts"][name] = result
    args.output.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
