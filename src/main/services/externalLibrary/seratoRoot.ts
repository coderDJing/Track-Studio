import { DatabaseSync } from 'node:sqlite'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import type {
  ExternalLibrarySnapshot,
  ExternalLibraryTrack,
  ExternalLibraryPlaylist
} from '../../../shared/externalLibrary'

export const seratoRootListId = (id: number) => 'serato-root:' + id
export const seratoRootTrackId = (id: number) => 'serato-root-track:' + id
export const seratoRootPath = (folder: string) => path.join(folder, 'root.sqlite')

export function openSeratoRoot(folder: string, readOnly: boolean) {
  const master = path.join(folder, 'master.sqlite')
  const root = seratoRootPath(folder)
  if (
    !statSync(master, { throwIfNoEntry: false })?.isFile() ||
    !statSync(root, { throwIfNoEntry: false })?.isFile()
  )
    throw new Error('Serato 本机曲库文件不完整，请先打开 Serato DJ 完成曲库初始化。')
  // Serato's native views refer to main and its location triggers refer to db1.
  const db = new DatabaseSync(master, { readOnly })
  try {
    db.prepare('ATTACH DATABASE ? AS db1').run(root)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function rootAnchors(db: DatabaseSync) {
  const version = db.prepare('PRAGMA db1.user_version').get()?.user_version
  if (version !== 202 || db.prepare('PRAGMA main.user_version').get()?.user_version !== 202)
    throw new Error('此 Serato 数据库版本暂不支持写入。')
  const row = db
    .prepare(
      "SELECT c.id,s.id AS space FROM db1.container c JOIN db1.space s ON c.space_id=s.id WHERE s.name='Serato Library' AND c.type=0 AND COALESCE(c.parent_id,0)=0"
    )
    .get()
  if (!row) throw new Error('找不到 Serato 本机曲库根节点。')
  return { id: Number(row.id), space: Number(row.space) }
}

// Master is Serato's aggregate. Use native volume and container IDs to keep
// externally mounted crates and their memberships separate from the boot volume.
export function withSeratoRootView(snapshot: ExternalLibrarySnapshot): ExternalLibrarySnapshot {
  const file = seratoRootPath(snapshot.libraryPath)
  if (!existsSync(file)) return snapshot
  const db = openSeratoRoot(snapshot.libraryPath, true)
  try {
    if (
      db.prepare('PRAGMA db1.user_version').get()?.user_version !== 202 ||
      db.prepare('PRAGMA main.user_version').get()?.user_version !== 202
    )
      return snapshot
    db.exec('BEGIN')
    const anchors = rootAnchors(db)
    const rootVolume = db
      .prepare('SELECT id FROM main.location WHERE uuid=(SELECT uuid FROM db1.serato_db)')
      .get()?.id
    if (rootVolume === undefined && db.prepare('SELECT 1 FROM main.location LIMIT 1').get())
      return snapshot
    const location = rootVolume ?? -1
    const containers = db
      .prepare(
        'SELECT lc.container_id AS master,lc.external_container_id AS local, EXISTS(SELECT 1 FROM main.location_container other WHERE other.container_id=lc.container_id AND other.location_id<>lc.location_id) AS mixed FROM main.location_container lc WHERE lc.location_id=? AND lc.external_container_id IS NOT NULL'
      )
      .all(location)
    const localCrates = new Map(
      containers
        .filter((c) => !c.mixed)
        .map((c) => ['serato-v4:' + c.master, seratoRootListId(Number(c.local))])
    )
    const mixed = new Map(
      containers.filter((c) => c.mixed).map((c) => [Number(c.local), 'serato-v4:' + c.master])
    )
    const linkedTracks = new Map(
      db
        .prepare('SELECT id,external_id FROM main.asset WHERE location_id=?')
        .all(location)
        .map((a) => ['serato-v4-track:' + a.id, seratoRootTrackId(Number(a.external_id))])
    )
    const tracks = snapshot.tracks.filter((t) => !linkedTracks.has(t.id))
    const infoById = new Map(snapshot.tracks.map((t) => [linkedTracks.get(t.id), t]))
    const volume = path.parse(path.resolve(file)).root
    for (const a of db.prepare('SELECT * FROM db1.asset ORDER BY id').iterate()) {
      if (typeof a.portable_id !== 'string' || !a.portable_id || /^\w+:\/\//.test(a.portable_id))
        continue
      const id = seratoRootTrackId(Number(a.id))
      const native: ExternalLibraryTrack = {
        id,
        filePath: path.resolve(volume, a.portable_id),
        title: String(a.name || a.file_name || ''),
        artist: String(a.artist || ''),
        album: String(a.album || ''),
        genre: String(a.genre || ''),
        label: String(a.label || ''),
        comment: String(a.comments || ''),
        key: String(a.key || ''),
        bpm: Number(a.bpm) || undefined,
        durationSec: Number(a.length_sec) || Number(a.length_ms) / 1000 || undefined,
        fileFormat: String(a.format || ''),
        bitrate: Number(a.file_bit_rate) || undefined,
        sampleRate: Number(a.file_sample_rate) || undefined,
        year: Number(a.year) || undefined,
        dateAdded: infoById.get(id)?.dateAdded,
        missing: !!a.is_missing,
        cues: []
      }
      tracks.push(native)
    }
    const linkedList = (id: string | null) => (id ? localCrates.get(id) || id : null)
    const playlists = snapshot.playlists
      .filter((p) => !localCrates.has(p.id))
      .map((p) => ({
        ...p,
        parentId: linkedList(p.parentId),
        trackIds: p.trackIds.map((id) => linkedTracks.get(id) || id)
      }))
    const cachedSmart = new Map(
      snapshot.playlists
        .filter((p) => p.isSmartPlaylist)
        .map((p) => [linkedList(p.id), p.trackIds.map((id) => linkedTracks.get(id) || id)])
    )
    const members = new Map<number, string[]>()
    for (const row of db
      .prepare(
        'SELECT ca.container_id,sa.asset_id FROM db1.container_asset ca JOIN db1.space_asset sa ON sa.id=ca.space_asset_id WHERE sa.space_id=? ORDER BY ca.container_id,ca.list_order,ca.id'
      )
      .iterate(anchors.space)) {
      const id = Number(row.container_id)
      const group = members.get(id) || []
      group.push(seratoRootTrackId(Number(row.asset_id)))
      members.set(id, group)
    }
    for (const c of db
      .prepare(
        'SELECT c.*, EXISTS(SELECT 1 FROM db1.smart_crate_rules r WHERE r.container_id=c.id) AS smart FROM db1.container c WHERE c.space_id=? AND c.type<>0 ORDER BY c.list_order,c.id'
      )
      .iterate(anchors.space)) {
      if (mixed.has(Number(c.id))) continue
      const id = seratoRootListId(Number(c.id))
      const playlist: ExternalLibraryPlaylist = {
        id,
        parentId:
          c.parent_id === anchors.id
            ? null
            : mixed.get(Number(c.parent_id)) || seratoRootListId(Number(c.parent_id)),
        name: String(c.name),
        isFolder: false,
        isSmartPlaylist: !!c.smart,
        order: Number(c.list_order),
        trackIds: (c.smart ? cachedSmart.get(id) : undefined) ?? members.get(Number(c.id)) ?? []
      }
      playlists.push(playlist)
    }
    return { ...snapshot, tracks, playlists: playlists.sort((a, b) => a.order - b.order) }
  } finally {
    db.close()
  }
}
