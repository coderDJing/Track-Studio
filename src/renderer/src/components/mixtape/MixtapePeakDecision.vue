<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { onMounted, onUnmounted, ref } from 'vue'
const props = defineProps<{ peak: number; sec: number }>()
const emit = defineEmits<{ choose: [action: 'seek' | 'limit' | 'cancel' | 'export'] }>()
const { t } = useI18n()
const focus = ref<HTMLButtonElement>()
const stamp = Math.floor(props.sec / 60) + ':' + (props.sec % 60).toFixed(3).padStart(6, '0')
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopImmediatePropagation()
    emit('choose', 'cancel')
  }
}
onMounted(() => {
  focus.value?.focus()
  window.addEventListener('keydown', key, true)
})
onUnmounted(() => window.removeEventListener('keydown', key, true))
</script>
<template>
  <div
    class="dialog dialog-visible"
    role="dialog"
    aria-modal="true"
    :aria-label="t('mixtape.peak.title')"
  >
    <div class="inner peak-panel">
      <div class="dialog-title">{{ t('mixtape.peak.title') }}</div>
      <p>
        {{ t('mixtape.peak.detail', { db: (20 * Math.log10(peak)).toFixed(2) }) }}
        <button ref="focus" class="jump" type="button" @click="emit('choose', 'seek')">
          {{ stamp }} ↗
        </button>
      </p>
      <div class="dialog-footer">
        <button type="button" @click="emit('choose', 'cancel')">{{ t('common.cancel') }}</button>
        <button type="button" @click="emit('choose', 'export')">
          {{ t('mixtape.peak.keep') }}
        </button>
        <button type="button" @click="emit('choose', 'limit')">
          {{ t('mixtape.peak.limit') }}
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.peak-panel {
  width: min(440px, 90vw);
  background: var(--bg-elev);
  color: var(--text);
}
p {
  padding: 10px 16px;
  line-height: 1.6;
}
button {
  font: inherit;
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  padding: 4px 8px;
  cursor: pointer;
}
button:hover,
.jump {
  color: var(--accent);
}
.jump {
  font-variant-numeric: tabular-nums;
}
</style>
