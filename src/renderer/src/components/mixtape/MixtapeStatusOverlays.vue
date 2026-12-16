<script setup lang="ts">
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { useMixtapeTransportToast } from '@renderer/composables/mixtape/useMixtapeTransportToast'
defineProps<{
  mix: Pick<
    ReturnType<typeof useMixtape>,
    | 'mixtapeDropOverlayVisible'
    | 'mixtapeDropBusy'
    | 'mixtapeDropOverlayTitle'
    | 'mixtapeDropOverlayHint'
  >
  toast: ReturnType<typeof useMixtapeTransportToast>
}>()
</script>
<template>
  <Transition name="mixtape-drop-overlay">
    <div
      v-if="mix.mixtapeDropOverlayVisible.value"
      class="mixtape-drop-overlay"
      :class="{ 'is-busy': mix.mixtapeDropBusy.value }"
    >
      <div class="mixtape-drop-overlay__panel">
        <div class="mixtape-drop-overlay__title">{{ mix.mixtapeDropOverlayTitle.value }}</div>
        <div class="mixtape-drop-overlay__hint">{{ mix.mixtapeDropOverlayHint.value }}</div>
      </div>
    </div>
  </Transition>
  <Transition name="mixtape-transport-toast">
    <div
      v-if="toast.transportToastVisible.value"
      class="mixtape-transport-toast"
      :role="toast.transportToastPriority.value === 'assertive' ? 'alert' : 'status'"
      :aria-live="toast.transportToastPriority.value"
      @click="toast.dismissTransportToast()"
    >
      <div class="mixtape-transport-toast__message">{{ toast.transportToastMessage.value }}</div>
    </div>
  </Transition>
</template>
<style scoped>
.mixtape-drop-overlay {
  position: absolute;
  inset: 35px 0 0;
  z-index: var(--z-dialog);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  background: var(--mixtape-drop-overlay-bg);
}

.mixtape-drop-overlay__panel {
  min-width: 280px;
  max-width: min(460px, calc(100vw - 48px));
  padding: 18px 22px;
  border: 1px solid var(--mixtape-surface-overlay-border);
  border-radius: 8px;
  background: var(--mixtape-surface-overlay);
  box-shadow: 0 18px 42px var(--mixtape-surface-overlay-shadow);
  color: var(--mixtape-surface-overlay-text);
  text-align: center;
}

.mixtape-drop-overlay__title {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}

.mixtape-drop-overlay__hint {
  margin-top: 6px;
  color: var(--mixtape-surface-overlay-subtext);
  font-size: 13px;
  line-height: 1.45;
}

.mixtape-drop-overlay-enter-active,
.mixtape-drop-overlay-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.14s ease;
}

.mixtape-drop-overlay-enter-from,
.mixtape-drop-overlay-leave-to {
  opacity: 0;
  transform: scale(0.985);
}

.mixtape-transport-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: var(--z-dialog-raised);
  width: min(360px, calc(100vw - 32px));
  box-sizing: border-box;
  padding: 11px 13px;
  border: 1px solid var(--mixtape-mask-card-error-border);
  border-radius: 8px;
  background: var(--mixtape-mask-card-error-bg);
  color: var(--text);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(10px);
  pointer-events: auto;
  cursor: pointer;
}

.mixtape-transport-toast[role='status'] {
  background: var(--bg-elev);
  border-color: var(--border);
  border-inline-start: 3px solid var(--accent);
}
.mixtape-transport-toast__message {
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.mixtape-transport-toast-enter-active,
.mixtape-transport-toast-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.mixtape-transport-toast-enter-from,
.mixtape-transport-toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
