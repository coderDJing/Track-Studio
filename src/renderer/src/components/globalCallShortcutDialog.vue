<script setup lang="ts">
import { ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { shortcutMainKey, shortcutModifiers } from '@renderer/utils/shortcutKeyboardEvent'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useShortcutDialogControls } from '@renderer/composables/useShortcutDialogControls'
import type { ShortcutChangeResult } from '@shared/playerGlobalShortcuts'

const props = defineProps<{ confirmCallback: () => void; cancelCallback: () => void }>()
const uuid = uuidV4()
const runtime = useRuntimeStore()
const shortcutValue = ref(runtime.setting.globalCallShortcut)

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
  onConfirm: props.confirmCallback,
  onCancel: props.cancelCallback,
  capture(event) {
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
</script>
<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      style="width: 350px; height: 200px; display: flex; flex-direction: column"
      ref="shortcutDialog"
      class="inner"
      role="dialog"
      aria-modal="true"
      :inert="runtime.confirmShow"
      :aria-labelledby="uuid"
      tabindex="-1"
      :aria-busy="saving"
      @keydown="handleKeyDown"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ t('shortcuts.enterNewShortcut') }}</span>
      </div>
      <div class="shortcut-preview">
        {{ shortcutValue }}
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
<style lang="scss" scoped>
.shortcut-preview {
  width: 100%;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
