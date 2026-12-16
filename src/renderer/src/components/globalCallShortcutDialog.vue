<script setup lang="ts">
import { computed, ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { shortcutMainKey, shortcutModifiers } from '@renderer/utils/shortcutKeyboardEvent'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useShortcutDialogControls } from '@renderer/composables/useShortcutDialogControls'
import {
  findGlobalShortcutConflict,
  getDefaultGlobalCallShortcut,
  validateGlobalAccelerator,
  type GlobalShortcutSlot,
  type ShortcutChangeResult
} from '@shared/playerGlobalShortcuts'

const props = defineProps<{ confirmCallback: () => void; cancelCallback: () => void }>()
const uuid = uuidV4()
const runtime = useRuntimeStore()
const shortcutValue = ref(runtime.setting.globalCallShortcut)
const defaultShortcut = computed(() => getDefaultGlobalCallShortcut(runtime.setting.platform))

const slotLabelKey: Record<GlobalShortcutSlot, string> = {
  globalCallShortcut: 'shortcuts.globalCallShortcut',
  togglePlayPause: 'shortcuts.globalPlayPauseShortcut',
  fastForward: 'shortcuts.globalFastForwardShortcut',
  fastBackward: 'shortcuts.globalFastBackwardShortcut',
  nextSong: 'shortcuts.globalNextShortcut',
  previousSong: 'shortcuts.globalPreviousShortcut',
  seekPercentModifier: 'shortcuts.globalSeekPercentShortcut'
}

const validationError = computed(() => {
  const result = validateGlobalAccelerator(shortcutValue.value)
  if (!result.ok) {
    if (result.reason === 'shiftOnly') return t('shortcuts.globalShortcutShiftOnlyInvalid')
    return t('shortcuts.globalShortcutRequireModifier')
  }
  const conflictSlot = findGlobalShortcutConflict({
    candidate: shortcutValue.value,
    platform: runtime.setting.platform,
    currentSlot: 'globalCallShortcut',
    globalCallShortcut: runtime.setting.globalCallShortcut,
    playerGlobalShortcuts: runtime.setting.playerGlobalShortcuts
  })
  if (conflictSlot) {
    return t('shortcuts.shortcutInAppConflict', { target: t(slotLabelKey[conflictSlot]) })
  }
  return ''
})

const canSave = computed(() => !validationError.value)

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
  canConfirm: () => canSave.value,
  onConfirm: props.confirmCallback,
  onCancel: props.cancelCallback,
  capture(event) {
    if (
      event.key === ' ' &&
      event.target instanceof HTMLButtonElement &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey
    )
      return
    const key = shortcutMainKey(event)
    if (!key) return
    event.preventDefault()
    shortcutValue.value = [...shortcutModifiers(event, runtime.setting.platform), key].join('+')
  },
  async submit() {
    const accelerator = shortcutValue.value
    const result: ShortcutChangeResult = await window.electron.ipcRenderer.invoke(
      'changeGlobalShortcut',
      accelerator
    )
    if (result.success) runtime.setting.globalCallShortcut = accelerator
    return result
  }
})

function resetToDefault() {
  if (defaultShortcut.value) {
    shortcutValue.value = defaultShortcut.value
    focusDialog()
  }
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
      style="width: 390px; min-height: 230px; display: flex; flex-direction: column"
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
        <span>{{ t('shortcuts.enterNewShortcut') }}</span>
      </div>
      <div class="shortcut-preview">
        <div class="shortcut-preview-main" :class="{ 'is-invalid': !!validationError }">
          {{ shortcutValue }}
        </div>
        <div v-if="validationError" class="shortcut-validation-error" role="alert">
          {{ validationError }}
        </div>
        <div class="shortcut-capture-hint">
          {{ t('shortcuts.globalShortcutCaptureHint') }}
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
        <template v-if="defaultShortcut" #secondary>
          <button
            type="button"
            class="button shortcut-secondary-btn"
            :disabled="locked || shortcutValue === defaultShortcut"
            @keydown.enter.stop="runDialogShortcut($event, resetToDefault)"
            @click="resetToDefault"
          >
            {{ t('common.resetToDefault') }}
          </button>
        </template>
      </DialogActionFooter>
    </div>
  </div>
</template>
<style lang="scss" scoped>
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

.shortcut-capture-hint {
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.5;
}

.shortcut-secondary-btn {
  margin-right: auto;
}
</style>
