<script setup lang="ts">
import { shortcutMainKey, shortcutModifiers } from '@renderer/utils/shortcutKeyboardEvent'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '../utils/utils'
import { ref, onUnmounted, onMounted } from 'vue'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import confirmDialog from '@renderer/components/confirmDialog'
import { useShortcutDialogFocus } from '@renderer/composables/useShortcutDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
const uuid = uuidV4()
const props = defineProps({
  confirmCallback: {
    type: Function,
    required: true
  },
  cancelCallback: {
    type: Function,
    required: true
  }
})
const runtime = useRuntimeStore()
const shortcutValue = ref(runtime.setting.globalCallShortcut)

const { dialog: shortcutDialog, cycleButtons } = useShortcutDialogFocus()
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const confirm = async () => {
  if (shortcutValue.value !== runtime.setting.globalCallShortcut) {
    const result = await window.electron.ipcRenderer.invoke(
      'changeGlobalShortcut',
      shortcutValue.value
    )
    if (result) {
      runtime.setting.globalCallShortcut = shortcutValue.value
    } else {
      await confirmDialog({
        title: t('common.error'),
        innerWidth: 350,
        innerHeight: 200,
        content: [t('shortcuts.shortcutSetFailed'), t('shortcuts.tryOtherCombinations')],
        confirmShow: false
      })
      shortcutDialog.value?.focus()
      return
    }
  }
  closeWithAnimation(() => props.confirmCallback())
}

const cancel = () => {
  closeWithAnimation(() => props.cancelCallback())
}
function handleKeyDown(event: KeyboardEvent) {
  const key = shortcutMainKey(event)
  if (!key) return
  event.preventDefault()
  shortcutValue.value = [...shortcutModifiers(event, runtime.setting.platform), key].join('+')
}

onMounted(() => {
  hotkeys('Enter', uuid, () => {
    confirm()
    return false
  })
  hotkeys('Esc', uuid, () => {
    cancel()
    return false
  })
  utils.setHotkeysScpoe(uuid)
})
onUnmounted(() => {
  utils.delHotkeysScope(uuid)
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
      @keydown.tab.stop.prevent="cycleButtons"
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
        :action-label="t('common.save')"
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
