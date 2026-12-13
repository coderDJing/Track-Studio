import { STUDIO_INPUT_LANE, isSampleLaneIndex } from '@shared/mixtapeSampleClips'
import { clearStudioCurves } from './studioClearCurves'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from './gainEnvelope'
import { studioPointMenuKey, type StudioPointParam } from './studioPointMenu'
import { blockSoloKey, createBlockSolo } from './studioBlockSolo'
import { createStudioFxDrag } from './studioFxDrag'
import type { StudioTransitionEffect, StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import { fxPresetPanelKey } from './studioFxPresets'
import { createFxRecorder } from './studioFxRecorder'
import { useStudioInputRecorder } from './useStudioInputRecorder'
import { useStudioAutomationRecorder } from './useStudioAutomationRecorder'
import type { ReviewPreview } from './useTransitionAudition'
import { useStudioDeckKnobs } from './useStudioDeckKnobs'
import { useStudioTransitionSlide } from './useStudioTransitionSlide'
import { useStudioTempoLane } from './useStudioTempoLane'
import { useHandoffTempo } from './useHandoffTempo'
import { useStudioReplacement } from './useStudioReplacement'
import {
  studioHandoffStyle,
  type QuickStyle,
  type BandFade,
  type Strength,
  type SwapTiming
} from './studioHandoffStyle'
import type { OverlapFade, QuickLane } from './transitionLengthFade'
import { useStudioSampleFx, studioSampleFxKey } from './useStudioSampleFx'
import { computed, nextTick, ref, watch, provide, type Ref } from 'vue'
import { listPositionLocks } from '@shared/mixtapePositionLocks'
import { useStudioTrackOrder } from './useStudioTrackOrder'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import {
  listTransitionRanges,
  transitionAtTime,
  type TransitionDirectoryRow
} from './transitionDirectory'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { useStudioTrackFx } from './useStudioTrackFx'
import { useStudioTransitionFx } from './useStudioTransitionFx'
import {
  buildBatchTransitionClashResolutionChanges,
  buildTransitionClashResolutionChanges,
  detectTransitionClash,
  type ClashResolveMode
} from './studioTransitionClash'
import { createStudioTransitionLoopActions, type TransitionLoopSide } from './studioTransitionLoop'
import { useStudioMixPresets } from './useStudioMixPresets'
import {
  isDjFxMixPreset,
  isStemMixPreset,
  type StudioTransitionPreset
} from './clubCraftTransitionPresets'
import {
  studioSampleOffset,
  studioTempoLaneHeight,
  studioTrackAreaHeight,
  studioSampleAreaHeight,
  visibleSampleRows
} from './studioTimelineGeometry'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { type MixParamId } from './useMixtapeMixParamUi'
import { type StudioTransitionCategory } from './studioTransitionControls'
import { type MixtapeWaveformStemId } from './types'
import { MIXTAPE_STEM_SEGMENT_PARAMS } from './gainEnvelope'
import { isBlendParam } from './curveHandoff'
import { transitionBeatClock } from './timelineBeatNavigation'
import {
  hasStudioStemAssets,
  hasStudioStemAutomation,
  type StudioStemPreparation
} from './mixtapeStudioStem'

export type StudioPanel =
  'timeline' | 'tracks' | 'track' | 'transition' | 'effects' | 'samples' | 'master'

export function useMixtapeStudioUi(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  tempoLaneHeight: Readonly<Ref<number>>,
  notify: (message: string) => void,
  keepZoom: Readonly<Ref<boolean>>,
  followTransition: Readonly<Ref<boolean>>
) {
  const trackOrder = useStudioTrackOrder(mix, ui, notify)
  const { display } = mix
  const studioTrackAreaStyle = computed(() => {
    const rows = display.sampleRows.value
    const extra = display.sampleExtra.value
    const laneCount = mix.laneIndices.value.length
    const laneHeight = mix.laneHeight.value
    return {
      '--studio-ruler-top': laneHeight < 84 ? 'auto' : '20px',
      '--studio-ruler-bottom': laneHeight < 84 ? '0px' : 'auto',
      height: `${studioTrackAreaHeight(laneCount, laneHeight, tempoLaneHeight.value, rows.length) + extra}px`,
      '--studio-sample-area': studioSampleAreaHeight(rows.length) + extra + 'px',
      '--studio-sample-offset': `${studioSampleOffset(laneCount, laneHeight)}px`
    }
  })
  const studioRows = computed(() =>
    listTransitionRanges(mix.laneTracks.value.flat(), mix.resolveTrackDurationSeconds)
  )
  const replacement = useStudioReplacement(mix, ui, studioRows, selectStudioTransition, notify)
  const studioSampleSources = computed(() =>
    mix.laneTracks.value.flat().filter((item) => mix.resolveTrackDurationSeconds(item.track) > 0)
  )
  const hasStudioSampleSource = computed(() => studioSampleSources.value.length > 0)
  const transitionKey = (row: TransitionDirectoryRow) =>
    row.items.map(({ track }) => track.id).join(':')
  const selectedTransitionKey = ref('')
  const selectedStart = ref<number>()
  const lockedPairs = computed(
    () =>
      new Set(
        listPositionLocks(mix.tracks.value).map(({ first, second }) =>
          JSON.stringify([first, second].sort())
        )
      )
  )
  const isStudioPairLocked = (row: TransitionDirectoryRow) =>
    row.items.length === 2 &&
    lockedPairs.value.has(JSON.stringify(row.items.map((i) => i.track.id).sort()))
  function toggleStudioPairLock(row: TransitionDirectoryRow | null = studioTransition.value) {
    if (!row || row.items.length !== 2 || presetBusy.value || ui.savingPositionLock.value) return
    const [first, second] = row.items
    void ui.togglePositionLock({ first, second, locked: isStudioPairLocked(row) })
  }
  const studioTransition = computed(() => {
    const matches = studioRows.value.filter(
      (row) => transitionKey(row) === selectedTransitionKey.value
    )
    return matches.find((row) => row.start === selectedStart.value) ?? matches[0] ?? null
  })
  const slide = useStudioTransitionSlide(mix, ui, isStudioPairLocked)
  const tempo = useHandoffTempo(mix, ui, studioTransition, studioRows, notify)
  const activeIndex = computed(() =>
    studioRows.value.findIndex((row) => row === studioTransition.value)
  )
  const previousStudioTransition = computed(() => studioRows.value[activeIndex.value - 1])
  const nextStudioTransition = computed(() =>
    activeIndex.value >= 0 ? studioRows.value[activeIndex.value + 1] : undefined
  )
  const compactCurveMenu = computed(
    () =>
      !!studioTransition.value &&
      !display.carouselVisible.value &&
      mix.timelineViewportWidth.value < 740
  )
  const studioCurveCenter = computed(() => {
    const row = studioTransition.value
    if (!row) return null
    const scale = mix.resolveSampleTimelineScale()
    const offset = TIMELINE_SIDE_PADDING_PX - mix.timelineScrollLeft.value
    const start = Math.max(0, offset + row.start * scale)
    const end = Math.min(mix.timelineViewportWidth.value, offset + row.end * scale)
    return end > start ? (start + end) / 2 : null
  })
  const dockCollapsed = ref(false)
  const effectsPanelOpen = ref(false)
  const arrangementPanel = ref<'timeline' | 'tracks' | 'track' | 'samples' | 'master'>('tracks')
  const studioPanel = computed<StudioPanel>(() => {
    if (studioTransition.value) return effectsPanelOpen.value ? 'effects' : 'transition'
    if (
      (arrangementPanel.value === 'tracks' || arrangementPanel.value === 'track') &&
      !mix.tracks.value.length
    )
      return 'timeline'
    return arrangementPanel.value
  })
  const tracklistFull = ref(false)
  function showTracklist(open: boolean) {
    if (open) {
      display.carouselVisible.value = false
      selectStudioPanel('tracks')
    }
    tracklistFull.value = open
  }
  watch([studioPanel, dockCollapsed, display.carouselVisible], ([panel, closed, covers]) => {
    if (panel !== 'tracks' || closed || covers) tracklistFull.value = false
  })
  const countKey = (id: string) => 'mixtape.studio.sampleLanes.' + id
  watch(
    mix.mixtapePlaylistId,
    (id) => {
      const saved = Number(localStorage.getItem(countKey(id)))
      display.sampleLaneCount.value = isSampleLaneIndex(saved - 1) ? saved : 2
    },
    { immediate: true, flush: 'sync' }
  )
  watch(
    () => ui.sampleClipProps.value.displayLanes,
    (map) => {
      display.placements.value = map
      for (const id of display.sampleViews.keys()) if (!map.has(id)) display.sampleViews.delete(id)
    },
    { immediate: true }
  )
  watch(display.sampleLaneCount, (count) => {
    const id = mix.mixtapePlaylistId.value
    if (id) localStorage.setItem(countKey(id), String(count))
  })
  watch(
    () =>
      visibleSampleRows(
        ui.sampleClipProps.value.displayLanes,
        display.collapseSamples.value &&
          !display.droppingSample.value &&
          ui.selectedMixParam.value !== 'sample' &&
          studioPanel.value !== 'samples',
        display.sampleLaneCount.value,
        display.showInput.value
      ),
    (rows) => {
      const used = new Set(ui.sampleClipProps.value.displayLanes.values())
      used.delete(STUDIO_INPUT_LANE)
      display.requiredSampleLanes.value = Math.max(0, ...used) + 1
      if (rows.join() !== display.sampleRows.value.join()) display.sampleRows.value = rows
    },
    { immediate: true }
  )
  watch(
    () => mix.sampleClips.clips.value.some((c) => c.laneIndex === STUDIO_INPUT_LANE),
    (hasInput) => {
      if (hasInput) display.showInput.value = true
    },
    { immediate: true }
  )
  const lastStemParam = ref<MixtapeWaveformStemId>('drums')
  const lastToneParam = ref<MixParamId>('volume')
  const studioCategory = computed<StudioTransitionCategory>(() =>
    effectsPanelOpen.value ? 'effects' : ui.isStemParamMode.value ? 'stems' : 'curves'
  )

  function selectStudioCurve(param: MixParamId) {
    trackFx.close()
    effectsPanelOpen.value = false
    ui.selectedMixParam.value = param
    const stem = MIXTAPE_STEM_SEGMENT_PARAMS.find((id) => id === param)
    if (stem) lastStemParam.value = stem
    else lastToneParam.value = param
  }

  function selectStudioCategory(category: StudioTransitionCategory) {
    if (category === 'effects') effectsPanelOpen.value = true
    else selectStudioCurve(category === 'stems' ? lastStemParam.value : lastToneParam.value)
  }
  const fxRecorder = createFxRecorder()
  const fxDrag = createStudioFxDrag()
  const sampleFx = useStudioSampleFx(mix, ui, fxDrag, fxRecorder)
  provide(fxPresetPanelKey, ref<(effect: StudioTransitionEffect) => void>())
  provide(studioSampleFxKey, sampleFx)
  watch(
    studioPanel,
    (panel) => {
      if (panel !== 'samples') sampleFx.close()
    },
    { flush: 'sync' }
  )
  const trackFx = useStudioTrackFx(mix, ui)
  watch(studioPanel, () => trackFx.close(), { flush: 'sync' })
  const transitionEffects = useStudioTransitionFx(
    mix,
    ui,
    studioTransition,
    notify,
    isStudioPairLocked
  )
  const { applyBuiltIn, applyChanges, toggleStemMute } = useStudioMixPresets(mix, ui, notify)
  const transitionLoop = createStudioTransitionLoopActions(mix, ui)
  const toggleStudioTransitionLoop = (side: TransitionLoopSide) => {
    if (studioTransition.value) void transitionLoop.toggle(studioTransition.value, side, 4)
  }
  const inputRecorder = useStudioInputRecorder(mix, ui, notify)
  const recorder = useStudioAutomationRecorder(mix, ui, applyChanges, notify)
  const deckKnobs = useStudioDeckKnobs(
    mix,
    ui,
    recorder,
    trackFx,
    applyChanges,
    (id, param) => {
      if (studioPanel.value === 'track') mix.arrangementSelection.value = new Set([id])
      const here = mix.playheadSec.value
      const active = studioTransition.value
      const handoff = transitionAtTime(studioRows.value, here)
      if (active && active !== handoff) {
        if (handoff) selectStudioTransition(handoff)
        else closeStudioTransition()
      }
      const x =
        TIMELINE_SIDE_PADDING_PX +
        here * mix.resolveSampleTimelineScale() -
        mix.timelineScrollLeft.value
      if (
        (!active || !handoff || active === handoff) &&
        (x < 0 || x > mix.timelineViewportWidth.value)
      )
        void zoomToTimelineRange(mix, here - 1, here + 1)
      selectStudioCurve(param)
    },
    notify
  )
  const resettingCurve = ref(false)
  const presetBusy = computed(
    () =>
      ui.projectGainBusy.value ||
      ui.envelopeEditor.savingStemEdit.value ||
      ui.envelopeEditor.isEnvelopeGestureActive.value ||
      recorder.armed.value ||
      resettingCurve.value ||
      mix.outputRunning.value
  )
  const activePresetKey = computed(() => {
    const row = studioTransition.value
    return row ? `${mix.mixtapePlaylistId.value}:${transitionKey(row)}` : undefined
  })
  const canUndoStudioPreset = computed(
    () =>
      !presetBusy.value &&
      !!activePresetKey.value &&
      activePresetKey.value === ui.envelopeEditor.lastUndoPresetKey.value
  )
  function undoStudioPreset() {
    const key = activePresetKey.value
    if (key && canUndoStudioPreset.value) ui.envelopeEditor.undoLastTransitionPreset(key)
  }
  const studioTransitionNames = computed(
    () =>
      studioTransition.value?.items.map(({ track }) => mix.resolveTrackTitle(track)).join(' → ') ??
      ''
  )

  const frameTransition = (row: TransitionDirectoryRow) => {
    void zoomToTimelineRange(mix, row.start, row.end, keepZoom.value ? undefined : 0.74)
  }
  // Re-measure the actual viewport after switching between covers and the dock.
  watch(
    display.carouselVisible,
    () => {
      const row = studioTransition.value
      if (row) frameTransition(row)
    },
    { flush: 'post' }
  )
  function selectStudioTransition(row: TransitionDirectoryRow, selectedTrackId?: string) {
    dockCollapsed.value = false
    if (selectedTrackId) mix.arrangementSelection.value = new Set([selectedTrackId])
    if (
      transitionKey(row) !== selectedTransitionKey.value ||
      row.start !== studioTransition.value?.start
    ) {
      const current = studioTransition.value
      const listening =
        !!current &&
        !!ui.audition.session.value?.pair &&
        !ui.audition.session.value.trackOverrides &&
        ui.audition.playingOrStarting.value
      ui.audition.close()
      selectedStart.value = row.start
      selectedTransitionKey.value = transitionKey(row)
      if (!current) selectStudioCurve('volume')
      frameTransition(row)
      if (listening) ui.audition.open(row, (row.start + row.end) / 2, { fullLength: true })
    }
  }
  function toggleTransitionStems(row: TransitionDirectoryRow) {
    if (row.items.length !== 2 || presetBusy.value || ui.savingPositionLock.value) return
    const returnToTone =
      studioTransition.value === row &&
      studioCategory.value === 'stems' &&
      !dockCollapsed.value &&
      !display.carouselVisible.value
    selectStudioTransition(row)
    display.carouselVisible.value = false
    selectStudioCategory(returnToTone ? 'curves' : 'stems')
  }
  // Only react to entering a new overlap. Manual tab changes take priority until the next one.
  watch(
    () => {
      if (inputRecorder.active.value || !followTransition.value || !mix.transportPlaying.value)
        return null
      return transitionAtTime(studioRows.value, mix.playheadSec.value)
    },
    (row, previous) => {
      if (
        !row ||
        (previous &&
          previous.start === row.start &&
          transitionKey(previous) === transitionKey(row)) ||
        dockCollapsed.value ||
        tracklistFull.value ||
        presetBusy.value ||
        ui.audition.session.value ||
        replacement.plan.value ||
        slide.preview.value ||
        ui.savingPositionLock.value ||
        (transitionEffects.value?.busy && !transitionEffects.value.locked) ||
        document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
        document.querySelector('.mixtape-body :active:is(button, [draggable="true"])') ||
        document.activeElement?.closest('input, select, textarea, [contenteditable="true"]')
      )
        return
      if (!studioTransition.value) selectStudioCurve('volume')
      selectedStart.value = row.start
      selectedTransitionKey.value = transitionKey(row)
    }
  )
  function reviewTransition(row: TransitionDirectoryRow, prepared?: ReviewPreview) {
    ui.audition.close()
    selectStudioTransition(row)
    const next = () => studioRows.value.find((candidate) => candidate.start > row.start)
    ui.audition.open(row, (row.start + row.end) / 2, {
      source: 'songOrder',
      prepared,
      review: {
        next,
        complete(preview) {
          const following = next()
          if (following) reviewTransition(following, preview)
          else notify(mix.t('mixtape.studio.reviewDone'))
        }
      }
    })
  }
  function toggleReview() {
    if (ui.audition.reviewing.value) return ui.audition.close()
    const row =
      studioTransition.value ??
      studioRows.value.find((candidate) => candidate.end > mix.playheadSec.value) ??
      studioRows.value[0]
    if (row && !recorder.armed.value && !mix.outputRunning.value) reviewTransition(row)
  }
  function navigateTransition(direction: 'previous' | 'next') {
    if (!studioTransition.value) {
      const start = mix.transitionNavigation.jump(direction)
      const row = studioRows.value.find((r) => r.start === start)
      if (row) selectStudioTransition(row)
      return
    }
    const row =
      direction === 'previous' ? previousStudioTransition.value : nextStudioTransition.value
    if (!row) return
    if (ui.audition.reviewing.value) reviewTransition(row)
    else {
      if (!ui.audition.session.value) mix.transitionNavigation.jump(direction, row.start)
      selectStudioTransition(row)
    }
  }
  function openStudioTransition() {
    const active = studioTransition.value
    if (active) {
      selectStudioCategory('curves')
      if (studioCurveCenter.value === null) {
        frameTransition(active)
      }
      return
    }
    const playhead = mix.playheadSec.value
    let nearest: TransitionDirectoryRow | undefined
    let nearestDistance = Infinity
    for (const row of studioRows.value) {
      const distance = Math.max(row.start - playhead, playhead - row.end, 0)
      if (distance >= nearestDistance) continue
      nearest = row
      nearestDistance = distance
    }
    if (nearest) selectStudioTransition(nearest)
  }
  function closeStudioTransition() {
    selectedTransitionKey.value = ''
    effectsPanelOpen.value = false
    arrangementPanel.value = 'timeline'
    ui.selectedMixParam.value = 'position'
    ui.audition.close()
  }
  function expandDock() {
    dockCollapsed.value = false
    void nextTick(() =>
      document.getElementById('studio-tab-' + studioPanel.value)?.focus({ preventScroll: true })
    )
  }
  function toggleDock() {
    if (studioPanel.value === 'timeline')
      selectStudioPanel(mix.tracks.value.length ? 'tracks' : 'master')
    else dockCollapsed.value = !dockCollapsed.value
  }
  function selectStudioPanel(panel: StudioPanel) {
    dockCollapsed.value = false
    if (panel === 'transition' || panel === 'effects') {
      if (!studioRows.value.length) return
      openStudioTransition()
      if (panel === 'effects') selectStudioCategory('effects')
      return
    }
    closeStudioTransition()
    arrangementPanel.value = panel
  }
  watch(studioTransition, (row, previous) => {
    if (!row && previous && selectedTransitionKey.value) closeStudioTransition()
  })
  watch(mix.mixtapePlaylistId, () => {
    dockCollapsed.value = false
    closeStudioTransition()
    arrangementPanel.value = 'tracks'
  })
  function openStudioSample() {
    if (!hasStudioSampleSource.value) return
    selectStudioPanel('samples')
    ui.selectedMixParam.value = 'sample'
    const viewport = mix.timelineScrollRef.value?.osInstance()?.elements().viewport
    if (!viewport?.clientWidth) return
    const { scrollLeft: left, clientWidth: width } = viewport
    const right = left + width
    if (
      studioSampleSources.value.some(
        (item) => item.startX < right && item.startX + item.width > left
      )
    )
      return

    const center = left + width / 2
    let nearestEdge = Infinity
    for (const item of studioSampleSources.value) {
      const edge = item.startX > center ? item.startX : item.startX + item.width
      if (Math.abs(edge - center) < Math.abs(nearestEdge - center)) nearestEdge = edge
    }
    mix.suspendFollowPlayhead()
    viewport.scrollLeft = nearestEdge - width / 2
  }
  function openTrackMenuTransition(audition = false) {
    const location = ui.menuLocation.value
    mix.closeTrackContextMenu()
    if (!location) return
    const row = transitionAtTime(studioRows.value, location.time)
    if (!row) return
    selectStudioTransition(row)
    if (audition) ui.audition.open(row, location.time, { fullLength: true })
  }
  function auditionStudioTransition(row = studioTransition.value) {
    if (!row) return
    if (ui.audition.reviewing.value) ui.audition.close()
    const switching = transitionKey(row) !== selectedTransitionKey.value
    selectStudioTransition(row)
    if (switching && ui.audition.session.value?.pair) return
    if (ui.audition.session.value && ui.audition.session.value.source !== 'region') {
      if (ui.audition.playing.value || ui.audition.busy.value) ui.audition.close()
      else ui.audition.toggle()
      return
    }
    ui.audition.open(row, row.start + (row.end - row.start) / 2, { fullLength: true })
  }
  function applySavedCurves(
    changes: Parameters<typeof applyChanges>[0],
    fx?: Parameters<typeof applyChanges>[2]
  ) {
    const key = activePresetKey.value
    const row = studioTransition.value
    if (
      key &&
      row &&
      !isStudioPairLocked(row) &&
      !ui.savingPositionLock.value &&
      !presetBusy.value &&
      !transitionEffects.value?.busy
    )
      return applyChanges(changes, key, fx)
  }
  const handoff = computed(() =>
    studioTransition.value
      ? studioHandoffStyle(studioTransition.value, mix.resolveTrackSourceDurationSeconds)
      : undefined
  )
  const activeMethod = computed(() => handoff.value?.identify())
  const activeSwap = computed(() => {
    if (studioCategory.value !== 'curves') return
    return handoff.value?.swaps.find((s) => s.param === ui.selectedMixParam.value)
  })
  const timelineHandoffs = computed(() => {
    const pairs = ui.timelineHandoffs.value
    const row = studioTransition.value
    if (!row) return pairs
    // The short anti-click ramp in a zero-gap swap can also be detected as a
    // linked fade. Only the beat-aware pivot should own that gesture.
    if (!activeSwap.value && studioCategory.value !== 'effects') return pairs
    return pairs.filter(
      (p) =>
        p.outgoing.time < row.start ||
        p.outgoing.time > row.end ||
        p.outgoing.item.track.id !== row.items[0].track.id ||
        p.incoming.item.track.id !== row.items[1].track.id
    )
  })
  async function applyBand(param: QuickLane, shape: BandFade, strength: Strength) {
    const row = studioTransition.value
    if (!row || isStudioPairLocked(row) || presetBusy.value || ui.savingPositionLock.value) return
    const changes = handoff.value?.planBand(param, shape, strength)
    if (!changes) notify(mix.t('mixtape.transitionSize.curve'))
    else if (changes.length) await applySavedCurves(changes)
  }
  async function applySwap(param: QuickLane, timing?: SwapTiming) {
    const row = studioTransition.value,
      model = handoff.value
    if (
      !row ||
      !model ||
      isStudioPairLocked(row) ||
      presetBusy.value ||
      ui.savingPositionLock.value
    )
      return
    if (!timing) {
      const width = (row.end - row.start) * mix.resolveSampleTimelineScale()
      if (
        width < 150 ||
        width > mix.timelineViewportWidth.value ||
        studioCurveCenter.value === null
      ) {
        mix.suspendFollowPlayhead()
        frameTransition(row)
      }
    }
    const swap = model.swaps.find((s) => s.param === param)
    const edits = model.planSwap(
      param,
      timing ?? swap?.timing ?? { beat: model.beats / 2, gap: 0 },
      swap?.strength
    )
    if (!edits) notify(mix.t('mixtape.transitionSize.curve'))
    else if (edits.length) await applySavedCurves(edits)
  }
  function previewSwap(param: QuickLane, timing?: SwapTiming) {
    const session = ui.audition.session.value
    if (
      !session ||
      session.trackOverrides ||
      !session.pair ||
      session.pair.outgoing !== studioTransition.value?.items[0]?.track.id ||
      session.pair.incoming !== studioTransition.value?.items[1]?.track.id
    )
      return
    const strength = handoff.value?.swaps.find((s) => s.param === param)?.strength
    const edits = timing && strength ? handoff.value?.planSwap(param, timing, strength) : undefined
    ui.audition.previewAutomation(edits ?? undefined)
  }
  async function applyQuickStyle(style: QuickStyle, strength: Strength, timing?: SwapTiming) {
    const row = studioTransition.value,
      key = activePresetKey.value
    if (!row || !key || isStudioPairLocked(row) || presetBusy.value || ui.savingPositionLock.value)
      return
    const edits = handoff.value?.plan(
      style,
      strength,
      timing ??
        (style === 'bassSwap' && activeMethod.value?.style === 'bassSwap'
          ? handoff.value.timing
          : undefined)
    )
    if (!edits) {
      notify(mix.t('mixtape.transitionSize.curve'))
      return
    }
    selectStudioCurve(
      mix.mixtapeMixMode.value === 'stem'
        ? 'volume'
        : style === 'highToLow'
          ? 'high'
          : style === 'lowToHigh' || style === 'bassSwap'
            ? 'low'
            : 'volume'
    )
    await applyChanges(edits, key)
  }
  function applyStudioPreset(preset: StudioTransitionPreset) {
    const row = studioTransition.value
    const key = activePresetKey.value
    if (!row || !key || presetBusy.value) return
    const target = ui.audition.resolveTarget(row, row.start + (row.end - row.start) / 2, true)
    if (!target?.pair) return
    if (preset === 'bassSwap' || isStemMixPreset(preset) || isDjFxMixPreset(preset)) {
      if (isStemMixPreset(preset) && missingStems.value.length) return
      selectStudioCurve(
        preset === 'bassSwap' ? 'low' : isStemMixPreset(preset) ? 'drums' : 'volume'
      )
      void applyBuiltIn(preset, target.pair, key)
      return
    }
    selectStudioCurve(preset === 'crossfade' ? 'volume' : preset)
    ui.applyTrackPreset(preset, target.pair, key)
  }
  const selectedPair = computed(() => {
    const row = studioTransition.value
    return row
      ? ui.audition.resolveTarget(row, row.start + (row.end - row.start) / 2, true)?.pair
      : null
  })
  const selectedStem = computed(() =>
    MIXTAPE_STEM_SEGMENT_PARAMS.find((stem) => stem === ui.selectedMixParam.value)
  )
  const curveReset = computed(() => {
    const row = studioTransition.value
    if (studioCategory.value === 'effects' || row?.items.length !== 2 || !selectedPair.value) return
    const curve = ui.selectedMixParam.value
    const param = curve === 'volume' || isBlendParam(curve) ? curve : selectedStem.value
    if (!param) return
    const edits = ui.envelopeEditor.planTransitionFadeReset(param, row, row.items)
    return { param, edits }
  })
  const canResetStudioCurve = computed(() => !presetBusy.value && !!curveReset.value?.edits.length)
  async function resetStudioCurve() {
    const reset = curveReset.value
    if (!reset || !canResetStudioCurve.value) return
    resettingCurve.value = true
    try {
      await ui.envelopeEditor.editComparisonCurves(reset.param, reset.edits)
    } finally {
      resettingCurve.value = false
    }
  }
  function previewOverlap(bars: number | null, fade: OverlapFade) {
    return ui.transitionResize.preview(bars, selectedPair.value, fade)
  }
  function applyOverlap(bars: number | null, fade: OverlapFade) {
    const pair = selectedPair.value
    if (!pair || presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value)
      return
    return ui.transitionResize.resize(bars, pair, 'auto', fade)
  }
  const preparingStems = ref(false)
  const selectedTracks = computed(() => {
    const ids = new Set(studioTransition.value?.items.map(({ track }) => track.id))
    return mix.tracks.value.filter((track) => ids.has(track.id))
  })
  const missingStems = computed(() =>
    selectedTracks.value.filter((track) => !hasStudioStemAssets(track))
  )
  function toggleStudioStemMute(
    stem: 'drums' | 'bass' | 'inst' | 'vocal',
    side: 'outgoing' | 'incoming',
    mute: boolean
  ) {
    const pair = selectedPair.value
    const key = activePresetKey.value
    if (!pair || !key || presetBusy.value || missingStems.value.length) return
    selectStudioCurve(stem)
    void toggleStemMute(stem, side, mute, pair, key)
  }
  function resolveStudioTransitionClash(mode?: ClashResolveMode) {
    const row = studioTransition.value
    const key = activePresetKey.value
    if (!row || !key || presetBusy.value) return
    const clash = detectTransitionClash(
      row,
      mix.resolveTrackSourceDurationSeconds,
      mix.resolveTrackDurationSeconds
    )
    if (!clash) return
    const resolvedMode: ClashResolveMode = mode ?? (clash.hasStems ? 'vocalStem' : 'midCarve')
    const changes = buildTransitionClashResolutionChanges({
      row,
      clash,
      mode: resolvedMode,
      side: 'outgoing',
      durationOf: mix.resolveTrackDurationSeconds
    })
    if (!changes.length) return
    selectStudioCurve(resolvedMode === 'vocalStem' ? 'vocal' : 'mid')
    void applyChanges(changes, key)
  }
  function resolveAllStudioTransitionClashes() {
    if (presetBusy.value) return
    const changes = buildBatchTransitionClashResolutionChanges({
      rows: studioRows.value,
      sourceDurationOf: mix.resolveTrackSourceDurationSeconds,
      durationOf: mix.resolveTrackDurationSeconds
    })
    if (changes.length) void applyChanges(changes)
  }
  function applyStudioStemFade() {
    const stem = selectedStem.value
    const pair = selectedPair.value
    const key = activePresetKey.value
    if (!stem || !pair || !key || presetBusy.value || missingStems.value.length) return
    const layout = mix.laneTracks.value.flat()
    const outgoing = layout.find((item) => item.track.id === pair.outgoing)
    if (!outgoing) return
    const clock = transitionBeatClock(outgoing, pair.pivot, mix.resolveTrackSourceDurationSeconds)
    const fadeStart = Math.max(pair.start, clock(-4))
    const fadeEnd = Math.min(pair.end, clock(4))
    void ui.envelopeEditor.applyLaneStyle(
      stem,
      'crossfade',
      { ...pair, fadeStart, fadeEnd },
      layout,
      key
    )
  }
  const isStemPending = (track: (typeof selectedTracks.value)[number]) =>
    track.stemStatus === 'pending' || track.stemStatus === 'running'
  const stemPreparation = computed<StudioStemPreparation | undefined>(() => {
    if (studioCategory.value !== 'stems' || !missingStems.value.length) return
    if (preparingStems.value || missingStems.value.some(isStemPending)) {
      const progress = mix.stemRuntimeProgressByTrackId.value
      const total = selectedTracks.value.reduce(
        (sum, track) =>
          sum + (hasStudioStemAssets(track) ? 100 : (progress[track.id]?.percent ?? 0)),
        0
      )
      return { stage: 'preparing', percent: Math.floor(total / selectedTracks.value.length) }
    }
    return {
      stage: missingStems.value.some((track) => track.stemStatus === 'failed') ? 'retry' : 'needed'
    }
  })
  async function prepareStudioStems() {
    if (preparingStems.value) return
    const filePaths = [
      ...new Set(
        missingStems.value.filter((track) => !isStemPending(track)).map(({ filePath }) => filePath)
      )
    ]
    if (!filePaths.length) return
    preparingStems.value = true
    try {
      const result = await window.electron.ipcRenderer.invoke('mixtape:stem:enqueue', {
        playlistId: mix.mixtapePlaylistId.value,
        filePaths,
        profile: mix.mixtapeStemProfile.value
      })
      if (
        !result?.total ||
        result.skipped ||
        result.queued + result.merged + result.readyFromCache === 0
      ) {
        notify(mix.t('mixtape.studio.stemsStartFailed'))
      }
    } catch (error) {
      console.error('[mixtape] could not prepare the selected transition stems', error)
      notify(mix.t('mixtape.studio.stemsStartFailed'))
    } finally {
      preparingStems.value = false
    }
  }
  function insertTrackPoint(
    param: StudioPointParam,
    id: string,
    at: number,
    fromMenu = false,
    preset?: StudioFxRange,
    beats?: number
  ) {
    const item = mix.laneTracks.value.flat().find((i) => i.track.id === id)
    if (!item || item.track.fileMissing || !Number.isFinite(at)) return
    const sec = at - item.startSec
    if (sec < 0 || sec >= mix.resolveTrackDurationSeconds(item.track)) return
    if (fromMenu || param === 'scratch' || studioPanel.value !== 'transition') {
      if (fromMenu || studioPanel.value !== 'track') selectStudioPanel('track')
      mix.arrangementSelection.value = new Set([id])
    }
    if (param === 'echo' || param === 'reverb' || param === 'filter' || param === 'scratch') {
      if (trackFx.trackId.value !== id) trackFx.open(id)
      trackFx.state.value?.insert(param, at, preset, beats)
    } else {
      selectStudioCurve(param)
      ui.envelopeEditor.insertEnvelopePoint(id, sec)
    }
  }
  const pointBlocked = computed(
    () =>
      presetBusy.value ||
      !!deckKnobs.pending.value ||
      deckKnobs.blocked.value ||
      fxRecorder.active.value ||
      inputRecorder.active.value ||
      trackFx.busy.value ||
      mix.autoGainBusy.value ||
      mix.mixtapeItemsLoading.value ||
      mix.bpmAnalysisActive.value
  )
  const blockSolo = createBlockSolo(mix, () => pointBlocked.value || !!ui.audition.session.value)
  provide(blockSoloKey, blockSolo)
  const menuTrack = computed(() =>
    ui.menuLocation.value
      ? mix.tracks.value.find((t) => t.id === ui.menuLocation.value?.trackId)
      : undefined
  )
  const resets = computed(() => {
    const groups: ('curves' | 'effects')[] = []
    const track = menuTrack.value
    if (!track) return groups
    if (Object.values(MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM).some((field) => track[field]?.length))
      groups.push('curves')
    if (track.studioTrackBlocks?.length) groups.push('effects')
    return groups
  })
  function insertSampleScratch(id: string, at: number, preset?: StudioFxRange, beats?: number) {
    if (
      fxRecorder.active.value ||
      inputRecorder.active.value ||
      mix.outputRunning.value ||
      ui.sampleClipProps.value.busy
    )
      return
    const clip = mix.sampleClips.clips.value.find((c) => c.id === id)
    if (!clip || at < clip.startSec) return ui.showToast(mix.t('mixtape.studio.moveToSample'))
    selectStudioPanel('samples')
    sampleFx.open(id)
    const state = sampleFx.state.value
    if (!state || at >= state.grid.end) return ui.showToast(mix.t('mixtape.studio.moveToSample'))
    sampleFx.vst.visible.value = false
    state.insert('scratch', at, preset, beats)
  }
  provide(studioPointMenuKey, {
    insertSampleScratch,
    resets,
    async reset(group) {
      const track = menuTrack.value
      if (!track || pointBlocked.value || !resets.value.includes(group)) return
      mix.closeTrackContextMenu()
      if (group === 'effects') {
        await trackFx.save(track.id, track.studioTrackBlocks ?? [], [], mix.mixtapePlaylistId.value)
        return
      }
      const { selectedEnvelopePoint, envelopeRange } = ui.envelopeEditor
      if (!(await applyChanges(clearStudioCurves(track))))
        return notify(mix.t('mixtape.studio.clearFailed'))
      if (selectedEnvelopePoint.value?.trackId === track.id) selectedEnvelopePoint.value = null
      if (envelopeRange.value?.trackId === track.id) envelopeRange.value = null
      ui.showToast(mix.t('mixtape.studio.curvesCleared', { track: mix.resolveTrackTitle(track) }))
    },
    disabled: pointBlocked,
    time: computed(() => ui.menuLocation.value?.time),
    stem: computed(() => mix.mixtapeMixMode.value === 'stem'),
    insert(param, preset, beats) {
      const loc = ui.menuLocation.value
      if (!loc || pointBlocked.value) return
      mix.closeTrackContextMenu()
      insertTrackPoint(param, loc.trackId, loc.time, true, preset, beats)
    }
  })
  const hasStudioCurve = (trackId: string) =>
    !studioTransition.value ||
    (!effectsPanelOpen.value &&
      !stemPreparation.value &&
      selectedTracks.value.some((track) => track.id === trackId))

  // Stem automation changes which audio sources the transport plays.
  watch(
    () =>
      mix.tracks.value
        .filter(hasStudioStemAutomation)
        .map((track) => `${track.id}:${hasStudioStemAssets(track)}`)
        .join('|'),
    () => {
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
    }
  )
  function resizeStudioTransition(bars: number, edge: 'start' | 'end' = 'start') {
    const pair = selectedPair.value
    if (pair) void ui.transitionResize.resize(bars, pair, edge)
  }

  return {
    trackFx,
    insertTrackPoint,
    insertSampleScratch,
    async openStudioVst(trackId: string, slotId?: string, span?: { start: number; end: number }) {
      if (pointBlocked.value || recorder.armed.value || mix.outputRunning.value) return
      mix.arrangementSelection.value = new Set([trackId])
      selectStudioPanel('track')
      trackFx.open(trackId)
      await nextTick()
      if (trackFx.trackId.value !== trackId || studioPanel.value !== 'track') return
      trackFx.vst.openSlot(slotId, span ? (span.start + span.end) / 2 : undefined)
      if (span && !mix.transportPlaying.value && !mix.transportDecoding.value) {
        mix.transitionAudio.seek(span.start)
        void zoomToTimelineRange(mix, span.start, span.end, 0.62)
      }
    },
    openStudioFxBlock(trackId: string, blockId: string) {
      mix.arrangementSelection.value = new Set([trackId])
      selectStudioPanel('track')
      trackFx.open(trackId, blockId)
    },
    fxDrag,
    sampleFx,
    fxRecorder,
    blockSolo,
    recorder,
    inputRecorder,
    deckKnobs,
    applyChanges,
    trackOrder,
    slide,
    replacement,
    auditionPlaying: ui.audition.playing,
    reviewing: ui.audition.reviewing,
    isStudioPairLocked,
    toggleStudioPairLock,
    expandDock,
    toggleDock,
    dockCollapsed,
    tracklistFull,
    showTracklist,
    studioPanel,
    selectStudioPanel,
    studioTrackAreaStyle,
    playheadSize: computed(() => ({
      height:
        'calc(var(--studio-ruler-height) + var(--studio-transition-height) + ' +
        studioTrackAreaStyle.value.height +
        ')'
    })),
    studioRows,
    activeIndex,
    toggleReview,
    hasStudioSampleSource,
    studioTransition,
    navigateTransition,
    previousStudioTransition,
    nextStudioTransition,
    studioCurveCenter,
    compactCurveMenu,
    showCurveTabs: computed(() => !display.carouselVisible.value && !compactCurveMenu.value),
    selectedMixParam: ui.selectedMixParam,
    studioCategory,
    selectStudioCurve,
    selectStudioCategory,
    transitionEffects,
    studioTransitionNames,
    selectStudioTransition,
    toggleTransitionStems,
    openStudioTransition,
    openTrackMenuTransition,
    closeStudioTransition,
    openStudioSample,
    auditionStudioTransition,
    tempo,
    tempoPivot: computed(() => {
      const active = studioTransition.value
      const model = tempo.model.value
      if (
        !active ||
        !model ||
        model.free ||
        model.pivot === undefined ||
        isStudioPairLocked(active)
      )
        return
      return {
        start: model.start,
        end: model.end,
        at: model.pivot,
        move: (fraction: number) => tempo.apply('custom', fraction)
      }
    }),
    openTempoLane() {
      if (tempoLaneHeight.value === studioTempoLaneHeight(false)) ui.handleToggleMasterTempoLane()
    },
    tempoLane: useStudioTempoLane(mix, ui, notify),
    handoff,
    activeMethod,
    previewSwap,
    applySwap,
    applyBand,
    activeSwap,
    timelineHandoffs,
    applyQuickStyle,
    applyStudioPreset,
    applySavedCurves,
    applyStudioStemFade,
    toggleStudioStemMute,
    resolveStudioTransitionClash,
    resolveAllStudioTransitionClashes,
    toggleStudioTransitionLoop,
    canUndoStudioPreset,
    undoStudioPreset,
    canResetStudioCurve,
    resetStudioCurve,
    presetBusy,
    previewOverlap,
    applyOverlap,
    resizeStudioTransition,
    hasStudioCurve,
    transitionMode(trackId: string) {
      if (!studioTransition.value?.items.some(({ track }) => track.id === trackId)) return
      if (studioCategory.value === 'curves' && mix.mixtapeMixMode.value === 'stem') return
      return studioCategory.value
    },
    stemPreparation,
    prepareStudioStems
  }
}
