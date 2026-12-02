<script setup lang="ts">
import hotkeys from 'hotkeys-js'
import { onMounted, onUnmounted, computed } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import utils from '../utils/utils'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const uuid = uuidV4()
const runtime = useRuntimeStore()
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
  canCopyText: {
    type: Boolean,
    default: false
  }
})
const emits = defineEmits(['confirm', 'cancel'])
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const confirm = () => {
  if (props.confirmDisabled) return
  closeWithAnimation(() => {
    emits('confirm')
    props.confirmCallback?.()
  })
}
const cancel = () => {
  closeWithAnimation(() => {
    emits('cancel')
    props.cancelCallback?.()
  })
}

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

onMounted(() => {
  hotkeys(props.confirmOnEnter ? 'E,Enter' : 'E', uuid, (event) => {
    if (props.confirmShow && (props.confirmOnEnter || !event.repeat)) {
      event.preventDefault()
      confirm()
    }
  })

  hotkeys(props.confirmOnEnter ? 'Esc' : 'Esc,Enter', uuid, (event) => {
    event.preventDefault()
    cancel()
  })
  utils.setHotkeysScpoe(uuid)
})
runtime.confirmShow = true
onUnmounted(() => {
  utils.delHotkeysScope(uuid)
  runtime.confirmShow = false
})
</script>
<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    style="font-size: 14px"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      style="display: flex; flex-direction: column"
      class="inner"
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
        element="div"
        :options="confirmDialogScrollOptions"
        defer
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
      <div class="dialog-footer">
        <button
          type="button"
          class="button"
          :class="{ 'button--primary': confirmShow && !confirmOnEnter }"
          @keydown.enter.stop.prevent="cancel"
          @click="cancel"
        >
          {{ confirmShow ? cancelLabel : t('common.close') }}
          <kbd aria-hidden="true">Esc</kbd>
        </button>
        <button
          v-if="confirmShow"
          type="button"
          class="button"
          :class="{ 'button--primary': confirmOnEnter }"
          :disabled="confirmDisabled"
          @keydown.enter.stop.prevent="!$event.repeat && confirm()"
          @click="confirm"
        >
          {{ confirmLabel }} <kbd aria-hidden="true">E</kbd>
        </button>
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
</style>
