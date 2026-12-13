<script setup lang="ts">
import MixtapeTransitionKey from './MixtapeTransitionKey.vue'
import MixtapeStudioFxEditor from './MixtapeStudioFxEditor.vue'
import MixtapeFxSolo from './MixtapeFxSolo.vue'
import MixtapeOverlapControls from './MixtapeOverlapControls.vue'
import type { OverlapFade, OverlapPreview } from '../../composables/mixtape/transitionLengthFade'
import { formatTransitionTime } from '@shared/playerTime'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import type { StudioStemPreparation } from '../../composables/mixtape/mixtapeStudioStem'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import {
  isStemMixPreset,
  type StudioTransitionPreset
} from '../../composables/mixtape/clubCraftTransitionPresets'
import { studioTransitionEffects } from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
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
  undoPreset: []
  stemFade: []
  stemMute: [
    stem: 'drums' | 'bass' | 'inst' | 'vocal',
    side: 'outgoing' | 'incoming',
    mute: boolean
  ]
  resetCurve: []
  navigate: [direction: -1 | 1]
  audition: []
  toggleLock: []
  close: []
  applyOverlap: [bars: number | null, fade: OverlapFade]
  prepareStems: []
}>()
const { t } = useI18n()
const heading = ref<HTMLElement>()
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
const tonePresets = ['crossfade', 'low', 'mid', 'high', 'bassSwap'] as const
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
  return {
    overlapSec,
    overlapText: overlapSec > 0 ? formatTransitionTime(overlapSec) : '',
    bpmText,
    bpmWarn,
    keyText,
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
  return options.map((option) => ({
    ...option,
    lines: lines(option.id),
    mutedOut: props.category === 'stems' && sides.length === 2 ? sideMuted(option.id, 0) : false,
    mutedIn: props.category === 'stems' && sides.length === 2 ? sideMuted(option.id, 1) : false
  }))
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
      @apply="(bars, fade) => emit('applyOverlap', bars, fade)"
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
        <div class="studio-presets-heading">
          <span>{{ t('mixtape.audition.presets') }}</span>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="studio-undo-preset"
            :disabled="!canUndoPreset"
            :title="
              t(canUndoPreset ? 'mixtape.studio.undoPresetHint' : 'mixtape.studio.undoPresetEmpty')
            "
            @click="emit('undoPreset')"
          >
            {{ t('mixtape.studio.undoPreset') }}
          </BubbleBoxTrigger>
        </div>
        <button
          v-for="preset in category === 'stems' ? stemPresets : tonePresets"
          :key="preset"
          :data-preset="preset"
          type="button"
          :disabled="presetBusy || (isStemMixPreset(preset) && !!stemPreparation)"
          @click="emit('preset', preset)"
        >
          {{ t('mixtape.audition.' + preset) }}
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
      <div class="studio-inspector-list" role="group" :aria-label="t('mixtape.audition.curves')">
        <span>{{ t('mixtape.audition.curves') }}</span>
        <button
          v-for="item in categories"
          :key="item.id"
          type="button"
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

<style scoped>
.studio-inspector {
  display: grid;
  gap: 5px;
  box-sizing: border-box;
  min-height: 100%;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  padding: 5px 10px 8px;
  background: var(--bg);
  color: var(--text);
}
.studio-inspector:has(.overlap-controls) {
  grid-template-rows: auto auto 1fr;
}
.studio-inspector-heading,
.studio-inspector-navigation {
  display: flex;
  align-items: center;
  gap: 4px;
}
.studio-inspector-heading {
  flex-wrap: wrap;
  padding-bottom: 5px;
  border-bottom: 1px solid var(--border);
}
.studio-inspector-names {
  flex: 0 1 auto;
  min-width: 0;
  padding: 0 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.studio-inspector-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.studio-inspector-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-weak);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.studio-inspector-pill.is-compatible {
  color: var(--studio-transition);
  border-color: color-mix(in srgb, var(--studio-transition) 45%, var(--border));
  background: color-mix(in srgb, var(--studio-transition) 10%, var(--bg-elev));
}
.studio-inspector-pill.is-warn,
.studio-inspector-pill.is-clash {
  color: var(--studio-amber);
  border-color: color-mix(in srgb, var(--studio-amber) 48%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 12%, var(--bg-elev));
}
.studio-inspector-heading .studio-prepare-stems {
  color: var(--studio-amber);
  border-color: currentColor;
}
.studio-inspector-heading :deep(.tempo-sync-wrap),
.studio-inspector-heading:not(:has(.tempo-sync-wrap)) .studio-audition {
  margin-inline-start: auto;
}
.studio-inspector-heading :deep(.tempo-sync) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.studio-inspector-heading :deep(.tempo-sync[aria-pressed='false']) {
  color: var(--danger-text);
  border-color: currentColor;
}
.studio-inspector-heading :deep(.tempo-sync[aria-pressed='true']) {
  color: var(--studio-transition);
  border-color: currentColor;
}
.studio-compare,
.studio-pair-lock {
  display: inline-flex;
  gap: 3px;
  align-items: center;
}
.studio-pair-lock svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
.studio-pair-lock[aria-pressed='true'] {
  color: var(--studio-sample);
}
.studio-inspector-navigation button:disabled {
  pointer-events: none;
}
.studio-inspector-navigation svg {
  display: block;
  width: 10px;
  height: 10px;
  stroke: currentColor;
  stroke-width: 1.3;
  fill: none;
}
.studio-inspector-body {
  display: grid;
  grid-template-columns: minmax(128px, 11%) minmax(104px, 10%) minmax(0, 1fr);
  grid-template-rows: minmax(44px, 1fr) auto;
  gap: 4px;
}
.studio-inspector-list {
  grid-row: span 2;
  display: grid;
  align-content: start;
  gap: 2px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
}
.studio-inspector-list > span,
.studio-presets-heading > span:first-child {
  padding-left: 4px;
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 12px;
}
.band-options {
  display: grid;
  grid-template-rows: minmax(40px, 1fr) auto;
  gap: 4px;
}
.studio-inspector-options {
  min-width: 0;
  display: flex;
  gap: 4px;
}
.studio-inspector-options > button,
.curve-choice {
  flex: 0 1 144px;
  min-width: 0;
  white-space: normal;
}
.curve-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 21px;
  border-top: 2px solid var(--studio-option-color);
  border-radius: 3px;
}
.curve-choice .curve-pick-anchor button,
.curve-choice .curve-solo-anchor button {
  min-width: 0;
  width: 100%;
  padding: 0 3px;
  border-top: none;
  border-radius: 0 0 0 3px;
}
.curve-choice .curve-solo-anchor button {
  border-radius: 0 0 3px 0;
  color: var(--text-secondary);
  font: 600 11px var(--font-mono, monospace);
}
.curve-choice.is-solo .curve-solo-anchor button {
  color: var(--text);
  background: color-mix(in srgb, var(--studio-option-color) 46%, var(--bg));
  border-color: var(--studio-option-color);
}
.curve-choice button:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: -3px;
}
.studio-inspector-options kbd {
  margin-inline-start: 5px;
  font: 10px var(--font-mono, monospace);
  color: var(--text-secondary);
}
.studio-curve-thumbnail {
  display: block;
  width: 100%;
  height: clamp(22px, 4vh, 40px);
}
.studio-curve-thumbnail polyline,
.curve-midline {
  fill: none;
  vector-effect: non-scaling-stroke;
}
.curve-midline {
  stroke: var(--border);
  stroke-dasharray: 2 3;
}
.studio-curve-thumbnail polyline {
  stroke: var(--studio-deck-a);
  stroke-width: 1.6px;
}
.studio-curve-thumbnail polyline.deck-b {
  stroke: var(--studio-deck-b);
  stroke-dasharray: 4 2;
}
.effect-strip {
  display: flex;
  align-items: center;
  gap: 2px;
}
.effect-strip > button {
  flex: 1;
}
.studio-inspector-tools {
  min-height: 28px;
  min-width: 0;
  display: flex;
  align-items: center;
  overflow-x: auto;
  overflow-y: hidden;
}
.curve-choice[data-lane='drums'],
.curve-choice[data-lane='volume'] {
  --studio-option-color: var(--studio-amber);
}
.curve-choice[data-lane='bass'],
.curve-choice[data-lane='low'] {
  --studio-option-color: var(--studio-deck-b);
}
.curve-choice[data-lane='inst'],
.curve-choice[data-lane='mid'] {
  --studio-option-color: var(--studio-deck-a);
}
.curve-choice[data-lane='vocal'],
.curve-choice[data-lane='high'] {
  --studio-option-color: var(--studio-sample);
}
.studio-inspector :deep(button:where(:not(.fx-editor *))) {
  min-height: 23px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.studio-inspector .studio-inspector-list button {
  min-height: 16px;
  padding: 0 4px;
  text-align: start;
  background: transparent;
  border-color: transparent;
}
.studio-inspector-presets {
  gap: 0;
  overflow-y: auto;
}
.studio-inspector .studio-inspector-presets button {
  min-height: 15px;
}
[data-preset='echoScratch'] {
  width: 100%;
}
.studio-presets-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  line-height: 12px;
  white-space: nowrap;
}
.studio-inspector .studio-inspector-presets .studio-undo-preset {
  min-height: 13px;
  border-color: var(--border);
  background: var(--bg-elev);
  font-size: 10px;
  line-height: 11px;
}
.studio-inspector .studio-inspector-presets .studio-undo-preset:hover:enabled {
  background: var(--hover);
}
.studio-inspector button:hover:enabled {
  background: var(--hover);
}
.studio-inspector button[aria-pressed='true'] {
  border-color: var(--studio-option-color, var(--studio-amber));
  background: color-mix(
    in srgb,
    var(--studio-option-color, var(--studio-amber)) 22%,
    var(--bg-elev)
  );
}
.studio-inspector .studio-inspector-options > button {
  border-top: 2px solid var(--studio-option-color, var(--border));
}
.studio-inspector .stem-side-mute {
  min-width: 20px;
  padding: 0 4px;
  font: 10px var(--font-mono, monospace);
  font-weight: 600;
}
.studio-inspector .stem-side-mute[aria-pressed='true'] {
  border-color: var(--studio-amber);
  color: var(--text);
  background: color-mix(in srgb, var(--studio-amber) 28%, var(--bg-elev));
}
.studio-inspector button:disabled:not([aria-pressed='true']) {
  cursor: default;
  opacity: 0.48;
}
@media (max-width: 820px) {
  .studio-inspector {
    padding-inline: 6px;
  }
  .studio-inspector-names {
    flex: 1 1 14ch;
  }
  .studio-inspector-body {
    grid-template-columns: minmax(108px, 18%) minmax(0, 1fr);
    grid-template-rows: auto auto auto;
  }
  .studio-inspector-presets {
    grid-column: 1;
    grid-row: 1 / 4;
  }
  .studio-inspector-list:not(.studio-inspector-presets) {
    grid-column: 2;
    grid-row: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
  }
  .studio-inspector-body > .studio-inspector-options,
  .band-options,
  .studio-inspector-tools {
    grid-column: 2;
  }
  .studio-inspector-options {
    flex-wrap: wrap;
  }
  .studio-inspector-options > button,
  .curve-choice {
    flex: 1 1 94px;
  }
  .studio-inspector-tools {
    flex-wrap: wrap;
  }
}
@container fx (max-height: 186px) {
  .studio-inspector-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto auto auto auto;
  }
  .studio-inspector-body > .studio-inspector-list,
  .studio-inspector-body > .studio-inspector-options,
  .studio-inspector-body > .band-options,
  .studio-inspector-body > .studio-inspector-tools {
    grid-column: 1;
    grid-row: auto;
  }
  .studio-inspector-body > .studio-inspector-list {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    padding: 2px;
    gap: 2px;
  }
  .studio-inspector-body .studio-presets-heading {
    gap: 5px;
    margin-right: 4px;
  }
  .studio-inspector .studio-inspector-list button {
    min-height: 18px;
  }
}
@container fx (max-height: 165px) {
  .studio-inspector {
    padding-block: 2px;
    gap: 3px;
  }
  .studio-inspector-heading {
    padding-bottom: 2px;
  }
  .studio-inspector-names {
    max-width: 22vw;
  }
}
</style>
