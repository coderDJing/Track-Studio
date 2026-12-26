import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { isQqPlaybackUrl } from '@shared/qqMusic'
import { isIcloudPlaybackUrl } from '@shared/icloudLibrary'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { ref, onBeforeUnmount, shallowRef, watch } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import {
  getRekordboxPreviewWaveformRequestChannel,
  isRekordboxExternalPlaybackSource,
  resolveSongExternalWaveformSource
} from '@renderer/utils/rekordboxExternalSource'
import { WebAudioPlayer, canPlayHtmlAudio } from './webAudioPlayer'
import libraryUtils from '@renderer/utils/libraryUtils'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import {
  MINI_PLAYER_CHANNELS,
  type MiniPlayerOverlayConfirmPayload,
  type MiniPlayerOverlayResult
} from '@shared/miniPlayerWindow'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { IPioneerPreviewWaveformData } from 'src/types/globals'
import type { WaveformGlobalOverviewData } from '@shared/waveformSurfaceCache'
import { resolvePlayerWaveformTraceElapsedMs, sendPlayerWaveformTrace } from './playerWaveformTrace'
import { normalizePlaybackHandoffSeconds } from '@renderer/utils/mainWindowPlaybackHandoff'
import { resolveBrowserMainPlayerAnalysisIntent } from '@renderer/utils/playlistAnalysisGate'
import { queueNeteaseAwarePlayingAnalysis } from '@renderer/utils/neteaseLocalFiles'
import { resolveInitialPlaybackRangeStartSec } from '@shared/playbackRange'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import { loadRekordboxPlaybackRuntime } from '@renderer/utils/loadRekordboxPlaybackRuntime'
import { loadIcloudPlayerWaveform } from '@renderer/utils/icloudWaveformPreview'

type WaveformCacheResponse = {
  items?: Array<{
    filePath: string
    data: WaveformGlobalOverviewData | null
  }>
}

type PioneerPreviewWaveformResponse = {
  items?: Array<{ analyzePath: string; data: IPioneerPreviewWaveformData | null }>
}

type DecodePayload = {
  pcmData: Float32Array
  sampleRate: number
  channels: number
  totalFrames: number
  compactVisualWaveformData?: WaveformGlobalOverviewData | null
}

type DeleteSongsSummary = {
  removedPaths?: unknown
}

const PLAYER_FOREGROUND_ACTIVITY_CHANNEL = 'player:foreground-activity'

const resolveRemovedPaths = (summary: DeleteSongsSummary | null | undefined) =>
  Array.isArray(summary?.removedPaths)
    ? summary.removedPaths.filter((item): item is string => typeof item === 'string')
    : []

export type BrowserPlaybackResume = { currentSec: number; shouldPlay: boolean }

export function useSongLoader(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  audioPlayer: ReturnType<typeof shallowRef<WebAudioPlayer | null>>
  bpm: { value: number | string }
  waveformShow: { value: boolean }
  advanceMissingAudition: () => void
  setCoverByIPC: (filePath: string) => void
}) {
  const { runtime, audioPlayer, bpm, waveformShow, setCoverByIPC } = params
  const isAbortError = (error: unknown) =>
    error instanceof Error ? error.name === 'AbortError' : false

  const currentLoadRequestId = ref(0)
  const isLoadingBlob = ref(false)
  const ignoreNextEmptyError = ref(false)
  let waveformTraceStartedAt = 0
  let htmlPlaybackForegroundCleanup: (() => void) | null = null

  const sendPlaybackForegroundActivity = (
    state: 'start' | 'end',
    source: string,
    filePath: string,
    requestId: number,
    reason?: string
  ) => {
    window.electron.ipcRenderer.send(PLAYER_FOREGROUND_ACTIVITY_CHANNEL, {
      state,
      source,
      filePath,
      requestId,
      reason
    })
  }

  const clearHtmlPlaybackForegroundActivity = () => {
    htmlPlaybackForegroundCleanup?.()
    htmlPlaybackForegroundCleanup = null
  }

  const startHtmlPlaybackForegroundActivity = (
    playerInstance: WebAudioPlayer,
    filePath: string,
    requestId: number
  ) => {
    clearHtmlPlaybackForegroundActivity()
    let foregroundActive = true
    sendPlaybackForegroundActivity('start', 'html-load', filePath, requestId)

    const endForegroundActivity = (reason: string) => {
      if (!foregroundActive) return
      foregroundActive = false
      sendPlaybackForegroundActivity('end', 'html-load', filePath, requestId, reason)
    }
    const cleanup = () => {
      playerInstance.off('ready', handleReady)
      playerInstance.off('error', handleError)
      endForegroundActivity('cleanup')
    }
    const handleReady = () => {
      clearHtmlPlaybackForegroundActivity()
    }
    const handleError = () => {
      clearHtmlPlaybackForegroundActivity()
    }
    playerInstance.on('ready', handleReady)
    playerInstance.on('error', handleError)
    htmlPlaybackForegroundCleanup = cleanup
  }

  const resolveBrowserPlaybackHandoff = (filePath: string, durationSec: number) => {
    const handoff = runtime.mainWindowPlaybackHandoff
    if (!handoff || handoff.targetMode !== 'browser') return null
    if (!sameRendererFilePath(String(handoff.song?.filePath || '').trim(), filePath)) return null
    return {
      id: handoff.id,
      currentSec: normalizePlaybackHandoffSeconds(handoff.currentSec, durationSec),
      shouldPlay: handoff.shouldPlay
    }
  }

  const clearBrowserPlaybackHandoff = (handoffId: number) => {
    if (runtime.mainWindowPlaybackHandoff?.id !== handoffId) return
    runtime.mainWindowPlaybackHandoff = null
  }

  let cancelReadyListener: (() => void) | undefined

  const setAuditionFileMissing = (filePath: string, missing: boolean) => {
    const { playingSong, playingSongListData } = runtime.playingData
    for (const row of [playingSong, ...playingSongListData, ...runtime.externalPlaylist.songs]) {
      if (row && sameRendererFilePath(row.filePath, filePath)) row.fileMissing = missing
    }
    emitter.emit(missing ? 'songFileMissing' : 'songFileRestored', {
      listUUID: EXTERNAL_PLAYLIST_UUID,
      filePath
    })
  }

  let playOnReady: boolean | undefined
  let resumeSec: number | undefined
  const resolvePlaybackStart = (filePath: string, duration: number) => {
    const handoff = resolveBrowserPlaybackHandoff(filePath, duration)
    return {
      currentSec:
        resumeSec !== undefined
          ? normalizePlaybackHandoffSeconds(resumeSec, duration)
          : (handoff?.currentSec ??
            resolveInitialPlaybackRangeStartSec(
              runtime.setting,
              runtime.playingData.playingSong?.songStructure,
              duration,
              runtime.playingData.playingSong?.beatGridMap
            )),
      shouldPlay: playOnReady ?? handoff?.shouldPlay ?? true,
      handoffId: handoff?.id
    }
  }
  const getPendingPlaybackStart = (filePath: string, duration: number) =>
    isLoadingBlob.value ? resolvePlaybackStart(filePath, duration) : null

  const setLoadPlayIntent = (play: boolean) => {
    playOnReady = play
    const player = audioPlayer.value
    if (!player?.isReady()) return
    if (!play) {
      runtime.playerReady = true
      runtime.isSwitchingSong = false
      return
    }
    if (!isLoadingBlob.value) {
      runtime.playerReady = true
      runtime.isSwitchingSong = false
      if (!player.isPlaying()) player.play()
    }
  }
  let failedRequest = -1
  const handleSongLoadError = async (
    filePath: string | null,
    _isPreload: boolean,
    errorMessage?: string
  ) => {
    void _isPreload
    const request = currentLoadRequestId.value
    const currentListUUID = runtime.playingData.playingSongListUUID
    const stillCurrent = () =>
      currentLoadRequestId.value === request &&
      runtime.playingData.playingSongListUUID === currentListUUID &&
      sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)
    if (!filePath || !stillCurrent()) return
    if (failedRequest === request) return
    failedRequest = request
    cancelReadyListener?.()
    clearHtmlPlaybackForegroundActivity()
    const current = runtime.playingData.playingSong
    const qqDownload = current?.qqMusicOrigin && sameRendererFilePath(current.filePath, filePath)
    if (isQqPlaybackUrl(filePath) || qqDownload) {
      isLoadingBlob.value = false
      runtime.isSwitchingSong = false
      runtime.playerReady = false
      audioPlayer.value?.pause()
      const key = isQqPlaybackUrl(filePath)
        ? 'qqMusic.unavailable'
        : 'qqMusic.downloadPlaybackFailed'
      emitter.emit('songsArea/clipboardHint', { message: t(key) })
      return
    }
    if (isIcloudPlaybackUrl(filePath)) {
      isLoadingBlob.value = false
      runtime.isSwitchingSong = false
      runtime.playerReady = false
      audioPlayer.value?.pause()
      emitter.emit('icloud/playback-error', { url: filePath })
      return
    }
    const localFilePath = filePath
    const external = currentListUUID === EXTERNAL_PLAYLIST_UUID

    const stream = isNeteaseStreamSong(current)
    const recycleBin = currentListUUID === RECYCLE_BIN_UUID
    const managedPath =
      !external &&
      !stream &&
      !isExternalDjPlaybackSource(currentListUUID, current) &&
      libraryUtils.getLibraryTreeByUUID(currentListUUID)?.type === 'songList'
        ? libraryUtils.findDirPathByUuid(currentListUUID)
        : ''
    const canDeleteFile = !stream && (recycleBin || !!managedPath)
    try {
      audioPlayer.value?.pause()
      ignoreNextEmptyError.value = true
      audioPlayer.value?.empty()
      runtime.playerReady = false
      runtime.isSwitchingSong = false
      isLoadingBlob.value = false

      const queue = () => runtime.playingData.playingSongListData
      if (!stream && queue().some((item) => sameRendererFilePath(item.filePath, localFilePath))) {
        const exists = await window.electron.ipcRenderer
          .invoke('check-path-exists', localFilePath)
          .catch(() => true)
        if (!stillCurrent()) return
        if (exists === false) {
          if (external) {
            setAuditionFileMissing(localFilePath, true)
            if (runtime.setting.autoPlayNextSong) params.advanceMissingAudition()
          } else {
            for (const row of queue()) {
              if (sameRendererFilePath(row.filePath, localFilePath)) row.fileMissing = true
            }
            emitter.emit('songFileMissing', { listUUID: currentListUUID, filePath: localFilePath })
            runtime.playingData.playingSong =
              adjacentPlayableSong(queue(), current, 1) ??
              adjacentPlayableSong(queue(), current, -1)
          }
          return
        }
      }

      bpm.value = 'N/A'
      console.error('[播放失败]', filePath, errorMessage || '未知错误')
      const content = canDeleteFile
        ? [t('tracks.cannotPlay')]
        : [
            t('tracks.cannotPlaySource'),
            stream ? current?.title || current?.fileName || '' : localFilePath
          ]
      if (errorMessage) content.push(errorMessage)
      if (canDeleteFile) content.push(t('tracks.cannotPlayHint'))

      const dialog = {
        title: t('common.error'),
        content,
        confirmText: t(
          external
            ? 'tracks.removeFromAudition'
            : recycleBin
              ? 'recycleBin.permanentlyDelete'
              : 'recycleBin.moveToRecycleBin'
        ),
        ...(external ? { cancelText: t('common.close') } : {}),
        confirmShow: external || canDeleteFile
      } satisfies MiniPlayerOverlayConfirmPayload
      let confirmed: boolean
      if (runtime.miniPlayerSession.open) {
        const result: MiniPlayerOverlayResult = await window.electron.ipcRenderer.invoke(
          MINI_PLAYER_CHANNELS.showOverlay,
          { kind: 'confirm', payload: dialog }
        )
        confirmed = result.type === 'confirm' && result.ok
      } else {
        confirmed = (await confirm(dialog)) === 'confirm'
      }
      if (!stillCurrent()) return
      if (external && confirmed) {
        removeExternalPlaylistSongs([localFilePath])
        return
      }
      if (canDeleteFile && confirmed) {
        let removedPathsForEvent: string[] = []
        if (recycleBin) {
          const summary = (await window.electron.ipcRenderer.invoke('permanentlyDelSongs', [
            localFilePath
          ])) as DeleteSongsSummary | null
          removedPathsForEvent = resolveRemovedPaths(summary)
        } else {
          const summary = (await window.electron.ipcRenderer.invoke('delSongsAwaitable', {
            filePaths: [localFilePath],
            songListPath: managedPath
          })) as DeleteSongsSummary | null
          removedPathsForEvent = resolveRemovedPaths(summary)
        }
        if (removedPathsForEvent.length === 0) return

        const errorIndex = runtime.playingData.playingSongListData.findIndex((item) =>
          sameRendererFilePath(item.filePath, localFilePath)
        )
        if (stillCurrent() && errorIndex !== -1)
          runtime.playingData.playingSongListData.splice(errorIndex, 1)

        if (stillCurrent()) {
          runtime.playingData.playingSong = null
          runtime.playingData.playingSongListUUID = ''
          if (audioPlayer.value) {
            ignoreNextEmptyError.value = true
            audioPlayer.value.empty()
          }
        }

        if (removedPathsForEvent.length > 0) {
          emitter.emit('songsRemoved', {
            listUUID: currentListUUID,
            paths: removedPathsForEvent
          })
          const changedPlaylistUuids = new Set<string>([RECYCLE_BIN_UUID])
          if (currentListUUID) changedPlaylistUuids.add(currentListUUID)
          emitter.emit('playlistContentChanged', { uuids: Array.from(changedPlaylistUuids) })
        }
      } else if (canDeleteFile) {
        runtime.playingData.playingSong = null
        runtime.playingData.playingSongListUUID = ''
        waveformShow.value = false
      }
    } catch (error) {
      console.error('[player] Could not handle playback error', error)
    }
  }

  const resolveBpmValue = () => {
    const cachedBpm = projectSongBeatGridMapV2ToFixedGrid(
      runtime.playingData.playingSong?.beatGridMap
    )?.bpm
    if (typeof cachedBpm === 'number' && Number.isFinite(cachedBpm) && cachedBpm > 0) {
      bpm.value = cachedBpm
      return true
    }
    bpm.value = ''
    return false
  }

  const tracePlayerWaveform = (
    scope: string,
    stage: string,
    filePath?: string | null,
    payload?: Record<string, unknown>
  ) => {
    sendPlayerWaveformTrace(scope, stage, {
      requestId: currentLoadRequestId.value,
      filePath: typeof filePath === 'string' ? filePath : runtime.playingData.playingSong?.filePath,
      elapsedMs: resolvePlayerWaveformTraceElapsedMs(waveformTraceStartedAt),
      ...payload
    })
  }

  const fetchWaveformCache = async (filePath: string, requestId: number) => {
    const playingSong = runtime.playingData.playingSong
    const playingListUUID = runtime.playingData.playingSongListUUID
    const isExternalRekordbox = isRekordboxExternalPlaybackSource(playingListUUID, playingSong)
    if (
      isExternalRekordbox &&
      (playingSong?.externalSourceKind === 'desktop' ||
        String(playingListUUID || '')
          .trim()
          .toLowerCase()
          .startsWith('desktop:'))
    ) {
      return false
    }
    let response: WaveformCacheResponse | null
    tracePlayerWaveform('loader', 'formal-cache:query-start', filePath)
    try {
      response = await window.electron.ipcRenderer.invoke('waveform-global-overview-cache:batch', {
        filePaths: [filePath],
        queueIfMissing: false,
        manualOnly: isExternalRekordbox
      })
    } catch {
      response = null
    }

    if (requestId !== currentLoadRequestId.value) return false
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return false

    const item = response?.items?.find((entry) => sameRendererFilePath(entry.filePath, filePath))
    const compactVisualWaveformData = item?.data ?? null
    const playerInstance = audioPlayer.value
    if (!playerInstance) return false
    if (!compactVisualWaveformData) {
      tracePlayerWaveform('loader', 'formal-cache:miss', filePath)
      return false
    }
    playerInstance.setPioneerPreviewWaveformData(null)
    playerInstance.setCompactVisualWaveformData(compactVisualWaveformData)
    tracePlayerWaveform('loader', 'formal-cache:hit', filePath, {
      duration: Number(compactVisualWaveformData.duration || 0),
      sampleRate: Number(compactVisualWaveformData.sampleRate || 0),
      detailRate: Number(compactVisualWaveformData.detailRate || 0)
    })
    return true
  }

  let previewSequence = 0
  const fetchPioneerPreviewWaveform = async (
    filePath: string,
    sourceKind: 'usb' | 'desktop',
    rootPath: string,
    analyzePath: string,
    requestId: number
  ) => {
    const sequence = ++previewSequence
    let response: PioneerPreviewWaveformResponse | null
    try {
      response = await window.electron.ipcRenderer.invoke(
        getRekordboxPreviewWaveformRequestChannel(sourceKind),
        rootPath,
        [analyzePath],
        runtime.setting.rekordboxWaveformStyle
      )
    } catch {
      response = null
    }

    if (requestId !== currentLoadRequestId.value) return
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return

    if (sequence !== previewSequence) return
    const item = response?.items?.find((entry) =>
      sameRendererFilePath(entry.analyzePath, analyzePath)
    )
    const data = item?.data ?? null
    const playerInstance = audioPlayer.value
    if (!playerInstance) return
    playerInstance.setPioneerPreviewWaveformData(data)
    tracePlayerWaveform(
      'loader',
      data ? 'pioneer-preview:ready' : 'pioneer-preview:miss',
      filePath,
      {
        sourceKind,
        analyzePath
      }
    )
  }

  watch(
    () => runtime.setting.rekordboxWaveformStyle,
    () => {
      const song = runtime.playingData.playingSong
      if (!song || !audioPlayer.value || audioPlayer.value.compactVisualWaveformData) return
      const source = resolveSongExternalWaveformSource(song, {
        rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
        sourceKind: runtime.pioneerDeviceLibrary.selectedSourceKind || undefined
      })
      if (!source || source.analyzePath.startsWith('engine-dj/')) return
      void fetchPioneerPreviewWaveform(
        song.filePath,
        source.sourceKind,
        source.rootPath,
        source.analyzePath,
        currentLoadRequestId.value
      )
    }
  )

  const startPlaybackWhenReady = (
    playerInstance: WebAudioPlayer,
    filePath: string,
    requestId: number
  ) => {
    const startPlay = () => {
      if (requestId !== currentLoadRequestId.value || requestId === failedRequest) return
      cancelReadyListener?.()
      if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
      if (
        runtime.playingData.playingSongListUUID === EXTERNAL_PLAYLIST_UUID &&
        runtime.playingData.playingSong?.fileMissing
      ) {
        setAuditionFileMissing(filePath, false)
      }
      const duration = playerInstance.getDuration()
      const { currentSec, shouldPlay, handoffId } = resolvePlaybackStart(filePath, duration)
      try {
        if (!shouldPlay) {
          playerInstance.seek(currentSec)
          runtime.playerReady = true
          runtime.isSwitchingSong = false
          return
        }
        playerInstance.play(currentSec)
      } catch (playError: unknown) {
        if (isAbortError(playError)) {
          runtime.isSwitchingSong = false
          runtime.playerReady = playerInstance.isReady()
        } else {
          void handleSongLoadError(filePath, false)
        }
      } finally {
        if (handoffId !== undefined) clearBrowserPlaybackHandoff(handoffId)
        isLoadingBlob.value = false
      }
    }

    if (playerInstance.isReady()) {
      startPlay()
      return
    }

    playerInstance.on('ready', startPlay)
    cancelReadyListener = () => {
      playerInstance.off('ready', startPlay)
      cancelReadyListener = undefined
    }
  }

  const handleLoadSong = async (filePath: string, requestId: number) => {
    if (requestId !== currentLoadRequestId.value) return
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return

    const playerInstance = audioPlayer.value
    if (!playerInstance) return

    const cloudPlayback = isIcloudPlaybackUrl(filePath)
    setCoverByIPC(filePath)
    // Transport visibility is independent from optional analyzed waveform data.
    waveformShow.value = true
    resolveBpmValue()
    playerInstance.setPioneerPreviewWaveformData(null)

    isLoadingBlob.value = true

    const useHtmlPlayback = canPlayHtmlAudio(filePath)
    const currentSong = runtime.playingData.playingSong
    if (currentSong && isRekordboxExternalPlaybackSource('', currentSong)) {
      void loadRekordboxPlaybackRuntime(currentSong)
        .then((resolved) => {
          if (requestId !== currentLoadRequestId.value) return
          if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
          runtime.playingData.playingSong = resolved
          resolveBpmValue()
          emitter.emit('horizontalBrowse/shared-grid-batch-updated', [resolved])
        })
        .catch((error) => console.error('[rekordbox] load playback runtime failed', error))
    }
    const externalWaveformSource = resolveSongExternalWaveformSource(currentSong, {
      rootPath: runtime.pioneerDeviceLibrary.selectedSourceRootPath,
      sourceKind: runtime.pioneerDeviceLibrary.selectedSourceKind || undefined
    })
    tracePlayerWaveform('loader', 'load:start', filePath, {
      useHtmlPlayback,
      hasExternalWaveformSource: Boolean(externalWaveformSource)
    })
    try {
      playerInstance.setCompactVisualWaveformData(null)
      if (useHtmlPlayback) {
        startHtmlPlaybackForegroundActivity(playerInstance, filePath, requestId)
        playerInstance.loadFile(filePath)

        if (requestId === failedRequest) return
        startPlaybackWhenReady(playerInstance, filePath, requestId)
        // 播放票只出声。波形用已经落在本机的列表预览，不排队曲库分析，也不把票地址当本地文件去读。
        if (isQqPlaybackUrl(filePath)) return
        if (cloudPlayback) {
          void loadIcloudPlayerWaveform(runtime.playingData.playingSong).then((data) => {
            if (!data || requestId !== currentLoadRequestId.value) return
            if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
            playerInstance.setCompactVisualWaveformData(data)
          })
          return
        }

        if (externalWaveformSource) {
          void (async () => {
            if (externalWaveformSource.sourceKind === 'usb') {
              const hasManual = await fetchWaveformCache(filePath, requestId)
              if (hasManual) return
            }
            if (requestId !== currentLoadRequestId.value) return
            if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
            await fetchPioneerPreviewWaveform(
              filePath,
              externalWaveformSource.sourceKind,
              externalWaveformSource.rootPath,
              externalWaveformSource.analyzePath,
              requestId
            )
          })()
        } else {
          void (async () => {
            const hasCachedWaveform = await fetchWaveformCache(filePath, requestId)
            if (hasCachedWaveform) return
            if (requestId !== currentLoadRequestId.value) return
            if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
            tracePlayerWaveform('loader', 'formal-cache:queue-generation', filePath)
            queueNeteaseAwarePlayingAnalysis(runtime, filePath)
          })()
        }
      } else {
        clearHtmlPlaybackForegroundActivity()
        playerInstance.empty()
        tracePlayerWaveform('loader', 'pcm-decode:request', filePath)
        const isRekordboxReadOnly = isRekordboxExternalPlaybackSource(
          runtime.playingData.playingSongListUUID,
          currentSong
        )
        const analysisIntent = resolveBrowserMainPlayerAnalysisIntent(runtime)
        window.electron.ipcRenderer.send('readSongFile', filePath, String(requestId), {
          analysisAuthority: !isRekordboxReadOnly ? 'frkb' : undefined,
          skipPlaybackGridAnalysis: isRekordboxReadOnly,
          onlyIfQueued: analysisIntent === 'promote-if-queued',
          suppressFrkbWaveformData: isRekordboxReadOnly
        })
      }
    } catch (loadError: unknown) {
      if (
        requestId !== currentLoadRequestId.value ||
        !sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)
      )
        return
      isLoadingBlob.value = false
      clearHtmlPlaybackForegroundActivity()
      if (!isAbortError(loadError)) {
        await handleSongLoadError(filePath, false)
      }
    }
  }

  const requestLoadSong = (filePath: string, resume?: BrowserPlaybackResume) => {
    const normalized = typeof filePath === 'string' ? filePath.trim() : ''
    if (!normalized) return

    isLoadingBlob.value = false
    if (audioPlayer.value) {
      if (audioPlayer.value.isPlaying()) audioPlayer.value.pause()
      ignoreNextEmptyError.value = true
    }

    cancelReadyListener?.()
    resumeSec = resume?.currentSec
    playOnReady = resume?.shouldPlay
    runtime.playerReady = false
    runtime.isSwitchingSong = true

    const newRequestId = currentLoadRequestId.value + 1
    currentLoadRequestId.value = newRequestId
    waveformTraceStartedAt = performance.now()
    tracePlayerWaveform('loader', 'request-load', normalized)
    void handleLoadSong(normalized, newRequestId)
  }

  const handleWaveformUpdated = (_event: unknown, payload: { filePath?: string }) => {
    const filePath = typeof payload?.filePath === 'string' ? payload.filePath.trim() : ''
    if (!filePath) return
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
    tracePlayerWaveform('loader', 'formal-cache:updated-event', filePath)
    void fetchWaveformCache(filePath, currentLoadRequestId.value)
  }

  const handleReadedSongFile = (
    _event: unknown,
    payload: DecodePayload,
    filePath: string,
    requestId: string
  ) => {
    const requestNumber = Number(requestId)
    if (!Number.isFinite(requestNumber)) return
    if (requestNumber !== currentLoadRequestId.value) return
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return

    const playerInstance = audioPlayer.value
    if (!playerInstance) return

    try {
      const loaded = playerInstance.loadPCM({
        pcmData: payload?.pcmData ?? new Float32Array(0),
        sampleRate: payload?.sampleRate ?? 0,
        channels: payload?.channels ?? 1,
        totalFrames: payload?.totalFrames ?? 0,
        compactVisualWaveformData: payload?.compactVisualWaveformData ?? null,
        filePath
      })
      if (!loaded) return
      tracePlayerWaveform('loader', 'pcm-decode:ready', filePath, {
        sampleRate: Number(payload?.sampleRate || 0),
        channels: Number(payload?.channels || 0),
        totalFrames: Number(payload?.totalFrames || 0),
        hasFormalWaveform: Boolean(payload?.compactVisualWaveformData)
      })
      startPlaybackWhenReady(playerInstance, filePath, requestNumber)
    } catch (error: unknown) {
      isLoadingBlob.value = false
      if (!isAbortError(error)) {
        void handleSongLoadError(filePath, false)
      }
    }
  }

  const handleReadSongFileError = (
    _event: unknown,
    filePath: string,
    message: string,
    requestId: string
  ) => {
    const requestNumber = Number(requestId)
    if (!Number.isFinite(requestNumber)) return
    if (requestNumber !== currentLoadRequestId.value) return
    if (!sameRendererFilePath(runtime.playingData.playingSong?.filePath, filePath)) return
    isLoadingBlob.value = false
    void handleSongLoadError(filePath, false, message)
  }

  window.electron.ipcRenderer.on('song-waveform-updated', handleWaveformUpdated)
  window.electron.ipcRenderer.on('readedSongFile', handleReadedSongFile)
  window.electron.ipcRenderer.on('readSongFileError', handleReadSongFileError)

  onBeforeUnmount(() => {
    currentLoadRequestId.value++
    cancelReadyListener?.()
    clearHtmlPlaybackForegroundActivity()
    window.electron.ipcRenderer.removeListener('song-waveform-updated', handleWaveformUpdated)
    window.electron.ipcRenderer.removeListener('readedSongFile', handleReadedSongFile)
    window.electron.ipcRenderer.removeListener('readSongFileError', handleReadSongFileError)
  })

  return {
    currentLoadRequestId,
    isLoadingBlob,
    ignoreNextEmptyError,
    setLoadPlayIntent,
    getPendingPlaybackStart,
    requestLoadSong,
    handleSongLoadError
  }
}
