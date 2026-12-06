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

type GridUpdate = { itemId: string; revision: string }

function readPinnedGrid(infoJson: unknown) {
  try {
    return readStudioSourceGrid(JSON.parse(String(infoJson ?? '{}'))?.studioSourceGrid)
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
        canonicalGrid: { ...projection, ...grid, filePath: item.filePath },
        ...(cached?.songStructure &&
        latest &&
        studioSourceGridRevision(grid) === studioSourceGridRevision(latest)
          ? { studioSongStructure: cached.songStructure }
          : {}),
        ...(availableGrid ? { availableGrid } : {})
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
  const byId = new Map(changes.map(({ itemId, revision }) => [itemId, revision]))
  const items = listMixtapeItemsByItemIds(playlistId, [...byId.keys()])
  if (items.length !== changes.length) return false
  const latest = await loadSharedSongGridDefinitions(items.map(({ filePath }) => filePath))
  const updates: StudioSourceGrid[] = []
  for (const item of items) {
    const grid = readStudioSourceGrid(latest.get(item.filePath))
    if (!grid || byId.get(item.id) !== studioSourceGridRevision(grid)) return false
    updates.push(grid)
  }
  const update = db.prepare(
    `UPDATE mixtape_items SET info_json = json_set(COALESCE(info_json, '{}'), '$.studioSourceGrid', json(?))
     WHERE playlist_uuid = ? AND id = ? AND file_path = ?`
  )
  return db.transaction(() => {
    const current = listMixtapeItemsByItemIds(playlistId, [...byId.keys()])
    const currentPaths = new Map(current.map(({ id, filePath }) => [id, filePath]))
    if (items.some(({ id, filePath }) => currentPaths.get(id) !== filePath)) return false
    for (const [index, item] of items.entries()) {
      update.run(JSON.stringify(updates[index]), playlistId, item.id, item.filePath)
    }
    return true
  })()
}
