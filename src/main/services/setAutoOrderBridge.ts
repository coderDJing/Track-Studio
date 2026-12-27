import path from 'node:path'
import { stat } from 'node:fs/promises'
import { v4 as uuidV4 } from 'uuid'
import type { ISongInfo } from '../../types/globals'
import type {
  SetAutoOrderSequence,
  SetAutoOrderSong,
  SetAutoOrderUndo,
  SetAutoOrderView
} from '../../shared/setAutoOrder'
import type { SetBridgePlan } from '../../shared/setAutoOrderBridge'
import type { SetOrderBlock } from '../../shared/setOrderBlocks'
import type { SetCueAnswer } from '../../shared/setCueSelection'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import {
  appendSetItems,
  listSetItemsByPlaylist,
  readStoredSetOrderBlocks,
  removeSetItemsByIds,
  reorderSetPlaylistItems,
  storeSetOrderBlocks
} from '../setListDb'
import { buildSetAnalysisSnapshot } from './setAnalysisSnapshot'
import { prepareSetCueImport } from './setCueImport'
import { readSetCues } from './setItemCues'
import store from '../store'

type Project = (song: ISongInfo, id: string) => SetAutoOrderSong
type Source = {
  track: SetAutoOrderSong
  filePath: string
  playlistUuid: string
  relative: string
  size?: number
  mtimeMs?: number
}
export type BridgeSources = Map<string, Source>

export function setCandidates(
  songs: SetAutoOrderSong[],
  paths: Map<string, string>,
  excludedIds: string[]
) {
  const seen = new Set(excludedIds.map((id) => paths.get(id)))
  return songs.filter((song) => {
    const key = paths.get(song.setItemId)
    if (!key || seen.has(key) || song.fileMissing || song.neteasePendingDownload) return false
    seen.add(key)
    return true
  })
}

export async function curatedCandidates(
  paths: Set<string>,
  project: Project,
  canceled: () => boolean
) {
  const { default: engine } = await import('./globalSongSearch')
  const sources: BridgeSources = new Map()
  const database = getLibraryDb()
  for (const playlist of engine.getManagedSongLists()) {
    if (playlist.libraryName !== 'CuratedLibrary') continue
    if (canceled() || getLibraryDb() !== database) return null
    const songs = await engine.readManagedSongList(playlist)
    if (canceled() || getLibraryDb() !== database) return null
    for (const song of songs) {
      const key = mainFilePathKey(song.filePath)
      if (!key || paths.has(key) || song.fileMissing || song.neteasePendingDownload) continue
      paths.add(key)
      const id = uuidV4()
      sources.set(id, {
        track: project(song, id),
        filePath: song.filePath,
        playlistUuid: playlist.uuid,
        relative: playlist.relPath
      })
    }
  }
  return sources
}

// Only keep proposed tracks in main. The renderer never supplies paths to append.
export async function bindSources(plan: SetBridgePlan, sources: BridgeSources) {
  const chosen: BridgeSources = new Map()
  for (const slot of plan.slots) {
    for (const id of [slot.id, ...slot.alternatives]) {
      const source = sources.get(id)
      if (!source) return null
      const file = await stat(source.filePath).catch(() => null)
      if (!file?.isFile()) return null
      chosen.set(id, { ...source, size: file.size, mtimeMs: file.mtimeMs })
    }
  }
  return chosen
}

export async function bridgeSourceUnchanged(source: Source) {
  const file = await stat(source.filePath).catch(() => null)
  return !!file?.isFile() && file.size === source.size && file.mtimeMs === source.mtimeMs
}

export async function prepareBridgeItems(
  sources: Source[],
  project: Project,
  answer?: SetCueAnswer
) {
  const { default: engine } = await import('./globalSongSearch')
  // Read the same canonical analysis fields as the preview. A raw cache row
  // can still have stale key and beat grid fields which the scan discards.
  const database = getLibraryDb()
  const requested = new Set(sources.map((source) => source.playlistUuid))
  const scans = new Map<string, Map<string, ISongInfo>>()
  for (const list of engine.getManagedSongLists()) {
    if (!requested.has(list.uuid) || list.libraryName !== 'CuratedLibrary') continue
    const scanned = await engine.readManagedSongList(list)
    if (database !== getLibraryDb()) return { status: 'conflict' } as const
    scans.set(list.uuid, new Map(scanned.map((song) => [mainFilePathKey(song.filePath), song])))
  }
  const songs: ISongInfo[] = []
  for (const source of sources) {
    const { filePath, track } = source
    const current = scans.get(source.playlistUuid)?.get(mainFilePathKey(filePath))
    if (
      !current ||
      !(await bridgeSourceUnchanged(source)) ||
      JSON.stringify(project(current, track.setItemId)) !== JSON.stringify(track)
    ) {
      return { status: 'conflict' } as const
    }
    songs.push(current)
  }
  const lists = new Map(engine.getManagedSongLists().map((list) => [list.uuid, list]))
  for (const source of sources) {
    const list = lists.get(source.playlistUuid)
    if (
      !list ||
      list.libraryName !== 'CuratedLibrary' ||
      list.relPath !== source.relative ||
      !path.isAbsolute(source.filePath)
    )
      return { status: 'conflict' } as const
    const file = path.relative(list.absPath, source.filePath)
    if (!file || path.isAbsolute(file) || file === '..' || file.startsWith('..' + path.sep))
      return { status: 'conflict' } as const
  }
  const selection = prepareSetCueImport(songs, answer)
  if (selection.status === 'choose-cues') return selection
  return {
    status: 'ready',
    items: sources.map((source, index) => ({
      previewId: source.track.setItemId,
      filePath: source.filePath,
      originPlaylistUuid: source.playlistUuid,
      originPathSnapshot: source.relative.split(path.sep).join('/'),
      analysis: buildSetAnalysisSnapshot(selection.songs[index])
    }))
  } as const
}

type BridgeItems = Extract<
  Awaited<ReturnType<typeof prepareBridgeItems>>,
  { status: 'ready' }
>['items']
export type BridgeReceipt = {
  databaseDir: string
  undo: SetAutoOrderUndo
  added: string[]
  signature: string
}

const signature = (uuid: string, added: string[]) => {
  const ids = new Set(added)
  return JSON.stringify([
    listSetItemsByPlaylist(uuid, { requireComplete: true }).map((item) => [
      item.id,
      item.filePath,
      ids.has(item.id) ? readSetCues(item.analysisJson) : null
    ]),
    readStoredSetOrderBlocks(uuid)
  ])
}

export function writeBridge(
  uuid: string,
  items: BridgeItems,
  order: SetAutoOrderSequence,
  blocks: SetOrderBlock[],
  nextBlocks: SetOrderBlock[],
  view?: SetAutoOrderView
): BridgeReceipt {
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  return db
    .transaction(() => {
      const inserted = appendSetItems(uuid, items)
      if (inserted.length !== items.length) throw new Error('SET bridge insert failed')
      const added = inserted.map((item) => item.id)
      const mapping = new Map(items.map((item, i) => [item.previewId, added[i]]))
      const resolveId = (id: string) => mapping.get(id) ?? id
      const orderedIds = order.orderedIds.map(resolveId)
      if (
        !reorderSetPlaylistItems(
          uuid,
          orderedIds,
          [...order.previousIds, ...added],
          view && { ...view, rowKey: resolveId(view.rowKey) }
        )
      )
        throw new Error('SET bridge reorder failed')
      // 临时搭桥 ID 不能写入锁块，曲序、锁块和撤销回执必须引用同一批真实条目。
      const orderedBlocks = nextBlocks.map(({ id, itemIds }) => ({
        id,
        itemIds: itemIds.map(resolveId)
      }))
      storeSetOrderBlocks(uuid, orderedBlocks)
      return {
        databaseDir: store.databaseDir,
        undo: {
          receiptId: uuidV4(),
          previousIds: order.previousIds,
          orderedIds,
          previousBlocks: blocks,
          orderedBlocks
        },
        added,
        signature: signature(uuid, added)
      }
    })
    .immediate()
}

export function undoBridge(uuid: string, receipt: BridgeReceipt, view?: SetAutoOrderView) {
  const db = getLibraryDb()
  if (!db) throw new Error('SET database unavailable')
  return db
    .transaction(() => {
      if (
        receipt.databaseDir !== store.databaseDir ||
        signature(uuid, receipt.added) !== receipt.signature
      )
        return false
      const added = new Set(receipt.added)
      const remaining = receipt.undo.orderedIds.filter((id) => !added.has(id))
      if (
        removeSetItemsByIds(receipt.added) !== receipt.added.length ||
        !reorderSetPlaylistItems(uuid, receipt.undo.previousIds, remaining, view)
      )
        throw new Error('SET bridge undo failed')
      storeSetOrderBlocks(uuid, receipt.undo.previousBlocks)
      return true
    })
    .immediate()
}
