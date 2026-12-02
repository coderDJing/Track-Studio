"""Run with the bundled rekordbox Python and unittest discovery."""
import tempfile
import unittest
from pathlib import Path
from contextlib import ExitStack
from unittest.mock import patch
from types import SimpleNamespace

from sqlalchemy import MetaData, create_engine
from sqlalchemy.orm import Session

import bridge_my_tags as tags
import bridge_playlist_writes as writes
from sqlcipher3 import dbapi2
from pyrekordbox.masterdb.database import BLOB
from pyrekordbox.utils import deobfuscate
from bridge_runtime import tables, _open_database
from test_bridge_masterdb import model_values


class MyTagSyncTests(unittest.TestCase):
    def test_tags_follow_create_and_append(self):
        with tempfile.TemporaryDirectory() as tmp:
            audio = Path(tmp, 'track.mp3')
            audio.write_bytes(b'test audio identity')
            db_path = Path(tmp, 'master.db')
            config = dict(available=True, dbPath=str(db_path), dbDir=tmp)
            engine = create_engine(f'sqlite+pysqlcipher://:{deobfuscate(BLOB)}@/{db_path}?', module=dbapi2)
            schema = MetaData()
            for table in tables.Base.metadata.sorted_tables:
                copy = table.to_metadata(schema)
                for column in copy.c:
                    if (column.name in ('usn', 'rb_local_usn') or
                            (table.name in ('djmdContent', 'djmdPlaylist') and not column.primary_key)):
                        # Native inserts leave optional metadata and playlist artwork unset.
                        column.nullable = True
            schema.create_all(engine)
            with Session(engine) as s:
                s.add(model_values(tables.AgentRegistry,registry_id='localUpdateCount',int_1=10))
                s.add(model_values(tables.DjmdMenuItems, ID='1', Name='TRACK'))
                s.add(model_values(tables.DjmdDevice, ID='1', MasterDBID='1'))
                s.add(model_values(tables.DjmdContent,ID='10',FolderPath=str(audio),FileSize=audio.stat().st_size))
                s.add(model_values(tables.DjmdMyTag,ID='4',Name='Situation',ParentID='root',Attribute=1,Seq=4))
                s.add(model_values(tables.DjmdMyTag,ID='8',Name='Other',ParentID='4',Attribute=0,Seq=1))
                s.add(model_values(tables.DjmdSongMyTag,ID='9',ContentID='10',MyTagID='8',TrackNo=1))
                s.commit()
            engine.dispose()
            second = Path(tmp, 'new.mp3')
            second.write_bytes(b'another track')
            def track(file, *changes):
                return dict(filePath=str(file), myTags=dict(hash=tags._file_hash(file), changes=changes))
            warm = dict(id='warm', name='Warmup', category='Mood', enabled=True)
            voice = dict(id='voice', name='Vocal', category='Mood', enabled=True)
            with ExitStack() as cleanup:
                def open_fixture(request):
                    opened = _open_database(request)
                    cleanup.callback(opened.engine.dispose)
                    return opened
                cleanup.enter_context(patch('pyrekordbox.masterdb.database.get_rekordbox_pid',return_value=0))
                for module in (tags, writes):
                    cleanup.enter_context(patch.object(module, '_ensure_request_config', return_value=config))
                    cleanup.enter_context(patch.object(module, '_open_database', side_effect=open_fixture))
                cleanup.enter_context(patch.object(writes, '_write_progress'))
                result = writes._build_create_playlist_payload(dict(
                    playlistName='Fixture', tracks=[track(audio, warm), track(second, voice)]))
                self.assertEqual(result['addedToCollectionCount'], 1)
                self.assertEqual(result['reusedCollectionCount'], 1)
                self.assertEqual(result['tagWarnings'], [])
                warm_id = result['tagBindings'][0]['tags']['warm']
                def append(*tracks):
                    return writes._build_append_playlist_payload(dict(playlistId=result['playlistId'], tracks=list(tracks)))
                def assigned(content_id):
                    db = open_fixture(config)
                    try:
                        return [str(r.MyTagID) for r in db.get_my_tag_songs(ContentID=content_id).all()
                                if not r.rb_local_deleted]
                    finally:
                        tags._close_database(db)
                self.assertCountEqual(assigned('10'), ['8', warm_id])
                self.assertEqual(append(track(audio, warm))['skippedDuplicateCount'], 1)
                self.assertCountEqual(assigned('10'), ['8', warm_id])
                moved = append(track(audio, dict(warm, category='Situation', remoteId=warm_id)))
                moved_id = moved['tagBindings'][0]['tags']['warm']
                self.assertNotEqual(moved_id, warm_id)
                self.assertCountEqual(assigned('10'), ['8', moved_id])
                append(track(audio, dict(warm, enabled=False, remoteId=moved_id)))
                self.assertEqual(assigned('10'), ['8'])
                groups = tags.read_tags({})
                self.assertIn('Mood', groups['groups'])
                self.assertEqual(len([t for t in groups['tags'] if t['name']=='Vocal']), 1)
                bad = dict(id='w', name='Warmup', enabled=True)
                warning = append(track(audio, bad, voice))
                self.assertEqual(warning['tagWarnings'][0]['issue'], 'tagConflict')
                self.assertEqual(len(assigned('10')), 2)
                stale = track(audio, warm)
                stale['myTags']['hash'] = 'changed'
                self.assertEqual(append(stale)['tagWarnings'][0]['issue'], 'sourceChanged')
                self.assertEqual(len(assigned('10')), 2)
                untagged = Path(tmp, 'untagged.mp3')
                untagged.write_bytes(b'untagged')
                self.assertEqual(append(dict(filePath=str(untagged)))['addedToCollectionCount'], 1)

    def test_capacity_skips_only_tags_requiring_space(self):
        parents = {str(i): SimpleNamespace(ID=str(i), Name=f'Group {i}', Seq=i) for i in range(4)}
        leaves = [SimpleNamespace(ID=str(i+100), Name=f'Tag {i}', ParentID='0') for i in range(128)]
        def resolve(name, group):
            return tags._resolve_tag(None, parents, leaves, dict(name=name, category=group, enabled=True))
        self.assertEqual(resolve('New tag', 'New group')[2], 'groupLimit')
        self.assertEqual(resolve('New tag', 'Group 0')[2], 'tagLimit')
        self.assertEqual(resolve('Tag 0', 'Group 0')[0], leaves[0])
