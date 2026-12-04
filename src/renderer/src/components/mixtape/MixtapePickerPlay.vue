<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useOrderTrackPreview } from '@renderer/composables/mixtape/useOrderTrackPreview'
const props = defineProps<{
  row: { id: string; title: string }
  preview: ReturnType<typeof useOrderTrackPreview>
}>()
const emit = defineEmits<{ toggle: [] }>()
const { t } = useI18n()
const active = computed(
  () => props.preview.activeId.value === props.row.id && !props.preview.activePitch.value
)
const label = computed(() => {
  const key = !active.value ? 'start' : props.preview.loading.value ? 'cancel' : 'stop'
  return t('mixtape.orderAudition.' + key, { title: props.row.title })
})
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="order-preview"
    draggable="true"
    :title="label"
    :aria-label="label"
    :aria-pressed="active"
    :class="{
      'is-loading': active && preview.loading.value
    }"
    @pointerdown.stop
    @mousedown.stop
    @dragstart.stop.prevent
    @keydown.space.stop
    @keyup.space.stop
    @keydown.enter.stop
    @click.stop="emit('toggle')"
  >
    <span v-if="active" class="stop-icon" aria-hidden="true"></span>
    <svg v-else class="play-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 5.5l12 6.5-12 6.5V5.5z" />
    </svg>
  </BubbleBoxTrigger>
</template>
<style scoped>
.order-preview {
  border: 0;
  background: transparent;
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  vertical-align: middle;
  width: 22px;
  height: 22px;
  margin: -3px 4px -3px 0;
  padding: 0;
  border-radius: 3px;
  color: var(--text-weak);
}
.order-preview:hover,
.order-preview:focus-visible,
.order-preview[aria-pressed='true'] {
  color: var(--accent);
  background: var(--hover);
  box-shadow: none;
}
.play-icon {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
}
.stop-icon {
  width: 9px;
  height: 9px;
  background: currentColor;
  border-radius: 1px;
}
.is-loading .stop-icon {
  background: transparent;
  border: 1px dashed currentColor;
}
</style>
