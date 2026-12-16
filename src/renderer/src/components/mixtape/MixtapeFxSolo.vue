<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
defineProps<{ name: string; active: boolean; disabled: boolean }>()
const emit = defineEmits<{ hold: []; release: [] }>()
const { t } = useI18n()
const held = ref(false)
function begin() {
  if (!held.value) {
    held.value = true
    emit('hold')
  }
}
let heldKey = ''
function repeat(e: KeyboardEvent) {
  if (held.value && e.key === 'Escape') {
    e.preventDefault()
    e.stopImmediatePropagation()
    end()
    return
  }
  if (heldKey && e.key === heldKey) {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
}
function keyUp(e: KeyboardEvent) {
  if (heldKey && e.key === heldKey) {
    e.preventDefault()
    e.stopImmediatePropagation()
    end()
  }
}
function end() {
  heldKey = ''
  if (held.value) {
    held.value = false
    emit('release')
  }
}
function pointer(e: PointerEvent) {
  if (e.button !== 0) return
  e.preventDefault()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  begin()
}
function key(e: KeyboardEvent) {
  if (e.key !== ' ' && e.key !== 'Enter' && e.key !== 's' && e.key !== 'S') return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  e.stopPropagation()
  if (e.type === 'keyup') end()
  else if (!e.repeat) {
    heldKey = e.key
    begin()
  }
}
onMounted(() => {
  window.addEventListener('keydown', repeat, true)
  window.addEventListener('keyup', keyUp, true)
  window.addEventListener('blur', end)
})
onUnmounted(() => {
  window.removeEventListener('keydown', repeat, true)
  window.removeEventListener('keyup', keyUp, true)
  window.removeEventListener('blur', end)
  end()
})
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    wrapper-tag="span"
    class="fx-solo"
    type="button"
    :aria-pressed="active"
    :disabled="disabled"
    :title="t('mixtape.studio.handoff.solo', { effect: name })"
    :aria-label="t('mixtape.studio.handoff.solo', { effect: name })"
    @pointerdown="pointer"
    @pointerup="end"
    @pointercancel="end"
    @lostpointercapture="end"
    @keydown="key"
    @keyup="key"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2 10V8a6 6 0 0 1 12 0v2M2 9h3v5H3l-1-1zm12 0h-3v5h2l1-1z" />
    </svg>
  </BubbleBoxTrigger>
</template>
<style scoped>
.fx-solo {
  touch-action: none;
  display: inline-grid;
  place-items: center;
  padding: 0 4px;
  color: var(--text-secondary);
  cursor: pointer;
}
.fx-solo[aria-pressed='true'] {
  color: var(--studio-amber);
  background: var(--bg-elev);
}
svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
</style>
