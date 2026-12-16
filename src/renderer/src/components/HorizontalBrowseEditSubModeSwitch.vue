<script setup lang="ts">
import { useTemplateRef } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  mode: 'audio' | 'grid'
  disabled?: boolean
  audioDisabled?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:mode', value: 'audio' | 'grid'): void
}>()

const tablistRef = useTemplateRef<HTMLElement>('tablistRef')

const handleTablistKeydown = (event: KeyboardEvent) => {
  if (props.disabled || event.isComposing || event.keyCode === 229 || event.repeat) return
  if (
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  const enabledModes: Array<'audio' | 'grid'> = props.audioDisabled ? ['grid'] : ['audio', 'grid']
  if (enabledModes.length <= 1) return
  let nextMode: 'audio' | 'grid'
  if (event.key === 'Home') nextMode = enabledModes[0]
  else if (event.key === 'End') nextMode = enabledModes[enabledModes.length - 1]
  else nextMode = props.mode === 'audio' ? 'grid' : 'audio'
  if (nextMode !== props.mode) emit('update:mode', nextMode)
  tablistRef.value
    ?.querySelector<HTMLButtonElement>(`button[data-mode="${nextMode}"]:not(:disabled)`)
    ?.focus({ preventScroll: true })
}
</script>

<template>
  <div
    ref="tablistRef"
    class="edit-submode"
    role="tablist"
    data-native-space-activation
    :aria-label="t('audioEdit.audioMode')"
    @keydown="handleTablistKeydown"
  >
    <bubbleBoxTrigger
      wrapper-tag="span"
      wrapper-class="edit-submode__anchor"
      tag="button"
      type="button"
      role="tab"
      data-mode="audio"
      class="edit-submode__button"
      :class="{ 'is-active': mode === 'audio' }"
      :tabindex="disabled || audioDisabled ? -1 : mode === 'audio' ? 0 : -1"
      :disabled="disabled || audioDisabled"
      :title="t(audioDisabled ? 'pioneerUsb.grid.audioDisabled' : 'audioEdit.audioMode')"
      :aria-label="t('audioEdit.audioMode')"
      :aria-selected="mode === 'audio'"
      @click="emit('update:mode', 'audio')"
    >
      {{ t('audioEdit.audioModeShort') }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      wrapper-tag="span"
      wrapper-class="edit-submode__anchor"
      tag="button"
      type="button"
      role="tab"
      data-mode="grid"
      class="edit-submode__button"
      :class="{ 'is-active': mode === 'grid' }"
      :tabindex="disabled ? -1 : mode === 'grid' || audioDisabled ? 0 : -1"
      :disabled="disabled"
      :title="t('audioEdit.gridMode')"
      :aria-label="t('audioEdit.gridMode')"
      :aria-selected="mode === 'grid'"
      @click="emit('update:mode', 'grid')"
    >
      {{ t('audioEdit.gridModeShort') }}
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.edit-submode {
  display: inline-flex;
  align-items: stretch;
  flex: 0 0 auto;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 3px;
  overflow: hidden;
  background: var(--bg-elev);
}

.edit-submode__anchor {
  display: inline-flex;
  height: 100%;
}

.edit-submode__anchor + .edit-submode__anchor {
  border-left: 1px solid var(--border);
}

.edit-submode__button {
  height: 100%;
  min-width: 36px;
  padding: 0 8px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-weak);
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  cursor: pointer;
}

.edit-submode__button.is-active {
  color: var(--shell-active-control-text, #fff);
  background: var(--shell-active-control-bg, var(--accent));
}

.edit-submode__button:hover:not(:disabled):not(.is-active) {
  color: var(--text);
  background: var(--hover);
}

.edit-submode__button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.edit-submode__button.is-active:focus-visible {
  outline: 2px solid var(--shell-active-control-text, #ffffff);
  outline-offset: -3px;
}

.edit-submode__button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
</style>
