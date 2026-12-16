<script setup lang="ts">
import { computed, onMounted, ref, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { formatPitchOffset } from '@shared/keyDisplay'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeTrackPitch } from '../../composables/mixtape/useMixtapeTrackPitch'
import type { useStudioTrackOrder } from '../../composables/mixtape/useStudioTrackOrder'
import {
  compatibleKeys,
  harmonicBridges,
  bridgeOrder,
  pitchMatches,
  keyRelation
} from '../../composables/mixtape/studioHarmonicBridge'
import { useAnchoredPopover } from '../../composables/useAnchoredPopover'
import { harmonyMove } from '@shared/mixtapeHarmony'
import MixtapeHarmonyMode from './MixtapeHarmonyMode.vue'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  pitch: ReturnType<typeof useMixtapeTrackPitch>
  order: ReturnType<typeof useStudioTrackOrder>
  anchor: HTMLElement
  left: string
  right: string
  canEdit: boolean
  entranceStart?: number
  entranceEnd?: number
}>()
const { mix, pitch, order } = props
const emit = defineEmits<{ close: []; edit: [] }>()
const { t } = useI18n()
const panel = useTemplateRef<HTMLElement>('panel')
const open = ref(false)
const style = useAnchoredPopover(open, toRef(props, 'anchor'), panel, {
  width: 428,
  maxHeight: () => 480,
  center: true
})
const songs = computed(() =>
  order.rows.value.map(({ id, linked, item: { track } }) => ({
    id,
    track,
    linked,
    key: arrangementKey(track),
    bpm: track.originalBpm ?? track.bpm,
    missing: track.fileMissing,
    title: mix.resolveTrackTitle(track)
  }))
)
const pair = computed(() => {
  const i = songs.value.findIndex((song) => song.id === props.left)
  const a = songs.value[i],
    b = songs.value[i + 1]
  if (!a || !b || b.id !== props.right) return
  return {
    a,
    b,
    match: keyRelation(a.key, b.key, order.harmony.value),
    move: harmonyMove(a.key, b.key, order.harmony.value),
    sides: [a, b].map((song, i) => ({
      ...song,
      choices: pitchMatches(song.track, i ? a.key : b.key, order.harmony.value, i === 1),
      compatible: compatibleKeys(song.key, order.harmony.value, i === 1)
    }))
  }
})
const byId = computed(() => new Map(songs.value.map((s) => [s.id, s])))
const routes = computed(() =>
  harmonicBridges(songs.value, props.left, props.right, order.harmony.value)
)
const label = (match?: string) =>
  t(match ? 'mixtape.studio.move_' + match : 'mixtape.studio.pairUnknown')
const amount = (n: number) => (n === 0 ? '0' : formatPitchOffset(n))
const disabled = computed(() => pitch.busy.value || mix.outputRunning.value)
const pairMetrics = computed(() => {
  const current = pair.value
  if (!current) return null
  const aBpm = Number(current.a.bpm)
  const bBpm = Number(current.b.bpm)
  let bpmText = ''
  let bpmWarn = false
  if (Number.isFinite(aBpm) && aBpm > 0 && Number.isFinite(bBpm) && bBpm > 0) {
    const pct = ((bBpm - aBpm) / aBpm) * 100
    bpmWarn = Math.abs(pct) > 8
    const deltaText = Math.abs(pct) >= 0.5 ? ` (${pct > 0 ? '+' : ''}${pct.toFixed(1)}%)` : ''
    bpmText = `${mix.formatTrackBpm(aBpm)} → ${mix.formatTrackBpm(bBpm)} BPM${deltaText}`
  }
  const aEnergy = current.a.track.energyScore
  const bEnergy = current.b.track.energyScore
  let energyText = ''
  let energyTrend: 'lift' | 'cool' | 'steady' | '' = ''
  if (
    typeof aEnergy === 'number' &&
    Number.isFinite(aEnergy) &&
    typeof bEnergy === 'number' &&
    Number.isFinite(bEnergy)
  ) {
    const outPct = Math.round(aEnergy * 100)
    const inPct = Math.round(bEnergy * 100)
    const diff = inPct - outPct
    energyTrend = diff >= 8 ? 'lift' : diff <= -8 ? 'cool' : 'steady'
    const arrow = energyTrend === 'lift' ? '↑' : energyTrend === 'cool' ? '↓' : '→'
    energyText = `${outPct}% → ${inPct}% ${arrow}`
  }
  if (!bpmText && !energyText) return null
  return { bpmText, bpmWarn, energyText, energyTrend }
})
const canAudition = computed(
  () =>
    typeof props.entranceStart === 'number' &&
    Number.isFinite(props.entranceStart) &&
    !!pair.value &&
    !pair.value.a.missing &&
    !pair.value.b.missing &&
    !mix.outputRunning.value
)
const auditionStartSec = computed(() =>
  typeof props.entranceStart === 'number' && Number.isFinite(props.entranceStart)
    ? Math.max(0, props.entranceStart - 1.5)
    : 0
)
const isAuditioning = computed(() => {
  if (!canAudition.value || !mix.transportPlaying.value) return false
  const at = mix.playheadSec.value
  const end =
    typeof props.entranceEnd === 'number' && Number.isFinite(props.entranceEnd)
      ? props.entranceEnd
      : auditionStartSec.value + 16
  return at >= auditionStartSec.value - 0.5 && at <= end + 2
})
function toggleAudition() {
  if (!canAudition.value) return
  if (isAuditioning.value) {
    mix.handleTransportStop()
    return
  }
  mix.transitionAudio.seek(auditionStartSec.value)
  if (!mix.transportPlaying.value && !mix.transportDecoding.value) {
    mix.handleTransportPlayFromStart()
  }
}
function onPanelKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  const inInteractive =
    event.target instanceof Element && event.target.closest('button,input,select,textarea')
  if ((event.code === 'Space' || event.key === ' ') && canAudition.value && !inInteractive) {
    event.preventDefault()
    if (!event.repeat) toggleAudition()
    return
  }
  if (event.shiftKey || event.repeat) return
  if ((event.key === 'e' || event.key === 'E') && props.canEdit) {
    event.preventDefault()
    emit('edit')
  } else if (event.key === 'h' || event.key === 'H') {
    event.preventDefault()
    order.setHarmony(order.harmony.value === 'fuzzy' ? 'mood' : 'fuzzy')
  } else if ((event.code === 'KeyA' || event.code === 'KeyB') && pair.value) {
    event.preventDefault()
    const targetId = event.code === 'KeyA' ? pair.value.a.id : pair.value.b.id
    close()
    mix.locateTrackOnTimeline(targetId)
  } else if (
    pair.value?.match === 'distant' &&
    !disabled.value &&
    order.available.value &&
    /^[1-3]$/.test(event.key)
  ) {
    const picked = routes.value[Number(event.key) - 1]
    if (picked) {
      event.preventDefault()
      void applyRoute(picked.map((song) => song.id))
    }
  }
}
function onPitchListKeydown(
  side: NonNullable<typeof pair.value>['sides'][number],
  event: KeyboardEvent
) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === '0' || event.key === 'Home') {
    if (disabled.value || side.track.masterTempo === false || side.missing || !side.key) return
    event.preventDefault()
    event.stopPropagation()
    void pitch.shiftTrack(side.id, 0)
    return
  }
  const isLeft = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  const isRight = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  if (!isLeft && !isRight && event.key !== 'End') return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[data-match-shift]:enabled')]
  if (!buttons.length) return
  if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    buttons[buttons.length - 1]?.focus({ preventScroll: true })
    return
  }
  const idx = buttons.indexOf(event.target as HTMLButtonElement)
  if (idx < 0) return
  const nextBtn = buttons[idx + (isRight ? 1 : -1)]
  if (!nextBtn) return
  event.preventDefault()
  event.stopPropagation()
  nextBtn.focus({ preventScroll: true })
}
function onPitchWheel(side: NonNullable<typeof pair.value>['sides'][number], event: WheelEvent) {
  if (
    disabled.value ||
    side.track.masterTempo === false ||
    side.missing ||
    !side.key ||
    side.choices.length < 2
  )
    return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const currentIndex = side.choices.findIndex((option) => option.selected)
  if (currentIndex < 0) return
  const nextIndex = Math.max(
    0,
    Math.min(side.choices.length - 1, currentIndex + (delta > 0 ? 1 : -1))
  )
  if (nextIndex === currentIndex) return
  const next = side.choices[nextIndex]
  if (next) void pitch.shiftTrack(side.id, next.shift)
}
async function applyRoute(ids: string[]) {
  if (disabled.value || !order.available.value) return
  const next = bridgeOrder(songs.value, props.left, props.right, ids)
  if (next && (await order.reorder(next))) open.value = false
}
function close() {
  panel.value?.hidePopover()
  props.anchor.focus({ preventScroll: true })
  open.value = false
}
onMounted(() => {
  panel.value?.showPopover()
  open.value = true
})
watch(
  () => style.value.visibility,
  (v) => {
    if (v === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
watch(open, (v) => {
  if (!v) emit('close')
})
watch(pair, (v) => {
  if (!v) open.value = false
})
</script>
<template>
  <div
    ref="panel"
    role="dialog"
    popover="auto"
    class="match-panel"
    :style="style"
    tabindex="-1"
    :aria-label="t('mixtape.studio.trackPair')"
    @toggle="!panel?.matches(':popover-open') && (open = false)"
    @keydown.stop="onPanelKeydown"
  >
    <template v-if="pair">
      <header>
        <MixtapeHarmonyMode
          :model-value="order.harmony.value"
          @update:model-value="order.setHarmony"
        />
        <MixtapeHarmonyIcon v-if="pair.move" :move="pair.move" />
        <b>{{ label(pair.move) }}</b>
        <div class="header-actions">
          <BubbleBoxTrigger
            v-if="canAudition"
            tag="button"
            type="button"
            class="audition-btn"
            :class="{ active: isAuditioning }"
            data-match-audition
            :aria-pressed="isAuditioning"
            :aria-label="
              t(isAuditioning ? 'mixtape.studio.autoMixStop' : 'mixtape.studio.autoMixListen')
            "
            :title="
              t(isAuditioning ? 'mixtape.studio.autoMixStop' : 'mixtape.studio.autoMixListen')
            "
            shortcut="Space"
            @click="toggleAudition"
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path
                :d="isAuditioning ? 'M4 4h8v8H4Z' : 'M4 2.5L13.5 8L4 13.5Z'"
                fill="currentColor"
              />
            </svg>
          </BubbleBoxTrigger>
          <button v-if="canEdit" type="button" data-match-edit @click="emit('edit')">
            {{ t('mixtape.studio.pairToStudio') }} ›
          </button>
        </div>
      </header>
      <div v-if="pair.move || pairMetrics" class="summary-row">
        <small v-if="pair.move" class="explain">{{
          t('mixtape.studio.motion_' + pair.move)
        }}</small>
        <div v-if="pairMetrics" class="pair-metrics">
          <BubbleBoxTrigger
            v-if="pairMetrics.bpmText"
            tag="span"
            class="pair-metric"
            :class="{ 'is-warn': pairMetrics.bpmWarn }"
            data-pair-bpm
            :title="t('mixtape.studio.inspectorBpmHint')"
            >{{ pairMetrics.bpmText }}</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            v-if="pairMetrics.energyText"
            tag="span"
            class="pair-metric"
            :class="{
              'is-lift': pairMetrics.energyTrend === 'lift',
              'is-cool': pairMetrics.energyTrend === 'cool'
            }"
            data-pair-energy
            :title="t('mixtape.studio.inspectorEnergyHint')"
            >{{ pairMetrics.energyText }}</BubbleBoxTrigger
          >
        </div>
      </div>
      <div class="duet">
        <section v-for="side in pair.sides" :key="side.id" :data-match-side="side.id">
          <div class="song">
            <MixtapeStudioKeyBadge :musical-key="mix.formatArrangementKey(side.track)" />
            <BubbleBoxTrigger tag="strong" :title="side.title" only-when-overflow
              >{{ side.track.mixOrder }} · {{ side.title }}</BubbleBoxTrigger
            >
          </div>
          <small>{{ t('mixtape.studio.pairChoices') }}</small>
          <div class="neighbors">
            <MixtapeStudioKeyBadge
              v-for="key in side.compatible"
              :key="key"
              :musical-key="mix.formatTrackKey(key)"
            /><span v-if="!side.compatible.length">—</span>
          </div>
          <small>{{ t('mixtape.studio.pairShift') }}</small>
          <div
            class="pitch-list"
            @wheel.prevent="onPitchWheel(side, $event)"
            @keydown="onPitchListKeydown(side, $event)"
          >
            <BubbleBoxTrigger
              v-for="option in side.choices"
              :key="option.shift"
              tag="button"
              type="button"
              wrapper-tag="span"
              :title="
                side.track.masterTempo === false
                  ? t('mixtape.studio.pairVinyl')
                  : t('mixtape.studio.pairShiftTip', {
                      title: side.title,
                      key: mix.formatTrackKey(option.key),
                      amount: amount(option.shift),
                      match: label(option.move)
                    })
              "
              :data-match-shift="option.shift"
              :aria-pressed="option.selected"
              :disabled="
                side.track.masterTempo === false ||
                side.missing ||
                !side.key ||
                mix.outputRunning.value
              "
              :aria-label="
                t('mixtape.studio.pairShiftTip', {
                  title: side.title,
                  key: mix.formatTrackKey(option.key),
                  amount: amount(option.shift),
                  match: label(option.move)
                })
              "
              @click="!disabled && pitch.shiftTrack(side.id, option.shift)"
            >
              <span>{{ amount(option.shift) }}</span
              ><b>{{ mix.formatTrackKey(option.key) || '—' }}</b>
              <MixtapeHarmonyIcon v-if="option.move" :move="option.move" />
              <span v-else>—</span>
            </BubbleBoxTrigger>
          </div>
        </section>
      </div>
      <section v-if="pair.match === 'distant'" class="bridges">
        <b>{{ t('mixtape.studio.pairBridge') }}</b>
        <small>{{
          t(
            pair.a.linked || pair.b.linked
              ? 'mixtape.studio.pairLinked'
              : routes.length
                ? 'mixtape.studio.pairMoveHint'
                : 'mixtape.studio.pairNoRoute'
          )
        }}</small>
        <div v-for="(route, i) in routes" :key="i" class="route">
          <div class="steps">
            <div v-for="step in route" :key="step.id" class="song">
              <MixtapeStudioKeyBadge :musical-key="mix.formatTrackKey(step.key)" />
              <BubbleBoxTrigger tag="strong" :title="byId.get(step.id)?.title" only-when-overflow
                >{{ byId.get(step.id)?.track.mixOrder }} ·
                {{ byId.get(step.id)?.title }}</BubbleBoxTrigger
              >
              <small>{{ mix.formatTrackBpm(step.bpm) }} BPM</small>
            </div>
          </div>
          <button
            type="button"
            :data-bridge-route="i"
            :disabled="disabled || !order.available.value"
            @click="applyRoute(route.map((song) => song.id))"
          >
            {{ t('mixtape.studio.pairMove') }}
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped>
.match-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 10px;
  overflow: auto;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.match-panel:focus {
  outline: none;
}
header,
.song,
.route,
.neighbors {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
header {
  flex-wrap: wrap;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}
.header-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
header button {
  white-space: nowrap;
}
.audition-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 23px;
  padding: 0;
}
.audition-btn.active {
  border-color: var(--studio-transition);
  color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 16%, var(--bg));
}
.song small {
  margin-left: auto;
}
.summary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
}
.explain {
  min-width: 0;
}
.pair-metrics {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.pair-metric {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 10.5px;
  white-space: nowrap;
}
.pair-metric.is-warn {
  border-color: color-mix(in srgb, var(--studio-amber) 55%, var(--border));
  color: var(--studio-amber);
}
.pair-metric.is-lift {
  border-color: color-mix(in srgb, var(--studio-sample) 55%, var(--border));
  color: var(--studio-sample);
}
.pair-metric.is-cool {
  border-color: color-mix(in srgb, var(--studio-transition) 55%, var(--border));
  color: var(--studio-transition);
}
.neighbors {
  flex-wrap: wrap;
  gap: 4px;
}
.duet {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}
.duet section {
  min-width: 0;
}
.duet section + section {
  padding-left: 9px;
  border-left: 1px solid var(--border);
}
@media (max-width: 440px) {
  .duet {
    grid-template-columns: minmax(0, 1fr);
  }
  .duet section + section {
    padding-left: 0;
    padding-top: 8px;
    border-left: 0;
    border-top: 1px solid var(--border);
  }
}
strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
small {
  display: block;
  color: var(--text-secondary);
  font-size: 11px;
}
section > small {
  margin: 6px 0 4px;
}
.pitch-list {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 2px;
}
button {
  border-radius: 3px;
  font: inherit;
  font-size: 11px;
  padding: 4px 6px;
  border: 1px solid var(--border);
  cursor: pointer;
  background: var(--bg);
  color: var(--text);
}
.pitch-list button {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 1px;
  padding: 3px 0;
  width: 100%;
}
button:enabled:hover,
button:focus-visible,
button[aria-pressed='true'] {
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 15%, var(--bg));
}
button:disabled {
  cursor: default;
  opacity: 0.6;
}
.compatible,
.same {
  color: var(--studio-sample);
}
.distant {
  color: var(--studio-amber);
}
.bridges {
  margin-top: 10px;
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
.steps {
  flex: 1;
  min-width: 0;
}
.steps .song {
  padding-block: 2px;
}
.song small {
  white-space: nowrap;
}
.route {
  padding-block: 5px;
}
.route + .route {
  border-top: 1px solid var(--border);
}
</style>
