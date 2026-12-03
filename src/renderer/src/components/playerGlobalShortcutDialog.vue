<script setup lang="ts">
import { shortcutMainKey, shortcutModifiers } from '@renderer/utils/shortcutKeyboardEvent'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { v4 as uuidV4 } from 'uuid'
import { ref, computed } from 'vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { PlayerGlobalShortcutAction } from 'src/types/globals'
import {
  formatSeekPercentModifierSettingValue,
  parseSeekPercentModifierInput,
  sanitizePlayerGlobalShortcuts,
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

const actionLabelMap: Record<PlayerGlobalShortcutAction, string> = {
  togglePlayPause: t('player.playPause'),
  fastForward: t('player.fastForward'),
  fastBackward: t('player.fastBackward'),
  nextSong: t('player.next'),
  previousSong: t('player.previous')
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
  if (!action) return { success: false, reason: 'invalid' }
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
const handleModifierKeyDown = (event: KeyboardEvent) => {
  if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault()
    shortcutValue.value = ''
    return
  }
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
  if (event.key === 'Shift') beforeShift = shortcutValue.value
  event.preventDefault()
  const modifiers = shortcutModifiers(event, runtime.setting.platform)
  if (modifiers.length === 0) return
  const raw = modifiers.join('+')
  const parsed = parseSeekPercentModifierInput(raw)
  shortcutValue.value = parsed.ok ? parsed.modifier : raw
}

function clearReleasedShift(event: KeyboardEvent) {
  if (event.key === 'Shift') beforeShift = null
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
  const modifiers = shortcutModifiers(event, runtime.setting.platform)
  // 空格被几乎所有软件占用，全局快捷键必须带修饰键
  if (normalizedKey === 'Space' && modifiers.length === 0) {
    return
  }
  modifiers.push(normalizedKey)
  shortcutValue.value = modifiers.join('+')
}

const {
  dialog: shortcutDialog,
  dialogVisible,
  locked,
  saving,
  confirm,
  cancel,
  handleKeyDown
} = useShortcutDialogControls({
  scope: uuid,
  modifierMode: isModifierMode,
  submit,
  onConfirm: props.confirmCallback,
  onCancel: props.cancelCallback,
  capture: captureShortcut,
  beforeTab(event) {
    if (isModifierMode && event.shiftKey && beforeShift !== null) shortcutValue.value = beforeShift
  }
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      :style="{
        width: isModifierMode ? '400px' : '350px',
        height: isModifierMode ? '260px' : '200px',
        display: 'flex',
        flexDirection: 'column'
      }"
      ref="shortcutDialog"
      class="inner"
      role="dialog"
      aria-modal="true"
      :inert="runtime.confirmShow"
      :aria-labelledby="uuid"
      tabindex="-1"
      :aria-busy="saving"
      @keydown="handleKeyDown"
      @keyup="clearReleasedShift"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>
          {{ dialogTitle }}
        </span>
      </div>
      <div class="shortcut-preview">
        <div class="shortcut-preview-main">{{ previewMainText }}</div>
        <div v-if="previewExampleText" class="shortcut-preview-example">
          {{ previewExampleText }}
        </div>
        <div v-if="isModifierMode" class="shortcut-capture-hint">
          {{ t('shortcuts.seekPercentModifierCaptureHint') }}
        </div>
      </div>
      <DialogActionFooter
        action-shortcut="Enter"
        :action-label="t(saving ? 'shortcuts.shortcutSaving' : 'common.save')"
        :action-disabled="locked"
        :cancel-disabled="locked"
        @confirm="confirm"
        @cancel="cancel"
      />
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
  padding: 0 16px;
  box-sizing: border-box;
  text-align: center;
}

.shortcut-preview-main {
  color: var(--text);
  font-size: 15px;
}

.shortcut-preview-example,
.shortcut-capture-hint {
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.5;
}
</style>
