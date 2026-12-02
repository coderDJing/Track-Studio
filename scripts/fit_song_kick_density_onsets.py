"""Replace the on-beat density estimator; retain the offbeat model from the given baseline."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.special import expit
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from fit_song_kick_density import load_recordings
from fit_song_offbeat_events import fit_event_coefficients, read


def fit_hidden(x, y, w):
    scale = StandardScaler().fit(x, sample_weight=w)
    z = scale.transform(x)
    net = MLPClassifier(hidden_layer_sizes=(16,), activation="relu", solver="adam",
                        alpha=0.01, batch_size=256, learning_rate_init=0.001,
                        max_iter=80, n_iter_no_change=81, random_state=245)
    with threadpool_limits(limits=1):
        net.fit(z, y, sample_weight=w)
    weights = net.coefs_[0] / scale.scale_[:, None]
    shifts = net.intercepts_[0] - scale.mean_ @ weights
    output = net.coefs_[1][:, 0]
    bias = float(net.intercepts_[1][0])
    np.testing.assert_allclose(expit(np.maximum(x @ weights + shifts, 0) @ output + bias),
                               net.predict_proba(z)[:, 1], atol=1e-10)
    return dict(activation="relu", hidden=[dict(coefficients=row.tolist(), intercept=float(b))
                for row, b in zip(weights.T, shifts)], coefficients=output.tolist(), intercept=bias)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("baseline", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--batch", nargs=3, action="append", required=True, type=Path,
                     metavar=("ROSTER", "FEATURES", "ANNOTATIONS"))
    cli.add_argument("--families", required=True, type=Path)
    cli.add_argument("--linear", action="store_true")
    args = cli.parse_args()
    baseline = read(args.baseline)
    batches = [load_recordings(read(r), f, a) for r, f, a in args.batch]
    ids = [key for keys, *_ in batches for key in keys]
    families = read(args.families)["families"]
    if len({families[key] for key in ids}) != len(ids):
        raise ValueError("Repeated recording family in onset training data")
    if any(t != baseline["teacherSha256"] for _, t, *_ in batches):
        raise ValueError("Training annotations use a different teacher from the baseline")
    x = np.concatenate([a[:, 0] for _, _, a, _, _ in batches])
    y = np.concatenate([a[:, 0] for _, _, _, a, _ in batches])
    w = np.concatenate([a for _, _, _, _, a in batches])
    w /= w.mean()
    if args.linear:
        coefficients, bias = fit_event_coefficients(x, y, w)
        head = dict(coefficients=coefficients.tolist(), intercept=bias)
    else:
        head = fit_hidden(x, y, w)
    model = dict(baseline, onTrainingSha256=ids,
                 on=dict(head, slots=len(y), positives=int(y.sum())))
    args.output.write_text(json.dumps(model, indent=2, allow_nan=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
