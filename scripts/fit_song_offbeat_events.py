"""Fit an offline kick-event classifier and compare it to the acoustic scores on separate recordings.

Both input directories are produced by benchmark_song_offbeat_events.ts.
The output includes coefficients in the original feature units for replay.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path

import numpy as np
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.preprocessing import StandardScaler


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_tracks(folder, manifest):
    columns = (len(manifest["bandEdges"]) - 1) * (len(manifest["frameEdges"]) - 1)
    tracks = []
    for key in manifest["tracks"]:
        if not re.fullmatch("[0-9a-f]{64}", key):
            raise ValueError("Invalid recording SHA")
        meta = read(folder / (key + ".json"))
        data = (folder / (key + ".f32")).read_bytes()
        if (meta["sha256"] != key or meta["modelSHA"] != manifest["modelSHA"]
                or hashlib.sha256(data).hexdigest() != meta["featuresSha256"]):
            raise ValueError(f"Input identity mismatch for {key}")
        slots = meta["slots"]
        features = np.frombuffer(data, dtype="<f4").reshape(len(slots), columns)
        if not len(slots) or not np.isfinite(features).all():
            raise ValueError(f"Invalid features for {key}")
        labels = np.array([s["kickOffset"] is not None for s in slots])
        tracks.append((features, labels, slots))
    return tracks


def check_split(train, validation, families):
    for name in ("modelSHA", "tolerance", "bandEdges", "frameEdges"):
        if train[name] != validation[name]:
            raise ValueError(f"Different protocols: {name}")
    ids = train["tracks"] + validation["tracks"]
    if not train["tracks"] or not validation["tracks"] or len(ids) != len(set(ids)):
        raise ValueError("Expected two nonempty rosters with distinct recordings")
    if families:
        family_ids = read(families)["families"]
        if {family_ids[k] for k in train["tracks"]} & {family_ids[k] for k in validation["tracks"]}:
            raise ValueError("Recording family appears on both sides of the split")


def fit_event_coefficients(x, y, w):
    scale = StandardScaler().fit(x, sample_weight=w)
    model = LogisticRegression(C=1, max_iter=400, tol=1e-7).fit(scale.transform(x), y, sample_weight=w)
    coefficients = model.coef_[0] / scale.scale_
    intercept = model.intercept_[0] - coefficients @ scale.mean_
    np.testing.assert_allclose(expit(x @ coefficients + intercept),
                               model.predict_proba(scale.transform(x))[:, 1], atol=1e-10)
    return coefficients, float(intercept)


def fit(tracks):
    x = np.vstack([features for features, _, _ in tracks]).astype(np.float64)
    y = np.concatenate([labels for _, labels, _ in tracks])
    w = np.concatenate([np.full(len(labels), 1 / len(labels)) for _, labels, _ in tracks])
    w /= w.mean()
    coefficients, intercept = fit_event_coefficients(x, y, w)
    neg_scores = np.sort(100 * expit(x[~y] @ coefficients + intercept))[::-1]
    budget = sum(slot["off"] >= 25 and slot["kickOffset"] is None for _, _, slots in tracks for slot in slots)
    cutoff = threshold_at_budget(neg_scores, budget)
    return coefficients, float(intercept), cutoff


def threshold_at_budget(descending, budget):
    if not len(descending):
        raise ValueError("No negative reference slots")
    if budget == 0:
        return float(np.nextafter(descending[0], np.inf))
    if budget == len(descending):
        return float(descending[-1])
    high, low = descending[budget - 1:budget + 1]
    return float((high + low) / 2 if high > low else np.nextafter(low, np.inf))


def evaluate(tracks, coefficients, intercept, cutoff):
    scores = {}
    recovered = {k: 0 for k in ("before", "centered", "centeredBefore")}
    weak_count = positives = negatives = 0
    probabilities, truth = [], []
    for features, labels, slots in tracks:
        values = {k: np.array([s[k] for s in slots]) for k in ("off", "before", "centered", "centeredBefore")}
        values["model"] = 100 * expit(features.astype(float) @ coefficients + intercept)
        probabilities.append(values["model"])
        truth.append(labels)
        positives += int(labels.sum())
        negatives += int((~labels).sum())
        weak = labels & (values["off"] < 25)
        weak_count += int(weak.sum())
        for k in recovered:
            recovered[k] += int((weak & (values[k] >= 25)).sum())
        for k, v in values.items():
            m = scores.setdefault(k, dict(auc=[], ap=[], positiveAbove25=0, negativeAbove25=0))
            m["positiveAbove25"] += int((labels & (v >= 25)).sum())
            m["negativeAbove25"] += int((~labels & (v >= 25)).sum())
            if labels.any() and not labels.all():
                m["auc"].append(roc_auc_score(labels, v))
                m["ap"].append(average_precision_score(labels, v))
    for m in scores.values():
        auc, ap = m.pop("auc"), m.pop("ap")
        m.update(comparableTracks=len(auc), macroAuc=float(np.mean(auc)) if auc else None,
                 macroAveragePrecision=float(np.mean(ap)) if ap else None)
    prob = np.concatenate(probabilities)
    target = np.concatenate(truth)
    reference_budget = scores["off"]["negativeAbove25"]
    roc_cutoff = threshold_at_budget(np.sort(prob[~target])[::-1], reference_budget)
    def detections(threshold):
        return dict(cutoffPercent=threshold, matchedEvents=int((target & (prob >= threshold)).sum()),
                    unmatchedDetections=int((~target & (prob >= threshold)).sum()))
    return dict(positiveSlots=positives, negativeSlots=negatives, weakPositiveSlots=weak_count,
                recoveredAmongWeak=recovered, scores=scores, trainingCalibrated=detections(cutoff),
                heldoutRocPoint=detections(roc_cutoff))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for key in ("train", "validation", "output"):
        cli.add_argument(key, type=Path)
    cli.add_argument("--families", type=Path, help="Optional source SHA to isolation family mapping under 'families'")
    args = cli.parse_args()
    train, val = (read(path / "manifest.json") for path in (args.train, args.validation))
    check_split(train, val, args.families)
    coef, intercept, cutoff = fit(load_tracks(args.train, train))
    result = evaluate(load_tracks(args.validation, val), coef, intercept, cutoff)
    output = dict(train=train, validation=val, splitCheck="family" if args.families else "exact-sha",
                  coefficients=coef.tolist(), intercept=intercept, heldOut=result)
    args.output.write_text(json.dumps(output, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
