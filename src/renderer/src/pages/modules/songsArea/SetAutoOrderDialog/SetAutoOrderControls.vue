<script setup lang="ts">
import { computed } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import {
  SET_AUTO_ORDER_MODES,
  SET_AUTO_ORDER_PRIORITIES,
  type SetAutoOrderHarmonyOption,
  type SetAutoOrderMode,
  type SetAutoOrderPriority
} from '@shared/setAutoOrder'
import { stepSetAutoOrderMode, stepSetAutoOrderPriority } from './setAutoOrderInteraction'

const props = defineProps<{
  playlistName: string
  mode: SetAutoOrderMode
  priority: SetAutoOrderPriority
  keepFirst: boolean
  keepLast: boolean
  harmonyMode: SetAutoOrderHarmonyOption
  disabled: boolean
}>()

const emit = defineEmits<{
  chooseMode: [mode: SetAutoOrderMode]
  choosePriority: [priority: SetAutoOrderPriority]
  chooseKeepFirst: [keepFirst: boolean]
  chooseKeepLast: [keepLast: boolean]
  chooseHarmonyMode: [harmonyMode: HarmonyMode]
}>()

const HARMONY_MODES: readonly HarmonyMode[] = ['fuzzy', 'mood']

const effectiveHarmonyMode = computed<HarmonyMode>(() => {
  if (props.harmonyMode === 'fuzzy' || props.harmonyMode === 'mood') return props.harmonyMode
  return props.mode === 'steady' || props.mode === 'lower' ? 'fuzzy' : 'mood'
})

function resolveWheelStep(event: WheelEvent): -1 | 1 | 0 {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return 0
  return delta > 0 ? 1 : -1
}

function onModesWheel(event: WheelEvent) {
  if (props.disabled) return
  const step = resolveWheelStep(event)
  if (step) emit('chooseMode', stepSetAutoOrderMode(props.mode, step))
}

function onPrioritiesWheel(event: WheelEvent) {
  if (props.disabled) return
  const step = resolveWheelStep(event)
  if (step) emit('choosePriority', stepSetAutoOrderPriority(props.priority, step))
}

function onHarmonyWheel(event: WheelEvent) {
  if (props.disabled) return
  const step = resolveWheelStep(event)
  if (step) emit('chooseHarmonyMode', step > 0 ? 'mood' : 'fuzzy')
}
</script>

<template>
  <div class="set-auto-order-controls">
    <div class="set-auto-order-controls-row">
      <bubbleBoxTrigger
        class="set-auto-order-playlist ellipsis"
        :title="playlistName"
        only-when-overflow
      >
        {{ playlistName }}
      </bubbleBoxTrigger>
      <div class="set-auto-order-setting">
        <span id="set-auto-order-energy-label">{{ t('playlist.setAutoOrderEnergy') }}</span>
        <div
          class="set-auto-order-segmented"
          role="group"
          aria-labelledby="set-auto-order-energy-label"
          @wheel.prevent="onModesWheel"
        >
          <bubbleBoxTrigger
            v-for="option in SET_AUTO_ORDER_MODES"
            :key="option"
            tag="button"
            wrapper-tag="span"
            type="button"
            :data-order-mode="option"
            :aria-pressed="mode === option"
            :disabled="disabled"
            :title="t(`playlist.setAutoOrderModeHints.${option}`)"
            @click="emit('chooseMode', option)"
          >
            {{ t(`playlist.setAutoOrderModes.${option}`) }}
          </bubbleBoxTrigger>
        </div>
        <div
          class="set-auto-order-segmented"
          role="group"
          :aria-label="t('mixtape.studio.harmonyMode')"
          @wheel.prevent="onHarmonyWheel"
        >
          <bubbleBoxTrigger
            v-for="option in HARMONY_MODES"
            :key="option"
            tag="button"
            wrapper-tag="span"
            type="button"
            :data-harmony-mode="option"
            :aria-pressed="effectiveHarmonyMode === option"
            :disabled="disabled"
            :title="t(`mixtape.studio.harmonyHint_${option}`)"
            @click="emit('chooseHarmonyMode', option)"
          >
            {{ t(`mixtape.studio.harmony_${option}`) }}
          </bubbleBoxTrigger>
        </div>
      </div>
    </div>

    <div class="set-auto-order-controls-row set-auto-order-controls-row--secondary">
      <div class="set-auto-order-setting">
        <span id="set-auto-order-priority-label">{{
          t('playlist.setAutoOrderPriorityLabel')
        }}</span>
        <div
          class="set-auto-order-segmented"
          role="group"
          aria-labelledby="set-auto-order-priority-label"
          @wheel.prevent="onPrioritiesWheel"
        >
          <bubbleBoxTrigger
            v-for="preset in SET_AUTO_ORDER_PRIORITIES"
            :key="preset"
            tag="button"
            wrapper-tag="span"
            type="button"
            :data-order-priority="preset"
            :aria-pressed="priority === preset"
            :disabled="disabled"
            :title="t(`playlist.setAutoOrderPriorityHints.${preset}`)"
            @click="emit('choosePriority', preset)"
          >
            {{ t(`playlist.setAutoOrderPriorities.${preset}`) }}
          </bubbleBoxTrigger>
        </div>
      </div>

      <bubbleBoxTrigger
        tag="div"
        class="set-auto-order-keep-last"
        :title="t('playlist.setAutoOrderKeepFirstHint')"
      >
        <singleCheckbox
          :model-value="keepFirst"
          :disabled="disabled"
          size="compact"
          @update:model-value="emit('chooseKeepFirst', $event)"
        >
          {{ t('playlist.setAutoOrderKeepFirst') }}
        </singleCheckbox>
      </bubbleBoxTrigger>

      <bubbleBoxTrigger
        tag="div"
        class="set-auto-order-keep-last"
        :title="t('playlist.setAutoOrderKeepLastHint')"
      >
        <singleCheckbox
          :model-value="keepLast"
          :disabled="disabled"
          size="compact"
          @update:model-value="emit('chooseKeepLast', $event)"
        >
          {{ t('playlist.setAutoOrderKeepLast') }}
        </singleCheckbox>
      </bubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.set-auto-order-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.set-auto-order-controls-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}

.set-auto-order-controls-row--secondary {
  justify-content: flex-end;
  gap: 8px 16px;
}

.set-auto-order-playlist {
  flex: 1 1 120px;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
}

.ellipsis {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.set-auto-order-setting {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-weak);
}

.set-auto-order-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);

  :deep(button) {
    padding: 0 9px;
    border: 1px solid transparent;
    border-radius: 4px;
    color: inherit;
    background: transparent;
    font: inherit;
    line-height: 22px;
    text-align: center;
    white-space: nowrap;
    cursor: pointer;
  }

  :deep(button:enabled:hover) {
    color: var(--text);
    background: var(--hover);
  }

  :deep(button[aria-pressed='true']) {
    color: var(--text);
    font-weight: 600;
    border-color: color-mix(in srgb, var(--accent) 54%, var(--border));
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  }

  :deep(button:focus-visible) {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  :deep(button:disabled) {
    opacity: 0.6;
    cursor: default;
  }
}

.set-auto-order-keep-last {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  white-space: nowrap;
}
</style>
