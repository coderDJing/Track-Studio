"""Evaluate paired v18/v19 scores against listener ratings, or replay the legacy v14 experiment.

Produce each cohort with benchmark_song_energy_perception.ts <manifest> <output>.
Use --gain -12 for the gain cohort. The paired comparison never trains on ratings.

For an independent listening test run --template scores.json ratings.csv, then
--listening scores.json ratings.csv report.json [--min-gap 5]. Use 0-100 ratings.
Leave an entire energy, drive or groove column empty to omit that dimension.
The --demo report can be used as scores.json. Only its original recordings are scored.

To replay selected counterexamples, use --pairs scores.json comparisons.csv report.json.
CSV columns are stronger_sha256,weaker_sha256,metric (energy, drive or groove).
Use full hashes or unique 10-character IDs from the local audit report.
Each row is one preference. There is no need to rate the remaining tracks.
"""
import argparse
import csv
import json
import re
from itertools import combinations
from pathlib import Path

import numpy as np


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def read_tracks(path, expected_gain=0, allow_demo=False):
    data = json.loads(path.read_text(encoding="utf8"))
    rows = data["tracks"]
    if not rows:
        raise ValueError(f"Empty cohort: {path}")
    demo = allow_demo and "original" in rows[0]
    if demo:
        rows = [
            dict(label=r["fileName"], sha256=r["sha256"], v18=r["original"]["v18"], v19=r["original"]["v19"])
            for r in rows
        ]
    if "v18" in rows[0] or "v19" in rows[0]:
        gain = 0 if demo else data.get("gainDb")
        if data.get("sampleRate") != 32000 or gain != expected_gain:
            raise ValueError(f"Unexpected sample rate or gain: {path}")
        for row in rows:
            for version in (18, 19):
                result = row[f"v{version}"]
                if result["version"] != version or not 0 <= result["energy"] <= 100:
                    raise ValueError(f"Invalid v{version} score: {path}")
    elif any(row.get("version") != 14 for row in rows):
        raise ValueError(f"Expected v14 or paired v18/v19 scores: {path}")
    return rows


def features(rows):
    return np.array([[t["energy"], np.log1p(t["onsetRate"]), np.log10(max(1e-8, t["brightness"]))]
                     for t in rows])


def selection(rows, ratings, gap, duration_matched=False):
    pairs = [(i, j) for i, j in combinations(range(len(rows)), 2)
             if abs(ratings[i] - ratings[j]) >= gap
             and (not duration_matched
                  or max(rows[i]["duration"], rows[j]["duration"])
                  <= 1.1 * min(rows[i]["duration"], rows[j]["duration"]))]
    return np.asarray(pairs, dtype=int).reshape(-1, 2).T


def fit(rows, ratings):
    x = features(rows)
    center, scale = x.mean(axis=0), x.std(axis=0)
    z = (x - center) / scale
    i, j = selection(rows, ratings, .5)
    models = {}
    for name, cols in {"onset":[0,1], "brightness":[0,2], "both":[0,1,2]}.items():
        dx = z[i][:, cols] - z[j][:, cols]
        weight = np.linalg.solve(dx.T @ dx + .1 * len(i) * np.eye(len(cols)), dx.T @ (ratings[i]-ratings[j]))
        # Keep the distribution on the v14 training score scale for comparable integer scores and gain drift.
        models[name] = dict(columns=cols, coefficients=weight.tolist(),
                            gain=float(scale[0] / np.std(z[:, cols] @ weight)))
    return dict(center=center.tolist(), scale=scale.tolist(), models=models)


def scores(rows, params, metric="energy"):
    if params is None:
        return {k: np.array([r[k][metric] for r in rows]) for k in ("v18", "v19")}
    x = features(rows)
    z = (x - params["center"]) / params["scale"]
    out = {"v14":x[:,0]}
    if all("shortClipScore" in row for row in rows):
        out["shortClip"] = np.array([row["shortClipScore"] for row in rows])
    for k, m in params["models"].items():
        score = params["center"][0] + m["gain"] * (z[:,m["columns"]] @ m["coefficients"])
        out[k] = np.floor(np.clip(score, 0, 100) + .5)
    return out


def compare(rows, target, gap, params, duration_matched, metric="energy"):
    i,j = selection(rows, target, gap, duration_matched)
    if not len(i):
        return dict(pairs=0, accuracy={}, ties={})
    baseline = "v18" if params is None else "v14"
    direction = np.sign(target[i] - target[j])
    credit = {
        k: (1 + np.sign(p[i] - p[j]) * direction) / 2
        for k, p in scores(rows, params, metric).items()
    }
    rng = np.random.default_rng(731)
    n = len(rows)
    boot = {k:[] for k in credit if k != baseline}
    for _ in range(40):
        w = rng.multinomial(n,np.full(n,1/n),size=50)
        pw = w[:,i] * w[:,j]
        pw = pw[pw.sum(axis=1)>0]
        for k in boot:
            boot[k].extend((pw @ (credit[k]-credit[baseline]))/pw.sum(axis=1))
    return {
        "pairs": len(i),
        "accuracy": {k: float(v.mean()) for k, v in credit.items()},
        "ties": {k: int(sum(v == .5)) for k, v in credit.items()},
        f"deltaVs{baseline.upper()}_95": {
            k: np.quantile(v, [.025, .975]).tolist() for k, v in boot.items()
        },
    }


LISTENING_METRICS = {"energy": "energy", "drive": "drivingScore", "groove": "grooveScore"}


def read_listening_scores(path):
    rows = read_tracks(path, allow_demo=True)
    if len(rows) < 2 or "v18" not in rows[0]:
        raise ValueError("Listening tests need paired v18/v19 scores for at least two tracks")
    hashes = {r["sha256"] for r in rows}
    if len(hashes) != len(rows) or not all(re.fullmatch("[0-9a-f]{64}", h) for h in hashes):
        raise ValueError("Expected a unique SHA-256 hash for each recording")
    return rows


def write_template(rows, path):
    # Export identification only, without disclosing either algorithm's scores.
    with path.open("x", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["sha256", "label", *LISTENING_METRICS])
        for row in rows:
            writer.writerow([row["sha256"], row["label"], "", "", ""])


def metric_score(track, version, metric):
    value = track[version].get(metric)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 100:
        raise ValueError(f"Missing or invalid {version} {metric} for {track['label']}")
    return value


def evaluate_pairs(rows, comparisons):
    if not comparisons:
        raise ValueError("Provide at least one comparison")
    by_hash = {r["sha256"]: r for r in rows}
    short_ids = {}
    for digest in by_hash:
        prefix = digest[:10]
        short_ids[prefix] = digest if prefix not in short_ids else None

    def resolve_id(value, line):
        key = (value or "").strip().lower()
        if len(key) == 10 and key in short_ids:
            if short_ids[key] is None:
                raise ValueError(f"Row {line}: ambiguous ID, use the full SHA-256")
            return short_ids[key]
        if key not in by_hash:
            raise ValueError(f"Row {line}: unknown recording SHA-256")
        return key

    seen, tracks = set(), set()
    results, cases = {}, []
    for line, row in enumerate(comparisons, 2):
        if set(row) != {"stronger_sha256", "weaker_sha256", "metric"}:
            raise ValueError("Expected CSV columns stronger_sha256,weaker_sha256,metric")
        stronger = resolve_id(row["stronger_sha256"], line)
        weaker = resolve_id(row["weaker_sha256"], line)
        column = (row["metric"] or "").strip().lower()
        if column not in LISTENING_METRICS:
            raise ValueError(f"Row {line}: expected energy, drive or groove")
        if stronger == weaker:
            raise ValueError(f"Row {line}: cannot compare a recording with itself")
        key = (column, frozenset((stronger, weaker)))
        if key in seen:
            raise ValueError(f"Row {line}: duplicate or contradictory {column} comparison")
        seen.add(key)
        tracks.update((stronger, weaker))

        metric = LISTENING_METRICS[column]
        counts = results.setdefault(column, dict(pairs=0))
        counts["pairs"] += 1
        margins = {}
        for version in ("v18", "v19"):
            delta = (metric_score(by_hash[stronger], version, metric)
                     - metric_score(by_hash[weaker], version, metric))
            margins[version] = delta
            outcomes = counts.setdefault(version, dict(wins=0, ties=0, losses=0))
            outcomes["wins" if delta > 0 else "losses" if delta < 0 else "ties"] += 1
        cases.append(dict(stronger_sha256=stronger, weaker_sha256=weaker, metric=column,
                          strongerMinusWeaker=margins))
    return dict(scope="Selected counterexamples for regression checks only. "
                      "Counts do not estimate overall accuracy.",
                tracks=len(tracks), comparisons=len(cases), metrics=results, cases=cases)


def evaluate_listening(rows, ratings, gap):
    if not 0 < gap <= 100:
        raise ValueError("Minimum rating gap must be in (0, 100]")
    if any(not r.get("sha256") or not r.get("label") for r in ratings):
        raise ValueError("Rating CSV must include sha256 and label for every track")
    by_hash = {r["sha256"].strip().lower(): r for r in ratings}
    if len(by_hash) != len(ratings) or set(by_hash) != {r["sha256"] for r in rows}:
        raise ValueError("Rating CSV must contain exactly one row for each audio SHA-256")
    ordered = [by_hash[r["sha256"]] for r in rows]
    if any(r["label"] != str(t["label"]) for r, t in zip(ordered, rows)):
        raise ValueError("Track label does not match audio SHA-256")
    results = {}
    for column, metric in LISTENING_METRICS.items():
        values = [(r.get(column) or "").strip() for r in ordered]
        if not any(values):
            continue
        if not all(values) or not all(0 <= float(v) <= 100 for v in values):
            raise ValueError(f"Provide all {column} ratings in [0, 100] or leave the column blank")
        for t in rows:
            for version in ("v18", "v19"):
                metric_score(t, version, metric)
        results[column] = compare(rows, np.array(values, dtype=float), gap, None, False, metric)
    if not results:
        raise ValueError("No energy, drive or groove ratings supplied")
    return dict(tracks=len(rows), minGap=gap, metrics=results)


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--template", nargs=2, type=Path, metavar=("SCORES", "CSV"))
    mode.add_argument("--listening", nargs=3, type=Path, metavar=("SCORES", "CSV", "REPORT"))
    mode.add_argument("--pairs", nargs=3, type=Path, metavar=("SCORES", "CSV", "REPORT"))
    cli.add_argument("--min-gap", type=float, default=5)
    keys = ("ratings","pm_ratings","train","review","previous","unseen","pm","gain","output")
    for key in keys:
        cli.add_argument(key, type=Path, nargs="?")
    args = cli.parse_args()
    if args.template or args.listening or args.pairs:
        if args.ratings:
            cli.error("Listening tests and pair checks take no cohort arguments")
        if args.template:
            scores_path, csv_path = args.template
            return write_template(read_listening_scores(scores_path), csv_path)
        scores_path, csv_path, output = args.listening or args.pairs
        if output.resolve() in (scores_path.resolve(), csv_path.resolve()):
            cli.error("The report must not overwrite the scores or ratings")
        rows = read_listening_scores(scores_path)
        ratings = read_csv(csv_path)
        report = (evaluate_pairs(rows, ratings) if args.pairs
                  else evaluate_listening(rows, ratings, args.min_gap))
        output.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf8")
        return
    if not args.output:
        cli.error("Provide all cohort arguments or use --template, --listening or --pairs")
    groups = {k:read_tracks(getattr(args,k)) for k in ("train","review","previous","unseen","pm")}
    gain_rows = read_tracks(args.gain, -12)
    paired = "v18" in groups["train"][0]
    if any(("v18" in rows[0]) != paired for rows in [*groups.values(), gain_rows]):
        raise ValueError("Cannot mix paired scores and legacy candidates")
    if [len(t) for t in groups.values()] != [48,47,48,33,64]: raise ValueError("Incomplete experiment")
    hashes = [r["sha256"] for g in groups.values() for r in g]
    if len(hashes)!=len(set(hashes)): raise ValueError("Audio overlaps cohorts")
    listeners = {t["Stimulus"]:t for t in read_csv(args.ratings)}
    bands = [listeners[r["label"]]["Band"] for k,g in groups.items() if k!="pm" for r in g]
    if len(set(bands))!=len(bands): raise ValueError("Band overlap")
    pm = {t["musicId"]:float(t["Arousal(mean)"]) for t in read_csv(args.pm_ratings)}
    def target(group,rows):
        return np.array([pm[r["label"]] if group=="pm" else float(listeners[r["label"]]["ENE"]) for r in rows])
    params = None if paired else fit(groups["train"],target("train",groups["train"]))
    report=dict(fit=params,cohorts={})
    groups["heldout"]=groups["review"]+groups["previous"]+groups["unseen"]
    for k,rows in groups.items():
        report["cohorts"][k]=dict(n=len(rows),**{
            name:compare(rows,target(k,rows),.125 if k=="pm" else .5,params,matched)
            for name,matched in [("all",False),("similarDuration",True)]})
    if len(gain_rows) != 12 or len({r["sha256"] for r in gain_rows}) != 12:
        raise ValueError("Incomplete or duplicate gain cohort")
    lookup={r["sha256"]:r for r in groups["unseen"]}
    if paired and any(r["gridSignature"] != lookup[r["sha256"]]["gridSignature"] for r in gain_rows):
        raise ValueError("Gain cohort must use the same beat grids as unseen")
    old=scores([lookup[r["sha256"]] for r in gain_rows],params)
    new=scores(gain_rows,params)
    report["minus12"]={k:dict(mean=float(np.abs(s-old[k]).mean()),max=float(np.abs(s-old[k]).max()))
                       for k,s in new.items()}
    timing_keys = ("v18", "v19") if paired else ("baseMs", "brightnessMs", "onsetMs")
    report["timingMsPerAudioSecond"] = {
        key: float(np.median([
            (r[key]["elapsedMs"] if paired else r[key]) / r["duration"]
            for r in groups["heldout"]
        ])) for key in timing_keys
    }
    args.output.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n",encoding="utf8")


if __name__=="__main__":
    main()
