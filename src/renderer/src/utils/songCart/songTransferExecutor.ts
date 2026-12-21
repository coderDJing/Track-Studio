import { buildSongAnalysisSnapshot, chooseSetCueSongs } from '@renderer/utils/setCueSelection'
import type { ISongInfo } from 'src/types/globals'
import { resolveSongCartLocalPath, type SongCartItem } from '@shared/songCart'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { rendererFilePathKey, RendererFilePathMap } from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { copySongCueDefinitionsToTargets } from '@renderer/utils/songCueTransfer'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { appendExternalSongsToSet } from '@renderer/utils/setCustody'
import { appendNeteaseSongsToSet } from '@renderer/utils/neteaseLocalFiles'
import { appendDownloadedFilesToMixtape } from '@renderer/utils/mixtapePlaylistAppend'
import { buildMixtapeDragSessionItem } from '@renderer/utils/mixtapeDragSession'
import { importQqTracks } from '@renderer/utils/qqMusic'
import { copyIcloudDropToLocal, openIcloudExport } from '@renderer/utils/icloudLibrary'
import { delSongsViaSend } from '@renderer/utils/recycleBinActions'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type { SongTransferAction, SongTransferTarget } from './songTransferRules'

/** 执行落放只需要条目的这几项信息；购物车条目和普通拖拽构造出的条目都满足。 */
export type SongTransferItem = Pick<
  SongCartItem,
  'originKind' | 'sourceListUuid' | 'originLabel' | 'song' | 'qqPlaylistId'
>

export type SongTransferRequest = {
  key: string
  item: SongTransferItem
  action: SongTransferAction
}

export type SongTransferResult = {
  succeededKeys: Set<string>
  failedKeys: Set<string>
  canceledKeys: Set<string>
  /** 新进入目标歌单的行键（普通歌单是文件路径），用于随后插到落点 */
  insertedRowKeys: string[]
}

type MoveSongsToDirSummary = {
  movedEntries: Array<{ sourcePath: string; targetPath: string }>
  failed: number
}

type GroupResult = { succeeded: string[]; inserted?: string[]; canceled?: boolean }

const invoke = <T>(channel: string, ...args: unknown[]) =>
  window.electron.ipcRenderer.invoke(channel, ...args) as Promise<T>

const safeEmit = (event: string, payload: unknown) => {
  try {
    emitter.emit(event, payload)
  } catch {}
}

const localPathOf = (item: SongTransferItem) => resolveSongCartLocalPath(item)

const targetUuidOf = (target: SongTransferTarget) =>
  target.kind === 'songList' || target.kind === 'setList' || target.kind === 'mixtapeList'
    ? target.uuid
    : ''

const transferToSongList = async (
  target: Extract<SongTransferTarget, { kind: 'songList' }>,
  requests: SongTransferRequest[],
  mode: 'move' | 'copy'
): Promise<GroupResult> => {
  const targetDir = libraryUtils.findDirPathByUuid(target.uuid)
  if (!targetDir) return { succeeded: [] }
  const sourceUuid = requests[0].item.sourceListUuid
  const paths = requests.map((request) => localPathOf(request.item))
  const songByPath = new RendererFilePathMap(
    requests.map((request) => [localPathOf(request.item), request.item.song] as const)
  )
  const summary = await invoke<MoveSongsToDirSummary>('moveSongsToDir', paths, targetDir, {
    ...(mode === 'copy' ? { mode: 'copy' } : {}),
    returnSummary: true,
    curatedArtistNames: requests.map((request) => request.item.song.artist || '')
  })
  const entries = Array.isArray(summary?.movedEntries) ? summary.movedEntries : []
  await copySongCueDefinitionsToTargets(
    entries.map(({ sourcePath, targetPath }) => ({
      targetFilePath: targetPath,
      sourceSong: songByPath.get(sourcePath)
    }))
  )
  const doneKeys = new Set(entries.map((entry) => rendererFilePathKey(entry.sourcePath)))
  const succeeded = requests
    .filter((request) => doneKeys.has(rendererFilePathKey(localPathOf(request.item))))
    .map((request) => request.key)
  if (mode === 'move' && entries.length) {
    if (sourceUuid === EXTERNAL_PLAYLIST_UUID) {
      removeExternalPlaylistSongs(entries.map((entry) => entry.sourcePath))
    }
    safeEmit('songsRemoved', {
      listUUID: sourceUuid,
      paths: entries.map((entry) => rendererFilePathKey(entry.sourcePath)),
      preservePlaybackForRemovedPaths: true,
      resumeMainPlayerAfterPreviewStop: true
    })
  }
  safeEmit('playlistContentChanged', {
    uuids: mode === 'move' ? [sourceUuid, target.uuid].filter(Boolean) : [target.uuid]
  })
  return { succeeded, inserted: entries.map((entry) => entry.targetPath) }
}

const appendSetReferences = async (
  playlistUuid: string,
  requests: SongTransferRequest[]
): Promise<GroupResult> => {
  const items = requests.map(({ item }) => ({
    filePath: localPathOf(item),
    originPlaylistUuid: item.originKind === 'library' ? item.sourceListUuid : null,
    originPathSnapshot: item.originLabel || null,
    analysis: buildSongAnalysisSnapshot(item.song)
  }))
  const inserted = await invoke<Array<{ id?: string }>>(
    'setList:append-items',
    toIpcCloneablePayload({ playlistUuid, items })
  )
  safeEmit('playlistContentChanged', { uuids: [playlistUuid] })
  safeEmit('setList/itemsChanged', { uuids: [playlistUuid] })
  return {
    succeeded: requests.map((request) => request.key),
    inserted: Array.isArray(inserted)
      ? inserted.map((entry) => String(entry?.id || '').trim()).filter(Boolean)
      : []
  }
}

const appendMixtapeReferences = async (playlistId: string, requests: SongTransferRequest[]) => {
  const usable = requests.filter(({ item }) => item.song.beatGridStatus !== 'no-bpm')
  const skipped = requests.length - usable.length
  const items = usable
    .map(({ item }) =>
      buildMixtapeDragSessionItem({
        song: item.song,
        filePath: localPathOf(item),
        originPathSnapshot: item.originLabel,
        sourceSongListUUID: item.sourceListUuid,
        sourceItemId: item.originKind === 'mixtape' ? item.song.mixtapeItemId : undefined
      })
    )
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  if (!items.length) {
    if (skipped > 0) safeEmit('songsArea/clipboardHint', { message: t('mixtape.noBpmBlocked') })
    return { succeeded: [] }
  }
  const result = await invoke<{ inserted?: number; skippedNoBpm?: number } | null>(
    'mixtape:append',
    { playlistId, items }
  )
  const inserted = Math.max(0, Number(result?.inserted || 0))
  const totalSkipped = skipped + Math.max(0, Number(result?.skippedNoBpm || 0))
  if (inserted > 0) {
    safeEmit('playlistContentChanged', { uuids: [playlistId] })
    if (totalSkipped > 0) {
      safeEmit('songsArea/clipboardHint', {
        message: t('mixtape.addedToMixtapeWithNoBpmSkipped', {
          count: inserted,
          skipped: totalSkipped
        })
      })
    }
  }
  return inserted > 0 ? { succeeded: usable.map((request) => request.key) } : { succeeded: [] }
}

const qqMidsOf = (requests: SongTransferRequest[]) =>
  requests.map(({ item }) => String(item.song.qqMusicOrigin?.mid || '')).filter(Boolean)

const clearPlayingIfRemoved = (sourceUuid: string, removedPathKeys: Set<string>) => {
  const runtime = useRuntimeStore()
  const playing = runtime.playingData
  if (playing.playingSongListUUID !== sourceUuid) return
  if (!removedPathKeys.has(rendererFilePathKey(playing.playingSong?.filePath))) return
  safeEmit('waveform-preview:stop', { reason: 'switch' })
  playing.playingSongListUUID = ''
  playing.playingSongListData = []
  playing.playingSong = null
}

const deleteFromSource = async (requests: SongTransferRequest[]): Promise<GroupResult> => {
  const sourceUuid = requests[0].item.sourceListUuid
  const paths = requests.map((request) => localPathOf(request.item))
  const songListPath = libraryUtils.findDirPathByUuid(sourceUuid)
  clearPlayingIfRemoved(sourceUuid, new Set(paths.map((path) => rendererFilePathKey(path))))
  const summary = await delSongsViaSend(songListPath ? { filePaths: paths, songListPath } : paths)
  const removed = new Set((summary.removedPaths || []).map((path) => rendererFilePathKey(path)))
  if (removed.size) {
    safeEmit('songsRemoved', { listUUID: sourceUuid, paths: summary.removedPaths })
    safeEmit('playlistContentChanged', { uuids: [sourceUuid] })
  }
  return {
    succeeded: requests
      .filter((request) => removed.has(rendererFilePathKey(localPathOf(request.item))))
      .map((request) => request.key)
  }
}

const removeEntriesFromSource = async (requests: SongTransferRequest[]): Promise<GroupResult> => {
  const { originKind, sourceListUuid } = requests[0].item
  if (originKind === 'external') {
    removeExternalPlaylistSongs(requests.map((request) => localPathOf(request.item)))
    return { succeeded: requests.map((request) => request.key) }
  }
  const field = originKind === 'set' ? 'setItemId' : 'mixtapeItemId'
  const itemIds = requests.map(({ item }) => String(item.song[field] || '')).filter(Boolean)
  if (!itemIds.length) return { succeeded: [] }
  if (originKind === 'set') {
    await invoke('setList:remove-items', itemIds)
    const playing = useRuntimeStore().playingData
    if (
      playing.playingSongListUUID === sourceListUuid &&
      playing.playingSong?.setItemId &&
      itemIds.includes(playing.playingSong.setItemId)
    ) {
      playing.playingSongListUUID = ''
      playing.playingSongListData = []
      playing.playingSong = null
    }
  } else {
    await invoke('mixtape:remove', { playlistId: sourceListUuid, itemIds })
  }
  safeEmit('playlistContentChanged', { uuids: [sourceListUuid] })
  safeEmit('songsRemoved', { listUUID: sourceListUuid, itemIds })
  return { succeeded: requests.map((request) => request.key) }
}

const resolveQqGroupResult = (
  requests: SongTransferRequest[],
  outcome: Awaited<ReturnType<typeof importQqTracks>> | undefined
): GroupResult => {
  if (!outcome || outcome.canceled) return { succeeded: [], canceled: true }
  if (outcome.succeededMids.length > 0) {
    const done = new Set(outcome.succeededMids)
    return {
      succeeded: requests
        .filter((request) => done.has(String(request.item.song.qqMusicOrigin?.mid || '').trim()))
        .map((request) => request.key)
    }
  }
  return { succeeded: [] }
}

const runGroup = async (
  target: SongTransferTarget,
  action: SongTransferAction,
  requests: SongTransferRequest[]
): Promise<GroupResult> => {
  const first = requests[0].item
  const targetUuid = targetUuidOf(target)
  const all = { succeeded: requests.map((request) => request.key) }
  switch (action) {
    case 'move':
    case 'restore':
      return target.kind === 'songList'
        ? transferToSongList(target, requests, 'move')
        : { succeeded: [] }
    case 'copy':
      return target.kind === 'songList'
        ? transferToSongList(target, requests, 'copy')
        : { succeeded: [] }
    case 'qqImport': {
      if (target.kind !== 'songList' || !first.qqPlaylistId) return { succeeded: [] }
      const outcome = await importQqTracks(
        first.qqPlaylistId,
        qqMidsOf(requests),
        target.libraryName,
        target.uuid
      )
      return resolveQqGroupResult(requests, outcome)
    }
    case 'icloudCopy': {
      const origin = first.song.icloudOrigin
      if (!origin) return { succeeded: [] }
      const paths = requests
        .map(({ item }) => item.song.icloudOrigin?.relativePath || '')
        .filter(Boolean)
      const results = await copyIcloudDropToLocal(targetUuid, {
        version: 1,
        rootToken: origin.rootToken,
        paths
      })
      const doneSources = new Set(
        (Array.isArray(results) ? results : [])
          .filter((entry) => entry.status === 'copied' || entry.status === 'skipped')
          .map((entry) => entry.source)
      )
      return {
        succeeded: requests
          .filter(({ item }) => doneSources.has(item.song.icloudOrigin?.relativePath || ''))
          .map((request) => request.key)
      }
    }
    case 'setReference':
      return appendSetReferences(targetUuid, requests)
    case 'setCustody': {
      const inserted = await appendExternalSongsToSet(
        {
          playlistUuid: targetUuid,
          items: requests.map(({ item }) => ({
            song: { ...item.song, filePath: localPathOf(item) },
            originPathSnapshot: item.originLabel
          }))
        },
        true
      )
      const insertedIds = inserted.map((entry) => String(entry?.id || '').trim()).filter(Boolean)
      const succeededCount = Math.min(requests.length, inserted.length)
      return {
        succeeded: requests.slice(0, succeededCount).map((request) => request.key),
        inserted: insertedIds
      }
    }
    case 'setNetease':
      await appendNeteaseSongsToSet({
        playlistUuid: targetUuid,
        cuesChosen: true,
        songs: requests.map(({ item }) => item.song),
        originPlaylistUuid: first.sourceListUuid,
        originPathSnapshot: first.originLabel
      })
      return all
    case 'setQq': {
      if (!first.qqPlaylistId) return { succeeded: [] }
      const outcome = await importQqTracks(
        first.qqPlaylistId,
        qqMidsOf(requests),
        'SetLibrary',
        targetUuid,
        false,
        { songs: requests.map(({ item }) => item.song), cuesChosen: true }
      )
      return resolveQqGroupResult(requests, outcome)
    }
    case 'mixtapeReference':
      return appendMixtapeReferences(targetUuid, requests)
    case 'mixtapeVault':
      await appendDownloadedFilesToMixtape({
        playlistId: targetUuid,
        originPathSnapshot: first.originLabel,
        vaultErrorKey: 'mixtape.noTracksToAdd',
        entries: requests.map(({ item }) => ({ filePath: localPathOf(item), song: item.song }))
      })
      return all
    case 'mixtapeQq': {
      if (!first.qqPlaylistId) return { succeeded: [] }
      const outcome = await importQqTracks(
        first.qqPlaylistId,
        qqMidsOf(requests),
        'MixtapeLibrary',
        targetUuid
      )
      return resolveQqGroupResult(requests, outcome)
    }
    case 'delete':
      return deleteFromSource(requests)
    case 'removeEntry':
      return removeEntriesFromSource(requests)
    case 'icloudExport': {
      const outcome =
        target.kind === 'icloud' && target.directory !== undefined
          ? await openIcloudExport(
              first.sourceListUuid,
              requests.map((request) => localPathOf(request.item)),
              target.directory,
              target.rootToken
            )
          : await openIcloudExport(
              first.sourceListUuid,
              requests.map((request) => localPathOf(request.item))
            )
      if (outcome.canceled) return { succeeded: [], canceled: true }
      const donePaths = new Set(
        outcome.results
          .filter((entry) => entry.status === 'copied' || entry.status === 'skipped')
          .map((entry) => rendererFilePathKey(entry.source))
      )
      return {
        succeeded: requests
          .filter((request) => donePaths.has(rendererFilePathKey(localPathOf(request.item))))
          .map((request) => request.key)
      }
    }
    case 'load':
    case 'reorder':
      return { succeeded: [] }
  }
}

const groupKeyOf = (request: SongTransferRequest) =>
  [
    request.action,
    request.item.originKind,
    request.item.sourceListUuid,
    request.item.qqPlaylistId || '',
    request.item.song.icloudOrigin?.rootToken || ''
  ].join('|')

/** 按「动作 + 来源」分组执行，每组走各自现有的 IPC；某组失败不影响其它组。 */
export const executeSongTransfers = async (
  target: SongTransferTarget,
  requests: SongTransferRequest[]
): Promise<SongTransferResult> => {
  if (target.kind === 'setList') {
    // Ask once before dispatching a mixed cart to separate source handlers.
    const songs = await chooseSetCueSongs(requests.map(({ item }) => item.song))
    if (!songs)
      return {
        succeededKeys: new Set(),
        failedKeys: new Set(),
        canceledKeys: new Set(requests.map((r) => r.key)),
        insertedRowKeys: []
      }
    requests = requests.map((request, index) => ({
      ...request,
      item: { ...request.item, song: songs[index] }
    }))
  }
  const groups = new Map<string, SongTransferRequest[]>()
  for (const request of requests) {
    const key = groupKeyOf(request)
    const group = groups.get(key)
    if (group) group.push(request)
    else groups.set(key, [request])
  }
  const succeededKeys = new Set<string>()
  const failedKeys = new Set<string>()
  const canceledKeys = new Set<string>()
  const insertedRowKeys: string[] = []
  for (const group of groups.values()) {
    let canceled = false
    try {
      const result = await runGroup(target, group[0].action, group)
      canceled = Boolean(result.canceled)
      for (const key of result.succeeded) succeededKeys.add(key)
      insertedRowKeys.push(...(result.inserted || []))
    } catch (error) {
      console.error('[song-transfer] group failed', group[0].action, error)
    }
    for (const request of group) {
      if (succeededKeys.has(request.key)) continue
      if (canceled) canceledKeys.add(request.key)
      else failedKeys.add(request.key)
    }
  }
  return { succeededKeys, failedKeys, canceledKeys, insertedRowKeys }
}
