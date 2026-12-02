import {
  chooseSourceRetentionMode,
  deleteSourceTracksAfterWrite,
  type DjWriteSource
} from './djWriteSourceRetention'
import { sortByPlaylistTrackNumber } from '@shared/playlistTrackOrder'
import {
  normalizeSongBeatGridMapV2,
  createSongBeatGridMapV2FromRekordboxEntries,
  createSongBeatGridMapV2FromFixedGrid
} from '@shared/songBeatGridMapV2'
import { RendererFilePathSet } from '@renderer/utils/filePathComparison'
import confirm from '@renderer/components/confirmDialog'
import externalLibraryTargetDialog from '@renderer/components/externalLibraryTargetDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import type { ExternalLibraryMutationResponse, ExternalLibraryKind } from '@shared/externalLibrary'
import type { ExternalTrackMetadata } from '@shared/externalLibrary'
import type { ExternalLibrarySourceProbe } from '@shared/externalLibrary'
import type {
  RekordboxDesktopPlaylistSuccessSummary,
  RekordboxDesktopPlaylistTrackInput
} from '@shared/rekordboxDesktopPlaylist'
import type { ISongInfo } from '../../../types/globals'
import {
  copyTracksToStorage,
  ensureExternalTrackStorageDirConfigured
} from '@renderer/utils/rekordboxTrackStorage'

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

export const openExternalLibraryPlaylistForSelectedTracks = async (params: {
  tracks: ISongInfo[]
  playlistName?: string
  localSource?: DjWriteSource
  kind?: ExternalLibraryKind
  prepareTracks?: (tracks: ISongInfo[]) => Promise<ISongInfo[] | null>
}): Promise<ExternalLibraryPlaylistWriteResult | null> => {
  const runtime = useRuntimeStore()
  const kind: ExternalLibraryKind = params.kind || 'serato'
  const failureTitle = t(
    kind === 'serato' ? 'library.seratoFailureTitle' : `library.${kind}FailureTitle`
  )
  let sourcePath =
    runtime.externalDjLibrary.selectedKind === kind
      ? String(runtime.externalDjLibrary.selectedSourcePath || '').trim()
      : ''
  if (!sourcePath) {
    const probes = (await window.electron.ipcRenderer.invoke(
      'external-library:probe'
    )) as ExternalLibrarySourceProbe[]
    sourcePath = String(
      probes.find((item) => item.kind === kind && item.available)?.sourcePath || ''
    ).trim()
  }
  const trackPaths = Array.from(
    new RendererFilePathSet(
      params.tracks.map((track) => String(track.filePath || '').trim()).filter(Boolean)
    )
  )
  if (!sourcePath) {
    await confirm({
      title: failureTitle,
      content: [
        t(kind === 'serato' ? 'library.seratoLibraryNotFound' : `library.${kind}LibraryNotFound`)
      ],
      confirmShow: false
    })
    return null
  }
  if (!trackPaths.length) return null

  try {
    await window.electron.ipcRenderer.invoke('external-library:check-write', {
      kind,
      path: sourcePath
    })
  } catch (error) {
    await confirm({
      title: failureTitle,
      content: [error instanceof Error ? error.message : String(error)],
      confirmShow: false
    })
    return null
  }

  const target = await externalLibraryTargetDialog({
    kind,
    sourcePath,
    dialogTitle: t(
      kind === 'serato' ? 'library.externalWriteDialogTitle' : `library.${kind}WriteDialogTitle`
    ),
    defaultPlaylistName: params.playlistName || t('library.externalWriteDefaultPlaylistName'),
    trackCount: trackPaths.length
  })
  if (target === 'cancel') return null

  let storageDir: string
  try {
    storageDir = await ensureExternalTrackStorageDirConfigured(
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
  } catch (error) {
    await confirm({
      title: failureTitle,
      content: [error instanceof Error ? error.message : String(error)],
      confirmShow: false
    })
    return null
  }
  if (!storageDir) return null
  let selectedTracks = params.tracks
  if (params.prepareTracks) {
    const prepared = await params.prepareTracks(params.tracks)
    if (!prepared || prepared.length === 0) return null
    selectedTracks = prepared
  }
  selectedTracks = sortByPlaylistTrackNumber(selectedTracks)
  if (selectedTracks.some((track) => !track.filePath?.trim() || track.fileMissing)) {
    await confirm({
      title: failureTitle,
      content: [t('library.djExportMissingAudio')],
      confirmShow: false
    })
    return null
  }
  const retention = params.localSource
    ? await chooseSourceRetentionMode({
        target: target.target,
        trackCount: selectedTracks.length,
        storageDir,
        title: t(
          kind === 'serato' ? 'library.externalWriteDialogTitle' : `library.${kind}WriteDialogTitle`
        )
      })
    : 'enter'
  if (retention === 'cancel') return null
  const storageTracks: RekordboxDesktopPlaylistTrackInput[] = selectedTracks.map((track) => ({
    filePath: track.filePath,
    displayName: String(track.title || track.fileName || '').trim(),
    artist: typeof track.artist === 'string' ? track.artist : '',
    album: typeof track.album === 'string' ? track.album : '',
    genre: typeof track.genre === 'string' ? track.genre : '',
    label: typeof track.label === 'string' ? track.label : '',
    duration: typeof track.duration === 'string' ? track.duration : '',
    hotCues: Array.isArray(track.hotCues) ? track.hotCues.map((cue) => ({ ...cue })) : [],
    memoryCues: Array.isArray(track.memoryCues) ? track.memoryCues.map((cue) => ({ ...cue })) : []
  }))
  let inputTracks = storageTracks
  if (kind !== 'engineDj') {
    const copyResponse = await copyTracksToStorage({
      targetRootDir: storageDir,
      tracks: storageTracks
    })
    if (!copyResponse.ok) {
      await confirm({
        title: failureTitle,
        content: [
          t('library.externalLibraryFailedReason', { message: copyResponse.summary.errorMessage })
        ],
        confirmShow: false
      })
      return null
    }
    inputTracks = copyResponse.summary.copiedTracks
  }
  const storedTrackPaths = inputTracks
    .map((track) => String(track.filePath || '').trim())
    .filter(Boolean)

  const trackMetadata: ExternalTrackMetadata[] = selectedTracks.map((track, index) => ({
    storedPath: String(inputTracks[index]?.filePath || '').trim(),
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

  const response = (await window.electron.ipcRenderer.invoke('external-library:mutate', {
    kind,
    path: sourcePath,
    operation: 'write-tracks',
    externalId: target.target.externalId,
    storageDir: kind === 'engineDj' ? storageDir : undefined,
    trackPaths: storedTrackPaths,
    sourcePathsForRetention:
      retention === 'reset' ? selectedTracks.map((track) => track.filePath) : undefined,
    returnStoredPaths: retention === 'reset',
    trackMetadata,
    trackPathMappings:
      kind !== 'serato'
        ? undefined
        : selectedTracks.map((track, index) => ({
            sourcePath: track.filePath,
            storedPath: String(inputTracks[index]?.filePath || '').trim()
          })),
    trackCueMappings:
      kind !== 'serato'
        ? undefined
        : selectedTracks.map((track, index) => ({
            storedPath: String(inputTracks[index]?.filePath || '').trim(),
            hotCues: Array.isArray(track.hotCues) ? track.hotCues.map((cue) => ({ ...cue })) : []
          }))
  })) as ExternalLibraryMutationResponse
  if (!response.ok) {
    await confirm({
      title: failureTitle,
      content: [
        t('library.externalLibraryFailedReason', { message: response.summary.errorMessage })
      ],
      confirmShow: false
    })
    return null
  }
  const recyclable = new Set(response.summary.recyclableSourcePaths)
  let removed: Awaited<ReturnType<typeof deleteSourceTracksAfterWrite>> = {
    removedPaths: [],
    removedSetItemIds: []
  }
  if (retention === 'reset' && recyclable.size) {
    const eligible = selectedTracks.filter((track) => recyclable.has(track.filePath))
    if (eligible.length)
      removed = await deleteSourceTracksAfterWrite({
        sourceFilePaths: eligible.map((track) => track.filePath),
        setItemIds: eligible.flatMap((track) => (track.setItemId ? [track.setItemId] : [])),
        deletePayload: params.localSource
      })
  }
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
      ...(retention === 'reset'
        ? [t('rekordboxDesktop.successDeletedSourceTracks', { count: removed.removedPaths.length })]
        : [])
    ],
    confirmShow: false
  })
  return {
    ...response.summary,
    removedSourceFilePaths: removed.removedPaths,
    removedSetItemIds: removed.removedSetItemIds,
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
