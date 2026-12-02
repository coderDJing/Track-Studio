"""Fit on-beat and offbeat occurrence probabilities from aligned feature rows and drum transcriptions."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from fit_song_offbeat_events import fit_event_coefficients, read


def load_recordings(roster, directory, annotations):
    ids = [track["sha256"] for track in roster]
    if not ids or len(set(ids)) != len(ids):
        raise ValueError("Empty or duplicate training recordings")
    features, labels, weights = [], [], []
    teachers = set()
    for key in ids:
        meta = read(directory / (key + ".json"))
        trans = read(annotations / (key + ".json"))
        data = (directory / (key + ".f32")).read_bytes()
        if (meta["sha256"] != key or trans["sha256"] != key
                or hashlib.sha256(data).hexdigest() != meta["featuresSha256"]):
            raise ValueError(f"Input identity mismatch for {key}")
        teachers.add(trans["modelSHA"])
        times = np.array(meta["times"]).reshape(-1, 2)
        x = np.frombuffer(data, dtype="<f4").reshape(len(times), 2, 48)
        if not len(x) or not np.isfinite(x).all() or not np.isfinite(times).all():
            raise ValueError(f"Invalid event features for {key}")
        events = np.r_[-np.inf, np.sort(trans["events"]["kick"]), np.inf]
        j = np.searchsorted(events, times)
        labels.append(np.minimum(events[j] - times, times - events[j - 1]) <= 0.045)
        features.append(x)
        weights.append(np.full(len(x), 1 / len(x)))
    if len(teachers) != 1:
        raise ValueError("Training annotations use different drum models")
    x = np.concatenate(features).astype(float)
    y = np.concatenate(labels)
    w = np.concatenate(weights)
    return ids, teachers.pop(), x, y, w


def fit_density(roster, directory, annotations):
    ids, teacher, x, y, w = load_recordings(roster, directory, annotations)
    result = dict(trainingSha256=ids, teacherSha256=teacher, toleranceSeconds=0.045)
    for i, phase in enumerate(("on", "off")):
        coef, intercept = fit_event_coefficients(x[:, i], y[:, i], w / w.mean())
        result[phase] = dict(coefficients=coef.tolist(), intercept=intercept,
                             slots=len(y), positives=int(y[:, i].sum()))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("roster", "features", "transcriptions", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    result = fit_density(read(args.roster), args.features, args.transcriptions)
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
