"""Fit and cross-validate a drum-share model on level and matched-slot changes in a remix."""

import argparse
import json
from pathlib import Path

import numpy as np

from fit_song_kick_source_share import read, training_corners


def phrase_examples(directory, key, times, phrases, corners):
    scores = read(directory / key / "scores.json")
    weights = {}
    for k in ("D", "B"):
        guard = scores[k]["weight"]
        probability = np.asarray(scores[k]["beats"])[:, 3:5].ravel() / 100
        if not 0 <= guard <= 1 or not np.all((probability >= 0) & (probability <= 1)):
            raise ValueError(f"Invalid kick probability or guard for {key}/{k}")
        weights[k] = guard * probability
    indices, influence = [], []
    onsets = times[::2]
    for start, end in phrases:
        # The production-style phrase average selects whole beats by their onsets.
        beats = np.flatnonzero((onsets >= start - 0.001) & (onsets < end - 0.001))
        if len(beats) != 16:
            continue
        slots = np.column_stack((2 * beats, 2 * beats + 1)).ravel()
        w = np.stack([weights[k][slots] for k in ("D", "B")])
        normalizer = w.sum() / 2
        if normalizer > 1e-8:
            indices.append(slots)
            influence.append(w / normalizer)
    if not indices:
        return {}
    selected, influence = np.stack(indices), np.stack(influence)
    drum, bass = corners["D"], corners["B"]
    target = (influence[:, 0] * drum[1][selected] - influence[:, 1] * bass[1][selected]).sum(axis=1)
    return dict(phraseDrums=drum[0][selected], phraseBass=bass[0][selected],
                influence=influence, phraseTarget=target)


def tail_overlap(archive, labels_path):
    with np.load(labels_path, allow_pickle=False) as labels:
        if not np.array_equal(archive["time"], labels["time"]):
            raise ValueError("Original stem powers and timing labels use different slot grids")
        for name, field in (("d0", "drum"), ("b0", "bass")):
            if name not in archive:
                raise ValueError("Overlap supervision requires both original stem windows (d0 and b0)")
            windows = archive[name]
            if (windows.shape != (len(labels["time"]), 3) or not np.isfinite(windows).all()
                    or np.any(windows < 0)
                    or not np.allclose(windows.sum(axis=1), labels[field], atol=1e-10, rtol=1e-5)):
                raise ValueError(f"Invalid original {field} timing labels")
    # Window energies share a full-slot denominator. Divide by each window's
    # duration to compare average power before and after the 24 ms boundary.
    drum, bass = archive["d0"], archive["b0"]
    early_drum, late_drum = drum[:, 1] / 24, drum[:, 2] / 41
    early_bass, late_bass = bass[:, 1] / 24, bass[:, 2] / 41
    total = late_drum + late_bass
    return ((late_drum < early_drum) & (late_bass >= 0.5 * early_bass)
            & (np.minimum(late_drum, late_bass) >= 0.2 * total) & (total > 0))


def phase_targets(directory, key, times, corners, paired, original_labels=None):
    """Read drum/bass power integrals for [-30, 0), [0, 24), [24, 65) ms, in that order."""
    with np.load(directory / key / "phase.npz", allow_pickle=False) as archive:
        grid = archive["time"]
        if "phaseEdgesMs" in archive and not np.array_equal(archive["phaseEdgesMs"], [-30, 0, 24, 65]):
            raise ValueError(f"Unexpected timing-label boundaries for {key}")
        if grid.ndim != 1 or not len(grid) or not np.isfinite(grid).all() or np.any(np.diff(grid) <= 0):
            raise ValueError(f"Invalid timing-label grid for {key}")
        right = np.minimum(np.searchsorted(grid, times), len(grid) - 1)
        left = np.maximum(0, right - 1)
        index = np.where(abs(grid[left] - times) < abs(grid[right] - times), left, right)
        if original_labels is not None:
            if np.any(abs(grid[index[paired]] - times[paired]) >= 0.001):
                raise ValueError(f"Misaligned overlap supervision for {key}")
            return dict(overlap=tail_overlap(archive, original_labels)[index[paired]])
        masses = {}
        for corner, drum, bass in (("D", "dplus", "bminus"), ("B", "dminus", "bplus")):
            windows = [archive[name] for name in (drum, bass)]
            if any(w.shape != (len(grid), 3) for w in windows):
                raise ValueError(f"Invalid timing-label shape for {key}/{corner}")
            power = np.hstack(windows)[index]
            if not np.isfinite(power).all() or np.any(power < 0):
                raise ValueError(f"Invalid source energy for {key}/{corner}")
            share = power / np.maximum(power.sum(axis=1, keepdims=True), 1e-16)
            _, target, use = corners[corner]
            if (np.any(abs(grid[index[use]] - times[use]) >= 0.001)
                    or not np.allclose(share[use, :3].sum(axis=1), target[use], atol=1e-7, rtol=1e-6)):
                raise ValueError(f"Timing labels disagree with source-share references for {key}/{corner}")
            masses[corner] = share
    return dict(mass=np.concatenate([masses[k][corners[k][2]] for k in ("D", "B")]),
                deltaMass=masses["D"][paired] - masses["B"][paired])


def recording(directory, key, include_margins=False, phase_directory=None, with_overlap=False):
    times, phrases, corners = training_corners(directory, key)
    drum, bass = corners["D"], corners["B"]
    edited = np.zeros(len(times), dtype=bool)
    for start, end in phrases:
        edited |= (times >= start - 0.001) & (times < end - 0.001)
    paired = edited & drum[2] & bass[2]
    x = np.concatenate([x[use] for x, _, use in corners.values()]).astype(float)
    y = np.concatenate([y[use] for _, y, use in corners.values()])
    xd, xb = drum[0][paired].astype(float), bass[0][paired].astype(float)
    dy = drum[1][paired] - bass[1][paired]
    # Moment matrices let each CV fold omit an entire recording without resampling its slots.
    n = len(y)
    moments = (x.mean(axis=0), y.mean(), x.T @ x / n, x.T @ y / n)
    delta = xd - xb
    cross = (delta.T @ delta / len(dy), delta.T @ dy / len(dy)) if len(dy) else None
    margins = phrase_examples(directory, key, times, phrases, corners) if include_margins else {}
    original_labels = directory / key / "labels.npz" if with_overlap else None
    timing = phase_targets(phase_directory, key, times, corners, paired, original_labels) if phase_directory else {}
    return dict(x=x, y=y, xd=xd, xb=xb, dy=dy, moments=moments, cross=cross, **margins, **timing)


def parameters(records, weight):
    center, mean, second, xy = [np.mean(m, axis=0) for m in zip(*(r["moments"] for r in records))]
    cov = second - np.outer(center, center)
    left = cov + 0.01 * np.diag(np.maximum(np.diag(cov), 1e-16))
    right = xy - center * mean
    if weight:
        paired = [r["cross"] for r in records if r["cross"] is not None]
        if not paired:
            raise ValueError("No edited audible slot pairs in training fold")
        xx_delta, xy_delta = [np.mean(m, axis=0) for m in zip(*paired)]
        left += weight * xx_delta
        right += weight * xy_delta
    coef = np.linalg.solve(left, right)
    return coef, float(mean - center @ coef), float(mean)


def errors(record, coef, intercept):
    def predict(x):
        return np.clip(x @ coef + intercept, 0, 1)

    level = float(np.mean(abs(predict(record["x"]) - record["y"])))
    delta = None
    if len(record["dy"]):
        change = predict(record["xd"]) - predict(record["xb"])
        delta = float(np.mean(abs(change - record["dy"])))
    return level, delta


def fit_hidden(records, paired, with_margin=False, with_timing=False, with_overlap=False):
    import torch

    rng = np.random.default_rng(7861)
    torch.manual_seed(7861)
    torch.set_num_threads(1)
    center, mean, second, _ = [np.mean(m, axis=0) for m in zip(*(r["moments"] for r in records))]
    scale = np.maximum(1e-8, np.sqrt(np.maximum(0, np.diag(second) - center**2)))

    def pool(rows, field, normalize):
        values = np.concatenate([r[field] for r in rows])
        if normalize:
            values = (values - center) / scale
        return torch.tensor(values, dtype=torch.float32)

    def sample(lengths, count, generator=rng):
        # Sample recordings uniformly first, then slots within each recording.
        starts = np.r_[0, np.cumsum(lengths)[:-1]]
        track = generator.integers(len(lengths), size=count)
        return starts[track] + generator.integers(lengths[track])

    edits = [r for r in records if len(r["dy"])]
    nx = np.array([len(r["y"]) for r in records])
    nd = np.array([len(r["dy"]) for r in edits])
    x, y = pool(records, "x", True), pool(records, "y", False)
    xd, xb, dy = pool(edits, "xd", True), pool(edits, "xb", True), pool(edits, "dy", False)
    if with_overlap:
        paired_weights = 1 + 2 * pool(edits, "overlap", False)
    if with_margin:
        phrases = [r for r in records if "phraseTarget" in r]
        if not phrases:
            raise ValueError("No source-weighted 16-beat phrases for margin training")
        phrase_rng = np.random.default_rng(222)
        lengths = np.array([len(r["phraseTarget"]) for r in phrases])
        drums, bass = pool(phrases, "phraseDrums", True), pool(phrases, "phraseBass", True)
        influence, target = pool(phrases, "influence", False), pool(phrases, "phraseTarget", False)
    net = torch.nn.Sequential(torch.nn.Linear(x.shape[1], 24), torch.nn.ReLU(),
                              torch.nn.Linear(24, 1), torch.nn.Sigmoid())
    parameters_to_fit = list(net.parameters())
    if with_timing:
        # Each source's three temporal fractions sum to its scalar share. The scorer
        # only needs the scalar output; the allocation head provides training evidence.
        allocation = torch.nn.Linear(24, 6)
        parameters_to_fit.extend(allocation.parameters())
        mass, delta_mass = pool(records, "mass", False), pool(edits, "deltaMass", False)

        def predict_mass(features):
            hidden = net[:2](features)
            share = net[2:](hidden)
            fractions = allocation(hidden).reshape(-1, 2, 3).softmax(dim=-1)
            return (fractions * torch.cat((share, 1 - share), dim=1)[:, :, None]).reshape(-1, 6)

    optimizer = torch.optim.AdamW(parameters_to_fit, lr=0.001, weight_decay=0.001)
    for _ in range(1600):
        i, j = sample(nx, 256), sample(nd, 256)
        loss = (net(x[i]).flatten() - y[i]).square().mean()
        if paired:
            delta = (net(xd[j]) - net(xb[j])).flatten()
            error = (delta - dy[j]).square()
            if with_overlap:
                weights = paired_weights[j]
                loss = loss + (weights * error).sum() / weights.sum()
            else:
                loss = loss + error.mean()
        if with_timing:
            loss = loss + (predict_mass(x[i]) - mass[i]).square().sum(dim=-1).mean()
            loss = loss + (predict_mass(xd[j]) - predict_mass(xb[j]) - delta_mass[j]).square().sum(dim=-1).mean()
        if with_margin:
            k = sample(lengths, 16, phrase_rng)
            # Match the change in the phrase score attributable to source share. The
            # acoustic term is identical for the model and stem-derived reference.
            estimate = (net(drums[k]).squeeze(-1) * influence[k, 0]
                        - net(bass[k]).squeeze(-1) * influence[k, 1]).sum(dim=-1)
            loss = loss + (estimate - target[k]).square().mean()
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    with torch.no_grad():
        hidden = net[0].weight.numpy().astype(float) / scale
        bias = net[0].bias.numpy() - hidden @ center
        output = net[2].weight.numpy().ravel().tolist()
        intercept = float(net[2].bias.item())
        diagnostics = dict(allocation=dict(coefficients=allocation.weight.tolist(),
                                           intercepts=allocation.bias.tolist()),
                           phaseEdgesMs=[-30, 0, 24, 65]) if with_timing else {}
    return dict(kind="kick-source-share-mlp-v1", activation="relu", trainingMean=float(mean),
                hidden=[dict(coefficients=c.tolist(), intercept=float(b)) for c, b in zip(hidden, bias)],
                coefficients=output, intercept=intercept, contrastWeight=int(paired), **diagnostics)


def fit(roster, directory, families, head="linear", phase_directory=None):
    keys = [t["sha256"] for t in roster if t["split"] == "train"]
    fitted = {families[k] for k in keys}
    reserved = {families[t["sha256"]] for t in roster if t["split"] != "train"}
    if len(keys) < 2 or len(fitted) != len(keys) or fitted & reserved:
        raise ValueError("Cross-validation requires distinct recording families in all folds")
    margin = head in ("hidden-margin", "hidden-timing-margin")
    timing = head in ("hidden-timing", "hidden-timing-margin")
    overlap = head == "hidden-overlap"
    if (timing or overlap) and phase_directory is None:
        raise ValueError("Timing and overlap supervision require a phase directory")
    records = [recording(directory, k, include_margins=margin,
                         phase_directory=phase_directory if timing or overlap else None,
                         with_overlap=overlap) for k in keys]
    if sum(bool(len(r["dy"])) for r in records) < 2:
        raise ValueError("At least two recordings must contain audible edited slot pairs")
    metadata = dict(trainingSha256=keys, tracks=len(records), slots=sum(len(r["y"]) for r in records),
                    pairedSlots=sum(len(r["dy"]) for r in records),
                    pairedTracks=sum(bool(len(r["dy"])) for r in records))
    if head != "linear":
        if margin:
            metadata["marginPhrases"] = sum(len(r.get("phraseTarget", [])) for r in records)
        if overlap:
            metadata["overlapSlots"] = sum(int(r["overlap"].sum()) for r in records)
            metadata["overlapWeight"] = 3
            if not metadata["overlapSlots"]:
                raise ValueError("No audible edited slots meeting the tail-overlap criteria")
        return {**fit_hidden(records, head != "hidden-level", with_margin=margin,
                             with_timing=timing, with_overlap=overlap), **metadata}
    scores = []
    for weight in (0, 0.25, 1, 4, 16, 64):
        levels, deltas = [], []
        for i, test in enumerate(records):
            coef, intercept, _ = parameters(records[:i] + records[i + 1:], weight)
            level, delta = errors(test, coef, intercept)
            levels.append(level)
            if delta is not None:
                deltas.append(delta)
        level, delta = float(np.mean(levels)), float(np.mean(deltas))
        scores.append(dict(weight=weight, levelMAE=level, deltaMAE=delta, loss=(level + delta) / 2))
    best = min(scores, key=lambda s: (s["loss"], s["weight"]))
    coef, intercept, mean = parameters(records, best["weight"])
    return dict(kind="kick-source-share-v1", coefficients=coef.tolist(), intercept=intercept,
                trainingMean=mean, contrastWeight=best["weight"], crossValidation=scores, **metadata)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("roster", "directory", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--families", type=Path, required=True)
    parser.add_argument("--head", choices=("linear", "hidden-level", "hidden-paired", "hidden-margin",
                                           "hidden-timing", "hidden-timing-margin", "hidden-overlap"),
                        default="linear")
    parser.add_argument("--phase-directory", type=Path,
                        help="Directory containing <audio SHA-256>/phase.npz for timing supervision")
    args = parser.parse_args()
    result = fit(read(args.roster), args.directory, read(args.families)["families"],
                 args.head, args.phase_directory)
    args.output.write_text(json.dumps(result, indent=2, allow_nan=False) + "\n", encoding="utf-8")
