// 官网首屏双轨演示的状态模型。
// 应用里这些状态来自主进程音频传输（horizontalBrowseNativeTransport）和一串 composable；
// 官网没有音频，这里提供同形状的演示值，交给应用原版的 HorizontalBrowseModeShellWaveformStack 渲染。
import { computed, reactive, ref } from 'vue'
import { withBase } from 'vitepress'
import type { ISongInfo } from 'src/types/globals'
import type { HorizontalBrowseModeShellWaveformStackModel } from '@renderer/components/horizontalBrowseModeShellWaveformStackTypes'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import {
  createDefaultDeckToolbarState,
  createDefaultSharedDetailZoomState,
  type SharedDetailZoomState
} from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellTypes'
import { resolveHorizontalBrowseDeckToolbarPresentation } from '@renderer/composables/horizontalBrowse/horizontalBrowseDeckToolbarPresentation'
import { HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveform.constants'
import { useHorizontalBrowseWaveformPresentationCoordinator } from '@renderer/composables/horizontalBrowse/horizontalBrowseWaveformPresentationCoordinator'
import { createEmptyHorizontalBrowseTransportSnapshot } from '@shared/horizontalBrowseTransport'
import { isHarmonicMixCompatible } from '@shared/keyDisplay'
import {
  createSongBeatGridRuntimeV2,
  resolveSongBeatGridV2RuntimeClipAtSec
} from '@shared/songBeatGridMapV2'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import { installDemoIpc, registerDemoUnifiedWaveform } from './demoIpc'
import { DEMO_TRACKS, loadDemoUnifiedWaveforms } from './demoSongs'

type DeckKey = HorizontalBrowseDeckKey
type Model = HorizontalBrowseModeShellWaveformStackModel

const DECKS: DeckKey[] = ['top', 'bottom']
const noop = () => {}
const asyncNoop = async () => {}

export const useDemoHorizontalShellModel = () => {
  const [topTrack, bottomTrack] = DEMO_TRACKS
  // 波形数据加载完成前先不给歌曲，避免组件用空数据发起一次加载
  const topDeckSong = ref<ISongInfo | null>(null)
  const bottomDeckSong = ref<ISongInfo | null>(null)
  const positions = reactive<Record<DeckKey, number>>({
    top: topTrack.startSec,
    bottom: bottomTrack.startSec
  })
  const dragSession = reactive({
    active: false,
    source: 'top' as DeckKey,
    start: { top: positions.top, bottom: positions.bottom },
    anchors: { top: positions.top, bottom: positions.bottom }
  })
  const linked = ref(true)
  const requested = reactive({ top: false, bottom: false })
  const playing = reactive({ top: false, bottom: false })
  const cueMonitor = reactive({ top: false, bottom: false })
  const affectedDecks = (deck: DeckKey) => (linked.value ? DECKS : [deck])
  const playbackSyncRevision = reactive<Record<DeckKey, number>>({ top: 0, bottom: 0 })

  // 与实机首图共用曲目和起拍位置。下轨的速度由主轨 BPM 和本轨原始 BPM 决定。
  const transportState = reactive(createEmptyHorizontalBrowseTransportSnapshot())
  transportState.leaderDeck = 'top'
  transportState.top.leader = true
  transportState.top.bpm = topTrack.bpm
  transportState.top.effectiveBpm = topTrack.bpm
  transportState.top.playbackRate = 1
  transportState.bottom.bpm = bottomTrack.bpm
  transportState.bottom.effectiveBpm = topTrack.bpm
  transportState.bottom.playbackRate = topTrack.bpm / bottomTrack.bpm
  transportState.bottom.syncEnabled = true
  transportState.bottom.syncLock = 'full'
  const rate = (deck: DeckKey) => transportState[deck].playbackRate
  const other = (deck: DeckKey): DeckKey => (deck === 'top' ? 'bottom' : 'top')
  transportState.output.crossfaderValue = 0
  const faderTransport = {
    state: transportState,
    setOutputState: async (crossfaderValue: number, masterGain: number) => {
      transportState.output.crossfaderValue = crossfaderValue
      transportState.output.masterGain = masterGain
    }
  }
  const deckBandState = reactive({
    top: { high: true, mid: true, low: true },
    bottom: { high: true, mid: true, low: true }
  })

  const sharedDetailZoomState = ref<SharedDetailZoomState>(
    createDefaultSharedDetailZoomState(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM)
  )
  const editDetailZoomState = ref<SharedDetailZoomState>(
    createDefaultSharedDetailZoomState(HORIZONTAL_BROWSE_DETAIL_MIN_ZOOM)
  )
  const toolbarStates = reactive<Record<DeckKey, ReturnType<typeof createDefaultDeckToolbarState>>>(
    {
      top: createDefaultDeckToolbarState(),
      bottom: createDefaultDeckToolbarState()
    }
  )
  const waveformPresentation = useHorizontalBrowseWaveformPresentationCoordinator()
  const deckQuantizeEnabled = reactive<Record<DeckKey, boolean>>({ top: true, bottom: true })
  const grids = {
    top: createSongBeatGridRuntimeV2(topTrack.song.beatGridMap, topTrack.durationSec),
    bottom: createSongBeatGridRuntimeV2(bottomTrack.song.beatGridMap, bottomTrack.durationSec)
  }
  const deckBpm = (deck: DeckKey) =>
    resolveSongBeatGridV2RuntimeClipAtSec(grids[deck], positions[deck])?.bpm ?? null
  const deckSeekIntent = reactive<Record<DeckKey, { seconds: number; revision: number }>>({
    top: { seconds: topTrack.startSec, revision: 0 },
    bottom: { seconds: bottomTrack.startSec, revision: 0 }
  })

  const resolveSong = (deck: DeckKey) => (deck === 'top' ? topDeckSong.value : bottomDeckSong.value)
  const resolveTrack = (deck: DeckKey) => (deck === 'top' ? topTrack : bottomTrack)

  // audioEdit 只在编辑模式下被读取；双轨模式下模板只读 session 上的几个字段，给出“无编辑”的值
  const emptyRef = <T>(value: T) => computed(() => value)
  const audioEdit = {
    session: {
      hasEdits: emptyRef(false),
      clips: emptyRef([]),
      completeSelection: emptyRef(null),
      pendingStartSec: emptyRef(null),
      pendingEndSec: emptyRef(null),
      insertedRanges: emptyRef([]),
      hotCues: emptyRef([]),
      memoryCues: emptyRef([]),
      loopRange: emptyRef(null),
      songStructure: emptyRef(null)
    },
    saving: ref(false),
    writable: emptyRef(false),
    subMode: ref<'audio' | 'grid'>('audio'),
    handleDisplayBeatGridChange: noop,
    handleGridDirtyChange: noop,
    // 波形栈挂载时把网格宿主交给编辑器；双轨模式下不需要
    attachGridHost: noop
  }

  const model = {
    isEditMode: computed(() => false),
    topDeckSong,
    bottomDeckSong,
    deckSyncState: transportState,
    deckKeysHarmonicMatched: computed(() =>
      isHarmonicMixCompatible(topTrack.song.key || '', bottomTrack.song.key || '')
    ),
    topDeckVisibleCurrentSeconds: computed(() => positions.top),
    topDeckVisibleDurationSeconds: computed(() => topTrack.durationSec),
    topDeckVisiblePlaying: computed(() => playing.top),
    bottomDeckRenderCurrentSeconds: computed(() => positions.bottom),
    bottomDeckDurationSeconds: computed(() => bottomTrack.durationSec),
    bottomDeckUiPlaying: computed(() => playing.bottom),
    audioEdit,
    playbackRangeOverlay: computed(() => ({
      visible: false,
      startPercent: 0,
      endPercent: 100,
      locked: false,
      lockedRanges: [],
      setStartPercent: noop,
      setEndPercent: noop
    })),
    deckQuantizeEnabled,
    topDeckWaveformPlaybackActive: computed(() => playing.top && !dragSession.active),
    bottomDeckWaveformPlaybackActive: computed(() => playing.bottom && !dragSession.active),
    topDeckPlaybackRate: computed(() => rate('top')),
    bottomDeckPlaybackRate: computed(() => rate('bottom')),
    topDeckPlaybackSyncRevision: computed(() => playbackSyncRevision.top),
    bottomDeckPlaybackSyncRevision: computed(() => playbackSyncRevision.bottom),
    topDeckGridBpm: computed(() => deckBpm('top')),
    bottomDeckGridBpm: computed(() => deckBpm('bottom')),
    topDeckCuePointSeconds: ref(0),
    bottomDeckCuePointSeconds: ref(0),
    deckSeekIntent,
    sharedDetailZoomState,
    editDetailZoomState,
    gridEditMode: ref(false),
    waveformPresentation,
    isDeckHovered: () => false,
    resolveDeckSyncUiEnabled: (deck: DeckKey) => transportState[deck].syncEnabled,
    pendingMasterDeck: ref<DeckKey | null>(null),
    failedMasterDeck: ref<DeckKey | null>(null),
    pendingBeatSync: reactive<Record<DeckKey, boolean>>({ top: false, bottom: false }),
    resolveDeckToolbarState: (deck: DeckKey) =>
      resolveHorizontalBrowseDeckToolbarPresentation({
        toolbarState: toolbarStates[deck],
        bpmInputValue: formatBpmDisplay(transportState[deck].effectiveBpm, ''),
        loopBeatLabel: '8',
        loopActive: false,
        loopDisabled: false,
        editMode: false,
        editSaving: false,
        editSubMode: 'audio',
        song: resolveSong(deck)
      }),
    resolveDeckLoopRange: () => null,
    isDeckSongReadOnly: () => false,
    isDeckMasterTempoEnabled: () => true,
    resolveDeckTempoNudgeDirection: () => null,
    handleRegionDragEnter: noop,
    handleRegionDragOver: noop,
    handleRegionDragLeave: noop,
    handleRegionDrop: noop,
    triggerDeckBeatSync: async (deck: DeckKey) => toggleBeatSync(deck),
    toggleDeckMaster: async (deck: DeckKey) => setMaster(deck),
    handleTopDeckEjectSong: noop,
    handleDeckEjectSong: noop,
    handleDeckPlayheadSeek: (deck: DeckKey, seconds: number) => seekLinkedDecks(deck, seconds),
    handleDeckSectionSeekPlay: (deck: DeckKey, seconds: number) => seekLinkedDecks(deck, seconds),
    handleDeckSetDownbeatLineAtPlayhead: noop,
    handleDeckGridShiftLargeLeft: noop,
    handleDeckGridShiftSmallLeft: noop,
    handleDeckGridShiftSmallRight: noop,
    handleDeckGridShiftLargeRight: noop,
    handleDeckBpmInputUpdate: noop,
    handleDeckBpmInputLive: noop,
    handleDeckBpmInputBlur: noop,
    handleDeckBpmTap: noop,
    handleDeckMemoryCueCreate: asyncNoop,
    handleDeckSelectWholeAdjustment: noop,
    handleDeckSplitAfterPlayhead: noop,
    handleDeckDeleteBoundary: noop,
    handleDeckMetronomeStateCycle: noop,
    handleDeckLoopStepDown: noop,
    handleDeckLoopStepUp: noop,
    handleDeckLoopToggle: noop,
    handleDeckMasterTempoToggle: noop,
    resetDeckTempo: noop,
    handleDeckQuantizeToggle: noop,
    startDeckTempoNudge: noop,
    stopDeckTempoNudge: noop,
    openDeckMoveDialog: noop,
    resolveDeckPlaybackRateForTransport: rate,
    resolveDeckWaveformGain: () => 1,
    isDeckWaveformDragging: () => dragSession.active,
    resolveDeckWaveformDragAnchorSec: (deck: DeckKey) =>
      dragSession.active ? dragSession.anchors[deck] : null,
    shouldPreserveGridShiftPhase: () => false,
    // 详情组件把网格 / BPM 等工具栏状态回报上来，和应用一样存下再交给工具栏渲染
    handleToolbarStateChange: (
      deck: DeckKey,
      value: ReturnType<typeof createDefaultDeckToolbarState>
    ) => {
      toolbarStates[deck] = { ...value }
    },
    handleDetailZoomChange: (payload: Parameters<Model['handleDetailZoomChange']>[0]) => {
      sharedDetailZoomState.value = {
        value: payload.value,
        anchorRatio: payload.anchorRatio,
        sourceDirection: payload.sourceDirection,
        revision: sharedDetailZoomState.value.revision + 1
      }
    },
    handleDeckRawWaveformDragStart: (deck: DeckKey) => startDrag(deck),
    handleDeckRawWaveformScrubPreview: (deck: DeckKey, payload: { anchorSec: number }) =>
      previewDrag(deck, payload.anchorSec),
    handleDeckRawWaveformDragEnd: (
      deck: DeckKey,
      payload: { anchorSec: number; committed: boolean }
    ) => endDrag(deck, payload),
    handleEditWaveformLoadingChange: noop,
    handleDeckHotCuePress: asyncNoop,
    handleDeckHotCueDelete: asyncNoop,
    handleDeckMemoryCueRecallPress: asyncNoop,
    handleDeckMemoryCueDelete: asyncNoop
  } as unknown as Model
  // 上面的 handler 签名都比应用宽松（演示里不做任何事），形状以 Model 类型为准

  // 播放时钟：两轨同步推进，接近结尾时跳回起始小节（相当于 seek，要递增 seekRevision）
  let rafId = 0
  let lastTs = 0
  let visible = false
  let disposed = false

  const seekDeck = (deck: DeckKey, seconds: number) => {
    positions[deck] = seconds
    deckSeekIntent[deck] = { seconds, revision: deckSeekIntent[deck].revision + 1 }
    playbackSyncRevision[deck] += 1
  }

  const endSec = (deck: DeckKey) => resolveTrack(deck).durationSec - 4
  const setLock = (deck: DeckKey, enabled: boolean) => {
    transportState[deck].syncEnabled = enabled
    transportState[deck].syncLock = enabled ? 'full' : 'off'
  }

  const alignToDeck = (deck: DeckKey, reference: DeckKey) => {
    const grid = resolveSongBeatGridV2RuntimeClipAtSec(grids[deck], positions[deck])
    const master = resolveSongBeatGridV2RuntimeClipAtSec(grids[reference], positions[reference])
    if (!grid || !master) return
    const bar = 4 * grid.beatSec
    const masterBeats =
      (positions[reference] - master.anchorSec) / master.beatSec - master.downbeatBeatOffset
    const phase = ((masterBeats % 4) + 4) % 4
    const anchor = grid.anchorSec + (grid.downbeatBeatOffset + phase) * grid.beatSec
    const nearestBar = Math.round((positions[deck] - anchor) / bar)
    const inRange = Math.max(
      Math.ceil(-anchor / bar),
      Math.min(Math.floor((endSec(deck) - anchor) / bar), nearestBar)
    )
    seekDeck(deck, anchor + inRange * bar)
  }

  const setMaster = (deck: DeckKey) => {
    const previous = other(deck)
    if (transportState.leaderDeck === deck) return
    const wasLocked = transportState[deck].syncEnabled
    transportState.leaderDeck = deck
    transportState[deck].leader = true
    transportState[previous].leader = false
    setLock(deck, false)
    setLock(previous, wasLocked)
  }

  const toggleBeatSync = (deck: DeckKey) => {
    if (transportState[deck].syncEnabled) {
      // 与桌面传输一致，解除锁定后保留当前播放速度。
      setLock(deck, false)
      return
    }
    if (transportState.leaderDeck === deck) return
    const reference = other(deck)
    const sourceBpm = deckBpm(deck)
    const masterBpm = deckBpm(reference)
    if (!sourceBpm || !masterBpm) return
    transportState[deck].effectiveBpm = masterBpm * rate(reference)
    transportState[deck].playbackRate = transportState[deck].effectiveBpm / sourceBpm
    alignToDeck(deck, reference)
    setLock(deck, true)
  }

  // 在同一个输出时间轴上限制位移，然后换算成各自录音的秒数。
  const movedPositions = (deck: DeckKey, seconds: number, start: Record<DeckKey, number>) => {
    const keys = affectedDecks(deck)
    const elapsed = (seconds - start[deck]) / rate(deck)
    const minimum = Math.max(...keys.map((key) => -start[key] / rate(key)))
    const maximum = Math.min(...keys.map((key) => (endSec(key) - start[key]) / rate(key)))
    const delta = Math.max(minimum, Math.min(maximum, elapsed))
    const next = { ...start }
    for (const key of keys) next[key] += delta * rate(key)
    return next
  }

  const seekLinkedDecks = (deck: DeckKey, seconds: number, start = positions) => {
    const next = movedPositions(deck, seconds, start)
    for (const key of affectedDecks(deck)) seekDeck(key, next[key])
    if (!linked.value && transportState[deck].syncEnabled) alignToDeck(deck, other(deck))
    lastTs = 0
  }

  const startDrag = (deck: DeckKey) => {
    dragSession.active = true
    dragSession.source = deck
    DECKS.forEach((key) => {
      dragSession.start[key] = positions[key]
      dragSession.anchors[key] = positions[key]
    })
    waveformPresentation.markDragPreview(deck, positions[deck], linked.value, dragSession.anchors)
  }

  const previewDrag = (deck: DeckKey, seconds: number) => {
    if (!dragSession.active || dragSession.source !== deck) return
    Object.assign(dragSession.anchors, movedPositions(deck, seconds, dragSession.start))
    waveformPresentation.markDragPreview(
      deck,
      dragSession.anchors[deck],
      linked.value,
      dragSession.anchors
    )
  }

  const endDrag = (deck: DeckKey, payload: { anchorSec: number; committed: boolean }) => {
    if (!dragSession.active || dragSession.source !== deck) return
    if (payload.committed) seekLinkedDecks(deck, payload.anchorSec, dragSession.start)
    dragSession.active = false
    waveformPresentation.clearDrag(deck, false)
    lastTs = 0
  }

  const tick = (ts: number) => {
    if (disposed || (!playing.top && !playing.bottom)) return
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0
    lastTs = ts
    if (dragSession.active) {
      rafId = requestAnimationFrame(tick)
      return
    }
    const wraps = (deck: DeckKey) => positions[deck] + dt * rate(deck) >= endSec(deck)
    if (playing.top && playing.bottom && linked.value && DECKS.some(wraps)) {
      for (const deck of DECKS) seekDeck(deck, resolveTrack(deck).startSec)
    } else {
      for (const deck of DECKS) {
        if (!playing[deck]) continue
        if (wraps(deck)) {
          seekDeck(deck, resolveTrack(deck).startSec)
          if (transportState[deck].syncEnabled) alignToDeck(deck, other(deck))
        } else positions[deck] += dt * rate(deck)
      }
    }
    rafId = requestAnimationFrame(tick)
  }

  const updatePlaying = () => {
    for (const deck of DECKS) {
      const next = visible && requested[deck] && !disposed && !!resolveSong(deck)
      if (next !== playing[deck]) {
        playing[deck] = next
        playbackSyncRevision[deck] += 1
      }
    }
    cancelAnimationFrame(rafId)
    if (playing.top || playing.bottom) {
      lastTs = 0
      rafId = requestAnimationFrame(tick)
    }
  }

  const init = async () => {
    installDemoIpc()
    try {
      const waveforms = await loadDemoUnifiedWaveforms(withBase('/assets/unified-waveforms/'))
      waveforms.forEach(({ filePath, data }) => registerDemoUnifiedWaveform(filePath, data))
    } catch (error) {
      console.error('Failed to load demo waveforms:', error)
    }
    if (disposed) return
    topDeckSong.value = topTrack.song
    bottomDeckSong.value = bottomTrack.song
    updatePlaying()
  }

  return {
    model,
    faderTransport,
    deckBandState,
    cueMonitor,
    linked,
    toggleBand: (deck: DeckKey, band: keyof typeof deckBandState.top) => {
      deckBandState[deck][band] = !deckBandState[deck][band]
    },
    toggleLink: () => {
      linked.value = !linked.value
      if (linked.value) {
        const master = transportState.bottom.leader ? 'bottom' : 'top'
        const follower = other(master)
        requested[follower] = requested[master]
        if (transportState[follower].syncEnabled) alignToDeck(follower, master)
      }
      updatePlaying()
    },
    playing,
    init,
    setVisible: (value: boolean) => {
      visible = value
      updatePlaying()
    },
    togglePlay: (deck: DeckKey) => {
      const next = !requested[deck]
      if (
        next &&
        !linked.value &&
        playing[other(deck)] &&
        (transportState.top.syncEnabled || transportState.bottom.syncEnabled)
      ) {
        alignToDeck(deck, other(deck))
      }
      for (const key of affectedDecks(deck)) requested[key] = next
      updatePlaying()
    },
    dispose: () => {
      disposed = true
      cancelAnimationFrame(rafId)
    }
  }
}
