<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  deck: 'top' | 'bottom'
  playing: boolean
  decoding?: boolean
  pendingPlay?: boolean
  pendingCue?: boolean
  cueActive?: boolean
  disabled?: boolean
  showCue?: boolean
}>()

const emit = defineEmits<{
  (event: 'cue-pointer-down', pointerEvent: PointerEvent): void
  (event: 'cue-click'): void
  (event: 'cue-hotkey', active: boolean): void
  (event: 'play-toggle'): void
}>()

let cueKeyHeld = false

const handlePlayPointerDown = (event: PointerEvent) => {
  if (props.disabled || event.button !== 0 || !event.isPrimary) return
  emit('play-toggle')
}

const handlePlayClick = (event: MouseEvent) => {
  // 鼠标和触控已在按下时触发。键盘和辅助技术发出的 click 仍需处理。
  if (!props.disabled && event.detail === 0) emit('play-toggle')
}

const handleCueKeyDown = (event: KeyboardEvent) => {
  if (
    props.disabled ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  )
    return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat || cueKeyHeld) return
  cueKeyHeld = true
  emit('cue-hotkey', true)
}

const handleCueKeyUp = () => {
  if (!cueKeyHeld) return
  cueKeyHeld = false
  emit('cue-hotkey', false)
}

watch(
  () => [props.disabled, props.showCue],
  ([disabled, showCue]) => {
    if (disabled || showCue === false) handleCueKeyUp()
  }
)

onMounted(() => {
  window.addEventListener('blur', handleCueKeyUp)
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', handleCueKeyUp)
  handleCueKeyUp()
})
</script>

<template>
  <div class="deck-controls">
    <bubbleBoxTrigger
      v-if="props.showCue !== false"
      tag="button"
      wrapper-tag="span"
      :title="t('shortcuts.horizontalCue')"
      :shortcut="props.deck === 'bottom' ? 'Shift+C' : 'C'"
      type="button"
      class="deck-button deck-button--cue"
      data-native-space-activation
      :aria-label="t('shortcuts.horizontalCue')"
      :aria-pressed="Boolean(props.cueActive)"
      :class="{
        'is-active': props.cueActive,
        'is-pending': props.pendingCue,
        'is-decoding': props.decoding
      }"
      :disabled="props.disabled"
      @pointerdown="emit('cue-pointer-down', $event)"
      @click="emit('cue-click')"
      @keydown.enter="handleCueKeyDown"
      @keydown.space="handleCueKeyDown"
      @keyup.enter="handleCueKeyUp"
      @keyup.space="handleCueKeyUp"
      @blur="handleCueKeyUp"
    >
      CUE
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      :title="t(props.playing ? 'player.pause' : 'player.play')"
      :shortcut="props.deck === 'bottom' ? 'Shift+Space' : 'Space'"
      type="button"
      class="deck-button deck-button--play"
      :aria-label="t(props.playing ? 'player.pause' : 'player.play')"
      :aria-pressed="props.playing"
      :class="{
        'is-active': props.playing,
        'is-pending': props.pendingPlay,
        'is-decoding': props.decoding
      }"
      :aria-busy="props.pendingPlay ? 'true' : undefined"
      :disabled="props.disabled"
      @pointerdown="handlePlayPointerDown"
      @click="handlePlayClick"
    >
      <svg v-if="props.playing" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <rect x="4.25" y="3.5" width="2.75" height="9"></rect>
        <rect x="9" y="3.5" width="2.75" height="9"></rect>
      </svg>
      <svg v-else viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <polygon points="5,3.5 12.5,8 5,12.5"></polygon>
      </svg>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.deck-controls {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.deck-button {
  width: 36px;
  height: 36px;
  border: 1px solid var(--shell-border, var(--border));
  border-radius: 50%;
  background: var(--bg-elev);
  color: var(--text-weak);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  box-sizing: border-box;
  cursor: pointer;
  outline: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.deck-button:hover:not(:disabled) {
  background: var(--vscode-btn-hover, var(--hover));
  border-color: var(--border-strong, var(--border));
}

.deck-button--cue {
  color: var(--shell-cue-accent, #cca700);
}

.deck-button--cue.is-active {
  border-color: var(--shell-cue-accent, #cca700);
  background: color-mix(in srgb, var(--shell-cue-accent, #cca700) 16%, var(--bg));
  box-shadow: none;
}

.deck-button--play {
  color: var(--shell-play, #89d185);
}

.deck-button--play.is-active {
  border-color: var(--shell-play, #89d185);
  background: color-mix(in srgb, var(--shell-play, #89d185) 16%, var(--bg));
  box-shadow: none;
}

.deck-button--play.is-pending {
  cursor: wait;
  animation: deck-play-pending-pulse 0.72s ease-in-out infinite;
}

.deck-button--play.is-pending svg {
  animation: deck-play-pending-icon 0.72s ease-in-out infinite;
}

.deck-button.is-pending {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--shell-border, var(--border)));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 18%, transparent);
}

.deck-button.is-decoding {
  opacity: 0.82;
}

.deck-button:disabled {
  cursor: not-allowed;
  opacity: 0.38;
}

.deck-button:focus,
.deck-button:focus-visible {
  outline: none;
}

.deck-button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.deck-button svg {
  width: 14px;
  height: 14px;
  fill: currentColor;
}

@keyframes deck-play-pending-pulse {
  0%,
  100% {
    border-color: color-mix(
      in srgb,
      var(--shell-play, #9fd6b3) 42%,
      var(--shell-border, var(--border))
    );
    background: color-mix(in srgb, var(--shell-play, #9fd6b3) 8%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--shell-play, #9fd6b3) 12%, transparent);
  }

  50% {
    border-color: color-mix(
      in srgb,
      var(--shell-play, #9fd6b3) 78%,
      var(--shell-border, var(--border))
    );
    background: color-mix(in srgb, var(--shell-play, #9fd6b3) 18%, transparent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--shell-play, #9fd6b3) 28%, transparent);
  }
}

@keyframes deck-play-pending-icon {
  0%,
  100% {
    opacity: 0.45;
  }

  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .deck-button--play.is-pending,
  .deck-button--play.is-pending svg {
    animation: none;
  }
}

@media (max-width: 1080px) {
  .deck-button {
    width: 34px;
    height: 34px;
  }
}
</style>
