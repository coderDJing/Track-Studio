"""Read only the local collection provenance needed by the USB export planner."""
import os
import unicodedata
from datetime import date
from typing import Any, Dict, List

from sqlalchemy import text

from bridge_runtime import _close_database, _open_database, _resolve_request_config


def _key(path: str) -> str:
    return unicodedata.normalize("NFC", os.path.normcase(os.path.normpath(path)))


def _candidates(session: Any, files: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    paths = {_key(item["file"]) for item in files}
    names = {os.path.basename(p) for p in paths}
    sizes = {item["size"] for item in files}
    db_id = int(session.execute(text("SELECT DBID FROM djmdProperty")).scalar_one())
    if not 0 < db_id <= 0xFFFFFFFF:
        raise ValueError("无效的 rekordbox 收藏编号")
    records = []
    query = text("""
        SELECT ID, FolderPath, FileSize, MasterDBID, MasterSongID,
               TrackInfoUpdated, CueUpdated, AnalysisUpdated, DateCreated, StockDate
        FROM djmdContent
        WHERE FolderPath IS NOT NULL AND FolderPath != ''
    """)
    for row in session.execute(query).mappings():
        file = row["FolderPath"]
        if not os.path.isabs(file) or file.startswith(("//", "\\\\")):
            continue
        path = _key(file)
        if path not in paths and os.path.basename(path) not in names and row["FileSize"] not in sizes:
            continue
        if str(row["MasterDBID"]) != str(db_id) or str(row["MasterSongID"]) != str(row["ID"]):
            continue
        record = {
            "file": file,
            "size": int(row["FileSize"] or 0),
            "masterDbId": db_id,
            "masterContentId": int(row["MasterSongID"]),
            "information": int(row["TrackInfoUpdated"] or 0),
            "cue": int(row["CueUpdated"] or 0),
            "analysis": int(row["AnalysisUpdated"] or 0)
        }
        for column, field in (("DateCreated", "dateCreated"), ("StockDate", "dateAdded")):
            value = row[column]
            if isinstance(value, str) and len(value) == 10:
                try:
                    if date.fromisoformat(value).isoformat() == value:
                        record[field] = value
                except ValueError:
                    continue
        records.append(record)
    return sorted(records, key=lambda item: item["masterContentId"])


def read_usb_sources(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    files = payload.get("files")
    if not isinstance(files, list) or not files:
        raise ValueError("缺少导出文件记录")
    config = _resolve_request_config({})
    if not config.get("available"):
        return []
    db = _open_database(config)
    try:
        db.session.execute(text("PRAGMA query_only=ON"))
        return _candidates(db.session, files)
    finally:
        _close_database(db)
