import os
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, text

from bridge_usb_sources import _candidates, read_usb_sources


class TestUsbSources(unittest.TestCase):
    def test_candidates_require_active_owner_and_match_name_or_size(self):
        name = os.path.abspath("track.mp3")
        renamed = os.path.abspath("renamed.mp3")
        engine = create_engine("sqlite://")
        with engine.begin() as db:
            db.execute(text("CREATE TABLE djmdProperty (DBID INTEGER)"))
            db.execute(text("INSERT INTO djmdProperty VALUES (3000000001)"))
            db.execute(text("""
                CREATE TABLE djmdContent (
                  ID TEXT, FolderPath TEXT, FileSize INTEGER, MasterDBID TEXT,
                  MasterSongID TEXT, TrackInfoUpdated INTEGER, CueUpdated INTEGER,
                  AnalysisUpdated INTEGER, DateCreated TEXT, StockDate TEXT
                )
            """))
            for song, file, size, owner, origin in [
                (9, renamed, 500, 3000000001, 9), (2, name, 600, 3000000001, 2),
                (3, name, 500, 111, 3), (4, name, 500, 3000000001, 19),
                (5, renamed, 501, 3000000001, 5), (6, "//nas/track.mp3", 500, 3000000001, 6)
            ]:
                db.execute(text("""
                    INSERT INTO djmdContent VALUES (:song,:file,:size,:owner,:origin,3,NULL,4,'2021-02-29',NULL)
                """), dict(song=song, file=file, size=size, owner=owner, origin=origin))
            db.execute(text("UPDATE djmdContent SET DateCreated='2020-02-29', StockDate='2026-12-31' WHERE ID='9'"))
            db.execute(text("PRAGMA query_only=ON"))
            result = _candidates(db, [{"file": name, "size": 500}])
            self.assertEqual([r["masterContentId"] for r in result], [2, 9])
            self.assertEqual(result[1]["dateCreated"], "2020-02-29")
            self.assertEqual(result[1]["dateAdded"], "2026-12-31")
            self.assertEqual(result[0], dict(file=name, size=600, masterDbId=3000000001,
                                             masterContentId=2, information=3, cue=0, analysis=4))
        engine.dispose()

    @patch("bridge_usb_sources._resolve_request_config", return_value={"available": False})
    def test_missing_collection(self, resolve):
        self.assertEqual(read_usb_sources({"files": [{"file": "x", "size": 8}]}), [])
        resolve.assert_called_once_with({})


if __name__ == "__main__":
    unittest.main()
