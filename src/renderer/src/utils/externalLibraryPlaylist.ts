import {
  chooseSourceRetentionMode,
  deleteSourceTracksAfterWrite,
  getDjSourceRecycleMessages,
  type DjSourceRecycleResult,
  type DjWriteSource
} from './djWriteSourceRetention'
import { sortByPlaylistTrackNumber } from '@shared/playlistTrackOrder'
import {
  normalizeSongBeatGridMapV2,
  createSongBeatGridMapV2FromRekordboxEntries,
  createSongBeatGridMapV2FromFixedGrid
} from '@shared/songBeatGridMapV2'
import { RendererFilePathSet, sameRendererFilePath } from '@renderer/utils/filePathComparison'
import confirm from '@renderer/components/confirmDialog'
import externalLibraryTargetDialog from '@renderer/components/externalLibraryTargetDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import {
  clearRekordboxSourceCachesByPrefix,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { t } from '@renderer/utils/translate'
import { showLegacyEngineLibrary } from './legacyEngineLibrary'
import type { ExternalLibraryMutationResponse, ExternalLibraryKind } from '@shared/externalLibrary'
import type { ExternalTrackMetadata } from '@shared/externalLibrary'
import type { ExternalLibraryImportRequest } from '@shared/externalLibrary'
import type { ExternalLibrarySourceProbe } from '@shared/externalLibrary'
import type { RekordboxDesktopPlaylistSuccessSummary } from '@shared/rekordboxDesktopPlaylist'
import { isExternalDjPlaybackSource } from './externalDjPlaybackSource'
import type { IPioneerPlaylistTreeNode, ISongInfo } from '../../../types/globals'
import { ensureExternalTrackStorageDirConfigured } from '@renderer/utils/rekordboxTrackStorage'

type ExternalLibraryPlaylistWriteResult = ExternalLibraryMutationResponse['summary'] &
  RekordboxDesktopPlaylistSuccessSummary & {
    removedSourceFilePaths?: string[]
    removedSetItemIds?: string[]
  }

const parseDurationSec = (value: string) => {
  const parts = value.split(':').map(Number)
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined
  return parts.reduce((total, part) => total * 60 + part, 0)
}

type ExternalLibraryPlaylistWriteParams = {
  tracks: ISongInfo[]
  playlistName?: string
  localSource?: DjWriteSource
  kind?: ExternalLibraryKind
  syncMixCues?: boolean
  prepareTracks?: (tracks: ISongInfo[]) => Promise<ISongInfo[] | null>
}

let writeActive = false
export const openExternalLibraryPlaylistForSelectedTracks = async (
  params: ExternalLibraryPlaylistWriteParams
): Promise<ExternalLibraryPlaylistWriteResult | null> => {
  if (writeActive || !params.tracks.length) return null
  writeActive = true
  const kind = params.kind ?? 'serato'
  const failureTitle = t(
    kind === 'serato' ? 'library.seratoFailureTitle' : `library.${kind}FailureTitle`
  )
  try {
    return await writeExternalLibraryPlaylist(params, kind, failureTitle)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await confirm({
      title: failureTitle,
      content: [message || t('library.externalPlaylistOperationFailed')],
      confirmShow: false
    })
    return null
  } finally {
    writeActive = false
  }
}

const hasMissingAudio = (tracks: ISongInfo[]) =>
  tracks.some((track) => !track.filePath?.trim() || track.fileMissing)

const findPlaylistIdByExternalId = (
  nodes: IPioneerPlaylistTreeNode[],
  externalId: string
): number => {
  if (!externalId) return 0
  for (const node of nodes) {
    if (!node.isFolder && node.externalId === externalId) return node.id
    const childMatch = findPlaylistIdByExternalId(node.children || [], externalId)
    if (childMatch) return childMatch
  }
  return 0
}

const refreshExternalLibraryAfterWrite = async (params: {
  kind: ExternalLibraryKind
  sourcePath: string
  playlistId?: number
  externalId?: string
}) => {
  const { kind, sourcePath, externalId } = params
  const prefix = `external-library::${kind}::`
  clearRekordboxSourceCachesByPrefix(prefix)
  const runtime = useRuntimeStore()
  let resolvedPlaylistId = Number(params.playlistId || 0)

  const isSelectedExternal = () =>
    runtime.externalDjLibrary.selectedKind === kind &&
    sameRendererFilePath(runtime.externalDjLibrary.selectedSourcePath, sourcePath)

  if (isSelectedExternal()) {
    try {
      const result = (await window.electron.ipcRenderer.invoke('external-library:load-tree', {
        kind,
        path: sourcePath
      })) as { treeNodes?: IPioneerPlaylistTreeNode[] }
      const treeNodes = Array.isArray(result?.treeNodes) ? result.treeNodes : []
      if (!resolvedPlaylistId && externalId) {
        resolvedPlaylistId = findPlaylistIdByExternalId(treeNodes, externalId)
      }
      if (isSelectedExternal()) {
        const sourceKey =
          runtime.externalDjLibrary.selectedSourceKey ||
          runtime.pioneerDeviceLibrary.selectedSourceKey ||
          sourcePath
        setCachedRekordboxSourceTree(`${prefix}${sourceKey}`, treeNodes, {
          selectedPlaylistId: resolvedPlaylistId || runtime.pioneerDeviceLibrary.selectedPlaylistId
        })
        runtime.pioneerDeviceLibrary.treeNodes = treeNodes
        if (resolvedPlaylistId) {
          runtime.pioneerDeviceLibrary.selectedPlaylistId = resolvedPlaylistId
        }
        runtime.pioneerDeviceLibrary.loading = false
      }
    } catch {}
  }

  emitter.emit('rekordbox-desktop:playlist-content-changed', prefix)
  emitter.emit('dj-library:refresh-selected-playlist', {
    sourceKind: kind,
    sourceKey: isSelectedExternal() ? runtime.externalDjLibrary.selectedSourceKey : undefined,
    playlistId: resolvedPlaylistId || undefined,
    externalId: externalId || undefined,
    skipSavedFilter: true
  })
}

async function writeExternalLibraryPlaylist(
  params: ExternalLibraryPlaylistWriteParams,
  kind: ExternalLibraryKind,
  failureTitle: string
): Promise<ExternalLibraryPlaylistWriteResult | null> {
  if (!params.prepareTracks && hasMissingAudio(params.tracks))
    throw new Error(t('library.djExportMissingAudio'))
  const runtime = useRuntimeStore()
  let sourcePath =
    runtime.externalDjLibrary.selectedKind === kind
      ? String(runtime.externalDjLibrary.selectedSourcePath || '').trim()
      : ''
  if (!sourcePath || kind === 'engineDj') {
    const probes = (await window.electron.ipcRenderer.invoke(
      'external-library:probe'
    )) as ExternalLibrarySourceProbe[]
    if (kind === 'engineDj') {
      const engine = probes.find((item) => item.kind === 'engineDj')
      if (engine?.legacyEngineVersion) {
        await showLegacyEngineLibrary(engine.legacyEngineVersion)
        return null
      }
    }
    sourcePath = String(
      probes.find((item) => item.kind === kind && item.available)?.sourcePath || ''
    ).trim()
  }
  if (!sourcePath) {
    throw new Error(
      t(kind === 'serato' ? 'library.seratoLibraryNotFound' : `library.${kind}LibraryNotFound`)
    )
  }
  await window.electron.ipcRenderer.invoke('external-library:check-write', {
    kind,
    path: sourcePath
  })

  const target = await externalLibraryTargetDialog({
    kind,
    sourcePath,
    dialogTitle: t(
      kind === 'serato' ? 'library.externalWriteDialogTitle' : `library.${kind}WriteDialogTitle`
    ),
    defaultPlaylistName: params.playlistName || t('library.externalWriteDefaultPlaylistName'),
    trackCount: params.tracks.length
  })
  if (target === 'cancel') return null

  const storageDir = await ensureExternalTrackStorageDirConfigured(
    kind,
    kind === 'serato'
      ? async (dir) => {
          const valid = await window.electron.ipcRenderer.invoke('external-library:check-write', {
            kind,
            path: sourcePath,
            storageDir: dir
          })
          if (!valid)
            await confirm({
              title: failureTitle,
              content: [t('library.seratoChooseLocalStorage')],
              confirmShow: false
            })
          return valid === true
        }
      : undefined
  )
  if (!storageDir) return null
  let selectedTracks = params.tracks
  if (params.prepareTracks) {
    const prepared = await params.prepareTracks(params.tracks)
    if (!prepared || prepared.length === 0) return null
    selectedTracks = prepared
  }
  selectedTracks = sortByPlaylistTrackNumber(selectedTracks)
  if (hasMissingAudio(selectedTracks)) throw new Error(t('library.djExportMissingAudio'))
  const retention =
    params.localSource && !selectedTracks.some((track) => isExternalDjPlaybackSource('', track))
      ? await chooseSourceRetentionMode({
          target: target.target,
          trackCount: selectedTracks.length,
          storageDir,
          title: t(
            kind === 'serato'
              ? 'library.externalWriteDialogTitle'
              : `library.${kind}WriteDialogTitle`
          )
        })
      : 'enter'
  if (retention === 'cancel') return null
  const trackMetadata: ExternalTrackMetadata[] = selectedTracks.map((track) => ({
    storedPath: track.filePath,
    title: track.title || undefined,
    artist: track.artist || undefined,
    album: track.album || undefined,
    genre: track.genre || undefined,
    key: track.key,
    bpm: track.bpm,
    beatGridMap:
      normalizeSongBeatGridMapV2(track.beatGridMap, { allowSingleClip: true }) ??
      createSongBeatGridMapV2FromRekordboxEntries(track.rekordboxGridEntries || []) ??
      (Number.isFinite(track.firstBeatMs)
        ? (createSongBeatGridMapV2FromFixedGrid({
            ...track,
            downbeatBeatOffset: track.downbeatBeatOffset ?? 0
          }) ?? undefined)
        : undefined),
    durationSec: parseDurationSec(track.duration),
    bitrate: track.bitrate,
    hotCues: Array.isArray(track.hotCues)
      ? track.hotCues.map((cue) => ({
          slot: cue.slot,
          sec: cue.sec,
          label: cue.label || cue.comment,
          color: cue.color,
          isLoop: cue.isLoop,
          loopEndSec: cue.loopEndSec
        }))
      : [],
    memoryCues: Array.isArray(track.memoryCues)
      ? track.memoryCues.map((cue) => ({
          sec: cue.sec,
          comment: cue.comment,
          color: cue.color,
          isLoop: cue.isLoop,
          loopEndSec: cue.loopEndSec
        }))
      : []
  }))

  const targetRequest = { kind, path: sourcePath, externalId: target.target.externalId }
  const returnStoredPaths = retention === 'reset'
  const importRequest: ExternalLibraryImportRequest = {
    ...targetRequest,
    targetRootDir: storageDir,
    returnStoredPaths,
    tracks: trackMetadata.map(({ storedPath, ...track }) => ({ ...track, filePath: storedPath }))
  }
  const response = (
    kind === 'engineDj'
      ? await window.electron.ipcRenderer.invoke('external-library:mutate', {
          ...targetRequest,
          operation: 'write-tracks',
          storageDir,
          trackPaths: selectedTracks.map((track) => track.filePath),
          sourcePathsForRetention: returnStoredPaths
            ? selectedTracks.map((track) => track.filePath)
            : undefined,
          returnStoredPaths,
          syncMixCues: params.syncMixCues,
          trackMetadata
        })
      : await window.electron.ipcRenderer.invoke('external-library:import-tracks', importRequest)
  ) as ExternalLibraryMutationResponse
  if (!response?.ok) {
    const message = response?.summary?.errorMessage
    throw new Error(
      message
        ? t('library.externalLibraryFailedReason', { message })
        : t('library.externalPlaylistOperationFailed')
    )
  }
  let removed: DjSourceRecycleResult | undefined
  if (retention === 'reset' && !response.summary.refreshFailed) {
    const recyclePlan = response.summary.recyclePlan
    const recyclable = new RendererFilePathSet(recyclePlan?.files.map((file) => file.filePath))
    const eligible = selectedTracks.filter((track) => recyclable.has(track.filePath))
    const selectedPaths = new RendererFilePathSet(selectedTracks.map((track) => track.filePath))
    removed = {
      removedPaths: [],
      removedSetItemIds: [],
      recycledCount: 0,
      retained: selectedPaths.size,
      failed: 0
    }
    if (recyclePlan && eligible.length) {
      const eligibleCount = new RendererFilePathSet(eligible.map((track) => track.filePath)).size
      try {
        removed = await deleteSourceTracksAfterWrite({
          sourceFilePaths: eligible.map((track) => track.filePath),
          setItems: eligible.flatMap((track) =>
            track.setItemId ? [{ itemId: track.setItemId, filePath: track.filePath }] : []
          ),
          deletePayload: params.localSource,
          recyclePlan
        })
        removed.retained += selectedPaths.size - eligibleCount
      } catch {
        removed.failed = eligibleCount
        removed.retained -= eligibleCount
      }
    }
  }
  await refreshExternalLibraryAfterWrite({
    kind,
    sourcePath,
    playlistId: Number(response.summary.playlistId || 0),
    externalId: target.target.externalId
  })
  await confirm({
    title: t(
      kind === 'serato' ? 'library.externalWriteSuccessTitle' : `library.${kind}WriteSuccessTitle`
    ),
    content: [
      t('library.externalWriteSuccessLine', {
        name: target.target.playlistName || '',
        added: Number(response.summary.addedCount || 0),
        skipped: Number(response.summary.skippedDuplicateCount || 0)
      }),
      ...(response.summary.skippedGridCount
        ? [t('library.externalWriteSkippedGrid', { count: response.summary.skippedGridCount })]
        : []),
      ...(response.summary.mappedMemoryCueCount
        ? [
            t(
              kind === 'serato'
                ? 'library.seratoMappedMemoryCues'
                : 'library.engineMappedMemoryCues',
              { count: response.summary.mappedMemoryCueCount }
            )
          ]
        : []),
      ...(response.summary.refreshFailed ? [t('library.externalWriteRefreshWarning')] : []),
      ...getDjSourceRecycleMessages(removed)
    ],
    confirmShow: false
  })
  return {
    ...response.summary,
    removedSourceFilePaths: removed?.removedPaths ?? [],
    removedSetItemIds: removed?.removedSetItemIds ?? [],
    mode: 'append',
    playlistId: Number(response.summary.playlistId || 0),
    playlistName: target.target.playlistName || '',
    trackCount: selectedTracks.length,
    addedToPlaylistCount: Number(response.summary.addedCount || 0),
    skippedDuplicateCount: Number(response.summary.skippedDuplicateCount || 0),
    addedToCollectionCount: 0,
    reusedCollectionCount: 0
  }
}
