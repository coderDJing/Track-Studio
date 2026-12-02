"""Evaluate accent positions on three disjoint Lucerne cohorts using the bundled NumPy/SciPy Python."""
import argparse
import csv
import json
from collections import defaultdict
from itertools import combinations
from pathlib import Path

import numpy as np
from scipy.stats import spearmanr


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def cohort(path, ratings, extra_features=()):
    tracks = json.loads(path.read_text(encoding="utf8"))
    scores = [track["scores"]["original"] for track in tracks]
    labels = [track["label"] for track in tracks]
    return dict(labels=labels, bands=[ratings[k]["Band"] for k in labels],
                hashes=[t["sha256"] for t in tracks],
                bars=[s["accents"]["bars"] for s in scores],
                x=np.array([[s["v14"], s["accents"]["backbeat"], s["accents"]["betweenBeat"],
                             *(s["accents"][key] for key in extra_features)]
                            for s in scores], dtype=float),
                mov=np.array([float(ratings[k]["MOV"]) for k in labels]),
                reg=np.array([float(ratings[k]["REG"]) for k in labels]),
                tempo=np.array([float(ratings[k]["Tempo"]) for k in labels]))


def pairs(data, close_tempo=False):
    result = []
    for i, j in combinations(range(len(data["labels"])), 2):
        if abs(data["reg"][i] - data["reg"][j]) > .25 or abs(data["mov"][i] - data["mov"][j]) < .5:
            continue
        if close_tempo and max(data["tempo"][[i,j]]) / min(data["tempo"][[i,j]]) > 1.10:
            continue
        result.append((i,j))
    return np.asarray(result, dtype=int).reshape(-1, 2).T


def evaluate(data, predictions, close_tempo, candidate="both", reference="v14"):
    i,j = pairs(data, close_tempo)
    if not len(i):
        return dict(pairs=0)
    truth = np.sign(data["mov"][i] - data["mov"][j])
    credit = {k:(1 + np.sign(pred[i]-pred[j]) * truth) / 2 for k,pred in predictions.items()}
    accuracy = {k:float(np.mean(v)) for k,v in credit.items()}
    # Resample excerpts rather than treating pairs sharing a recording as independent.
    rng = np.random.default_rng(8141)
    n = len(data["labels"])
    weights = rng.multinomial(n, np.full(n, 1/n), size=2000)
    pair_weights = weights[:,i] * weights[:,j]
    pair_weights = pair_weights[pair_weights.sum(axis=1) > 0]
    diff = credit[candidate] - credit[reference]
    deltas = (pair_weights @ diff) / pair_weights.sum(axis=1)
    return dict(pairs=len(i), contributingTracks=len(set(i)|set(j)), accuracy=accuracy,
                pairedDelta95=np.quantile(deltas,[.025,.975]).tolist(),
                ties={k:int(np.sum(v==.5)) for k,v in credit.items()})


def annotation_check(data, events):
    audio, annotated = [], []
    for label, row, bars in zip(data["labels"], data["x"], data["bars"]):
        hits = [(float(e["position"]), e["name"]) for e in events[label]
                if 0 <= float(e["position"]) < 4*bars]
        if not hits:
            raise ValueError(label)
        on = [(round(p), name) for p,name in hits if abs(p-round(p)) < .01]
        snare = [p for p,name in on if name.startswith("SD")]
        between = (len(hits) - len(on)) / 3
        annotated.append([np.mean([1 if p%2 else -1 for p in snare]) if snare else np.nan,
                          (between-len(on))/(between+len(on))])
        audio.append(row[1:])
    results = {}
    for col,key in enumerate(("backbeatVsSnareCount", "betweenVsEventCount")):
        target = np.array(annotated)[:,col]
        mask = np.isfinite(target)
        rho = spearmanr(np.array(audio)[mask,col],target[mask]).statistic
        results[key] = dict(n=int(sum(mask)), spearman=float(rho) if np.isfinite(rho) else None)
    return results, np.nan_to_num(np.asarray(annotated), nan=0.0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ["ratings","events","train","review","fresh","output"]:
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    ratings = {r["Stimulus"]:r for r in read_csv(args.ratings)}
    events = defaultdict(list)
    for e in read_csv(args.events):
        events[e["siglum"]].append(e)
    data = {k:cohort(getattr(args,k),ratings) for k in ("train","review","fresh")}
    for key in ("labels","bands","hashes"):
        all_values = [v for d in data.values() for v in d[key]]
        if len(all_values) != len(set(all_values)):
            raise ValueError("Cohorts overlap: "+key)
    train = data["train"]
    center, scale = train["x"].mean(axis=0), train["x"].std(axis=0)
    i,j = pairs(train)
    if not len(i) or np.any(scale==0):
        raise ValueError("Insufficient training contrasts")
    dx = (train["x"][i] - train["x"][j]) / scale
    dy = train["mov"][i] - train["mov"][j]
    models = {}
    for name, columns in {"v14Fit":[0],"backbeat":[0,1],"betweenBeat":[0,2],"both":[0,1,2]}.items():
        a = dx[:,columns]
        # Fit MOV differences; reversing the orientation of a pair gives the same solution.
        weight = np.linalg.solve(a.T @ a + len(i)*.1*np.eye(len(columns)), a.T @ dy)
        models[name] = columns,weight
    checks = {name:annotation_check(d,events) for name,d in data.items()}
    ref_x = {name:np.column_stack([data[name]["x"][:,0], positions]) for name,(_,positions) in checks.items()}
    ref_center, ref_scale = ref_x["train"].mean(axis=0), ref_x["train"].std(axis=0)
    ref_dx = (ref_x["train"][i]-ref_x["train"][j]) / ref_scale
    ref_w = np.linalg.solve(ref_dx.T @ ref_dx + len(i)*.1*np.eye(3), ref_dx.T @ dy)
    report = dict(protocol=dict(maxRegGap=.25,minMovGap=.5,similarTempoRatio=1.10,ridge=.1,
                                features=["v14","backbeat","betweenBeat"],center=center.tolist(),scale=scale.tolist(),
                                coefficients={k:w.tolist() for k,(_,w) in models.items()}), cohorts={})
    for name,d in data.items():
        x = (d["x"] - center) / scale
        pred = {k:x[:,cols] @ weight for k,(cols,weight) in models.items()}
        pred["v14"] = d["x"][:,0]
        # Diagnostic using reference event counts. These inputs are unavailable in the app.
        pred["annotationCounts"] = (ref_x[name]-ref_center)/ref_scale @ ref_w
        report["cohorts"][name] = dict(n=len(x), matched=evaluate(d,pred,False),
                                        similarTempo=evaluate(d,pred,True),
                                        annotation=checks[name][0])
    args.output.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n",encoding="utf8")


if __name__ == "__main__":
    main()
