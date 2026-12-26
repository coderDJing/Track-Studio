import { computed, onMounted, onUnmounted, ref, watch, type Ref, type ComputedRef } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import type { WebAudioPlayer } from '@renderer/pages/modules/songPlayer/webAudioPlayer'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import {
  MINI_PLAYER_CHANNELS,
  miniPlayerPlaybackTarget,
  miniPlayerTrackTarget,
  type MiniPlayerCommand,
  type MiniPlayerHostState,
  type MiniPlayerPlayhead,
  type MiniPlayerSession
} from '@shared/miniPlayerWindow'
import type {
  LibraryTransferActionMode,
  LibraryTransferTarget
} from '@renderer/utils/libraryTransfer'
import { cloneMiniPlayerHostState } from '@renderer/composables/miniPlayer/miniPlayerStateClone'
import { cloneMiniPlayerTaskProgress } from '@shared/miniPlayerTaskProgress'
import { isRuntimeLibraryTree } from '@renderer/utils/appRuntimeStateGuards'
import {
  normalizePlaybackRangeSectionKinds,
  resolvePlaybackRangeHandleVisual
} from '@shared/playbackRange'
import { resolvePlaybackDeleteAllAboveTarget } from '@shared/playbackDeleteAllAbove'
import { resolvePlaybackDeleteAllAboveLibraryType } from '@renderer/pages/modules/songPlayer/usePlayerDeleteAllAbove'
import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import { isWindowsPathPlatform } from '@shared/filePathComparison'
import { isQqDownloadsPlayback } from '@shared/qqMusic'
import { removeQqPlayerDownloads } from '@renderer/utils/qqMusicSourceActions'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { MAIN_WINDOW_VOLUME_CHANGED_EVENT } from '@renderer/utils/windowVolume'
import emitter from '@renderer/utils/mitt'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'

type MiniPlayerHostActions = {
  play: () => void
  pause: () => void
  togglePlayPause: () => void
  nextSong: () => void
  previousSong: () => void
  fastForward: () => void
  fastBackward: () => void
  delSong: (options?: { confirmed?: boolean }) => void | Promise<void>
  delAllAbove: (options?: { confirmed?: boolean }) => void | Promise<void>
  handleMoveSong: (
    targetUuid: string,
    remote?: {
      libraryName: LibraryTransferTarget
      actionMode: LibraryTransferActionMode
    }
  ) => Promise<void>
  exportTrackWithFolder: (folderPath: string, deleteAfter: boolean) => Promise<void>
  jumpSection: (direction: -1 | 1) => void
  playAtSeconds: (seconds: number) => void
  seekPercent: (percent: number) => void
  setPlaybackRangeStartPercent: (value: number) => void
  setPlaybackRangeEndPercent: (value: number) => void
  savePlaybackRange: () => void | Promise<void>
  togglePlaybackRange: () => void | Promise<void>
  setVolume: (value: number) => void
  getVolume: () => number
}

export function useMiniPlayerHost(params: {
  runtime: ReturnType<typeof useRuntimeStore>
  audioPlayer: Ref<WebAudioPlayer | null>
  isPlaying: ComputedRef<boolean>
  playerCurrentSeconds: Ref<number>
  playerWaveformDurationSec: ComputedRef<number>
  playerWaveformRenderRevision: Ref<number>
  waveformShow: Ref<boolean>
  actions: MiniPlayerHostActions
}) {
  const session = computed(() => params.runtime.miniPlayerSession)
  const isMiniPlayerOpen = computed(() => session.value.open)
  const streamId = crypto.randomUUID()
  const playbackTarget = ref('')
  let volumeCommandId: number | undefined
  let opening = false
  let closing = false
  let playheadSequence = 0
  const HOST_PLAYHEAD_STALL_THRESHOLD_MS = 1500
  const HOST_PLAYHEAD_STALL_COOLDOWN_MS = 15_000
  const HOST_PLAYHEAD_WATCH_INTERVAL_MS = 500
  let lastHostPublishAtMs = 0
  let lastHostWatchFiredAtMs = 0
  let lastHostStallReportAtMs = 0
  let hostWatchTimer: number | null = null

  const resolveIsPlaying = () => params.audioPlayer.value?.isPlaying() ?? params.isPlaying.value

  const currentTrack = computed(() => {
    const data = params.runtime.playingData
    return miniPlayerPlaybackTarget(data.playingSongListUUID, data.playingSong)
  })
  const hasCurrentAudio = computed(() => {
    const player = params.audioPlayer.value
    const filePath = params.runtime.playingData.playingSong?.filePath
    return (
      !!filePath &&
      !!player &&
      params.runtime.playerReady &&
      !params.runtime.isSwitchingSong &&
      params.waveformShow.value &&
      sameRendererFilePath(player.getLoadedFilePath(), filePath)
    )
  })
  watch(
    [currentTrack, hasCurrentAudio, params.audioPlayer],
    () => {
      playbackTarget.value = hasCurrentAudio.value ? crypto.randomUUID() : ''
    },
    { immediate: true, flush: 'sync' }
  )

  const buildPlayhead = (): MiniPlayerPlayhead => ({
    streamId,
    playbackTarget: playbackTarget.value,
    durationSeconds: hasCurrentAudio.value ? params.playerWaveformDurationSec.value : 0,
    currentSeconds: hasCurrentAudio.value ? params.playerCurrentSeconds.value : 0,
    isPlaying: hasCurrentAudio.value && resolveIsPlaying(),
    volume: params.actions.getVolume(),
    volumeCommandId,
    sequence: ++playheadSequence,
    publishedAtMs: Date.now()
  })

  const aboveTarget = computed(() => {
    const playingSong = params.runtime.playingData.playingSong
    const listUuid = String(params.runtime.playingData.playingSongListUUID || '')
    if (
      (playingSong?.qqMusicOrigin && !isQqDownloadsPlayback(listUuid, playingSong)) ||
      isExternalDjPlaybackSource(listUuid, playingSong)
    ) {
      return null
    }
    return resolvePlaybackDeleteAllAboveTarget({
      listUuid,
      listData: params.runtime.playingData.playingSongListData,
      playingSong,
      libraryType: resolvePlaybackDeleteAllAboveLibraryType(params.runtime, listUuid, playingSong),
      caseInsensitiveFilePath: isWindowsPathPlatform(
        params.runtime.setting.platform || params.runtime.platform
      )
    })
  })
  const aboveKeys = computed(() =>
    JSON.stringify(
      aboveTarget.value?.songs.map((song) => [song.filePath, song.setItemId, song.mixtapeItemId]) ||
        []
    )
  )
  const aboveRevision = computed<{ keys: string; id: string }>((previous) => {
    const keys = aboveKeys.value
    return previous?.keys === keys ? previous : { keys, id: crypto.randomUUID() }
  })
  const hasPrev = computed(
    () =>
      !!adjacentPlayableSong(
        params.runtime.playingData.playingSongListData,
        params.runtime.playingData.playingSong,
        -1
      )
  )
  const hasNext = computed(
    () =>
      !!adjacentPlayableSong(
        params.runtime.playingData.playingSongListData,
        params.runtime.playingData.playingSong,
        1
      )
  )
  const matchesTrack = (target: string) => {
    const { playingSongListUUID, playingSong } = params.runtime.playingData
    return !!target && target === miniPlayerTrackTarget(playingSongListUUID, playingSong)
  }

  const buildHostState = (): MiniPlayerHostState => {
    const player = params.audioPlayer.value
    const aboveCount = aboveTarget.value?.songs.length || 0
    return cloneMiniPlayerHostState({
      ...buildPlayhead(),
      song: (params.runtime.playingData.playingSong as ISongInfo | null) || null,
      playingSongListUUID: String(params.runtime.playingData.playingSongListUUID || ''),
      waveformMode: params.runtime.setting.waveformMode === 'full' ? 'full' : 'half',
      compactVisualWaveform: hasCurrentAudio.value
        ? (player?.compactVisualWaveformData ?? null)
        : null,
      pioneerPreviewWaveform: hasCurrentAudio.value
        ? (player?.pioneerPreviewWaveformData ?? null)
        : null,
      playbackRange: resolvePlaybackRangeHandleVisual(
        params.runtime.setting,
        params.runtime.playingData.playingSong?.songStructure,
        params.playerWaveformDurationSec.value,
        params.runtime.playingData.playingSong?.beatGridMap
      ),
      canDeleteAllAbove: aboveCount > 0,
      deleteAllAboveCount: aboveCount,
      aboveRevision: aboveRevision.value.id,
      hasPrev: hasPrev.value,
      hasNext: hasNext.value,
      taskProgress: params.runtime.bottomInfoTaskProgress
    })
  }

  const publishHostState = (beforePresentation = false) => {
    if (!beforePresentation && !isMiniPlayerOpen.value) return
    window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.hostState, buildHostState())
  }

  const PLAYHEAD_PLAYING_THROTTLE_MS = 100
  const PLAYHEAD_JUMP_THRESHOLD_SEC = 0.35
  let lastPublishedPlayheadSec = -1

  const publishPlayhead = (force = true, barJumpUnavailable = false) => {
    if (!isMiniPlayerOpen.value) return
    const nowMs = Date.now()
    const currentSec = params.playerCurrentSeconds.value
    if (
      !force &&
      params.runtime.playingData.playing &&
      lastHostPublishAtMs > 0 &&
      nowMs - lastHostPublishAtMs < PLAYHEAD_PLAYING_THROTTLE_MS &&
      Math.abs(currentSec - lastPublishedPlayheadSec) <= PLAYHEAD_JUMP_THRESHOLD_SEC
    ) {
      return
    }
    lastHostPublishAtMs = nowMs
    lastPublishedPlayheadSec = currentSec
    const payload = buildPlayhead()
    if (barJumpUnavailable) payload.barJumpUnavailable = true
    window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.playhead, payload)
  }
  const showBarJumpHint = () => publishPlayhead(true, true)

  const canEnterMiniPlayer = () =>
    params.runtime.mainWindowBrowseMode === 'browser' &&
    !!params.runtime.playingData.playingSong &&
    params.waveformShow.value

  const closeMiniPlayer = async () => {
    if (closing || (!opening && !isMiniPlayerOpen.value)) return
    closing = true
    try {
      await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.close)
    } finally {
      closing = false
    }
  }

  const toggleMiniPlayer = async () => {
    if (opening || closing) return
    if (isMiniPlayerOpen.value) {
      await closeMiniPlayer()
      return
    }
    if (!canEnterMiniPlayer()) return
    opening = true
    try {
      const result: MiniPlayerSession = await window.electron.ipcRenderer
        .invoke(MINI_PLAYER_CHANNELS.open, params.runtime.setting.hiddenPlayControlArea)
        .catch(() => ({ open: false, alwaysOnTop: false }))
      if (!result?.open && canEnterMiniPlayer()) {
        await confirm({
          title: t('common.error'),
          content: [t('player.miniWindowOpenFailed')],
          confirmShow: false
        })
      }
    } finally {
      opening = false
    }
  }

  const handleSession = (_event: unknown, payload: MiniPlayerSession) => {
    if (!payload?.open) volumeCommandId = undefined
    params.runtime.miniPlayerSession = {
      open: !!payload?.open,
      alwaysOnTop: payload?.alwaysOnTop !== false
    }
    if (params.runtime.miniPlayerSession.open) {
      publishHostState()
    }
  }

  const handleRendererReady = () => {
    volumeCommandId = undefined
    if (canEnterMiniPlayer()) publishHostState(true)
    else void window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.close)
  }

  const handleCommand = async (_event: unknown, command: MiniPlayerCommand) => {
    if (!command || typeof command !== 'object') return
    if (
      (command.type === 'delete' ||
        command.type === 'deleteAllAbove' ||
        command.type === 'export' ||
        command.type === 'applyTransfer') &&
      !matchesTrack(command.target)
    )
      return
    if (
      command.type === 'jumpSection' ||
      command.type === 'playAtSeconds' ||
      command.type === 'seekPercent' ||
      command.type === 'savePlaybackRange'
    ) {
      if (
        params.runtime.isSwitchingSong ||
        !params.runtime.playerReady ||
        !command.target ||
        command.target !== playbackTarget.value
      )
        return
    }
    switch (command.type) {
      case 'play':
        params.actions.play()
        break
      case 'pause':
        params.actions.pause()
        break
      case 'togglePlayPause':
        params.actions.togglePlayPause()
        break
      case 'next':
        params.actions.nextSong()
        break
      case 'previous':
        params.actions.previousSong()
        break
      case 'fastForward':
        params.actions.fastForward()
        break
      case 'fastBackward':
        params.actions.fastBackward()
        break
      case 'jumpSection':
        if (command.direction === -1 || command.direction === 1)
          params.actions.jumpSection(command.direction)
        return
      case 'playAtSeconds':
        if (Number.isFinite(command.seconds)) params.actions.playAtSeconds(command.seconds)
        return
      case 'seekPercent':
        if (Number.isFinite(command.percent)) params.actions.seekPercent(command.percent)
        return
      case 'savePlaybackRange':
        if (!Number.isFinite(command.value) || command.value < 0 || command.value > 100) return
        if (command.edge === 'start') params.actions.setPlaybackRangeStartPercent(command.value)
        else if (command.edge === 'end') params.actions.setPlaybackRangeEndPercent(command.value)
        else return
        await params.actions.savePlaybackRange()
        break
      case 'togglePlaybackRange':
        await params.actions.togglePlaybackRange()
        break
      case 'setVolume':
        if (
          !Number.isFinite(command.value) ||
          !Number.isSafeInteger(command.commandId) ||
          command.commandId <= 0
        )
          return
        volumeCommandId = command.commandId
        params.actions.setVolume(command.value)
        publishPlayhead()
        return
      case 'delete':
        await params.actions.delSong({ confirmed: command.confirmed === true })
        break
      case 'deleteQqDownloads': {
        const data = params.runtime.playingData
        if (
          !isQqDownloadsPlayback(data.playingSongListUUID, data.playingSong) ||
          data.playingSong?.qqMusicOrigin?.mid !== command.mid
        )
          break
        await removeQqPlayerDownloads(command.above, async (prompt) => {
          const result = await window.electron.ipcRenderer.invoke(
            MINI_PLAYER_CHANNELS.showOverlay,
            {
              kind: 'confirm',
              payload: {
                ...prompt,
                destructive: prompt.confirmShow !== false,
                confirmOnEnter: prompt.confirmShow !== false ? false : undefined
              },
              anchor: command.anchor
            }
          )
          return result?.type === 'confirm' && result.ok === true
        })
        break
      }
      case 'deleteAllAbove':
        if (command.aboveRevision !== aboveRevision.value.id) return
        await params.actions.delAllAbove({ confirmed: command.confirmed === true })
        break
      case 'export':
        await params.actions.exportTrackWithFolder(command.folderPath, !!command.deleteAfter)
        break
      case 'applyTransfer': {
        try {
          const tree = await window.electron.ipcRenderer.invoke('getLibrary')
          if (isRuntimeLibraryTree(tree)) {
            params.runtime.libraryTree = tree
            params.runtime.oldLibraryTree = JSON.parse(JSON.stringify(tree))
          }
        } catch {}
        if (!matchesTrack(command.target)) return
        await params.actions.handleMoveSong(command.targetUuid, {
          libraryName: command.libraryName,
          actionMode: command.actionMode
        })
        break
      }
      default:
        break
    }
    publishHostState()
  }

  watch(
    () => [
      currentTrack.value,
      playbackTarget.value,
      isMiniPlayerOpen.value ? aboveRevision.value.id : '',
      hasPrev.value,
      hasNext.value,
      params.runtime.playingData.playingSong?.hotCues,
      params.runtime.playingData.playingSong?.memoryCues,
      params.runtime.playingData.playingSong?.songStructure,
      params.runtime.playingData.playingSong?.beatGridMap?.signature,
      params.runtime.playingData.playingSong?.rekordboxPhrase,
      params.runtime.playingData.playingSong?.title,
      params.runtime.playingData.playingSong?.artist,
      params.runtime.playingData.playingSong?.album,
      params.runtime.playingData.playingSong?.label,
      params.runtime.playingData.playingSong?.bpm,
      params.runtime.playingData.playingSong?.key,
      params.isPlaying.value,
      params.playerWaveformDurationSec.value,
      params.playerWaveformRenderRevision.value,
      params.runtime.setting.waveformMode,
      params.runtime.setting.themeMode,
      params.runtime.setting.enablePlaybackRange,
      params.runtime.setting.playbackRangeMode,
      params.runtime.setting.startPlayPercent,
      params.runtime.setting.endPlayPercent,
      params.runtime.setting.playbackRangeSectionMatchMode,
      params.runtime.setting.playbackRangeSectionPreRollBars,
      normalizePlaybackRangeSectionKinds(params.runtime.setting.playbackRangeSectionKinds).join('|')
    ],
    () => publishHostState()
  )

  const publishTaskProgress = () => {
    if (!isMiniPlayerOpen.value) return
    window.electron.ipcRenderer.send(
      MINI_PLAYER_CHANNELS.taskProgress,
      cloneMiniPlayerTaskProgress(params.runtime.bottomInfoTaskProgress)
    )
  }

  watch(
    () => [
      params.runtime.bottomInfoTaskProgress.visible,
      params.runtime.bottomInfoTaskProgress.percent
    ],
    () => publishTaskProgress()
  )

  watch(
    () => params.playerCurrentSeconds.value,
    () => publishPlayhead(false)
  )

  const stopHostPlayheadWatch = () => {
    if (hostWatchTimer === null) return
    window.clearInterval(hostWatchTimer)
    hostWatchTimer = null
  }

  watch(
    isMiniPlayerOpen,
    (open) => {
      stopHostPlayheadWatch()
      if (!open) return
      const nowMs = Date.now()
      lastHostPublishAtMs = nowMs
      lastHostWatchFiredAtMs = nowMs
      hostWatchTimer = window.setInterval(() => {
        const now = Date.now()
        const intervalLateMs = Math.max(
          0,
          now - lastHostWatchFiredAtMs - HOST_PLAYHEAD_WATCH_INTERVAL_MS
        )
        lastHostWatchFiredAtMs = now
        if (!isMiniPlayerOpen.value || !resolveIsPlaying() || lastHostPublishAtMs === 0) return
        const stalledMs = now - lastHostPublishAtMs
        if (
          stalledMs < HOST_PLAYHEAD_STALL_THRESHOLD_MS ||
          now - lastHostStallReportAtMs < HOST_PLAYHEAD_STALL_COOLDOWN_MS
        ) {
          return
        }
        lastHostStallReportAtMs = now
        window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.hostPlayheadStall, {
          stalledMs: Math.round(stalledMs),
          intervalLateMs: Math.round(intervalLateMs),
          visibilityState: document.visibilityState,
          documentHidden: document.hidden,
          documentHasFocus: document.hasFocus(),
          currentSeconds: Math.max(0, Number(params.playerCurrentSeconds.value) || 0),
          detectedAtMs: now,
          lastPublishAtMs: lastHostPublishAtMs
        })
      }, HOST_PLAYHEAD_WATCH_INTERVAL_MS)
    },
    { immediate: true }
  )

  watch(
    () => params.runtime.playingData.playingSong,
    (song) => {
      if (!opening && !isMiniPlayerOpen.value) return
      if (!song) {
        void closeMiniPlayer()
      }
    }
  )

  watch(
    () => params.runtime.mainWindowBrowseMode,
    (mode) => {
      if (mode !== 'browser' && (opening || isMiniPlayerOpen.value)) {
        void closeMiniPlayer()
      }
    }
  )

  watch(
    () => params.audioPlayer.value,
    (player, _prev, onCleanup) => {
      if (!player) return
      const publishPlayback = (_payload?: unknown) => {
        publishHostState()
        publishPlayhead()
      }
      player.on('play', publishPlayback)
      player.on('pause', publishPlayback)
      onCleanup(() => {
        player.off('play', publishPlayback)
        player.off('pause', publishPlayback)
      })
    },
    { immediate: true }
  )

  onMounted(() => {
    emitter.on(MAIN_WINDOW_VOLUME_CHANGED_EVENT, publishPlayhead)
    emitter.on('player/barJumpUnavailable', showBarJumpHint)
    window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.session, handleSession)
    window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.rendererReady, handleRendererReady)
    window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.command, handleCommand)
  })

  onUnmounted(() => {
    emitter.off(MAIN_WINDOW_VOLUME_CHANGED_EVENT, publishPlayhead)
    emitter.off('player/barJumpUnavailable', showBarJumpHint)
    stopHostPlayheadWatch()
    window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.session, handleSession)
    window.electron.ipcRenderer.removeListener(
      MINI_PLAYER_CHANNELS.rendererReady,
      handleRendererReady
    )
    window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.command, handleCommand)
  })

  return {
    isMiniPlayerOpen,
    toggleMiniPlayer
  }
}
