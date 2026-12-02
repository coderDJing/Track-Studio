"""Fit the offline Essentia energy candidates and evaluate unchanged weights on held-out audio."""
import argparse
import csv
import json
from itertools import combinations
from pathlib import Path

import numpy as np


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def read_tracks(path):
    data = json.loads(path.read_text(encoding="utf8"))
    return data["tracks"]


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


def scores(rows, params):
    x = features(rows)
    z = (x - params["center"]) / params["scale"]
    out = {"v14":x[:,0]}
    if all("shortClipScore" in row for row in rows):
        out["shortClip"] = np.array([row["shortClipScore"] for row in rows])
    for k, m in params["models"].items():
        score = params["center"][0] + m["gain"] * (z[:,m["columns"]] @ m["coefficients"])
        out[k] = np.floor(np.clip(score, 0, 100) + .5)
    return out


def compare(rows, target, gap, params, duration_matched):
    i,j = selection(rows, target, gap, duration_matched)
    credit = {k:(1+np.sign(p[i]-p[j])*np.sign(target[i]-target[j]))/2 for k,p in scores(rows,params).items()}
    rng = np.random.default_rng(731)
    n = len(rows)
    boot = {k:[] for k in credit if k != "v14"}
    for _ in range(40):
        w = rng.multinomial(n,np.full(n,1/n),size=50)
        pw = w[:,i] * w[:,j]
        pw = pw[pw.sum(axis=1)>0]
        for k in boot:
            boot[k].extend((pw @ (credit[k]-credit["v14"]))/pw.sum(axis=1))
    return dict(pairs=len(i),accuracy={k:float(v.mean()) for k,v in credit.items()},
                ties={k:int(sum(v==.5)) for k,v in credit.items()},
                deltaVsV14_95={k:np.quantile(v,[.025,.975]).tolist() for k,v in boot.items()})


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for key in ("ratings","pm_ratings","train","review","previous","unseen","pm","gain","output"):
        cli.add_argument(key,type=Path)
    args = cli.parse_args()
    groups = {k:read_tracks(getattr(args,k)) for k in ("train","review","previous","unseen","pm")}
    if [len(t) for t in groups.values()] != [48,47,48,33,64]: raise ValueError("Incomplete experiment")
    hashes = [r["sha256"] for g in groups.values() for r in g]
    if len(hashes)!=len(set(hashes)): raise ValueError("Audio overlaps cohorts")
    listeners = {t["Stimulus"]:t for t in read_csv(args.ratings)}
    bands = [listeners[r["label"]]["Band"] for k,g in groups.items() if k!="pm" for r in g]
    if len(set(bands))!=len(bands): raise ValueError("Band overlap")
    pm = {t["musicId"]:float(t["Arousal(mean)"]) for t in read_csv(args.pm_ratings)}
    def target(group,rows):
        return np.array([pm[r["label"]] if group=="pm" else float(listeners[r["label"]]["ENE"]) for r in rows])
    params=fit(groups["train"],target("train",groups["train"]))
    report=dict(fit=params,cohorts={})
    groups["heldout"]=groups["review"]+groups["previous"]+groups["unseen"]
    for k,rows in groups.items():
        report["cohorts"][k]=dict(n=len(rows),**{
            name:compare(rows,target(k,rows),.125 if k=="pm" else .5,params,matched)
            for name,matched in [("all",False),("similarDuration",True)]})
    gain_rows=read_tracks(args.gain)
    assert len(gain_rows)==12
    lookup={r["sha256"]:r for r in groups["unseen"]}
    old=scores([lookup[r["sha256"]] for r in gain_rows],params)
    new=scores(gain_rows,params)
    report["minus12"]={k:dict(mean=float(np.abs(s-old[k]).mean()),max=float(np.abs(s-old[k]).max()))
                       for k,s in new.items()}
    report["timingMsPerAudioSecond"]={f:float(np.median([r[f]/r["duration"] for r in groups["heldout"]]))
                                      for f in ("baseMs","brightnessMs","onsetMs")}
    args.output.write_text(json.dumps(report,indent=2,allow_nan=False)+"\n",encoding="utf8")


if __name__=="__main__":
    main()
