import { computed, ref, watch, type Ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import {
  listTransitionRanges,
  transitionAtTime,
  type TransitionDirectoryRow
} from './transitionDirectory'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { useStudioTransitionFx } from './useStudioTransitionFx'
import { useStudioMixPresets } from './useStudioMixPresets'
import type { StudioTransitionPreset } from './clubCraftTransitionPresets'
import { studioSampleOffset, studioTrackAreaHeight } from './studioTimelineGeometry'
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

export function useMixtapeStudioUi(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  tempoLaneHeight: Readonly<Ref<number>>,
  notify: (message: string) => void
) {
  const studioTrackAreaStyle = computed(() => {
    const laneCount = mix.laneIndices.value.length
    const laneHeight = mix.laneHeight.value
    return {
      height: `${studioTrackAreaHeight(laneCount, laneHeight, tempoLaneHeight.value)}px`,
      '--studio-sample-offset': `${studioSampleOffset(laneCount, laneHeight)}px`
    }
  })
  const studioRows = computed(() =>
    listTransitionRanges(mix.laneTracks.value.flat(), mix.resolveTrackDurationSeconds)
  )
  const studioSampleSources = computed(() =>
    mix.laneTracks.value.flat().filter((item) => mix.resolveTrackDurationSeconds(item.track) > 0)
  )
  const hasStudioSampleSource = computed(() => studioSampleSources.value.length > 0)
  const transitionKey = (row: TransitionDirectoryRow) =>
    row.items.map(({ track }) => track.id).join(':')
  const selectedTransitionKey = ref('')
  const studioTransition = computed(
    () => studioRows.value.find((row) => transitionKey(row) === selectedTransitionKey.value) ?? null
  )
  const activeIndex = computed(() =>
    studioRows.value.findIndex((row) => row === studioTransition.value)
  )
  const previousStudioTransition = computed(() => studioRows.value[activeIndex.value - 1])
  const nextStudioTransition = computed(() =>
    activeIndex.value >= 0 ? studioRows.value[activeIndex.value + 1] : undefined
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
  const effectsPanelOpen = ref(false)
  const lastStemParam = ref<MixtapeWaveformStemId>('drums')
  const lastToneParam = ref<MixParamId>('volume')
  const studioCategory = computed<StudioTransitionCategory>(() =>
    effectsPanelOpen.value ? 'effects' : ui.isStemParamMode.value ? 'stems' : 'curves'
  )

  function selectStudioCurve(param: MixParamId) {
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
  const transitionEffects = useStudioTransitionFx(mix, ui, studioTransition, notify)
  const applyMixPreset = useStudioMixPresets(mix, ui, notify)
  const resettingCurve = ref(false)
  const presetBusy = computed(
    () =>
      ui.projectGainBusy.value ||
      ui.envelopeEditor.savingStemEdit.value ||
      ui.envelopeEditor.isEnvelopeGestureActive.value ||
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

  function selectStudioTransition(row: TransitionDirectoryRow) {
    if (transitionKey(row) !== selectedTransitionKey.value) {
      ui.audition.close()
      selectedTransitionKey.value = transitionKey(row)
      selectStudioCurve('volume')
      void zoomToTimelineRange(mix, row.start, row.end, 0.74)
    }
  }
  function openStudioTransition() {
    const active = studioTransition.value
    if (active) {
      selectStudioCategory('curves')
      if (studioCurveCenter.value === null) {
        void zoomToTimelineRange(mix, active.start, active.end, 0.74)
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
    ui.selectedMixParam.value = 'position'
    ui.audition.close()
  }
  function openStudioSample() {
    if (!hasStudioSampleSource.value) return
    closeStudioTransition()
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
    selectStudioTransition(row)
    if (ui.audition.session.value) {
      ui.audition.close()
      return
    }
    ui.audition.open(row, row.start + (row.end - row.start) / 2, { fullLength: true })
  }
  function applyStudioPreset(preset: StudioTransitionPreset) {
    const row = studioTransition.value
    const key = activePresetKey.value
    if (!row || !key || presetBusy.value) return
    const target = ui.audition.resolveTarget(row, row.start + (row.end - row.start) / 2, true)
    if (!target?.pair) return
    if (preset === 'bassSwap' || preset === 'stemBlend') {
      if (preset === 'stemBlend' && missingStems.value.length) return
      selectStudioCurve(preset === 'bassSwap' ? 'low' : 'drums')
      void applyMixPreset(preset, target.pair, key)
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
  const lengthOptions = computed(() => ui.transitionResize.choicesFor(selectedPair.value))
  const preparingStems = ref(false)
  const selectedTracks = computed(() => {
    const ids = new Set(studioTransition.value?.items.map(({ track }) => track.id))
    return mix.tracks.value.filter((track) => ids.has(track.id))
  })
  const missingStems = computed(() =>
    selectedTracks.value.filter((track) => !hasStudioStemAssets(track))
  )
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
  function resizeStudioTransition(bars: number) {
    const pair = selectedPair.value
    if (pair) void ui.transitionResize.resize(bars, pair)
  }

  return {
    studioTrackAreaStyle,
    studioRows,
    hasStudioSampleSource,
    studioTransition,
    previousStudioTransition,
    nextStudioTransition,
    studioCurveCenter,
    studioCategory,
    selectStudioCurve,
    selectStudioCategory,
    transitionEffects,
    studioTransitionNames,
    selectStudioTransition,
    openStudioTransition,
    openTrackMenuTransition,
    closeStudioTransition,
    openStudioSample,
    auditionStudioTransition,
    applyStudioPreset,
    applyStudioStemFade,
    canUndoStudioPreset,
    undoStudioPreset,
    canResetStudioCurve,
    resetStudioCurve,
    presetBusy,
    lengthOptions,
    resizeStudioTransition,
    hasStudioCurve,
    stemPreparation,
    prepareStudioStems
  }
}
