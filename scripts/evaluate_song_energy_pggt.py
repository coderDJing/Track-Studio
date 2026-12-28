"""Offline, noncommercial checks against the corrected PGGT v2 listener table.

Run python scripts/evaluate_song_energy_pggt.py data.rds catalog.json scores.json demo.json out
after export_song_energy_pggt_catalog.ts. Only the original local audio scores are eligible.
The published metadata does not locate the 30 s excerpts within the recordings.
"""
import argparse
import hashlib
import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from statistics import fmean

import numpy as np

from evaluate_song_energy_perception import metric_score, read_tracks


SOURCE = {
    "credit": "Luzie Ahrens (2025), Pop Groove Ground-Truth Dataset (PGGT), "
              "Steffen Lepa (contributor), TU Berlin, corrected June 2025 RDS",
    "doi": "https://doi.org/10.14279/depositonce-23940",
    "license": "https://creativecommons.org/licenses/by-nc/4.0/",
    "changes": "Selected fields, filtered incomplete or inconsistent rows and averaged by stimulus.",
    "sha256": "6aa3b308501220f17b1eb8cc1bd79232238798cd78f1b157ca61289ac5f6c92d",
}
TARGETS = {"drive": "DGA_Drive", "move": "EGQ_UrgeToMove"}
FEATURES = {"energy": "spotify_energy", "danceability": "spotify_danceability",
            "loudness": "spotify_loudness", "tempo": "spotify_tempo"}
FIELDS = ("user_id", "song_id", *TARGETS.values(), "song_genre", "spotify_id", "spotify_uri",
          "spotify_artist", "spotify_songname", "spotify_duration_ms", *FEATURES.values())
MIN_LISTENERS = 3
DURATION_TOLERANCE = 2.0


def load_pggt(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SOURCE["sha256"]:
        raise ValueError("Expected the corrected PGGT June 2025 RDS. Check the release and digest.")
    import pyreadr
    frame = pyreadr.read_r(str(path))[None]
    return [dict(zip(FIELDS, values)) for values in zip(*(frame[key] for key in FIELDS))]


def clean_metadata(row):
    """Reject shifted columns in the release. Never infer artist or ID from adjacent fields."""
    key = row["spotify_id"]
    if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9]{22}", key):
        return None
    if row["spotify_uri"] != "spotify:track:" + key:
        return None
    try:
        duration = float(row["spotify_duration_ms"]) / 1000
        features = {name: float(row[k]) for name, k in FEATURES.items()}
    except (TypeError, ValueError):
        return None
    if (not math.isfinite(duration) or duration <= 0 or
            not all(math.isfinite(x) for x in features.values()) or
            not 0 <= features["energy"] <= 1 or not 0 <= features["danceability"] <= 1 or
            features["tempo"] <= 0):
        return None
    if not all(isinstance(row[k], str) and row[k].strip()
               for k in ("spotify_artist", "spotify_songname", "song_genre")):
        return None
    return dict(spotifyId=key, artist=row["spotify_artist"], title=row["spotify_songname"],
                duration=duration, genre=row["song_genre"], **features)


def aggregate(rows):
    votes = defaultdict(dict)
    metadata = {}
    for row in rows:
        scores = {name: float(row[k]) for name, k in TARGETS.items()}
        if not all(math.isfinite(x) for x in scores.values()):
            continue
        song, user = row["song_id"], row["user_id"]
        if user in votes[song]:
            raise ValueError(f"Duplicate listener for PGGT stimulus {song}")
        info = clean_metadata(row)
        if metadata.setdefault(song, info) != info:
            raise ValueError(f"Conflicting metadata for PGGT stimulus {song}")
        votes[song][user] = scores

    songs, invalid = [], []
    for song, ballots in votes.items():
        if metadata[song] is None:
            invalid.append(song)
            continue
        means = {key: fmean(b[key] for b in ballots.values()) for key in TARGETS}
        songs.append(dict(songId=song, listeners=len(ballots), **metadata[song], **means))
    # Never interpret different stimuli with the same recording ID as independent examples.
    if len({s["spotifyId"] for s in songs}) != len(songs):
        raise ValueError("Duplicate recording ID across stimuli")
    included = [s for s in songs if s["listeners"] >= MIN_LISTENERS]
    users = {user for group in votes.values() for user in group}
    counts = dict(rows=len(rows), validRatings=sum(map(len, votes.values())),
                  listeners=len(users), stimuli=len(votes), invalidMetadata=sorted(invalid),
                  validMetadata=len(songs), underMinimum=len(songs)-len(included),
                  included=len(included), includedRatings=sum(s["listeners"] for s in included))
    return songs, votes, counts


def ranks(values):
    """One-based midranks. Equal values receive the same mean position."""
    order = sorted(range(len(values)), key=values.__getitem__)
    result = np.empty(len(order))
    i = 0
    while i < len(order):
        j = i + 1
        while j < len(order) and values[order[j]] == values[order[i]]:
            j += 1
        result[order[i:j]] = (i + 1 + j) / 2
        i = j
    return result


def rho(xs, ys):
    if len(xs) != len(ys):
        raise ValueError("Unpaired observations")
    if len(xs) < 3 or len(set(xs)) < 2 or len(set(ys)) < 2:
        return None
    a, b = ranks(xs), ranks(ys)
    a -= a.mean()
    b -= b.mean()
    return float((a @ b) / math.sqrt((a @ a) * (b @ b)))


def listener_agreement(songs, votes):
    """Compare each listener's ranking to other listeners on the same stimuli, excluding self."""
    profiles = defaultdict(list)
    for song in songs:
        group = votes[song["songId"]]
        for listener, own in group.items():
            others = {key: fmean(b[key] for u, b in group.items() if u != listener)
                      for key in TARGETS}
            profiles[listener].append((own, others))
    result = {}
    for key in TARGETS:
        values = [rho([a[key] for a, _ in group], [b[key] for _, b in group])
                  for group in profiles.values()]
        values = [v for v in values if v is not None]
        result[key] = dict(listeners=len(values), meanRho=fmean(values) if values else None)
    return result


def public_summary(songs):
    def association(a, b):
        return rho([s[a] for s in songs], [s[b] for s in songs])
    return dict(songs=len(songs), driveVsMove=association("drive", "move"),
                spotify={key: {t: association(key, t) for t in TARGETS} for key in FEATURES})


def panel_resampling(songs, votes):
    """Keep all stimuli rated by a common panel together when resampling."""
    panels = defaultdict(list)
    for song in songs:
        panels[frozenset(votes[song["songId"]])].append(song)
    groups = list(panels.values())
    if len(groups) < 2 or sum(map(len, panels)) != len(set().union(*panels)):
        return None
    rng = np.random.default_rng(731)
    estimates = []
    for _ in range(1000):
        draw = [s for i in rng.integers(len(groups), size=len(groups)) for s in groups[i]]
        value = rho([s["drive"] for s in draw], [s["move"] for s in draw])
        if value is not None:
            estimates.append(value)
    if not estimates:
        return None
    return dict(panels=len(groups), draws=len(estimates),
                middle95=np.quantile(estimates, [.025, .975]).tolist())


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def title_stem(title):
    # Loose recall only. This deliberately never qualifies a recording for evaluation.
    text = re.split(r"[(\[]|\s[-–—]\s", normalized(title))[0]
    return "".join(c for c in unicodedata.normalize("NFKD", text) if c.isalnum())


def local_tracks(catalog, scores, demo):
    by_source = {}
    for name, path in [("library", scores), ("demo", demo)]:
        rows = read_tracks(path, allow_demo=name == "demo")
        by_source[name] = {row["sha256"]: row for row in rows}
        if len(rows) != len(by_source[name]):
            raise ValueError("Repeated audio SHA-256 in score file")
    tracks = []
    seen = set()
    for track in catalog["tracks"]:
        digest, source = track["sha256"], track["source"]
        if not re.fullmatch("[0-9a-f]{64}", digest) or digest in seen:
            raise ValueError("Invalid or repeated catalog SHA-256")
        seen.add(digest)
        score = by_source[source][digest]
        if not all(isinstance(track[k], str) and track[k].strip() for k in ("artist", "title")):
            raise ValueError("Missing local artist or title")
        duration = track["duration"]
        if not math.isfinite(duration) or duration <= 0:
            raise ValueError("Invalid local duration")
        if source == "library" and abs(score["duration"] - duration) > DURATION_TOLERANCE:
            raise ValueError("Audio duration disagrees with the local score file")
        tracks.append(dict(track, scores=score))
    return tracks


def match(tracks, songs):
    by_id = {s["spotifyId"]: s for s in songs}
    title_index = defaultdict(list)
    for song in songs:
        title_index[title_stem(song["title"])].append(song)
    statuses = Counter()
    pending = defaultdict(list)
    for track in tracks:
        candidates = title_index[title_stem(track["title"])]
        key = track.get("spotifyId")
        if not key:
            statuses["titleOnly" if candidates else "noCandidate"] += 1
            continue
        song = by_id.get(key)
        if song is None:
            statuses["unknownId"] += 1
        elif (any(normalized(track[k]) != normalized(song[k]) for k in ("artist", "title")) or
              abs(track["duration"] - song["duration"]) > DURATION_TOLERANCE):
            statuses["metadataConflict"] += 1
        elif song["listeners"] < MIN_LISTENERS:
            statuses["underMinimum"] += 1
        else:
            pending[key].append((track, song))

    pairs = []
    for group in pending.values():
        if len(group) != 1:
            statuses["ambiguousRecording"] += len(group)
        else:
            pairs.extend(group)
    statuses["proxy"] = len(pairs)
    return dict(statuses), pairs


def evaluate_local(tracks, songs):
    statuses, pairs = match(tracks, songs)
    # No published clip offset. Full-track comparisons are always labeled as proxies.
    metrics = {}
    for dimension, metric in (("drive", "drivingScore"), ("move", "grooveScore")):
        truth = [s[dimension] for _, s in pairs]
        metrics[dimension] = {
            version: rho([metric_score(t["scores"], version, metric) for t, _ in pairs], truth)
            for version in ("v18", "v19")
        }
    return dict(sources=dict(Counter(t["source"] for t in tracks)),
                withSpotifyId=sum(bool(t.get("spotifyId")) for t in tracks),
                counts=statuses, excerptMatches=0, proxyCorrelations=metrics,
                proxyPairs=[dict(sha256=t["sha256"], songId=s["songId"]) for t, s in pairs])


def evaluate(rows, tracks):
    songs, votes, counts = aggregate(rows)
    included = [s for s in songs if s["listeners"] >= MIN_LISTENERS]
    sensitivity = {}
    for n in (2, 3, 4, 5):
        subset = [s for s in songs if s["listeners"] >= n]
        sensitivity[str(n)] = dict(songs=len(subset),
                                   driveVsMove=rho([s["drive"] for s in subset],
                                                   [s["move"] for s in subset]))
    result = dict(source=SOURCE, counts=counts, minimumListeners=MIN_LISTENERS,
                  sensitivity=sensitivity, panelResampling=panel_resampling(included, votes),
                  all=public_summary(included),
                  electronic=public_summary([s for s in included if s["genre"] == "Electronic"]),
                  agreement=listener_agreement(included, votes), local=evaluate_local(tracks, songs))
    return result, included


def number(value):
    return "—" if value is None else f"{value:.3f}"


def report_md(result):
    c, local = result["counts"], result["local"]
    whole, electronic = result["all"], result["electronic"]
    status = local["counts"]
    lines = [
        "# PGGT 真人听感与 FRKB 本地覆盖报告", "",
        "## 本地匹配", "",
        f"已核对 {local['sources'].get('library', 0)} 首曲库音频和 "
        f"{local['sources'].get('demo', 0)} 首示例曲。"
        f"其中 {local['withSpotifyId']} 首有 Spotify 曲目标识。", "",
        f"**可确认原始 30 秒片段的有 0 首，符合整曲代理对照条件的有 {status['proxy']} 首。**", "",
        "研究只说明听众听了 30 秒片段，未提供每首对应的起点。整曲对照只衡量同一录音的整曲分数与片段评价的关系。"
        "忽略括号和混音后缀仅用于寻找候选。自动配对还要求 Spotify 标识、艺人、完整标题一致，"
        f"时长差不超过 {DURATION_TOLERANCE:g} 秒，且本地录音唯一。", "",
        "| 匹配情况 | 本地文件数 |", "| --- | ---: |",
    ]
    for key, label in [
        ("noCandidate", "没有标识且未发现同名候选"), ("titleOnly", "同名候选缺少标识"),
        ("unknownId", "标识在可用数据中不存在"), ("metadataConflict", "版本信息或时长冲突"),
        ("underMinimum", "有效听众不足"), ("ambiguousRecording", "同一标识对应多份本地文件"),
        ("proxy", "可做整曲代理对照"),
    ]:
        lines.append(f"| {label} | {status.get(key, 0)} |")
    if status["proxy"] < 3:
        lines.extend(["", "配对不足 3 首，**未计算 FRKB v18 或 v19 的听感相关性**。"])
    else:
        lines.extend(["", "| 整曲代理对照 | v18 ρ | v19 ρ |", "| --- | ---: | ---: |"])
        for target, label in (("drive", "推动感与 DGA Drive"), ("move", "律动与 EGQ 起舞欲")):
            pair = local["proxyCorrelations"][target]
            lines.append(f"| {label} | {number(pair['v18'])} | {number(pair['v19'])} |")

    lines.extend([
        "", "## 公开评分数据", "",
        f"原表共 {c['rows']} 行。保留两个目标均有分数的 {c['validRatings']} 条评价，"
        f"来自 {c['listeners']} 人，覆盖 {c['stimuli']} 个片段。"
        f"剔除 {len(c['invalidMetadata'])} 个元数据异常片段后有 {c['validMetadata']} 个可供匹配。"
        f"再剔除听众不足 {MIN_LISTENERS} 人的 {c['underMinimum']} 个，"
        f"共纳入 {c['included']} 个片段的 {c['includedRatings']} 条评价。", "",
        "每位听众每个片段只计一次，先按片段取平均，再给每个片段相同权重。"
        "DGA Drive 表示感到节奏强劲、急促的程度，EGQ Urge to Move 表示想跟着动的程度。"
        "两项都是问卷因子分，无整体 DJ 能量真值。", "",
        f"两项听感的 Spearman 排名相关系数在全部片段为 **{number(whole['driveVsMove'])}**，"
        f"电子类 {electronic['songs']} 个片段为 **{number(electronic['driveVsMove'])}**。"
        "接近 0 表示没有明显的单调排序关系，不能据此推断两者独立。"
    ])
    panels = result["panelResampling"]
    if panels:
        lo, hi = panels["middle95"]
        lines.extend(["", f"按共同听众分为 {panels['panels']} 个互不重叠的组，整组有放回重抽 "
                      f"{panels['draws']} 次，两项排名相关系数中间 95% 的范围为 "
                      f"{number(lo)} 至 {number(hi)}。此范围描述这批数据的抽样波动。"])
    lines.extend(["", "### 改变最低听众数", "", "| 最低人数 | 片段数 | 两项听感的 ρ |",
                  "| ---: | ---: | ---: |"])
    for n, group in result["sensitivity"].items():
        lines.append(f"| {n} | {group['songs']} | {number(group['driveVsMove'])} |")

    lines.extend(["", "### 听众之间的排序一致性", "",
                  "依次移除一名听众，将其个人排序与其余听众对相同片段的平均分排序比较，再对个人相关系数取平均。"
                  "不足三段或排序没有变化的听众不计。", "",
                  "| 维度 | 可比较听众数 | 平均 ρ |", "| --- | ---: | ---: |"])
    for key, label in (("drive", "推动感"), ("move", "起舞欲")):
        a = result["agreement"][key]
        lines.append(f"| {label} | {a['listeners']} | {number(a['meanRho'])} |")

    lines.extend(["", "### 数据集自带 Spotify 指标与真人评价的关系", "",
                  "下表仅使用公开数据中已有的整曲指标和片段评价。FRKB 未参与这些计算。"
                  "所有数值为 Spearman ρ，取值 −1 至 1，无法计算时标为横线。", "",
                  "| Spotify 指标 | 全部 · 推动感 | 全部 · 起舞欲 | 电子 · 推动感 | 电子 · 起舞欲 |",
                  "| --- | ---: | ---: | ---: | ---: |"])
    for key, label in (("energy", "能量"), ("danceability", "可舞性"),
                       ("tempo", "BPM"), ("loudness", "响度")):
        values = [number(group["spotify"][key][t]) for group in (whole, electronic) for t in TARGETS]
        lines.append("| " + " | ".join([label, *values]) + " |")
    lines.extend(["", "## 来源与使用范围", "",
                  f"[{SOURCE['credit']}]({SOURCE['doi']})，"
                  f"[CC BY-NC 4.0]({SOURCE['license']})。已筛选字段、排除异常记录并汇总评分。"
                  "[研究方法](https://doi.org/10.5964/jbdgm.217)。"
                  "本报告为非商业分析，最低人数、配对条件及统计方法由本项目选定。"
                  "结果文件保留汇总值，不含逐人评价或录音。", ""])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("rds", "catalog", "scores", "demo", "output"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    tracks = local_tracks(json.loads(args.catalog.read_text(encoding="utf8")), args.scores, args.demo)
    result, songs = evaluate(load_pggt(args.rds), tracks)
    # Create a new output folder. No overwrite of previous research, input files or scores.
    report = report_md(result)
    references = dict(source=SOURCE, minimumListeners=MIN_LISTENERS, songs=songs)
    files = {"report.md": report}
    for name, data in (("report.json", result), ("references.json", references)):
        files[name] = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    args.output.mkdir()
    for name, text in files.items():
        (args.output / name).write_text(text, encoding="utf8", newline="\n")
    print(args.output / "report.md")


if __name__ == "__main__":
    main()
