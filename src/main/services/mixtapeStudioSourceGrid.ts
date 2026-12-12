import { getLibraryDb } from '../libraryDb'
import { mainFilePathKey } from '../filePathComparison'
import { listMixtapeItems, listMixtapeItemsByItemIds, type MixtapeItemRecord } from '../mixtapeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import {
  readStudioSourceGrid,
  studioSourceGridRevision,
  type StudioSourceGrid
} from '../../shared/mixtapeStudioSourceGrid'
import { projectSongBeatGridMapV2ToFixedGrid } from '../../shared/songBeatGridMapV2'
import { loadSharedSongGridDefinitions, type SharedSongGridDefinition } from './sharedSongGrid'

type GridUpdate = {
  itemId: string
  filePath: string
  expected: string
  revision: string
  action: 'library' | 'reset' | 'edit'
  grid?: unknown
}

export function parseStudioGridUpdates(values: unknown[]) {
  const changes: GridUpdate[] = []
  for (const value of values) {
    if (!value || typeof value !== 'object') return []
    const { itemId, filePath, expected, revision, action, grid } = value as Partial<GridUpdate>
    if (
      typeof itemId !== 'string' ||
      !itemId ||
      typeof filePath !== 'string' ||
      !filePath ||
      typeof expected !== 'string' ||
      !expected ||
      typeof revision !== 'string' ||
      !revision ||
      (action !== 'library' && action !== 'reset' && action !== 'edit')
    )
      return []
    changes.push({ itemId, filePath, expected, revision, action, grid })
  }
  return changes
}

function readPinnedGrid(infoJson: unknown, field = 'studioSourceGrid') {
  try {
    return readStudioSourceGrid(JSON.parse(String(infoJson ?? '{}'))?.[field])
  } catch {
    return null
  }
}

export function attachStudioSourceGrids(
  playlistId: string,
  items: MixtapeItemRecord[],
  libraryGrids: ReadonlyMap<string, SharedSongGridDefinition>,
  persistInitial: boolean
) {
  const db = getLibraryDb()
  const read = db?.prepare(
    'SELECT file_path, info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ?'
  )
  const update =
    persistInitial &&
    db?.prepare(
      `UPDATE mixtape_items SET info_json = json_set(COALESCE(info_json, '{}'), '$.studioSourceGrid', json(?))
     WHERE playlist_uuid = ? AND id = ?`
    )
  // Fetch the current row after asynchronous library reads. Concurrent apply or rename may have changed it.
  const attach = () =>
    items.map((item) => {
      const current = read?.get(playlistId, item.id)
      if (
        typeof current?.file_path !== 'string' ||
        mainFilePathKey(current.file_path) !== mainFilePathKey(item.filePath)
      )
        return item
      const cached = libraryGrids.get(item.filePath)
      const latest = readStudioSourceGrid(cached)
      let pinned = readPinnedGrid(current.info_json)
      if (!pinned && latest && update) {
        update.run(JSON.stringify(latest), playlistId, item.id)
        pinned = latest
      }
      const grid = pinned ?? latest
      if (!grid) return item
      const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)
      const availableGrid =
        pinned && latest && studioSourceGridRevision(pinned) !== studioSourceGridRevision(latest)
          ? latest
          : undefined
      return {
        ...item,
        studioGridPinned: !!pinned,
        originalSourceGrid:
          readPinnedGrid(current.info_json, 'studioOriginalSourceGrid') ?? undefined,
        canonicalGrid: { ...projection, ...grid, filePath: item.filePath },
        ...(cached?.songStructure &&
        latest &&
        studioSourceGridRevision(grid) === studioSourceGridRevision(latest)
          ? { studioSongStructure: cached.songStructure }
          : {}),
        ...(availableGrid ? { availableGrid, availableStructure: cached?.songStructure } : {})
      }
    })
  return db && persistInitial ? db.transaction(attach)() : attach()
}

export function pinFirstStudioSourceGrids(
  playlistId: string,
  libraryGrids: ReadonlyMap<string, SharedSongGridDefinition>
) {
  if (!libraryGrids.size) return
  const items = listMixtapeItems(playlistId).filter(({ filePath }) => libraryGrids.has(filePath))
  attachStudioSourceGrids(playlistId, items, libraryGrids, true)
}

export async function applyStudioSourceGridUpdates(playlistId: string, changes: GridUpdate[]) {
  const db = getLibraryDb()
  if (!db || !isMixtapeStudioProject(playlistId))
    throw new Error('MIXTAPE_STUDIO_PROJECT_UNAVAILABLE')
  const byId = new Map(changes.map((change) => [change.itemId, change]))
  if (!changes.length || byId.size !== changes.length) return false
  const items = listMixtapeItemsByItemIds(playlistId, [...byId.keys()])
  if (
    items.length !== changes.length ||
    items.some(
      (item) =>
        mainFilePathKey(item.filePath) !== mainFilePathKey(byId.get(item.id)?.filePath ?? '')
    )
  )
    return false
  const latest = await loadSharedSongGridDefinitions(items.map((item) => item.filePath))
  const read = db.prepare(
    'SELECT info_json FROM mixtape_items WHERE playlist_uuid = ? AND id = ? AND file_path = ?'
  )
  const update = db.prepare(
    `UPDATE mixtape_items SET info_json = json_set(info_json, '$.studioSourceGrid', json(?),
      '$.studioOriginalSourceGrid', json(?), '$.originalBpm', ?, '$.gridBaseBpm', ?)
     WHERE playlist_uuid = ? AND id = ? AND file_path = ?`
  )
  return db.transaction(() => {
    const plans: {
      change: GridUpdate
      grid: StudioSourceGrid
      original: StudioSourceGrid
      bpm: number
    }[] = []
    // Recheck every pin after the async library lookup before touching any row.
    for (const item of items) {
      const change = { ...byId.get(item.id)!, filePath: item.filePath }
      const row = read.get(playlistId, change.itemId, change.filePath)
      const pinned = readPinnedGrid(row?.info_json)
      if (!pinned || studioSourceGridRevision(pinned) !== change.expected) return false
      const original = readPinnedGrid(row?.info_json, 'studioOriginalSourceGrid') ?? pinned
      const grid =
        change.action === 'reset'
          ? original
          : readStudioSourceGrid(
              change.action === 'library' ? latest.get(change.filePath) : change.grid
            )
      if (
        !grid ||
        studioSourceGridRevision(grid) !== change.revision ||
        change.expected === change.revision
      )
        return false
      const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)
      if (!projection) return false
      plans.push({ change, grid, original, bpm: projection.bpm })
    }
    for (const { change, grid, original, bpm } of plans) {
      const result = update.run(
        JSON.stringify(grid),
        JSON.stringify(original),
        bpm,
        bpm,
        playlistId,
        change.itemId,
        change.filePath
      )
      if (result.changes !== 1) throw new Error('MIXTAPE_SOURCE_GRID_CHANGED')
    }
    return attachStudioSourceGrids(
      playlistId,
      listMixtapeItemsByItemIds(playlistId, [...byId.keys()]),
      latest,
      false
    )
  })()
}
