"""Split the 35–150 Hz stem power for each kick slot into three time windows.

Inputs are mono, 16 kHz float32 little-endian PCM, on the same grid and at the
same gain as the existing factorial labels. D is the drum-emphasized render,
B the bass-emphasized render. Supply the individual sources in each render.
For tail-overlap training, also supply the two original (unedited) sources.
"""

import argparse
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt


SAMPLE_RATE = 16000
EDGES_MS = (-30, 0, 24, 65)


def source_windows(samples, times):
    meter = np.concatenate([
        butter(2, 35, fs=SAMPLE_RATE, btype="highpass", output="sos"),
        butter(2, 150, fs=SAMPLE_RATE, btype="lowpass", output="sos"),
    ])
    filtered = sosfilt(meter, samples)
    sums = np.r_[0, np.cumsum(filtered * filtered)]
    edges = np.rint((times[:, None] + np.asarray(EDGES_MS) / 1000) * SAMPLE_RATE).astype(int)
    edges = np.clip(edges, 0, len(samples))
    # Divide by the full slot-window length so the three contributions add to
    # the existing mean power, including at either end of the recording.
    return np.diff(sums[edges], axis=1) / np.maximum(1, edges[:, -1] - edges[:, 0])[:, None]


def prepare(labels, sources, output):
    with np.load(labels, allow_pickle=False) as reference:
        times = reference["time"]
        if times.ndim != 1 or not len(times) or not np.isfinite(times).all() or np.any(np.diff(times) <= 0):
            raise ValueError("Expected a finite, strictly increasing slot grid in seconds")
        result = dict(time=times, phaseEdgesMs=np.array(EDGES_MS))
        sample_count = None
        for name, field, path in sources:
            samples = np.fromfile(path, dtype="<f4")
            if not len(samples) or (sample_count is not None and len(samples) != sample_count):
                raise ValueError(f"Invalid stem length: {path}")
            sample_count = len(samples)
            power = source_windows(samples, times)
            expected = reference[field]
            if (expected.shape != times.shape or not np.isfinite(power).all()
                    or not np.allclose(power.sum(axis=1), expected, rtol=1e-5, atol=1e-10)):
                raise ValueError(f"{path} does not reproduce reference power {field}")
            result[name] = power
    with output.open("wb") as stream:
        np.savez_compressed(stream, **result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("labels", type=Path, help="Factorial labels.npz containing the slot grid and source powers")
    parser.add_argument("output", type=Path, help="Output <phase directory>/<audio SHA-256>/phase.npz")
    for arg in ("drum-in-d", "drum-in-b", "bass-in-d", "bass-in-b"):
        parser.add_argument("--" + arg, type=Path, required=True)
    parser.add_argument("--original-drum", type=Path)
    parser.add_argument("--original-bass", type=Path)
    args = parser.parse_args()
    sources = [("dplus", "dD", args.drum_in_d), ("dminus", "dB", args.drum_in_b),
               ("bminus", "bD", args.bass_in_d), ("bplus", "bB", args.bass_in_b)]
    if bool(args.original_drum) != bool(args.original_bass):
        parser.error("--original-drum and --original-bass must be supplied together")
    if args.original_drum:
        sources.extend([("d0", "drum", args.original_drum), ("b0", "bass", args.original_bass)])
    prepare(args.labels, sources, args.output)
