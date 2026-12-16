<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  initialPath?: string
  storageKind?: 'rekordbox' | 'serato' | 'traktor' | 'engineDj'
  confirmCallback: (path: string) => void
  cancelCallback: () => void
}>()

useConfirmDialogPresence()
const { dialogVisible, closing = ref(false), closeWithAnimation } = useDialogTransition()
const selectedPath = ref(String(props.initialPath || '').trim())
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId: uuid, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => cancel())

const textKey = (
  suffix:
    'title' | 'intro' | 'why' | 'settingHint' | 'pathLabel' | 'pathPlaceholder' | 'confirmButton'
) =>
  props.storageKind === 'rekordbox'
    ? t(`rekordboxDesktop.storageDirSetup${suffix[0].toUpperCase()}${suffix.slice(1)}`)
    : t(
        `library.${props.storageKind || 'serato'}StorageDirSetup${suffix[0].toUpperCase()}${suffix.slice(1)}`
      )

const pathText = computed(() => selectedPath.value || textKey('pathPlaceholder'))
const choosing = ref(false)
const pickerError = ref('')
let dismissed = false

const pickStorageDir = async () => {
  if (choosing.value || dismissed || closing.value) return
  shell.value?.focus({ preventScroll: true })
  choosing.value = true
  pickerError.value = ''
  try {
    const result = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (dismissed) return
    const nextPath = Array.isArray(result) ? String(result[0] || '').trim() : ''
    if (nextPath) selectedPath.value = nextPath
  } catch (error) {
    if (!dismissed) {
      pickerError.value =
        error instanceof Error && error.message.trim() ? error.message.trim() : t('common.error')
    }
  } finally {
    choosing.value = false
    if (!dismissed) {
      await nextTick()
      if (
        typeof document !== 'undefined' &&
        (document.activeElement === document.body || document.activeElement === shell.value)
      ) {
        shell.value?.querySelector<HTMLButtonElement>('.chooseDirDiv')?.focus({
          preventScroll: true
        })
      }
    }
  }
}

const confirm = () => {
  if (choosing.value || dismissed || closing.value) return
  if (!selectedPath.value) {
    shell.value?.querySelector<HTMLButtonElement>('.chooseDirDiv')?.focus()
    return
  }
  dismissed = true
  closeWithAnimation(() => {
    props.confirmCallback(selectedPath.value)
  })
}

const cancel = () => {
  if (choosing.value || dismissed || closing.value) return
  dismissed = true
  closeWithAnimation(() => {
    props.cancelCallback()
  })
}

onMounted(() => {
  hotkeys('E,Enter', uuid, (event) => {
    if (
      choosing.value ||
      closing.value ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229
    )
      return false
    event.preventDefault()
    confirm()
    return false
  })
})

onUnmounted(() => {
  dismissed = true
  hotkeys.unbind('E,Enter', uuid)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      ref="shell"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      :inert="closing"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        {{ textKey('title') }}
      </div>
      <div class="content">
        <div class="description">
          <p>{{ textKey('intro') }}</p>
          <p>{{ textKey('why') }}</p>
          <p>{{ textKey('settingHint') }}</p>
        </div>
        <div class="path-section">
          <div class="path-label">{{ textKey('pathLabel') }}</div>
          <bubbleBoxTrigger
            tag="button"
            type="button"
            @keydown.enter.stop
            class="chooseDirDiv"
            :class="{ 'chooseDirDiv--empty': !selectedPath }"
            :disabled="choosing"
            :title="selectedPath"
            :aria-label="[textKey('pathLabel'), pathText].join(' — ')"
            @click="void pickStorageDir()"
          >
            {{ pathText }}
          </bubbleBoxTrigger>
          <p v-if="pickerError" role="alert" class="picker-error selectable">{{ pickerError }}</p>
        </div>
      </div>
      <DialogActionFooter
        :action-label="textKey('confirmButton')"
        :action-disabled="choosing || !selectedPath"
        :action-disabled-hint="
          choosing ? t('common.loading') : !selectedPath ? textKey('pathPlaceholder') : ''
        "
        :cancel-disabled="choosing"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 500px;
  max-width: calc(100vw - 24px);
  min-height: min(310px, var(--dialog-available-height));
  display: flex;
  flex-direction: column;
}

.content {
  padding: 20px;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
  font-size: 14px;
  overflow-y: auto;
}

.description {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--text);
  line-height: 1.6;
}

.description p {
  margin: 0;
}

.path-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.path-label {
  color: var(--text);
  font-size: 14px;
  line-height: 20px;
}

.chooseDirDiv {
  width: 100%;
  min-height: 32px;
  text-align: left;
  font-family: inherit;
  background-color: var(--bg-elev);
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  font-size: 14px;
  padding: 4px 8px;
  line-height: 1.4;
  border-radius: 3px;
  border: 1px solid var(--border);
  color: var(--text);
  box-sizing: border-box;
  cursor: pointer;

  &:hover {
    background-color: var(--hover);
    border-color: var(--accent);
  }
}

.chooseDirDiv--empty {
  color: var(--text-weak);
}

.chooseDirDiv:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.chooseDirDiv:disabled {
  opacity: 0.6;
  cursor: default;
}

.picker-error {
  margin: 0;
  color: var(--danger-text);
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
