import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import type {
  ExternalPlaylistMutationRequest,
  ExternalLibraryMutationResponse
} from '../../../shared/externalLibrary'
import { getPlaylistNumericId } from './browserAdapter'
import {
  openSeratoRoot,
  rootAnchors,
  seratoRootListId,
  seratoRootPath,
  seratoRootTrackId
} from './seratoRoot'
import { assertSeratoClosed } from './seratoPresence'

type Request = ExternalPlaylistMutationRequest & {
  existingOnly?: boolean
  sourcePlaylistId?: number
}
const changed = () => new Error('Serato 本机 crate 已变化或位于其他卷，请刷新后重试。')
const nativeId = (external?: string) =>
  external && /^serato-root:\d+$/.test(external)
    ? Number(external.slice('serato-root:'.length))
    : -1

function sameVolume(root: string, target: string, rootDevice: number, targetDevice: number) {
  return (
    rootDevice === targetDevice &&
    path.parse(root).root.toLowerCase() === path.parse(target).root.toLowerCase()
  )
}

export function canStoreSeratoRootTracks(folder: string, storageDir: string) {
  if (!path.isAbsolute(storageDir)) return false
  const root = realpathSync(seratoRootPath(folder))
  const dir = statSync(storageDir, { throwIfNoEntry: false })
  return (
    !!dir?.isDirectory() && sameVolume(root, realpathSync(storageDir), statSync(root).dev, dir.dev)
  )
}

function resolveLocalTrack(rootFile: string, rootDevice: number, input: string) {
  const stored = realpathSync(input)
  const stat = statSync(stored)
  if (!stat.isFile() || !sameVolume(rootFile, stored, rootDevice, stat.dev))
    throw new Error('请选择本机 Serato 曲库所在磁盘上的歌曲存放目录。')
  return { stored, stat }
}

export function checkSeratoRootTrackFiles(folder: string, paths: string[]) {
  const root = realpathSync(seratoRootPath(folder))
  const device = statSync(root).dev
  for (const input of paths) resolveLocalTrack(root, device, input)
}

export async function checkSeratoRootWrite(folder: string) {
  await assertSeratoClosed()
  const db = openSeratoRoot(folder, true)
  try {
    rootAnchors(db)
  } finally {
    db.close()
  }
}

export async function mutateSeratoRoot(
  request: Request
): Promise<Omit<ExternalLibraryMutationResponse['summary'], 'errorMessage'>> {
  await assertSeratoClosed()
  const file = seratoRootPath(request.sourcePath)
  const db = openSeratoRoot(request.sourcePath, false)
  const restoreWal: Array<'main' | 'db1'> = []
  try {
    db.exec('PRAGMA busy_timeout=1500')
    // A multi-file commit needs SQLite's super-journal to survive a power loss.
    if (request.operation === 'delete') {
      for (const schema of ['main', 'db1'] as const) {
        const mode = db.prepare('PRAGMA ' + schema + '.journal_mode').get()?.journal_mode
        if (mode === 'wal') {
          if (
            db.prepare('PRAGMA ' + schema + '.journal_mode=DELETE').get()?.journal_mode !== 'delete'
          )
            throw changed()
          restoreWal.push(schema)
        } else if (mode !== 'delete' && mode !== 'persist' && mode !== 'truncate') throw changed()
      }
      db.exec('PRAGMA main.synchronous=FULL; PRAGMA db1.synchronous=FULL')
    }
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1500; BEGIN IMMEDIATE')
    const root = rootAnchors(db)
    const id = nativeId(request.externalId)
    const parent = request.parentExternalId ? nativeId(request.parentExternalId) : root.id
    const location = db
      .prepare('SELECT id FROM main.location WHERE uuid=(SELECT uuid FROM db1.serato_db)')
      .get()?.id
    if (location === undefined && db.prepare('SELECT 1 FROM main.location LIMIT 1').get())
      throw changed()
    const mappings = db
      .prepare(
        'SELECT lc.external_container_id AS local,lc.container_id AS catalogId FROM main.location_container lc WHERE lc.location_id=? AND lc.external_container_id IS NOT NULL'
      )
      .all(location ?? -1)
    const catalogByLocal = new Map(mappings.map((m) => [Number(m.local), m.catalogId]))
    const mixed = db.prepare(
      'SELECT 1 FROM main.location_container WHERE container_id=? AND location_id<>? LIMIT 1'
    )
    const assertLocal = (local: number) => {
      const aggregated = catalogByLocal.get(local)
      if (aggregated !== undefined && mixed.get(aggregated, location ?? -1)) throw changed()
    }
    assertLocal(id)
    if (parent !== root.id) assertLocal(parent)
    const catalogDeletes = new Set<number>()
    if (['move', 'rename', 'delete'].includes(request.operation)) {
      // The local tree can include edits that Serato has not yet reflected in master.
      const localTree = new Set(
        db
          .prepare(
            `WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT c.id FROM db1.container c JOIN tree t ON c.parent_id=t.id)
        SELECT id FROM tree`
          )
          .all(id)
          .map((row) => Number(row.id))
      )
      const inspect =
        db.prepare(`WITH RECURSIVE tree(id) AS (SELECT ? UNION SELECT c.id FROM main.container c JOIN tree t ON c.parent_id=t.id)
        SELECT t.id,lc.location_id,lc.external_container_id FROM tree t LEFT JOIN main.location_container lc ON lc.container_id=t.id`)
      for (const local of localTree) {
        const catalogId = catalogByLocal.get(local)
        if (catalogId === undefined || catalogDeletes.has(Number(catalogId))) continue
        for (const child of inspect.all(catalogId)) {
          if (child.location_id !== location || !localTree.has(Number(child.external_container_id)))
            throw changed()
          catalogDeletes.add(Number(child.id))
        }
      }
    }
    const rows = db
      .prepare(
        'SELECT c.id,c.parent_id,c.type,EXISTS(SELECT 1 FROM db1.smart_crate_rules r WHERE r.container_id=c.id) AS smart FROM db1.container c WHERE c.space_id=?'
      )
      .all(root.space)
    const crates = new Map(rows.map((row) => [Number(row.id), row]))
    const ordinary = (i: number) => crates.get(i)?.type === 1 && !crates.get(i)?.smart
    if (parent !== root.id && !ordinary(parent)) throw changed()
    const creating =
      request.operation === 'create-folder' || request.operation === 'create-playlist'
    if (!creating && !ordinary(id)) throw changed()
    const name = request.name?.trim()
    if (creating || request.operation === 'rename' || request.operation === 'move') {
      const actualParent =
        request.operation === 'rename' ? Number(crates.get(id)?.parent_id) : parent
      const catalogParent =
        actualParent === root.id
          ? db
              .prepare(
                "SELECT c.id FROM main.container c JOIN main.space s ON s.id=c.space_id WHERE c.type=0 AND s.name='Serato Library'"
              )
              .get()?.id
          : catalogByLocal.get(actualParent)
      const nextName =
        request.operation === 'move'
          ? db.prepare('SELECT name FROM db1.container WHERE id=?').get(id)?.name
          : name
      if (
        catalogParent !== undefined &&
        nextName &&
        db
          .prepare(
            'SELECT 1 FROM main.container WHERE parent_id=? AND name=? COLLATE NOCASE AND id<>? LIMIT 1'
          )
          .get(catalogParent, nextName, catalogByLocal.get(id) ?? -1)
      )
        throw new Error('此位置已有同名 crate。')
    }
    if ((creating || request.operation === 'rename') && (!name || /[\x00-\x1f]/.test(name)))
      throw new Error('请输入有效的 crate 名称。')
    db.exec('UPDATE db1.serato SET revision=COALESCE(revision,0)+1')
    const rev = Number(db.prepare('SELECT revision FROM db1.serato').get()?.revision)
    if (!Number.isSafeInteger(rev) || rev <= 0) throw changed()
    const summary: Omit<ExternalLibraryMutationResponse['summary'], 'errorMessage'> = {
      externalId: request.externalId
    }
    if (creating) {
      const row = db
        .prepare(
          'INSERT INTO db1.container(revision,parent_id,name,type,list_order,space_id) SELECT ?,?,?,1,COALESCE(MAX(list_order),0)+1,? FROM db1.container WHERE parent_id=?'
        )
        .run(rev, parent, name!, root.space, parent)
      summary.externalId = seratoRootListId(Number(row.lastInsertRowid))
    } else if (request.operation === 'rename') {
      db.prepare('UPDATE db1.container SET name=?,revision=? WHERE id=?').run(name!, rev, id)
    } else if (request.operation === 'move') {
      const visited = new Set([id])
      for (let n = parent; n && crates.has(n); n = Number(crates.get(n)?.parent_id)) {
        if (visited.has(n)) throw new Error('不能将 crate 移入自身或其子项。')
        visited.add(n)
      }
      const order = db
        .prepare('SELECT id FROM db1.container WHERE parent_id=? AND id<>? ORDER BY list_order,id')
        .all(parent, id)
        .map((c) => Number(c.id))
      order.splice(Math.max(0, (request.seq || 1) - 1), 0, id)
      const set = db.prepare(
        'UPDATE db1.container SET parent_id=?,list_order=?,revision=? WHERE id=?'
      )
      order.forEach((item, i) => set.run(parent, i + 1, rev, item))
    } else if (request.operation === 'delete') {
      const removeCatalog = db.prepare('DELETE FROM main.container WHERE id=?')
      for (const catalogId of catalogDeletes) removeCatalog.run(catalogId)
      db.prepare('DELETE FROM db1.container WHERE id=?').run(id)
      summary.externalId = undefined
    } else {
      const entries = db
        .prepare(
          'SELECT ca.id,sa.asset_id,a.portable_id FROM db1.container_asset ca JOIN db1.space_asset sa ON ca.space_asset_id=sa.id JOIN db1.asset a ON sa.asset_id=a.id WHERE ca.container_id=? ORDER BY ca.list_order,ca.id'
        )
        .all(id)
      if (request.operation === 'write-tracks') {
        const sourceId =
          request.existingOnly && request.sourcePlaylistId !== 1
            ? rows.find(
                (row) =>
                  getPlaylistNumericId({ id: seratoRootListId(Number(row.id)) }) ===
                    request.sourcePlaylistId && !row.smart
              )?.id
            : undefined
        let order =
          Number(
            db
              .prepare('SELECT MAX(list_order) AS n FROM db1.container_asset WHERE container_id=?')
              .get(id)?.n
          ) || 0
        const present = new Set(entries.map((e) => Number(e.asset_id)))
        const volume = path.parse(path.resolve(file)).root
        const device = statSync(file).dev
        summary.addedCount = summary.skippedDuplicateCount = 0
        const metadata = new Map(request.trackMetadata?.map((m) => [m.storedPath, m]))
        for (const input of request.trackPaths || []) {
          const { stored, stat } = resolveLocalTrack(file, device, input)
          const pid = path.relative(volume, stored).split(path.sep).join('/')
          let asset = db
            .prepare('SELECT id FROM db1.asset WHERE portable_id=? COLLATE NOCASE')
            .get(pid)?.id
          if (asset === undefined) {
            if (request.existingOnly) throw changed()
            const meta = metadata.get(input)
            asset = db
              .prepare(
                "INSERT INTO db1.asset(revision,portable_id,file_name,file_size,type,format,name,artist,album,genre,key,bpm,length_ms) VALUES(?,?,?,?,'audio',?,?,?,?,?,?,?,?)"
              )
              .run(
                rev,
                pid,
                path.basename(stored),
                stat.size,
                path.extname(stored).slice(1).toLowerCase(),
                meta?.title || path.basename(stored, path.extname(stored)),
                meta?.artist ?? '',
                meta?.album ?? '',
                meta?.genre ?? '',
                meta?.key ?? '',
                meta?.bpm ?? null,
                meta?.durationSec ? Math.round(meta.durationSec * 1000) : null
              ).lastInsertRowid
          }
          if (
            sourceId !== undefined &&
            !db
              .prepare(
                'SELECT 1 FROM db1.container_asset ca JOIN db1.space_asset sa ON sa.id=ca.space_asset_id WHERE ca.container_id=? AND sa.asset_id=?'
              )
              .get(sourceId, asset)
          )
            throw changed()
          if (present.has(Number(asset))) {
            summary.skippedDuplicateCount++
            continue
          }
          db.prepare(
            'INSERT INTO db1.space_asset(space_id,asset_id) VALUES(?,?) ON CONFLICT(asset_id,space_id) DO NOTHING'
          ).run(root.space, asset)
          db.prepare(
            'INSERT INTO db1.container_asset(revision,container_id,space_asset_id,list_order) SELECT ?,?,id,? FROM db1.space_asset WHERE asset_id=? AND space_id=?'
          ).run(rev, id, ++order, asset, root.space)
          summary.addedCount++
          present.add(Number(asset))
        }
      } else {
        const playlist = getPlaylistNumericId({ id: seratoRootListId(id) })
        const keys = new Set(request.rowKeys)
        if (!keys.size) throw changed()
        const byKey = new Map(
          entries.map((row, index) => [
            `${seratoRootTrackId(Number(row.asset_id))}:${playlist}:${index}`,
            row
          ])
        )
        const chosen = [...keys].map((key) => {
          const row = byKey.get(key)
          if (!row) throw changed()
          return row
        })
        if (request.operation === 'remove-tracks') {
          const del = db.prepare('DELETE FROM db1.container_asset WHERE id=?')
          for (const row of chosen) del.run(row.id)
          summary.removedCount = chosen.length
        } else if (request.operation === 'reorder-tracks') {
          const selected = new Set(chosen.map((e) => e.id))
          const at = Math.max(0, Math.min(entries.length, request.targetIndex || 0))
          const ordered = entries.filter((e) => !selected.has(e.id))
          ordered.splice(
            entries.slice(0, at).filter((e) => !selected.has(e.id)).length,
            0,
            ...chosen
          )
          const set = db.prepare(
            'UPDATE db1.container_asset SET revision=?,list_order=? WHERE id=?'
          )
          ordered.forEach((row, i) => set.run(rev, i + 1, row.id))
        } else throw changed()
      }
    }
    db.prepare('UPDATE db1.space SET revision=? WHERE id=?').run(rev, root.space)
    db.exec('COMMIT')
    return summary
  } finally {
    try {
      if (db.isTransaction) db.exec('ROLLBACK')
      for (const schema of restoreWal) db.prepare('PRAGMA ' + schema + '.journal_mode=WAL').get()
    } finally {
      db.close()
    }
  }
}
