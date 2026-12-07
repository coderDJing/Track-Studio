import sqlite3
import unittest

from bridge_history import read_history


def execute_with(connection):
    def execute(sql):
        return list(connection.execute(sql))

    return execute


class RekordboxHistoryReadTest(unittest.TestCase):
    def test_reads_sessions_in_play_order_and_keeps_missing_content(self):
        connection = sqlite3.connect(':memory:')
        connection.executescript(
            """
            CREATE TABLE djmdHistory (
              ID TEXT PRIMARY KEY,
              Name TEXT,
              Attribute INTEGER,
              ParentID TEXT,
              DateCreated TEXT,
              Seq INTEGER,
              rb_local_deleted INTEGER
            );
            CREATE TABLE djmdSongHistory (
              ID TEXT PRIMARY KEY,
              HistoryID TEXT,
              ContentID TEXT,
              TrackNo INTEGER,
              rb_local_deleted INTEGER
            );
            CREATE TABLE djmdContent (
              ID TEXT PRIMARY KEY,
              Title TEXT,
              ArtistID TEXT,
              AlbumID TEXT,
              FolderPath TEXT,
              FileNameL TEXT,
              Length INTEGER,
              BPM INTEGER
            );
            CREATE TABLE djmdArtist (ID TEXT PRIMARY KEY, Name TEXT);
            CREATE TABLE djmdAlbum (ID TEXT PRIMARY KEY, Name TEXT);
            INSERT INTO djmdArtist VALUES ('a1', 'Ada');
            INSERT INTO djmdAlbum VALUES ('al1', 'Night');
            INSERT INTO djmdContent VALUES (
              'c1', 'Midnight', 'a1', 'al1', 'C:/Music/midnight.mp3', 'midnight.mp3', 200, 12800
            );
            INSERT INTO djmdHistory VALUES
              ('folder', 'HISTORY', 1, NULL, NULL, 0, 0),
              ('h1', 'Friday', 0, 'folder', '2024-03-02 23:10:00', 2, 0),
              ('gone', 'Deleted', 0, 'folder', '2024-01-01', 1, 1);
            INSERT INTO djmdSongHistory VALUES
              ('s2', 'h1', 'missing', 2, 0),
              ('s1', 'h1', 'c1', 1, 0),
              ('s3', 'gone', 'c1', 1, 1);
            """
        )

        result = read_history(execute_with(connection))

        self.assertTrue(result['available'])
        self.assertEqual([item['id'] for item in result['histories']], ['folder', 'h1'])
        self.assertEqual(
            [(item['historyId'], item['trackNo'], item['title'], item['artist']) for item in result['tracks']],
            [('h1', 1, 'Midnight', 'Ada'), ('h1', 2, '', '')],
        )


if __name__ == '__main__':
    unittest.main()
