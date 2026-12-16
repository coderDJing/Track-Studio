<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { transportKeys } from '@renderer/composables/mixtape/mixtapeShortcuts'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import WindowVolumeDial from '@renderer/components/WindowVolumeDial.vue'

const props = defineProps<{
  panelExpanded: boolean | null
  audition: boolean
  preparing: boolean
  preloading: boolean
  playing: boolean
  decoding: boolean
  current: string
  remaining?: string
  duration: string
  barBeat?: string
  totalBars?: string
  bpm?: string
  volume: number
  follow: boolean
  canPrevious: boolean
  canNext: boolean
}>()
const emit = defineEmits<{
  togglePanel: []
  toggle: []
  jump: [direction: 'previous' | 'next']
  jumpStart: []
  centerPlayhead: []
  follow: []
  volume: [value: number]
  openTempo: []
}>()
const { t } = useI18n()
const { formatChord } = useMixtapeShortcutLabels()
const clockMode = ref<'elapsed' | 'remaining' | 'bars'>('elapsed')
const displayedClock = computed(() => {
  if (clockMode.value === 'bars' && props.barBeat) return props.barBeat
  if (clockMode.value === 'remaining' && props.remaining) return props.remaining
  return props.current
})
const displayedDuration = computed(() =>
  clockMode.value === 'bars' && props.totalBars ? props.totalBars : props.duration
)
function availableClockModes(): Array<'elapsed' | 'remaining' | 'bars'> {
  const list: Array<'elapsed' | 'remaining' | 'bars'> = ['elapsed']
  if (props.remaining) list.push('remaining')
  if (props.barBeat) list.push('bars')
  return list
}
function toggleClockMode() {
  const list = availableClockModes()
  if (list.length < 2) return
  const idx = list.indexOf(clockMode.value)
  clockMode.value = list[(idx + 1) % list.length]
}
function onClockWheel(event: WheelEvent) {
  const list = availableClockModes()
  if (list.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = Math.max(0, list.indexOf(clockMode.value))
  const next = list[(idx + (delta > 0 ? 1 : -1) + list.length) % list.length]
  if (next) clockMode.value = next
}
function onClockKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  const list = availableClockModes()
  if (event.key === 'Home' || event.key === '0' || (!event.repeat && event.code === 'KeyR')) {
    event.preventDefault()
    clockMode.value = 'elapsed'
  } else if (event.key >= '1' && event.key <= '3') {
    const picked = list[Number(event.key) - 1]
    if (picked) {
      event.preventDefault()
      clockMode.value = picked
    }
  } else if (
    list.length >= 2 &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown')
  ) {
    event.preventDefault()
    const idx = Math.max(0, list.indexOf(clockMode.value))
    const dir =
      event.code === 'BracketRight' || event.key === ']' || event.key === 'ArrowDown' ? 1 : -1
    clockMode.value = list[(idx + dir + list.length) % list.length]!
  }
}
function onVolumeWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const step = event.shiftKey ? 0.01 : 0.05
  const next = Math.max(
    0,
    Math.min(1, Number((props.volume + (delta < 0 ? step : -step)).toFixed(2)))
  )
  if (next !== props.volume) emit('volume', next)
}
function onTransitionNavWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  if (delta > 0 && props.canNext) emit('jump', 'next')
  else if (delta < 0 && props.canPrevious) emit('jump', 'previous')
}
const panelHint = computed(() =>
  t(props.panelExpanded ? 'mixtape.studio.workspace.collapse' : 'mixtape.studio.workspace.expand')
)
const playLabel = computed(() => {
  if (props.preparing) return t('mixtape.audition.preparing')
  if (props.audition) return t(props.playing ? 'mixtape.audition.pause' : 'mixtape.audition.resume')
  if (props.decoding) return t('mixtape.transportDecoding')
  return t(props.playing ? 'mixtape.stop' : 'player.play')
})
const previousTransitionHint = computed(() => {
  if (props.preloading) return t('mixtape.transportPreloading')
  return t(props.canPrevious ? 'mixtape.previousTransition' : 'mixtape.noPreviousTransition')
})
const nextTransitionHint = computed(() => {
  if (props.preloading) return t('mixtape.transportPreloading')
  return t(props.canNext ? 'mixtape.nextTransition' : 'mixtape.noNextTransition')
})
</script>

<template>
  <footer class="transport-dock transport-dock--studio" @keydown.space.stop>
    <slot name="leading" />
    <div class="dock-clock-group">
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="dock-clock"
        :title="t('mixtape.studio.clockToggleHint')"
        :aria-label="t('mixtape.studio.clockToggleHint')"
        :aria-pressed="clockMode !== 'elapsed'"
        @click="toggleClockMode"
        @dblclick.stop="clockMode = 'elapsed'"
        @wheel.prevent="onClockWheel"
        @keydown="onClockKeydown"
      >
        <strong>{{ displayedClock }}</strong
        ><span>/ {{ displayedDuration }}</span>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="bpm"
        tag="button"
        type="button"
        class="dock-bpm"
        :title="t('mixtape.studio.liveBpmHint')"
        :aria-label="t('mixtape.studio.liveBpmHint')"
        @click="emit('openTempo')"
      >
        <strong>{{ bpm }}</strong>
        <span>BPM</span>
      </bubbleBoxTrigger>
    </div>
    <div class="transport-center">
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button dock-transition"
        wrapper-tag="span"
        type="button"
        data-transport-home
        :title="t('mixtape.studio.jumpStart')"
        :aria-label="t('mixtape.studio.jumpStart')"
        shortcut="Home"
        @click="emit('jumpStart')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4.5 4.5v11M14.5 5.5 9.5 10l5 4.5M10 5.5 5 10l5 4.5" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button dock-transition"
        wrapper-tag="span"
        type="button"
        :disabled="!canPrevious"
        :title="previousTransitionHint"
        :aria-label="t('mixtape.previousTransition')"
        :shortcut="canPrevious ? formatChord(transportKeys.previous) : ''"
        @click="emit('jump', 'previous')"
        @wheel.prevent="onTransitionNavWheel"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 4.5v11M14 5.5 8 10l6 4.5" /></svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="mixtape-tool-button dock-play"
        :class="{ 'is-decoding': decoding }"
        :disabled="preparing"
        :title="playLabel"
        :aria-label="playLabel"
        :shortcut="formatChord(transportKeys.play)"
        @click="emit('toggle')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path v-if="playing && audition" d="M5 4h3v12H5zm7 0h3v12h-3z" />
          <rect v-else-if="playing" x="5" y="5" width="10" height="10" rx="1.2" />
          <path v-else d="M6.5 4.2 16 10l-9.5 5.8z" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button dock-transition"
        wrapper-tag="span"
        type="button"
        :disabled="!canNext"
        :title="nextTransitionHint"
        :aria-label="t('mixtape.nextTransition')"
        :shortcut="canNext ? formatChord(transportKeys.next) : ''"
        @click="emit('jump', 'next')"
        @wheel.prevent="onTransitionNavWheel"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15 4.5v11M6 5.5l6 4.5-6 4.5" /></svg>
      </bubbleBoxTrigger>
    </div>
    <div class="transport-view">
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button"
        type="button"
        :aria-pressed="follow"
        :class="{ 'is-active': follow }"
        :title="
          t(
            follow
              ? 'mixtape.followPlayheadActionHintDisable'
              : 'mixtape.followPlayheadActionHintEnable'
          )
        "
        shortcut="F"
        :aria-label="
          t(
            follow
              ? 'mixtape.followPlayheadActionHintDisable'
              : 'mixtape.followPlayheadActionHintEnable'
          )
        "
        @click="emit('follow')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M10 3v14M3 7l3 3-3 3m14-6-3 3 3 3" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button"
        type="button"
        data-transport-center
        :title="t('mixtape.studio.centerPlayhead')"
        :aria-label="t('mixtape.studio.centerPlayhead')"
        shortcut="Esc"
        @click="emit('centerPlayhead')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="3" />
          <path d="M10 3v3m0 8v3M3 10h3m8 0h3" />
        </svg>
      </bubbleBoxTrigger>
      <span class="dock-volume" @dblclick.stop="emit('volume', 1)" @wheel.prevent="onVolumeWheel"
        ><WindowVolumeDial
          :model-value="volume"
          :size="26"
          :label="t('player.volumeControl')"
          @update:model-value="emit('volume', $event)"
      /></span>
      <slot name="trailing" />
      <bubbleBoxTrigger
        v-if="panelExpanded !== null"
        tag="button"
        type="button"
        class="mixtape-tool-button dock-panel-toggle"
        aria-controls="mixtape-studio-panel"
        :aria-expanded="panelExpanded"
        shortcut="Alt+D"
        :title="panelHint"
        :aria-label="panelHint"
        @click="emit('togglePanel')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2.5h12v11H2zM2 9h12" />
          <path :d="panelExpanded ? 'm6 5 2 2 2-2' : 'm6 7 2-2 2 2'" />
        </svg>
      </bubbleBoxTrigger>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.transport-dock {
  flex: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  min-height: 48px;
  padding: 0 var(--workspace-inset);
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
}
.transport-dock--studio {
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr);
  gap: 12px;
}
.transport-dock--studio .transport-center {
  grid-column: 2;
  grid-row: 1;
}
.transport-dock--studio .dock-clock-group {
  grid-column: 3;
  grid-row: 1;
}
.transport-dock .mixtape-tool-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 30px;
  padding-inline: 5px;
}
.dock-transition:disabled {
  pointer-events: none;
}
.transport-dock button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.transport-dock svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.transport-center,
.transport-view {
  display: flex;
  align-items: center;
  gap: 6px;
}
.transport-view {
  justify-self: end;
}
.transport-dock .dock-play {
  width: 34px;
  height: 34px;
  color: var(--bg-elev);
  background: var(--text);
  padding: 0;
  border-radius: 50%;
}
.transport-dock .mixtape-tool-button.dock-play:hover:not(:disabled) {
  border-color: transparent;
  background: color-mix(in srgb, var(--text) 88%, var(--bg-elev));
}
.dock-play svg {
  stroke: none;
  fill: currentColor;
}
.dock-play.is-decoding svg {
  animation: prepare 0.8s ease-in-out infinite alternate;
}
@keyframes prepare {
  to {
    opacity: 0.4;
  }
}
.dock-clock-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dock-clock {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 2px 5px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dock-clock:hover {
  border-color: var(--border);
  background: var(--hover);
}
.dock-clock strong {
  font-size: 17px;
  font-weight: 600;
}
.dock-clock span {
  font-size: 11px;
  color: var(--text-weak);
}
.dock-bpm {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  cursor: pointer;
  font-family: inherit;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dock-bpm:hover {
  border-color: var(--accent);
  background: var(--hover);
}
.dock-bpm strong {
  font-size: 12px;
  font-weight: 600;
}
.dock-bpm span {
  font-size: 9px;
  color: var(--text-weak);
  letter-spacing: 0.03em;
}
.dock-volume {
  display: flex;
  margin-left: 4px;
  padding-left: 8px;
  border-left: 1px solid var(--border);
}
@media (max-width: 960px) {
  .transport-dock--studio {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 5px;
    padding-block: 2px;
    box-sizing: border-box;
  }
  .transport-center {
    order: 1;
    margin-inline-start: auto;
  }
  .dock-clock-group {
    order: 2;
  }
  .transport-view {
    order: 3;
    margin-inline-start: auto;
  }
  .transport-view,
  .transport-center {
    gap: 3px;
  }
  .dock-volume {
    margin: 0;
    padding-inline-start: 4px;
  }
}
@media (max-width: 820px) {
  .transport-dock--studio {
    justify-content: center;
    row-gap: 2px;
  }
  .transport-dock--studio::before {
    content: '';
    order: 2;
    flex-basis: 100%;
  }
  .transport-dock--studio :slotted(.studio-footer-actions) {
    order: 3;
  }
  .transport-center {
    margin-inline-start: 0;
  }
  .dock-clock-group {
    order: 1;
  }
  .dock-clock strong {
    font-size: 14px;
  }
  .transport-view {
    order: 4;
  }
}
@media (max-height: 620px) {
  .transport-dock {
    min-height: 38px;
  }
  .transport-dock .dock-play {
    width: 30px;
    height: 30px;
  }
}
@media (max-width: 760px) {
  .dock-clock span,
  .dock-bpm {
    display: none;
  }
  .transport-dock {
    padding-inline: 5px;
  }
}
</style>
