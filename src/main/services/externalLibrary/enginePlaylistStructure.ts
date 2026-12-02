import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ExternalLibraryPlaylist } from '../../../shared/externalLibrary'
import { addEngineSmartlists, smartPrefix } from './engineSmartlists'
import { enginePlaylists, orderedEngineRows } from './engineDesktop'

type Rows = ReturnType<typeof enginePlaylists>
type SmartLink = {
  listUuid: string
  parentPlaylistPath: string | null
  nextPlaylistPath: string | null
  nextListUuid: string | null
}

export function enginePlaylistStructure(db: DatabaseSync, rows: Rows, sourceId: number) {
  const groups = new Map<number, Rows>()
  for (const row of rows) {
    const siblings = groups.get(row.parent) || []
    siblings.push(row)
    groups.set(row.parent, siblings)
  }
  const playlists: ExternalLibraryPlaylist[] = []
  for (const [parent, siblings] of groups) {
    orderedEngineRows(siblings).forEach((row, order) =>
      playlists.push({
        id: String(row.id),
        parentId: parent ? String(parent) : null,
        order,
        name: row.title,
        isFolder: false,
        trackIds: []
      })
    )
  }
  const warnings: string[] = []
  addEngineSmartlists(db, playlists, warnings)
  const children = new Map<number, string[]>()
  for (const list of playlists) {
    const parent = Number(list.parentId)
    const siblings = children.get(parent) || []
    siblings.push(list.id)
    children.set(parent, siblings)
  }
  const links = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='Smartlist'")
    .get()
    ? (db
        .prepare('SELECT listUuid,parentPlaylistPath,nextPlaylistPath,nextListUuid FROM Smartlist')
        .all() as SmartLink[])
    : []
  if (warnings.length) {
    const path = db.prepare('SELECT path FROM PlaylistPath WHERE id=?').get(sourceId)?.path
    const visible = new Set(playlists.map((p) => p.id))
    if (
      typeof path === 'string' &&
      links.some(
        (link) =>
          !visible.has(smartPrefix + link.listUuid) &&
          (link.parentPlaylistPath?.startsWith(path) || link.nextPlaylistPath?.startsWith(path))
      )
    )
      throw new Error('此歌单有无法解析的智能歌单引用，请在 Engine DJ 中检查。')
  }
  return {
    children,
    updateLinks() {
      if (!links.length) return
      // The native view encodes names separated by semicolons. Bind links only to unambiguous paths.
      const paths = db.prepare('SELECT id,path FROM PlaylistPath').all()
      const byId = new Map(paths.map((p) => [String(p.id), String(p.path)]))
      const seen = new Set<string>()
      const ambiguous = new Set<string>()
      for (const p of byId.values()) {
        if (seen.has(p)) ambiguous.add(p)
        seen.add(p)
      }
      const pathFor = (id: string) => {
        const value = byId.get(id)
        if (!value || ambiguous.has(value)) throw new Error('智能歌单引用的路径无法唯一确定。')
        return value
      }
      const byUuid = new Map(links.map((link) => [link.listUuid, link]))
      const changes: SmartLink[] = []
      for (const [parent, siblings] of children) {
        for (const [i, id] of siblings.entries()) {
          if (!id.startsWith(smartPrefix)) continue
          const uuid = id.slice(smartPrefix.length)
          const old = byUuid.get(uuid)!
          const next = siblings[i + 1]
          const nextSmart = next?.startsWith(smartPrefix)
          const parentPath = parent ? pathFor(String(parent)) : ''
          const nextPath = next && !nextSmart ? pathFor(next) : ''
          const nextUuid = nextSmart ? next.slice(smartPrefix.length) : ''
          if (
            (old.parentPlaylistPath || '') === parentPath &&
            (old.nextPlaylistPath || '') === nextPath &&
            (old.nextListUuid || '') === nextUuid
          )
            continue
          changes.push({
            listUuid: uuid,
            parentPlaylistPath: parentPath || (old.parentPlaylistPath === null ? null : ''),
            nextPlaylistPath: nextPath || (old.nextPlaylistPath === null ? null : ''),
            nextListUuid: nextUuid || (old.nextListUuid === null ? null : '')
          })
        }
      }
      // Release old ordering keys before assigning successors; both passes are in the same transaction.
      const release = db.prepare('UPDATE Smartlist SET nextListUuid=? WHERE listUuid=?')
      for (const link of changes) release.run(randomUUID(), link.listUuid)
      const write = db.prepare(
        'UPDATE Smartlist SET parentPlaylistPath=?,nextPlaylistPath=?,nextListUuid=? WHERE listUuid=?'
      )
      for (const link of changes)
        write.run(link.parentPlaylistPath, link.nextPlaylistPath, link.nextListUuid, link.listUuid)
    }
  }
}
