<script setup lang="ts">
import { computed, onMounted, ref, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPitchOffset, MAX_PITCH_SEMITONES } from '@shared/keyDisplay'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
import { useAnchoredPopover } from '@renderer/composables/useAnchoredPopover'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  anchor: HTMLElement
  tool: ReturnType<typeof useMixtapeTrackPitch>
}>()
const emit = defineEmits<{ close: [] }>()
const { tool } = props
const { t } = useI18n()
const shift = computed(() => tool.track.value?.pitchSemitones ?? 0)
const open = ref(false)
const panel = useTemplateRef<HTMLElement>('panel')
const panelStyle = useAnchoredPopover(open, toRef(props, 'anchor'), panel, {
  width: 224,
  maxHeight: () => 220
})

onMounted(() => {
  panel.value?.showPopover()
  open.value = true
})
watch(open, (visible) => {
  if (!visible) emit('close')
})
watch(
  () => panelStyle.value.visibility,
  (visibility) => {
    if (visibility === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
function closeFromKeyboard() {
  open.value = false
  props.anchor.focus({ preventScroll: true })
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="tool.track.value"
      ref="panel"
      popover="auto"
      class="studio-track-pitch-popover"
      :style="panelStyle"
      role="dialog"
      tabindex="-1"
      :aria-label="t('mixtape.trackPitch.title')"
      @toggle="!panel?.matches(':popover-open') && (open = false)"
      @keydown.stop
      @keydown.esc.stop.prevent="closeFromKeyboard"
    >
      <div class="pitch-controls">
        <span class="pitch-title">
          <strong>{{ t('mixtape.trackPitch.title') }}</strong>
          <small>{{ t('mixtape.trackPitch.semitones') }}</small>
        </span>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('mixtape.trackPitch.down')"
          :aria-label="t('mixtape.trackPitch.down')"
          :aria-disabled="tool.busy.value || shift <= -MAX_PITCH_SEMITONES"
          @click="tool.change(shift - 1)"
          >−</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="offset"
          :title="t('mixtape.trackPitch.reset')"
          :aria-label="t('mixtape.trackPitch.reset')"
          :aria-disabled="tool.busy.value || shift === 0"
          @click="tool.change(0)"
          >{{ formatPitchOffset(shift) }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('mixtape.trackPitch.up')"
          :aria-label="t('mixtape.trackPitch.up')"
          :aria-disabled="tool.busy.value || shift >= MAX_PITCH_SEMITONES"
          @click="tool.change(shift + 1)"
          >+</BubbleBoxTrigger
        >
      </div>
      <div class="pitch-keys">
        <strong>{{ tool.keyOf(tool.track.value) || '—' }}</strong>
        <BubbleBoxTrigger
          v-for="neighbor in tool.neighbors.value"
          :key="neighbor.step"
          tag="span"
          :class="{ compatible: neighbor.compatible }"
          :title="
            [
              neighbor.title,
              neighbor.key,
              neighbor.compatible === null
                ? ''
                : t(
                    neighbor.compatible
                      ? 'mixtape.harmonicOrder.compatible'
                      : 'mixtape.harmonicOrder.distant'
                  )
            ]
              .filter(Boolean)
              .join(' · ')
          "
        >
          {{ t(neighbor.step < 0 ? 'mixtape.trackPitch.previous' : 'mixtape.trackPitch.next') }}
          {{ neighbor.key || '—' }}{{ neighbor.compatible ? ' ✓' : '' }}
        </BubbleBoxTrigger>
      </div>
      <p>{{ t('mixtape.trackPitch.hint') }}</p>
    </div>
  </Teleport>
</template>

<style scoped>
.studio-track-pitch-popover {
  position: fixed;
  inset: auto;
  margin: 0;
  box-sizing: border-box;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  color: var(--text);
  font: inherit;
  font-size: 12px;
}
.studio-track-pitch-popover p {
  margin: 7px 0 0;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.45;
}
.pitch-controls,
.pitch-keys {
  display: flex;
  align-items: center;
  gap: 3px;
}
.pitch-title {
  display: flex;
  align-items: baseline;
  gap: 5px;
  flex: 1;
}
.pitch-title small {
  color: var(--text-secondary);
}
.pitch-controls button {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 3px;
  min-width: 21px;
  height: 22px;
  cursor: pointer;
  padding: 0 2px;
}
.pitch-controls button:hover,
.pitch-controls button:focus-visible {
  background: var(--hover);
}
.pitch-controls button:focus-visible {
  outline: 1px solid var(--accent);
}
.pitch-controls button[aria-disabled='true'] {
  color: var(--text-weak);
  cursor: default;
}
.pitch-controls .offset {
  font-variant-numeric: tabular-nums;
}
.pitch-keys {
  gap: 8px;
  min-height: 17px;
  color: var(--text-weak);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pitch-keys strong {
  color: var(--text);
  font-size: 11px;
}
.pitch-keys .compatible {
  color: var(--text);
}
</style>
