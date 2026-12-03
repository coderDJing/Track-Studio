<script setup lang="ts">
import { computed, onMounted, onUnmounted, useTemplateRef } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import utils from '../utils/utils'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
useConfirmDialogPresence()
const uuid = uuidV4()
const emit = defineEmits<{ select: [key: string] }>()
const props = defineProps<{
  title?: string
  content?: string[]
  options: { key: string; label: string }[]
  innerHeight?: number
  innerWidth?: number
}>()

const shortcuts = new Map([
  ['enter', 'Q'],
  ['reset', 'E'],
  ['cancel', 'Esc']
])
const listOptions = computed(() => props.options.filter((option) => !shortcuts.has(option.key)))
const actions = computed(() =>
  ['cancel', 'reset', 'enter'].flatMap((key) =>
    props.options.filter((option) => option.key === key)
  )
)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const select = (key: string) => closeWithAnimation(() => emit('select', key))

onMounted(() => {
  shell.value?.focus({ preventScroll: true })
  for (const [key, shortcut] of shortcuts) {
    hotkeys(shortcut, uuid, (event) => {
      if (
        !actions.value.some((option) => option.key === key) ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229
      )
        return
      event.preventDefault()
      select(key)
    })
  }
  utils.setHotkeysScpoe(uuid)
})
onUnmounted(() => utils.delHotkeysScope(uuid))
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner choice-dialog"
      ref="shell"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      :style="{ width: (innerWidth || 460) + 'px' }"
    >
      <div :id="uuid" class="dialog-title dialog-header">{{ title }}</div>
      <OverlayScrollbarsComponent
        class="choice-body"
        :style="{ maxHeight: innerHeight ? innerHeight + 'px' : undefined }"
        :options="{
          scrollbars: { autoHide: 'leave', clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
      >
        <div class="choice-content">
          <p v-for="(line, index) in content" :key="index">{{ line }}</p>
          <div v-if="listOptions.length" class="choice-list">
            <button
              v-for="option in listOptions"
              :key="option.key"
              type="button"
              class="button"
              @click="select(option.key)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>
      </OverlayScrollbarsComponent>
      <div v-if="actions.length" class="dialog-footer">
        <button
          v-for="action in actions"
          :key="action.key"
          type="button"
          class="button"
          :class="{ 'button--primary': action.key === 'enter' }"
          @click="select(action.key)"
        >
          {{ action.label }} <kbd aria-hidden="true">{{ shortcuts.get(action.key) }}</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped src="../styles/confirmationDialog.scss"></style>
<style scoped>
.choice-dialog {
  display: flex;
  flex-direction: column;
  font-size: 14px;
}
.choice-body {
  min-height: 0;
}
.choice-content {
  padding: 8px 18px 18px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.choice-content p {
  margin: 0;
}
.choice-content p + p {
  margin-top: 6px;
}
.choice-list {
  margin-top: 12px;
  display: grid;
  gap: 4px;
}
.choice-list .button {
  justify-content: flex-start;
  text-align: left;
}
</style>
