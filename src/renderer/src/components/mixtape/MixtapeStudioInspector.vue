<script setup lang="ts">
import MixtapeTransitionKey from './MixtapeTransitionKey.vue'
import MixtapeStudioFxEditor from './MixtapeStudioFxEditor.vue'
import MixtapeFxSolo from './MixtapeFxSolo.vue'
import MixtapeOverlapControls from './MixtapeOverlapControls.vue'
import type { OverlapFade, OverlapPreview } from '../../composables/mixtape/transitionLengthFade'
import { formatTransitionTime } from '@shared/playerTime'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import type { StudioStemPreparation } from '../../composables/mixtape/mixtapeStudioStem'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import {
  clubCraftMixPresetFx,
  isStemMixPreset,
  type ClubCraftMixPreset,
  type StudioTransitionPreset
} from '../../composables/mixtape/clubCraftTransitionPresets'
import { studioTransitionEffects } from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { StudioFxSetChange } from '@shared/mixtapeStudioFxSet'
import {
  canCopyStudioTransition,
  canPasteStudioTransition,
  copiedTransitionClipboard,
  copyStudioTransition,
  planPasteStudioTransition
} from '../../composables/mixtape/studioTransitionClipboard'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeTrack, MixtapeEnvelopeParamId } from '../../composables/mixtape/types'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import { curveWindows } from '../../composables/mixtape/transitionCurveWindow'
import { sliceEnvelope } from '../../composables/mixtape/gainEnvelopeEditing'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  buildMixEnvelopePolylineByControlPoints,
  normalizeMixEnvelopePoints
} from '../../composables/mixtape/gainEnvelope'
import {
  inspectTransitionIncomingIntro,
  inspectTransitionOutgoingTail,
  type TransitionTailState
} from '../../composables/mixtape/studioTransitionTrim'
import {
  findTransitionSideLoop,
  type TransitionLoopSide
} from '../../composables/mixtape/studioTransitionLoop'
import {
  detectTransitionBassClash,
  detectTransitionClash,
  type ClashResolveMode
} from '../../composables/mixtape/studioTransitionClash'
import {
  studioStemParams,
  studioToneParams,
  type StudioTransitionCategory
} from '../../composables/mixtape/studioTransitionControls'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  row: TransitionDirectoryRow
  sourceDurationOf: (track: MixtapeTrack) => number
  names: string
  audition: ReturnType<typeof useTransitionAudition>
  locked: boolean
  lockBusy: boolean
  param: MixParamId
  category: StudioTransitionCategory
  curveKeys: MixParamId[]
  isolateCurve: boolean
  curveBusy: boolean
  canPrevious: boolean
  canNext: boolean
  stemPreparation?: StudioStemPreparation
  presetBusy: boolean
  canUndoPreset: boolean
  canResetCurve: boolean
  effects?: StudioTransitionFxControls
  volumeSwap: boolean
  previewOverlap: (bars: number | null, fade: OverlapFade) => OverlapPreview
}>()
const emit = defineEmits<{
  select: [param: MixParamId]
  solo: [param: MixParamId]
  category: [category: StudioTransitionCategory]
  preset: [preset: StudioTransitionPreset]
  applyPresetToAll: [preset: StudioTransitionPreset]
  undoPreset: []
  stemFade: []
  stemMute: [
    stem: 'drums' | 'bass' | 'inst' | 'vocal',
    side: 'outgoing' | 'incoming',
    mute: boolean
  ]
  resetCurve: []
  mirrorCurve: [param: MixtapeEnvelopeParamId]
  navigate: [direction: -1 | 1]
  audition: []
  toggleLock: []
  close: []
  editTrack: [trackId: string]
  applyOverlap: [bars: number | null, fade: OverlapFade]
  applyOverlapAll: [bars: number, fade: OverlapFade]
  prepareStems: []
  resolveClash: [mode?: ClashResolveMode]
  toggleLoop: [side: TransitionLoopSide]
  toggleMuteTail: [tail: TransitionTailState]
  toggleMuteIntro: [intro: TransitionTailState]
  pasteTransition: [changes: AutomationChange[], fx?: StudioFxSetChange]
}>()
const { t } = useI18n()
const heading = ref<HTMLElement>()
const copiedFeedback = ref(false)
let copiedFeedbackTimer: number | undefined
const canCopyCurrent = computed(
  () => props.row.items.length === 2 && canCopyStudioTransition(props.row, props.sourceDurationOf)
)
const canPasteCurrent = computed(
  () =>
    props.row.items.length === 2 &&
    !props.locked &&
    !props.presetBusy &&
    !props.lockBusy &&
    canPasteStudioTransition(props.row, props.sourceDurationOf)
)
function handleCopyTransition() {
  if (!canCopyCurrent.value) return
  const names = props.row.items.map(({ track }) => props.mix.resolveTrackTitle(track)).join(' → ')
  if (!copyStudioTransition(props.row, props.sourceDurationOf, names)) return
  copiedFeedback.value = true
  window.clearTimeout(copiedFeedbackTimer)
  copiedFeedbackTimer = window.setTimeout(() => {
    copiedFeedback.value = false
  }, 1500)
}
function handlePasteTransition() {
  if (!canPasteCurrent.value) return
  const plan = planPasteStudioTransition(props.row, props.sourceDurationOf)
  if (!plan || (!plan.changes.length && !plan.fx)) return
  emit('pasteTransition', plan.changes, plan.fx)
}

const lastAppliedPreset = ref<StudioTransitionPreset | null>(null)
function choosePreset(preset: StudioTransitionPreset) {
  lastAppliedPreset.value = preset
  emit('preset', preset)
}
const activePresetList = computed<readonly StudioTransitionPreset[]>(() =>
  props.category === 'stems' ? stemPresets : tonePresets
)
function stepPreset(delta: -1 | 1) {
  const list = activePresetList.value
  if (
    !list.length ||
    props.presetBusy ||
    props.locked ||
    (props.category === 'stems' && !!props.stemPreparation)
  )
    return
  const currentIdx = lastAppliedPreset.value ? list.indexOf(lastAppliedPreset.value) : -1
  const nextIdx =
    currentIdx < 0
      ? delta > 0
        ? 0
        : list.length - 1
      : (currentIdx + delta + list.length) % list.length
  choosePreset(list[nextIdx])
}
watch([() => props.category, () => props.row], () => {
  lastAppliedPreset.value = null
})
watch(
  () => !!props.stemPreparation,
  (needed) => {
    if (needed) heading.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  },
  { flush: 'post' }
)
const categories = [
  { id: 'curves', label: 'mixtape.studio.curveTone' },
  { id: 'stems', label: 'mixtape.studio.curveStems' },
  { id: 'effects', label: 'mixtape.studio.curveEffects' }
] as const
const stems = studioStemParams.map((id) => ({
  id,
  label: 'mixtape.studio.stemParam.' + id
}))
const tonePresets = [
  'crossfade',
  'low',
  'mid',
  'high',
  'bassSwap',
  'hardCut',
  'hpfSweep',
  'lpfSweep',
  'echoOut',
  'reverbWash',
  'brakeStop',
  'rollDrop',
  'backspinEcho',
  'gateSwap',
  'spiralWash'
] as const
const hasFxPreset = (preset: StudioTransitionPreset) =>
  preset !== 'crossfade' &&
  preset !== 'low' &&
  preset !== 'mid' &&
  preset !== 'high' &&
  !!clubCraftMixPresetFx(preset as ClubCraftMixPreset)
const stemPresets = ['stemBlend', 'stemCrossfadeAll', 'stemSwap', 'stemFull'] as const
const transitionAudition = computed(
  () =>
    !!props.audition.session.value &&
    props.audition.session.value.source !== 'region' &&
    !props.audition.reviewing.value
)
async function echoScratch() {
  if (await props.effects?.echoScratch?.()) emit('category', 'effects')
}
function zoomTransition() {
  if (!(props.row.end > props.row.start)) return
  props.mix.suspendFollowPlayhead()
  void zoomToTimelineRange(props.mix, props.row.start, props.row.end, 0.72)
}
function wheelPreset(event: WheelEvent) {
  if (!event.deltaY) return
  stepPreset(event.deltaY > 0 ? 1 : -1)
}
function wheelCategory(event: WheelEvent) {
  if (!event.deltaY) return
  const idx = categories.findIndex((item) => item.id === props.category)
  if (idx < 0) return
  const next = categories[idx + (event.deltaY > 0 ? 1 : -1)]
  if (next) emit('category', next.id)
}
function wheelCompareVersion(event: WheelEvent) {
  if (!event.deltaY || !props.audition.ready.value || props.audition.busy.value) return
  const next = event.deltaY > 0 ? 'current' : 'before'
  if (props.audition.trackSolo.value || props.audition.version.value !== next) {
    props.audition.choose(next)
  }
}
const versions = ['before', 'current'] as const
const transitionMeta = computed(() => {
  const overlapSec = Math.max(0, props.row.end - props.row.start)
  const bpms = props.row.bpms.filter((value): value is number => !!value && Number.isFinite(value))
  let bpmText = ''
  let bpmWarn = false
  if (bpms.length === 2) {
    const [a, b] = bpms
    const fmt = (v: number) =>
      Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1)
    bpmText = Math.abs(a - b) < 0.05 ? `${fmt(a)} BPM` : `${fmt(a)} → ${fmt(b)} BPM`
    const minBpm = Math.min(a, b)
    bpmWarn = minBpm > 0 && Math.abs(b - a) / minBpm > 0.08
  }
  const keys = props.row.keys
  const keyText =
    keys.length === 2 && keys[0] && keys[1]
      ? keys[0] === keys[1]
        ? keys[0]
        : `${keys[0]} → ${keys[1]}`
      : ''
  let energyText = ''
  let energyTrend: 'lift' | 'cool' | 'steady' | '' = ''
  if (props.row.items.length === 2) {
    const outEnergy = props.row.items[0].track.energyScore
    const inEnergy = props.row.items[1].track.energyScore
    if (
      typeof outEnergy === 'number' &&
      Number.isFinite(outEnergy) &&
      typeof inEnergy === 'number' &&
      Number.isFinite(inEnergy)
    ) {
      const outPct = Math.round(outEnergy * 100)
      const inPct = Math.round(inEnergy * 100)
      const diff = inPct - outPct
      energyTrend = diff >= 8 ? 'lift' : diff <= -8 ? 'cool' : 'steady'
      const arrow = energyTrend === 'lift' ? '↑' : energyTrend === 'cool' ? '↓' : '→'
      energyText = `${outPct}% → ${inPct}% ${arrow}`
    }
  }
  return {
    overlapSec,
    overlapText: overlapSec > 0 ? formatTransitionTime(overlapSec) : '',
    bpmText,
    bpmWarn,
    keyText,
    energyText,
    energyTrend,
    compatible: props.row.compatible
  }
})

const curveOptions = computed(() => {
  if (props.category === 'effects') return []
  const options =
    props.category === 'stems'
      ? stems
      : studioToneParams.filter((option) => props.curveKeys.includes(option.id))
  const sides = props.row.items.map(({ track, startSec, laneIndex }) => {
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: props.sourceDurationOf(track)
    })
    const duration = snapshot.baseDurationSec
    return {
      track,
      laneIndex,
      duration,
      windows: curveWindows(track, startSec, duration, props.row, snapshot.timeMapInput.localCuts)
    }
  })
  function lines(param: MixtapeEnvelopeParamId) {
    return sides.flatMap(({ track, duration, laneIndex, windows }) => {
      const points = normalizeMixEnvelopePoints(
        param,
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
        duration
      )
      return windows.map((window) => {
        const section = sliceEnvelope(param, points, window.start, window.end)
        const offset = window.begin - props.row.start - window.start
        return {
          key: track.id + ':' + window.begin,
          laneIndex,
          path: buildMixEnvelopePolylineByControlPoints({
            param,
            points: section.map((p) => ({ ...p, sec: p.sec + offset })),
            durationSec: props.row.end - props.row.start,
            normalize: false
          })
        }
      })
    })
  }
  function sideMuted(param: MixtapeEnvelopeParamId, sideIndex: 0 | 1) {
    const entry = sides[sideIndex]
    if (!entry || !entry.windows.length) return false
    const points = normalizeMixEnvelopePoints(
      param,
      entry.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
      entry.duration
    )
    return entry.windows.every((window) => {
      const section = sliceEnvelope(param, points, window.start, window.end)
      return section.length > 0 && section.every((p) => p.gain <= 0.02)
    })
  }
  function paramHasEdit(param: MixtapeEnvelopeParamId) {
    return sides.some(({ track }) =>
      track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]]?.some((p) => Math.abs(p.gain - 1) > 0.001)
    )
  }
  return options.map((option) => ({
    ...option,
    lines: lines(option.id),
    hasEdit: paramHasEdit(option.id),
    mutedOut: props.category === 'stems' && sides.length === 2 ? sideMuted(option.id, 0) : false,
    mutedIn: props.category === 'stems' && sides.length === 2 ? sideMuted(option.id, 1) : false
  }))
})
const transitionClash = computed(() =>
  detectTransitionClash(props.row, props.sourceDurationOf, props.mix.resolveTrackDurationSeconds)
)
const bassClash = computed(() =>
  detectTransitionBassClash(props.row, props.mix.resolveTrackDurationSeconds)
)
const loopOutActive = computed(
  () => !!findTransitionSideLoop(props.row, 'outgoing', props.sourceDurationOf)
)
const loopInActive = computed(
  () => !!findTransitionSideLoop(props.row, 'incoming', props.sourceDurationOf)
)
const outgoingTail = computed(() =>
  inspectTransitionOutgoingTail(props.row, props.mix.resolveTrackDurationSeconds)
)
const incomingIntro = computed(() =>
  inspectTransitionIncomingIntro(props.row, props.mix.resolveTrackDurationSeconds)
)
const categoryHasEdit = computed<Record<StudioTransitionCategory, boolean>>(() => {
  const items = props.row.items
  const anyEdited = (params: readonly MixtapeEnvelopeParamId[]) =>
    items.some(({ track }) =>
      params.some((p) =>
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[p]]?.some((pt) => Math.abs(pt.gain - 1) > 0.001)
      )
    )
  const hasFx =
    items.length === 2 &&
    !!(
      items[0].track.studioTransitionFx?.[items[1].track.id]?.length ||
      items[0].track.studioKeyChanges?.[items[1].track.id]
    )
  return {
    curves: anyEdited(studioToneParams.map((p) => p.id)),
    stems: anyEdited(studioStemParams),
    effects: hasFx
  }
})
</script>

<template>
  <section class="studio-inspector" :aria-label="t('mixtape.studio.transitions')">
    <header ref="heading" class="studio-inspector-heading">
      <div class="studio-inspector-navigation">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!canPrevious"
          :title="t(canPrevious ? 'mixtape.previousTransition' : 'mixtape.noPreviousTransition')"
          :aria-label="t('mixtape.previousTransition')"
          @click="emit('navigate', -1)"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m8 2-4 4 4 4" /></svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="!canNext"
          :title="t(canNext ? 'mixtape.nextTransition' : 'mixtape.noNextTransition')"
          :aria-label="t('mixtape.nextTransition')"
          @click="emit('navigate', 1)"
        >
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" /></svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          data-transition-zoom
          :disabled="!(row.end > row.start)"
          :title="t('mixtape.studio.zoomToTransitionHint')"
          :aria-label="t('mixtape.studio.zoomToTransitionHint')"
          @click="zoomTransition"
        >
          ⌖
        </BubbleBoxTrigger>
        <template v-if="row.items.length === 2">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-transition-copy
            :disabled="!canCopyCurrent"
            :title="t('mixtape.studio.copyTransitionHint')"
            :aria-label="t('mixtape.studio.copyTransition')"
            @click="handleCopyTransition"
          >
            {{ copiedFeedback ? '✓' : '⧉' }}
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-if="copiedTransitionClipboard"
            tag="button"
            wrapper-tag="span"
            type="button"
            data-transition-paste
            :disabled="!canPasteCurrent"
            :title="
              t('mixtape.studio.pasteTransitionHint', {
                source: copiedTransitionClipboard.label
              })
            "
            :aria-label="t('mixtape.studio.pasteTransition')"
            @click="handlePasteTransition"
          >
            ⎘
          </BubbleBoxTrigger>
        </template>
        <template v-if="row.items.length === 2">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-transition-edit-outgoing
            :title="
              t('mixtape.studio.editOutgoingTrackHint', {
                title: mix.resolveTrackTitle(row.items[0].track)
              })
            "
            @click="emit('editTrack', row.items[0].track.id)"
          >
            A
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            data-transition-edit-incoming
            :title="
              t('mixtape.studio.editIncomingTrackHint', {
                title: mix.resolveTrackTitle(row.items[1].track)
              })
            "
            @click="emit('editTrack', row.items[1].track.id)"
          >
            B
          </BubbleBoxTrigger>
        </template>
      </div>
      <BubbleBoxTrigger
        tag="strong"
        class="studio-inspector-names"
        :title="names"
        only-when-overflow
        >{{ names }}</BubbleBoxTrigger
      >
      <div v-if="row.items.length === 2" class="studio-inspector-meta">
        <BubbleBoxTrigger
          v-if="transitionMeta.overlapText"
          tag="span"
          class="studio-inspector-pill"
          :title="
            t('mixtape.studio.inspectorOverlapHint', { sec: transitionMeta.overlapSec.toFixed(1) })
          "
          >{{ transitionMeta.overlapText }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="transitionMeta.bpmText"
          tag="span"
          class="studio-inspector-pill"
          :class="{ 'is-warn': transitionMeta.bpmWarn }"
          :title="t('mixtape.studio.inspectorBpmHint')"
          >{{ transitionMeta.bpmText }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="transitionMeta.keyText"
          tag="span"
          class="studio-inspector-pill"
          :class="{
            'is-compatible': transitionMeta.compatible === true,
            'is-clash': transitionMeta.compatible === false
          }"
          :title="
            t(
              transitionMeta.compatible === false
                ? 'mixtape.studio.inspectorKeyClashHint'
                : 'mixtape.studio.inspectorKeyCompatibleHint'
            )
          "
          >{{ transitionMeta.keyText }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="transitionMeta.energyText"
          tag="span"
          class="studio-inspector-pill"
          :class="{
            'is-energy-lift': transitionMeta.energyTrend === 'lift',
            'is-energy-cool': transitionMeta.energyTrend === 'cool'
          }"
          data-transition-energy
          :title="t('mixtape.studio.inspectorEnergyHint')"
          >{{ transitionMeta.energyText }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="transitionClash"
          tag="span"
          class="studio-inspector-pill"
          :class="transitionClash.resolved ? 'is-compatible' : 'is-warn'"
          data-transition-clash
          :title="
            transitionClash.resolved
              ? t('mixtape.studio.transitionClashResolvedHint', {
                  method: t(
                    transitionClash.resolvedBy === 'stem'
                      ? 'mixtape.studio.transitionClashMethodStem'
                      : 'mixtape.studio.transitionClashMethodEq'
                  ),
                  out: transitionClash.outgoingLabel,
                  in: transitionClash.incomingLabel
                })
              : t('mixtape.studio.transitionClashHint', {
                  out: transitionClash.outgoingLabel,
                  in: transitionClash.incomingLabel,
                  sec: transitionClash.totalSec.toFixed(1)
                })
          "
          >{{
            transitionClash.resolved
              ? t('mixtape.studio.transitionClashResolved')
              : t('mixtape.studio.transitionClashBadge', {
                  sec: transitionClash.totalSec.toFixed(1)
                })
          }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="transitionClash && !transitionClash.resolved"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="studio-resolve-clash"
          data-resolve-clash
          :disabled="presetBusy || lockBusy || locked"
          :title="
            t(
              transitionClash.hasStems
                ? 'mixtape.studio.transitionClashResolveStemHint'
                : 'mixtape.studio.transitionClashResolveEqHint'
            )
          "
          @click="emit('resolveClash', transitionClash.hasStems ? 'vocalStem' : 'midCarve')"
        >
          {{
            t(
              transitionClash.hasStems
                ? 'mixtape.studio.transitionClashResolveStem'
                : 'mixtape.studio.transitionClashResolveEq'
            )
          }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="bassClash && !bassClash.resolved"
          tag="span"
          class="studio-clash-badge"
          data-bass-clash-badge
          :title="
            t('mixtape.studio.transitionBassClashHint', { sec: bassClash.spanSec.toFixed(1) })
          "
          >{{
            t('mixtape.studio.transitionBassClashBadge', { sec: bassClash.spanSec.toFixed(1) })
          }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="bassClash && !bassClash.resolved"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="studio-resolve-clash"
          data-resolve-bass-clash
          :disabled="presetBusy || lockBusy || locked"
          :title="
            t(
              bassClash.hasStems
                ? 'mixtape.studio.transitionBassClashResolveStemHint'
                : 'mixtape.studio.transitionBassClashResolveEqHint'
            )
          "
          @click="emit('resolveClash', 'bassSwap')"
        >
          {{ t('mixtape.studio.transitionBassClashResolve') }}
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="row.items.length === 2"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="studio-pair-lock"
        :aria-pressed="locked"
        :disabled="lockBusy"
        :title="
          t(locked ? 'mixtape.unlockPair' : 'mixtape.lockPair', {
            first: row.items[0].track.title,
            second: row.items[1].track.title
          })
        "
        @click="emit('toggleLock')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="3" y="7" width="10" height="7" rx="1" />
          <path :d="locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 5.7-1'" />
        </svg>
        {{ t(locked ? 'mixtape.pairLocked' : 'mixtape.lockPairShort') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="stemPreparation"
        wrapper-tag="span"
        tag="button"
        type="button"
        class="studio-prepare-stems"
        :title="t('mixtape.studio.preparePairHint')"
        :disabled="stemPreparation.stage === 'preparing'"
        @click="emit('prepareStems')"
      >
        {{
          t('mixtape.studio.stems.' + stemPreparation.stage, { percent: stemPreparation.percent })
        }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-else-if="category !== 'effects'"
        tag="button"
        wrapper-tag="span"
        type="button"
        :disabled="!canResetCurve"
        :title="t('mixtape.audition.resetFadeHint')"
        @click="emit('resetCurve')"
      >
        {{ t('mixtape.studio.resetCurve') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-else-if="effects?.clearAll"
        tag="button"
        wrapper-tag="span"
        type="button"
        data-clear-transition-fx
        :disabled="!effects.active.length || effects.busy || lockBusy || locked"
        :title="t('mixtape.studio.clearTransitionFxHint')"
        @click="effects.clearAll()"
      >
        {{ t('mixtape.studio.clearTransitionFx') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="
          !stemPreparation &&
          category !== 'effects' &&
          param !== 'loop' &&
          param !== 'sample' &&
          param !== 'position'
        "
        tag="button"
        wrapper-tag="span"
        type="button"
        data-mirror-curve
        :disabled="!canResetCurve || locked"
        :title="t('mixtape.studio.mirrorCurveHint')"
        @click="emit('mirrorCurve', param)"
      >
        {{ t('mixtape.studio.mirrorCurve') }}
      </BubbleBoxTrigger>
      <slot name="tempo-sync" />
      <MixtapeTransitionKey
        v-if="row.items.length === 2 && effects?.keyControl"
        :key="JSON.stringify(row.items.map((i) => i.track.id))"
        :row="row"
        :control="effects.keyControl"
        :source-duration-of="sourceDurationOf"
        :locked="effects.locked"
        :busy="effects.busy || lockBusy"
      />
      <button
        type="button"
        class="studio-audition"
        :aria-pressed="transitionAudition"
        @click="emit('audition')"
      >
        {{ t('mixtape.audition.menu') }}
      </button>
      <div
        v-if="transitionAudition"
        class="studio-compare"
        role="group"
        :aria-label="t('mixtape.audition.compare')"
        @wheel.prevent="wheelCompareVersion"
      >
        <BubbleBoxTrigger
          v-for="(version, index) in versions"
          :key="version"
          tag="button"
          type="button"
          wrapper-tag="span"
          :aria-pressed="!audition.trackSolo.value && audition.version.value === version"
          :disabled="!audition.ready.value || (version === 'current' && audition.busy.value)"
          :title="t('mixtape.audition.' + version + 'Hint')"
          @click="audition.choose(version)"
        >
          {{ index === 0 ? 'A' : 'B' }} · {{ t('mixtape.audition.' + version) }}
        </BubbleBoxTrigger>
      </div>
      <slot v-if="category === 'effects'" name="personal-presets" />
      <button type="button" class="studio-close-transition" @click="emit('close')">
        {{ t('common.close') }}
      </button>
    </header>
    <MixtapeOverlapControls
      v-if="row.items.length === 2 && category !== 'effects'"
      :key="JSON.stringify(row.items.map((i) => i.track.id))"
      :row="row"
      :source-duration-of="sourceDurationOf"
      :preview="previewOverlap"
      :volume-swap="volumeSwap"
      :busy="lockBusy"
      :locked="locked"
      :loop-out-active="loopOutActive"
      :loop-in-active="loopInActive"
      :outgoing-tail="outgoingTail"
      :incoming-intro="incomingIntro"
      :can-apply-all="canPrevious || canNext"
      @apply="(bars, fade) => emit('applyOverlap', bars, fade)"
      @apply-all="(bars, fade) => emit('applyOverlapAll', bars, fade)"
      @toggle-loop="emit('toggleLoop', $event)"
      @toggle-mute-tail="emit('toggleMuteTail', $event)"
      @toggle-mute-intro="emit('toggleMuteIntro', $event)"
      ><slot name="handoff-options"
    /></MixtapeOverlapControls>
    <MixtapeStudioFxEditor
      v-if="category === 'effects' && effects"
      :fx="effects"
      :transport="mix"
      :row="row"
      :source-duration-of="sourceDurationOf"
      :audition="audition"
    />
    <div v-else class="studio-inspector-body">
      <div
        class="studio-inspector-list studio-inspector-presets"
        role="group"
        :aria-label="t('mixtape.audition.presets')"
      >
        <div class="studio-presets-heading" @wheel.prevent="wheelPreset">
          <span>{{ t('mixtape.audition.presets') }}</span>
          <div class="studio-presets-actions">
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="studio-undo-preset"
              data-preset-prev
              :disabled="presetBusy || locked || (category === 'stems' && !!stemPreparation)"
              :title="t('mixtape.studio.previousPresetHint')"
              :aria-label="t('mixtape.studio.previousPresetHint')"
              @click="stepPreset(-1)"
            >
              ‹
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="studio-undo-preset"
              data-preset-next
              :disabled="presetBusy || locked || (category === 'stems' && !!stemPreparation)"
              :title="t('mixtape.studio.nextPresetHint')"
              :aria-label="t('mixtape.studio.nextPresetHint')"
              @click="stepPreset(1)"
            >
              ›
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              v-if="lastAppliedPreset && (canPrevious || canNext)"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="studio-undo-preset"
              data-apply-preset-all
              :disabled="presetBusy || (isStemMixPreset(lastAppliedPreset) && !!stemPreparation)"
              :title="
                t('mixtape.studio.applyPresetToAllHint', {
                  preset: t('mixtape.audition.' + lastAppliedPreset)
                })
              "
              @click="emit('applyPresetToAll', lastAppliedPreset)"
            >
              {{ t('mixtape.studio.applyPresetToAll') }}
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              class="studio-undo-preset"
              :disabled="!canUndoPreset"
              :title="
                t(
                  canUndoPreset ? 'mixtape.studio.undoPresetHint' : 'mixtape.studio.undoPresetEmpty'
                )
              "
              @click="emit('undoPreset')"
            >
              {{ t('mixtape.studio.undoPreset') }}
            </BubbleBoxTrigger>
          </div>
        </div>
        <button
          v-for="preset in category === 'stems' ? stemPresets : tonePresets"
          :key="preset"
          :data-preset="preset"
          type="button"
          :aria-pressed="lastAppliedPreset === preset"
          :disabled="presetBusy || (isStemMixPreset(preset) && !!stemPreparation)"
          @click="choosePreset(preset)"
        >
          <span>{{ t('mixtape.audition.' + preset) }}</span>
          <em v-if="hasFxPreset(preset)" class="preset-fx-tag">FX</em>
        </button>
        <BubbleBoxTrigger
          v-if="category === 'curves' && effects?.echoScratch"
          wrapper-tag="span"
          tag="button"
          type="button"
          data-preset="echoScratch"
          :title="t('mixtape.studio.echoScratchHint')"
          :disabled="presetBusy || effects.busy"
          @click="echoScratch"
          >{{ t('mixtape.studio.echoScratch') }}</BubbleBoxTrigger
        >
        <slot name="personal-presets" />
        <button
          v-if="category === 'stems'"
          type="button"
          data-preset="stemCrossfade"
          :disabled="presetBusy || !!stemPreparation"
          @click="emit('stemFade')"
        >
          {{ t('mixtape.audition.stemCrossfade', { stem: t('mixtape.laneNames.' + param) }) }}
        </button>
      </div>
      <div
        class="studio-inspector-list"
        role="group"
        :aria-label="t('mixtape.audition.curves')"
        @wheel.prevent="wheelCategory"
      >
        <span>{{ t('mixtape.audition.curves') }}</span>
        <button
          v-for="item in categories"
          :key="item.id"
          type="button"
          :class="{ 'has-edit': categoryHasEdit[item.id] }"
          :aria-pressed="category === item.id"
          @click="emit('category', item.id)"
        >
          {{ t(item.label) }}
        </button>
      </div>
      <div v-if="category === 'effects'" class="studio-inspector-options">
        <div
          v-for="effect in studioTransitionEffects"
          :key="effect"
          class="effect-strip"
          :data-studio-effect="effect"
        >
          <button
            type="button"
            :aria-pressed="effects?.active.includes(effect) ?? false"
            :disabled="!effects || effects.busy"
            @click="effects?.toggle(effect)"
          >
            {{ t(`mixtape.studio.transitionEffects.${effect}`) }}
          </button>
          <MixtapeFxSolo
            :name="t('mixtape.studio.transitionEffects.' + effect)"
            :active="audition.soloEffect.value === effect"
            :disabled="!effects?.active.includes(effect)"
            @hold="audition.holdSolo(row, effect)"
            @release="audition.releaseSolo()"
          />
        </div>
      </div>
      <div v-else class="band-options">
        <div class="studio-inspector-options">
          <div
            v-for="option in curveOptions"
            :key="option.id"
            class="curve-choice"
            :data-lane="option.id"
            :class="{ 'is-solo': isolateCurve && option.id === param }"
          >
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              wrapper-class="curve-pick-anchor"
              type="button"
              :class="{ 'has-edit': option.hasEdit }"
              :data-param="option.id"
              :aria-pressed="param === option.id"
              :aria-label="t(option.label)"
              :title="t('mixtape.studio.curveFocusHint')"
              :disabled="curveBusy"
              @click="emit('select', option.id)"
            >
              <svg
                class="studio-curve-thumbnail"
                viewBox="-2 -4 104 108"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <path class="curve-midline" d="M0 50h100" />
                <polyline
                  v-for="line in option.lines"
                  :key="line.key"
                  :points="line.path"
                  :class="{ 'deck-b': line.laneIndex === 1 }"
                />
              </svg>
              <span>{{ t(option.label) }}</span>
              <kbd v-if="curveKeys.includes(option.id)">{{ curveKeys.indexOf(option.id) + 1 }}</kbd>
            </BubbleBoxTrigger>
            <template v-if="category === 'stems' && row.items.length === 2">
              <BubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                wrapper-class="curve-solo-anchor"
                type="button"
                class="stem-side-mute"
                :data-stem-mute-out="option.id"
                :aria-pressed="option.mutedOut"
                :title="
                  t(
                    option.mutedOut ? 'mixtape.studio.stemUnmuteOut' : 'mixtape.studio.stemMuteOut',
                    {
                      stem: t(option.label)
                    }
                  )
                "
                :aria-label="
                  t(
                    option.mutedOut ? 'mixtape.studio.stemUnmuteOut' : 'mixtape.studio.stemMuteOut',
                    {
                      stem: t(option.label)
                    }
                  )
                "
                :disabled="presetBusy || locked || !!stemPreparation"
                @click="
                  emit(
                    'stemMute',
                    option.id as 'drums' | 'bass' | 'inst' | 'vocal',
                    'outgoing',
                    !option.mutedOut
                  )
                "
                >A</BubbleBoxTrigger
              >
              <BubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                wrapper-class="curve-solo-anchor"
                type="button"
                class="stem-side-mute is-in"
                :data-stem-mute-in="option.id"
                :aria-pressed="option.mutedIn"
                :title="
                  t(option.mutedIn ? 'mixtape.studio.stemUnmuteIn' : 'mixtape.studio.stemMuteIn', {
                    stem: t(option.label)
                  })
                "
                :aria-label="
                  t(option.mutedIn ? 'mixtape.studio.stemUnmuteIn' : 'mixtape.studio.stemMuteIn', {
                    stem: t(option.label)
                  })
                "
                :disabled="presetBusy || locked || !!stemPreparation"
                @click="
                  emit(
                    'stemMute',
                    option.id as 'drums' | 'bass' | 'inst' | 'vocal',
                    'incoming',
                    !option.mutedIn
                  )
                "
                >B</BubbleBoxTrigger
              >
            </template>
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              wrapper-class="curve-solo-anchor"
              type="button"
              :data-solo-curve="option.id"
              :aria-pressed="isolateCurve && param === option.id"
              :aria-label="t('mixtape.studio.soloCurve', { lane: t(option.label) })"
              :title="
                isolateCurve && param === option.id
                  ? t('mixtape.studio.restoreLanes')
                  : t('mixtape.studio.soloLaneHint', { lane: t(option.label) })
              "
              :shortcut="String(curveKeys.indexOf(option.id) + 1)"
              :disabled="curveBusy || !!stemPreparation"
              @click="emit('solo', option.id)"
              >S</BubbleBoxTrigger
            >
          </div>
        </div>
        <slot v-if="category === 'curves'" name="band-fades" />
      </div>
      <div v-if="!stemPreparation" class="studio-inspector-tools">
        <slot />
      </div>
    </div>
  </section>
</template>

<style scoped src="./MixtapeStudioInspector.css"></style>
