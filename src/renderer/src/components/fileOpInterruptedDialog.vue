<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import DialogActionFooter from './DialogActionFooter.vue'

const props = defineProps<{
  visible: boolean
  context: string
  done: number
  running: number
  pending: number
  successSoFar?: number
  failedSoFar?: number
}>()
const emit = defineEmits<{
  (e: 'resume'): void
  (e: 'cancel'): void
}>()

// 将“进行中”合并进待处理，避免歧义
const pendingAll = computed(() => props.pending + props.running)
const totalDone = computed(() => props.done)
const shouldRender = ref(false)
const { dialogVisible, closeWithAnimation, show } = useDialogTransition()

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      shouldRender.value = true
      show()
    } else if (shouldRender.value) {
      closeWithAnimation(() => {
        shouldRender.value = false
      })
    }
  },
  { immediate: true }
)

const handleResume = () => {
  closeWithAnimation(() => {
    shouldRender.value = false
    emit('resume')
  })
}

const handleCancel = () => {
  closeWithAnimation(() => {
    shouldRender.value = false
    emit('cancel')
  })
}
</script>

<template>
  <div v-if="shouldRender" class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div v-dialog-drag="'.dialog-title'" class="inner">
      <div class="title dialog-title dialog-header">{{ t('errors.diskFullTitle') }}</div>
      <div class="content">
        <div style="margin-top: 6px">
          {{ t('errors.diskFullInterruptedHint', { done: totalDone, pending: pendingAll }) }}
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('common.retry')"
        :cancel-label="t('common.skip')"
        hide-shortcuts
        @confirm="handleResume"
        @cancel="handleCancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 520px;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.content {
  padding: 20px;
  font-size: 13px;
  color: var(--text);
}
</style>
