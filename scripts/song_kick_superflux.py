"""Beat-aligned onset-strength comparison using librosa's SuperFlux example.

Both columns use the same Mel spectrum, lag and beat grid. The second column
adds the three-band frequency maximum filter. Inputs are 16 kHz mono PCM.
Reference: https://librosa.org/doc/0.11.0/auto_examples/plot_superflux.html
"""

import argparse
import json
from pathlib import Path

import librosa
import numpy as np


def kick_flux_peaks(samples, slots):
    rate, hop, size = 16000, 80, 1024
    slots = np.asarray(slots, dtype=float)
    if (samples.ndim != 1 or len(samples) == 0 or not np.isfinite(samples).all()
            or slots.ndim != 1 or not np.isfinite(slots).all() or np.any(np.diff(slots) <= 0)):
        raise ValueError("Expected finite mono audio and increasing slot times in seconds")
    # Adapt the documented Mel example to the bandwidth available at 16 kHz.
    spectrum = librosa.feature.melspectrogram(
        y=samples, sr=rate, hop_length=hop, n_fft=size, n_mels=96, fmin=27.5, fmax=rate / 2
    )
    decibels = librosa.power_to_db(spectrum, ref=np.max)
    # Sample every 5 ms within the acoustic scorer's 48 ms search radius.
    # Centered STFT timestamps already refer to the frame center.
    centers = np.rint(slots * rate / hop).astype(int)
    frames = centers[:, None] + np.arange(-9, 10)
    valid = (frames >= 0) & (frames < spectrum.shape[1])
    frames = frames.clip(0, spectrum.shape[1] - 1)
    columns = []
    for width in (1, 3):
        envelope = librosa.onset.onset_strength(
            S=decibels, sr=rate, hop_length=hop, n_fft=size, lag=2, max_size=width, center=False
        )
        columns.append(np.where(valid, envelope[frames], 0).max(axis=1))
    return np.column_stack(columns)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pcm", type=Path, help="16 kHz mono float32 little-endian PCM")
    parser.add_argument("times", type=Path, help="JSON array of slot times in seconds")
    parser.add_argument("output", type=Path, help="Output NPZ with times, flux and superflux")
    args = parser.parse_args()
    times = np.asarray(json.loads(args.times.read_text(encoding="utf-8-sig")), dtype=float)
    peaks = kick_flux_peaks(np.fromfile(args.pcm, dtype="<f4"), times)
    with args.output.open("wb") as stream:
        np.savez_compressed(stream, times=times, flux=peaks[:, 0], superflux=peaks[:, 1])
