<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseSelect from '../BaseSelect.vue'
import WindowVolumeDial from '../WindowVolumeDial.vue'
import type { useMixtapePreviewOutput } from '@renderer/composables/mixtape/useMixtapePreviewOutput'
const props = defineProps<{ route: ReturnType<typeof useMixtapePreviewOutput> }>()
const { t } = useI18n()
const savedPreMuteVol = ref(0.8)
function onRouteWheel(event: WheelEvent) {
  const list = props.route.options.value.filter((opt) => !opt.disabled)
  if (list.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const cur = props.route.device.value.id
  const idx = list.findIndex((opt) => opt.value === cur)
  const next =
    list[Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1)))]
  if (next && next.value !== cur) props.route.choose(String(next.value ?? ''))
}
function onRouteKeydown(event: KeyboardEvent) {
  if (!props.route.device.value.id || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === '0' || event.key === 'Home' || event.code === 'KeyR') {
    event.preventDefault()
    event.stopPropagation()
    props.route.setVolume(0.8)
  } else if (!event.shiftKey && event.code === 'KeyM') {
    event.preventDefault()
    event.stopPropagation()
    if (props.route.volume.value > 0.005) {
      savedPreMuteVol.value = props.route.volume.value
      props.route.setVolume(0)
    } else {
      props.route.setVolume(savedPreMuteVol.value || 0.8)
    }
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    const next = Math.max(
      0,
      Math.min(
        1,
        Number((props.route.volume.value + (event.key === 'PageUp' ? 0.1 : -0.1)).toFixed(2))
      )
    )
    props.route.setVolume(next)
  }
}
</script>
<template>
  <div class="preview-route" @keydown="onRouteKeydown">
    <span>{{ t('mixtape.orderAudition.output') }}</span>
    <div @wheel.prevent="onRouteWheel">
      <BaseSelect
        id="mixtape-preview-output"
        width="148px"
        :aria-label="t('mixtape.orderAudition.output')"
        :options="route.options.value"
        :model-value="route.device.value.id"
        @change="route.choose"
      />
    </div>
    <WindowVolumeDial
      v-if="route.device.value.id"
      :size="22"
      :label="t('mixtape.orderAudition.cueVolume')"
      :model-value="route.volume.value"
      @update:model-value="route.setVolume"
      @dblclick.stop="route.setVolume(0.8)"
    />
  </div>
</template>
<style scoped>
.preview-route {
  margin-inline-end: auto;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-weak);
}
</style>
