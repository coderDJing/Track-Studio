"""Prepare aligned remix pairs for benchmark_song_energy_remixes.ts.

Input is 16 kHz mono f32le, named <source SHA>-drums.pcm and <source SHA>-bass.pcm.
Each <source SHA>.json must identify the recording and list non-overlapping
comparison windows in pairs, with start and end in seconds.
"""
import argparse
import hashlib
import json
import math
import re
import subprocess
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt

RATE = 16000
VARIANTS = ("drums", "bass")
HIGH = butter(4, 500, fs=RATE, btype="highpass", output="sos")
LOW = np.vstack([butter(2, 35, fs=RATE, btype="highpass", output="sos"),
                 butter(2, 150, fs=RATE, btype="lowpass", output="sos")])


def measure_lufs(ffmpeg, samples):
    filters = "ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-"
    result = subprocess.run(
        [ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1",
         "-i", "pipe:0", "-af", filters, "-f", "null", "-"],
        input=samples.tobytes(), stdout=subprocess.PIPE, check=True)
    values = re.findall(rb"lavfi\.r128\.I=([-\d.]+)", result.stdout)
    if not values or float(values[-1]) <= -70:
        raise ValueError("No measurable integrated loudness")
    return float(values[-1])


def match_loudness(samples, initial, target, mode, ffmpeg):
    if mode == "raw":
        return samples, 0.0
    if mode == "gain":
        db = target - initial
        for _ in range(5):
            adjusted = (samples * 10 ** (db / 20)).astype("<f4")
            residual = target - measure_lufs(ffmpeg, adjusted)
            if abs(residual) <= 0.006:
                return adjusted, db
            db += residual
        raise ValueError(f"Could not match {target:.3f} LUFS using global gain")
    if abs(initial - target) <= 0.003:
        return samples, 0.0
    # Adjust the signal above 500 Hz to keep the kick meter independent of the loudness match.
    band = sosfiltfilt(HIGH, samples)
    db, loudness = 0.0, initial
    slope = 0.6
    best_samples, best_db, best_error = samples, db, abs(initial - target)
    for _ in range(12):
        next_db = db + (target - loudness) / slope
        if abs(next_db) >= 8:
            break
        adjusted = (samples + math.expm1(next_db * math.log(10) / 20) * band).astype("<f4")
        measured = measure_lufs(ffmpeg, adjusted)
        error = abs(measured - target)
        if error < best_error:
            best_samples, best_db, best_error = adjusted, next_db, error
        if best_error <= 0.003:
            break
        slope = np.clip((measured - loudness) / (next_db - db), 0.15, 1.3)
        db, loudness = next_db, measured
    if best_error > 0.01:
        raise ValueError(f"Could not match {target:.3f} LUFS within 0.01 LU")
    return best_samples, best_db


def prepare(track, args):
    key = track["sha256"]
    if not re.fullmatch("[0-9a-f]{64}", key):
        raise ValueError("Invalid source SHA-256")
    spec = json.loads((args.input / f"{key}.json").read_text(encoding="utf-8"))
    if spec["sha256"] != key or not spec["pairs"]:
        raise ValueError(f"Missing comparison windows for {key}")
    paths = [args.input / f"{key}-{v}.pcm" for v in VARIANTS]
    if any(path.stat().st_size % 4 for path in paths):
        raise ValueError(f"Truncated f32le sample for {key}")
    original = [np.fromfile(path, dtype="<f4") for path in paths]
    if original[0].size <= RATE or original[0].shape != original[1].shape:
        raise ValueError(f"Invalid PCM lengths for {key}")
    if not all(np.isfinite(x).all() for x in original):
        raise ValueError(f"Non-finite sample in {key}")
    before = [measure_lufs(args.ffmpeg, x) for x in original]
    target = sum(before) / 2 if args.mode == "dual" else min(before)
    adjusted = [match_loudness(x, level, target, args.mode, args.ffmpeg)
                for x, level in zip(original, before)]
    gain = 1.0
    if args.mode == "dual":
        gain = min(1.0, 0.98 / max(np.abs(y).max() for y, _ in adjusted))
    samples = [(y * gain).astype("<f4") for y, _ in adjusted]
    after = [measure_lufs(args.ffmpeg, x) for x in samples]
    if args.mode != "raw" and abs(after[0] - after[1]) > 0.01:
        raise ValueError(f"Final loudness mismatch for {key}: {after}")
    power = [sosfilt(LOW, x) ** 2 for x in samples]
    gaps = []
    previous = 0
    for pair in spec["pairs"]:
        start, end = (round(pair[k] * RATE) for k in ("start", "end"))
        if not previous <= start < end <= len(samples[0]):
            raise ValueError(f"Invalid window in {key}: {start}..{end}")
        previous = end
        gap = 10 * math.log10(power[0][start:end].sum() / power[1][start:end].sum())
        if not math.isfinite(gap) or (args.mode == "dual" and abs(gap) > 0.02):
            raise ValueError(f"Low-band power mismatch at {start / RATE}s in {key}: {gap}")
        gaps.append(gap)
    row = dict(sha256=key, label=track["label"], mode=args.mode, originalLufs=before,
               matchedLufs=after, adjustmentDb=[db for _, db in adjusted], sharedGain=float(gain),
               lowDifferencesDb=gaps, pcmSha256={})
    for v, x in zip(VARIANTS, samples):
        x.tofile(args.output / f"{key}-{v}.pcm")
        row["pcmSha256"][v] = hashlib.sha256(x).hexdigest()
    (args.output / f"{key}.json").write_text(json.dumps(row) + "\n", encoding="utf-8")
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roster", type=Path)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--mode", choices=("dual", "gain", "raw"), default="dual")
    args = parser.parse_args()
    if args.output.resolve() == args.input.resolve():
        parser.error("Output must be separate from the input fixture directory")
    tracks = json.loads(args.roster.read_text(encoding="utf-8"))
    if not tracks or len({t["sha256"] for t in tracks}) != len(tracks):
        parser.error("Expected a nonempty roster of distinct recordings")
    args.output.mkdir(parents=True, exist_ok=True)
    rows = [prepare(track, args) for track in tracks]
    (args.output / "measured.json").write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
