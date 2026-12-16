<script setup lang="ts">
import { shortcutMainKey, shortcutModifiers } from '@renderer/utils/shortcutKeyboardEvent'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { v4 as uuidV4 } from 'uuid'
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { PlayerGlobalShortcutAction } from 'src/types/globals'
import {
  DEFAULT_PLAYER_GLOBAL_SHORTCUTS,
  findGlobalShortcutConflict,
  formatSeekPercentModifierSettingValue,
  parseSeekPercentModifierInput,
  sanitizePlayerGlobalShortcuts,
  validateGlobalAccelerator,
  type GlobalShortcutSlot,
  type ShortcutChangeResult
} from '@shared/playerGlobalShortcuts'
import { useShortcutDialogControls } from '@renderer/composables/useShortcutDialogControls'

const props = withDefaults(
  defineProps<{
    actionKey?: PlayerGlobalShortcutAction
    mode?: 'action' | 'seekPercentModifier'
    confirmCallback: () => void
    cancelCallback: () => void
  }>(),
  {
    mode: 'action'
  }
)

const runtime = useRuntimeStore()
const initialShortcuts = sanitizePlayerGlobalShortcuts(runtime.setting.playerGlobalShortcuts)

const uuid = uuidV4()
const isModifierMode = props.mode === 'seekPercentModifier'
const shortcutValue = ref(
  isModifierMode
    ? initialShortcuts.seekPercentModifier
    : props.actionKey
      ? initialShortcuts[props.actionKey]
      : ''
)
const transientError = ref('')

const defaultShortcutValue = computed(() =>
  isModifierMode
    ? DEFAULT_PLAYER_GLOBAL_SHORTCUTS.seekPercentModifier
    : props.actionKey
      ? DEFAULT_PLAYER_GLOBAL_SHORTCUTS[props.actionKey]
      : ''
)

const actionLabelMap: Record<PlayerGlobalShortcutAction, string> = {
  togglePlayPause: t('player.playPause'),
  fastForward: t('player.fastForward'),
  fastBackward: t('player.fastBackward'),
  nextSong: t('player.next'),
  previousSong: t('player.previous')
}

const slotLabelKey: Record<GlobalShortcutSlot, string> = {
  globalCallShortcut: 'shortcuts.globalCallShortcut',
  togglePlayPause: 'shortcuts.globalPlayPauseShortcut',
  fastForward: 'shortcuts.globalFastForwardShortcut',
  fastBackward: 'shortcuts.globalFastBackwardShortcut',
  nextSong: 'shortcuts.globalNextShortcut',
  previousSong: 'shortcuts.globalPreviousShortcut',
  seekPercentModifier: 'shortcuts.globalSeekPercentShortcut'
}

const actionLabel = computed(() => (props.actionKey ? actionLabelMap[props.actionKey] || '' : ''))
const dialogTitle = computed(() =>
  isModifierMode
    ? t('shortcuts.seekPercentModifierPrompt')
    : t('shortcuts.playerShortcutPrompt', { action: actionLabel.value })
)
const previewMainText = computed(() => {
  if (!isModifierMode) return shortcutValue.value
  if (!shortcutValue.value) return t('shortcuts.globalSeekPercentShortcutOff')
  return formatSeekPercentModifierSettingValue(shortcutValue.value) || shortcutValue.value
})
const previewExampleText = computed(() => {
  if (!isModifierMode || !shortcutValue.value) return ''
  const parsed = parseSeekPercentModifierInput(shortcutValue.value)
  if (!parsed.ok || !parsed.modifier) return ''
  return t('shortcuts.seekPercentModifierPreviewExample', { modifier: parsed.modifier })
})

const validationError = computed(() => {
  if (isModifierMode) {
    const parsed = parseSeekPercentModifierInput(shortcutValue.value)
    if (!parsed.ok) return t('shortcuts.seekPercentModifierInvalid')
    if (parsed.modifier) {
      const conflictSlot = findGlobalShortcutConflict({
        candidate: parsed.modifier,
        platform: runtime.setting.platform,
        currentSlot: 'seekPercentModifier',
        globalCallShortcut: runtime.setting.globalCallShortcut,
        playerGlobalShortcuts: runtime.setting.playerGlobalShortcuts
      })
      if (conflictSlot) {
        return t('shortcuts.shortcutInAppConflict', { target: t(slotLabelKey[conflictSlot]) })
      }
    }
    return ''
  }

  const result = validateGlobalAccelerator(shortcutValue.value)
  if (!result.ok) {
    if (result.reason === 'shiftOnly') return t('shortcuts.globalShortcutShiftOnlyInvalid')
    return t('shortcuts.globalShortcutRequireModifier')
  }
  if (props.actionKey) {
    const conflictSlot = findGlobalShortcutConflict({
      candidate: shortcutValue.value,
      platform: runtime.setting.platform,
      currentSlot: props.actionKey,
      globalCallShortcut: runtime.setting.globalCallShortcut,
      playerGlobalShortcuts: runtime.setting.playerGlobalShortcuts
    })
    if (conflictSlot) {
      return t('shortcuts.shortcutInAppConflict', { target: t(slotLabelKey[conflictSlot]) })
    }
  }
  return ''
})

const displayError = computed(() => validationError.value || transientError.value)
const canSave = computed(() => !validationError.value)

async function submit(): Promise<ShortcutChangeResult> {
  if (isModifierMode) {
    const parsed = parseSeekPercentModifierInput(shortcutValue.value)
    if (!parsed.ok) return { success: false, reason: 'invalid' }
    const result: ShortcutChangeResult = await window.electron.ipcRenderer.invoke(
      'playerGlobalShortcut:updateSeekPercentModifier',
      { modifier: parsed.modifier }
    )
    if (result.success) {
      runtime.setting.playerGlobalShortcuts.seekPercentModifier = parsed.modifier
    }
    return result
  }
  const action = props.actionKey
  const accelerator = shortcutValue.value
  if (!action || !validateGlobalAccelerator(accelerator).ok) {
    return { success: false, reason: 'invalid' }
  }
  const result: ShortcutChangeResult = await window.electron.ipcRenderer.invoke(
    'playerGlobalShortcut:update',
    { action, accelerator }
  )
  if (result.success) runtime.setting.playerGlobalShortcuts[action] = accelerator
  return result
}

const normalizeKey = (event: KeyboardEvent): string | null => {
  const specialMap: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ' ': 'Space'
  }
  if (specialMap[event.key]) {
    return specialMap[event.key]
  }
  return shortcutMainKey(event)
}

let beforeShift: string | null = null
let shiftPendingAlone = false
const clearModifierCaptureState = () => {
  beforeShift = null
  shiftPendingAlone = false
  transientError.value = ''
}

const handleModifierKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault()
    clearModifierCaptureState()
    shortcutValue.value = ''
    return
  }
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
    shiftPendingAlone = false
    transientError.value = ''
    return
  }
  event.preventDefault()
  if (event.key === 'Meta' || event.metaKey) {
    shiftPendingAlone = false
    transientError.value = t('shortcuts.seekPercentModifierInvalid')
    return
  }
  if (event.key === 'Shift' && !event.ctrlKey && !event.altKey) {
    if (beforeShift === null) beforeShift = shortcutValue.value
    shiftPendingAlone = true
    return
  }
  shiftPendingAlone = false
  const modifiers = shortcutModifiers(event, runtime.setting.platform)
  if (modifiers.length === 0) return
  const raw = modifiers.join('+')
  const parsed = parseSeekPercentModifierInput(raw)
  if (!parsed.ok) {
    transientError.value = t('shortcuts.seekPercentModifierInvalid')
    return
  }
  transientError.value = ''
  shortcutValue.value = parsed.modifier
}

function clearReleasedShift(event: KeyboardEvent) {
  if (event.key === 'Shift') {
    if (shiftPendingAlone) {
      transientError.value = t('shortcuts.seekPercentModifierInvalid')
    }
    shiftPendingAlone = false
    beforeShift = null
  }
}

function captureShortcut(event: KeyboardEvent) {
  if (
    event.key === ' ' &&
    event.target instanceof HTMLButtonElement &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey
  )
    return
  if (isModifierMode) {
    handleModifierKeyDown(event)
    return
  }
  const normalizedKey = normalizeKey(event)
  if (!normalizedKey) {
    return
  }
  event.preventDefault()
  transientError.value = ''
  const modifiers = shortcutModifiers(event, runtime.setting.platform)
  modifiers.push(normalizedKey)
  shortcutValue.value = modifiers.join('+')
}

onMounted(() => {
  window.addEventListener('blur', clearModifierCaptureState)
  window.addEventListener('keyup', clearReleasedShift)
})

onUnmounted(() => {
  window.removeEventListener('blur', clearModifierCaptureState)
  window.removeEventListener('keyup', clearReleasedShift)
})

const {
  dialog: shortcutDialog,
  dialogVisible,
  errorDialogOpen,
  locked,
  saving,
  confirm,
  cancel,
  focusDialog,
  handleKeyDown
} = useShortcutDialogControls({
  scope: uuid,
  modifierMode: isModifierMode,
  canConfirm: () => canSave.value,
  submit,
  onConfirm: props.confirmCallback,
  onCancel: props.cancelCallback,
  capture: captureShortcut,
  beforeTab(event) {
    if (
      isModifierMode &&
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      beforeShift !== null
    ) {
      shortcutValue.value = beforeShift
      beforeShift = null
      shiftPendingAlone = false
      transientError.value = ''
    }
  }
})

function resetToDefault() {
  clearModifierCaptureState()
  shortcutValue.value = defaultShortcutValue.value
  focusDialog()
}

function clearSeekPercentModifier() {
  clearModifierCaptureState()
  shortcutValue.value = ''
  focusDialog()
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="focusDialog"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      :style="{
        width: isModifierMode ? '440px' : '400px',
        minHeight: isModifierMode ? '270px' : '235px',
        display: 'flex',
        flexDirection: 'column'
      }"
      ref="shortcutDialog"
      class="inner"
      role="dialog"
      aria-modal="true"
      :inert="errorDialogOpen"
      :aria-labelledby="uuid"
      tabindex="-1"
      :aria-busy="saving"
      @keydown="handleKeyDown"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>
          {{ dialogTitle }}
        </span>
      </div>
      <div class="shortcut-preview">
        <div class="shortcut-preview-main" :class="{ 'is-invalid': !!displayError }">
          {{ previewMainText }}
        </div>
        <div v-if="previewExampleText" class="shortcut-preview-example">
          {{ previewExampleText }}
        </div>
        <div v-if="displayError" class="shortcut-validation-error" role="alert">
          {{ displayError }}
        </div>
        <div class="shortcut-capture-hint">
          {{
            isModifierMode
              ? t('shortcuts.seekPercentModifierCaptureHint')
              : t('shortcuts.globalShortcutCaptureHint')
          }}
        </div>
      </div>
      <DialogActionFooter
        action-shortcut="Enter"
        :action-label="t(saving ? 'shortcuts.shortcutSaving' : 'common.save')"
        :action-disabled="locked || !canSave"
        :action-disabled-hint="validationError"
        :cancel-disabled="locked"
        @confirm="confirm"
        @cancel="cancel"
      >
        <template #secondary>
          <div class="shortcut-secondary-actions">
            <button
              v-if="defaultShortcutValue"
              type="button"
              class="button"
              :disabled="locked || shortcutValue === defaultShortcutValue"
              @keydown.enter.stop="runDialogShortcut($event, resetToDefault)"
              @click="resetToDefault"
            >
              {{ t('common.resetToDefault') }}
            </button>
            <button
              v-if="isModifierMode"
              type="button"
              class="button"
              :disabled="locked || !shortcutValue"
              @keydown.enter.stop="runDialogShortcut($event, clearSeekPercentModifier)"
              @click="clearSeekPercentModifier"
            >
              {{ t('shortcuts.clearSeekPercentModifier') }}
            </button>
          </div>
        </template>
      </DialogActionFooter>
    </div>
  </div>
</template>

<style scoped lang="scss">
.shortcut-preview {
  width: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px 16px;
  box-sizing: border-box;
  text-align: center;
}

.shortcut-preview-main {
  color: var(--text);
  font-size: 15px;
  padding: 4px 10px;
  border-radius: 4px;
  border: 1px solid transparent;
}

.shortcut-preview-main.is-invalid {
  border-color: var(--danger-text);
  color: var(--danger-text);
}

.shortcut-validation-error {
  color: var(--danger-text);
  font-size: 12px;
  line-height: 1.45;
}

.shortcut-preview-example,
.shortcut-capture-hint {
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.5;
}

.shortcut-secondary-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-right: auto;
}
</style>
