<script setup lang="ts">
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { onMounted, computed, useTemplateRef } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { getDialogTabStops, useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'

useConfirmDialogPresence()
const props = defineProps({
  title: {
    type: String,
    default: ''
  },
  content: {
    type: Array
  },
  confirmShow: {
    type: Boolean,
    default: true
  },
  confirmDisabled: Boolean,
  textAlign: {
    type: String,
    default: 'left'
  },
  innerHeight: {
    type: Number,
    default: 0
  },
  innerWidth: {
    type: Number,
    default: 400
  },
  confirmCallback: {
    type: Function
  },
  cancelCallback: {
    type: Function
  },
  confirmText: {
    type: String,
    default: ''
  },
  cancelText: {
    type: String,
    default: ''
  },
  confirmOnEnter: {
    type: Boolean,
    default: true
  },
  destructive: {
    type: Boolean,
    default: false
  },
  confirmDisabledHint: {
    type: String,
    default: ''
  },
  canCopyText: {
    type: Boolean,
    default: false
  }
})
const emits = defineEmits(['confirm', 'cancel'])
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()
const shell = useTemplateRef<HTMLElement>('shell')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')

const confirm = () => {
  if (props.confirmDisabled || closing.value) return
  shell.value?.focus({ preventScroll: true })
  closeWithAnimation(() => {
    emits('confirm')
    props.confirmCallback?.()
  })
}
const cancel = () => {
  if (closing.value) return
  shell.value?.focus({ preventScroll: true })
  closeWithAnimation(() => {
    emits('cancel')
    props.cancelCallback?.()
  })
}
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, cancel, { focusShell: false })

// 计算容器样式：
// - 当传入 innerHeight 且 > 0 时，使用固定高度
// - 否则根据内容自适应，并限制最大高度避免溢出屏幕
const innerStyle = computed(() => {
  const heightPart =
    props.innerHeight && props.innerHeight > 0
      ? `height:${props.innerHeight}px;`
      : 'max-height:70vh;'
  return `${heightPart}width:${props.innerWidth}px;`
})

const allowQuickConfirm = computed(
  () => props.confirmShow && props.confirmOnEnter && !props.destructive
)

const confirmLabel = computed(() =>
  props.confirmText && props.confirmText.trim() !== '' ? props.confirmText : t('common.confirm')
)

const cancelLabel = computed(() =>
  props.cancelText && props.cancelText.trim() !== '' ? props.cancelText : t('common.cancel')
)

const confirmDialogScrollOptions = {
  scrollbars: {
    autoHide: 'leave' as const,
    autoHideDelay: 50,
    clickScroll: true
  },
  overflow: {
    x: 'hidden' as const,
    y: 'scroll' as const
  }
}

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

function handleActionShortcut(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Enter' && event.target === shell.value) {
    runDialogShortcut(event, allowQuickConfirm.value ? confirm : cancel)
  } else if (
    event.key.toLowerCase() === 'e' &&
    allowQuickConfirm.value &&
    event.target instanceof HTMLElement &&
    !event.target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
    )
  ) {
    runDialogShortcut(event, confirm)
  }
}

onMounted(() => {
  const field =
    shell.value &&
    getDialogTabStops(shell.value).find((element) =>
      element.matches('input:not([type="checkbox"], [type="radio"], [type="hidden"])')
    )
  const initial =
    field || (!allowQuickConfirm.value || props.confirmDisabled ? cancelButton.value : shell.value)
  initial?.focus({ preventScroll: true })
})
</script>
<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    style="font-size: 14px"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      style="display: flex; flex-direction: column"
      class="inner"
      ref="shell"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleActionShortcut"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      :style="innerStyle"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ props.title }}</span>
      </div>
      <OverlayScrollbarsComponent
        class="confirm-dialog__scroll-shell"
        :inert="closing"
        element="div"
        :options="confirmDialogScrollOptions"
        defer
        @os-initialized="updateScrollFocus"
        @os-updated="updateScrollFocus"
      >
        <div class="confirm-dialog__scroll-content" :class="{ selectable: canCopyText }">
          <div
            v-for="(item, index) of props.content"
            :key="index"
            class="confirm-dialog__scroll-line"
            :style="'text-align:' + textAlign"
          >
            <span>{{ item }}</span>
          </div>
          <slot :confirm="confirm" :cancel="cancel" />
        </div>
      </OverlayScrollbarsComponent>
      <div class="dialog-footer" :inert="closing">
        <button
          type="button"
          class="button"
          ref="cancelButton"
          :class="{ 'button--primary': !confirmShow || !allowQuickConfirm }"
          @keydown.enter.stop="runDialogShortcut($event, cancel)"
          @click="cancel"
        >
          {{ confirmShow ? cancelLabel : t('common.close') }}
          <kbd aria-hidden="true">Esc</kbd>
        </button>
        <bubbleBoxTrigger
          v-if="confirmShow"
          tag="span"
          class="confirm-dialog__action-anchor"
          :class="{ 'has-hint': confirmDisabled && confirmDisabledHint }"
          :title="confirmDisabled ? confirmDisabledHint : ''"
        >
          <button
            type="button"
            class="button"
            :class="{
              'button--danger': destructive,
              'button--primary': !destructive && allowQuickConfirm
            }"
            :disabled="confirmDisabled"
            @keydown.enter.stop="runDialogShortcut($event, confirm)"
            @click="confirm"
          >
            {{ confirmLabel }} <kbd v-if="allowQuickConfirm" aria-hidden="true">E</kbd>
          </button>
        </bubbleBoxTrigger>
      </div>
    </div>
  </div>
</template>
<style lang="scss" scoped src="../styles/confirmationDialog.scss"></style>
<style scoped>
.confirm-dialog__scroll-shell {
  flex: 1 1 auto;
  min-height: 0;
}

.confirm-dialog__scroll-content {
  padding: 8px 18px 18px;
  box-sizing: border-box;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.confirm-dialog__scroll-line + .confirm-dialog__scroll-line {
  margin-top: 6px;
}

.confirm-dialog__action-anchor {
  display: contents;
}

.confirm-dialog__action-anchor.has-hint {
  display: inline-flex;
  max-width: 100%;
}
</style>
