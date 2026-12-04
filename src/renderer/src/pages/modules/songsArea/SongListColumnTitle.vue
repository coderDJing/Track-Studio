<script setup lang="ts">
import { ref, useTemplateRef, watchPostEffect } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'

defineProps<{
  fullTitle: string
  shortTitle?: string
}>()

const emit = defineEmits<{ activate: [] }>()
const frame = useTemplateRef<HTMLElement>('frame')
const measure = useTemplateRef<HTMLElement>('measure')
const showShortTitle = ref(false)

watchPostEffect((onCleanup) => {
  const frameEl = frame.value
  const measureEl = measure.value
  if (!frameEl || !measureEl) {
    showShortTitle.value = false
    return
  }

  // 始终测全称，让正在显示的短名不影响切换阈值。
  const updateTitle = () => {
    showShortTitle.value =
      measureEl.getBoundingClientRect().width > frameEl.getBoundingClientRect().width
  }

  updateTitle()
  const observer = new ResizeObserver(updateTitle)
  observer.observe(frameEl)
  observer.observe(measureEl)
  onCleanup(() => observer.disconnect())
})
</script>

<template>
  <span ref="frame" class="column-title-frame">
    <bubbleBoxTrigger
      tag="span"
      class="column-title"
      :title="fullTitle"
      :only-when-overflow="!showShortTitle"
      @click.stop="emit('activate')"
    >
      {{ showShortTitle ? shortTitle : fullTitle }}
    </bubbleBoxTrigger>
    <span
      v-if="shortTitle && shortTitle !== fullTitle"
      ref="measure"
      class="column-title-measure"
      aria-hidden="true"
    >
      {{ fullTitle }}
    </span>
  </span>
</template>

<style scoped>
.column-title-frame {
  position: relative;
  display: block;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.column-title {
  display: block;
  width: fit-content;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.column-title-measure {
  position: absolute;
  top: 0;
  left: 0;
  width: max-content;
  white-space: nowrap;
  visibility: hidden;
  pointer-events: none;
}
</style>
