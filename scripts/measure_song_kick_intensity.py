"""Detect kick times with ADTOF and measure the original mix at each hit with Essentia.

Offline analysis. Supply local ADTOF and Essentia.js paths. The reported
amplitudes include any bass or other instruments sounding at the kick time.
"""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np
import torch


RATE = 16000
MODEL_RATE = 44100


def pcm(command, data=None):
    raw = subprocess.run(command, input=data, stdout=subprocess.PIPE, check=True).stdout
    samples = np.frombuffer(raw, dtype="<f4")
    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError("Expected nonempty finite mono PCM")
    return samples


def frame_activations(samples, ffmpeg, processor, detector, device):
    from adtof_pytorch.post_processing import LABELS_5

    signal = pcm([ffmpeg, "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(RATE),
                  "-i", "pipe:0", "-ac", "1", "-ar", str(MODEL_RATE), "-f", "f32le", "-"],
                 samples.tobytes())
    hop = MODEL_RATE // 100
    frames = np.zeros(((len(signal) + hop - 1) // hop, len(LABELS_5)), dtype=np.float32)
    # Keep the recurrent model's context across block edges. Run the upstream
    # peak picker once on the joined activations to avoid duplicate edge hits.
    block = len(signal) if len(signal) <= 31 * MODEL_RATE else 20 * MODEL_RATE
    for start in range(0, len(signal), block):
        end = min(start + block, len(signal))
        left = max(0, start - 2 * MODEL_RATE)
        part = signal[left:min(end + 2 * MODEL_RATE, len(signal))]
        # Keep the CNN's time dimension valid on very short input. Only the
        # activation frames belonging to the original signal enter peak picking.
        if len(part) < MODEL_RATE:
            part = np.pad(part, (0, MODEL_RATE - len(part)))
        if processor.normalize:
            part = part / (np.max(np.abs(part)) + 1e-8)
        features = processor.apply_filterbank(processor.compute_stft(part)).T
        with torch.inference_mode():
            activations = detector(torch.from_numpy(features.copy())[None, :, :, None].to(device))
        cells = activations[0].cpu().numpy()
        first = start // hop
        last = min((end + hop - 1) // hop, len(cells) + left // hop)
        offset = (start - left) // hop
        frames[first:last] = cells[offset:offset + last - first]
    return frames


def detect_hits(samples, args, device):
    sys.path.insert(0, str(args.adtof / "src"))
    if args.adtof_deps:
        sys.path.append(str(args.adtof_deps))
    from adtof_pytorch.audio import create_adtof_processor
    from adtof_pytorch.model import create_frame_rnn_model
    from adtof_pytorch.post_processing import LABELS_5, PeakPicker

    weights = args.adtof / "src/adtof_pytorch/data/adtof_frame_rnn_pytorch_weights.pth"
    processor = create_adtof_processor()
    detector = create_frame_rnn_model(processor.get_n_bins())
    state = torch.load(weights, map_location="cpu", weights_only=True)
    detector.load_state_dict(state.get("model_weights", state))
    detector.to(device).eval()
    frames = frame_activations(samples, args.ffmpeg, processor, detector, device)
    notes, = PeakPicker(fps=100).pick(frames[None, :, :])
    times = np.asarray(notes[35], dtype=float)
    times = times[times < len(samples) / RATE]
    activation = frames[np.rint(times * 100).astype(int), list(LABELS_5).index(35)]
    return times, activation, hashlib.sha256(weights.read_bytes()).hexdigest()


def measure(args):
    torch.set_num_threads(3)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    samples = pcm([args.ffmpeg, "-v", "error", "-i", args.audio, "-ac", "1",
                   "-ar", str(RATE), "-f", "f32le", "-"])
    times, activation, weights_hash = detect_hits(samples, args, device)
    hits = []
    if len(times):
        with tempfile.TemporaryDirectory() as tmp:
            temp = Path(tmp)
            samples.tofile(temp / "mixture.f32")
            (temp / "times.json").write_text(json.dumps(times.tolist()), encoding="utf-8")
            subprocess.run([args.node, Path(__file__).with_name("measure_song_beat_loudness.mjs"),
                            args.essentia, temp / "mixture.f32", temp / "times.json",
                            temp / "levels.json"], check=True)
            levels = json.loads((temp / "levels.json").read_text(encoding="utf-8"))["amplitudes"]
        for time, probability, (full, low) in zip(times, activation, levels, strict=True):
            hits.append(dict(timeSeconds=float(time), activation=float(probability),
                             mixtureAmplitude=full, lowMixtureAmplitude=low))
    return dict(sampleRate=RATE, lowBandHz=[20, 150], normalization="mixture RMS",
                detectionSource="mixture", amplitudeSource="mixture",
                adtofWeightsSha256=weights_hash, hits=hits)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ffmpeg", type=Path, required=True)
    parser.add_argument("--adtof", type=Path, required=True, help="Local ADTOF-pytorch checkout")
    parser.add_argument("--adtof-deps", type=Path, help="Additional Python package directory for ADTOF")
    parser.add_argument("--essentia", type=Path, required=True, help="Local essentia.js directory")
    parser.add_argument("--node", default="node")
    args = parser.parse_args()
    result = measure(args)
    args.output.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
