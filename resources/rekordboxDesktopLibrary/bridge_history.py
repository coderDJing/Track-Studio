"""只读 rekordbox master.db 里的演出历史。不提交、不改任何表。"""

from typing import Any, Callable, Dict, List


Execute = Callable[[str], List[Any]]


def _cell(row: Any, index: int) -> Any:
    try:
        return row[index]
    except Exception:
        return None


def _names(execute: Execute, table: str) -> set:
    return {str(_cell(row, 1)) for row in execute(f"PRAGMA table_info({table})")}


def read_history(execute: Execute) -> Dict[str, Any]:
    tables = {str(_cell(row, 0)) for row in execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    if "djmdHistory" not in tables or "djmdSongHistory" not in tables:
        return {"available": False, "histories": [], "tracks": []}

    history_columns = _names(execute, "djmdHistory")
    song_columns = _names(execute, "djmdSongHistory")
    required_history = {"ID", "Name", "Attribute", "DateCreated"}
    required_songs = {"HistoryID", "ContentID", "TrackNo"}
    if not required_history.issubset(history_columns) or not required_songs.issubset(song_columns):
        return {"available": False, "histories": [], "tracks": []}

    history_deleted = (
        " WHERE COALESCE(rb_local_deleted, 0) = 0" if "rb_local_deleted" in history_columns else ""
    )
    song_deleted = (
        " AND COALESCE(s.rb_local_deleted, 0) = 0" if "rb_local_deleted" in song_columns else ""
    )
    content_columns = _names(execute, "djmdContent") if "djmdContent" in tables else set()
    artist_join = (
        "LEFT JOIN djmdArtist artist ON artist.ID = content.ArtistID"
        if "djmdArtist" in tables and "ArtistID" in content_columns
        else ""
    )
    album_join = (
        "LEFT JOIN djmdAlbum album ON album.ID = content.AlbumID"
        if "djmdAlbum" in tables and "AlbumID" in content_columns
        else ""
    )
    content_join = "LEFT JOIN djmdContent content ON content.ID = s.ContentID" if "djmdContent" in tables else ""

    def content_column(column: str, alias: str) -> str:
        if content_join and column in content_columns:
            return f"content.{column} AS {alias}"
        return f"NULL AS {alias}"

    histories = []
    for row in execute(
        "SELECT ID, Name, Attribute, DateCreated, "
        + ("Seq" if "Seq" in history_columns else "0")
        + " FROM djmdHistory"
        + history_deleted
    ):
        histories.append(
            {
                "id": "" if _cell(row, 0) is None else str(_cell(row, 0)),
                "name": "" if _cell(row, 1) is None else str(_cell(row, 1)),
                "attribute": _cell(row, 2),
                "dateCreated": "" if _cell(row, 3) is None else str(_cell(row, 3)),
                "seq": _cell(row, 4),
            }
        )

    artist_sql = "artist.Name AS artist" if artist_join else "NULL AS artist"
    album_sql = "album.Name AS album" if album_join else "NULL AS album"
    track_rows = []
    if content_join or True:
        query = f"""
            SELECT s.HistoryID, s.TrackNo,
              {content_column("Title", "title")},
              {artist_sql},
              {album_sql},
              {content_column("FolderPath", "file_path")},
              {content_column("FileNameL", "file_name")},
              {content_column("Length", "length_sec")},
              {content_column("BPM", "bpm")}
            FROM djmdSongHistory s
            {content_join}
            {artist_join}
            {album_join}
            WHERE s.HistoryID IS NOT NULL{song_deleted}
            ORDER BY s.HistoryID, s.TrackNo
        """
        for row in execute(query):
            track_rows.append(
                {
                    "historyId": "" if _cell(row, 0) is None else str(_cell(row, 0)),
                    "trackNo": _cell(row, 1),
                    "title": "" if _cell(row, 2) is None else str(_cell(row, 2)),
                    "artist": "" if _cell(row, 3) is None else str(_cell(row, 3)),
                    "album": "" if _cell(row, 4) is None else str(_cell(row, 4)),
                    "filePath": "" if _cell(row, 5) is None else str(_cell(row, 5)),
                    "fileName": "" if _cell(row, 6) is None else str(_cell(row, 6)),
                    "durationSec": _cell(row, 7),
                    "bpm": _cell(row, 8),
                }
            )
    return {"available": True, "histories": histories, "tracks": track_rows}


def load_rekordbox_history(payload: Dict[str, Any]) -> Dict[str, Any]:
    from sqlalchemy import text

    from bridge_runtime import _close_database, _open_database, _resolve_request_config

    config = _resolve_request_config(payload if isinstance(payload, dict) else {})
    if not config.get("available"):
        return {
            "available": False,
            "dbPath": "",
            "histories": [],
            "tracks": [],
            "reason": str(config.get("errorMessage") or ""),
        }
    database = None
    try:
        database = _open_database(config)
        session = getattr(database, "session", None)
        if session is None:
            return {"available": False, "dbPath": str(config.get("dbPath") or ""), "histories": [], "tracks": []}

        def execute(sql: str) -> List[Any]:
            return list(session.execute(text(sql)).fetchall())

        result = read_history(execute)
        result["dbPath"] = str(config.get("dbPath") or "")
        return result
    finally:
        _close_database(database)
