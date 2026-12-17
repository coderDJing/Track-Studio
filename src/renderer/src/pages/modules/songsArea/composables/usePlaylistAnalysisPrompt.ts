import { isSavedSongFilterUuid } from '@renderer/stores/savedSongFilters'
import {
  computed,
  onMounted,
  onScopeDispose,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  type Ref
} from 'vue'
import {
  collectMissingAnalysisFilesFromSongs,
  promptAndQueueManualKeyAnalysisBatch
} from '@renderer/utils/manualKeyAnalysis'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { waitForImportSummaries } from '@renderer/utils/importSummaryGate'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { isNeteaseVirtualUuid } from '@shared/netease'
import type { ISongInfo } from '../../../../../../types/globals'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'

type PlaylistAnalysisRuntime = {
  libraryAreaSelected: string
  manualKeyAnalysisPendingFilePaths: string[]
  analysisRuntime: {
    available: boolean
  }
  playlistAnalysisPromptDismissedSongListUUIDs: string[]
}

type SongsAreaAnalysisState = {
  songListUUID: string
  songInfoArr: ISongInfo[]
  missingWaveformFilePaths: string[]
}

type ManualBatchEndPayload = {
  batchId?: string
  canceled?: boolean
  failed?: number
}

type OpenSongListAnalysisPromptOptions = {
  forceAnalysisPrompt?: boolean
  source?: string
}

const normalizeFilePathKey = (filePath: string) =>
  normalizeFilePathForComparison(filePath, isCurrentRendererWindowsPathPlatform())

type PendingPlaylistPromptEntry = {
  isCurrent: () => boolean
  force: boolean
  manual: boolean
  promoteManual: () => void
}

const pendingPlaylistPrompts = new Map<string, PendingPlaylistPromptEntry>()
let previousPlaylistPrompt: Promise<void> = Promise.resolve()

export function usePlaylistAnalysisPrompt({
  runtime,
  songsAreaState,
  isMixtapeListView
}: {
  runtime: PlaylistAnalysisRuntime
  songsAreaState: SongsAreaAnalysisState
  isMixtapeListView: Ref<boolean>
}) {
  let disposed = false
  const playlistRevision = ref(0)
  watch(
    () => songsAreaState.songListUUID,
    () => playlistRevision.value++,
    { flush: 'sync' }
  )
  onScopeDispose(() => {
    disposed = true
  })

  const pendingPrompt = shallowRef<{ isCurrent: () => boolean; manual: boolean }>()
  const analysisPromptPending = computed(() => pendingPrompt.value?.isCurrent() === true)
  const manualAnalyzePending = computed(
    () => analysisPromptPending.value && pendingPrompt.value?.manual === true
  )
  const promptOwnedManualBatches = new Map<string, string>()
  const missingAnalysisFiles = computed(() =>
    collectMissingAnalysisFilesFromSongs(
      songsAreaState.songInfoArr,
      runtime.analysisRuntime.available === true,
      undefined,
      {
        includeSongStructure: true,
        missingWaveformFilePaths: songsAreaState.missingWaveformFilePaths
      }
    )
  )

  const resolveManualBatchPendingFiles = async (filePaths: readonly string[]) => {
    const fallbackPendingFiles = Array.isArray(runtime.manualKeyAnalysisPendingFilePaths)
      ? runtime.manualKeyAnalysisPendingFilePaths
      : []
    if (!filePaths.length) return [] as string[]
    try {
      const result = (await window.electron.ipcRenderer.invoke(
        'key-analysis:manual-batch-pending',
        {
          filePaths: [...filePaths]
        }
      )) as { filePaths?: string[] } | null
      return Array.isArray(result?.filePaths) ? result.filePaths : fallbackPendingFiles
    } catch {
      return fallbackPendingFiles
    }
  }

  const filterManualBatchPendingFiles = async (filePaths: readonly string[]) => {
    const pendingFiles = await resolveManualBatchPendingFiles(filePaths)
    const pendingPathSet = new Set(
      pendingFiles.map((filePath) => normalizeFilePathKey(filePath)).filter(Boolean)
    )
    return filePaths.filter((filePath) => !pendingPathSet.has(normalizeFilePathKey(filePath)))
  }

  const shouldSkipAnalysisPrompt = (songListUUID: string) =>
    !songListUUID ||
    isSavedSongFilterUuid(songListUUID) ||
    songListUUID === EXTERNAL_PLAYLIST_UUID ||
    songListUUID === RECYCLE_BIN_UUID ||
    songListUUID === RECORDING_LIBRARY_UUID ||
    runtime.libraryAreaSelected === 'RecordingLibrary' ||
    isMixtapeListView.value ||
    // 网易云歌单是试听视图：未下载曲目不能分析，打开时也不该把整单送进本地分析队列。
    isNeteaseVirtualUuid(songListUUID)

  const clearDismissedSongList = (songListUUID: string) => {
    runtime.playlistAnalysisPromptDismissedSongListUUIDs =
      runtime.playlistAnalysisPromptDismissedSongListUUIDs.filter((uuid) => uuid !== songListUUID)
  }

  const isDismissedSongList = (songListUUID: string) =>
    runtime.playlistAnalysisPromptDismissedSongListUUIDs.includes(songListUUID)

  const markDismissedSongList = (songListUUID: string) => {
    if (isDismissedSongList(songListUUID)) return
    runtime.playlistAnalysisPromptDismissedSongListUUIDs = [
      ...runtime.playlistAnalysisPromptDismissedSongListUUIDs,
      songListUUID
    ]
  }

  const handleManualBatchEnd = (_event: unknown, payload?: ManualBatchEndPayload) => {
    const batchId = payload?.batchId
    if (!batchId) return
    const songListUUID = promptOwnedManualBatches.get(batchId)
    if (!songListUUID) return
    promptOwnedManualBatches.delete(batchId)
    const hadIncompleteResult =
      payload?.canceled === true ||
      (typeof payload?.failed === 'number' && payload.failed > 0) ||
      (songsAreaState.songListUUID === songListUUID && missingAnalysisFiles.value.length > 0)
    if (hadIncompleteResult) {
      markDismissedSongList(songListUUID)
    } else {
      clearDismissedSongList(songListUUID)
    }
  }

  const handleSongWaveformUpdated = (_event: unknown, payload?: { filePath?: string }) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    const pathKey = normalizeFilePathKey(filePath)
    if (!pathKey || songsAreaState.missingWaveformFilePaths.length === 0) return
    songsAreaState.missingWaveformFilePaths = songsAreaState.missingWaveformFilePaths.filter(
      (item) => normalizeFilePathKey(item) !== pathKey
    )
  }

  onMounted(() => {
    window.electron.ipcRenderer.on('key-analysis:manual-batch-end', handleManualBatchEnd)
    window.electron.ipcRenderer.on('song-waveform-updated', handleSongWaveformUpdated)
  })

  onUnmounted(() => {
    promptOwnedManualBatches.clear()
    window.electron.ipcRenderer.removeListener(
      'key-analysis:manual-batch-end',
      handleManualBatchEnd
    )
    window.electron.ipcRenderer.removeListener('song-waveform-updated', handleSongWaveformUpdated)
  })

  const runAnalysisPrompt = async (songListUUID: string, manual: boolean, force: boolean) => {
    if (shouldSkipAnalysisPrompt(songListUUID)) return
    const revision = playlistRevision.value
    const isCurrent = () =>
      !disposed &&
      playlistRevision.value === revision &&
      songsAreaState.songListUUID === songListUUID &&
      !shouldSkipAnalysisPrompt(songListUUID)
    if (!isCurrent()) return
    const existing = pendingPlaylistPrompts.get(songListUUID)
    if (existing?.isCurrent()) {
      if (force) existing.force = true
      if (manual) {
        existing.manual = true
        existing.promoteManual()
      }
      return
    }
    const request = { isCurrent, manual }
    const entry: PendingPlaylistPromptEntry = {
      isCurrent,
      force,
      manual,
      promoteManual: () => {
        if (pendingPrompt.value === request) {
          pendingPrompt.value = { isCurrent, manual: true }
        }
      }
    }
    pendingPlaylistPrompts.set(songListUUID, entry)
    pendingPrompt.value = request
    const previous = previousPlaylistPrompt
    let releasePrompt!: () => void
    previousPlaylistPrompt = new Promise<void>((resolve) => {
      releasePrompt = resolve
    })
    try {
      await previous
      if (!isCurrent()) return
      await waitForImportSummaries(songListUUID)
      if (!isCurrent()) return

      const missingFilesForEvaluation = missingAnalysisFiles.value
      if (!missingFilesForEvaluation.length) {
        clearDismissedSongList(songListUUID)
        return
      }
      if (!entry.force && isDismissedSongList(songListUUID)) return

      const availableFiles = await filterManualBatchPendingFiles(missingFilesForEvaluation)
      if (!isCurrent()) return
      const currentMissing = new Set(missingAnalysisFiles.value.map(normalizeFilePathKey))
      const missingFilesToPrompt = availableFiles.filter((filePath) =>
        currentMissing.has(normalizeFilePathKey(filePath))
      )
      if (!missingFilesToPrompt.length) {
        if (currentMissing.size) markDismissedSongList(songListUUID)
        else clearDismissedSongList(songListUUID)
        return
      }

      const result = await promptAndQueueManualKeyAnalysisBatch(
        missingFilesToPrompt,
        'tracks.analyzingPlaylist',
        {
          songs: songsAreaState.songInfoArr,
          missingWaveformFilePaths: songsAreaState.missingWaveformFilePaths,
          getCurrentRows: () => songsAreaState,
          shouldContinue: isCurrent,
          filterQueueFiles: filterManualBatchPendingFiles
        }
      )

      if (result.batchId && !disposed) promptOwnedManualBatches.set(result.batchId, songListUUID)
      if (!isCurrent()) return
      if (!result.batchId) {
        if (missingAnalysisFiles.value.length) markDismissedSongList(songListUUID)
        return
      }

      clearDismissedSongList(songListUUID)
    } catch (error) {
      if (isCurrent() && missingAnalysisFiles.value.length) markDismissedSongList(songListUUID)
      console.error('queue playlist analysis failed', error)
    } finally {
      if (pendingPrompt.value?.isCurrent === isCurrent) pendingPrompt.value = undefined
      if (pendingPlaylistPrompts.get(songListUUID) === entry) {
        pendingPlaylistPrompts.delete(songListUUID)
      }
      releasePrompt()
    }
  }

  const playlistAnalysisActionVisible = computed(() => {
    if (shouldSkipAnalysisPrompt(songsAreaState.songListUUID)) return false
    if (!isDismissedSongList(songsAreaState.songListUUID)) return false
    if (manualAnalyzePending.value) return true
    const pendingPaths = new Set(
      runtime.manualKeyAnalysisPendingFilePaths.map(normalizeFilePathKey)
    )
    return missingAnalysisFiles.value.some(
      (filePath) => !pendingPaths.has(normalizeFilePathKey(filePath))
    )
  })

  const handleUserOpenedSongList = (
    songListUUID: string,
    options?: OpenSongListAnalysisPromptOptions
  ) => runAnalysisPrompt(songListUUID, false, options?.forceAnalysisPrompt === true)

  const analyzeDismissedPlaylist = async () => {
    if (!playlistAnalysisActionVisible.value) return
    await runAnalysisPrompt(songsAreaState.songListUUID, true, true)
  }

  return {
    playlistAnalysisActionVisible,
    playlistAnalysisActionPending: manualAnalyzePending,
    analysisPromptPending,
    handleUserOpenedSongList,
    analyzeDismissedPlaylist
  }
}
