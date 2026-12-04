<script setup lang="ts">
import MixtapeMidiDialog from './MixtapeMidiDialog.vue'
import { laneMidiTarget } from '@renderer/composables/mixtape/mixtapeMidi'
import type { MonitorBand } from '@renderer/composables/mixtape/laneMonitorEq'
import { useMixtapeMidi } from '@renderer/composables/mixtape/useMixtapeMidi'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { transportKeys } from '@renderer/composables/mixtape/mixtapeShortcuts'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import WindowVolumeDial from '@renderer/components/WindowVolumeDial.vue'

const props = defineProps<{
  lanes: number
  midiBlocked: boolean
  audition: boolean
  preparing: boolean
  playing: boolean
  decoding: boolean
  current: string
  duration: string
  volume: number
  follow: boolean
  canPrevious: boolean
  canNext: boolean
}>()
const emit = defineEmits<{
  laneEq: [lane: number, band: MonitorBand, value: number, relative: boolean]
  compare: []
  monitor: [lane: number, mode: 'solo' | 'mute']
  toggle: []
  jump: [direction: 'previous' | 'next']
  zoomOut: []
  zoomIn: []
  follow: []
  volume: [value: number]
  volumeStep: [delta: number]
}>()
const { t } = useI18n()
const midi = useMixtapeMidi(
  (action, value, relative) => {
    switch (action) {
      case 'play':
        if (!props.preparing) emit('toggle')
        break
      case 'volume':
        if (relative) emit('volumeStep', value)
        else emit('volume', value)
        break
      case 'compare':
        emit('compare')
        break
      case 'previous':
        if (props.canPrevious) emit('jump', 'previous')
        break
      case 'next':
        if (props.canNext) emit('jump', 'next')
        break
      case 'follow':
        emit('follow')
        break
      case 'zoomIn':
        emit('zoomIn')
        break
      case 'zoomOut':
        emit('zoomOut')
        break
      default: {
        const target = laneMidiTarget(action)
        if (!target || target.lane >= props.lanes) break
        const { control, lane } = target
        if (control === 'solo' || control === 'mute') emit('monitor', lane, control)
        else emit('laneEq', lane, control, value, relative)
      }
    }
  },
  () => props.midiBlocked
)
const { formatChord } = useMixtapeShortcutLabels()
const playLabel = computed(() => {
  if (props.preparing) return t('mixtape.audition.preparing')
  if (props.audition) return t(props.playing ? 'mixtape.audition.pause' : 'mixtape.audition.resume')
  if (props.decoding) return t('mixtape.transportDecoding')
  return t(props.playing ? 'mixtape.stop' : 'player.play')
})
</script>

<template>
  <footer class="transport-dock" @keydown.space.stop>
    <div class="dock-clock">
      <strong>{{ current }}</strong
      ><span>/ {{ duration }}</span>
    </div>
    <div class="transport-center">
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button"
        wrapper-tag="span"
        type="button"
        :disabled="!canPrevious"
        :title="t('mixtape.previousTransition')"
        :aria-label="t('mixtape.previousTransition')"
        :shortcut="transportKeys.previous"
        @click="emit('jump', 'previous')"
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
        class="mixtape-tool-button"
        wrapper-tag="span"
        type="button"
        :disabled="!canNext"
        :title="t('mixtape.nextTransition')"
        :aria-label="t('mixtape.nextTransition')"
        :shortcut="transportKeys.next"
        @click="emit('jump', 'next')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15 4.5v11M6 5.5l6 4.5-6 4.5" /></svg>
      </bubbleBoxTrigger>
    </div>
    <div class="transport-view">
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button"
        type="button"
        :title="t('mixtape.zoomOut')"
        :aria-label="t('mixtape.zoomOut')"
        @click="emit('zoomOut')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10h11" /></svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        class="mixtape-tool-button"
        type="button"
        :title="t('mixtape.zoomIn')"
        :aria-label="t('mixtape.zoomIn')"
        @click="emit('zoomIn')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10h11M10 4.5v11" /></svg>
      </bubbleBoxTrigger>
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
        type="button"
        class="mixtape-tool-button dock-midi"
        :aria-label="t('mixtape.midi.title')"
        :title="t('mixtape.midi.title')"
        @click="midi.open()"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="M8 16v-2h4v2" />
          <path d="M6 9h.3m1.1-2.5h.3M10 5.5h.3m2.2 1h.3M14 9h.3" stroke-width="2" />
        </svg>
      </bubbleBoxTrigger>
      <span class="dock-volume"
        ><WindowVolumeDial
          :model-value="volume"
          :size="26"
          :label="t('player.volumeControl')"
          @update:model-value="emit('volume', $event)"
      /></span>
    </div>
  </footer>
  <MixtapeMidiDialog v-if="midi.panel.value" :midi="midi" :lanes="lanes" />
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
.transport-dock .mixtape-tool-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 30px;
  padding-inline: 5px;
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
.transport-dock .dock-play:hover:not(:disabled) {
  background: color-mix(in srgb, var(--text) 85%, var(--accent));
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
.dock-clock {
  display: flex;
  align-items: baseline;
  gap: 6px;

  font-family: inherit;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.dock-clock strong {
  font-size: 17px;
  font-weight: 600;
}
.dock-clock span {
  font-size: 11px;
  color: var(--text-weak);
}
.dock-volume {
  display: flex;
  margin-left: 4px;
  padding-left: 8px;
  border-left: 1px solid var(--border);
}
@media (max-width: 640px) {
  .dock-clock span {
    display: none;
  }
  .transport-dock {
    padding-inline: 5px;
  }
}
</style>
