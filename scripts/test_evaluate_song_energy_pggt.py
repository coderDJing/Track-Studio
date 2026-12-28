"""Run python scripts/test_evaluate_song_energy_pggt.py. No private files or R reader required."""
import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from evaluate_song_energy_pggt import (
    aggregate, evaluate, evaluate_local, listener_agreement, load_pggt, local_tracks, match,
    panel_resampling, ranks, report_md, rho,
)


def observation(song, listener, **changes):
    key = f"{song:022d}"
    row = dict(user_id=f"participant-{listener}", song_id=str(song), spotify_id=key,
               spotify_uri="spotify:track:" + key, spotify_songname=f"Example {song}",
               spotify_artist="Artist", spotify_duration_ms="195000", song_genre="Electronic",
               spotify_energy=.45, spotify_tempo=124, spotify_loudness=-4,
               spotify_danceability="0.54", DGA_Drive=song, EGQ_UrgeToMove=-song)
    row.update(changes)
    return row


def source_rows():
    return [observation(s, u) for s in range(3) for u in range(3)]


def local(song, **changes):
    track = dict(sha256=f"{song:064d}", artist="Artist", title=f"Example {song}",
                 duration=195, spotifyId=f"{song:022d}", source="library",
                 scores=dict(v18=dict(drivingScore=50, grooveScore=song),
                             v19=dict(drivingScore=song, grooveScore=10-song)))
    track.update(changes)
    return track


class PggtTest(unittest.TestCase):
    def test_unknown_rds_rejected_before_loading(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "other.rds"
            path.write_bytes(b"wrong release")
            with self.assertRaisesRegex(ValueError, "digest"):
                load_pggt(path)

    def test_midrank_spearman_and_undefined_results(self):
        self.assertEqual(ranks([0, 2, 2, 4]).tolist(), [1, 2.5, 2.5, 4])
        self.assertAlmostEqual(rho([1, 1, 8], [7, 6, 0]), -.86602540378)
        self.assertIsNone(rho([1, 2], [2, 1]))
        self.assertIsNone(rho([1, 1, 1], [1, 2, 3]))
        with self.assertRaises(ValueError):
            rho([1, 2], [1])

    def test_counts_after_exclusions_and_no_listener_data_in_outputs(self):
        rows = source_rows() + [
            observation(3, 3, DGA_Drive=float("nan")),
            observation(4, 3, spotify_id="audio_features", spotify_duration_ms="http://example.org"),
            observation(5, 1), observation(5, 2),
        ]
        result, references = evaluate(rows, [local(6, spotifyId=None)])
        self.assertEqual(result["counts"], dict(
            rows=13, validRatings=12, listeners=4, stimuli=5, invalidMetadata=["4"],
            validMetadata=4, underMinimum=1, included=3, includedRatings=9))
        self.assertEqual(len(references), 3)
        self.assertEqual(result["sensitivity"]["2"]["songs"], 4)
        self.assertEqual(result["all"]["driveVsMove"], -1)
        self.assertEqual(result["local"]["counts"], {"noCandidate": 1, "proxy": 0})
        self.assertIsNone(result["local"]["proxyCorrelations"]["drive"]["v19"])
        self.assertIn("未计算 FRKB", report_md(result))
        self.assertNotIn("participant-", json.dumps([references, result], allow_nan=False))

    def test_repeated_votes_and_ambiguous_stimuli_fail(self):
        with self.assertRaisesRegex(ValueError, "Duplicate listener"):
            aggregate([observation(0, 0), observation(0, 0)])
        with self.assertRaisesRegex(ValueError, "Conflicting metadata"):
            aggregate([observation(0, 0), observation(0, 1, spotify_songname="Other")])
        with self.assertRaisesRegex(ValueError, "Duplicate recording"):
            aggregate([observation(0, 0), observation(0, 1, song_id="9")])

    def test_excludes_self_and_keeps_listener_panels_together(self):
        rows = [observation(s, u, DGA_Drive=s if u else -9*s) for s in range(3) for u in range(3)]
        songs, votes, _ = aggregate(rows)
        self.assertEqual(listener_agreement(songs, votes)["drive"]["meanRho"], -1)
        self.assertIsNone(panel_resampling(songs, votes))
        more = [observation(s, u) for s in range(3, 6) for u in range(3, 6)]
        songs, votes, _ = aggregate(source_rows() + more)
        self.assertEqual(panel_resampling(songs, votes),
                         dict(panels=2, draws=1000, middle95=[-1, -1]))
        votes["4"]["participant-0"] = votes["4"].pop("participant-3")
        self.assertIsNone(panel_resampling(songs, votes))

    def test_rejects_edits_missing_ids_mismatched_durations_and_duplicates(self):
        songs, _, _ = aggregate(source_rows())
        tracks = [
            local(0, spotifyId=None, title="Example 0 (Extended Mix)"),
            local(0, artist="Cover artist"), local(0, title="Example 0 (Live)"),
            local(1, duration=198), local(3), local(2), local(2, sha256="a"*64),
        ]
        counts, matches = match(tracks, songs)
        self.assertEqual(matches, [])
        self.assertEqual(counts, dict(titleOnly=1, metadataConflict=3, unknownId=1,
                                      ambiguousRecording=2, proxy=0))

    def test_recording_matches_only_support_proxies_and_keep_targets_separate(self):
        songs, _, _ = aggregate(source_rows())
        result = evaluate_local([local(2), local(0), local(1)], songs)
        self.assertEqual(result["counts"], dict(proxy=3))
        self.assertEqual(result["excerptMatches"], 0)
        self.assertEqual(result["proxyCorrelations"], dict(drive=dict(v18=None, v19=1),
                                                           move=dict(v18=-1, v19=1)))

    def test_catalog_cannot_substitute_another_recording_or_score_version(self):
        with TemporaryDirectory() as folder:
            scores, demo = Path(folder) / "scores.json", Path(folder) / "demo.json"
            versions = dict(v18=dict(version=18, energy=10), v19=dict(version=19, energy=20))
            item = dict(sha256=local(1)["sha256"], duration=195, **versions)
            scores.write_text(json.dumps(dict(sampleRate=32000, gainDb=0, tracks=[item])))
            demo.write_text(json.dumps(dict(sampleRate=32000, tracks=[
                dict(fileName="Demo", sha256=local(2)["sha256"], original=versions)])))
            self.assertEqual(local_tracks(dict(tracks=[local(1)]), scores, demo)[0]["scores"], item)
            with self.assertRaises(KeyError):
                local_tracks(dict(tracks=[local(2)]), scores, demo)
            for invalid in ([local(1, duration=99)], [local(1), local(1)]):
                with self.assertRaises(ValueError):
                    local_tracks(dict(tracks=invalid), scores, demo)


if __name__ == "__main__":
    unittest.main()
