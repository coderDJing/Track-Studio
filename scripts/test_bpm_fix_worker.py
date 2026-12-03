"""Protocol/lifetime tests: python scripts/test_bpm_fix_worker.py."""
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from bpm_fix import argument_parser, emit, fix, serve


class WorkerTests(unittest.TestCase):
    def test_reuses_model_cache_and_continues_after_a_song_failure(self):
        args = ["--input", "source", "--output", "dest", "--ffmpeg", "ffmpeg",
                "--ffprobe", "ffprobe", "--rubberband", "managed"]
        requests = [json.dumps({"requestId": i, "args": args, "analysis": {"id": i}})
                    for i in range(1, 4)]
        caches = []
        def process_track(request, models):
            caches.append(models)
            models.setdefault("predictor", object())
            if request.analysis["id"] == 2:
                raise ValueError("bad song")
            emit({"type": "result", "result": {"ok": True}})
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            serve(requests, process_track=process_track)
        messages = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([m["requestId"] for m in messages], [1, 2, 3])
        self.assertEqual([m["type"] for m in messages], ["result", "error", "result"])
        self.assertTrue(all(cache is caches[0] for cache in caches))

    def test_refines_once_only_for_a_grid_rms_failure_and_publishes_verified_audio(self):
        import numpy as np

        accepted = {"passed": True, "reasons": [], "gridRmsMs": 13.5}
        drifting = {"passed": False, "reasons": ["grid_rms"], "gridRmsMs": 14.03}
        wrong_tempo = {"passed": False, "reasons": ["bpm_error", "grid_rms"], "gridRmsMs": 16}
        audio = np.zeros((10000, 2), dtype=np.float32)
        beats = np.arange(0.5, 9.6, 0.5)
        smoothed = beats.copy()
        smoothed[5] += 0.004

        cases = [
            ([accepted], smoothed), ([drifting, accepted], smoothed),
            ([drifting, drifting], smoothed), ([wrong_tempo], smoothed),
            ([drifting], beats)
        ]
        for verifications, beat_map in cases:
            with self.subTest(verifications=verifications), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                source, destination = root / "source.wav", root / "output.wav"
                source.write_bytes(b"original")
                args = argument_parser().parse_args([
                    "--input", str(source), "--output", str(destination), "--ffmpeg", "ffmpeg",
                    "--ffprobe", "ffprobe", "--rubberband", "managed", "--diagnostics"
                ])
                args.analysis = {
                    "beats": beats, "detected": np.ones(len(beats), dtype=bool),
                    "indices": np.arange(len(beats)), "smoothed": beat_map, "downbeats": beats,
                    "bpm": 120, "confidence": 0.9, "ignored": 0, "filled": 0
                }
                bridge = SimpleNamespace(_resolve_checkpoint_path=lambda: str(source))
                models = {(str(source), args.device): (None, None)}
                output = io.StringIO()
                candidates = []

                def encode(_pcm, _source, path, *_args):
                    data = f"candidate {len(candidates) + 1}".encode()
                    with path.open("xb") as file:
                        file.write(data)
                    candidates.append(data)

                with (
                    patch.dict(sys.modules, {"beat_this_bridge": bridge}),
                    patch("bpm_fix.decode_audio", return_value=(audio, 1000)),
                    patch("bpm_fix.encode_audio", side_effect=encode),
                    patch("bpm_fix_rubberband.render_r3", side_effect=lambda *a: audio.copy()) as render,
                    patch("bpm_fix_transients.transient_times", return_value=np.array([])),
                    patch("bpm_fix_detection.detect_verification_beats", return_value=(beats, len(beats))),
                    patch("bpm_fix_verification.audio_features", return_value=None),
                    patch("bpm_fix_verification.verify_audio", side_effect=verifications),
                    contextlib.redirect_stdout(output)
                ):
                    if verifications[-1]["passed"]:
                        fix(args, models)
                        self.assertEqual(destination.read_bytes(), candidates[-1])
                    else:
                        with self.assertRaisesRegex(ValueError, "BPM_FIX_VERIFICATION_FAILED"):
                            fix(args, models)
                        self.assertFalse(destination.exists())
                self.assertEqual(source.read_bytes(), b"original")
                self.assertEqual(render.call_count, len(verifications))
                messages = [json.loads(line) for line in output.getvalue().splitlines()]
                progress = [item for item in messages if item["type"] == "progress"]
                percentages = [item["percent"] for item in progress]
                self.assertEqual(percentages, sorted(percentages))
                diagnostics = [item["details"] for item in messages if item["type"] == "diagnostic"]
                self.assertEqual(len(diagnostics), 1)
                self.assertEqual(diagnostics[0]["passed"], verifications[-1]["passed"])
                self.assertEqual(any(item["stage"] == "refining" for item in progress), len(verifications) == 2)
                if len(verifications) == 2:
                    first_plan, second_plan = [call.args[2] for call in render.call_args_list]
                    self.assertGreater(len(second_plan["from"]), len(first_plan["from"]))
                    self.assertLessEqual(second_plan["timeMapDeviationMs"], 2)
                    self.assertEqual(diagnostics[0]["initialGridRmsMs"], drifting["gridRmsMs"])

    @unittest.skipUnless(os.environ.get("FRKB_BPM_FIX_TEST_E2E"), "Managed end-to-end test not selected")
    def test_real_worker_analyzes_then_repairs_generated_audio(self):
        import numpy as np
        from bpm_fix_media import run_media
        ffmpeg, ffprobe = (os.environ["FRKB_BPM_FIX_TEST_" + name] for name in ("FFMPEG", "FFPROBE"))
        with tempfile.TemporaryDirectory(prefix="bpm-fix-worker-test-") as directory:
            folder = Path(directory)
            sr = 44100
            audio = np.zeros((sr * 32, 2), dtype="<f4")
            rng = np.random.default_rng(42)
            t = np.arange(round(sr * .08)) / sr
            for i, beat in enumerate(np.arange(.4, 31.5, .5)):
                pulse = (np.sin(2 * np.pi * (80 * t - 150 * t * t)) +
                         rng.normal(0, .25, len(t))) * np.exp(-t * 70) * .4
                at = round(beat * sr)
                audio[at:at + len(t)] = pulse[:, None]
            pcm, source, output = folder / "input.f32", folder / "input.wav", folder / "fixed.wav"
            audio.tofile(pcm)
            run_media([ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "2",
                       "-i", str(pcm), "-c:a", "pcm_s24le", str(source)])
            base = ["--input", str(source), "--output", str(output), "--ffmpeg", ffmpeg,
                    "--ffprobe", ffprobe, "--rubberband", os.environ["FRKB_BPM_FIX_TEST_LIBRARY"],
                    "--device", "cpu"]
            with (folder / "worker.stderr").open("w+") as errors:
                worker = subprocess.Popen([sys.executable, str(Path(__file__).with_name("bpm_fix.py")), "--worker"],
                                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
                                          text=True, encoding="utf-8")
                def request(request_id, args, analysis=None):
                    worker.stdin.write(json.dumps({"requestId": request_id, "args": args, "analysis": analysis}) + "\n")
                    worker.stdin.flush()
                    for line in worker.stdout:
                        message = json.loads(line)
                        self.assertEqual(message["requestId"], request_id)
                        if message["type"] == "error":
                            self.fail(message["error"])
                        if message["type"] == "result":
                            return message["result"]
                    errors.seek(0)
                    self.fail(errors.read())
                try:
                    analyzed = request(1, base + ["--mode", "analyze"])
                    result = request(2, base + ["--mode", "repair", "--target-bpm", "120", "--allow-low-confidence"], analyzed["analysis"])
                    self.assertTrue(result["verification"]["passed"])
                    self.assertTrue(output.is_file())
                    self.assertIsNone(worker.poll())
                    worker.stdin.close()
                    self.assertEqual(worker.wait(timeout=20), 0)
                finally:
                    if worker.poll() is None:
                        worker.kill()
                        worker.wait(timeout=20)
                    worker.stdout.close()
                    if not worker.stdin.closed:
                        worker.stdin.close()


if __name__ == "__main__":
    unittest.main()
