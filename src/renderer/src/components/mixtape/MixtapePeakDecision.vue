<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { formatPeakTimestamp, summarizeExportPeakTrim } from '@shared/mixtapeStudioExport'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ peak: number; sec: number }>()
const emit = defineEmits<{ choose: [action: 'seek' | 'limit' | 'cancel' | 'export'] }>()
const { t } = useI18n()
const panelRef = ref<HTMLElement>()
const summary = computed(() => summarizeExportPeakTrim(props.peak))
const stamp = computed(() => formatPeakTimestamp(props.sec))
function key(e: KeyboardEvent) {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopImmediatePropagation()
    emit('choose', 'cancel')
    return
  }
  if (!e.repeat && (e.key === 'l' || e.key === 'L' || e.key === '1')) {
    e.preventDefault()
    e.stopImmediatePropagation()
    emit('choose', 'limit')
    return
  }
  if (!e.repeat && (e.key === 'k' || e.key === 'K' || e.key === '2')) {
    e.preventDefault()
    e.stopImmediatePropagation()
    emit('choose', 'export')
    return
  }
  if (!e.repeat && (e.key === 'j' || e.key === 'J' || e.key === '3')) {
    e.preventDefault()
    e.stopImmediatePropagation()
    emit('choose', 'seek')
    return
  }
  if (
    e.key === 'ArrowLeft' ||
    e.key === 'ArrowRight' ||
    e.key === 'ArrowUp' ||
    e.key === 'ArrowDown' ||
    e.code === 'BracketLeft' ||
    e.code === 'BracketRight' ||
    e.key === '[' ||
    e.key === ']' ||
    e.key === 'Home' ||
    e.key === 'End'
  ) {
    const buttons = Array.from(panelRef.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    if (!buttons.length) return
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
    e.preventDefault()
    e.stopImmediatePropagation()
    const forward =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.code === 'BracketRight' || e.key === ']'
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : (idx + (forward ? 1 : -1) + buttons.length) % buttons.length
    buttons[next]?.focus()
  }
}
onMounted(() => {
  panelRef.value?.querySelector<HTMLButtonElement>('button.is-primary')?.focus()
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
    @click.self="emit('choose', 'cancel')"
  >
    <div ref="panelRef" class="inner peak-panel">
      <div class="dialog-title">{{ t('mixtape.peak.title') }}</div>
      <p>
        {{ t('mixtape.peak.detail', { db: summary.formattedPeakDb }) }}
        <span class="peak-meta">
          <BubbleBoxTrigger
            tag="button"
            class="jump"
            type="button"
            :title="t('mixtape.peak.jumpHint')"
            shortcut="J"
            @click="emit('choose', 'seek')"
          >
            {{ stamp }} ↗
          </BubbleBoxTrigger>
          <span class="trim-badge" data-peak-trim>{{
            t('mixtape.peak.recommendedTrim', { trim: summary.formattedTrimDb })
          }}</span>
        </span>
      </p>
      <div class="dialog-footer">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('common.cancel')"
          shortcut="Esc"
          @click="emit('choose', 'cancel')"
          >{{ t('common.cancel') }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          :title="t('mixtape.peak.keep')"
          shortcut="K"
          @click="emit('choose', 'export')"
        >
          {{ t('mixtape.peak.keep') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="is-primary"
          :title="t('mixtape.peak.enable')"
          shortcut="L"
          @click="emit('choose', 'limit')"
        >
          {{ t('mixtape.peak.limit') }}
        </BubbleBoxTrigger>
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
.peak-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.trim-badge {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--studio-amber) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
  color: var(--studio-amber);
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
button:focus-visible {
  outline: 1px solid var(--focus-border, var(--accent));
  outline-offset: 1px;
}
button.is-primary {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg-elev));
  color: var(--text);
  font-weight: 600;
}
button.is-primary:hover {
  background: color-mix(in srgb, var(--accent) 24%, var(--bg-elev));
}
.jump {
  font-variant-numeric: tabular-nums;
}
</style>
