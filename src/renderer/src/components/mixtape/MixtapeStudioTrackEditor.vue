<script setup lang="ts">
import { pitchMode } from '@shared/mixtapeTrackPitch'
import { readStudioSourceGrid, studioSourceGridRevision } from '@shared/mixtapeStudioSourceGrid'
import { setStudioGridFixedBpm } from '@shared/studioInlineBeatGridEdit'
import type { useStudioPhraseEditing } from '../../composables/mixtape/useStudioPhraseEditing'
import type { useStudioSourceGrids } from '../../composables/mixtape/useStudioSourceGrids'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from '../../composables/mixtape/gainEnvelope'
import type { useMixtape } from '../../composables/useMixtape'
import type { MixtapeEnvelopeParamId } from '../../composables/mixtape/types'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import { studioCurveKeys } from '../../composables/mixtape/studioTransitionControls'
import { buildMixtapeTrackCueMarkers } from '../../composables/mixtape/mixtapeTrackCueMarkers'
import { formatPlayerTime } from '@shared/playerTime'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import { studioTrackPhrases } from '../../composables/mixtape/studioTrackPhrases'
import MixtapeStudioPhraseRail from './MixtapeStudioPhraseRail.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { hasStudioStemAssets } from '../../composables/mixtape/mixtapeStudioStem'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import {
  detectTrackStemIsolateMode,
  type TrackStemIsolateMode
} from '../../composables/mixtape/studioTrackStemIsolate'
import {
  detectTransitionBassClash,
  detectTransitionClash
} from '../../composables/mixtape/studioTransitionClash'

const { mix, id, param, phraseEdit, sourceGrids, gridBusy, transitionRows } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  id: string
  phraseEdit: ReturnType<typeof useStudioPhraseEditing>
  param: MixParamId
  sourceGrids?: ReturnType<typeof useStudioSourceGrids>
  gridBusy?: boolean
  transitionRows?: TransitionDirectoryRow[]
}>()
const emit = defineEmits<{
  effects: [id: string]
  locate: [id: string]
  transition: [row: TransitionDirectoryRow]
  select: [param: MixParamId]
  pitch: [id: string, event: MouseEvent]
  isolateStem: [id: string, mode: TrackStemIsolateMode]
  isolatePhraseStem: [id: string, mode: TrackStemIsolateMode, startSec: number, endSec: number]
  toggleMasterTempo: [id: string]
  addQuickLoop: [id: string, bars: number]
  clearLoops: [id: string]
  clearMutes: [id: string]
}>()
const { t } = useI18n()
const layout = computed(() =>
  mix.laneTracks.value
    .flat()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
)
const current = computed(() => layout.value.find((i) => i.track.id === id) ?? layout.value[0])
const currentIndex = computed(() =>
  current.value ? layout.value.findIndex((i) => i.track.id === current.value!.track.id) : -1
)
function stepTrack(delta: -1 | 1) {
  const next = layout.value[currentIndex.value + delta]
  if (next) emit('locate', next.track.id)
}
function playCurrentTrack() {
  const row = current.value
  if (!row) return
  mix.transitionAudio.seek(row.startSec)
  if (!mix.transportPlaying.value) void mix.handleTransportToggle()
}
function playFromCue(sec: number) {
  mix.transitionAudio.seek(sec)
  if (!mix.transportPlaying.value) void mix.handleTransportToggle()
}
function zoomCurrentTrack() {
  const row = current.value
  if (!row) return
  const endSec = row.startSec + mix.resolveTrackDurationSeconds(row.track)
  if (!(endSec > row.startSec)) return
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, row.startSec, endSec, 0.9)
}
const currentMuted = computed(() =>
  current.value ? mix.laneMonitor.mutedTracks.value.has(current.value.track.id) : false
)
const currentSoloed = computed(() =>
  current.value ? mix.laneMonitor.trackSolo.value?.id === current.value.track.id : false
)
const activeTrackFxCount = computed(() => {
  const track = current.value?.track
  if (!track) return 0
  return (
    (track.studioTrackBlocks?.length ?? 0) +
    (track.studioVst?.filter((slot) => !slot.bypass).length ?? 0)
  )
})
function toggleCurrentMute() {
  if (!current.value) return
  mix.laneMonitor.toggleTrackMute(current.value.track.id)
}
function toggleCurrentSolo() {
  if (!current.value) return
  const targetId = current.value.track.id
  mix.laneMonitor.selectTrack(currentSoloed.value ? null : targetId)
}
const incomingTransition = computed(() => {
  const trackId = current.value?.track.id
  if (!trackId || !transitionRows?.length) return undefined
  return transitionRows.find((row) => row.items.length === 2 && row.items[1].track.id === trackId)
})
const outgoingTransition = computed(() => {
  const trackId = current.value?.track.id
  if (!trackId || !transitionRows?.length) return undefined
  return transitionRows.find((row) => row.items.length === 2 && row.items[0].track.id === trackId)
})
function hasUnresolvedTransitionClash(row?: TransitionDirectoryRow) {
  if (!row || row.items.length !== 2) return false
  const vocal = detectTransitionClash(
    row,
    mix.resolveTrackSourceDurationSeconds,
    mix.resolveTrackDurationSeconds
  )
  const bass = detectTransitionBassClash(row, mix.resolveTrackDurationSeconds)
  return Boolean((vocal && !vocal.resolved) || (bass && !bass.resolved))
}
const incomingHasClash = computed(() => hasUnresolvedTransitionClash(incomingTransition.value))
const outgoingHasClash = computed(() => hasUnresolvedTransitionClash(outgoingTransition.value))
function zoomSelectedPhrase() {
  const row = current.value
  const phrase = phraseEdit.selected.value
  if (!row || !phrase) return
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, row.startSec + phrase.start, row.startSec + phrase.end, 0.78)
}
const currentPhrases = computed(() => {
  const row = current.value
  if (!row) return []
  return studioTrackPhrases(row.track, mix.resolveTrackSourceDurationSeconds(row.track))
})
const selectedPhraseIndex = computed(() => {
  const selected = phraseEdit.selected.value
  if (!selected) return -1
  return currentPhrases.value.findIndex((p) => Math.abs(p.start - selected.start) < 0.01)
})
const selectedPhraseBars = computed(() => {
  const row = current.value
  const phrase = phraseEdit.selected.value
  if (!row || !phrase) return 0
  const bpm = Number(row.track.originalBpm ?? row.track.bpm)
  if (!Number.isFinite(bpm) || bpm <= 0) return 0
  return Math.max(1, Math.round(((phrase.end - phrase.start) * bpm) / 240))
})
function stepPhrase(delta: -1 | 1) {
  const row = current.value
  const target = currentPhrases.value[selectedPhraseIndex.value + delta]
  if (row && target) phraseEdit.select(row.track.id, target)
}
const gridStatus = computed(() => {
  const track = current.value?.track
  if (!track) return null
  const raw = mix.mixtapeRawItems.value.find((r) => r.id === track.id)
  const currentGrid = readStudioSourceGrid(track)
  const originalGrid =
    raw?.originalSourceGrid &&
    currentGrid &&
    studioSourceGridRevision(raw.originalSourceGrid) !== studioSourceGridRevision(currentGrid)
      ? raw.originalSourceGrid
      : undefined
  return {
    pinned: !!raw?.studioGridPinned,
    currentGrid,
    originalGrid,
    edited: !!originalGrid,
    dynamic: (currentGrid?.beatGridMap.clips.length ?? 0) > 1
  }
})
const currentTrackBpm = computed(() => {
  const track = current.value?.track
  const bpm = Number(track?.originalBpm ?? track?.bpm)
  return Number.isFinite(bpm) && bpm > 0 ? bpm : 0
})
function scaleProjectGridBpm(factor: 0.5 | 2) {
  const track = current.value?.track
  const status = gridStatus.value
  const baseBpm = currentTrackBpm.value
  if (!track || !status?.pinned || !status.currentGrid || !sourceGrids || !baseBpm) return
  const nextBpm = Number((baseBpm * factor).toFixed(2))
  if (nextBpm < 20 || nextBpm > 300) return
  const durationSec = mix.resolveTrackSourceDurationSeconds(track)
  const next = setStudioGridFixedBpm(
    status.currentGrid,
    nextBpm,
    status.currentGrid.beatGridMap.clips[0]?.anchorSec ?? 0,
    durationSec
  )
  if (next) void sourceGrids.change(track, next, 'edit')
}
function lockFixedBpm() {
  const track = current.value?.track
  const status = gridStatus.value
  if (!track || !status?.pinned || !status.currentGrid || !sourceGrids) return
  const baseBpm = Number(track.originalBpm ?? track.bpm)
  const durationSec = mix.resolveTrackSourceDurationSeconds(track)
  const next = setStudioGridFixedBpm(
    status.currentGrid,
    baseBpm,
    status.currentGrid.beatGridMap.clips[0]?.anchorSec ?? 0,
    durationSec
  )
  if (next) void sourceGrids.change(track, next, 'edit')
}
function resetProjectGrid() {
  const track = current.value?.track
  const original = gridStatus.value?.originalGrid
  if (!track || !original || !sourceGrids) return
  void sourceGrids.change(track, original, 'reset')
}
const cues = computed(() => {
  const track = current.value?.track
  return track
    ? buildMixtapeTrackCueMarkers({
        track,
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track),
        pxPerSec: 1
      }).filter((m) => m.localSec < mix.resolveTrackDurationSeconds(track))
    : []
})
const activeCueKey = computed(() => {
  const row = current.value
  if (!row || !cues.value.length) return ''
  const at = mix.playheadSec.value
  const end = row.startSec + mix.resolveTrackDurationSeconds(row.track)
  if (at < row.startSec - 0.15 || at > end) return ''
  let active = ''
  for (const cue of cues.value) {
    if (row.startSec + cue.localSec <= at + 0.15) active = cue.key
    else break
  }
  return active
})
const curveKeys = computed<MixParamId[]>(() =>
  studioCurveKeys(false, mix.mixtapeMixMode.value === 'stem')
)
const tools = [
  { id: 'position', label: 'mixtape.mixParamPosition' },
  { id: 'sample', label: 'mixtape.studio.rangeEdit' },
  { id: 'loop', label: 'mixtape.mixParamLoop' },
  { id: 'gain', label: 'mixtape.mixParamGain' },
  { id: 'volume', label: 'mixtape.mixParamVolume' },
  { id: 'low', label: 'mixtape.mixParamLow' },
  { id: 'mid', label: 'mixtape.mixParamMid' },
  { id: 'high', label: 'mixtape.mixParamHigh' }
] as const
function hasToolEdit(toolId: (typeof tools)[number]['id']) {
  const track = current.value?.track
  if (!track) return false
  if (toolId === 'loop') return !!track.loopSegments?.length
  if (
    toolId === 'gain' ||
    toolId === 'volume' ||
    toolId === 'low' ||
    toolId === 'mid' ||
    toolId === 'high'
  ) {
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[toolId as MixtapeEnvelopeParamId]
    return !!track[field]?.some((point) => Math.abs(point.gain - 1) > 0.001)
  }
  return false
}
const stemIsolateModes = [
  { id: 'full', label: 'mixtape.studio.stemIsolateFull' },
  { id: 'instrumental', label: 'mixtape.studio.stemIsolateInstrumental' },
  { id: 'acapella', label: 'mixtape.studio.stemIsolateAcapella' },
  { id: 'noDrums', label: 'mixtape.studio.stemIsolateNoDrums' }
] as const
const currentHasStems = computed(() =>
  current.value ? hasStudioStemAssets(current.value.track) : false
)
const currentStemIsolateMode = computed(() =>
  current.value && currentHasStems.value
    ? detectTrackStemIsolateMode(
        current.value.track,
        mix.resolveTrackDurationSeconds(current.value.track)
      )
    : 'full'
)
function wheelTrackTool(event: WheelEvent) {
  if (!event.deltaY) return
  const idx = tools.findIndex((tool) => tool.id === param)
  if (idx < 0) return
  const next = tools[idx + (event.deltaY > 0 ? 1 : -1)]
  if (next) emit('select', next.id)
}
function wheelStemIsolate(event: WheelEvent) {
  const row = current.value
  if (
    !row ||
    !event.deltaY ||
    row.track.fileMissing ||
    mix.outputRunning.value ||
    gridBusy ||
    !currentHasStems.value
  )
    return
  const idx = stemIsolateModes.findIndex((mode) => mode.id === currentStemIsolateMode.value)
  if (idx < 0) return
  const next = stemIsolateModes[idx + (event.deltaY > 0 ? 1 : -1)]
  if (next) emit('isolateStem', row.track.id, next.id)
}
function handleCueKeydown(event: KeyboardEvent, index: number) {
  const row = current.value
  if (!row || event.ctrlKey || event.metaKey || event.altKey) return
  if (!event.shiftKey && event.key === ' ') {
    const cue = cues.value[index]
    if (!cue) return
    event.preventDefault()
    event.stopPropagation()
    playFromCue(row.startSec + cue.localSec)
    return
  }
  if (event.shiftKey) return
  let targetIdx = -1
  if (event.key === 'ArrowLeft' || event.key === '[') targetIdx = Math.max(0, index - 1)
  else if (event.key === 'ArrowRight' || event.key === ']')
    targetIdx = Math.min(cues.value.length - 1, index + 1)
  else if (event.key === 'Home') targetIdx = 0
  else if (event.key === 'End') targetIdx = cues.value.length - 1
  else {
    const digit = Number.parseInt(event.key, 10)
    if (digit >= 1 && digit <= 9 && digit <= cues.value.length) targetIdx = digit - 1
  }
  if (targetIdx < 0 || targetIdx >= cues.value.length) return
  event.preventDefault()
  event.stopPropagation()
  const targetCue = cues.value[targetIdx]
  mix.transitionAudio.seek(row.startSec + targetCue.localSec)
  const listEl = (event.currentTarget as HTMLElement | null)?.closest('.cue-list')
  listEl?.querySelectorAll<HTMLButtonElement>('button')[targetIdx]?.focus({ preventScroll: true })
}
function onTrackEditorKeydown(event: KeyboardEvent) {
  const row = current.value
  if (!row || event.defaultPrevented || event.isComposing || event.repeat) return
  const target = event.target as HTMLElement | null
  if (
    target?.closest(
      'input, textarea, select, [contenteditable="true"], .cue-list, .envelope-toolbar'
    )
  )
    return
  if (event.ctrlKey || event.metaKey) return
  if (event.altKey && !event.shiftKey) {
    if (event.code === 'BracketLeft' || event.key === '[') {
      event.preventDefault()
      event.stopPropagation()
      stepPhrase(-1)
    } else if (event.code === 'BracketRight' || event.key === ']') {
      event.preventDefault()
      event.stopPropagation()
      stepPhrase(1)
    }
    return
  }
  if (event.altKey) return
  if (event.shiftKey) {
    if (event.code === 'KeyZ' && phraseEdit.selected.value) {
      event.preventDefault()
      event.stopPropagation()
      zoomSelectedPhrase()
    }
    return
  }
  if (event.code === 'BracketLeft' || event.key === '[') {
    event.preventDefault()
    event.stopPropagation()
    stepTrack(-1)
  } else if (event.code === 'BracketRight' || event.key === ']') {
    event.preventDefault()
    event.stopPropagation()
    stepTrack(1)
  } else if (event.code === 'KeyZ') {
    event.preventDefault()
    event.stopPropagation()
    zoomCurrentTrack()
  } else if (event.code === 'KeyG' && !row.track.fileMissing && !mix.outputRunning.value) {
    event.preventDefault()
    event.stopPropagation()
    mix.openBeatAlignDialog(row.track.id)
  } else if (event.code === 'KeyE') {
    event.preventDefault()
    event.stopPropagation()
    emit('effects', row.track.id)
  } else if (event.code === 'KeyI' && incomingTransition.value) {
    event.preventDefault()
    event.stopPropagation()
    emit('transition', incomingTransition.value)
  } else if (event.code === 'KeyO' && outgoingTransition.value) {
    event.preventDefault()
    event.stopPropagation()
    emit('transition', outgoingTransition.value)
  }
}
</script>
<template>
  <div v-if="current" class="track-inspector" tabindex="-1" @keydown="onTrackEditorKeydown">
    <header>
      <div class="track-step-nav" @wheel.prevent="stepTrack($event.deltaY > 0 ? 1 : -1)">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-track-prev
          :disabled="currentIndex <= 0"
          :title="t('mixtape.studio.previousTrack')"
          :aria-label="t('mixtape.studio.previousTrack')"
          @click="stepTrack(-1)"
        >
          ‹
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-track-next
          :disabled="currentIndex < 0 || currentIndex >= layout.length - 1"
          :title="t('mixtape.studio.nextTrack')"
          :aria-label="t('mixtape.studio.nextTrack')"
          @click="stepTrack(1)"
        >
          ›
        </BubbleBoxTrigger>
      </div>
      <select
        :value="current.track.id"
        :aria-label="t('mixtape.studio.panels.track')"
        @change="emit('locate', ($event.target as HTMLSelectElement).value)"
        @wheel.prevent="stepTrack($event.deltaY > 0 ? 1 : -1)"
      >
        <option v-for="item in layout" :key="item.track.id" :value="item.track.id">
          {{ item.track.mixOrder }}. {{ mix.resolveTrackTitle(item.track) }}
        </option>
      </select>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn"
        data-track-play
        :title="t('mixtape.studio.playFromTrackHint')"
        :aria-label="t('mixtape.studio.playFromTrackHint')"
        @click="playCurrentTrack"
      >
        ▶
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn"
        data-track-zoom
        :title="t('mixtape.studio.zoomToTrackHint')"
        :aria-label="t('mixtape.studio.zoomToTrackHint')"
        @click="zoomCurrentTrack"
      >
        ⌖
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn"
        data-track-mute
        :aria-pressed="currentMuted"
        :disabled="mix.outputRunning.value || current.track.fileMissing"
        :title="t(currentMuted ? 'mixtape.studio.unmuteSong' : 'mixtape.studio.muteSong')"
        @click="toggleCurrentMute"
      >
        M
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn"
        data-track-solo
        :aria-pressed="currentSoloed"
        :disabled="mix.outputRunning.value || current.track.fileMissing"
        :title="t(currentSoloed ? 'mixtape.studio.returnMix' : 'mixtape.studio.soloTrack')"
        @click="toggleCurrentSolo"
      >
        S
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="incomingTransition"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn track-jump-tr"
        :class="{ 'is-clash': incomingHasClash }"
        data-track-in-transition
        :title="
          incomingHasClash
            ? `${t('mixtape.studio.jumpIncomingTransitionHint')} · ${t('mixtape.studio.transitionBarClashHint')}`
            : t('mixtape.studio.jumpIncomingTransitionHint')
        "
        @click="emit('transition', incomingTransition)"
      >
        ← {{ t('mixtape.studio.panels.transition')
        }}<em v-if="incomingHasClash" class="track-jump-clash" aria-hidden="true">!</em>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="outgoingTransition"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="track-step-btn track-jump-tr"
        :class="{ 'is-clash': outgoingHasClash }"
        data-track-out-transition
        :title="
          outgoingHasClash
            ? `${t('mixtape.studio.jumpOutgoingTransitionHint')} · ${t('mixtape.studio.transitionBarClashHint')}`
            : t('mixtape.studio.jumpOutgoingTransitionHint')
        "
        @click="emit('transition', outgoingTransition)"
      >
        {{ t('mixtape.studio.panels.transition') }} →<em
          v-if="outgoingHasClash"
          class="track-jump-clash"
          aria-hidden="true"
          >!</em
        >
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="current.track.artist"
        tag="span"
        class="artist"
        :title="current.track.artist"
        only-when-overflow
        >{{ current.track.artist }}</BubbleBoxTrigger
      >
      <MixtapeStudioKeyBadge
        editable
        :musical-key="mix.formatArrangementKey(current.track)"
        :disabled="mix.outputRunning.value || current.track.fileMissing"
        @edit="emit('pitch', current.track.id, $event)"
      />
      <BubbleBoxTrigger tag="span" :title="t('mixtape.studio.pitchMode')">
        <button
          type="button"
          data-track-pitch-mode
          :disabled="mix.outputRunning.value || current.track.fileMissing"
          @click="emit('pitch', current.track.id, $event)"
        >
          {{ t('mixtape.studio.pitch_' + pitchMode(current.track)) }} ▾
        </button>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        data-track-key-lock
        :aria-pressed="current.track.masterTempo !== false"
        :disabled="mix.outputRunning.value || current.track.fileMissing || gridBusy"
        :title="
          t(
            current.track.masterTempo !== false
              ? 'mixtape.studio.keyLockOnHint'
              : 'mixtape.studio.keyLockOffHint'
          )
        "
        @click="emit('toggleMasterTempo', current.track.id)"
      >
        {{
          t(
            current.track.masterTempo !== false
              ? 'mixtape.studio.keyLockOn'
              : 'mixtape.studio.keyLockOff'
          )
        }}
      </BubbleBoxTrigger>
      <span class="bpm-badge">
        {{ mix.formatTrackBpm(current.track.originalBpm ?? current.track.bpm) }} BPM
        <BubbleBoxTrigger
          v-if="gridStatus?.edited"
          tag="em"
          class="grid-edited"
          :title="t('mixtape.studio.trackGridEditedHint')"
          >*</BubbleBoxTrigger
        >
      </span>
      <BubbleBoxTrigger
        v-if="
          typeof current.track.energyScore === 'number' &&
          Number.isFinite(current.track.energyScore)
        "
        tag="span"
        class="bpm-badge"
        data-track-energy-badge
        :title="t('mixtape.studio.setJourneyEnergy')"
      >
        {{ t('mixtape.studio.setJourneyEnergy') }}
        {{ Math.round(current.track.energyScore * 100) }}%
      </BubbleBoxTrigger>
      <div
        v-if="gridStatus?.pinned && gridStatus.currentGrid && sourceGrids && currentTrackBpm > 0"
        class="track-step-nav"
      >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-track-bpm-half
          :disabled="
            current.track.fileMissing ||
            mix.outputRunning.value ||
            gridBusy ||
            currentTrackBpm / 2 < 20
          "
          :title="t('mixtape.studio.trackGridHalfBpmHint')"
          :aria-label="t('mixtape.studio.trackGridHalfBpmHint')"
          @click="scaleProjectGridBpm(0.5)"
        >
          ½×
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-track-bpm-double
          :disabled="
            current.track.fileMissing ||
            mix.outputRunning.value ||
            gridBusy ||
            currentTrackBpm * 2 > 300
          "
          :title="t('mixtape.studio.trackGridDoubleBpmHint')"
          :aria-label="t('mixtape.studio.trackGridDoubleBpmHint')"
          @click="scaleProjectGridBpm(2)"
        >
          2×
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="gridStatus?.dynamic && gridStatus.pinned && sourceGrids"
        tag="button"
        wrapper-tag="span"
        type="button"
        data-track-grid-fix
        :title="t('mixtape.studio.trackGridFixHint')"
        :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
        @click="lockFixedBpm"
      >
        {{ t('mixtape.studio.trackGridDynamic') }}
      </BubbleBoxTrigger>
      <button
        type="button"
        :disabled="current.track.fileMissing || mix.outputRunning.value"
        @click="mix.openBeatAlignDialog(current.track.id)"
      >
        {{ t('mixtape.menuBeatAlign') }}
      </button>
      <button
        v-if="gridStatus?.originalGrid && sourceGrids"
        type="button"
        data-track-grid-reset
        :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
        @click="resetProjectGrid"
      >
        {{ t('mixtape.studio.gridReset') }}
      </button>
      <button type="button" data-track-effects @click="emit('effects', current.track.id)">
        {{ t('mixtape.studio.trackEffects')
        }}<span v-if="activeTrackFxCount"> · {{ activeTrackFxCount }}</span>
      </button>
      <div
        v-if="currentHasStems"
        class="track-step-nav"
        role="group"
        :aria-label="t('mixtape.studio.stemIsolateGroup')"
        @wheel.prevent="wheelStemIsolate"
      >
        <BubbleBoxTrigger
          v-for="mode in stemIsolateModes"
          :key="mode.id"
          tag="button"
          wrapper-tag="span"
          type="button"
          :data-track-stem-isolate="mode.id"
          :aria-pressed="currentStemIsolateMode === mode.id"
          :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
          :title="t('mixtape.studio.stemIsolateHint')"
          @click="emit('isolateStem', current.track.id, mode.id)"
        >
          {{ t(mode.label) }}
        </BubbleBoxTrigger>
      </div>
      <button
        v-if="current.track.studioPhrases"
        type="button"
        data-phrase-restore
        :disabled="phraseEdit.overrides.busy.value || mix.outputRunning.value"
        @click="phraseEdit.overrides.save(current.track, null)"
      >
        {{ t('mixtape.studio.phraseReset') }}
      </button>
      <button
        v-if="
          !(current.track.studioPhrases ?? current.track.studioSongStructure?.sections)?.length &&
          mix.resolveTrackSourceDurationSeconds(current.track) > 0
        "
        type="button"
        data-phrase-add
        :disabled="phraseEdit.overrides.busy.value || mix.outputRunning.value"
        @click="
          phraseEdit.overrides.save(current.track, [
            {
              kind: 'intro',
              variant: 0,
              startSec: 0,
              endSec: mix.resolveTrackSourceDurationSeconds(current.track)
            }
          ])
        "
      >
        {{ t('mixtape.studio.phraseAdd') }}
      </button>
    </header>
    <MixtapeStudioPhraseRail
      :track="current.track"
      :duration="mix.resolveTrackSourceDurationSeconds(current.track)"
      :origin="current.startSec"
      :selected-start="phraseEdit.selected.value?.start"
      @select="phraseEdit.select"
      @loop="phraseEdit.loopPhrase"
    />
    <div v-if="phraseEdit.selected.value" class="phrase-actions">
      <div class="track-step-nav" @wheel.prevent="stepPhrase($event.deltaY > 0 ? 1 : -1)">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-phrase-prev
          :disabled="selectedPhraseIndex <= 0"
          :title="t('mixtape.studio.previousPhrase')"
          :aria-label="t('mixtape.studio.previousPhrase')"
          @click="stepPhrase(-1)"
        >
          ‹
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-step-btn"
          data-phrase-next
          :disabled="selectedPhraseIndex < 0 || selectedPhraseIndex >= currentPhrases.length - 1"
          :title="t('mixtape.studio.nextPhrase')"
          :aria-label="t('mixtape.studio.nextPhrase')"
          @click="stepPhrase(1)"
        >
          ›
        </BubbleBoxTrigger>
      </div>
      <strong>{{ phraseEdit.selected.value.label }}</strong>
      <span
        >{{ formatPlayerTime(current.startSec + phraseEdit.selected.value.start) }} –
        {{ formatPlayerTime(current.startSec + phraseEdit.selected.value.end)
        }}<template v-if="selectedPhraseBars > 0">
          · {{ t('mixtape.studio.autoMixCount', { n: selectedPhraseBars }) }}</template
        ></span
      >
      <button
        data-phrase-action="listen"
        type="button"
        :aria-pressed="phraseEdit.listening.value"
        @click="phraseEdit.listen"
      >
        {{ t('mixtape.studio.listenPhrase') }}
      </button>
      <button data-phrase-action="zoom" type="button" @click="zoomSelectedPhrase">
        {{ t('mixtape.studio.zoomPhrase') }}
      </button>
      <button
        type="button"
        data-phrase-action="cut"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.cut"
      >
        {{ t('mixtape.studio.cutRange') }}
      </button>
      <button
        type="button"
        data-phrase-action="duplicate"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.duplicate"
      >
        {{ t('mixtape.studio.duplicateRange') }}
      </button>
      <button
        type="button"
        data-phrase-action="copy"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.copy()"
      >
        {{ t('mixtape.studio.copyRange') }}
      </button>
      <button
        data-phrase-action="sample"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.extract('sample')"
      >
        {{ t('mixtape.studio.samplePhrase') }}
      </button>
      <button
        data-phrase-action="splice"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.splice"
      >
        {{ t('mixtape.studio.splice') }}
      </button>
      <button
        data-phrase-action="export"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.extract('export')"
      >
        {{ t('mixtape.studio.exportPhrase') }}
      </button>
      <div
        v-if="currentHasStems"
        class="track-step-nav"
        role="group"
        :aria-label="t('mixtape.studio.phraseStemIsolateGroup')"
      >
        <BubbleBoxTrigger
          v-for="mode in stemIsolateModes"
          :key="mode.id"
          tag="button"
          wrapper-tag="span"
          type="button"
          :data-phrase-stem-isolate="mode.id"
          :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
          :title="t('mixtape.studio.phraseStemIsolateHint')"
          @click="
            emit(
              'isolatePhraseStem',
              current.track.id,
              mode.id,
              phraseEdit.selected.value.start,
              phraseEdit.selected.value.end
            )
          "
        >
          {{ t(mode.label) }}
        </BubbleBoxTrigger>
      </div>
    </div>

    <div class="track-tools" @wheel.prevent="wheelTrackTool">
      <button
        v-for="tool in tools"
        :key="tool.id"
        type="button"
        :class="{ 'has-edit': hasToolEdit(tool.id) }"
        :data-track-tool="tool.id"
        :aria-pressed="param === tool.id"
        @click="emit('select', tool.id)"
      >
        {{ t(tool.label) }}
        <kbd v-if="curveKeys.includes(tool.id)">{{ curveKeys.indexOf(tool.id) + 1 }}</kbd>
      </button>
      <div
        v-if="param === 'loop'"
        class="track-step-nav"
        role="group"
        :aria-label="t('mixtape.studio.quickLoopGroup')"
      >
        <BubbleBoxTrigger
          v-for="bars in [4, 8, 16]"
          :key="bars"
          tag="button"
          wrapper-tag="span"
          type="button"
          :data-track-quick-loop="bars"
          :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
          :title="t('mixtape.studio.quickLoopHint', { n: bars })"
          @click="emit('addQuickLoop', current.track.id, bars)"
        >
          +{{ bars }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="current.track.loopSegments?.length"
          tag="button"
          wrapper-tag="span"
          type="button"
          data-track-clear-loops
          :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
          :title="
            t('mixtape.studio.clearTrackLoopsHint', { count: current.track.loopSegments.length })
          "
          @click="emit('clearLoops', current.track.id)"
        >
          {{ t('mixtape.studio.clearTrackLoops') }} · {{ current.track.loopSegments.length }}
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="current.track.volumeMuteSegments?.length"
        tag="button"
        wrapper-tag="span"
        type="button"
        data-track-clear-mutes
        :disabled="current.track.fileMissing || mix.outputRunning.value || gridBusy"
        :title="
          t('mixtape.studio.clearTrackMutesHint', {
            count: current.track.volumeMuteSegments.length
          })
        "
        @click="emit('clearMutes', current.track.id)"
      >
        {{ t('mixtape.studio.clearTrackMutes') }} · {{ current.track.volumeMuteSegments.length }}
      </BubbleBoxTrigger>
    </div>
    <p v-if="param === 'sample'">{{ t('mixtape.studio.rangeSelectHint') }}</p>
    <p v-if="param === 'loop'">{{ t('mixtape.loopEditHint') }}</p>
    <slot />
    <div v-if="cues.length" class="cue-list">
      <BubbleBoxTrigger
        v-for="(cue, cueIndex) in cues"
        :key="cue.key"
        tag="button"
        type="button"
        :class="{ 'is-active': cue.key === activeCueKey }"
        :title="`${cue.title} · ${t('mixtape.studio.channelPlayHint')}`"
        :style="{ borderInlineStartColor: cue.color }"
        @click="
          $event.shiftKey
            ? playFromCue(current.startSec + cue.localSec)
            : mix.transitionAudio.seek(current.startSec + cue.localSec)
        "
        @dblclick.stop="playFromCue(current.startSec + cue.localSec)"
        @keydown="handleCueKeydown($event, cueIndex)"
        >{{ cue.label }} · {{ formatPlayerTime(current.startSec + cue.localSec) }}</BubbleBoxTrigger
      >
    </div>
  </div>
</template>
<style scoped>
.track-inspector {
  padding: 7px 10px;
  font-size: 12px;
}
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  margin-bottom: 5px;
}
.artist {
  max-width: min(25%, 280px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.bpm-badge {
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
}
.grid-edited {
  font-style: normal;
  font-weight: 700;
  color: var(--studio-amber);
}
header,
.track-tools kbd {
  font: 10px var(--font-mono, monospace);
  color: var(--text-secondary);
}
.track-tools,
.phrase-actions,
.cue-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 7px;
}
.cue-list button.is-active {
  border-color: color-mix(in srgb, var(--accent) 60%, var(--border));
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  color: var(--text);
  font-weight: 600;
}
header span,
p {
  color: var(--text-secondary);
}
select,
button {
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  padding: 3px 7px;
  font: inherit;
}
select {
  max-width: 55%;
}
button[aria-pressed='true'] {
  border-color: var(--studio-amber);
  color: var(--studio-amber);
}
.track-tools button {
  position: relative;
}
.track-tools button.has-edit::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 3px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--studio-amber);
}
.phrase-actions,
.cue-list {
  margin-top: 7px;
}
.cue-list button {
  border-inline-start-width: 3px;
}
p {
  margin: 2px 0 6px;
}
.track-step-nav {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.track-step-btn {
  min-width: 22px;
  padding: 2px 5px;
  text-align: center;
  line-height: 1.1;
}
.track-step-btn[data-track-mute][aria-pressed='true'] {
  color: var(--text);
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 30%, var(--bg));
}
.track-step-btn[data-track-solo][aria-pressed='true'] {
  color: var(--text);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 30%, var(--bg));
}
.track-jump-tr {
  padding: 2px 6px;
  font-size: 11px;
  white-space: nowrap;
}
.track-jump-tr.is-clash {
  border-color: color-mix(in srgb, var(--studio-amber) 60%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
}
.track-jump-clash {
  margin-left: 3px;
  font-style: normal;
  font-weight: 700;
  color: var(--studio-amber);
}
</style>
