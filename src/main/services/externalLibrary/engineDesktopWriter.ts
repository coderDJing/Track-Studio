import { enginePlaylistStructure } from './enginePlaylistStructure'
import { engineSmartlistMembers, smartPrefix } from './engineSmartlists'
import type { WaveformSurfaceData } from '../../../shared/waveformSurfaceCache'
import path from 'node:path'
import { mkdir, stat } from 'node:fs/promises'
import { assertEngineClosed } from './engineDesktopPresence'
import type { DatabaseSync } from 'node:sqlite'
import type { ExternalPlaylistMutationRequest } from '../../../shared/externalLibrary'
import type {
  ExternalLibraryMutationResponse,
  ExternalTrackMetadata
} from '../../../shared/externalLibrary'
import { getPlaylistNumericId } from './browserAdapter'
import { normalizeCamelotKey } from '../../../shared/keyDisplay'
import {
  finishRekordboxStorageWrite,
  releaseStagedAudio,
  stageRekordboxAudio
} from '../rekordboxDesktopLibrary/storedAudio'
import {
  enginePlaylists,
  engineEntities,
  enginePerformanceTable,
  engineKeys,
  engineRoot,
  orderedEngineRows,
  withEngineDb
} from './engineDesktop'
import { encodeEngineCues, encodeEngineBeatGrid, encodeEngineOverview } from './enginePerformance'
import { mainFilePathKey } from '../../filePathComparison'

type Request = ExternalPlaylistMutationRequest & {
  sourcePlaylistId?: number
  storageDir?: string
  returnStoredPaths?: boolean
  syncMixCues?: boolean
}
type Summary = Omit<ExternalLibraryMutationResponse['summary'], 'errorMessage'>
function mutateTree(db: DatabaseSync, request: Request): Summary {
  const rows = enginePlaylists(db)
  const source = rows.find((row) => String(row.id) === request.externalId)
  const parent = rows.find((row) => String(row.id) === request.parentExternalId)
  if (request.parentExternalId && !parent) throw new Error('目标歌单已变化。')
  const parentId = parent?.id || 0
  const name = request.name?.trim()
  if (request.operation === 'create-folder' || request.operation === 'create-playlist') {
    if (!name) throw new Error('请输入歌单名称。')
    const result = db
      .prepare(
        'INSERT INTO Playlist(title,parentListId,isPersisted,nextListId,lastEditTime,isExplicitlyExported) VALUES(?,?,1,0,unixepoch(),0)'
      )
      .run(name, parentId)
    return {
      externalId: String(result.lastInsertRowid),
      parentExternalId: request.parentExternalId
    }
  }
  if (!source) throw new Error('歌单已变化，请刷新后重试。')
  const structure = enginePlaylistStructure(db, rows, source.id)
  if (request.operation === 'rename') {
    if (!name) throw new Error('请输入歌单名称。')
    db.prepare('UPDATE Playlist SET title=?,lastEditTime=unixepoch() WHERE id=?').run(
      name,
      source.id
    )
  } else if (request.operation === 'delete') {
    const descendants = [String(source.id)]
    for (const id of descendants) {
      for (const child of structure.children.get(Number(id)) || []) {
        if (child.startsWith(smartPrefix))
          throw new Error('此歌单包含智能歌单，请先在 Engine DJ 中移动智能歌单。')
        descendants.push(child)
      }
    }
    const siblings = structure.children.get(source.parent)!
    siblings.splice(siblings.indexOf(String(source.id)), 1)
    db.prepare('DELETE FROM Playlist WHERE id=?').run(source.id)
    structure.updateLinks()
    return {}
  } else if (request.operation === 'move') {
    const parents = new Map(rows.map((r) => [r.id, r.parent]))
    const seen = new Set([source.id])
    for (let id = parentId; id; id = parents.get(id) || 0) {
      if (seen.has(id)) throw new Error('不能把歌单移到自身或子歌单中。')
      seen.add(id)
    }
    const lists = new Map<number, string[]>()
    for (const id of new Set([source.parent, parentId])) {
      const siblings = (structure.children.get(id) || []).filter(
        (item) => item !== String(source.id)
      )
      lists.set(id, siblings)
      structure.children.set(id, siblings)
      db.prepare('UPDATE Playlist SET nextListId=-id WHERE parentListId=?').run(id)
    }
    const target = lists.get(parentId)!
    target.splice(Math.max(0, (request.seq || 1) - 1), 0, String(source.id))
    db.prepare('UPDATE Playlist SET parentListId=?,lastEditTime=unixepoch() WHERE id=?').run(
      parentId,
      source.id
    )
    const update = db.prepare('UPDATE Playlist SET nextListId=? WHERE id=?')
    for (const siblings of lists.values()) {
      const ids = siblings.filter((id) => !id.startsWith(smartPrefix)).map(Number)
      ids.forEach((id, i) => update.run(ids[i + 1] || 0, id))
    }
  } else throw new Error('不支持此 Engine DJ 操作。')
  structure.updateLinks()
  return { externalId: String(source.id) }
}

async function prepareAudio(
  file: string,
  meta?: ExternalTrackMetadata,
  overview?: WaveformSurfaceData
) {
  if (!path.isAbsolute(file)) throw new Error('音频路径无效。')
  const info = await stat(file)
  if (!info.isFile()) throw new Error('音频文件不存在。')
  const { parseFile } = await import('music-metadata')
  const { format, common } = await parseFile(file, { duration: true, skipCovers: true })
  const duration = format.duration || meta?.durationSec || 0
  return {
    overview,
    size: info.size,
    rate: format.sampleRate || 0,
    samples: format.numberOfSamples || Math.round(duration * (format.sampleRate || 0)),
    duration,
    bitrate: Math.round((format.bitrate || 0) / 1000) || meta?.bitrate || 0,
    title: meta?.title || common.title || path.basename(file, path.extname(file)),
    artist: meta?.artist || common.artist || '',
    album: meta?.album || common.album || '',
    genre: meta?.genre || common.genre?.[0] || '',
    bpm: meta?.bpm || common.bpm || null,
    key: engineKeys.findIndex(
      (key) => normalizeCamelotKey(key) === normalizeCamelotKey(meta?.key || common.key || '')
    ),
    meta
  }
}
type Audio = Awaited<ReturnType<typeof prepareAudio>>
function syncTrackPerformance(db: DatabaseSync, trackId: number, file: string, audio: Audio) {
  let mappedMemoryCueCount = 0
  if (
    audio.overview ||
    audio.meta?.beatGridMap ||
    audio.meta?.hotCues?.length ||
    audio.meta?.memoryCues?.length
  ) {
    if (!audio.rate) throw new Error('无法读取采样率，无法保存 Engine DJ 标记。')
    const major = Number(
      db.prepare('SELECT schemaVersionMajor FROM Information').get()?.schemaVersionMajor
    )
    const data = encodeEngineCues(
      audio.meta || { storedPath: file },
      audio.rate,
      audio.samples,
      audio.key,
      major
    )
    const { table, key } = enginePerformanceTable(db)
    mappedMemoryCueCount = data.mappedMemoryCueCount
    db.prepare(`UPDATE ${table} SET trackData=?,quickCues=?,loops=? WHERE ${key}=?`).run(
      data.trackData,
      data.quickCues,
      data.loops,
      trackId
    )
    if (audio.meta?.beatGridMap) {
      const blob = encodeEngineBeatGrid(audio.meta.beatGridMap, audio.rate, audio.samples)
      db.prepare(`UPDATE ${table} SET beatData=? WHERE ${key}=?`).run(blob, trackId)
      db.prepare('UPDATE Track SET bpmAnalyzed=? WHERE id=?').run(
        audio.meta.beatGridMap.clips[0].bpm,
        trackId
      )
    }
    if (audio.overview)
      db.prepare(`UPDATE ${table} SET overviewWaveFormData=? WHERE ${key}=?`).run(
        encodeEngineOverview(audio.overview, audio.samples),
        trackId
      )
  }
  return mappedMemoryCueCount
}

function insertTrack(db: DatabaseSync, root: string, file: string, audio: Audio) {
  const stored = path.relative(root, file).split(path.sep).join('/')
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO Track(path,filename,title,artist,album,genre,length,bpm,key,bitrate,fileBytes,fileType,dateAdded,dateCreated,isAvailable,isAnalyzed,isMetadataImported)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,unixepoch(),unixepoch(),1,0,1)`
    )
    .run(
      stored,
      path.basename(file),
      audio.title,
      audio.artist,
      audio.album,
      audio.genre,
      Math.round(audio.duration),
      audio.bpm,
      audio.key < 0 ? null : audio.key,
      audio.bitrate,
      audio.size,
      path.extname(file).slice(1).toLowerCase()
    )
  const trackId = Number(lastInsertRowid)
  const mappedMemoryCueCount = syncTrackPerformance(db, trackId, file, audio)
  return { id: trackId, mappedMemoryCueCount }
}

function mutateEntries(db: DatabaseSync, request: Request, prepared: Map<string, Audio>): Summary {
  const listId = Number(request.externalId)
  if (!db.prepare('SELECT id FROM Playlist WHERE id=?').get(listId))
    throw new Error('歌单已变化，请刷新后重试。')
  const entries = orderedEngineRows(engineEntities(db, listId))
  const summary: Summary = { externalId: String(listId) }
  if (request.operation === 'write-tracks') {
    const uuid = String(db.prepare('SELECT uuid FROM Information').get()?.uuid)
    const root = engineRoot(request.sourcePath)
    const byPath = new Map<string, number>()
    for (const row of db.prepare('SELECT id,path FROM Track WHERE path IS NOT NULL').iterate()) {
      byPath.set(mainFilePathKey(path.resolve(root, String(row.path))), Number(row.id))
    }
    let allowed: Set<number | null> | undefined
    if (request.sourcePlaylistId !== undefined && request.sourcePlaylistId !== 1) {
      const source = enginePlaylists(db).find(
        (r) => getPlaylistNumericId({ id: String(r.id) }) === request.sourcePlaylistId
      )
      if (source) allowed = new Set(engineEntities(db, source.id).map((e) => e.localId))
      else {
        const smart =
          db.prepare("SELECT 1 FROM sqlite_master WHERE name='Smartlist' AND type='table'").get() &&
          db
            .prepare('SELECT listUuid FROM Smartlist')
            .all()
            .find(
              (row) =>
                getPlaylistNumericId({ id: smartPrefix + row.listUuid }) ===
                request.sourcePlaylistId
            )
        if (!smart) throw new Error('来源歌单已变化。')
        allowed = new Set(engineSmartlistMembers(db, root, String(smart.listUuid)).map(Number))
      }
    }
    const existing = new Set(entries.map((e) => e.localId))
    let tail = entries.at(-1)?.id
    let added = 0,
      skipped = 0
    for (const file of request.trackPaths || []) {
      const key = mainFilePathKey(file)
      let id = byPath.get(key)
      if (request.sourcePlaylistId !== undefined && (!id || (allowed && !allowed.has(id))))
        throw new Error('来源歌单的曲目已变化。')
      if (!id) {
        const audio = prepared.get(key)
        if (!audio) throw new Error('找不到待导入音频。')
        const inserted = insertTrack(db, root, file, audio)
        id = inserted.id
        if (inserted.mappedMemoryCueCount)
          summary.mappedMemoryCueCount =
            (summary.mappedMemoryCueCount || 0) + inserted.mappedMemoryCueCount
        byPath.set(key, id)
      } else if (request.syncMixCues) {
        const audio = prepared.get(key)
        if (audio) {
          const mapped = syncTrackPerformance(db, id, file, audio)
          if (mapped) summary.mappedMemoryCueCount = (summary.mappedMemoryCueCount || 0) + mapped
        }
      }
      if (existing.has(id)) {
        skipped++
        continue
      }
      const result = db
        .prepare(
          'INSERT INTO PlaylistEntity(listId,trackId,databaseUuid,nextEntityId,membershipReference) VALUES(?,?,?,0,0)'
        )
        .run(listId, id, uuid)
      if (tail)
        db.prepare('UPDATE PlaylistEntity SET nextEntityId=? WHERE id=?').run(
          result.lastInsertRowid,
          tail
        )
      tail = Number(result.lastInsertRowid)
      existing.add(id)
      added++
    }
    summary.addedCount = added
    summary.skippedDuplicateCount = skipped
  } else {
    const playlistId = getPlaylistNumericId({ id: String(listId) })
    const keys = new Set(request.rowKeys || [])
    const selected = entries.filter((row, i) => keys.has(`${row.localId}:${playlistId}:${i}`))
    if (!selected.length || selected.length !== keys.size)
      throw new Error('曲目顺序已变化，请刷新后重试。')
    if (request.operation === 'remove-tracks') {
      const remove = db.prepare('DELETE FROM PlaylistEntity WHERE id=?')
      selected.forEach((e) => remove.run(e.id))
      summary.removedCount = selected.length
    } else {
      const selectedIds = new Set(selected.map((e) => e.id))
      const index = Math.max(0, Math.min(request.targetIndex || 0, entries.length))
      const offset = entries.slice(0, index).filter((e) => !selectedIds.has(e.id)).length
      const ordered = entries.filter((e) => !selectedIds.has(e.id))
      ordered.splice(offset, 0, ...selected)
      const update = db.prepare('UPDATE PlaylistEntity SET nextEntityId=? WHERE id=?')
      ordered.forEach((e, i) => update.run(ordered[i + 1]?.id || 0, e.id))
    }
  }
  db.prepare('UPDATE Playlist SET lastEditTime=unixepoch() WHERE id=?').run(listId)
  return summary
}

export async function mutateEngineDesktop(
  request: Request,
  loadOverview?: (source: string) => Promise<WaveformSurfaceData>
) {
  await assertEngineClosed()
  if (request.operation === 'write-tracks' && request.sourcePlaylistId === undefined) {
    if (!request.storageDir || !path.isAbsolute(request.storageDir))
      throw new Error('请选择 Engine DJ 曲目存放目录。')
    const metadata = new Map(request.trackMetadata?.map((m) => [mainFilePathKey(m.storedPath), m]))
    const root = engineRoot(request.sourcePath)
    const existingPaths = withEngineDb(request.sourcePath, false, (db) => {
      if (!db.prepare('SELECT id FROM Playlist WHERE id=?').get(Number(request.externalId)))
        throw new Error('歌单已变化，请刷新后重试。')
      return new Set(
        db
          .prepare('SELECT path FROM Track WHERE path IS NOT NULL')
          .all()
          .map((row) => mainFilePathKey(path.resolve(root, String(row.path))))
      )
    })
    const sources = request.trackPaths ?? []
    if (sources.some((file) => !path.isAbsolute(file))) throw new Error('音频路径无效。')
    const prepared = new Map<string, Audio>()
    const files: string[] = []
    const copiesBySource = new Map<string, string>()
    await mkdir(request.storageDir, { recursive: true })
    let summary: Summary
    try {
      for (const source of sources) {
        const sourceKey = mainFilePathKey(source)
        const previous = copiesBySource.get(sourceKey)
        if (previous) {
          files.push(previous)
          continue
        }
        const file = await stageRekordboxAudio(source, request.storageDir)
        copiesBySource.set(sourceKey, file)
        files.push(file)
        const key = mainFilePathKey(file)
        if ((!existingPaths.has(key) || request.syncMixCues) && !prepared.has(key))
          prepared.set(
            key,
            await prepareAudio(
              file,
              metadata.get(sourceKey),
              existingPaths.has(key) ? undefined : await loadOverview?.(source)
            )
          )
      }
      await assertEngineClosed()
      summary = withEngineDb(request.sourcePath, true, (db) =>
        mutateEntries(db, { ...request, trackPaths: files }, prepared)
      )
    } catch (error) {
      const remaining = await releaseStagedAudio([...copiesBySource.values()])
      if (remaining.length) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`${message}。无法清理本次复制的文件：${remaining.join('、')}`, {
          cause: error
        })
      }
      throw error
    }
    await finishRekordboxStorageWrite([...copiesBySource.values()])
    if (request.returnStoredPaths) summary.storedPaths = files
    return summary
  }
  return withEngineDb(request.sourcePath, true, (db) =>
    ['write-tracks', 'reorder-tracks', 'remove-tracks'].includes(request.operation)
      ? mutateEntries(db, request, new Map())
      : mutateTree(db, request)
  )
}
