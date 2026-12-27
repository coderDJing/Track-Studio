<script setup lang="ts">
import { computed } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { getKeyDisplayText } from '@shared/keyDisplay'
import { getSetAutoOrderEnergy, type SetAutoOrderSong } from '@shared/setAutoOrder'
import type { SetTransition } from '@shared/setTransitions'
import {
  SET_TRANSITION_CLIP_SECONDS,
  SET_TRANSITION_OVERLAP_SECONDS
} from '@shared/setTransitionAudition'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useSetTransitionPreview } from './useSetTransitionPreview'

const props = defineProps<{ transition: SetTransition; playlistUuid: string; usb: boolean }>()
const emit = defineEmits<{ close: []; stopWaveform: [] }>()
const runtime = useRuntimeStore()
const { status, canPreview, playbackBusy, toggle } = useSetTransitionPreview(
  () => (props.usb ? null : ([props.transition.from, props.transition.to] as const)),
  props.playlistUuid
)
const listening = computed(() => status.value === 'playing' || status.value === 'loading')
function togglePreview() {
  if (!listening.value) emit('stopWaveform')
  void toggle()
}
const listenText = computed(() => t('playlist.transition.' + status.value))
const description = computed(() => {
  if (playbackBusy.value) return t('playlist.transition.busy')
  if (!canPreview.value) return t('playlist.transition.missing')
  if (status.value === 'error') return t('playlist.transition.failed')
  return t('playlist.transition.duration', {
    clip: SET_TRANSITION_CLIP_SECONDS,
    overlap: SET_TRANSITION_OVERLAP_SECONDS
  })
})
const title = computed(() => {
  const { from, to, position } = props.transition
  return (
    '#' + position + ' ' + (from.title || '—') + '  →  #' + (position + 1) + ' ' + (to.title || '—')
  )
})
function displayKey(song: SetAutoOrderSong) {
  return (
    getKeyDisplayText(
      song.key || '',
      runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
    ) || '—'
  )
}
const items = computed(() => {
  const { from, to, tempo, key, energy, delta, risks } = props.transition
  const between = (a?: string | number, b?: string | number) =>
    String(a ?? '—') + ' → ' + String(b ?? '—')
  const step = delta === undefined || delta === 0 ? '' : ' (' + (delta > 0 ? '+' : '') + delta + ')'
  return [
    {
      name: 'BPM',
      value: between(from.bpmDisplay || from.bpm, to.bpmDisplay || to.bpm),
      hint: t('playlist.transition.tempo.' + tempo),
      marked: risks.includes('tempo')
    },
    {
      name: t('columns.key'),
      value: between(displayKey(from), displayKey(to)),
      hint: t('playlist.transition.key.' + key),
      marked: risks.includes('key')
    },
    {
      name: t('columns.short.energy'),
      value: between(getSetAutoOrderEnergy(from), getSetAutoOrderEnergy(to)) + step,
      hint: t('playlist.transition.energy.' + energy),
      marked: risks.includes('energy')
    }
  ]
})
</script>
<template>
  <section class="set-transition-panel" :aria-label="t('playlist.transition.name')">
    <div class="transition-header">
      <bubbleBoxTrigger class="transition-title" :title="title" only-when-overflow>
        {{ title }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="!usb"
        class="transition-caption"
        :class="{ 'has-error': status === 'error' }"
        :title="description"
        only-when-overflow
        role="status"
      >
        {{ description }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="!usb"
        tag="button"
        type="button"
        class="button button--compact set-transition-listen"
        :title="description"
        wrapper-tag="span"
        :disabled="!listening && !canPreview"
        :data-status="status"
        @click="togglePreview"
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path :d="listening ? 'M3 3H13V13H3Z' : 'M4 2 14 8 4 14Z'" />
        </svg>
        {{ listenText }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="set-transition-close"
        :aria-label="t('common.close')"
        :title="t('common.close')"
        @click="$emit('close')"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          stroke="currentColor"
          stroke-width="1.4"
          aria-hidden="true"
        >
          <path d="m3 3 10 10M13 3 3 13" />
        </svg>
      </bubbleBoxTrigger>
    </div>
    <div class="transition-values">
      <div
        v-for="item in items"
        :key="item.name"
        class="transition-value"
        :class="{ 'is-marked': item.marked }"
      >
        <bubbleBoxTrigger :title="item.name + ' ' + item.value" only-when-overflow>
          {{ item.name }} <strong>{{ item.value }}</strong>
        </bubbleBoxTrigger>
        <bubbleBoxTrigger class="transition-advice" :title="item.hint" only-when-overflow>
          {{ item.hint }}
        </bubbleBoxTrigger>
      </div>
    </div>
  </section>
</template>
<style scoped lang="scss">
.set-transition-panel {
  flex: none;
  padding: 6px 9px;
  border: 1px solid var(--border-strong);
  border-radius: 5px;
  color: var(--text);
  background: var(--bg-elev);
  font-size: 12px;
}
.transition-header {
  display: flex;
  gap: 8px;
  align-items: center;
  .set-transition-listen,
  .set-transition-close {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    cursor: pointer;
    &:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: 1px;
    }
  }
  .set-transition-listen {
    gap: 5px;
    padding: 0 8px;
    white-space: nowrap;
    color: var(--accent-text);
    font-size: 12px;
    &:disabled {
      color: var(--text-weak);
      cursor: default;
    }
    &[data-status='playing'] {
      background: color-mix(in srgb, var(--accent) 16%, var(--bg));
    }
  }
  .set-transition-close {
    padding: 0;
    width: 24px;
    background: none;
    color: var(--text);
    border: 0;
    &:hover {
      background: var(--hover);
    }
  }
}
.transition-title,
.transition-caption,
.transition-value > div {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.transition-title {
  flex: 1 1 40%;
  font-weight: 600;
}
.transition-caption {
  flex: 0 1 auto;
  font-size: 11px;
  color: var(--text-weak);
  &.has-error {
    color: var(--danger-text);
  }
}
.transition-values {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 5px;
}
.transition-value {
  line-height: 17px;
  padding-left: 8px;
  border-left: 2px solid var(--border-strong);
  &.is-marked {
    border-color: var(--warning-text);
    strong {
      color: color-mix(in srgb, var(--warning-text) 70%, var(--text));
    }
  }
  strong {
    font-weight: 600;
    margin-left: 4px;
  }
}
.transition-advice {
  font-size: 11px;
  color: var(--text-weak);
}
</style>
