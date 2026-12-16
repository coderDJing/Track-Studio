<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import hotkeys from 'hotkeys-js'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

export interface ChoiceDialogOption {
  key: string
  label: string
  shortcut?: string
  destructive?: boolean
}

const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()
const emit = defineEmits<{ select: [key: string] }>()
const props = defineProps<{
  title?: string
  content?: string[]
  options: ChoiceDialogOption[]
  innerHeight?: number
  innerWidth?: number
}>()

const footerKeys = new Set(['cancel', 'reset', 'enter'])
const defaultShortcuts = new Map([
  ['enter', 'E'],
  ['cancel', 'Esc']
])

function isDestructiveOption(option: ChoiceDialogOption): boolean {
  return Boolean(option.destructive)
}

function resolveOptionShortcut(option: ChoiceDialogOption): string {
  if (isDestructiveOption(option) || option.key === 'reset') return ''
  if (typeof option.shortcut === 'string') return option.shortcut.trim()
  return defaultShortcuts.get(option.key) || ''
}

const listOptions = computed(() => props.options.filter((option) => !footerKeys.has(option.key)))
const actions = computed(() =>
  ['cancel', 'reset', 'enter'].flatMap((key) =>
    props.options.filter((option) => option.key === key)
  )
)
const hasCancelAction = computed(() => actions.value.some((option) => option.key === 'cancel'))
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const select = (key: string) => closeWithAnimation(() => emit('select', key))
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, () => {
  if (hasCancelAction.value) select('cancel')
})

function updateScrollFocus(instance: OverlayScrollbars) {
  const { viewport } = instance.elements()
  const scrollable = instance.state().overflowAmount.y > 0
  viewport.tabIndex = scrollable ? 0 : -1
  if (scrollable) {
    viewport.setAttribute('role', 'region')
    viewport.setAttribute('aria-labelledby', uuid)
  } else {
    viewport.removeAttribute('role')
    viewport.removeAttribute('aria-labelledby')
  }
}

const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  typeof Element !== 'undefined' &&
  target instanceof Element &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )

onMounted(() => {
  for (const action of actions.value) {
    const shortcut = resolveOptionShortcut(action)
    if (!shortcut || action.key === 'cancel') continue
    const binding = action.key === 'enter' ? `${shortcut},Enter` : shortcut
    hotkeys(binding, uuid, (event) => {
      if (
        !actions.value.some((option) => option.key === action.key) ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229
      )
        return
      if (event.key === 'Enter' && isInteractiveShortcutTarget(event.target)) return
      event.preventDefault()
      select(action.key)
    })
  }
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
      class="inner choice-dialog"
      ref="shell"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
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
        @os-initialized="updateScrollFocus"
        @os-updated="updateScrollFocus"
      >
        <div class="choice-content selectable">
          <p v-for="(line, index) in content" :key="index">{{ line }}</p>
          <div v-if="listOptions.length" class="choice-list">
            <button
              v-for="option in listOptions"
              :key="option.key"
              type="button"
              class="button"
              :class="{ 'button--danger': isDestructiveOption(option) }"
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
          :class="{
            'button--primary': action.key === 'enter' && !isDestructiveOption(action),
            'button--danger': isDestructiveOption(action)
          }"
          @click="select(action.key)"
        >
          {{ action.label }}
          <kbd v-if="resolveOptionShortcut(action)" aria-hidden="true">{{
            resolveOptionShortcut(action)
          }}</kbd>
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
