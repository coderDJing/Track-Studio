"""Run with python scripts/test_evaluate_song_energy_perception.py."""
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

from evaluate_song_energy_perception import (
    compare, evaluate_listening, evaluate_pairs, main, read_csv, read_tracks, write_template,
)


class EnergyComparisonTest(unittest.TestCase):
    def test_sparse_pairs_only_score_the_selected_tracks_and_dimensions(self):
        tracks = [
            dict(label="A", sha256="a" * 64, v18=dict(version=18, energy=60, drivingScore=70),
                 v19=dict(version=19, energy=80, drivingScore=60)),
            dict(label="B", sha256="b" * 64, v18=dict(version=18, energy=70, drivingScore=70),
                 v19=dict(version=19, energy=75, drivingScore=75)),
            dict(label="C", sha256="c" * 64, v18=dict(version=18, energy=20),
                 v19=dict(version=19, energy=20)),
        ]
        with TemporaryDirectory() as folder:
            scores, csv, report = [Path(folder) / name for name in ("scores", "pairs", "report")]
            scores.write_text(json.dumps(dict(sampleRate=32000, gainDb=0, tracks=tracks)))
            csv.write_text("stronger_sha256,weaker_sha256,metric\n"
                           f"{'A' * 10},{'b' * 10},energy\n{'b' * 64},{'a' * 64},drive\n",
                           encoding="utf-8-sig")
            with patch("sys.argv", ["evaluate", "--pairs", str(scores), str(csv), str(report)]):
                main()
            result = json.loads(report.read_text())
        self.assertIn("counterexamples", result["scope"])
        self.assertEqual(result["cases"][0]["stronger_sha256"], "a" * 64)
        self.assertEqual((result["tracks"], result["comparisons"]), (2, 2))
        self.assertEqual(set(result["metrics"]), {"energy", "drive"})
        self.assertEqual(result["metrics"]["energy"]["v18"], dict(wins=0, ties=0, losses=1))
        self.assertEqual(result["metrics"]["energy"]["v19"], dict(wins=1, ties=0, losses=0))
        self.assertEqual(result["metrics"]["drive"]["v18"], dict(wins=0, ties=1, losses=0))
        self.assertEqual(result["cases"][1]["strongerMinusWeaker"], {"v18": 0, "v19": 15})

    def test_pairs_reject_invalid_or_repeated_comparisons(self):
        a, b = "a" * 64, "b" * 64
        rows = [dict(label=h, sha256=h, v18=dict(energy=50), v19=dict(energy=70)) for h in (a, b)]
        pair = dict(stronger_sha256=a, weaker_sha256=b, metric="energy")
        reverse = dict(stronger_sha256=b, weaker_sha256=a, metric="energy")
        collision = dict(rows[0], sha256=a[:10] + "c" * 54)
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            evaluate_pairs(rows + [collision], [dict(pair, stronger_sha256=a[:10])])
        for invalid in (
            [], [{}], [pair, pair], [pair, reverse], [dict(pair, weaker_sha256=a)],
            [pair, dict(reverse, stronger_sha256=b[:10])],
            [dict(pair, stronger_sha256="f" * 64)], [dict(pair, weaker_sha256=None)],
            [dict(pair, metric="unknown")], [dict(pair, metric="groove")],
        ):
            with self.subTest(comparisons=invalid), self.assertRaises(ValueError):
                evaluate_pairs(rows, invalid)
        for invalid in (True, float("nan"), 101):
            rows[0]["v19"]["energy"] = invalid
            with self.subTest(score=invalid), self.assertRaises(ValueError):
                evaluate_pairs(rows, [pair])

    def test_demo_report_uses_original_recordings_only(self):
        tracks = []
        for name, value in (("a", 10), ("b", 80)):
            tracks.append(dict(
                fileName=name,
                sha256=name * 64,
                original={"v18": dict(version=18, energy=100 - value),
                          "v19": dict(version=19, energy=value)},
                halfTempo={"v18": dict(version=18, energy=value),
                           "v19": dict(version=19, energy=100 - value)},
            ))
        with TemporaryDirectory() as folder:
            scores, ratings, report = [Path(folder) / name for name in ("scores", "ratings", "report")]
            scores.write_text(json.dumps(dict(sampleRate=32000, tracks=tracks)))
            ratings.write_text(f"sha256,label,energy\n{'b' * 64},b,90\n{'a' * 64},a,20\n")
            with patch("sys.argv", ["evaluate", "--listening", str(scores), str(ratings), str(report)]):
                main()
            result = json.loads(report.read_text())
            self.assertEqual(result["metrics"]["energy"]["accuracy"], {"v18": 0, "v19": 1})

    def test_paired_rankings_share_the_same_pairs_and_credit_ties(self):
        rows = [
            {"duration": 10, "v18": {"energy": 50}, "v19": {"energy": 10}},
            {"duration": 10, "v18": {"energy": 50}, "v19": {"energy": 50}},
            {"duration": 30, "v18": {"energy": 10}, "v19": {"energy": 90}},
        ]
        order = np.array([1, 2, 3])
        all_pairs = compare(rows, order, .5, None, False)
        self.assertEqual(all_pairs["pairs"], 3)
        self.assertEqual(all_pairs["accuracy"], {"v18": 1 / 6, "v19": 1})
        self.assertEqual(all_pairs["ties"], {"v18": 1, "v19": 0})
        self.assertGreater(all_pairs["deltaVsV18_95"]["v19"][0], 0)
        matched = compare(rows, order, .5, None, True)
        self.assertEqual(matched["pairs"], 1)
        self.assertEqual(matched["accuracy"], {"v18": .5, "v19": 1})

    def test_rejects_wrong_sample_rate_gain_or_version(self):
        rows = [{"v18": {"version": 18, "energy": 40}, "v19": {"version": 19, "energy": 44}}]
        with TemporaryDirectory() as folder:
            path = Path(folder) / "scores.json"
            for rate, gain in [(16000, -12), (32000, 0)]:
                path.write_text(json.dumps(dict(tracks=rows, sampleRate=rate, gainDb=gain)))
                with self.assertRaises(ValueError):
                    read_tracks(path, -12)
            rows[0]["v19"]["version"] = 18
            path.write_text(json.dumps(dict(tracks=rows, sampleRate=32000, gainDb=-12)))
            with self.assertRaises(ValueError):
                read_tracks(path, -12)

    def test_legacy_candidates_retain_v14_baseline(self):
        rows = [dict(energy=s, shortClipScore=s, onsetRate=2, brightness=.5) for s in (40, 50)]
        params = {"center": [0, 0, 0], "scale": [1, 1, 1], "models": {}}
        result = compare(rows, np.array([1, 2]), .5, params, False)
        self.assertEqual(result["deltaVsV14_95"], {"shortClip": [0, 0]})

    def test_independent_csv_hides_scores_and_matches_reordered_rows_by_hash(self):
        rows = [
            dict(label="A, 1", sha256="a" * 64, v18=dict(drivingScore=90, grooveScore=10),
                 v19=dict(drivingScore=10, grooveScore=90)),
            dict(label="B", sha256="b" * 64, v18=dict(drivingScore=10, grooveScore=90),
                 v19=dict(drivingScore=90, grooveScore=10)),
        ]
        with TemporaryDirectory() as folder:
            path = Path(folder) / "ratings.csv"
            write_template(rows, path)
            ratings = read_csv(path)
            self.assertEqual(ratings[0], dict(label="A, 1", sha256="a" * 64, energy="", drive="", groove=""))
            with self.assertRaises(FileExistsError):
                write_template(rows, path)
        ratings[0].update(drive="20", groove="40")
        ratings[1].update(drive="80", groove="60")
        metrics = evaluate_listening(rows, ratings[::-1], 5)["metrics"]
        self.assertNotIn("energy", metrics)
        self.assertEqual(metrics["drive"]["accuracy"], {"v18": 0, "v19": 1})
        self.assertEqual(metrics["groove"]["accuracy"], {"v18": 1, "v19": 0})
        self.assertEqual(evaluate_listening(rows, ratings, 25)["metrics"]["groove"]["pairs"], 0)

        for field, value in (("drive", ""), ("groove", "101"), ("energy", "nan"),
                             ("label", "B"), ("sha256", "b" * 64), ("sha256", "f" * 64)):
            with self.subTest(field=field), self.assertRaises(ValueError):
                evaluate_listening(rows, [{**ratings[0], field: value}, ratings[1]], 5)


if __name__ == "__main__":
    unittest.main()
