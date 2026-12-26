<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  toRef,
  useTemplateRef,
  watch
} from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { resolveSongStructureTimeline } from '@shared/songStructureTimeline'
import { qqCoverPath } from '@shared/qqMusic'
import playerControls from '@renderer/components/playerControls.vue'
import BpmTap from '@renderer/pages/modules/songPlayer/BpmTap.vue'
import PlayerCoverSlot from '@renderer/pages/modules/songPlayer/PlayerCoverSlot.vue'
import PlayerStructureRail from '@renderer/pages/modules/songPlayer/PlayerStructureRail.vue'
import PlaybackRangeHandles from '@renderer/pages/modules/songPlayer/PlaybackRangeHandles.vue'
import HotCueMarkersLayer from '@renderer/components/HotCueMarkersLayer.vue'
import MemoryCueMarkersLayer from '@renderer/components/MemoryCueMarkersLayer.vue'
import WindowVolumeDial from '@renderer/components/WindowVolumeDial.vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useCover } from '@renderer/pages/modules/songPlayer/useCover'
import { usePlayerHotkeys } from '@renderer/pages/modules/songPlayer/usePlayerHotkeys'
import { useMiniPlayerRemoteWaveform } from '@renderer/composables/miniPlayer/useMiniPlayerRemoteWaveform'
import { useMiniPlayerPlayheadDiagnostics } from '@renderer/composables/miniPlayer/useMiniPlayerPlayheadDiagnostics'
import { createMiniPlayerPlaybackState } from '@renderer/composables/miniPlayer/miniPlayerPlaybackState'
import { clampVolumeValue } from '@renderer/utils/windowVolume'
import {
  cloneMiniPlayerTaskProgress,
  type MiniPlayerTaskProgress
} from '@shared/miniPlayerTaskProgress'
import { useSongMetadataBatch } from '@renderer/composables/useSongMetadataBatch'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isQqDownloadsPlayback, isQqPlaybackUrl } from '@shared/qqMusic'
import { readLocalQqTrack } from '@renderer/utils/qqMusic'
import { isNeteaseStreamSong } from '@renderer/utils/neteaseSongs'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { useMiniPlayerTrackActions } from '@renderer/composables/miniPlayer/useMiniPlayerTrackActions'
import {
  MINI_PLAYER_CHANNELS,
  miniPlayerTrackTarget,
  miniPlayerControlsWidth,
  type MiniPlayerCommand,
  type MiniPlayerCoverPopupAnchor,
  type MiniPlayerHostState,
  type MiniPlayerOverlayKind,
  type MiniPlayerOverlayResult,
  type MiniPlayerPlayhead,
  type MiniPlayerSession
} from '@shared/miniPlayerWindow'
import libraryUtils from '@renderer/utils/libraryUtils'
import { resolvePlaybackEffectiveSourceUuid } from '@renderer/pages/modules/songPlayer/playbackSavedFilterSource'
import logoAsset from '@renderer/assets/logo.png?asset'

const runtime = useRuntimeStore()
useSongMetadataBatch()
const controlsWidth = computed(
  () => `${miniPlayerControlsWidth(runtime.setting.hiddenPlayControlArea)}px`
)
const miniPlayerPlaceholderCover = logoAsset
const waveform = useTemplateRef<HTMLDivElement>('waveform')
const focusCanvas = useTemplateRef<HTMLCanvasElement>('focusCanvas')
const pinRef = useTemplateRef<HTMLButtonElement>('pinRef')
const closeRef = useTemplateRef<HTMLButtonElement>('closeRef')
const coverAnchorRef = useTemplateRef<HTMLDivElement>('coverAnchorRef')
const hostState = ref<MiniPlayerHostState | null>(null)
const playbackState = createMiniPlayerPlaybackState()
let sentInitialState = false
let volumeCommandSequence = 0
const requestedVolume = shallowRef<{ id: number; value: number } | null>(null)
const { notePlaybackUpdate } = useMiniPlayerPlayheadDiagnostics(hostState)
const activeOverlay = shallowRef<{ kind: MiniPlayerOverlayKind } | null>(null)
const overlayOpen = computed(() => !!activeOverlay.value)
const windowFocused = ref(false)
const alwaysOnTop = computed(() => runtime.miniPlayerSession.alwaysOnTop !== false)
const song = computed(() => hostState.value?.song || runtime.playingData.playingSong)
const trackKey = computed(() =>
  miniPlayerTrackTarget(runtime.playingData.playingSongListUUID, song.value)
)
const isPlaying = computed(() => !!hostState.value?.isPlaying)
const currentSeconds = computed(() => Number(hostState.value?.currentSeconds) || 0)
const durationSeconds = computed(() => Number(hostState.value?.durationSeconds) || 0)
const playerStructureTimeline = computed(() =>
  resolveSongStructureTimeline({ song: song.value, durationSeconds: durationSeconds.value })
)
const showSectionShortcuts = computed(
  () =>
    runtime.mainWindowBrowseMode === 'browser' && playerStructureTimeline.value.sections.length > 0
)
const volume = computed(() => requestedVolume.value?.value ?? Number(hostState.value?.volume || 0))
const waveformMode = computed(() => hostState.value?.waveformMode || 'half')
const compactVisualWaveform = computed(() => hostState.value?.compactVisualWaveform || null)
const pioneerPreviewWaveform = computed(() => hostState.value?.pioneerPreviewWaveform || null)
const playbackRange = computed(() => hostState.value?.playbackRange || null)
const rangeDraft = shallowRef<{ edge: 'start' | 'end'; value: number; target: string } | null>(null)
const taskProgressVisible = computed(() => !!hostState.value?.taskProgress?.visible)
const taskProgressPercent = computed(() => {
  const percent = hostState.value?.taskProgress?.percent
  return percent === null || percent === undefined ? null : percent
})
const taskProgressBarStyle = computed(() => ({
  width: taskProgressPercent.value === null ? '100%' : `${taskProgressPercent.value}%`
}))
const waveformContainerWidth = ref(0)
let waveformResizeObserver: ResizeObserver | null = null
let focusCanvasResizeObserver: ResizeObserver | null = null
let focusAnimationFrame = 0
let focusAnimationStartedAt = 0

const updateWaveformContainerWidth = () => {
  waveformContainerWidth.value = waveform.value?.clientWidth || 0
}

const focusKeyboardTarget = () => {
  const el = waveform.value
  if (!el) return
  el.focus({ preventScroll: true })
}
const isPlayerControl = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('button, input, select, textarea, [role="button"], [role="slider"]')

const handlePlayerPointerDown = (event: PointerEvent) => {
  if (!isPlayerControl(event.target)) focusKeyboardTarget()
}

const handleKeyboardFocusRequest = () => {
  if (!isPlayerControl(document.activeElement)) focusKeyboardTarget()
}
const isReadOnlyPlaybackSource = computed(
  () =>
    Boolean(song.value?.qqMusicOrigin) ||
    isExternalDjPlaybackSource(
      runtime.playingData.playingSongListUUID,
      runtime.playingData.playingSong
    )
)
const isStreamOnlySong = computed(
  () => isNeteaseStreamSong(song.value) || isQqPlaybackUrl(song.value?.filePath)
)
const isQqDownloads = computed(() =>
  isQqDownloadsPlayback(hostState.value?.playingSongListUUID, song.value)
)
const removeQqDownloads = (above: boolean) => {
  const mid = song.value?.qqMusicOrigin?.mid
  if (mid) sendCommand({ type: 'deleteQqDownloads', above, mid, anchor: getBarAnchor() })
}
const handleDeleteAction = () => {
  if (isQqDownloads.value) {
    removeQqDownloads(false)
    return
  }
  void handleDelete()
}
const { coverBlobUrl, setCoverByIPC } = useCover(runtime)
const timeText = computed(() => formatPlayerTime(currentSeconds.value))
const durationText = computed(() => formatPlayerTime(durationSeconds.value))

const sendCommand = (command: MiniPlayerCommand) => {
  window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.command, command)
}

const setVolume = (value: number) => {
  if (!hostState.value) return
  const next = { id: ++volumeCommandSequence, value: clampVolumeValue(value) }
  requestedVolume.value = next
  sendCommand({ type: 'setVolume', value: next.value, commandId: next.id })
}

const previewRange = (edge: 'start' | 'end', value: number, target?: string) => {
  if (target) rangeDraft.value = { edge, value, target }
}

const finishRangeDrag = (_target?: string, changed?: boolean) => {
  const draft = rangeDraft.value
  rangeDraft.value = null
  if (
    changed &&
    draft &&
    draft.target === playbackTarget.value &&
    playbackRange.value?.visible &&
    !playbackRange.value.locked
  ) {
    sendCommand({ type: 'savePlaybackRange', ...draft })
  }
}

const coverPopupOpen = ref(false)
let coverHideTimer: ReturnType<typeof setTimeout> | null = null
let coverPointerInsidePopup = false

const clearCoverHideTimer = () => {
  if (!coverHideTimer) return
  clearTimeout(coverHideTimer)
  coverHideTimer = null
}

const hideCoverPopup = async () => {
  clearCoverHideTimer()
  coverPointerInsidePopup = false
  coverPopupOpen.value = false
  await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.hideCoverPopup)
}

const isCoverPopupBlocked = () => overlayOpen.value

const showCoverPopup = async () => {
  const current = song.value
  const anchorEl = coverAnchorRef.value
  if (!current?.filePath || !anchorEl || isCoverPopupBlocked()) return
  const rect = anchorEl.getBoundingClientRect()
  const songListUUID = String(
    hostState.value?.playingSongListUUID || runtime.playingData.playingSongListUUID || ''
  )
  const effectiveSourceUuid = resolvePlaybackEffectiveSourceUuid(songListUUID, current)
  coverPopupOpen.value = true
  const shown = await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.showCoverPopup, {
    filePath: qqCoverPath(current.qqMusicOrigin) || current.filePath,
    title: String(current.title || ''),
    artist: String(current.artist || ''),
    album: String(current.album || ''),
    label: String(current.label || ''),
    songListUUID: effectiveSourceUuid,
    rootDir: libraryUtils.findDirPathByUuid(effectiveSourceUuid) || '',
    anchor: {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height
    }
  })
  if (!shown) coverPopupOpen.value = false
}

const handleCoverEnter = () => {
  clearCoverHideTimer()
  void showCoverPopup()
}

const scheduleCoverPopupHide = () => {
  clearCoverHideTimer()
  coverHideTimer = setTimeout(() => {
    if (coverPointerInsidePopup) return
    void hideCoverPopup()
  }, 200)
}

const handleCoverPopupPointer = (
  _event: unknown,
  payload: { inside?: boolean; closed?: boolean }
) => {
  if (payload?.closed) {
    clearCoverHideTimer()
    coverPointerInsidePopup = false
    coverPopupOpen.value = false
    return
  }
  coverPointerInsidePopup = !!payload?.inside
  if (coverPointerInsidePopup) {
    clearCoverHideTimer()
    return
  }
  scheduleCoverPopupHide()
}

const getBarAnchor = (): MiniPlayerCoverPopupAnchor => {
  const el = document.querySelector('.mini-player__bar') as HTMLElement | null
  const rect = el?.getBoundingClientRect()
  if (!rect) return { x: 0, y: 0, width: 100, height: 62 }
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
}

let ignoreMoreToggleUntil = 0
let menuRequest: symbol | undefined

watch(trackKey, () => {
  menuRequest = undefined
  if (overlayOpen.value) void window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.hideOverlay)
})

const showOverlay = async (
  kind: MiniPlayerOverlayKind,
  payload: unknown,
  anchor?: MiniPlayerCoverPopupAnchor | null
) => {
  void hideCoverPopup()
  const request = { kind }
  activeOverlay.value = request
  try {
    return (await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.showOverlay, {
      kind,
      payload,
      anchor: anchor || getBarAnchor()
    })) as MiniPlayerOverlayResult
  } finally {
    if (activeOverlay.value === request) activeOverlay.value = null
  }
}

const applyVolumeAcknowledgment = (next: MiniPlayerHostState) => {
  if (
    hostState.value?.streamId !== next.streamId ||
    (requestedVolume.value && (next.volumeCommandId ?? 0) >= requestedVolume.value.id)
  ) {
    requestedVolume.value = null
  }
}

const handleHostState = (_event: unknown, payload: MiniPlayerHostState) => {
  const next = playbackState.receiveHostState(hostState.value, payload)
  if (!next) return
  applyVolumeAcknowledgment(next)
  hostState.value = next
  notePlaybackUpdate(next, {
    source: 'host-state',
    sequence: next.sequence,
    publishedAtMs: next.publishedAtMs
  })
  runtime.playingData.playingSong = next.song
  runtime.playingData.playingSongListUUID = next.playingSongListUUID
  if (!sentInitialState) {
    sentInitialState = true
    void nextTick(() =>
      window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.rendererReady, 'state-applied')
    )
  }
}

const barJumpHint = ref(false)
let barJumpHintTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => hostState.value?.playbackTarget,
  () => {
    barJumpHint.value = false
  }
)

const handlePlayhead = (_event: unknown, payload: MiniPlayerPlayhead) => {
  const next = playbackState.receivePlayhead(hostState.value, payload)
  if (!next) return
  if (payload.barJumpUnavailable) {
    barJumpHint.value = true
    clearTimeout(barJumpHintTimer)
    barJumpHintTimer = setTimeout(() => (barJumpHint.value = false), 2000)
  }
  applyVolumeAcknowledgment(next)
  hostState.value = next
  notePlaybackUpdate(next, {
    source: 'playhead',
    sequence: next.sequence,
    publishedAtMs: next.publishedAtMs
  })
}

const handleTaskProgress = (_event: unknown, payload: MiniPlayerTaskProgress) => {
  if (!hostState.value) return
  hostState.value = {
    ...hostState.value,
    taskProgress: cloneMiniPlayerTaskProgress(payload)
  }
}

const handleSession = (_event: unknown, payload: MiniPlayerSession) => {
  if (!payload?.open) requestedVolume.value = null
  runtime.miniPlayerSession = {
    open: !!payload?.open,
    alwaysOnTop: payload?.alwaysOnTop !== false
  }
}

const handleWindowFocus = (_event: unknown, focused: unknown) => {
  windowFocused.value = focused === true || document.hasFocus()
}

const handleRendererFocus = () => {
  windowFocused.value = true
}

const handleRendererBlur = () => {
  windowFocused.value = false
}

const FOCUS_SOURCE_CYCLE_MS = 3600

const resolveFocusPerimeterPoint = (
  distance: number,
  left: number,
  top: number,
  right: number,
  bottom: number
): { x: number; y: number; perimeter: number } => {
  const horizontalLength = Math.max(0, right - left)
  const verticalLength = Math.max(0, bottom - top)
  const perimeter = Math.max(1, 2 * (horizontalLength + verticalLength))
  let offset = ((distance % perimeter) + perimeter) % perimeter

  if (offset <= horizontalLength) {
    return { x: left + offset, y: top, perimeter }
  }
  offset -= horizontalLength
  if (offset <= verticalLength) {
    return { x: right, y: top + offset, perimeter }
  }
  offset -= verticalLength
  if (offset <= horizontalLength) {
    return { x: right - offset, y: bottom, perimeter }
  }
  offset -= horizontalLength
  return { x: left, y: bottom - offset, perimeter }
}

const drawFocusSource = (timestamp = performance.now()) => {
  const canvas = focusCanvas.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const cssWidth = Math.max(1, rect.width)
  const cssHeight = Math.max(1, rect.height)
  const pixelRatio = Math.max(1, window.devicePixelRatio || 1)
  const pixelWidth = Math.max(1, Math.round(cssWidth * pixelRatio))
  const pixelHeight = Math.max(1, Math.round(cssHeight * pixelRatio))
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  const context = canvas.getContext('2d')
  if (!context) return
  // 按设备像素描边：2px 核的外沿落到 bitmap 最外一行。
  // CSS 的 height-1 在 125% 缩放下对不齐 62px 高的最后一行，底边会空出约 1px。
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, pixelWidth, pixelHeight)
  if (!windowFocused.value) return

  const accent = getComputedStyle(canvas).getPropertyValue('--accent').trim() || '#0078d4'
  const coreLineWidth = 2 * pixelRatio
  const glowLineWidth = 5 * pixelRatio
  const inset = coreLineWidth / 2
  const left = inset
  const top = inset
  const right = Math.max(left, pixelWidth - inset)
  const bottom = Math.max(top, pixelHeight - inset)
  const perimeter = resolveFocusPerimeterPoint(0, left, top, right, bottom).perimeter
  const elapsed = Math.max(0, timestamp - focusAnimationStartedAt)
  const headDistance = ((elapsed % FOCUS_SOURCE_CYCLE_MS) / FOCUS_SOURCE_CYCLE_MS) * perimeter
  const tailLength = Math.min(190, Math.max(120, cssWidth * 0.18)) * pixelRatio
  const segmentCount = Math.max(72, Math.ceil(tailLength / (2 * pixelRatio)))
  const lightTheme = document.documentElement.classList.contains('theme-light')

  const drawPass = (lineWidth: number, alphaScale: number, shadowBlur: number) => {
    context.lineWidth = lineWidth
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.strokeStyle = accent
    context.shadowColor = accent
    context.shadowBlur = shadowBlur
    for (let index = 0; index < segmentCount; index += 1) {
      const startRatio = index / segmentCount
      const endRatio = (index + 1) / segmentCount
      const start = resolveFocusPerimeterPoint(
        headDistance - tailLength + tailLength * startRatio,
        left,
        top,
        right,
        bottom
      )
      const end = resolveFocusPerimeterPoint(
        headDistance - tailLength + tailLength * endRatio,
        left,
        top,
        right,
        bottom
      )
      context.globalAlpha = Math.pow(endRatio, 1.8) * alphaScale
      context.beginPath()
      context.moveTo(start.x, start.y)
      context.lineTo(end.x, end.y)
      context.stroke()
    }
  }

  drawPass(glowLineWidth, lightTheme ? 0.18 : 0.24, 7 * pixelRatio)
  drawPass(coreLineWidth, lightTheme ? 0.72 : 0.92, 2 * pixelRatio)
  context.globalAlpha = 1
  context.shadowBlur = 0
}

const stopFocusSourceAnimation = () => {
  if (focusAnimationFrame) {
    cancelAnimationFrame(focusAnimationFrame)
    focusAnimationFrame = 0
  }
}

const startFocusSourceAnimation = () => {
  stopFocusSourceAnimation()
  focusAnimationStartedAt = performance.now()
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const renderFrame = (timestamp: number) => {
    drawFocusSource(timestamp)
    if (!windowFocused.value || reducedMotion) {
      focusAnimationFrame = 0
      return
    }
    focusAnimationFrame = requestAnimationFrame(renderFrame)
  }
  focusAnimationFrame = requestAnimationFrame(renderFrame)
}

watch(windowFocused, (focused) => {
  if (focused) {
    startFocusSourceAnimation()
    return
  }
  stopFocusSourceAnimation()
  drawFocusSource()
})

watch(
  () => runtime.setting.themeMode,
  () => drawFocusSource()
)

watch(
  () => song.value?.filePath,
  (filePath) => {
    if (filePath) {
      void setCoverByIPC(filePath)
      if (coverPopupOpen.value) void showCoverPopup()
      return
    }
    void hideCoverPopup()
  },
  { immediate: true }
)

const playbackTarget = computed(() => hostState.value?.playbackTarget || '')
watch(
  playbackTarget,
  () => {
    rangeDraft.value = null
  },
  { flush: 'sync' }
)
const seekPercent = (percent: number, target = playbackTarget.value) => {
  if (target) sendCommand({ type: 'seekPercent', percent, target })
}
const playAtSeconds = (seconds: number) => {
  if (playbackTarget.value)
    sendCommand({ type: 'playAtSeconds', seconds, target: playbackTarget.value })
}

const { seekPreviewRatio } = useMiniPlayerRemoteWaveform({
  waveformEl: waveform,
  compactVisualWaveform,
  pioneerPreviewWaveform,
  currentSeconds,
  durationSeconds,
  waveformMode,
  themeMode: computed(() => runtime.setting.themeMode),
  target: () => playbackTarget.value,
  onSeekPercent: seekPercent
})

const { trackTarget, handleExport, openTransferDialog, handleDelete, handleMenuAction } =
  useMiniPlayerTrackActions({
    hostState,
    song,
    isReadOnlyPlaybackSource,
    isStreamOnlySong,
    showOverlay,
    sendCommand,
    closeLocalMenus: () => {
      runtime.activeMenuUUID = ''
    }
  })

const handleToggleMiniMoreMenu = async (anchor: MiniPlayerCoverPopupAnchor | null) => {
  if (Date.now() < ignoreMoreToggleUntil) return
  if (menuRequest) {
    menuRequest = undefined
    if (overlayOpen.value)
      await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.hideOverlay)
    return
  }
  const target = trackTarget()
  const aboveRevision = hostState.value?.aboveRevision
  const request = Symbol()
  const key = target
  if (!key) return
  const active = () => menuRequest === request && key === trackTarget()
  menuRequest = request
  try {
    const filePath = song.value?.qqMusicOrigin
      ? (await readLocalQqTrack(song.value.qqMusicOrigin.mid))?.localFilePath || ''
      : String(song.value?.filePath || '')
    if (!active()) return
    const result = await showOverlay(
      'menu',
      {
        isReadOnly: isReadOnlyPlaybackSource.value,
        canDeleteLocalDownload: isQqDownloads.value,
        filePath,
        isAudition: hostState.value?.playingSongListUUID === EXTERNAL_PLAYLIST_UUID,
        canDeleteAllAbove: !!hostState.value?.canDeleteAllAbove
      },
      anchor
    )
    if (!active()) return
    if (result.type === 'dismiss') {
      ignoreMoreToggleUntil = Date.now() + 280
      return
    }
    if (result.type !== 'menu' || !target || target !== trackTarget()) return
    if (result.action === 'deleteAllAbove' && aboveRevision !== hostState.value?.aboveRevision)
      return
    if (isQqDownloads.value && ['delete', 'deleteAllAbove'].includes(result.action))
      removeQqDownloads(result.action === 'deleteAllAbove')
    else if (result.action === 'showInExplorer' && song.value?.qqMusicOrigin) {
      if (filePath) window.electron.ipcRenderer.send('show-item-in-folder', filePath)
    } else handleMenuAction(result.action)
  } catch (error) {
    if (active())
      await showOverlay('confirm', {
        title: t('dialog.hint'),
        content: [String(error)],
        confirmShow: false
      })
  } finally {
    if (menuRequest === request) menuRequest = undefined
  }
}

const toggleAlwaysOnTop = async () => {
  await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.setAlwaysOnTop, !alwaysOnTop.value)
}

const restoreMainWindow = async () => {
  await window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.close)
}

const playerState = {
  waveformShow: computed({
    get: () => !!song.value,
    set: () => undefined
  }),
  selectSongListDialogShow: overlayOpen,
  songsAreaSelectedCount: computed(() => 0),
  activeMenuUUID: toRef(runtime, 'activeMenuUUID')
}

usePlayerHotkeys(
  {
    togglePlayPause: () => sendCommand({ type: 'togglePlayPause' }),
    fastForward: () => sendCommand({ type: 'fastForward' }),
    fastBackward: () => sendCommand({ type: 'fastBackward' }),
    jumpSection: (direction) => {
      const target = playbackTarget.value
      if (target) sendCommand({ type: 'jumpSection', direction, target })
    },
    nextSong: () => sendCommand({ type: 'next' }),
    previousSong: () => sendCommand({ type: 'previous' }),
    delSong: () => {
      handleDeleteAction()
    },
    moveToListLibrary: () =>
      openTransferDialog('FilterLibrary', isReadOnlyPlaybackSource.value ? 'copy' : 'move'),
    moveToLikeLibrary: () =>
      openTransferDialog('CuratedLibrary', isReadOnlyPlaybackSource.value ? 'copy' : 'move'),
    seekToPercent: seekPercent,
    togglePlaybackRange: () => sendCommand({ type: 'togglePlaybackRange' }),
    volumeUp: () => setVolume(volume.value + 0.05),
    volumeDown: () => setVolume(volume.value - 0.05)
  },
  playerState,
  runtime
)

onMounted(() => {
  windowFocused.value = document.hasFocus()
  window.addEventListener('focus', handleRendererFocus)
  window.addEventListener('blur', handleRendererBlur)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.hostState, handleHostState)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.playhead, handlePlayhead)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.taskProgress, handleTaskProgress)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.session, handleSession)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.windowFocus, handleWindowFocus)
  window.electron.ipcRenderer.on(MINI_PLAYER_CHANNELS.coverPopupPointer, handleCoverPopupPointer)
  window.electron.ipcRenderer.on(
    MINI_PLAYER_CHANNELS.requestKeyboardFocus,
    handleKeyboardFocusRequest
  )
  window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.rendererReady, 'listening')
  updateWaveformContainerWidth()
  focusKeyboardTarget()
  if (waveform.value) {
    waveformResizeObserver = new ResizeObserver(() => updateWaveformContainerWidth())
    waveformResizeObserver.observe(waveform.value)
  }
  if (focusCanvas.value?.parentElement) {
    focusCanvasResizeObserver = new ResizeObserver(() => drawFocusSource())
    focusCanvasResizeObserver.observe(focusCanvas.value.parentElement)
  }
  if (windowFocused.value) startFocusSourceAnimation()
})

onUnmounted(() => {
  clearTimeout(barJumpHintTimer)
  window.removeEventListener('focus', handleRendererFocus)
  window.removeEventListener('blur', handleRendererBlur)
  stopFocusSourceAnimation()
  focusCanvasResizeObserver?.disconnect()
  focusCanvasResizeObserver = null
  waveformResizeObserver?.disconnect()
  waveformResizeObserver = null
  clearCoverHideTimer()
  void hideCoverPopup()
  void window.electron.ipcRenderer.invoke(MINI_PLAYER_CHANNELS.hideOverlay)
  window.electron.ipcRenderer.send(MINI_PLAYER_CHANNELS.hideTooltip)
  window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.hostState, handleHostState)
  window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.playhead, handlePlayhead)
  window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.taskProgress, handleTaskProgress)
  window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.session, handleSession)
  window.electron.ipcRenderer.removeListener(MINI_PLAYER_CHANNELS.windowFocus, handleWindowFocus)
  window.electron.ipcRenderer.removeListener(
    MINI_PLAYER_CHANNELS.coverPopupPointer,
    handleCoverPopupPointer
  )
  window.electron.ipcRenderer.removeListener(
    MINI_PLAYER_CHANNELS.requestKeyboardFocus,
    handleKeyboardFocusRequest
  )
})
</script>

<template>
  <div
    class="mini-player unselectable canDrag"
    :class="{ 'is-window-focused': windowFocused }"
    @pointerdown="handlePlayerPointerDown"
  >
    <canvas ref="focusCanvas" class="mini-player__focus-source" aria-hidden="true"></canvas>
    <div
      v-if="taskProgressVisible"
      class="mini-player__task-progress"
      :class="{ 'is-indeterminate': taskProgressPercent === null }"
      aria-hidden="true"
    >
      <div class="mini-player__task-progress-bar" :style="taskProgressBarStyle"></div>
    </div>
    <div class="mini-player__bar canDrag">
      <div ref="coverAnchorRef" class="mini-player__cover canNotDrag">
        <PlayerCoverSlot
          :cover-blob-url="coverBlobUrl"
          :placeholder-src="miniPlayerPlaceholderCover"
          :slot-size="52"
          :cover-size="44"
          :placeholder-size="28"
          @hover-cover="handleCoverEnter"
          @leave-cover="scheduleCoverPopupHide"
        />
      </div>
      <div class="mini-player__controls" :style="{ flexBasis: controlsWidth }">
        <playerControls
          variant="mini"
          :show-section-shortcuts="showSectionShortcuts"
          :mini-more-menu-open="activeOverlay?.kind === 'menu'"
          :playing="isPlaying"
          :has-prev="!!hostState?.hasPrev"
          :has-next="!!hostState?.hasNext"
          :hide-playback-controls="runtime.setting.hiddenPlayControlArea"
          @pause="sendCommand({ type: 'pause' })"
          @play="sendCommand({ type: 'play' })"
          @fast-forward="sendCommand({ type: 'fastForward' })"
          @fast-backward="sendCommand({ type: 'fastBackward' })"
          @next-song="sendCommand({ type: 'next' })"
          @previous-song="sendCommand({ type: 'previous' })"
          @del-song="handleDeleteAction"
          @move-to-list-library="
            (_song, actionMode) => openTransferDialog('FilterLibrary', actionMode || 'move')
          "
          @move-to-like-library="
            (_song, actionMode) => openTransferDialog('CuratedLibrary', actionMode || 'move')
          "
          @move-to-set-library="openTransferDialog('SetLibrary')"
          @move-to-mixtape-library="openTransferDialog('MixtapeLibrary')"
          @export-track="handleExport"
          @toggle-mini-window="restoreMainWindow"
          @toggle-mini-more-menu="handleToggleMiniMoreMenu"
        />
      </div>
      <div class="mini-player__waveform">
        <span v-if="barJumpHint" class="mini-player__jump-hint" role="status">
          {{ t('player.barJumpUnavailable') }}
        </span>
        <div id="waveform" ref="waveform" class="canNotDrag" tabindex="0">
          <div id="time">{{ timeText }}</div>
          <div id="duration">{{ durationText }}</div>
          <span
            v-if="seekPreviewRatio !== null"
            class="mini-player__seek-preview"
            :style="{ '--seek-position': `${seekPreviewRatio * 100}%` }"
            aria-hidden="true"
          ></span>
          <MemoryCueMarkersLayer
            :memory-cues="song?.memoryCues || []"
            :visible-duration-sec="durationSeconds"
            anchor="top"
            size="compact"
          />
          <HotCueMarkersLayer
            :hot-cues="song?.hotCues || []"
            :visible-duration-sec="durationSeconds"
            anchor="top"
            size="compact"
            clickable
            @marker-click="playAtSeconds($event.sec)"
          />
          <PlaybackRangeHandles
            :model-value-start="
              rangeDraft?.edge === 'start' ? rangeDraft.value : (playbackRange?.startPercent ?? 0)
            "
            :model-value-end="
              rangeDraft?.edge === 'end' ? rangeDraft.value : (playbackRange?.endPercent ?? 100)
            "
            :container-width="waveformContainerWidth"
            :enable-playback-range="!!playbackRange?.visible"
            :waveform-show="!!playbackTarget"
            :drag-target="playbackTarget"
            :locked="playbackRange?.locked"
            :locked-ranges="playbackRange?.lockedRanges || []"
            @update:model-value-start="(value, target) => previewRange('start', value, target)"
            @update:model-value-end="(value, target) => previewRange('end', value, target)"
            @drag-end="finishRangeDrag"
          />
        </div>
        <PlayerStructureRail
          class="canNotDrag"
          :song="song || null"
          :timeline="playerStructureTimeline"
          :show-section-shortcuts="showSectionShortcuts"
          :current-seconds="currentSeconds"
          :duration-seconds="durationSeconds"
          @seek-play="playAtSeconds"
        />
      </div>
      <div class="mini-player__side">
        <BpmTap :song="song || null" :waveform-show="!!song" />
        <WindowVolumeDial
          class="canNotDrag"
          :model-value="volume"
          :label="t('player.volumeControl')"
          :size="26"
          @update:model-value="setVolume"
        />
        <button
          ref="pinRef"
          type="button"
          :aria-label="t('player.miniWindowPin')"
          :aria-pressed="alwaysOnTop"
          class="mini-player__icon mini-player__icon--pin canNotDrag"
          :class="{ 'is-active': alwaysOnTop }"
          @click="toggleAlwaysOnTop"
        >
          <span class="mini-player__icon-mask mini-player__icon-mask--pin"></span>
        </button>
        <bubbleBox
          :dom="pinRef || undefined"
          :title="alwaysOnTop ? t('player.miniWindowUnpin') : t('player.miniWindowPin')"
        />
        <button
          ref="closeRef"
          type="button"
          :aria-label="t('player.miniWindowRestore')"
          class="mini-player__icon canNotDrag"
          @click="restoreMainWindow"
        >
          <span class="mini-player__icon-mask mini-player__icon-mask--close"></span>
        </button>
        <bubbleBox :dom="closeRef || undefined" :title="t('player.miniWindowRestore')" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss" src="./MiniPlayer.scss"></style>
