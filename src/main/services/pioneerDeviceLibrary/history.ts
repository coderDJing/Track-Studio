import { stat } from 'node:fs/promises'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode } from '../../../types/globals'
import {
  getPioneerHistoryId,
  PIONEER_HISTORY_ROOT_ID,
  type PioneerHistoryImportRequest,
  type PioneerHistoryImportResult
} from '../../../shared/pioneerUsbHistory'
import {
  appendSetCustodyItems,
  SetCustodyDestinationUnavailableError,
  type SetCustodyProgress
} from '../appendSetCustodyItems'
import { attachPioneerPlaylistRuntime, loadPioneerPlaylistTracksByDrivePath } from './tree'
import type { PioneerHistorySession } from './types'
import { hashPioneerHistoryEntries } from './usbHistoryWrite'
import { withPioneerUsbRead } from './usbWrite'

export function addPioneerHistoryToTree(
  nodes: IPioneerPlaylistTreeNode[],
  sessions: PioneerHistorySession[]
): IPioneerPlaylistTreeNode[] {
  const children = sessions
    .filter(({ id }) => Number.isInteger(id) && id > 0 && id <= 0xffffffff)
    .map(({ id, name }, order) => ({
      id: PIONEER_HISTORY_ROOT_ID + id,
      parentId: PIONEER_HISTORY_ROOT_ID,
      name: name.trim(),
      isFolder: false,
      isHistory: true,
      order,
      sortOrder: order
    }))
  if (!children.length) return nodes
  const history: IPioneerPlaylistTreeNode = {
    id: PIONEER_HISTORY_ROOT_ID,
    parentId: 0,
    name: 'History',
    isFolder: true,
    isHistory: true,
    order: 0,
    sortOrder: 0,
    children
  }
  return nodes[0]?.isAllTracks ? [nodes[0], history, ...nodes.slice(1)] : [history, ...nodes]
}

async function getMissingRows(tracks: IPioneerPlaylistTrack[]) {
  const checks = new Map<string, Promise<boolean>>()
  const missing: Array<{ rowKey: string; position: number; name: string }> = []
  for (let index = 0; index < tracks.length; index += 64) {
    const chunk = tracks.slice(index, index + 64)
    const results = await Promise.all(
      chunk.map((track) => {
        let check = checks.get(track.filePath)
        if (!check) {
          check = track.fileMissing
            ? Promise.resolve(false)
            : stat(track.filePath).then(
                (entry) => entry.isFile(),
                () => false
              )
          checks.set(track.filePath, check)
        }
        return check
      })
    )
    chunk.forEach((track, offset) => {
      if (!results[offset]) {
        missing.push({
          rowKey: track.rowKey,
          position: track.entryIndex,
          name: track.title || track.fileName
        })
      }
    })
  }
  return missing
}

export async function importPioneerHistory(
  request: PioneerHistoryImportRequest,
  onProgress?: (progress: SetCustodyProgress) => void
): Promise<PioneerHistoryImportResult> {
  if (
    !request ||
    getPioneerHistoryId(request.playlistId) === null ||
    (request.libraryType !== 'deviceLibrary' && request.libraryType !== 'oneLibrary')
  ) {
    throw new Error('无效的 Pioneer 演出历史')
  }
  const { rootPath, playlistId, libraryType, playlistUuid } = request
  const prepared = await withPioneerUsbRead(rootPath, async () => {
    const { tracks, playlistName } = await loadPioneerPlaylistTracksByDrivePath(
      rootPath,
      playlistId,
      libraryType,
      { includeRuntime: false }
    )
    const rowKeys = tracks.map((track) => track.rowKey)
    const missing = await getMissingRows(tracks)
    const preview = { status: 'preview' as const, rowKeys, missing }
    const acceptedMissing = new Set(
      Array.isArray(request.acceptedMissingRows) ? request.acceptedMissingRows : []
    )
    if (
      !playlistUuid ||
      !Array.isArray(request.expectedRows) ||
      request.expectedRows.length !== rowKeys.length ||
      rowKeys.some((key, index) => key !== request.expectedRows?.[index]) ||
      missing.some(({ rowKey }) => !acceptedMissing.has(rowKey))
    )
      return preview

    const missingKeys = new Set(missing.map(({ rowKey }) => rowKey))
    const available = tracks.filter((track) => !missingKeys.has(track.rowKey))
    if (!available.length) return preview
    const songs = await attachPioneerPlaylistRuntime(rootPath, available, { includeCues: true })
    const becameUnavailable = await getMissingRows(songs)
    if (becameUnavailable.length) {
      return {
        ...preview,
        missing: [...missing, ...becameUnavailable].sort((a, b) => a.position - b.position)
      }
    }
    return { playlistUuid, songs, playlistName, preview }
  })
  if ('status' in prepared) return prepared

  // Finish the USB read validation before publishing any rows to the local SET.
  try {
    const inserted = await appendSetCustodyItems(
      {
        playlistUuid: prepared.playlistUuid,
        items: prepared.songs.map((song) => ({
          song: {
            ...song,
            cover: null,
            bitrate: song.bitrate,
            beatGridSource: song.beatGridMap?.source
          },
          originPathSnapshot: prepared.playlistName
            ? `${rootPath} / ${prepared.playlistName}`
            : rootPath
        }))
      },
      onProgress
    )
    const count = inserted.length
    const completeHistory =
      count > 0 && count === prepared.preview.rowKeys.length
        ? {
            name: prepared.playlistName,
            entriesHash: hashPioneerHistoryEntries(prepared.songs)
          }
        : undefined
    return { status: 'imported', count, ...(completeHistory && { completeHistory }) }
  } catch (error) {
    if (error instanceof SetCustodyDestinationUnavailableError) {
      return { status: 'destination-unavailable' }
    }
    const becameUnavailable = await getMissingRows(prepared.songs)
    if (!becameUnavailable.length) throw error
    return {
      ...prepared.preview,
      missing: [...prepared.preview.missing, ...becameUnavailable].sort(
        (a, b) => a.position - b.position
      )
    }
  }
}
