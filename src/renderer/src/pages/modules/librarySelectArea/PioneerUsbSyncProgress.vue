<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import type { UsbInspectionProgress } from '@shared/pioneerUsbSync'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ progress: UsbInspectionProgress; saving: boolean }>()
const label = computed(() =>
  t(
    props.progress.stage === 'saving'
      ? 'pioneerUsb.saving'
      : 'pioneerUsb.inspection.' + props.progress.stage
  )
)
const files = computed(() =>
  'total' in props.progress && props.progress.total > 0 ? props.progress : undefined
)
const percent = computed(
  () => files.value && Math.floor((files.value.completed * 100) / files.value.total)
)
const started = performance.now()
const elapsed = ref(0)
const timer = window.setInterval(() => {
  elapsed.value = Math.floor((performance.now() - started) / 1000)
}, 1000)
onUnmounted(() => window.clearInterval(timer))
const time = computed(() =>
  [Math.floor(elapsed.value / 60), elapsed.value % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
)
</script>
<template>
  <div class="inspection">
    <div class="row">
      <span role="status">{{ label }}</span>
      <strong v-if="files">{{ percent }}%</strong>
    </div>
    <div
      class="track"
      role="progressbar"
      :aria-label="label"
      :aria-valuenow="percent"
      aria-valuemin="0"
      aria-valuemax="100"
    >
      <div
        class="fill"
        :class="{ waiting: !files }"
        :style="files ? { width: percent + '%' } : undefined"
      ></div>
    </div>
    <div class="row details">
      <span v-if="files">{{
        t('pioneerUsb.inspection.count', {
          done: files.completed.toLocaleString(),
          total: files.total.toLocaleString()
        })
      }}</span>
      <span v-if="saving" class="stay">{{ t('pioneerUsb.inspection.stay') }}</span>
      <span class="elapsed">{{ t('pioneerUsb.inspection.elapsed', { time }) }}</span>
    </div>
  </div>
</template>
<style scoped lang="scss">
.inspection {
  font-variant-numeric: tabular-nums;
}
.row {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}
.track {
  overflow: hidden;
  margin: 6px 0;
  height: 4px;
  background: var(--border-strong);
}
.fill {
  height: 100%;
  background: var(--accent);
}
.waiting {
  width: 32%;
  animation: scan 1.4s ease-in-out infinite;
}
@keyframes scan {
  from {
    transform: translateX(-100%);
  }
  to {
    transform: translateX(313%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .waiting {
    animation: none;
  }
}
.details {
  color: var(--text-weak);
  font-size: 12px;
}
.elapsed {
  margin-left: auto;
}
</style>
