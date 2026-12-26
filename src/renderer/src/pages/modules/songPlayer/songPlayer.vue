<script setup lang="ts">
import PlayerSurface from './PlayerSurface.vue'
import ScreeningUndoNotice from './ScreeningUndoNotice.vue'
import { adjacentPlayableSong } from '@renderer/utils/playbackQueue'
import {
  formatPlayerTime,
  parseDurationToSeconds,
  resolvePositiveSeconds
} from '@shared/playerTime'
import { bindBrowserPlayerEvents } from './bindBrowserPlayerEvents'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import {
  ref,
  onMounted,
  onUnmounted,
  watch,
  useTemplateRef,
  computed,
  toRef,
  shallowRef,
  nextTick
} from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { WebAudioPlayer } from './webAudioPlayer'
import { useBrowserOutputPreference } from './browserPlayerOutputPreference'
import { useRuntimeStore } from '@renderer/stores/runtime'
import logoAsset from '@renderer/assets/logo.png?asset'
import playerControls from '../../../components/playerControls.vue'
import selectSongListDialog from '@renderer/components/selectSongListDialog.vue'
import BpmTap from './BpmTap.vue'
import PlaybackRangeHandles from './PlaybackRangeHandles.vue'
import PlayerCoverSlot from './PlayerCoverSlot.vue'
import PlayerSongInfoCard from './PlayerSongInfoCard.vue'
import PlayerStructureRail from './PlayerStructureRail.vue'
import { usePlayerHotkeys } from './usePlayerHotkeys'
import { createQuickCuratedMove } from './quickCuratedMove'
import { usePlayerControlsLogic } from './usePlayerControlsLogic'
import { useCover } from './useCover'
import { useWaveform } from './useWaveform'
import HotCueMarkersLayer from '@renderer/components/HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '@renderer/components/MemoryCueMarkersLayer.vue'
import emitter from '@renderer/utils/mitt'
import { useSongLoader } from './useSongLoader'
import { handleExternalOpenPlay } from '@renderer/utils/externalPlaylist'
import { createBrowserPlayerKeyboardPercentSeek } from './browserPlayerKeyboardPercentSeek'
import {
  MAIN_WINDOW_VOLUME_CHANGED_EVENT,
  MAIN_WINDOW_VOLUME_SET_EVENT,
  MAIN_WINDOW_VOLUME_STORAGE_KEY,
  readWindowVolume,
  writeWindowVolume
} from '@renderer/utils/windowVolume'
import {
  registerTitleAudioVisualizerSource,
  unregisterTitleAudioVisualizerSource,
  type TitleAudioVisualizerSource
} from '@renderer/composables/titleAudioVisualizerBridge'
import {
  fulfillNeteasePendingSetSong,
  isNeteasePendingSetSong,
  queueNeteaseAwarePlayingAnalysis
} from '@renderer/utils/neteaseLocalFiles'
import { isRekordboxExternalPlaybackSource } from '@renderer/utils/rekordboxExternalSource'
import { sendPlayerWaveformTrace } from './playerWaveformTrace'
import { usePlaybackRangeController } from './usePlaybackRangeController'
import {
  MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT,
  clonePlaybackHandoffSong,
  clonePlaybackHandoffSongList,
  isMainWindowPlaybackSnapshotRequest,
  normalizePlaybackHandoffSeconds,
  type MainWindowPlaybackSnapshot
} from '@renderer/utils/mainWindowPlaybackHandoff'
import { normalizeSongStructureAnalysis } from '@shared/songStructure'
import {
  resolveSectionJumpSeconds,
  resolveSongStructureTimeline
} from '@shared/songStructureTimeline'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import {
  endPlayerSongDrag,
  endPlayerSongDragForOrigin,
  startPlayerSongDrag
} from '@renderer/utils/songCart/playerSongDrag'
import { useMainPlayerSongDrop } from './useMainPlayerSongDrop'
import { useMainPlayerMiniPlayer } from './useMainPlayerMiniPlayer'
import { createMainPlayerGlobalShortcutHandler } from './createMainPlayerGlobalShortcutHandler'
const placeholderLogo = logoAsset
type WaveformPreviewStatePayload = {
  active?: boolean
  song?: ISongInfo | null
}

const runtime = useRuntimeStore()
const waveform = useTemplateRef<HTMLDivElement>('waveform')

const titleAudioVisualizerSource: TitleAudioVisualizerSource = {
  getAnalyser: () => audioPlayer.value?.getVisualizerAnalyser() ?? null
}

// 预加载
const audioPlayer = shallowRef<WebAudioPlayer | null>(null)
useBrowserOutputPreference(() => runtime.setting.audioOutputDeviceId, audioPlayer)
const waveformShow = ref(false)
const analyzedWaveformAvailable = computed(() => waveformShow.value)
const waveformContainerWidth = ref(0)
const playerCurrentSeconds = ref(0)
const playerWaveformRenderRevision = ref(0)
let lastPlayerWaveformRenderSource = ''
const updateParentWaveformWidth = () => {
  const waveformEl = waveform.value
  if (waveformEl && waveformShow.value && waveformEl.offsetParent !== null) {
    waveformContainerWidth.value = waveformEl.clientWidth
  } else {
    waveformContainerWidth.value = 0
  }
}

let previousTime = 0
const rangeStopTolerance = 0.05
let manualSeekActive = false
let manualSeekResetTimer: number | null = null
let metadataPreloadTimer: number | null = null
let teardownPlayerEvents: (() => void) | null = null
const seekSettledMetadataPreloadDelayMs = 6000
const keyboardPercentSeek = createBrowserPlayerKeyboardPercentSeek({
  getPlayer: () => audioPlayer.value,
  getFilePath: () => runtime.playingData.playingSong?.filePath,
  isAllowed: () => Boolean(audioPlayer.value && waveformShow.value && !runtime.isSwitchingSong)
})

const resolveAdjacentMetadataPreloadPaths = () => {
  const { playingSongListData, playingSong } = runtime.playingData
  return ([-1, 1] as const)
    .map((direction) => adjacentPlayableSong(playingSongListData, playingSong, direction))
    .filter((song): song is ISongInfo => !!song)
    .map((song) => song.filePath)
}

const clearMetadataPreloadTimer = () => {
  if (metadataPreloadTimer !== null) {
    window.clearTimeout(metadataPreloadTimer)
    metadataPreloadTimer = null
  }
}

const scheduleAdjacentMetadataPreload = (reason: string, delayMs = 180) => {
  clearMetadataPreloadTimer()
  metadataPreloadTimer = window.setTimeout(() => {
    metadataPreloadTimer = null
    const player = audioPlayer.value
    if (!player?.isReady?.()) return
    const paths = resolveAdjacentMetadataPreloadPaths()
    player.preloadHtmlMetadata(paths, { reason })
  }, delayMs)
}

const pendingBrowserStart = (song: ISongInfo | null) =>
  song ? getPendingPlaybackStart(song.filePath, parseDurationToSeconds(song.duration)) : null

const buildBrowserPlaybackSnapshot = (): MainWindowPlaybackSnapshot | null => {
  const song = runtime.playingData.playingSong
  if (!song) return null
  const player = audioPlayer.value
  const durationSec = Number(player?.getDuration?.())
  const pending = pendingBrowserStart(song)
  return {
    sourceMode: 'browser',
    song: clonePlaybackHandoffSong(song),
    songListUUID: String(runtime.playingData.playingSongListUUID || '').trim(),
    songListData: clonePlaybackHandoffSongList(runtime.playingData.playingSongListData),
    currentSec:
      pending?.currentSec ??
      normalizePlaybackHandoffSeconds(player?.getCurrentTime?.() ?? 0, durationSec),
    shouldPlay: pending?.shouldPlay ?? Boolean(player?.isPlaying?.())
  }
}

const handleMainWindowPlaybackSnapshotRequest = (payload: unknown) => {
  if (!isMainWindowPlaybackSnapshotRequest(payload)) return
  if (payload.sourceMode !== 'browser') return
  if (runtime.mainWindowBrowseMode !== 'browser') return
  payload.respond(buildBrowserPlaybackSnapshot())
}

const clearManualSeekTimer = () => {
  if (manualSeekResetTimer !== null) {
    window.clearTimeout(manualSeekResetTimer)
    manualSeekResetTimer = null
  }
}

const scheduleManualSeekReset = () => {
  clearManualSeekTimer()
  clearMetadataPreloadTimer()
  manualSeekResetTimer = window.setTimeout(() => {
    manualSeekActive = false
    manualSeekResetTimer = null
    scheduleAdjacentMetadataPreload('manual-seek-settled', seekSettledMetadataPreloadDelayMs)
  }, 400)
}

const initAudioPlayer = () => {
  if (teardownPlayerEvents) {
    teardownPlayerEvents()
    teardownPlayerEvents = null
  }
  if (audioPlayer.value) {
    audioPlayer.value.destroy()
  }
  const player = new WebAudioPlayer()
  audioPlayer.value = player
  teardownPlayerEvents = bindBrowserPlayerEvents({
    player,
    runtime,
    playerCurrentSeconds,
    playerWaveformRenderRevision,
    ignoreNextEmptyError,
    setPreviousTime: (seconds) => {
      previousTime = seconds
    },
    setManualSeekActive: (active) => {
      if (active) playerActions.cancelPendingNavigation()
      manualSeekActive = active
    },
    nextSong: () => playerActions.autoAdvance(),
    scheduleManualSeekReset,
    clearManualSeekTimer,
    handlePlaybackRangeTimeUpdate,
    updateParentWaveformWidth,
    scheduleAdjacentMetadataPreload,
    isIgnorablePlayerEmptySourceError,
    isIgnorablePlayerInterruptionError,
    handleSongLoadError
  })
}

const isIgnorablePlayerInterruptionError = (error: unknown) => {
  const err = (error && typeof error === 'object' ? error : null) as {
    name?: unknown
    message?: unknown
  } | null
  const name = String(err?.name || '').trim()
  const message = String(err?.message || error || '')
    .trim()
    .toLowerCase()
  if (name === 'AbortError') return true
  return (
    message.includes('play() request was interrupted by a call to pause()') ||
    message.includes('play() request was interrupted by a new load request')
  )
}

const isIgnorablePlayerEmptySourceError = (error: unknown) =>
  String(
    ((error && typeof error === 'object' ? error : null) as { message?: unknown } | null)
      ?.message ||
      error ||
      ''
  )
    .trim()
    .toLowerCase()
    .includes('empty src attribute')

// 封面与右键保存
const {
  coverBlobUrl,
  songInfoShow,
  handleCoverMouseEnter,
  handleCoverMouseLeave,
  handleSongInfoMouseEnter,
  handleSongInfoMouseLeave,
  showCoverContextMenu,
  setCoverByIPC
} = useCover(runtime)

// 加载/播放与错误处理
const bpm = ref<number | string>('')
const {
  ignoreNextEmptyError,
  requestLoadSong,
  handleSongLoadError,
  setLoadPlayIntent,
  getPendingPlaybackStart
} = useSongLoader({
  advanceMissingAudition: () => {
    playerActions.autoAdvance()
  },
  runtime,
  audioPlayer,
  bpm,
  waveformShow,
  setCoverByIPC
})

watch(
  () => [
    Boolean(audioPlayer.value?.pioneerPreviewWaveformData),
    Boolean(audioPlayer.value?.compactVisualWaveformData)
  ],
  () => {
    const source = audioPlayer.value?.pioneerPreviewWaveformData
      ? 'pioneer-preview'
      : audioPlayer.value?.compactVisualWaveformData
        ? 'formal-compact'
        : 'none'
    if (source === lastPlayerWaveformRenderSource) return
    lastPlayerWaveformRenderSource = source
    sendPlayerWaveformTrace('render', source, {
      filePath: runtime.playingData.playingSong?.filePath || ''
    })
  },
  { immediate: true }
)

// 内部切歌标志
const isInternalSongChange = ref(false)

const handleReplayRequest = (action?: unknown) => {
  playerActions.cancelPendingNavigation()
  const playerInstance = audioPlayer.value
  if (!playerInstance) return
  if (!runtime.playingData.playingSong) return

  const duration = playerInstance.getDuration()
  if (
    action === 'reload-source' ||
    !runtime.playerReady ||
    !playerInstance.isReady() ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    requestLoadSong(runtime.playingData.playingSong.filePath)
    return
  }

  const startTime = resolvePlaybackRangeStartSec(duration)

  const wasPlaying = playerInstance.isPlaying()
  clearMetadataPreloadTimer()

  playerInstance.seek(startTime)
  if (!wasPlaying) {
    playerInstance.play(startTime)
  }
}

const waveformSeekPreviewSec = ref<number | null>(null)
const isWaveformSeeking = ref(false)
useWaveform({
  waveformEl: waveform,
  audioPlayer,
  runtime,
  updateParentWaveformWidth,
  onSeekPreview: (timeSec) => {
    waveformSeekPreviewSec.value = timeSec
  },
  onSeekDraggingChange: (dragging) => {
    isWaveformSeeking.value = dragging
  }
})

// 初始化 WebAudioPlayer 和波形
onMounted(() => {
  initAudioPlayer()
  registerTitleAudioVisualizerSource('mainWindow', titleAudioVisualizerSource)
  emitter.on('player/replay-current-song', handleReplayRequest)
  emitter.on('external-open/play', handleExternalOpenPlay)
  emitter.on(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, handleMainWindowPlaybackSnapshotRequest)
  emitter.on('waveform-preview:state', handleWaveformPreviewState)
  emitter.on('waveform-preview:pause-main', handleWaveformPreviewPauseMain)
  emitter.on('waveform-preview:resume-main', handleWaveformPreviewResumeMain)
  emitter.on('playback:release-tracks', handleReleasePlayingTracks)

  const initialVolume = readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY)
  audioPlayer.value?.setVolume(initialVolume)
  syncMainWindowVolume(initialVolume)

  window.addEventListener('resize', updateParentWaveformWidth)
  window.electron.ipcRenderer.on('player/global-shortcut', handleGlobalPlayerShortcut)
  emitter.on(MAIN_WINDOW_VOLUME_SET_EVENT, handleMainWindowVolumeSet)
})

// 歌曲移动、删除、播放控制等统一动作
const selectSongListDialogLibraryName = ref('FilterLibrary')
const selectSongListDialogShow = ref(false)
const selectSongListDialogActionMode = ref<'move' | 'copy'>('move')
const playerActions = usePlayerControlsLogic({
  audioPlayer,
  runtime,
  bpm,
  waveformShow,
  selectSongListDialogShow,
  selectSongListDialogLibraryName,
  selectSongListDialogActionMode,
  isInternalSongChange,
  requestLoadSong,
  pendingBrowserStart,
  setLoadPlayIntent,
  ignoreNextEmptyError
})

const handleReleasePlayingTracks = (payload?: { paths?: string[] }) => {
  const paths = Array.isArray(payload?.paths) ? payload.paths : []
  if (!paths.length) return
  playerActions.releasePlayingTrackIfMatches(paths)
}

const handleWaveformPreviewPauseMain = (payload?: { onPaused?: (wasPlaying: boolean) => void }) => {
  const pending = pendingBrowserStart(runtime.playingData.playingSong)
  const wasPlaying = pending?.shouldPlay ?? audioPlayer.value?.isPlaying() ?? false
  if (wasPlaying) playerActions.pause()
  payload?.onPaused?.(wasPlaying)
}

const handleWaveformPreviewResumeMain = () => {
  playerActions.play()
}

const stopWaveformPreviewForManualPlay = () => {
  try {
    emitter.emit('waveform-preview:stop', { reason: 'manual-play' })
  } catch {}
}

const handleUserPlay = () => {
  stopWaveformPreviewForManualPlay()
  playerActions.play()
}

const handleUserNextSong = () => {
  stopWaveformPreviewForManualPlay()
  playerActions.nextSong()
}

const handleUserPreviousSong = () => {
  stopWaveformPreviewForManualPlay()
  playerActions.previousSong()
}

const handleUserTogglePlayPause = () => {
  const isPlaying = audioPlayer.value?.isPlaying() ?? false
  if (!isPlaying) {
    stopWaveformPreviewForManualPlay()
  }
  playerActions.togglePlayPause()
}

const handleSeekToPercent = (percent: number) => {
  keyboardPercentSeek.request(percent)
}

const playAtSeconds = (sec: number) => {
  const playerInstance = audioPlayer.value
  if (!playerInstance || !waveformShow.value || !runtime.playerReady || runtime.isSwitchingSong)
    return
  stopWaveformPreviewForManualPlay()
  playerActions.cancelPendingNavigation()
  keyboardPercentSeek.clear('play-at-seconds')
  // PCM 从暂停开始播放时，下一次按键可能早于首次 timeupdate。
  const target = Math.max(0, Number(sec) || 0)
  playerCurrentSeconds.value = target
  playerInstance.play(target)
}

const playerStructureTimeline = computed(() =>
  resolveSongStructureTimeline({
    song: runtime.playingData.playingSong,
    durationSeconds: playerWaveformDurationSec.value
  })
)
const jumpSection = (direction: -1 | 1) => {
  const target = resolveSectionJumpSeconds(
    playerStructureTimeline.value,
    playerCurrentSeconds.value,
    direction,
    runtime.setting,
    runtime.playingData.playingSong
  )
  if (target !== undefined) playAtSeconds(target)
}

// 音量控制
const VOLUME_STEP = 0.05

const syncMainWindowVolume = (value: number) => {
  emitter.emit(MAIN_WINDOW_VOLUME_CHANGED_EVENT, value)
}

const getVolume = () => readWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY)

const setVolume = (v: number) => {
  const nextVolume = writeWindowVolume(MAIN_WINDOW_VOLUME_STORAGE_KEY, v)
  audioPlayer.value?.setVolume?.(nextVolume)
  syncMainWindowVolume(nextVolume)
}

const handleVolumeUp = () => {
  const current = getVolume()
  setVolume(current + VOLUME_STEP)
}

const handleVolumeDown = () => {
  const current = getVolume()
  setVolume(current - VOLUME_STEP)
}

const handleMainWindowVolumeSet = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return
  setVolume(value)
}

const previewHotkeysActive = ref(false)
const handleWaveformPreviewState = (payload?: WaveformPreviewStatePayload) => {
  previewHotkeysActive.value = Boolean(payload?.active && payload?.song?.filePath)
}

const selectSongListDialogConfirm = async (item: string) => {
  await playerActions.handleMoveSong(item)
}

const setSetting = async () => {
  await window.electron.ipcRenderer.invoke(
    'setSetting',
    JSON.parse(JSON.stringify(runtime.setting))
  )
}

const togglePlaybackRange = async () => {
  runtime.setting.enablePlaybackRange = !runtime.setting.enablePlaybackRange
  await setSetting()
}

// 热键
const hotkeyActions = {
  fastForward: playerActions.fastForward,
  fastBackward: playerActions.fastBackward,
  jumpSection,
  nextSong: handleUserNextSong,
  previousSong: handleUserPreviousSong,
  delSong: playerActions.delSong,
  moveToListLibrary: playerActions.moveToListLibrary,
  moveToLikeLibrary: playerActions.moveToLikeLibrary,
  quickMoveToCurated: createQuickCuratedMove(
    runtime,
    playerActions,
    () => waveformShow.value && !previewHotkeysActive.value && !selectSongListDialogShow.value
  ),
  togglePlayPause: handleUserTogglePlayPause,
  togglePlaybackRange,
  seekToPercent: handleSeekToPercent,
  volumeUp: handleVolumeUp,
  volumeDown: handleVolumeDown
}

const isPlaying = computed(() => audioPlayer.value?.playingState.value ?? false)
watch(
  isPlaying,
  (value) => {
    runtime.playingData.playing = value
  },
  { immediate: true }
)
const playerWaveformDurationSec = computed(() => {
  void playerWaveformRenderRevision.value
  const compactDuration = resolvePositiveSeconds(
    audioPlayer.value?.compactVisualWaveformData?.duration
  )
  if (compactDuration > 0) return compactDuration
  const structureDuration = resolvePositiveSeconds(
    normalizeSongStructureAnalysis(runtime.playingData.playingSong?.songStructure)?.durationSec
  )
  if (structureDuration > 0) return structureDuration
  const playerDuration = resolvePositiveSeconds(audioPlayer.value?.getDuration())
  if (playerDuration > 0) return playerDuration
  return parseDurationToSeconds(runtime.playingData.playingSong?.duration)
})

const timeText = computed(() =>
  formatPlayerTime(
    waveformSeekPreviewSec.value !== null
      ? waveformSeekPreviewSec.value
      : playerCurrentSeconds.value
  )
)
const durationText = computed(() => {
  void playerWaveformRenderRevision.value
  return formatPlayerTime(audioPlayer.value?.getDuration() || playerWaveformDurationSec.value)
})

const {
  playbackRangeHandlesLocked,
  playbackRangeHandlesVisible,
  playbackRangeLockedRanges,
  playbackRangeHandleStartPercent,
  playbackRangeHandleEndPercent,
  handlePlaybackRangeTimeUpdate,
  handlePlaybackRangeDragEnd,
  resolvePlaybackRangeStartSec
} = usePlaybackRangeController({
  runtime,
  audioPlayer,
  playerCurrentSeconds,
  playerWaveformDurationSec,
  rangeStopTolerance,
  getPreviousTime: () => previousTime,
  setPreviousTime: (value) => {
    previousTime = value
  },
  isManualSeekActive: () => manualSeekActive,
  clearManualSeekActive: () => {
    manualSeekActive = false
    clearManualSeekTimer()
  },
  nextSong: () => playerActions.autoAdvance(),
  setSetting
})

const { toggleMiniPlayer } = useMainPlayerMiniPlayer({
  runtime,
  audioPlayer,
  isPlaying,
  playerCurrentSeconds,
  playerWaveformDurationSec,
  playerWaveformRenderRevision,
  waveformShow,
  bpm,
  isInternalSongChange,
  requestLoadSong,
  play: handleUserPlay,
  actions: {
    pause: playerActions.pause,
    playAtSeconds,
    jumpSection,
    togglePlayPause: handleUserTogglePlayPause,
    nextSong: handleUserNextSong,
    previousSong: handleUserPreviousSong,
    fastForward: playerActions.fastForward,
    fastBackward: playerActions.fastBackward,
    delSong: playerActions.delSong,
    delAllAbove: playerActions.delAllAbove,
    handleMoveSong: playerActions.handleMoveSong,
    setPlaybackRangeStartPercent: (value) => {
      playbackRangeHandleStartPercent.value = value
    },
    setPlaybackRangeEndPercent: (value) => {
      playbackRangeHandleEndPercent.value = value
    },
    savePlaybackRange: handlePlaybackRangeDragEnd,
    togglePlaybackRange
  },
  setVolume,
  getVolume
})

watch(
  () => runtime.playingData.playingSong,
  (song, previous) => {
    if (!sameRendererFilePath(song?.filePath, previous?.filePath)) playerCurrentSeconds.value = 0
  }
)
const playerState = {
  waveformShow,
  selectSongListDialogShow,
  songsAreaSelectedCount: computed(() => runtime.songsArea.selectedSongFilePath.length),
  activeMenuUUID: toRef(runtime, 'activeMenuUUID'),
  hotkeysEnabled: computed(() => !runtime.miniPlayerSession.open)
}
const showSectionShortcuts = computed(
  () =>
    runtime.mainWindowBrowseMode === 'browser' &&
    playerState.hotkeysEnabled.value &&
    playerStructureTimeline.value.sections.length > 0
)
usePlayerHotkeys(hotkeyActions, playerState, runtime)

const handleGlobalPlayerShortcut = createMainPlayerGlobalShortcutHandler({
  previewHotkeysActive,
  selectSongListDialogShow,
  waveformShow,
  isGlobalSelectSongListDialogVisible: () => runtime.selectSongListDialogShow,
  togglePlayPause: handleUserTogglePlayPause,
  fastForward: playerActions.fastForward,
  fastBackward: playerActions.fastBackward,
  nextSong: handleUserNextSong,
  previousSong: handleUserPreviousSong,
  seekPercent: (percent) => keyboardPercentSeek.request(percent, { immediate: true })
})

// 初始化与销毁

onUnmounted(() => {
  endPlayerSongDragForOrigin('browser')
  runtime.playerReady = false
  runtime.playingData.playing = false
  keyboardPercentSeek.clear('unmount')
  clearManualSeekTimer()
  clearMetadataPreloadTimer()
  unregisterTitleAudioVisualizerSource('mainWindow', titleAudioVisualizerSource)
  if (teardownPlayerEvents) {
    teardownPlayerEvents()
    teardownPlayerEvents = null
  }
  if (audioPlayer.value) {
    audioPlayer.value.destroy()
    audioPlayer.value = null
  }
  window.removeEventListener('resize', updateParentWaveformWidth)
  emitter.off('player/replay-current-song', handleReplayRequest)
  emitter.off('external-open/play', handleExternalOpenPlay)
  emitter.off(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, handleMainWindowPlaybackSnapshotRequest)
  emitter.off('waveform-preview:state', handleWaveformPreviewState)
  emitter.off('waveform-preview:pause-main', handleWaveformPreviewPauseMain)
  emitter.off('waveform-preview:resume-main', handleWaveformPreviewResumeMain)
  emitter.off('playback:release-tracks', handleReleasePlayingTracks)
  emitter.off(MAIN_WINDOW_VOLUME_SET_EVENT, handleMainWindowVolumeSet)
  window.electron.ipcRenderer.removeListener('player/global-shortcut', handleGlobalPlayerShortcut)
})

// 切歌响应（含预加载命中）
watch(
  () => runtime.playingData.playingSong,
  (newSong, oldSong, onCleanup) => {
    if (newSong?.filePath && !sameRendererFilePath(newSong.filePath, oldSong?.filePath)) {
      keyboardPercentSeek.clear('song-change')
      if (
        !isRekordboxExternalPlaybackSource(runtime.playingData.playingSongListUUID, newSong) &&
        !isNeteasePendingSetSong(newSong)
      ) {
        queueNeteaseAwarePlayingAnalysis(runtime, newSong.filePath)
      }
    }
    if (isInternalSongChange.value) {
      isInternalSongChange.value = false
      return
    }

    if (newSong === null) {
      endPlayerSongDragForOrigin('browser')
      if (audioPlayer.value) {
        ignoreNextEmptyError.value = true
        audioPlayer.value.empty()
      }
      waveformShow.value = false
      runtime.playingData.playingSongListUUID = ''
      bpm.value = ''
    } else if (!sameRendererFilePath(newSong?.filePath, oldSong?.filePath)) {
      if (newSong?.fileMissing) return
      if (isNeteasePendingSetSong(newSong)) {
        const sourceList = runtime.playingData.playingSongListUUID
        void (async () => {
          const ready = await fulfillNeteasePendingSetSong(newSong)
          const current = runtime.playingData.playingSong
          if (
            !ready ||
            !current ||
            runtime.playingData.playingSongListUUID !== sourceList ||
            current.setItemId !== newSong.setItemId ||
            !sameRendererFilePath(current.filePath, newSong.filePath)
          )
            return
          runtime.playingData.playingSong = ready
        })()
        return
      }
      const newPath = newSong.filePath
      requestLoadSong(newPath)
    } else if (
      newSong &&
      oldSong &&
      newSong !== oldSong &&
      sameRendererFilePath(newSong.filePath, oldSong.filePath)
    ) {
      setCoverByIPC(newSong.filePath)
    }
  }
)

watch(
  () => projectSongBeatGridMapV2ToFixedGrid(runtime.playingData.playingSong?.beatGridMap)?.bpm,
  (newBpm) => {
    if (typeof newBpm === 'number' && Number.isFinite(newBpm) && newBpm > 0) {
      bpm.value = newBpm
    }
  }
)

// 控件区域展开/收起后宽度刷新
watch(
  () => runtime.setting.hiddenPlayControlArea,
  async (newValue, oldValue) => {
    if (newValue !== oldValue && waveformShow.value && audioPlayer.value) {
      await nextTick()
      updateParentWaveformWidth()
    }
  }
)
const {
  playerDropHover,
  handlePlayerDragEnter,
  handlePlayerDragOver,
  handlePlayerDragLeave,
  handlePlayerDrop
} = useMainPlayerSongDrop()

const handlePlayerCoverDragStart = (event: DragEvent) => {
  startPlayerSongDrag({
    event,
    song: runtime.playingData.playingSong,
    sourceSongListUUID: runtime.playingData.playingSongListUUID,
    sourceSongListData: runtime.playingData.playingSongListData,
    originDeck: 'browser',
    sourceElement: event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  })
}
const handlePlayerCoverDragEnd = () => endPlayerSongDrag()
</script>
<template>
  <transition name="player-area-toggle">
    <PlayerSurface
      :visible="waveformShow"
      class="playerArea"
      :class="{ 'playerArea--drop-hover': playerDropHover }"
      data-user-guide-target="song-player"
      style="
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        padding: 0 5px 0 0;
        box-sizing: border-box;
      "
      @dragenter="handlePlayerDragEnter"
      @dragover="handlePlayerDragOver"
      @dragleave="handlePlayerDragLeave"
      @drop="handlePlayerDrop"
    >
      <PlayerCoverSlot
        :cover-blob-url="coverBlobUrl"
        :placeholder-src="placeholderLogo"
        :draggable="Boolean(runtime.playingData.playingSong)"
        @hover-cover="handleCoverMouseEnter"
        @leave-cover="handleCoverMouseLeave"
        @cover-dragstart="handlePlayerCoverDragStart"
        @cover-dragend="handlePlayerCoverDragEnd"
      />
      <transition name="fade">
        <PlayerSongInfoCard
          v-if="songInfoShow"
          class="songInfoPopup"
          :song="runtime.playingData.playingSong"
          :cover-url="coverBlobUrl"
          :placeholder-src="placeholderLogo"
          :title-text="runtime.playingData.playingSong?.title || ''"
          :artist-text="runtime.playingData.playingSong?.artist || ''"
          :album-text="runtime.playingData.playingSong?.album || ''"
          :label-text="runtime.playingData.playingSong?.label || ''"
          @mouseenter="handleSongInfoMouseEnter"
          @mouseleave="handleSongInfoMouseLeave"
          @cover-contextmenu="showCoverContextMenu"
        />
      </transition>
      <div
        class="controlsContainer"
        :style="{ width: runtime.setting.hiddenPlayControlArea ? '78px' : '280px' }"
      >
        <transition name="player-controls-toggle">
          <playerControls
            :playing="isPlaying"
            :show-section-shortcuts="showSectionShortcuts"
            :hide-playback-controls="runtime.setting.hiddenPlayControlArea"
            @pause="playerActions.pause"
            @play="handleUserPlay"
            @fast-forward="playerActions.fastForward"
            @fast-backward="playerActions.fastBackward"
            @next-song="handleUserNextSong"
            @previous-song="handleUserPreviousSong"
            @del-song="playerActions.delSong"
            @del-all-above="playerActions.delAllAbove"
            @move-to-list-library="
              (song, actionMode) => playerActions.moveToListLibrary(song, actionMode)
            "
            @move-to-like-library="
              (song, actionMode) => playerActions.moveToLikeLibrary(song, actionMode)
            "
            @move-to-set-library="(song) => playerActions.moveToSetLibrary(song)"
            @move-to-mixtape-library="(song) => playerActions.moveToMixtapeLibrary(song)"
            @export-track="playerActions.exportTrack"
            @toggle-mini-window="toggleMiniPlayer"
          />
        </transition>
      </div>

      <div v-show="analyzedWaveformAvailable" class="main-player-waveform-slot unselectable">
        <div id="waveform" ref="waveform" :class="{ 'is-seeking': isWaveformSeeking }">
          <div id="time" :class="{ 'is-preview': waveformSeekPreviewSec !== null }">
            {{ timeText }}
          </div>
          <div id="duration">{{ durationText }}</div>
          <div id="hover"></div>
          <MemoryCueMarkersLayer
            :memory-cues="runtime.playingData.playingSong?.memoryCues || []"
            :visible-duration-sec="playerWaveformDurationSec"
            anchor="top"
            size="compact"
            clickable
            @marker-click="playAtSeconds($event.sec)"
          />
          <HotCueMarkersLayer
            :hot-cues="runtime.playingData.playingSong?.hotCues || []"
            :visible-duration-sec="playerWaveformDurationSec"
            anchor="top"
            size="compact"
            clickable
            @marker-click="playAtSeconds($event.sec)"
          />
          <PlaybackRangeHandles
            v-model:model-value-start="playbackRangeHandleStartPercent"
            v-model:model-value-end="playbackRangeHandleEndPercent"
            :container-width="waveformContainerWidth"
            :enable-playback-range="playbackRangeHandlesVisible"
            :waveform-show="analyzedWaveformAvailable"
            :locked="playbackRangeHandlesLocked"
            :locked-ranges="playbackRangeLockedRanges"
            @drag-end="handlePlaybackRangeDragEnd"
          />
        </div>
        <PlayerStructureRail
          :song="runtime.playingData.playingSong"
          :timeline="playerStructureTimeline"
          :show-section-shortcuts="showSectionShortcuts"
          :current-seconds="playerCurrentSeconds"
          :duration-seconds="playerWaveformDurationSec"
          @seek-play="playAtSeconds"
        />
      </div>
      <BpmTap :song="runtime.playingData.playingSong" :waveform-show="analyzedWaveformAvailable" />
    </PlayerSurface>
  </transition>
  <ScreeningUndoNotice
    :entry="playerActions.screeningUndo.value"
    @undo="playerActions.undoScreening"
  />
  <Teleport to="body">
    <selectSongListDialog
      v-if="selectSongListDialogShow"
      :library-name="selectSongListDialogLibraryName"
      :action-mode="selectSongListDialogActionMode"
      @confirm="selectSongListDialogConfirm"
      @cancel="
        () => {
          selectSongListDialogShow = false
        }
      "
    />
  </Teleport>
</template>
<style lang="scss" scoped>
.playerArea--drop-hover {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
  background-color: color-mix(in srgb, var(--accent) 8%, var(--bg));
}

.songInfoPopup {
  position: absolute;
  bottom: 25px;
  left: 50px;
  z-index: var(--z-popover);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.main-player-waveform-slot {
  flex: 1 1 auto;
  display: flex;
  min-width: 0;
  height: 52px;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  position: relative;
}

.main-player-waveform-slot :deep(.player-structure-rail--empty) {
  display: none;
}

#waveform {
  --waveform-hotcue-button-layer: 13;
  position: relative;
  flex: 0 0 40px;
  width: 100%;
  min-height: 40px;
  background: var(--waveform-bg);
  overflow: hidden;
}

#hover {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 10;
  pointer-events: none;
  height: 100%;
  width: 0;
  mix-blend-mode: overlay;
  background: rgba(255, 255, 255, 0.5);
  border-right: 1px solid rgba(255, 255, 255, 0.9);
  opacity: 0;
  transition: opacity 0.16s ease;
}

#waveform:hover #hover.is-active,
#waveform.is-seeking #hover.is-active {
  opacity: 1;
}

#time.is-preview {
  color: #ffffff;
  background: color-mix(in srgb, var(--accent) 88%, #000000 12%);
}

#time,
#duration {
  pointer-events: none;
  position: absolute;
  z-index: 11;
  top: 50%;
  margin-top: -1px;
  transform: translateY(-50%);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  background: rgba(0, 0, 0, 0.75);
  padding: 2px 4px;
  color: #ddd;
}

#time {
  left: 0;
}

#duration {
  right: 0;
}

.player-area-toggle-enter-active,
.player-area-toggle-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.player-area-toggle-enter-from,
.player-area-toggle-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.controlsContainer {
  transition: width 0.22s ease;
  /* 允许音量条、更多菜单浮层溢出容器 */
  overflow: visible;
}

.player-controls-toggle-enter-active,
.player-controls-toggle-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.player-controls-toggle-enter-from,
.player-controls-toggle-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

@media (prefers-reduced-motion: reduce) {
  .player-area-toggle-enter-active,
  .player-area-toggle-leave-active,
  .player-controls-toggle-enter-active,
  .player-controls-toggle-leave-active,
  .controlsContainer {
    transition: none;
  }
}
</style>
