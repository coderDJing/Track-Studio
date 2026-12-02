import hashlib
from pathlib import Path
from uuid import uuid4

from bridge_playlist_writes import _ensure_request_config
from bridge_runtime import _open_database, _close_database, tables


def _catalog(db):
    rows = [r for r in db.get_my_tag().all() if not r.rb_local_deleted]
    parents = {str(r.ID): r for r in rows if r.Attribute == 1}
    leaves = sorted((r for r in rows if r.Attribute == 0 and str(r.ParentID) in parents),
                    key=lambda r: (parents[str(r.ParentID)].Seq or 0, r.Seq or 0, str(r.ID)))
    return parents, leaves


def read_tags(payload):
    db = _open_database(_ensure_request_config(payload))
    try:
        parents, leaves = _catalog(db)
        tag_list = [dict(remoteId=str(r.ID), name=r.Name, category=parents[str(r.ParentID)].Name)
                    for r in leaves if r.Name]
        return dict(tags=tag_list, groups=[p.Name for p in parents.values() if p.Name])
    finally:
        _close_database(db)


def _file_hash(path):
    with open(path, 'rb') as stream:
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
        return digest.hexdigest()


def _remove_assignment(db, tag_id, content_id):
    query = db.get_my_tag_songs(MyTagID=tag_id)
    members = sorted((r for r in query.all() if not r.rb_local_deleted),
                     key=lambda r: (r.TrackNo or 0, str(r.ID)))
    position = 0
    for member in members:
        if str(member.ContentID) == content_id:
            db.delete(member)
        else:
            position += 1
            if member.TrackNo != position:
                member.TrackNo = position



def _resolve_tag(db, parents, leaves, change):
    group = change.get('category') or ''
    name = change['name']
    former = next((tag for tag in leaves if str(tag.ID) == change.get('remoteId')), None)
    if former and (not change['enabled'] or not group or parents[str(former.ParentID)].Name == group):
        return former, None, ''
    groups = [p for p in parents.values() if p.Name == group]
    matches = [r for r in leaves if r.Name == name and
               (not group or parents[str(r.ParentID)].Name == group)]
    if len(groups) > 1 or len(matches) > 1:
        return None, None, 'tagConflict'
    if matches:
        return matches[0], former, ''
    if not change['enabled']:
        return None, None, ''
    parent = groups[0] if groups else None
    if not group:
        parent = max(parents.values(), key=lambda p: p.Seq or 0, default=None)
    if not parent and len(parents) >= 4:
        return None, None, 'groupLimit'
    if len(leaves) >= 128:
        return None, None, 'tagLimit'
    if not parent:
        parent = _new_tag(db, 'root', group or 'Track Studio', parents.values(), is_group=True)
        parents[str(parent.ID)] = parent
    tag = _new_tag(db, str(parent.ID), name, leaves)
    leaves.append(tag)
    return tag, former, ''


def _new_tag(db, parent_id, name, siblings, is_group=False):
    seq = max((r.Seq or 0 for r in siblings if str(r.ParentID) == parent_id), default=0) + 1
    tag = tables.DjmdMyTag.create(
        ID=str(db.generate_unused_id(tables.DjmdMyTag, False)), UUID=str(uuid4()),
        ParentID=parent_id, Attribute=int(is_group), Seq=seq, Name=name)
    db.add(tag)
    return tag


def write_track_tags(db, tagged):
    parents, leaves = _catalog(db)
    warnings, bindings = [], []
    for content_id, entry in tagged.items():
        file_path = entry['filePath']
        if _file_hash(file_path) != entry['hash']:
            warnings.extend(dict(track=Path(file_path).name, name=c['name'], issue='sourceChanged')
                            for c in entry['changes'])
            continue
        existing = {str(r.MyTagID) for r in db.get_my_tag_songs(ContentID=content_id).all()
                    if not r.rb_local_deleted}
        enable, remove, resolved = set(), set(), {}
        for change in entry['changes']:
            tag, former, issue = _resolve_tag(db, parents, leaves, change)
            if issue:
                warnings.append(dict(track=Path(file_path).name, name=change['name'], issue=issue))
                continue
            tag_id = str(tag.ID) if tag else ''
            resolved[change['id']] = tag_id if change['enabled'] else ''
            if change['enabled']:
                enable.add(tag_id)
                if former:
                    remove.add(str(former.ID))
            elif tag_id:
                remove.add(tag_id)
        for tag_id in sorted(enable - existing):
            links = db.get_my_tag_songs(MyTagID=tag_id).all()
            seq = max((r.TrackNo or 0 for r in links), default=0) + 1
            db.add(tables.DjmdSongMyTag.create(ID=str(uuid4()), UUID=str(uuid4()),
                   MyTagID=tag_id, ContentID=content_id, TrackNo=seq))
        for tag_id in sorted((remove & existing) - enable):
            _remove_assignment(db, tag_id, content_id)
        if resolved:
            bindings.append(dict(hash=entry['hash'], tags=resolved))
    return dict(tagWarnings=warnings, tagBindings=bindings)
